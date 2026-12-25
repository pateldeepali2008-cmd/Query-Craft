from __future__ import annotations

import csv
import datetime as dt
import io
import math
import os
from pathlib import Path
import re
import sqlite3
from typing import Any, Literal

import pandas as pd

from sql_guardrail import check_sql

WORKSPACES_DIR = Path(__file__).resolve().parent / "data" / "workspaces"
MAX_UPLOAD_FILE_BYTES = 20 * 1024 * 1024
ALLOWED_UPLOAD_EXTENSIONS: frozenset[str] = frozenset({".csv", ".xlsx", ".xlsm", ".xls"})

_UID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
_NON_IDENT_RE = re.compile(r"[^a-z0-9_]+")
_MULTI_UNDERSCORE_RE = re.compile(r"_+")
_PURE_NUMERIC_RE = re.compile(r"^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$")
_LEADING_ZERO_CODE_RE = re.compile(r"^0\d+$")
_ISO_DATE_RE = re.compile(r"^\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:[T\s]\d{1,2}:\d{2}(?::\d{2})?)?$")
_DROPDOWN_PLACEHOLDER_RE = re.compile(
    r"^(?:--+\s*)?(?:select|choose|pick|please\s+select)\b[^a-z0-9]*.*?(?:--+\s*)?$",
    re.IGNORECASE,
)
_HEADER_HINT_TOKENS: frozenset[str] = frozenset(
    {
        "id",
        "no",
        "sno",
        "s_no",
        "sr",
        "name",
        "team",
        "size",
        "member",
        "members",
        "problem",
        "statement",
        "signature",
        "date",
        "time",
        "amount",
        "price",
        "total",
        "cost",
        "qty",
        "quantity",
        "status",
        "type",
        "category",
        "mode",
        "email",
        "phone",
        "city",
        "address",
        "role",
        "salary",
        "experience",
        "company",
        "fuel",
        "engine",
        "power",
        "customer",
        "order",
        "payment",
        "student",
        "fee",
        "fees",
        "batch",
        "medicine",
        "stock",
    }
)
_SQLITE_INTERNAL_RE = re.compile(
    r"\b(?:sqlite_master|sqlite_schema|sqlite_temp_master|sqlite_temp_schema)\b",
    re.IGNORECASE,
)


class WorkspaceDBError(ValueError):
    pass


class WorkspaceSQLGuardrailError(WorkspaceDBError):
    pass


class WorkspaceTableNotFoundError(WorkspaceDBError):
    pass


def validate_workspace_uid(uid: str) -> str:
    if not isinstance(uid, str):
        raise WorkspaceDBError("Workspace user ID must be a string.")
    cleaned = uid.strip()
    if cleaned.startswith("_") or not _UID_RE.match(cleaned):
        raise WorkspaceDBError("Invalid workspace user ID format.")
    return cleaned


def get_workspace_db_path(uid: str) -> Path:
    safe_uid = validate_workspace_uid(uid)
    base = WORKSPACES_DIR.resolve()
    candidate = (base / f"{safe_uid}.db").resolve()
    if candidate.parent != base:
        raise WorkspaceDBError("Workspace path escaped base directory.")
    return candidate


def sanitize_identifier(raw: Any, *, fallback: str = "col") -> str:
    text = str(raw if raw is not None else "").strip()
    text = text.replace("$", "_usd").replace("%", "_pct")
    text = text.lower()
    text = _NON_IDENT_RE.sub("_", text)
    text = _MULTI_UNDERSCORE_RE.sub("_", text).strip("_")
    if not text or text[0].isdigit() or text.startswith("sqlite_"):
        text = f"{fallback}_{text}" if text else fallback
    return text[:63]


