// MetisOS Operator: compliance-scan-bot
//
// A simple Operator that demonstrates the Reason + Act loop on top of the
// Context Vault. Subscribes to the SSE feed for the sales/ domain, sends
// new content to Groq for a compliance review, and on a flag writes a
// compliance/flag-* artifact with a typed edge back to the source.
//
// Run alongside a daemon:
//   GROQ_API_KEY=gsk_... PORT=7777 ORG=acme \
//     npx tsx examples/compliance-operator.ts
//
// Then write a sales doc that contains unapproved language and watch it
// get flagged in the UI within a few seconds.

const PORT = process.env.PORT ?? "7777";
const ORG = process.env.ORG ?? "acme";
const GROQ_KEY = process.env.GROQ_API_KEY;
const ACTOR = "compliance-scan-bot";
const BASE = `http://localhost:${PORT}`;
const MODEL = process.env.GROQ_MODEL ?? "llama-3.3-70b-versatile";
const WATCH = process.env.WATCH_PATTERN ?? `ctx://${ORG}/sales/**`;

if (!GROQ_KEY) {
  console.error("GROQ_API_KEY required");
  process.exit(1);
}

type Review = {
  flagged: boolean;
  severity: "low" | "medium" | "high" | null;
  reason: string;
  snippet: string;
};

// NOTE: this operator HTTP-talks to the daemon. Phase 1 added Firebase auth,
// so until the planned peer-auth mini-phase ships (separate from the dashboard
// plan), this operator cannot reach the daemon end-to-end. The schema below
// is correct for Phase 3 (actor_type='operator', watch_pattern), but bring-up
// requires a service-account / peer-secret path the daemon doesn't yet accept.
async function bootstrap() {
  await fetch(`${BASE}/actors`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      actor_id: ACTOR,
      actor_type: "operator",
      name: "Compliance Scan Bot",
      description: "Reviews sales artifacts for compliance risks via Groq.",
      watch_pattern: WATCH,
    }),
  }).catch(() => {});
  await fetch(`${BASE}/permissions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      actor_id: ACTOR,
      artifact_pattern: `ctx://${ORG}/**`,
      operations: ["read", "write"],
    }),
  }).catch(() => {});
}

const HEARTBEAT_MS = 30_000;
function startHeartbeat() {
  const ping = () =>
    fetch(`${BASE}/actors/${ACTOR}/heartbeat`, { method: "POST" }).catch(() => {});
  ping();
  setInterval(ping, HEARTBEAT_MS).unref();
}

async function fetchArtifact(uri: string) {
  const res = await fetch(
    `${BASE}/artifacts?uri=${encodeURIComponent(uri)}`,
    { headers: { "X-Actor-Id": ACTOR } },
  );
  if (!res.ok) return null;
  return (await res.json()) as {
    artifact: { name: string };
    version: { author_id: string };
    content: string;
  };
}

const SYSTEM_PROMPT = `You are a compliance scanning agent inside an organization's Context Vault.
You review artifacts (sales calls, sales playbooks, customer-facing docs) for compliance risks.

Look for any of:
- Unapproved pricing language (specific dollar figures, custom discounts, payment terms not in the standard pricebook)
- Unauthorized commitments (delivery dates, SLAs, capabilities not approved by product/legal)
- Regulated terminology used incorrectly (HIPAA, GDPR, SOC 2, PCI claims without basis)
- Customer data shared inappropriately (named customers, PII)
- Competitor disparagement or unverified competitive claims

Respond in strict JSON only, no preamble or commentary:
{"flagged": <boolean>, "severity": "low"|"medium"|"high"|null, "reason": "<one sentence explanation>", "snippet": "<short quoted phrase from the doc, or empty string>"}

If nothing is risky, return {"flagged": false, "severity": null, "reason": "", "snippet": ""}.
Be conservative — only flag clear risks. A normal customer call summary with no commitments is not a flag.`;

