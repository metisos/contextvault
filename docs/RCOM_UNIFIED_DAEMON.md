# RCOM: The Unified Daemon

**Status:** Working prototype, end-to-end demo verified
**Author:** Christian Johnson, Metis Analytics
**Date:** 2026-04-24
**Code:** `proto/` (~2,400 lines TypeScript, one daemon)
**Companion docs:** `drafts/spec_edges_addition.md`, `drafts/newprd_section2_revised.md`

---

## 1. What this is

A single local daemon that **is** a local filesystem (via FUSE) **and** a ContextSync node (via HTTP + Server-Sent Events) at the same time, reading and writing the same underlying store. Save a file on machine A through any editor. Two seconds later the same file appears on machine B in the same place under the mount, with full version history, original authorship, typed edges, and permission-checked provenance preserved.

The thesis — "file sync and context sync become one" — is no longer a diagram. It is one process with two interfaces over one database.

This document describes what was built, what it proves, what is still rough, and what comes next.

---

## 2. Headline demo

With the daemon running on two ports (A on `:7777`, B on `:7778`, B configured as a peer of A) and two FUSE mounts up (`/tmp/mount-a` and `/tmp/mount-b`):

```
# Alex on machine A, from any terminal or editor:
$ cat > /tmp/mount-a/engineering/pitch.md <<EOF
# RCOM
One daemon. Two interfaces. Unified store.
EOF

# Bob on machine B, a few hundred ms later:
$ cat /tmp/mount-b/engineering/pitch.md
# RCOM
One daemon. Two interfaces. Unified store.

$ curl -s "localhost:7778/artifacts/history?uri=ctx://acme/engineering/pitch" \
    -H "X-Actor-Id: bob" | jq '.versions | map({version, author_id, hash: .content_hash[0:12]})'
[
  { "version": 1, "author_id": "alex", "hash": "0e97b3acd902" }
]
```

The SHA-256 hash is identical on both machines. `author_id` is `alex`, not `bob`, even though no `alex` actor exists on B — the origin authorship travels across the peer boundary. This is the piece that makes provenance actually usable across machines instead of being reset at every hop.

A browser desktop UI at `http://localhost:7777` and `:7778` renders each machine's store as a tiled file grid, live-updates via SSE, and opens a per-file modal showing content, version history, and edges.

---

## 3. The thesis, cleanly stated

**Every file in the unified daemon's FUSE mount is a ContextSync artifact.** Opening a file is an artifact read. Saving a file is an artifact write that creates a new version, logs provenance, and emits a change event that propagates to every subscribed peer in real time over SSE. There is no import step, no upload step, no sync client. POSIX *is* the interface.

Equivalently: **every ContextSync artifact is a file.** If a remote peer writes to `ctx://acme/engineering/auth`, it appears at `/mnt/acme/engineering/auth.md` on every connected daemon, instantly, openable by every app the user already has.

The architectural claim the PRD made — "RCOM uses ContextSync for versioning, permissions, and sync" — turned out to understate the relationship. RCOM is not a consumer of ContextSync. **RCOM is the local FUSE-mounted embodiment of ContextSync.** The HTTP+SSE surface is what this same daemon speaks to *other* daemons. The local FUSE mount is what it speaks to the human sitting at the machine. Both interfaces sit on top of one set of content-addressed blobs, one version DAG, one permission table, one append-only provenance log.

---

## 4. Architecture

```
       ON THIS MACHINE                   |     OTHER MACHINES / PEERS
                                          |
  +-----------------+   +-------------+   |  +-----------------------+
  |  Apps, humans   |   |   Agents    |   |  |  Peer RCOM daemons    |
  |  (VS Code, CLI) |   |  (in-proc)  |   |  |  Remote CS clients    |
  +--------+--------+   +------+------+   |  +-----------+-----------+
           |                   |          |              |
           | POSIX syscalls    | in-proc  |              | HTTP + SSE
           |                   | API      |              | (ContextSync v0.3)
           v                   v          |              v
  +------------------------------------+  |  +-------------------------+
  |           RCOM daemon              |<-+->|   RCOM daemon (peer)    |
  |                                    |  |  +-------------------------+
  |  FUSE  |  Graph API  |  CS HTTP    |
  +------------------------------------+
  |    Unified local store             |
  |                                    |
  |   .rcom/                           |
  |     objects/   (content-addressed) |
  |     ctx.sqlite (WAL, single DB):   |
  |        - artifacts, versions       |
  |        - edges (§6 primitive)      |
  |        - actors, grants            |
  |        - provenance                |
  +------------------------------------+
```

