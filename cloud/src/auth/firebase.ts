import admin from "firebase-admin";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { AuthIdentity, AuthProvider } from "contextvault-daemon/auth/types";

let initialized = false;

function init(): void {
  if (initialized || admin.apps.length > 0) {
    initialized = true;
    return;
  }
  const projectId = process.env.GCP_PROJECT_ID || process.env.FIREBASE_PROJECT_ID;
  const json = process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;
  const path = process.env.GOOGLE_APPLICATION_CREDENTIALS;

  if (json) {
    admin.initializeApp({
      credential: admin.credential.cert(JSON.parse(json)),
      projectId,
    });
    console.log("[auth/firebase] initialized from GOOGLE_APPLICATION_CREDENTIALS_JSON");
    initialized = true;
    return;
  }
  if (path) {
    const full = resolve(process.cwd(), path);
    if (!existsSync(full)) {
      throw new Error(`[auth/firebase] GOOGLE_APPLICATION_CREDENTIALS points to missing file: ${full}`);
    }
    admin.initializeApp({
      credential: admin.credential.cert(JSON.parse(readFileSync(full, "utf8"))),
      projectId,
    });
    console.log(`[auth/firebase] initialized from service account file at ${full}`);
    initialized = true;
    return;
  }
  // Fall back to ADC (works on GCP, fails locally — explicit error is friendlier than the SDK's).
  admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId });
  console.log("[auth/firebase] initialized from Application Default Credentials");
  initialized = true;
}

export class FirebaseAuthProvider implements AuthProvider {
  constructor() {
    init();
  }

  async verifyToken(bearer: string | undefined | null): Promise<AuthIdentity | null> {
    if (!bearer) return null;
    const token = bearer.startsWith("Bearer ") ? bearer.slice(7).trim() : bearer.trim();
    if (!token) return null;
    try {
      const decoded = await admin.auth().verifyIdToken(token);
      return { uid: decoded.uid, email: decoded.email, kind: "human" };
    } catch {
      return null;
    }
  }
}
