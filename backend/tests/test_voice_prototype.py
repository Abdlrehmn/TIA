"""Deterministic tests for voice input validation and authenticated routes."""

import asyncio
import json
import unittest
from unittest.mock import patch
from uuid import uuid4

from app import main
from app.voice import router as voice
from app.voice.engine import EngineStatus
from fastapi import HTTPException

TOKEN = "V" * 48


def invoke(path: str, *, method: str = "GET", body: bytes = b"", content_type: str | None = None,
           operation_id: str | None = None, token: str | None = TOKEN):
    headers = [(b"host", b"127.0.0.1:8000")]
    if token:
        headers.append((b"authorization", f"Bearer {token}".encode()))
    if content_type:
        headers.append((b"content-type", content_type.encode()))
    if operation_id:
        headers.append((b"x-tia-operation-id", operation_id.encode()))
    messages = []
    sent = False

    async def receive():
        nonlocal sent
        if not sent:
            sent = True
            return {"type": "http.request", "body": body, "more_body": False}
        return {"type": "http.disconnect"}

    async def send(message):
        messages.append(message)

    scope = {
        "type": "http", "http_version": "1.1", "method": method, "scheme": "http",
        "path": path, "raw_path": path.encode(), "query_string": b"", "root_path": "",
        "headers": headers, "client": ("127.0.0.1", 12345), "server": ("127.0.0.1", 8000),
        "asgi": {"version": "3.0", "spec_version": "2.3"},
    }
    asyncio.run(main.app(scope, receive, send))
    start = next(item for item in messages if item["type"] == "http.response.start")
    response_body = b"".join(item.get("body", b"") for item in messages if item["type"] == "http.response.body")
    return start["status"], {k.lower(): v for k, v in start.get("headers", [])}, response_body


class VoiceAudioValidationTests(unittest.TestCase):
    def test_accepts_supported_audio_container_signatures(self):
        for mime, data in (
            ("audio/wav", b"RIFF" + b"\x00" * 4 + b"WAVE"),
            ("audio/webm", b"\x1aE\xdf\xa3" + b"data"),
            ("audio/ogg", b"OggS" + b"data"),
            ("audio/mp4", b"\x00\x00\x00\x18ftypisom"),
        ):
            with self.subTest(mime=mime):
                voice.validate_audio_headers(mime, data)

    def test_rejects_empty_unsupported_and_malformed_audio(self):
        cases = (("audio/webm", b""), ("audio/mpeg", b"ID3data"), ("audio/webm", b"not-a-container"))
        for mime, data in cases:
            with self.subTest(mime=mime, data=data), self.assertRaises(HTTPException):
                voice.validate_audio_headers(mime, data)

    def test_enforces_upload_size_limit(self):
        with self.assertRaises(HTTPException):
            voice.validate_audio_headers("audio/wav", b"RIFF" + b"\0" * 4 + b"WAVE" + b"x" * voice.MAX_AUDIO_BYTES)


