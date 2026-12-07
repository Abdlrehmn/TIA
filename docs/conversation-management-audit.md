# TIA Conversation Management Architecture Audit

**Audit type:** Read-only; no application, database, dependency, configuration,
or behavior changes.  
**Date:** 2026-12-05.  
**Evidence:** Current source in `backend/app/`, `backend/tests/`, and
`frontend/src/`; project instructions and the current README/UI/architecture/
backend/project-status documentation. Documentation claims below are checked
against implementation where possible.

## 1. Executive Summary

TIA already stores conversations and messages in SQLite and has authenticated
endpoints for listing, loading, title updates, deletion, import, and appending
messages. The `conversations` row also already includes an `archived` flag.
Conversation turn provenance is stored separately in `conversation_turns`.

The frontend `useConversations` hook owns an in-memory array, persists a local
copy to `localStorage`, imports that copy to SQLite during startup, then fetches
the SQLite list and each conversation's detail. The backend is the durable
source after successful synchronization; localStorage is used for bootstrapping
and recovery. The frontend has no explicit API wrappers for the existing rename,
delete, or append endpoints. It creates and selects chats locally, while the
stream endpoint persists sent turns.

Reusable foundations include the archive column/filter, stable UUIDs, ordered
message sequence, cascade deletion, server activity ordering, title patch API,
atomic local import, and the sidebar selection/history presentation. Missing
product features include pinning, search, archive/restore actions, title editing
UI, date groups, pagination cursors, and a deletion confirmation flow.

The most significant architecture risks are the N+1 startup requests (one list
request plus up to 500 detail requests), localStorage's unchecked parsed shape,
and inconsistent persistence semantics for interrupted/error streams. Switching
conversations during a stream does not abort it; updates are keyed to the
originating conversation and therefore should not land in the newly selected
chat, but one global sending/cancellation state remains active.

## 2. Current Architecture

### Verified

- `backend/app/core/database.py` owns SQLite connections and sequential
  migrations. `DATABASE_VERSION` is 5. Each connection enables foreign keys,
  uses a 5-second busy timeout, commits on success, rolls back on exceptions,
  and closes in `finally`. Migrations run one at a time under
  `BEGIN IMMEDIATE` and update `PRAGMA user_version` transactionally.
- `backend/app/services/conversation_store.py` owns conversation/message SQL
  operations and translates SQLite/OS failures to `StorageError` while
  preserving not-found, conflict, and invalid-data errors.
- `backend/app/main.py` defines authenticated FastAPI endpoints and Pydantic
  request validation. Its middleware exempts only `/health`; conversation and
  chat APIs require the local bearer token and existing loopback/host/origin
  checks.
- `frontend/src/lib/api.ts` owns authenticated API requests and stream parsing.
  `frontend/src/hooks/useConversations.ts` owns client conversation state and
  synchronization. `ChatPage.tsx` coordinates selection and one active chat
  stream. Sidebar and message presentation are separate components.

### Missing or outside this audit

- Multi-user/account ownership is not modeled in the conversation schema; the
  app's current local-user database model is assumed.
- Packaged backend supervision/bootstrap is incomplete as stated in project
  docs. Production conversation API availability therefore depends on that
  separate packaging work.

## 3. Database Schema and Relationships

The relevant definitions are migration 1 and migration 2 in
`backend/app/core/database.py`.

### `conversations`

| Column | Definition/meaning |
|---|---|
| `id` | `TEXT PRIMARY KEY`; application-generated UUID string |
| `title` | `TEXT NOT NULL`; currently seeded from first user message or `New chat` |
| `created_at` | `INTEGER NOT NULL`; Unix milliseconds from frontend |
| `updated_at` | `INTEGER NOT NULL`; activity/order timestamp |
| `archived` | `INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))` |

Index: `conversations_updated_at` on `updated_at DESC`.

### `messages`

