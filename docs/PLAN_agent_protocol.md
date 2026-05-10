# Plan: Agent Protocol — the Library Substrate

**Date:** 2026-05-10
**Author:** claude (drafting; needs sign-off)
**Status:** Pre-implementation
**Supersedes:** previous flat-catalog draft (replaced by the three-level hierarchical design below)

---

## What this is

A first-class HTTP protocol the daemon exposes for **any agent** to connect to a Context Vault workspace and navigate it the way a researcher uses a library: catalog → search → shelf → book. Not bespoke to MetisOS. Not specific to chat.

Agents that consume this protocol today:
- **MetisOS** — the conversational chat assistant in the dashboard
- (Future) **compliance-scan-bot** — already exists in the prototype, currently hand-wired
- (Future) **drafter** — propose first-cut edits/summaries/briefs from existing context
- (Future) **partner agents** — third-party agents an enterprise hooks into their vault via OAuth/Vault credential

All of them want the same primitives. We give them once, every agent gets them.

---

## The library framing

A library has thousands of books. You don't memorize every book to be useful. You know:

1. The library has a **card catalog** at every level — workspace lists its sections, sections list their shelves, shelves list their books
2. There's a **search index** — find the right shelf for the question you have
3. You can **walk the stacks** — follow citations and related works
4. You **read the book** when you need its actual content

The Context Vault is the library. Agents are researchers walking in. **No agent ever loads the library.** They navigate down through nested indexes — workspace → department → folder → doc — fetching only the level they're working at, reading only the books they actually need.

---

## The hierarchy: three nested mappings

```
Workspace                          (catalog: list of departments)
  └─ Department                    (catalog: list of folders + direct-attached docs)
       └─ Folder                   (catalog: list of subfolders + docs)
            └─ Doc                 (open the artifact for full content)
```

Every level has a small **mapping** of what's at the next level down, plus its own metadata. An agent fetches the level it cares about; it does not fetch the whole tree.

**Sizing at scale:**

| Workspace size | Workspace catalog | Each dept catalog | Each folder catalog |
|---|---|---|---|
| 100 artifacts | ~500 B | ~3 KB | ~5 KB |
| 1,000 artifacts | ~1 KB | ~5 KB | ~10 KB |
| 10,000 artifacts | ~2 KB | ~10 KB | ~30 KB |

Even at 10K artifacts, the workspace+dept catalogs together are ~50KB and fit comfortably in a cached system prompt. Folder catalogs and individual doc reads happen on demand via tool calls.

---

## The six endpoints

All require `Authorization: Bearer <id_token>` and either `?org_id=` or `X-Org-Id`. All scope to the actor's permissions: an agent only sees what it has `read` on.

### 1. `GET /catalog` — workspace level

Workspace metadata + index of departments.

**Response:**

```typescript
interface WorkspaceCatalog {
  org_id: string;
  generated_at: string;
  workspace: {
    name: string;
    description?: string;
    aboutMission?: string;
    voiceConventions?: string;
    glossary?: string;
    extraMarkdown?: string;
  };
  artifact_count: number;          // total visible to this actor
  edge_count: number;
  departments: Array<{
    name: string;                  // "engineering"
    description?: string;          // from folder_metadata where folder_path = "engineering"
    artifact_count: number;
    folder_count: number;          // direct subfolders of this dept
  }>;
}
```

Size: ~1 KB at any scale. Cached in the chat system prompt. Almost never invalidates (only when depts are added/removed or workspace metadata changes).

### 2. `GET /catalog/dept/{dept}` — department level

Department metadata + index of folders and direct-attached docs at this dept's root.

**Response:**

```typescript
interface DepartmentCatalog {
  org_id: string;
  dept: string;
  generated_at: string;
  metadata: {
    description?: string;
    owner_actor?: string;
    artifact_count: number;
    folder_count: number;
  };
  folders: Array<{
    path: string;                  // "engineering/auth-design" — full path from workspace root
    name: string;                  // "auth-design" — the leaf segment, for display
    description?: string;
    artifact_count: number;
    subfolder_count: number;
  }>;
  // Docs that live directly at the dept's root (no folder)
  artifacts: ArtifactCard[];
}
```

