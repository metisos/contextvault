import "server-only";
import { cert, getApps, initializeApp, App } from "firebase-admin/app";
import { getAuth, Auth } from "firebase-admin/auth";
import { getFirestore, Firestore } from "firebase-admin/firestore";
import fs from "node:fs";

let _app: App | null = null;

function readServiceAccount(): object | undefined {
  const inline = process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;
  if (inline) {
    try {
      return JSON.parse(inline);
    } catch (e) {
      console.error("GOOGLE_APPLICATION_CREDENTIALS_JSON is not valid JSON", e);
    }
  }
  const path = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (path && fs.existsSync(path)) {
    try {
      return JSON.parse(fs.readFileSync(path, "utf8"));
    } catch (e) {
      console.error(`Failed to read service account at ${path}`, e);
    }
  }
  return undefined;
}

function getApp(): App {
  if (_app) return _app;
  const existing = getApps()[0];
  if (existing) {
    _app = existing;
    return existing;
  }
  const sa = readServiceAccount();
  _app = initializeApp(
    sa
      ? { credential: cert(sa as never), projectId: process.env.GCP_PROJECT_ID }
      : { projectId: process.env.GCP_PROJECT_ID },
  );
  return _app;
}

export function adminAuth(): Auth {
  return getAuth(getApp());
}

const FIRESTORE_DATABASE_ID = process.env.NEXT_PUBLIC_FIRESTORE_DATABASE_ID || "(default)";

let _db: Firestore | null = null;
export function adminDb(): Firestore {
  if (_db) return _db;
  _db = getFirestore(getApp(), FIRESTORE_DATABASE_ID);
  return _db;
}

export async function verifyBearer(req: Request): Promise<{ uid: string; email?: string } | null> {
  const auth = req.headers.get("authorization") || req.headers.get("Authorization") || "";
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  try {
    const decoded = await adminAuth().verifyIdToken(m[1]);
    return { uid: decoded.uid, email: decoded.email };
  } catch {
    return null;
  }
}

export async function verifyTokenString(token: string): Promise<{ uid: string; email?: string } | null> {
  try {
    const decoded = await adminAuth().verifyIdToken(token);
    return { uid: decoded.uid, email: decoded.email };
  } catch {
    return null;
  }
}
