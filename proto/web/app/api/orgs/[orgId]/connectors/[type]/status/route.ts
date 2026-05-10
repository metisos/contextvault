import { NextRequest } from "next/server";
import { adminDb, verifyBearer } from "@/lib/firebase-admin";
import { authStatus, setOrgConnector, type ConnectorType } from "@/lib/arcade";

// GET /api/orgs/{orgId}/connectors/{type}/status?authId=xxx
// Polled by the browser after opening the OAuth popup. When Arcade reports
// `completed`, we persist the connector doc so the org's connection is durable.
// Returns: { status: "completed" | "pending" | "failed" }
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ orgId: string; type: string }> },
) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId, type } = await ctx.params;

  const authId = req.nextUrl.searchParams.get("authId");
  if (!authId) {
    return Response.json({ error: "bad_request", reason: "authId required" }, { status: 400 });
  }

  const orgSnap = await adminDb().collection("workspaces").doc(orgId).get();
  if (!orgSnap.exists) return Response.json({ error: "not_found" }, { status: 404 });
  const data = orgSnap.data()!;
  if (data.userId !== me.uid) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }

  let status: "completed" | "pending" | "failed";
  try {
    status = await authStatus(authId);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return Response.json({ error: "arcade_unreachable", detail: msg }, { status: 502 });
  }

  if (status === "completed") {
    // Persist the connector — we use the calling user's email (owner) as the
    // Arcade user_id, matching what the auth route used to initiate.
    const arcadeUserId = me.email || me.uid;
    await setOrgConnector(orgId, {
      type: type as ConnectorType,
      arcadeUserId,
      connectedBy: me.uid,
      connectedByName: me.email,
      status: "connected",
      connectedAt: new Date().toISOString(),
    });
  }

  return Response.json({ status });
}