def _dedupe_columns(raw_columns: list[Any]) -> list[str]:
    seen: dict[str, int] = {}
    cleaned: list[str] = []
    for idx, col in enumerate(raw_columns, start=1):
        base = sanitize_identifier(col, fallback=f"col_{idx}")
        count = seen.get(base, 0)
        if count == 0:
            seen[base] = 1
            cleaned.append(base)
        else:
            next_num = count + 1
            while f"{base[:58]}_{next_num}" in seen:
                next_num += 1
            candidate = f"{base[:58]}_{next_num}"
            seen[base] = next_num
            seen[candidate] = 1
            cleaned.append(candidate)
    return cleaned


def _clean_cell_value(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, float) and math.isnan(value):
        return None
    try:
        if pd.isna(value):
            return None
    except (TypeError, ValueError):
        pass
    if isinstance(value, str):
        stripped = value.strip()
        return stripped if stripped else None
    return value


def _normalize_label_for_compare(value: Any) -> str:
    cleaned = _clean_cell_value(value)
    if cleaned is None:
        return ""
    return re.sub(r"\s+", " ", str(cleaned)).strip().casefold()


def _is_dropdown_placeholder(value: Any) -> bool:
    cleaned = _clean_cell_value(value)
    if not isinstance(cleaned, str):
        return False
    return bool(_DROPDOWN_PLACEHOLDER_RE.match(cleaned))


def _looks_like_data_scalar(value: Any) -> bool:
    cleaned = _clean_cell_value(value)
    if cleaned is None:
        return False
    if isinstance(cleaned, (bool, int, float, dt.date, dt.datetime, pd.Timestamp)):
        return True
    text = str(cleaned)
    if _PURE_NUMERIC_RE.match(text) or _ISO_DATE_RE.match(text):
        return True
    if "\n" in text or "•" in text or len(text) > 64:
        return True
    return False


def _header_hint_hits(text: str) -> int:
    tokens = [tok for tok in re.split(r"[^a-z0-9]+", text.casefold()) if tok]
    if not tokens:
        return 0
    joined = "_".join(tokens)
    hits = sum(1 for tok in tokens if tok in _HEADER_HINT_TOKENS)
    if joined in _HEADER_HINT_TOKENS:
        hits += 1
    return hits


def _score_header_candidate(
    row_values: list[Any],
    next_rows: list[list[Any]],
    active_width: int,
    row_pos: int,
) -> float:
    cleaned = [_clean_cell_value(v) for v in row_values]
    non_empty = [v for v in cleaned if v is not None]
    if not non_empty:
        return float("-inf")

    if active_width >= 2 and len(non_empty) == 1:
        return -100.0

    str_labels = [str(v) for v in non_empty if not _looks_like_data_scalar(v)]
    norm_labels = [_normalize_label_for_compare(v) for v in non_empty]
    unique_count = len({lbl for lbl in norm_labels if lbl})
    hint_count = sum(1 for v in str_labels if _header_hint_hits(v) > 0)
    data_scalar_count = sum(1 for v in non_empty if _looks_like_data_scalar(v))

    coverage = len(non_empty) / max(1, active_width)
    uniqueness = unique_count / max(1, len(non_empty))

    following_data_bonus = 0.0
    for next_row in next_rows[:4]:
        next_non_empty = [_clean_cell_value(v) for v in next_row if _clean_cell_value(v) is not None]
        if any(_looks_like_data_scalar(v) for v in next_non_empty):
            following_data_bonus += 1.0

    score = (
        coverage * 5.0
        + uniqueness * 3.0
        + (len(str_labels) / max(1, len(non_empty))) * 3.0
        + hint_count * 1.5
        + following_data_bonus * 0.75
        - data_scalar_count * 2.5
        - row_pos * 0.15
    )
    return score


def _detect_header_row_index(raw_df: pd.DataFrame) -> int:
    if raw_df.empty:
        return 0

    rows_as_lists = raw_df.values.tolist()
    non_empty_indices = [
        idx for idx, row in enumerate(rows_as_lists)
        if any(_clean_cell_value(v) is not None for v in row)
    ]
    if not non_empty_indices:
        return 0

    scan_indices = non_empty_indices[:15]
    active_width = max(
        sum(1 for v in rows_as_lists[idx] if _clean_cell_value(v) is not None)
        for idx in non_empty_indices[:25]
    )

    best_idx = scan_indices[0]
    best_score = float("-inf")
    for pos, idx in enumerate(scan_indices):
        next_rows = [rows_as_lists[j] for j in non_empty_indices if j > idx][:4]
        score = _score_header_candidate(rows_as_lists[idx], next_rows, active_width, pos)
        if score > best_score:
            best_score = score
            best_idx = idx
    return best_idx


