# Proposed SPEC v0.3 addition: §6 Typed Edges

**Status:** Draft for review
**Authors:** Christian Johnson (proposer), Claude (drafter)
**Relative to:** SPEC.md v0.2 (metisos/contextsync-protocol)

---

## Motivation

ContextSync v0.2 defines five primitives — artifacts, versions, subscriptions, permissions, provenance. None of them answer: "what does this artifact relate to, and how?"

Organizations express knowledge structurally. A design document **implements** an ADR. A postmortem **informs** a new policy. A report **cites** three datasets. Without a primitive for these relationships, every implementer reinvents the wheel in artifact metadata, breaking interoperability.

The proposal is a sixth primitive: **typed directed edges between `ctx://` URIs**, first-class in the protocol.

---

## 6. Typed Edges

### 6.1 Model

An edge is a three-tuple plus metadata:

```
(source_uri, edge_type, target_uri)
+ author, created_at, optional summary
```

- `source_uri` and `target_uri` are valid `ctx://` URIs. They may reference artifacts in different orgs or domains.
- `edge_type` is a string. The protocol does not enumerate types — organizations define their own vocabulary. A conventional starter set is in §6.5.
- Edges are uniquely identified by `(source_uri, edge_type, target_uri)`. Duplicates are idempotent (creating the same edge twice returns the existing edge).

Edges are **not** stored in artifact payloads. They are independent records with their own lifecycle, permissions, and provenance.

### 6.2 Lifecycle

#### Create

```
POST /edges
Content-Type: application/json
X-Actor-Id: {actor_id}

{
  "source_uri": "ctx://acme/engineering/auth-design",
  "target_uri": "ctx://acme/compliance/data-retention",
  "edge_type": "cites",
  "summary": "design references retention requirements"
}
```

Response: `201 Created`

```json
{
  "edge": {
    "source_uri": "...",
    "target_uri": "...",
    "edge_type": "cites",
    "author": "human-alex-chen",
    "created_at": "2026-04-24T17:30:00Z",
    "summary": "..."
  }
}
```

Emits `change_event` type `edge.created` to subscribers of either endpoint.
Logs provenance with operation `edge_write` on the source URI.

**Permission:** requires `write` on `source_uri`. The target does not need to grant anything — this matches real-world citation: any author can cite any public work.

#### Delete

```
DELETE /edges?source={uri}&type={type}&target={uri}
X-Actor-Id: {actor_id}
```

Hard delete (edges are cheap; versioning them is noise). Emits `edge.removed`. Logs provenance with operation `edge_write` on source.

**Permission:** `write` on `source_uri`.

#### Query — outbound

```
GET /edges?source={uri}[&type={type}]
```

Returns edges where `source_uri` matches. Optional type filter.

#### Query — inbound

```
GET /edges?target={uri}[&type={type}]
```

Returns edges where `target_uri` matches. This is how an artifact discovers what references it.

#### Query — neighborhood

```
GET /edges/neighbors?uri={uri}&hops={n}
```

Returns the transitive edge set within `n` hops of `uri`. Capped server-side (default 256 edges). Hops > 3 are rejected to prevent pathological queries.

### 6.3 Permissions

Edges inherit the default-deny posture of artifacts:

- **Create/delete:** `write` on the source URI.
- **Read:** `read` on the source URI. Inbound queries (`target={uri}`) additionally require `read` on the target — otherwise inbound queries would leak the existence of artifacts the actor cannot read.
- **Neighborhood queries:** returned edges are filtered to those where the actor has `read` on both endpoints.

This means an actor's view of the graph is permission-consistent: if you cannot see the artifact, you cannot see edges pointing at it. This is stricter than "edges are metadata of the source" and prevents provenance leaks, at the cost of some graph completeness.

### 6.4 Provenance

Every edge mutation writes a provenance row on the source URI with operation `edge_write` and a reference to the edge triple. Reads of edges do not write provenance (high volume; low audit value).

### 6.5 Conventional edge types

The protocol does not restrict `edge_type`, but the following are recommended for interoperability. Organizations may extend this set.

| Type | Direction | Meaning |
|---|---|---|
| `cites` | A → B | A references B as a source |
| `derives` | A → B | A is derived/produced from B |
| `supersedes` | A → B | A replaces B |
| `contains` | A → B | A structurally contains B (summaries, collections) |
| `implements` | A → B | A realizes a decision recorded in B |
| `informed-by` | A → B | A was influenced by B |

Organizations SHOULD namespace custom types (`acme.uses-template`, `acme.blocks`) to avoid collision.

### 6.6 Referential integrity

Edges reference URIs, not content hashes. When the target artifact is renamed (URI change not supported in v0.2) or soft-deleted, existing edges remain but return a `target_deleted: true` flag on query. Servers MAY offer a `prune_dangling` admin operation but MUST NOT auto-delete edges when artifacts are soft-deleted — the edge is often the most important provenance signal *after* a delete.

### 6.7 Change subscriptions

Edge events are delivered on the same SSE channel as artifact events. A subscription on `ctx://acme/compliance/*` receives:

- `artifact.created` / `artifact.updated` / `artifact.deleted` for artifacts in compliance
- `edge.created` / `edge.removed` where **either** endpoint matches the pattern

Subscribers wanting only one direction pass `?edge_direction=source|target|both` (default `both`).

---

## 7. Impact on existing primitives

- **§1 URI Scheme:** unchanged.
- **§2 Artifact Lifecycle:** unchanged. Edges do not live in artifact payloads.
- **§3 Actor Model:** unchanged.
- **§4 Permission Model:** add `edge_write` as a derived operation implied by `write` on a URI. Existing grants need no migration.
- **§5 Provenance:** add `edge_write` as a new operation value. Reader clients should tolerate unknown operation strings.

---

## 8. Open questions for review

1. **Versioning edges.** This draft treats edges as unversioned (create/delete only). Alternative: each edge has a `created_version` tying it to the source artifact's version at time of creation, enabling "what did this artifact's graph look like at version N?" Cost: 2–3× storage and a harder query model. Recommend deferring until there's a concrete regulatory use case.

2. **Edge payloads.** Should edges carry a small opaque payload (e.g. a note explaining the relationship)? The `summary` field partially covers this. Arguments both ways; current draft is summary-only.

3. **Cross-org edges.** An edge from `ctx://acme/...` to `ctx://beta/...` requires federation or cross-org trust. The draft allows the URIs syntactically but leaves federation to a later spec. In single-org deployments this is a non-issue.

4. **Edge permissions distinct from artifact permissions.** Some organizations may want "anyone can cite this artifact, only admins can supersede it." This would require per-edge-type permissions. Deferred until demanded; v0.3 keeps it simple (write-on-source is enough).

---

## 9. Why this is the right addition now

- It's the primitive RCOM needs that v0.2 lacks. Every other RCOM concept (content-addressed storage, versioning, perms, provenance, sync) already maps 1:1 to ContextSync.
- It generalizes beyond RCOM. Any agent framework building on ContextSync will want typed relationships — this belongs in the protocol, not in every implementer's metadata.
- It's additive. No breaking changes to v0.2 clients; servers that don't implement §6 return `501 Not Implemented` on edge endpoints.
- The design space is small and well-trodden (RDF, property graphs, git's commit-parent edges). We can ship a minimal v0.3 and extend.
