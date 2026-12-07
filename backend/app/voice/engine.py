"""Lazy local speech engines; model files are user-managed and never fetched."""

from __future__ import annotations

import importlib.util
import io
import os
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol


class VoiceEngineUnavailable(RuntimeError):
    """Raised when an optional runtime or configured local model is missing."""


class VoiceOperationCancelled(RuntimeError):
    """Raised when a client cancels a cooperative voice operation."""


class Transcriber(Protocol):
    def __call__(self, audio: bytes, cancelled: threading.Event) -> tuple[str, str]: ...


class Synthesizer(Protocol):
    def __call__(self, text: str, cancelled: threading.Event) -> tuple[bytes, int]: ...


@dataclass(frozen=True)
class EngineStatus:
    stt_available: bool
    stt_engine: str
    stt_model: str | None
    tts_available: bool
    tts_engine: str
    tts_model: str | None
    detail: str


_whisper_lock = threading.Lock()
_whisper_model: object | None = None
_whisper_model_path: str | None = None
_tts_lock = threading.Lock()
_tts_models: dict[str, object] = {}


def _model_path(variable: str) -> Path | None:
    value = os.environ.get(variable, "").strip()
    if not value:
        return None
    path = Path(value).expanduser().resolve()
    return path if path.is_dir() else None


def engine_status() -> EngineStatus:
    stt_model = _model_path("TIA_STT_MODEL_DIR")
    tts_en = _model_path("TIA_TTS_MODEL_DIR_EN")
    tts_ur = _model_path("TIA_TTS_MODEL_DIR_UR") or _model_path("TIA_TTS_MODEL_DIR")
    has_whisper = importlib.util.find_spec("faster_whisper") is not None
    has_sherpa = importlib.util.find_spec("sherpa_onnx") is not None
    stt_ok = has_whisper and stt_model is not None
    tts_en_ok = has_sherpa and tts_en is not None and _tts_files_present(tts_en)
    tts_ur_ok = has_sherpa and tts_ur is not None and _tts_files_present(tts_ur)
    tts_names = [path.name for path, available in ((tts_en, tts_en_ok), (tts_ur, tts_ur_ok)) if available and path]
    return EngineStatus(
        stt_available=stt_ok,
        stt_engine="faster-whisper",
        stt_model=stt_model.name if stt_model else None,
        tts_available=tts_en_ok or tts_ur_ok,
        tts_engine="sherpa-onnx VITS",
        tts_model=", ".join(tts_names) if tts_names else None,
        detail="Optional voice packages and local model folders are checked without downloading anything.",
    )


def tts_model_status() -> dict[str, bool]:
    has_sherpa = importlib.util.find_spec("sherpa_onnx") is not None
    tts_en = _model_path("TIA_TTS_MODEL_DIR_EN")
    tts_ur = _model_path("TIA_TTS_MODEL_DIR_UR") or _model_path("TIA_TTS_MODEL_DIR")
    return {
        "en": has_sherpa and tts_en is not None and _tts_files_present(tts_en),
        "ur": has_sherpa and tts_ur is not None and _tts_files_present(tts_ur),
    }


def _tts_files_present(directory: Path) -> bool:
    return len(list(directory.glob("*.onnx"))) == 1 and (directory / "tokens.txt").is_file() and (directory / "espeak-ng-data").is_dir()


def transcribe_local(audio: bytes, cancelled: threading.Event) -> tuple[str, str]:
    status = engine_status()
    model_dir = _model_path("TIA_STT_MODEL_DIR")
    if not status.stt_available or model_dir is None:
        raise VoiceEngineUnavailable("Install the isolated voice requirements and configure TIA_STT_MODEL_DIR.")
    if cancelled.is_set():
        raise VoiceOperationCancelled("Transcription was cancelled.")
    try:
        from faster_whisper import WhisperModel
        from faster_whisper.audio import decode_audio
        import av
    except ImportError as error:
        raise VoiceEngineUnavailable("The faster-whisper voice dependency is not installed.") from error

    try:
        with av.open(io.BytesIO(audio)) as container:
            if container.duration is not None and container.duration > 60 * av.time_base:
                raise ValueError("The recording exceeds the 60-second limit.")
        samples = decode_audio(io.BytesIO(audio), sampling_rate=16_000)
        if len(samples) / 16_000 > 60:
            raise ValueError("The recording exceeds the 60-second limit.")
        global _whisper_model, _whisper_model_path
        with _whisper_lock:
            if _whisper_model is None or _whisper_model_path != str(model_dir):
                _whisper_model = WhisperModel(str(model_dir), device="auto", compute_type="int8", local_files_only=True)
                _whisper_model_path = str(model_dir)
            model = _whisper_model
        segments, info = model.transcribe(samples, beam_size=5, vad_filter=True)
        pieces: list[str] = []
        for segment in segments:
            if cancelled.is_set():
                raise VoiceOperationCancelled("Transcription was cancelled.")
            pieces.append(segment.text)
        return " ".join(piece.strip() for piece in pieces if piece.strip()).strip(), info.language
    except VoiceOperationCancelled:
        raise
    except ValueError:
        raise
    except Exception as error:
        raise ValueError("The recording could not be decoded or transcribed by the local model.") from error


def synthesize_local(text: str, cancelled: threading.Event, language: str = "en") -> tuple[bytes, int]:
    status = engine_status()
    model_variable = "TIA_TTS_MODEL_DIR_UR" if language == "ur" else "TIA_TTS_MODEL_DIR_EN"
    model_dir = _model_path(model_variable)
    if language == "ur" and model_dir is None:
        model_dir = _model_path("TIA_TTS_MODEL_DIR")
    if not status.tts_available or model_dir is None or not _tts_files_present(model_dir):
        raise VoiceEngineUnavailable(f"Install the isolated voice requirements and configure {model_variable}.")
    if cancelled.is_set():
        raise VoiceOperationCancelled("Speech generation was cancelled.")
    try:
        import sherpa_onnx
    except ImportError as error:
        raise VoiceEngineUnavailable("The sherpa-onnx voice dependency is not installed.") from error

    model_files = list(model_dir.glob("*.onnx"))
    try:
        model_key = str(model_dir)
        with _tts_lock:
            if model_key not in _tts_models:
                config = sherpa_onnx.OfflineTtsConfig(
                    model=sherpa_onnx.OfflineTtsModelConfig(
                        vits=sherpa_onnx.OfflineTtsVitsModelConfig(
                            model=str(model_files[0]),
                            tokens=str(model_dir / "tokens.txt"),
                            data_dir=str(model_dir / "espeak-ng-data"),
                        ),
                        num_threads=2,
                    ),
                )
                if not config.validate():
                    raise ValueError("TTS model configuration is invalid.")
                _tts_models[model_key] = sherpa_onnx.OfflineTts(config)
            tts = _tts_models[model_key]
        audio = tts.generate(text=text, sid=0, speed=1.0)
        if cancelled.is_set():
            raise VoiceOperationCancelled("Speech generation was cancelled after inference.")
        if len(audio.samples) / audio.sample_rate > 60:
            raise ValueError("Generated speech exceeds the 60-second playback limit.")
        samples = audio.samples
        import soundfile
        import numpy

        output = io.BytesIO()
        soundfile.write(output, numpy.asarray(samples), audio.sample_rate, format="WAV", subtype="PCM_16")
        return output.getvalue(), int(audio.sample_rate)
    except VoiceOperationCancelled:
        raise
    except ValueError:
        raise
    except Exception as error:
        raise ValueError("The local TTS model could not generate audio.") from error
