# Context Vault — Agent Protocol

The HTTP and SSE protocol any agent uses to connect to a Context Vault workspace and navigate it.

This is the substrate. **MetisOS is one consumer.** Compliance scanners, drafters, customer-facing bots, partner agents — anything that needs to understand and act on a workspace's information uses these primitives.

> **Library framing.** A library has thousands of books. You don't memorize every book — you consult the catalog, find the right shelf, walk the stacks, open the books you need. This protocol gives agents those primitives.

---

## Architecture in one paragraph

An agent **connects** with a bearer ID token (Firebase, JWT, or whatever your `AuthProvider` accepts) and an `org_id` for the workspace it's working in. It loads the **workspace catalog** — a small index of departments. It descends into a **department catalog** to see folders. It descends into a **folder catalog** to see docs. It uses **search** to skip directly to the right docs. It uses **traverse** to walk typed-edge relationships. It uses **read** to open one specific doc. It writes via `create_artifact` and `add_edge` (existing endpoints). It listens to **SSE events** to stay in sync as the workspace changes.

---

## Authentication

Every endpoint requires `Authorization: Bearer <id_token>`. The token is verified by the daemon's `AuthProvider`. The default provider is Firebase (`AUTH_PROVIDER=firebase`); the daemon can ship with `null` (always-allow stub for local dev) or a custom JWT provider for self-host.

Every endpoint additionally requires either `?org_id=<workspace_id>` or `X-Org-Id: <workspace_id>`. The actor must be a member of the workspace (or the workspace must be a demo org). Demo orgs are read-only — write endpoints return 403 unless the actor is the configured demo curator.

---

## The six core endpoints

Base URL is your daemon. In production with the dashboard, agents talk to the daemon directly (loopback or via your reverse-proxy); the dashboard's `/api/cv/*` proxy is for the *browser*, not for back-end agents.

### 1. `GET /catalog` — workspace level

Returns workspace metadata + an index of departments.

```http
GET /catalog?org_id=ws-mngwr1n8-uhqfgq
Authorization: Bearer ...
```

```json
{
  "org_id": "ws-mngwr1n8-uhqfgq",
  "generated_at": "2026-05-10T22:10:00.000Z",
  "workspace": {
    "name": "Acme Corp",
    "description": "Mid-market fintech compliance platform",
    "aboutMission": "...",
    "voiceConventions": "...",
    "glossary": "...",
    "extraMarkdown": "..."
  },
  "artifact_count": 142,
  "edge_count": 87,
  "departments": [
    { "name": "engineering", "description": "All eng decisions and incidents.", "artifact_count": 64, "folder_count": 8 },
    { "name": "sales",       "artifact_count": 31, "folder_count": 5 },
    { "name": "legal",       "description": "Contracts and agreements live here.", "artifact_count": 18, "folder_count": 3 }
  ]
}
```

Response size: ~1 KB at any workspace scale.

### 2. `GET /catalog/dept/{dept}` — department level

Returns dept metadata + folder index + cards for any artifacts directly at the dept's root.

```http
GET /catalog/dept/engineering?org_id=ws-...
```

```json
{
  "dept": "engineering",
  "metadata": {
    "description": "All eng decisions and incidents.",
    "owner_actor": "alice@acme.com",
    "artifact_count": 64,
    "folder_count": 8
  },
  "folders": [
    { "path": "engineering/auth-design", "name": "auth-design", "description": "OAuth flow + token rotation.", "artifact_count": 5, "subfolder_count": 0 },
    { "path": "engineering/postmortems", "name": "postmortems", "artifact_count": 12, "subfolder_count": 0 }
  ],
  "artifacts": [
    {
      "uri": "ctx://ws-.../engineering/auth-overview",
      "name": "Auth Overview",
      "headline": "OAuth 2.0 with PKCE for public clients; service-to-service uses JWTs.",
      "first_paragraph": "...",
      "doc_kind": "design-doc",
      "word_count": 1240,
      "content_type": "text/markdown",
      "head_version": 2,
      "byte_count": 8420,
      "created_at": "2026-04-01T...",
      "updated_at": "2026-05-08T...",
      "edges": {
        "outbound": [{ "type": "implements", "target_uri": "ctx://ws-.../engineering/adrs/adr-003" }],
        "inbound":  [{ "type": "informed-by", "source_uri": "ctx://ws-.../engineering/postmortems/q3-outage" }]
      }
    }
  ]
}
```

### 3. `GET /catalog/folder/{path}` — folder level

Returns folder metadata + subfolder index + cards for direct artifacts.

