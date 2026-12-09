# TIA Project Status

## Project overview

TIA is a local-first Windows desktop assistant. Its long-term goal is to
support English and Roman Urdu, answer through voice, and carry out approved
computer tasks. The current application has a chat interface connected to a
local model. Voice Home has local STT and integrated local English/Urdu TTS.
Genuine CPU inference and authenticated API audio generation passed for both
TTS voices; Tauri playback and Roman Urdu pronunciation are not yet verified.
Computer task features remain unimplemented.

## Current phase

- **Phase 1: COMPLETE** — React, TypeScript, Tailwind CSS, Vite, and Tauri
  desktop foundation.
- **Phase 2: COMPLETE** — Python 3.14.3 FastAPI backend foundation with a
  localhost-only health endpoint. See [backend setup](../backend/README.md).
- **Phase 3: COMPLETE** — frontend health monitoring and chat communication
  with the backend.
- **Phase 4: COMPLETE** — Milestone 1 connects chat to local Ollama;
  Milestone 2A adds the backend-only response prompt and configurable 10-minute
  keep-alive; Milestone 2B adds safe Markdown rendering; Milestone 2C streams
  answer content through FastAPI SSE; Milestone 3A adds an opt-in backend
  web-search endpoint; Milestone 3B adds deterministic search selection
  and bounded search context for current-information chat requests. Phase 5
  Milestone 2 uses DDGS as the sole search discovery provider. Scrapling is the
  primary webpage retrieval path and Playwright is its fallback. Search remains
  disabled by default.
- **Phase 5: IN PROGRESS** — Milestone 1 SQLite conversation schema/API and
  Milestone 2 conversation-aware Qwen context, completed response persistence,
  and frontend synchronization are implemented. Milestone 3.1 adds fail-closed local API authentication, exact app origins,
  sequential schema version 4 migrations, and conversation turn provenance.
  Milestone 3.2 adds persistent provider preferences, authenticated settings
  and local Ollama model-list APIs, immutable request snapshots, and validated
  atomic settings updates. Milestone 4 connects the Settings modal to those APIs,
  including installed-model selection, provider ordering, independent browser
  fallback controls, draft/save/discard behavior, and error/loading states.
  Provider cards now include on-demand online checks, with runtime results held
  in memory and a manual recheck control. Search query normalization now
  expands common chat abbreviations such as “abt” before relevance filtering.
  The web-search implementation uses DDGS for discovery and fetches bounded
  source-page text using Scrapling with Playwright fallback.
  DNS-pinned requests, redirects, response size, context size, and browser
  subrequests are guarded. Earlier live checks predate the DDGS-only
  implementation; DDGS live reliability has not yet been re-verified.
  Production Python backend bundling and supervised private token bootstrap
  remain incomplete.

## Completed and verified in Phase 1

- Tauri 2 Windows desktop shell with TIA branding and NSIS packaging.
- React 19, strict TypeScript, Tailwind CSS 4, and Vite frontend.
- Single chat screen, sidebar, conversation history, welcome state, and
  settings dialog.
- Text submission with an explicitly identified fixed placeholder response.
- Conversation persistence in browser `localStorage`.
- Disabled microphone control shown as a visual placeholder.
- The installed Windows application was launched and manually exercised.

The project owner reports these checks passed: `tsc --noEmit`, `npm run
build`, `cargo check`, `npm run tauri dev`, manual desktop interface testing,
`npm run tauri build`, and launch/manual testing of the installed
application. The installer was generated at
`frontend/src-tauri/target/release/bundle/nsis/TIA_0.1.0_x64-setup.exe`.
These are owner-reported results; this review did not rerun them.

## Technology stack

| Area | Current or selected technology | State |
|---|---|---|
| Desktop shell | Tauri 2 and Rust | Implemented and tested |
| UI | React 19, TypeScript, Tailwind CSS 4, Vite | Implemented and tested |
| Conversation storage | Backend SQLite source of truth + browser `localStorage` copy | Startup import/load and chat persistence implemented |
| Backend | Python 3.14.3, FastAPI, Uvicorn, Pydantic | Implemented in `backend/`; development launcher can select the dependency-checked isolated voice venv |
| AI | Ollama + `qwen3:4b` | Connected through the FastAPI chat endpoint; local generation only |
| Speech | faster-whisper STT; sherpa-onnx 2.0.2 with pinned Piper Joe/Fasih voices for TTS | English/Urdu CPU TTS and authenticated WAV API smoke tests passed; Voice Home playback is implemented but not manually verified in Tauri. Roman Urdu, microphone, launcher runtime, GPU and broad quality remain unverified |
| Memory | SQLite schema foundation | Tables exist; extraction, retrieval, embeddings, and RAG are not implemented |
| Automation | Playwright and reviewed desktop tools | Planned |

## Current limitations

- Local TTS now generates English Joe and Urdu Fasih audio on CPU through the
  authenticated API. Voice Home's automatic speech, replay, and stop controls
  are implemented; real WebView2 playback has not yet been manually checked.
  Roman Urdu pronunciation and quality are unverified. The piper-phonemize
  wheel includes GPL-3.0 text and eSpeak-NG resources (exact obligations need
  review), and Joe's pinned model card does not state an explicit voice-model
  license; resolve both before packaging/redistribution. Exact
  revisions, hashes, and measured smoke results are in
  [the TTS model manifest](voice-tts-model-manifest.json).

- Ollama must be running locally with the configured model available. Defaults
  are `http://127.0.0.1:11434`, `qwen3:4b`, and a 120-second request timeout;
  backend settings use `TIA_OLLAMA_BASE_URL`, `TIA_OLLAMA_MODEL`, and
  `TIA_OLLAMA_TIMEOUT`. The configured Ollama URL is restricted to loopback.
  System instructions can be overridden only in the backend with
  `TIA_OLLAMA_SYSTEM_PROMPT`; model residency defaults to 10 minutes and can
  be configured with `TIA_OLLAMA_KEEP_ALIVE`.
