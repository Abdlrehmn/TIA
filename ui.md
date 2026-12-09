# TIA Frontend Design and Development Plan

**Status:** Milestone 1 complete; Milestones 2–5, Milestone 6 Step 3, the Voice-first UI redesign, and the React Bits CrystalizedBall Core replacement have implementation/build coverage, with Windows runtime interaction and visual review outstanding. These UI efforts and Step 3 are **PARTIALLY IMPLEMENTED** until runtime verification is completed.
**Scope:** This document describes the frontend found in the repository and the intended direction. It does not claim planned features are implemented.

## 1. Document purpose

This is the source of truth for TIA's frontend architecture, visual identity, interaction rules, and staged redesign. Update it when a milestone is completed or a decision changes. Keep implementation status evidence-based and preserve the local-first architecture and security boundaries in AGENTS.md.

## 2. Project identity and product vision

TIA is a Windows desktop personal AI assistant built with Tauri 2, React 19, TypeScript, Tailwind CSS 4, Vite, a local FastAPI backend, SQLite, and local Ollama inference. The current model default is qwen3:4b.

The long-term product aims to support English and Roman Urdu, voice and text conversations, local memory, optional web evidence, and approved assistant tasks. The application opens into a **PARTIALLY IMPLEMENTED** voice-first home and retains the full chat workspace at `/chat`. Voice Home records, transcribes through the authenticated local API, offers editable transcript review, and submits text through the existing chat stream after user confirmation. It does not play generated speech in this STT milestone. Real model inference, Windows WebView microphone access, and English/Urdu/Roman Urdu quality remain unverified. Memory extraction, wake word, and OS automation are not implemented.

TIA should feel like a polished, calm desktop companion. Voice Home is the default entry point, and Chat remains a full workspace available through the shared Voice/Chat navigation.

## 3. Current frontend architecture

- frontend/src/main.tsx mounts the React application. frontend/src/App.tsx opens `/` at the Voice Home and canonicalizes it to `/voice`; `/chat` opens the chat workspace and `/voice-diagnostics` remains a development-only route. The old `/voice-prototype` URL redirects client-side to `/voice`. History API `pushState`/`popstate` changes modes without a reload. ChatPage remains mounted, so its conversation hook, active conversation, settings open/closed state, and in-flight chat stream stay shared across modes; provider settings remain backend-persisted. ChatPage is lazy-loaded; conversation markdown, sidebar, settings, and diagnostics are split into on-demand chunks.
- ChatPage composes components/layout/Sidebar, components/chat/ConversationArea, components/chat/ChatInput, and components/ui/SettingsModal. The page owns send/stop orchestration and the active settings-modal flag.
- hooks/useConversations.ts owns client-side conversation state and coordinates synchronization with the backend. hooks/useBackendHealth.ts polls local backend health. hooks/useAutoScroll.ts follows message growth.
- lib/api.ts contains the typed local API client, response validation, authenticated requests, conversation synchronization, SSE parsing, and the isolated voice prototype API calls. The auth token is requested through the Tauri core bridge command get_api_token; the frontend does not embed a token.
- lib/storage.ts reads/writes a localStorage conversation cache and provides local data for backend synchronization/recovery. SQLite is the backend's persistent conversation store; localStorage is not the only storage path.
- types/chat.ts defines the current Message and Conversation types. lib/constants.ts, lib/time.ts, and lib/uid.ts provide small shared helpers.
- Styling is in src/index.css, with Tailwind 4 imported by CSS and semantic tokens mapped through @theme inline. There is no separate Tailwind configuration file in the frontend listing.
- Milestone 2 adds the non-persistent theme/accent helper in lib/theme.ts and shared Button, IconButton, Textarea, Card, Badge, and Toggle primitives under components/ui.
- The frontend package has `build` (tsc --noEmit followed by vite build) and `test` (Vitest) scripts. React Testing Library exercises mocked Voice Home audio and API interactions.
- Vite pins development to 127.0.0.1:1420 with strictPort; Tauri's devUrl points at http://localhost:1420.
- src-tauri/tauri.conf.json defines a centered, resizable 1024×720 window with 760×540 minimum size. src-tauri/capabilities/default.json grants core:default only. Do not add OS or network plugins without explicit approval.

## 4. Current UI audit

The current UI is a compact, dark, single-window chat application. It already has a fixed-width left sidebar, a simple top bar, a scrollable message area, a bottom composer, an empty-conversation welcome state, and a modal for provider/model settings. Most layout and styling live inline in Tailwind class strings; ChatPage currently acts as both page and shell coordinator.

The audit found no MessageList, MessageActions, SourceCard, shared button/tooltip library, dedicated AppShell, or voice-mode component. These names are conceptual future pieces, not existing files. Orb.tsx is the current reusable brand mark. Lucide icons are provided by the already-installed lucide-react dependency. Desktop bundle icon assets are under frontend/src-tauri/icons; there is no separate React logo asset/component in the audited src tree.

The worktree was already dirty when this audit began. The read-only status check showed existing changes in frontend and backend files. Those changes are outside this documentation milestone and must be preserved; the intended change for this milestone is only root ui.md.

## 5. Existing implemented features

**IMPLEMENTED (confirmed in current source):**

- React page composition through ChatPage, with sidebar, conversation area, composer, and settings modal.
- New chat, conversation selection, conversation history list, active selection, loading placeholders, and empty-history text.
- Backend conversation synchronization through synchronizeConversations; localStorage cache import/fallback is present.
- Conversation history loads lightweight summaries at startup and fetches full message detail only when a conversation is selected; loaded messages are cached locally.
- Conversation management includes pin/unpin, local-calendar history groups, backend title/content search, archived view with restore, rename, and confirmed permanent deletion.
- Search requests are debounced and stale requests are cancelled/ignored. Search results are paged; archived view filters the backend's mixed archived-inclusive search pages and may require loading more results.
- Streaming remains associated with the originating conversation when the user switches chats. A single active generation remains globally serialized; archiving or deleting its conversation cancels and settles that stream first.
- User message submission with Enter, newline with Shift+Enter, assistant response streaming, first-token loading state, animation-frame batching, stop/cancel using AbortController, and completion state.
- Assistant Markdown through react-markdown and remark-gfm, including lists, tables, code formatting, and safe external links opened with noopener noreferrer.
- Local backend health polling and a status label in the top bar.
- Settings UI for Ollama model selection and search/retrieval provider/status. The current settings UI is provider-focused, not a general appearance or voice settings center.
- Settings loading, model loading, provider status recheck, save/discard handling, dialog focus management, Escape handling, and tab focus wrapping.
- Orb remains the compact static TIA mark for the sidebar and completed assistant messages. TIACore provides animated visuals for the welcome state and active assistant generation.
- AssistantLoadingSkeleton, conversation synchronization skeletons, inline error messages, empty-state copy, and a global prefers-reduced-motion CSS override.
- API URL validation restricts overrides to unauthenticated loopback HTTP origins. Tauri uses the core bridge for the private API token; the frontend makes authenticated requests to the local backend.

