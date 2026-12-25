from __future__ import annotations

import io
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
_SQLITE_INTERNAL_RE = re.compile(
    r"\b(?:sqlite_master|sqlite_schema|sqlite_temp_master|sqlite_temp_schema)\b",
    re.IGNORECASE,
)


class WorkspaceDBError(ValueError):
    pass


class WorkspaceSQLGuardrailError(WorkspaceDBError):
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


def _prepare_dataframe(df: pd.DataFrame) -> pd.DataFrame:
    if df.empty and len(df.columns) == 0:
        raise WorkspaceDBError("Uploaded file contains no readable columns or rows.")

    cleaned = df.dropna(how="all").copy()
    cleaned.columns = _dedupe_columns(list(cleaned.columns))
    if len(cleaned.columns) == 0:
        raise WorkspaceDBError("Uploaded sheet contains zero usable columns.")

    for col in cleaned.columns:
        series = cleaned[col]
        if pd.api.types.is_datetime64_any_dtype(series):
            has_time = bool(
                series.dropna().apply(
                    lambda v: (v.hour, v.minute, v.second) != (0, 0, 0)
                ).any()
            )
            fmt = "%Y-%m-%d %H:%M:%S" if has_time else "%Y-%m-%d"
            cleaned[col] = series.dt.strftime(fmt)

    return cleaned


def _read_csv_bytes(raw_bytes: bytes) -> pd.DataFrame:
    last_err: Exception | None = None
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return pd.read_csv(io.BytesIO(raw_bytes), encoding=encoding)
        except UnicodeDecodeError as exc:
            last_err = exc
        except pd.errors.EmptyDataError as exc:
            raise WorkspaceDBError("CSV file is empty.") from exc
        except Exception as exc:
            raise WorkspaceDBError(f"Could not parse CSV file: {exc}") from exc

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
        df = _prepare_dataframe(_read_csv_bytes(raw_bytes))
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
            raw_df = excel.parse(sheet_name=sheet_name)
            if raw_df.empty and len(raw_df.columns) == 0:
                continue
            prepared = _prepare_dataframe(raw_df)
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
