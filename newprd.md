# PRD: RCOM Graph Filesystem

**Author:** Christian Johnson, Metis Analytics
**Date:** April 24, 2026

---

## 1. What This Is

A filesystem that replaces files and folders. Every file is a node in a graph. Every relationship between files is a typed, directed edge. It mounts as a normal filesystem so existing apps work unchanged. It uses ContextSync for versioning, permissions, and sync.

Humans open files in their normal apps. Agents traverse the graph to find what they need. The organizational structure emerges from relationships between files, not from someone dragging things into folders.

---

## 2. Three Moving Parts

```
+--------------------------+
|  FUSE Mount              |  <- What apps and humans see
|  (files and directories) |     (reads, writes, creates)
+--------------------------+
|  Graph Engine            |  <- What agents navigate
|  (nodes, edges, queries) |     (traverse, query, link)
+--------------------------+
|  ContextSync             |  <- What handles the hard stuff
|  (versions, permissions, |     (version DAG, ACLs, 
|   sync, change feeds)    |      cross-machine sync)
+--------------------------+
```

That's the whole architecture. Three layers, each with a clear job:

**FUSE Mount** makes it look like a normal filesystem. Apps don't know the difference. A human opens `/metis/engineering/auth-design.md` in VS Code and edits it. Done.

**Graph Engine** maintains the node/edge structure, the search index, and the on-disk object store. Agents interact here.

**ContextSync** owns versioning, permissions, and sync. The graph engine does not reimplement these. It calls ContextSync.

---

## 3. What a Node Is

A node is a file that knows what it is, what it's connected to, and who can touch it.

On disk, it's a single file with YAML front-matter (metadata) and a body (content):

```yaml
---
title: "Auth Design Doc"
schema: design-doc/1.0
tags: [authentication, api, oauth, engineering]
refs:
  - {target: engineering/adr-003-auth, type: implements}
  - {target: compliance/data-retention-policy, type: cites}
  - {target: engineering/postmortem-q3, type: informed-by}
content_type: text/markdown
---

## Overview

OAuth 2.0 with PKCE for all public clients. JWTs for
service-to-service. Refresh tokens stored encrypted at rest.

## Decision

Based on the Q3 incident analysis and compliance requirements
for data retention, we're moving to short-lived access tokens
(15 min) with rotating refresh tokens (7 day max lifetime).
```

That's a node. The front-matter is metadata the graph engine indexes. The body is content that humans and agents read. The `refs` field is what makes it a graph node instead of a flat file.

### 3.1 Node Properties

| Property | Where It Lives | Description |
|---|---|---|
| `id` | Derived from file path | `engineering/auth-design` |
| `title` | Front-matter | Human-readable name |
| `schema` | Front-matter | Type definition (what kind of thing this is) |
| `tags` | Front-matter | Semantic labels for search |
| `refs` | Front-matter | Typed edges to other nodes |
| `content_type` | Front-matter | MIME type |
| `content` | Body (after `---`) | The actual file content |
| `content_hash` | Computed | SHA-256 of canonical serialization |
| Versions | ContextSync | Full version DAG with diffs |
| Permissions | ContextSync | Who can read, write, share |
| Provenance | ContextSync | Every access and mutation logged |

The bottom three are not stored in the file. They live in ContextSync. The node carries a `ctx://` URI that links it to its ContextSync record. This is the key architectural decision: the node file stays lean, and ContextSync handles the complexity of versioning, permissions, and audit trails.

### 3.2 Edge Types