## 6. Existing features requiring improvement

**PARTIALLY IMPLEMENTED / IMPROVEMENT CANDIDATES:**

- The shell remains owned by ChatPage, with an expanded/collapsed sidebar and flexible main workspace; visual adaptation still needs Windows review at narrow window sizes.
- The top bar displays polled backend health and the configured local model when authenticated provider settings load. The model label reflects saved selection only, not runtime model availability.
- Sidebar history actions are keyboard-operable and have focused dialog/menu handling, but full menu arrow-key semantics and runtime screen-reader/keyboard review remain outstanding.
- The backend search contract supports `include_archived=true` (mixed archived and active matches), not archived-only search. The archived view filters fetched result pages client-side and reports the limitation; pagination is required to discover further archived matches.
- MessageBubble now has assistant-response/code copy and validated source-link presentation; edit/resend, regenerate, retry, and feedback actions remain unavailable without API support.
- Search sources can appear as assistant Markdown content from the backend stream; the frontend does not have structured source cards/citations.
- ChatInput is a bounded auto-growing textarea with send/stop and a disabled microphone placeholder. It has no attachment behavior, voice capture, explicit character/length guidance, or comprehensive connection/error state.
- WelcomeMessage has a welcome heading and informational chips. The chips are static labels, not suggested-prompt buttons.
- WelcomeMessage currently says “Everything runs on your computer. No cloud. No telemetry.” That copy needs qualification when opt-in web search is enabled: local inference/storage and an externally sent search query are different data flows.
- SettingsModal is a single provider-focused dialog. It needs a future information architecture before adding appearance, voice, privacy, and about sections.
- A design-token and primitive foundation now exists. Gradually migrate repeated bespoke patterns as later UI work touches them; do not treat this as a full page redesign.
- Conversation scrolling now stays pinned only when the reader was already near the bottom; switching conversations scrolls to that conversation's latest message.

## 7. Missing features

**NOT IMPLEMENTED (do not imply otherwise):**

- Appearance controls, saved theme/accent preferences, and a complete theme selector. A non-persistent HEX validation/derivation/apply utility is implemented for future appearance UI.
- Audio-reactive visualization for TIA Core, wake word, reliable native inference interruption, and microphone device selection. The current voice UI connects listening, transcription/chat thinking, and surfaced error states. Speaking remains prepared for a future TTS milestone; no amplitude response is simulated.
- Real STT inference and Windows WebView microphone behavior are unverified. Voice Home calls the optional local STT API and existing streamed chat API after transcript review; model/package availability remains an external setup prerequisite. No voice model or conversation audio is persisted by this UI.
- Searchable conversation history, edit/regenerate/retry actions, keyboard shortcut system, and toast notifications. Assistant message/code copy and presentation of backend-generated Sources markdown are implemented; the API still does not expose structured source metadata.
- Attachments, tool-call presentation, reminders, memory UI, or desktop automation controls.
- End-to-end tests against a launched Tauri runtime. Vitest covers mocked Voice Home permission, recording, upload, transcript editing/submission, retry, and cleanup; real Windows WebView microphone access remains a manual check.

These are roadmap items, not hidden capabilities.

## 8. Features that must be preserved

- Voice Home is the default screen; preserve the full Chat Workspace and its history, search, management, streaming, sources, and composer behavior.
- Preserve authenticated loopback API communication, runtime response validation, backend conversation sync, SQLite-backed conversation behavior, and the local cache/recovery path.
- Preserve SSE streaming, incremental content updates, explicit stop/cancellation behavior, loading state, error reporting, and conversation turn metadata.
- Preserve English and Roman Urdu input, Markdown rendering, safe link handling, and current model/provider settings behavior unless a separately approved backend task changes it.
- Preserve Tauri 2 as a real desktop shell, the fixed Vite/Tauri development URL relationship, minimal core:default capability, and the absence of direct OS/shell access in React.
- Preserve the dark navy and cyan/blue identity, local-first/private product stance, and truthful labeling of planned features.

## 9. Design principles

1. **Voice first, chat available:** center the Core and make mode switching clear while preserving the complete chat workspace.
2. **Local and trustworthy:** communicate local model/backend state only when it is actually known; never imply that a local, voice, or automation feature works before integration.
3. **Quiet hierarchy:** use spacing, typography, and restrained surface contrast before adding decoration.
4. **One system:** shared tokens and primitives should replace repeated one-off patterns gradually.
5. **Progressive capability:** add voice, sources, memory, and tools without turning the chat screen into a dashboard.
6. **Accessible by default:** keyboard, focus, contrast, reduced motion, and error recovery are part of the design, not later polish.
7. **Small dependencies:** use CSS/SVG and existing packages where practical; justify any added package.
8. **Honest controls:** do not show interactive-looking controls that do nothing. Future functionality may be documented or visibly marked as planned, but not presented as operational.

## 10. Default color palette

The palette is navy with cyan accent. These are the implemented refined dark defaults. Treat values as design tokens, not component-level literals.

