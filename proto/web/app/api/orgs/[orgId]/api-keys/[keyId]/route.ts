import { NextRequest } from "next/server";
import { verifyBearer } from "@/lib/firebase-admin";
import { lookupMember, deleteMember } from "@/lib/members";
import { deleteApiKey, listApiKeys, revokeApiKey } from "@/lib/api-keys";

// PATCH /api/orgs/{orgId}/api-keys/{keyId} — revoke the key (owner only).
// We mark `revoked: true` rather than delete to keep audit history; the daemon
// auth path treats revoked keys as 401.
export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ orgId: string; keyId: string }> },
) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId, keyId } = await ctx.params;

  const { member, workspaceData } = await lookupMember(orgId, me.uid);
  if (!workspaceData) return Response.json({ error: "not_found" }, { status: 404 });
  if (!member || member.role !== "owner") {
    return Response.json({ error: "forbidden", reason: "owner only" }, { status: 403 });
  }

  await revokeApiKey(orgId, keyId);
  return Response.json({ ok: true });
}

// DELETE /api/orgs/{orgId}/api-keys/{keyId} — full delete (owner only).
// Also removes the matching member doc so the agent disappears from Team Members.
// Use this when the agent is being decommissioned entirely; otherwise prefer
// PATCH revoke + leave the member entry visible.
export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ orgId: string; keyId: string }> },
) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId, keyId } = await ctx.params;

  const { member, workspaceData } = await lookupMember(orgId, me.uid);
  if (!workspaceData) return Response.json({ error: "not_found" }, { status: 404 });
  if (!member || member.role !== "owner") {
    return Response.json({ error: "forbidden", reason: "owner only" }, { status: 403 });
  }

  // Find the actor_id this key was bound to so we can clean up the matching
  // member doc.
  const keys = await listApiKeys(orgId);
  const target = keys.find((k) => k.id === keyId);
  await deleteApiKey(orgId, keyId);
  if (target) {
    await deleteMember(orgId, target.actor_id);
  }
  return Response.json({ ok: true });
}
