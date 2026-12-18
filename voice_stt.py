from __future__ import annotations

import base64
import io
import json
import os
from pathlib import Path
import sys
from typing import Optional
import urllib.error
import urllib.request
import uuid

from dotenv import load_dotenv

_ENV_PATH = Path(__file__).resolve().parent / ".env"
load_dotenv(dotenv_path=_ENV_PATH, override=False)

DEFAULT_GEMINI_STT_MODEL = "gemini-2.5-flash"
DEFAULT_OPENAI_STT_MODEL = "whisper-1"
_MAX_GEMINI_INLINE_BYTES = 20 * 1024 * 1024
_MAX_OPENAI_AUDIO_BYTES = 25 * 1024 * 1024
_REQUEST_TIMEOUT_SECONDS = 45

_TRANSCRIPTION_PROMPT = (
    "Transcribe the spoken audio accurately into plain text. "
    "Return ONLY the exact transcription with no extra commentary, "
    "formatting, timestamps, or answers."
)

_EXT_TO_MIME: dict[str, str] = {
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".mpeg": "audio/mpeg",
    ".mpga": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
    ".ogg": "audio/ogg",
    ".oga": "audio/ogg",
    ".opus": "audio/ogg",
    ".webm": "audio/webm",
    ".flac": "audio/flac",
    ".aac": "audio/aac",
}

_MIME_TO_EXT: dict[str, str] = {
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/wave": ".wav",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/mp4": ".m4a",
    "audio/x-m4a": ".m4a",
    "audio/m4a": ".m4a",
    "audio/ogg": ".ogg",
    "audio/opus": ".ogg",
    "audio/webm": ".webm",
    "video/webm": ".webm",
    "audio/flac": ".flac",
    "audio/aac": ".aac",
}


class VoiceSTTError(RuntimeError):
    pass


def _normalize_mime_type(mime_type: str) -> str:
    if not isinstance(mime_type, str):
        raise ValueError("mime_type must be a non-empty MIME type string.")
    cleaned = mime_type.split(";", 1)[0].strip().lower()
    if not cleaned or "/" not in cleaned:
        raise ValueError(f"Invalid audio MIME type: {mime_type!r}")
    return cleaned


def _load_audio_bytes(
    audio_source: str | Path | bytes, mime_type: str
) -> tuple[bytes, str, str]:
    normalized_mime = _normalize_mime_type(mime_type)

    if isinstance(audio_source, (bytes, bytearray)):
        raw_bytes = bytes(audio_source)
        if not raw_bytes:
            raise ValueError("Audio bytes cannot be empty.")
        ext = _MIME_TO_EXT.get(normalized_mime, ".wav")
        return raw_bytes, normalized_mime, f"audio{ext}"

    if isinstance(audio_source, (str, Path)):
        if isinstance(audio_source, str) and not audio_source.strip():
            raise ValueError("Audio file path cannot be empty.")
        path = Path(audio_source)
        if not path.exists():
            raise FileNotFoundError(f"Audio file not found: {path}")
        if not path.is_file():
            raise ValueError(f"Audio path is not a file: {path}")

        raw_bytes = path.read_bytes()
        if not raw_bytes:
            raise ValueError(f"Audio file is empty: {path}")

        if normalized_mime == "audio/wav":
            normalized_mime = _EXT_TO_MIME.get(path.suffix.lower(), "audio/wav")

        return raw_bytes, normalized_mime, path.name

    raise TypeError(
        "audio_source must be a local file path (str or Path) or raw audio bytes."
    )


def _resolve_provider() -> tuple[str, str]:
    explicit = (os.getenv("STT_PROVIDER") or "").strip().lower()
    gemini_key = (os.getenv("GEMINI_API_KEY") or "").strip()
    openai_key = (os.getenv("OPENAI_API_KEY") or "").strip()

    if explicit:
        if explicit in ("gemini", "google"):
            if not gemini_key:
                raise VoiceSTTError(
                    "STT_PROVIDER is set to 'gemini', but GEMINI_API_KEY is not configured."
                )
            return "gemini", gemini_key
        if explicit in ("openai", "whisper"):
            if not openai_key:
                raise VoiceSTTError(
                    "STT_PROVIDER is set to 'openai', but OPENAI_API_KEY is not configured."
                )
            return "openai", openai_key
        raise ValueError(
            f"Unsupported STT_PROVIDER {explicit!r}. Supported values: 'gemini', 'openai'."
        )

    if gemini_key:
        return "gemini", gemini_key
    if openai_key:
        return "openai", openai_key

    raise VoiceSTTError(
        "No STT API key configured. Set GEMINI_API_KEY or OPENAI_API_KEY in .env."
    )


