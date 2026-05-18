// TestOrgProvider — accepts any orgId, returns a synthetic Org, treats every
// uid as a member AND the owner of the org. Pairs with TestAuthProvider for
// HTTP smoke tests of the daemon without standing up Firestore. Enable via
// ORG_PROVIDER=test.
//
// NEVER enable in production — every authenticated request becomes an owner
// of every workspace they ask about.

import type { MemberRole, Org, OrgProvider } from "./types.js";

// The middleware reads req.auth.uid and compares it to req.org.userId for
// owner-only routes. We keep a per-request copy of the most recent uid so
// we can echo it as the org owner — simplest test setup that makes both
// member AND owner checks pass for whoever's authenticated.
let lastUid: string | null = null;

export class TestOrgProvider implements OrgProvider {
  async getOrg(orgId: string): Promise<Org | null> {
    return {
      id: orgId,
      userId: lastUid ?? "test-owner",
      name: orgId,
      description: "synthetic org from TestOrgProvider",
      createdAt: new Date(),
    };
  }
  async getOrgsForUser(uid: string): Promise<Org[]> {
    lastUid = uid;
    return [];
  }
  async isMember(uid: string, _orgId: string): Promise<boolean> {
    lastUid = uid;
    return true;
  }
  async getMemberRole(uid: string, _orgId: string): Promise<MemberRole | null> {
    lastUid = uid;
    return "owner";
  }
  async isDemoOrg(_orgId: string): Promise<boolean> {
    return false;
  }
  async createOrg(uid: string, name: string, description?: string): Promise<Org> {
    return {
      id: `ws-test-${Date.now().toString(36)}`,
      userId: uid, name, description,
      createdAt: new Date(),
    };
  }
}
