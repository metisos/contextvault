// One-shot: backfill actors.name and actors.actor_type in the daemon's
// SQLite from each api-key's Firestore doc. The auth layer's projectGrants()
// already does this lazily on every request from a cv_* token (with
// ON CONFLICT DO UPDATE), so this script only matters if you want existing
// operator rows fixed BEFORE the next operator request lands.
//
// Why this exists:
//   The original projectGrants() seeded `actors` with `name = actor_id` and
//   `actor_type = 'agent'`. The dashboard's /workers endpoint reads `name`
//   straight out of that row, so operators showed up by raw id (e.g.
//   `op-mh1l2x-7sd9qk`) instead of by name (e.g. `Titan`). The auth-layer
//   fix repairs rows on next request; this script repairs them all at once.
//
// Run (production):
//   GOOGLE_APPLICATION_CREDENTIALS=/root/agentpattern/metisos-prod-firebase-adminsdk.json \
//   GCP_PROJECT_ID=metisos-prod \
//   RCOM_ROOT=/var/lib/contextvault \
//   npx tsx proto/scripts/backfill-actor-display-names.ts
//
// Add DRY_RUN=1 to log changes without writing.

import admin from "firebase-admin";
import { getFirestore } from "firebase-admin/firestore";
import Database from "better-sqlite3";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const projectId = process.env.GCP_PROJECT_ID || process.env.FIREBASE_PROJECT_ID;
if (!projectId) {
  console.error("[backfill-actor-display-names] GCP_PROJECT_ID env required");
  process.exit(1);
}
const credsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (!credsPath || !existsSync(resolve(credsPath))) {
  console.error(`[backfill-actor-display-names] GOOGLE_APPLICATION_CREDENTIALS missing: ${credsPath}`);
  process.exit(1);
}
const rcomRoot = process.env.RCOM_ROOT;
if (!rcomRoot) {
  console.error("[backfill-actor-display-names] RCOM_ROOT env required (path to daemon data dir)");
  process.exit(1);
}
const dbPath = join(rcomRoot, "ctx.sqlite");
if (!existsSync(dbPath)) {
  console.error(`[backfill-actor-display-names] ctx.sqlite not found at ${dbPath}`);
  process.exit(1);
}
const dryRun = process.env.DRY_RUN === "1";

if (admin.apps.length === 0) {
  admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(readFileSync(resolve(credsPath), "utf8"))),
    projectId,
  });
}
const firestore = getFirestore();
const sqlite = new Database(dbPath);

(async () => {
  const keysSnap = await firestore.collectionGroup("apiKeys").get();
  let updated = 0;
  let alreadyCorrect = 0;
  let actorMissing = 0;
  let skippedRevoked = 0;

  const getActor = sqlite.prepare(
    `SELECT actor_id, actor_type, name FROM actors WHERE actor_id = ?`,
  );
  const updateActor = sqlite.prepare(
    `UPDATE actors SET name = ?, actor_type = ? WHERE actor_id = ?`,
  );

  for (const doc of keysSnap.docs) {
    const data = doc.data();
    if (data.revoked) {
      skippedRevoked++;
      continue;
    }
    const actorId: string | undefined = data.actor_id;
    const rawName: string | undefined = typeof data.name === "string" ? data.name.trim() : undefined;
    const memberType: "agent" | "operator" =
      data.member_type === "operator" ? "operator" : "agent";
    if (!actorId || !rawName) continue;

    const row = getActor.get(actorId) as
      | { actor_id: string; actor_type: string; name: string }
      | undefined;
    if (!row) {
      // The actor hasn't been seen by the daemon yet — projectGrants will
      // create the row correctly on the first request. Skip.
      actorMissing++;
      continue;
    }
    if (row.name === rawName && row.actor_type === memberType) {
      alreadyCorrect++;
      continue;
    }

    if (dryRun) {
      console.log(
        `  [would-update] ${actorId}: name "${row.name}" → "${rawName}", actor_type "${row.actor_type}" → "${memberType}"`,
      );
    } else {
      updateActor.run(rawName, memberType, actorId);
      console.log(
        `  ✓ ${actorId}: name "${row.name}" → "${rawName}", actor_type "${row.actor_type}" → "${memberType}"`,
      );
    }
    updated++;
  }

  console.log(
    `[backfill-actor-display-names] done — updated=${updated} already_correct=${alreadyCorrect} actor_not_in_sqlite_yet=${actorMissing} revoked_skipped=${skippedRevoked} dry_run=${dryRun}`,
  );
  sqlite.close();
  process.exit(0);
})().catch((err) => {
  console.error("[backfill-actor-display-names] failed:", err);
  process.exit(1);
});