| Role | Proposed value | Use |
|---|---|---|
| App background | #071426 | Main workspace canvas |
| Deep/sidebar | #0B192B | Sidebar and deepest surfaces |
| Surface | #10243A | Cards, assistant bubbles, inputs |
| Elevated surface | #152B45 | Hover, selected and raised controls |
| Border | #233A57 | Subtle separators and outlines |
| Primary text | #E5EDF7 | Main content |
| Secondary text | #9AAFC7 | Supporting copy |
| Tertiary text | #71849B | Hints and timestamps; check contrast by context |
| Default accent | #36D9F5 | Interactive highlight and Core identity |

The dark tokens are in use globally. Light and system token overrides are also implemented in CSS, but the rendered application has not yet been visually checked in the Windows WebView. System mode follows the operating-system color preference. Dark remains the default.

## 11. Design tokens

Use frontend/src/index.css as the source of truth. Keep utility classes semantic (bg-surface, text-muted, etc.) and avoid hard-coded hex values in JSX. Implemented token families:

    --tia-bg: #071426;
    --tia-sidebar: #0b192b;
    --tia-surface: #10243a;
    --tia-surface-raised: #152b45;
    --tia-border: #233a57;
    --tia-text: #e5edf7;
    --tia-text-secondary: #9aafc7;
    --tia-text-muted: #71849b;
    --tia-accent: #36d9f5;
    --tia-accent-hover: derived from accent toward white;
    --tia-accent-muted: translucent accent;
    --tia-accent-glow: translucent accent;
    --tia-focus-ring: accent;
    --tia-on-accent: contrast-selected foreground;

Typography: Segoe UI/system sans and Cascadia Code/Consolas monospace; text sizes 12/14/16/18/20/24/30px with corresponding line heights.
Spacing: 4px base unit with 4/8/12/16/20/24/32/40px tokens.
Shape: 6/10/14/16/20px radii and pill radius.
Elevation/motion: surface/dialog/focus shadows; 120/180/260ms durations and a standard cubic-bezier easing.

Semantic status colors: success #58D6A0, warning #F2C05F, error #FF7B86, information #78BAFF.

Map stable Tailwind theme names such as --color-abyss, --color-deep, --color-surface, --color-raised, --color-hairline, --color-ink, --color-muted, --color-faint, and --color-accent to semantic variables. Preserve readable contrast when a selected color is light or low-saturation; --tia-on-accent must be computed or chosen based on contrast, not assumed to be white or navy for every hue. Prefer derived CSS variables over generating utility class names dynamically.

## 12. Custom accent-color system

**PARTIALLY IMPLEMENTED.** `lib/theme.ts` validates 3/6-digit HEX input, normalizes it, derives hover/active/muted/glow variants, chooses contrast-aware accent text, foreground-on-accent and focus ring, applies tokens to the document root, and can restore stylesheet defaults. It also supports dark/light/system theme selection in memory. It has no React provider or controls and does not persist across restarts. Appearance controls should offer named presets, a native color input and editable HEX field, preview/apply/cancel/reset, and must not change the app background.

Accent roles include primary, hover, muted fill, glow, focus ring, and foreground-on-accent. Semantic tokens must update buttons, selected navigation, tabs, interactive icons, focus indicators, Core effects, and relevant feedback consistently. Validate contrast for text and controls for every preset and custom value; show a warning or adjust foreground/derived variants when the chosen hue cannot support the required contrast.

Persistence proposal: add appearance preferences to the existing authenticated backend-owned settings architecture, using a dedicated appearance setting/key rather than overloading provider preferences. The SQLite application_settings table already exists, but there is no current frontend appearance endpoint or appearance schema; backend/API work must be scoped and reviewed before implementation. The UI should load the saved preference, preview locally, and persist only on Apply. No secret belongs in the frontend. No persistence is implemented by this milestone.

## 13. Typography

The implemented stack is Segoe UI, ui-sans-serif, system-ui, sans-serif, with Cascadia Code/Consolas monospace. The scale is 12/14/16/18/20/24/30px with configured line heights. No remote font is needed. Keep body text comfortable at desktop sizes, headings compact, labels secondary, and code in a monospace stack. Do not shrink long-form assistant content to fit more on screen. Test Roman Urdu and punctuation wrapping as well as English.

## 14. Spacing and layout principles

Use the implemented 4px base rhythm with common steps 4, 8, 12, 16, 20, 24, 32, and 40. Keep chat text readable with a centered content column; the current conversation content uses max-w-3xl. Messages should use a comfortable line length and adapt to long code, tables, and URLs without widening the entire window. Use the token radii and elevations. Keep the composer anchored to the bottom while the message region owns vertical scrolling.

## 15. Component architecture

Evolve from existing components rather than replacing the app in one pass. Keep API and persistence logic in lib/ and hooks, not presentation components. Keep ChatPage as a route/page coordinator while extracting shell responsibilities as the shell grows. Avoid a global state library until concrete cross-page state requires it.

    pages/ChatPage.tsx                 existing page; progressively simplify orchestration
    components/layout/                 AppShell, Sidebar, TopBar (extract when shell changes)
    components/chat/                   existing ConversationArea, MessageBubble, ChatInput,
                                        WelcomeMessage, AssistantLoadingSkeleton;
                                        later MessageList, MessageActions, SourceCard
    components/core/                   typed TIACore adapter and exact CrystalizedBall JS-CSS registry source
    components/voice/                  planned VoiceMode, VoiceControls, VoiceTranscript,
                                        AudioVisualizer
    components/settings/               planned SettingsLayout and focused settings sections
    components/ui/                     Orb and SettingsModal; implemented Button,
                                        IconButton, Textarea, Card, Badge, Toggle;
                                        later Dialog, Select, ColorPicker, Toast as justified
    hooks/                              existing useConversations, useBackendHealth,
                                        useAutoScroll; later focused appearance/voice hooks
    lib/                                existing api, storage, constants, time, uid
    types/                              existing chat types; later appearance/core/voice types

Do not create this whole tree in advance. Add files only when a milestone gives them a real responsibility. Keep one authoritative conversation state path and one backend client.

## 16. Application shell

**CURRENT (Milestone 3):** ChatPage owns shell state and lays out a collapsible Sidebar beside the main workspace. Its compact top bar contains the sidebar control, current conversation title, backend health, and the configured local model when the authenticated provider-settings request succeeds. ConversationArea, ChatInput, and SettingsModal retain their existing responsibilities. The shell uses min-width/min-height constraints to reduce overflow. A separate AppShell extraction is not needed yet.

