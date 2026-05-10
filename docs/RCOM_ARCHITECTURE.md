# RCOM Architecture

**Date:** 2026-04-24
**Scope:** The unified daemon as built in `proto/` — diagrams and commentary

---

## 1. Hero: one daemon, three interfaces, one store

```
          ON THIS MACHINE                         │     OTHER MACHINES / PEERS
                                                  │
  ┌─────────────────┐  ┌───────────────┐          │   ┌─────────────────────────┐
  │  Humans + Apps  │  │  In-proc      │          │   │  Peer RCOM daemons      │
  │  (VS Code,      │  │  agents       │          │   │  Remote CS clients      │
  │   CLI, Finder)  │  │               │          │   │  (browsers, services)   │
  └────────┬────────┘  └───────┬───────┘          │   └────────────┬────────────┘
           │                   │                  │                │
      POSIX syscalls      in-process              │         HTTP + Server-Sent
      (open/read/write)   function calls          │         Events (CS v0.3)
           │                   │                  │                │
           ▼                   ▼                  │                ▼
  ╔═════════════════════════════════════════╗     │     ╔════════════════════════╗
  ║            RCOM daemon                  ║◄────┼────►║  RCOM daemon (peer)    ║
  ║                                         ║     │     ╚════════════════════════╝
  ║  ┌────────┐  ┌────────────┐  ┌──────┐   ║
  ║  │  FUSE  │  │  Graph API │  │  HTTP │   ║
  ║  │  mount │  │  (in-proc) │  │ + SSE │   ║
  ║  └────┬───┘  └──────┬─────┘  └───┬──┘   ║
  ║       │             │            │      ║
  ║       └──────┬──────┴────────────┘      ║
  ║              │                          ║
  ║              ▼                          ║
  ║   ┌───────────────────────────────┐     ║
  ║   │     Flush queue (150ms)       │     ║
  ║   │     — coalesces bursty writes ─│     ║
  ║   └──────────────┬────────────────┘     ║
  ║                  │                      ║
  ║                  ▼                      ║
  ║   ┌───────────────────────────────┐     ║
  ║   │      Unified local store      │     ║
  ║   │                               │     ║
  ║   │   objects/   content-addr     │     ║
  ║   │   ctx.sqlite (WAL):           │     ║
  ║   │     artifacts + versions      │     ║
  ║   │     edges (§6)                │     ║
  ║   │     actors + grants           │     ║
  ║   │     provenance (append-only)  │     ║
  ║   └───────────────────────────────┘     ║
  ╚═════════════════════════════════════════╝
```

**The invariant:** all three interfaces read and write the same store. Never a cache to invalidate, never a sync job between layers, never a divergent "graph DB vs filesystem" state.

---

## 2. Save-a-file end-to-end

What actually happens when Alex presses **⌘S** in VS Code on machine A, and Bob's browser tab on machine B lights up 200 ms later:

