# TIA Voice Engine Prototype

**Status: PARTIALLY IMPLEMENTED.** The isolated dev page, authenticated local API, request validation, optional engine adapters, and mocked backend tests are implemented. Local speech inference, real microphone access in Windows WebView2, voice quality, and cancellation during native inference are not verified. No packages or models were installed or downloaded during this work.

## Scope and privacy

The default `/voice` route is the voice conversation home; `/chat` opens the existing chat workspace, and `/voice-prototype` redirects to `/voice` for compatibility. `/voice-diagnostics` retains engine status and manual STT/TTS controls in development only. The voice UI reuses ChatPage's active conversation and sends recognized text through the existing authenticated chat stream. Recognized text and assistant replies therefore follow the existing conversation persistence path; recorded audio and synthesized audio are not persisted by the voice API. Microphone capture starts only after the user presses the visible microphone control. MediaRecorder buffers up to 60 seconds in memory, then sends the recording to the authenticated FastAPI endpoint on loopback. There is no cloud speech service.

The voice flow requires the real Tauri session because API credentials come from Tauri's `get_api_token` bridge. Shared Voice/Chat navigation switches modes without reloading the application, and the root route opens Voice Home. Opening the app in a regular browser will not provide the Tauri API token. Windows WebView2 microphone permission has not yet been confirmed in a launched app; the page handles unavailable APIs and permission denial, and no Tauri plugin or broad capability was added.

## Selected prototype engines

### STT: faster-whisper, multilingual Whisper Small

- Runtime: `faster-whisper==1.2.1`, with `ctranslate2==4.9.2` pinned in the optional voice requirements file.
- Suggested model: `Systran/faster-whisper-small` (multilingual, not the English-only `.en` model). Its model repository declares MIT and its converted weights are about 484 MB. The model must be placed locally; the backend uses `local_files_only=True` and never downloads it.
- The adapter uses Whisper language auto-detection, VAD, int8 compute, and `device="auto"`. GPU use depends on compatible CUDA/cuBLAS/cuDNN runtime availability; CPU fallback and RTX 3050 performance have not been measured. The model is initialized lazily and retained in memory.
- Urdu language support does not prove Pakistan-accent, code-switch, or Roman Urdu accuracy. Save private test recordings outside the repository and manually compare Urdu-script and Roman Urdu results.

### TTS: sherpa-onnx runtime with Piper-derived English and Urdu voices

- Runtime: `sherpa-onnx==2.0.2` plus `soundfile==0.14.0`; sherpa-onnx is Apache-2.0 and has a Windows x64 wheel for the project's Python 3.14 target.
- English model: `en_US-joe-medium`, approximately 63.2 MB. Its upstream card declares MIT and lists a CC0 dataset; the current training lineage must still be checked before redistribution because Piper notes some same-name models have been retrained and old copies differ.
- Urdu model: `vits-piper-ur_PK-fasih-medium`, a sherpa-onnx VITS package converted from Piper's Urdu Pakistan Fasih voice. The current upstream model card declares MIT; the v2 ONNX file is approximately 64.8 MB. The sherpa-onnx package includes model assets such as tokens and `espeak-ng-data`; review the exact archive notices and model card if redistributing. No model archive is included here.
- The UI lets the tester select English or Urdu and reports model availability for each. It does not convert Roman Urdu to Urdu script.
- This uses the sherpa-onnx runtime, not Piper's GPL-3.0-or-later Python engine. The selected Urdu model's declared license and the runtime's Apache license are separate. Local personal testing is not a determination of rights for a future installer or redistribution.
- The current TTS adapter uses one configured VITS model folder. It has not been tested for pronunciation, Roman Urdu, code-switching, or playback latency. The user's speech samples should decide quality before choosing an English voice or a final product default.

Package/model compatibility is based on published package metadata, not a successful installation in this task. The existing backend virtual environment was not altered. The optional requirements are in `backend/voice/requirements.txt`.

## API

All routes inherit the existing loopback, host/origin, and per-session bearer-token middleware.

| Method and path | Behavior |
|---|---|
| `GET /api/v1/voice/status` | Reports optional package/model folder availability, including English and Urdu TTS separately. It does not download or initialize model files. |
| `POST /api/v1/voice/transcribe` | Accepts raw WebM, Ogg, WAV, or MP4 with a UUID `X-TIA-Operation-ID`; validates container header and 15 MiB upload bound; returns editable text and detected language. Decode rejects recordings over 60 seconds. |
| `POST /api/v1/voice/synthesize` | Accepts JSON `{ "text": "...", "language": "en" | "ur" }` with an operation UUID; returns WAV audio. Input is nonblank and bounded to 500 characters; output is rejected above 60 seconds. |
| `POST /api/v1/voice/cancel` | Takes a UUID operation ID and sets its cooperative cancellation flag if active. Unknown/completed IDs report `cancelled: false`. |

