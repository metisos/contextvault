// Pluggable org/tenant provider.
//
// "Org" is the user-facing term; the wire-level field is `id` and matches
// agentpattern's `Workspace.id` shape (`ws-{ts36}-{rnd6}`) so a single
// Firebase project can host both apps without schema fights. The demo org
// is a regular workspace doc with `isDemo: true` set.

export interface Org {
  id: string;
  userId: string; // owner uid — matches agentpattern's single-owner model (v1)
  name: string;
  description?: string;
  isDemo?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
  // Company context — admin-edited prose injected into the agent's cached
  // system prompt so MetisOS understands the organization. All fields optional;
  // omitted/empty fields are skipped in the prompt.
  aboutMission?: string;
  voiceConventions?: string;
  glossary?: string;
  extraMarkdown?: string;
}

export type MemberRole = "owner" | "member";

export interface OrgProvider {
  getOrg(orgId: string): Promise<Org | null>;
  /** Returns the user's own orgs PLUS any demo org(s) they can browse. */
  getOrgsForUser(uid: string): Promise<Org[]>;
  isMember(uid: string, orgId: string): Promise<boolean>;
  /**
   * The user's role in the org, or null if they aren't a member.
   * Demo orgs return 'member' for any signed-in user (read-only is enforced
   * elsewhere by the org middleware via the isDemo flag + WRITE_METHODS check).
   */
  getMemberRole(uid: string, orgId: string): Promise<MemberRole | null>;
  isDemoOrg(orgId: string): Promise<boolean>;
  /** Creates a new org owned by `uid`. v1 enforces one-per-user upstream. */
  createOrg(uid: string, name: string, description?: string): Promise<Org>;
}
