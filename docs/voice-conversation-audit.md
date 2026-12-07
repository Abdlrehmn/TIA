# TIA Dedicated Voice Conversation — Read-only Audit

**Audit date:** 2026-12-05  
**Status:** Audit only. No voice feature is implemented. No application code,
database schema, dependency manifest, Tauri configuration, search behavior, or
conversation-management behavior was changed for this audit.  
**Hardware context:** RTX 3050 8 GB as reported in the project request; not
benchmarked during this audit.  
**Python context:** The repository's `backend/.venv` reports Python 3.14.3.

## Executive recommendation

Keep the browser UI responsible for explicit microphone activation, recording
status, transcript review, and audio playback. Keep audio decoding, speech
models, and inference in the local FastAPI backend. Do not give React shell or
OS access, and do not route audio to a hosted service. Start with push-to-talk
and a final transcript inserted into the existing text-send path. Add spoken
answers as a separately cancellable playback step after transcript/chat
behavior is proven.

For speech recognition, benchmark **faster-whisper multilingual** and
**sherpa-onnx** on a fixed local English, Urdu, and Urdu-English code-switch
corpus. Faster-whisper is the simplest general multilingual baseline and has
current CPython 3.14 Windows dependency wheels; sherpa-onnx offers prebuilt
Windows wheels and a separately published Urdu streaming Zipformer candidate.
Neither candidate has been tested on TIA's hardware or on the owner's speech.
Treat the Urdu-specific model as an experiment, not an assumed winner.

For speech synthesis, prototype **Piper voices through sherpa-onnx's ONNX
runtime path** for English and Urdu, and compare with native Windows voices for
English. Current Piper voice metadata lists English and Urdu (`ur_PK`) voices;
this establishes model availability, not Urdu pronunciation quality. Review
each selected voice's model card and dataset/license terms before packaging.
Piper engine code is GPL-3.0-or-later, which is a distribution decision that
must be reviewed. sherpa-onnx also documents Urdu TTS models, but each model's
voice quality and license must be assessed individually.

## 1. Current frontend chat architecture and submission

- `frontend/src/pages/ChatPage.tsx` composes `Sidebar`, `ConversationArea`,
  `ChatInput`, and `SettingsModal`. It owns the one active chat stream and its
  abort controller.
- `frontend/src/components/chat/ChatInput.tsx` submits text through `onSend`.
  Enter submits; Shift+Enter inserts a newline. The microphone button is a
  disabled visual placeholder.
- `ChatPage.handleSend` calls `useConversations.sendMessage`, creates a local
  assistant placeholder, then calls `streamChatMessage` with the existing
  conversation ID and stable user/assistant message IDs. Stream deltas update
  that conversation by ID, independent of later selection changes.
- `frontend/src/lib/api.ts` sends authenticated JSON to
  `POST /api/v1/chat/stream` and consumes SSE `start`, `delta`, `done`, and
  `error` events. Its bearer token is fetched from the Tauri core bridge.
- The conversation hook owns summary/detail state, lazy loading, local cache
  recovery, and selection. SQLite is backend-owned. Voice transcripts should
  reuse `handleSend` and this same turn contract rather than create a separate
  voice-only conversation store.

## 2. TIA Core and state control

`frontend/src/components/core/TIACore.tsx` exposes the TypeScript union
`idle | thinking | listening | speaking | error`. The geometric mesh is drawn
on Canvas at a capped 30 fps; CSS animates the rings and satellites. It pauses
when the document is hidden and respects `prefers-reduced-motion`.

Current state wiring is limited to:

- `idle` for the empty/welcome experience.
- `thinking` while an assistant reply is pending/streaming.
- `listening`, `speaking`, and `error` have visual definitions only. They are
  not connected to a microphone, audio playback, or voice failure signal.
- No audio amplitude is sampled or simulated.

Voice integration should drive `listening` only while an active microphone
track/recording session exists, `thinking` during backend generation, and
`speaking` only while actual TTS playback is active. `error` should represent a
real capture/transcription/playback error and return to an explicit stopped or
idle state. Keep animation presentation separate from audio lifecycle logic.

## 3. Microphone button and existing audio code