class VoiceApiTests(unittest.TestCase):
    def test_voice_routes_require_existing_bearer_authentication(self):
        with patch.dict("os.environ", {"TIA_API_TOKEN": TOKEN}, clear=False):
            for path in ("/api/v1/voice/status", "/api/v1/voice/transcribe", "/api/v1/voice/synthesize", "/api/v1/voice/cancel"):
                with self.subTest(path=path):
                    status, _, _ = invoke(path, method="POST" if path.endswith(("transcribe", "synthesize", "cancel")) else "GET", token=None)
                    self.assertEqual(status, 401)

    def test_status_reports_missing_engines_without_importing_or_downloading_models(self):
        unavailable = EngineStatus(False, "faster-whisper", None, False, "sherpa-onnx VITS", None, "not configured")
        with patch.dict("os.environ", {"TIA_API_TOKEN": TOKEN}, clear=False), patch.object(voice, "engine_status", return_value=unavailable):
            status, _, body = invoke("/api/v1/voice/status")
        self.assertEqual(status, 200)
        payload = json.loads(body)
        self.assertFalse(payload["stt"]["available"])
        self.assertFalse(payload["tts"]["available"])

    def test_transcription_rejects_audio_validation_errors_before_engine_call(self):
        with patch.dict("os.environ", {"TIA_API_TOKEN": TOKEN}, clear=False), patch.object(voice, "transcribe_local") as engine:
            status, _, _ = invoke("/api/v1/voice/transcribe", method="POST", body=b"bad", content_type="audio/webm", operation_id=str(uuid4()))
        self.assertEqual(status, 400)
        engine.assert_not_called()

    def test_unavailable_stt_returns_clear_503_for_valid_upload(self):
        recording = b"RIFF" + b"\0" * 4 + b"WAVE" + b"audio"
        with patch.dict("os.environ", {"TIA_API_TOKEN": TOKEN}, clear=False), patch.object(
            voice, "transcribe_local", side_effect=voice.VoiceEngineUnavailable("missing local model"),
        ):
            status, _, body = invoke("/api/v1/voice/transcribe", method="POST", body=recording, content_type="audio/wav", operation_id=str(uuid4()))
        self.assertEqual(status, 503)
        self.assertIn(b"missing local model", body)

    def test_successful_transcription_returns_text_and_detected_language(self):
        recording = b"RIFF" + b"\0" * 4 + b"WAVE" + b"audio"
        with patch.dict("os.environ", {"TIA_API_TOKEN": TOKEN}, clear=False), patch.object(
            voice, "transcribe_local", return_value=("Hello TIA", "en"),
        ):
            status, _, body = invoke("/api/v1/voice/transcribe", method="POST", body=recording, content_type="audio/wav", operation_id=str(uuid4()))
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), {"text": "Hello TIA", "language": "en"})

    def test_tts_rejects_invalid_input_and_reports_missing_engine(self):
        with patch.dict("os.environ", {"TIA_API_TOKEN": TOKEN}, clear=False):
            invalid, _, _ = invoke("/api/v1/voice/synthesize", method="POST", body=b'{"text":"   "}', content_type="application/json", operation_id=str(uuid4()))
            with patch.object(voice, "synthesize_local", side_effect=voice.VoiceEngineUnavailable("missing local model")):
                unavailable, _, body = invoke("/api/v1/voice/synthesize", method="POST", body=b'{"text":"Hello"}', content_type="application/json", operation_id=str(uuid4()))
        self.assertEqual(invalid, 422)
        self.assertEqual(unavailable, 503)
        self.assertIn(b"missing local model", body)

    def test_cancel_reports_unknown_operation_without_claiming_success(self):
        with patch.dict("os.environ", {"TIA_API_TOKEN": TOKEN}, clear=False):
            status, _, body = invoke("/api/v1/voice/cancel", method="POST", body=json.dumps({"operation_id": str(uuid4())}).encode(), content_type="application/json")
        self.assertEqual(status, 200)
        self.assertFalse(json.loads(body)["cancelled"])

    def test_cancel_sets_the_active_operation_event(self):
        operation_id = str(uuid4())
        event = voice.threading.Event()
        with voice._operation_lock:
            voice._operations[operation_id] = event
        try:
            with patch.dict("os.environ", {"TIA_API_TOKEN": TOKEN}, clear=False):
                status, _, body = invoke("/api/v1/voice/cancel", method="POST", body=json.dumps({"operation_id": operation_id}).encode(), content_type="application/json")
            self.assertEqual(status, 200)
            self.assertTrue(json.loads(body)["cancelled"])
            self.assertTrue(event.is_set())
        finally:
            voice._remove_operation(operation_id)

    def test_successful_tts_returns_uncached_wav_audio(self):
        with patch.dict("os.environ", {"TIA_API_TOKEN": TOKEN}, clear=False), patch.object(
            voice, "synthesize_local", return_value=(b"RIFFfakewav", 22_050),
        ):
            status, headers, body = invoke("/api/v1/voice/synthesize", method="POST", body=b'{"text":"Hello"}', content_type="application/json", operation_id=str(uuid4()))
        self.assertEqual(status, 200)
        self.assertEqual(headers[b"content-type"], b"audio/wav")
        self.assertEqual(headers[b"x-tia-sample-rate"], b"22050")
        self.assertEqual(headers[b"cache-control"], b"no-store")
        self.assertEqual(body, b"RIFFfakewav")


if __name__ == "__main__":
    unittest.main()
