from __future__ import annotations

import json
import logging
import os
from pathlib import Path
import re
from typing import Any, Literal
import urllib.error
import urllib.request

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from ai_analyst import (
    AIAnalystError,
    DEFAULT_SCHEMA_CONTEXT,
    ENGINE_NAME,
    _invoke_bedrock_converse,
    _normalize_records,
    analyze_query,
    analyze_workspace_query,
    build_sql_system_prompt,
    build_sql_user_prompt,
    build_summary_prompt,
    build_workspace_sql_system_prompt,
    build_workspace_sql_user_prompt,
    extract_sql_candidate,
    recommend_chart,
)
from db_connector import run_safe_query
from sql_guardrail import SQLGuardrailError, check_sql
from usage_quota import (
    AuthVerificationError,
    BillingConfigError,
    BillingRequestError,
    QuotaExceededError,
    RazorpayConfig,
    VerifiedIdentity,
    create_razorpay_order,
    ensure_file_quota,
    ensure_prompt_quota,
    get_razorpay_config,
    get_usage_status,
    init_usage_db,
    process_razorpay_webhook_event,
    record_file_usage,
    record_prompt_usage,
    resolve_request_identity,
    verify_razorpay_webhook_signature,
)
from workspace_db import (
    WorkspaceDBError,
    WorkspaceSQLGuardrailError,
    WorkspaceTableNotFoundError,
    delete_workspace_table,
    get_workspace_schema,
    has_workspace_tables,
    ingest_uploaded_files,
    list_workspace_tables,
    run_workspace_query,
)

_BASE_DIR = Path(__file__).resolve().parent
load_dotenv(dotenv_path=_BASE_DIR / ".env", override=False)

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("qura-backend")

_DEFAULT_CORS_ORIGINS: tuple[str, ...] = (
    "http://localhost:8443",
    "http://127.0.0.1:8443",
)
_VALID_CHARTS: frozenset[str] = frozenset({"bar", "line", "pie", "none"})
_DEFAULT_GEMINI_MODEL = "gemini-2.5-flash"
_GEMINI_TIMEOUT_SECONDS = 15

_MUTATING_SQL_VERB_RE = re.compile(
    r"\b(?:drop|delete|truncate|insert|alter|grant|revoke|exec|execute|outfile|dumpfile)\b"
    r"|\b(?:update|create|replace)\s+(?:table|database|schema|view|index|cars?|customers?|employees?|orders?|payments?|rows?|records?)\b"
    r"|\binto\s+(?:outfile|dumpfile)\b"
    r"|\b(?:sleep|benchmark|load_file)\s*\("
    r"|\b(?:mysql|information_schema|performance_schema|sys)\.",
    re.IGNORECASE,
)
_RAW_SQL_PREFIX_RE = re.compile(
    r"^\s*(?:select|with|insert|update|delete|drop|alter|create|truncate|replace|grant|revoke|show|describe|explain|call|exec)\b",
    re.IGNORECASE,
)
_HINGLISH_RE = re.compile(
    r"\b(hinglish|baat|kare|karen|karo|kya|kaise|kaisa|kaisi|batao|bataiye|aur|acha|accha|thik|theek|samajh|bolo|haan|nahi|nhi|bhai|yaar|hoon|hai|hain|shukriya|dhanyavaad|namaste|namaskar)\b",
    re.IGNORECASE,
)
_DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
_PLACEHOLDER_MARKERS: tuple[str, ...] = (
    "your_",
    "changeme",
    "replace_me",
    "example",
)


def _build_cors_origins() -> list[str]:
    origins: list[str] = list(_DEFAULT_CORS_ORIGINS)
    raw_extra = os.getenv("CORS_ORIGINS", "")
    for item in raw_extra.split(","):
        cleaned = item.strip().rstrip("/")
        if cleaned and cleaned not in origins:
            origins.append(cleaned)
    return origins


def _is_configured_value(value: str | None) -> bool:
    cleaned = (value or "").strip()
    if not cleaned:
        return False
    lower = cleaned.lower()
    return not any(lower.startswith(marker) or marker in lower for marker in _PLACEHOLDER_MARKERS)


def _get_gemini_settings() -> tuple[str, str] | None:
    api_key = os.getenv("GEMINI_API_KEY")
    if not _is_configured_value(api_key):
        return None
    model = (os.getenv("GEMINI_MODEL") or os.getenv("GEMINI_STT_MODEL") or _DEFAULT_GEMINI_MODEL).strip()
    return api_key.strip(), model or _DEFAULT_GEMINI_MODEL


