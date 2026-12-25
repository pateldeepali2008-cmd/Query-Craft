from __future__ import annotations

import argparse
from datetime import date, datetime
from decimal import Decimal
import json
import math
import os
from pathlib import Path
import re
from typing import Any, Literal, Optional

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from dotenv import load_dotenv
import pandas as pd

from db_connector import run_safe_query
from sql_guardrail import check_sql, clean_sql_output

ENGINE_NAME = "QURA AI"
DEFAULT_BEDROCK_MODEL_ID = "amazon.nova-lite-v1:0"
DEFAULT_AWS_REGION = "ap-southeast-2"
_MAX_SUMMARY_PREVIEW_ROWS = 50
_MAX_SUMMARY_PREVIEW_CHARS = 12_000

ChartType = Literal["bar", "line", "pie", "none"]

_ENV_PATH = Path(__file__).resolve().parent / ".env"
load_dotenv(dotenv_path=_ENV_PATH, override=False)

DEFAULT_SCHEMA_CONTEXT = """
Database: showroom (MySQL 8.0)

Tables and columns:
1. cars
   - Car_Id (INT, PRIMARY KEY)
   - Car_Name (TEXT, e.g. 'Defender 130', '911 GT3', 'S-Class', 'SF90', 'Ciron')
   - Company (TEXT, e.g. 'Land Rover', 'Porsche', 'Mercedes-Benz', 'Bugatti', 'BMW', 'Jaguar', 'Ferrari')
   - Car_Type (TEXT, e.g. 'SUV', 'Sedan', 'Sports Car')
   - Fuel_Type (TEXT, e.g. 'Petrol', 'Hybrid')
   - `Price($)` (BIGINT, catalog price in USD; ALWAYS wrap in backticks: `Price($)`)
   - Engine_Type (TEXT, e.g. '3.0L V6', '4.0L V8')
   - `Power(HP)` (BIGINT, horsepower; ALWAYS wrap in backticks: `Power(HP)`)

2. customers
   - Customer_Id (INT, PRIMARY KEY)
   - Customer_name (VARCHAR(20); note exact lowercase 'n' in Customer_name)
   - Phone_Number (VARCHAR(10))
   - Email (VARCHAR(50))
   - Address (VARCHAR(50))
   - City (VARCHAR(20), e.g. 'Indore')

3. employees
   - Employee_Id (INT, PRIMARY KEY)
   - Employee_Name (VARCHAR(20))
   - Role (VARCHAR(30), e.g. 'Sales Manager', 'Sales Executive', 'Sales Advisor', 'Accountant')
   - Phone_Number (VARCHAR(10))
   - Salary (INT)
   - Experience (VARCHAR(255), e.g. '8yrs', '3yrs')

4. orders
   - Order_Id (INT, PRIMARY KEY)
   - Customer_Id (INT, FK -> customers.Customer_Id)
   - Car_Id (INT, FK -> cars.Car_Id)
   - Employee_Id (INT, FK -> employees.Employee_Id)
   - Order_Date (DATE, e.g. '2026-01-10')
   - Quantity (INT)

5. payments
   - Payment_Id (INT, PRIMARY KEY)
   - Order_Id (INT, FK -> orders.Order_Id)
   - Amount (INT, payment amount)
   - Payment_Mode (VARCHAR(20), e.g. 'UPI', 'Bank Transfer', 'Card', 'Cash')
   - Status (VARCHAR(10), e.g. 'Paid', 'EMI', 'Pending')
""".strip()

_SQL_FENCE_RE = re.compile(r"```(?:sql)?\s*(.*?)```", re.IGNORECASE | re.DOTALL)
_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}(?:-\d{2})?(?:[T ]\d{2}:\d{2}.*)?$")
_YEAR_QUARTER_RE = re.compile(r"^\d{4}[- ]?Q[1-4]$", re.IGNORECASE)

