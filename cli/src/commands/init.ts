// `cv init [path]` — create a local-only vault on this machine. No cloud, no
// login. Scaffolds a data directory, records a "local" profile, and starts a
// loopback daemon (STORAGE_PROVIDER=sqlite + AUTH_PROVIDER=local +
// ORG_PROVIDER=local). Local agents authenticate with `cv agent register`.
//
// See docs/PLAN_unified_cli_local_vault_agent_perms.md §Phase 2.

import chalk from "chalk";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { addLocalProfile } from "../lib/config.js";
import { resolveDaemonBin } from "./daemon.js";
import {
  localDaemonStatus,
  startLocalDaemon,
  waitForHealth,
} from "../lib/localdaemon.js";
import { emitJson, info, isJson } from "../lib/output.js";

interface InitOpts {
  port?: string;
  workspace?: string;
  name?: string;
  /** --no-start → scaffold + record profile only, don't launch the daemon. */
  start?: boolean;
  /** Run the daemon attached to this terminal instead of detached. */
  foreground?: boolean;
}

export async function initCommand(pathArg: string | undefined, opts: InitOpts): Promise<void> {
  const dataDir = resolve(pathArg ?? join(homedir(), ".contextvault", "vault"));
  const port = Number(opts.port ?? 7777);
  const wsId = (opts.workspace ?? "local").trim() || "local";
  const name = opts.name ?? "Local Vault";
  const daemonBase = `http://127.0.0.1:${port}`;

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    fail("bad_port", `invalid --port ${opts.port}`);
    return;
  }

  if (!existsSync(dataDir)) {
    mkdirSync(dataDir, { recursive: true });
  }

  // Record the local profile and make it active. `cv ls`, `cv push`, etc. now
  // target this vault until the user switches with `cv use`.
  addLocalProfile({ orgId: wsId, orgName: name, daemonBase, dataDir });

  if (opts.start === false) {
    if (isJson()) {
      emitJson({ ok: true, workspace_id: wsId, data_dir: dataDir, daemon_base: daemonBase, started: false });
    } else {
      info(chalk.green(`✓ Local vault scaffolded at ${dataDir}`));
      info(chalk.gray(`  Profile '${wsId}' recorded and set active.`));
      info("");
      info(chalk.bold("Start it when ready:"));
      info(chalk.cyan(`  cv init ${pathArg ?? ""}`.trimEnd()) + chalk.gray("   (re-run to launch)"));
    }
    return;
  }

  // Reuse an already-running healthy local daemon on the same port.
  const status = await localDaemonStatus();
  if (status.running && status.healthy && status.meta?.port === port) {
    if (isJson()) {
      emitJson({ ok: true, workspace_id: wsId, data_dir: dataDir, daemon_base: daemonBase, started: false, reused: true, pid: status.meta.pid });
    } else {
      info(chalk.green(`✓ Local vault is already running`) + chalk.gray(` (pid ${status.meta.pid}, ${daemonBase})`));
      printNextSteps(wsId);
    }
    return;
  }

  if (opts.foreground) {
    runForeground(dataDir, port, wsId);
    return; // never returns until the daemon exits
  }

  let meta;
  try {
    meta = startLocalDaemon({ dataDir, port, workspaceId: wsId });
  } catch (e) {
    fail("daemon_not_found", (e as Error).message);
    return;
  }

  const ready = await waitForHealth(daemonBase);
  if (!ready) {
    fail("daemon_unhealthy", `daemon did not become healthy at ${daemonBase} — check ~/.contextvault/local/daemon.log`);
    return;
  }

  if (isJson()) {
    emitJson({ ok: true, workspace_id: wsId, data_dir: dataDir, daemon_base: daemonBase, started: true, pid: meta.pid });
    return;
  }
  info(chalk.green(`✓ Local vault ready`) + chalk.gray(`  (pid ${meta.pid})`));
  info(chalk.gray(`  data dir:  ${dataDir}`));
  info(chalk.gray(`  daemon:    ${daemonBase}  (loopback-only)`));
  info(chalk.gray(`  workspace: ${wsId}`));
  printNextSteps(wsId);
}

function printNextSteps(wsId: string): void {
  info("");
  info(chalk.bold("Next:"));
  info(chalk.cyan("  cv ls") + chalk.gray("                       browse the vault"));
  info(chalk.cyan("  cv push ./file.md notes") + chalk.gray("     add a document"));
  info(chalk.cyan("  cv agent register \"My Bot\"") + chalk.gray("  mint a local agent key"));
  info(chalk.cyan("  cv local stop") + chalk.gray("               stop the daemon"));
  void wsId;
}

function runForeground(dataDir: string, port: number, wsId: string): void {
  const bin = resolveDaemonBin();
  if (!bin) {
    fail("daemon_not_found", "Couldn't find the daemon binary. Build proto/ or install @metisos/contextvault-daemon.");
    return;
  }
  info(chalk.gray(`Local vault running in foreground at http://127.0.0.1:${port} — Ctrl-C to stop.\n`));
  const child = spawn(process.execPath, [bin], {
    stdio: ["inherit", "inherit", "inherit"],
    env: {
      ...process.env,
      STORAGE_PROVIDER: "sqlite",
      AUTH_PROVIDER: "local",
      ORG_PROVIDER: "local",
      RCOM_ROOT: dataDir,
      RCOM_LOCAL_WS: wsId,
      PORT: String(port),
    },
  });
  child.on("exit", (code) => process.exit(code ?? 0));
  process.on("SIGINT", () => child.kill("SIGTERM"));
  process.on("SIGTERM", () => child.kill("SIGTERM"));
}

function fail(code: string, message: string): void {
  if (isJson()) {
    process.stderr.write(JSON.stringify({ ok: false, error: code, message }) + "\n");
  } else {
    process.stderr.write(chalk.red(message) + "\n");
  }
  process.exit(1);
}