## 17. Sidebar specification

**CURRENT (Milestone 3 + Milestone 6 Step 3):** components/layout/Sidebar.tsx renders the Orb mark, TIA name/tagline, New Chat, searchable and grouped history, a pinned section, archived view, conversation action menus, and Settings/version copy. It supports expanded and collapsed modes. Collapsed navigation keeps accessible labels/tooltips. Rename and permanent deletion use focused dialogs; deletion is issued only after explicit confirmation. Full Windows WebView and assistive-technology review remains outstanding.

## 18. Top bar specification

**CURRENT (Milestone 3):** ChatPage header shows a keyboard-accessible collapse/expand action, a truncating active conversation title (or welcome title), the actual polled backend-health state, and the selected model name when it loads from persisted provider settings. A failed model-settings request logs a warning and does not block chat; the model badge is omitted when unavailable. No model-runtime availability is inferred from the saved selection.

**PLANNED:** visually verify compact-window behavior in the Windows WebView. Keep connection/model indicators concise and sourced from actual state. Add contextual controls only when implemented.

## 19. Chat workspace specification

**CURRENT (Milestone 5):** ConversationArea renders a synchronization skeleton, WelcomeMessage for empty conversations, or keyed MessageBubble entries in a centered max-w-4xl reading column. It hides stale empty assistant placeholders except the active waiting message. `useAutoScroll` follows streamed content only while the reader remains near the bottom and resets to the bottom when a conversation changes. The composer remains outside the scrolling region.

The welcome state remains centered in its bounded workspace. No runtime testing of message switching/scroll behavior was performed in this milestone.

## 20. Message component specification

**CURRENT (Milestone 5):** MessageBubble uses a compact user surface and a document-style assistant response with consistent paragraph, heading, list, quotation, table, and link styling. Markdown still uses ReactMarkdown + GFM, skips raw HTML, validates link transforms, and opens external links safely. Assistant replies have a copy action with success/failure feedback. Fenced code blocks show the language label when the Markdown fence supplies one, horizontal scrolling, readable monospace styling, and a copy-code action. No syntax-highlighting package is installed, so code remains uncolored. A final backend-generated `Sources:` Markdown list is parsed into separate clickable title/domain links using only valid HTTP(S) URLs. No source is invented and the backend contract is unchanged. User messages have no irrelevant message-action toolbar.

**PLANNED:** structured source metadata/cards require a backend contract. Retry/regenerate/edit remain unavailable because no corresponding API behavior exists. Keep retrieved content untrusted and raw HTML disabled.

## 21. Composer specification

**CURRENT (Milestone 5):** ChatInput retains Send, Stop/cancel, Enter-to-send, Shift+Enter newline, disabled microphone placeholder, and clears after successful dispatch as before. The textarea grows to 160px then scrolls internally; the composer has a bounded centered surface, responsive spacing, focus-within emphasis, and a live generation status. No attachment or voice controls were introduced.

**PLANNED:** add voice recording only when capture works with explicit privacy indicators. Add attachments only with an implemented safe workflow. No retry/regenerate action is displayed because the API has no such contract.

## 22. Welcome screen specification

**CURRENT:** WelcomeMessage shows a responsive TIACore in idle state above the existing heading, explanatory copy, static feature-status chips, and local/privacy statement. It retains `clamp(280px, min(38vw, 54vh), 400px)` sizing; the CrystalizedBall renderer uses 70% of its container's smaller dimension and is centered within the existing Core location. The chips are not actionable prompts. Actual WebView composition still needs visual review.

**PLANNED:** add actual suggested prompts only when they can populate or send the composer accessibly. Keep the central area visually calm and allow the first conversation to start immediately.

## 23. TIA Core specification

**CURRENT (React Bits CrystalizedBall integration; runtime visual verification PENDING):** `components/core/TIACore.tsx` retains the `state`, `size`, `className`, `label`, and `decorative` API, plus optional real `audioLevel`. It renders the exact React Bits **CrystalizedBall JS-CSS** registry source through one WebGL2/OGL canvas; the registry dependency is `ogl@^1.0.11`. The source and its original `CrystalizedBall.css` live beside TIACore. The typed adapter maps five TIA states to the supported `speed` control and restrained error opacity, while keeping every requested visual setting (including 24,500 particles) fixed. The registry source owns one renderer/frame loop, observers and pointer listeners, cleaned up on unmount. `prefers-reduced-motion` is honored and monitored for changes; frames stop when hidden or out of view.

**Source and dependency.** The component was fetched from `https://reactbits.dev/r/CrystalizedBall-JS-CSS.json` and its source inspected before integration. It imports OGL and declares only `ogl@^1.0.11`; no other dependency or asset is required. The requested shadcn add command was attempted, but it stopped to ask to initialize `components.json` and select a component-library setup. To avoid introducing unrelated shadcn configuration, the exact registry JSX/CSS files were copied into the existing Core folder and the declared OGL dependency was installed directly. `tsconfig.json` enables JS/JSX module imports with `allowJs` while leaving `checkJs` disabled; the TypeScript adapter supplies the prop type used by TIA.

**Geometry and rendering.** The registry component uses OGL and WebGL2 fragment shaders to draw the crackling glass rim, inner plasma/haze, flares, and particle field. TIA explicitly configures plasma, color `#06b6d4`, size `0.8`, crackle `0.65`, fill `0.7`, interactive hover strength `0.7`, 8 strands, flares `0.7`, glow `0.95`, sparks `0.8`, 24,500 particles, orbit motion, depth `0.8`, sway/twinkle `0.6`, haze `1.1`, and dust speed `1.65`. The renderer uses a bounded pixel budget and adaptive DPR up to 2; there are no external images, models, or downloads.

**Interaction.** The registry component listens for pointer movement and pointer presses on its bounded container; hover strength and click surges influence the rim and dust simulation. The TIA instance keeps the requested `interactive` and `hoverStrength={0.7}` values. Events are passive and never prevent the microphone or other controls from receiving input.

