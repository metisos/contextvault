import { NextRequest } from "next/server";
import { adminDb, verifyBearer } from "@/lib/firebase-admin";
import { findInviteByToken } from "@/lib/invites";

// GET /api/invites/{token}
// Public-ish — surfaces basic info about the invite (org name, inviter) so
// the accept-invite page can render a friendly preview before sign-in. We do
// require auth here to prevent enumeration of valid tokens, but auth doesn't
// have to match the invited email (that match is enforced on accept).
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ token: string }> },
) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { token } = await ctx.params;

  const found = await findInviteByToken(token);
  if (!found) return Response.json({ error: "not_found" }, { status: 404 });
  const { orgId, invite } = found;

  if (invite.accepted_at) {
    return Response.json(
      { error: "already_accepted", reason: "this invite has already been used" },
      { status: 410 },
    );
  }
  if (new Date(invite.expires_at).getTime() < Date.now()) {
    return Response.json({ error: "expired" }, { status: 410 });
  }

  const wsSnap = await adminDb().collection("workspaces").doc(orgId).get();
  if (!wsSnap.exists) return Response.json({ error: "org_not_found" }, { status: 404 });
  const ws = wsSnap.data()!;

  return Response.json({
    invite,
    org: {
      id: orgId,
      name: ws.name ?? orgId,
      description: ws.description ?? undefined,
    },
    inviter: invite.invited_by_name
      ? { display_name: invite.invited_by_name, email: invite.invited_by_name }
      : undefined,
  });
}
