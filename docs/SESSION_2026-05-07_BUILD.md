# MetisOS Working Demo — Build Notes

**Date:** 2026-05-07
**Outcome:** Browser-viewable end-to-end demo of MetisOS as a unified operating system for the agent-native organization. All seven philosophy-doc verbs (Ingest, Index, Link, Version, Permission, Reason, Act) execute on screen.

---

## What we built today

### 1. Strategic framing
- Confirmed **MetisOS** as parent brand, **Context Vault** as the storage layer.
- Identified the four sibling projects on the machine (Context Vault, MetisOS Operators, ADP, Rosetta) compose into one stack — they had been sitting as separate experiments.
- Mapped the four-layer stack onto a classical OS metaphor (Vault = filesystem, Operators = processes, ADP = package manager / DNS, Rosetta = man pages).
- Wrote `docs/MetisOS_OnePager.md` — the "what is MetisOS" elevator doc with a six-moment "day in the life" walkthrough showing humans + agents working from one substrate.
- Drafted `drafts/rcom_visual_prompt.md` — image-generation prompt for the library metaphor.

### 2. Demo backbone
**Rebranded the existing daemon UI** from "rcom desktop" to "MetisOS — Context Vault" across `src/ui.ts`, `src/server.ts`, `src/index.ts`. TypeScript still compiles clean.

**Seeded a representative cross-functional org** via `proto/examples/seed-metisos-org.sh` — **20 artifacts across 7 domains** with **27 typed edges**. The corpus tells one coherent narrative: a Q3 outage drives an ADR drives a design doc cited by a compliance review and a sales playbook informed by two customer calls driving a feature request driving a roadmap cited by the board memo. Click any artifact in the UI to see the chain.

### 3. The first Operator — `compliance-scan-bot`
`proto/examples/compliance-operator.ts` (~240 lines, no new deps):
- Subscribes to the Vault's SSE feed on `ctx://{org}/sales/**`
- Sends new sales content to **Groq llama-3.3-70b-versatile** with a strict-JSON compliance prompt
- On a flag: writes a `compliance/flag-*` artifact with a `flagged-for-review` typed edge back to the source
- Verified: a sales doc with off-pricebook discount + false HIPAA claim + named-customer leak gets flagged with severity, reason, and quoted snippet within 3-5 seconds; a clean intro call passes silently.

### 4. UI rebuild — Drive-style three-column
The single-page UI in `proto/src/ui.ts` now has a three-column body grid (~1,400 lines total, +900 from morning):

| Column | Contains |
|---|---|
| **Left nav** (220px) | Domain folders with live counts, "All artifacts" view, agent presence indicator |
| **Main grid** | File cards (filterable by clicked domain), domain block headers, drag-and-drop overlay |
| **Right chat panel** (420px) | Metis avatar, thread, suggestion chips, input, context-load footer |

Header carries: title, port, peer status, SSE status, agent pill ("N operators online"), Upload button, + New artifact button.

### 5. The second Operator — `metis-chat-agent` (read + write)
`proto/src/routes/chat.ts` (~290 lines): a new `/chat` endpoint that turns the daemon into a conversational agent grounded in the vault.

- **On every turn**, the daemon pulls every artifact the actor can read (via the same `can(...)` permission check used elsewhere), pulls the recent edges, dumps them as a system prompt, sends to Groq.
- **Tool calling**: defined two tools — `create_artifact(domain, slug, title, content)` and `add_edge(source, target, type)` — using the OpenAI-compatible function-calling format Groq supports. Loop runs up to 5 iterations.
- **Identity**: `metis-chat-agent` is auto-registered on first chat call as a real actor with `agent_class: assistant`. Its writes carry its own `author_id` — provenance shows the AI as the author, not impersonating the user.
- Verified: I asked it to "draft a one-page exec brief connecting the Q3 outage to the Q4 customer asks and link it back to its sources." It wrote `ctx://acme/exec/q4-auth-story-brief` with three `informed-by` edges, all in one round-trip.

### 6. Visual feedback for agent activity
- **Scanning badge** (yellow, pulsing) appears on `sales/*` artifacts when an Operator is online and a new artifact lands. Clears after 12s as "clean" if no flag arrives.
- **Flagged badge** (red glow) on the source if a `flagged-for-review` edge appears.
- **Flag badge** (red, with file glow) on the flag artifact itself.
- **Flash animations** on create/update via the existing SSE handler.
- **Compose modal** with two demo template buttons ("Demo: risky sales call", "Demo: clean sales call") so the demo flow runs from the browser without a terminal.

### 7. Upload (Drive parity)
- Extended `POST /artifacts` to accept either `content` (text) or `content_b64` (base64) — single small change, same content-addressed blob storage, same provenance, same SSE events.
- UI: Upload button + modal with multi-file queue + per-file status. Drag-and-drop on the document body opens the upload modal pre-filled with dropped files.
- Auto-detects content type from extension; routes text vs. binary appropriately.
- Modal viewer renders text inline; binary files show "(content-type · size) · Binary file. Stored in the vault as a content-addressed blob."
- Verified end-to-end: text and binary uploads both work; Metis reads uploaded markdown immediately and quotes it back in chat.

### 8. Polish
- Fixed the icon function so artifacts render as document icons (📝 markdown, 📕 PDF, 🖼 image, 📄 default) instead of folders. Domain blocks remain the only "folders" in the UI.

