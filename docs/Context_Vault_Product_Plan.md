# Context Vault — Product Plan

**Date:** 2026-05-07
**Status:** Draft for discussion
**Owner:** Christian Johnson
**Scope:** Turn the working prototype into a sellable B2B platform.

---

## 1. Thesis

Every business runs on context that lives in 30 fragmented systems. The cost of that fragmentation scales with the stakes — in regulated industries it's measured in lawsuits, audits, and lives, not just productivity loss.

**Context Vault is the system of record for everything an organization knows.** Files, decisions, contracts, customer interactions, evidence, policies — all stored as typed, versioned, permission-checked artifacts in a filesystem-shaped substrate. Humans use it like Drive. AI agents use it like coworkers. Auditors query it like a database. Every action is logged. Every relationship is explicit. Nothing is lost.

The wedge is the filesystem. The moat is the graph, the agents, and the audit trail underneath it.

---

## 2. Brand and naming

**The platform is called Context Vault.** That is the umbrella product name buyers, investors, and the marketing site all use. The component projects retain their established names and brand equity inside that platform.

```
                       ┌─────────────────────────────┐
                       │       CONTEXT VAULT         │
                       │      (the platform)         │
                       └──────────────┬──────────────┘
                                      │
       ┌────────────────┬─────────────┼─────────────┬────────────────┐
       │                │             │             │                │
       ▼                ▼             ▼             ▼                ▼
  ┌─────────┐    ┌──────────┐   ┌────────┐   ┌─────────┐    ┌────────────────┐
  │ Context │    │  MetisOS │   │  ADP   │   │ Rosetta │    │   Verticals    │
  │  Vault  │    │ Operators│   │        │   │         │    │ "Context Vault │
  │(storage)│    │(execution)│  │(disc.) │   │(onboard)│    │  for Public    │
  └─────────┘    └──────────┘   └────────┘   └─────────┘    │  Safety", etc. │
                                                             └────────────────┘
```

| Layer | Component | Name (keep) | What it is |
|---|---|---|---|
| Storage substrate | Context Vault (the substrate) | **Context Vault** | The graph filesystem + provenance log + permission model |
| Execution | MetisOS Operators | **MetisOS Operators** | The agent runtime — Operators are the workers |
| Discovery | ADP / MADL | **ADP** | The agent discovery protocol; published OSS |
| Onboarding | Rosetta | **Rosetta** | The agent-context onboarding spec; npm-published |
| Verticals | per-industry products | **Context Vault for Public Safety**, etc. | Industry-specific schemas, Operators, dashboards on top of the platform |

The name "Context Vault" does double duty: it's the storage layer (technical term) AND the platform (commercial brand). At the platform level, "Context Vault" includes everything in the diagram. At the component level, Context Vault is specifically the substrate. This dual meaning is fine — buyers say "we're rolling out Context Vault" and engineers say "we're writing to the Context Vault" and both are accurate.

This pattern is the same shape as:
- **Microsoft 365** = the platform; Word, Excel, Teams, OneDrive = retained-name components
- **AWS** = the platform; S3, EC2, Lambda = retained-name components
- **Salesforce** = the platform; Sales Cloud, Service Cloud, Tableau = retained-name components

Each component keeps its mindshare with its existing audience (developers know ADP, npm users know Rosetta, public-safety customers know MetisOS Operators / PatrolWatch) while the platform unifies them for buyers who want one brand to procure.

**Open question:** retain MetisOS as the parent company / corporate brand, or fold everything into a "Context Vault by Metis Analytics" structure for marketing? My recommendation: keep Metis Analytics as the company name on legal docs; lead all customer-facing material with Context Vault as the platform; mention MetisOS Operators by name when referring to the agent runtime specifically.

---

## 3. The buyer

**Primary persona — the CISO at a regulated mid-market company (500-5,000 employees).**

Profile:
- Bought into AI for productivity but blocked by inability to audit what AI did
- Owns SOC 2, HIPAA, GDPR, or sector-specific compliance burdens
- Has spent the last two years buying point AI tools (chatbots, doc summarizers, copilots) and discovering each one has its own data silo, identity model, and audit gap
- Boards are asking about AI exposure; legal is nervous about provenance; engineering is shipping faster than governance can keep up
- Budget for "AI governance" is real and growing — currently being spent on Vanta, Drata, and consulting fees