| Column | Definition/meaning |
|---|---|
| `id` | `TEXT PRIMARY KEY`; stable frontend-generated UUID |
| `conversation_id` | `TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE` |
| `role` | `TEXT NOT NULL CHECK` limited to `user` or `assistant` |
| `content` | `TEXT NOT NULL` |
| `created_at` | `INTEGER NOT NULL` |
| `sequence` | `INTEGER NOT NULL CHECK (sequence > 0)`; per-conversation order |

Constraints/indexes: unique `(conversation_id, sequence)` and
`messages_conversation_sequence` on the same columns. Deleting a conversation
cascades to its messages because foreign keys are enabled for application
connections.

### `conversation_turns`

Migration 2 adds turn provenance: `id` primary key; `conversation_id` foreign
key with cascade; unique `user_message_id` foreign key to messages with cascade;
unique nullable `assistant_message_id`; `used_web_search` and `completed`
boolean-like checked integers; `created_at`; and `completed_at`. A check
constraint requires completed turns to have an assistant ID and completion
timestamp. Indexes cover `(conversation_id, created_at)` and
`(completed, used_web_search)`.

### Lifecycle and existing metadata

- `ensure_conversation` inserts only if absent. `save_conversation` and import
  preserve stable IDs and reject conflicting message IDs/order.
- Streaming uses `begin_turn` to persist the user message and incomplete turn
  before generation. Successful completion persists the assistant message and
  marks the turn complete. Failed/cancelled generation can leave an incomplete
  turn without an assistant row.
- `append_message` allocates `MAX(sequence) + 1` and updates `updated_at` to at
  least the message timestamp. `list_conversations` sorts by
  `updated_at DESC, id` and defaults to excluding archived rows.
- Conversation title and archive metadata exist. Pin metadata does not.
- Timestamps exist, but no per-message indexes beyond conversation/sequence
  are present. No full-text index/search table exists.

### Reuse for planned features

- **Custom titles:** reuse `title` and `PATCH /api/v1/conversations/{id}`.
- **Archive/restore:** reuse `archived` and `include_archived`; an authenticated
  mutation endpoint/UI control is missing.
- **Search:** title filtering can be added without a schema change. Efficient
  message-content search over larger histories may justify SQLite FTS5 plus a
  synchronization strategy for imports, appends, updates, and deletes.
- **Pinning:** requires persisted state. A `pinned` integer column plus an
  ordering index is the smallest extension if conversation metadata remains in
  this table; a separate table is only justified if pin metadata grows.
- **Soft deletion:** not currently supported. `archived` is reversible and
  should not be overloaded as deletion if archived conversations must remain
  accessible. Permanent deletion already exists and cascades messages.

## 4. Existing Conversation APIs

All routes below are protected by the existing bearer-token middleware. The
middleware also applies loopback peer, host, and allowed-origin checks.
Validation is performed by FastAPI/Pydantic and service functions. Errors from
`_conversation_api_call` map not found to 404, conflicts to 409, invalid data
to 422, and storage failures to a generic 500 response.