def _extract_http_error_message(exc: urllib.error.HTTPError) -> str:
    try:
        raw_body = exc.read().decode("utf-8", errors="replace")
    except Exception:
        return str(exc.reason or "Unknown HTTP error")

    try:
        parsed = json.loads(raw_body)
        if isinstance(parsed, dict) and isinstance(parsed.get("error"), dict):
            msg = parsed["error"].get("message")
            if msg:
                return str(msg)
    except json.JSONDecodeError:
        pass

    return raw_body.strip()[:300] or str(exc.reason or "Unknown HTTP error")


def _transcribe_with_gemini(
    audio_bytes: bytes, mime_type: str, api_key: str
) -> str:
    if len(audio_bytes) > _MAX_GEMINI_INLINE_BYTES:
        raise ValueError(
            "Audio size exceeds Gemini 20 MB inline transcription limit."
        )

    model = (os.getenv("GEMINI_STT_MODEL") or DEFAULT_GEMINI_STT_MODEL).strip()

    try:
        from google import genai
        from google.genai import types
    except ImportError:
        return _transcribe_with_gemini_rest(audio_bytes, mime_type, api_key, model)

    try:
        client = genai.Client(api_key=api_key)
        response = client.models.generate_content(
            model=model,
            contents=[
                _TRANSCRIPTION_PROMPT,
                types.Part.from_bytes(data=audio_bytes, mime_type=mime_type),
            ],
            config=types.GenerateContentConfig(temperature=0.0),
        )
    except Exception as exc:
        raise VoiceSTTError(
            f"Gemini transcription request failed ({type(exc).__name__}): {exc}"
        ) from exc

    transcript = (getattr(response, "text", None) or "").strip()
    if not transcript:
        raise VoiceSTTError("Gemini returned an empty transcription.")
    return transcript