Size: ~5–10 KB. Cached in the chat system prompt for all depts. Invalidates when artifacts/folders/edges in this dept change.

### 3. `GET /catalog/folder/{path}` — folder level

Folder metadata + index of subfolders and docs in this folder. Docs carry the upload-derived metadata that lets the agent decide whether to read further.

**Response:**

```typescript
interface FolderCatalog {
  org_id: string;
  folder_path: string;             // "engineering/auth-design"
  generated_at: string;
  metadata: {
    description?: string;
    owner_actor?: string;
    artifact_count: number;        // total at-or-below this folder
    direct_artifact_count: number; // direct children only
  };
  subfolders: Array<{
    path: string;
    name: string;
    description?: string;
    artifact_count: number;
  }>;
  artifacts: ArtifactCard[];       // direct children of this folder
}

interface ArtifactCard {
  uri: string;
  name: string;
  // Upload-derived metadata — auto-extracted, no LLM call
  headline: string | null;          // first non-trivial line of extracted text, ≤100 chars
  first_paragraph: string | null;   // first ~300 chars
  doc_kind: string;                 // "design-doc" | "postmortem" | "contract" | "brief" | ... | "document"
  word_count: number;
  // Standard fields
  content_type: string;
  head_version: number;
  byte_count: number;
  created_at: string;
  updated_at: string;
  // Compressed local edge graph
  edges: {
    outbound: Array<{ type: string; target_uri: string }>;
    inbound:  Array<{ type: string; source_uri: string }>;
  };
}
```

Size: depends on folder population. Typical 10–50 docs per folder × ~250 chars per card = 2–12 KB. Fetched on demand via tool, **not** in the cached system prompt.

### 4. `GET /search` — find the right shelf

Ranked search across name + headline + first_paragraph + extracted text. Uses SQLite FTS5 (BM25 ranking).

**Query params:** `org_id`, `q`, `limit` (default 10, max 50), optional filters: `dept`, `folder`, `edge_type`, `doc_kind`.

**Response:**

```typescript
interface SearchResults {
  query: string;
  total: number;
  hits: Array<{
    uri: string;
    name: string;
    snippet: string;                // ~200-char window around the strongest match
    score: number;                  // BM25
    matched_in: ("name" | "headline" | "first_paragraph" | "content")[];
  }>;
}
```

**Ranking weights:** `name` 4× / `headline` 3× / `first_paragraph` 2× / `content` 1×. Headlines and first paragraphs carry disproportionate signal because they're the document's own self-introduction.

### 5. `GET /artifacts/neighborhood` — walk the stacks

Given a starting URI, return the artifact + all typed edges within N hops + the connected artifacts' cards (not bodies).

**Query params:** `org_id`, `uri`, `hops` (default 1, max 3), `edge_types` (optional), `direction` ("outbound" | "inbound" | "both"; default "both").

**Response:**

```typescript
interface Neighborhood {
  origin_uri: string;
  hops: number;
  nodes: ArtifactCard[];
  edges: Array<{
    source_uri: string;
    target_uri: string;
    type: string;
    distance_from_origin: number;
  }>;
  truncated?: boolean;             // true if BFS hit the 256-node cap
}
```

### 6. `GET /artifacts` — open the book (existing)

Already shipped. Returns `{artifact, version, content, extracted}`. Plus `GET /artifacts/blob` for raw binary.

---

## Per-artifact metadata: what we extract on upload

No LLM. All fields are derived from the extracted text in O(ms):

