"""Authenticated local API for the isolated voice engine prototype."""

from __future__ import annotations

import asyncio
import threading
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator

from app.voice.engine import (
    VoiceEngineUnavailable,
    VoiceOperationCancelled,
    VoiceSynthesisFailed,
    VoiceTranscriptionFailed,
    engine_status,
    synthesize_local,
    tts_model_status,
    transcribe_local,
)

router = APIRouter(prefix="/api/v1/voice", tags=["voice prototype"])
MAX_AUDIO_BYTES = 15 * 1024 * 1024
_operation_lock = threading.Lock()
_operations: dict[str, threading.Event] = {}
_ALLOWED_AUDIO_TYPES = {"audio/webm", "audio/ogg", "audio/wav", "audio/x-wav", "audio/mp4"}


class SpeechRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2_000)
    language: Literal["en", "ur"] = "en"

    @field_validator("text")
    @classmethod
    def text_is_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Text must not be empty or whitespace.")
        return value.strip()


class CancelRequest(BaseModel):
    operation_id: str

    @field_validator("operation_id")
    @classmethod
    def operation_id_is_uuid(cls, value: str) -> str:
        try:
            return str(UUID(value))
        except ValueError:
            raise ValueError("Operation ID must be a UUID.") from None


def validate_audio_headers(content_type: str | None, data: bytes) -> None:
    media_type = (content_type or "").split(";", maxsplit=1)[0].strip().lower()
    if media_type not in _ALLOWED_AUDIO_TYPES:
        raise HTTPException(status_code=415, detail="Use a WebM, Ogg, WAV, or MP4 audio recording.")
    if not data:
        raise HTTPException(status_code=400, detail="The audio recording is empty.")
    if len(data) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="The audio recording exceeds the 15 MiB limit.")
    signatures = (
        data.startswith(b"RIFF") and data[8:12] == b"WAVE",
        data.startswith(b"\x1aE\xdf\xa3"),
        data.startswith(b"OggS"),
        len(data) >= 12 and data[4:8] == b"ftyp",
    )
    if not any(signatures):
        raise HTTPException(status_code=400, detail="The upload does not have a supported audio container header.")


def _operation(operation_id: str | None) -> tuple[str, threading.Event]:
    if operation_id is None:
        raise HTTPException(status_code=400, detail="X-TIA-Operation-ID is required.")
    try:
        normalized = str(UUID(operation_id))
    except ValueError:
        raise HTTPException(status_code=400, detail="Operation ID must be a UUID.") from None
    event = threading.Event()
    with _operation_lock:
        if normalized in _operations:
            raise HTTPException(status_code=409, detail="That voice operation is already active.")
        _operations[normalized] = event
    return normalized, event


def _remove_operation(operation_id: str) -> None:
    with _operation_lock:
        _operations.pop(operation_id, None)


async def _read_audio(request: Request) -> bytes:
    chunks: list[bytes] = []
    total = 0
    async for chunk in request.stream():
        total += len(chunk)
        if total > MAX_AUDIO_BYTES:
            raise HTTPException(status_code=413, detail="The audio recording exceeds the 15 MiB limit.")
        chunks.append(chunk)
    data = b"".join(chunks)
    validate_audio_headers(request.headers.get("content-type"), data)
    return data


async def _watch_client_disconnect(request: Request, cancelled: threading.Event) -> None:
    while not cancelled.is_set():
        if await request.is_disconnected():
            cancelled.set()
            return
        await asyncio.sleep(0.2)


@router.get("/status")
async def get_voice_status() -> dict[str, object]:
    status = engine_status()
    return {
        "stt": {"available": status.stt_available, "engine": status.stt_engine, "model": status.stt_model},
        "tts": {
            "available": status.tts_available,
            "engine": status.tts_engine,
            "model": status.tts_model,
            "languages": tts_model_status(),
        },
        "detail": status.detail,
    }


@router.post("/transcribe")
async def transcribe(request: Request, response: Response) -> dict[str, object]:
    audio = await _read_audio(request)
    operation_id, cancelled = _operation(request.headers.get("x-tia-operation-id"))
    disconnect_watcher = asyncio.create_task(_watch_client_disconnect(request, cancelled))
    try:
        transcript, language, language_probability, processing_duration_ms = await asyncio.to_thread(transcribe_local, audio, cancelled)
        if not transcript:
            raise HTTPException(status_code=422, detail="No speech was recognized in the recording.")
        response.headers["Cache-Control"] = "no-store"
        return {
            "success": True,
            "text": transcript,
            "language": language,
            "language_probability": language_probability,
            "processing_duration_ms": processing_duration_ms,
        }
    except VoiceEngineUnavailable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except VoiceOperationCancelled as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except VoiceTranscriptionFailed as error:
        raise HTTPException(status_code=500, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    finally:
        disconnect_watcher.cancel()
        try:
            await disconnect_watcher
        except asyncio.CancelledError:
            pass
        _remove_operation(operation_id)


@router.post("/synthesize")
async def synthesize(payload: SpeechRequest, request: Request) -> Response:
    operation_id, cancelled = _operation(request.headers.get("x-tia-operation-id"))
    disconnect_watcher = asyncio.create_task(_watch_client_disconnect(request, cancelled))
    try:
        audio, sample_rate = await asyncio.to_thread(synthesize_local, payload.text, cancelled, payload.language)
        return Response(
            content=audio,
            media_type="audio/wav",
            headers={"X-TIA-Sample-Rate": str(sample_rate), "Cache-Control": "no-store"},
        )
    except VoiceEngineUnavailable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except VoiceOperationCancelled as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except VoiceSynthesisFailed as error:
        raise HTTPException(status_code=500, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    finally:
        disconnect_watcher.cancel()
        try:
            await disconnect_watcher
        except asyncio.CancelledError:
            pass
        _remove_operation(operation_id)


@router.post("/cancel")
async def cancel_operation(payload: CancelRequest) -> dict[str, bool]:
    with _operation_lock:
        event = _operations.get(payload.operation_id)
        if event is not None:
            event.set()
    return {"cancelled": event is not None}