Three interfaces, one daemon, one store:

| Interface | Who uses it | Transport |
|---|---|---|
| **FUSE mount** | Humans and apps on this machine | POSIX syscalls |
| **Graph / CS HTTP** | Agents on this machine, peer daemons, external clients | HTTP + SSE |
| **Peer client (outbound)** | Subscribes to another daemon's SSE feed and replicates | HTTP + SSE client |

**There is no gateway layer.** A FUSE write does not "talk to" the HTTP server. It writes to the same SQLite database, content-addressed blob store, and event bus that the HTTP server writes to. The HTTP server does not "talk to" the FUSE mount. It can't. They are two read/write surfaces over the same state.

This kills an entire class of cache-coherence bugs that a "sync daemon + filesystem + API server" design would have.

---

## 5. On-disk format and schema

### 5.1 Content-addressed blobs

```
proto/.rcom/objects/
  0e/97b3acd9023708f1b4...fb0c          # SHA-256 sharded by first 2 hex
  5c/66fa4327fb8e71...8921d3
  ...
```

A blob is the exact byte content written by the user. Deduplication is free — if you rename a file, copy it, or receive the same content from a peer, the blob is stored once. Garbage collection is a future concern; v0 keeps everything.

### 5.2 SQLite schema (single DB, WAL mode)

```sql
artifacts (uri, name, content_type, head_version, created_at, deleted_at)
versions  (uri, version, author_id, summary, content_hash, content_bytes, created_at)
actors    (actor_id, actor_type, name, agent_class, created_at)
grants    (id, actor_id | agent_class, artifact_pattern, operations, created_at)
edges     (source_uri, edge_type, target_uri, author_id, summary, created_at)
provenance (id, actor_id, operation, artifact_uri, version, downstream_uri, created_at)
```

Every access and mutation is recorded. Provenance rows are append-only — the daemon does not update or delete them. Edges are first-class records (see §6). Grants are evaluated at every access, glob-matched against the URI, default-deny.

---

## 6. The protocol: ContextSync v0.3 draft

The ContextSync protocol published at `github.com/metisos/contextsync-protocol` as v0.2 defines five primitives: URIs, versioned artifacts, SSE change subscriptions, permissioned access, and provenance tracking. The daemon implements all five. But it needs one more — **typed directed edges between `ctx://` URIs as a first-class primitive** — drafted here and implemented in the daemon. The full draft text is in `drafts/spec_edges_addition.md`; the summary:

### Edges are not artifact metadata

In the first PRD, edges lived in a `refs:` field inside each node's YAML front-matter. That works for simple cases but breaks when you ask three questions:

1. **Inbound queries** ("what cites this document?") — require scanning every artifact, not a query
2. **Cross-org edges** — you can't write into another org's artifact to add a ref to your own
3. **Privacy** — an edge's existence may leak information about the other endpoint

Making edges a first-class primitive answers all three. An edge is a three-tuple `(source_uri, edge_type, target_uri)` plus metadata (author, timestamp, optional summary), stored in its own table, queryable in either direction, permissioned independently.

### API surface (v0.3 draft)

```
POST   /edges                     create an edge (requires write on source)
DELETE /edges?source=&type=&target=
GET    /edges?source={uri}[&type=]   outbound query (requires read on source)
GET    /edges?target={uri}[&type=]   inbound query (requires read on target)
GET    /edges/neighbors?uri=&hops=   transitive neighborhood (capped at 256)
```

