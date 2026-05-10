import { NextRequest } from "next/server";
import { adminDb, verifyBearer } from "@/lib/firebase-admin";
import { getOrgConnector, listDrive } from "@/lib/arcade";

// GET /api/orgs/{orgId}/import/drive/list?folderId=xxx
// Lists the contents of a Drive folder (or the root, if folderId is omitted).
// Uses the org's stored arcadeUserId — every member of the org can browse the
// owner's connected Drive without re-auth.
export async function GET(req: NextRequest, ctx: { params: Promise<{ orgId: string }> }) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId } = await ctx.params;

  const orgSnap = await adminDb().collection("workspaces").doc(orgId).get();
  if (!orgSnap.exists) return Response.json({ error: "not_found" }, { status: 404 });
  const data = orgSnap.data()!;
  if (data.userId !== me.uid && !data.isDemo) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  if (data.isDemo) {
    return Response.json(
      { error: "demo_readonly", reason: "demo orgs cannot import" },
      { status: 403 },
    );
  }

  const connector = await getOrgConnector(orgId, "google_drive");
  if (!connector) {
    return Response.json(
      { error: "no_connector", reason: "Drive isn't connected for this workspace" },
      { status: 412 },
    );
  }

  const folderId = req.nextUrl.searchParams.get("folderId") || undefined;
  const result = await listDrive(connector.arcadeUserId, folderId);
  if (!result.ok) {
    return Response.json(
      {
        error: "drive_list_failed",
        needsAuth: !!result.needsAuth,
        authUrl: result.authUrl,
        detail: result.error,
      },
      { status: result.needsAuth ? 412 : 502 },
    );
  }
  return Response.json({ files: result.output?.files ?? [] });
}
