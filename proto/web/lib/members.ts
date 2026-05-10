// Server-only helpers for workspace membership.
//
// Used by every route that mutates a workspace — read uses are governed by
// the workspace doc's `isDemo` flag (any auth user can read) plus the daemon's
// own org middleware. Mutating routes additionally check role.

import "server-only";
import { adminDb } from "./firebase-admin";
import type { Member, MemberRole, MemberType } from "./types";

export interface MemberLookup {
  /** Found member, or null if the user has no membership. */
  member: Member | null;
  /** Workspace doc data (raw Firestore data — read by callers for `isDemo`, name, etc.). */
  workspaceData: FirebaseFirestore.DocumentData | null;
}

export async function lookupMember(orgId: string, uid: string): Promise<MemberLookup> {
  const wsRef = adminDb().collection("workspaces").doc(orgId);
  const [ws, mem] = await Promise.all([
    wsRef.get(),
    wsRef.collection("members").doc(uid).get(),
  ]);
  return {
    member: mem.exists ? shapeMember(mem.id, mem.data()!) : null,
    workspaceData: ws.exists ? ws.data()! : null,
  };
}

export async function listMembers(orgId: string): Promise<Member[]> {
  const snap = await adminDb()
    .collection("workspaces")
    .doc(orgId)
    .collection("members")
    .get();
  return snap.docs.map((d) => shapeMember(d.id, d.data()));
}

export async function upsertMember(
  orgId: string,
  m: Omit<Member, "added_at"> & { added_at?: string },
): Promise<void> {
  await adminDb()
    .collection("workspaces")
    .doc(orgId)
    .collection("members")
    .doc(m.memberId)
    .set(
      {
        ...m,
        added_at: m.added_at ?? new Date().toISOString(),
      },
      { merge: true },
    );
}

export async function setMemberRole(
  orgId: string,
  memberId: string,
  role: MemberRole,
): Promise<void> {
  await adminDb()
    .collection("workspaces")
    .doc(orgId)
    .collection("members")
    .doc(memberId)
    .update({ role });
}

export async function deleteMember(orgId: string, memberId: string): Promise<void> {
  await adminDb()
    .collection("workspaces")
    .doc(orgId)
    .collection("members")
    .doc(memberId)
    .delete();
}

export async function countOwners(orgId: string): Promise<number> {
  const snap = await adminDb()
    .collection("workspaces")
    .doc(orgId)
    .collection("members")
    .where("role", "==", "owner")
    .get();
  return snap.size;
}

function shapeMember(id: string, data: FirebaseFirestore.DocumentData): Member {
  return {
    memberId: id,
    member_type: (data.member_type ?? "human") as MemberType,
    role: (data.role ?? "member") as MemberRole,
    email: data.email ?? undefined,
    display_name: data.display_name ?? undefined,
    added_by: data.added_by ?? "",
    added_at:
      typeof data.added_at === "string"
        ? data.added_at
        : data.added_at?.toDate?.()?.toISOString() ?? new Date().toISOString(),
    api_key_id: data.api_key_id ?? undefined,
  };
}