def _has_bedrock_env_hint() -> bool:
    access_key = os.getenv("AWS_ACCESS_KEY_ID")
    secret_key = os.getenv("AWS_SECRET_ACCESS_KEY")
    return _is_configured_value(access_key) and _is_configured_value(secret_key)


def _load_optional_s3_schema() -> str | None:
    bucket = (os.getenv("S3_SCHEMA_BUCKET") or "").strip()
    key = (os.getenv("S3_SCHEMA_KEY") or "").strip()
    if not bucket or not key:
        return None

    try:
        import boto3
        from botocore.config import Config

        region = (
            os.getenv("AWS_REGION")
            or os.getenv("AWS_DEFAULT_REGION")
            or "ap-southeast-2"
        ).strip()
        client_kwargs: dict[str, Any] = {
            "service_name": "s3",
            "region_name": region,
            "config": Config(connect_timeout=5, read_timeout=10),
        }
        access_key = (os.getenv("AWS_ACCESS_KEY_ID") or "").strip()
        secret_key = (os.getenv("AWS_SECRET_ACCESS_KEY") or "").strip()
        session_token = (os.getenv("AWS_SESSION_TOKEN") or "").strip()
        if access_key and secret_key:
            client_kwargs["aws_access_key_id"] = access_key
            client_kwargs["aws_secret_access_key"] = secret_key
            if session_token:
                client_kwargs["aws_session_token"] = session_token

        s3 = boto3.client(**client_kwargs)
        obj = s3.get_object(Bucket=bucket, Key=key)
        text = obj["Body"].read().decode("utf-8", errors="replace").strip()
        return text or None
    except Exception as exc:
        logger.warning("Optional S3 schema load skipped (%s)", type(exc).__name__)
        return None


def _invoke_gemini_text(
    *,
    system_prompt: str,
    user_prompt: str,
    temperature: float = 0.0,
    max_tokens: int = 512,
) -> str:
    settings = _get_gemini_settings()
    if not settings:
        raise AIAnalystError("Gemini API key is not configured.")

    api_key, model = settings
    endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    payload = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": {
            "temperature": temperature,
            "maxOutputTokens": max_tokens,
        },
    }
    req = urllib.request.Request(
        endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "x-goog-api-key": api_key,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=_GEMINI_TIMEOUT_SECONDS) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        raise AIAnalystError(f"Gemini request failed (HTTP {exc.code}).") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise AIAnalystError("Gemini request could not complete.") from exc

    try:
        data = json.loads(raw)
        candidates = data.get("candidates") or []
        parts = ((candidates[0].get("content") or {}).get("parts") or []) if candidates else []
        text = "".join(
            part.get("text", "")
            for part in parts
            if isinstance(part, dict)
        ).strip()
    except (ValueError, IndexError, KeyError, TypeError) as exc:
        raise AIAnalystError("Invalid response payload from Gemini.") from exc

    if not text:
        raise AIAnalystError("Gemini returned an empty response.")
    return text