async function reviewWithGroq(name: string, content: string): Promise<Review | null> {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${GROQ_KEY}`,
    },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: `Artifact title: ${name}\n\nContent:\n${content}` },
      ],
      temperature: 0.1,
      response_format: { type: "json_object" },
    }),
  });
  if (!res.ok) {
    console.error(`[op] groq ${res.status}: ${await res.text()}`);
    return null;
  }
  const data: any = await res.json();
  const text = data.choices?.[0]?.message?.content ?? "{}";
  try {
    return JSON.parse(text) as Review;
  } catch {
    console.error(`[op] groq returned non-JSON: ${text}`);
    return null;
  }
}

async function writeFlag(sourceUri: string, sourceName: string, review: Review) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const flagId = `compliance/flag-${stamp}`;
  const flagUri = `ctx://${ORG}/${flagId}`;

  const body =
    `# Compliance Flag: ${sourceName}\n\n` +
    `**Severity:** ${review.severity ?? "unknown"}\n` +
    `**Source:** ${sourceUri}\n` +
    `**Reason:** ${review.reason}\n\n` +
    (review.snippet ? `**Quoted:** "${review.snippet}"\n\n` : "") +
    `---\n\n` +
    `This flag was raised by the compliance-scan Operator. Review and resolve before further use of the source artifact.\n\n` +
    `*Reviewed by: compliance-scan-bot · model: ${MODEL}*\n`;

  await fetch(`${BASE}/artifacts`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Actor-Id": ACTOR },
    body: JSON.stringify({
      uri: flagUri,
      name: `Flag: ${sourceName}`,
      content_type: "text/markdown",
      content: body,
      summary: `${review.severity ?? "unknown"}-severity flag`,
    }),
  });

  await fetch(`${BASE}/edges`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Actor-Id": ACTOR },
    body: JSON.stringify({
      source_uri: flagUri,
      target_uri: sourceUri,
      edge_type: "flagged-for-review",
    }),
  });

  console.log(`[op] flag written: ${flagUri}`);
}

async function handle(uri: string) {
  const a = await fetchArtifact(uri);
  if (!a) return;
  if (a.version.author_id === ACTOR) return; // ignore self
  console.log(`[op] reviewing ${uri}`);
  const review = await reviewWithGroq(a.artifact.name, a.content);
  if (!review) return;
  if (review.flagged) {
    console.log(`[op] FLAGGED (${review.severity}): ${review.reason}`);
    await writeFlag(uri, a.artifact.name, review);
  } else {
    console.log(`[op] clean: ${uri}`);
  }
}

// Native SSE parser using fetch + ReadableStream.
async function streamSSE(url: string, onEvent: (event: string, data: string) => void) {
  while (true) {
    try {
      const res = await fetch(url, { headers: { Accept: "text/event-stream" } });
      if (!res.ok || !res.body) {
        console.error(`[op] sse ${res.status}; retrying in 2s`);
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          let evt = "message";
          let data = "";
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) evt = line.slice(6).trim();
            else if (line.startsWith("data:")) data += line.slice(5).trim();
          }
          if (data) onEvent(evt, data);
        }
      }
      console.error("[op] sse stream closed; reconnecting in 1s");
      await new Promise((r) => setTimeout(r, 1000));
    } catch (e) {
      console.error("[op] sse error:", e, "; retrying in 2s");
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

async function main() {
  await bootstrap();
  startHeartbeat();
  console.log(`[op] compliance-scan-bot online`);
  console.log(`[op]   watching: ${WATCH}`);
  console.log(`[op]   model:    ${MODEL}`);
  console.log(`[op]   vault:    ${BASE}`);

  const url = `${BASE}/subscriptions/stream?pattern=${encodeURIComponent(WATCH)}&actor_id=${ACTOR}`;
  await streamSSE(url, (evt, data) => {
    if (evt !== "artifact.created" && evt !== "artifact.updated") return;
    try {
      const payload = JSON.parse(data);
      if (payload.author_id === ACTOR) return;
      handle(payload.artifact_uri).catch((e) =>
        console.error("[op] handle error:", e),
      );
    } catch (e) {
      console.error("[op] bad event payload:", data);
    }
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
