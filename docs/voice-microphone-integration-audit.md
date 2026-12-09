# TIA Voice Microphone and STT Integration Audit

**Audit type:** read-only source and configuration review  
**Date:** 2026-12-09  
**Scope:** Voice Home push-to-talk capture, local STT request, transcript review, and submission to the existing chat conversation.

## Executive summary

The source implements a complete intended path from a microphone click to an editable transcript and then through the existing conversation stream. The frontend records a `Blob`, POSTs its raw bytes to the authenticated local voice route, and only submits text after the user presses **Send to chat**. Conversation ownership and streaming remain in the mounted `ChatPage`/`useConversations` state while the voice page is swapped in and out.

Source review does **not** establish that microphone capture works in Tauri/WebView2. No Tauri runtime, packaged application, or physical microphone was launched or tested in this audit. Browser permission and Windows desktop microphone privacy remain runtime gates.

The largest development integration blocker is environment selection: `scripts/dev.ps1` defaults to `backend\.venv`, which does not contain `faster_whisper`, `ctranslate2`, or `av` in the inspected site-packages directory. It supports `TIA_DEV_PYTHON` as an override, but does not set `TIA_STT_MODEL_DIR`. The separately prepared voice venv/model path must therefore be explicitly selected/configured in the developer's PowerShell environment (the existing setup-plan procedure shows this). The packaged app has a larger blocker: packaged Python backend supervision and private token handoff are not implemented, and the model is external to the app bundle.

The preferred browser recording type (`audio/webm;codecs=opus`) is accepted by the backend after media-type parameters are stripped, and its WebM EBML signature is accepted. This is source compatibility only. No actual WebView2-generated audio was sent through the backend route.

## Evidence and verification boundary

- **Source/configuration findings** below come from the exact files and line references listed in each section.
- The project’s Milestone 1B/1C record reports that faster-whisper loaded and transcribed English and an Urdu-dominant sample using the separate voice venv and local CPU int8 model. This verifies standalone model inference, not the TIA backend route, microphone capture, or full desktop flow.
- Frontend and backend voice tests use mocked `MediaRecorder`/API/model boundaries. They are not real microphone or real-model API tests.
- No processes were launched or terminated, no environment values were changed, and no app or packaged runtime was exercised for this audit.

## 1. Frontend recording architecture

The active Voice Home implementation is `frontend/src/pages/VoiceConversationPage.tsx`:

| Lifecycle step | Source behavior | References |
|---|---|---|
| User starts recording | The UI button calls `startRecording`; a `startLockRef` and `recordingRef` prevent overlapping starts. It also requires a successful STT status response first. | `VoiceConversationPage.tsx:234-248`, `:455-465` |
| Permission/device request | On the click path it checks `navigator.mediaDevices.getUserMedia` and `MediaRecorder`, then calls `getUserMedia({ audio: true })`. `NotAllowedError` is translated into a permission-denied message. | `:25-40`, `:249-257`, `:290-297` |
| MediaRecorder format | Chooses the first browser-supported type from `audio/webm;codecs=opus`, `audio/ogg;codecs=opus`, `audio/mp4`; if none reports support, constructs `MediaRecorder(stream)` without a requested type. | `:258-261` |
| Chunk collection | `recorder.start(250)` emits chunks every 250 ms; non-empty chunks are retained in an in-memory `Blob[]`. | `:263-265`, `:284` |
| Stop/maximum duration | Clicking the microphone while listening stops the recorder. A timer also stops it at 60,000 ms. | `:12`, `:287-289`, `:300-302`, `:455-465` |
| Blob creation and cleanup | `onstop` creates one Blob using `recorder.mimeType`, falling back to the label `audio/webm`; clears chunks and recorder handlers/ref; stops the stream tracks; then invokes transcription. | `:112-118`, `:275-283` |
| Upload/transcription | A UUID operation ID and `AbortController` are created and passed with the Blob to `transcribeVoiceRecording`. | `:172-209`, `:234-238` |
| Transcript review | Non-empty text, detected language, and processing duration are stored in page-local state. The textarea is editable and limited to 20,000 characters. | `:185-197`, `:375-395` |
| Submit to chat | Only the explicit **Send to chat** button invokes `onSendMessage`; it sends the trimmed edited transcript and waits for the existing stream's settle callback. | `:211-232`, `:389-394` |