Why they buy Context Vault: because compliance and AI adoption pull in opposite directions everywhere except here. Context Vault makes audit a query against the substrate instead of a project against five different systems.

**Secondary personas:**
- **Chief Data Officer / VP Data** — owns the org's data strategy, frustrated by Snowflake-ifies-everything-but-the-docs problem
- **VP Legal / GC** — owns contract lifecycle, frustrated by losing context when contracts move between systems
- **Director of Operations** at agencies / departments that produce evidence (police, hospitals, public health, insurance claims) — owns chain of custody

---

## 4. Competitive map

| Category | Examples | Where they fall short |
|---|---|---|
| File clouds | Box, Drive, OneDrive, SharePoint, Dropbox | No graph, no agent identity, no native AI provenance |
| Knowledge bases | Notion, Confluence, Coda | Read-only AI; no audit; not a system of record for ops/evidence |
| Agent platforms | Mem0, LangMem, LangChain, custom | Memory layers for individual agents; not org-level substrate |
| Compliance tools | Vanta, Drata, OneTrust | Map controls to evidence; don't store the evidence |
| Data platforms | Snowflake, Databricks, Palantir | Built for analytics over structured data; not for unstructured org context |
| Litigation/eDiscovery | Relativity, Everlaw | Backward-looking; activated after a problem |

**Context Vault sits in the middle of all of these and is none of them.** Position is "the org's operational system of record where AI is a first-class citizen and compliance is a query."

The closest comparable is **Palantir Foundry** for the substrate-with-verticals shape. Different go-to-market (we are bottom-up + AI-native; they are top-down + analyst-workstation-native), different price point, different deployment story. Useful comp for investors; not a feature comparison we want to invite.

---

## 5. Visual and UX direction

**Aesthetic principles:**

| Principle | Implementation |
|---|---|
| Corporate, not consumer | Box / Linear / Vercel-dashboard, not Notion / Slack |
| Filesystem-first | Folders + files are the primary metaphor; graph is a layer |
| Restrained color | One accent color, muted slate/charcoal palette, off-white surfaces |
| Professional iconography | Custom SVG line icons (Heroicons / Lucide style), no emoji anywhere |
| Generous whitespace | Density similar to Linear or Vercel, not Bloomberg terminal |
| Precise typography | Inter or IBM Plex Sans for UI; IBM Plex Mono for code/IDs |
| Restrained motion | Subtle fades and slides, no bounce, no pulse animations |

**Concrete look references:**
- **Linear** — clean, dark mode, precise interactions
- **Vercel dashboard** — monochrome with single accent, dense info on demand
- **Box** — file-first, enterprise-credible
- **Stripe Atlas** — professional, document-heavy, calm

**What to remove from the current prototype:**
- All emoji icons (folder, document, etc.) → SVG line icons
- Vibrant gradients in the header → flat or subtle gradient
- Pulsing/scanning badge animations → subtle status pills
- "Compliance Scan Bot," "Metis," and similar playful agent names → role-based names ("Compliance Reviewer," "Drafting Assistant")
- The library/Studio Ghibli framing → corporate operating-system framing

**What to add:**
- Org logo in header (configurable per tenant)
- Breadcrumb navigation in the file grid
- Keyboard shortcuts (Cmd+K for search, Cmd+N for new, etc.)
- A right-rail that surfaces the artifact's metadata, version history, and edges without modal interruption
- A persistent "Search the Vault" command palette

---

## 6. Information architecture

The app's surface, organized around what the user does:

```
Context Vault
├── Vault              ← the file-grid view (current main UI, refined)
│   ├── All artifacts
│   ├── Recent
│   ├── Shared with me
│   ├── My drafts
│   └── (per-domain folders, configurable per org)
│
├── Graph              ← visual graph view of artifact relationships
│   ├── Around an artifact (1-2 hops)
│   ├── Around a topic
│   └── Around a decision (timeline + edges)
│
├── Agents             ← list of Operators, their work, their grants
│   ├── Active
│   ├── Activity log
│   └── Permissions
│
├── Conversations      ← chat with Context Vault assistant + saved threads
│
├── Audit              ← provenance queries, export, compliance dashboards
│   ├── Who accessed what
│   ├── What did agent X do
│   ├── Compliance flags
│   └── Export (CSV, PDF, JSON for SIEM)
│
├── Admin              ← (org admins only)
│   ├── Members
│   ├── Domains and schemas
│   ├── Permissions and grants
│   ├── Agents and integrations
│   ├── Federation (peer vaults)
│   └── Billing
│
└── Settings           ← per-user preferences, API keys, integrations
```

