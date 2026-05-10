import { NextRequest } from "next/server";
import { adminDb, verifyBearer } from "@/lib/firebase-admin";
import { getOrgConnector } from "@/lib/arcade";
import { startImport, type ImportFileSpec } from "@/lib/import-runner";

// POST /api/orgs/{orgId}/import/drive/start
// Body: {
//   destinationRoot: string,            // e.g. "engineering" or "marketing/q1"
//   files: [{ source_id, name, mime_type, rel_path }, ...]
// }
// Returns: { jobId } or { error }
export async function POST(req: NextRequest, ctx: { params: Promise<{ orgId: string }> }) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId } = await ctx.params;

  const orgSnap = await adminDb().collection("workspaces").doc(orgId).get();
  if (!orgSnap.exists) return Response.json({ error: "not_found" }, { status: 404 });
  const data = orgSnap.data()!;
  if (data.userId !== me.uid) {
    return Response.json(
      { error: "forbidden", reason: "only owner may import (today)" },
      { status: 403 },
    );
  }
  if (data.isDemo) {
    return Response.json(
      { error: "demo_readonly", reason: "demo orgs cannot import" },
      { status: 403 },
    );
  }

  const connector = await getOrgConnector(orgId, "google_drive");
  if (!connector) {
    return Response.json({ error: "no_connector" }, { status: 412 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    destinationRoot?: string;
    files?: ImportFileSpec[];
  };
  const destinationRoot = (body.destinationRoot || "").trim();
  const files = Array.isArray(body.files) ? body.files : [];
  if (files.length === 0) {
    return Response.json({ error: "bad_request", reason: "files required" }, { status: 400 });
  }

  // Capture the bearer token so the job runner can authenticate to the daemon
  // for the rest of the job's lifetime. Token expires in ~1h; long jobs will
  // start failing with daemon_401 when that happens — acceptable for v1.
  const auth = req.headers.get("authorization") || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!bearer) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const { jobId, error } = startImport({
    orgId,
    source: "google_drive",
    arcadeUserId: connector.arcadeUserId,
    bearerToken: bearer,
    destinationRoot,
    files,
  });
  if (error) {
    return Response.json({ error: "bad_request", reason: error }, { status: 400 });
  }
  return Response.json({ jobId });
}