```
  Machine A                                          │   Machine B
                                                     │
  ┌──────────────┐                                   │
  │  VS Code     │                                   │
  │  (Cmd+S)     │                                   │
  └──────┬───────┘                                   │
         │ write(fd, bytes, len)                     │
         ▼                                           │
  ┌──────────────┐                                   │
  │  Linux       │ POSIX write → FUSE op dispatch    │
  │  kernel      │                                   │
  └──────┬───────┘                                   │
         │                                           │
         ▼                                           │
  ┌──────────────────────────────────────┐           │
  │  RCOM daemon A                       │           │
  │   ┌────────────────────────────┐     │           │
  │   │ FUSE mount.ts              │     │           │
  │   │   write()  → handle.chunks │     │           │
  │   │   release() → flushQueue   │     │           │
  │   └─────────────┬──────────────┘     │           │
  │                 │ 150ms debounce     │           │
  │                 ▼                    │           │
  │   ┌────────────────────────────┐     │           │
  │   │ commitFlush()              │     │           │
  │   │  1. blob.write(content)    │     │           │
  │   │  2. INSERT version row     │     │           │
  │   │  3. INSERT provenance      │     │           │
  │   │  4. bus.emit(              │     │           │
  │   │       "artifact.updated") │     │           │
  │   └──────┬──────────────┬──────┘     │           │
  │          │              │            │           │
  │          ▼              ▼            │           │
  │   ┌──────────┐    ┌──────────────┐  │           │
  │   │ SSE      │    │ Browser tab  │  │           │
  │   │ stream   │    │ on A's UI    │  │           │
  │   │ (filter: │    │ (flash blue) │  │           │
  │   │  not     │    └──────────────┘  │           │
  │   │  replica)│                       │           │
  │   └────┬─────┘                       │           │
  │        │ event frame over HTTP       │           │
  └────────┼─────────────────────────────┘           │
           │                                         │
           └──────────── TCP ────────────────────────┼───►
                                                     │
                                                     │     ┌─────────────────────────┐
                                                     │     │  RCOM daemon B          │
                                                     │     │   ┌─────────────────┐   │
                                                     │     │   │ peer.ts         │   │
                                                     │     │   │  reads SSE      │   │
                                                     │     │   │  GET /artifacts │   │
                                                     │     │   │  (fetch body)   │   │
                                                     │     │   └────────┬────────┘   │
                                                     │     │            │            │
                                                     │     │            ▼            │
                                                     │     │   ┌─────────────────┐   │
                                                     │     │   │ sync.ts         │   │
                                                     │     │   │  direct-write:  │   │
                                                     │     │   │   preserve      │   │
                                                     │     │   │   author_id     │   │
                                                     │     │   │   write blob    │   │
                                                     │     │   │   insert version│   │
                                                     │     │   │   tag event as  │   │
                                                     │     │   │   "replicated:" │   │
                                                     │     │   └────────┬────────┘   │
                                                     │     │            │            │
                                                     │     │            ▼            │
                                                     │     │   ┌─────────────────┐   │
                                                     │     │   │ FUSE mount B    │   │
                                                     │     │   │  file appears   │   │
                                                     │     │   │  at /mnt/b/...  │   │
                                                     │     │   └─────────────────┘   │
                                                     │     │            │            │
                                                     │     │            ▼            │
                                                     │     │   ┌─────────────────┐   │
                                                     │     │   │ Browser tab     │   │
                                                     │     │   │ on B's UI       │   │
                                                     │     │   │ (tile pops in)  │   │
                                                     │     │   └─────────────────┘   │
                                                     │     └─────────────────────────┘
```

Note the loop-detection filter: A's SSE stream drops events tagged `evt_replicated:`, which is what prevents B's replica write from echoing back if A were subscribed to B. Authorship is **preserved** at each hop — the version on B is authored by `alex`, not by `peer-b` or `bob`.

---

## 3. The unified store

Everything the daemon persists lives in two places: the blob directory and the SQLite database. No other state.

```
  proto/.rcom/
  │
  ├── objects/                              ← content-addressed blobs
  │   ├── 0e/97b3acd9023708f1b4...fb0c      (SHA-256, sharded first-2)
  │   ├── 5c/66fa4327fb8e71...8921d3
  │   └── ...
  │
  └── ctx.sqlite (WAL)
      │
      ├── artifacts ──┐                     header rows
      │   uri (PK)    │  name, content_type, head_version
      │               │  created_at, deleted_at
      │               │
      │               │        1:N
      │               ▼
      ├── versions ◄──┐                     history chain
      │   (uri, ver)  │  author_id, summary, created_at
      │   content_hash├──────►   objects/{hh}/{rest}
      │               │
      │               │
      ├── edges       │                     §6 primitive
      │   source_uri ─┤ (first-class records, not artifact metadata)
      │   edge_type   │  target_uri, author_id, summary, created_at
      │   target_uri  │
      │               │
      ├── actors      │                     identity
      │   actor_id    │  actor_type, name, agent_class
      │               │
      ├── grants      │                     authz
      │   actor_id    │  agent_class?, artifact_pattern (glob),
      │               │  operations, created_at
      │               │
      └── provenance                        append-only audit
          actor_id       operation, artifact_uri, version,
          downstream_uri (links read→write chains)
          created_at     (never updated, never deleted)
```

**Three properties that matter:**

1. **Content-addressed storage makes identity cheap.** Two machines with the same file have the same SHA-256. Dedup, sync-compare, and federation integrity are all hash equality.

2. **The version DAG lives in SQL, not git.** Simpler to query, simpler to back up, no history rewriting, no rebases. The append-only constraint is enforced by convention and (in the future) triggers.

3. **The provenance table is the audit log.** Every read and write is a row. It's the thing a regulator reads during an audit. Append-only is load-bearing.