| Method and route | Request/response | Behavior and limits |
|---|---|---|
| `PUT /api/v1/conversations/{conversation_id}` | `ConversationInput`; returns conversation with messages | Create/upsert. Path ID must match body ID. UUIDs, nonblank title (1–200 chars), timestamps, roles, message sizes (up to 1,000,000 chars each), and up to 5,000 messages are validated. |
| `GET /api/v1/conversations` | Query `include_archived=false`, `limit=200` (1–500); returns metadata list | Ordered by `updated_at DESC, id`; excludes archived by default. List omits message bodies. No cursor/offset. |
| `GET /api/v1/conversations/{conversation_id}` | UUID path; returns metadata plus ordered messages | Not found is 404. No per-conversation message pagination. |
| `PATCH /api/v1/conversations/{conversation_id}` | `{"title": string, "updatedAt": integer}`; returns full conversation | Renames and updates activity timestamp. Title must be nonblank, max 200 chars. No dedicated title-only optimistic concurrency/version field. |
| `DELETE /api/v1/conversations/{conversation_id}` | UUID path; 204 empty response | Permanently deletes the conversation; messages cascade. No soft delete or confirmation (confirmation belongs in UI). |
| `POST /api/v1/conversations/{conversation_id}/messages` | `ConversationMessageInput`; returns full conversation | Idempotent append using stable message ID. No message pagination. |
| `POST /api/v1/conversations/import` | `{"conversations": [...]}`; bounded to 500 conversations | Imports local browser data atomically and idempotently where IDs/content/order agree. Does not remove browser data. Each conversation accepts up to 5,000 messages. |
| `POST /api/v1/chat/stream` | `ConversationChatRequest`; SSE `start`, `delta`, `done`/`error` | Optional complete stable-ID metadata; when present, persists user turn before model generation and successful assistant completion. Existing auth and search/retrieval behavior apply. |

`ConversationInput`, `ConversationMessageInput`, `ConversationTitleInput`,
`ConversationImportInput`, and `ConversationChatRequest` are defined in
`backend/app/main.py`. Request models forbid extra fields for conversation
records/title/messages. UUID syntax and nonblank message/title validation are
performed at the API layer. Store methods validate UUIDs again.

### Capabilities already supported by the backend

- Create/import/list/get/switch by ID, title rename, permanent delete, append,
  include archived records in listing, and server-side most-recent activity
  ordering.
- Not supported as API capabilities: pin/unpin, archive/restore mutation,
  title/content search, cursor pagination, bulk operations, or per-message
  pagination.

## 5. Frontend Conversation Flow

### Load and select

1. `useConversations` initializes from `loadConversations()` in
   `frontend/src/lib/storage.ts`, using `tia.conversations.v1`.
2. Its mount effect calls `synchronizeConversations(local)` in
   `frontend/src/lib/api.ts`. Local data is imported first when nonempty; then
   the API requests `GET /api/v1/conversations?limit=500` and issues a detail
   GET for every returned ID using `Promise.all`.
3. On success, `mergePersistedWithLive` merges backend records with current
   React state so startup does not discard live local updates. The active ID is
   set to the first server-ordered record only if the user has not selected a
   chat already.
4. On failure, a contextual warning is logged and current local state remains.
   The selected ID is not automatically initialized from local storage on this
   failure path. The local history remains selectable if it has entries.
5. `selectChat(id)` synchronously sets `activeId`; `active` is derived by
   finding that ID in the local array. `ConversationArea` renders a loading
   skeleton only while synchronizing with no active conversation.

### Create, send, display, and persistence

- `newChat()` reuses the first empty conversation if any; otherwise it inserts
  a local `New chat` with a generated UUID and makes it active. A blank chat is
  saved to localStorage through the hook effect, but is not immediately written
  to SQLite.
- `sendMessage()` creates a user message, derives a title from its first
  meaningful text (whitespace collapsed and capped using `MAX_TITLE_LENGTH`),
  and makes the conversation active. `ChatPage.handleSend` creates the local
  empty assistant placeholder, then `streamChatMessage` sends stable
  conversation/message IDs and timestamps to the authenticated stream route.
- The backend saves user/assistant messages and turn provenance. The frontend
  batches stream deltas with `requestAnimationFrame`, updates its original
  conversation by ID, and serializes state to localStorage after React state
  updates. Sidebar order/title/time are from the current conversations array;
  `Sidebar.tsx` displays `createdAt`, not the backend's `updatedAt`.
- `ConversationArea.tsx` renders welcome, loading, message skeleton, or keyed
  `MessageBubble` records. Markdown/code copy/source rendering is in
  `MessageBubble.tsx` and remains independent of conversation management.

### State/types and synchronization limitations

