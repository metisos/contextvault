import { NextRequest } from "next/server";
import { adminDb, verifyBearer } from "@/lib/firebase-admin";
import type { Org, WorkspaceType } from "@/lib/types";

const DEMO_ORG_ID = process.env.RCOM_DEMO_ORG_ID || "ws-demo-acme";

function genWorkspaceId(): string {
  // Match agentpattern's `ws-{ts36}-{rnd6}` shape.
  const ts = Date.now().toString(36);
  const rnd = Math.random().toString(36).slice(2, 8);
  return `ws-${ts}-${rnd}`;
}

/** Deterministic personal workspace id, so the bootstrap step is naturally
 * idempotent — re-runs collide on the same doc and the Firestore `create()`
 * call throws "already-exists" which we swallow. */
function personalWorkspaceId(uid: string): string {
  return `ws-personal-${uid.slice(0, 12)}`;
}

function shapeDoc(
  id: string,
  data: FirebaseFirestore.DocumentData,
  myRole?: "owner" | "member",
): Org {
  const out: Org = {
    id,
    userId: data.userId ?? "",
    name: data.name ?? id,
  };
  if (data.description) out.description = data.description;
  if (data.isDemo) out.isDemo = true;
  // Legacy workspaces (created before this field existed) read as
  // "organization" — the existing pattern — unless they're the demo.
  out.workspace_type =
    (data.workspace_type as WorkspaceType | undefined) ??
    (data.isDemo ? "demo" : "organization");
  if (data.createdAt?.toDate) out.createdAt = data.createdAt.toDate().toISOString();
  if (data.updatedAt?.toDate) out.updatedAt = data.updatedAt.toDate().toISOString();
  if (myRole) out.myRole = myRole;
  return out;
}

/** Idempotent: ensures this user has a personal workspace + owner-member doc.
 * Called from GET /api/orgs so the lobby always shows it. Cheap: one .get(),
 * one .create() on first call, just one .get() thereafter. */
async function ensurePersonalWorkspace(
  uid: string,
  email: string | undefined,
): Promise<void> {
  const db = adminDb();
  const id = personalWorkspaceId(uid);
  const ref = db.collection("workspaces").doc(id);
  const snap = await ref.get();
  if (snap.exists) return;
  const now = new Date();
  try {
    await ref.create({
      userId: uid,
      name: "Personal",
      description: "Your private context — drafts, notes, agent scratch.",
      isDemo: false,
      workspace_type: "personal",
      createdAt: now,
      updatedAt: now,
      operatorIds: [],
      skills: [],
      goals: "",
    });
    await ref.collection("members").doc(uid).create({
      memberId: uid,
      member_type: "human",
      role: "owner",
      email: email || null,
      added_by: uid,
      added_at: now,
    });
  } catch (e) {
    // already-exists from a concurrent bootstrap on another tab — fine.
    if (!(e instanceof Error) || !/already exists/i.test(e.message)) throw e;
  }
}

export async function GET(req: NextRequest) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });

  // Every user gets a personal workspace on first /orgs hit. Idempotent —
  // see ensurePersonalWorkspace for the race-safe path. Runs before the
  // collection-group query so the personal workspace shows up in the result.
  await ensurePersonalWorkspace(me.uid, me.email);

  const db = adminDb();

  // Find every member doc with this user's uid — the canonical "workspaces
  // I belong to" query post-PR-C. Replaces the old where('userId','==',uid)
  // which only found workspaces the user owned, not ones they were invited to.
  const memberSnap = await db
    .collectionGroup("members")
    .where("memberId", "==", me.uid)
    .get();

  const orgs: Org[] = [];
  const seen = new Set<string>();
  for (const memDoc of memberSnap.docs) {
    const wsRef = memDoc.ref.parent.parent;
    if (!wsRef) continue;
    const wsSnap = await wsRef.get();
    if (!wsSnap.exists) continue;
    seen.add(wsRef.id);
    orgs.push(
      shapeDoc(wsRef.id, wsSnap.data()!, memDoc.data().role === "owner" ? "owner" : "member"),
    );
  }

  // Always include the demo org if one is configured and not already in the list.
  if (DEMO_ORG_ID && !seen.has(DEMO_ORG_ID)) {
    const demo = await db.collection("workspaces").doc(DEMO_ORG_ID).get();
    if (demo.exists) {
      const d = demo.data()!;
      orgs.push(shapeDoc(demo.id, { ...d, isDemo: d.isDemo ?? true }));
    }
  }
  return Response.json({ orgs });
}

export async function POST(req: NextRequest) {
  const me = await verifyBearer(req);
  if (!me) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { name?: string; description?: string };
  if (!body.name || body.name.trim().length === 0) {
    return Response.json({ error: "bad_request", reason: "name required" }, { status: 400 });
  }
  const db = adminDb();
  const id = genWorkspaceId();
  const now = new Date();
  const doc = {
    userId: me.uid,
    name: body.name.trim(),
    description: body.description?.trim() || "",
    isDemo: false,
    workspace_type: "organization" as WorkspaceType,
    createdAt: now,
    updatedAt: now,
    operatorIds: [],
    skills: [],
    goals: "",
  };
  await db.collection("workspaces").doc(id).set(doc, { merge: true });
  // Seed the owner member doc — every workspace must have one. This is what
  // PR-C's daemon uses for isMember; without it the creator wouldn't even
  // pass the dashboard's membership gate.
  await db
    .collection("workspaces")
    .doc(id)
    .collection("members")
    .doc(me.uid)
    .set({
      memberId: me.uid,
      member_type: "human",
      role: "owner",
      email: me.email || null,
      added_by: me.uid,
      added_at: now,
    });
  return Response.json(
    { org: { id, userId: me.uid, name: doc.name, description: doc.description, isDemo: false, createdAt: now.toISOString() } },
    { status: 201 },
  );
}
