"""Lazy local speech engines; model files are user-managed and never fetched."""

from __future__ import annotations

import importlib.util
import io
import math
import os
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Protocol


class VoiceEngineUnavailable(RuntimeError):
    """Raised when an optional runtime or configured local model is missing."""


class VoiceOperationCancelled(RuntimeError):
    """Raised when a client cancels a cooperative voice operation."""


class VoiceTranscriptionFailed(RuntimeError):
    """Raised when the local model fails after the audio has been decoded."""


class VoiceSynthesisFailed(RuntimeError):
    """Raised when the local TTS model fails while generating audio."""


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
_whisper_inference_lock = threading.Lock()
_whisper_model: object | None = None
_whisper_model_path: str | None = None
_tts_lock = threading.Lock()
_tts_inference_lock = threading.Lock()
_tts_models: dict[str, object] = {}


def _model_path(variable: str) -> Path | None:
    value = os.environ.get(variable, "").strip()
    if not value:
        return None
    try:
        expanded = os.path.expandvars(value)
        path = Path(expanded).expanduser().resolve()
        return path if path.is_dir() else None
    except (OSError, RuntimeError):
        return None


def engine_status() -> EngineStatus:
    stt_model = _model_path("TIA_STT_MODEL_DIR")
    tts_en = _model_path("TIA_TTS_MODEL_DIR_EN")
    tts_ur = _model_path("TIA_TTS_MODEL_DIR_UR") or _model_path("TIA_TTS_MODEL_DIR")
    has_whisper = importlib.util.find_spec("faster_whisper") is not None
    has_sherpa = importlib.util.find_spec("sherpa_onnx") is not None
    has_phonemizer = importlib.util.find_spec("piper_phonemize") is not None
    stt_files_ok = stt_model is not None and _whisper_files_present(stt_model)
    stt_ok = has_whisper and stt_files_ok
    tts_en_ok = has_sherpa and has_phonemizer and tts_en is not None and _tts_files_present(tts_en)
    tts_ur_ok = has_sherpa and has_phonemizer and tts_ur is not None and _tts_files_present(tts_ur)
    tts_names = [path.name for path, available in ((tts_en, tts_en_ok), (tts_ur, tts_ur_ok)) if available and path]
    if not has_whisper:
        stt_detail = "The faster-whisper package is not installed in the selected backend environment."
    elif stt_model is None:
        stt_detail = "TIA_STT_MODEL_DIR is unset or does not resolve to a local model directory."
    elif not stt_files_ok:
        stt_detail = "The configured local STT model directory is missing one or more required non-empty files."
    else:
        stt_detail = "The local faster-whisper package and model files are available; CPU int8 initialization occurs on the first transcription request."

    return EngineStatus(
        stt_available=stt_ok,
        stt_engine="faster-whisper",
        stt_model=stt_model.name if stt_model else None,
        tts_available=tts_en_ok or tts_ur_ok,
        tts_engine="sherpa-onnx VITS",
        tts_model=", ".join(tts_names) if tts_names else None,
        detail=stt_detail,
    )


def tts_model_status() -> dict[str, bool]:
    has_sherpa = importlib.util.find_spec("sherpa_onnx") is not None
    has_phonemizer = importlib.util.find_spec("piper_phonemize") is not None
    tts_en = _model_path("TIA_TTS_MODEL_DIR_EN")
    tts_ur = _model_path("TIA_TTS_MODEL_DIR_UR") or _model_path("TIA_TTS_MODEL_DIR")
    return {
        "en": has_sherpa and has_phonemizer and tts_en is not None and _tts_files_present(tts_en),
        "ur": has_sherpa and has_phonemizer and tts_ur is not None and _tts_files_present(tts_ur),
    }


def _tts_files_present(directory: Path) -> bool:
    try:
        models = list(directory.glob("*.onnx"))
        return (
            len(models) == 1
            and models[0].stat().st_size > 0
            and (directory / "tokens.txt").is_file()
            and (directory / "tokens.txt").stat().st_size > 0
            and len(list(directory.glob("*.onnx.json"))) == 1
            and next(directory.glob("*.onnx.json")).stat().st_size > 0
        )
    except OSError:
        return False


def _whisper_files_present(directory: Path) -> bool:
    try:
        return all(
            (directory / name).is_file() and (directory / name).stat().st_size > 0
            for name in ("model.bin", "config.json", "tokenizer.json", "vocabulary.txt")
        )
    except OSError:
        return False


def _load_whisper_model(model_type: Callable[..., object], model_dir: Path) -> object:
    try:
        return model_type(str(model_dir), device="cpu", compute_type="int8", local_files_only=True)
    except Exception as error:
        raise VoiceEngineUnavailable(
            "The configured faster-whisper model could not load in local CPU int8 mode. Check the model files and optional runtime dependencies."
        ) from error


def _run_whisper_inference(model: object, samples: object, cancelled: threading.Event) -> tuple[str, object]:
    with _whisper_inference_lock:
        if cancelled.is_set():
            raise VoiceOperationCancelled("Transcription was cancelled.")
        segments, info = model.transcribe(samples, beam_size=5, vad_filter=False)  # type: ignore[attr-defined]
        pieces: list[str] = []
        for segment in segments:
            if cancelled.is_set():
                raise VoiceOperationCancelled("Transcription was cancelled.")
            pieces.append(segment.text)
    return " ".join(piece.strip() for piece in pieces if piece.strip()).strip(), info


