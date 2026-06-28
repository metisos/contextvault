import admin from "firebase-admin";
import { getFirestore, Firestore } from "firebase-admin/firestore";
import type { MemberRole, Org, OrgProvider } from "contextvault-daemon/org/types";

const COLLECTION = "workspaces";
const CACHE_TTL_MS = 60_000;

interface CacheEntry {
  org: Org | null;
  expiresAt: number;
}

interface MemberCacheEntry {
  role: MemberRole | null;
  expiresAt: number;
}

function generateOrgId(): string {
  const ts = Date.now().toString(36);
  const rnd = Math.random().toString(36).slice(2, 8);
  return `ws-${ts}-${rnd}`;
}

function docToOrg(doc: FirebaseFirestore.DocumentSnapshot): Org {
  const data = doc.data() ?? {};
  return {
    id: doc.id,
    userId: data.userId,
    name: data.name,
    description: data.description ?? "",
    isDemo: data.isDemo === true,
    createdAt: data.createdAt?.toDate?.() ?? undefined,
    updatedAt: data.updatedAt?.toDate?.() ?? undefined,
    aboutMission: data.aboutMission || undefined,
    voiceConventions: data.voiceConventions || undefined,
    glossary: data.glossary || undefined,
    extraMarkdown: data.extraMarkdown || undefined,
  };
}

export class FirestoreOrgProvider implements OrgProvider {
  private db: Firestore;
  private cache = new Map<string, CacheEntry>();
  // Membership cache, keyed on `${orgId}|${uid}`. Same TTL as the org cache.
  // Without this the daemon would hit Firestore once per request just to
  // check membership. The cache is invalidated lazily by TTL — when a user
  // is removed from a workspace, they can still access it for up to 60s.
  private memberCache = new Map<string, MemberCacheEntry>();

  constructor() {
    if (!admin.apps.length) {
      throw new Error(
        "[org/firestore] firebase-admin not initialized — instantiate FirebaseAuthProvider first or call admin.initializeApp() before constructing FirestoreOrgProvider",
      );
    }
    const dbId = process.env.FIRESTORE_DATABASE_ID;
    this.db = dbId ? getFirestore(admin.app(), dbId) : getFirestore(admin.app());
  }

  private putCache(orgId: string, org: Org | null): void {
    this.cache.set(orgId, { org, expiresAt: Date.now() + CACHE_TTL_MS });
  }

  private getCache(orgId: string): Org | null | undefined {
    const entry = this.cache.get(orgId);
    if (!entry) return undefined;
    if (entry.expiresAt < Date.now()) {
      this.cache.delete(orgId);
      return undefined;
    }
    return entry.org;
  }

  async getOrg(orgId: string): Promise<Org | null> {
    const cached = this.getCache(orgId);
    if (cached !== undefined) return cached;
    const doc = await this.db.collection(COLLECTION).doc(orgId).get();
    const org = doc.exists ? docToOrg(doc) : null;
    this.putCache(orgId, org);
    return org;
  }

  async getOrgsForUser(uid: string): Promise<Org[]> {
    // Post-PR-C: workspaces I belong to = those with a member subdoc keyed
    // on my uid. Demo workspaces are added unconditionally (read-only access
    // for any auth user) so they still appear in the lobby.
    const [memberDocs, demo] = await Promise.all([
      this.db.collectionGroup("members").where("memberId", "==", uid).get(),
      this.db.collection(COLLECTION).where("isDemo", "==", true).get(),
    ]);
    const map = new Map<string, Org>();
    for (const memDoc of memberDocs.docs) {
      const wsRef = memDoc.ref.parent.parent;
      if (!wsRef) continue;
      const ws = await wsRef.get();
      if (!ws.exists) continue;
      map.set(ws.id, docToOrg(ws));
    }
    for (const doc of demo.docs) {
      if (!map.has(doc.id)) map.set(doc.id, docToOrg(doc));
    }
    return [...map.values()];
  }

  async isMember(uid: string, orgId: string): Promise<boolean> {
    return (await this.getMemberRole(uid, orgId)) !== null;
  }

  async getMemberRole(uid: string, orgId: string): Promise<MemberRole | null> {
    const cacheKey = `${orgId}|${uid}`;
    const cached = this.memberCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.role;

    const org = await this.getOrg(orgId);
    let role: MemberRole | null = null;
    if (org) {
      const memDoc = await this.db
        .collection(COLLECTION)
        .doc(orgId)
        .collection("members")
        .doc(uid)
        .get();
      if (memDoc.exists) {
        role = (memDoc.data()?.role as MemberRole) ?? "member";
      } else if (org.isDemo) {
        // Demo orgs let any signed-in user read; the org middleware's
        // demo-write-block prevents mutations. We model them as "member"
        // for the purposes of permission checks.
        role = "member";
      }
    }
    this.memberCache.set(cacheKey, {
      role,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });
    return role;
  }

  async isDemoOrg(orgId: string): Promise<boolean> {
    const org = await this.getOrg(orgId);
    return org?.isDemo === true;
  }

  async createOrg(uid: string, name: string, description?: string): Promise<Org> {
    const id = generateOrgId();
    const now = new Date();
    const doc = {
      id,
      userId: uid,
      name,
      description: description ?? "",
      goals: "", // agentpattern compatibility — keep the field present
      skills: [],
      operatorIds: [],
      createdAt: now,
    };
    await this.db.collection(COLLECTION).doc(id).set(doc);
    const org: Org = {
      id,
      userId: uid,
      name,
      description: description ?? "",
      isDemo: false,
      createdAt: now,
    };
    this.putCache(id, org);
    return org;
  }
}
