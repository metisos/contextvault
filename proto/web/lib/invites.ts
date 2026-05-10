// Server-only Firestore CRUD for workspace invites.

import "server-only";
import { randomBytes } from "node:crypto";
import { adminDb } from "./firebase-admin";
import type { Invite, MemberRole } from "./types";

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export function generateInviteToken(): string {
  // 32 random bytes → 43 base64url chars → URL-safe + unguessable.
  return randomBytes(32).toString("base64url");
}

export async function createInvite(
  orgId: string,
  args: {
    email: string;
    role: MemberRole;
    invitedBy: string;
    invitedByName?: string;
  },
): Promise<Invite> {
  const token = generateInviteToken();
  const now = new Date();
  const expires = new Date(now.getTime() + INVITE_TTL_MS);
  const invite: Invite = {
    token,
    email: args.email.toLowerCase().trim(),
    role: args.role,
    invited_by: args.invitedBy,
    invited_by_name: args.invitedByName,
    invited_at: now.toISOString(),
    expires_at: expires.toISOString(),
  };
  await adminDb()
    .collection("workspaces")
    .doc(orgId)
    .collection("invites")
    .doc(token)
    .set(invite);
  return invite;
}

export async function listInvites(orgId: string): Promise<Invite[]> {
  const snap = await adminDb()
    .collection("workspaces")
    .doc(orgId)
    .collection("invites")
    .get();
  return snap.docs
    .map((d) => shape(d.id, d.data()))
    .filter((i) => !i.accepted_at);
}

export async function getInvite(
  orgId: string,
  token: string,
): Promise<Invite | null> {
  const doc = await adminDb()
    .collection("workspaces")
    .doc(orgId)
    .collection("invites")
    .doc(token)
    .get();
  if (!doc.exists) return null;
  return shape(doc.id, doc.data()!);
}

// Looks up an invite by token across ALL workspaces via collection group.
// Used by the public preview / accept endpoints where the caller may not
// know the orgId in advance.
export async function findInviteByToken(token: string): Promise<{
  orgId: string;
  invite: Invite;
} | null> {
  const snap = await adminDb()
    .collectionGroup("invites")
    .where("token", "==", token)
    .limit(1)
    .get();
  if (snap.empty) return null;
  const doc = snap.docs[0];
  const orgId = doc.ref.parent.parent?.id;
  if (!orgId) return null;
  return { orgId, invite: shape(doc.id, doc.data()) };
}

export async function deleteInvite(orgId: string, token: string): Promise<void> {
  await adminDb()
    .collection("workspaces")
    .doc(orgId)
    .collection("invites")
    .doc(token)
    .delete();
}

export async function markInviteAccepted(
  orgId: string,
  token: string,
  uid: string,
): Promise<void> {
  await adminDb()
    .collection("workspaces")
    .doc(orgId)
    .collection("invites")
    .doc(token)
    .update({
      accepted_at: new Date().toISOString(),
      accepted_by: uid,
    });
}

function shape(id: string, data: FirebaseFirestore.DocumentData): Invite {
  return {
    token: id,
    email: data.email ?? "",
    role: (data.role ?? "member") as MemberRole,
    invited_by: data.invited_by ?? "",
    invited_by_name: data.invited_by_name ?? undefined,
    invited_at:
      typeof data.invited_at === "string"
        ? data.invited_at
        : data.invited_at?.toDate?.()?.toISOString() ?? new Date().toISOString(),
    expires_at:
      typeof data.expires_at === "string"
        ? data.expires_at
        : data.expires_at?.toDate?.()?.toISOString() ?? new Date().toISOString(),
    accepted_at:
      typeof data.accepted_at === "string"
        ? data.accepted_at
        : data.accepted_at?.toDate?.()?.toISOString() ?? undefined,
    accepted_by: data.accepted_by ?? undefined,
  };
}