def _analyze_with_gemini(
    question: str,
    schema_context: str | None = None,
    *,
    workspace_uid: str | None = None,
) -> dict[str, Any]:
    is_workspace = bool(workspace_uid and has_workspace_tables(workspace_uid))
    if is_workspace and workspace_uid is not None:
        effective_schema = schema_context.strip() if schema_context and schema_context.strip() else get_workspace_schema(workspace_uid)
        sys_sql_prompt = build_workspace_sql_system_prompt(effective_schema)
        usr_sql_prompt = build_workspace_sql_user_prompt(question)
    else:
        effective_schema = (
            schema_context.strip()
            if isinstance(schema_context, str) and schema_context.strip()
            else DEFAULT_SCHEMA_CONTEXT
        )
        sys_sql_prompt = build_sql_system_prompt(effective_schema)
        usr_sql_prompt = build_sql_user_prompt(question)

    raw_sql = _invoke_gemini_text(
        system_prompt=sys_sql_prompt,
        user_prompt=usr_sql_prompt,
        temperature=0.0,
        max_tokens=512,
    )
    candidate_sql = extract_sql_candidate(raw_sql)
    validation = check_sql(candidate_sql)
    if not validation.is_valid or not validation.sanitized_sql:
        raise AIAnalystError(
            f"Generated SQL blocked by read-only guardrail: {validation.reason}"
        )

    safe_sql = validation.sanitized_sql
    try:
        df = (
            run_workspace_query(workspace_uid, safe_sql)
            if is_workspace and workspace_uid is not None
            else run_safe_query(safe_sql)
        )
    except WorkspaceSQLGuardrailError as exc:
        raise AIAnalystError(str(exc)) from exc
    except (WorkspaceDBError, FileNotFoundError, ValueError):
        raise
    except Exception as exc:
        raise AIAnalystError(f"Database query execution failed ({type(exc).__name__}).") from exc

    records = _normalize_records(df)
    chart_type = recommend_chart(records, sql=safe_sql, question=question)
    if not records:
        summary = (
            "No matching records were found in your uploaded dataset for this question."
            if is_workspace
            else "No matching records were found in the showroom database for this question."
        )
    else:
        sys_prompt, usr_prompt = build_summary_prompt(
            question,
            safe_sql,
            records,
            analyst_role=(
                "business data analyst for the user's uploaded workspace dataset"
                if is_workspace
                else "car showroom business analyst"
            ),
        )
        summary = _invoke_gemini_text(
            system_prompt=sys_prompt,
            user_prompt=usr_prompt,
            temperature=0.0,
            max_tokens=300,
        )

    return {
        "engine": ENGINE_NAME,
        "summary": summary.strip(),
        "recommended_chart": chart_type,
        "sql": safe_sql,
        "data": records,
    }


def _assert_safe_question_or_raise(question: str) -> None:
    if _RAW_SQL_PREFIX_RE.match(question):
        validation = check_sql(question)
        if not validation.is_valid:
            raise HTTPException(
                status_code=400,
                detail=f"Read-only SQL guardrail blocked this request: {validation.reason}",
            )
    if _MUTATING_SQL_VERB_RE.search(question):
        raise HTTPException(
            status_code=400,
            detail="Read-only SQL guardrail blocked this request: only safe SELECT analytics queries are permitted.",
        )


def _is_guardrail_rejection(message: str) -> bool:
    lower = message.lower()
    return any(
        token in lower
        for token in (
            "guardrail",
            "blocked",
            "not allowed",
            "not permitted",
            "read-only",
            "non-empty",
            "cannot answer",
            "data modification",
            "not supported",
        )
    )


def _normalize_query_contract(raw: dict[str, Any]) -> dict[str, Any]:
    sql = str(raw.get("sql") or "").strip()
    if sql:
        validation = check_sql(sql)
        if not validation.is_valid or not validation.sanitized_sql:
            raise HTTPException(
                status_code=400,
                detail=f"Generated SQL blocked by read-only guardrail: {validation.reason}",
            )
        sql = validation.sanitized_sql

    chart = str(raw.get("recommended_chart") or "none").strip().lower()
    if chart not in _VALID_CHARTS:
        chart = "none"

    data = raw.get("data")
    safe_data = data if isinstance(data, list) else []

    return {
        "engine": str(raw.get("engine") or ENGINE_NAME),
        "summary": str(raw.get("summary") or "").strip(),
        "recommended_chart": chart,
        "sql": sql,
        "data": safe_data,
    }


def _should_use_workspace(
    uid: str,
    dataset: Literal["auto", "workspace", "showroom"],
) -> bool:
    if dataset == "showroom":
        return False

    if not has_workspace_tables(uid):
        raise HTTPException(
            status_code=400,
            detail="Upload CSV/Excel first — no dataset exists in your workspace yet.",
        )

    return True