There is a separate older `VoiceDiagnosticsPage` in `frontend/src/pages/VoicePrototypePage.tsx`. It is mounted only for the development diagnostics route (`frontend/src/App.tsx:7-14`; `frontend/src/pages/ChatPage.tsx:284-285`), has its own recording/TTS controls, and explicitly does not submit transcripts to chat. It is not the normal Voice Home flow audited above.

### Format and resource limits

- Frontend preference order is WebM/Opus, Ogg/Opus, then MP4; the Blob is sent as raw bytes with `blob.type` as the request `Content-Type`. It is **not multipart/form-data**.
- Backend media types are `audio/webm`, `audio/ogg`, `audio/wav`, `audio/x-wav`, and `audio/mp4`; it strips parameters such as `;codecs=opus`. The corresponding accepted signatures include WebM EBML, Ogg, RIFF/WAVE, and MP4 `ftyp` (`backend/app/voice/router.py:23-27`, `:54-70`). The preferred WebM route matches. WAV is accepted by the server but is not an explicit frontend preference. MP3 and 3GPP are not accepted by this endpoint.
- The decoder uses PyAV/faster-whisper and resamples to 16 kHz before inference (`backend/app/voice/engine.py:141-151`). The frontend does not set channel count or sample rate.
- Recording duration is capped at 60 seconds in the page; the backend independently enforces 60 seconds. The backend streams request chunks and rejects data over **15 MiB** (`router.py:24`, `:92-102`; `engine.py:141-147`). The frontend does not check Blob size before upload, so a 60-second high-bitrate recording may be recorded and then rejected with 413.
- If none of the three explicit formats is supported, the browser-selected default is used. The code labels an empty `recorder.mimeType` as `audio/webm`; if a WebView returned a different actual container with an empty MIME string, this could mismatch backend validation. This edge case is unverified, not evidence of a current WebView2 defect.

### Cancellation, cleanup, and duplicate submission

- Stop while recording stops the recorder; `onstop` releases tracks and starts transcription. Escape, switching to Chat, and the **Stop voice processing** control call `stopVoice`, which marks pending capture cancelled, nulls recorder handlers, stops recording, drops chunks, releases tracks, requests backend cancellation when an operation ID exists, and aborts the HTTP request (`:112-139`, `:141-150`, `:304-307`, `:444-454`).
- If `getUserMedia` resolves after cancellation/unmount, the returned stream tracks are stopped instead of being retained (`:252-255`). On Voice page unmount, cleanup releases tracks, stops the recorder, clears chunks, aborts the request, and requests operation cancellation (`:152-170`). The source is deliberately defensive against a microphone remaining open.
- A recorder error clears the chunks and releases stream tracks (`:266-274`). The handler does not explicitly call `recorder.stop()`; it nulls the `onstop` handler and relies on the recorder's error/state behavior plus stopped tracks. This specific error path is not tested with a real browser recorder.
- `startLockRef`, `recordingRef`, page stage checks, and the backend active-operation UUID map prevent ordinary duplicate capture/request IDs (`:65-73`, `:234-241`; router `:72-89`). There is no explicit frontend Blob-size gate.
- Transcript draft and recording state belong to `VoiceConversationPage`; switching to Chat unmounts that page. The active conversation remains in the parent, but an unsubmitted transcript draft is lost on mode switch.

## 2. Tauri and WebView2 microphone permission

Source inspection:

- `frontend/src-tauri/tauri.conf.json:6-10` configures dev URL `http://localhost:1420` and production `frontendDist: ../dist`; `:27-53` allows loopback API connections and `blob:` media. The CSP does not itself grant microphone access.
- On Windows, Tauri uses WebView2. Its microphone permission is a WebView permission request, distinct from Tauri capability permissions. The capability file contains only `core:default` (`frontend/src-tauri/capabilities/default.json:1-11`).
- The Rust setup registers only `get_api_token` and a debug log plugin; it has no explicit `.on_permission_request` handler (`frontend/src-tauri/src/lib.rs:1-17`, `:19-27`). There is no microphone plugin or native capture implementation.
- `getUserMedia` is called only after the user's microphone button click. Source catches `NotAllowedError` and displays Windows guidance, but does not query or persist browser permission state (`VoiceConversationPage.tsx:25-40`, `:249-257`, `:290-297`).
- Backend accepts the dev origin `http://localhost:1420` and Tauri Windows origin `http://tauri.localhost` (`backend/app/core/config.py:37-41`). This CORS allowlist is independent of WebView microphone permission.