def _is_placeholder_or_repeated_header_row(
    row_values: list[Any],
    raw_headers: list[Any],
    sanitized_columns: list[str],
) -> bool:
    cleaned = [_clean_cell_value(v) for v in row_values]
    non_empty_pairs = [
        (col_idx, val) for col_idx, val in enumerate(cleaned) if val is not None
    ]
    if not non_empty_pairs:
        return True

    raw_header_norms = [_normalize_label_for_compare(h) for h in raw_headers]
    sanitized_norms = [c.casefold() for c in sanitized_columns]
    all_header_norms = {h for h in raw_header_norms if h} | {c for c in sanitized_norms if c}

    header_or_placeholder_hits = 0
    for col_idx, val in non_empty_pairs:
        norm = _normalize_label_for_compare(val)
        col_raw_norm = raw_header_norms[col_idx] if col_idx < len(raw_header_norms) else ""
        col_san_norm = sanitized_norms[col_idx] if col_idx < len(sanitized_norms) else ""
        is_header_match = bool(
            norm and (norm == col_raw_norm or norm == col_san_norm or norm in all_header_norms)
        )
        if is_header_match or _is_dropdown_placeholder(val):
            header_or_placeholder_hits += 1

    total = len(non_empty_pairs)
    if header_or_placeholder_hits == total:
        return True
    if header_or_placeholder_hits >= 2 and (header_or_placeholder_hits / total) >= 0.5:
        return True
    return False


