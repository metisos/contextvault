# Direction — Context Vault as the org's "signal corpus"

**Status:** Exploration / direction doc; predecessor to a formal PLAN. Intended for the coding agent working in `/root/agentpattern` (the MetisOS repo) to align on the shape of the ingest pipelines that need to land there.
**Date:** 2026-05-18
**Author:** Christian + Claude (CV-side session)

---

## The vision in one sentence

**Context Vault becomes the org's long-term memory of what matters — not a re-index of everything in every source.** Slack, Gmail, Drive, Calendar, Zoom, etc. stay as the operational channels they already are. CV captures the *signal* from those channels (decisions, contracts, summaries, key conversations) as first-class artifacts with provenance edges back to the source, and the semantic layer makes all of it queryable in one place.

---

## Why this direction (and not the alternatives)

We considered three options for how the semantic layer (Nomic embeddings + hybrid retrieval) should relate to Digital Operator queries:

### Option A — Universal semantic index over every source
Embed Slack, Gmail, Drive, Notion, Calendar, codebase. Every operator query routes through one giant index.

**Why we rejected it:** months of sync infrastructure for a marginal win over each source's native search; freshness + provenance + authority bugs at every collision; source-of-truth confusion ("Slack said X, CV said Y — which wins?"); cost + privacy surface grows with every source; CV ends up competing with Slack/Gmail at their own game and losing.

### Option B — CV-scoped semantic, leave other sources alone
Only CV gets embedded. Other sources keep their native search. Operators choose between `cv_search`, `slack_search`, `email_search`, etc.

**Why we held back:** works fine, but doesn't capture the strategic opportunity. The agent has to know "is this question about org knowledge or operational state?" — and the user has to remember which source has what. CV becomes one tool among many instead of the durable knowledge layer.

### Option C — CV as the destination for important signal (this doc)
Build pipelines that take important moments in other sources — a decision in Slack, a contract attachment in Gmail, a customer call transcript from Zoom, a recurring meeting's notes from Calendar — and push them into CV as first-class artifacts. CV's semantic layer transparently covers all of it because it's all CV artifacts now. Other sources stay as the operational channels.

**Why this wins:**
- **CV's positioning sharpens, not muddles.** "The canonical record of what matters to your org" vs. "yet another search box."
- **No source-of-truth fight.** Slack remains the canonical Slack store; CV holds the *distilled* signal with provenance pointing back. If you want the raw thread, click through.
- **Semantic layer scales naturally.** ~thousands of artifacts (CV scale), not millions (everything everywhere). Nomic local stays free and fast.
- **Operators learn one habit.** "For ground truth about our org, call `cv_search`." No tool routing decision per query.
- **Compounds over time.** Every important moment captured to CV makes future agent context richer. Slack threads age out; the CV artifact persists.

---

## The architecture pattern

```
   Source channels (operational, transient)         CV (durable, queryable)
   ┌─────────────────────────────────────┐         ┌────────────────────────┐
   │  Slack    Gmail    Drive    Calendar│         │  Artifacts             │
   │  Zoom     Notion   GitHub   Linear  │         │   • headline           │
   └──────────────┬──────────────────────┘         │   • first_paragraph    │
                  │                                 │   • full body          │
                  │  (ingest pipelines)             │   • embedding          │
                  ▼                                 │   • provenance ↗ src   │
   ┌─────────────────────────────────────┐         │                        │
   │  Capture layer (lives in            │────────▶│  Edges                 │
   │   /root/agentpattern):              │         │   • cites              │
   │   - listener / poller / webhook     │         │   • supersedes         │
   │   - LLM distill (signal vs noise)   │         │   • derives            │
   │   - cv_push to CV daemon            │         │   • informed-by        │
   └─────────────────────────────────────┘         └────────────────────────┘
                                                              │
                                                              ▼
                                                    ┌────────────────────┐
                                                    │ Operator queries   │
                                                    │  via cv_search     │
                                                    │  (hybrid retrieval)│
                                                    └────────────────────┘
```

