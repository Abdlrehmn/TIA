# TIA Voice Engine Prototype

**Status: PARTIALLY IMPLEMENTED — local CPU STT, authenticated development APIs, and local English/Urdu TTS are verified.** Voice Home records only after an explicit microphone action, sends audio to the authenticated loopback API, displays an editable transcript, and submits reviewed text through the current conversation pipeline. Completed replies in Voice Home can be spoken by the local voices; regular Chat does not autoplay. Backend and frontend tests use mocked inference/capture. Actual local English and Urdu TTS inference and authenticated FastAPI synthesis passed. These are synthesis smoke tests, not listener-rated quality evaluations. Roman Urdu pronunciation, Tauri microphone access, Uvicorn process launch via the development launcher, and manual Tauri playback remain unverified. See the [Milestone 1A acquisition](voice-engine-setup-plan.md#milestone-1a-model-acquisition-result--2026-12-08), [Milestone 1B English inference](voice-engine-setup-plan.md#milestone-1b-real-local-stt-verification--2026-12-09), [Milestone 1C Urdu/multilingual evaluation](voice-engine-setup-plan.md#milestone-1c-urdu-and-multilingual-stt-evaluation--2026-12-09), [Milestone 2B backend integration](voice-engine-setup-plan.md#milestone-2b-development-backend-integration--2026-12-09), and [local TTS milestone](voice-engine-setup-plan.md#local-offline-tts-implementation--2026-12-09).

## Scope and privacy

The default `/voice` route is the voice conversation home; `/chat` opens the existing chat workspace, and `/voice-prototype` redirects to `/voice` for compatibility. `/voice-diagnostics` retains development-only engine status and manual STT/TTS controls. Voice Home reuses the mounted ChatPage conversation owner, shows the transcript for correction, then calls its existing send callback after the user presses **Send to chat**. Edited text and assistant replies follow the existing conversation persistence path; audio is not persisted. Microphone capture starts only after a user action. MediaRecorder holds up to 60 seconds in memory and uploads to the authenticated FastAPI endpoint on loopback. After a completed Voice Home turn, the optional-by-setting local TTS path synthesizes and plays the assistant text. No cloud speech service is used.

The voice flow requires the real Tauri session because API credentials come from Tauri's `get_api_token` bridge. Shared Voice/Chat navigation switches modes without reloading the application, and the root route opens Voice Home. Opening the app in a regular browser will not provide the Tauri API token. Windows WebView2 microphone and audio playback have not yet been confirmed in a launched app; the page handles unavailable APIs and permission denial, and no Tauri plugin or broad capability was added.

## Selected prototype engines

### STT: faster-whisper, multilingual Whisper Small

- Runtime: `faster-whisper==1.2.1`, `ctranslate2==4.9.2`, and `av==18.1.1` pinned in the optional voice requirements file. The PyAV pin is required because faster-whisper 1.2.1 uses an `av.open` argument removed by PyAV 19.
- Model: `Systran/faster-whisper-small` (multilingual, not the English-only `.en` model), pinned at revision `536b0662742c02347bc0e980a01041f333bce120`. Its model repository declares MIT and its converted weights are 483,546,902 bytes. It is present at `%LOCALAPPDATA%\TIA\voice-prototype\models\faster-whisper-small`; the backend uses `local_files_only=True` and never downloads it. Local CPU int8 initialization, one English transcription, and one Urdu-dominant mixed recording were tested; measured details and limitations are in the setup plan. The Urdu sample yielded Urdu script; Roman Urdu output and broader accuracy are not established.
- The adapter uses Whisper language auto-detection, `device="cpu"`, `compute_type="int8"`, and `local_files_only=True`; VAD is disabled. The model is initialized once on first use and retained in memory. Inference is serialized and runs in a worker thread. GPU inference is not selected or verified; RTX 3050 performance has not been measured.
- Urdu language support does not prove Pakistan-accent, code-switch, or Roman Urdu accuracy. Save private test recordings outside the repository and manually compare Urdu-script and Roman Urdu results.

### TTS: sherpa-onnx runtime with Piper-derived English and Urdu voices

- Runtime: `sherpa-onnx==2.0.2` plus `soundfile==0.14.0`; sherpa-onnx is Apache-2.0 and has a Windows x64 wheel for the project's Python 3.14 target.
- English model: pinned `en_US-joe-medium` from revision `cf910fb59f1d79ab3b625a63993a108751c6c25d`. The included card identifies the CC0 dataset and CC0 base lineage but does not expressly state a license for the resulting voice model; redistribution remains unresolved.
- Urdu model: pinned `ur_PK-fasih-medium-v2` from revision `3c9919bec280ce2a6f31a9de5d09108c336ddac1`; its included card declares MIT. The exact provenance, original and sherpa-converted hashes, and license qualifications are in [voice-tts-model-manifest.json](voice-tts-model-manifest.json).
- `piper-phonemize==1.5.0` converts English and Urdu text into Unicode phoneme codepoints for sherpa 2.0.2. Its bundled phonemizer data replaces the obsolete adapter requirement for a model-local `espeak-ng-data` folder. The Piper model's `.onnx.json` and `tokens.txt` are retained/generated from the pinned source config. sherpa ONNX conversion metadata is embedded in the runtime copy; untouched source weights remain in the local download cache.
- Voice Home provides a persisted automatic-spoken-reply checkbox (Voice mode only), Auto/English/Urdu choice, latest-reply replay, and stop controls. The Core enters speaking only while the HTML audio element is actually playing. The text response remains saved if synthesis fails. Roman Urdu text is passed unchanged to a selected phonemizer; pronunciation has not been evaluated, and no transliteration is performed.
- Runtime licenses are distinct: sherpa-onnx is Apache-2.0. The upstream `piper-phonemize` repository has an MIT license, but the exact installed wheel includes GPL-3.0 text and eSpeak-NG resources; distribution obligations need review. Joe's voice-model license is not explicit in the pinned card.
- Local CPU synthesis passed for short English and Urdu samples at 22,050 Hz, and the authenticated API returned valid mono PCM WAV for both. No listener-rated quality benchmark, Roman Urdu evaluation, GPU test, or manual Tauri playback was performed.

The isolated Python 3.14.3 voice environment imports faster-whisper 1.2.1, CTranslate2 4.9.2, FastAPI, PyAV 18.1.1, sherpa-onnx 2.0.2, soundfile 0.14.0, and piper-phonemize 1.5.0. ONNX 1.23.2 and ml_dtypes 0.7.0 were installed there only as model conversion tools; model inference does not require them. The main `backend/.venv` was not altered. Runtime packages are listed in `backend/voice/requirements.txt`.

## API

All routes inherit the existing loopback, host/origin, and per-session bearer-token middleware.

| Method and path | Behavior |
|---|---|
| `GET /api/v1/voice/status` | Reports optional package/model availability, including English and Urdu TTS separately. It checks files only. Transcription and synthesis lazily initialize models; no route downloads models. |
| `POST /api/v1/voice/transcribe` | Accepts raw WebM, Ogg, WAV, or MP4 with a UUID `X-TIA-Operation-ID`; validates the container header and 15 MiB upload bound; rejects audio longer than 60 seconds; returns `{success, text, language, language_probability, processing_duration_ms}`. The confidence value is `null` if the engine does not supply one. |
| `POST /api/v1/voice/synthesize` | Accepts JSON `{ "text": "...", "language": "en" | "ur" }` with an operation UUID; returns WAV audio. Input is nonblank and bounded to 2,000 characters; output is rejected above 60 seconds. |
| `POST /api/v1/voice/cancel` | Takes a UUID operation ID and sets its cooperative cancellation flag if active. Unknown/completed IDs report `cancelled: false`. |

Whisper checks cancellation between generated transcript segments. STT and TTS inference are serialized independently to bound CPU load and avoid concurrent use of a cached model. sherpa 2.0.2's generation callback cooperatively halts TTS at its next callback; cancellation does not preempt model loading or instantly discard work already inside native code.

The upload is bounded while reading the request. It is decoded only by the local configured engine; no arbitrary paths are supplied by the API. API errors distinguish invalid input, unsupported containers, unavailable engines, no speech, and decode/inference failure.

## Setup without changing the existing backend environment

Use the documented PowerShell procedure in [voice-engine-setup-plan.md](voice-engine-setup-plan.md). The development launcher selects `%LOCALAPPDATA%\TIA\voice-prototype\venv` only after checking required backend and voice imports and `pip check`; it falls back to `backend\.venv` if compatibility checks fail or `TIA_DEV_PYTHON` explicitly selects another interpreter. It passes the local model directory through `TIA_STT_MODEL_DIR` and restores the launcher process's prior token, port, and model-path environment values on exit. It does not alter production packaging or the main backend environment.

Both selected voice assets are pinned to immutable repository revisions, locally hashed, converted using sherpa's Piper metadata/token procedure, and smoke-tested. The plan records the actual results, licensing qualifications, and remaining playback and language-quality tests.

Open the app's Voice mode (or `/voice`) in Tauri to test only after confirming the model path is configured. In development, open `/voice-diagnostics` for engine checks and the older manual speech controls. A plain browser does not provide the Tauri token bridge used by the authenticated API. The pinned local model passed file/hash validation, CPU int8 initialization, and one English speech transcription. No Tauri microphone session was tested. CTranslate2 reports one CUDA device, but CUDA 12 cuBLAS and cuDNN 9 DLLs were not found on PATH; this task did not install CUDA or test GPU inference.

## Tests and verification

Backend tests mock inference; they cover supported/invalid audio containers, empty/oversized input, authentication, model file status, fixed CPU int8/local-only loader arguments, serialized inference, successful/error API responses, and cancellation. The frontend Vitest suite mocks the microphone and API while covering permission denial/retry, recording start/stop, upload failure/retry, transcript editing/submission, and component cleanup. These tests do not measure speech quality or replace an actual Tauri microphone/model run.

## Limitations and next work

- The STT model loads from the pinned local directory in CPU int8 mode; one English sample and one Urdu-dominant mixed recording transcribed. These are smoke tests, not scored accuracy evaluations. A single Urdu-dominant recording is insufficient to claim general Urdu or code-switch accuracy. The transcript used Urdu script, including for “manager” and “call”; native Roman Urdu output remains unverified and is not demonstrated by this sample.
- No separate Urdu-only or Roman-Urdu-specific recording was available in the checked locations. A genuine recording with a human reference transcript is needed for broader Urdu, mixed-language, and Roman Urdu evaluation. No TTS sample was evaluated.
- GPU auto-selection may need CUDA 12 cuBLAS/cuDNN 9 setup for faster-whisper. CPU mode and memory/latency need measuring while Qwen is idle and active.
- Browser/WebView2 microphone prompt and playback CSP were prepared but not inspected in a launched Tauri runtime.
- TTS text is bounded to 2,000 characters and generated speech to 60 seconds. Voice Home reports over-limit replies without altering their text.
- TTS generation cancellation uses the sherpa callback and is cooperative, not immediate during model loading/native sections.
- The model paths are environment variables, not user-facing persistent settings. No SQLite schema or conversation data changes were made.
- Packaging the optional Python wheels, CUDA libraries, backend process supervision, model acquisition, license notices, and model update strategy remain a later packaging decision.

Next work: evaluate English/Urdu/Roman Urdu and mixed-language accuracy across recordings with human references, verify a Tauri microphone session, and benchmark CPU/GPU resource use. Voice uses the existing current chat and does not add continuous listening or a second conversation store.

## Reference checks

- [faster-whisper package and model inference](https://github.com/SYSTRAN/faster-whisper)
- [faster-whisper multilingual Small model card and MIT license](https://huggingface.co/Systran/faster-whisper-small)
- [sherpa-onnx 2.0.2 Windows/Python package information](https://pypi.org/project/sherpa-onnx/2.0.2/)
- [sherpa-onnx Urdu Fasih model and Python usage](https://k2-fsa.github.io/sherpa/onnx/tts/all/Urdu/vits-piper-ur_PK-fasih-medium.html)
- [Fasih Urdu model card, declared MIT license and v2 training notes](https://huggingface.co/rhasspy/piper-voices/blob/main/ur/ur_PK/fasih/medium/MODEL_CARD)
- [Piper English Joe voice model card](https://huggingface.co/rhasspy/piper-voices/blob/main/en/en_US/joe/medium/MODEL_CARD)
- [Tauri WebView2 microphone permission background](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/winrt/microsoft_web_webview2_core/corewebview2permissionkind)