| Field | Algorithm | Example |
|---|---|---|
| `headline` | Walk the extracted text line by line. Skip blank lines and lines that are pure boilerplate (matches `^[A-Z\s]+$` short uppercase, or single-word headers like `OVERVIEW`). Take the first line ≥ 8 chars and ≤ 100. | `"OAuth 2.0 with PKCE for public clients."` |
| `first_paragraph` | First 300 chars of extracted text after stripping leading whitespace and the headline line | `"## Overview\n\nWe're moving to short-lived access tokens..."` |
| `word_count` | `text.split(/\s+/).filter(Boolean).length` | `1240` |
| `doc_kind` | Heuristic decision tree: filename matches `/post-?mortem/i` → "postmortem", `/adr-/i` → "adr", `/msa\|nda\|agreement\|contract/i` → "contract", `.md` content matches `/^## Decision/m` → "design-doc", PDF default → "report", DOCX default → "document", else "document" | `"design-doc"` |
| `key_phrases` | (Optional, future) Top 5 multi-cap-word phrases extracted via regex `/\b([A-Z][a-z]+ ){1,3}[A-Z][a-z]+\b/g` | `["OAuth 2.0", "Q3 Outage", "API Gateway"]` |

**Storage:** new columns on `versions`:

```sql
ALTER TABLE versions ADD COLUMN headline TEXT;
ALTER TABLE versions ADD COLUMN first_paragraph TEXT;
ALTER TABLE versions ADD COLUMN word_count INTEGER;
ALTER TABLE versions ADD COLUMN doc_kind TEXT;
```

V4 migration. Idempotent (`PRAGMA table_info` check before each `ALTER`).

**When extracted:**
- POST `/artifacts` — extracted inline (after text-extraction completes)
- PUT `/artifacts` (update) — re-extracted on every version write
- Backfill: on first catalog read of a pre-V4 artifact, lazy-extract metadata if `text_extract` exists; persist for next time. Same lazy-backfill pattern as text extraction.

**Failure mode:** if extracted_text is null (binary blob with no extractor), all fields are null and the catalog still works — agent uses name + content_type + edge graph as the basis for its decisions.

---

## Folder metadata table

New table — central to the catalog at every level.

```sql
CREATE TABLE folder_metadata (
  org_id        TEXT NOT NULL,
  folder_path   TEXT NOT NULL,    -- "engineering" (dept-level) OR "engineering/auth-design" (folder-level)
  description   TEXT,             -- admin-edited prose
  owner_actor   TEXT,             -- optional foreign key to actors.actor_id
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (org_id, folder_path)
);
```

A dept is just a single-segment `folder_path` ("engineering"). A folder is multi-segment ("engineering/auth-design"). One table, one model. No artificial dept/folder distinction at the schema level.

**CRUD endpoints** under `/folders/metadata`:

| Method | Path | Purpose |
|---|---|---|
| `GET /folders/metadata?org_id=` | List all folder metadata for the org |
| `GET /folders/metadata/{path}?org_id=` | Get one folder's metadata |
| `PUT /folders/metadata/{path}` | Upsert (admin-only — checked via `can()`) |
| `DELETE /folders/metadata/{path}` | Remove (admin-only) |

`folder.metadata_changed` SSE event fires on PUT/DELETE so agents and the dashboard re-fetch.

---

## SSE event additions

Two new event types so agents and the dashboard keep mirrors in sync without polling:

```typescript
type ChangeEvent =
  | { event_type: "artifact.created"  | "artifact.updated" | "artifact.deleted" | "artifact.moved"; ... }
  | { event_type: "edge.created"      | "edge.removed";                                             ... }
  | { event_type: "folder.metadata_changed"; folder_path: string; ... }                                // NEW
  | { event_type: "artifact.metadata_extracted"; artifact_uri: string; version: number; ... };         // NEW (signals catalog update)
```

The metadata_extracted event fires after `headline`, `first_paragraph`, `doc_kind`, `word_count` are written for an artifact (typically <100ms after the artifact is created or updated). The dashboard already debounce-refreshes on artifact.* events; this is the same pattern.

---

## Caching & sync invariants

Three rules, codified in the protocol doc.

