import { NextRequest } from "next/server";
import { verifyBearer } from "@/lib/firebase-admin";
import { findInviteByToken, markInviteAccepted } from "@/lib/invites";
import { upsertMember } from "@/lib/members";

// POST /api/invites/accept
// Body: { token: string }
// Adds the calling user to the workspace as a member, then marks the invite
// accepted. Enforces:
//   - invite exists, not expired, not already used
//   - the calling user's email matches the invited email (case-insensitive)
//
// On success returns { ok: true, orgId } — caller redirects to /orgs/{orgId}/workspace.
export async function POST(req: NextRequest) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { token?: string };
  if (!body.token) {
    return Response.json({ error: "bad_request", reason: "token required" }, { status: 400 });
  }

  const found = await findInviteByToken(body.token);
  if (!found) return Response.json({ error: "not_found" }, { status: 404 });
  const { orgId, invite } = found;

  if (invite.accepted_at) {
    return Response.json({ error: "already_accepted" }, { status: 410 });
  }
  if (new Date(invite.expires_at).getTime() < Date.now()) {
    return Response.json({ error: "expired" }, { status: 410 });
  }

  const callerEmail = (me.email ?? "").toLowerCase().trim();
  if (callerEmail !== invite.email) {
    return Response.json(
      {
        error: "email_mismatch",
        reason: `this invite is for ${invite.email}; you are signed in as ${callerEmail || me.uid}`,
      },
      { status: 403 },
    );
  }

  // Add the caller as a member, then mark the invite consumed.
  await upsertMember(orgId, {
    memberId: me.uid,
    member_type: "human",
    role: invite.role,
    email: me.email ?? undefined,
    added_by: invite.invited_by,
  });
  await markInviteAccepted(orgId, body.token, me.uid);

  return Response.json({ ok: true, orgId });
}