**Centering.** Voice Home has a dedicated `.tia-core-stage` flex region between the existing pretitle and status text, with the transcript below and microphone footer outside the stage. Its TIACore box fills that region, and the CrystalizedBall container fills the square or rectangular box without offset or visual bleed. The renderer sets a circular radius from the smaller canvas dimension and centers it at the canvas midpoint, preserving the sphere's proportions while the stage resizes. Welcome and compact chat call sites retain their existing square Core sizes.

**Performance and fallback.** The registry owns one requestAnimationFrame loop per visible Core and cleans up pointer/visibility/observer listeners and GL targets on unmount. TIA additionally pauses/resumes on document visibility and honors live reduced-motion preference changes. State speed is eased in that existing frame loop; no additional animation loop or React frame rerender is used. The exact 24,500 particle count is retained at every size and state. The registry bounds its pixel budget and caps DPR at 2, but no RTX 3050 frame-time measurement was possible. WebGL constructor failure or a non-WebGL2 context sets a TIA static CSS fallback and logs a warning. WebView2 launch and GPU behavior still need runtime verification.

The wrapper remains an accessible `img` with its existing state label (or decorative), and surrounding status text remains available to assistive technology. The old in-house renderer modules (`coreController.ts`, `coreGeometry.ts`, `coreRenderer.ts`, `coreShaders.ts`, `coreStates.ts`) were removed after checking that TIACore was their only entry point and that no other application modules imported them. The older static Orb remains in the sidebar and completed assistant messages. The welcome and Voice Home retain their responsive `size` values; the crystal is centered in the same Core location and does not change page structure.

The Core is expressive feedback, not the sole carrier of status. The `color="#06b6d4"` plasma identity uses TIA's cyan direction while navy remains the surrounding surface. The component selects its dark/light shader palette from the existing root theme state. No microphone or audio amplitude is supplied by the current Voice Home, so listening/speaking activity remains state-based and is not audio-reactive. No runtime visual or pointer test has been performed in Tauri yet.

## 24. TIA Core states and animations

Implemented type: `TIACoreState` is the union `idle | thinking | listening | speaking | error`.

| State | Proposed visual behavior | Data/trigger status |
|---|---|---|
| idle | Plasma uses the exact configured values; base rim speed is 1 | **Integrated:** Voice Home while waiting; chat welcome/idle Core |
| thinking | Rim animation speed increases to 1.15 with a smooth transition | **Integrated:** Voice Home during transcription and assistant response generation; chat pending assistant message |
| listening | Rim animation speed increases to 1.07; real measured `audioLevel` can safely add a bounded speed response | **Integrated:** Voice Home while the browser microphone recorder is active; no amplitude signal currently exists or is supplied |
| speaking | Rim animation speed is 1.09; real measured `audioLevel` can safely add a bounded speed response | **Integrated:** Voice Home sets speaking only from the actual audio element's `play` event; no audio-level signal is measured |
| error | Rim slows to 0.45 and opacity eases to 0.78; no flashing | **Integrated:** Voice Home for surfaced voice errors; compact chat Core continues to use its existing thinking state |

Core state remains a typed TIA union. The adapter changes only the supported, separately configured `speed` prop, which eases over about 0.38 seconds in the registry's existing frame loop; the requested plasma values remain fixed. Optional measured audio amplitude is clamped and only influences speed if a real measurement is passed. The current microphone and playback code does not produce such a measurement.

The registry documentation describes CrystalizedBall as a glass ball with a crackling electric rim and cursor-driven glowing dust. Actual shader appearance, pointer feel, reduced-motion behavior and layout balance still require inspection in the running Tauri WebView.

## 25. Voice mode specification

**PARTIALLY IMPLEMENTED:** `/voice` is the default Voice Home and `/chat` is the existing chat workspace. Shared Voice/Chat navigation uses `pushState`/`popstate` without a full reload. The voice screen has TIA branding, backend/model status, the existing responsive TIACore, greeting, current-conversation transcript, explicit push-to-record controls, local STT, editable transcript review, and submission through the existing chat stream. Completed voice-mode responses can be synthesized by pinned local English or Urdu voices, played, stopped, and replayed; an auto-spoken-reply preference is saved in localStorage, and a language control supports Auto, English, and Urdu. Normal Chat does not autoplay. The Core's speaking state follows actual HTML audio playback. The transcript shows the latest six messages, can be expanded or collapsed, and follows new content only when the user is already near its end. A single prominent microphone control is grouped with a stop control shown only during active recording or processing. When local STT/TTS is not configured, the page reports unavailable status and keeps Chat navigation available. Settings remain accessible through the existing provider Settings modal. CPU TTS inference and authenticated audio endpoints are verified; actual microphone access, manual playback in Tauri, Roman Urdu intelligibility, and subjective voice quality remain unverified.

The flow handles microphone permission denial, unsupported capture APIs, unavailable STT/TTS, empty transcription, transcription/synthesis errors, and chat errors. `Escape` cancels recording/transcription, active playback, and a chat stream. TTS failures leave the completed assistant text intact. Audio stops on navigation or conversation changes; object URLs are released. There is no microphone amplitude analysis or fake audio-reactive response. Transcript auto-follow respects the user's scroll position and reduced-motion preference. Real Tauri audio playback and microphone permission in Windows WebView2, layout at the Tauri minimum size, Roman Urdu intelligibility, and subjective voice quality remain unverified until manually tested.

## 26. Settings architecture

**CURRENT:** components/ui/SettingsModal.tsx is a large provider-focused modal. It loads and saves typed provider settings, models and status; manages a local draft; handles errors, save/discard, focus, Escape, and tab wrapping. The provider API is authenticated and persisted by the backend.

**PLANNED:** evolve into a settings layout with clear sections, initially General, Appearance, AI Models, Voice, Privacy, and About. On desktop, a compact in-dialog navigation can select a focused panel. Keep provider/model controls working while extracting sections. Place appearance controls in a real saved preference flow; do not add unimplemented voice selectors or switches as if operational.

## 27. Appearance settings