The microphone button in `ChatInput.tsx` has `disabled`, a title saying input
is not implemented, and an accessible label saying the same. It does not call
`getUserMedia`, request permission, record, or submit audio.

The repository search found no application implementation of MediaRecorder,
AudioWorklet, Web Audio input analysis, audio playback, STT/TTS, SoundDevice, or
voice-session orchestration. Existing Playwright usage is for webpage
retrieval and is unrelated to audio. Existing `playwright` is not a speech or
microphone dependency. Frontend dependencies contain React, Vite, Tailwind,
Lucide, and Markdown packages; backend `requirements.txt` contains FastAPI,
Uvicorn, Pydantic, DDGS, Scrapling, and Playwright, with no speech/audio
package.

## 4. Tauri microphone permissions and capabilities

`frontend/src-tauri/capabilities/default.json` grants only `core:default`.
`src-tauri/src/lib.rs` registers only the existing `get_api_token` command
(plus debug logging). There is no microphone Tauri plugin, native audio
command, or explicit media permission handling. The Tauri configuration uses
the current minimal capability boundary and a CSP that allows the local API
origin.

Tauri capabilities govern access to Tauri/plugin APIs exposed to the WebView;
they are not themselves a browser microphone permission grant. Browser
`getUserMedia` prompts for media permission in a secure context, while WebView2
has a microphone permission kind and `PermissionRequested` event. Before
shipping, verify whether Tauri 2's Windows WebView2 presents and persists the
needed user consent by default. If the app must handle that event itself, add a
narrow Rust-side allow/deny flow scoped to the main WebView and microphone
permission. Do not add shell, filesystem, or unrestricted OS APIs. Windows
privacy settings can also disable microphone access globally or for desktop
apps; surface a clear recoverable error when access is denied.

The development origin is `http://localhost:1420` and packaged Tauri uses its
configured local WebView origin. `getUserMedia` requires a secure context;
localhost is a browser secure-context exception, and Tauri's packaged custom
origin must be tested on the actual supported WebView2 runtime. Browser capture
is technically feasible but is not yet verified in this project.

## 5. Browser/WebView capture support and constraints

The most direct initial capture path is WebView `navigator.mediaDevices`
(`getUserMedia({ audio: ... })`) plus `MediaRecorder`. It stays in the frontend
presentation layer and avoids a new Tauri audio plugin. A user gesture should
start capture; the UI must show a persistent recording indicator and a direct
stop control. Always stop every `MediaStreamTrack` on stop, send, error,
conversation change, component teardown, and app close.

Expected failure cases include unsupported `mediaDevices`/`MediaRecorder`, an
insecure origin, user denial (`NotAllowedError`), no device
(`NotFoundError`), a busy/blocked device (`NotReadableError`), Windows privacy
settings, and codec/container differences. Inspect `MediaRecorder.isTypeSupported`
before choosing a MIME type. WebView2 codec output must be decoded in backend
tests; do not assume every machine emits the same WebM/Opus variant.

The current CSP does not declare a `media-src` policy. If generated TTS audio is
played from a `blob:` URL, assess a narrowly scoped `media-src 'self' blob:`
policy. The current `connect-src` includes `http://127.0.0.1:8000`, which is
the API origin used by the frontend. Do not loosen the CSP generally.

`SpeechRecognition` / browser Web Speech recognition is not recommended as the
engine: browser implementations vary, and some implementations use remote
recognition services. TIA requires deterministic local inference. Browser
`speechSynthesis` is also not a stable offline voice contract: it reflects
voices installed/available to the host, and cannot guarantee Urdu coverage.

## 6. Backend architecture and local audio API

FastAPI is a loopback service on `127.0.0.1:8000`. `/health` is unauthenticated;
all other routes require the per-launch bearer token, host/origin checks, and a
loopback peer. `main.py` currently owns route declarations and lifespan setup;
the conversation store owns SQLite operations. The backend lifespan is already
used to start/stop the webpage Playwright retriever, but it does not own any
audio runtime.

Proposed local flow:

1. Frontend captures a bounded push-to-talk clip after explicit activation.
2. Frontend posts the clip to an authenticated loopback voice-transcription
   endpoint. Bound duration, byte size, content type, and decoder work before
   accepting it. Do not persist raw recordings by default.