**The contract:** every ingest pipeline takes raw upstream events, applies a distillation step, and writes a structured CV artifact with provenance + edges. Pipelines live in agentpattern; CV stays a dumb (but smart-searchable) store.

---

## What to capture (and what NOT to capture)

The discipline that makes this work is being ruthless about what's "signal."

### Capture (signal — belongs in CV)

| Source | What | Why it's signal |
|---|---|---|
| **Slack** | Decision threads, postmortem channels, customer feedback synthesis, "what we decided in #strategy this week" digests | Persistent decisions outlive the thread |
| **Gmail** | Contract attachments, signed agreements, customer-commitment emails, fundraising correspondence | The legal/financial record of the org |
| **Drive** | Final design docs, board decks, signed PDFs, completed research reports | The "we mean this" artifacts |
| **Zoom / Gong** | Customer call summaries with decisions/action items extracted, important internal sync notes | The "what was decided / promised" |
| **Calendar** | Recurring sync recaps (weekly leadership notes, monthly all-hands action items) | Patterns of decisions over time |
| **Notion / Confluence** | Pages that have been "promoted" to canonical (someone marks them final/published) | Editorial intent matters |
| **GitHub** | Release notes, RFCs/ADRs, postmortems, security disclosures | Engineering decisions of record |
| **Linear / Jira** | Closed epics with their decision summary; "won't do" justifications | Why we built what we built |

### Don't capture (noise — leave in source)

- Day-to-day Slack chitchat
- Newsletter / promotional email
- Calendar invites with no notes
- WIP drafts in Drive (only when finalized)
- Closed Zoom recordings with no summary extracted
- Notion pages still in active editing
- Open Linear tickets / live PR reviews

**Heuristic for "is this signal?":** *Would someone six months from now, joining the org, want to find this when asking "what does the company think about X?"* If yes, capture. If no, leave in source.

---

## The contract every ingest pipeline must honor

Every pipeline that pushes into CV MUST do all of these. If a pipeline can't, the data doesn't belong in CV (yet):

1. **Distill, don't dump.** Apply an LLM step (or rule + LLM) to extract the *durable* part — the decision, the commitment, the final position. Don't push raw Slack threads or full email chains as artifacts; push the synthesized signal.

2. **Stamp provenance back to source.** Every artifact's `summary` field includes a stable URL or ID pointing back to the source (Slack permalink, Gmail message ID, Drive file URL). Future readers can always click back.

3. **Use the right `doc_kind`.** CV recognizes: `design-doc`, `postmortem`, `adr`, `contract`, `brief`, `report`, `notes`, `document`. Pick the closest match; CV's classifier will fix the field, but the pipeline should give it a hint via the right URI prefix (e.g. `ctx://{ws}/decisions/...` vs `ctx://{ws}/contracts/...`).

4. **URI shape: `ctx://{workspace}/{domain}/{slug}`** where domain encodes the source type (`ctx://{ws}/slack-decisions/...`, `ctx://{ws}/customer-calls/...`). This makes the catalog navigable by source.

5. **Idempotency.** Re-running an ingest must not duplicate artifacts. Use a deterministic slug derived from the source ID (e.g. `slack-CXYZ-1700000000-100000` for a Slack message permalink). CV's `cv_push` returns 409 on duplicate URI — handle as "already captured, skip."

6. **Edges, not just artifacts.** When a captured artifact relates to existing CV content, create a typed edge. Examples:
   - Customer-call summary → `informed-by` → the prior contract artifact
   - Decision thread → `supersedes` → an earlier decision artifact
   - Postmortem → `cites` → the related engineering design doc
   Edges turn the corpus from a flat dump into a graph.