Edges are stored in the `refs` field of the source node. Each edge has a target (another node's id) and a type.

| Type | Meaning | Example |
|---|---|---|
| `cites` | References as a source | A report cites a dataset |
| `derives` | Produced from | An analysis derives from raw data |
| `supersedes` | Replaces | A new policy supersedes the old one |
| `contains` | Structural parent | A project contains its artifacts |
| `implements` | Realizes a decision | Code implements an ADR |
| `informed-by` | Influenced by | A design doc informed by a postmortem |

Organizations can define additional edge types. The graph engine treats all edge types uniformly (they're just labeled, directed edges). The types above are conventions, not hard constraints.

### 3.3 Schemas

A schema defines what kind of thing a node is: what metadata fields are expected, what edge types are typical, what validation rules apply.

```yaml
# .metis/schemas/design-doc.yaml
name: design-doc
version: "1.0"
description: Technical design document
fields:
  status:
    type: enum
    values: [draft, review, accepted, deprecated]
    default: draft
expected_refs:
  - type: implements
    description: The ADR or decision this design realizes
  - type: cites
    description: Sources referenced
```

Schemas are optional. A node without a schema is just a file with metadata. Schemas add validation and discoverability for agents that want to know "what kinds of things exist in this graph?"

---

## 4. What ContextSync Owns

ContextSync is not an add-on. It is the versioning and permissions layer. The graph engine delegates to it rather than reimplementing these concerns.

### 4.1 Versioning

Every node maps to a ContextSync artifact via a `ctx://` URI:

```
File path:     /metis/engineering/auth-design.md
Node id:       engineering/auth-design
ctx:// URI:    ctx://metis/engineering/auth-design
```

When a node is created or modified:

1. Graph engine writes the node file to disk
2. Graph engine computes the content hash
3. Graph engine calls ContextSync to record the new version:
   - Content hash (the version identifier)
   - Parent hash(es) (what version this was based on)
   - Author (who made the change)
   - Timestamp
   - Change summary (auto-generated diff or human-provided)
4. ContextSync maintains the full version DAG

To retrieve version history, the graph engine queries ContextSync:

```python
store.versions("engineering/auth-design")
# -> ContextSync returns the full version chain with
#    hashes, authors, timestamps, and summaries
```

Rollback, diff, and branch-and-merge are ContextSync operations. The graph engine does not implement its own version control.

### 4.2 Permissions

Permissions are ContextSync records, not front-matter fields. When the graph engine needs to check access:

```python
store.can_read("engineering-agent", "engineering/auth-design")
# -> Graph engine asks ContextSync:
#    "Does engineering-agent have read on
#     ctx://metis/engineering/auth-design?"
# -> ContextSync returns True/False
```

Permission grants and revocations go through ContextSync:

```python
store.grant("engineering/auth-design",
            actor="compliance-agent",
            ops=["read"],
            granter="admin")
# -> Graph engine calls ContextSync to record the grant
```

This means permissions are auditable (ContextSync logs every grant/revoke), syncable (permissions propagate to other machines through ContextSync), and consistent (one source of truth, not a field in a file that could get out of sync).

### 4.3 Sync

ContextSync handles cross-machine synchronization. The graph engine on Machine A writes a node. ContextSync propagates the change to Machine B. Machine B's graph engine receives the update and writes the node locally.

The graph engine's role in sync:

1. **Outbound:** After any local write, notify ContextSync (new version with content hash and parent)
2. **Inbound:** Listen for ContextSync change events, write incoming nodes to local disk, update the local graph index
3. **Conflicts:** When two machines modify the same node between syncs, ContextSync detects the divergence. The graph engine creates a conflict node that surfaces both versions for human resolution.

The graph engine does not implement sync logic. It implements the hooks that let ContextSync do its job.

### 4.4 Provenance

Every read and write is logged by ContextSync. The graph engine calls ContextSync on every access:

```python
# On every read:
contextsync.log_access(uri, actor, "read", timestamp)

# On every write:
contextsync.log_access(uri, actor, "write", timestamp)
```

This gives the organization a complete audit trail: who read what, who changed what, when, and what downstream artifacts were produced as a result.

---

## 5. The Graph

### 5.1 Index

The graph engine maintains a local index for fast traversal and search. This is a projection of the data in the node files, not a separate source of truth. If the index is lost, it can be rebuilt by scanning all node files.

```
.metis/
  objects/                    # Node files (content-addressed)
    a7/f3c2d1...
    b8/e4d1a2...
  refs/                       # Human-readable id -> content hash
    engineering/
      auth-design -> a7f3c2d1...
      adr-003-auth -> b8e4d1a2...
  index/
    graph.sqlite              # Edge index (source, target, type)
    search.sqlite             # Full-text search (FTS5 over title + content + tags)
    tags.sqlite               # Tag-to-node mapping
  schemas/                    # Type definitions
  config/
    sync.yaml                 # ContextSync connection
```

### 5.2 Traversal API

```python
class GraphStore:
    # Find a starting node
    def query(self, q: str, actor: str, k: int = 10) -> list[dict]

    # Read a node
    def read(self, id: str, actor: str) -> dict | None

    # Traverse edges
    def refs_out(self, id: str, edge_type: str | None = None) -> list[dict]
    def refs_in(self, id: str, edge_type: str | None = None) -> list[dict]
    def neighbors(self, id: str, hops: int = 1) -> list[dict]

    # Modify the graph
    def create(self, id: str, obj: dict, actor: str) -> str
    def update(self, id: str, changes: dict, actor: str, summary: str) -> str | None
    def delete(self, id: str, actor: str) -> bool
    def link(self, source: str, target: str, edge_type: str, actor: str) -> bool
    def unlink(self, source: str, target: str, edge_type: str, actor: str) -> bool

    # Delegated to ContextSync
    def versions(self, id: str) -> list[dict]
    def can_read(self, actor: str, id: str) -> bool
    def can_write(self, actor: str, id: str) -> bool
    def grant(self, id: str, actor: str, ops: list[str], granter: str) -> bool
    def revoke(self, id: str, actor: str, ops: list[str], revoker: str) -> bool
    def history(self, id: str) -> list[dict]

    # Sync
    def sync_status(self) -> dict
    def force_sync(self) -> dict

    # Bulk
    def ingest(self, path: str, actor: str, domain: str) -> list[str]
    def export(self, ids: list[str], output_dir: str) -> list[str]
```

That's the full API. Everything an agent needs is here. Everything related to versioning, permissions, and provenance delegates to ContextSync.

### 5.3 How an Agent Navigates

An agent working on a task doesn't load the whole graph. It enters at a node and walks edges:

```
Task: "Review whether our auth implementation matches the ADR"

1. query("auth ADR") -> finds engineering/adr-003-auth
2. read("engineering/adr-003-auth") -> reads the decision
3. refs_in("engineering/adr-003-auth", type="implements")
   -> finds engineering/auth-design (the design doc that implements it)
4. read("engineering/auth-design") -> reads the implementation
5. refs_out("engineering/auth-design", type="informed-by")
   -> finds engineering/postmortem-q3 (why the design was shaped this way)
6. Agent now has 3 nodes. Enough to do the review.
```

Three reads and two traversals. On a graph with 2 million nodes, this touches 3. That scales.

### 5.4 How a Human Navigates

Through the FUSE mount and a simple UI:

**FUSE (familiar):** Browse `/metis/engineering/`, open files in any app. This works today with any text editor, IDE, or file manager.

**CLI:**
```bash
rcom ls engineering/              # List nodes in a domain
rcom search "data retention"      # Find nodes by query
rcom refs engineering/auth-design # Show edges from this node
rcom refs --in engineering/auth-design  # Show edges to this node
rcom link engineering/auth-design cites compliance/gdpr-checklist
rcom history engineering/auth-design    # Version history (via ContextSync)
rcom who engineering/auth-design        # Provenance (via ContextSync)
```

**Desktop UI (future):** A graph browser. Click a node, see its content and edges. Click an edge, navigate to the connected node. Search to find a starting point. Filter by domain or tags.

---

## 6. FUSE Mount

### 6.1 What Apps See

A normal directory tree:

```
/metis/
  engineering/
    auth-design.md
    adr-003-auth.md
    postmortem-q3.md
  compliance/
    data-retention-policy.md
    gdpr-checklist.md
  finance/
    quarterly-q4-2025.md
```

The domain segment of the node id becomes a directory. The slug becomes the filename. Extensions are derived from `content_type` (`.md` for markdown, `.py` for Python, `.json` for JSON, etc.).

### 6.2 Read

App opens a file. FUSE intercepts. Graph engine resolves the id, reads the node, extracts the content body (strips front-matter), returns bytes to the app. ContextSync logs the access.

### 6.3 Write

App saves a file. FUSE intercepts. Graph engine reads the existing node metadata, wraps the new content with the existing metadata (tags, refs, schema all preserved), computes a new content hash, writes the new version. ContextSync records the version and logs the mutation.

### 6.4 Create

App creates a new file. FUSE intercepts. Graph engine infers metadata from the path (domain from directory, id from filename), creates a minimal node with default schema and empty refs, writes it. ContextSync records the initial version with default permissions inherited from the domain.

### 6.5 Delete

App deletes a file. FUSE intercepts. Graph engine soft-deletes: the ref is removed but the object and its version history remain in ContextSync. Recoverable.

### 6.6 Rename/Move

App moves a file from one directory to another. FUSE intercepts. Graph engine updates the ref (changes the id/domain). The content hash stays the same. ContextSync records the rename as a metadata mutation. All existing edges still point to this node (edges reference the content hash, not the path).

---

## 7. On-Disk Format

### 7.1 Node File

Validated by the autoresearch experiment. YAML front-matter + content body:

```
---
title: "Auth Design Doc"
schema: design-doc/1.0
tags: [authentication, api, oauth, engineering]
refs:
  - {target: engineering/adr-003-auth, type: implements}
  - {target: compliance/data-retention-policy, type: cites}
content_type: text/markdown
---

Content goes here. Any format. Humans read it. Agents parse it.
```

Front-matter is serialized with PyYAML: `safe_dump(meta, default_flow_style=None, sort_keys=True, width=200)`. This produces compact, deterministic output that survives round-trips without corruption (experiment score: fidelity 1.0).

### 7.2 What Is Not in the Node File

- **Permissions.** ContextSync owns these.
- **Version history.** ContextSync owns this.
- **Provenance / access log.** ContextSync owns this.
- **Content hash.** Computed, not stored.
- **Id and domain.** Derived from file path.

This keeps the node file minimal. It carries only what the graph engine needs locally: identity (title, schema, tags), relationships (refs), and content.

### 7.3 Storage Layout

```
.metis/
  objects/                          # Content-addressed node files
    a7/f3c2d1e8...4b2a.rcom        # Sharded by first 2 hex chars
    b8/e4d1a2f9...7c3d.rcom
  refs/                             # Id -> content hash pointers
    engineering/
      auth-design                   # Contains: a7f3c2d1e8...4b2a
      adr-003-auth                  # Contains: b8e4d1a2f9...7c3d
  index/
    graph.sqlite                    # Edges: (source_id, target_id, type)
    search.sqlite                   # FTS5: (id, title, content, tags)
    tags.sqlite                     # (tag, id) pairs
  schemas/                          # Type definitions
  config/
    sync.yaml                       # ContextSync endpoint and credentials
```

The `index/` directory is a cache. It can be fully rebuilt from `objects/` and `refs/`. This means the object store is portable: copy `.metis/objects/` and `.metis/refs/` to another machine, rebuild indexes, connect to ContextSync, and you have a working store.

---

## 8. Retrieval

Retrieval is how agents find a starting node when they don't already have an id. It is text-based, local, and fast.

### 8.1 Pipeline

```
query string
  -> tokenize, remove stopwords, drop tokens < 3 chars
  -> FTS5 search over (title, content, tags)
  -> score by term frequency
  -> prefix fallback: 6+ char query terms match 4-char prefixes at 0.7 weight
  -> graph boost: if top result matched 2+ query terms,
     boost its direct neighbors at 0.7x (one hop only)
  -> permission filter: remove nodes the actor can't read (via ContextSync)
  -> return top-k with scores
```

This pipeline is carried forward from the autoresearch experiment (retrieval precision: 1.0 on test corpus). No external APIs, no embedding models, no dependencies beyond SQLite FTS5.

### 8.2 Future

Embedding-based retrieval can be added later as an optional scoring layer. The index schema reserves space for it (`index/embeddings.sqlite`). But it is not required and not part of v1.

---

## 9. Implementation Plan

### Phase 1: Graph Engine (Week 1-2)

Refactor the existing `filesystem.py` from the autoresearch experiment into the content-addressed object store with SQLite graph index.

**Deliverables:**
- `.metis/` directory structure (objects, refs, index, schemas)
- Content-addressed storage with SHA-256
- Ref path resolution (id -> content hash)
- Graph index (edges in SQLite)
- Full-text search index (FTS5)
- Tag index
- Retrieval pipeline (from experiment, ported to SQLite)
- All graph API methods from section 5.2 (except ContextSync-delegated methods, which are stubbed)
- Port the autoresearch eval tasks (adapted: remove tier tasks, keep retrieval/format/permission/provenance tasks)

**What carries forward from the experiment:**
- YAML front-matter serialization
- Retrieval pipeline (substring + prefix + graph boost)
- Field-level merge logic

**What's new:**
- Content-addressed storage (was flat files, now sharded by hash)
- SQLite indexes (was in-memory dicts)
- Ref path system
- Schema validation

### Phase 2: ContextSync Integration (Week 3-4)

Wire the graph engine to ContextSync for versioning, permissions, and sync.

**Deliverables:**
- Every `create()` and `update()` call records a version in ContextSync
- Every `read()` call logs provenance in ContextSync
- `can_read()` and `can_write()` delegate to ContextSync
- `grant()` and `revoke()` delegate to ContextSync
- `versions()` and `history()` query ContextSync
- Outbound sync: local writes push to ContextSync
- Inbound sync: ContextSync change events update local store
- Conflict detection: divergent versions surface as conflict nodes
- Offline: all local operations work without network; changes queue and sync on reconnect
- `sync.yaml` configuration

**ContextSync can be mocked for testing.** A mock ContextSync server that implements the version DAG, permission checks, and change feed in-memory is sufficient for Phase 2. Production ContextSync integration is a deployment concern, not a code concern.

### Phase 3: FUSE Mount (Week 5-6)

Mount the graph store as a filesystem.

**Deliverables:**
- FUSE mount at configurable path (default `/metis/`)
- Read: open file -> resolve ref -> extract content body -> return bytes
- Write: save file -> preserve metadata -> new version -> ContextSync records
- Create: new file -> infer metadata from path -> default schema -> ContextSync records
- Delete: remove ref, preserve history in ContextSync
- Rename/Move: update ref and domain, edges follow the node
- Performance target: < 50ms added latency over native FS for indexed nodes

**Dependencies:** fusepy or llfuse, Phases 1-2

### Phase 4: CLI (Week 7)

**Deliverables:**
```
rcom ls [domain/]                  # List nodes
rcom search "query"                # Retrieval
rcom cat <id>                      # Print content
rcom meta <id>                     # Print metadata
rcom refs <id> [--in] [--type X]   # Show edges
rcom link <src> <type> <tgt>       # Add edge
rcom unlink <src> <type> <tgt>     # Remove edge
rcom history <id>                  # Versions (via ContextSync)
rcom who <id>                      # Provenance (via ContextSync)
rcom create <id> --title "..." --tags "a,b"
rcom ingest ./directory/ --domain X
rcom export <id> [<id>...] --out ./dir/
rcom sync status
rcom sync push
rcom sync pull
```

### Phase 5: Desktop UI (Week 8-10)

A graph browser. Not a file manager.

**Primary view:** Search bar + domain filters + recent nodes. Not a folder tree.

**Node view:** Content + metadata + visual edge list. Click an edge to navigate. "Open in..." button launches the FUSE path in the default app.

**Graph view:** Visual rendering of a node's neighborhood (1-2 hops). Nodes as circles, edges as labeled lines. Click to navigate.

---

## 10. Autoresearch Continuation

The existing autoresearch harness pivots to test the graph engine.

**Editable asset:** `engine.py` (the graph engine implementation)

**Fixed harness:** `harness.py` + `eval_tasks.py` (adapted from experiment v1)

**Metric:**

```
score = (0.35 * task_accuracy)
      + (0.25 * retrieval_precision)
      + (0.20 * round_trip_fidelity)
      + (0.20 * token_efficiency)
```

**Adapted eval tasks (tier tasks removed, graph tasks added):**

| Task | Category | Description |
|---|---|---|
| R1-R5 | Retrieval | Same as experiment v1 (find nodes by natural language query) |
| F1-F5 | Format | Same as experiment v1 (round-trip, hand-edit tolerance, merge, type coercion, large content) |
| G1 | Graph | Traverse `refs_out` from a node, verify correct targets returned |
| G2 | Graph | Traverse `refs_in` to a node, verify correct sources returned |
| G3 | Graph | `neighbors(id, hops=2)` returns correct transitive set |
| G4 | Graph | Add edge, verify it appears in both `refs_out` of source and `refs_in` of target |
| G5 | Graph | Remove edge, verify it disappears from both directions |
| G6 | Graph | Node with `contains` edges: verify children are returned correctly |
| G7 | Graph | `supersedes` edge: verify the old node is findable via the new node |
| P1-P5 | Provenance | Same as experiment v1 (delegated to ContextSync mock) |
| A1-A5 | Permissions | Same as experiment v1 (delegated to ContextSync mock) |
| S1 | Sync | Write node locally, sync to mock ContextSync, read from remote, compare |
| S2 | Sync | Concurrent non-overlapping edits, sync, verify auto-merge |
| S3 | Sync | Concurrent overlapping edits, sync, verify conflict node created |

---

## 11. What This Is, Again

A graph filesystem. Every file is a node. Every relationship is an edge. It mounts as a normal filesystem. It uses ContextSync for versioning, permissions, and sync. Agents traverse the graph. Humans use their normal apps.

No tiers. No auto-loading. No thermal metaphors. No knowledge management features. No AI magic.

Just files that know what they're connected to, on a filesystem that tracks every change and enforces who can see what. Built on ContextSync. Mountable anywhere.

---

*Phase 1 starts by refactoring the autoresearch experiment's `filesystem.py` into the content-addressed graph store described in section 7.3.*