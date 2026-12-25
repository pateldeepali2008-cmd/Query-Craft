from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import re
import sqlite3
from typing import Any, Literal

from workspace_db import WORKSPACES_DIR, list_workspace_tables, validate_workspace_uid

PlanTier = Literal["free", "pro"]

_IST = timezone(timedelta(hours=5, minutes=30))
_USAGE_DB_PATH = WORKSPACES_DIR / "_usage.db"
_DEMO_SESSION_RE = re.compile(r"^demo-[A-Za-z0-9_-]{1,32}$")
_PLACEHOLDER_MARKERS: tuple[str, ...] = ("your_", "changeme", "replace_me", "example")

PLAN_SPECS: dict[PlanTier, dict[str, Any]] = {
    "free": {
        "label": "Free Starter",
        "price_inr": 0,
        "prompt_limit": 15,
        "prompt_window": "day",
        "file_limit": 2,
        "file_window": "day",
    },
    "pro": {
        "label": "Business Pro",
        "price_inr": 1999,
        "prompt_limit": 5000,
        "prompt_window": "month",
        "file_limit": None,
        "file_window": "month",
    },
}


@dataclass(frozen=True)
class VerifiedIdentity:
    uid: str
    email: str | None
    auth_verified: bool


class AuthVerificationError(PermissionError):
    pass


class QuotaExceededError(RuntimeError):
    def __init__(self, message: str, *, metric: str, plan: PlanTier) -> None:
        super().__init__(message)
        self.metric = metric
        self.plan = plan


def _is_usable_env(value: str | None) -> bool:
    cleaned = (value or "").strip()
    if not cleaned:
        return False
    lower = cleaned.lower()
    return not any(marker in lower for marker in _PLACEHOLDER_MARKERS)


def _get_firebase_project_id() -> str | None:
    raw = os.getenv("FIREBASE_PROJECT_ID") or os.getenv("VITE_FIREBASE_PROJECT_ID")
    if _is_usable_env(raw):
        return (raw or "").strip()
    return None


def _is_auth_strictly_required() -> bool:
    raw = (os.getenv("FIREBASE_REQUIRE_AUTH") or "").strip().lower()
    return raw in {"1", "true", "yes", "on"}


def _verify_firebase_id_token(token: str) -> dict[str, Any]:
    try:
        import firebase_admin  # type: ignore[import-not-found]
        from firebase_admin import auth as fb_admin_auth  # type: ignore[import-not-found]

        if not firebase_admin._apps:
            project_id = _get_firebase_project_id()
            if project_id:
                firebase_admin.initialize_app(options={"projectId": project_id})
            else:
                firebase_admin.initialize_app()
        claims = fb_admin_auth.verify_id_token(token)
        if isinstance(claims, dict):
            return claims
    except ImportError:
        pass
    except Exception as exc:
        raise AuthVerificationError("Invalid or expired Firebase authentication token.") from exc

    project_id = _get_firebase_project_id()
    if not project_id:
        raise AuthVerificationError(
            "Server FIREBASE_PROJECT_ID is not configured to verify Bearer tokens."
        )

    try:
        from google.auth.transport import requests as google_requests
        from google.oauth2 import id_token as google_id_token

        claims = google_id_token.verify_firebase_token(
            token,
            google_requests.Request(),
            audience=project_id,
        )
    except Exception as exc:
        raise AuthVerificationError("Invalid or expired Firebase authentication token.") from exc

    if not isinstance(claims, dict):
        raise AuthVerificationError("Malformed authentication token claims.")
    return claims


def resolve_request_identity(
    authorization_header: str | None = None,
    demo_session_header: str | None = None,
) -> VerifiedIdentity:
    raw_auth = (authorization_header or "").strip()
    if raw_auth:
        parts = raw_auth.split(None, 1)
        if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
            raise AuthVerificationError("Authorization header must use Bearer token format.")

        claims = _verify_firebase_id_token(parts[1].strip())
        raw_uid = claims.get("uid") or claims.get("user_id") or claims.get("sub")
        try:
            uid = validate_workspace_uid(str(raw_uid or ""))
        except ValueError as exc:
            raise AuthVerificationError("Authenticated token missing valid user ID.") from exc

        raw_email = claims.get("email")
        email = str(raw_email).strip().lower() if isinstance(raw_email, str) and raw_email.strip() else None
        return VerifiedIdentity(uid=uid, email=email, auth_verified=True)

    if _is_auth_strictly_required():
        raise AuthVerificationError("Sign in with Firebase is required for this endpoint.")

    return VerifiedIdentity(uid="demo-analyst", email=None, auth_verified=False)


def _now_ist() -> datetime:
    return datetime.now(_IST)


def _period_key(window: Literal["day", "month"]) -> str:
    now = _now_ist()
    return now.strftime("%Y-%m-%d") if window == "day" else now.strftime("%Y-%m")


