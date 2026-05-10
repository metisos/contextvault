import { NextRequest } from "next/server";
import { adminDb, verifyBearer } from "@/lib/firebase-admin";

const MAX_MESSAGES = 200;
const COLLECTION = "chat_messages";

interface StoredMessage {
  role: "user" | "assistant";
  content: string;
  ts?: string;
  writes?: Array<{ tool: string; ok: boolean; uri?: string; detail?: unknown }>;
  error?: string;
}

function docId(uid: string, orgId: string): string {
  return `${uid}__${orgId}`;
}

function getOrgId(req: NextRequest): string | null {
  const url = new URL(req.url);
  return req.headers.get("x-org-id") || url.searchParams.get("org_id");
}

export async function GET(req: NextRequest) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const orgId = getOrgId(req);
  if (!orgId) return Response.json({ error: "bad_request", reason: "org_id required" }, { status: 400 });
  const snap = await adminDb().collection(COLLECTION).doc(docId(me.uid, orgId)).get();
  if (!snap.exists) return Response.json({ messages: [] });
  const data = snap.data() as { messages?: StoredMessage[] } | undefined;
  return Response.json({ messages: data?.messages ?? [] });
}

export async function PUT(req: NextRequest) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const orgId = getOrgId(req);
  if (!orgId) return Response.json({ error: "bad_request", reason: "org_id required" }, { status: 400 });
  const body = (await req.json().catch(() => ({}))) as { messages?: StoredMessage[] };
  if (!Array.isArray(body.messages)) {
    return Response.json({ error: "bad_request", reason: "messages array required" }, { status: 400 });
  }
  const trimmed = body.messages.slice(-MAX_MESSAGES);
  await adminDb()
    .collection(COLLECTION)
    .doc(docId(me.uid, orgId))
    .set({ messages: trimmed, updated_at: new Date() }, { merge: true });
  return Response.json({ ok: true, count: trimmed.length });
}

export async function DELETE(req: NextRequest) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const orgId = getOrgId(req);
  if (!orgId) return Response.json({ error: "bad_request", reason: "org_id required" }, { status: 400 });
  await adminDb().collection(COLLECTION).doc(docId(me.uid, orgId)).delete();
  return Response.json({ ok: true });
}
