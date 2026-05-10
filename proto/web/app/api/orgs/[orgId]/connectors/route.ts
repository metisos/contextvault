import { NextRequest } from "next/server";
import { adminDb, verifyBearer } from "@/lib/firebase-admin";
import { listOrgConnectors } from "@/lib/arcade";

// GET /api/orgs/{orgId}/connectors — list this org's external connectors.
// Returns the array of OrgConnector docs from Firestore. Any org member with
// read access (owner today, members later) can see what's connected. Demo orgs
// have no connectors — returns an empty array.
export async function GET(req: NextRequest, ctx: { params: Promise<{ orgId: string }> }) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId } = await ctx.params;

  const orgSnap = await adminDb().collection("workspaces").doc(orgId).get();
  if (!orgSnap.exists) return Response.json({ error: "not_found" }, { status: 404 });
  const data = orgSnap.data()!;
  const isOwner = data.userId === me.uid;
  const isDemo = !!data.isDemo;
  if (!isOwner && !isDemo) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }

  const connectors = await listOrgConnectors(orgId);
  return Response.json({ connectors });
}