def _execute_analytics_pipeline(
    question: str,
    schema_context: str | None,
    *,
    workspace_uid: str | None = None,
) -> dict[str, Any]:
    is_workspace = bool(workspace_uid and has_workspace_tables(workspace_uid))
    resolved_schema = (
        get_workspace_schema(workspace_uid)
        if is_workspace and workspace_uid is not None
        else (schema_context or _load_optional_s3_schema())
    )
    bedrock_error: AIAnalystError | None = None

    if _has_bedrock_env_hint() or _get_gemini_settings() is None:
        try:
            result = (
                analyze_workspace_query(question, workspace_uid)
                if is_workspace and workspace_uid is not None
                else analyze_query(question, schema_context=resolved_schema)
            )
            return _normalize_query_contract(result)
        except AIAnalystError as exc:
            if _is_guardrail_rejection(str(exc)):
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            bedrock_error = exc
        except (SQLGuardrailError, WorkspaceSQLGuardrailError, ValueError) as exc:
            if "guardrail" in str(exc).lower() or "blocked" in str(exc).lower():
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            raise HTTPException(
                status_code=503,
                detail="Database configuration is missing or unavailable.",
            ) from exc

    if _get_gemini_settings() is not None:
        try:
            result = _analyze_with_gemini(
                question,
                schema_context=resolved_schema,
                workspace_uid=workspace_uid if is_workspace else None,
            )
            return _normalize_query_contract(result)
        except AIAnalystError as exc:
            if _is_guardrail_rejection(str(exc)):
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            logger.warning("Gemini analytics fallback failed (%s)", type(exc).__name__)
        except (SQLGuardrailError, WorkspaceSQLGuardrailError, ValueError) as exc:
            if "guardrail" in str(exc).lower() or "blocked" in str(exc).lower():
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            raise HTTPException(
                status_code=503,
                detail="Database configuration is missing or unavailable.",
            ) from exc

    if bedrock_error is not None:
        logger.warning("Analytics pipeline unavailable: %s", type(bedrock_error).__name__)
    raise HTTPException(
        status_code=503,
        detail="Analytics engine or database is currently unavailable. Check server configuration.",
    )


def _fallback_chat_reply(message: str, language_hint: str | None = None) -> str:
    trimmed = message.strip()
    if _DEVANAGARI_RE.search(trimmed) or language_hint == "hi":
        return (
            "नमस्ते! मैं QURA AI हूँ — आपका AI डेटा एनालिस्ट। "
            "अपनी CSV या Excel फ़ाइल अपलोड करें (दुकान, फ़ार्मेसी, कॉलेज, रिटेल या वित्त डेटा) और बिक्री, स्टॉक, फीस या ट्रेंड से जुड़े सवाल पूछें।"
        )
    if _HINGLISH_RE.search(trimmed) or language_hint == "hinglish":
        return (
            "Hello! Main QURA AI hoon — aapka read-only business data analyst. "
            "Apni CSV ya Excel file upload karein (retail, pharmacy, wholesale, ya college data) aur sales, stock, fees, ya trends ke baare mein poochhein."
        )
    return (
        "Hello! I'm QURA AI, your read-only business data analyst. "
        "Upload a CSV or Excel file (retail, wholesale, pharmacy, college, or operations data) and ask about sales, inventory, fees, or trends."
    )


def _run_chat_pipeline(
    message: str,
    language_hint: str | None = None,
) -> str:
    cleaned = message.strip()
    if not cleaned:
        return _fallback_chat_reply("", language_hint)

    chat_system = (
        f"You are {ENGINE_NAME}, a helpful, concise, read-only business analytics assistant "
        "for CSV/Excel spreadsheets across retail, wholesale, pharmacy, education, and operations. "
        "Reply briefly (1-3 sentences) matching the user's language (English, Hindi, or Hinglish). "
        "Never invent metrics or execute database writes."
    )
    user_prompt = cleaned if not language_hint else f"[Preferred language: {language_hint}]\n{cleaned}"

    if _get_gemini_settings() is not None:
        try:
            return _invoke_gemini_text(
                system_prompt=chat_system,
                user_prompt=user_prompt,
                temperature=0.3,
                max_tokens=220,
            )
        except AIAnalystError as exc:
            logger.warning("Gemini chat fallback triggered (%s)", type(exc).__name__)

    if _has_bedrock_env_hint():
        try:
            return _invoke_bedrock_converse(
                system_prompt=chat_system,
                user_prompt=user_prompt,
                temperature=0.3,
                max_tokens=220,
            )
        except AIAnalystError as exc:
            logger.warning("Bedrock chat fallback triggered (%s)", type(exc).__name__)

    return _fallback_chat_reply(cleaned, language_hint)


def _resolve_identity_or_401(
    authorization: str | None,
    x_demo_session: str | None,
) -> VerifiedIdentity:
    try:
        return resolve_request_identity(authorization, x_demo_session)
    except AuthVerificationError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


class QueryRequest(BaseModel):
    question: str = ""
    schema_context: str | None = None
    dataset: Literal["auto", "workspace", "showroom"] = "workspace"


class QueryResponse(BaseModel):
    engine: str
    summary: str
    recommended_chart: Literal["bar", "line", "pie", "none"]
    sql: str
    data: list[dict[str, Any]]


