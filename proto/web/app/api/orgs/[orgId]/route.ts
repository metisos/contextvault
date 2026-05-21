import { NextRequest } from "next/server";
import { adminDb, verifyBearer } from "@/lib/firebase-admin";
import type { Org } from "@/lib/types";

export async function GET(req: NextRequest, ctx: { params: Promise<{ orgId: string }> }) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId } = await ctx.params;
  const snap = await adminDb().collection("workspaces").doc(orgId).get();
  if (!snap.exists) return Response.json({ error: "not_found" }, { status: 404 });
  const data = snap.data()!;
  const isOwner = data.userId === me.uid;
  const isDemo = !!data.isDemo;
  if (!isOwner && !isDemo) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  const org: Org = {
    id: snap.id,
    userId: data.userId ?? "",
    name: data.name ?? snap.id,
    description: data.description ?? undefined,
    isDemo,
    workspace_type:
      data.workspace_type ?? (isDemo ? "demo" : "organization"),
    ownerActorId: data.ownerActorId || undefined,
    createdAt: data.createdAt?.toDate?.()?.toISOString(),
    updatedAt: data.updatedAt?.toDate?.()?.toISOString(),
    aboutMission: data.aboutMission || undefined,
    voiceConventions: data.voiceConventions || undefined,
    glossary: data.glossary || undefined,
    extraMarkdown: data.extraMarkdown || undefined,
  };
  return Response.json({ org });
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ orgId: string }> }) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { orgId } = await ctx.params;
  const ref = adminDb().collection("workspaces").doc(orgId);
  const snap = await ref.get();
  if (!snap.exists) return Response.json({ error: "not_found" }, { status: 404 });
  const data = snap.data()!;
  if (data.userId !== me.uid) {
    return Response.json({ error: "forbidden", reason: "only owner can edit" }, { status: 403 });
  }
  if (data.isDemo) {
    return Response.json({ error: "demo_readonly" }, { status: 403 });
  }
  const body = (await req.json().catch(() => ({}))) as {
    name?: string;
    description?: string;
    aboutMission?: string;
    voiceConventions?: string;
    glossary?: string;
    extraMarkdown?: string;
  };
  const update: Record<string, unknown> = { updatedAt: new Date() };
  if (typeof body.name === "string") update.name = body.name.trim();
  if (typeof body.description === "string") update.description = body.description.trim();
  if (typeof body.aboutMission === "string") update.aboutMission = body.aboutMission.trim();
  if (typeof body.voiceConventions === "string")
    update.voiceConventions = body.voiceConventions.trim();
  if (typeof body.glossary === "string") update.glossary = body.glossary.trim();
  if (typeof body.extraMarkdown === "string") update.extraMarkdown = body.extraMarkdown.trim();
  if (Object.keys(update).length === 1) {
    return Response.json({ error: "bad_request", reason: "no fields supplied" }, { status: 400 });
  }
  await ref.set(update, { merge: true });
  const after = await ref.get();
  const d = after.data()!;
  const org: Org = {
    id: after.id,
    userId: d.userId ?? "",
    name: d.name ?? after.id,
    description: d.description ?? undefined,
    isDemo: !!d.isDemo,
    createdAt: d.createdAt?.toDate?.()?.toISOString(),
    updatedAt: d.updatedAt?.toDate?.()?.toISOString(),
    aboutMission: d.aboutMission || undefined,
    voiceConventions: d.voiceConventions || undefined,
    glossary: d.glossary || undefined,
    extraMarkdown: d.extraMarkdown || undefined,
  };
  return Response.json({ org });
}
