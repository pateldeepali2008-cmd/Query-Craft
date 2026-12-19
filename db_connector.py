from __future__ import annotations

import os
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv
import pandas as pd
import pymysql
from pymysql.cursors import DictCursor

from sql_guardrail import check_sql

_ENV_PATH = Path(__file__).resolve().parent / ".env"
_REQUIRED_DB_ENV_VARS: tuple[str, ...] = (
    "DB_HOST",
    "DB_USER",
    "DB_PASSWORD",
    "DB_NAME",
)

load_dotenv(dotenv_path=_ENV_PATH, override=False)


def _get_db_config() -> dict[str, object]:
    missing = [
        name
        for name in _REQUIRED_DB_ENV_VARS
        if not (os.getenv(name) or "").strip()
    ]
    if missing:
        raise ValueError(
            "Missing required database environment variable(s): "
            + ", ".join(missing)
        )

    raw_port = (os.getenv("DB_PORT") or "3306").strip()
    try:
        port = int(raw_port)
    except ValueError as exc:
        raise ValueError(
            "DB_PORT must be a valid integer between 1 and 65535."
        ) from exc

    if not 1 <= port <= 65535:
        raise ValueError("DB_PORT must be a valid integer between 1 and 65535.")

    return {
        "host": os.environ["DB_HOST"].strip(),
        "port": port,
        "user": os.environ["DB_USER"].strip(),
        "password": os.environ["DB_PASSWORD"],
        "database": os.environ["DB_NAME"].strip(),
    }


def get_connection() -> pymysql.connections.Connection:
    cfg = _get_db_config()
    return pymysql.connect(
        host=str(cfg["host"]),
        port=int(cfg["port"]),
        user=str(cfg["user"]),
        password=str(cfg["password"]),
        database=str(cfg["database"]),
        charset="utf8mb4",
        connect_timeout=10,
        cursorclass=DictCursor,
        autocommit=True,
    )


def run_safe_query(sql: str) -> pd.DataFrame:
    validation = check_sql(sql)
    if not validation.is_valid:
        raise ValueError(
            f"Query blocked by read-only SQL guardrail: {validation.reason}"
        )

    safe_sql = validation.sanitized_sql
    conn: Optional[pymysql.connections.Connection] = None

    try:
        conn = get_connection()
        with conn.cursor() as cursor:
            cursor.execute(safe_sql)
            rows = cursor.fetchall()
            if not rows:
                columns = [desc[0] for desc in (cursor.description or ())]
                return pd.DataFrame(columns=columns)
            return pd.DataFrame(list(rows))
    finally:
        if conn is not None and getattr(conn, "open", True):
            conn.close()


if __name__ == "__main__":
    print("1) Testing read-only SQL guardrail rejection...")
    try:
        run_safe_query("DROP TABLE cars;")
    except ValueError as err:
        print(f"[PASS] Mutating query blocked before DB connection: {err}")
    else:
        raise SystemExit("[FAIL] Mutating query was NOT blocked!")

    print("\n2) Testing sample read-only SELECT on showroom.cars...")
    sample_query = (
        "SELECT Car_Id, Car_Name, Company, `Price($)`, `Power(HP)` "
        "FROM cars ORDER BY `Price($)` DESC LIMIT 5;"
    )
    try:
        df = run_safe_query(sample_query)
    except ValueError as err:
        print(f"[INFO] Database configuration error: {err}")
    except (pymysql.MySQLError, OSError) as err:
        err_code = err.args[0] if err.args and isinstance(err.args[0], int) else None
        code_info = f" (code {err_code})" if err_code is not None else ""
        print(
            f"[INFO] Could not connect to MySQL/RDS{code_info}: "
            f"{type(err).__name__}. Verify RDS endpoint, security group, and .env settings."
        )
    else:
        print(f"[PASS] Retrieved {len(df)} row(s):")
        if df.empty:
            print("(0 rows returned)")
        else:
            print(df.to_string(index=False))
