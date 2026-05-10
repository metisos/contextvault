# Module: proto-daemon

> The TypeScript production prototype — single-process daemon that speaks FUSE (POSIX) and HTTP+SSE (ContextSync v0.3) over one unified store. ~2,400 lines, working end-to-end including cross-machine peer sync.

## Status

**Working prototype.** Headline demo verified: save via VS Code on machine A → file appears at the same path under machine B's FUSE mount in ~200ms with `author_id=alex` preserved across the peer hop. UI is rebranded "MetisOS — Context Vault." Drive-style 3-column layout, ~1,400 lines in `ui.ts`.

This is the embodiment of the production design described in `newprd.md`. The thesis it sharpened: **RCOM is the local FUSE-mounted embodiment of ContextSync** — one daemon over one unified store, not two systems with delegation between them.

## File map

| File | Lines | Role |
|------|-------|------|
| `src/index.ts` | 82 | Daemon entrypoint; wires server + flushqueue + FUSE + sync |
| `src/server.ts` | 59 | Express setup, route mounting |
| `src/db.ts` | 90 | SQLite schema + accessors (artifacts, versions, edges, actors, grants, provenance — one DB) |
| `src/blobstore.ts` | 31 | Content-addressed storage; SHA-256, sharded by first 2 hex |
| `src/flushqueue.ts` | 81 | 150ms-debounced atomic write of `(blob, version, edges, provenance, event)` |
| `src/format.ts` | 49 | YAML front-matter + markdown body — port of Phase 1 winning format |
| `src/permissions.ts` | 52 | Default-deny grant evaluation; `can(actor, op, uri)` |
| `src/events.ts` | 19 | In-process event bus |
| `src/peer.ts` | 110 | Peer registry |
| `src/sync.ts` | 113 | Peer-to-peer SSE consumer; direct-writes preserve `author_id` |
| `src/types.ts` | 93 | Shared types |
| `src/ui.ts` | 1411 | Single-page browser UI (3-column Drive-style) |
| `src/fuse/mount.ts` | 488 | FUSE syscall handlers (read, write, readdir, getattr, ...) |
| `src/fuse/pathmap.ts` | 64 | Path → `ctx://` URI resolution |
| `src/fuse/fuse.d.ts` | 67 | FUSE typings |
| `src/routes/artifacts.ts` | 227 | `POST /artifacts` (text or `content_b64` for binary), `GET /artifacts/...` |
| `src/routes/edges.ts` | 170 | Typed-edge CRUD |
| `src/routes/chat.ts` | 349 | `metis-chat-agent` — covered in `proto-operators` module |
| `src/routes/subscriptions.ts` | 50 | SSE feed; pattern subscriptions (artifact / domain / global) |
| `src/routes/provenance.ts` | 31 | Read provenance for an artifact |
| `src/routes/actors.ts` | 45 | Actor registration |
| `src/routes/permissions.ts` | 39 | Grant CRUD |
| `examples/start-demo.sh` | — | Boot daemon and open the UI |
| `examples/seed-metisos-org.sh` | — | Seed 20 artifacts / 7 domains / 27 typed edges (coherent narrative) |
| `examples/two-daemons.sh` | — | Spin up two peers for sync demo |
| `examples/fuse-two-daemons.sh` | — | Two peers, both FUSE-mounted |

## The atomic write fan-out (the key code path)

Anything that creates or updates an artifact — FUSE syscall, HTTP POST, chat-agent tool call — flows through this:

```
input → flushqueue (150ms debounce, coalesces rapid writes from VS Code etc.)
      → blobstore.put(content)             # SHA-256, atomic file write
      → db.tx { insert version, insert edges, insert provenance }
      → events.emit({uri, op, version})
      → routes/subscriptions  ─SSE─→  browser UI, Operators
                              ─SSE─→  peer/sync.ts on remote daemon
                                            └─ direct-write same path
```

`docs/RCOM_ARCHITECTURE.md` §8 has the prose walkthrough.

## Storage layout on disk

```
<vault-root>/
├── ctx.sqlite             # all metadata in one DB
├── objects/
│   ├── ab/abcd1234...     # blobs, sharded by first 2 hex of SHA-256
│   └── cd/cdef5678...
└── (FUSE mount overlays a virtual hierarchy here)
```

`ctx.sqlite` tables: `artifacts`, `versions`, `edges`, `actors`, `grants`, `provenance`. All indexes are rebuildable from `objects/` + the version DAG.

## Conventions specific to the daemon

- **One DB, one process.** Don't propose splitting metadata across multiple SQLite files or separating ContextSync into its own service. The unification is the point.
- **`ctx://` URIs persist across renames.** The URI is the identity; the path is presentation.
- **Default-deny.** `can(actor, op, uri)` runs before every read and write — including FUSE syscalls. A FUSE read by an actor without a grant returns EACCES, not silent failure.
- **Edges live in their own table, not in artifact metadata.** This was a deliberate choice; don't migrate edges into front-matter even though it would resemble `docs/RCOM_FORMAT.md`'s shape.
- **Provenance is append-only.** Never `UPDATE` or `DELETE` from `provenance`.

## Gotchas

- **`ui.ts` is 1,411 lines of inline HTML/CSS/JS** in a TS string. Searching for UI behavior means grepping inside that one file.
- **FUSE requires root or `user_allow_other`** on Linux. `examples/fuse-*.sh` assumes root.
- **The 150ms flushqueue debounce matters for VS Code.** VS Code does atomic-rename on save (write to tmpfile, unlink target, rename) — without debouncing, you get spurious version churn. Don't lower it without testing.
- **Peer sync is direct-write, not log-replay.** The receiving peer applies the version directly; there's no CRDT or operational transform yet. Conflict handling (the "conflict node" idea in `newprd.md` §4.3) is **not yet implemented**.
- **Two PRDs live in the repo root.** Always cross-check against `newprd.md`, not `prd.md`.
- **The typed-edges extension is a DRAFT proposal** to ContextSync — see `drafts/spec_edges_addition.md`. The prototype implements it; the public spec at `github.com/metisos/contextsync-protocol` is v0.2 and doesn't include it yet.
