"""Deterministic tests for voice input validation and authenticated routes."""

import asyncio
from concurrent.futures import ThreadPoolExecutor
import json
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

from app import main
from app.voice import router as voice
from app.voice import engine as voice_engine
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


class WhisperRuntimeTests(unittest.TestCase):
    def test_model_loader_uses_local_cpu_int8_without_auto_or_download(self):
        calls = []
        expected = object()
        model_dir = voice_engine.Path("C:/models/small")

        def factory(model_path, **options):
            calls.append((model_path, options))
            return expected

        loaded = voice_engine._load_whisper_model(factory, model_dir)
        self.assertIs(loaded, expected)
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][0], str(model_dir))
        self.assertEqual(
            calls[0][1],
            {"device": "cpu", "compute_type": "int8", "local_files_only": True},
        )

    def test_model_loader_reports_unavailable_without_retrying_another_device(self):
        calls = []

        def factory(model_path, **options):
            calls.append((model_path, options))
            raise RuntimeError("model files are invalid")

        with self.assertRaisesRegex(voice_engine.VoiceEngineUnavailable, "CPU int8 mode"):
            voice_engine._load_whisper_model(factory, voice_engine.Path("C:/models/small"))
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][1]["device"], "cpu")

    def test_model_path_expands_windows_environment_variables_and_user_path(self):
        with tempfile.TemporaryDirectory() as temporary:
            model_dir = voice_engine.Path(temporary) / "models" / "small"
            model_dir.mkdir(parents=True)
            with patch.dict(
                "os.environ",
                {
                    "TIA_TEST_MODEL_ROOT": temporary,
                    "TIA_STT_MODEL_DIR": r"%TIA_TEST_MODEL_ROOT%\models\small",
                },
                clear=False,
            ):
                self.assertEqual(voice_engine._model_path("TIA_STT_MODEL_DIR"), model_dir.resolve())

        with patch.dict("os.environ", {"TIA_STT_MODEL_DIR": "~"}, clear=False):
            self.assertEqual(voice_engine._model_path("TIA_STT_MODEL_DIR"), voice_engine.Path.home().resolve())

    def test_status_requires_expected_local_whisper_model_files(self):
        with tempfile.TemporaryDirectory() as temporary:
            model_dir = voice_engine.Path(temporary)
            with patch.dict("os.environ", {"TIA_STT_MODEL_DIR": temporary}, clear=False), patch.object(
                voice_engine.importlib.util, "find_spec", side_effect=lambda name: object() if name == "faster_whisper" else None,
            ):
                unavailable = voice_engine.engine_status()
                self.assertFalse(unavailable.stt_available)
                self.assertIn("required non-empty files", unavailable.detail)
                for filename in ("model.bin", "config.json", "tokenizer.json", "vocabulary.txt"):
                    (model_dir / filename).write_bytes(b"local model file")
                self.assertTrue(voice_engine.engine_status().stt_available)
                (model_dir / "model.bin").write_bytes(b"")
                self.assertFalse(voice_engine.engine_status().stt_available)

    def test_status_explains_missing_faster_whisper_dependency(self):
        with tempfile.TemporaryDirectory() as temporary:
            model_dir = voice_engine.Path(temporary)
            for filename in ("model.bin", "config.json", "tokenizer.json", "vocabulary.txt"):
                (model_dir / filename).write_bytes(b"local model file")
            with patch.dict("os.environ", {"TIA_STT_MODEL_DIR": temporary}, clear=False), patch.object(
                voice_engine.importlib.util, "find_spec", side_effect=lambda name: None,
            ):
                status = voice_engine.engine_status()
            self.assertFalse(status.stt_available)
            self.assertIn("faster-whisper package is not installed", status.detail)

    def test_cached_model_inference_is_serialized_across_requests(self):
        first_started = voice.threading.Event()
        release_first = voice.threading.Event()
        second_started = voice.threading.Event()
        call_count = 0
        call_lock = voice.threading.Lock()

        class Model:
            def transcribe(self, _samples, **_options):
                nonlocal call_count
                with call_lock:
                    call_count += 1
                    call_number = call_count
                if call_number == 1:
                    first_started.set()
                    if not release_first.wait(timeout=2):
                        raise TimeoutError("test did not release the first mocked inference")
                else:
                    second_started.set()
                return [type("Segment", (), {"text": "hello"})()], object()

        model = Model()
        cancelled = voice.threading.Event()
        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(voice_engine._run_whisper_inference, model, [], cancelled)
            self.assertTrue(first_started.wait(timeout=1))
            second = pool.submit(voice_engine._run_whisper_inference, model, [], cancelled)
            try:
                self.assertFalse(second_started.wait(timeout=0.05))
            finally:
                release_first.set()
            self.assertEqual(first.result(timeout=1)[0], "hello")
            self.assertEqual(second.result(timeout=1)[0], "hello")
        self.assertTrue(second_started.is_set())