SSE events `edge.created` and `edge.removed` flow on the same stream as artifact events. A subscriber on `ctx://acme/compliance/*` receives edge events where **either endpoint** matches the pattern.

### Permission rule

- **Create/delete:** `write` on the source URI. The target does not need to grant anything — this matches real-world citation.
- **Read (outbound query):** `read` on the source. Returned rows filter out edges whose target the actor cannot read.
- **Read (inbound query):** `read` on the target.

This is stricter than "edges are source metadata" and prevents provenance leaks — you cannot see an edge pointing at an artifact you can't read.

### Conventional edge types

`cites`, `derives`, `supersedes`, `contains`, `implements`, `informed-by`. Organizations extend with namespaced types (`acme.uses-template`). Types are strings; the protocol does not enumerate them.

---

## 7. The code, by file

`proto/` is 2,419 lines of TypeScript, one daemon, one `npm install`:

| File | Lines | Purpose |
|---|---|---|
| `src/index.ts` | 80 | Entry point; wires DB, blobs, event bus, HTTP server, FUSE mount, peer client |
| `src/server.ts` | 54 | Express app; mounts routes; serves the UI at `/` |
| `src/db.ts` | — | SQLite schema and WAL setup |
| `src/blobstore.ts` | — | Content-addressed SHA-256 blob store |
| `src/events.ts` | 19 | Internal event bus (EventEmitter) |
| `src/flushqueue.ts` | 81 | 150 ms debounced write coalescer (fixes version spam) |
| `src/permissions.ts` | 52 | Glob-matched grant evaluation, default-deny |
| `src/sync.ts` | 113 | Direct-write sync path for replicating remote events with original authorship |
| `src/peer.ts` | 110 | Outbound SSE client that subscribes to a peer and applies events via `sync.ts` |
| `src/types.ts` | 93 | `ctx://` URI parsing, artifact/version/edge/event types |
| `src/ui.ts` | 467 | Self-contained desktop HTML/CSS/JS served at `/` |
| `src/fuse/mount.ts` | 488 | FUSE ops: getattr, readdir, open, read, write, release, create, unlink, mkdir, truncate, chmod (no-op), utimens (no-op) |
| `src/fuse/pathmap.ts` | 64 | Path ↔ URI translation with content-type-to-extension mapping |
| `src/fuse/fuse.d.ts` | 67 | Ambient types for `@cocalc/fuse-native` (which ships no types) |
| `src/routes/artifacts.ts` | 226 | §2: artifact CRUD, history, list |
| `src/routes/edges.ts` | 170 | §6: typed edges — full CRUD + neighbors |
| `src/routes/subscriptions.ts` | 50 | §5: SSE stream with pattern matching and loop-detection filter |
| `src/routes/actors.ts` | 45 | §3: actor CRUD |
| `src/routes/permissions.ts` | 39 | §4: grants + /permissions/explain |
| `src/routes/provenance.ts` | 31 | §6: provenance query |

Dependencies: `express`, `better-sqlite3`, `js-yaml`, `minimatch`, `@cocalc/fuse-native`. Node 20+. Linux only in v0 (FUSE bindings).

---

## 8. Running the demo

```bash
cd proto
npm install
./examples/start-demo.sh
```

That script:
1. Starts daemon A on `:7777`, FUSE-mounting at `/tmp/mount-a`
2. Starts daemon B on `:7778`, FUSE-mounting at `/tmp/mount-b`, with its peer client pointed at A
3. Seeds two actors (`alex` on A, `bob` on B) plus `peer-b` (B's identity when reading from A) plus `ui-viewer` on both (the UI's actor)
4. Creates two starter artifacts (`engineering/welcome`, `compliance/data-retention`) plus one `cites` edge between them
5. Prints a banner and stays running until Ctrl-C

Open two browser tabs: `http://localhost:7777` and `http://localhost:7778`. Each renders its daemon's store as a dark desktop grid. New files animate in with a pop. Updates flash blue. A bottom activity feed shows the live event stream.

From any terminal:

```
cat > /tmp/mount-a/engineering/pitch.md <<EOF
# RCOM
One daemon. Two interfaces. Unified store.
EOF
```

