// CLI credential / config storage at ~/.contextvault/credentials.json
//
// One file holds tokens for every workspace the user has logged into. We
// store tokens per-workspace because Context Vault API keys are workspace-
// bound (a token for ws-A cannot read ws-B). `cv use <orgId>` flips the
// `default_workspace_id`; `cv login` adds a new entry.

import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export interface WorkspaceCredential {
  token: string;
  org_id: string;
  org_name?: string;
  user_email?: string;
  added_at: string;
}

export interface Credentials {
  /** API base URL the CLI is configured against (overridable via env). */
  api_base?: string;
  /** Workspace the user is "in" right now. */
  default_workspace_id?: string;
  workspaces: Record<string, WorkspaceCredential>;
}

const CONFIG_DIR = join(homedir(), ".contextvault");
const CREDENTIALS_PATH = join(CONFIG_DIR, "credentials.json");

const DEFAULT_API_BASE =
  process.env.CONTEXTVAULT_API_BASE || "http://localhost:3010";

function ensureDir(): void {
  if (!existsSync(CONFIG_DIR)) {
    mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  }
}

export function readCredentials(): Credentials {
  ensureDir();
  if (!existsSync(CREDENTIALS_PATH)) {
    return { workspaces: {} };
  }
  try {
    const raw = readFileSync(CREDENTIALS_PATH, "utf8");
    const parsed = JSON.parse(raw) as Credentials;
    if (!parsed.workspaces) parsed.workspaces = {};
    return parsed;
  } catch {
    return { workspaces: {} };
  }
}

export function writeCredentials(c: Credentials): void {
  ensureDir();
  // Make sure the parent dir exists with restrictive perms so secrets aren't
  // world-readable on multi-user systems.
  const dir = dirname(CREDENTIALS_PATH);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(CREDENTIALS_PATH, JSON.stringify(c, null, 2), { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(CREDENTIALS_PATH, 0o600);
  } catch {
    /* ignore — some filesystems don't support chmod */
  }
}

export function addWorkspaceCredential(args: {
  orgId: string;
  orgName?: string;
  token: string;
  userEmail?: string;
}): Credentials {
  const c = readCredentials();
  c.workspaces[args.orgId] = {
    token: args.token,
    org_id: args.orgId,
    org_name: args.orgName,
    user_email: args.userEmail,
    added_at: new Date().toISOString(),
  };
  // First workspace becomes the default automatically.
  if (!c.default_workspace_id) {
    c.default_workspace_id = args.orgId;
  }
  writeCredentials(c);
  return c;
}

export function setDefaultWorkspace(orgId: string): Credentials {
  const c = readCredentials();
  if (!c.workspaces[orgId]) {
    throw new Error(
      `no credentials for ${orgId} — run \`cv login\` to add this workspace first`,
    );
  }
  c.default_workspace_id = orgId;
  writeCredentials(c);
  return c;
}

export function removeWorkspace(orgId: string): Credentials {
  const c = readCredentials();
  delete c.workspaces[orgId];
  if (c.default_workspace_id === orgId) {
    const next = Object.keys(c.workspaces)[0];
    c.default_workspace_id = next;
  }
  writeCredentials(c);
  return c;
}

export function getActiveCredential(): WorkspaceCredential | null {
  const c = readCredentials();
  if (!c.default_workspace_id) return null;
  return c.workspaces[c.default_workspace_id] ?? null;
}

export function getApiBase(c?: Credentials): string {
  return (c?.api_base ?? DEFAULT_API_BASE).replace(/\/+$/, "");
}

export function getCredentialsPath(): string {
  return CREDENTIALS_PATH;
}