**PARTIALLY IMPLEMENTED:** dark/light/system CSS token sets and in-memory `applyAppearance` support are available, alongside accent HEX validation and contrast-aware token derivation. **PLANNED:** settings controls, presets/color picker, Apply/Cancel/Reset UI, preference persistence, font-size control, and Windows WebView visual verification. Theme and accent are separate: changing accent does not recolor the whole background.

## 28. Voice settings

**NOT IMPLEMENTED / PLANNED:** recognition model, speech engine, voice, speech rate, volume, input/output devices, push-to-talk, and continuous-conversation preferences. Reveal each setting only when the corresponding capability is available. Device enumeration and audio permissions require reviewed Tauri/backend integration. Keep microphone privacy state visible and make stopping capture immediate.

## 29. Interaction and keyboard shortcuts

**CURRENT:** Enter submits, Shift+Enter adds a newline, Stop cancels a stream, Escape closes the modal (or dismisses its discard prompt), and modal Tab handling wraps focus.

**PLANNED:** document and test shortcuts such as Ctrl/Cmd+N for new chat, Ctrl/Cmd+K for conversation search when added, Escape to close overlays, and a defined message-copy/edit path. Avoid stealing common text-editing shortcuts while the composer has focus. Show discoverable shortcut hints and allow OS conventions to be respected on Windows.

## 30. Accessibility requirements

- Use semantic landmarks and headings, accessible names for icon controls, and meaningful status/alert announcements only for state changes that need announcement.
- Keep all actions keyboard-operable with visible focus-visible treatment; ensure dialogs trap and restore focus.
- Check text, border, icon, and focus contrast in dark/light themes and across every accent preset. Do not encode state by color alone.
- Respect prefers-reduced-motion; apply it to all later orb, message, loading, and transition animations.
- Keep screen-reader announcements concise during streaming; do not announce every token. Maintain logical reading order and avoid focus movement during generation.
- Test zoom/text scaling, long Roman Urdu/English strings, code blocks, and keyboard-only workflows.

## 31. Responsive desktop behavior

The current Tauri minimum is 760×540. Keep that as the verified floor until the layout is tested at smaller sizes. At narrow widths, consider a collapsible/overlay sidebar and reduce gutters while keeping the composer usable. At larger widths, cap message content width rather than stretching text. Support resizing, Windows display scaling, and long conversation history without layout jumps. Mobile-specific layouts are not a current requirement.

## 32. Performance requirements

- Avoid unnecessary global state libraries and animation packages.
- Keep streaming updates batched; the current page already coalesces assistant content with requestAnimationFrame.
- Avoid rerendering the full history on every stream token as the message list evolves; profile before adding virtualization.
- Use CSS transforms/opacity for small animations and honor reduced motion. Avoid continuous particle canvases or large blur layers.
- Keep dependency and bundle growth deliberate; use existing Lucide icons and React Markdown packages where appropriate.
- Validate performance with long conversations, large Markdown tables/code, repeated resize, and low-power Windows hardware.

## 33. Error and loading states

**CURRENT:** sidebar/conversation skeletons, assistant waiting skeleton, backend checking/online/offline label, settings loading/retry, model/provider status, save feedback, API-specific chat error copy, and stop/cancel behavior.

**PLANNED:** consistent inline/toast patterns, retry actions only where a request can safely be retried, empty/loading/error versions for searchable history and source cards, and explicit connection recovery. Do not silently discard failures; current code uses contextual console warnings for synchronization/stream issues and visible user copy for chat/settings failures. Avoid presenting stale data as current without labeling it.

## 34. Security and privacy considerations

- Keep React presentation and local API calls only; do not add shell, filesystem, process, browser automation, or unrestricted OS access to React.
- Keep Tauri capability at core:default unless a separately approved implementation requires a narrowly scoped capability.
- No secrets in frontend bundles or localStorage. The API token arrives through the Tauri core command and authenticated requests target a loopback backend.
- Keep external links protocol-validated and opened with safe rel attributes. Never render raw external HTML.
- Show explicit microphone-on/recording state and provide a direct stop control when voice exists. Request permissions only as part of a real feature.
- Confirm destructive actions and route them through an audited backend flow when implemented.
- Avoid telemetry and cloud processing; disclose any future network use such as opt-in web search clearly.

## 35. Frontend/backend integration boundaries

lib/api.ts is the frontend boundary for authenticated FastAPI requests. Keep request/response types validated at the boundary. Conversation persistence and provider settings are backend-owned, with a local conversation cache used for synchronization/recovery. Do not duplicate server-owned business rules in presentation state.

Future accent/theme preference persistence should extend backend settings deliberately (the database has an application_settings table, but no appearance endpoint currently exists). STT, TTS, memory, source metadata, tools, reminders, and automation each need explicit API contracts and security review before UI claims or controls are added. Any Tauri integration must remain minimal and narrowly scoped.

## 36. Implementation roadmap

Order is intentional: establish tokens before shell styling, complete shell layout before the stateful Core, then refine chat and settings before voice integration.

## 37. Acceptance criteria for every milestone

