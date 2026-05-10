# Revised: newprd.md §2 "Three Moving Parts"

**Change:** The original §2 describes Graph Engine *calling* ContextSync across a layer boundary. This revision collapses them into one daemon. "File sync and context sync become one."

---

## 2. The Architecture

RCOM is one local daemon that speaks two things at once: a filesystem (to the humans on this machine) and a ContextSync node (to every other machine and agent).

```
       ON THIS MACHINE                 |       OTHER MACHINES / AGENTS
                                        |
  +-----------------+  +-------------+  |   +---------------------------+
  |  Apps, humans   |  |   Agents    |  |   |  Peer RCOM daemons        |
  |  (VS Code, CLI) |  |  (in-proc)  |  |   |  Remote CS clients        |
  +--------+--------+  +------+------+  |   +-------------+-------------+
           |                  |         |                 |
           | POSIX syscalls   | local   |                 | HTTP + SSE
           |                  | API     |                 | (ContextSync v0.3)
           v                  v         |                 v
  +---------------------------------+   |    +------------------------+
  |          RCOM daemon            |<--+--->|   RCOM daemon (peer)   |
  |                                 |   |    +------------------------+
  |  FUSE  |  Graph API  |  CS HTTP |   |
  +---------------------------------+   |
  |   Unified local store (one set  |   |
  |   of files, one index, one DB)  |   |
  |                                 |   |
  |  .rcom/                         |   |
  |    objects/ (content-addr)      |   |
  |    refs/    (uri -> hash)       |   |
  |    edges.sqlite  (§6 protocol)  |   |
  |    index.sqlite  (FTS, tags)    |   |
  |    versions.sqlite (version DAG)|   |
  |    perms.sqlite  (ACL)          |   |
  |    provenance.sqlite (append)   |   |
  +---------------------------------+
```

Two interfaces, one store. The FUSE mount and the ContextSync HTTP API are different read/write paths into the same blobs, the same index, the same version DAG, the same permission table, the same provenance log. A FUSE write creates a ContextSync version. A ContextSync SSE-pushed update materializes as a changed file under the mount. There is no gateway, no delegation, no sync daemon. There is one daemon.

### The three interfaces

**FUSE mount (POSIX).** Humans see a normal directory tree. A write syscall triggers: version record → SHA-256 hash → blob write → provenance entry → SSE event to peers. A read syscall triggers: ACL check → blob read → provenance entry. Latency target: < 50ms over native FS.

**Graph API (in-process).** Agents embedded in the daemon call typed methods: `refs_out`, `refs_in`, `neighbors`, `query`, `create`, `link`, `unlink`. No network hop. Reads the same SQLite indexes. Edges are the §6 ContextSync primitive, not artifact metadata.

**ContextSync HTTP + SSE (network).** Peer daemons and external clients speak the v0.3 protocol: artifact CRUD, version diff, edge CRUD, change subscriptions. This is the sync layer and the external integration surface.

### What this unification buys

- **No dual truth.** There is no "graph engine version" and "ContextSync version" that could diverge. One version graph.
- **Offline trivially.** FUSE keeps working when the network drops. Writes queue as local versions. When connectivity returns, they stream out over SSE like any other push.
- **Peer-to-peer, not client-server.** Every mounted machine is a full ContextSync node. The whitepaper's "single-server deployment" constraint dissolves.
- **The FUSE mount is a rendering of the protocol.** Deleting the mount does not lose data. Remounting elsewhere reconstructs the tree from the object store.

### What's deliberately NOT here

- No separate "sync daemon." The HTTP server is part of the same process.
- No "cache coherency" problem between layers — there are no layers to keep coherent.
- No tiers, no auto-loading (unchanged from newprd v1).

---

## Delta from the original §2

| Original §2 | Revised §2 |
|---|---|
| Three layers: FUSE / Graph Engine / ContextSync | Three *interfaces* on one daemon |
| Graph engine *delegates* to ContextSync | Graph engine *is* the local ContextSync node |
| ContextSync is an external dependency | ContextSync is the wire protocol spoken between daemons |
| Edges live in artifact metadata (`refs:` field) | Edges are the §6 ContextSync primitive — first-class |
| "ctx:// URI links to ContextSync record" | ctx:// URI is the artifact's address, served by this daemon |

The §3 ("What a Node Is") section still stands — YAML front-matter + body is the artifact payload format. The `refs:` field is dropped; edges move to the §6 edges primitive.
