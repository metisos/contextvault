import { NextRequest } from "next/server";
import { verifyBearer } from "@/lib/firebase-admin";
import { listMembers, lookupMember, upsertMember } from "@/lib/members";

// GET /api/orgs/{orgId}/members
// List every member of the workspace. Any signed-in member can read; owner
// receives the full list; non-members get 403.
export async function GET(req: NextRequest, ctx: { params: Promise<{ orgId: string }> }) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId } = await ctx.params;

  const { member, workspaceData } = await lookupMember(orgId, me.uid);
  if (!workspaceData) return Response.json({ error: "not_found" }, { status: 404 });
  if (!member && !workspaceData.isDemo) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }

  const members = await listMembers(orgId);
  return Response.json({ members });
}

// POST /api/orgs/{orgId}/members
// Direct-add-by-uid path. Used by admin tooling / future SSO sync — invite
// emails go through /api/orgs/{orgId}/invites instead.
// Owner only.
export async function POST(req: NextRequest, ctx: { params: Promise<{ orgId: string }> }) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId } = await ctx.params;

  const { member, workspaceData } = await lookupMember(orgId, me.uid);
  if (!workspaceData) return Response.json({ error: "not_found" }, { status: 404 });
  if (!member || member.role !== "owner") {
    return Response.json(
      { error: "forbidden", reason: "owner only" },
      { status: 403 },
    );
  }
  if (workspaceData.isDemo) {
    return Response.json(
      { error: "demo_readonly", reason: "demo workspaces don't accept members" },
      { status: 403 },
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    uid?: string;
    email?: string;
    display_name?: string;
    role?: "owner" | "member";
  };
  if (!body.uid || typeof body.uid !== "string") {
    return Response.json({ error: "bad_request", reason: "uid required" }, { status: 400 });
  }

  await upsertMember(orgId, {
    memberId: body.uid,
    member_type: "human",
    role: body.role === "owner" ? "owner" : "member",
    email: body.email,
    display_name: body.display_name,
    added_by: me.uid,
  });

  return Response.json({ ok: true }, { status: 201 });
}
