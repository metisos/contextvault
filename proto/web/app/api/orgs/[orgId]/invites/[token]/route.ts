import { NextRequest } from "next/server";
import { verifyBearer } from "@/lib/firebase-admin";
import { lookupMember } from "@/lib/members";
import { deleteInvite, getInvite } from "@/lib/invites";

// DELETE /api/orgs/{orgId}/invites/{token} — revoke a pending invite (owner only).
export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ orgId: string; token: string }> },
) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId, token } = await ctx.params;

  const { member, workspaceData } = await lookupMember(orgId, me.uid);
  if (!workspaceData) return Response.json({ error: "not_found" }, { status: 404 });
  if (!member || member.role !== "owner") {
    return Response.json({ error: "forbidden", reason: "owner only" }, { status: 403 });
  }

  const existing = await getInvite(orgId, token);
  if (!existing) return Response.json({ error: "not_found" }, { status: 404 });

  await deleteInvite(orgId, token);
  return Response.json({ ok: true });
}
