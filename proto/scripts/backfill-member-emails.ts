// One-shot: backfill email + display_name on member docs by looking up each
// member's Firebase Auth record. Idempotent — skips members that already
// have an email set.
//
// Why this exists:
//   The PR-C.1 migration (migrate-workspaces-to-members.ts) created member
//   docs from `workspaces.userId` only — there was no email field on the
//   workspace doc to copy from. Result: member.email was null, so the
//   Team Members view fell back to displaying the raw uid.
//
//   This script reads Firebase Auth's user record for each member uid and
//   writes back the real email + displayName. New invite-flow members get
//   email set correctly at accept-time — only the legacy migrated docs
//   needed this.
//
// Run:
//   GOOGLE_APPLICATION_CREDENTIALS=/path/to/admin.json \
//   GCP_PROJECT_ID=metisos-prod \
//   npx tsx proto/scripts/backfill-member-emails.ts

import admin from "firebase-admin";
import { getFirestore } from "firebase-admin/firestore";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const projectId = process.env.GCP_PROJECT_ID || process.env.FIREBASE_PROJECT_ID;
if (!projectId) {
  console.error("[backfill-member-emails] GCP_PROJECT_ID env required");
  process.exit(1);
}
const credsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (!credsPath || !existsSync(resolve(credsPath))) {
  console.error(`[backfill-member-emails] GOOGLE_APPLICATION_CREDENTIALS missing: ${credsPath}`);
  process.exit(1);
}
const dryRun = process.env.DRY_RUN === "1";

if (admin.apps.length === 0) {
  admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(readFileSync(resolve(credsPath), "utf8"))),
    projectId,
  });
}
const db = getFirestore();
const auth = admin.auth();

(async () => {
  const wsSnap = await db.collection("workspaces").get();
  let touched = 0;
  let skipped = 0;
  let missing = 0;
  let nonHuman = 0;

  for (const ws of wsSnap.docs) {
    const memSnap = await ws.ref.collection("members").get();
    for (const m of memSnap.docs) {
      const d = m.data();
      if (d.member_type && d.member_type !== "human") {
        nonHuman++;
        continue;
      }
      if (d.email && d.email !== "null") {
        skipped++;
        continue;
      }
      try {
        const u = await auth.getUser(m.id);
        const update: Record<string, string> = {};
        if (u.email) update.email = u.email;
        if (u.displayName) update.display_name = u.displayName;
        if (Object.keys(update).length === 0) {
          missing++;
          continue;
        }
        if (dryRun) {
          console.log(`  [would-update] ${ws.id}/${m.id} → ${JSON.stringify(update)}`);
        } else {
          await m.ref.update(update);
          console.log(`  ✓ ${ws.id}/${m.id} → ${JSON.stringify(update)}`);
        }
        touched++;
      } catch (e: unknown) {
        const code = (e as { code?: string }).code ?? "unknown";
        console.log(`  ✗ ${ws.id}/${m.id} — no auth record (${code})`);
        missing++;
      }
    }
  }
  console.log(
    `[backfill-member-emails] done — updated=${touched} skipped(already had email)=${skipped} no_auth_record=${missing} non_human=${nonHuman} dry_run=${dryRun}`,
  );
  process.exit(0);
})().catch((err) => {
  console.error("[backfill-member-emails] failed:", err);
  process.exit(1);
});