**Rule 1: Catalogs are derived, not stored.** Agents do not persist catalog snapshots beyond a session. They re-fetch on connect. Server-side cache exists to make repeat fetches fast, not to prevent freshness.

**Rule 2: SSE is the source of truth for invalidation.** Agents subscribe to `/subscriptions/stream?pattern=**`. On any catalog-affecting event, the agent marks its catalog mirror stale and re-fetches the affected level (workspace catalog, one dept's catalog, one folder's catalog).

**Rule 3: Permission filter is server-side, always.** Even within an org-scoped catalog response, the daemon's `can()` runs per artifact. An agent never trusts a cached catalog from another agent's session.

**Server-side cache shape:** keyed on `(org_id, actor_id, level, level_path)`. TTL ceiling 5 min defensively. LRU evicts when memory cap is hit. Invalidation on:
- `artifact.*` event → invalidates the relevant folder catalog (and parent dept's artifact_count, and workspace's artifact_count)
- `edge.*` event → invalidates the artifact's folder catalog (because edges are surfaced in ArtifactCards)
- `folder.metadata_changed` → invalidates that folder's catalog AND parent's (because parent shows description in its index)
- `artifact.metadata_extracted` → invalidates the artifact's folder catalog

---

## MetisOS refactor

Today `chat.ts` builds the system prompt by inlining every artifact's first 1200 chars. After this lands, MetisOS is a library researcher.

### New cached prompt shape

```
[STATIC PREAMBLE]
[COMPANY CONTEXT]
[WORKSPACE CATALOG]                   ← from GET /catalog
[DEPT CATALOGS, all depts]            ← from GET /catalog/dept/{each}
                                        ↑ cache_control breakpoint
[CONVERSATION]
```

Size estimate:
- 100 artifacts: ~10 KB cached prefix
- 1000 artifacts: ~30 KB
- 10000 artifacts: ~80 KB

All comfortably fit and almost-always cache-hit.

**Folder catalogs and full doc bodies are NOT in the cached prefix.** They're fetched per-turn via tool calls.

### Five tools (replaces today's two-tool set, plus the existing write tools)

```typescript
list_folder(folder_path: string)
  → FolderCatalog                 // see what's in a specific folder

read_artifact(uri: string)
  → { name, content_type, content, extracted, ... }

search(q: string, limit?: number, filters?: {dept?, folder?, edge_type?, doc_kind?})
  → SearchResults

traverse(uri: string, hops?: number, edge_type?: string, direction?)
  → Neighborhood

create_artifact(domain, slug, title, content, summary?)    // existing
add_edge(source_uri, target_uri, edge_type)                // existing
```

The agent decides what to load based on the question. A typical chat turn:

> User: *"What does our auth design say about token rotation?"*

1. From the cached workspace+dept catalogs, MetisOS sees `engineering/auth-design` is a folder with 3 docs.
2. Tool: `list_folder("engineering/auth-design")` → returns 3 ArtifactCards. One is "auth-design.md" with headline "OAuth 2.0 with PKCE for public clients."
3. Tool: `read_artifact("ctx://acme/engineering/auth-design/auth-design")` → full content.
4. Cite the URI in the answer.

Three tool calls, each tightly scoped, each result useful.

> User: *"What's connected to the Q3 postmortem?"*

1. From cached dept catalog under `engineering`, MetisOS sees a postmortem doc.
2. Tool: `traverse("ctx://acme/engineering/postmortems/q3-outage", 2, undefined, "both")` → subgraph with summaries.
3. Cite the URIs.

Two tool calls. Same pattern.

### Cache hit rate after refactor

The cached prefix changes only when:
- A workspace's metadata changes (rare)
- A dept's metadata changes (rare)
- A new artifact is created or moved (changes the dept/folder counts)
- An edge is created/removed (changes a card's edge summary, BUT — only the affected folder's catalog, not the cached dept catalog)