The Vault is the default landing surface. Everything else is one nav click away.

---

## 7. Multi-tenancy and identity

The current prototype has one org per daemon. The product needs:

**Org model:**
- Tenant boundary at the daemon level (an org gets one or more daemons)
- Or — multi-tenant on shared daemon with row-level isolation (org_id column added to every table)
- **Recommendation:** start with daemon-per-tenant for the cloud-hosted offering and self-host. It's simpler, isolation is hard-edged, and federation already supports cross-daemon flows.

**User model:**
- SSO via SAML and OIDC (Okta, Google Workspace, Azure AD, custom IdP)
- Local password fallback for small teams
- 2FA enforcement at org level

**Agent model:**
- Agents are first-class identities (already true in the prototype)
- Service accounts for CI / programmatic access
- Per-agent grants, scoped by glob pattern
- API keys for individual agents to authenticate

**Roles (org-level):**
- Owner (everything)
- Admin (manage members, domains, agents, billing)
- Member (read-write per their grants)
- Viewer (read-only per their grants)
- Auditor (read provenance + read all artifacts; cannot write)

**Open question:** how do agents created by a member relate to that member's permissions? Two models — (a) agent inherits a subset of creator's grants, (b) agents are org-level entities that admins manage. I'd lean toward (b) for governance clarity.

---

## 8. MVP scope (target: 90 days)

What's in the first sellable product:

**Vault (file UX) — refined version of current prototype**
- Drive-style file grid with folder/domain navigation
- Upload (drag-drop, button, multi-file)
- Compose (rich-text editor, not just markdown textarea)
- Per-artifact modal: content, metadata, version history, typed edges (in/out)
- Search (FTS5 today, embeddings as next step)
- Activity feed
- Real-time updates via SSE

**Graph view**
- Around-an-artifact view: clickable graph of 1-2 hop neighbors, edge types as labels
- Filter by edge type
- Click to navigate

**Agents**
- One built-in: the Drafting Assistant (chat agent, read + write via tool calls)
- Agent gallery with one-click "install" for prebuilt Operators (compliance, summary, digest)
- Agent activity log
- Per-agent grants UI

**Audit**
- "Who accessed this?" query per artifact
- "What has agent X done?" query per agent
- Export to CSV
- One prebuilt compliance dashboard (SOC 2 Type II evidence pack)

**Admin**
- SSO via Google + Okta (start narrow)
- Member management, role assignment
- Domain creation and configuration
- Per-domain default permissions
- Billing portal (Stripe integration)

**Deployment**
- Cloud-hosted SaaS, single-region (US)
- Self-host package for on-prem (Docker Compose)
- (Federation between cloud + self-host comes in v1, not MVP)

**Out of MVP:**
- Multi-region cloud
- White-label / branded subdomains
- Marketplace for third-party Operators
- Mobile apps
- Vertical-specific schemas (covered separately under "vertical packs")

---

## 9. v1 scope (target: 6 months)

What gets added after MVP lands:

- **Federation** — connect a cloud Vault to an on-prem Vault, sync subsets of artifacts under policy
- **Embedding-based retrieval** for the chat agent and search, beyond vault-dump scale
- **Agent marketplace** — prebuilt Operators for common roles (Sales summary, Legal review, Compliance scan, Knowledge digest), one-click install with permission preview
- **Schema validation** for artifact types — contract template enforces clauses; evidence type enforces chain-of-custody fields
- **Mobile read-only app** — view + comment, light approve/reject flows
- **Integrations** — pull from Slack, Drive, Notion, Salesforce as ingest sources (each becomes a seed Operator)
- **Webhooks + API** for outbound events (SIEM, custom alerting)
- **First vertical pack: Public Safety** — packaged schemas, Operators, dashboards leveraging PatrolWatch IP