7. **User opt-in per source.** Every pipeline is gated by an explicit user consent at the MetisOS Operator level (similar to today's ContextVault connector modal). Default off. Capture starts only after the user picks a workspace + grants scope + enables that source.

8. **Attribute writes to the operator, not the user.** Use the operator's `actor_id` (already established in the multi-workspace integration). Provenance shows "Titan captured this from Slack on 2026-05-18" not "Christian wrote this artifact."

---

## What CV needs to provide (mostly already there)

CV is largely ready for this — the cloud backend is live, hybrid search works, and `cv_push` is wired:

- **`POST /api/cv/artifacts`** — already accepts `{ uri, name, content_type, content, content_b64 }`. Pipelines call this.
- **`POST /api/cv/edges`** — already accepts `{ source_uri, target_uri, edge_type, summary }`.
- **`GET /api/cv/artifacts?uri=...`** — for the idempotency check (or just rely on 409 from POST).
- **Hybrid search** — `GET /api/cv/search?q=...&mode=hybrid` (default) — what operator queries hit.
- **Auto-embedding on write** — happens transparently in MongoStorageProvider's `commitWrite`. No pipeline-side embedding required.

**Things that might need new endpoints on CV:**

- **Bulk artifact create** — `POST /api/cv/artifacts/bulk` for ingest pipelines pushing dozens of items at once. Not critical for v1 (loop the existing endpoint) but a real perf win for backfill scenarios.
- **Source-specific catalog filter** — e.g. `GET /api/cv/catalog/source/slack` returning every artifact whose URI starts with a Slack-shaped prefix. The existing dept/folder catalog probably covers this if we adopt the URI convention above.
- **Provenance link types for external sources** — the existing `provenance` table records `actor_id + operation + artifact_uri`. Worth adding a `source_url` field for cleaner traceback. Optional; can stash in summary for v1.

---

## Suggested v1 scope (90-day target)

Start with ONE source, get the full loop working, then add others. Recommended starter:

### Phase 1 — Slack decision capture (highest value, well-bounded)

**Why first:** Slack is where decisions get made; users feel acutely that "I know we decided this in Slack but can't find it." Big perceived win for a small scope.

**Build:**
- New MetisOS connector type: `slack` (via Arcade if available, else Slack OAuth direct)
- User opts in: picks one or more Slack channels to monitor (start narrow — `#decisions`, `#leadership`, customer-feedback channels)
- Pipeline (runs on a timer, e.g. every hour):
  1. Pull new messages from monitored channels via Slack API
  2. Cluster into threads
  3. For each thread: LLM-classify as "decision/commitment/significant" vs "noise"
  4. For threads marked signal: LLM-summarize into a CV-ready artifact
  5. Push to CV with `ctx://{ws}/slack-decisions/{channel}-{thread_ts}` URI
  6. Add `informed-by` edges to any CV artifact mentioned by URL or `@-name` in the thread

**Success metric:** "I can ask Titan 'what did we decide about X in Slack last month?' and get the right answer with a click-through link to the original thread."

### Phase 2 — Customer call summaries (Zoom/Gong)

Same shape, different source. The transcript → summary → CV artifact pipeline is well-understood territory; Arcade likely has a Zoom connector, Gong has a public API.

### Phase 3 — Gmail contract capture

Trickier (signal density is lower, classification harder). Start narrow: only Gmail messages with PDF attachments matching contract patterns get pulled in.

### Phase 4+ (future, when v1-3 are stable)

Calendar recaps, Drive promotion (final docs auto-flow to CV), Notion canonical pages, GitHub RFCs/ADRs.

---

## What the agentpattern coding agent should design

In rough order:

1. **Connector framework.** Slack/Gmail/Zoom each need their own connector entry alongside the existing `contextvault` connector. Reuse the Firestore `connectors` collection pattern.

2. **Pipeline scheduler.** Each connector type has a per-user, per-org pipeline that runs on a cadence (cron-like). Could live as a separate worker process or scheduled function. agentpattern already has `metisos-worker` PM2 process — good home.

3. **The distillation step (the hard part).** A consistent LLM prompt/function that takes raw source content and emits CV-ready `{name, content, doc_kind, related_uris}`. This should be a shared util used by all source pipelines, not duplicated per source.

4. **The push step.** Use the existing `cv_push` tool implementation or its underlying HTTP call. The cv_xxx API key minted at connector-create is reused.

5. **UI surface.** Operator config page gets a "Sources captured to CV" list, with toggles per source and a "last captured 5min ago" indicator.

6. **Cost dial.** Each pipeline tells the user "this will run an LLM call every N hours, estimated cost $X/month" — users should be able to set their own budget.

---

## Open questions worth deciding before the plan doc

1. **Where do pipelines run?** Same agentpattern process as the operators (cleaner deploy, shared infra), or a separate worker (cleaner isolation, can scale independently)?
2. **What's the distill model?** Claude Haiku 4.5 (matches today's chat) or something cheaper for high-volume bulk classification (Gemini Flash, GPT-4o-mini)?
3. **Do we re-process?** When a pipeline's LLM logic improves, do we re-run against historical source data and update CV artifacts (with `supersedes` edges)? Or is capture one-way?
4. **What's the "source canonical" model?** If a Slack decision changes (someone edits the thread later), does the CV artifact get updated, or does a new artifact get created with `supersedes`?
5. **Per-source rate limits + costs.** Slack API has rate limits; Gmail too. Where do we cache? How do we degrade gracefully when limits hit?
6. **Privacy / DLP.** If a Slack thread contains PII or HIPAA-sensitive content, should it be captured? Or filtered? Or captured with redaction? This is a real customer ask in regulated industries.

