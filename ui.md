# TIA Frontend Design and Development Plan

**Status:** Milestone 1 complete; Milestone 2 design foundation implemented, with runtime visual verification still pending.  
**Scope:** This document describes the frontend found in the repository and the intended direction. It does not claim planned features are implemented.

## 1. Document purpose

This is the source of truth for TIA's frontend architecture, visual identity, interaction rules, and staged redesign. Update it when a milestone is completed or a decision changes. Keep implementation status evidence-based and preserve the local-first architecture and security boundaries in AGENTS.md.

## 2. Project identity and product vision

TIA is a Windows desktop personal AI assistant built with Tauri 2, React 19, TypeScript, Tailwind CSS 4, Vite, a local FastAPI backend, SQLite, and local Ollama inference. The current model default is qwen3:4b.

The long-term product aims to support English and Roman Urdu, text and voice conversations, local memory, optional web evidence, and approved assistant tasks. Voice input/output, memory extraction, wake word, and OS automation are future work; this document does not describe them as working features.

TIA should feel like a polished, calm desktop workspace. Chat remains the default home. Voice can later have a separate, focused mode without taking over the standard chat window.

## 3. Current frontend architecture

- frontend/src/main.tsx mounts the React application. frontend/src/App.tsx renders the current single page, pages/ChatPage.tsx.
- ChatPage composes components/layout/Sidebar, components/chat/ConversationArea, components/chat/ChatInput, and components/ui/SettingsModal. The page owns send/stop orchestration and the active settings-modal flag.
- hooks/useConversations.ts owns client-side conversation state and coordinates synchronization with the backend. hooks/useBackendHealth.ts polls local backend health. hooks/useAutoScroll.ts follows message growth.
- lib/api.ts contains the typed local API client, response validation, authenticated requests, conversation synchronization, and SSE parsing. The auth token is requested through the Tauri core bridge command get_api_token; the frontend does not embed a token.
- lib/storage.ts reads/writes a localStorage conversation cache and provides local data for backend synchronization/recovery. SQLite is the backend's persistent conversation store; localStorage is not the only storage path.
- types/chat.ts defines the current Message and Conversation types. lib/constants.ts, lib/time.ts, and lib/uid.ts provide small shared helpers.
- Styling is in src/index.css, with Tailwind 4 imported by CSS and semantic tokens mapped through @theme inline. There is no separate Tailwind configuration file in the frontend listing.
- Milestone 2 adds the non-persistent theme/accent helper in lib/theme.ts and shared Button, IconButton, Textarea, Card, Badge, and Toggle primitives under components/ui.
- The frontend package has a build script (tsc --noEmit followed by vite build) and no configured frontend unit-test script or test files were found.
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
- User message submission with Enter, newline with Shift+Enter, assistant response streaming, first-token loading state, animation-frame batching, stop/cancel using AbortController, and completion state.
- Assistant Markdown through react-markdown and remark-gfm, including lists, tables, code formatting, and safe external links opened with noopener noreferrer.
- Local backend health polling and a status label in the top bar.
- Settings UI for Ollama model selection and search/retrieval provider/status. The current settings UI is provider-focused, not a general appearance or voice settings center.
- Settings loading, model loading, provider status recheck, save/discard handling, dialog focus management, Escape handling, and tab focus wrapping.
- Orb currently renders a circular, bordered gradient with a static “T” mark. It is not an animated orb or state-aware core.
- AssistantLoadingSkeleton, conversation synchronization skeletons, inline error messages, empty-state copy, and a global prefers-reduced-motion CSS override.
- API URL validation restricts overrides to unauthenticated loopback HTTP origins. Tauri uses the core bridge for the private API token; the frontend makes authenticated requests to the local backend.

## 6. Existing features requiring improvement

**PARTIALLY IMPLEMENTED / IMPROVEMENT CANDIDATES:**

