import { NextRequest } from "next/server";
import { adminDb, verifyBearer } from "@/lib/firebase-admin";
import { getDrivePickerUrl, getOrgConnector } from "@/lib/arcade";

// GET /api/orgs/{orgId}/import/drive/picker
// Returns a Google File Picker URL the user opens to grant the app access to
// specific Drive files. Required because Arcade's OAuth grants the narrow
// `drive.file` scope — search/list only returns files the user has explicitly
// shared with the app, which they do via this picker.
export async function GET(req: NextRequest, ctx: { params: Promise<{ orgId: string }> }) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId } = await ctx.params;

  const orgSnap = await adminDb().collection("workspaces").doc(orgId).get();
  if (!orgSnap.exists) return Response.json({ error: "not_found" }, { status: 404 });
  const data = orgSnap.data()!;
  if (data.userId !== me.uid) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }

  const connector = await getOrgConnector(orgId, "google_drive");
  if (!connector) return Response.json({ error: "no_connector" }, { status: 412 });

  const r = await getDrivePickerUrl(connector.arcadeUserId);
  if (!r.ok) {
    return Response.json(
      { error: "picker_failed", needsAuth: !!r.needsAuth, authUrl: r.authUrl, detail: r.error },
      { status: 502 },
    );
  }
  return Response.json({ url: r.output?.url, instructions: r.output?.llm_instructions });
}
