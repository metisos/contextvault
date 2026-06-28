# Plan — Public repo for Context Vault

**Status:** Draft, awaiting sign-off
**Owner:** Christian
**Date:** 2026-05-11

---

## Why

The landing CTA says "View on GitHub ↗" and the brand promise is **open,
self-hostable, Apache-2.0**. That promise breaks the moment a visitor
clicks the link and hits a private 404. We need a public repo that backs
the pitch: someone reading the landing should be able to clone, run, and
contribute without us in the loop.

But the existing `github.com/metisos/contextvault` is a fused private
repo: the daemon, CLI, AND the SaaS web app + Firebase wiring + npm
deploy config all live in one tree. Flipping the whole thing public
exposes SaaS-only surfaces (cloud auth flows, payment scaffolding when
it lands, multi-tenant org code) that have no reason to be open — and
muddies the contributor experience.

The clean answer: **carve out a focused public repo from the existing
private one**, keep the SaaS private, link from the landing.

---

## What goes in the public repo

Three pillars, matching how a self-hoster actually consumes the product:

### 1. Daemon — `daemon/`
The local server. SQLite + blob store + REST API + SSE. This is the
substance of the product. Today it lives at `proto/src/` and ships as
the `contextvault-daemon` npm package.

Includes:
- All of `src/` (express app, routes, format, retrieval, types, db)
- `dist/` build output (so `npm i -g contextvault-daemon` keeps working)
- Tests + benchmarks (`scripts/`, `examples/`)
- `Dockerfile` + `docker-compose.yml` for the canonical self-host path
- Daemon-specific `.env.example` + `README.md`

### 2. CLI — `cli/`
The user surface. `cv login`, `cv ls`, `cv push`, `cv agent register`,
etc. Already published to npm as `contextvault-cli`.

Includes:
- All of `cli/` from the current repo
- `dist/`, `package.json`, `README.md`, `LICENSE`
- The agent skill (`skills/contextvault-cli.md`)

### 3. Protocol — *link out, don't fork*
The **ContextSync spec** lives at its own repo:
`github.com/metisos/contextsync-protocol`. We link to it from this
repo's README and treat Context Vault as the **reference
implementation**. This matches the positioning: ContextSync is the
open spec, Context Vault is one implementation — both can evolve, both
can have competing implementations, neither owns the other.