3. Backend decodes/resamples to the engine's expected mono sample rate, runs
   local STT, and returns transcript plus detected language and safe
   diagnostic metadata. Do not log audio, bearer tokens, or full transcripts by
   default.
4. Frontend presents the transcript for correction (at least in the first
   milestone); submit it through the existing text chat `handleSend` path.
5. For TTS, frontend submits completed assistant text to a local synthesis
   endpoint and plays the bounded response. Keep playback cancellation
   independent from chat-generation cancellation.

Multipart upload is conventional for short clips, but the present CORS config
allows JSON and Authorization headers and common methods; add `multipart/form-data`
only if that implementation chooses multipart. A raw bounded binary body is
another option. For streaming capture, evaluate a local websocket or framed
upload contract later; browser WebSocket authentication cannot use arbitrary
Authorization headers, so do not reuse the HTTP bearer scheme without an
explicit, private handshake design. Do not add audio endpoints until the
backend's packaged process supervision and token handoff are addressed for the
installed-app target.

## 7. Existing dependencies relevant to voice

No existing app dependency performs speech recognition or synthesis.

- `playwright` is already installed for page retrieval only. Reusing it for
  audio would be a role error.
- No FFmpeg/PyAV, ONNX Runtime, Torch, CTranslate2, SoundDevice, WebRTC VAD,
  Piper, sherpa-onnx, or faster-whisper dependency is present in
  `backend/requirements.txt`.
- Browser capture/playback can use Web APIs without an npm audio package.
  Add a frontend dependency only if a concrete UI/audio need remains unmet.

Prefer voice-specific optional dependencies or an explicit voice requirements
file if the backend's base install should remain lean. Do not install anything
as part of this audit.

## 8. Python 3.14.3 and RTX 3050 8 GB compatibility

The actual project venv reports Python 3.14.3. This audit did not install or
import candidate audio packages.

- Python 3.14 is not a categorical blocker. Current PyPI listings include
  Windows CPython 3.14 wheels for CTranslate2 and sherpa-onnx; Piper's current
  Windows wheel uses the CPython 3.9 stable ABI tag. Confirm the exact pinned
  release and all transitive wheels in a disposable environment before
  changing project dependencies.
- faster-whisper uses CTranslate2. Its documented recent GPU setup requires
  CUDA 12 cuBLAS and cuDNN 9. Windows library discovery/redistribution is a
  separate packaging task. CPU INT8 is a useful fallback.
- sherpa-onnx publishes Windows CPU wheels and separate CUDA-enabled wheels;
  current docs list CUDA 11.8 and CUDA 12.8/cuDNN 9 routes. The CUDA wheel is
  large and brings runtime DLL requirements. Establish a CPU path first.
- Piper on Windows has a stable-ABI Python wheel, but Piper's engine license
  and each model's license are separate distribution questions.
- The 8 GB GPU is shared with Ollama/Qwen3.4b. A Whisper model that fits by
  itself may compete with Ollama for VRAM and make both slower or cause
  allocation failures. Benchmark sequential inference and CPU fallback; do
  not promise simultaneous GPU STT and generation.

## 9. Free, offline-capable STT candidates