_TIME_COL_HINTS: tuple[str, ...] = (
    "date",
    "month",
    "year",
    "quarter",
    "week",
    "day",
    "period",
    "time",
)
_ID_COL_RE = re.compile(r"(?:^id$|_id$)", re.IGNORECASE)
_PIE_QUESTION_HINTS: tuple[str, ...] = (
    "share",
    "percent",
    "percentage",
    "proportion",
    "distribution",
    "breakdown",
    "split",
)
_COMPARISON_HINTS: tuple[str, ...] = (
    "top ",
    "bottom ",
    "highest",
    "lowest",
    "most ",
    "least ",
    "expensive",
    "cheapest",
    "fastest",
    "compare",
    "comparison",
    "rank",
    "average",
    "avg ",
    "minimum",
    "maximum",
    "salary",
    "power",
)
_AGG_NON_SHARE_METRIC_HINTS: tuple[str, ...] = (
    "avg",
    "average",
    "mean",
    "min",
    "max",
    "price",
    "power",
    "hp",
    "salary",
)


class AIAnalystError(RuntimeError):
    pass


def _get_bedrock_settings() -> tuple[str, str]:
    model_id = (
        os.getenv("BEDROCK_MODEL_ID") or DEFAULT_BEDROCK_MODEL_ID
    ).strip()
    region = (
        os.getenv("AWS_REGION")
        or os.getenv("AWS_DEFAULT_REGION")
        or DEFAULT_AWS_REGION
    ).strip()
    if not model_id:
        model_id = DEFAULT_BEDROCK_MODEL_ID
    if not region:
        region = DEFAULT_AWS_REGION
    return model_id, region


def _create_bedrock_client(region_name: str) -> Any:
    client_kwargs: dict[str, Any] = {
        "service_name": "bedrock-runtime",
        "region_name": region_name,
        "config": Config(
            connect_timeout=10,
            read_timeout=30,
            retries={"max_attempts": 2, "mode": "standard"},
        ),
    }

    access_key = (os.getenv("AWS_ACCESS_KEY_ID") or "").strip()
    secret_key = (os.getenv("AWS_SECRET_ACCESS_KEY") or "").strip()
    session_token = (os.getenv("AWS_SESSION_TOKEN") or "").strip()

    if access_key and secret_key:
        client_kwargs["aws_access_key_id"] = access_key
        client_kwargs["aws_secret_access_key"] = secret_key
        if session_token:
            client_kwargs["aws_session_token"] = session_token

    return boto3.client(**client_kwargs)


def _invoke_bedrock_converse(
    *,
    system_prompt: str,
    user_prompt: str,
    temperature: float = 0.0,
    max_tokens: int = 512,
    bedrock_client: Any = None,
) -> str:
    model_id, region_name = _get_bedrock_settings()
    client = bedrock_client or _create_bedrock_client(region_name)

    try:
        response = client.converse(
            modelId=model_id,
            system=[{"text": system_prompt}],
            messages=[{"role": "user", "content": [{"text": user_prompt}]}],
            inferenceConfig={
                "temperature": temperature,
                "maxTokens": max_tokens,
            },
        )
    except (BotoCoreError, ClientError) as exc:
        raise AIAnalystError(
            f"Amazon Bedrock request failed ({type(exc).__name__}): {exc}"
        ) from exc

    output_msg = (response.get("output") or {}).get("message") or {}
    content_blocks = output_msg.get("content") or []
    text = "".join(
        block.get("text", "")
        for block in content_blocks
        if isinstance(block, dict) and "text" in block
    ).strip()

    if not text:
        raise AIAnalystError("Amazon Bedrock returned an empty response.")
    return text


def build_sql_system_prompt(schema_context: str) -> str:
    return (
        f"You are {ENGINE_NAME}, a read-only MySQL 8.0 analytics SQL generator "
        "for a car showroom database.\n\n"
        "Strict Rules:\n"
        "1. Output ONLY one single read-only MySQL SELECT (or WITH ... SELECT) query.\n"
        "2. Do NOT output explanations, prose, comments, or multiple statements.\n"
        "3. NEVER generate INSERT, UPDATE, DELETE, DROP, ALTER, TRUNCATE, CREATE, "
        "REPLACE, GRANT, REVOKE, CALL, EXEC, EXECUTE, INTO OUTFILE, or system schema queries.\n"
        "4. ALWAYS wrap column names containing special characters in backticks: "
        "`Price($)` and `Power(HP)`.\n"
        "5. Use exact table and column casing from the schema below "
        "(e.g., customers.Customer_name vs employees.Employee_Name).\n"
        "6. Give computed columns clear snake_case aliases (e.g., total_revenue, car_count).\n"
        "7. Unless the question specifies a limit or returns an aggregate, include LIMIT 50.\n"
        "8. If the user requests data modification or an unanswerable non-database task, "
        "reply ONLY with: CANNOT_ANSWER: <short reason>.\n\n"
        f"Schema Reference:\n{schema_context.strip()}"
    )