| Milestone | Objective and features | Components/dependencies | Acceptance criteria and testing | Status |
|---|---|---|---|---|
| 1. Frontend audit and documentation | Record actual architecture, status, design direction, constraints, and roadmap | Repository audit; root ui.md; no production dependencies | Real paths and truthful status; required sections present; scope limited to this document | **COMPLETE** |
| 2. Design tokens and primitives | Refine palette, typography, spacing, focus, semantic accent variables, and justified reusable primitives | index.css, lib/theme.ts, selected components/ui; no new dependency | Tokens/utilities/primitives implemented; npm.cmd run build passes; Windows WebView visual review remains | **PARTIALLY IMPLEMENTED** |
| 3. Application shell | Improve sidebar, top bar, workspace layout, and resizing/collapse behavior | ChatPage, Sidebar, ConversationArea; no new package | Accessible collapsible sidebar; title/backend/model sourced from existing state; build passes; Windows window-size/interaction review remains | **PARTIALLY IMPLEMENTED** |
| 4. TIA Core | Integrate the React Bits CrystalizedBall JS-CSS source behind TIA's typed state contract | TIACore.tsx, CrystalizedBall.jsx/.css, OGL; no rendering framework beyond registry dependency | Five TIA states mapped to supported controls; eased state changes; reduced-motion and visibility handling; build passes; Windows WebView visual review remains | **PARTIALLY IMPLEMENTED** |
| 5. Chat workspace | Refine messages, Markdown/code, sources, composer, and scroll behavior | ConversationArea, MessageBubble, ChatInput, useAutoScroll; existing ReactMarkdown/GFM | Build passes; streaming/cancel path adjusted to finish partial/error message state; runtime interaction checks remain; no syntax highlighting or retry API | **PARTIALLY IMPLEMENTED** |
| 6. Appearance and settings | Add organized settings sections, theme/accent customizer, preview/persistence, motion/font preferences; voice settings UI only when backed | SettingsModal extraction, planned components/settings, authenticated settings API and storage decision | Presets/custom HEX validation, contrast, preview/cancel/reset/restart persistence verified; no nonfunctional voice controls | PLANNED |
| Voice engine prototype · Milestone 1 | Isolate local STT/TTS APIs and a development-only capture/test page before chat integration | pages/VoicePrototypePage, lib/api.ts, backend/app/voice, optional backend/voice requirements; no database changes | Build and mocked API tests pass; local dependencies/models, real inference, WebView microphone and speech quality still require verification | **PARTIALLY IMPLEMENTED** |
| Voice-first desktop UI | Default Voice Home, route-aware Chat Workspace, unified mode navigation, shared conversation/settings/API state, Core and separate diagnostics | App.tsx, ChatPage, ModeNavigation, VoiceConversationPage, VoicePrototypePage; on-demand chunks; no new dependency/backend/schema | Production frontend build; runtime Tauri startup/navigation, microphone, configured-model inference, responsive layout and speech quality remain manual verification | **PARTIALLY IMPLEMENTED** |
| 8. Polish | Shortcuts, accessibility, responsive details, reduced motion, performance and frontend tests | Cross-cutting UI; testing dependencies only if justified | Keyboard/screen-reader/contrast/zoom tests; frontend test harness decided; long-history and stream performance checked | PLANNED |
| 9. STT/TTS integration | Connect actual local speech recognition, synthesis, devices, and conversational voice lifecycle | Backend/audio services, APIs, narrowly scoped Tauri access; no cloud/paid service | Real supported-device end-to-end tests; interruption, transcript, privacy, and failure states verified | PLANNED |
| 10. Wake word and assistant capabilities | Add wake word and future automation/reminder presentation only after audited backend tools exist | Backend/tool contracts and reviewed OS boundary; UI components only as needed | Explicit user approvals for risky actions; no bypass of account security; feature claims match tested integrations | PLANNED |

Testing baseline for later milestones: every UI change must pass npm.cmd run build. Add deterministic component/interaction tests when a test harness is selected; keep network, Ollama, audio devices, and OS automation mocked in unit tests. Verify key workflows in npm run tauri dev on Windows when shell changes. Run backend/API tests whenever an integration contract changes. Never report unrun checks as passed.

## 38. Testing strategy

Vitest and React Testing Library are configured for deterministic frontend component tests. Current Voice Home coverage mocks microphone capture and STT API responses; it verifies permission denial, recording start/stop, upload failure/retry, transcript editing/submission, and cleanup. It does not verify WebView2 permissions, actual model inference, or voice quality. Keep network, Ollama, audio devices, and OS automation mocked in component tests. For Tauri shell changes, verify in the actual desktop window; a browser-only Vite check is not equivalent.

## 39. Current decisions

- Keep Tauri 2 + React 19 + TypeScript + Tailwind 4 + Vite and the local FastAPI/SQLite/Ollama architecture.
- Keep Voice Home as the default route and Chat as a first-class workspace; do not imply voice engines work until configured and tested.
- Keep the dark navy/cyan identity and refine it rather than replacing it.
- Use semantic CSS variables and `lib/theme.ts` for in-memory custom accents; do not recolor backgrounds with accent selection. Persistence is future work.
- Prefer lightweight CSS/SVG animation and respect reduced motion.
- Reuse existing components and dependencies; refactor only to support a concrete milestone.
- Keep React free of unrestricted OS/shell access and preserve minimal Tauri capabilities.
- Treat local-first, voice, memory, search, and automation claims according to what is actually implemented and tested.
- Persist future appearance preferences through a deliberate backend-owned settings contract; only the CSS and in-memory theme foundation exists so far.

## 40. Open questions

- Should the sidebar collapse into a rail or become an overlay at the current 760px minimum width?
- Which theme preference should be persisted by the future appearance settings flow? Dark remains the default; dark/light/system CSS modes exist in memory.
- Which color presets and minimum contrast policy should ship with custom accents?
- Should appearance preferences use the existing generic application_settings store, a typed table, or a typed settings API backed by that store?
- Which message actions are supported by the backend contract (edit/resend, regenerate, retry, copy)?
- What exact structured source metadata will the chat API expose for source cards?
- Which local STT/TTS engines and audio permission flow are selected before designing final voice settings?
- What frontend testing framework best fits the existing Vite/React setup when Milestone 8 or earlier interaction work needs tests?

Do not block shell or token work on future voice/backend decisions. Resolve each question in the milestone that depends on it and record the decision here.

## 41. Change log