Within a single chat session — typically bursty, no writes between turns — cache hit rate stays >95%. Each turn pays the cache-read price (~10× cheaper than cache-write), not the full price.

### Backwards compatibility during the migration

Phase A→C is a ~9-hour run. During that window, the existing `chat.ts` keeps working with full-body inlining (slow but correct). Phase C is the cutover; the old code path is removed.

---

## Implementation phases

Each phase ships independently with a verifiable outcome. **Each phase needs sign-off before the next.**

### Phase A — The hierarchical catalog (the core)

**Daemon:**
- V4 migration: `versions.{headline, first_paragraph, word_count, doc_kind}` columns, `folder_metadata` table
- New `proto/src/extract_metadata.ts` — pure function `extractMetadata(text, contentType, name) → {headline, first_paragraph, word_count, doc_kind}`. No LLM. Fully unit-testable.
- POST `/artifacts` and PUT `/artifacts` populate metadata after text extraction
- Lazy-backfill on first catalog read for pre-V4 artifacts
- New `proto/src/routes/catalog.ts` exposing the three catalog endpoints
- Folder-metadata CRUD routes
- Server-side LRU cache keyed on `(org_id, actor_id, level, path)`
- New SSE events: `artifact.metadata_extracted`, `folder.metadata_changed`

**Frontend:**
- `lib/api.ts` adds `catalog.workspace()`, `catalog.dept(name)`, `catalog.folder(path)`. No UI changes yet.

**Success criteria:**
- `curl /api/cv/catalog?org_id=…` returns workspace + dept index
- `curl /api/cv/catalog/dept/engineering?org_id=…` returns dept + folder index
- `curl /api/cv/catalog/folder/engineering/auth-design?org_id=…` returns folder + doc index with extracted metadata
- Upload a `.docx` → within 1 sec, its catalog entry has non-null `headline`, `first_paragraph`, `word_count`, `doc_kind`
- Cache hit rate > 90% under repeated reads with no writes
- 100-artifact workspace responds to `GET /catalog/folder/{path}` in < 100ms

**Effort:** ~5 hrs

### Phase B — Search + neighborhood

**Daemon:**
- V5 migration: SQLite FTS5 virtual table over `(uri, name, headline, first_paragraph, text_extract)`
- Triggers populate FTS5 on artifact insert/update/delete
- New `proto/src/routes/search.ts` exposing `GET /search`
- New endpoint `GET /artifacts/neighborhood` (extending `routes/artifacts.ts`)

**Frontend:**
- `lib/api.ts` adds `search.query()`, `artifacts.neighborhood()`

**Success criteria:**
- Search returns ranked results with snippets; BM25 sane on a known corpus
- `matched_in` array correctly identifies which field matched
- Neighborhood traversal returns connected nodes with cards (not bodies); truncates at 256 nodes

**Effort:** ~2 hrs

### Phase C — MetisOS refactor

**Daemon:**
- `chat.ts` rewrite: `buildContext()` calls catalog functions internally (server-side, not HTTP) and builds workspace + dept-level prompt blocks
- Add `list_folder`, `read_artifact`, `search`, `traverse` tools alongside existing `create_artifact`, `add_edge`
- Existing tool loop unchanged

**Frontend:**
- No changes — chat panel still hits `/chat`

**Success criteria:**
- Open chat in a workspace with > 100 artifacts. MetisOS answers a question by `list_folder` → `read_artifact` → cite, NOT by full-body inlining.
- Token usage on a typical chat turn drops > 5× compared to today (measured via existing `cache_read_input_tokens` / `input_tokens` reporting)
- Existing chat history loads correctly post-refactor

**Effort:** ~2 hrs

### Phase D — Folder metadata admin UI

**Frontend:**
- New `Admin → Workspace → Folders` sub-tab listing every dept and folder in the workspace
- Each row: path, current description, owner, edit button
- Edit modal: textarea for description + optional owner picker
- Saves via PUT `/folders/metadata/{path}` (proxied through Next.js)
- Sidebar tree shows folder description on hover (small tooltip)
- Graph view tooltip shows folder description when hovering a folder node