class SherpaTtsAdapterTests(unittest.TestCase):
    def test_tts_model_load_is_cached_per_local_model_directory(self):
        class Config:
            def validate(self):
                return True

        class FakeSherpa:
            constructors = 0
            model_options = None
            runtime_options = None

            @staticmethod
            def OfflineTtsVitsModelConfig(**kwargs):
                FakeSherpa.model_options = kwargs
                return object()

            @staticmethod
            def OfflineTtsModelConfig(**kwargs):
                FakeSherpa.runtime_options = kwargs
                return object()

            @staticmethod
            def OfflineTtsConfig(**_kwargs):
                return Config()

            @classmethod
            def OfflineTts(cls, _config):
                cls.constructors += 1
                return object()

        with tempfile.TemporaryDirectory() as temporary:
            model_dir = voice_engine.Path(temporary)
            (model_dir / "voice.onnx").write_bytes(b"model")
            with voice_engine._tts_lock:
                previous = voice_engine._tts_models.pop(str(model_dir), None)
            first = voice_engine._get_tts_model(FakeSherpa, model_dir)
            second = voice_engine._get_tts_model(FakeSherpa, model_dir)
            self.assertIs(first, second)
            self.assertEqual(FakeSherpa.constructors, 1)
            self.assertEqual(FakeSherpa.model_options["model"], str(model_dir / "voice.onnx"))
            self.assertEqual(FakeSherpa.model_options["tokens"], str(model_dir / "tokens.txt"))
            self.assertEqual(FakeSherpa.runtime_options["provider"], "cpu")
            self.assertEqual(FakeSherpa.runtime_options["num_threads"], 2)
            with voice_engine._tts_lock:
                voice_engine._tts_models.pop(str(model_dir), None)
                if previous is not None:
                    voice_engine._tts_models[str(model_dir)] = previous

    def test_tts_model_files_do_not_require_legacy_sherpa_espeak_directory(self):
        with tempfile.TemporaryDirectory() as temporary:
            model_dir = voice_engine.Path(temporary)
            (model_dir / "voice.onnx").write_bytes(b"model")
            (model_dir / "voice.onnx.json").write_text("{}", encoding="utf-8")
            (model_dir / "tokens.txt").write_text("a 1\n", encoding="utf-8")
            self.assertTrue(voice_engine._tts_files_present(model_dir))
            (model_dir / "tokens.txt").write_text("", encoding="utf-8")
            self.assertFalse(voice_engine._tts_files_present(model_dir))

    def test_tts_prephonemizes_to_sherpa_unicode_codepoints_and_emits_wav(self):
        class Generation:
            sid = -1
            speed = 0.0
            phoneme_codepoints = None

        class FakeTts:
            lang = "ur"

            def generate(self, text, config, callback):
                self.text = text
                self.config = config
                self.callback = callback
                self.assert_keep_generating = callback([], 0.5)
                return object()

        tts = FakeTts()
        phoneme_calls = []
        audio = voice_engine._generate_tts(
            tts, Generation, lambda text, voice: phoneme_calls.append((text, voice)) or [["ا", "ب"]],
            "اب", "ur", voice.threading.Event(),
        )
        self.assertIsInstance(audio, object)
        self.assertEqual(phoneme_calls, [("اب", "ur")])
        self.assertEqual(tts.text, "")
        self.assertEqual(tts.config.phoneme_codepoints, [[ord("ا"), ord("ب")]])
        self.assertEqual((tts.config.sid, tts.config.speed, tts.assert_keep_generating), (0, 1.0, 1))

    def test_tts_cancellation_stops_generation_callback_and_empty_phonemes_are_errors(self):
        cancelled = voice.threading.Event()

        class Generation:
            pass

        class CancellingTts:
            lang = "en-us"

            def generate(self, _text, _config, callback):
                cancelled.set()
                self.continue_generation = callback([], 0.3)
                return object()

        tts = CancellingTts()
        with self.assertRaises(voice_engine.VoiceOperationCancelled):
            voice_engine._generate_tts(tts, Generation, lambda _text, _voice: [["h"]], "hello", "en", cancelled)
        self.assertEqual(tts.continue_generation, 0)
        with self.assertRaisesRegex(ValueError, "phonemes"):
            voice_engine._generate_tts(CancellingTts(), Generation, lambda _text, _voice: [], "hello", "en", voice.threading.Event())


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
            voice, "transcribe_local", return_value=("Hello TIA", "en", 0.97, 125),
        ):
            status, headers, body = invoke("/api/v1/voice/transcribe", method="POST", body=recording, content_type="audio/wav", operation_id=str(uuid4()))
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), {
            "success": True,
            "text": "Hello TIA",
            "language": "en",
            "language_probability": 0.97,
            "processing_duration_ms": 125,
        })
        self.assertEqual(headers[b"cache-control"], b"no-store")

    def test_transcription_reports_absent_language_probability_as_null(self):
        recording = b"RIFF" + b"\0" * 4 + b"WAVE" + b"audio"
        with patch.dict("os.environ", {"TIA_API_TOKEN": TOKEN}, clear=False), patch.object(
            voice, "transcribe_local", return_value=("recognized", "ur", None, 0),
        ):
            status, _, body = invoke("/api/v1/voice/transcribe", method="POST", body=recording, content_type="audio/wav", operation_id=str(uuid4()))
        self.assertEqual(status, 200)
        self.assertIsNone(json.loads(body)["language_probability"])

    def test_transcription_model_initialization_failure_is_reported_as_unavailable(self):
        recording = b"RIFF" + b"\0" * 4 + b"WAVE" + b"audio"
        with patch.dict("os.environ", {"TIA_API_TOKEN": TOKEN}, clear=False), patch.object(
            voice, "transcribe_local", side_effect=voice.VoiceEngineUnavailable("model could not load"),
        ):
            status, _, body = invoke("/api/v1/voice/transcribe", method="POST", body=recording, content_type="audio/wav", operation_id=str(uuid4()))
        self.assertEqual(status, 503)
        self.assertIn(b"model could not load", body)

    def test_transcription_engine_failure_is_reported_as_server_error(self):
        recording = b"RIFF" + b"\0" * 4 + b"WAVE" + b"audio"
        with patch.dict("os.environ", {"TIA_API_TOKEN": TOKEN}, clear=False), patch.object(
            voice, "transcribe_local", side_effect=voice.VoiceTranscriptionFailed("local inference failed"),
        ):
            status, _, body = invoke("/api/v1/voice/transcribe", method="POST", body=recording, content_type="audio/wav", operation_id=str(uuid4()))
        self.assertEqual(status, 500)
        self.assertIn(b"local inference failed", body)

    def test_client_disconnect_watcher_sets_cancellation_event(self):
        class DisconnectedRequest:
            async def is_disconnected(self):
                return True

        cancelled = voice.threading.Event()
        asyncio.run(voice._watch_client_disconnect(DisconnectedRequest(), cancelled))
        self.assertTrue(cancelled.is_set())

    def test_tts_rejects_invalid_input_and_reports_missing_engine(self):
        with patch.dict("os.environ", {"TIA_API_TOKEN": TOKEN}, clear=False):
            invalid, _, _ = invoke("/api/v1/voice/synthesize", method="POST", body=b'{"text":"   "}', content_type="application/json", operation_id=str(uuid4()))
            with patch.object(voice, "synthesize_local", side_effect=voice.VoiceEngineUnavailable("missing local model")):
                unavailable, _, body = invoke("/api/v1/voice/synthesize", method="POST", body=b'{"text":"Hello"}', content_type="application/json", operation_id=str(uuid4()))
        self.assertEqual(invalid, 422)
        self.assertEqual(unavailable, 503)
        self.assertIn(b"missing local model", body)

    def test_tts_enforces_text_limit_and_reports_inference_failure(self):
        with patch.dict("os.environ", {"TIA_API_TOKEN": TOKEN}, clear=False):
            over_limit, _, _ = invoke(
                "/api/v1/voice/synthesize", method="POST",
                body=json.dumps({"text": "a" * 2_001}).encode(), content_type="application/json",
                operation_id=str(uuid4()),
            )
            with patch.object(voice, "synthesize_local", side_effect=voice.VoiceSynthesisFailed("inference failed")):
                failed, _, body = invoke(
                    "/api/v1/voice/synthesize", method="POST", body=b'{"text":"Hello"}',
                    content_type="application/json", operation_id=str(uuid4()),
                )
        self.assertEqual(over_limit, 422)
        self.assertEqual(failed, 500)
        self.assertIn(b"inference failed", body)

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