---

## 10. Pricing and packaging

**Three tiers.** Per-user pricing is the easiest sell; agent and storage pricing come into play at the upper tier.

| Tier | Price | What's in it |
|---|---|---|
| **Team** | $25/user/month, $300/yr | Up to 50 users, 1 cloud Vault, 100GB storage, 5 agents, basic audit, email support |
| **Business** | $75/user/month | Up to 500 users, federation between vaults, 1TB storage, 25 agents, advanced audit + compliance dashboards, SSO/SAML, API access, business-hours support |
| **Enterprise** | Custom (target $150-300/user/month + platform fee) | Unlimited users + agents + storage, on-prem option, vertical packs, dedicated success manager, 24/7 support, contractual SLAs, custom audit exports |

**Agent pricing:** included as a count per tier in MVP. In v1 introduce metered agent action pricing for high-volume Operators (e.g., compliance scans on every commit). This is the wedge for capturing AI-as-headcount value: as customers add more agents, ARR per customer grows without seat expansion.

**Storage:** included in tier. Overages billed at $0.05/GB-month. For binary-heavy customers (evidence, video), separate "Vault Archive" pricing for cold artifacts.

**Vertical packs:** $10-50K/year add-on per pack, included in Enterprise.

---

## 11. Go-to-market

**Sequence:**

**Phase 1 (months 0-6):** Self-serve + design partners
- Launch Team tier as self-serve sign-up on contextvault.com (or similar)
- Recruit 5-10 design partners on Business tier — one each in: legal services, compliance consulting, mid-market healthcare, fintech, agency-side public safety
- Build vertical pack 1 (Public Safety) with a flagship customer

**Phase 2 (months 6-12):** Inside sales for Business tier
- Hire 2-3 AEs targeting CISOs and CDOs at 500-2000 employee regulated companies
- Outbound based on AI-policy signal (companies announcing AI-governance hires, ISO 42001 adoption)
- Inbound from content (the philosophy doc, the RAG FAQ, the architecture walkthrough are all GTM assets)

**Phase 3 (year 2):** Field sales for Enterprise
- One enterprise AE per priority vertical
- Vertical pack 2 (Healthcare) and 3 (Legal/Contract management) launched

**Channels:**
- Direct (primary)
- Reseller partnerships with compliance firms (Vanta, Drata partners) for SMB
- SI partnerships with KPMG, Deloitte, Accenture for large regulated buyers

**Content:**
- The four documents we already have are the top-of-funnel:
  - One-pager → exec-level intro
  - Philosophy doc → why-now narrative
  - RAG FAQ → technical-buyer education
  - Architecture walkthrough → engineering due diligence
- Add: a short video demo of the day-in-the-life flow + a security whitepaper
- Open-source the protocol (already half-done in `protocol/`) for developer mindshare

---

## 12. Risks and mitigations

| Risk | Likelihood | Mitigation |
|---|---|---|
| Box / OneDrive add a "knowledge graph" feature | High | They will. But they can't add provenance + audit without breaking their existing identity / sharing model. Lead with the audit story; let them try to add it. |
| OpenAI / Anthropic build "Drive but smart" | Medium | They have model leverage but not enterprise-content-management leverage. Their natural play is "API for our model." Position Context Vault as model-agnostic. |
| Buyer says "we'll just use Glean" | High | Glean is search across silos. We are the substrate that makes the silos unnecessary. The pitch is "Glean searches your fragmentation; we replace it." |
| Slow procurement at regulated buyers | Certain | Self-serve Team tier captures bottom-up adoption; enterprise sales-cycle is months but high ACV. Run both motions. |
| Self-host complexity scares buyers | Medium | Cloud-first as default; self-host is a checkbox for the regulated minority who need it. Don't lead with deployment options. |
| Integrating with existing systems is slow | High | Partner-built ingest connectors via the agent marketplace. Each Slack/Drive/Notion connector is just an Operator. Open the SDK. |
| AI safety / governance backlash | Rising | Lean into it. Position Context Vault as the AI-governance answer, not as another AI-deployment risk. |

---

## 13. What we already have