class ChatRequest(BaseModel):
    message: str = ""
    question: str = ""
    language: str | None = None
    dataset: Literal["auto", "workspace", "showroom"] = "auto"


class ChatResponse(BaseModel):
    reply: str


class FeedbackRequest(BaseModel):
    rating: str | None = None
    comment: str | None = None
    reasons: list[str] | None = None
    chatId: str | None = None
    messageId: str | None = None
    mode: str | None = None
    question: str | None = None
    sql: str | None = None
    updatedAt: int | None = None


class FeedbackResponse(BaseModel):
    ok: bool


def _get_razorpay_settings() -> RazorpayConfig:
    return get_razorpay_config()


app = FastAPI(title="QURA AI Backend")


@app.on_event("startup")
def _initialize_usage_and_billing_db() -> None:
    db_path = init_usage_db()
    razorpay_cfg = _get_razorpay_settings()
    logger.info(
        "Billing/usage SQLite initialized at %s (razorpay_checkout=%s, razorpay_webhook=%s)",
        db_path,
        razorpay_cfg.checkout_configured,
        razorpay_cfg.webhook_configured,
    )

app.add_middleware(
    CORSMiddleware,
    allow_origins=_build_cors_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(Exception)
async def _unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    logger.error("Unhandled error on %s (%s)", request.url.path, type(exc).__name__)
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error."},
    )


@app.get("/health")
async def health_check() -> dict[str, str]:
    return {"status": "ok", "service": "qura-backend"}


@app.get("/usage")
async def usage_endpoint(
    authorization: str | None = Header(default=None),
    x_demo_session: str | None = Header(default=None),
) -> dict[str, Any]:
    identity = _resolve_identity_or_401(authorization, x_demo_session)
    return await run_in_threadpool(get_usage_status, identity, include_tables=True)


@app.post("/api/billing/checkout")
async def billing_checkout_endpoint(
    authorization: str | None = Header(default=None),
    x_demo_session: str | None = Header(default=None),
) -> dict[str, Any]:
    identity = _resolve_identity_or_401(authorization, x_demo_session)
    if not identity.auth_verified:
        raise HTTPException(
            status_code=401,
            detail="Please sign in with Firebase before upgrading to Business Pro.",
        )

    try:
        return await run_in_threadpool(
            create_razorpay_order,
            identity.uid,
            email=identity.email,
        )
    except BillingConfigError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except BillingRequestError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/billing/webhook")
