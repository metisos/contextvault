// `cv local status|stop|logs` — manage the background local-vault daemon
// started by `cv init`. Complements the local profile so the user can see and
// control the loopback daemon without hunting for a pid.

import chalk from "chalk";
import { readFileSync, existsSync } from "node:fs";
import { localDaemonStatus, stopLocalDaemon, getLocalLogPath } from "../lib/localdaemon.js";
import { emitJson, info, isJson } from "../lib/output.js";

export async function localStatusCommand(): Promise<void> {
  const s = await localDaemonStatus();
  if (isJson()) {
    emitJson({
      ok: true,
      running: s.running,
      healthy: s.healthy,
      ...(s.meta ?? {}),
    });
    return;
  }
  if (!s.meta) {
    info(chalk.gray("No local vault recorded. Run `cv init` to create one."));
    return;
  }
  const state = s.running && s.healthy
    ? chalk.green("running")
    : s.running
    ? chalk.yellow("running (not responding)")
    : chalk.red("stopped");
  info(chalk.bold("Local vault") + "  " + state);
  info(chalk.gray(`  pid:        ${s.meta.pid}`));
  info(chalk.gray(`  daemon:     ${s.meta.daemon_base}`));
  info(chalk.gray(`  workspace:  ${s.meta.workspace_id}`));
  info(chalk.gray(`  data dir:   ${s.meta.data_dir}`));
  info(chalk.gray(`  started:    ${s.meta.started_at}`));
}

export async function localStopCommand(): Promise<void> {
  const r = stopLocalDaemon();
  if (isJson()) {
    emitJson({ ok: r.stopped, stopped: r.stopped, pid: r.pid });
    return;
  }
  if (!r.stopped) {
    info(chalk.gray("No local vault daemon to stop."));
    return;
  }
  info(chalk.green(`✓ Stopped local vault daemon (pid ${r.pid}).`));
}

export function localLogsCommand(opts: { lines?: string }): void {
  const path = getLocalLogPath();
  if (!existsSync(path)) {
    info(chalk.gray("No local daemon log yet."));
    return;
  }
  const n = Math.max(1, Number(opts.lines ?? 40));
  const all = readFileSync(path, "utf8").split("\n");
  const tail = all.slice(-n - 1).join("\n");
  if (isJson()) {
    emitJson({ ok: true, log_path: path, lines: tail.split("\n") });
    return;
  }
  info(chalk.gray(`# ${path}`));
  process.stdout.write(tail.endsWith("\n") ? tail : tail + "\n");
}