def _connect_usage_db() -> sqlite3.Connection:
    _USAGE_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(_USAGE_DB_PATH), timeout=10.0)
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS user_plans (
            uid TEXT PRIMARY KEY,
            plan TEXT NOT NULL DEFAULT 'free',
            updated_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS usage_counters (
            uid TEXT NOT NULL,
            metric TEXT NOT NULL,
            period_key TEXT NOT NULL,
            used_count INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (uid, metric, period_key)
        )
        """
    )
    conn.commit()
    return conn


def _parse_csv_env(name: str) -> set[str]:
    raw = os.getenv(name) or ""
    return {item.strip() for item in raw.split(",") if item.strip()}


def resolve_user_plan(identity: VerifiedIdentity) -> PlanTier:
    pro_uids = _parse_csv_env("PRO_USER_UIDS")
    if identity.auth_verified and identity.uid in pro_uids:
        return "pro"

    if identity.auth_verified and identity.email:
        pro_emails = {item.lower() for item in _parse_csv_env("PRO_USER_EMAILS")}
        if identity.email.lower() in pro_emails:
            return "pro"

    conn = _connect_usage_db()
    try:
        row = conn.execute(
            "SELECT plan FROM user_plans WHERE uid = ?",
            (identity.uid,),
        ).fetchone()
        if row and row[0] == "pro":
            return "pro"
    finally:
        conn.close()

    return "free"


def _read_counter(
    conn: sqlite3.Connection,
    uid: str,
    metric: Literal["prompts", "files"],
    period_key: str,
) -> int:
    row = conn.execute(
        "SELECT used_count FROM usage_counters WHERE uid = ? AND metric = ? AND period_key = ?",
        (uid, metric, period_key),
    ).fetchone()
    return int(row[0]) if row else 0


def _increment_counter(
    uid: str,
    metric: Literal["prompts", "files"],
    period_key: str,
    delta: int,
) -> int:
    if delta <= 0:
        return 0

    now_iso = _now_ist().isoformat()
    conn = _connect_usage_db()
    try:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute(
            """
            INSERT INTO usage_counters (uid, metric, period_key, used_count, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (uid, metric, period_key) DO UPDATE SET
                used_count = usage_counters.used_count + excluded.used_count,
                updated_at = excluded.updated_at
            """,
            (uid, metric, period_key, delta, now_iso),
        )
        conn.commit()
        return _read_counter(conn, uid, metric, period_key)
    finally:
        conn.close()


def get_usage_status(
    identity: VerifiedIdentity,
    *,
    include_tables: bool = True,
) -> dict[str, Any]:
    plan = resolve_user_plan(identity)
    spec = PLAN_SPECS[plan]
    prompt_key = _period_key(spec["prompt_window"])
    file_key = _period_key(spec["file_window"])

    conn = _connect_usage_db()
    try:
        prompts_used = _read_counter(conn, identity.uid, "prompts", prompt_key)
        files_used = _read_counter(conn, identity.uid, "files", file_key)
    finally:
        conn.close()

    prompt_limit = int(spec["prompt_limit"])
    prompts_remaining = max(0, prompt_limit - prompts_used)

    raw_file_limit = spec["file_limit"]
    file_limit = int(raw_file_limit) if raw_file_limit is not None else None
    files_remaining = (
        None if file_limit is None else max(0, file_limit - files_used)
    )

    payload: dict[str, Any] = {
        "uid": identity.uid,
        "auth_verified": identity.auth_verified,
        "plan": plan,
        "plan_label": spec["label"],
        "price_inr": spec["price_inr"],
        "prompts_used": prompts_used,
        "prompts_limit": prompt_limit,
        "prompts_remaining": prompts_remaining,
        "prompt_window": spec["prompt_window"],
        "files_used": files_used,
        "files_limit": file_limit,
        "files_remaining": files_remaining,
        "file_window": spec["file_window"],
        "unlimited_files": file_limit is None,
    }

    if include_tables:
        raw_tables = list_workspace_tables(identity.uid)
        tables = [
            {
                "table_name": item["table_name"],
                "row_count": item["row_count"],
                "columns": item["columns"],
            }
            for item in raw_tables
        ]
        payload["workspace_ready"] = len(tables) > 0
        payload["tables"] = tables

    return payload


def ensure_prompt_quota(identity: VerifiedIdentity) -> dict[str, Any]:
    status = get_usage_status(identity, include_tables=False)
    if status["prompts_remaining"] <= 0:
        plan: PlanTier = status["plan"]
        limit = status["prompts_limit"]
        window = status["prompt_window"]
        if plan == "free":
            raise QuotaExceededError(
                f"Free Starter limit reached ({limit} prompts/{window}). Upgrade to Business Pro for 5,000 prompts/month.",
                metric="prompts",
                plan=plan,
            )
        raise QuotaExceededError(
            f"Business Pro monthly quota reached ({limit:,} prompts/{window}).",
            metric="prompts",
            plan=plan,
        )
    return status


def record_prompt_usage(identity: VerifiedIdentity, count: int = 1) -> dict[str, Any]:
    plan = resolve_user_plan(identity)
    period = _period_key(PLAN_SPECS[plan]["prompt_window"])
    _increment_counter(identity.uid, "prompts", period, count)
    return get_usage_status(identity, include_tables=False)


def ensure_file_quota(identity: VerifiedIdentity, incoming_count: int) -> dict[str, Any]:
    status = get_usage_status(identity, include_tables=False)
    file_limit = status["files_limit"]
    if file_limit is None:
        return status

    remaining = int(status["files_remaining"] or 0)
    if incoming_count > remaining:
        raise QuotaExceededError(
            f"Free Starter upload limit reached: max {file_limit} files/day allowed ({remaining} remaining today). Upgrade to Business Pro for unlimited uploads.",
            metric="files",
            plan=status["plan"],
        )
    return status


def record_file_usage(identity: VerifiedIdentity, count: int) -> dict[str, Any]:
    plan = resolve_user_plan(identity)
    period = _period_key(PLAN_SPECS[plan]["file_window"])
    _increment_counter(identity.uid, "files", period, count)
    return get_usage_status(identity, include_tables=True)
