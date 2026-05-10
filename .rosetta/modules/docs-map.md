# Module: docs-map

> Index of strategic and technical docs in `/root/filetesting/docs/` and the repo root. Use to find the right doc — the wrong one will mislead you, since two PRDs live side-by-side.

## Strategic / product docs

| Doc | Purpose | Audience |
|-----|---------|----------|
| `docs/MetisOS_OnePager.md` | Elevator pitch — four-layer stack, "day in the life" walkthrough | Investors, customers, new hires |
| `docs/Context_Vault_Product_Plan.md` | Sellable-platform plan — branding, positioning, go-to-market | Christian, Cultivation Capital |
| `docs/MetisOS_Technical_Architecture.md` | Technical companion to the OnePager | Technical buyers, eng candidates |
| `docs/philosphy.md` | Strategic framing — "mission-critical industries where context loss is a body count, regulatory failure, or financial exposure." Lists 7 runtime verbs (Ingest/Index/Link/Version/Permission/Reason/Act) | Canonical for product framing |
| `docs/FAQ_why_not_just_RAG.md` | Single-question FAQ countering the most common skeptic question | Investor/customer prep |

## Technical docs

| Doc | Purpose |
|-----|---------|
| `docs/RCOM_ARCHITECTURE.md` | Diagrams + commentary on the prototype daemon. §8 is the key write-path walkthrough |
| `docs/RCOM_UNIFIED_DAEMON.md` | What was built / what's next for the unified FUSE+CS daemon |
| `docs/RCOM_FORMAT.md` | Final writeup of the Phase 1 file format (the YAML+markdown shape) |
| `docs/SESSION_2026-05-07_BUILD.md` | Build-day notes — the second Operator, UI rebuild, upload, agent visual feedback |

## PRDs (two live in repo root — be careful)

| Doc | Status | Use for |
|-----|--------|---------|
| `prd.md` | **Superseded** — original tier-A/B-validation plan | Historical reference only |
| `newprd.md` | **Current** — graph-filesystem production design (5 phases, 10 weeks). Drops tiers explicitly | All current decisions |

## Drafts (work in progress)

| Doc | Purpose |
|-----|---------|
| `drafts/spec_edges_addition.md` | Proposed §6 typed-edges extension to the public ContextSync spec |
| `drafts/newprd_section2_revised.md` | In-progress §2 revision of `newprd.md` |
| `drafts/rcom_visual_prompt.md` | Image-generation prompt for the library metaphor (deck visual) |

## Brief (the autoresearch contract)

| Doc | Purpose |
|-----|---------|
| `program.md` | Phase 1 ratchet-loop brief — what was editable, the metric, the API contract, the constraints |

## Sibling projects (not in this repo, but referenced throughout)

| Project | Path | Role |
|---------|------|------|
| MetisOS Operators | `/root/metis_operator/` | Agent runtime — the execution layer |
| ADP / MADL | `/root/protocol/` | Agent discovery protocol — OSS-published |
| Rosetta | `/root/rosetta/` | Agent onboarding spec — npm-published (this very tool) |
| Cascade | `/root/cascade/` | Geopolitical + financial intelligence vertical (mentioned in philosphy.md) |
| ContextSync Protocol | `github.com/metisos/contextsync-protocol` | Public open spec v0.2; this prototype embodies it locally |

## Reading order for a new agent

If you're new to this project and need to get oriented fast, read in this order:

1. **`docs/philosphy.md`** — what the project is *for*
2. **`docs/MetisOS_OnePager.md`** — the four-layer stack
3. **`newprd.md`** — what's being built (the production design)
4. **`docs/RCOM_ARCHITECTURE.md` §8** — how the daemon actually works
5. **`docs/SESSION_2026-05-07_BUILD.md`** — most recent state of the prototype
6. **`docs/RCOM_FORMAT.md`** — the file format and why it is the way it is

Skip `prd.md` unless you need history.

## Gotchas

- **The 7 philosophy verbs (`philosphy.md`) and the 5 reasoning-loop verbs (dashboard image)** don't agree. Reconciliation pending. Don't treat either as canonical without flagging the conflict.
- **Brand naming is settled but dual-meaning** — "Context Vault" is both the platform brand AND the storage substrate component. The OnePager uses MetisOS as the OS framing; the Product Plan uses Context Vault as the platform brand. Both are intentional; don't flatten.
- **The Product Plan is a draft for discussion, dated 2026-05-07.** Don't quote its specifics as locked-in without checking with Christian.
- **`docs/philosphy.md` is misspelled** (missing "o" — should be "philosophy.md"). Don't "fix" it without asking; the link may be referenced elsewhere.
