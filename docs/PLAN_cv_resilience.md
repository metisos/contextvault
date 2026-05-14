# PLAN — Context Vault resilience for multi-agent consumers

**Status:** Signed off 2026-05-14. Implementation queued.
**Scope:** New `client/` workspace (`contextvault-client` npm package — folds in the existing `cli/`), the daemon HTTP surface (`proto/src/routes/*`), and the agentpattern tool wrappers (`/root/agentpattern/lib/agent/tools/contextvault.ts`). No schema migrations, no UI changes.

## Motivation

The HTTP API is the *protocol* between Context Vault and every external consumer — MetisOS Operators today, third-party agents tomorrow. The cv_push edit bug and the actor-name bug were both symptoms of the same deeper issue: **the daemon's TypeScript types are not the same artifact as the wire contract.** Internal callers (chat.ts, the dashboard) use the types and never see the JSON drift; external callers reverse-engineer the JSON and discover the gaps the hard way.

Five concrete pain points seen in the last two weeks:

1. **`cv_push` only POSTed** → 409 on edit, LLM generated a new URI, "Titan can't edit documents." Fixed 2026-05-14.
2. **Operators showed up by `actor_id` in the dashboard** → `projectGrants()` seeded the actors row with `name = actor_id`. Fixed 2026-05-14.
3. **Catalog field-name drift** — `GET /api/cv/catalog` returns `departments[].name` not `.dept`; `/catalog/folder/:path` returns `subfolders` not `folders`; `GET /artifacts?uri=` returns nested `{artifact, version, content}` not flat. Cost a full agentpattern session last week ([rosetta gotcha, 2026-05-13](../ROSETTA.md#gotchas)).
4. **Tool-routing burned by description-driven LLM choice** — `cv_read` said "use AFTER cv_search," LLM never invoked cv_read directly. Cost an entire production debug round before output-level nudges fixed it.
5. **Error envelopes are inconsistent** — some routes return `{error, reason}`, the upstream daemon sometimes returns plain text the proxy passes through, and Titan paraphrased everything as "not connected." Required the `"Context Vault IS connected — this is a <X>-side error"` workaround.

Today (2026-05-14) these were patched one-by-one. The plan below addresses the *category* so the next agent integrator doesn't rediscover them.

## Approach

Five parts, ordered by payoff per risk. Each is independently shippable.

### Part A — Typed client package (`@metisos/contextvault-client`)

The single highest-leverage change. One npm package, one source of truth for request/response shapes, consumed by every CV caller.

**Layout:**
```
client/                         (new npm workspace, replaces cli/)
├── src/
│   ├── sdk/
│   │   ├── index.ts            # Public SDK exports
│   │   ├── client.ts           # Class CVClient(opts: {baseUrl, token, workspaceId, fetch?})
│   │   ├── catalog.ts          # listWorkspaceRoot / listDept / listFolder
│   │   ├── artifacts.ts        # get / create / update / save (upsert) / delete / move / history / neighborhood
│   │   ├── search.ts           # search
│   │   ├── workers.ts          # listOperators / listAgents / listWorkers
│   │   ├── edges.ts            # listAll / create / delete
│   │   ├── provenance.ts       # forUri
│   │   ├── chat.ts             # send / history
│   │   ├── subscriptions.ts    # stream() — returns AsyncIterable<ChangeEvent>
│   │   ├── schemas.ts          # All Zod schemas — source of truth for OpenAPI too
│   │   ├── types.ts            # Inferred types — exported
│   │   └── errors.ts           # CVError class + sub-types
│   └── cli/
│       ├── index.ts            # bin entrypoint — shebang'd
│       ├── commands/           # login, whoami, workspaces, use, ls, cat, push, push-folder, watch, agent, daemon, menu
│       └── lib/                # banner, config, prompts — same UX as today's contextvault-cli
├── package.json                # name: contextvault-client, bin: { cv: dist/cli/index.js }
├── tsup.config.ts              # builds sdk/index.js (library) + cli/index.js (bin) in one pass
├── tsconfig.json
└── README.md                   # Documents BOTH the SDK and the CLI — single integration entry point
```

**Design points:**
- **Wire types are the source of truth** — `proto/src/types.ts` and `proto/web/lib/types.ts` will *import from* `@metisos/contextvault-client`, not duplicate. The daemon's routes will use the same types for response payloads.
- **One semantic per operation.** `client.artifacts.save(uri, content, opts?)` is an upsert (POST + 409 → PUT) — same fix we made in `cvPush` today, but now everyone gets it. `create()` and `update()` exist as primitives for callers that want strict semantics.
- **Typed errors.** Every method throws a `CVError` subclass: `CVAuthError`, `CVNotFoundError`, `CVConflictError`, `CVValidationError`, `CVServerError`, `CVNetworkError`. Each carries `{status, code, reason, retryable: boolean}`. No more parsing strings.
- **No state.** Stateless client = trivially safe in serverless / multi-tenant runtimes. Workspace selection is per-call or via a constructor default.
- **`fetch` is injectable** so it works in Node, Next edge, browsers, Cloudflare Workers — same package, no environment-specific builds.

**Migration:**
1. **CLI fold-in.** `cli/src/lib/client.ts`'s ~80 lines of hand-rolled fetch wrappers disappear — the CLI commands import the SDK directly from sibling `src/sdk/`. The `cli/` workspace is removed; its `dist/*.tgz` tarball is superseded by `client/dist/*.tgz`. Existing `~/.contextvault/credentials.json` and `~/.contextvault/watch/*` formats are preserved (the CLI commands themselves don't change semantics).
2. agentpattern's `lib/agent/tools/contextvault.ts` currently ~380 lines, half of which is the same fetch+parse pattern. Replace with thin wrappers that translate `ToolResult` ↔ SDK calls. Drops ~150 lines.
3. The dashboard's `proto/web/lib/api.ts` is the same story. Drops ~100 lines.

**Risk:** introducing a workspace means daemon's build pipeline needs an extra step. Verified low: tsup or tsc + a build script. The CLI already has tsup.

### Part B — OpenAPI spec + generation

Adjacent to Part A. Hand-writing a TypeScript client is fine for our consumers, but agents we don't own (anyone outside MetisOS) need a language-neutral contract.

**Approach:** Annotate routes with [zod](https://zod.dev) or [TypeBox](https://github.com/sinclairzx81/typebox) schemas; emit OpenAPI 3.1 via `@asteasolutions/zod-to-openapi`. Serve at `GET /openapi.json`. Publish a static `https://contextvault.metisos.co/openapi.json` so anyone can codegen a client.

**Scope ladder:**
- Phase B.1: artifacts + catalog + search routes (the agent-facing surface).
- Phase B.2: workers, edges, provenance, chat, subscriptions.
- Phase B.3: API-key admin, members, invites (less external, may stay private).

The `@metisos/contextvault-client` from Part A is *not* codegen — it's hand-written for ergonomics. The OpenAPI is the parallel machine-readable contract. They share Zod schemas as the single source of truth.

**Risk:** Zod adoption touches every route. Mitigate by introducing it route-by-route, with a passthrough adapter for un-migrated routes.

### Part C — Idempotency keys on writes

Every `POST /artifacts`, `PUT /artifacts`, `POST /artifacts/move`, `POST /edges`, `DELETE /artifacts` should accept a header `Idempotency-Key: <agent-supplied-uuid>`. Daemon stores `{key, response_body, response_status, created_at}` for 24h keyed on `(actor_id, key)`. Duplicate calls return the cached response without re-executing.

**Why this matters for agents:** a network blip after the daemon wrote v3 but before the response reached Titan currently leads to a retry that creates v4. With idempotency, the retry returns the cached v3 response. Same applies to edge creates, deletes.

**Storage:** new SQLite table `idempotency_keys(actor_id, key, response_status, response_body, created_at)`, primary key `(actor_id, key)`. ~50 lines of middleware in `proto/src/middleware/idempotency.ts`. Sweep rows >24h via a `setInterval` in `index.ts`.

**Risk:** Low. Opt-in via header; existing clients unaffected. Documented in OpenAPI / client SDK as the recommended pattern for agents.

### Part D — Optimistic concurrency on PUT

Two agents editing the same artifact at the same time today = last-writer-wins. PUT body becomes the head, prior version is buried. Fix: `If-Match: <head_version>` header on `PUT /artifacts`. Daemon checks `art.head_version === parseInt(If-Match)` before applying; mismatch returns `412 Precondition Failed` with the current head_version so the agent can refetch + retry.

**Compatibility:** if `If-Match` absent, behavior unchanged (last-writer-wins). Opt-in. The client SDK's `update()` will set it automatically by reading the current head before PUT, surfaceable as a `force: true` opt-out for callers that want last-writer-wins.

**Risk:** Low — opt-in. Useful for the auto-retry-after-refetch loop the client SDK can encode for callers.

### Part E — Error envelope consistency

Single error shape across the daemon:

```json
{
  "error": "<machine_code>",
  "code": "<machine_code>",
  "message": "<human reason>",
  "status": 409,
  "retryable": false,
  "context": { ... optional structured details ... }
}
```

Today some routes return `{error, reason}`, some return plain text, the proxy at `proto/web/app/api/cv/[...path]/route.ts` passes upstream bodies through unchanged. Standardize via an `errorResponse(res, code, message, status, ctx?)` helper in `proto/src/lib/errors.ts`; replace every `res.status(N).json({error: ..., reason: ...})` call. The agentpattern proxy gets a small adapter that preserves the shape.

**Risk:** Touch surface is large (~40 call sites) but mechanical. Lint rule (`no-direct-error-response`) enforces no regressions. Existing consumers should be tolerant — current `{error}` field is preserved.

## Order of operations

1. **Part A first** (typed client). Pays back immediately — every internal caller gets the same shape, and the next bug-fix only needs to land in one place. Estimate: 1–2 sessions for client package + dashboard migration; agentpattern + CLI migrations are independent follow-ups.
2. **Part E (error envelopes)** alongside A — the SDK's error mapping needs a stable shape on the wire.
3. **Part C (idempotency)** — small surface, big resilience win, no breaking change.
4. **Part B (OpenAPI)** — once the routes are using Zod schemas (which Part E + A both push toward), the spec falls out.
5. **Part D (optimistic concurrency)** last — niche today, important once we have >2 agents editing simultaneously.

## What's explicitly out of scope

- **WebSocket transport.** SSE works fine; no demand from agents.
- **Versioned URLs (`/v1/...`).** The single-version daemon is fine until we have an actual breaking change. Add `Accept: application/vnd.contextvault.v2+json` lazily, not eagerly.
- **gRPC.** Overkill; HTTP+JSON is fine for an artifact-CRUD substrate.
- **Auth changes.** Firebase + `cv_*` tokens are working. Out of scope for this plan.
- **CLI rebrand as the primary interface for DOs.** Already discussed and rejected (DOs run server-side; CLI is a UX surface for humans).

## Decisions (signed off 2026-05-14)

1. **Inside this repo.** New top-level `client/` workspace, sibling to `proto/` and `cli/`. Single source of truth, shared types across packages.
2. **Package name: `contextvault-client`** (unscoped). Matches the existing `contextvault-daemon` / `contextvault-cli` naming. No npm scope — keeps the brand cohesive.
3. **One package, two consumer modes.** Per "the same npm package should make it human-usable and AI-usable":
   - **Library export** — `import { CVClient } from "contextvault-client"` for programmatic use (DO tools, dashboards, any agent).
   - **Bin export** — `bin: { cv: "./dist/cli.js" }` so `npm i -g contextvault-client` gives humans the `cv` command directly.
   - **Consequence:** the existing `cli/` workspace (currently `contextvault-cli`) gets folded into `client/`. The CLI becomes a thin layer over the SDK. The `contextvault-cli` npm name is deprecated in favor of `contextvault-client`. Since neither package has shipped to npm yet (tarballs built but publish gated on token), this is a free migration.
4. **Zod** for schema definition. Familiar to most TS engineers, well-supported in the OpenAPI ecosystem (`@asteasolutions/zod-to-openapi`), and the runtime weight is acceptable for a daemon-side dep.
5. **Land Part A first as one PR, migrate consumers in follow-up PRs.** Order: (a) `client/` package + CLI fold-in, (b) dashboard migration, (c) agentpattern tool migration, (d) daemon route adoption of shared Zod schemas. Smaller diffs, independent rollbacks.
6. **Public on npm.** `contextvault-client` is the canonical SDK for any integrator. The package's README is the public-facing "how to talk to Context Vault" doc.

## Smoke / verification per part

- **A:** Cross-app smoke (`proto/scripts/cross-app-smoke.ts`) refactored to use the SDK; exit 0 = green. Add unit tests for upsert (POST + 409 → PUT path) and error mapping.
- **B:** `curl https://contextvault.metisos.co/openapi.json | jq` returns a valid spec; `npx @openapitools/openapi-generator-cli generate -i ./openapi.json -g typescript-fetch` produces a working client.
- **C:** Integration test: POST artifact with `Idempotency-Key: X`, repeat with same key, assert second response is byte-identical without DB-side duplication.
- **D:** Integration test: two PUT requests with stale `If-Match`, second returns 412.
- **E:** Lint passes; daemon smoke (`curl -i ...`) returns the unified shape on every error path.

---

<!-- Date: 2026-05-14 -->
<!-- Author: claude-opus-4-7 + Christian Johnson -->
<!-- Driven by: the cv_push edit bug + the actor-name bug both being symptoms of "no published contract" -->