| Candidate | Evidence and fit | Main trade-offs / audit recommendation |
|---|---|---|
| **faster-whisper + multilingual Whisper model** | Local CTranslate2 inference; English and Urdu are in Whisper's language inventory. Supports GPU FP16/INT8 and CPU INT8 modes. Current CTranslate2 Windows CPython 3.14 wheels are listed. | Best general baseline for mixed English/Urdu and a straightforward FastAPI worker. Not proven on Roman Urdu speech, code-switching, this GPU, or concurrent Qwen load. Initial benchmark should compare small/medium and a larger model; avoid selecting a large model before VRAM tests. GPU requires CUDA/cuDNN setup. |
| **sherpa-onnx multilingual Whisper or language-specific models** | Offline inference, Windows CPU wheels, optional CUDA wheels, streaming/VAD capabilities, and a multilingual model catalog. PyPI currently lists CPython 3.14 Windows wheels. | One runtime can support multiple model families but each model has its own size, license, quality, and decoding behavior. Validate exact English/Urdu models rather than treating runtime language coverage as model coverage. CPU is the safest first build. |
| **Urdu Streaming ASR Zipformer 20M with sherpa-onnx** | A current community project publishes ONNX INT8/FP32 Urdu streaming inference and reports evaluation across Urdu speech sets. | Urdu-focused candidate, not an established English recognizer. Reported WER ranges from 12.83% on its RASA set to 33.48% on its code-switch set; evaluation protocol and dataset match must be reviewed. Separate code and weights/data license terms; not verified on TIA's microphone or Windows installation. Use as a benchmark candidate, not default. |
| **whisper.cpp** | Native C/C++ implementation of Whisper with quantized models and Windows build options; avoids a Python binding for the inference core. Useful if Python packaging becomes problematic. | Requires a native library/sidecar build, lifecycle, IPC, and packaging work. TIA's Tauri shell deliberately has minimal capabilities and backend process supervision is unfinished; do not start by adding an unmanaged subprocess. Test CPU/GPU build and model license/quality first. |
| **OpenAI Whisper Python package** | Multilingual baseline and Urdu language entry are documented. | PyTorch has a large dependency/runtime footprint and 8 GB VRAM contention risk. faster-whisper or sherpa-onnx is a better first inference-engine comparison for this local Windows stack. |

Whisper supports an Urdu language code, but that does not guarantee dialect,
Pakistan-accent, Urdu-English switching, or Roman Urdu transcription quality.
Do not assume which script a selected checkpoint will emit without testing it
on target samples. TIA can accept Unicode Urdu text today. Whether voice
transcripts should be converted to Roman Urdu is a product decision and should
not be conflated with recognition accuracy.

## 10. Free, offline-capable TTS candidates

| Candidate | Evidence and fit | Main trade-offs / audit recommendation |
|---|---|---|
| **Piper through sherpa-onnx / Piper runtime** | Current Piper voice catalog lists English and Urdu Pakistan (`ur_PK`) voices, ONNX models, and local inference. Piper CLI creates WAV output. `piper-tts` has a Windows stable-ABI wheel compatible by tag with CPython 3.14. | Prototype one English and one Urdu voice. Listen to native Urdu script, Roman Urdu, English names, code-switching, numerals, and punctuation. Piper code is GPL-3.0-or-later; voice weights have separate cards/licenses. Confirm legal and packaging fit before distribution. |
| **sherpa-onnx catalogued Urdu and English TTS models** | Official sherpa-onnx model catalog has monolingual Urdu and English TTS entries and documents Windows/CPU/GPU runtimes. | Model quality, naturalness, voice diversity, licensing, and pronunciation must be checked model-by-model. “Listed” is not a quality endorsement. A single runtime can ease packaging if the selected models are available in compatible formats. |
| **Windows installed speech voices** | Windows `SpeechSynthesizer` can enumerate and use Microsoft-signed voices installed on the system. This may provide a no-extra-model English fallback. | Voice availability is machine/language-pack dependent; do not assume Urdu is installed or offline. Integrating WinRT from the current minimal Tauri shell adds native work. Not the cross-machine default. |
| **Kokoro and other multilingual neural TTS** | Potential local alternatives exist, but the current audit did not verify a maintained Windows/Python 3.14 Urdu-capable package and suitable model/license combination. | Do not select until Urdu language and script support, offline behavior, Windows wheels, voice license, and RTX/CPU resource usage are demonstrated. |

Piper's upstream model list and sherpa-onnx's TTS catalog are the strongest
audited evidence for Urdu availability. Neither provides a TIA-specific
quality result. Every model requires a model-card/license and sample review.

## 11. Roman Urdu and spoken Urdu processing

- Roman Urdu is the user's Latin-script rendering of Urdu, not a separate
  language identifier. Current text chat accepts it directly; a multilingual
  Urdu ASR model may instead return Urdu Arabic-derived script.
- Prefer preserving the recognizer transcript as returned and let the
  existing chat model consume it. Do not silently transliterate or translate
  the user's words before submission.
- Urdu TTS models generally expect Urdu script/phonemization, not Roman Urdu.
  Test actual model input behavior. If Roman Urdu is to be spoken, compare a
  deterministic transliteration layer and a model-generated spoken-text
  rendering; both can change names, numbers, or meaning. Keep the displayed
  assistant answer authoritative and do not read code, URLs, or markdown
  syntax aloud by default.