- Multi-turn chat context is retrieved from SQLite and bounded to 12 recent
  messages and 12,000 characters by default. Settings can probe Ollama and
  configured search/retrieval providers; availability is runtime-only and is
  not persisted. Checks use fixed queries or a fixed public test page.
- `POST /api/v1/search` performs a DDGS discovery request only when
  `TIA_WEB_SEARCH_ENABLED=true`. Results are relevance filtered, URL validated,
  deduplicated, and returned with titles, public URLs, and snippets. Chat may
  retrieve bounded page content separately: Scrapling is primary and Playwright
  is its fallback. DDGS live reliability has not yet been re-verified after this
  provider change. Mocked tests cover empty results, failures, validation,
  relevance, settings migration, retrieval fallback, and API behavior.
- Voice Home supports push-to-record, local STT API submission, transcript review,
  and submission through the existing chat pipeline. Actual Windows WebView2
  microphone access remains unverified; the isolated voice venv now
  has the compatible PyAV 18.1.1 pin and basic WAV decoding passed. The pinned
  multilingual Small model is downloaded; local CPU int8 initialization and
  one English speech transcription passed (18.356-second sample, 3.292-second
  processing, 0.1794 real-time factor). One 60.8-second Urdu-dominant mixed
  recording transcribed to Urdu script with auto-detection (`ur`, 0.5873;
  15.123 seconds, 0.2487 real-time factor); forcing `ur` produced the same
  transcript (13.969 seconds, 0.2298 real-time factor). This is not an accuracy
  score: there was no reference transcript, no separate Roman Urdu sample, and
  no broad language evaluation. Tauri microphone behavior and GPU inference
  remain unverified. See [voice STT results](voice-engine-setup-plan.md#milestone-1c-urdu-and-multilingual-stt-evaluation--2026-12-09).
  See the [read-only microphone/STT integration audit](voice-microphone-integration-audit.md)
  for source-level connection and packaging gaps.
  Milestone 2B compares the separate voice venv against backend dependencies and
  finds the exact pinned backend packages available with clean `pip check`;
  the development launcher now selects it after runtime dependency checks and
  configures the local faster-whisper model path. A local English WAV was
  transcribed through the authenticated FastAPI route using CPU int8. No
  conversation database was used for that check (startup was isolated to a
  temporary data directory). The standalone Uvicorn process harness did not
  pass its bearer-token check, so network-server launch through the launcher
  remains unverified. See [Milestone 2B results](voice-engine-setup-plan.md#milestone-2b-development-backend-integration--2026-12-09).
  TTS, wake word, and continuous listening are not implemented in this milestone.
- The Settings UI now reads and writes provider preferences through authenticated
  backend APIs. Model selection is limited to names returned by local Ollama;
  provider availability checks are available on open and on demand. The status
  UI and save/toggle workflow were exercised with mocked provider responses;
  real provider availability depends on the user's current network/services.
- React synchronizes localStorage with SQLite on startup and preserves stable
  conversation/message UUIDs. Browser data is not removed by import. Conflicting
  records or offline backend errors leave localStorage available; no merge UI
  exists.
- SQLite memory tables are empty schema foundation only; chat does not create
  memory records and no retrieval or RAG behavior exists.
- No computer or browser automation is implemented.
- The local API requires a per-session bearer token for all routes except the
  minimal loopback-only `GET /health` response. Development uses an ephemeral
  token shared by the dev launcher. Production Tauri does not yet start or
  supervise a packaged Python backend, so private production token bootstrap
  is incomplete and API requests fail closed without external provisioning.
- SQLite schema version 2 adds turn provenance: search use and successful
  completion are recorded for new metadata-bearing turns. Existing version 1
  messages remain intact without guessed provenance. Memory extraction and
  memory APIs remain unimplemented.

## Agreed phase roadmap

| Phase | Scope | Status |
|---|---|---|
| 0 | Environment and hardware verification | Complete; RTX 3050 VRAM and `qwen3:4b` verified |
| 1 | React + TypeScript + Tailwind + Tauri foundation | **Complete** |
| 2 | Python FastAPI backend foundation | **Complete** |
| 3 | Frontend/backend communication | **Complete; Milestones 1 and 2 complete** |
| 4 | Ollama integration | **Complete; Milestones 1, 2A, 2B, 2C, 3A, and 3B implemented** |
| 5 | SQLite persistence, conversation context, security and agent/tool work | **In progress; Milestones 1, 2, 3.1, 3.2 and 4 implemented; production bootstrap and later milestones remain** |
| 6 | Speech recognition | **Milestone 1 partially implemented**; PyAV compatibility, local model, microphone runtime, and language-quality verification remain |
| 7 | Text-to-speech | Planned |
| 8 | Desktop and browser automation | Planned |
| 9 | SQLite memory and productivity | Planned beyond the Phase 5 storage foundation |
| 10 | Security, testing, optimization, and packaging | Planned |

## Important project decisions

- The target is a real Windows desktop application using Tauri 2, not a
  browser-only product.
- The frontend is presentation-only and must not have unrestricted OS or
  shell access.
- Tauri capabilities remain limited to `core:default`; additional plugins or
  capabilities require explicit user approval.
- Processing is intended to remain local, with no cloud AI or telemetry.
- Dangerous actions require explicit user confirmation and belong in an
  audited backend/tool layer.
- The Python backend is a sibling of `frontend/`. Phase 2 establishes its
  isolated FastAPI foundation; frontend communication remains Phase 3.
- The legacy PySide6 prototype is archived and read-only.
