// Cross-app trust smoke test: prove that a Firebase ID token minted by one
// app in the shared `cedar-fragment-408805` project verifies cleanly inside
// Context Vault's API and lets the user list / create / revoke API keys via
// Bearer auth.
//
// This is the foundation the PR-J series (MetisOS → CV integration) rests on.
// Both apps share the same Firebase project, so an ID token from agentpattern
// SHOULD verify here — but we want a passing test before building UI on top
// of that assumption.
//
// Usage:
//   1. Get an ID token. Easiest:
//        - Sign in at https://metisos.co (or contextvault.metisos.co — same project)
//        - In DevTools: `(await firebase.auth().currentUser.getIdToken()).copy()`
//          (or pull from the Firebase Web SDK currentUser; whatever your env exposes)
//   2. Run:
//        SMOKE_FIREBASE_TOKEN=<id-token> \
//        SMOKE_WORKSPACE_ID=ws-xxxx \
//        SMOKE_API_BASE=https://contextvault.metisos.co \
//        npx tsx proto/scripts/cross-app-smoke.ts
//
//   Defaults SMOKE_API_BASE to http://localhost:3010 for local dev.
//
// What it does (idempotent — leaves no debris on success):
//   - GET  /api/orgs/{ws}/api-keys     — verifies token + membership
//   - POST /api/orgs/{ws}/api-keys     — creates a test key named "cross-app-smoke"
//   - DELETE /api/orgs/{ws}/api-keys/{id} — cleans it up
//
// Exits non-zero on any failure.

const TOKEN = process.env.SMOKE_FIREBASE_TOKEN;
const WS = process.env.SMOKE_WORKSPACE_ID;
const BASE = process.env.SMOKE_API_BASE || "http://localhost:3010";

if (!TOKEN) {
  console.error("[smoke] SMOKE_FIREBASE_TOKEN env required — see the header comment");
  process.exit(2);
}
if (!WS) {
  console.error("[smoke] SMOKE_WORKSPACE_ID env required (e.g. ws-xxxxxxx)");
  process.exit(2);
}

const auth = `Bearer ${TOKEN}`;

async function step<T>(label: string, fn: () => Promise<T>): Promise<T> {
  process.stdout.write(`[smoke] ${label} ... `);
  try {
    const r = await fn();
    console.log("ok");
    return r;
  } catch (e) {
    console.log("FAIL");
    console.error(`  ${(e as Error).message}`);
    throw e;
  }
}

async function jsonOrThrow(res: Response, expectStatus = 200): Promise<unknown> {
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (res.status !== expectStatus) {
    throw new Error(`HTTP ${res.status} (expected ${expectStatus}): ${text.slice(0, 200)}`);
  }
  return body;
}

(async () => {
  console.log(`[smoke] base=${BASE} workspace=${WS}`);

  // 1. Verify the token resolves to a user with membership in this workspace.
  //    The keys list endpoint requires `lookupMember` to succeed — so a 200
  //    here proves both ID-token verify and workspace-member check work.
  const listed = (await step("GET  api-keys (verify token + membership)", async () => {
    const r = await fetch(`${BASE}/api/orgs/${WS}/api-keys`, {
      headers: { Authorization: auth },
    });
    return jsonOrThrow(r);
  })) as { apiKeys: { id: string; name: string }[] };
  console.log(`        → ${listed.apiKeys.length} existing key(s) in workspace`);

  // 2. Create a test key. Uses actor_type=operator so we also exercise the
  //    operator-actor path that PR-J.1.3 / PR-J.3.x will rely on.
  const created = (await step("POST api-keys (create test operator key)", async () => {
    const r = await fetch(`${BASE}/api/orgs/${WS}/api-keys`, {
      method: "POST",
      headers: { Authorization: auth, "content-type": "application/json" },
      body: JSON.stringify({
        name: "cross-app-smoke",
        actor_id: "smoke-op",
        member_type: "operator",
        // Grant patterns are absolute ctx:// URIs scoped to the workspace.
        grants: [{ op: "read", pattern: `ctx://${WS}/**` }],
      }),
    });
    return jsonOrThrow(r, 201);
  })) as { apiKey?: { id: string; prefix: string }; token?: string; id?: string };

  // The response shape is `{ apiKey: { id, prefix, ... }, token }` per the
  // existing route — but be defensive in case the shape evolves.
  const keyId = created.apiKey?.id ?? created.id;
  const prefix = created.apiKey?.prefix;
  if (!keyId) {
    throw new Error(`create succeeded but response had no id: ${JSON.stringify(created).slice(0, 300)}`);
  }
  console.log(`        → id=${keyId} prefix=${prefix ?? "(no prefix in response)"}`);

  // 3. Clean up — revoke the smoke-test key so re-runs don't accumulate.
  await step("DEL  api-keys/{id} (cleanup)", async () => {
    const r = await fetch(`${BASE}/api/orgs/${WS}/api-keys/${keyId}`, {
      method: "DELETE",
      headers: { Authorization: auth },
    });
    return jsonOrThrow(r);
  });

  console.log("\n[smoke] all green — cross-app Firebase trust path works.");
  console.log("[smoke] safe to start PR-J.1 schema work + the MetisOS connector wiring.");
  process.exit(0);
})().catch((e) => {
  console.error("\n[smoke] FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});
