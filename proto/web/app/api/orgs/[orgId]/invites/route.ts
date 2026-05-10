import { NextRequest } from "next/server";
import { adminDb, verifyBearer } from "@/lib/firebase-admin";
import { lookupMember } from "@/lib/members";
import { createInvite, listInvites } from "@/lib/invites";
import { sendInviteEmail } from "@/lib/email";

// GET /api/orgs/{orgId}/invites — list pending invites (owner only).
export async function GET(req: NextRequest, ctx: { params: Promise<{ orgId: string }> }) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId } = await ctx.params;
  const { member, workspaceData } = await lookupMember(orgId, me.uid);
  if (!workspaceData) return Response.json({ error: "not_found" }, { status: 404 });
  if (!member || member.role !== "owner") {
    return Response.json({ error: "forbidden", reason: "owner only" }, { status: 403 });
  }
  const invites = await listInvites(orgId);
  return Response.json({ invites });
}

// POST /api/orgs/{orgId}/invites — create + send invite email (owner only).
export async function POST(req: NextRequest, ctx: { params: Promise<{ orgId: string }> }) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId } = await ctx.params;

  const { member, workspaceData } = await lookupMember(orgId, me.uid);
  if (!workspaceData) return Response.json({ error: "not_found" }, { status: 404 });
  if (!member || member.role !== "owner") {
    return Response.json({ error: "forbidden", reason: "owner only" }, { status: 403 });
  }
  if (workspaceData.isDemo) {
    return Response.json(
      { error: "demo_readonly", reason: "demo workspaces don't accept invites" },
      { status: 403 },
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    email?: string;
    role?: "owner" | "member";
  };
  if (!body.email || !isValidEmail(body.email)) {
    return Response.json(
      { error: "bad_request", reason: "valid email required" },
      { status: 400 },
    );
  }
  const role = body.role === "owner" ? "owner" : "member";
  const targetEmail = body.email.toLowerCase().trim();

  // Don't allow inviting someone who's already a member by email.
  const existing = await adminDb()
    .collection("workspaces")
    .doc(orgId)
    .collection("members")
    .where("email", "==", targetEmail)
    .limit(1)
    .get();
  if (!existing.empty) {
    return Response.json(
      { error: "already_member", reason: "this email is already a workspace member" },
      { status: 409 },
    );
  }

  const invite = await createInvite(orgId, {
    email: targetEmail,
    role,
    invitedBy: me.uid,
    invitedByName: me.email ?? undefined,
  });

  const send = await sendInviteEmail({
    to: invite.email,
    orgName: workspaceData.name ?? orgId,
    inviterName: me.email ?? me.uid,
    inviteToken: invite.token,
    orgId,
    expiresAt: invite.expires_at,
  });
  if (send.error) {
    // Don't fail the API — the invite is created and visible in the admin
    // UI; the owner can "Resend" later or copy the raw link. Surface for
    // debugging though.
    console.warn(`[invites] email send failed for ${invite.email}: ${send.error}`);
  }

  return Response.json(
    {
      invite,
      email_sent: !send.error,
      email_error: send.error ?? null,
    },
    { status: 201 },
  );
}

function isValidEmail(s: string): boolean {
  // Loose check — the actual validity is "Resend doesn't reject it".
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
}
