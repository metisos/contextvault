// Local-vault daemon lifecycle — start/stop/status a loopback daemon for
// `cv init`. The daemon runs detached (survives the CLI exiting) with state in
// ~/.contextvault/local/: a pid file, a meta JSON, and a rolling log.
//
// Local mode = STORAGE_PROVIDER=sqlite + AUTH_PROVIDER=local + ORG_PROVIDER=local,
// bound to 127.0.0.1 (the daemon enforces loopback binding in local mode).

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { resolveDaemonBin } from "../commands/daemon.js";

const LOCAL_DIR = join(homedir(), ".contextvault", "local");
const PID_FILE = join(LOCAL_DIR, "daemon.pid");
const META_FILE = join(LOCAL_DIR, "daemon.json");
const LOG_FILE = join(LOCAL_DIR, "daemon.log");

export interface LocalDaemonMeta {
  pid: number;
  port: number;
  data_dir: string;
  workspace_id: string;
  daemon_base: string;
  started_at: string;
}

function ensureDir(): void {
  if (!existsSync(LOCAL_DIR)) mkdirSync(LOCAL_DIR, { recursive: true, mode: 0o700 });
}

export function getLocalLogPath(): string {
  return LOG_FILE;
}

export function readLocalMeta(): LocalDaemonMeta | null {
  if (!existsSync(META_FILE)) return null;
  try {
    return JSON.parse(readFileSync(META_FILE, "utf8")) as LocalDaemonMeta;
  } catch {
    return null;
  }
}

/** True if a process with this pid is alive (signal 0 probe). */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM"; // alive but not ours
  }
}

export async function healthOk(base: string, timeoutMs = 1500): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    const r = await fetch(`${base.replace(/\/+$/, "")}/health`, { signal: ctrl.signal });
    clearTimeout(t);
    if (!r.ok) return false;
    const body = (await r.json()) as { ok?: boolean };
    return body.ok === true;
  } catch {
    return false;
  }
}

export interface StartArgs {
  dataDir: string;
  port: number;
  workspaceId: string;
  daemonBin?: string;
}

/** Poll until the daemon answers /health (or time out). */
export async function waitForHealth(base: string, totalMs = 15000): Promise<boolean> {
  const deadline = Date.now() + totalMs;
  while (Date.now() < deadline) {
    if (await healthOk(base, 1000)) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

/** Start the local daemon detached. Returns the meta record. Throws on failure
 *  to resolve the daemon binary. */
export function startLocalDaemon(args: StartArgs): LocalDaemonMeta {
  ensureDir();
  const bin = resolveDaemonBin(args.daemonBin);
  if (!bin) {
    throw new Error(
      "Couldn't find the daemon binary. Install @metisos/contextvault-daemon, build proto/ (npm run build), or pass --daemon-bin.",
    );
  }
  const daemonBase = `http://127.0.0.1:${args.port}`;
  const out = openSync(LOG_FILE, "a");
  const err = openSync(LOG_FILE, "a");
  const child = spawn(process.execPath, [bin], {
    detached: true,
    stdio: ["ignore", out, err],
    env: {
      ...process.env,
      STORAGE_PROVIDER: "sqlite",
      AUTH_PROVIDER: "local",
      ORG_PROVIDER: "local",
      RCOM_ROOT: args.dataDir,
      RCOM_LOCAL_WS: args.workspaceId,
      PORT: String(args.port),
    },
  });
  child.unref();
  const meta: LocalDaemonMeta = {
    pid: child.pid ?? -1,
    port: args.port,
    data_dir: args.dataDir,
    workspace_id: args.workspaceId,
    daemon_base: daemonBase,
    started_at: new Date().toISOString(),
  };
  writeFileSync(PID_FILE, String(meta.pid), { encoding: "utf8", mode: 0o600 });
  writeFileSync(META_FILE, JSON.stringify(meta, null, 2), { encoding: "utf8", mode: 0o600 });
  return meta;
}

export interface LocalStatus {
  running: boolean;
  meta: LocalDaemonMeta | null;
  healthy: boolean;
}

export async function localDaemonStatus(): Promise<LocalStatus> {
  const meta = readLocalMeta();
  if (!meta) return { running: false, meta: null, healthy: false };
  const running = meta.pid > 0 && pidAlive(meta.pid);
  const healthy = running ? await healthOk(meta.daemon_base) : false;
  return { running, meta, healthy };
}

export function stopLocalDaemon(): { stopped: boolean; pid: number | null } {
  const meta = readLocalMeta();
  if (!meta || meta.pid <= 0) return { stopped: false, pid: null };
  try {
    process.kill(meta.pid, "SIGTERM");
  } catch {
    /* already gone */
  }
  try { rmSync(PID_FILE, { force: true }); } catch { /* ignore */ }
  return { stopped: true, pid: meta.pid };
}