| Date | Change |
|---|---|
| 2026-12-03 | Created the Milestone 1 audit from the current repository. Recorded actual frontend components, current behavior, design tokens, architecture boundaries, implementation status, and the ten-stage roadmap. No production code was changed. |
| 2026-12-03 | Implemented Milestone 2 design tokens, dark/light/system token foundations, in-memory accent derivation/application, shared UI primitives, semantic focus and reduced-motion foundations. `npm.cmd run build` passed. Windows WebView visual review and appearance preference persistence remain outstanding. |
| 2026-12-05 | Implemented the Milestone 3 collapsible sidebar and compact top bar with existing conversation, backend-health, and persisted-model data; bounded the welcome workspace. `npm.cmd run build` passed. Tauri visual and multi-size review remain outstanding. |
| 2026-12-05 | Implemented Milestone 4 TIACore with typed idle/thinking/listening/speaking/error visuals, connected idle to the welcome state and thinking to incomplete assistant replies, and documented future-only voice/error states plus reduced-motion behavior. `npm.cmd run build` passed; Windows visual inspection remains outstanding. |
| 2026-12-05 | Rebuilt TIACore as a perspective-projected icosphere Canvas mesh with three layered CSS orbits and two drifting SVG polyhedra; raised the responsive welcome scale and added capped 30fps, hidden-tab pause, and reduced-motion Canvas handling. No dependency added. Windows visual inspection remains outstanding. |
| 2026-12-05 | Refined the welcome Core from a 72px icon into a responsive 136–208px sphere with a dotted energy surface, three orbit rings, controlled light points, and a roughly 152%-sized halo. State wiring and reduced-motion handling remain unchanged. `npm.cmd run build` passed. `npm.cmd run tauri dev` could not start because port 1420 was already occupied by an existing Vite process; visual review at smaller window sizes remains outstanding. |
| 2026-12-05 | Implemented Milestone 5 chat workspace refinement: readable user/assistant layouts, Markdown/code copy controls, validated presentation for backend Sources markdown, responsive auto-growing composer, and bottom-aware scroll anchoring. Partial/error/cancelled assistant turns now leave the thinking state correctly. `npm.cmd run build` passed; runtime interaction/visual checks remain outstanding. |
| 2026-12-05 | Implemented Milestone 6 Step 3 frontend conversation management: summary-only startup with selection-based detail loading/cache, pinning, local-date grouping, backend search, archived view/restore, rename, and confirmed permanent deletion. Streaming remains tied to its originating conversation across navigation. `npm.cmd run build` passed; browser-window interaction and visual review remain outstanding, so this step is partially implemented. |
| 2026-12-05 | Added the isolated local voice-engine prototype: dev-only `/voice-prototype` UI, authenticated local voice API, optional faster-whisper/sherpa-onnx adapters, bounded recording/text requests, and mocked deterministic backend coverage. All 120 backend tests and `npm.cmd run build` passed. No optional dependencies/models were installed or downloaded; real inference and Tauri microphone behavior remain unverified. |
| 2026-12-07 | Replaced the voice test dashboard at `/voice-prototype` with a development-only conversation flow that reuses mounted chat state and the existing chat stream; retained testing controls at `/voice-diagnostics`. Added transcript follow behavior, permission/engine/error states, local STT and conditional TTS requests, Escape/stop/end controls, and real Core state integration. Tauri microphone and model inference remain unverified. |
| 2026-12-07 | Made Voice Home the default at `/voice`, added `/chat` and shared Voice/Chat navigation, kept the shared ChatPage/conversation owner mounted across SPA history changes, surfaced existing backend/model status and Settings from voice, and added on-demand chunks for chat content, sidebar, settings and diagnostics. `npm.cmd run build` passed with no chunk-size warning (largest emitted JS chunk about 223 kB); Tauri startup, route behavior, responsive layout and real voice use remain unverified. |
| 2026-12-07 | Refined Voice Home layout: enlarged the viewport-responsive Core, added a recent-six-message transcript with expand/collapse and near-bottom-only following, grouped the microphone with an active-only stop control, and clarified the unavailable local-STT state. `npm.cmd run build` passed; no Tauri runtime or visual inspection was performed, so minimum-window balance and microphone/model behavior remain unverified. |
| 2026-12-07 | Premium Core visual refinement (Canvas 2D version, since replaced): increased the icosphere to 162 vertices/480 edges, added an offset inner lattice and restrained radial lighting, refined state-specific shell/orbit motion, and kept one canvas lifecycle across state changes. `npm.cmd run build` passed; the running Tauri window was not inspected. |
| 2026-12-08 | Replaced the in-house WebGL Core renderer with the exact React Bits `CrystalizedBall-JS-CSS` registry source and its only dependency, `ogl@^1.0.11`. The shadcn add command required unrelated `components.json` initialization, so the fetched JSX/CSS were installed directly instead. TIACore keeps its five-state API, eases state intensity in the source's existing animation loop, maps real optional audio amplitude only when supplied, and handles live reduced-motion/hidden-page behavior. Removed the now-unreferenced in-house renderer modules. `npm.cmd run build` passed. Runtime launch attempts were blocked by an occupied Vite port (1420) and then a WebView2 resource-in-use error; visual, pointer, and per-state inspection remain pending. |
| 2026-12-08 | Updated CrystalizedBall to the requested electric-cyan settings, explicitly kept all 24,500 particles, and centered its canvas within a dedicated responsive Voice Home stage between status text, transcript, and microphone footer. State changes now affect only the supported rim-speed property and error opacity, keeping the specified settings fixed. `npm.cmd run build` passed. Tauri launch remained blocked by the occupied Vite port (1420) and WebView2 resource-in-use error; runtime centering, pointer, and per-state visual review remain pending. |
| 2026-12-08 | Implemented STT Milestone 1 flow: Voice Home now records locally, reviews an editable transcript, then sends through the existing chat pipeline on explicit confirmation. The authenticated STT response includes detected language, engine-provided language probability, and processing duration. Voice Home does not trigger TTS. Backend tests, frontend tests, and the frontend build passed. PyAV 18.1.1 is installed in the separate voice venv and a generated WAV decoded; no local model is configured and the Tauri microphone path remains unverified. |
| 2026-12-08 | Added Vitest and React Testing Library coverage for Voice Home permission denial/retry, recording start/stop, upload failure/retry, editable transcript submission, and unmount cleanup. These tests use mocked microphone and STT responses and do not establish real speech quality. |
| 2026-12-09 | Integrated local TTS in Voice Home: completed voice turns can auto-speak (saved preference), select Auto/English/Urdu, replay the latest assistant answer, and stop synthesis/playback. Core speaking state is tied to actual audio playback. Backend uses pinned sherpa-onnx 2.0.2 with Piper Joe/Fasih voices, pre-phonemization, caching, and cooperative cancellation. CPU English/Urdu inference and authenticated WAV API checks passed; frontend build/tests passed. Manual Tauri audio playback and Roman Urdu quality were not verified. |