- For mixed-language answers, define whether TIA segments utterances by
  language, uses one multilingual voice, or offers a spoken-language setting.
  Language detection at sentence level and English names embedded in Urdu need
  explicit tests.

## 12. Playback, interruption, cancellation, and listening modes

The first usable scope should be **push-to-talk, bounded recording, transcript
review, then ordinary text chat**. It has an obvious start/stop boundary and
does not require VAD or background capture.

Later TTS should use a distinct audio controller with explicit states such as
`idle`, `requestingPermission`, `listening`, `transcribing`, `thinking`,
`speaking`, and `error`. Existing `TIACoreState` can reflect a subset but
should not own these transitions.

For stop/interruption, abort the in-flight audio request, stop and release all
microphone tracks, stop/pause current playback, revoke any object URLs, clear
queued speech chunks, and settle the UI state. Keep “stop TIA generation” and
“stop speaking” distinct actions. If the user starts a new turn during
playback, define whether playback stops immediately; never let stale audio
continue after conversation switching or deletion.

Do not implement always-on capture or wake-word listening in the dedicated
conversation MVP. Continuous listening needs visible persistent state, device
and permission recovery, VAD, privacy review, CPU/GPU budget, and an explicit
stop path. Audio amplitude visualization should use a real playback/capture
signal (for example Web Audio analyser data) and pause when inactive or under
reduced-motion policy.

## 13. Conversation IDs and persistence reuse

No audio table is needed for the initial voice conversation. After the user
accepts a transcript, send it as the `message` through the existing
`POST /api/v1/chat/stream` metadata and the current active `conversation_id`,
`user_message_id`, and `assistant_message_id`. The backend's existing
`begin_turn` and `complete_turn` save text messages and turn provenance in the
existing SQLite schema. The assistant response stays visible as text even if
TTS fails or is stopped.

Do not save raw microphone audio by default. If a future user-approved feature
requires audio history, treat that as a separate data-retention decision with
explicit storage, deletion, encryption-at-rest, migration, and UI contracts;
do not add it implicitly to conversation rows.

## 14. Installed-app packaging requirements

The current `tauri build` produces an NSIS frontend shell, but project docs
state that packaged Python backend supervision and private token handoff are
not implemented. A working installed voice app therefore requires solving the
same backend lifecycle gap before speech can work in production.

Packaging work must account for:

- A trusted backend runtime and private per-launch bearer-token handoff; never
  ship a static token in frontend assets or command-line arguments.
- Pinning Python 3.14.3-compatible wheels for STT/TTS and native ONNX/CTranslate2
  dependencies, plus Windows VC runtime/CUDA DLL discovery where applicable.
- A deterministic CPU fallback that does not require NVIDIA libraries.
- Model and voice downloads/storage, checksums, license notices, update policy,
  and offline first-run behavior. Do not silently fetch models on launch.
- NSIS installer size and per-user model storage. Large STT weights should not
  automatically be embedded in the installer without a size/update decision.
- WebView2 microphone prompt behavior, Windows microphone privacy settings,
  default input/output device behavior, and CSP media playback with the real
  installed origin.
- Clean shutdown of audio tracks, model workers, pending requests, and backend
  processes. Do not leave a capture device active after closing the window.

## 15. Recommended implementation order and likely files

These are proposals for later, separately authorized implementation steps;
none were performed in this audit.

### Step 1 — Model and runtime compatibility spike

Use a disposable environment and a fixed sample corpus to compare candidate
installation, load time, cold/warm latency, CPU/GPU use, peak RAM/VRAM, accuracy,
and code-switch behavior. Keep microphone capture out of this first spike.

Likely files if results are committed:

- `backend/requirements-voice.txt` (optional voice dependency set) or a pinned
  addition to `backend/requirements.txt` if the owner chooses always-installed
  voice.
- `backend/tests/fixtures/voice/` only for small redistributable licensed test
  clips; otherwise keep private corpus outside the repository and document
  checksums/labels.