- The shell is functional but sparse: ChatPage renders the shell directly, sidebar width is fixed, and there is no collapse behavior or narrow-window adaptation beyond basic flex shrinking and the configured minimum window size.
- The top bar currently displays backend state and a static “Local · AI” badge. It has no active model identity/status presentation; avoid suggesting that static text is a live health check.
- Sidebar has no history search, grouping, rename/archive/delete actions, or keyboard navigation model. Destructive conversation actions do not yet exist in this UI.
- MessageBubble renders content and timestamps but has no copy, edit/resend, regenerate, retry, feedback, or per-message source actions.
- Search sources can appear as assistant Markdown content from the backend stream; the frontend does not have structured source cards/citations.
- ChatInput is a growing textarea with send/stop and a disabled microphone placeholder. It has no attachment behavior, voice capture, explicit character/length guidance, or comprehensive connection/error state.
- WelcomeMessage has a welcome heading and informational chips. The chips are static labels, not suggested-prompt buttons.
- WelcomeMessage currently says “Everything runs on your computer. No cloud. No telemetry.” That copy needs qualification when opt-in web search is enabled: local inference/storage and an externally sent search query are different data flows.
- SettingsModal is a single provider-focused dialog. It needs a future information architecture before adding appearance, voice, privacy, and about sections.
- A design-token and primitive foundation now exists. Gradually migrate repeated bespoke patterns as later UI work touches them; do not treat this as a full page redesign.
- useAutoScroll always jumps to the bottom on message-count changes. A later chat redesign should avoid pulling users away from older content when they scroll upward.

## 7. Missing features

**NOT IMPLEMENTED (do not imply otherwise):**

- Appearance controls, saved theme/accent preferences, and a complete theme selector. A non-persistent HEX validation/derivation/apply utility is implemented for future appearance UI.
- Animated/stateful TIA Core, listening/speaking/thinking/error visual states, audio visualization, and reduced-motion-specific core behavior.
- STT, TTS, microphone capture, voice mode, push-to-talk, wake word, interruption, and device selection.
- Searchable conversation history, message copy/edit/regenerate/retry actions, keyboard shortcut system, toast notifications, and structured source cards.
- Attachments, tool-call presentation, reminders, memory UI, or desktop automation controls.
- Dedicated frontend automated tests. The project currently checks TypeScript and builds the Vite bundle; manual desktop verification is separate.

These are roadmap items, not hidden capabilities.

## 8. Features that must be preserved

- The default screen remains a chat workspace, not full-screen assistant/voice mode.
- Preserve authenticated loopback API communication, runtime response validation, backend conversation sync, SQLite-backed conversation behavior, and the local cache/recovery path.
- Preserve SSE streaming, incremental content updates, explicit stop/cancellation behavior, loading state, error reporting, and conversation turn metadata.
- Preserve English and Roman Urdu input, Markdown rendering, safe link handling, and current model/provider settings behavior unless a separately approved backend task changes it.
- Preserve Tauri 2 as a real desktop shell, the fixed Vite/Tauri development URL relationship, minimal core:default capability, and the absence of direct OS/shell access in React.
- Preserve the dark navy and cyan/blue identity, local-first/private product stance, and truthful labeling of planned features.

## 9. Design principles

1. **Chat first:** keep the ordinary window focused on conversation and make secondary controls compact.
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
    components/core/                   planned TIACore, CoreVisual, CoreStatus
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

**CURRENT:** ChatPage lays out Sidebar beside main, renders a header, ConversationArea, ChatInput, and conditional SettingsModal.  
**PLANNED:** extract a small AppShell when the top bar/sidebar are redesigned. It should own desktop regions and layout state, while ChatPage owns the current conversation workflow. Avoid nested scroll containers and preserve conversation/composer resizing behavior.

## 17. Sidebar specification

**CURRENT:** components/layout/Sidebar.tsx renders the Orb mark, TIA name/tagline, New Chat, unfiltered conversation history with timestamps and active styling, and Settings/version copy. Width is fixed at w-64; no collapse or history search exists.

