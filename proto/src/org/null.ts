import type { MemberRole, Org, OrgProvider } from "./types.js";

// Always denies. Counterpart to NullAuthProvider — flipping
// ORG_PROVIDER=null at boot must produce 403s on every org-scoped request
// without crashing or short-circuiting back to a default org.
export class NullOrgProvider implements OrgProvider {
  async getOrg(_orgId: string): Promise<Org | null> {
    return null;
  }
  async getOrgsForUser(_uid: string): Promise<Org[]> {
    return [];
  }
  async isMember(_uid: string, _orgId: string): Promise<boolean> {
    return false;
  }
  async getMemberRole(_uid: string, _orgId: string): Promise<MemberRole | null> {
    return null;
  }
  async isDemoOrg(_orgId: string): Promise<boolean> {
    return false;
  }
  async createOrg(_uid: string, _name: string, _description?: string): Promise<Org> {
    throw new Error("[org/null] createOrg not supported");
  }
}
