import { NextRequest } from "next/server";
import { adminDb, verifyBearer } from "@/lib/firebase-admin";
import { deleteOrgConnector, getOrgConnector, type ConnectorType } from "@/lib/arcade";

// GET /api/orgs/{orgId}/connectors/{type} — fetch a single connector record.
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ orgId: string; type: string }> },
) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId, type } = await ctx.params;

  const orgSnap = await adminDb().collection("workspaces").doc(orgId).get();
  if (!orgSnap.exists) return Response.json({ error: "not_found" }, { status: 404 });
  const data = orgSnap.data()!;
  const isOwner = data.userId === me.uid;
  const isDemo = !!data.isDemo;
  if (!isOwner && !isDemo) return Response.json({ error: "forbidden" }, { status: 403 });

  const c = await getOrgConnector(orgId, type as ConnectorType);
  if (!c) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json({ connector: c });
}

// DELETE /api/orgs/{orgId}/connectors/{type} — disconnect (owner only).
// Removes the Firestore record. The Arcade-side OAuth token persists in
// Arcade's store; reconnecting later may not require re-auth if the scope
// is still valid. Acceptable for v1.
export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ orgId: string; type: string }> },
) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId, type } = await ctx.params;

  const orgSnap = await adminDb().collection("workspaces").doc(orgId).get();
  if (!orgSnap.exists) return Response.json({ error: "not_found" }, { status: 404 });
  const data = orgSnap.data()!;
  if (data.userId !== me.uid) {
    return Response.json(
      { error: "forbidden", reason: "only the workspace owner can disconnect" },
      { status: 403 },
    );
  }

  await deleteOrgConnector(orgId, type as ConnectorType);
  return Response.json({ ok: true });
}