Real assets the platform plan can leverage:

- **Working prototype** with FUSE, HTTP+SSE, content-addressed blobs, typed edges, provenance, permissions, peer sync, FTS search, an in-process LLM tool loop, and a working web UI — all in a single Node process. ~3,300 lines.
- **Two production-shape Operators** (compliance-scan-bot and metis-chat-agent) that demonstrate the agent-as-citizen model.
- **Strategic narrative complete** — one-pager, philosophy doc, RAG FAQ, architecture walkthrough.
- **First vertical proof** — PatrolWatch is deployed with paying customers in public safety; can be re-platformed onto Context Vault as the first vertical pack.
- **Adjacent IP** — Cascade (geopolitical/financial intelligence), ADP (agent discovery protocol with public OSS package), Rosetta (agent onboarding spec, npm-published).
- **Distribution wedge** — the existing MetisOS Public Safety customer base and the active CIA program bid.

This is an unusual position: most platform pitches at this stage are "we'll build it." This one is "we built it; we're packaging it."

---

## 14. The first 30 days, concretely

If we commit to this plan tomorrow, the work splits cleanly:

**Engineering**
- Strip the demo aesthetic from `proto/src/ui.ts`: replace emojis with SVG icons, drop the gradient palette, move to a corporate dark theme
- Add an account/login system (start with magic-link email; SSO comes in week 5-6)
- Add multi-tenancy at the daemon level (org_id boundary)
- Build the graph view (around-an-artifact)
- Build the audit page (provenance queries with filters)
- Build the admin console (members, domains, grants, agents)

**Product / design**
- Hire or contract a designer who's done corporate dashboard work (Linear-school, Vercel-school)
- Create a brand book — palette, typography, icon system, voice and tone
- Design the public marketing site (contextvault.com or similar)

**GTM**
- Land 3 design partners committed to using the MVP and giving feedback
- Stand up a contextvault.com site with the four docs gated behind email
- Start a customer advisory board (3-5 CISOs)

**Strategic**
- Decide: agent-action metered billing on/off in MVP
- Decide: one or three verticals as flagship (Public Safety alone, or Public Safety + Health + Legal)
- Decide: which component brands get loud marketing presence (e.g., is "ADP" surfaced to enterprise buyers, or only to developers?)

---

## 15. Open questions for Christian

1. **Component-brand visibility:** how loudly do MetisOS Operators, ADP, and Rosetta show up in customer-facing materials? My rec: ADP and Rosetta stay developer-facing (docs site, GitHub, npm); MetisOS Operators surfaces as a product family inside Context Vault; verticals lead with the Context Vault umbrella name.
2. **Verticals:** lead with Public Safety alone (depth), or Public Safety + 1-2 others (breadth)? My rec: Public Safety + 1 enterprise vertical, probably Legal.
3. **Deployment:** cloud-only at MVP, or cloud + self-host from day one? My rec: cloud-only at MVP. Self-host is huge engineering work and only ~10% of buyers absolutely need it.
4. **Open source:** OSS the daemon, or keep it commercial? My rec: OSS the protocol (ADP) and the SDK + Rosetta spec; keep the daemon binary commercial. Same model as MongoDB / Elastic / Sentry.
5. **Agent pricing:** per-seat included only, or metered from day one? My rec: included at MVP, metered in v1. Easier to land the first customers without a complicated bill.
6. **Funding shape:** the prototype is built; what's the round? Seed-extension to fund the platformization, or Series A on the strength of the prototype + design partners? My rec: seed-extension or pre-seed with the four docs + working demo + design-partner LOIs.

---

## 16. Closing

The unfair advantage here is not the technology — graph filesystems are buildable. It's the integrated whole: a working substrate with agents-as-citizens, a clean audit story, a real first vertical with paying customers, and a strategic narrative that's already four documents deep.

The work in front of us is packaging, not invention. That's a much faster zero-to-revenue path than the typical platform pitch, and the right move now is to commit to the brand, commit to the visual identity, recruit design partners, and turn the demo into a product in 90 days.

---

*Draft v0.1, 2026-05-07. Open for revision; sections 7 (multi-tenancy), 10 (pricing), and 15 (open questions) are the most likely to change after the first design-partner conversations.*