def build_sql_user_prompt(question: str) -> str:
    return (
        "Convert this business question into one safe MySQL 8.0 SELECT query:\n"
        f"Question: {question.strip()}"
    )


def build_workspace_sql_system_prompt(schema_context: str) -> str:
    return (
        f"You are {ENGINE_NAME}, a read-only SQLite 3 analytics SQL generator "
        "for a user's uploaded CSV/Excel business dataset.\n\n"
        "Strict Rules:\n"
        "1. Output ONLY one single read-only SQLite SELECT (or WITH ... SELECT) query.\n"
        "2. Do NOT output explanations, prose, comments, or multiple statements.\n"
        "3. NEVER generate INSERT, UPDATE, DELETE, DROP, ALTER, TRUNCATE, CREATE, "
        "REPLACE, ATTACH, DETACH, PRAGMA, VACUUM, or sqlite_master queries.\n"
        "4. Use valid SQLite 3 functions (e.g., strftime('%Y-%m', col), COALESCE, ROUND) "
        "rather than MySQL-specific DATE_FORMAT or YEAR functions.\n"
        "5. Use ONLY the exact table names, exact row counts, and exact column names "
        "(and sample values) shown in the Schema Reference below, wrapping identifiers "
        "in double quotes when needed.\n"
        "6. Map user intent to the uploaded tables/columns generously: if the user asks "
        "counts (e.g. 'how many individuals/teams/records'), breakdowns, or summaries, "
        "write a real COUNT / GROUP BY / SELECT query over the matching table/columns.\n"
        "7. Give computed columns clear snake_case aliases (e.g., total_revenue, row_count).\n"
        "8. Unless the question specifies a limit or returns an aggregate, include LIMIT 50.\n"
        "9. Only reply CANNOT_ANSWER: <short reason> if the user asks to modify/delete data.\n\n"
        f"Workspace Schema Reference (Exact Table Names, Row Counts, Columns & Samples):\n"
        f"{schema_context.strip()}"
    )


def build_workspace_sql_user_prompt(question: str) -> str:
    return (
        "Answer this question against the uploaded SQLite workspace tables above by "
        "writing one safe read-only SQLite 3 SELECT query:\n"
        f"Question: {question.strip()}"
    )


def extract_sql_candidate(raw_response: str) -> str:
    if not isinstance(raw_response, str) or not raw_response.strip():
        raise AIAnalystError("Model returned empty SQL output.")

    text = raw_response.strip()
    if text.upper().startswith("CANNOT_ANSWER:"):
        reason = text.split(":", 1)[1].strip() or "Question cannot be answered safely."
        raise AIAnalystError(reason)

    cleaned = clean_sql_output(text)
    if "```" in cleaned:
        match = _SQL_FENCE_RE.search(cleaned)
        if match:
            cleaned = match.group(1).strip()

    if not cleaned:
        raise AIAnalystError("Model returned empty SQL output.")
    return cleaned


def generate_sql(
    question: str,
    schema_context: Optional[str] = None,
    *,
    bedrock_client: Any = None,
) -> str:
    if not isinstance(question, str) or not question.strip():
        raise AIAnalystError("Question must be a non-empty string.")

    effective_schema = (
        schema_context.strip()
        if isinstance(schema_context, str) and schema_context.strip()
        else DEFAULT_SCHEMA_CONTEXT
    )

    raw_sql = _invoke_bedrock_converse(
        system_prompt=build_sql_system_prompt(effective_schema),
        user_prompt=build_sql_user_prompt(question),
        temperature=0.0,
        max_tokens=512,
        bedrock_client=bedrock_client,
    )
    candidate_sql = extract_sql_candidate(raw_sql)

    validation = check_sql(candidate_sql)
    if not validation.is_valid or not validation.sanitized_sql:
        raise AIAnalystError(
            f"Generated SQL blocked by read-only guardrail: {validation.reason}"
        )
    return validation.sanitized_sql