def _coerce_dataframe_types(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    for col in out.columns:
        series = out[col]
        if pd.api.types.is_datetime64_any_dtype(series):
            has_time = bool(
                series.dropna().apply(
                    lambda v: (v.hour, v.minute, v.second) != (0, 0, 0)
                ).any()
            )
            fmt = "%Y-%m-%d %H:%M:%S" if has_time else "%Y-%m-%d"
            out[col] = series.dt.strftime(fmt)
            continue

        non_null = [v for v in series.tolist() if v is not None]
        if not non_null:
            continue

        if any(isinstance(v, (dt.datetime, dt.date, pd.Timestamp)) for v in non_null):
            def _fmt_dt(val: Any) -> Any:
                if val is None:
                    return None
                if isinstance(val, (dt.datetime, pd.Timestamp)):
                    if (val.hour, val.minute, val.second) != (0, 0, 0):
                        return val.strftime("%Y-%m-%d %H:%M:%S")
                    return val.strftime("%Y-%m-%d")
                if isinstance(val, dt.date):
                    return val.strftime("%Y-%m-%d")
                return str(val)

            if all(isinstance(v, (dt.datetime, dt.date, pd.Timestamp)) for v in non_null):
                out[col] = [None if v is None else _fmt_dt(v) for v in series.tolist()]
                continue

        if any(
            isinstance(v, str) and _LEADING_ZERO_CODE_RE.match(v.strip())
            for v in non_null
        ):
            continue

        parsed_numbers: list[float] = []
        all_numeric = True
        for val in non_null:
            if isinstance(val, bool):
                all_numeric = False
                break
            if isinstance(val, (int, float)):
                if math.isnan(float(val)) or math.isinf(float(val)):
                    all_numeric = False
                    break
                parsed_numbers.append(float(val))
                continue
            if isinstance(val, str) and _PURE_NUMERIC_RE.match(val.strip()):
                num = float(val.strip())
                if math.isnan(num) or math.isinf(num):
                    all_numeric = False
                    break
                parsed_numbers.append(num)
                continue
            all_numeric = False
            break

        if all_numeric and parsed_numbers:
            is_all_int = all(num.is_integer() for num in parsed_numbers)
            converted = [
                None
                if v is None
                else (int(float(str(v).strip())) if is_all_int else float(str(v).strip()))
                for v in series.tolist()
            ]
            out[col] = pd.Series(
                converted,
                index=out.index,
                dtype="Int64" if is_all_int else "float64",
            )

    return out


def _prepare_dataframe(df: pd.DataFrame, *, has_header: bool = True) -> pd.DataFrame:
    if df.empty and len(df.columns) == 0:
        raise WorkspaceDBError("Uploaded file contains no readable columns or rows.")

    if has_header:
        cleaned = df.dropna(how="all").copy()
        cleaned.columns = _dedupe_columns(list(cleaned.columns))
        if len(cleaned.columns) == 0:
            raise WorkspaceDBError("Uploaded sheet contains zero usable columns.")
        return _coerce_dataframe_types(cleaned)

    raw_df = df.dropna(how="all").reset_index(drop=True)
    if raw_df.empty or len(raw_df.columns) == 0:
        raise WorkspaceDBError("Uploaded file contains no readable columns or rows.")

    header_idx = _detect_header_row_index(raw_df)
    raw_headers = [_clean_cell_value(v) for v in raw_df.iloc[header_idx].tolist()]
    body_df = raw_df.iloc[header_idx + 1 :].copy().reset_index(drop=True)

    keep_indices: list[int] = []
    for col_idx in range(len(raw_headers)):
        header_val = raw_headers[col_idx]
        col_values = [_clean_cell_value(v) for v in body_df.iloc[:, col_idx].tolist()] if not body_df.empty else []
        if header_val is not None or any(v is not None for v in col_values):
            keep_indices.append(col_idx)

    if not keep_indices:
        raise WorkspaceDBError("Uploaded sheet contains zero usable columns.")

    kept_headers = [raw_headers[i] for i in keep_indices]
    clean_columns = _dedupe_columns(kept_headers)
    body_df = body_df.iloc[:, keep_indices].copy()
    body_df.columns = clean_columns

    cleaned_rows: list[list[Any]] = []
    for row_vals in body_df.values.tolist():
        cleaned_row = [_clean_cell_value(v) for v in row_vals]
        if _is_placeholder_or_repeated_header_row(cleaned_row, kept_headers, clean_columns):
            continue
        cleaned_rows.append(cleaned_row)

    filtered = pd.DataFrame(cleaned_rows, columns=clean_columns)
    return _coerce_dataframe_types(filtered)


def _read_csv_bytes(raw_bytes: bytes) -> pd.DataFrame:
    last_err: Exception | None = None
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            text = raw_bytes.decode(encoding)
        except UnicodeDecodeError as exc:
            last_err = exc
            continue

        try:
            rows = list(csv.reader(io.StringIO(text)))
        except Exception as exc:
            raise WorkspaceDBError(f"Could not parse CSV file: {exc}") from exc

        if not rows or not any(any(cell.strip() for cell in row) for row in rows):
            raise WorkspaceDBError("CSV file is empty.")

        max_cols = max(len(row) for row in rows)
        if max_cols == 0:
            raise WorkspaceDBError("CSV file is empty.")

        padded = [row + [""] * (max_cols - len(row)) for row in rows]
        return pd.DataFrame(padded)

    raise WorkspaceDBError("Unable to decode CSV character encoding.") from last_err


def _read_uploaded_frames(
    filename: str,
    raw_bytes: bytes,
) -> list[tuple[str, pd.DataFrame]]:
    clean_name = Path(filename or "upload.csv").name
    ext = Path(clean_name).suffix.lower()
    if ext not in ALLOWED_UPLOAD_EXTENSIONS:
        raise WorkspaceDBError(
            f"Unsupported file type '{ext or 'unknown'}'. Upload CSV or Excel (.xlsx/.xlsm) files."
        )
    if not raw_bytes:
        raise WorkspaceDBError(f"Uploaded file '{clean_name}' is empty.")
    if len(raw_bytes) > MAX_UPLOAD_FILE_BYTES:
        raise WorkspaceDBError(
            f"Uploaded file '{clean_name}' exceeds the 20 MB per-file limit."
        )

    stem = Path(clean_name).stem or "dataset"
    base_table = sanitize_identifier(stem, fallback="table")

    if ext == ".csv":
        df = _prepare_dataframe(_read_csv_bytes(raw_bytes), has_header=False)
        return [(base_table, df)]

    try:
        excel = pd.ExcelFile(io.BytesIO(raw_bytes), engine="openpyxl")
    except Exception as exc:
        if ext == ".xls":
            raise WorkspaceDBError(
                f"Legacy .xls file '{clean_name}' is not supported; please save it as .xlsx or .csv."
            ) from exc
        raise WorkspaceDBError(f"Could not read Excel workbook '{clean_name}': {exc}") from exc

    frames: list[tuple[str, pd.DataFrame]] = []
    with excel:
        non_empty_sheets: list[tuple[str, pd.DataFrame]] = []
        for sheet_name in excel.sheet_names:
            raw_df = excel.parse(sheet_name=sheet_name, header=None)
            if raw_df.empty and len(raw_df.columns) == 0:
                continue
            prepared = _prepare_dataframe(raw_df, has_header=False)
            if len(prepared.columns) == 0:
                continue
            non_empty_sheets.append((str(sheet_name), prepared))

        if not non_empty_sheets:
            raise WorkspaceDBError(f"Excel workbook '{clean_name}' has no non-empty sheets.")

        if len(non_empty_sheets) == 1:
            frames.append((base_table, non_empty_sheets[0][1]))
        else:
            for sheet_name, prepared in non_empty_sheets:
                sheet_slug = sanitize_identifier(sheet_name, fallback="sheet")
                table_name = sanitize_identifier(f"{base_table}_{sheet_slug}", fallback="table")
                frames.append((table_name, prepared))

    return frames


def _write_dataframe_to_sqlite(
    conn: sqlite3.Connection,
    table_name: str,
    df: pd.DataFrame,
    mode: Literal["replace", "append"],
) -> None:
    if mode not in ("replace", "append"):
        raise WorkspaceDBError("Upload mode must be 'replace' or 'append'.")

    existing = conn.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
        (table_name,),
    ).fetchone()

    if mode == "replace" or existing is None:
        df.to_sql(table_name, conn, if_exists="replace", index=False)
        return

    existing_cols_info = conn.execute(f'PRAGMA table_info("{table_name}")').fetchall()
    existing_cols = [str(row[1]) for row in existing_cols_info]
    existing_set = set(existing_cols)

    for col in df.columns:
        if col not in existing_set:
            conn.execute(f'ALTER TABLE "{table_name}" ADD COLUMN "{col}" TEXT')
            existing_cols.append(col)
            existing_set.add(col)

    aligned = df.copy()
    for col in existing_cols:
        if col not in aligned.columns:
            aligned[col] = None
    aligned = aligned[existing_cols]
    aligned.to_sql(table_name, conn, if_exists="append", index=False)


