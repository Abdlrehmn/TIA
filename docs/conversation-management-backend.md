# Conversation Management Backend — Step 2

**Status:** Implemented and verified in the backend.  
**Scope:** Backend-only. No frontend, chat generation, search-provider,
retrieval, authentication model, or Tauri changes were made.

## Changes

### Lightweight conversation summaries

`GET /api/v1/conversations` retains its existing response shape and query
parameters, with additive `pinned` and `messageCount` fields. Each record
contains `id`, `title`, `createdAt`, `updatedAt`, `archived`, `pinned`, and
`messageCount`; it does not contain message bodies. One `LEFT JOIN`/aggregate
query supplies the list rather than a query per conversation. Ordering is
pinned first, then `updated_at DESC`, then `id` for deterministic ties.

The existing frontend still requests each detail record after listing. This
backend step provides all the summary data it needs to stop doing that, but
the startup request-count reduction is not realized until a later frontend
change consumes list summaries and loads message detail on selection. The
frontend was intentionally left untouched per this step's boundary.

### Pinning

SQLite migration 6 adds:

```sql
pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1))
```

It also adds `conversations_pinned_activity` on
`(pinned DESC, updated_at DESC, id)`. The migration is additive; existing
conversation and message rows remain intact and default to unpinned.

- `PUT /api/v1/conversations/{conversation_id}/pin`
- Body: `{"pinned": true}` or `{"pinned": false}`
- Returns the canonical lightweight summary including message count.

Repeated same-state requests are idempotent. Missing IDs return the existing
404 error convention. Pinning does not change activity timestamps.

### Archive and restore

The existing `archived` column is reused; no second archive store was added.

- `PUT /api/v1/conversations/{conversation_id}/archive` archives.
- `DELETE /api/v1/conversations/{conversation_id}/archive` restores.
- Both return the canonical summary. Repeating either operation is safe.
- Archiving changes only the flag and preserves messages and activity time.
- Normal list results exclude archived conversations. The existing
  `include_archived=true` returns both states; new `archived_only=true` returns
  only archived records.
- `GET /api/v1/conversations/{conversation_id}` remains able to retrieve an
  archived conversation by ID.

### Search

`GET /api/v1/conversations/search?q=...&include_archived=false&limit=50&offset=0`
searches conversation titles and message content in SQLite. It returns a
bounded object:

```json
{
  "items": [
    {
      "id": "...",
      "title": "...",
      "createdAt": 0,
      "updatedAt": 0,
      "archived": false,
      "pinned": false,
      "messageCount": 2
    }
  ],
  "limit": 50,
  "offset": 0,
  "hasMore": false
}
```

It returns matching conversations only, not matching message bodies. Empty or
whitespace-only queries return an empty page. Limit is 1–100; offset is
0–100,000; query length is capped at 200. SQLite `LIKE` patterns escape
backslash, `%`, and `_`, and values are passed as SQL parameters. Search ranks
exact/prefix/other title matches before content-only matches, then pinned and
recent activity. Archived conversations are excluded unless
`include_archived=true`. No FTS table or dependency was added; this simple
substring search may need FTS5 if local history grows enough to make scans slow.
SQLite's built-in `LIKE` case-insensitivity is ASCII-oriented; full Unicode
case-folding is not promised.

## Authentication and scope

All new routes use the existing middleware: per-launch bearer token, loopback
peer, allowed host, and allowed origin checks. Store methods validate UUIDs and
verify that the requested conversation exists before changing pin/archive
state.

The current application has one local SQLite database and no account/user ID
or per-conversation owner column. Therefore the implementation preserves the
existing single-local-user authorization scope; it does not claim independent
multi-user ownership isolation. A future multi-user design must add an explicit
ownership model before exposing shared conversations.

## Compatibility and frontend integration

- Existing create/list/detail/rename/delete/append/import and chat-stream
  contracts remain in place. List fields are additive; existing default
  archive filtering remains unchanged.
- Permanent deletion still uses the established foreign-key cascade for
  messages and turn rows. No deletion or rewrite of existing user data occurs
  in migration 6.
- The frontend now uses summary rows for startup, imports the existing
  localStorage cache before listing, and fetches full messages only when a
  conversation is selected. Loaded detail is cached, and duplicate in-flight
  detail requests for an ID are shared.
- The sidebar consumes the pin/archive/search/rename/delete APIs. It groups
  unpinned recent rows by local calendar date and shows pinned and archived
  sections separately. Permanent deletion requires confirmation.
- Search pages use the backend title/content search endpoint with debouncing
  and stale-request cancellation. The backend supports excluding archived
  records or including both active and archived records, but has no
  archived-only search parameter. The archived UI filters those mixed pages
  client-side and offers pagination; this can require additional pages to find
  archived matches.
- A stream remains bound to its original conversation while navigating. One
  global generation is still serialized; archiving or deleting the stream's
  conversation cancels and settles that request before the lifecycle action.
- Frontend verification for this integration is `npm.cmd run build`; there is
  no configured frontend test runner. Windows WebView interaction and visual
  review remain outstanding, so the frontend milestone is documented as
  partially implemented pending runtime verification.

## Verification

- Complete backend unittest suite: **107 tests passed**.
- Python syntax compilation (`compileall -q app tests`): passed.
- `git diff --check`: passed; Git reported existing LF-to-CRLF working-copy
  notices.
- No Ruff module or backend lint/type-check configuration was available.
- Tests use temporary SQLite databases; no application conversation database
  was migrated or modified during verification.
