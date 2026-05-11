import { NextRequest } from "next/server";
import { verifyBearer } from "@/lib/firebase-admin";
import {
  getDeviceByUserCode,
  markApproved,
} from "@/lib/cli-devices";
import { lookupMember } from "@/lib/members";
import { createApiKey } from "@/lib/api-keys";

// POST /api/cli/approve
// Called from the /device page after the user signs in and picks a workspace.
// Body: { user_code, org_id }
// Mints an apiKey (member_type='human', actor_id=user.uid, full workspace grants)
// and stashes the raw token onto the cliDevices doc so the CLI's next poll
// can fetch it.
export async function POST(req: NextRequest) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as {
    user_code?: string;
    org_id?: string;
  };
  const userCode = (body.user_code || "").trim().toUpperCase();
  const orgId = (body.org_id || "").trim();
  if (!userCode || !orgId) {
    return Response.json({ error: "bad_request", reason: "user_code and org_id required" }, { status: 400 });
  }

  const device = await getDeviceByUserCode(userCode);
  if (!device) {
    return Response.json({ error: "not_found", reason: "unknown user_code" }, { status: 404 });
  }
  if (device.status !== "pending") {
    return Response.json(
      { error: "already_consumed", reason: `device is ${device.status}` },
      { status: 409 },
    );
  }
  if (Date.now() > new Date(device.expires_at).getTime()) {
    return Response.json({ error: "expired_token" }, { status: 410 });
  }

  // Confirm the approving user is a member of the requested workspace.
  const { member, workspaceData } = await lookupMember(orgId, me.uid);
  if (!workspaceData) {
    return Response.json({ error: "org_not_found" }, { status: 404 });
  }
  if (!member) {
    return Response.json(
      { error: "forbidden", reason: "you're not a member of this workspace" },
      { status: 403 },
    );
  }
  if (workspaceData.isDemo) {
    return Response.json(
      { error: "demo_readonly", reason: "demo workspaces don't issue CLI tokens" },
      { status: 403 },
    );
  }

  // Mint an apiKey for the CLI session. actor_id = the user's uid so the
  // token authenticates as the same identity they have on the dashboard.
  // No new member doc is created — the user already has one as their uid.
  const { raw, apiKey } = await createApiKey({
    orgId,
    actorId: me.uid,
    name: device.device_label ? `CLI · ${device.device_label}` : "CLI session",
    memberType: "human",
    grants: [
      { op: "read", pattern: `ctx://${orgId}/**` },
      { op: "write", pattern: `ctx://${orgId}/**` },
    ],
    createdBy: me.uid,
    source: "cli",
  });

  await markApproved(device.device_code, {
    orgId,
    rawToken: raw,
    apiKeyId: apiKey.id,
    approvedBy: me.uid,
  });

  return Response.json({ ok: true, org_id: orgId });
}
