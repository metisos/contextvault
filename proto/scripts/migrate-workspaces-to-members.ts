// One-shot migration: for every workspaces/{orgId} doc, create
// workspaces/{orgId}/members/{userId} with role: 'owner'. Skips if the
// member doc already exists. Idempotent — safe to re-run.
//
// Required env:
//   GOOGLE_APPLICATION_CREDENTIALS=/root/agentpattern/metisos-prod-firebase-adminsdk.json
//   GCP_PROJECT_ID=metisos-prod
//
// Optional env:
//   DRY_RUN=1     — log what would be written, don't write
//
// Run:
//   cd /root/filetesting/proto
//   GOOGLE_APPLICATION_CREDENTIALS=/root/agentpattern/metisos-prod-firebase-adminsdk.json \
//   GCP_PROJECT_ID=metisos-prod \
//   npx tsx scripts/migrate-workspaces-to-members.ts

import admin from "firebase-admin";
import { getFirestore } from "firebase-admin/firestore";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const projectId = process.env.GCP_PROJECT_ID || process.env.FIREBASE_PROJECT_ID;
if (!projectId) {
  console.error("[migrate] GCP_PROJECT_ID env required");
  process.exit(1);
}
const credsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (!credsPath || !existsSync(resolve(credsPath))) {
  console.error(`[migrate] GOOGLE_APPLICATION_CREDENTIALS file not found: ${credsPath}`);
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

(async () => {
  const workspacesSnap = await db.collection("workspaces").get();
  console.log(
    `[migrate] scanning ${workspacesSnap.size} workspaces (dry-run=${dryRun})`,
  );

  let created = 0;
  let skipped = 0;
  let invalid = 0;

  for (const doc of workspacesSnap.docs) {
    const data = doc.data();
    const orgId = doc.id;
    const ownerUid = data.userId;
    if (!ownerUid || typeof ownerUid !== "string") {
      console.warn(`  [skip] ${orgId} has no userId — invalid workspace`);
      invalid++;
      continue;
    }

    const memberRef = db
      .collection("workspaces")
      .doc(orgId)
      .collection("members")
      .doc(ownerUid);
    const existing = await memberRef.get();
    if (existing.exists) {
      skipped++;
      continue;
    }

    // Pull the owner's email + displayName from Firebase Auth — the workspace
    // doc doesn't store them, and without this the Team Members view falls
    // back to displaying the raw uid. `getUser` may throw if the uid is a
    // placeholder (e.g. seeded demo curator) — surface and continue.
    let email: string | null = data.ownerEmail || null;
    let displayName: string | null = data.ownerName || null;
    try {
      const u = await admin.auth().getUser(ownerUid);
      email = u.email ?? email;
      displayName = u.displayName ?? displayName;
    } catch (e) {
      console.warn(
        `  [auth] no Firebase user for uid=${ownerUid} — using nulls (${(e as Error).message})`,
      );
    }

    const memberDoc = {
      memberId: ownerUid,
      member_type: "human" as const,
      role: "owner" as const,
      email,
      display_name: displayName,
      added_by: ownerUid, // self-add on workspace creation
      added_at: data.createdAt ?? admin.firestore.FieldValue.serverTimestamp(),
    };

    if (dryRun) {
      console.log(
        `  [would-create] ${orgId}/members/${ownerUid} (${data.name ?? orgId})`,
      );
    } else {
      await memberRef.set(memberDoc);
      console.log(
        `  [created]      ${orgId}/members/${ownerUid} (${data.name ?? orgId})`,
      );
    }
    created++;
  }

  console.log(
    `[migrate] done — created=${created} skipped(existing)=${skipped} invalid=${invalid}`,
  );
  process.exit(0);
})().catch((err) => {
  console.error("[migrate] failed:", err);
  process.exit(1);
});
