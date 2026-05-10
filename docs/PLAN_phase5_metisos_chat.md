# Plan: Phase 5 — MetisOS Chat in the Dashboard

**Date:** 2026-05-10
**Author:** claude (drafting; one open decision flagged)
**Status:** Pre-implementation
**Supersedes:** §Phase 5 in `docs/PLAN_dashboard_integration.md` (deferred design call resolved here)

---

## What this phase covers

Port the MetisOS chat assistant from the legacy `proto/src/ui.ts` chat panel into the new Next.js dashboard, swap the model from Groq Llama 3.3 to **Anthropic Claude Haiku 4.5**, and add per-user chat-history persistence in Firestore. All writes the assistant performs continue to flow through the existing `/chat` endpoint as the `metisos` actor.

---

## Decisions

| # | Decision |
|---|---|
| 1 | **Layout:** right-rail panel toggleable from the header (icon button). Starts hidden; user clicks to open. Uses ~340px width. Persists open/closed state to localStorage per-org. Slack/Linear/Cursor pattern — fits the "while I'm looking at the vault" workflow better than a modal or a full page. |
| 2 | **Model:** Claude Haiku 4.5 (`claude-haiku-4-5`) via `@anthropic-ai/sdk`. Replaces Groq `llama-3.3-70b-versatile`. **Why:** Haiku 4.5 is fast (matches Groq latency), cheaper than Sonnet, and supports prompt caching, tool use, and structured outputs. The workspace context block is identical across turns within a session — caching it cuts cost ~10× after the first turn. |
| 3 | **Prompt caching:** apply `cache_control: {type: "ephemeral"}` to the system prompt block (which contains `=== EDGES ===` + `=== ARTIFACTS ===` + the static instructions). 5-minute TTL is fine — typical chat sessions are bursty. |
| 4 | **Persistence:** Firestore collection `chat_messages`, doc id = `{userId}__{workspaceId}` (matches agentpattern's per-workspace shape). Schema: `{ messages: [{role, content, ts, writes?, error?}], updated_at }`. Capped at 200 messages per doc; older entries trimmed on append. |
| 5 | **Streaming:** non-streaming for v1 — daemon's `/chat` runs a multi-iteration tool loop (up to 5 iters), and only the final response goes to the client. Streaming individual tool iterations is a future optimization; a 3–8s spinner is acceptable for v1. |
| 6 | **Citations as deep links:** when the assistant references a `ctx://` URI in its reply, render it as a clickable button that opens the artifact in the existing DetailPanel. Tool-call writes are surfaced as a green "wrote ctx://..." chip below the message. |
| 7 | **Demo-org behavior:** chat is **read-only** in demo orgs — input is disabled with a "create your own org to chat" tooltip. The daemon middleware would already 403 a write attempt; this is the UI shape of that. |
| 8 | **Where the panel lives in the tree:** mounted in `app/(app)/orgs/[orgId]/layout.tsx` next to `<Header>` / `<Sidebar>`. State lives in a small `ChatContext` consumed by both the toggle button (in Header) and the panel. |

### Open decision

**Q1.** Should chat *deep-link to a single artifact* (open the conversation pre-seeded with "tell me about ctx://...") from the DetailPanel? Recommendation: **defer to Phase 5b** — adds a small affordance but isn't load-bearing for v1.

---

## Architecture

### Daemon-side changes (`proto/src/routes/chat.ts`)

Replace the Groq HTTP call with the Anthropic SDK. The handler shape stays the same (POST `/chat` with `{ messages: [{role, content}] }`, returns `{ reply, writes, ... }`); only the body of the loop changes.

**Why a manual loop, not the SDK's tool runner:** our tool implementations talk to SQLite + the blobstore + the event bus, not abstract functions. The custom-tool path is more natural — the SDK runner would need wrappers around `execCreateArtifact` / `execAddEdge`. Keeps the existing `writesPerformed` audit trail.

**Prompt caching placement:**

```
system: [
  { type: "text", text: STATIC_PREAMBLE },
  { type: "text",
    text: `=== EDGES ===\n${edgesText}\n\n=== ARTIFACTS ===\n${artifactsText}`,
    cache_control: { type: "ephemeral" } },
]
```

Render order is `tools` → `system` → `messages`. Tools are deterministic (we sort the array). System content is the cache key. Messages (the user's turns) are after the breakpoint and don't invalidate.

**Per `shared/prompt-caching.md`:** Min cacheable prefix on Haiku 4.5 is 4,096 tokens. Workspace context with even a small org clears that easily. We measure `cache_read_input_tokens` in the response and surface it in the `/chat` response (handy for cost dashboarding).

**Env:** `ANTHROPIC_API_KEY` (replaces `GROQ_API_KEY`). Backwards-compat: if both are set, prefer Anthropic.

### Frontend changes (`proto/web/`)

Files to add:

```
contexts/ChatContext.tsx            # mount state, history, send, persist to Firestore
components/dashboard/ChatPanel.tsx  # right-rail panel UI
components/dashboard/ChatMessage.tsx
components/dashboard/ChatToggle.tsx # icon button in Header
app/api/chat/history/route.ts       # Firestore-direct GET + PUT (server-side admin)
lib/citation.ts                     # parses ctx:// URIs out of message text
```

Files to edit:

- `app/(app)/orgs/[orgId]/layout.tsx` — add `<ChatProvider>` + render `<ChatPanel>` to the right of `<Sidebar>`
- `components/dashboard/Header.tsx` — add `<ChatToggle>`
- `components/dashboard/DetailPanel.tsx` — narrow when chat is open (so both can coexist)

### Wire shape

```
Browser ──Bearer──▶ /api/cv/chat (proxy) ──Bearer + X-Org-Id──▶ daemon /chat
                                                                    │
                                                                    ▼
                                                        Anthropic Claude Haiku 4.5
                                                          (multi-iteration tool loop;
                                                           cache_control on context)
```

Chat history persists separately via `/api/chat/history` (Firestore) — doesn't go through the daemon.

---

## Out of scope (for Phase 5)

- Streaming individual tool iterations to the UI
- Voice input / file attachments
- Search across past chat threads (single thread per workspace per user for v1)
- Pinning chat messages as artifacts
- Sharing a thread with a coworker

---

## Risks

1. **Anthropic SDK import in TypeScript daemon.** Adding `@anthropic-ai/sdk` to `proto/package.json` is the only new daemon dep. Low risk — same shape as `firebase-admin` (already vendored).
2. **Prompt-caching invalidator regression.** The system prompt mixes a stable preamble with a *changing* artifacts/edges block. Caching only kicks in when the artifacts/edges block is byte-identical across turns. Within a single bursty chat (no writes mid-conversation), this works as expected. After a write, the block changes — that's correct behavior, not a bug. Will verify via `cache_read_input_tokens` in dev.
3. **Tool-call schema differences.** Anthropic's tool-use format differs slightly from OpenAI's (no `function:` wrapper). The schema-conversion is mechanical but the field names need care — already laid out in the SDK docs.
4. **Firestore `chat_messages` collection.** Must coexist with whatever agentpattern uses there. Doc id `{userId}__{workspaceId}` with `__` separator avoids collisions.

---

## Success criteria

- Open a workspace → click chat icon in header → panel slides in
- Ask "what artifacts are tagged with engineering?" → Haiku replies citing real URIs
- Ask "draft a brief connecting Q3 outage to Q4 customer asks and link sources" → assistant calls `create_artifact` + `add_edge` → new artifact appears in the graph + files view, signed by `metisos`, within 1s
- Refresh page → chat history persists
- `cache_read_input_tokens` > 0 on the second turn in the same session
- Demo org: chat input is disabled with tooltip