- `frontend/src/types/chat.ts` defines `Conversation { id, title, createdAt,
  messages }` and `Message { id, role, content, createdAt, completed? }`.
  Backend detail records also include `updatedAt` and `archived`, but these are
  not represented in the frontend type. Runtime `isConversation` validates
  id/title/createdAt/messages but not updatedAt/archive metadata or message
  timestamps' finiteness/sequence.
- `localStorage` JSON parsing checks only that the top level is an array, then
  asserts `Conversation[]`. Malformed entries can reach rendering/import.
- The list/detail fan-out can create up to 501 startup requests and an
  all-or-nothing `Promise.all` means one invalid/missing record fails the whole
  backend synchronization; the hook then keeps the local cache.
- No frontend wrappers currently call the existing PATCH, DELETE, or
  per-message POST endpoints; those can be added to `lib/api.ts`.

## 6. Conversation Lifecycle

| Scenario | Verified current behavior | Potential issue to account for |
|---|---|---|
| First open, no data | Starts with empty local state, performs list sync, shows welcome if no active conversation. | None beyond startup request behavior. |
| First open with local data | Imports local data, fetches server list/details, then selects newest returned conversation unless user selected during sync. | Import failure keeps local data; corrupted local records can make the batch fail. |
| Start new conversation | Creates/reuses an empty local chat and selects it; saves to localStorage via effect. | Blank records are not immediately in SQLite until a send/stream request establishes them. |
| First message | Appends user message locally and derives title from text. Stream request carries IDs, timestamps, and title; backend begins durable turn before generation. | Backend failure leaves local edits; later sync/import reconciles by stable ID and conflict rules. |
| Multiple messages | Appends to local state in order; backend allocates unique increasing `sequence`, loads recent history for model context, and persists successful turns. | Full detail response and local cache grow with history; no message paging. |
| Switch to older chat | Sidebar changes `activeId`; active conversation derives from local list. | The entire history must already be loaded in memory. |
| Switch while streaming | Does not abort stream. Delta handlers retain the original conversation/message IDs, so updates target the originating chat. | Global `isSending` disables the composer and global Stop button still cancels the original request. Waiting-skeleton ID is cleared by selection, so a no-delta pending placeholder may not show its skeleton in that chat until stream content arrives. |
| New chat while streaming | New chat can be selected; stream keeps writing into the old conversation. | Sending to the new chat remains blocked by the one global `requestInProgress`; “new chat” does not cancel existing generation. |
| Backend unavailable | Startup sync logs a warning and preserves local list; chat errors become an assistant-visible error message. | After sync failure, `activeId` remains null unless a local history item is selected or New Chat is used. A created blank chat is local-only until send. |
| Close/reopen | State is loaded from localStorage, then imported/reconciled with SQLite. SQLite list order is most recent activity. | Local active selection is not persisted; startup selects newest server conversation rather than last-opened one. Stream state is not restored as active generation. |
| Empty conversation | Stored as conversation with zero messages; newChat reuses one empty local record. List route can return it. | Multiple empty records from old data can persist; reuse picks first array entry only. |
| Missing/invalid title | DB `title` is NOT NULL; API requires a nonblank 1–200-character title. Frontend import takes current title as-is; `isConversation` checks only string type. | Invalid local titles fail import validation; blank server-side data passes the frontend's string check and may appear blank. No fallback/repair title is applied during load. |
| Stream error/cancel | Backend persists user/incomplete turn before generation; only successful completion persists assistant and marks turn complete. Frontend removes an empty cancelled placeholder, preserves partial output as completed locally, or appends an error message locally. | Partial/error assistant text may exist only in localStorage while the backend has an incomplete turn. A later import can add it as an ordinary message without completing the associated turn provenance. |

## 7. Existing Reusable Components

- `conversation_store.py`: stable-ID CRUD, import, ordered retrieval, atomic
  turn persistence, archive-aware list filtering, and title update.
- `ConversationTitleInput` and `PATCH` route: rename validation/backend
  operation already exist.
