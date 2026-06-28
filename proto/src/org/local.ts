// LocalOrgProvider — the no-Firestore tenant provider for local vault mode
// (ORG_PROVIDER=local). There is exactly one workspace (id from RCOM_LOCAL_WS,
// default "local") owned by the implicit local owner. Pairs with
// LocalAuthProvider; see docs/PLAN_unified_cli_local_vault_agent_perms.md §Phase 2.
//
// The local owner (uid from LocalAuthProvider) is the workspace owner, so the
// org middleware auto-grants read+write and the agent-permissions PATCH route's
// owner check passes. Agents (cv_ keys) are still scoped by their grants.

import type { MemberRole, Org, OrgProvider } from "./types.js";
import { LOCAL_OWNER_UID } from "../auth/local.js";

export function localWorkspaceId(): string {
  return process.env.RCOM_LOCAL_WS ?? "local";
}

export class LocalOrgProvider implements OrgProvider {
  private readonly wsId = localWorkspaceId();

  private mkOrg(): Org {
    return {
      id: this.wsId,
      userId: LOCAL_OWNER_UID,
      name: process.env.RCOM_LOCAL_WS_NAME ?? "Local Vault",
      description: "Local-only vault (no cloud)",
      createdAt: new Date(),
    };
  }

  async getOrg(orgId: string): Promise<Org | null> {
    return orgId === this.wsId ? this.mkOrg() : null;
  }

  async getOrgsForUser(_uid: string): Promise<Org[]> {
    return [this.mkOrg()];
  }

  async isMember(_uid: string, orgId: string): Promise<boolean> {
    // The owner is a member; agents are bound to this workspace by their key
    // (the org middleware enforces api-key orgId match separately).
    return orgId === this.wsId;
  }

  async getMemberRole(uid: string, orgId: string): Promise<MemberRole | null> {
    if (orgId !== this.wsId) return null;
    return uid === LOCAL_OWNER_UID ? "owner" : "member";
  }

  async isDemoOrg(_orgId: string): Promise<boolean> {
    return false;
  }

  async createOrg(_uid: string, _name: string, _description?: string): Promise<Org> {
    // Single-workspace model: there's only ever the one local workspace.
    return this.mkOrg();
  }
}