**PLANNED:** compact brand area; New Chat; optional search input; history list with clear selected/focus states; Settings anchored at bottom; collapse/expand control only if it remains discoverable and keyboard accessible. Add rename/archive/delete only with actual backend support and explicit confirmation for destructive actions. A future system-tray entry point is an OS integration concern and must remain in Tauri/backend boundaries, not React OS calls.

## 18. Top bar specification

**CURRENT:** ChatPage header shows the current conversation title, a polled backend health label, and static “Local · AI” text.  
**PLANNED:** keep title and one concise connection/model indicator. Show a model name only when loaded from actual settings/status data; distinguish unknown, checking, online, and unavailable. Add contextual controls only when implemented. Do not accumulate decorative badges.

## 19. Chat workspace specification

**CURRENT:** ConversationArea renders a synchronization skeleton, WelcomeMessage for empty conversations, or mapped MessageBubble entries. It hides empty unstarted assistant entries except the active waiting message and uses useAutoScroll.

**PLANNED:** retain empty/loading/error states, improve scroll anchoring for users reading older messages, provide an accessible message-list structure, and introduce structured SourceCard only if the API supplies source metadata. Keep source links safe and preserve markdown/code horizontal scrolling. Retry and regenerate controls need clear backend semantics first.

## 20. Message component specification

**CURRENT:** MessageBubble aligns user and assistant turns differently, uses Orb beside assistant messages, renders user text plainly, renders assistant Markdown with GFM, sanitizes links through defaultUrlTransform, and shows a time. It does not provide message actions.

**PLANNED:** keep a focused message body and place actions in a separate MessageActions component. Copy, edit/resend, regenerate, and retry should have explicit keyboard/focus behavior, success/error feedback, and backend semantics. For streamed messages, avoid moving actions or focus on every token. Treat retrieved content as untrusted and do not render raw HTML.

## 21. Composer specification

**CURRENT:** ChatInput has a textarea, Send, Stop generation while sending, Enter-to-send, Shift+Enter newline, and a disabled microphone with an honest tooltip. It clears after send and displays a generating status.

**PLANNED:** maintain a clear text-first composer. Add voice recording state only when capture works and privacy indicators identify active microphone use. Add attachment only with an implemented safe workflow. Show meaningful disabled/sending/error states; avoid decorative no-op controls. Document keyboard help in an accessible hint and ensure textarea resizing does not cover messages.

## 22. Welcome screen specification

**CURRENT:** WelcomeMessage shows a 72px Orb, heading, explanatory copy, static feature-status chips, and a local/privacy statement. The chips are not actionable prompts.

**PLANNED:** use a small, restrained TIA Core above a concise welcome heading and description. Add a short set of actual suggested prompts only when they can populate or send the composer accessibly. Keep the central area visually calm and allow the first conversation to start immediately.

## 23. TIA Core specification

**PLANNED:** replace the static letter mark gradually with a lightweight components/core/TIACore.tsx composed from CSS/SVG visuals and an explicit state prop. Keep a compact version for sidebar/message identity and a larger welcome/voice presentation. The Core is expressive feedback, not the sole carrier of status; pair state changes with readable text or accessible status semantics.

## 24. TIA Core states and animations

Future shared type: TIAState is the union idle | listening | thinking | speaking | error.

| State | Proposed visual behavior | Data/trigger status |
|---|---|---|
| idle | Slow, low-amplitude breathing and soft glow | Default presentation; no current shared state model |
| listening | Brighter accent and restrained expanding rings | Requires real microphone capture/state |
| thinking | Gentle rotation or slow flowing detail | Can eventually follow request lifecycle; not currently wired |
| speaking | Smooth pulse; later amplitude-reactive visualizer | Requires real TTS/audio amplitude |
| error | Stable warning treatment and clear text, no flashing | Requires explicit mapped error state |

Use CSS/SVG where possible, small transforms/opacity, no continuous expensive blur/particle simulation, and a reduced-motion alternative. Accent color must drive Core styling through semantic tokens. Do not make listening/speaking claims from chat request state alone.