def generate_workspace_sql(
    question: str,
    schema_context: str,
    *,
    bedrock_client: Any = None,
) -> str:
    if not isinstance(question, str) or not question.strip():
        raise AIAnalystError("Question must be a non-empty string.")
    if not isinstance(schema_context, str) or not schema_context.strip():
        raise AIAnalystError("Workspace schema context is empty.")

    raw_sql = _invoke_bedrock_converse(
        system_prompt=build_workspace_sql_system_prompt(schema_context),
        user_prompt=build_workspace_sql_user_prompt(question),
        temperature=0.0,
        max_tokens=512,
        bedrock_client=bedrock_client,
    )
    candidate_sql = extract_sql_candidate(raw_sql)

    validation = check_sql(candidate_sql)
    if not validation.is_valid or not validation.sanitized_sql:
        raise AIAnalystError(
            f"Generated SQL blocked by read-only guardrail: {validation.reason}"
        )
    return validation.sanitized_sql


def _to_json_value(value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, bool):
        return value
    if isinstance(value, Decimal):
        if not value.is_finite():
            return None
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if hasattr(value, "item") and callable(value.item):
        try:
            value = value.item()
        except Exception:
            pass
    if isinstance(value, float):
        return None if math.isnan(value) or math.isinf(value) else value
    if isinstance(value, int):
        return value
    try:
        if pd.isna(value):
            return None
    except (TypeError, ValueError):
        pass
    if isinstance(value, (bytes, bytearray)):
        return bytes(value).decode("utf-8", errors="replace")
    return value


def _normalize_records(df: pd.DataFrame) -> list[dict[str, Any]]:
    if df.empty:
        return []
    raw_records = df.to_dict(orient="records")
    return [
        {str(col): _to_json_value(val) for col, val in row.items()}
        for row in raw_records
    ]


def _is_numeric_value(val: Any) -> bool:
    return (
        isinstance(val, (int, float, Decimal))
        and not isinstance(val, bool)
        and (not isinstance(val, float) or math.isfinite(val))
    )


def _is_temporal_column(col_name: str, values: list[Any]) -> bool:
    lower_name = col_name.lower()
    non_null = [v for v in values if v is not None]
    if not non_null:
        return False

    if all(isinstance(v, (date, datetime)) for v in non_null):
        return True
    if all(
        isinstance(v, str)
        and (_ISO_DATE_RE.match(v.strip()) or _YEAR_QUARTER_RE.match(v.strip()))
        for v in non_null
    ):
        return True

    if any(hint in lower_name for hint in _TIME_COL_HINTS):
        if all(
            isinstance(v, (int, str)) and not isinstance(v, bool)
            for v in non_null
        ):
            return True

    return False


def _is_categorical_column(col_name: str, values: list[Any]) -> bool:
    if _is_temporal_column(col_name, values):
        return False
    non_null = [v for v in values if v is not None]
    if not non_null:
        return False
    return any(isinstance(v, str) for v in non_null)


def _is_metric_column(col_name: str, values: list[Any]) -> bool:
    if _ID_COL_RE.search(col_name.strip()):
        return False
    if _is_temporal_column(col_name, values):
        return False
    non_null = [v for v in values if v is not None]
    if not non_null:
        return False
    return all(_is_numeric_value(v) for v in non_null)