- `docs/voice-model-evaluation.md` for reproducible results, model hashes,
  licenses, and hardware measurements.

### Step 2 — Explicit push-to-talk capture and transcript review

Implement browser capture lifecycle, visible permission/recording state,
timeout and size limits, track cleanup, cancellation, and local transcription.
Transcript review should precede automatic send in the first UX iteration.

Likely files:

- `frontend/src/components/chat/ChatInput.tsx` — enable/replace the placeholder
  mic control and expose recording state.
- `frontend/src/hooks/useVoiceCapture.ts` — capture, MediaRecorder, permissions,
  track cleanup, duration limit, and abort lifecycle.
- `frontend/src/types/voice.ts` — typed capture/transcription states and
  response contracts.
- `frontend/src/lib/api.ts` — authenticated bounded local transcription call.
- `frontend/src/pages/ChatPage.tsx` — connect approved transcript to the
  existing `handleSend` path without changing text chat behavior.
- `frontend/src-tauri/tauri.conf.json` — only if a narrow media CSP adjustment
  is needed after WebView verification.
- `frontend/src-tauri/src/lib.rs` — only if WebView2 permission-event handling
  is demonstrated to be necessary.
- `backend/app/main.py` or a focused `backend/app/api/voice.py` router — local
  authenticated transcription endpoint.
- `backend/app/services/speech_recognition.py` — model initialization,
  bounded decode/resampling, inference, and deterministic cleanup.
- `backend/app/core/config.py` — bounded voice/model configuration, if needed.
- `backend/requirements-voice.txt` (or `backend/requirements.txt`) — pinned
  runtime dependencies.
- `backend/tests/test_voice_api.py`, `backend/tests/test_speech_recognition.py`
  — mocked deterministic validation, authentication, size, format, and failure
  tests.

### Step 3 — Turn transcript into an ordinary conversation message

Reuse existing conversation identity, chat SSE, persistence, and error paths.
Verify transcript confirmation, quick re-record, selection change, and
conversation deletion while capture/transcription is active.

Likely files:

- `frontend/src/pages/ChatPage.tsx`
- `frontend/src/hooks/useConversations.ts` only if lifecycle coordination
  needs a minimal exposed API; do not duplicate conversation state.
- `frontend/src/components/chat/ChatInput.tsx`
- `frontend/src/components/chat/ConversationArea.tsx` only for transcript
  confirmation/status presentation if required.
- `frontend/src/types/voice.ts`
- frontend interaction tests if/when a test runner is selected.
- `backend/tests/test_conversation_chat.py` only if API integration needs
  regression coverage; existing chat conversation IDs and storage contract
  should remain unchanged.

### Step 4 — User-triggered TTS playback

Add one selected voice per language, text normalization, an authenticated local
synthesis endpoint, playback controls, and independent stop/cancel state. Keep
assistant text available if TTS is disabled or errors.

Likely files:

- `frontend/src/components/chat/MessageBubble.tsx` — play/stop action for
  assistant messages.
- `frontend/src/hooks/useVoicePlayback.ts` — audio fetch/playback queue,
  cancellation, object URL cleanup, and actual speaking/amplitude signals.
- `frontend/src/types/voice.ts`
- `frontend/src/lib/api.ts`
- `frontend/src/pages/ChatPage.tsx` — integrate playback lifecycle and Core
  state source.
- `backend/app/main.py` or `backend/app/api/voice.py`
- `backend/app/services/speech_synthesis.py`
- `backend/tests/test_speech_synthesis.py`, `backend/tests/test_voice_api.py`
- `frontend/src-tauri/tauri.conf.json` if a tested `blob:` media source needs
  a narrowly scoped CSP update.

### Step 5 — Packaging, language quality, and optional hands-free modes

Only after push-to-talk and playback work in the installed app, assess backend
supervision, model asset management, offline installation, GPU fallback,
English/Urdu quality, and only then VAD/continuous-listening requirements.

Likely files:

- `scripts/dev.ps1` and a future packaged backend launcher/supervisor.
- `frontend/src-tauri/tauri.conf.json`, `frontend/src-tauri/Cargo.toml`,
  `frontend/src-tauri/src/lib.rs`, and reviewed capabilities only for the
  narrowly scoped packaging/permission design.
