// `cv daemon start` — runs the full Context Vault stack locally for self-host.
//
// Spawns two long-running processes:
//   1. The daemon (proto/dist/index.js) on PORT 7777 — owns SQLite + blobs
//   2. The Next.js standalone server on PORT 3010 — UI + Next API routes
//
// Both inherit stdio so logs interleave on the terminal. Ctrl-C cleanly
// shuts both down. Honors --port, --data-dir, --web-port flags so users
// can run alongside other services.
//
// Resolution of the daemon + web bundle:
//   1. If `--daemon-bin` / `--web-bundle` are supplied, use those.
//   2. Else look for the published companion packages:
//        contextvault-daemon's installed `bin`
//        contextvault-web (the standalone Next bundle)
//   3. Else fall back to the in-repo paths (proto/dist + proto/web/.next/standalone).
//      This is the dev-mode path — useful when you've cloned the source.

import chalk from "chalk";
import { spawn, ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

interface DaemonStartOpts {
  port?: string;
  webPort?: string;
  dataDir?: string;
  daemonBin?: string;
  webBundle?: string;
}

// Recover the path the CLI was launched from so we can resolve relative
// proto/ siblings in dev mode. `import.meta.url` works under ESM (tsup banner
// preserves it via the shim).
function thisDir(): string {
  try {
    return dirname(fileURLToPath(import.meta.url));
  } catch {
    return process.cwd();
  }
}

function tryPaths(...candidates: string[]): string | null {
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

export function resolveDaemonBin(override?: string): string | null {
  // 1. explicit --daemon-bin flag
  if (override) return existsSync(resolve(override)) ? resolve(override) : null;
  // 2. CONTEXTVAULT_DAEMON_BIN env override
  const envBin = process.env.CONTEXTVAULT_DAEMON_BIN;
  if (envBin && existsSync(resolve(envBin))) return resolve(envBin);
  // 3. the installed contextvault-daemon package (the normal case).
  //    Resolve the bare specifier — the daemon's exports map routes "." to
  //    dist/index.js, which IS the bin. Resolving "contextvault-daemon/
  //    package.json" fails here: the "./*" export wildcard rewrites it to
  //    dist/package.json.js (broke every fresh install of 0.5.0).
  try {
    const req = createRequire(import.meta.url);
    const bin = req.resolve("contextvault-daemon");
    if (existsSync(bin)) return bin;
  } catch {
    /* not installed — fall through to the dev path */
  }
  // 4. in-repo dev fallback (running from a source checkout)
  const here = thisDir();
  return tryPaths(
    resolve(here, "..", "..", "proto", "dist", "index.js"),
    resolve(here, "..", "..", "..", "proto", "dist", "index.js"),
    resolve(process.cwd(), "proto", "dist", "index.js"),
  );
}

function resolveWebBundle(override?: string): string | null {
  if (override) return existsSync(resolve(override, "server.js")) ? resolve(override) : null;
  try {
    const req = createRequire(import.meta.url);
    const pkgJson = req.resolve("contextvault-web/package.json");
    const bundle = join(dirname(pkgJson), ".next", "standalone");
    if (existsSync(join(bundle, "server.js"))) return bundle;
  } catch {
    /* not installed */
  }
  const here = thisDir();
  return tryPaths(
    resolve(here, "..", "..", "proto", "web", ".next", "standalone", "server.js"),
    resolve(here, "..", "..", "..", "proto", "web", ".next", "standalone", "server.js"),
    resolve(process.cwd(), "proto", "web", ".next", "standalone", "server.js"),
  )?.replace(/\/server\.js$/, "") ?? null;
}

export async function daemonStartCommand(opts: DaemonStartOpts): Promise<void> {
  const daemonPort = opts.port ?? "7777";
  const webPort = opts.webPort ?? "3010";
  const dataDir = opts.dataDir ?? resolve(process.cwd(), ".rcom");

  const daemonBin = resolveDaemonBin(opts.daemonBin);
  const webBundle = resolveWebBundle(opts.webBundle);

  if (!daemonBin) {
    console.error(
      chalk.red(
        "Couldn't find the daemon binary. Install contextvault-daemon, or pass --daemon-bin /path/to/dist/index.js",
      ),
    );
    process.exit(1);
  }
  if (!webBundle) {
    console.error(
      chalk.red(
        "Couldn't find the web standalone bundle. Build it with `npm run build` in proto/web, or pass --web-bundle /path/to/.next/standalone",
      ),
    );
    process.exit(1);
  }

  console.log(chalk.gray("Context Vault — self-host\n"));
  console.log(chalk.gray("  daemon:    ") + daemonBin);
  console.log(chalk.gray("  web:       ") + webBundle);
  console.log(chalk.gray("  data dir:  ") + dataDir);
  console.log(chalk.gray("  daemon @:  ") + `http://localhost:${daemonPort}`);
  console.log(chalk.gray("  web @:     ") + chalk.bold(`http://localhost:${webPort}`));
  console.log("");

  // Shared env for both. Inherit the parent process's env so the user's
  // Firebase/Anthropic/Arcade/Resend creds flow through.
  const sharedEnv: NodeJS.ProcessEnv = {
    ...process.env,
    RCOM_ROOT: dataDir,
  };

  const daemonProc = spawn(process.execPath, [daemonBin], {
    env: { ...sharedEnv, PORT: daemonPort },
    stdio: ["inherit", "inherit", "inherit"],
  });
  daemonProc.on("error", (err) => {
    console.error(chalk.red(`daemon failed to spawn: ${err.message}`));
    process.exit(1);
  });

  const webProc = spawn(process.execPath, [join(webBundle, "server.js")], {
    cwd: webBundle,
    env: {
      ...sharedEnv,
      PORT: webPort,
      HOSTNAME: "0.0.0.0",
      DAEMON_URL: `http://localhost:${daemonPort}`,
      NEXT_PUBLIC_BASE_URL: `http://localhost:${webPort}`,
    },
    stdio: ["inherit", "inherit", "inherit"],
  });
  webProc.on("error", (err) => {
    console.error(chalk.red(`web failed to spawn: ${err.message}`));
    daemonProc.kill("SIGTERM");
    process.exit(1);
  });

  // Track which side died first so we can shut the survivor down cleanly.
  let shuttingDown = false;
  const shutdown = (sig: NodeJS.Signals | "child_exit", code?: number) => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (sig === "child_exit") {
      console.log(chalk.yellow(`\nOne process exited (code ${code}). Stopping the other…`));
    } else {
      console.log(chalk.gray(`\nReceived ${sig}. Stopping…`));
    }
    daemonProc.kill("SIGTERM");
    webProc.kill("SIGTERM");
    // Hard-kill if either doesn't exit in 5s.
    setTimeout(() => {
      daemonProc.kill("SIGKILL");
      webProc.kill("SIGKILL");
      process.exit(sig === "child_exit" ? code ?? 1 : 0);
    }, 5_000).unref();
  };

  daemonProc.on("exit", (code) => shutdown("child_exit", code ?? 1));
  webProc.on("exit", (code) => shutdown("child_exit", code ?? 1));
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  // Don't exit until both children are gone. The shutdown handler covers it.
}