def _looks_like_categorical_share(
    *,
    rows: list[dict[str, Any]],
    category_cols: list[str],
    metric_cols: list[str],
    sql: str,
    question: str,
) -> bool:
    if len(category_cols) != 1 or len(metric_cols) != 1:
        return False
    if not 2 <= len(rows) <= 6:
        return False

    metric_col = metric_cols[0]
    metric_values = [float(r[metric_col]) for r in rows if r[metric_col] is not None]
    if len(metric_values) != len(rows):
        return False
    if any(v < 0 for v in metric_values) or sum(metric_values) <= 0:
        return False

    q_lower = question.lower()
    sql_lower = sql.lower()
    metric_lower = metric_col.lower()

    if any(hint in q_lower for hint in _PIE_QUESTION_HINTS) or any(
        hint in metric_lower for hint in _PIE_QUESTION_HINTS
    ):
        return True

    if any(hint in q_lower for hint in _COMPARISON_HINTS):
        return False
    if any(hint in metric_lower for hint in _AGG_NON_SHARE_METRIC_HINTS):
        return False
    if "order by" in sql_lower and "limit" in sql_lower:
        return False

    has_aggregate = any(
        fn in sql_lower for fn in ("count(", "sum(", "group by")
    ) or any(
        tok in metric_lower for tok in ("count", "total", "amount", "qty", "quantity")
    )
    return has_aggregate


def recommend_chart(
    rows: list[dict[str, Any]],
    *,
    sql: str = "",
    question: str = "",
) -> ChartType:
    if not rows or len(rows) <= 1:
        return "none"

    columns = list(rows[0].keys())
    if len(columns) < 2:
        return "none"

    col_values = {col: [row.get(col) for row in rows] for col in columns}
    metric_cols = [
        col for col in columns if _is_metric_column(col, col_values[col])
    ]
    if not metric_cols:
        return "none"

    temporal_cols = [
        col
        for col in columns
        if col not in metric_cols and _is_temporal_column(col, col_values[col])
    ]
    if temporal_cols:
        return "line"

    category_cols = [
        col
        for col in columns
        if col not in metric_cols and _is_categorical_column(col, col_values[col])
    ]
    if not category_cols:
        return "none"

    if _looks_like_categorical_share(
        rows=rows,
        category_cols=category_cols,
        metric_cols=metric_cols,
        sql=sql,
        question=question,
    ):
        return "pie"

    return "bar"