- `DELETE` route plus FK cascade: permanent deletion already exists.
- `conversations.archived`, `list_conversations(include_archived=True)`: data
  and read-filter foundation for archive UI; no mutation API yet.
- `conversations.updated_at` and index: recency sorting foundation. Frontend
  should expose `updatedAt` in its type and use it for history sorting/date
  grouping.
- `useConversations`: centralized state transitions, generated titles,
  selection, pending-reply handling, local/server merge.
- `Sidebar`: accessible selectable history items, active styling, collapsed
  labels, loading and empty states; can host future grouped/pinned/archive
  views without changing chat rendering.
- `synchronizeConversations`: local import and server read boundary; can be
  replaced/extended with a batched list response to avoid detail fan-out.
- `ConversationArea`/`MessageBubble`: keyed message presentation is reusable;
  search results can navigate to a conversation and optionally a message
  without redesigning message rendering.

## 8. Missing Capabilities

- Date-grouped history (current Sidebar uses flat array order and displays
  conversation creation time).
- Pinned state, pinned ordering, pin actions, and persistence.
- Conversation title search and message-content search.
- Archive/restore mutation API and frontend access to archived conversations.
- Rename control despite backend PATCH support.
- Delete control and explicit confirmation despite backend DELETE support.
- Cursor/offset pagination and message pagination.
- Last-opened conversation persistence.
- Complete runtime validation/migration of localStorage shape.
- Structured synchronization state for partial success, retry, and per-record
  errors; current detail fetch uses all-or-nothing `Promise.all`.

## 9. Risks and Edge Cases

1. **Startup fan-out:** up to 500 list rows trigger 500 detail requests. Prefer
   a list/detail contract that returns the summary fields needed by history and
   fetches messages on demand, or one bounded batch endpoint. Maintain auth and
   response validation.
2. **Unbounded message payloads at read time:** request validators permit 5,000
   messages per import/conversation and 1 MB content per message; detail
   retrieval returns every message. Add paging/limits only with a migration or
   compatibility plan for long chats.
3. **Local data trust:** parsed localStorage is only array-checked. Validate
   records before importing/rendering; quarantine bad records rather than
   silently discarding user history.
4. **Stale/conflicting client snapshots:** import rejects stable IDs with
   different content/order. Future rename/delete/archive changes need explicit
   server authority and conflict policy, instead of re-importing stale local
   titles over newer settings.
5. **Streaming consistency:** partial/error/cancel paths differ between local
   and backend persisted state and can leave incomplete `conversation_turns`.
   Keep turn provenance coherent if adding retry/resume or deletion while
   generation is active.
6. **Concurrent lifecycle operations:** no backend conversation version or
   optimistic concurrency field exists. Repeated title updates/imports from
   multiple app instances can race. Existing imports serialize writes and
   reject conflicts, but PATCH is last-write-wins.
7. **Delete during stream:** no UI currently exposes deletion. If added, abort
   a stream for that conversation and define server behavior for in-flight turn
   operations before deleting; otherwise later persistence can return 404 or
   leave confusing local state.
8. **Search correctness/privacy:** local-only search can scan SQLite. If message
   results include snippets, treat stored web evidence/source URLs as ordinary
   conversation text and preserve the current untrusted-evidence protections
   in any later model context use. Do not send history to a remote service.
9. **Archival semantics:** existing list excludes archived by default, but no
   route currently changes the bit. A new endpoint must validate booleans and
   define whether archive affects active-chat display, search, pins, and import.
10. **Timestamp behavior:** timestamps are integer milliseconds from clients;
    `updated_at` is monotonic on append but title PATCH accepts caller-provided
    `updatedAt` directly. Grouping should use a consistent server timestamp
    policy and timezone interpretation.

## 10. Recommended Database Changes

Recommendations only; nothing was applied.

