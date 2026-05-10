// Server-only Firestore CRUD for CLI device-flow records.
//
// Lifecycle:
//   1. CLI calls /api/cli/device-code → creates `cliDevices/{device_code}` with
//      user_code, expires_at, status='pending'
//   2. CLI polls /api/cli/token; while pending, server returns 'authorization_pending'
//   3. User opens /device, signs in (Firebase), picks a workspace, hits approve
//   4. Server creates an apiKey in that workspace, stashes its raw token onto
//      the cliDevices doc, sets status='approved'
//   5. CLI's next poll returns the raw token; server deletes the cliDevices doc

import "server-only";
import { randomBytes } from "node:crypto";
import { adminDb } from "./firebase-admin";

const DEVICE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const COLLECTION = "cliDevices";

export interface CliDevice {
  device_code: string;
  user_code: string;
  expires_at: string;
  status: "pending" | "approved" | "expired" | "rejected";
  /** Set when approved — the orgId the user picked. */
  org_id?: string;
  /** Set when approved — the raw cv_ token (consumed exactly once). */
  raw_token?: string;
  /** Set when approved — the apiKey id. */
  api_key_id?: string;
  /** uid of the user who approved. */
  approved_by?: string;
  created_at: string;
  /** Hostname / OS / version hints from the CLI for the approval UI. */
  device_label?: string;
}

export function generateDeviceCode(): string {
  return randomBytes(24).toString("base64url"); // ~32 chars
}

export function generateUserCode(): string {
  // 4-4 alphanumeric like ABCD-1234 — friendly to type from the CLI's
  // printed instructions into the browser approval page.
  const ABC = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // excludes ambiguous chars
  const pick = () => ABC[Math.floor(Math.random() * ABC.length)];
  return (
    [pick(), pick(), pick(), pick()].join("") +
    "-" +
    [pick(), pick(), pick(), pick()].join("")
  );
}

export async function createDevice(label?: string): Promise<CliDevice> {
  const device_code = generateDeviceCode();
  const user_code = generateUserCode();
  const now = new Date();
  const expires = new Date(now.getTime() + DEVICE_TTL_MS);
  const doc: CliDevice = {
    device_code,
    user_code,
    expires_at: expires.toISOString(),
    status: "pending",
    created_at: now.toISOString(),
    ...(label ? { device_label: label } : {}),
  };
  await adminDb().collection(COLLECTION).doc(device_code).set(doc);
  return doc;
}

export async function getDeviceByCode(device_code: string): Promise<CliDevice | null> {
  const snap = await adminDb().collection(COLLECTION).doc(device_code).get();
  if (!snap.exists) return null;
  return snap.data() as CliDevice;
}

export async function getDeviceByUserCode(user_code: string): Promise<CliDevice | null> {
  const snap = await adminDb()
    .collection(COLLECTION)
    .where("user_code", "==", user_code.toUpperCase())
    .limit(1)
    .get();
  if (snap.empty) return null;
  return snap.docs[0].data() as CliDevice;
}

export async function markApproved(
  device_code: string,
  args: { orgId: string; rawToken: string; apiKeyId: string; approvedBy: string },
): Promise<void> {
  await adminDb()
    .collection(COLLECTION)
    .doc(device_code)
    .update({
      status: "approved",
      org_id: args.orgId,
      raw_token: args.rawToken,
      api_key_id: args.apiKeyId,
      approved_by: args.approvedBy,
    });
}

export async function consumeDevice(device_code: string): Promise<void> {
  // Called by the CLI's token-poll once the raw token is delivered. Removes
  // the record so the raw token isn't sitting in Firestore long-term.
  await adminDb().collection(COLLECTION).doc(device_code).delete();
}
