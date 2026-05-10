# MetisOS

**The operating system for the agent-native organization.**

*Context Vault is the storage layer. Operators do the work. ADP makes them findable. Rosetta makes them onboardable. Together they are the OS that runs the company.*

---

## The premise

Every organization today is a federation of stovepipes — Slack, Notion, Drive, Salesforce, Jira, GitHub, email, SharePoint, dozens more. Each holds context the next system cannot see, the next employee cannot find, and the next AI agent has to be force-fed. Running a company is, in practice, the work of losing context constantly: when someone leaves, when a tool changes, when a quarter closes, when a project hands off, when an agent is replaced.

MetisOS replaces the stovepipes with one substrate. **Every artifact your organization produces — code, docs, contracts, calls, tickets, decisions, evidence — lives as a node in one graph, with every relationship typed, every version preserved, every read and write logged, and every permission enforced by construction.** Humans use the apps they already use. AI agents are first-class citizens of the same store. The organization stops leaking context.

---

## The four layers

```
   ┌──────────────────────────────────────────────────────────┐
   │  ADP — Discovery                                         │
   │  Every agent, service, and capability has an identity.   │
   │  An LLM in legal can find the compliance Operator the    │
   │  same way a browser finds a website.                     │
   └──────────────────────────────────────────────────────────┘
   ┌──────────────────────────────────────────────────────────┐
   │  Rosetta — Onboarding                                    │
   │  Every department, project, and system is documented    │
   │  in a structured artifact a new human or agent can read │
   │  in 1,500 tokens. No more tribal knowledge.              │
   └──────────────────────────────────────────────────────────┘
   ┌──────────────────────────────────────────────────────────┐
   │  Operators — Execution                                   │
   │  Policy-bounded autonomous agents that do work.          │
   │  Sales follow-up, compliance scan, code review, ticket  │
   │  triage. Every action produces evidence.                 │
   └──────────────────────────────────────────────────────────┘
   ┌──────────────────────────────────────────────────────────┐
   │  Context Vault — Storage                                 │
   │  The substrate. Content-addressed artifacts, typed edges,│
   │  full version DAG, append-only provenance, federated    │
   │  across machines. Mounts as a normal filesystem.         │
   └──────────────────────────────────────────────────────────┘
```

---

## A day inside an org running on MetisOS

**7:30 AM.** A customer-support Operator triages overnight tickets. It traces a recurring complaint back through `cites` edges to a Q3 engineering postmortem, links the new tickets to it, files a follow-up on the engineering team's queue. No ticket-to-bug ETL. No copy-paste.

**9:00 AM.** The engineering lead opens VS Code at `/metis/engineering/` and sees the follow-up appear in her normal file tree, next to the postmortem it references. She reads three connected artifacts and has full context. No standup recap needed.

**10:30 AM.** A sales Operator scans last week's call notes from `/metis/sales/`, identifies a pattern of customer asks, creates a feature request with `informed-by` edges to all eleven calls, submits it to product. Product immediately knows which customers care and what they said.

**1:00 PM.** A compliance Operator scans every artifact created this week, flags one sales doc that uses unapproved pricing language, files a correction. Provenance shows exactly who wrote it, who read it, whether it left the building.

**3:00 PM.** A new hire's onboarding is a guided Rosetta walk through `/metis/` — architecture doc, the ADRs that produced it, the postmortems that informed those ADRs — no human onboarder required, three hours instead of three weeks.

**5:00 PM.** The CEO asks the executive Operator, "What did we learn this week?" The Operator queries the most-cited and most-edited new artifacts across departments, summarizes, cites every source. Every claim is auditable.

Across the entire day: nothing was re-entered, nothing was lost, every action has provenance, every Operator and every human worked from the same substrate.

---

## What becomes possible

- **Onboarding collapses.** Humans and AI alike load institutional context in tokens, not weeks. New employees ramp in days. New agents deploy in minutes.
- **Audit becomes a query.** Compliance, security, regulatory review — these stop being projects and become standing queries against the provenance log. SOC 2, HIPAA, GDPR are dashboards, not fire drills.
- **Institutional memory survives turnover.** When an employee leaves, the context stays in the Vault. When an agent is replaced, the next one inherits the same artifacts.
- **AI becomes headcount.** Operators have identities, responsibilities, reporting lines, and evidence trails. They are managed like employees, not like scripts.
- **The org's IP compounds.** Every artifact is permanently linked to its sources, its uses, its derivatives. Every decision is traceable to the inputs that produced it.
- **Cross-functional visibility is automatic** (subject to permissions). Sales sees the engineering decisions that affect their customers. Legal sees how contracts are being interpreted. The CEO sees what's actually changing in the company without weekly reports.

---

## The pitch in one paragraph

MetisOS is what an organization looks like when its file system knows what's connected to what, who's seen what, and who's allowed to do what. Context Vault is the foundation: a graph filesystem mounted as a normal filesystem, federated across every machine, with versioning and provenance built in. Operators are the workers running on top of it. ADP makes them findable across the org. Rosetta lets a new agent or employee walk in and immediately know where they are. The result is a company that does not leak context — across people, across tools, across time, across the boundary between humans and AI.

---

*Storage: Context Vault. Execution: MetisOS Operators. Discovery: ADP. Onboarding: Rosetta. One platform. One organization. One source of truth.*