---

## 4. Permission check path

Every HTTP endpoint that touches an artifact goes through this sequence before the operation:

```
  Request arrives
     │
     ▼
  ┌────────────────────────┐
  │  extract actor_id from │
  │  X-Actor-Id header     │   ← (v0 trusted; P1 replaces with JWT)
  └──────────┬─────────────┘
             │
             ▼
  ┌────────────────────────┐
  │  SELECT agent_class    │
  │  FROM actors           │
  │  WHERE actor_id = ?    │
  └──────────┬─────────────┘
             │
             ▼
  ┌────────────────────────┐
  │  SELECT grants         │
  │  WHERE actor_id = ?    │     ← direct grants
  │     OR agent_class = ? │     ← group grants
  │  ORDER BY id ASC       │     ← first match wins
  └──────────┬─────────────┘
             │
             ▼
  ┌──────────────────────────────────────────┐
  │  FOR EACH grant:                         │
  │    if minimatch(pattern, uri) AND        │
  │       (op in grant.ops OR                │
  │        'admin' in grant.ops):            │
  │      → ALLOW, stop                       │
  │                                          │
  │  (no matches)                            │
  │    → DENY with "no matching grant"       │
  │    → 403 forbidden                       │
  └──────────────────────────────────────────┘
```

**Default-deny is real.** There is no superuser, no bypass path, no fallback. `admin` is an operation name, not a special actor. If no grant matches, the request returns `403 forbidden / no matching grant`.

**Edge queries add a second check** for the other endpoint (§6): outbound queries drop targets the actor can't read; inbound queries drop sources the actor can't read. This is what prevents using "what cites X?" as a side channel to discover hidden artifacts.

---

## 5. Multi-daemon topology (how an org deploys this)

Three realistic shapes:

### 5.1 Personal — one person, one machine

```
  ┌───────────────┐
  │  Laptop       │
  │               │
  │  RCOM daemon  │
  │  FUSE mount   │
  │  Browser UI   │
  └───────────────┘
```

Standalone. No peer. The daemon is a single-user local knowledge store. Useful but not the point.

### 5.2 Team — N laptops all peering

```
                      ┌───────────────┐
                      │  Alice laptop │
                      │  daemon A     │
                      └───────┬───────┘
                              │
              ┌───────────────┼───────────────┐
              │               │               │
              ▼               ▼               ▼
      ┌──────────────┐  ┌──────────────┐  ┌──────────────┐
      │ Bob laptop   │  │ Carol laptop │  │ Dan laptop   │
      │ daemon B     │  │ daemon C     │  │ daemon D     │
      └──────────────┘  └──────────────┘  └──────────────┘
```

Every laptop runs a full daemon. Every laptop peers with every other (or through a hub). Every change propagates within ms. Everyone has the same `ctx://` URIs mounted as the same paths.

### 5.3 Organization — hub + spokes + agents

```
                        ┌──────────────────────────┐
                        │  Central daemon (in VPC) │
                        │                          │
                        │  — primary replica       │
                        │  — backs up everything   │
                        │  — SSO integration       │
                        │  — audit SIEM export     │
                        │  — policy engine         │
                        └────────────┬─────────────┘
                                     │
                     ┌───────────────┼───────────────────┐
                     │               │                   │
                     ▼               ▼                   ▼
             ┌──────────────┐ ┌──────────────┐   ┌──────────────┐
             │ Employee     │ │ Employee     │   │ Agent fleet  │
             │ laptop       │ │ laptop       │   │  (headless   │
             │  daemon      │ │  daemon      │   │   daemons)   │
             │  FUSE mount  │ │  FUSE mount  │   │   no FUSE    │
             └──────────────┘ └──────────────┘   └──────────────┘
```

The daemon on an employee laptop peers with a hub in the org's VPC, which is the source of truth and handles policy/audit. Agents (LLM workers, ingestion bots, compliance scanners) run as headless daemons that speak only HTTP+SSE — they don't need FUSE. The hub's peering rules are what make this an "org" rather than a peer-to-peer mesh.

This is the deployment shape that a CISO reviews. P1 (see `RCOM_UNIFIED_DAEMON.md` §13 roadmap) makes the hub auditable and the spokes authenticable.

---

## 6. ContextSync protocol surface

Six primitives, all implemented in the daemon. Five from SPEC v0.2, one from the v0.3 draft.