def _transcribe_with_gemini_rest(
    audio_bytes: bytes, mime_type: str, api_key: str, model: str
) -> str:
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{model}:generateContent"
    )
    payload = {
        "contents": [
            {
                "parts": [
                    {"text": _TRANSCRIPTION_PROMPT},
                    {
                        "inline_data": {
                            "mime_type": mime_type,
                            "data": base64.b64encode(audio_bytes).decode("ascii"),
                        }
                    },
                ]
            }
        ],
        "generationConfig": {"temperature": 0.0},
    }
    request = urllib.request.Request(
        url=url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "x-goog-api-key": api_key,
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(request, timeout=_REQUEST_TIMEOUT_SECONDS) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        msg = _extract_http_error_message(exc)
        raise VoiceSTTError(
            f"Gemini transcription failed (HTTP {exc.code}): {msg}"
        ) from exc
    except urllib.error.URLError as exc:
        raise VoiceSTTError(
            f"Gemini transcription network error: {exc.reason}"
        ) from exc

    candidates = data.get("candidates") or []
    if not candidates:
        feedback = data.get("promptFeedback") or {}
        block_reason = feedback.get("blockReason")
        detail = f" (blockReason={block_reason})" if block_reason else ""
        raise VoiceSTTError(f"Gemini returned no transcription candidates{detail}.")

    parts = (candidates[0].get("content") or {}).get("parts") or []
    text = "".join(
        part.get("text", "") for part in parts if isinstance(part, dict)
    ).strip()
    if not text:
        raise VoiceSTTError("Gemini returned an empty transcription.")
    return text


def _transcribe_with_openai(
    audio_bytes: bytes, mime_type: str, filename: str, api_key: str
) -> str:
    if len(audio_bytes) > _MAX_OPENAI_AUDIO_BYTES:
        raise ValueError(
            "Audio size exceeds OpenAI 25 MB transcription limit."
        )

    model = (os.getenv("OPENAI_STT_MODEL") or DEFAULT_OPENAI_STT_MODEL).strip()

    try:
        from openai import OpenAI
    except ImportError:
        return _transcribe_with_openai_rest(
            audio_bytes, mime_type, filename, api_key, model
        )

    try:
        client = OpenAI(api_key=api_key)
        buffer = io.BytesIO(audio_bytes)
        buffer.name = Path(filename).name
        response = client.audio.transcriptions.create(model=model, file=buffer)
    except Exception as exc:
        raise VoiceSTTError(
            f"OpenAI transcription request failed ({type(exc).__name__}): {exc}"
        ) from exc

    transcript = (getattr(response, "text", None) or "").strip()
    if not transcript:
        raise VoiceSTTError("OpenAI returned an empty transcription.")
    return transcript


def _transcribe_with_openai_rest(
    audio_bytes: bytes,
    mime_type: str,
    filename: str,
    api_key: str,
    model: str,
) -> str:
    boundary = f"----QueryCraftBoundary{uuid.uuid4().hex}"
    safe_filename = Path(filename).name.replace('"', "")
    body = b"".join(
        [
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="model"\r\n\r\n'
                f"{model}\r\n"
            ).encode("utf-8"),
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="file"; '
                f'filename="{safe_filename}"\r\n'
                f"Content-Type: {mime_type}\r\n\r\n"
            ).encode("utf-8"),
            audio_bytes,
            b"\r\n",
            f"--{boundary}--\r\n".encode("utf-8"),
        ]
    )

    request = urllib.request.Request(
        url="https://api.openai.com/v1/audio/transcriptions",
        data=body,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(request, timeout=_REQUEST_TIMEOUT_SECONDS) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        msg = _extract_http_error_message(exc)
        raise VoiceSTTError(
            f"OpenAI transcription failed (HTTP {exc.code}): {msg}"
        ) from exc
    except urllib.error.URLError as exc:
        raise VoiceSTTError(
            f"OpenAI transcription network error: {exc.reason}"
        ) from exc

    transcript = (data.get("text") or "").strip()
    if not transcript:
        raise VoiceSTTError("OpenAI returned an empty transcription.")
    return transcript


def transcribe_audio(
    audio_source: str | Path | bytes, mime_type: str = "audio/wav"
) -> str:
    audio_bytes, resolved_mime, filename = _load_audio_bytes(audio_source, mime_type)
    provider, api_key = _resolve_provider()

    if provider == "gemini":
        return _transcribe_with_gemini(audio_bytes, resolved_mime, api_key)
    return _transcribe_with_openai(audio_bytes, resolved_mime, filename, api_key)


def get_stt_status() -> dict[str, Optional[str] | bool]:
    provider = (os.getenv("STT_PROVIDER") or "").strip().lower() or None
    return {
        "stt_provider": provider,
        "gemini_key_configured": bool((os.getenv("GEMINI_API_KEY") or "").strip()),
        "openai_key_configured": bool((os.getenv("OPENAI_API_KEY") or "").strip()),
    }


if __name__ == "__main__":
    status = get_stt_status()
    print("Query-Craft Voice STT configuration status:")
    print(f"  STT_PROVIDER   : {status['stt_provider'] or 'auto'}")
    print(
        "  GEMINI_API_KEY : "
        + ("SET" if status["gemini_key_configured"] else "NOT SET")
    )
    print(
        "  OPENAI_API_KEY : "
        + ("SET" if status["openai_key_configured"] else "NOT SET")
    )

    if len(sys.argv) > 1:
        audio_arg = sys.argv[1]
        print(f"\nTranscribing audio file: {audio_arg}")
        try:
            text = transcribe_audio(audio_arg)
            print(f"[PASS] Transcript:\n{text}")
        except (ValueError, FileNotFoundError, TypeError, VoiceSTTError) as err:
            print(f"[INFO] Transcription stopped cleanly: {err}")
    else:
        for bad_input, expected_exc in (
            (b"", ValueError),
            ("__missing_sample__.wav", FileNotFoundError),
        ):
            try:
                transcribe_audio(bad_input)
            except expected_exc:
                pass
            else:
                raise SystemExit(
                    f"[FAIL] Expected {expected_exc.__name__} for {bad_input!r}"
                )

        print("\n[PASS] Offline input validation checks passed.")
        print("To test live transcription with an audio file inside .venv:")
        print(r"  .\.venv\Scripts\python.exe -B voice_stt.py path\to\question.wav")