async def billing_webhook_endpoint(
    request: Request,
    x_razorpay_signature: str | None = Header(default=None, alias="X-Razorpay-Signature"),
    x_razorpay_event_id: str | None = Header(default=None, alias="X-Razorpay-Event-Id"),
) -> dict[str, Any]:
    raw_body = await request.body()
    try:
        is_valid_sig = verify_razorpay_webhook_signature(raw_body, x_razorpay_signature)
    except BillingConfigError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    if not is_valid_sig:
        raise HTTPException(status_code=400, detail="Invalid Razorpay webhook signature.")

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Invalid JSON webhook payload.") from exc

    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Webhook payload must be a JSON object.")

    try:
        return await run_in_threadpool(
            process_razorpay_webhook_event,
            payload,
            header_event_id=x_razorpay_event_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/upload")
async def upload_workspace_files(
    files: list[UploadFile] = File(...),
    mode: Literal["replace", "append"] = Form("replace"),
    authorization: str | None = Header(default=None),
    x_demo_session: str | None = Header(default=None),
) -> dict[str, Any]:
    identity = _resolve_identity_or_401(authorization, x_demo_session)
    if not files:
        raise HTTPException(
            status_code=400,
            detail="Please attach at least one CSV or Excel file.",
        )

    try:
        await run_in_threadpool(ensure_file_quota, identity, len(files))
    except QuotaExceededError as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc

    file_payloads: list[tuple[str, bytes]] = []
    for upload in files:
        raw_bytes = await upload.read()
        file_payloads.append((upload.filename or "dataset.csv", raw_bytes))

    try:
        ingested = await run_in_threadpool(
            ingest_uploaded_files,
            identity.uid,
            file_payloads,
            mode=mode,
        )
    except WorkspaceDBError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    usage = await run_in_threadpool(record_file_usage, identity, len(file_payloads))
    return {
        "ok": True,
        "uid": identity.uid,
        "ingested": ingested,
        "tables": usage.get("tables", []),
        "usage": usage,
    }


@app.delete("/api/workspace/tables/{table_name}")
async def remove_workspace_table(
    table_name: str,
    authorization: str | None = Header(default=None),
    x_demo_session: str | None = Header(default=None),
) -> dict[str, Any]:
    identity = _resolve_identity_or_401(authorization, x_demo_session)
    try:
        await run_in_threadpool(delete_workspace_table, identity.uid, table_name)
    except (WorkspaceTableNotFoundError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except WorkspaceDBError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    usage = await run_in_threadpool(get_usage_status, identity, include_tables=True)
    return {
        "ok": True,
        "deleted_table": table_name,
        "tables": usage.get("tables", []),
        "usage": usage,
    }


@app.post("/api/query", response_model=QueryResponse)
async def query_analytics(
    payload: QueryRequest,
    authorization: str | None = Header(default=None),
    x_demo_session: str | None = Header(default=None),
) -> dict[str, Any]:
    question = payload.question.strip()
    if not question:
        raise HTTPException(
            status_code=400,
            detail="Please provide a non-empty analytics question.",
        )

    _assert_safe_question_or_raise(question)
    identity = _resolve_identity_or_401(authorization, x_demo_session)

    use_workspace = await run_in_threadpool(
        _should_use_workspace,
        identity.uid,
        payload.dataset,
    )

    try:
        await run_in_threadpool(ensure_prompt_quota, identity)
    except QuotaExceededError as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc

    result = await run_in_threadpool(
        _execute_analytics_pipeline,
        question,
        payload.schema_context,
        workspace_uid=identity.uid if use_workspace else None,
    )
    await run_in_threadpool(record_prompt_usage, identity, 1)
    return result


@app.post("/api/showroom/query", response_model=QueryResponse)
async def query_legacy_showroom(
    payload: QueryRequest,
    authorization: str | None = Header(default=None),
    x_demo_session: str | None = Header(default=None),
) -> dict[str, Any]:
    question = payload.question.strip()
    if not question:
        raise HTTPException(
            status_code=400,
            detail="Please provide a non-empty analytics question.",
        )

    _assert_safe_question_or_raise(question)
    identity = _resolve_identity_or_401(authorization, x_demo_session)

    try:
        await run_in_threadpool(ensure_prompt_quota, identity)
    except QuotaExceededError as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc

    result = await run_in_threadpool(
        _execute_analytics_pipeline,
        question,
        payload.schema_context,
        workspace_uid=None,
    )
    await run_in_threadpool(record_prompt_usage, identity, 1)
    return result


@app.post("/api/chat")
async def chat_endpoint(
    payload: ChatRequest,
    authorization: str | None = Header(default=None),
    x_demo_session: str | None = Header(default=None),
) -> dict[str, Any]:
    text = (payload.message or payload.question).strip()
    identity = _resolve_identity_or_401(authorization, x_demo_session)

    force_workspace = payload.dataset == "workspace"
    has_active_workspace = await run_in_threadpool(has_workspace_tables, identity.uid)

    if (force_workspace or (payload.dataset != "showroom" and has_active_workspace)) and text:
        if not has_active_workspace:
            raise HTTPException(
                status_code=400,
                detail="Upload CSV/Excel first — no dataset exists in your workspace yet.",
            )
        _assert_safe_question_or_raise(text)
        try:
            await run_in_threadpool(ensure_prompt_quota, identity)
        except QuotaExceededError as exc:
            raise HTTPException(status_code=429, detail=str(exc)) from exc

        result = await run_in_threadpool(
            _execute_analytics_pipeline,
            text,
            None,
            workspace_uid=identity.uid,
        )
        await run_in_threadpool(record_prompt_usage, identity, 1)
        return {
            "reply": result["summary"],
            **result,
        }

    reply = await run_in_threadpool(_run_chat_pipeline, text, payload.language)
    return {"reply": reply}


@app.post("/api/feedback", response_model=FeedbackResponse)
async def feedback_endpoint(payload: FeedbackRequest) -> dict[str, bool]:
    rating = (payload.rating or "").strip().lower() or "unspecified"
    comment_len = len((payload.comment or "").strip())
    reason_count = len(payload.reasons or [])
    logger.info(
        "Feedback recorded (rating=%s, reasons=%d, comment_chars=%d)",
        rating,
        reason_count,
        comment_len,
    )
    return {"ok": True}
