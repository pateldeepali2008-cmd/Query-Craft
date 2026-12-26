from __future__ import annotations

import base64
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import sqlite3
import time
from typing import Any, Literal
import urllib.error
import urllib.request

from workspace_db import WORKSPACES_DIR, list_workspace_tables, validate_workspace_uid

PlanTier = Literal["free", "pro"]

_IST = timezone(timedelta(hours=5, minutes=30))
_USAGE_DB_PATH = WORKSPACES_DIR / "_usage.db"
USAGE_DB_PATH = _USAGE_DB_PATH
_DEMO_SESSION_RE = re.compile(r"^demo-[A-Za-z0-9_-]{1,32}$")
_PLACEHOLDER_MARKERS: tuple[str, ...] = ("your_", "changeme", "replace_me", "example")
_DEFAULT_PRO_AMOUNT_PAISE = 199900
_DEFAULT_PRO_DURATION_DAYS = 30
_PRO_PLAN_ALIASES: frozenset[str] = frozenset({"pro", "business_pro"})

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


class BillingConfigError(RuntimeError):
    pass


class BillingRequestError(RuntimeError):
    pass


class WebhookSignatureError(PermissionError):
    pass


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
            plan_tier TEXT NOT NULL DEFAULT 'free',
            status TEXT NOT NULL DEFAULT 'active',
            provider_ref TEXT,
            expires_at TEXT,
            updated_at TEXT NOT NULL
        )
        """
    )

    existing_cols = {
        row[1]
        for row in conn.execute("PRAGMA table_info(user_plans)").fetchall()
    }
    if "plan_tier" not in existing_cols:
        conn.execute(
            "ALTER TABLE user_plans ADD COLUMN plan_tier TEXT NOT NULL DEFAULT 'free'"
        )
        if "plan" in existing_cols:
            conn.execute(
                """
                UPDATE user_plans
                SET plan_tier = COALESCE(NULLIF(plan, ''), 'free')
                WHERE plan IS NOT NULL AND TRIM(plan) != ''
                """
            )
    if "status" not in existing_cols:
        conn.execute(
            "ALTER TABLE user_plans ADD COLUMN status TEXT NOT NULL DEFAULT 'active'"
        )
    if "provider_ref" not in existing_cols:
        conn.execute("ALTER TABLE user_plans ADD COLUMN provider_ref TEXT")
    if "expires_at" not in existing_cols:
        conn.execute("ALTER TABLE user_plans ADD COLUMN expires_at TEXT")
    if "updated_at" not in existing_cols:
        conn.execute(
            "ALTER TABLE user_plans ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''"
        )

    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS billing_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_id TEXT NOT NULL UNIQUE,
            uid TEXT,
            event_type TEXT NOT NULL,
            amount INTEGER,
            currency TEXT,
            processed_at TEXT NOT NULL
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


def init_usage_db() -> Path:
    conn = _connect_usage_db()
    conn.close()
    return _USAGE_DB_PATH.resolve()


@dataclass(frozen=True)
class RazorpayConfig:
    key_id: str | None
    key_secret: str | None
    webhook_secret: str | None
    amount_paise: int = _DEFAULT_PRO_AMOUNT_PAISE
    currency: str = "INR"
    duration_days: int = _DEFAULT_PRO_DURATION_DAYS

    @property
    def checkout_configured(self) -> bool:
        return bool(self.key_id and self.key_secret)

    @property
    def webhook_configured(self) -> bool:
        return bool(self.webhook_secret)


def _read_positive_int_env(name: str, default: int) -> int:
    raw = (os.getenv(name) or "").strip()
    if not raw:
        return default
    try:
        parsed = int(raw)
        return parsed if parsed > 0 else default
    except ValueError:
        return default


def get_razorpay_config() -> RazorpayConfig:
    raw_key_id = os.getenv("RAZORPAY_KEY_ID")
    raw_key_secret = os.getenv("RAZORPAY_KEY_SECRET")
    raw_webhook_secret = os.getenv("RAZORPAY_WEBHOOK_SECRET")
    return RazorpayConfig(
        key_id=raw_key_id.strip() if _is_usable_env(raw_key_id) and raw_key_id else None,
        key_secret=(
            raw_key_secret.strip()
            if _is_usable_env(raw_key_secret) and raw_key_secret
            else None
        ),
        webhook_secret=(
            raw_webhook_secret.strip()
            if _is_usable_env(raw_webhook_secret) and raw_webhook_secret
            else None
        ),
        amount_paise=_read_positive_int_env("RAZORPAY_PLAN_AMOUNT_PAISE", _DEFAULT_PRO_AMOUNT_PAISE),
        currency="INR",
        duration_days=_read_positive_int_env("RAZORPAY_PRO_DURATION_DAYS", _DEFAULT_PRO_DURATION_DAYS),
    )


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _is_plan_expired(expires_at: str | None) -> bool:
    raw = (expires_at or "").strip()
    if not raw:
        return False
    try:
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return True
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    else:
        parsed = parsed.astimezone(timezone.utc)
    return parsed <= _now_utc()


def _parse_csv_env(name: str) -> set[str]:
    raw = os.getenv(name) or ""
    return {item.strip() for item in raw.split(",") if item.strip()}


def resolve_user_plan(identity: VerifiedIdentity) -> PlanTier:
    conn = _connect_usage_db()
    try:
        row = conn.execute(
            "SELECT plan_tier, status, expires_at FROM user_plans WHERE uid = ?",
            (identity.uid,),
        ).fetchone()
        if row:
            plan_tier = str(row[0] or "free").strip().lower()
            status = str(row[1] or "active").strip().lower()
            expires_at = row[2]
            if (
                plan_tier in _PRO_PLAN_ALIASES
                and status == "active"
                and not _is_plan_expired(expires_at)
            ):
                return "pro"
    finally:
        conn.close()

    pro_uids = _parse_csv_env("PRO_USER_UIDS")
    if identity.auth_verified and identity.uid in pro_uids:
        return "pro"

    if identity.auth_verified and identity.email:
        pro_emails = {item.lower() for item in _parse_csv_env("PRO_USER_EMAILS")}
        if identity.email.lower() in pro_emails:
            return "pro"

    return "free"


def create_razorpay_order(
    uid: str,
    *,
    email: str | None = None,
) -> dict[str, Any]:
    safe_uid = validate_workspace_uid(uid)
    cfg = get_razorpay_config()
    if not cfg.checkout_configured or not cfg.key_id or not cfg.key_secret:
        raise BillingConfigError("Razorpay checkout credentials are not configured on the server.")

    receipt = f"qc_{safe_uid[:16]}_{int(time.time())}"[:40]
    notes: dict[str, str] = {
        "uid": safe_uid,
        "plan_tier": "business_pro",
    }
    if email:
        notes["email"] = email[:120]

    body = json.dumps(
        {
            "amount": cfg.amount_paise,
            "currency": cfg.currency,
            "receipt": receipt,
            "notes": notes,
        }
    ).encode("utf-8")

    auth_raw = f"{cfg.key_id}:{cfg.key_secret}".encode("utf-8")
    auth_header = "Basic " + base64.b64encode(auth_raw).decode("ascii")

    req = urllib.request.Request(
        "https://api.razorpay.com/v1/orders",
        data=body,
        headers={
            "Authorization": auth_header,
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            raw_resp = resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        raise BillingRequestError(f"Razorpay order creation failed (HTTP {exc.code}).") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise BillingRequestError("Could not reach Razorpay API to create checkout order.") from exc

    try:
        parsed = json.loads(raw_resp)
    except ValueError as exc:
        raise BillingRequestError("Invalid response payload received from Razorpay.") from exc

    order_id = str(parsed.get("id") or "").strip()
    if not order_id:
        raise BillingRequestError("Razorpay order response did not include an order ID.")

    amount = int(parsed.get("amount") or cfg.amount_paise)
    currency = str(parsed.get("currency") or cfg.currency)
    return {
        "order_id": order_id,
        "amount": amount,
        "currency": currency,
        "key_id": cfg.key_id,
        "plan_tier": "business_pro",
    }


def verify_razorpay_webhook_signature(
    raw_body: bytes,
    signature_header: str | None,
    webhook_secret: str | None = None,
) -> bool:
    secret = (
        webhook_secret.strip()
        if isinstance(webhook_secret, str) and webhook_secret.strip()
        else get_razorpay_config().webhook_secret
    )
    if not secret:
        raise BillingConfigError("RAZORPAY_WEBHOOK_SECRET is not configured on the server.")

    received = (signature_header or "").strip().lower()
    if not received or not raw_body:
        return False

    expected = hmac.new(
        secret.encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest().lower()
    return hmac.compare_digest(expected, received)


def _extract_webhook_entities(payload: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    nested = payload.get("payload")
    if not isinstance(nested, dict):
        return {}, {}, {}
    payment_wrap = nested.get("payment")
    refund_wrap = nested.get("refund")
    order_wrap = nested.get("order")
    payment_entity = (
        payment_wrap.get("entity")
        if isinstance(payment_wrap, dict) and isinstance(payment_wrap.get("entity"), dict)
        else {}
    )
    refund_entity = (
        refund_wrap.get("entity")
        if isinstance(refund_wrap, dict) and isinstance(refund_wrap.get("entity"), dict)
        else {}
    )
    order_entity = (
        order_wrap.get("entity")
        if isinstance(order_wrap, dict) and isinstance(order_wrap.get("entity"), dict)
        else {}
    )
    return payment_entity, refund_entity, order_entity


def _extract_uid_from_notes(
    payload: dict[str, Any],
    payment_entity: dict[str, Any],
    refund_entity: dict[str, Any],
    order_entity: dict[str, Any],
) -> str | None:
    for container in (payment_entity, refund_entity, order_entity, payload):
        notes = container.get("notes")
        if isinstance(notes, dict):
            raw_uid = notes.get("uid")
            if isinstance(raw_uid, str) and raw_uid.strip():
                try:
                    return validate_workspace_uid(raw_uid.strip())
                except ValueError:
                    pass
    raw_top_uid = payload.get("uid")
    if isinstance(raw_top_uid, str) and raw_top_uid.strip():
        try:
            return validate_workspace_uid(raw_top_uid.strip())
        except ValueError:
            pass
    return None


def _upsert_user_plan_tx(
    conn: sqlite3.Connection,
    *,
    uid: str,
    plan_tier: str,
    status: str,
    provider_ref: str | None,
    expires_at: str | None,
    updated_at: str,
) -> None:
    conn.execute(
        """
        INSERT INTO user_plans (uid, plan_tier, status, provider_ref, expires_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (uid) DO UPDATE SET
            plan_tier = excluded.plan_tier,
            status = excluded.status,
            provider_ref = COALESCE(excluded.provider_ref, user_plans.provider_ref),
            expires_at = excluded.expires_at,
            updated_at = excluded.updated_at
        """,
        (uid, plan_tier, status, provider_ref, expires_at, updated_at),
    )


def process_razorpay_webhook_event(
    payload: dict[str, Any],
    *,
    header_event_id: str | None = None,
) -> dict[str, Any]:
    event_type = str(payload.get("event") or "").strip()
    if not event_type:
        raise ValueError("Webhook payload missing 'event' field.")

    payment_entity, refund_entity, order_entity = _extract_webhook_entities(payload)
    payment_id = str(payment_entity.get("id") or "").strip() or None
    refund_id = str(refund_entity.get("id") or "").strip() or None
    order_id = str(
        payment_entity.get("order_id")
        or order_entity.get("id")
        or ""
    ).strip() or None

    primary_entity_id = refund_id or payment_id or order_id or ""
    raw_event_id = (
        (header_event_id or "").strip()
        or str(payload.get("event_id") or "").strip()
        or str(payload.get("id") or "").strip()
    )
    if raw_event_id:
        event_id = raw_event_id
    elif primary_entity_id:
        event_id = f"{event_type}:{primary_entity_id}"
    else:
        digest = hashlib.sha256(
            json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
        ).hexdigest()[:24]
        event_id = f"{event_type}:{digest}"

    uid = _extract_uid_from_notes(payload, payment_entity, refund_entity, order_entity)
    provider_ref = refund_id or payment_id or order_id
    lookup_refs = [ref for ref in (payment_id, order_id, refund_id) if ref]

    raw_amount = refund_entity.get("amount") or payment_entity.get("amount") or order_entity.get("amount")
    amount: int | None
    try:
        amount = int(raw_amount) if raw_amount is not None else None
    except (TypeError, ValueError):
        amount = None

    raw_currency = (
        refund_entity.get("currency")
        or payment_entity.get("currency")
        or order_entity.get("currency")
    )
    currency = str(raw_currency).strip().upper() if isinstance(raw_currency, str) and raw_currency.strip() else None

    now_utc = _now_utc()
    now_iso = now_utc.isoformat()
    cfg = get_razorpay_config()

    conn = _connect_usage_db()
    try:
        conn.execute("BEGIN IMMEDIATE")

        if uid is None and lookup_refs:
            placeholders = ", ".join("?" for _ in lookup_refs)
            row = conn.execute(
                f"SELECT uid FROM user_plans WHERE provider_ref IN ({placeholders}) LIMIT 1",
                tuple(lookup_refs),
            ).fetchone()
            if row and isinstance(row[0], str):
                uid = row[0]

        try:
            conn.execute(
                """
                INSERT INTO billing_events (event_id, uid, event_type, amount, currency, processed_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (event_id, uid, event_type, amount, currency, now_iso),
            )
        except sqlite3.IntegrityError:
            conn.rollback()
            return {
                "ok": True,
                "duplicate": True,
                "event_id": event_id,
                "event_type": event_type,
                "uid": uid,
            }

        if uid:
            if event_type == "payment.captured":
                expires_at = (now_utc + timedelta(days=cfg.duration_days)).isoformat()
                _upsert_user_plan_tx(
                    conn,
                    uid=uid,
                    plan_tier="business_pro",
                    status="active",
                    provider_ref=payment_id or order_id,
                    expires_at=expires_at,
                    updated_at=now_iso,
                )
            elif event_type == "payment.failed":
                existing = conn.execute(
                    "SELECT plan_tier, status, expires_at FROM user_plans WHERE uid = ?",
                    (uid,),
                ).fetchone()
                has_active_pro = bool(
                    existing
                    and str(existing[0] or "").strip().lower() in _PRO_PLAN_ALIASES
                    and str(existing[1] or "").strip().lower() == "active"
                    and not _is_plan_expired(existing[2])
                )
                if not has_active_pro:
                    _upsert_user_plan_tx(
                        conn,
                        uid=uid,
                        plan_tier="free",
                        status="failed",
                        provider_ref=payment_id or order_id,
                        expires_at=None,
                        updated_at=now_iso,
                    )
            elif event_type == "refund.processed":
                _upsert_user_plan_tx(
                    conn,
                    uid=uid,
                    plan_tier="free",
                    status="refunded",
                    provider_ref=provider_ref,
                    expires_at=now_iso,
                    updated_at=now_iso,
                )

        conn.commit()
        return {
            "ok": True,
            "duplicate": False,
            "event_id": event_id,
            "event_type": event_type,
            "uid": uid,
        }
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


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