- **Custom titles:** none. Reuse `title`.
- **Archive:** none for storage. Reuse `archived`; add an authenticated update
  operation. Consider a `CHECK (archived IN (0,1))` already enforced on the
  column.
- **Pin:** add `pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0,1))` to
  `conversations`, then an index supporting pinned-first and activity ordering.
  Migration must default all existing rows to unpinned.
- **Title search:** no schema change initially; parameterized SQL filter plus
  limit. Evaluate query plan and case/Unicode expectations before indexing.
- **Message search:** for small histories, parameterized `LIKE` can be the
  first compatible implementation. For scalable full-text search, add an FTS5
  virtual table with insert/update/delete maintenance and a backfill migration;
  verify FTS5 availability in the bundled SQLite runtime and keep message IDs
  stable. Do not add a separate search provider.
- **Soft deletion:** avoid for initial version. Permanent delete already
  cascades. If undo/trash is a requirement, use a dedicated `deleted_at`
  field and retention/restore policy rather than reusing `archived`.
- **Concurrency:** optional `revision`/`updated_at` compare-and-set is a later
  hardening step if multi-instance editing becomes a supported use case.

## 11. Recommended API Changes

Small compatible additions:

1. Add authenticated `PATCH /api/v1/conversations/{id}/archive` or a validated
   metadata PATCH accepting an explicit `archived` boolean. Keep current title
   PATCH compatible; do not ambiguously overload its payload.
2. Add `PATCH /api/v1/conversations/{id}/pin` after the migration, or use the
   explicit metadata PATCH. Return canonical conversation summary.
3. Extend `GET /api/v1/conversations` with optional `q`, `limit`, and cursor or
   offset. Preserve current defaults and exclude archived unless explicitly
   requested. For content search, return conversation ID plus matching message
   IDs/snippets and avoid returning every message body.
4. Avoid N+1 details: either have list return a bounded preview/last message and
   fetch selected chat details on demand, or add a bounded batch endpoint.
   Preserve the current detail route for compatibility.
5. Keep `DELETE /api/v1/conversations/{id}` response semantics; implement user
   confirmation in UI and abort in-flight generation before calling it.
6. Add strict request/response models, bounded query and result sizes, UUID
   validation, and existing bearer middleware coverage/tests to every route.

## 12. Recommended Frontend Changes

- Extend `Conversation` in `frontend/src/types/chat.ts` with canonical
  `updatedAt` and `archived`, and `pinned` when migration/API exist. Validate
  these fields at the API boundary.
- Add focused functions to `frontend/src/lib/api.ts` for rename, archive,
  restore, pin, delete, and search. Keep authentication/error handling
  centralized there.
- Refactor `useConversations.ts` to distinguish summaries from loaded message
  histories; load message detail on selection, cancel/ignore stale detail
  responses using a request generation or AbortController, and preserve the
  active selection through refresh.
- Implement history groups and pinned-first/most-recent ordering in
  `Sidebar.tsx` using canonical `updatedAt`; keep accessible labels in collapsed
  mode. Add archive/search states without changing message design.
- Add a rename interaction and deletion confirmation using existing shared UI
  primitives. Keep destructive server action behind explicit confirmation.
- Coordinate active deletion with `ChatPage.tsx` stream cancellation and
  fallback selection. Keep streamed updates keyed by conversation/message IDs.
- Replace unchecked localStorage type assertion with a versioned validator and
  recovery path. Preserve import/export compatibility for `tia.conversations.v1`
  until migration coverage is proven.
- Search result selection should activate the matching conversation and, if
  supported, scroll/focus the matching message through `ConversationArea` and
  `useAutoScroll` without moving keyboard focus unexpectedly.

## 13. Proposed Implementation Sequence

1. Define data contracts for conversation summaries, detail, archive/pin state,
   search results, and pagination. Add regression tests before schema work.
2. Add migration for pin state only if pinning is in the first implementation
   slice. Archive uses the existing column. Do not combine unrelated settings
   or modify turn provenance.
