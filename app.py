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
from fastapi import FastAPI, HTTPException, Request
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
    build_sql_system_prompt,
    build_sql_user_prompt,
    build_summary_prompt,
    extract_sql_candidate,
    recommend_chart,
)
from db_connector import run_safe_query
from sql_guardrail import SQLGuardrailError, check_sql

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
) -> dict[str, Any]:
    effective_schema = (
        schema_context.strip()
        if isinstance(schema_context, str) and schema_context.strip()
        else DEFAULT_SCHEMA_CONTEXT
    )
    raw_sql = _invoke_gemini_text(
        system_prompt=build_sql_system_prompt(effective_schema),
        user_prompt=build_sql_user_prompt(question),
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
        df = run_safe_query(safe_sql)
    except ValueError:
        raise
    except Exception as exc:
        raise AIAnalystError(f"Database query execution failed ({type(exc).__name__}).") from exc

    records = _normalize_records(df)
    chart_type = recommend_chart(records, sql=safe_sql, question=question)
    if not records:
        summary = "No matching records were found in the showroom database for this question."
    else:
        sys_prompt, usr_prompt = build_summary_prompt(question, safe_sql, records)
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


def _execute_analytics_pipeline(question: str, schema_context: str | None) -> dict[str, Any]:
    resolved_schema = schema_context or _load_optional_s3_schema()
    bedrock_error: AIAnalystError | None = None

    if _has_bedrock_env_hint() or _get_gemini_settings() is None:
        try:
            result = analyze_query(question, schema_context=resolved_schema)
            return _normalize_query_contract(result)
        except AIAnalystError as exc:
            if _is_guardrail_rejection(str(exc)):
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            bedrock_error = exc
        except (SQLGuardrailError, ValueError) as exc:
            if "guardrail" in str(exc).lower() or "blocked" in str(exc).lower():
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            raise HTTPException(
                status_code=503,
                detail="Database configuration is missing or unavailable.",
            ) from exc

    if _get_gemini_settings() is not None:
        try:
            result = _analyze_with_gemini(question, schema_context=resolved_schema)
            return _normalize_query_contract(result)
        except AIAnalystError as exc:
            if _is_guardrail_rejection(str(exc)):
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            logger.warning("Gemini analytics fallback failed (%s)", type(exc).__name__)
        except (SQLGuardrailError, ValueError) as exc:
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
            "नमस्ते! मैं QURA AI हूँ — आपका रीड-ओनली शोरूम डेटा एनालिस्ट। "
            "आप कारों की कीमत, मासिक बिक्री ट्रेंड, भुगतान स्टेटस या ग्राहकों से जुड़े सवाल पूछ सकते हैं।"
        )
    if _HINGLISH_RE.search(trimmed) or language_hint == "hinglish":
        return (
            "Hello! Main QURA AI hoon — aapka read-only car showroom data analyst. "
            "Aap cars, monthly sales trend, payment share, ya Indore customers ke baare mein pooch sakte ho."
        )
    return (
        "Hello! I'm QURA AI, your read-only car showroom analytics assistant. "
        "Ask me about showroom cars, monthly sales trends, payment breakdowns, employees, or customers."
    )


def _run_chat_pipeline(
    message: str,
    language_hint: str | None = None,
) -> str:
    cleaned = message.strip()
    if not cleaned:
        return _fallback_chat_reply("", language_hint)

    chat_system = (
        f"You are {ENGINE_NAME}, a helpful, concise, read-only car showroom analytics assistant. "
        "Reply briefly (1-3 sentences) matching the user's language (English, Hindi, or Hinglish). "
        "Never invent showroom metrics or execute database writes."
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


class QueryRequest(BaseModel):
    question: str = ""
    schema_context: str | None = None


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


app = FastAPI(title="QURA AI Backend")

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


@app.post("/api/query", response_model=QueryResponse)
async def query_analytics(payload: QueryRequest) -> dict[str, Any]:
    question = payload.question.strip()
    if not question:
        raise HTTPException(
            status_code=400,
            detail="Please provide a non-empty showroom analytics question.",
        )

    _assert_safe_question_or_raise(question)
    return await run_in_threadpool(
        _execute_analytics_pipeline,
        question,
        payload.schema_context,
    )


@app.post("/api/chat", response_model=ChatResponse)
async def chat_endpoint(payload: ChatRequest) -> dict[str, str]:
    text = (payload.message or payload.question).strip()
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