def transcribe_local(audio: bytes, cancelled: threading.Event) -> tuple[str, str, float, int]:
    status = engine_status()
    model_dir = _model_path("TIA_STT_MODEL_DIR")
    if not status.stt_available or model_dir is None:
        raise VoiceEngineUnavailable(status.detail)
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
    except ValueError:
        raise
    except Exception as error:
        raise ValueError("The uploaded audio could not be decoded.") from error

    global _whisper_model, _whisper_model_path
    with _whisper_lock:
        if _whisper_model is None or _whisper_model_path != str(model_dir):
            try:
                _whisper_model = _load_whisper_model(WhisperModel, model_dir)
                _whisper_model_path = str(model_dir)
            except Exception as error:
                _whisper_model = None
                _whisper_model_path = None
                if isinstance(error, VoiceEngineUnavailable):
                    raise
                raise VoiceEngineUnavailable("The configured faster-whisper model could not be loaded.") from error
        model = _whisper_model

    started = time.perf_counter()
    try:
        # CTranslate2 model inference is serialized to bound CPU pressure and
        # avoid concurrent access to the cached model instance.
        text, info = _run_whisper_inference(model, samples, cancelled)
        elapsed_ms = round((time.perf_counter() - started) * 1000)
        probability = getattr(info, "language_probability", None)
        if isinstance(probability, bool) or not isinstance(probability, (int, float)) or not math.isfinite(probability):
            probability = None
        return text, info.language, probability, elapsed_ms
    except VoiceOperationCancelled:
        raise
    except Exception as error:
        raise VoiceTranscriptionFailed("The local faster-whisper model failed while transcribing this recording.") from error


def synthesize_local(text: str, cancelled: threading.Event, language: str = "en") -> tuple[bytes, int]:
    if language not in {"en", "ur"}:
        raise ValueError("Choose a supported speech language: English or Urdu.")
    if not text.strip():
        raise ValueError("Text must not be empty or whitespace.")
    if len(text) > 2_000:
        raise ValueError("Text exceeds the 2,000-character speech limit.")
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
        from piper_phonemize import phonemize_espeak
    except ImportError as error:
        raise VoiceEngineUnavailable("The sherpa-onnx and Piper phonemizer voice dependencies are not installed.") from error

    try:
        tts = _get_tts_model(sherpa_onnx, model_dir)
    except VoiceEngineUnavailable:
        raise
    except Exception as error:
        raise VoiceEngineUnavailable("The configured local TTS model could not be initialized.") from error

    try:
        audio = _generate_tts(tts, sherpa_onnx.GenerationConfig, phonemize_espeak, text, language, cancelled)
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
    except VoiceEngineUnavailable:
        raise
    except ValueError:
        raise
    except Exception as error:
        raise VoiceSynthesisFailed("The local TTS model failed while generating speech.") from error


def _get_tts_model(sherpa_onnx: object, model_dir: Path) -> object:
    model_key = str(model_dir)
    with _tts_lock:
        if model_key not in _tts_models:
            model_files = list(model_dir.glob("*.onnx"))
            if len(model_files) != 1:
                raise VoiceEngineUnavailable("The configured local TTS folder must contain exactly one ONNX model.")
            config = sherpa_onnx.OfflineTtsConfig(  # type: ignore[attr-defined]
                model=sherpa_onnx.OfflineTtsModelConfig(  # type: ignore[attr-defined]
                    vits=sherpa_onnx.OfflineTtsVitsModelConfig(  # type: ignore[attr-defined]
                        model=str(model_files[0]),
                        tokens=str(model_dir / "tokens.txt"),
                    ),
                    num_threads=2,
                    provider="cpu",
                ),
            )
            if not config.validate():  # type: ignore[attr-defined]
                raise VoiceEngineUnavailable("The configured local TTS model files are invalid.")
            _tts_models[model_key] = sherpa_onnx.OfflineTts(config)  # type: ignore[attr-defined]
        return _tts_models[model_key]


def _generate_tts(
    tts: object,
    generation_config_type: Callable[[], object],
    phonemize: Callable[[str, str], list[list[str]]],
    text: str,
    language: str,
    cancelled: threading.Event,
) -> object:
    with _tts_inference_lock:
        if cancelled.is_set():
            raise VoiceOperationCancelled("Speech generation was cancelled.")
        voice = getattr(tts, "lang", "") or ("en-us" if language == "en" else "ur")
        sentences = phonemize(text, voice)
        codepoints = [[ord(character) for character in sentence] for sentence in sentences if sentence]
        if not codepoints:
            raise ValueError("The text could not be converted to speech phonemes.")
        generation = generation_config_type()
        generation.sid = 0  # type: ignore[attr-defined]
        generation.speed = 1.0  # type: ignore[attr-defined]
        generation.phoneme_codepoints = codepoints  # type: ignore[attr-defined]
        audio = tts.generate("", generation, lambda _samples, _progress: 0 if cancelled.is_set() else 1)  # type: ignore[attr-defined]
        if cancelled.is_set():
            raise VoiceOperationCancelled("Speech generation was cancelled.")
        return audio
