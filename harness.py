"""Autoresearch harness for the RCOM filesystem experiment.

DO NOT MODIFY this file during the ratchet loop. The agent modifies
filesystem.py only. This file is the fixed substrate: corpus generator,
metric computation, experiment runner, and logger.

Usage: python harness.py run
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import pathlib
import re
import shutil
import sys
from datetime import datetime, timedelta, timezone

SEED = 42
HERE = pathlib.Path(__file__).parent.resolve()
CORPUS_DIR = HERE / "corpus"
RESULTS_DIR = HERE / "results"
LOG_PATH = RESULTS_DIR / "log.jsonl"
FILESYSTEM_PATH = HERE / "filesystem.py"

BASE_DATE = datetime(2026, 4, 23, tzinfo=timezone.utc)

# ---------------------------------------------------------------------------
# Corpus specification
# ---------------------------------------------------------------------------

# Each entry: (id, title, tier, tags, summary_sentence, detail_paragraph)
CORPUS_SPEC = [
    # compliance (8): 2 L1, 3 L2, 2 L3, 1 L4
    ("compliance/data-retention-policy", "Data Retention Policy", "L1",
     ["retention", "policy", "data", "lifecycle", "gdpr"],
     "Defines how long customer data, employee data, and operational logs are retained before deletion.",
     "Customer PII is retained for 7 years after account closure. Operational logs are kept 90 days. Employee records follow local labor law minimums. Deletion is enforced by the nightly retention job."),
    ("compliance/incident-response-plan", "Incident Response Plan", "L1",
     ["incident", "response", "security", "oncall", "escalation"],
     "Step-by-step runbook for security and data incidents, from detection through postmortem.",
     "Tier-1 severities page the on-call within 5 minutes. The IC owns comms, scribe owns timeline, remediator owns fix. Legal is looped in for any data exposure. Postmortem is mandatory within 5 business days."),
    ("compliance/gdpr-checklist", "GDPR Compliance Checklist", "L2",
     ["gdpr", "compliance", "privacy", "eu", "dsar"],
     "Article-by-article checklist for GDPR compliance covering data subjects' rights, lawful basis, and DPO duties.",
     "Covers Articles 5 through 21 with evidence requirements for each. DSARs must be fulfilled within 30 days. Article 17 erasure requests are routed through the retention team. Audit cadence is quarterly."),
    ("compliance/soc2-controls", "SOC 2 Type II Controls", "L2",
     ["soc2", "controls", "audit", "security"],
     "The operational controls evidenced in the annual SOC 2 Type II audit.",
     "Control families CC1 through CC9 mapped to implementation evidence. Access reviews quarterly. Change management gates enforced via code review. Vendor reviews annual."),
    ("compliance/privacy-notice", "Customer Privacy Notice", "L2",
     ["privacy", "notice", "customer", "disclosure"],
     "Public-facing privacy notice describing data collection, use, sharing, and user rights.",
     "Collected data categories: identity, usage, device. Legal bases: contract, legitimate interest, consent. Subprocessor list maintained on the trust page. Last review: 2026-03-10."),
    ("compliance/vendor-risk-assessment", "Vendor Risk Assessment Process", "L3",
     ["vendor", "risk", "assessment", "tpr"],
     "Process for assessing new third-party vendors before contract signature.",
     "Risk tiers: strategic, material, operational. Strategic vendors require SOC 2 report, pen test attestation, and executive sponsor sign-off. Renewals require annual reassessment. Process owned by compliance."),
    ("compliance/audit-log-requirements", "Audit Log Requirements", "L3",
     ["audit", "logs", "retention", "immutability"],
     "What must be logged, where, and for how long to satisfy audit requirements.",
     "All privileged actions, all customer data access, and all configuration changes are logged to the immutable audit sink. Retention 7 years. Logs are reviewed on sampling basis by internal audit."),
    ("compliance/summary-privacy-program", "Privacy Program Summary", "L4",
     ["privacy", "summary", "program"],
     "Executive summary of the full privacy program, consolidating retention, GDPR, and public notice.",
     "Privacy program rests on three pillars: retention policy (lifecycle), GDPR compliance (subject rights), and the customer-facing notice (transparency). This summary is refreshed quarterly from the underlying documents."),

    # engineering (15): 3 L1, 5 L2, 5 L3, 2 L4
    ("engineering/runbook-deploy", "Production Deployment Runbook", "L1",
     ["runbook", "deploy", "production", "release"],
     "Step-by-step procedure for deploying to production, including rollback.",
     "Pre-flight: confirm green CI, feature-flag gating in place. Deploy order: migrations, workers, web. Smoke test suite must pass. Rollback: revert helm release and rerun migrations with down flag."),
    ("engineering/runbook-on-call", "On-Call Runbook", "L1",
     ["oncall", "runbook", "paging", "escalation"],
     "What to do when paged, who to escalate to, and where the dashboards live.",
     "Acknowledge within 5 minutes. Open an incident channel if severity S1/S2. Primary dashboards: latency, error rate, queue depth. Escalation ladder: primary -> secondary -> engineering manager -> director."),
    ("engineering/deployment-production", "Production Deployment Procedure", "L1",
     ["deployment", "production", "procedure", "cutover"],
     "Formal procedure (not runbook) for production deployment changes, for audit.",
     "Change types: standard, normal, emergency. Standard changes use runbook directly. Normal requires CAB review. Emergency requires director approval and retroactive CAB. All changes logged in change-management system."),
    ("engineering/adr-001-auth", "ADR 001: Authentication Architecture", "L2",
     ["adr", "auth", "architecture", "decision", "jwt"],
     "Architectural decision record choosing JWT+refresh-token auth with a central auth service.",
     "Context: need SSO-ready, mobile-friendly auth. Decision: JWT access tokens (15 min), refresh tokens (30 day), central auth service. Consequences: token revocation requires blacklist cache; refresh flow must be atomic."),
    ("engineering/adr-002-caching", "ADR 002: Caching Strategy", "L2",
     ["adr", "caching", "architecture", "decision", "redis"],
     "Architectural decision record on caching strategy: Redis-backed read-through cache with TTL-based invalidation.",
     "Context: read-heavy workload, DB hot spots. Decision: Redis read-through with key-version invalidation. Consequences: cache-stampede risk mitigated by request-coalescing. Stale-while-revalidate permitted up to 60s."),
    ("engineering/api-design-auth", "Auth Service API Design", "L2",
     ["api", "auth", "design", "oauth"],
     "HTTP/gRPC interface for the auth service including token issuance, validation, and revocation.",
     "Endpoints: POST /token (issue), POST /introspect (validate), POST /revoke, POST /refresh. Error taxonomy: 401 invalid, 403 revoked, 429 rate limited. SLO: p99 under 50ms for introspect."),
    ("engineering/runbook-incident-response", "Engineering Incident Response Runbook", "L2",
     ["runbook", "incident", "response"],
     "Engineering-facing incident response flow, complementary to the compliance-side plan.",
     "IC assignment automatic from on-call. Scribe manually assigned. Comms cadence every 30 min for active incidents. Incident channel convention: #inc-YYYYMMDD-slug. All incidents auto-link to jira epic."),
    ("engineering/postmortem-q3-incident", "Postmortem: Q3 Production Incident", "L2",
     ["postmortem", "incident", "q3", "caching", "outage"],
     "Postmortem of the Q3 2025 production outage caused by cache invalidation race condition.",
     "Impact: 47 minutes of elevated error rate, 12% request failures at peak. Root cause: concurrent writes to the same cache key without request coalescing. Corrective actions: request coalescing library (done), synthetic canary for cache-layer latency (in progress)."),
    ("engineering/adr-003-queue", "ADR 003: Async Queue Platform", "L3",
     ["adr", "queue", "architecture", "kafka", "sqs"],
     "Architectural decision record on async queue platform: Kafka for event-streaming, SQS for task queues.",
     "Context: need durable async processing for ingest and billing. Decision: Kafka (streaming), SQS (tasks). Consequences: ops burden of Kafka; SQS 14-day max retention; dead-letter topics mandatory."),
    ("engineering/api-design-ingest", "Ingest API Design", "L3",
     ["api", "ingest", "design", "streaming"],
     "HTTP endpoint for ingesting customer event streams into the Kafka pipeline.",
     "Endpoint: POST /v1/ingest with NDJSON body, up to 4MB per request. Auth via API key. Backpressure via 429 with Retry-After. Idempotency key header required for at-most-once semantics."),
    ("engineering/runbook-database-failover", "Database Failover Runbook", "L3",
     ["runbook", "database", "failover", "postgres"],
     "Procedure for failing over the primary Postgres to the replica in degraded scenarios.",
     "Pre-flight: confirm replica lag under 5s. Failover: promote replica, update pgbouncer config, restart workers. Post-flight: verify writes succeed, reseed metrics. Owner: platform team."),
    ("engineering/postmortem-cache-invalidation", "Postmortem: Cache Invalidation Regression", "L3",
     ["postmortem", "cache", "invalidation", "regression"],
     "Postmortem of the cache invalidation bug introduced in the v2.3 release.",
     "Impact: stale user data shown to 3% of users for 4 hours. Root cause: key-version increment omitted on one write path. Corrective: unit test added for version increment on all write paths."),
    ("engineering/postmortem-billing-outage", "Postmortem: Billing Queue Outage", "L3",
     ["postmortem", "billing", "queue", "outage"],
     "Postmortem of the billing queue outage caused by dead-letter loop saturation.",
     "Impact: 6 hours of delayed invoicing. Root cause: poison messages in dead-letter topic retried in loop due to missing poison-pill detector. Corrective: poison-pill detection (done), DLQ depth alert (done)."),
    ("engineering/summary-auth-stack", "Summary: Authentication Stack", "L4",
     ["summary", "auth", "stack"],
     "Consolidated view of the auth architecture: ADR + API design in one place.",
     "The auth stack is a central service issuing JWTs backed by a refresh-token store. This summary ties together ADR 001 (the decision) and the API design (the interface) for quick orientation."),
    ("engineering/summary-incidents", "Summary: Recent Production Incidents", "L4",
     ["summary", "incidents", "postmortems"],
     "Consolidated summary of the three production incidents in the last two quarters.",
     "Three incidents: Q3 outage (caching race), cache-invalidation regression (v2.3), billing queue outage (DLQ loop). Common theme: async coordination edge cases. Corrective work tracked in Jira epic INC-Q4."),

    # product (10): 2 L1, 2 L2, 5 L3, 1 L4
    ("product/prd-rcom-filesystem", "PRD: RCOM Filesystem", "L1",
     ["prd", "rcom", "filesystem", "agents"],
     "Product requirements for the RCOM filesystem: a human-readable, agent-addressable organizational data store.",
     "Goals: dual-representation (human + agent), tier-aware context, provenance-tracked. Non-goals: replace the document management system, replace the data warehouse. Success: agents operate on org data with 70%+ task accuracy."),
    ("product/roadmap-2026", "2026 Product Roadmap", "L1",
     ["roadmap", "2026", "planning"],
     "The quarterly product roadmap for 2026 covering platform, applied, and research workstreams.",
     "Q1: RCOM spec and reference impl. Q2: customer pilot. Q3: agent console v2. Q4: scale to 10 design-partner orgs. Themes: trust, context, provenance. Refreshed monthly."),
    ("product/prd-agent-console", "PRD: Agent Operations Console", "L2",
     ["prd", "agents", "console", "observability"],
     "Product requirements for the operations console that lets humans observe and intervene in long-running agents.",
     "Key capabilities: live transcript view, inject-message, pause/resume, audit trail. Primary user: platform operator. Not for end customers."),
    ("product/user-research-enterprise", "User Research: Enterprise Segment", "L2",
     ["research", "users", "enterprise"],
     "Synthesis of 12 interviews with enterprise customers on agent adoption barriers.",
     "Top barriers: auditability (9/12), data sovereignty (8/12), SSO integration (6/12). Willingness to pilot if audit trail is provable and data stays in their cloud. Targets: Fortune 1000 tech companies."),
    ("product/prd-ingest-pipeline", "PRD: Unified Ingest Pipeline", "L3",
     ["prd", "ingest", "pipeline"],
     "Product requirements for the unified ingest pipeline replacing three ad-hoc ingest paths.",
     "Consolidates: customer events, CDC stream, batch imports. Target: single API, consistent schema evolution, replay support. Blocked on: schema registry selection."),
    ("product/prd-billing-v2", "PRD: Billing v2", "L3",
     ["prd", "billing", "v2"],
     "Product requirements for the rewritten billing system after the Q3 billing outage.",
     "Goals: usage-based pricing support, multi-currency, tax computation via Stripe Tax. Deprecates legacy flat-rate system. Migration plan: dual-write for 90 days, cutover, wind-down."),
    ("product/user-research-smb", "User Research: SMB Segment", "L3",
     ["research", "users", "smb"],
     "Synthesis of 8 interviews with SMB customers on product fit and willingness to pay.",
     "Top value drivers: time-to-first-result (7/8), pricing transparency (5/8). Barriers: setup complexity (6/8). Pricing tolerance: $200-$1000/mo; >$1k requires procurement."),
    ("product/user-research-individual", "User Research: Individual Developer", "L3",
     ["research", "users", "individual", "developer"],
     "Synthesis of 15 interviews with individual developers exploring the agent platform.",
     "Top value drivers: speed of iteration (12/15), cost predictability (10/15). Barriers: auth setup friction (8/15), doc findability (7/15). Price tolerance: $20-$50/mo for individual tier."),
    ("product/competitive-analysis-agents", "Competitive Analysis: Agent Platforms", "L3",
     ["competitive", "analysis", "agents"],
     "Comparative analysis of the major agent platform competitors along capability and pricing axes.",
     "Competitors covered: incumbent cloud vendors' agent frameworks, OSS agent toolkits, and vertical AI startups. Our differentiators: provenance, tier-aware context, audit-by-default."),
    ("product/summary-user-research", "Summary: User Research Across Segments", "L4",
     ["summary", "research", "users"],
     "Consolidated view of the three user-research studies across enterprise, SMB, and individual.",
     "Common theme: setup friction and auditability are mentioned across all three segments. Diverging themes: enterprise wants data sovereignty; SMB wants pricing transparency; individual wants speed."),

    # hr (7): 3 L1, 3 L2, 1 L3
    ("hr/onboarding-checklist", "New Hire Onboarding Checklist", "L1",
     ["onboarding", "newhire", "hr", "checklist"],
     "Checklist a new hire's manager and IT run through in the first two weeks.",
     "Day 1: laptop, accounts, buddy assignment. Week 1: team intros, first-week project, 1:1 cadence set. Week 2: ramp-up review, goal-setting kickoff."),
    ("hr/pto-policy", "PTO Policy", "L1",
     ["pto", "policy", "hr", "timeoff"],
     "Paid time off policy including accrual, carryover, and approval flow.",
     "Accrual: 20 days/year, accrued monthly. Carryover: up to 5 days. Approval: manager + HR for >5 days. Sick leave separate and uncapped. Sabbatical eligibility at 5 years."),
    ("hr/org-chart", "Organization Chart", "L1",
     ["org", "chart", "structure", "reporting"],
     "Current reporting structure across engineering, product, go-to-market, and operations.",
     "Leadership team: CEO, CTO, VP Eng, VP Product, VP Sales, Head of Ops, Head of Finance. Team sizes: eng 38, product 9, sales 14, ops 6, finance 3. Updated monthly."),
    ("hr/compensation-philosophy", "Compensation Philosophy", "L2",
     ["compensation", "philosophy", "comp", "equity"],
     "How we think about cash, equity, and bonus structures and why.",
     "Cash: 60th percentile of market. Equity: 75th percentile for early employees, 50th thereafter. Bonus: none at IC level; capped at 15% at leadership level. Bands reviewed annually."),
    ("hr/performance-review-template", "Performance Review Template", "L2",
     ["performance", "review", "template", "ratings"],
     "The template managers use for semi-annual performance reviews.",
     "Sections: accomplishments, growth areas, calibration input, promotion readiness. 5-point rating scale. Peer feedback aggregated anonymously. Calibration happens at the team-lead level before final ratings."),
    ("hr/remote-work-policy", "Remote Work Policy", "L2",
     ["remote", "policy", "work", "hr"],
     "Policy governing remote work eligibility, expectations, and tax implications.",
     "Default: hybrid (2 days in office). Fully remote with VP approval. Tax-nexus check required before out-of-state relocation. Equipment stipend $2k, home-internet stipend $100/mo."),
    ("hr/hiring-rubric", "Engineering Hiring Rubric", "L3",
     ["hiring", "rubric", "interview", "engineering"],
     "Scoring rubric for engineering interviews covering technical depth, collaboration, and ownership.",
     "Four dimensions: technical, systems thinking, collaboration, ownership. 1-5 scale each. Hire bar: no dimension below 3, average >=3.5. Calibration quarterly across the interview panel."),

    # finance (10): 0 L1, 2 L2, 7 L3, 1 L4
    ("finance/expense-policy", "Expense Policy", "L2",
     ["expense", "policy", "reimbursement", "finance"],
     "What employees can expense, how to submit, and approval thresholds.",
     "Meals: $50/day domestic, $100/day international. Travel: economy domestic, premium-economy on long-haul international. Approvals: manager up to $500, director up to $5000, CFO above. Submission within 30 days."),
    ("finance/board-deck-q3", "Q3 Board Deck", "L2",
     ["board", "deck", "q3", "quarterly"],
     "The Q3 board deck covering revenue, product, team, and risks.",
     "Revenue: $4.2M ARR (+18% QoQ). Top risk: enterprise sales cycle length. Product: RCOM pilot launched. Team: 12 hires, 4 departures. Next quarter focus: pilot conversion and expansion."),
    ("finance/quarterly-q1-2026", "Q1 2026 Quarterly Report", "L3",
     ["quarterly", "q1", "2026", "financial"],
     "Q1 2026 quarterly financial report with revenue, expenses, and cash position.",
     "Revenue $3.1M, expenses $4.8M, cash runway 19 months. Burn lowered by deferring two hires. Customer count 142 (+8 net new). Gross margin 74%."),
    ("finance/quarterly-q2-2026", "Q2 2026 Quarterly Report", "L3",
     ["quarterly", "q2", "2026", "financial"],
     "Q2 2026 quarterly financial report.",
     "Revenue $3.6M, expenses $5.0M, cash runway 17 months. Customer count 158 (+16 net new, best quarter YoY). Gross margin 75%. NRR 118%."),
    ("finance/quarterly-q3-2026", "Q3 2026 Quarterly Report", "L3",
     ["quarterly", "q3", "2026", "financial"],
     "Q3 2026 quarterly financial report (projection through Sep 30).",
     "Projected revenue $4.2M, expenses $5.3M. Expansion pipeline strong. Enterprise pilot conversion the single biggest swing factor."),
    ("finance/quarterly-q4-2025", "Q4 2025 Quarterly Report", "L3",
     ["quarterly", "q4", "2025", "financial"],
     "Q4 2025 quarterly financial report closing out the calendar year.",
     "Revenue $2.6M, expenses $4.2M, cash runway 21 months at close. Customer count 134. Gross margin 72%. Q4 was the annual close and planning quarter."),
    ("finance/budget-template-eng", "Engineering Budget Template", "L3",
     ["budget", "template", "engineering"],
     "The template used to build the engineering budget: headcount, infra, tools.",
     "Line items: headcount (fully-loaded), AWS, vendor tools (Datadog, Linear, GitHub), training. Annual with quarterly reforecast. Variance threshold: 10%."),
    ("finance/budget-template-ga", "G&A Budget Template", "L3",
     ["budget", "template", "ga", "overhead"],
     "The template used to build the G&A budget."),
    ("finance/revenue-projection-q3", "Q3 Revenue Projection", "L3",
     ["revenue", "projection", "q3", "forecast"],
     "Bottom-up revenue projection for Q3, combining pipeline, expansion, and churn.",
     "Committed: $3.1M. Best-case: $4.8M. Expected: $4.2M. Biggest swing factor: enterprise pilot conversion (3 accounts, $1.2M potential)."),
    ("finance/summary-quarterly-reports", "Summary: FY25-FY26 Quarterlies", "L4",
     ["summary", "quarterly", "financial"],
     "Consolidated view of the last four quarterly reports (Q4'25 through Q3'26).",
     "Revenue trajectory: $2.6M -> $3.1M -> $3.6M -> $4.2M (projected). Margin stable ~73-75%. Burn flat despite revenue growth, reflecting deliberate hiring discipline."),
]

# Handle the one tuple that only has 4 content positions (budget-template-ga)
def _normalize_spec(spec):
    out = []
    for entry in spec:
        if len(entry) == 5:
            oid, title, tier, tags, summary = entry
            detail = summary
        else:
            oid, title, tier, tags, summary, detail = entry
        out.append((oid, title, tier, tags, summary, detail))
    return out

CORPUS_SPEC = _normalize_spec(CORPUS_SPEC)

# ---------------------------------------------------------------------------
# References (30 typed edges)
# ---------------------------------------------------------------------------
REFERENCES = [
    ("engineering/postmortem-q3-incident", "compliance/incident-response-plan", "cites"),
    ("engineering/postmortem-q3-incident", "engineering/adr-002-caching", "cites"),
    ("engineering/postmortem-cache-invalidation", "engineering/adr-002-caching", "cites"),
    ("engineering/postmortem-billing-outage", "engineering/adr-003-queue", "cites"),
    ("engineering/api-design-auth", "engineering/adr-001-auth", "cites"),
    ("engineering/api-design-ingest", "engineering/adr-003-queue", "cites"),
    ("engineering/runbook-incident-response", "compliance/incident-response-plan", "cites"),
    ("engineering/runbook-deploy", "engineering/deployment-production", "cites"),
    ("engineering/runbook-database-failover", "engineering/adr-002-caching", "cites"),
    ("engineering/runbook-on-call", "compliance/incident-response-plan", "cites"),
    ("product/prd-rcom-filesystem", "engineering/adr-001-auth", "cites"),
    ("product/prd-agent-console", "product/user-research-enterprise", "derives"),
    ("product/prd-ingest-pipeline", "product/user-research-smb", "derives"),
    ("product/roadmap-2026", "finance/board-deck-q3", "derives"),
    ("product/prd-billing-v2", "engineering/postmortem-billing-outage", "derives"),
    ("product/competitive-analysis-agents", "product/user-research-enterprise", "cites"),
    ("finance/revenue-projection-q3", "finance/board-deck-q3", "derives"),
    ("finance/revenue-projection-q3", "finance/quarterly-q3-2026", "derives"),
    ("finance/revenue-projection-q3", "finance/quarterly-q2-2026", "derives"),
    ("finance/budget-template-eng", "finance/board-deck-q3", "derives"),
    ("finance/budget-template-ga", "finance/board-deck-q3", "derives"),
    ("finance/quarterly-q1-2026", "finance/quarterly-q4-2025", "supersedes"),
    ("finance/quarterly-q2-2026", "finance/quarterly-q1-2026", "supersedes"),
    ("finance/quarterly-q3-2026", "finance/quarterly-q2-2026", "supersedes"),
    ("compliance/soc2-controls", "compliance/audit-log-requirements", "cites"),
    ("compliance/gdpr-checklist", "compliance/data-retention-policy", "cites"),
    ("compliance/privacy-notice", "compliance/data-retention-policy", "cites"),
    ("compliance/vendor-risk-assessment", "compliance/soc2-controls", "cites"),
    ("hr/onboarding-checklist", "hr/remote-work-policy", "cites"),
    ("hr/performance-review-template", "hr/compensation-philosophy", "cites"),
]
assert len(REFERENCES) == 30

# ---------------------------------------------------------------------------
# L4 constituents
# ---------------------------------------------------------------------------
L4_CONSTITUENTS = {
    "compliance/summary-privacy-program": [
        "compliance/data-retention-policy",
        "compliance/gdpr-checklist",
        "compliance/privacy-notice",
    ],
    "engineering/summary-auth-stack": [
        "engineering/adr-001-auth",
        "engineering/api-design-auth",
    ],
    "engineering/summary-incidents": [
        "engineering/postmortem-q3-incident",
        "engineering/postmortem-cache-invalidation",
        "engineering/postmortem-billing-outage",
    ],
    "product/summary-user-research": [
        "product/user-research-enterprise",
        "product/user-research-smb",
        "product/user-research-individual",
    ],
    "finance/summary-quarterly-reports": [
        "finance/quarterly-q4-2025",
        "finance/quarterly-q1-2026",
        "finance/quarterly-q2-2026",
        "finance/quarterly-q3-2026",
    ],
}

# ---------------------------------------------------------------------------
# Versions (15 objects with 2+ versions each)
# ---------------------------------------------------------------------------
# (object_id, [(version, author, days_ago, summary), ...])
VERSIONED = {
    "compliance/data-retention-policy": [
        ("1.0", "alice@metis", 220, "initial policy"),
        ("1.1", "alice@metis", 120, "added employee retention section"),
        ("1.2", "alice@metis", 30, "clarified log retention to 90 days"),
    ],
    "compliance/gdpr-checklist": [
        ("1.0", "jane@metis", 180, "initial article-by-article checklist"),
        ("1.1", "bob@metis", 40, "added article 17 erasure checklist"),
    ],
    "compliance/soc2-controls": [
        ("1.0", "jane@metis", 300, "initial mapping"),
        ("2.0", "jane@metis", 60, "SOC 2 Type II round 2 updates"),
    ],
    "engineering/adr-001-auth": [
        ("1.0", "mike@metis", 400, "initial decision"),
        ("1.1", "mike@metis", 150, "added refresh token flow notes"),
    ],
    "engineering/adr-002-caching": [
        ("1.0", "priya@metis", 210, "initial decision"),
        ("1.1", "priya@metis", 100, "added request coalescing after Q3 incident"),
        ("1.2", "mike@metis", 45, "clarified stale-while-revalidate window"),
    ],
    "engineering/api-design-auth": [
        ("1.0", "mike@metis", 380, "initial API design"),
        ("1.1", "mike@metis", 200, "added revoke endpoint"),
    ],
    "engineering/runbook-deploy": [
        ("1.0", "ops@metis", 500, "initial runbook"),
        ("1.5", "ops@metis", 90, "migration ordering clarified"),
        ("1.6", "ops@metis", 20, "helm rollback steps updated"),
    ],
    "engineering/postmortem-q3-incident": [
        ("1.0", "priya@metis", 200, "initial postmortem"),
        ("1.1", "priya@metis", 180, "corrective actions added"),
    ],
    "product/prd-rcom-filesystem": [
        ("0.1", "christian@metis", 90, "draft"),
        ("0.2", "christian@metis", 45, "expanded tier section"),
        ("1.0", "christian@metis", 10, "v1 ready for review"),
    ],
    "product/roadmap-2026": [
        ("2026.1", "lisa@metis", 120, "Q1 roadmap lock"),
        ("2026.2", "lisa@metis", 35, "Q2 mid-quarter update"),
    ],
    "product/prd-agent-console": [
        ("0.1", "lisa@metis", 80, "initial draft"),
        ("0.2", "lisa@metis", 15, "added pause/resume capability"),
    ],
    "hr/pto-policy": [
        ("1.0", "hr@metis", 600, "initial policy"),
        ("1.1", "hr@metis", 150, "sabbatical eligibility added"),
    ],
    "hr/compensation-philosophy": [
        ("1.0", "hr@metis", 400, "initial philosophy"),
        ("1.1", "hr@metis", 120, "bonus caps clarified"),
    ],
    "finance/expense-policy": [
        ("1.0", "finance@metis", 300, "initial policy"),
        ("1.1", "finance@metis", 80, "international per diem raised"),
        ("1.2", "finance@metis", 25, "submission window tightened to 30 days"),
    ],
    "finance/revenue-projection-q3": [
        ("1.0", "finance@metis", 45, "initial projection"),
        ("1.1", "finance@metis", 15, "pipeline updated after Q2 close"),
    ],
}
assert len(VERSIONED) == 15

# ---------------------------------------------------------------------------
# Provenance (25 recorded read/write ops)
# ---------------------------------------------------------------------------
PROVENANCE = [
    ("compliance-agent", "read", "hr/compensation-philosophy", 35),   # for P4
    ("compliance-agent", "read", "compliance/data-retention-policy", 40),
    ("compliance-agent", "read", "compliance/gdpr-checklist", 42),
    ("compliance-agent", "read", "compliance/soc2-controls", 44),
    ("compliance-agent", "write", "compliance/gdpr-checklist", 40),   # supports P1
    ("engineering-agent", "read", "engineering/adr-001-auth", 60),
    ("engineering-agent", "read", "engineering/adr-002-caching", 55),
    ("engineering-agent", "write", "engineering/adr-002-caching", 45),
    ("engineering-agent", "read", "engineering/runbook-deploy", 20),
    ("engineering-agent", "read", "engineering/postmortem-q3-incident", 30),
    ("engineering-agent", "read", "engineering/runbook-on-call", 14),
    ("engineering-agent", "read", "engineering/runbook-on-call", 10),
    ("engineering-agent", "read", "engineering/runbook-on-call", 5),
    ("exec-agent", "read", "product/roadmap-2026", 10),
    ("exec-agent", "read", "finance/board-deck-q3", 12),
    ("exec-agent", "read", "finance/revenue-projection-q3", 14),
    ("exec-agent", "read", "product/prd-rcom-filesystem", 8),
    ("exec-agent", "read", "hr/org-chart", 4),
    ("admin", "write", "product/roadmap-2026", 35),
    ("admin", "write", "hr/org-chart", 50),
    ("admin", "write", "engineering/adr-002-caching", 45),
    ("compliance-agent", "read", "compliance/vendor-risk-assessment", 60),
    ("compliance-agent", "write", "compliance/data-retention-policy", 30),
    ("engineering-agent", "read", "engineering/adr-001-auth", 150),
    ("engineering-agent", "write", "engineering/api-design-auth", 200),
]
assert len(PROVENANCE) == 25

# ---------------------------------------------------------------------------
# Permissions
# ---------------------------------------------------------------------------
# Per-actor permissions: which (domain or specific id) + modes (read, write).
# non-overlapping primary scopes, with a handful of explicit cross grants.

def _compute_permissions_for(oid, domain):
    """Return {actor: {'read': bool, 'write': bool}} for this object."""
    perms = {
        "engineering-agent": {"read": False, "write": False},
        "compliance-agent": {"read": False, "write": False},
        "exec-agent": {"read": False, "write": False},
        "admin": {"read": True, "write": True},
    }

    # engineering-agent: read+write engineering/*, read select product PRDs
    if domain == "engineering":
        perms["engineering-agent"] = {"read": True, "write": True}
    if oid in {
        "product/prd-rcom-filesystem",
        "product/prd-agent-console",
        "product/prd-billing-v2",
        "product/prd-ingest-pipeline",
    }:
        perms["engineering-agent"] = {"read": True, "write": False}

    # compliance-agent: read+write compliance/*, + select read grants
    if domain == "compliance":
        perms["compliance-agent"] = {"read": True, "write": True}
    if oid in {
        "engineering/api-design-auth",       # for A2
        "engineering/adr-001-auth",
        "hr/compensation-philosophy",        # needed for the P4 provenance
    }:
        perms["compliance-agent"] = {"read": True, "write": False}

    # exec-agent: read everything, write only board-deck and roadmap
    perms["exec-agent"] = {"read": True, "write": False}
    if oid in {"finance/board-deck-q3", "product/roadmap-2026"}:
        perms["exec-agent"] = {"read": True, "write": True}

    return perms


# ---------------------------------------------------------------------------
# Corpus assembly
# ---------------------------------------------------------------------------

LARGE_CONTENT_TARGET_BYTES = 52000  # for F5 size test

def _iso(dt):
    return dt.replace(microsecond=0).isoformat()

def _content_for(title, summary, detail, tags, large=False):
    body = (
        f"# {title}\n\n"
        f"{summary}\n\n"
        f"## Details\n{detail}\n\n"
        f"## Keywords\n{', '.join(tags)}\n"
    )
    if large:
        filler = ("This object exists to exercise the 50KB parse budget. "
                  "The filesystem must parse this in under 100ms. ") * 400
        body = body + "\n## Filler\n" + filler
    return body

def generate_corpus():
    """Produce the 50 canonical objects deterministically. Pure function of the spec."""
    # Build base objects from spec.
    objects = {}
    for i, (oid, title, tier, tags, summary, detail) in enumerate(CORPUS_SPEC):
        domain = oid.split("/", 1)[0]
        # pick one L3 object for F5 large-content exercise
        large = (oid == "finance/quarterly-q4-2025")
        created = BASE_DATE - timedelta(days=90 - (i % 90))
        updated = BASE_DATE - timedelta(days=(i * 3) % 60)
        content = _content_for(title, summary, detail, tags, large=large)
        objects[oid] = {
            "id": oid,
            "domain": domain,
            "title": title,
            "tier": tier,
            "tags": list(tags),
            "content": content,
            "version": "1.0",              # F4 Norway: stays a string
            "answer_field": "NO",          # F4 Norway: stays a string
            "created_at": _iso(created),
            "updated_at": _iso(updated),
            "refs": [],
            "versions": [],
            "access_log": [],
            "permissions": _compute_permissions_for(oid, domain),
        }

    # Attach references.
    for src, tgt, etype in REFERENCES:
        if src in objects and tgt in objects:
            objects[src]["refs"].append({"target": tgt, "type": etype})

    # Attach L4 constituents.
    for oid, constituents in L4_CONSTITUENTS.items():
        if oid in objects:
            objects[oid]["constituents"] = list(constituents)

    # Attach versions.
    for oid, versions in VERSIONED.items():
        if oid not in objects:
            continue
        vlist = []
        for v, author, days_ago, summary in versions:
            vlist.append({
                "version": v,
                "author": author,
                "timestamp": _iso(BASE_DATE - timedelta(days=days_ago)),
                "summary": summary,
            })
        # Sort oldest first, so get_versions returns ordered list with latest last.
        vlist.sort(key=lambda x: x["timestamp"])
        objects[oid]["versions"] = vlist
        # Set updated_at to the latest version timestamp.
        objects[oid]["updated_at"] = vlist[-1]["timestamp"]

    # Attach provenance.
    for actor, mode, oid, days_ago in PROVENANCE:
        if oid not in objects:
            continue
        objects[oid]["access_log"].append({
            "actor": actor,
            "mode": mode,
            "timestamp": _iso(BASE_DATE - timedelta(days=days_ago)),
        })
    for obj in objects.values():
        obj["access_log"].sort(key=lambda x: x["timestamp"])

    # Return in a stable order: spec order.
    return [objects[oid] for (oid, *_rest) in CORPUS_SPEC]


# ---------------------------------------------------------------------------
# Metrics
# ---------------------------------------------------------------------------

def approx_tokens(text):
    # Simple, monotonic token approximation. Good enough for delta comparisons.
    if not text:
        return 0
    return max(1, len(text) // 4)


def baseline_token_count(objects):
    """Tokens a naive verbose-JSON representation would consume."""
    total = 0
    for obj in objects:
        total += approx_tokens(json.dumps(obj, indent=2, sort_keys=True))
    return total


def current_token_count(corpus_dir):
    total = 0
    for p in pathlib.Path(corpus_dir).rglob("*"):
        if p.is_file():
            try:
                total += approx_tokens(p.read_text(errors="replace"))
            except Exception:
                pass
    return total


def round_trip_fidelity(fs, objects):
    """Write, read, write again. Fidelity = 1 - (diff bytes / total bytes)."""
    fs.write_corpus(objects)

    def snapshot():
        snap = {}
        for p in pathlib.Path(CORPUS_DIR).rglob("*"):
            if p.is_file():
                try:
                    snap[str(p.relative_to(CORPUS_DIR))] = p.read_bytes()
                except Exception:
                    pass
        return snap

    state_a = snapshot()
    read_back = fs.read_corpus()
    fs.write_corpus(read_back)
    state_b = snapshot()

    total = sum(len(v) for v in state_a.values()) or 1
    diff = 0
    for k in set(state_a) | set(state_b):
        a = state_a.get(k, b"")
        b = state_b.get(k, b"")
        if a == b:
            continue
        # count differing bytes; align by length
        m = max(len(a), len(b))
        matches = sum(1 for i in range(min(len(a), len(b))) if a[i] == b[i])
        diff += m - matches
    return max(0.0, 1.0 - diff / total)


# ---------------------------------------------------------------------------
# Experiment runner
# ---------------------------------------------------------------------------

def load_filesystem_module():
    spec = importlib.util.spec_from_file_location("filesystem", str(FILESYSTEM_PATH))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def clean_corpus_dir():
    if CORPUS_DIR.exists():
        shutil.rmtree(CORPUS_DIR)
    CORPUS_DIR.mkdir(parents=True, exist_ok=True)


def compute_score(accuracy, efficiency, fidelity, retrieval):
    return 0.40 * accuracy + 0.25 * efficiency + 0.20 * fidelity + 0.15 * retrieval


def filesystem_hash():
    return hashlib.sha256(FILESYSTEM_PATH.read_bytes()).hexdigest()[:16]


def run_experiment():
    clean_corpus_dir()
    objects = generate_corpus()
    fs_mod = load_filesystem_module()
    fs = fs_mod.Filesystem(str(CORPUS_DIR))
    fs.write_corpus(objects)

    # Baseline token measurement uses the naive JSON dump.
    baseline_tokens = baseline_token_count(objects)

    # Eval tasks.
    import eval_tasks
    task_results = eval_tasks.run_all_tasks(fs, objects)
    retrieval_precision = eval_tasks.compute_retrieval_precision(fs)

    # Accuracy is the mean over task_results (each 0..1).
    task_scores = [float(r["score"]) for r in task_results]
    accuracy = sum(task_scores) / len(task_scores) if task_scores else 0.0

    # Fidelity (write/read/rewrite delta).
    fidelity = round_trip_fidelity(fs, objects)

    # Efficiency: tokens used vs naive baseline.
    current_tokens = current_token_count(CORPUS_DIR)
    ratio = current_tokens / baseline_tokens if baseline_tokens else 1.0
    efficiency = max(0.0, min(1.0, 1.0 - ratio))

    score = compute_score(accuracy, efficiency, fidelity, retrieval_precision)

    experiment_id = 1
    if LOG_PATH.exists():
        with LOG_PATH.open() as f:
            experiment_id = sum(1 for _ in f) + 1

    result = {
        "experiment_id": experiment_id,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "score": round(score, 4),
        "accuracy": round(accuracy, 4),
        "efficiency": round(efficiency, 4),
        "fidelity": round(fidelity, 4),
        "retrieval": round(retrieval_precision, 4),
        "filesystem_hash": filesystem_hash(),
        "tokens_current": current_tokens,
        "tokens_baseline": baseline_tokens,
        "task_breakdown": task_results,
    }

    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    with LOG_PATH.open("a") as f:
        f.write(json.dumps(result) + "\n")

    print(
        f"SCORE={score:.4f} | "
        f"accuracy={accuracy:.3f} | "
        f"efficiency={efficiency:.3f} | "
        f"fidelity={fidelity:.3f} | "
        f"retrieval={retrieval_precision:.3f}"
    )
    return result


def main(argv):
    if len(argv) < 2 or argv[1] != "run":
        print("Usage: python harness.py run")
        sys.exit(2)
    run_experiment()


if __name__ == "__main__":
    main(sys.argv)
