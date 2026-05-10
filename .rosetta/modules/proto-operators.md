# Module: proto-operators

> The two policy-bounded agents shipped with the prototype: a compliance scanner (read-only consumer + write-back via flag artifacts) and a conversational agent with tool-calling write access. Both are first-class actors in the Vault with their own identities and provenance trails.

## What an Operator is

A process that:
1. Subscribes to an SSE pattern from the Vault (or accepts inbound HTTP).
2. Runs a policy on each event — typically calls an LLM.
3. Writes back to the Vault as a registered actor, subject to the same `can(...)` permission checks as a human user.

Operators are **first-class actors**, not impersonators. Their writes carry their own `author_id` so provenance shows the agent as author. `agent_class: assistant | scanner | ...` distinguishes them from humans.

## The two implementations

### 1. compliance-scan-bot (`proto/examples/compliance-operator.ts`)

~240 lines, no new deps beyond what the daemon ships.

- Subscribes to SSE on `ctx://{org}/sales/**`
- Sends new sales content to **Groq `llama-3.3-70b-versatile`** with a strict-JSON compliance prompt
- On a flag: writes a `compliance/flag-*` artifact with a `flagged-for-review` typed edge back to the source

Verified end-to-end (2026-05-07): a sales doc with off-pricebook discount + false HIPAA claim + named-customer leak gets flagged with severity, reason, and quoted snippet within 3–5 seconds; a clean intro call passes silently.

### 2. metis-chat-agent (`proto/src/routes/chat.ts`)

349 lines. A conversational agent grounded in the Vault, with tool-calling for write operations.

- `POST /chat` endpoint
- **Per turn**: pulls every artifact the actor can read (filtered through `can(...)`), pulls recent edges, dumps them as a system prompt, sends to Groq
- **Tools** (OpenAI-compatible function-calling format Groq supports):
  - `create_artifact(domain, slug, title, content)` → writes through the same flushqueue as any other write
  - `add_edge(source, target, type)` → typed-edge insert
- Loop runs up to 5 iterations
- **Identity**: auto-registered as actor `metis-chat-agent` with `agent_class: assistant`. Writes carry `author_id=metis-chat-agent`, never impersonate the user
- Verified: "draft a one-page exec brief connecting the Q3 outage to the Q4 customer asks and link it back to its sources" → wrote `ctx://acme/exec/q4-auth-story-brief` with three `informed-by` edges in one round-trip

## Environment

Both Operators require:
```
GROQ_API_KEY=gsk_...
```

The current Groq key for development is in `/root/agentpattern/output.md` (per memory). Don't commit it.

## Designing a new Operator

The pattern is small. To add (say) a sentiment-tagging Operator:

1. **Identity** — register an actor: `POST /actors {id, agent_class}`.
2. **Permissions** — `POST /permissions` to grant the actor read access to its scope and write access to its own output domain.
3. **Subscribe** — `EventSource('/subscriptions?pattern=ctx://{org}/{scope}/**')`.
4. **Evaluate** — run your policy (LLM call, regex, model inference, whatever).
5. **Write back** — `POST /artifacts` for new artifacts, `POST /edges` for relationships. The flushqueue handles atomicity.

Conventions to follow:
- One Operator, one actor identity. Don't reuse `metis-chat-agent`'s identity for a different policy.
- Always create a typed edge from your output back to the source(s) you reasoned over. The provenance log records the read; the edge records the *causal* link.
- Use a stable, descriptive edge type (`flagged-for-review`, `tagged-sentiment`, `triaged-by`). New edge types are free — they're just strings — but they should mean something to a human reading the graph.
- Keep policies declarative and short. The compliance Operator's prompt is ~30 lines and produces strict JSON. Don't build sprawling chains.

## Gotchas

- **Permission denials are silent at the LLM layer.** If `metis-chat-agent` tries to write to a domain it has no grant on, the tool call fails — but Groq doesn't always loop sensibly on the failure. Grants need to be set up before you ask the agent to write somewhere new.
- **The 5-iteration tool-call loop is a hard cap.** Long agentic tasks will hit it. This is intentional — for longer flows, build a dedicated Operator, not a chat session.
- **`metis-chat-agent` rebuilds its full system prompt every turn from the readable subset.** This is correct for grounding but expensive on token count for large vaults. The seeded demo corpus (20 artifacts) is well within the model's context window; production will need pagination or graph-traversal-on-demand.
- **Operators are not yet sandboxed.** They run in the same process / machine as the daemon. The "policy-bounded" framing in the deck is true at the *permission* level (the actor only does what its grants allow) but not at the *runtime* level. Don't claim sandboxing in security conversations.
- **Cascade is mentioned in `docs/philosphy.md`** as a fifth sibling project (`/root/cascade/`, geopolitical/financial intelligence vertical). Not researched here. If the user asks about Cascade, look there before answering.