---

## What this isn't

A few things this direction deliberately does NOT do, to keep it focused:

- **Not a re-implementation of source search.** Slack search still works; this just adds a parallel "important stuff lives in CV" path.
- **Not a universal corpus.** Random Slack chatter, calendar invites, WIP drafts stay out. Discipline is the whole point.
- **Not a workflow tool.** This captures signal; it doesn't trigger actions in source systems. (Future: closing the loop by creating a Slack message when a CV artifact is created — that's a separate workflow play.)
- **Not a replacement for the existing Drive bulk import.** That's still useful for one-time onboarding ("ingest everything in this folder"). The new pipelines are continuous + selective.

---

## Reference: how CV writes work today (for the implementing agent)

The HTTP contract is stable and shipping. Quick reference for the agentpattern coding agent:

```typescript
// Create an artifact (uses the user's cv_xxx token)
const res = await fetch(`https://contextvault.metisos.co/api/cv/artifacts`, {
  method: "POST",
  headers: {
    "Authorization": `Bearer ${cv_token}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    uri: `ctx://${workspaceId}/slack-decisions/${channel}-${threadTs}`,
    name: "Decision: shipping date for SSO MFA rollout",
    content_type: "text/markdown",
    content: `# Decision\n\nWe will ship MFA on 2026-06-01.\n\n## Why\n...\n\n## Source\nhttps://acme.slack.com/archives/C123/p1700000000`,
    summary: "auto-captured from #leadership-decisions on 2026-05-18",
  }),
});
// Returns 201 on success, 409 if URI already exists (idempotent — skip)
```

```typescript
// Create an edge linking the new artifact to an existing one
await fetch(`https://contextvault.metisos.co/api/cv/edges`, {
  method: "POST",
  headers: { "Authorization": `Bearer ${cv_token}`, "Content-Type": "application/json" },
  body: JSON.stringify({
    source_uri: "ctx://acme/slack-decisions/C123-1700000000",
    target_uri: "ctx://acme/engineering/auth-design",
    edge_type: "informed-by",
    summary: "the decision references this design doc",
  }),
});
```

Hybrid search is automatic — once the artifact is pushed, the daemon embeds it on commit (Nomic v1.5, local, ~50ms) and it's immediately discoverable via `cv_search` in hybrid mode.

---

## Bottom line for the implementing agent

The CV side is ready. The work is in agentpattern:
1. Build connectors for sources users want captured (start with Slack)
2. Build a distillation pipeline that turns raw source events into CV-ready artifacts
3. Wire it into the operator config UI so users can opt in per-source
4. Be ruthless about signal-vs-noise — the value of CV depends on what we *don't* capture as much as what we do

When this is working, the operator's job gets dramatically simpler. Today: "I need to remember to call slack_search AND cv_search AND email_search." Tomorrow: "I call cv_search — if the org cares about it, it's there."
