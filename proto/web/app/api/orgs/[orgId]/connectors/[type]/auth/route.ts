import { NextRequest } from "next/server";
import { adminDb, verifyBearer } from "@/lib/firebase-admin";
import { checkAuth, setOrgConnector, type ConnectorType } from "@/lib/arcade";

// Map connector types to the canonical Arcade tool we use to drive OAuth.
// We pick a *read* tool for each connector since tokens are scoped per-tool
// scope; the owner authorizes once and we can call any tool in the same scope.
const AUTH_TOOL: Record<ConnectorType, string> = {
  google_drive: "GoogleDrive.SearchFiles",
};

// GET /api/orgs/{orgId}/connectors/{type}/auth
// Initiates an Arcade OAuth flow on behalf of the org. The CALLING USER becomes
// the Arcade user_id — so practically, only the owner should hit this (we
// enforce). All future Arcade calls for this org reuse the owner's Arcade user.
//
// Response (pending OAuth):
//   { authUrl, authId, arcadeUserId }
// Response (already authorized — token still valid in Arcade's store):
//   { alreadyAuthorized: true, arcadeUserId }
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ orgId: string; type: string }> },
) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId, type } = await ctx.params;

  if (!(type in AUTH_TOOL)) {
    return Response.json({ error: "unknown_connector_type", type }, { status: 400 });
  }
  const connectorType = type as ConnectorType;

  const orgSnap = await adminDb().collection("workspaces").doc(orgId).get();
  if (!orgSnap.exists) return Response.json({ error: "not_found" }, { status: 404 });
  const data = orgSnap.data()!;
  if (data.isDemo) {
    return Response.json(
      { error: "demo_readonly", reason: "demo orgs cannot have connectors" },
      { status: 403 },
    );
  }
  if (data.userId !== me.uid) {
    return Response.json(
      { error: "forbidden", reason: "only the workspace owner can connect external sources" },
      { status: 403 },
    );
  }

  const arcadeUserId = me.email || me.uid;

  let auth;
  try {
    auth = await checkAuth(AUTH_TOOL[connectorType], arcadeUserId);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return Response.json({ error: "arcade_unreachable", detail: msg }, { status: 502 });
  }

  if (auth.authorized) {
    // Owner already has a valid Arcade token for this scope; just persist the
    // connector record so the org can use it from anywhere in the dashboard.
    await setOrgConnector(orgId, {
      type: connectorType,
      arcadeUserId,
      connectedBy: me.uid,
      connectedByName: me.email,
      status: "connected",
      connectedAt: new Date().toISOString(),
    });
    return Response.json({ alreadyAuthorized: true, arcadeUserId });
  }

  return Response.json({
    authUrl: auth.authUrl,
    authId: auth.authId,
    arcadeUserId,
  });
}