Whisper checks cancellation between generated transcript segments. The sherpa-onnx VITS API used here does not expose a cancellation callback in this adapter, so cancellation cannot interrupt native TTS generation. Stop immediately halts browser playback, requests backend cancellation, and aborts the response; this is not equivalent to stopping inference. There is no client disconnect task registry yet.

The upload is bounded while reading the request. It is decoded only by the local configured engine; no arbitrary paths are supplied by the API. API errors distinguish invalid input, unsupported containers, unavailable engines, no speech, and decode/inference failure.

## Setup without changing the existing backend environment

Use the complete, verified PowerShell procedure in [voice-engine-setup-plan.md](voice-engine-setup-plan.md). It creates a separate environment under `%LOCALAPPDATA%\TIA\voice-prototype`, acquires model files only when you run the commands, checks both adapters' required folder layouts, configures model paths, and starts the existing authenticated Tauri development launcher. The optional interpreter override is session-local and leaves `backend\.venv` untouched.

The Joe model command is explicitly gated on inspecting the model card included with the exact downloaded artifact. Do not assume the current upstream card describes an older or unpinned sherpa conversion. The plan also documents that runtime status does not prove models load and gives English, Urdu, Roman Urdu, mixed-language, TTS and GPU acceptance measurements.

Open the app's Voice mode (or `/voice`) in Tauri for conversation. In development, open `/voice-diagnostics` directly for engine checks and manual speech testing; it is not part of normal user navigation. A plain browser does not provide the Tauri token bridge used by the authenticated API. The frontend integration has not been exercised with installed models or a Tauri microphone session.

## Tests and verification

Backend tests mock engine availability and inference; they cover supported/invalid audio containers, empty/oversized input, authentication, status, unavailable STT/TTS, successful mocked API responses, request validation, and active/unknown-operation cancellation. They do not test model quality, recording devices, real package imports, or successful actual inference. The frontend has no configured test runner; `npm.cmd run build` checks strict TypeScript and the production Vite bundle.

## Limitations and next work

- No voice package or model was installed; the status should report unavailable for each engine/language until the packages and corresponding local model paths exist.
- No live speech or TTS sample was evaluated. English and Urdu quality, Roman Urdu input, spoken Roman Urdu, and Urdu-English mixed content remain unverified.
- GPU auto-selection may need CUDA 12 cuBLAS/cuDNN 9 setup for faster-whisper. CPU mode and memory/latency need measuring while Qwen is idle and active.
- Browser/WebView2 microphone prompt and playback CSP were prepared but not inspected in a launched Tauri runtime.
- TTS text is currently bounded to 500 characters and generated speech to 60 seconds.
- TTS native inference cannot be interrupted, and backend concurrency is not globally serialized yet.
- The model paths are environment variables, not user-facing persistent settings. No SQLite schema or conversation data changes were made.
- Packaging the optional Python wheels, CUDA libraries, backend process supervision, model acquisition, license notices, and model update strategy remain a later packaging decision.

Next work: install the optional dependencies in the isolated voice environment, obtain user-approved local model files, verify a real Windows Tauri microphone/playback session, benchmark English/Urdu/Roman Urdu samples on the RTX 3050, and evaluate whether transcript correction or language selection needs UI support. Voice uses the existing current chat and does not add continuous listening or a second conversation store.

## Reference checks

- [faster-whisper package and model inference](https://github.com/SYSTRAN/faster-whisper)
- [faster-whisper multilingual Small model card and MIT license](https://huggingface.co/Systran/faster-whisper-small)
- [sherpa-onnx 2.0.2 Windows/Python package information](https://pypi.org/project/sherpa-onnx/2.0.2/)
- [sherpa-onnx Urdu Fasih model and Python usage](https://k2-fsa.github.io/sherpa/onnx/tts/all/Urdu/vits-piper-ur_PK-fasih-medium.html)
- [Fasih Urdu model card, declared MIT license and v2 training notes](https://huggingface.co/rhasspy/piper-voices/blob/main/ur/ur_PK/fasih/medium/MODEL_CARD)
- [Piper English Joe voice model card](https://huggingface.co/rhasspy/piper-voices/blob/main/en/en_US/joe/medium/MODEL_CARD)
- [Tauri WebView2 microphone permission background](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/winrt/microsoft_web_webview2_core/corewebview2permissionkind)
