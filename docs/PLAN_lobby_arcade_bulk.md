# PLAN — Lobby, Demo Org, Arcade.dev Bulk Import

**Status:** **Shipped 2026-05-10.** PR-A (Lobby + Demo) and PR-B (Arcade Drive bulk import) both complete. Only PR-B.7 (end-to-end Drive import test against real OAuth) is gated on user interaction — recipe in `docs/RELEASE.md` §3.
**Date:** 2026-05-10
**Author:** Christian + Claude
**Related:** `docs/PLAN_dashboard_integration.md` (Phase 4–6 done), `docs/PLAN_agent_protocol.md` (just shipped)

## Why now

Three gaps blocking the demo / day-to-day usability:

1. **No proper landing post-login.** `/orgs` is a bare list. Users don't understand what they're looking at, and there's no path for new visitors to *try* Context Vault — they have to create a workspace blind.
2. **You can't get real data in.** Uploads are one-file-at-a-time. MetisOS is grounded in 3 toy docs. We can't dogfood, can't demo with real material.
3. **Arcade.dev exists and we already pay for it** (`agentpattern` has the integration). Reusing it gets us Drive / Notion / Slack / Gmail OAuth flows for free, all sharing one connection model.

Out of scope for this plan: SDK packaging, self-host distribution, local file tracking. Mentioned in §6 as future work.

## Goals (what "done" looks like)

- [ ] **Lobby page** at `/orgs` is a real greeting page — branded, lists user's workspaces as cards, includes a "Try the demo" CTA.
- [ ] **Demo org** is provisioned, public-readable, seeded with realistic-looking artifacts, accessible from the lobby with one click (no signup required for demo *viewing*).
- [ ] **Bulk import via Arcade** — connect Google Drive once, browse folders/files, select a subset, import preserves folder structure.
- [ ] All imports show progress, surface errors per-file, and route through MetisOS's metadata extractor (V4 headlines, doc_kind, etc.).
- [ ] No regression to current single-file upload path or chat.

## Non-goals (explicitly deferred)

- **SDK package + npm publish.** Discussed but not now. The `/api/*` routes are stable enough to be the integration surface for a while.
- **Self-host package** (Docker, helm chart, etc.). Tied to the SDK question.
- **Local file tracking / FUSE mount.** Compelling but bigger; covered in §6.
- **Other Arcade connectors** beyond Drive. Notion / Slack / Gmail follow the same pattern; we'll add them once Drive is shipping smoothly.

## Phases

### Phase 1 — Lobby ⏱ ~2 hr

**Files**
- `proto/web/app/(app)/orgs/page.tsx` — full rewrite from list → lobby
- `proto/web/components/lobby/Lobby.tsx` (new)
- `proto/web/components/lobby/WorkspaceCard.tsx` (new)
- `proto/web/components/lobby/DemoCard.tsx` (new)
- `proto/web/app/(app)/orgs/page.module.css` (or extend globals.css)

**Layout (rough)**

```
─────────────────────────────────────────────
   Welcome back, Christian.

   Your workspaces                    [+ New]
   ┌──────────────┐ ┌──────────────┐
   │ Metis        │ │ Acme R&D     │
   │ 142 docs     │ │ 38 docs      │
   │ 7 folders    │ │ 4 folders    │
   └──────────────┘ └──────────────┘

   Try Context Vault
   ┌──────────────────────────────────┐
   │  ★ DEMO  Sample Workspace         │
   │  Explore a fully-stocked vault    │
   │  with realistic agents & data.    │
   │  [ Open demo →]                   │
   └──────────────────────────────────┘
─────────────────────────────────────────────
```

**Behavior**
- Loads via the existing `/api/orgs` listing.
- Workspace cards show name, doc count, folder count (cheap pull from catalog summary).
- "+ New" opens existing create-workspace modal.
- Demo card always present, even if user has no workspaces.

### Phase 2 — Demo org provisioning ⏱ ~2 hr

**The shape**
- Demo org has a fixed ID: `demo-public` (or similar deterministic slug).
- All authenticated users get an *implicit grant*: `read` on `ctx://demo-public/**`.
- Demo org seeded server-side from `proto/web/seeds/demo-org.json` (manifest of artifacts + folder metadata + edges).
- Click "Open demo" → routes to `/orgs/demo-public`. Existing org middleware needs to allow non-members to read this specific org.

**Files**
- `proto/web/lib/demo.ts` — slug constant, seed loader
- `proto/src/seeds/demo-org/` — directory of real artifacts (PDFs, MD, DOCX) we ship as the demo content
- `proto/scripts/seed-demo-org.ts` — one-shot seeder (idempotent: skips already-seeded artifacts)
- `proto/web/app/(app)/orgs/[orgId]/layout.tsx` — relax access for `demo-public`
- Banner on every demo-org view: "Read-only demo. Sign in to create your own workspace."