---

## Capabilities demonstrated end-to-end

| Philosophy verb | Where it shows up in the demo |
|---|---|
| **Ingest** | Upload button, drag-drop, compose modal, agent writes, FUSE mount path |
| **Index** | Domain folders with counts, file grid, FTS5 in the search index |
| **Link** | 27 seeded edges + dynamic edges from `add_edge` tool calls and `flagged-for-review` from the Operator |
| **Version** | `head_version` on every artifact; full version chain in the modal's history list |
| **Permission** | `can(...)` enforcement on every read/write/edge; `metis-chat-agent` writes only what its grants allow |
| **Reason** | Groq `llama-3.3-70b-versatile` for both chat and the compliance scan |
| **Act** | Operators write flag artifacts; Metis writes new artifacts and edges via tool calls |

---

## Code added today

| File | Lines | Purpose |
|---|--:|---|
| `proto/src/routes/chat.ts` | 349 | Conversational agent + tool calling (read & write) |
| `proto/examples/seed-metisos-org.sh` | 354 | 20-artifact / 27-edge cross-functional corpus |
| `proto/examples/compliance-operator.ts` | 236 | First production-shape Operator |
| `proto/src/ui.ts` | +~900 | Drive-style layout, chat panel, badges, compose, upload, drop zone |
| `docs/MetisOS_OnePager.md` | 83 | The platform pitch |
| `drafts/rcom_visual_prompt.md` | ~70 | Library-metaphor image prompt for the deck |

Plus rebranding edits across `src/server.ts` and `src/index.ts`, the chat router wired in, and a small content-type-aware fix to the artifact-write paths.

---

## Numbers

| Metric | Value |
|---|--:|
| Artifacts in the demo corpus | 20 |
| Typed edges | 27 (seed) + dynamic |
| Domains | 7 (engineering, sales, compliance, legal, product, hr, exec) |
| Operators online during the full demo | 2 (compliance-scan-bot, metis-chat-agent) |
| LLM | Groq llama-3.3-70b-versatile |
| End-to-end latency, sales-write → flag visible in UI | 3-5 seconds |
| End-to-end latency, chat question → grounded answer | ~1 second |

---

## What's notable architecturally

1. **No integration code between layers.** The chat agent and the compliance Operator never call each other. They're both ordinary citizens of the same Vault — same store, same permission check, same SSE feed. New Operators don't require new plumbing; they just register an actor and subscribe.
2. **Provenance is non-bypassable.** Every write — human or agent — goes through `can(...)` and writes a `provenance` row. The audit log is part of the type signature, not a feature toggle.
3. **AI as headcount is literal, not metaphorical.** `metis-chat-agent` and `compliance-scan-bot` are rows in the `actors` table with their own grants. They appear in the agent pill the same way humans appear in `/actors`. They can be revoked, scoped, supervised.
4. **The fast-path is short.** SQLite WAL writes + content-addressed blobs + SSE push (no polling) + Groq's high-throughput inference adds up to a UI that feels real-time. The architectural advantage is structural, not optimization.

---

## What's not built yet (honest scope)

- **Sub-folders within a domain.** Today the model is one level: `domain → flat list of artifacts`. A `sales/q4-calls/acme` style nesting would be ~30 lines for visual grouping or a small schema change for first-class sub-domains.
- **Binary content extraction.** PDFs / DOCX / images upload and store correctly with provenance, but their *contents* aren't readable by Metis. The natural next Operator is an extraction-bot watching `uploads/*` and writing parsed text artifacts.
- **Two-machine peer demo.** The daemon supports peer-sync (proven in `examples/start-demo.sh`) but the current demo is single-machine. Booting a second daemon to show federated artifact replication is one shell script away.
- **Permission scoping for Metis.** `metis-chat-agent` currently has `ctx://**` read+write — fine for demo, but in a real deployment you'd want per-actor delegation: "Metis can only write what the user invoking it can write."
- **Embedding-based retrieval.** The chat endpoint currently dumps the whole corpus into the system prompt. Works fine at 20 artifacts; at 2,000 we'd add embedding retrieval as the prefilter.

---

## Demo flow, one paragraph

Open the browser. See the three-column layout: domains on the left, files in the middle (now correctly rendered as document icons, organized by domain), Metis on the right with grounded suggestions. Click "What did customers ask for in Q4?" — Metis answers in ~1 second citing the URIs of the two customer calls. Click "+ New artifact → Demo: risky sales call → Save" — watch the file appear in `sales/`, get a yellow scanning badge, then 4 seconds later a red flag appears in `compliance/` with a typed edge connecting them. Drag a markdown file from your desktop onto the grid — drop overlay highlights the area, upload modal opens, file lands in the chosen domain. Ask Metis "Draft an exec brief connecting the Q3 outage to the Q4 customer calls and link it to its sources." — watch a new artifact flash into `exec/` with three `informed-by` edges, authored by `metis-chat-agent`. The agent pill in the header now reads "2 operators online." Every action above is permission-checked and logged in the provenance table.

That's MetisOS, working.

---

*Build session: 2026-05-07. Daemon: `proto/` (~2,400 → ~3,300 lines TypeScript). All work happens through Christian's existing code; this is incremental work on the prototype, not a new repo.*
