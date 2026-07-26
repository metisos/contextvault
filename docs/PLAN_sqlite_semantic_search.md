# PLAN: Semantic search for local/SQLite vaults + v0.5.0 bug fixes + release

**Status:** DRAFT — awaiting sign-off
**Date:** 2026-07-26
**Motivation:** Local vaults (the OSS product, and the client's existing install) are keyword-only: `SqliteStorageProvider` never persists embeddings and rejects `vector`/`hybrid` modes, while the full semantic layer (Nomic 768-dim + cosine + RRF) lives only in the private cloud plugin's Mongo path. Separately, a fresh-install smoke of published `@metisos/contextvault` 0.5.0 (2026-07-26, see `.rosetta/notes.md`) found three real bugs that must ship in the same release.

## Scope

1. Hybrid (BM25 + vector RRF) search in the SQLite path — feature parity with the Mongo path's retrieval model.
2. Fix the three v0.5.0 bugs (fresh-install `daemon_not_found`, CLI URI-in-path 404s, agent `org_not_found` fallback).
3. Backfill for existing vaults + auto-upgrade path for machines already running Context Vault.
4. npm release: `contextvault-daemon` 0.3.0, `@metisos/contextvault` 0.6.0.

Non-goals: ANN indexes (linear cosine is fine at local scale, same as the Mongo decision), Mongo-path changes, web UI changes.

## Phase 0 — v0.5.0 bug fixes (CLI + daemon)

| Fix | File(s) | Change |
|---|---|---|
| Fresh-install `daemon_not_found` | `cli/src/commands/daemon.ts` + `proto/package.json` | `resolveDaemonBin`: resolve bare `"contextvault-daemon"` (lands on `dist/index.js`, which *is* the bin) instead of `"contextvault-daemon/package.json"`, which the daemon's `exports` map blocks. Belt-and-suspenders: also add `"./package.json": "./package.json"` to the daemon's exports. |
| CLI URI-in-path 404s | `cli/src/commands/{cat,push,push-folder,watch}.ts` | The daemon only serves `GET/PUT /artifacts?uri=...`. Switch all four call sites from `/artifacts/<encoded-uri>` to `?uri=` query form. Fixes `cv cat` (always broken), `cv push --force` update path, `cv push-folder` update path, and the long-flagged `cv watch` re-sync bug. |
| Agent `org_not_found: ws-demo-acme` | `proto/src/middleware/org.ts` | Org resolution order becomes: explicit `?org_id=`/`X-Org-Id` → **`req.auth.orgId` (API-key bound workspace)** → user's own org → `defaultOrgId`. Explicit header still wins; the key-vs-request mismatch check further down is unchanged. |
| Cosmetic | `cli/src/commands/{push,agent}.ts` | Fix "undefined bytes" in push output; add `-H "X-Org-Id: <ws>"` to the example curl `cv agent register` prints. |

## Phase 1 — embedding persistence (daemon, schema V8)

- **V8 migration** in `proto/src/db.ts` (same `user_version`-gated idempotent pattern as V2–V7): `versions` gains `embedding BLOB` (Float32Array(768) little-endian bytes, L2-normalized) and `semantic_text TEXT` (the exact string that was embedded, for staleness checks). No index — retrieval is a linear scan, per the established in-process-cosine decision.
- **Wiring:** `proto/src/index.ts` constructs the EmbedProvider (existing `makeEmbedProvider()`, `EMBED_BACKEND=nomic` default) and passes it to `SqliteStorageProvider`. Provider stores it as an optional dep — daemon boots and works fully without it.
- **Write path:** embedding is computed **asynchronously post-commit** (in-process queue, one doc at a time) so writes stay fast and the first-ever model load (~90 MB download to the transformers cache, one-time) never blocks a write. Document text = same composition the Mongo path embeds (`search_document:` prefix, name + headline + extract). Failures log a warning and leave `embedding` NULL — search degrades per-document, never errors.
- **New `EMBED_BACKEND=test`** (`proto/src/embed/`): deterministic hash-based vectors, no model download — for CI/smoke.

## Phase 2 — hybrid search (SQLite provider)

- New backend-agnostic `proto/src/storage/rrf.ts` — RRF fusion (k=60) extracted so the cloud plugin can converge on it later.
- `SqliteStorageProvider.search`:
  - `keyword` — unchanged (FTS5 BM25).
  - `vector` — embed the query (`search_query:` prefix), cosine over all non-NULL embeddings (workspace-scoped, latest version per URI, deleted excluded).
  - `hybrid` — RRF of the two lanes; **permission filter applied after fusion** (same as Mongo).
  - Drop the `UnsupportedModeError` throw. If the embed backend is `noop`/unavailable or query embedding fails → fall back to keyword and log once. The route's response `mode` field already reports what actually ran.
  - SQLite default mode stays `keyword` (no cost surprise); Mongo default stays `hybrid`.

## Phase 3 — backfill + upgrade path for existing vaults

- **Split-leftover cleanup:** current `proto/scripts/backfill-embeddings.ts` imports `mongodb` from the OSS package — move it to `cloud/scripts/`, and write a new SQLite version in its place (`--data-dir`, `--batch`, `--dry-run`, idempotent: only rows where `embedding IS NULL OR semantic_text != current text`).
- **Auto-backfill on boot:** local daemon runs the backfill lazily in the background (throttled, lowest priority, resumable). Net effect for the client machine: `npm update -g @metisos/contextvault` + `cv local stop` + `cv init` → V8 migration runs, existing docs embed themselves, hybrid search just starts working. No manual step.

## Phase 4 — verification

1. Unit: RRF fusion, Float32↔BLOB round-trip, staleness re-embed logic.
2. `daemon-local-smoke.ts` extended (with `EMBED_BACKEND=test`): push → hybrid search returns semantically-adjacent doc keyword-search misses; mode degradation when backend=noop; V7→V8 migration on a copied fixture DB.
3. Full regression: unit + local + sqlite smokes; mongo smokes via the cloud plugin dev fallback (proving the provider-interface change breaks nothing).
4. **Pack-and-install smoke** (new, would have caught the 0.5.0 fresh-install bug): `npm pack` all packages → install tarballs into an isolated prefix/HOME → run `init → push → search (hybrid) → cat → agent register → agent curl WITHOUT X-Org-Id (must now work) → watch re-sync a changed file → local stop`. This becomes a release-gate script (`cli/scripts/fresh-install-smoke.sh`).

## Phase 5 — release + docs

- **Versions:** `contextvault-daemon` 0.2.0 → **0.3.0** (schema + feature); `@metisos/contextvault` 0.5.0 → **0.6.0**; `contextvault-client` bumped only if SDK search types change (likely 0.6.0 → 0.6.1 for the mode enum passthrough). Flip `file:` deps to version ranges; publish order client → daemon → cli; rebuild `cloud/` against daemon 0.3.0 and redeploy the cloud daemon (webhook path).
- **Docs:** strip the three workaround callouts from `docs/GUIDE_local_vault.md` and add a Semantic Search section (model download note, `EMBED_BACKEND`, hybrid examples). Update ROSETTA (tech-stack line "SQLite path is FTS5-only" and the storage-provider module) + `.rosetta/notes.md`.
- **Client machine update recipe** (goes in the guide): `npm update -g @metisos/contextvault && cv local stop && cv init` — migration and backfill are automatic.

## Decisions taken inline (flag if you disagree)

- Embeddings **on by default** for local vaults (`EMBED_BACKEND=nomic`), with graceful degradation and `noop` opt-out — the one-time ~90 MB model download is the only cost, and a semantic vault is the product promise.
- Async post-commit embedding rather than blocking writes.
- Auto-backfill on boot rather than manual-script-only.

## Risks

- `@xenova/transformers` is an optionalDependency — on machines where its native install failed, backend silently degrades to keyword. Mitigation: `/health` reports the active embed backend; guide documents it.
- Model download on first embed needs network; air-gapped installs stay keyword-only until the cache is seeded. Documented, not solved.
- V8 migration on large existing vaults is instant (two `ALTER TABLE ADD COLUMN`s); backfill cost is the embed time itself (~1–2 s/doc CPU), which is why it's backgrounded.