What this repo carries instead:
- `docs/protocol.md` — a thin overview ("what is ContextSync, where
  Context Vault diverges, link to the spec for normative text")
- A `Spec compliance` section in the daemon README that links the
  endpoints to the matching spec sections

What this repo does **not** carry:
- A duplicated spec tree — exactly one source of truth
- Drafts of in-flight protocol changes — those PR against the protocol
  repo

(Separate task that's adjacent but not blocking: refresh
contextsync-protocol to current state — drafts in `drafts/` like
typed edges and the unified daemon arch should land there, not here.
Tracked as an "open question" below.)

### 4. Docs — `docs/`
Self-host walkthrough, architecture diagrams, FAQ. The two existing
docs in private — `docs/SELFHOST.md` and the CLI README — get joined by:

- `docs/quickstart.md` — 5-minute "run a daemon, push your first
  artifact, register an agent" walkthrough
- `docs/architecture.md` — the diagram from `newprd.md`, simplified
- `docs/self-hosting.md` — production install (systemd unit, Docker,
  nginx vhost — anonymized)
- `docs/contributing.md` — how to set up, test, file an issue
- `docs/faq.md` — the "why not RAG" doc that already exists

### 5. Community surface
The standard files that signal "we mean this is open":

- `LICENSE` — Apache-2.0 (currently claimed but missing from the repo
  root — easy fix)
- `README.md` — landing-page-quality top-level pitch + quickstart
- `CONTRIBUTING.md` — issue process, PR style, where to ask
- `CODE_OF_CONDUCT.md` — Contributor Covenant
- `SECURITY.md` — how to report a vuln (security@metisos.co or
  GitHub Security Advisories)
- `.github/ISSUE_TEMPLATE/` — bug + feature templates
- `.github/PULL_REQUEST_TEMPLATE.md`
- `.github/workflows/ci.yml` — build + test on every PR

---

## What stays private

Everything below moves to (or remains in) a separate private repo —
working name `contextvault-cloud` — that hosts the metisos.co SaaS:

- `web/` — the Next.js dashboard (Firebase-tied, multi-tenant)
- `deploy/` — webhook handler, start scripts, systemd units (already
  lives outside the proto repo; mentioning for clarity)
- Firebase config, Firestore indexes, Admin SDK keys
- Anything tied to the contextvault.metisos.co domain specifically
  (org provisioning, member emails via Resend, Stripe when it lands)
- Internal docs and screenshots (`drafts/`, `OneDrive/`, ad-hoc PNGs)
- The production seed scripts that reference real workspace IDs

The line: **if you can self-host without it, it's public. If it only
makes sense inside metisos.co, it's private.**

---

## Repository strategy

Three plausible ways to organize this. Picking one is the main decision.

### Option A — One public repo, monorepo (recommended)

`github.com/metisos/contextvault` (made public after carve-out)
```
contextvault/
  daemon/           ← from proto/src + dist + package.json
  cli/              ← from cli/
  protocol/         ← extracted spec
  docs/             ← user-facing docs
  examples/
  Dockerfile
  docker-compose.yml
  LICENSE
  README.md
  CONTRIBUTING.md
  ...
```

Pros:
- One link from the landing
- One issue tracker, one stars count, one discussion forum
- npm packages still publish from subdirs (already works)
- Easy for a contributor to grok the whole thing

Cons:
- npm package consumers see a bigger checkout than they need
- CI lanes have to branch (build daemon vs. CLI vs. protocol-only PRs)

### Option B — Three separate public repos

- `github.com/metisos/contextvault-daemon`
- `github.com/metisos/contextvault-cli`
- `github.com/metisos/contextsync-protocol` (already exists)

Pros:
- Clean package/repo 1:1 mapping
- Each has tight scope and CI

Cons:
- Cross-cutting changes need three PRs
- Contributors have to find three repos
- Three READMEs to keep in sync
- The landing has to pick one link or maintain a meta-page

### Option C — Public monorepo + private SaaS overlay

`github.com/metisos/contextvault` (public, as Option A)
`github.com/metisos/contextvault-cloud` (private, the web + SaaS-only
glue, depends on the public packages from npm)

Pros:
- Public repo is clean
- Private repo is clean (no entangled OSS code to vendor)
- The SaaS consumes npm packages like any other self-hoster — eats its
  own dogfood

Cons:
- Requires actually moving `web/` and `deploy/` into the new private
  repo, plus re-pointing the GitHub deploy webhook
- One-time migration cost

**Recommendation: Option C.** A and C are almost identical from the OSS
side; C adds the cleanup we should do anyway. Doing it now (while the
repo is one commit deep into the public mindset) is cheaper than doing
it after public traffic shows up.

---

## What's already clean

Audited the current repo and was pleasantly surprised:

- **No secrets in git history** — only `firebase.json` (public config)
  and `.env.example` (template) were ever added
- **No tracked `.env`** — `web/.env.local` is gitignored
- **No tracked credentials** — no `.pem`, `.key`, `*-credentials.json`,
  no Stripe / Anthropic / Resend keys
- **Commit history is descriptive** — `fix(prod): ...`, `docs(cli): ...`
  — no fixup chaos, no force-push gaps
- **Deploy stuff lives outside** the proto repo entirely
  (`/root/filetesting/deploy/` is unrelated)

So no history rewrite needed. We can flip visibility cleanly once the
carve-out is done.

---

## Phasing

### Phase 1 — Prep (no visibility change yet)

- 1.1  Add `LICENSE` (Apache-2.0 text) at the repo root
- 1.2  Audit + delete `proto/scripts/seeds/cache/secrets-management.md`
       and similar internal-looking files from the tracked set if any
- 1.3  Confirm `web/.env.local`, Firebase admin SDK json, etc. stay
       gitignored (they already are)
- 1.4  Write community files: `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`,
       `SECURITY.md`, `.github/ISSUE_TEMPLATE/*`, `PR_TEMPLATE.md`
- 1.5  Rewrite top-level `README.md` to be landing-quality — what is
       this, why, three commands to run it, link to docs

### Phase 2 — Protocol linking (decision: link, don't fork)

- 2.1  Add `docs/protocol.md` — overview + link to
       `github.com/metisos/contextsync-protocol`
- 2.2  In the daemon `README.md`, map each implemented endpoint to its
       ContextSync spec section so a reader can audit compliance
- 2.3  *(parallel, not blocking this phase)* Open PRs against the
       ContextSync repo to merge our drafts (typed edges, unified
       daemon arch) so the spec catches up to what's implemented

### Phase 3 — Docs

- 3.1  `docs/quickstart.md` (5 minutes, three commands)
- 3.2  `docs/self-hosting.md` (Docker + systemd, anonymized)
- 3.3  `docs/architecture.md` (one good diagram + 500 words)
- 3.4  `docs/faq.md` (from `docs/FAQ_why_not_just_RAG.md`)

### Phase 4 — SaaS carve-out (Option C)

- 4.1  Create private `github.com/metisos/contextvault-cloud`
- 4.2  Move `web/`, `firebase.json`, `firestore.indexes.json`, web-only
       scripts into the new repo
- 4.3  Re-point the production deploy webhook at the new repo
- 4.4  Verify prod still deploys, smoke contextvault.metisos.co

### Phase 5 — Flip public + announce

- 5.1  Make `github.com/metisos/contextvault` public
- 5.2  Update the landing `View on GitHub` link target (already
       correct — it'll just stop 404'ing)
- 5.3  Replace npm package `repository.url` if anything was stale
- 5.4  Soft announce: Twitter / X, HN Show, /r/selfhosted

Phases 1–3 can run in parallel; Phase 4 is the risky one (touches prod
deploy). Phase 5 is the easy ribbon-cutting once everything else is
green.

---

## Open questions

1. ~~Absorb `contextsync-protocol` or link to it?~~ **Decided** —
   link to it. ContextSync is the open spec, Context Vault is the
   reference implementation; both stay separate. Drafts that have
   landed in this repo (typed edges, unified daemon arch) should PR
   into the ContextSync repo so the spec catches up.

   Open sub-question: is the live `github.com/metisos/contextsync-protocol`
   public and is its v0.3 (or whatever the current version is) text
   accurate? If it's stale, we want a freshness pass before pointing
   landing traffic at it.

2. **Branding name in the public repo: `contextvault` or `cv`?** The
   short `cv` matches the wordmark + npm packages but is a heavily-
   used acronym (CV = resume). `contextvault` is unambiguous. The repo
   path is already `metisos/contextvault` — recommendation: keep it.

3. **Do we accept external PRs from day one?** Yes is the brand pitch,
   but it means real PR review time. We could open issues + discussions
   first, then accept PRs after a month. **Recommendation:** open
   everything day one but pin a "small + bug-fix PRs welcome; ping us
   before a large change" note.

4. **Telemetry on the self-hosted daemon?** Today the daemon has none.
   Public expectations are usually opt-in only. **Recommendation:** stay
   off by default, document explicitly that we don't phone home.

---

## Sign-off needed on

- [ ] The 3-pillar structure (daemon + cli + protocol) plus docs
- [ ] Option C: public monorepo + new private SaaS overlay
- [ ] Phase ordering (prep → protocol → docs → SaaS carve-out → flip)
- [ ] Absorb the older `contextsync-protocol` repo or keep both?
- [ ] Day-one PR acceptance posture
- [ ] Phase 4 timing — wait until SaaS is more stable, or do it now?

Once these are settled I'll start Phase 1.