```http
GET /catalog/folder/engineering/auth-design?org_id=ws-...
```

Same shape as the dept response but rooted at the folder. The `path` is multi-segment (e.g. `engineering/auth-design/sessions`); the daemon parses it as a route wildcard.

### 4. `GET /search`

Ranked keyword search across `name + headline + first_paragraph + content`. SQLite FTS5 with BM25 ranking. Field weights: `name 4×, headline 3×, first_paragraph 2×, content 1×`.

```http
GET /search?org_id=ws-...&q=token+rotation&limit=10
```

```json
{
  "query": "token rotation",
  "total": 3,
  "hits": [
    {
      "uri": "ctx://ws-.../engineering/auth-design/auth-overview",
      "name": "Auth Overview",
      "snippet": "…rotating refresh tokens (7 day max lifetime). Decision based on Q3 incident…",
      "score": 4.21,
      "matched_in": ["headline", "content"],
      "doc_kind": "design-doc"
    }
  ]
}
```

Optional filters: `dept`, `folder`, `doc_kind`. `limit` defaults to 10, max 50.

### 5. `GET /artifacts/neighborhood`

Walks typed edges from an origin artifact, returning the local subgraph with cards.

```http
GET /artifacts/neighborhood?org_id=ws-...&uri=ctx%3A%2F%2Fws-...%2Fengineering%2Fauth-overview&hops=2&direction=both
```

Returns:
- `nodes`: full ArtifactCards for every artifact within `hops` (or 256 nodes max)
- `edges`: flat list of `{source_uri, target_uri, type, distance_from_origin}`
- `truncated`: true if BFS hit the cap

Optional filters: `edge_types` (comma-sep), `direction` (`outbound | inbound | both`).

### 6. `GET /artifacts` (existing) and `GET /artifacts/blob` (existing)

Open the book.

`GET /artifacts?uri=...` returns `{artifact, version, content, extracted}`. The `content` field is the extracted text for binaries (e.g. `.docx`); the `extracted: true` flag tells you it's been processed server-side.

`GET /artifacts/blob?uri=...` returns the raw bytes with the original `Content-Type` (for images, PDFs, etc.).

---

## Write primitives

These are the same endpoints the dashboard uses.

| Endpoint | What |
|---|---|
| `POST /artifacts` | Create a new artifact. Body: `{uri, name, content_type, content?, content_b64?, summary?}`. URI must be `ctx://{org_id}/{dept}/{folder...}/{slug}`. Triggers metadata extraction automatically. |
| `PUT /artifacts?uri=...` | Update an existing artifact. Body: `{content, summary?}`. Creates a new version. Triggers re-extraction. |
| `POST /edges` | Create a typed edge. Body: `{source_uri, target_uri, edge_type, summary?}`. |
| `DELETE /edges?source=&target=&type=` | Remove a typed edge. |
| `POST /artifacts/move` | Atomically move an artifact to a new URI. Rewrites every reference (versions, edges) and writes `move_out` + `move_in` provenance rows. |

All writes are scoped by the daemon's permission system — the actor must have `write` on the source URI (and target, for moves and edges).

---

## Sync via SSE

Subscribe to `GET /subscriptions/stream?pattern=**` (Server-Sent Events). The daemon emits a `change` event for every relevant state change. Agents use this to keep their local catalog mirrors in sync without polling.

Event types:

| `event_type` | When it fires | Payload key fields |
|---|---|---|
| `artifact.created` | New artifact | `artifact_uri, version, author_id` |
| `artifact.updated` | New version of existing artifact | `artifact_uri, version, previous_version, author_id` |
| `artifact.deleted` | Soft-delete | `artifact_uri, author_id` |
| `artifact.moved` | URI rewrite (move_out + move_in provenance rows already written) | `from_uri, to_uri, author_id` |
| `artifact.metadata_extracted` | Headline / first_paragraph / doc_kind / word_count populated for an artifact | `artifact_uri, version` |
| `edge.created` / `edge.removed` | Typed edge written or removed | `source_uri, target_uri, edge_type` |
| `folder.metadata_changed` | Folder description or owner edited | `folder_path, author_id` |

Recommended client behavior:
1. On connect: fetch `/catalog` once.
2. Open the SSE stream.
3. On any event, mark the affected level stale and re-fetch:
   - `artifact.*` or `edge.*` → invalidate the dept/folder catalog containing that URI
   - `folder.metadata_changed` → invalidate the workspace and dept catalogs
4. Don't trust a catalog older than 5 minutes regardless (defensive TTL ceiling).

---

## Permission model