3. Add backend store methods and authenticated APIs for archive/pin/search with
   strict bounds; retain existing routes and response semantics.
4. Reduce initial synchronization to bounded summary loading, load detail on
   selection, and validate/migrate local cache without losing recoverable data.
5. Add UI in slices: date grouping and active ordering; rename; archive/restore;
   pin; search; confirmed deletion. Keep each action's optimistic/rollback
   behavior explicit.
6. Add lifecycle tests for fast selection, refresh races, delete/archive during
   streaming, backend unavailable/recovery, malformed local data, and restart
   persistence. Preserve streaming cancellation, auth, markdown/source display,
   DDGS-only discovery, retrieval roles, and provenance.

## 14. Files Likely to Change

### Likely for initial backend/API work

- `backend/app/core/database.py` — pin migration only if pinning is implemented.
- `backend/app/services/conversation_store.py` — archive/pin/search query and
  summary/detail persistence operations.
- `backend/app/main.py` — request/response models and authenticated routes.
- `backend/tests/test_migrations.py`, `test_conversations.py`,
  `test_api_auth.py` — migration, CRUD, validation, auth, and cascade behavior.

### Likely for frontend work

- `frontend/src/types/chat.ts` — summary/detail and management metadata types.
- `frontend/src/lib/api.ts` — typed API operations and validation.
- `frontend/src/lib/storage.ts` — local cache validation/versioning.
- `frontend/src/hooks/useConversations.ts` — summary/detail state, actions,
  selection races, persistence reconciliation.
- `frontend/src/components/layout/Sidebar.tsx` — groups, search/pinned/archive
  views, rename/delete actions.
- `frontend/src/pages/ChatPage.tsx` — active selection, modal/actions, stream
  cancellation coordination.
- `frontend/src/components/chat/ConversationArea.tsx` and
  `frontend/src/hooks/useAutoScroll.ts` — on-demand detail/loading and search
  result navigation if needed.
- `frontend/src/components/ui/SettingsModal.tsx` only if shared modal patterns
  or controls are explicitly reused; conversation settings do not belong there
  by default.

### Likely tests and docs

- Add focused backend and frontend tests using the repository's chosen test
  setup; frontend currently has no configured test script in `package.json`.
- Update `README.md`, `docs/PROJECT_STATUS.md`, `docs/architecture.md`, and
  `ui.md` only as implementation status/contracts change.

## 15. Backward Compatibility and Regression Risks

- Keep current conversation/message UUIDs and sequence order. Existing SQLite
  rows must remain readable; migrations must be additive and transactional.
- Existing conversation routes and field names (`createdAt`, `updatedAt`) are
  already consumed by code; preserve them or introduce additive response fields.
- Preserve `GET /api/v1/conversations` default limit/archive behavior unless a
  coordinated frontend/API change is made.
- Existing `localStorage` key is `tia.conversations.v1`; do not clear it. Add
  explicit parsing/version conversion and retain recoverable records if invalid
  items are encountered.
- Permanent delete must continue cascading related messages and turn rows; do
  not broaden deletion to unrelated memory/provider settings. `memory_records`
  reference conversations with `ON DELETE SET NULL`, so related memory rows are
  retained with a null source conversation.
- Keep conversation endpoints behind bearer auth, loopback/host/origin checks,
  and bounded Pydantic validation.
- Keep chat stream request IDs, cancellation behavior, `conversation_turns`
  provenance, local Ollama integration, DDGS-only search discovery, Scrapling
  primary retrieval, Playwright fallback retrieval, untrusted evidence
  handling, Markdown rendering, code copy, and source links intact.
- New search must be local SQLite search; no Bing or additional provider,
  LangChain, cloud API, voice feature, or Tauri capability is needed.
- Verify restart persistence and server/local conflict behavior before making
  SQLite authoritative for new management metadata.

---

This document records recommendations, not an implementation plan approved for
execution. No application code was changed during this audit.