WebView2 exposes a `Microphone` permission kind; `Default` uses normal browser behavior (normally a prompt), and permission state can persist in the WebView profile. Tauri also exposes a host permission-request callback, which is not configured in this app. Therefore, source does **not** establish exactly whether this Tauri build will show a prompt, reuse a stored decision, or deny access on this machine. [WebView2 permission states](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2?view=webview2-1.0.664.37), [Tauri WebviewBuilder permission callback](https://docs.rs/tauri/latest/tauri/webview/struct.WebviewBuilder.html).

`getUserMedia` requires a secure context and user permission. Localhost is treated as a trustworthy context in browser implementations, but this does not prove the Tauri production origin or host permission outcome at runtime. [MDN `getUserMedia`](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia).

Windows privacy controls can also block microphone access for desktop applications even when the WebView request is otherwise correct. The user may need to enable **Microphone access** and **Allow/Let desktop apps access your microphone** in Windows Privacy settings; organization policy or device settings can also deny access. [Microsoft microphone privacy settings](https://support.microsoft.com/en-us/windows/privacy/turn-on-app-permissions-for-your-microphone-in-windows).

### Development browser versus Tauri

- Vite uses `http://localhost:1420`, which is a loopback development origin. A browser can exercise browser-level `getUserMedia` permission separately.
- The API client refuses requests outside Tauri because it obtains the bearer token through `window.__TAURI__.core.invoke("get_api_token")`; a plain browser has no such bridge (`frontend/src/lib/api.ts:65-101`). Thus browser capture alone cannot verify authenticated transcription.
- The packaged app uses Tauri's local frontend origin and a WebView2 permission profile, not the user's normal browser profile. Permission persistence and prompts can differ.
- **No actual Tauri runtime or packaged-app microphone test was run.** A real Tauri permission and capture check is a prerequisite before calling this integrated feature verified.

## 3. Backend STT architecture

The FastAPI router is mounted at `/api/v1/voice` (`backend/app/voice/router.py:23`, `backend/app/main.py:101-109`).

| Endpoint | Contract |
|---|---|
| `GET /api/v1/voice/status` | Authenticated. Reports package/model-file presence for STT and TTS (`router.py:113-125`). It does not load or initialize the model. |
| `POST /api/v1/voice/transcribe` | Authenticated raw audio request. Requires `X-TIA-Operation-ID` UUID. Validates content type, non-empty body, 15 MiB cap, and container signature; reads body incrementally (`router.py:54-102`, `:128-160`). |
| `POST /api/v1/voice/cancel` | Authenticated JSON `{ "operation_id": "<uuid>" }`; signals an active operation or returns `cancelled: false` (`router.py:42-51`, `:182-188`). |

Authentication is enforced by global middleware for every route except `/health` and CORS `OPTIONS`. It requires a loopback peer, an allowed host/origin, and a per-session bearer token (`backend/app/main.py:112-153`). The voice routes have no separate auth scheme.

Transcription calls `transcribe_local` in a worker thread. The engine checks the configured model directory, imports faster-whisper/PyAV, validates and decodes audio, resamples to 16 kHz, lazily loads the model once per model path, and serializes model inference with a lock (`backend/app/voice/engine.py:55-80`, `:98-124`, `:127-180`). `_load_whisper_model` tries `device="auto", compute_type="int8"`, then retries initialization with CPU int8 if auto initialization fails (`:102-111`). It does not force CPU when auto succeeds. The status endpoint checks package discoverability and four file names only; it does not establish that model weights load (`:63-80`, `:98-100`).

Cancellation is cooperative: the route watches client disconnects every 200 ms and sets an event; inference checks the event before and between yielded segments. It cannot interrupt the native decode/inference call in the middle of a segment (`router.py:105-110`, `:131-159`; `engine.py:114-124`, `:167-180`). The UI also explicitly calls `/cancel` and aborts its fetch. Cancellation is therefore best-effort, not immediate native interruption.

Responses and errors:

- Success JSON: `{ success, text, language, language_probability, processing_duration_ms }`; success response is `Cache-Control: no-store` (`router.py:134-144`). The measured engine duration starts after audio decode and model initialization (`engine.py:153-176`), so it is not total user-perceived request time.
- Empty body/invalid container/header: 400; unsupported media type: 415; body above 15 MiB: 413 (`router.py:54-70`, `:92-102`).
- No recognized speech, audio duration/decode validation: 422 (`router.py:135-152`, `engine.py:141-151`).
- Missing package/model or model initialization failure: 503; cancellation: 409; inference failure after decoding: 500 (`router.py:145-152`, `engine.py:127-180`).
- The route returns generic engine failure detail to the UI; the original exception remains chained on the backend side but is not part of the success schema. The UI maps common status codes to user-facing messages (`VoiceConversationPage.tsx:25-40`).

## 4. Model path, Python environment, and packaging

- `TIA_STT_MODEL_DIR` is read directly from `os.environ` on each status/transcription operation. If missing or not a directory, `_model_path` returns `None`; there is **no default model path** (`backend/app/voice/engine.py:55-60`, `:63-69`, `:127-131`). `Path.expanduser()` is applied, but `%LOCALAPPDATA%` embedded as literal text is not expanded by this function; supply an already-resolved path.
- `backend/app/core/config.py:9-12` loads `backend/.env` at backend import with `override=False`; the engine itself does not define/validate a typed STT setting. Shell environment values take precedence over `.env` values.
- `scripts/dev.ps1:6-15` defaults to `backend\.venv\Scripts\python.exe` and uses `TIA_DEV_PYTHON` only when explicitly supplied. It starts Uvicorn under that interpreter (`:37-51`) and does not set or check `TIA_STT_MODEL_DIR`. A process started by the launcher inherits the caller's environment, but that is not model-path configuration performed by the script.
- `backend/requirements.txt` does not include faster-whisper, CTranslate2, or PyAV. Those pins are in optional `backend/voice/requirements.txt:1-7`. A static site-packages presence check found those three module directories absent from `backend/.venv` and present in `%LOCALAPPDATA%\TIA\voice-prototype\venv`. This is a filesystem check, not an import/runtime test.
- Consequently, the app dev backend uses the verified separate voice venv only if the user explicitly selects it with `TIA_DEV_PYTHON` (as the setup-plan procedure does) and independently supplies the expanded `TIA_STT_MODEL_DIR`. Setting one does not set the other.
- The project's Tauri bundle config specifies NSIS and frontend assets but no model resources (`tauri.conf.json:6-10`, `:56-67`). The model lives outside the repository. `frontend/src-tauri/src/lib.rs` only provides the token command; it does not supervise a Python backend. The project status also records packaged backend supervision/private token handoff as incomplete. A built installer therefore has no source-configured guarantee that it will start the backend, select the voice venv, receive the bearer token, or find the model.

## 5. Frontend/backend request contract

1. Voice Home fetches status once on mount using `getVoiceEngineStatus`; that helper calls authenticated `GET /api/v1/voice/status` (`VoiceConversationPage.tsx:79-88`; `frontend/src/lib/api.ts:181-199`).
2. Recording calls `transcribeVoiceRecording(blob, operationId, signal)` (`VoiceConversationPage.tsx:172-209`).
3. `requestVoiceBinary` performs `POST http://127.0.0.1:8000/api/v1/voice/transcribe` by default with `Authorization: Bearer <token>`, `X-TIA-Operation-ID`, `Content-Type: blob.type`, raw Blob body, redirects disabled, and a **120-second timeout** (`api.ts:40-63`, `:202-252`, `:254-264`). The configured loopback URL can only be localhost/127.0.0.1.
4. The server expects raw bytes, not multipart; the content type and operation ID match. The selected browser media types overlap with the backend accepted list as described above.
5. Client validates JSON success, text, language, nullable probability, and finite nonnegative `processing_duration_ms` (`api.ts:265-290`). It maps JSON HTTP error `detail` when available and distinguishes network, timeout, and aborted failures (`:230-250`).
6. `cancelVoiceOperation` POSTs JSON to `/api/v1/voice/cancel`; it uses the standard bearer helper and a 3-second timeout (`api.ts:305-312`). The backend expects that same JSON field and UUID (`router.py:42-51`, `:182-188`).

The frontend contract is internally aligned with the backend for its normal WebM/Opus path. Remaining uncertainty is actual MediaRecorder output/origin/permission in WebView2, the default-type fallback, large Blob rejection, and request behavior through a real Tauri token bridge. API code is not independently covered by a dedicated voice client test file in the inspected frontend test tree.

## 6. Conversation integration

- `ChatPage` owns one `useConversations()` instance and passes its `active` conversation to Voice Home (`frontend/src/pages/ChatPage.tsx:60-90`, `:288-299`). `App` keeps `ChatPage` mounted while changing its `mode` prop (`frontend/src/App.tsx:17-49`). Voice and Chat therefore share the parent conversation owner and active conversation ID.
- The reviewed transcript calls `handleVoiceSend`, which delegates to the exact `handleSend` chat path (`ChatPage.tsx:148-160`, `:267-269`). The hook reuses a valid `activeId`; only when no active conversation is selected does it make a new ID (`frontend/src/hooks/useConversations.ts:258-305`).
- `handleSend` creates message IDs and sends `conversation_id`, user/assistant message IDs, and timestamps to `streamChatMessage` (`ChatPage.tsx:154-172`, `:209-222`). The chat API sends authenticated `POST /api/v1/chat/stream` SSE (`frontend/src/lib/api.ts:741-799`). The backend uses the supplied conversation ID to ensure the conversation, persist the user turn, and later persist the assistant completion (`backend/app/main.py:808-829`, `:839-865`; `backend/app/services/conversation_store.py:335-369`, `:383-400`). Voice does not send audio to SQLite; it submits only the text the user approved.
- Editing is explicit in the textarea and the send button is disabled for blank text or while a chat response is sending (`VoiceConversationPage.tsx:380-394`). There is no automatic transcript submission.
- Switching to Chat stops active voice capture/transcription, but the parent `ChatPage` and its conversation state remain. A chat stream already submitted from Voice is not cancelled merely by switching modes; the parent still owns its controller and the Chat page exposes its normal stop action. Escape/Stop voice processing can explicitly stop chat generation when it is sending (`VoiceConversationPage.tsx:141-150`, `:304-307`, `:444-454`; `ChatPage.tsx:263-269`).
- The active conversation and persisted history are preserved by architecture. The in-progress recording and unsent transcript draft are local to the Voice page and are discarded when that page unmounts. This should be a documented UX behavior or a future persistence-in-memory decision; do not conflate it with conversation history loss.
- These conclusions are source-based; no live voice-to-chat turn or cancellation interaction was executed.

## 7. Existing tests and what they prove

| Test layer | Existing coverage | What it proves / does not prove |
|---|---|---|
| Frontend Vitest | `frontend/src/pages/VoiceConversationPage.test.tsx:1-197`: mocked `getUserMedia`, `FakeMediaRecorder`, mocked status/transcription/cancel APIs. Covers permission denial/retry, stop-track and upload call, editable transcript and send callback, mocked 503/retry, and unmount cleanup. | Verifies component logic under simulated browser objects. Does **not** access a microphone, validate real MediaRecorder MIME/container, call FastAPI, or load Whisper. No ChatPage streaming integration test was found in the frontend test tree. |
| Backend unittest | `backend/tests/test_voice_prototype.py:55-268`: content-type/signature and size validation, mocked loader/serialization, auth, status, route errors/success, disconnect event, cancellation route, plus unrelated TTS cases. | Verifies deterministic ASGI route/engine behavior with mocked `transcribe_local`/model boundary. Does **not** test real audio decoding/model inference through the route or a real network server. |
| Standalone model inference | Milestone 1B/1C recorded local CPU int8 model loading and English/Urdu-dominant sample transcriptions in the separate voice venv. | Verifies the installed model/runtime can transcribe those samples standalone. Does not verify backend venv, HTTP/auth wiring, microphone, or Tauri. |
| Real microphone / Tauri | None evidenced by inspected source/test inventory; not run in this audit. | Unknown permission prompt, capture, MediaRecorder output, and cleanup behavior in the installed WebView2 environment. |
| Packaged application | No voice-specific packaged test evidenced; backend supervision and token handoff are documented incomplete. | End-to-end installed voice is not established. |

The setup plan contains older paragraphs which say full inference/model download was not completed, followed later by dated Milestone 1A/1B/1C results. The later dated records and current project status should be treated as the newer evidence; the older setup-plan summary paragraphs are stale. This audit did not edit those files.

## 8. Gap analysis

| Feature | Current implementation | Evidence | Missing work | Priority |
|---|---|---|---|---|
| Dev STT environment | Launcher defaults to main backend venv; override exists. Main venv lacks the three voice package directories; separate voice venv has them. | `scripts/dev.ps1:6-15`; requirements; static directory check | Select/validate voice venv and model path together for the development launcher. Keep optional voice dependencies isolated. | **P0 for dev end-to-end** |
| Model path | Environment variable required; no default; status reads directory/files. | `engine.py:55-80`, `:127-131` | Configure resolved `%LOCALAPPDATA%` path before backend startup; verify status in the selected process. | **P0 for dev end-to-end** |
| Tauri microphone permission | Web API call and denial UI exist; no Rust permission handler. | `VoiceConversationPage.tsx:249-257`; `lib.rs:1-17`; capability default | Test WebView2 prompt/default behavior and Windows privacy gate; if needed, add a narrowly scoped user-consent host handler. | **P1** |
| Secure origin/permission persistence | Dev and Tauri origins are configured for API CORS; browser/WebView permission stores differ. | `tauri.conf.json:8`, `config.py:37`; external platform docs | Verify first prompt, remembered allow/deny, and retry behavior in actual Tauri window. | **P1** |
| Audio container agreement | Preferred WebM/Opus and backend accepted types/signatures align in source. Fallback can use default browser type; backend accepts no MP3/3GPP. | `VoiceConversationPage.tsx:258-280`; `router.py:27`, `:54-70` | Capture a real WebView2 clip and verify Blob MIME, file signature, PyAV decode, and backend resampling. Handle unknown format explicitly. | **P1** |
| Duration and size guard | 60s cap in browser and backend; 15 MiB server cap only. | `VoiceConversationPage.tsx:12`, `:287-289`; `router.py:24`, `:92-102` | Add or verify a frontend preflight size response and test the 413 recovery path. | **P1** |
| Voice status recovery | Status request runs once at mount; failure leaves `engineStatus` null and the mic unavailable. No explicit retry action/refetch on backend reconnect. | `VoiceConversationPage.tsx:79-88`, `:324-338` | Add an on-demand retry or retry on backend reconnection, with bounded retries and visible state. | **P1** |
| Real end-to-end STT | Direct local model inference has passed outside app; frontend and backend tests mock the handoff. | Milestone docs; voice tests | Exercise capture → authenticated raw Blob request → actual route → local model → editable text in Tauri. | **P1** |
| Error visibility | UI maps common 4xx/5xx failures; backend returns generic model/inference details. | `VoiceConversationPage.tsx:25-40`; `router.py:145-152`; `engine.py:102-111`, `:177-180` | Check runtime logs and user-facing recovery for missing env, decoder failure, no speech, timeout, 401, 413, and 503. | **P2** |
| Cancellation | Abort plus authenticated cancellation endpoint; backend checks event around segments. | `api.ts:202-252`, `:305-312`; `router.py:105-110`, `:128-159`; `engine.py:114-124` | Validate cancellation during real decode/inference and when switching pages; document native-call granularity. | **P2** |
| Conversation reuse | Voice calls parent `handleSend`; same hook and active ID; approval is explicit. | `ChatPage.tsx:148-160`, `:267-269`; hook `:258-305`; backend `main.py:808-829` | Add a focused integration test for sending reviewed transcript into an already-selected conversation and preserving stream cancellation contracts. | **P2** |
| Packaged voice | Tauri bundles frontend only; no packaged backend supervision/token handoff; external model path. | `tauri.conf.json:6-10`, `:56-67`; `lib.rs`; project status | Separate packaging milestone: backend runtime, private token handoff, model discovery, dependency notices, and installed-app tests. | **P0 before claiming installer support** |

## 9. Recommended implementation milestones (not implemented)

1. **Milestone 2B.1 — Development environment wiring.** Add a reviewed development configuration path that selects the already isolated voice interpreter and expanded local STT model path together; make missing packages/path visible before Voice Home is used. Preserve the main backend environment and do not bundle/download a model.
2. **Milestone 2B.2 — Native permission smoke test.** In a real Tauri dev window, request microphone only after the user's click; record whether WebView2 shows/retains a permission decision, and test Windows desktop microphone privacy deny/allow. Add a narrowly scoped Rust WebView permission decision only if the observed default does not provide the intended user choice. Keep `core:default`; no broad plugin/capability is indicated by this audit.
3. **Milestone 2B.3 — Capture/request hardening.** Verify the actual WebView2 MIME/container; make unsupported/default formats fail clearly; test 60-second/15-MiB bounds, empty audio, permission retry, recorder error, unmount, network timeout, and best-effort cancellation. Add status retry/recheck behavior.
4. **Milestone 2B.4 — End-to-end Tauri verification.** With local backend/model configured, record a short consented English clip and a user-provided Urdu clip, confirm local endpoint/auth, language metadata, editing, existing conversation ID, streaming, and cancellation. Do not use this as a general accuracy claim without reference-scored samples.
5. **Separate packaging milestone.** Decide and implement backend process supervision, private token handoff, Python/voice dependencies, external model path discovery, and installed-app verification. Do not represent an NSIS frontend bundle as a working voice installation before this is tested.

Keep the existing Voice Home/TIACore and push-to-talk interaction. This plan adds no TTS, wake word, continuous listening, cloud service, or GPU acceleration.

## 10. Manual verification checklist for the implementation milestone

- Confirm the dev launcher process uses the intended Python executable and reports STT available; verify that this comes from its selected local environment and expanded model path.
- In the real Tauri dev window, press the mic once and record whether a WebView2 prompt appears or a prior decision is reused. Test explicit deny, allow, and retry.
- Check Windows **Settings → Privacy & security → Microphone**: microphone access and desktop-app access are enabled; confirm the selected input device works in another local recorder.
- Record a short clip, stop it, and inspect only the captured Blob metadata in local diagnostics: MIME type, byte size, and duration. Verify backend receives the same MIME and expected WebM/Ogg/MP4/WAV signature.
- Confirm `/api/v1/voice/transcribe` returns the documented fields locally; test empty speech, unsupported audio, >15 MiB, >60 seconds, timeout, missing model, and cancellation without sending audio outside the machine.
- Edit a recognized transcript and send it to an already-selected conversation. Confirm the same conversation ID/history is used, user approval is required, the assistant streams, and the existing stop/cancel control works.
- Switch Voice ↔ Chat while recording, while transcription is pending, while reviewing, and while chat is streaming. Confirm microphone tracks stop; understand that unsent transcript drafts currently disappear on leaving Voice.
- Repeat from a packaged installer only after backend supervision/token handoff and model discovery have their own implementation and verification.

## Files inspected

- Frontend: `frontend/src/pages/VoiceConversationPage.tsx`, `frontend/src/pages/VoiceConversationPage.test.tsx`, `frontend/src/pages/VoicePrototypePage.tsx`, `frontend/src/pages/ChatPage.tsx`, `frontend/src/App.tsx`, `frontend/src/hooks/useConversations.ts`, `frontend/src/lib/api.ts`, `frontend/src/components/layout/ModeNavigation.tsx`, `frontend/package.json`.
- Backend: `backend/app/voice/router.py`, `backend/app/voice/engine.py`, `backend/app/main.py`, `backend/app/core/config.py`, `backend/app/services/conversation_store.py`, `backend/tests/test_voice_prototype.py`, `backend/requirements.txt`, `backend/voice/requirements.txt`.
- Desktop/dev setup: `frontend/src-tauri/tauri.conf.json`, `frontend/src-tauri/capabilities/default.json`, `frontend/src-tauri/src/lib.rs`, `frontend/src-tauri/src/main.rs`, `frontend/src-tauri/Cargo.toml`, `scripts/dev.ps1`.
- Project notes reviewed for context: `AGENTS.md`, `docs/voice-engine-setup-plan.md`, `docs/voice-engine-prototype.md`, `docs/PROJECT_STATUS.md`.

## External platform references

- [Tauri WebView versions (Windows uses WebView2)](https://v2.tauri.app/reference/webview-versions/)
- [Tauri WebviewBuilder permission request handler](https://docs.rs/tauri/latest/tauri/webview/struct.WebviewBuilder.html)
- [Microsoft WebView2 permission kind and state](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2?view=webview2-1.0.664.37)
- [Microsoft WebView2 permission request event arguments and persisted state](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/winrt/microsoft_web_webview2_core/corewebview2permissionrequestedeventargs?view=webview2-winrt-1.0.2210.55)
- [MDN `getUserMedia` secure-context and user-permission requirements](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)
- [Microsoft Windows microphone privacy settings](https://support.microsoft.com/en-us/windows/privacy/turn-on-app-permissions-for-your-microphone-in-windows)