Every endpoint that returns artifact data filters server-side via the daemon's `can()` function:

- A grant exists with `actor_id` matching the requesting actor (or `agent_class` matching the actor's class) AND
- The grant's `artifact_pattern` matches the URI via minimatch glob AND
- The grant's `operations` includes the requested op (or `admin`)

Workspace owners get an auto-provisioned `ctx://{org_id}/**` grant. System actors (e.g. `metisos`) get per-workspace grants on first use. Other agents need explicit grants — admins manage these in the dashboard's Admin → Grants tab.

The catalog response is **permission-filtered**: an agent never sees an artifact it can't read. Counts in the catalog (e.g. dept artifact_count) reflect only the actor's visible set.

---

## Reference Python client

A minimal client showing the navigation pattern:

```python
import os, requests, json
from urllib.parse import quote

DAEMON = os.environ["DAEMON_URL"]            # e.g. http://localhost:7777
TOKEN  = os.environ["AGENT_TOKEN"]           # bearer ID token
ORG_ID = os.environ["WORKSPACE_ID"]
H = {"Authorization": f"Bearer {TOKEN}", "X-Org-Id": ORG_ID}

# 1. Connect — load the workspace catalog
catalog = requests.get(f"{DAEMON}/catalog", headers=H).json()
print(f"Loaded {catalog['workspace']['name']}: {catalog['artifact_count']} artifacts in {len(catalog['departments'])} depts")

# 2. Find — search for what we care about
hits = requests.get(
    f"{DAEMON}/search",
    headers=H,
    params={"q": "token rotation", "limit": 5},
).json()["hits"]

# 3. Read — open the top hit
top = hits[0]
doc = requests.get(
    f"{DAEMON}/artifacts",
    headers=H,
    params={"uri": top["uri"]},
).json()
content = doc["content"]

# 4. Walk — find related artifacts via typed edges
nb = requests.get(
    f"{DAEMON}/artifacts/neighborhood",
    headers=H,
    params={"uri": top["uri"], "hops": 2},
).json()
related_uris = [n["uri"] for n in nb["nodes"] if n["distance_from_origin"] > 0]

# 5. Write — record a finding
new_uri = f"ctx://{ORG_ID}/compliance/findings/token-rotation-review"
requests.post(
    f"{DAEMON}/artifacts",
    headers={**H, "Content-Type": "application/json"},
    data=json.dumps({
        "uri": new_uri,
        "name": "Token Rotation Compliance Review",
        "content_type": "text/markdown",
        "content": f"# Review\nReviewed {top['uri']}.\n\n{content[:500]}\n\n## Findings\n- ...",
        "summary": "Auto-review by compliance-scan-bot",
    }),
)

# 6. Link — record the relationship
requests.post(
    f"{DAEMON}/edges",
    headers={**H, "Content-Type": "application/json"},
    data=json.dumps({
        "source_uri": new_uri,
        "target_uri": top["uri"],
        "edge_type": "cites",
    }),
)
```

That's the whole pattern: connect → catalog → search → read → walk → write. The protocol gives an agent everything it needs.

---

## Rate limits

Currently unenforced (dev-stage). Before public release, the daemon will rate-limit per-actor:
- Catalog reads: 100/min
- Search queries: 60/min
- Artifact reads: 200/min
- Writes: 30/min

Exceeding the limit returns `429 Too Many Requests` with a `Retry-After` header.

---

## What this protocol does NOT do (yet)

- **Streaming catalog updates.** v1 fetches the full level on invalidation. Incremental updates (`?since=<iso>`) are a future enhancement.
- **Cross-workspace navigation.** Every agent connects to one workspace at a time. A multi-workspace agent runs N parallel connections.
- **Agent-to-agent calls.** An agent calling another agent (e.g. MetisOS asking compliance-scan-bot for a flag list) is a future protocol layer on top of this one.
- **Embedding-based search.** v1 is FTS5 (keyword + BM25). Embedding-augmented ranking is on the roadmap but not required for most queries.
- **Pagination on huge folders.** Folders with >500 artifacts return a single response today. `?limit=&cursor=` will be added when the first deployment hits that scale.

---

## Why this matters

This protocol is what makes the Context Vault scale — and what makes it a **substrate** rather than a single app. Every agent (yours, MetisOS, partner integrations) speaks the same six endpoints. The catalog is small at any workspace size. The library can hold thousands of books and the agent never has to load all of them.

If you're building an agent against this protocol: read the workspace catalog on connect, subscribe to SSE, and call `read_artifact` only for the books you've decided you need. That's the whole pattern.