**Demo content — Helios Robotics, ~100 artifacts**

Scale showcase. Manifest in `proto/scripts/seeds/demo-org.json`; bodies fleshed by Haiku from short seeds.

- **Engineering** (~25 artifacts): 4 design docs, 3 ADRs, 2 postmortems, 6 specs, 4 meeting notes, 6 misc — folders: `architecture/`, `platform/`, `mobile/`, `infra/`, `incidents/`
- **Product** (~20 artifacts): 5 briefs, 4 PRDs, 3 user-research reports, 4 roadmap docs, 4 retros — folders: `discovery/`, `roadmap/`, `research/`, `launches/`
- **Marketing** (~15 artifacts): brand voice guide, 4 launch briefs, 5 collateral pieces, 3 campaign reports, 2 customer stories — folders: `brand/`, `campaigns/`, `content/`
- **Operations** (~20 artifacts): 4 SOPs, 6 contracts, 4 vendor docs, 3 weekly business reviews, 3 ops dashboards — folders: `policies/`, `vendors/`, `wbr/`
- **Legal** (~20 artifacts): 6 contracts, 4 NDAs, 3 compliance docs, 4 policies, 3 IP filings — folders: `contracts/`, `compliance/`, `policies/`, `ip/`

**Edges** (~80 typed): design-doc→cites→ADR, brief→derives→PRD, postmortem→addresses→incident, launch-brief→informed-by→user-research, contract→referenced-by→vendor-doc, etc.

**Demo agents** (3): a "compliance scanner" with read activity history, a "release notes drafter" with create activity, a "weekly digest" operator. Just provenance entries — no live processes.

### Phase 3 — Arcade.dev integration scaffolding ⏱ ~2 hr

**Install**
```
cd proto/web
npm install @arcadeai/arcadejs
```

