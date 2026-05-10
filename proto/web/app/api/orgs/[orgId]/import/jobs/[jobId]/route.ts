import { NextRequest } from "next/server";
import { adminDb, verifyBearer } from "@/lib/firebase-admin";
import { getJob } from "@/lib/import-runner";

// GET /api/orgs/{orgId}/import/jobs/{jobId} — poll job status from the browser.
// Returns the full job state including per-file results so the UI can render
// progress + errors.
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ orgId: string; jobId: string }> },
) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId, jobId } = await ctx.params;

  const orgSnap = await adminDb().collection("workspaces").doc(orgId).get();
  if (!orgSnap.exists) return Response.json({ error: "not_found" }, { status: 404 });
  const data = orgSnap.data()!;
  if (data.userId !== me.uid) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }

  const job = getJob(jobId);
  if (!job || job.org_id !== orgId) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  // Strip the bearer token from the response — clients shouldn't see it.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { bearer_token, ...safe } = job;
  return Response.json({ job: safe });
}
