# "Why not just use embeddings / RAG?"

The single most common question MetisOS will get. Here's the layered answer — pick the depth that matches your audience.

---

## The one-line answer

**RAG is a retrieval pattern. MetisOS is the system of record that retrieval pattern runs on.** They're not alternatives — they're different layers of the stack.

---

## The 30-second answer

RAG answers a question by stuffing some relevant chunks into a prompt. That's it. You still need a place where those documents *live*, with versioning, permissions, provenance, and relationships. RAG has no opinion on any of that. It sits on top of whatever fragmented mess the org already has — Drive, Notion, SharePoint, S3, Slack — and quietly inherits all the audit, identity, and freshness problems those systems have.

MetisOS replaces the fragmented substrate. Every artifact has a typed identity, a version history, a provenance log of every read and write, typed edges to other artifacts, and a permission check on every access. RAG can run *inside* MetisOS as a query tactic. We'll add embedding-based retrieval as the corpus grows past what fits in a system prompt. But the substrate is the point. RAG is the index; MetisOS is the database.

---

## The 2-minute answer (the version for an investor or technical buyer)

**RAG is read-only chunk retrieval. MetisOS is a substrate where context is first-class infrastructure.** Six concrete differences:

### 1. RAG returns chunks. MetisOS returns artifacts with lineage.

A RAG system can tell you "this paragraph is relevant." It cannot tell you that the paragraph is from a postmortem that informed an ADR that was implemented by a design doc currently under compliance review. Embeddings know about *similarity*. Typed edges know about *causation, supersession, and intent*. The graph is signal RAG cannot produce — it is the structural shape of how the organization thinks, not a vector distance.

### 2. RAG has no notion of identity, permissions, or version.

When a RAG-backed agent answers a question, the auditor cannot answer:
- Was the asking user allowed to see what the agent retrieved?
- What version of the document was used?
- Who originally wrote that paragraph?
- Who else has read it, and when?
- What downstream artifacts cite it?

In every regulated industry — public safety, healthcare, finance, defense, legal — these are not nice-to-haves. They are the difference between admissible and inadmissible. MetisOS records these by construction: every operation is permission-checked through `can(...)`, every read writes a provenance row, every artifact has a version DAG, and identity is enforced at the actor level. RAG bolts none of this on. RAG can't.

### 3. RAG is read-only. MetisOS agents write back as citizens.

A RAG agent answers, you copy-paste the answer somewhere else, and the loop closes outside the system. The org's knowledge graph does not grow.

In MetisOS, when the agent answers, it can also write — a new artifact, a typed edge linking it back to its sources, a flag on something risky, a summary in the right domain. Each of these writes is permanent, attributed, audit-logged, and visible to every other agent and human in the org. **The org's knowledge compounds with every interaction.** RAG produces ephemeral answers; MetisOS produces durable artifacts.

### 4. RAG is one agent at a time. MetisOS is a multi-agent ecosystem.

RAG is a question-answering pattern. It has nothing to say about multiple agents working concurrently on the same data, deconflicting their writes, citing each other's outputs, or being supervised by humans. MetisOS treats agents as actors with grants, identities, and provenance — exactly like employees. A compliance Operator and a chat assistant write to the same store. A sales-summary bot reads what the chat assistant wrote yesterday. The substrate scales to N agents because N agents are just N more rows in the actor table.

### 5. RAG fragments compound. MetisOS consolidates them.

The org-data problem isn't that AI can't read documents. It's that **context lives in 30 different systems with 30 different identity models, 30 different audit regimes, and no edges between them.** Adding RAG on top of that mess gives you a slightly smarter way to query 30 silos. It does not fix the silos. MetisOS replaces the substrate so context lives in one graph with one identity model and one audit log. The fragmentation that costs lives in public safety, billions in finance, and accuracy in healthcare goes away when context becomes infrastructure.

### 6. RAG is a 2023 architecture. Agents-as-citizens is a 2026 architecture.

In 2023, the question was: how do we make an LLM read our documents? RAG answered it.

In 2026, the question is: how do we run an organization where AI agents are first-class workers — writing, citing, deciding, taking actions — alongside humans, under one auditable substrate? RAG does not answer that. It cannot. Read-only chunk retrieval was never meant to.

MetisOS is the substrate. Embeddings can absolutely be a retrieval tactic inside it (and will be, at scale). But conflating "we use embeddings" with "we have a context platform" is the same category error as conflating "we have an index" with "we have a database."

---

## The technical answer (for an engineer)

| Concern | RAG / vector DB | MetisOS Context Vault |
|---|---|---|
| **System of record** | None — sits on top of one | Is the system of record |
| **Identity** | Caller identity per query, no actor model in the store | Actors table, grants table, every artifact tied to authoring actor |
| **Permissions** | Filter chunks at query time, often app-level | Default-deny, glob-pattern grants, enforced inside every read/write call |
| **Versioning** | None — re-embed on update | Append-only version DAG with content-addressed blobs |
| **Provenance** | None | Append-only log of every read and write per actor |
| **Relationships** | Cosine similarity in vector space | Typed directed edges as a first-class primitive |
| **Writes by agents** | Out of scope | First-class — agents are actors with grants, writes carry their author_id |
| **Federation** | Vector DB replication if you build it | SSE-based artifact replication built in |
| **Audit trail** | "What did the AI use?" → reconstruct from logs if you logged | "Who read what, when, and what was produced as a result?" → SQL query |
| **Schema evolution** | Re-index everything | Schema is per-artifact; old versions remain queryable |
| **Best at** | Finding similar text fast | Tracking what an org knows, who knows it, and how decisions get made |

The two layer cleanly: **MetisOS holds the truth; embeddings help you find what you need quickly inside it.** When the corpus exceeds what fits in a context window, MetisOS will use embeddings as the retrieval prefilter. The substrate doesn't change; the access pattern does.

---

## The pitchable line

> "Embeddings are how you search a corpus. MetisOS is how a corpus has identity, history, permissions, edges, and a future. The first is a feature inside the second."

---

*If a customer or investor still pushes — "but couldn't I build all that on top of a vector DB?" — the honest answer is: yes, and they'd end up rebuilding MetisOS. The interesting question isn't whether the substrate can be built. It's whether the substrate is the foundational layer, or an afterthought bolted onto a retrieval engine. We argue it's the foundation. Mission-critical buyers who already lost a quarter to "AI hallucinated a contract clause we couldn't audit" agree.*