## 25. Voice mode specification

**NOT IMPLEMENTED / PLANNED:** a separate screen or focused panel for a large Core, transcript, explicit listening/thinking/speaking state, microphone/device status, push-to-talk, stop-speaking/interruption, end session, and return to chat. It requires real STT/TTS/audio backend interfaces and permission-aware Tauri integration. Voice mode must never imply audio is active without a visible microphone indicator. Do not add frontend OS access or fake controls.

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
| 3. Application shell | Improve sidebar, top bar, window layout, and resizing/collapse behavior | ChatPage, Sidebar, new shell component only if useful; no new package expected | History, settings, health, chat and composer remain usable at minimum/current/large sizes; keyboard states pass | PLANNED |
| 4. TIA Core | Create lightweight orb, state contract, animations, compact/large variants, accent integration | New components/core; CSS/SVG; no animation package by default | All five visual states have accessible text semantics; reduced-motion works; no false voice state; profile on Windows WebView | PLANNED |
| 5. Chat workspace | Refine welcome, message list/actions, composer, source presentation, loading/error states | Existing ConversationArea, MessageBubble, ChatInput, WelcomeMessage; new focused components as justified | Streaming/cancel/persistence/Markdown/safe-link contracts preserved; source cards only use real API data; keyboard and error paths tested | PLANNED |
| 6. Appearance and settings | Add organized settings sections, theme/accent customizer, preview/persistence, motion/font preferences; voice settings UI only when backed | SettingsModal extraction, planned components/settings, authenticated settings API and storage decision | Presets/custom HEX validation, contrast, preview/cancel/reset/restart persistence verified; no nonfunctional voice controls | PLANNED |
| 7. Dedicated voice-mode frontend | Build separate voice layout, transcript, visualizer, controls, and state transitions | components/voice, Core; requires approved audio API and Tauri permissions | No microphone use without explicit visible activation; stop/interruption and permission failures tested with mocked audio contract | PLANNED |
| 8. Polish | Shortcuts, accessibility, responsive details, reduced motion, performance and frontend tests | Cross-cutting UI; testing dependencies only if justified | Keyboard/screen-reader/contrast/zoom tests; frontend test harness decided; long-history and stream performance checked | PLANNED |
| 9. STT/TTS integration | Connect actual local speech recognition, synthesis, devices, and conversational voice lifecycle | Backend/audio services, APIs, narrowly scoped Tauri access; no cloud/paid service | Real supported-device end-to-end tests; interruption, transcript, privacy, and failure states verified | PLANNED |
| 10. Wake word and assistant capabilities | Add wake word and future automation/reminder presentation only after audited backend tools exist | Backend/tool contracts and reviewed OS boundary; UI components only as needed | Explicit user approvals for risky actions; no bypass of account security; feature claims match tested integrations | PLANNED |

Testing baseline for later milestones: every UI change must pass npm.cmd run build. Add deterministic component/interaction tests when a test harness is selected; keep network, Ollama, audio devices, and OS automation mocked in unit tests. Verify key workflows in npm run tauri dev on Windows when shell changes. Run backend/API tests whenever an integration contract changes. Never report unrun checks as passed.

## 38. Testing strategy

There is no configured frontend test runner or frontend test file in the audited tree. For this milestone, `npm.cmd run build` ran strict TypeScript checking and the Vite production build successfully. No test dependency was added. Future tests should start with pure utilities and accessible component interactions, use mocked API/audio boundaries, and avoid live network or hardware dependencies. Decide whether to add a test framework in a milestone that needs it, with package rationale and lockfile review. For Tauri shell changes, verify in the actual desktop window; a browser-only Vite check is not equivalent.

## 39. Current decisions

- Keep Tauri 2 + React 19 + TypeScript + Tailwind 4 + Vite and the local FastAPI/SQLite/Ollama architecture.
- Keep chat as the default landing experience; voice mode is separate future work.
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