def ingest_uploaded_files(
    uid: str,
    files: list[tuple[str, bytes]],
    *,
    mode: Literal["replace", "append"] = "replace",
) -> list[dict[str, Any]]:
    if not files:
        raise WorkspaceDBError("Please attach at least one CSV or Excel file.")
    if mode not in ("replace", "append"):
        raise WorkspaceDBError("Upload mode must be 'replace' or 'append'.")

    db_path = get_workspace_db_path(uid)
    parsed_batches: list[tuple[str, str, pd.DataFrame]] = []

    for filename, raw_bytes in files:
        for table_name, df in _read_uploaded_frames(filename, raw_bytes):
            parsed_batches.append((Path(filename).name, table_name, df))

    db_path.parent.mkdir(parents=True, exist_ok=True)
    ingested: list[dict[str, Any]] = []

    conn = sqlite3.connect(str(db_path), timeout=15.0)
    try:
        conn.execute("PRAGMA journal_mode = DELETE;")
        for filename, table_name, df in parsed_batches:
            _write_dataframe_to_sqlite(conn, table_name, df, mode)
            row_count_row = conn.execute(
                f'SELECT COUNT(*) FROM "{table_name}"'
            ).fetchone()
            total_rows = int(row_count_row[0]) if row_count_row else len(df)
            ingested.append(
                {
                    "filename": filename,
                    "table_name": table_name,
                    "rows_added": int(len(df)),
                    "total_rows": total_rows,
                    "columns": [str(col) for col in df.columns],
                }
            )
        conn.commit()
    finally:
        conn.close()

    return ingested