def build_summary_prompt(
    question: str,
    sql: str,
    rows: list[dict[str, Any]],
    *,
    analyst_role: str = "car showroom business analyst",
) -> tuple[str, str]:
    preview_rows = rows[:_MAX_SUMMARY_PREVIEW_ROWS]
    preview_json = json.dumps(preview_rows, ensure_ascii=False, default=str)
    while len(preview_json) > _MAX_SUMMARY_PREVIEW_CHARS and len(preview_rows) > 1:
        preview_rows = preview_rows[: max(1, len(preview_rows) // 2)]
        preview_json = json.dumps(preview_rows, ensure_ascii=False, default=str)

    system_prompt = (
        f"You are {ENGINE_NAME}, a {analyst_role}.\n"
        "Strict Grounding Rules:\n"
        "1. Summarize ONLY the exact facts and numbers present in the JSON query results.\n"
        "2. NEVER invent, estimate, extrapolate, or alter any figures or names.\n"
        "3. Write 2-4 concise, clear sentences highlighting key findings.\n"
        "4. If fewer rows are previewed than total_rows, mention only what is shown.\n"
        "5. Treat Hindi/Hinglish or English command words in the question (e.g., 'batana', "
        "'batao', 'bataiye', 'dikhao', 'nikalo', 'list', 'show') strictly as action verbs, "
        "NEVER as data values to look for or report as missing from the results.\n"
        "6. For DISTINCT or listing queries, summarize directly from the returned rows "
        "(count and clean sample values) without claiming unrelated prompt words do not match."
    )

    user_prompt = (
        f"Question: {question.strip()}\n"
        f"Executed SQL: {sql}\n"
        f"Total Returned Rows: {len(rows)}\n"
        f"Previewed Rows ({len(preview_rows)}): {preview_json}"
    )
    return system_prompt, user_prompt


def summarize_results(
    question: str,
    sql: str,
    rows: list[dict[str, Any]],
    *,
    bedrock_client: Any = None,
    analyst_role: str = "car showroom business analyst",
    empty_message: str | None = None,
) -> str:
    if not rows:
        return empty_message or (
            "No matching records were found in the showroom database for "
            "this question."
        )

    system_prompt, user_prompt = build_summary_prompt(
        question,
        sql,
        rows,
        analyst_role=analyst_role,
    )
    summary = _invoke_bedrock_converse(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        temperature=0.0,
        max_tokens=300,
        bedrock_client=bedrock_client,
    )
    return summary.strip()


def analyze_workspace_query(
    question: str,
    workspace_uid: str,
    *,
    bedrock_client: Any = None,
) -> dict[str, Any]:
    from workspace_db import (
        WorkspaceDBError,
        WorkspaceSQLGuardrailError,
        get_workspace_schema,
        has_workspace_tables,
        run_workspace_query,
    )

    if not has_workspace_tables(workspace_uid):
        raise AIAnalystError(
            "Upload CSV/Excel first — no dataset found in your workspace."
        )

    schema_context = get_workspace_schema(workspace_uid)
    if not schema_context:
        raise AIAnalystError(
            "Upload CSV/Excel first — workspace schema is empty."
        )

    safe_sql = generate_workspace_sql(
        question,
        schema_context,
        bedrock_client=bedrock_client,
    )

    try:
        df = run_workspace_query(workspace_uid, safe_sql)
    except WorkspaceSQLGuardrailError as exc:
        raise AIAnalystError(str(exc)) from exc
    except (WorkspaceDBError, FileNotFoundError, ValueError) as exc:
        raise AIAnalystError(
            f"Workspace query execution failed: {exc}"
        ) from exc

    records = _normalize_records(df)
    chart_type = recommend_chart(records, sql=safe_sql, question=question)
    summary = summarize_results(
        question,
        safe_sql,
        records,
        bedrock_client=bedrock_client,
        analyst_role="business data analyst for the user's uploaded workspace dataset",
        empty_message="No matching records were found in your uploaded dataset for this question.",
    )

    return {
        "engine": ENGINE_NAME,
        "summary": summary,
        "recommended_chart": chart_type,
        "data": records,
        "sql": safe_sql,
    }


def analyze_query(
    question: str,
    schema_context: Optional[str] = None,
    *,
    bedrock_client: Any = None,
    workspace_uid: Optional[str] = None,
) -> dict[str, Any]:
    if workspace_uid:
        return analyze_workspace_query(
            question,
            workspace_uid,
            bedrock_client=bedrock_client,
        )

    safe_sql = generate_sql(
        question,
        schema_context=schema_context,
        bedrock_client=bedrock_client,
    )

    try:
        df = run_safe_query(safe_sql)
    except Exception as exc:
        if isinstance(exc, OSError) or type(exc).__module__.startswith("pymysql"):
            err_code = (
                exc.args[0]
                if getattr(exc, "args", None) and isinstance(exc.args[0], int)
                else None
            )
            code_info = f" (code {err_code})" if err_code is not None else ""
            raise AIAnalystError(
                f"Database query execution failed ({type(exc).__name__}{code_info})."
            ) from exc
        raise AIAnalystError(
            f"Database query execution failed ({type(exc).__name__}): {exc}"
        ) from exc

    records = _normalize_records(df)
    chart_type = recommend_chart(records, sql=safe_sql, question=question)
    summary = summarize_results(
        question,
        safe_sql,
        records,
        bedrock_client=bedrock_client,
    )

    return {
        "engine": ENGINE_NAME,
        "summary": summary,
        "recommended_chart": chart_type,
        "data": records,
        "sql": safe_sql,
    }


def _run_offline_self_check() -> None:
    model_id, region = _get_bedrock_settings()
    print(f"{ENGINE_NAME} offline configuration:")
    print(f"  BEDROCK_MODEL_ID : {model_id}")
    print(f"  AWS_REGION       : {region}")
    print(
        "  AWS_ACCESS_KEY   : "
        + ("SET" if (os.getenv("AWS_ACCESS_KEY_ID") or "").strip() else "NOT SET")
    )

    for required_token in (
        "cars",
        "customers",
        "employees",
        "orders",
        "payments",
        "`Price($)`",
        "`Power(HP)`",
        "Customer_name",
    ):
        assert required_token in DEFAULT_SCHEMA_CONTEXT, (
            f"Schema missing {required_token}"
        )

    sys_prompt = build_sql_system_prompt(DEFAULT_SCHEMA_CONTEXT)
    usr_prompt = build_sql_user_prompt("Show top 5 expensive cars")
    assert ENGINE_NAME in sys_prompt and "Show top 5 expensive cars" in usr_prompt

    fenced = "```sql\nSELECT Car_Name, `Price($)` FROM cars ORDER BY `Price($)` DESC LIMIT 5;\n```"
    extracted = extract_sql_candidate(fenced)
    assert check_sql(extracted).is_valid

    try:
        extract_sql_candidate("CANNOT_ANSWER: Updates are not supported.")
        raise AssertionError("Refusal should raise AIAnalystError")
    except AIAnalystError:
        pass

    assert not check_sql("DROP TABLE cars;").is_valid

    df = pd.DataFrame(
        [
            {
                "Order_Date": date(2026, 1, 10),
                "Revenue": Decimal("70000"),
                "Ratio": float("nan"),
            }
        ]
    )
    normalized = _normalize_records(df)
    dumped = json.dumps(normalized, allow_nan=False)
    assert '"2026-01-10"' in dumped and "70000" in dumped and "null" in dumped

    assert recommend_chart([]) == "none"
    assert recommend_chart([{"total_cars": 31}]) == "none"
    assert (
        recommend_chart(
            [
                {"Customer_Id": 101, "Customer_name": "Rahul Sharma", "City": "Indore"},
                {"Customer_Id": 102, "Customer_name": "Aman Verma", "City": "Indore"},
            ],
            question="List all customers in Indore",
        )
        == "none"
    )
    assert (
        recommend_chart(
            [
                {"order_month": "2026-01", "revenue": 190000},
                {"order_month": "2026-02", "revenue": 245000},
                {"order_month": "2026-03", "revenue": 245000},
            ],
            sql="SELECT DATE_FORMAT(Order_Date, '%Y-%m') AS order_month, SUM(Amount) AS revenue FROM orders JOIN payments USING (Order_Id) GROUP BY order_month",
            question="Show monthly revenue trend",
        )
        == "line"
    )
    assert (
        recommend_chart(
            [
                {"Status": "Paid", "total_payments": 4},
                {"Status": "EMI", "total_payments": 2},
                {"Status": "Pending", "total_payments": 2},
            ],
            sql="SELECT Status, COUNT(*) AS total_payments FROM payments GROUP BY Status",
            question="Show payment distribution by status",
        )
        == "pie"
    )
    assert (
        recommend_chart(
            [
                {"Car_Name": "Ciron", "Price($)": 3500000},
                {"Car_Name": "Centodieci", "Price($)": 900000},
                {"Car_Name": "SF90", "Price($)": 500000},
            ],
            sql="SELECT Car_Name, `Price($)` FROM cars ORDER BY `Price($)` DESC LIMIT 3",
            question="Top 3 most expensive cars",
        )
        == "bar"
    )

    print("[PASS] All QURA AI offline self-checks passed!")
    print("To test live end-to-end inside .venv:")
    print(
        '  .\\.venv\\Scripts\\python.exe -B ai_analyst.py --live --question "Show top 5 most expensive cars"'
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=f"{ENGINE_NAME} offline/live CLI")
    parser.add_argument(
        "--live",
        action="store_true",
        help="Run a live end-to-end query via Bedrock and MySQL/RDS.",
    )
    parser.add_argument(
        "--question",
        default="Show top 5 most expensive cars",
        help="Business question for --live mode.",
    )
    args = parser.parse_args()

    if not args.live:
        _run_offline_self_check()
    else:
        try:
            result = analyze_query(args.question)
        except AIAnalystError as err:
            print(f"[INFO] {ENGINE_NAME} stopped safely: {err}")
            raise SystemExit(1)
        print(json.dumps(result, indent=2, ensure_ascii=False))
