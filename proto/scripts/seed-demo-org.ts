// Provisions the demo org Firestore doc that any signed-in user can browse.
// Idempotent: re-running with the same values is safe (uses set with merge).
//
// Required env:
//   GOOGLE_APPLICATION_CREDENTIALS (path) or GOOGLE_APPLICATION_CREDENTIALS_JSON
//   GCP_PROJECT_ID (or FIREBASE_PROJECT_ID) — Firebase project id
//   RCOM_DEMO_ORG_ID                          — workspace doc id (default "ws-demo-acme")
//   RCOM_DEMO_CURATOR_UID                     — uid that owns the demo and can write
//
// Optional:
//   FIRESTORE_DATABASE_ID                     — named DB id (e.g. "firestore-native")
//   RCOM_DEMO_ORG_NAME                        — display name (default "Acme Corp (demo)")
//
//   $ GCP_PROJECT_ID=cedar-fragment-408805 \
//     GOOGLE_APPLICATION_CREDENTIALS=/root/agentpattern/...firebase-adminsdk...json \
//     FIRESTORE_DATABASE_ID=firestore-native \
//     RCOM_DEMO_CURATOR_UID=<christian-uid> \
//     npx tsx proto/scripts/seed-demo-org.ts

import admin from "firebase-admin";
import { getFirestore } from "firebase-admin/firestore";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const ORG_ID = process.env.RCOM_DEMO_ORG_ID ?? "ws-demo-acme";
const ORG_NAME = process.env.RCOM_DEMO_ORG_NAME ?? "Acme Corp (demo)";
const CURATOR = process.env.RCOM_DEMO_CURATOR_UID;

if (!CURATOR) {
  console.error("[seed-demo-org] RCOM_DEMO_CURATOR_UID env is required");
  process.exit(1);
}

const projectId = process.env.GCP_PROJECT_ID || process.env.FIREBASE_PROJECT_ID;
if (!projectId) {
  console.error("[seed-demo-org] GCP_PROJECT_ID (or FIREBASE_PROJECT_ID) env is required");
  process.exit(1);
}

if (admin.apps.length === 0) {
  const json = process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;
  const path = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (json) {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(json)), projectId });
  } else if (path) {
    const full = resolve(process.cwd(), path);
    if (!existsSync(full)) {
      console.error(`[seed-demo-org] credentials file not found: ${full}`);
      process.exit(1);
    }
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(readFileSync(full, "utf8"))), projectId });
  } else {
    admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId });
  }
}

const dbId = process.env.FIRESTORE_DATABASE_ID;
const db = dbId ? getFirestore(admin.app(), dbId) : getFirestore(admin.app());

(async () => {
  const ref = db.collection("workspaces").doc(ORG_ID);
  const existing = await ref.get();

  const payload = {
    id: ORG_ID,
    userId: CURATOR,
    name: ORG_NAME,
    description: "Public read-only demo workspace. Sign in to browse; create your own to make changes.",
    goals: "",
    skills: [],
    operatorIds: [],
    isDemo: true,
    createdAt: existing.exists ? existing.data()!.createdAt ?? new Date() : new Date(),
    updatedAt: new Date(),
  };

  await ref.set(payload, { merge: true });
  console.log(`[seed-demo-org] ${existing.exists ? "updated" : "created"} workspaces/${ORG_ID}`);
  console.log(`  curator: ${CURATOR}`);
  console.log(`  isDemo:  true`);
  console.log(`  name:    ${ORG_NAME}`);
  console.log(`  db:      ${dbId ?? "(default)"}`);
  process.exit(0);
})().catch((err) => {
  console.error("[seed-demo-org] failed:", err);
  process.exit(1);
});