```
     ┌────────────────────────────────────────────────────────┐
     │               ContextSync Protocol                     │
     │                                                        │
     │  ┌──────────┐   ┌──────────┐   ┌──────────────────┐    │
     │  │ §1 URIs  │   │ §2 Artif.│   │ §3 Subscriptions │    │
     │  │ ctx://   │   │ versioned│   │ SSE, patterns    │    │
     │  │ org/     │   │ CRUD,    │   │ real-time push   │    │
     │  │ domain/  │   │ history, │   │                  │    │
     │  │ id       │   │ diff     │   │                  │    │
     │  └──────────┘   └──────────┘   └──────────────────┘    │
     │                                                        │
     │  ┌──────────┐   ┌──────────┐   ┌──────────────────┐    │
     │  │ §4 Perm. │   │ §5 Prov. │   │ §6 Edges (v0.3)  │    │
     │  │ default- │   │ append-  │   │ typed directed   │    │
     │  │ deny     │   │ only     │   │ relationships    │    │
     │  │ actor +  │   │ who/     │   │ cites, derives,  │    │
     │  │ glob +   │   │ what/    │   │ supersedes,      │    │
     │  │ ops      │   │ when     │   │ informed-by, ... │    │
     │  └──────────┘   └──────────┘   └──────────────────┘    │
     │                                                        │
     └────────────────────────────────────────────────────────┘
                                 ▲
                                 │ implements
                                 │
     ┌────────────────────────────────────────────────────────┐
     │                    RCOM daemon                         │
     │      (FUSE + HTTP+SSE + peer client, one process)      │
     └────────────────────────────────────────────────────────┘
```

§6 is the new primitive. The rest match the v0.2 reference spec verbatim. Implementation file map:

| Primitive | Code |
|---|---|
| URIs | `src/types.ts` (`parseUri`, `buildUri`) |
| Artifacts | `src/routes/artifacts.ts` |
| Subscriptions | `src/routes/subscriptions.ts` |
| Permissions | `src/permissions.ts` + `src/routes/permissions.ts` |
| Provenance | `src/routes/provenance.ts` |
| Edges | `src/routes/edges.ts` |

---

## 7. What's notable about this architecture

1. **No sync daemon.** The HTTP server and the FUSE mount are inside the same process. They do not talk to each other — they read and write the same state directly.
2. **No cache invalidation.** There is no cache. Reads always hit SQLite; writes always hit SQLite; the in-memory flush queue is a write-coalescer, not a cache, and it is the only source of "pending" state.
3. **Content-addressed everywhere.** Every version is named by its SHA-256. Replication is "do I have this hash? no? fetch it." Integrity checking is hash recomputation.
4. **Peer sync is a trusted path, separate from the HTTP permission layer.** `sync.ts` writes directly to the DB, preserving original authorship. Peers authenticate to each other via normal actor grants. A daemon decides independently whom to trust as a peer.
5. **Provenance is inseparable from operation.** You cannot read or write without recording it. The audit log is not a feature — it is part of the type signature of every operation.
6. **Extensions are additive.** Adding §6 edges required adding a table, a router, and a few SSE event types. The v0.2 contract is untouched. Future extensions (classification labels, ABAC policy hooks) will work the same way.

---

## 8. Where to read the code

If you want to trace through the hero flow in §2, these are the files in order:

1. `proto/src/fuse/mount.ts` → `write()`, `release()` — the entry point of a save
2. `proto/src/flushqueue.ts` → `enqueue()`, `commitNow()` — debounce and commit
3. `proto/src/fuse/mount.ts` → `commitFlush()` — blob write, version row, event emit
4. `proto/src/events.ts` → `EventBus.emit()` — one-liner fanout
5. `proto/src/routes/subscriptions.ts` → `/subscriptions/stream` — SSE with loop filter
6. `proto/src/peer.ts` → SSE reader + `applyRemoteEvent` dispatcher
7. `proto/src/sync.ts` → `applyRemoteEvent()` — direct-write path, preserves author

Seven files. ~900 lines of code between them. The entire "file save → network → remote file appears" path lives there.

---

*See also: `RCOM_UNIFIED_DAEMON.md` for what was built and what comes next. `RCOM_FORMAT.md` for the Phase 1 format work that this inherits. `drafts/spec_edges_addition.md` for the full §6 protocol proposal.*
