// `cv agent register|list` — manage agent/operator API keys from the CLI.
//
// register: mints a new apiKey for the current workspace and saves the raw
//   token to ~/.contextvault/agents/<actor_id>.token (chmod 600). The agent
//   itself uses that file's contents as its bearer token.
// list: shows registered agents in the current workspace.

import chalk from "chalk";
import { checkbox } from "@inquirer/prompts";
import { existsSync, mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { call, callDaemon, CvError, requireAuth } from "../lib/client.js";
import { isJson } from "../lib/output.js";

interface ApiKeyResp {
  id: string;
  actor_id: string;
  name: string;
  member_type: "human" | "agent" | "operator";
  prefix: string;
  grants: Array<{ op: "read" | "write"; pattern: string }>;
  created_at: string;
  last_used_at?: string;
  revoked: boolean;
}

interface CreateResponse {
  apiKey: ApiKeyResp;
  raw_token: string;
}

interface ListResponse {
  apiKeys: ApiKeyResp[];
}

const AGENTS_DIR = join(homedir(), ".contextvault", "agents");

function ensureAgentsDir(): void {
  if (!existsSync(AGENTS_DIR)) mkdirSync(AGENTS_DIR, { recursive: true, mode: 0o700 });
}

function parseGrants(input: string | undefined, orgId: string): Array<{ op: "read" | "write"; pattern: string }> {
  // Accepts comma-separated `r:pattern,w:pattern,r:pattern2`. Patterns can
  // omit the `ctx://<orgId>/` prefix for convenience.
  // Default = read + write on the whole workspace. The daemon downgrades a
  // bare "write" for agents to create + revise-own, so a new agent can add
  // documents and revise its own work but not edit others'. Widen later via
  // `cv agent perms <id> --allow update_any`.
  if (!input) {
    return [
      { op: "read", pattern: `ctx://${orgId}/**` },
      { op: "write", pattern: `ctx://${orgId}/**` },
    ];
  }
  return input.split(",").map((seg) => {
    const trimmed = seg.trim();
    const colon = trimmed.indexOf(":");
    if (colon === -1) throw new Error(`bad grant '${trimmed}' — expected r:pattern or w:pattern`);
    const opLetter = trimmed.slice(0, colon).toLowerCase();
    const rest = trimmed.slice(colon + 1).trim();
    if (opLetter !== "r" && opLetter !== "w" && opLetter !== "read" && opLetter !== "write") {
      throw new Error(`bad grant op '${opLetter}'`);
    }
    const op = opLetter.startsWith("r") ? "read" : "write";
    const pattern = rest.startsWith("ctx://") ? rest : `ctx://${orgId}/${rest.replace(/^\/+/, "")}`;
    return { op, pattern };
  });
}

interface RegisterOpts {
  type?: "agent" | "operator";
  grants?: string;
  /** Override the file the token gets saved to. Default ~/.contextvault/agents/<actor_id>.token */
  out?: string;
}

export async function agentRegisterCommand(
  name: string,
  actorId: string | undefined,
  opts: RegisterOpts,
): Promise<void> {
  const auth = requireAuth();
  const id = (actorId ?? name)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
  if (!id) {
    console.error(chalk.red("could not derive an actor_id — pass one explicitly"));
    process.exit(1);
  }

  let grants;
  try {
    grants = parseGrants(opts.grants, auth.orgId);
  } catch (e: unknown) {
    console.error(chalk.red((e as Error).message));
    process.exit(1);
  }

  const memberType = opts.type === "operator" ? "operator" : "agent";

  let resp: CreateResponse;
  try {
    if (auth.kind === "local") {
      // Local vault: the daemon owns the SQLite api_keys table.
      resp = await callDaemon<CreateResponse>("/local-keys", {
        method: "POST",
        body: { name, actor_id: id, member_type: memberType, grants },
      });
    } else {
      resp = await call<CreateResponse>(
        `/api/orgs/${encodeURIComponent(auth.orgId)}/api-keys`,
        {
          method: "POST",
          body: {
            name,
            actor_id: id,
            member_type: memberType,
            grants,
            source: "cli",
          },
          orgId: false,
        },
      );
    }
  } catch (e: unknown) {
    if (e instanceof CvError) {
      console.error(chalk.red(`register failed: ${e.code} (${e.status})`));
      if (e.status === 403) {
        console.error(chalk.gray(`Only the workspace owner can create API keys.`));
      }
    } else {
      console.error(chalk.red(`register failed: ${(e as Error).message}`));
    }
    process.exit(1);
  }

  // Persist the raw token to disk so the agent process can pick it up.
  ensureAgentsDir();
  const outPath = opts.out ?? join(AGENTS_DIR, `${id}.token`);
  try {
    writeFileSync(outPath, resp.raw_token + "\n", { encoding: "utf8", mode: 0o600 });
    try {
      chmodSync(outPath, 0o600);
    } catch {
      /* ignore */
    }
  } catch (e: unknown) {
    console.error(chalk.yellow(`(could not save token to ${outPath}: ${(e as Error).message})`));
    console.error(chalk.yellow(`Token will be printed once below — copy it now.`));
  }

  console.log(chalk.green(`✓ Registered ${memberType} '${id}' in workspace ${auth.orgId}`));
  console.log(chalk.gray(`  Token saved to: ${outPath}`));
  console.log(chalk.gray(`  Prefix:         ${resp.apiKey.prefix}…`));
  console.log("");
  for (const g of grants) {
    console.log(chalk.gray(`  ${g.op.padEnd(5)} ${g.pattern}`));
  }
  console.log("");
  console.log(chalk.bold("Use the token from your agent like:"));
  const example =
    auth.kind === "local" && auth.daemonBase
      ? `${auth.daemonBase}/catalog` // local daemon serves routes at the root
      : `${getApiBaseForExample()}/api/cv/catalog`;
  console.log(
    chalk.cyan(
      `  curl ${example} \\\n    -H "Authorization: Bearer $(cat ${outPath})" \\\n    -H "X-Org-Id: ${auth.orgId}"`,
    ),
  );
}

function getApiBaseForExample(): string {
  return process.env.CONTEXTVAULT_API_BASE || "http://localhost:3010";
}

export async function agentListCommand(): Promise<void> {
  const auth = requireAuth();
  try {
    const r = auth.kind === "local"
      ? await callDaemon<ListResponse>("/local-keys")
      : await call<ListResponse>(
          `/api/orgs/${encodeURIComponent(auth.orgId)}/api-keys`,
          { orgId: false },
        );
    if (r.apiKeys.length === 0) {
      console.log(chalk.gray("No agents/operators registered in this workspace."));
      return;
    }
    console.log(chalk.bold(`API keys in ${auth.orgId}:\n`));
    for (const k of r.apiKeys) {
      const status = k.revoked
        ? chalk.red("[revoked]")
        : k.last_used_at
        ? chalk.gray(`(last used ${shortAgo(k.last_used_at)})`)
        : chalk.yellow("(never used)");
      console.log(
        `  ${chalk.cyan(k.member_type.padEnd(8))} ${chalk.bold(k.actor_id.padEnd(28))} ${k.prefix}…  ${status}`,
      );
      if (k.name && k.name !== k.actor_id) console.log(chalk.gray(`           ${k.name}`));
    }
  } catch (e: unknown) {
    if (e instanceof CvError) {
      console.error(chalk.red(`list failed: ${e.code} (${e.status})`));
    } else {
      console.error(chalk.red(`list failed: ${(e as Error).message}`));
    }
    process.exit(1);
  }
}

// ─── cv agent perms — view / edit an agent's capabilities ───────────────────

type Capability = "read" | "create" | "update_own" | "update_any" | "delete" | "move";
const CAPS: readonly Capability[] = ["read", "create", "update_own", "update_any", "delete", "move"];
const CAP_LABEL: Record<Capability, string> = {
  read: "read — view documents",
  create: "create — add new documents",
  update_own: "revise-own — edit documents it created",
  update_any: "revise-any — edit ANY document (incl. humans')",
  delete: "delete — soft-delete documents",
  move: "move — move / rename documents",
};
type CapMap = Record<Capability, boolean>;

interface PermsResp {
  actor_id: string;
  name: string;
  actor_type: string;
  pattern: string;
  capabilities: CapMap;
}

const CAP_ALIASES: Record<string, Capability> = {
  read: "read", r: "read",
  create: "create", c: "create",
  update_own: "update_own", "revise-own": "update_own", revise_own: "update_own", own: "update_own",
  update_any: "update_any", "revise-any": "update_any", revise_any: "update_any", any: "update_any", edit: "update_any",
  delete: "delete", del: "delete",
  move: "move", mv: "move",
};

function parseCapList(input: string | undefined): Capability[] {
  if (!input) return [];
  return input.split(",").map((s) => {
    const key = s.trim().toLowerCase();
    const cap = CAP_ALIASES[key];
    if (!cap) throw new Error(`unknown capability '${s.trim()}' (valid: ${CAPS.join(", ")})`);
    return cap;
  });
}

interface PermsOpts {
  allow?: string;
  deny?: string;
  scope?: string;
  json?: boolean;
}

function printPerms(p: PermsResp, json?: boolean): void {
  if (json) {
    process.stdout.write(JSON.stringify(p) + "\n");
    return;
  }
  console.log(chalk.bold(`\n${p.name} `) + chalk.gray(`(${p.actor_id} · ${p.actor_type})`));
  console.log(chalk.gray(`  scope: ${p.pattern}`));
  for (const c of CAPS) {
    const on = p.capabilities[c];
    console.log(`  ${on ? chalk.green("✓") : chalk.gray("·")} ${on ? CAP_LABEL[c] : chalk.gray(CAP_LABEL[c])}`);
  }
  console.log("");
}

export async function agentPermsCommand(actorId: string, opts: PermsOpts): Promise<void> {
  requireAuth();
  const path = `/agent-permissions/${encodeURIComponent(actorId)}`;

  let current: PermsResp;
  try {
    current = await callDaemon<PermsResp>(path);
  } catch (e: unknown) {
    if (e instanceof CvError) {
      console.error(chalk.red(`could not load permissions: ${e.code} (${e.status})`));
      if (e.status === 404) console.error(chalk.gray(`No agent '${actorId}' in this workspace. Try: cv agent list`));
    } else {
      console.error(chalk.red(`could not load permissions: ${(e as Error).message}`));
    }
    process.exit(1);
  }

  const json = opts.json || isJson();
  const caps: CapMap = { ...current.capabilities };
  const pattern = opts.scope ?? current.pattern;
  const hasFlags = Boolean(opts.allow || opts.deny);
  const interactive = !hasFlags && Boolean(process.stdin.isTTY) && !json;

  if (!hasFlags && !interactive) {
    // Read-only: no flags, no TTY → just report current state.
    printPerms(current, json);
    return;
  }

  if (interactive) {
    const chosen = await checkbox<Capability>({
      message: `Capabilities for ${current.name} (${current.actor_id})`,
      choices: CAPS.map((c) => ({ name: CAP_LABEL[c], value: c, checked: caps[c] })),
    });
    for (const c of CAPS) caps[c] = chosen.includes(c);
  } else {
    try {
      for (const c of parseCapList(opts.allow)) caps[c] = true;
      for (const c of parseCapList(opts.deny)) caps[c] = false;
    } catch (e) {
      console.error(chalk.red((e as Error).message));
      process.exit(1);
    }
  }

  try {
    const updated = await callDaemon<PermsResp>(path, {
      method: "PATCH",
      body: { capabilities: caps, pattern },
    });
    if (!json) console.log(chalk.green(`✓ Updated permissions for ${updated.actor_id}`));
    printPerms(updated, json);
  } catch (e: unknown) {
    if (e instanceof CvError) {
      console.error(chalk.red(`update failed: ${e.code} (${e.status})`));
      if (e.status === 403) console.error(chalk.gray("Only the workspace owner can edit agent permissions."));
    } else {
      console.error(chalk.red(`update failed: ${(e as Error).message}`));
    }
    process.exit(1);
  }
}

function shortAgo(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (isNaN(ms)) return iso;
  if (ms < 60_000) return "just now";
  if (ms < 3600_000) return `${Math.floor(ms / 60_000)}m ago`;
  if (ms < 86400_000) return `${Math.floor(ms / 3600_000)}h ago`;
  return `${Math.floor(ms / 86400_000)}d ago`;
}