**Success criteria:**
- Admin writes a description for `engineering/auth-design` → appears in next catalog read → MetisOS uses it in its answer about that folder

**Effort:** ~1.5 hrs

### Phase E — Agent Protocol spec

`docs/AGENT_PROTOCOL.md`. The spec other agent authors read to integrate.

Covers:
- Authentication (Bearer ID token from your IdP)
- The six endpoints with full request/response examples
- The SSE event types and the sync model
- Permission model (org-scoped, per-actor)
- Rate limits (TBD — likely 100 catalog reads / minute per actor)
- A reference Python client (~30 lines) showing connect → catalog → search → read → cite

**Success criteria:**
- A second-party agent author (compliance-scan-bot's existing impl, or a new test agent) can integrate in < 1 hour against the doc alone

**Effort:** ~1 hr

---

## Out of scope (for now)

- **LLM-generated summaries.** Auto-extracted metadata covers the v1 needs; LLM summaries are a future enhancement (probably a separate "summarizer" system operator that listens on SSE and writes a `summary_text` column).
- **Embedding-based search.** FTS5 covers v1.
- **Cross-workspace agents.** Today every agent is org-scoped.
- **Streaming catalog updates.** v1 is full re-fetch on invalidation. `?since=<iso>` for incremental delivery is Phase F (later).
- **Pinning / favorites / per-actor preferences.** Dashboard state only.
- **`folder_metadata.voice_override`.** Plausible but cuts a new path through the chat-prompt assembly. Defer until we have a clear use case.

---

## Risks and unknowns

1. **Heuristic doc_kind classification accuracy.** Filename + content matches will miss-classify some artifacts. Mitigation: admin can override `doc_kind` in DetailPanel; classification rules iterate based on observed misses.

2. **Headline extraction quality.** Some documents have terrible openings (logos, titles in CAPS, pre-amble boilerplate). Mitigation: heuristic line-skipping; admin override; if all else fails, fall back to first 100 chars of content.

3. **Cache invalidation correctness.** Many event types invalidate many cache levels. A missed invalidation produces stale catalogs. Mitigation: TTL ceiling 5min as defense-in-depth; explicit unit tests for the invalidation graph.

4. **Folder metadata UX in admin.** Workspaces with many folders get a long flat list in Admin → Folders. Mitigation: render as a tree, not a flat table; only top 50 by artifact count expanded by default.

5. **Catalog response size at extreme scale.** 10K+ artifacts in a single dept means a >50KB folder catalog. Mitigation: pagination on folder catalogs (`?limit=50&cursor=`) — Phase F.

6. **MetisOS prompt size at extreme scale.** Workspace + all dept catalogs is the cached prefix. At 10K artifacts across 10 depts, that's ~80KB of cached prompt. Still small. At 100K artifacts (hypothetical), the dept catalogs would themselves need pagination — Phase F.

---

## Confirmations needed before Phase A

The user-facing decisions, locked in from your previous answers:

✅ **Per-artifact metadata is auto-extracted, not LLM-summarized.** Save the cost; static metadata is enough.
✅ **Folder metadata is critical, in Phase A.** Bumped from optional to load-bearing.
✅ **Hierarchical catalog model** — workspace → dept → folder → doc. Each level has its own mapping.

Ready to start Phase A on confirmation.

---

## Why this matters

> A library has thousands of books. The library doesn't try to put every book in your head. It gives you a catalog of sections, sections give you a catalog of shelves, shelves give you a catalog of books. You read what you need.

This is the architecture that makes the Context Vault scale to enterprise size. It's what makes the **agent-native organization** work — every agent (not just MetisOS) gets the same primitives, navigates the same way, stays in sync via the same SSE stream. It's the protocol underneath whatever AI surface someone builds on top.

Get this right and we don't have to redesign it later. Ship it wrong and we're loading thousands of books into every agent's head until something breaks.
