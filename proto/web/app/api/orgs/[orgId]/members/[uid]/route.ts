import { NextRequest } from "next/server";
import { verifyBearer } from "@/lib/firebase-admin";
import {
  countOwners,
  deleteMember,
  lookupMember,
  setMemberRole,
} from "@/lib/members";

// PATCH /api/orgs/{orgId}/members/{uid}
// Owner-only. Change a member's role. Refuses to demote the last owner
// (prevents accidental lockout).
export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ orgId: string; uid: string }> },
) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId, uid } = await ctx.params;

  const { member, workspaceData } = await lookupMember(orgId, me.uid);
  if (!workspaceData) return Response.json({ error: "not_found" }, { status: 404 });
  if (!member || member.role !== "owner") {
    return Response.json({ error: "forbidden", reason: "owner only" }, { status: 403 });
  }
  if (workspaceData.isDemo) {
    return Response.json({ error: "demo_readonly" }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as { role?: "owner" | "member" };
  if (body.role !== "owner" && body.role !== "member") {
    return Response.json({ error: "bad_request", reason: "role required" }, { status: 400 });
  }

  // Block demoting the last owner.
  if (body.role === "member") {
    const target = await lookupMember(orgId, uid);
    if (target.member?.role === "owner") {
      const owners = await countOwners(orgId);
      if (owners <= 1) {
        return Response.json(
          {
            error: "last_owner",
            reason: "promote another member to owner before demoting this one",
          },
          { status: 409 },
        );
      }
    }
  }

  await setMemberRole(orgId, uid, body.role);
  return Response.json({ ok: true });
}

// DELETE /api/orgs/{orgId}/members/{uid}
// Remove a member. Owner can remove anyone except themselves (if they're the
// last owner). Members can remove themselves (leave the workspace).
export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ orgId: string; uid: string }> },
) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId, uid } = await ctx.params;

  const { member, workspaceData } = await lookupMember(orgId, me.uid);
  if (!workspaceData) return Response.json({ error: "not_found" }, { status: 404 });
  if (!member) return Response.json({ error: "forbidden" }, { status: 403 });
  if (workspaceData.isDemo) {
    return Response.json({ error: "demo_readonly" }, { status: 403 });
  }

  const isSelf = me.uid === uid;
  if (!isSelf && member.role !== "owner") {
    return Response.json(
      { error: "forbidden", reason: "owners only — or remove yourself" },
      { status: 403 },
    );
  }

  // If removing themselves (or the target is) and they're the last owner, block.
  const target = await lookupMember(orgId, uid);
  if (target.member?.role === "owner") {
    const owners = await countOwners(orgId);
    if (owners <= 1) {
      return Response.json(
        {
          error: "last_owner",
          reason: "transfer ownership before removing the last owner",
        },
        { status: 409 },
      );
    }
  }

  await deleteMember(orgId, uid);
  return Response.json({ ok: true });
}