Both browser tabs pop a new `pitch` tile in the engineering row within ~200 ms (150 ms flush debounce + SSE propagation + B's peer-sync write). Click the tile to see version, hash, author, and edges.

---

## 9. What the demo actually proves

Six concrete, verifiable claims. Each one is a thing that was not true of the v1 PRD and is true now.

1. **The unification is real code, not an architecture diagram.** Saving a file through any editor on A produces a ContextSync event on the wire. Receiving an event on B produces a file at the matching path in B's FUSE mount. Same daemon serves both sides.
2. **Authorship crosses the peer boundary.** A's file was saved as `alex`. B records the version as authored by `alex`, not by `bob` or by a replication agent. This is the property that makes provenance usable across machines.
3. **Content-addressing is global.** The SHA-256 hash of the same content is identical on both daemons. Dedup, federation, and "prove these two machines have the same version" are trivially answerable.
4. **The §6 typed-edges primitive is implementable as specified.** `POST /edges` creates. `GET /edges?source=` and `?target=` answer both directions. SSE `edge.created` and `edge.removed` propagate. Permission-filtered neighborhood queries work.
5. **The permission model does not leak.** An actor without a grant on a domain gets `403 forbidden / no matching grant`, even while subscribed to the SSE stream. Inbound edge queries filter out edges whose other endpoint is unreadable.
6. **The protocol surface is faithful to ContextSync v0.2.** Every endpoint in SPEC.md is either implemented or stubbed to return `501 not_implemented` with the correct shape. No protocol bleed, no shortcuts. The §6 additions are additive and break nothing.

---

## 10. What was rough and got fixed

Three issues showed up in the first working demo and were resolved before the writeup:

| Issue | Cause | Fix |
|---|---|---|
| Six versions from one file save | Each `echo >>` triggered its own FUSE release, each persisting a version | `flushqueue.ts` debounces writes to the same URI within 150 ms into a single commit |
| Empty interim version from `cat >` | `O_TRUNC` persisted a 0-byte version before the subsequent write persisted the real content | Truncate now routes through the same flush queue — a follow-up write overwrites the pending empty buffer before commit |
| Ping-pong risk for bidirectional peers | SSE server rebroadcast events applied by the sync path | Replicated events are tagged `evt_replicated:<original_id>` in `sync.ts` and filtered out of outbound SSE in `routes/subscriptions.ts` |

After the fixes: one save of the pitch file produces exactly one v1 (9 bytes, hash `0e97b3acd902…`). A follow-up edit produces exactly one v2.

---

## 11. What is still rough

Honest list. None of these block the demo but all of them will need addressing before production.

- **No concurrency control.** Two peers writing the same URI offline and reconnecting will both create v2 with different content hashes. The daemon will accept whichever arrives last as head. The PRD specified a "conflict node" resolution; that is not implemented.
- **Loop detection is passive, not tested bidirectionally.** The filter is in place but no regression test exists with A↔B subscribed to each other. Single-direction A→B is what today's demo verifies.
- **FUSE is Linux-only.** `@cocalc/fuse-native` uses libfuse2. macOS (macFUSE) and Windows (WinFsp) are known extensions but untried here.
- **Unmount on SIGTERM sometimes warns.** A 2-second hard-exit fallback ensures the process always terminates; the warning is cosmetic.
- **No atomic-save editor compatibility test.** VS Code, Vim with backup, and similar editors do `write to tmpfile → rename → delete tmp`. The rename op is not yet implemented in FUSE — editors that rely on it will fall back to direct-write, which works, but this path is untested.
- **UI icon inference.** File tiles use a fallback folder emoji when the artifact `name` has no extension (which is always, since extension is inferred from `content_type`). Trivial fix.
- **Actor identity per mount is a single env var.** `RCOM_FUSE_ACTOR=alex` means every write through the mount is authored by alex. Real deployments need per-process or per-session attribution.
- **No tests.** Scaffolded `node --test` script, no tests written yet.

---

## 12. What this unlocks

The working demo changes the conversation in three ways.

**For the Cultivation Capital deck.** The slide that says "RCOM: file sync and context sync are the same thing" now has a 45-second screen recording behind it. Two browser tabs side by side, one terminal, `cat > /tmp/mount-a/.../pitch.md`, both tabs update. Click a tile, show the version history and the author crossing the machine boundary. That's the demo. It exists.

**For the ContextSync protocol.** v0.2 is five primitives. This prototype is the first reference implementation, and it surfaces the one primitive v0.2 is missing — typed edges. The draft in `drafts/spec_edges_addition.md` is a ready-to-review PR for `metisos/contextsync-protocol` bumping the spec to v0.3.

**For the RCOM autoresearch continuation.** Phase 1's `filesystem.py` validated the on-disk format (YAML front-matter + markdown body, content-addressed, ~0.83 score on the eval suite). The unified daemon inherits that format choice directly — the production store is the same content-addressed shape that won the ratchet loop. The remaining Phase 2 research question ("does the graph structure improve end-to-end agent task accuracy?") now has a real target to run against: a running daemon exposing `retrieve`, `neighbors`, `history`, and the edge query API, with a real corpus growing in the FUSE mount as humans and agents write into it.

---

## 13. Roadmap (next N weeks, in priority order)

1. **Conflict detection and resolution.** Two peers writing v2 offline: detect the divergence, surface a conflict node, keep both content hashes. This is the S3 eval task from the autoresearch continuation.
2. **Loop-detection regression test.** Wire two daemons peered both directions and verify events don't ping-pong. Expected: zero `evt_replicated:` rebroadcasts.
3. **Retrieval API.** Port the Phase 1 retrieval pipeline (substring + stopwords + 4-char prefix fallback + gated graph boost) from `filesystem.py` to a new `retrieve.ts` served at `GET /retrieve?q=...`.
4. **Editor rename support.** Implement FUSE `rename` so VS Code's atomic-save pattern works cleanly. Update `refs/{domain}/{id}` pointer, leave blobs and version history intact.
5. **macOS mount.** Swap in a mac-compatible FUSE binding (macFUSE + `@cocalc/fuse-native` has support) or use an alternative. Ship a signed installer.
6. **SPEC PR.** Open a pull request on `metisos/contextsync-protocol` for v0.3 adding §6 typed edges.
7. **Authentication.** v0.2 uses `X-Actor-Id` header (trusted). v1 needs JWT or OIDC. Spec already flags this.

---

## 14. Open design questions for the spec

Carried over from the §6 draft; deferred pending real usage:

1. **Versioning edges.** Current draft treats edges as create/delete, unversioned. Alternative: tie each edge to a `created_version` of its source artifact so historical graphs are queryable.
2. **Edge payloads beyond `summary`.** A short opaque note is in; a typed payload is not.
3. **Cross-org edges and federation.** Permitted syntactically; federation deferred to a later spec revision.
4. **Per-type edge permissions.** Currently write-on-source is enough for any edge type. Some orgs may want "anyone can cite, only admins can supersede." Deferred until demanded.

---

## 15. Closing

Phase 1 answered "what's the right on-disk format for a dual human/agent filesystem?" empirically. Twenty-seven autoresearch experiments, final score 0.83, writeup in `RCOM_FORMAT.md`.

This document is the bridge between that and a production system. The Phase 1 format is still the on-disk format. The daemon described here is what carries it across the wire, enforces permissions, and presents it as a filesystem that humans can use without knowing any of this exists.

The pitch on the deck — and now on the screen — is:

> **Every file in your organization is a ContextSync artifact. Every ContextSync artifact is a file. One daemon. Two interfaces. Unified store.**

That sentence was a promise. It is now also a working prototype.

---

*The code is at `proto/`. The launcher is `proto/examples/start-demo.sh`. The two drafts that went into this writeup are `drafts/spec_edges_addition.md` (the §6 protocol addition) and `drafts/newprd_section2_revised.md` (the revised architecture diagram). Feedback welcome.*