**Env**
- Add to `proto/web/.env.local`: `ARCADE_API_KEY=arc_proj1MroP...REDACTED...` (reusing agentpattern's key — same Arcade project)

**Files (port from agentpattern, simplify)**
- `proto/web/lib/arcade.ts` — singleton client, `authorize`/`status`/`execute` wrappers
- `proto/web/app/api/connectors/list/route.ts` — return user's connected providers + status
- `proto/web/app/api/connectors/[type]/auth/route.ts` — initiate Arcade OAuth (Drive only at first; type-keyed for future expansion)
- `proto/web/app/api/connectors/arcade/status/route.ts` — poll auth completion
- `proto/web/app/api/connectors/[type]/disconnect/route.ts`
- Connector state stored in **Firestore** (not RCOM) — same pattern as agentpattern, keyed by Firebase uid. Document shape:
  ```ts
  { type: "google_drive", arcadeUserId: "user@domain.com", status: "connected", connectedAt: TS }
  ```

**Why Firestore, not the RCOM SQLite?**
- Connector state is per-user, not per-workspace. A user's Drive connection should follow them across workspaces.
- Keeps the agent-protocol surface clean (RCOM is artifacts + grants, not OAuth state).

### Phase 4 — Drive bulk import UI ⏱ ~3 hr

**New view: `/orgs/[orgId]/import`** (sibling to uploads)

**Files**
- `proto/web/components/dashboard/views/ImportView.tsx`
- `proto/web/components/dashboard/import/ConnectorPicker.tsx`
- `proto/web/components/dashboard/import/DriveBrowser.tsx`
- `proto/web/components/dashboard/import/ImportPreview.tsx`
- `proto/web/components/dashboard/import/ImportProgress.tsx`
- `proto/web/app/(app)/orgs/[orgId]/(views)/import/page.tsx`
- `proto/web/app/api/import/drive/list/route.ts` — proxies to `GoogleDrive.ListFiles` / `SearchFiles`
- `proto/web/app/api/import/drive/start/route.ts` — kicks off import job
- `proto/web/app/api/import/jobs/[id]/route.ts` — job status poll (or SSE)

**Flow**
1. User opens Import view → sees "Connected sources" + "Add a source" → picks Drive.
2. If not connected, OAuth flow opens in popup; on completion, browser refreshes the connector status.
3. Drive browser shows their tree (lazy-load folders).
4. User picks a starting folder (or multiple files), then a destination root in their vault (existing destination-picker reused).
5. Preview screen: "Will import N files into `marketing/q1-deck/...`. Existing duplicates: M. New folders: K." → confirm.
6. Job kicks off; progress bar updates per-file. SSE preferred but polling is fine for v1.

### Phase 5 — Import job runner (server side) ⏱ ~3 hr

**Where the work happens**
- A new endpoint group `proto/web/app/api/import/...` and a small server-side runner module.
- For each selected Drive file:
  - `GoogleDrive.DownloadFile` via Arcade → returns content (text or base64 binary) + name + mimeType
  - POST to RCOM daemon `/upload` with the content + path = `<destination_root>/<relative-from-drive-root>`
  - Daemon handles dedup (content_hash), text extraction (mammoth/pdf-parse), V4 metadata extraction
- Concurrency: 4 files at a time to avoid OOM and Arcade rate limits.
- Failures continue (don't abort batch); errors surface per-file in the UI.

**Files**
- `proto/web/lib/import-runner.ts`
- `proto/web/lib/firestore-jobs.ts` (or a simple in-memory store for v1)
- Job state: `pending | running | done | failed`, with per-file results array.

**Open question — where do jobs live?**
- v1 simplest: in-memory map in the Next.js process. Survives process lifetime only. Fine for demo.
- v2: Firestore-backed so they survive restarts and you can resume.
- I'd ship v1, and if it bites we upgrade. Not a blocker.

### Phase 6 — (Future, not now) Local file tracking

**Scope sketch (for later discussion)**

Watch a local directory; mirror changes into Context Vault. Two pieces:

- **Daemon-side watcher** using `chokidar` or native `fs.watch`. Maps `~/work/metis/*` → `metis-workspace/work/*`.
- **Optional FUSE mount** (`proto/src/peer.ts` already has scaffolding). Lets you `cd` into the vault from a terminal.

Why this is non-trivial:
- Bidirectional sync (edits in vault → write back to disk?) is hard. Read-only is easier.
- Conflict handling (file changed in both places).
- Watcher needs to be a long-running process (systemd unit or PM2) on the user's machine.
- Auth — how does the watcher know whose vault?

I'd want a separate plan doc for this once we ship Phases 1–5 and have real users asking for it.

## Decisions (resolved 2026-05-10)

1. **Demo content** — Helios Robotics fictional company. Approved.
2. **Demo write-protection** — read-only for users; demo is the *one* place we put mock data, intentionally seeded to **demonstrate scale**. Target ~100 artifacts across 5 departments, real-looking edges, agent activity history.
3. **Connectors UI location** — **per-organization**, not per-user. Org owner connects company Drive once; all org members can use it for imports. Storage shape revised below.
4. **Arcade key** — reuse agentpattern's `ARCADE_API_KEY` (same Arcade project).
5. **Demo accessibility** — post-login only. Lobby shows demo card to every signed-in user.
6. **Bulk import cap** — 500 files per job. (No warn-then-cap; just hard-cap at 500.)

### Implication for Phase 3 (per-org connectors)

Arcade's `user_id` is the OAuth-binding identifier — tokens are stored against whoever ran the flow. To make connectors **org-shared**:

- Owner clicks "Connect Drive" → Arcade OAuth opens for their account.
- Connector stored in Firestore at `orgs/{orgId}/connectors/{type}` with shape:
  ```ts
  {
    type: "google_drive",
    arcadeUserId: "<owner's email>",   // the Arcade user_id we pass on every Arcade call
    connectedBy: "<owner's firebase uid>",
    connectedByName: "Christian Johnson",
    status: "connected",
    connectedAt: TS,
  }
  ```
- Any org member listing/importing Drive → server uses `arcadeUserId` from the connector doc, not the calling user.
- Permission to *create* a connector: owner only. Permission to *use* a connector: any org member with read on the destination folder.
- Disconnect: owner only.
- If the owner leaves the org, their Drive connection should detach. That's an edge case for later — flag it as a TODO in the connectors doc, don't block on it.

## Total estimate

| Phase | Hrs |
|---|---|
| 1. Lobby | 2 |
| 2. Demo org | 2 |
| 3. Arcade scaffolding | 2 |
| 4. Drive import UI | 3 |
| 5. Import job runner | 3 |
| **Total** | **~12 hrs** |

That's ~2 working days. Could be split into two PRs:
- **PR-A: Lobby + Demo** (Phase 1+2, ~4 hrs) — ships independent value
- **PR-B: Arcade + Drive bulk** (Phase 3+4+5, ~8 hrs) — bigger, dependent on Arcade key being live

## What I need from you to start

Sign-off on the open questions above, especially:
- Demo content preference
- Connectors UI location (a or b)
- Arcade key sharing (reuse or separate)

Once those are decided I'll start with PR-A (Lobby + Demo).