def _connect_readonly(db_path: Path) -> sqlite3.Connection:
    if not db_path.exists() or not db_path.is_file():
        raise FileNotFoundError("Workspace database does not exist yet.")
    ro_uri = f"{db_path.resolve().as_uri()}?mode=ro"
    conn = sqlite3.connect(ro_uri, uri=True, timeout=10.0)
    conn.execute("PRAGMA query_only = ON;")
    return conn


def list_workspace_tables(uid: str) -> list[dict[str, Any]]:
    db_path = get_workspace_db_path(uid)
    if not db_path.exists() or not db_path.is_file():
        return []

    conn = _connect_readonly(db_path)
    try:
        table_rows = conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC"
        ).fetchall()
        summaries: list[dict[str, Any]] = []
        for (raw_name,) in table_rows:
            table_name = sanitize_identifier(raw_name, fallback="table")
            if table_name != raw_name:
                quoted = '"' + str(raw_name).replace('"', '""') + '"'
            else:
                quoted = f'"{table_name}"'
            count_row = conn.execute(f"SELECT COUNT(*) FROM {quoted}").fetchone()
            row_count = int(count_row[0]) if count_row else 0
            cols_info = conn.execute(f"PRAGMA table_info({quoted})").fetchall()
            columns = [
                {"name": str(col[1]), "type": str(col[2] or "TEXT").upper()}
                for col in cols_info
            ]

            samples: dict[str, list[Any]] = {}
            for col in columns[:25]:
                col_name = col["name"]
                col_q = '"' + col_name.replace('"', '""') + '"'
                try:
                    sample_rows = conn.execute(
                        f"SELECT DISTINCT {col_q} FROM {quoted} WHERE {col_q} IS NOT NULL LIMIT 4"
                    ).fetchall()
                except sqlite3.Error:
                    sample_rows = []
                vals: list[Any] = []
                for (val,) in sample_rows:
                    if isinstance(val, str):
                        compact = val.strip().replace("\n", " ")
                        if compact:
                            vals.append(compact[:32])
                    elif isinstance(val, (int, float, bool)):
                        vals.append(val)
                if vals:
                    samples[col_name] = vals

            summaries.append(
                {
                    "table_name": str(raw_name),
                    "row_count": row_count,
                    "columns": [c["name"] for c in columns],
                    "column_details": columns,
                    "samples": samples,
                }
            )
        return summaries
    finally:
        conn.close()


def has_workspace_tables(uid: str) -> bool:
    try:
        db_path = get_workspace_db_path(uid)
    except WorkspaceDBError:
        return False
    if not db_path.exists() or not db_path.is_file():
        return False

    conn = _connect_readonly(db_path)
    try:
        row = conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' LIMIT 1"
        ).fetchone()
        return row is not None
    finally:
        conn.close()


