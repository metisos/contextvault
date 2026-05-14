// `cv agent register|list` — manage agent/operator API keys from the CLI.
//
// register: mints a new apiKey for the current workspace and saves the raw
//   token to ~/.contextvault/agents/<actor_id>.token (chmod 600). The agent
//   itself uses that file's contents as its bearer token.
// list: shows registered agents in the current workspace.

import chalk from "chalk";
import { existsSync, mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { call, CvError, requireAuth } from "../lib/client.js";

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
  if (!input) return [{ op: "read", pattern: `ctx://${orgId}/**` }];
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
  console.log(
    chalk.cyan(
      `  curl ${getApiBaseForExample()}/api/cv/catalog \\\n    -H "Authorization: Bearer $(cat ${outPath})"`,
    ),
  );
}

function getApiBaseForExample(): string {
  return process.env.CONTEXTVAULT_API_BASE || "http://localhost:3010";
}

export async function agentListCommand(): Promise<void> {
  const auth = requireAuth();
  try {
    const r = await call<ListResponse>(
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

function shortAgo(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (isNaN(ms)) return iso;
  if (ms < 60_000) return "just now";
  if (ms < 3600_000) return `${Math.floor(ms / 60_000)}m ago`;
  if (ms < 86400_000) return `${Math.floor(ms / 3600_000)}h ago`;
  return `${Math.floor(ms / 86400_000)}d ago`;
}