- `backend/requirements-voice.txt`, `backend/app/core/config.py`, and
  `backend/app/services/` model lifecycle modules.
- `backend/tests/` packaging/model lifecycle tests and a separate manual
  hardware test protocol.
- `README.md`, `ui.md`, and `docs/PROJECT_STATUS.md` when features are actually
  implemented and verified.

## Risks and unresolved questions

1. Will the selected Urdu ASR handle Pakistani English-Urdu code-switching,
   names, and Roman Urdu expectations at acceptable quality on real speech?
2. Should transcripts display Urdu script as recognized, or be transliterated
   to Roman Urdu? Product behavior and acceptance samples are not defined.
3. Can an Urdu TTS voice pronounce Roman Urdu, or must text be converted to
   Urdu script? Which voice/model license is acceptable for NSIS distribution?
4. Does Tauri's packaged Windows WebView2 prompt for microphone access and
   remember a user choice on the target Windows versions? This was not run.
5. Which audio container/sample-rate/device behaviors occur across the owner's
   supported microphones and WebView2 versions?
6. Can the 8 GB RTX 3050 run STT and Qwen3:4b without unacceptable VRAM
   contention? No load benchmark was run.
7. Should model downloads be optional first-run downloads, included in an
   installer, or provided as a separately licensed model pack? Offline first
   install behavior needs a product decision.
8. Is Piper's GPL engine license compatible with TIA distribution? Voice model
   terms must be reviewed separately. sherpa-onnx is a possible runtime
   alternative, but it does not settle model licenses or voice quality.
9. Packaged backend supervision/token handoff is incomplete, so production
   local endpoints do not yet have a lifecycle owner.
10. How should stop generation, stop TTS, barge-in, switching conversations,
    and app shutdown interact? The first scope should remain push-to-talk and
    explicit playback.

## Audit verification

- Read project instructions, README, `ui.md`, the current chat/Core/API/Tauri
  files, backend route/configuration/dependency files, and relevant tests.
- Confirmed the backend venv's Python version from `pyvenv.cfg` and
  `python.exe --version`: **3.14.3**.
- Inspected current project dependency manifests; no STT/TTS package is
  installed in the declared application dependencies.
- Checked current official project and package sources for Windows/Python
  support, languages, model catalogs, GPU requirements, and licensing. The
  audit did not install packages, run speech inference, test a microphone, or
  verify Tauri runtime permissions.
- No application code, database, provider/search behavior, conversation
  management, dependencies, or Git state was changed by this audit.

## Primary references

- [MDN: `getUserMedia()` secure-context, permission, and error behavior](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)
- [Microsoft: WebView2 microphone permission kind and permission event](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/winrt/microsoft_web_webview2_core/corewebview2permissionkind)
- [Tauri v2 capabilities](https://v2.tauri.app/security/capabilities/)
- [OpenAI Whisper language inventory (includes Urdu)](https://github.com/openai/whisper/blob/main/whisper/tokenizer.py)
- [faster-whisper usage, GPU requirements, and benchmarks](https://github.com/SYSTRAN/faster-whisper)
- [CTranslate2 Windows CPython 3.14 wheels](https://pypi.org/project/ctranslate2/)
- [sherpa-onnx Windows Python installation and CUDA variants](https://k2-fsa.github.io/sherpa/onnx/python/install.html)
- [sherpa-onnx Windows CPython 3.14 wheel release listing](https://pypi.org/project/sherpa-onnx/2.0.2/)
- [Urdu Streaming ASR model, evaluation, and streaming notes](https://github.com/mwzkhalil/Urdu-Streaming-ASR)
- [Piper supported voice catalog](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/VOICES.md)
- [Piper license notes](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/LICENSING.md)
- [Piper Windows CPython stable-ABI wheel](https://pypi.org/project/piper-tts/)
- [sherpa-onnx supported TTS model catalog, including Urdu](https://k2-fsa.github.io/sherpa/onnx/tts/all/)
- [Microsoft: installed Windows speech synthesis voices](https://learn.microsoft.com/en-us/uwp/api/windows.media.speechsynthesis.voiceinformation)
- [Python 3.14.3 release information](https://www.python.org/downloads/release/python-3143/)