def get_workspace_schema(uid: str) -> str:
    tables = list_workspace_tables(uid)
    if not tables:
        return ""

    lines: list[str] = [
        "Database: user_workspace (SQLite 3)",
        "",
        "Tables and columns:",
    ]
    for idx, table in enumerate(tables, start=1):
        lines.append(f"{idx}. {table['table_name']} (rows: {table['row_count']})")
        samples: dict[str, list[str]] = table.get("samples") or {}
        for col in table.get("column_details") or []:
            col_name = col["name"]
            col_type = col["type"] or "TEXT"
            ex = samples.get(col_name)
            if ex:
                formatted_ex = ", ".join(repr(item) for item in ex)
                lines.append(f"   - {col_name} ({col_type}, e.g. {formatted_ex})")
            else:
                lines.append(f"   - {col_name} ({col_type})")
        lines.append("")
    return "\n".join(lines).strip()


def delete_workspace_table(uid: str, table_name: str) -> list[dict[str, Any]]:
    if not isinstance(table_name, str) or not table_name.strip():
        raise WorkspaceDBError("Table name must be a non-empty string.")

    requested = table_name.strip()
    db_path = get_workspace_db_path(uid)
    if not db_path.exists() or not db_path.is_file():
        raise WorkspaceTableNotFoundError(f"Workspace table '{requested}' not found.")

    conn = sqlite3.connect(str(db_path), timeout=15.0)
    try:
        rows = conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
        existing_names = [str(row[0]) for row in rows]
        if requested not in existing_names:
            raise WorkspaceTableNotFoundError(f"Workspace table '{requested}' not found.")

        quoted = '"' + requested.replace('"', '""') + '"'
        conn.execute(f"DROP TABLE IF EXISTS {quoted}")
        conn.commit()
    finally:
        conn.close()

    return list_workspace_tables(uid)


def run_workspace_query(uid: str, sql: str) -> pd.DataFrame:
    validation = check_sql(sql)
    if not validation.is_valid or not validation.sanitized_sql:
        raise WorkspaceSQLGuardrailError(
            f"Query blocked by read-only SQL guardrail: {validation.reason}"
        )

    safe_sql = validation.sanitized_sql
    if _SQLITE_INTERNAL_RE.search(safe_sql):
        raise WorkspaceSQLGuardrailError(
            "Access to internal SQLite schema tables is not allowed."
        )

    db_path = get_workspace_db_path(uid)
    if not db_path.exists() or not db_path.is_file():
        raise FileNotFoundError(
            "No uploaded workspace database found for this user."
        )

    conn = _connect_readonly(db_path)
    try:
        cursor = conn.execute(safe_sql)
        rows = cursor.fetchall()
        columns = [str(desc[0]) for desc in (cursor.description or ())]
        if not rows:
            return pd.DataFrame(columns=columns)
        return pd.DataFrame(rows, columns=columns)
    except sqlite3.Error as exc:
        raise WorkspaceDBError(f"SQLite read-only query failed: {exc}") from exc
    finally:
        conn.close()


if __name__ == "__main__":
    print("Workspace DB dir:", WORKSPACES_DIR)
    sample_csv = b"Order Date,Product Name,Price ($),Qty\n2026-01-05,Widget A,120.5,2\n2026-01-06,Widget B,85.0,3\n"
    test_uid = "__selfcheck_tmp"
    db_file = get_workspace_db_path(test_uid)
    try:
        ingested = ingest_uploaded_files(
            test_uid,
            [("sales_2026.csv", sample_csv)],
            mode="replace",
        )
        print("[PASS] Ingested:", ingested)
        schema = get_workspace_schema(test_uid)
        assert "sales_2026" in schema and "price_usd" in schema
        print("[PASS] Dynamic schema extracted:\n" + schema)

        df = run_workspace_query(
            test_uid,
            "SELECT product_name, price_usd FROM sales_2026 ORDER BY price_usd DESC LIMIT 5;",
        )
        assert len(df) == 2
        print("[PASS] Read-only query returned", len(df), "rows")

        try:
            run_workspace_query(test_uid, "DROP TABLE sales_2026;")
            raise AssertionError("Guardrail failed to block DROP TABLE")
        except WorkspaceSQLGuardrailError as err:
            print("[PASS] Guardrail blocked DROP TABLE:", err)
    finally:
        if db_file.exists():
            os.remove(db_file)
