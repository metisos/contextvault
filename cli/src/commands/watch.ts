// `cv watch <local-dir> --to <vault-path>` — mirror a local directory into
// the active workspace. Pushes new and changed files; ignores deletes by
// default (configurable later).
//
// State lives at ~/.contextvault/watch/<workspace>/<config-hash>.state — a
// JSON map of relpath → { mtime_ms, content_hash, uri }. We push only files
// whose mtime is newer than the recorded one. This keeps restarts cheap and
// lets us catch up after the CLI was killed.

import chalk from "chalk";
import chokidar from "chokidar";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative, resolve, dirname, sep } from "node:path";
import { call, CvError, requireAuth } from "../lib/client.js";

const STATE_DIR = join(homedir(), ".contextvault", "watch");
const CONCURRENCY = 4;

interface WatchOpts {
  to: string;
  once?: boolean;
  dryRun?: boolean;
  /** Set true to push every file even if mtime hasn't changed — useful for
   * recovery after the daemon's DB was reset. */
  force?: boolean;
}

interface FileState {
  mtime_ms: number;
  content_hash: string;
  uri: string;
}
type StateMap = Record<string, FileState>;

const TEXT_EXTS = new Set([
  "md", "txt", "json", "csv", "yaml", "yml", "html", "xml", "tsv",
  "py", "js", "ts", "tsx", "jsx", "css", "rs", "go", "java", "c",
  "h", "cpp", "hpp", "rb", "php", "sh", "toml", "ini", "conf", "sql",
]);
const SKIP_DIRS = new Set([
  "node_modules", ".git", ".next", ".rcom", "dist", "build", "__pycache__",
]);

function contentTypeFor(name: string): { contentType: string; isText: boolean } {
  const ext = (name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "").trim();
  const mimes: Record<string, string> = {
    md: "text/markdown",
    txt: "text/plain",
    json: "application/json",
    csv: "text/csv",
    yaml: "application/yaml",
    yml: "application/yaml",
    html: "text/html",
    xml: "application/xml",
    pdf: "application/pdf",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    vtt: "text/vtt",
  };
  const contentType = mimes[ext] || (TEXT_EXTS.has(ext) ? "text/plain" : "application/octet-stream");
  return { contentType, isText: TEXT_EXTS.has(ext) || contentType.startsWith("text/") };
}

function slugifySegment(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 80) || "file"
  );
}

function relpathToUri(orgId: string, vaultRoot: string, rel: string): string {
  // Split on either / or platform separator. Each segment gets slugified —
  // exception: the LAST segment keeps its extension so content_type detection
  // by filename works.
  const segs = rel.split(/[\\/]/).filter(Boolean);
  if (segs.length === 0) return `ctx://${orgId}/${vaultRoot}/file`;
  const last = segs[segs.length - 1];
  const ext = last.match(/\.[a-z0-9]+$/i)?.[0] ?? "";
  const tail = slugifySegment(last.replace(/\.[a-z0-9]+$/i, "")) + ext;
  const middle = segs.slice(0, -1).map(slugifySegment).filter(Boolean);
  const path = [vaultRoot, ...middle, tail].join("/");
  return `ctx://${orgId}/${path}`;
}

function configHash(args: { orgId: string; dir: string; vaultRoot: string }): string {
  return createHash("sha256")
    .update(`${args.orgId}|${args.dir}|${args.vaultRoot}`, "utf8")
    .digest("hex")
    .slice(0, 16);
}

function statePath(orgId: string, hash: string): string {
  return join(STATE_DIR, orgId, `${hash}.state.json`);
}

function loadState(orgId: string, hash: string): StateMap {
  const p = statePath(orgId, hash);
  if (!existsSync(p)) return {};
  try {
    return JSON.parse(readFileSync(p, "utf8")) as StateMap;
  } catch {
    return {};
  }
}

function saveState(orgId: string, hash: string, state: StateMap): void {
  const p = statePath(orgId, hash);
  if (!existsSync(dirname(p))) mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
  writeFileSync(p, JSON.stringify(state, null, 2), { encoding: "utf8", mode: 0o600 });
}

async function fileHash(absPath: string): Promise<{ hash: string; buf: Buffer }> {
  const buf = await readFile(absPath);
  const hash = createHash("sha256").update(buf).digest("hex");
  return { hash, buf };
}

interface PushItem {
  absPath: string;
  relPath: string;
  uri: string;
  contentType: string;
  isText: boolean;
}

async function pushOne(
  item: PushItem,
  state: StateMap,
  opts: { dryRun?: boolean; force?: boolean },
): Promise<{ status: "pushed" | "skipped" | "failed"; reason?: string }> {
  try {
    const s = await stat(item.absPath);
    const prior = state[item.relPath];
    if (!opts.force && prior && Math.abs(s.mtimeMs - prior.mtime_ms) < 1) {
      return { status: "skipped", reason: "unchanged" };
    }
    const { hash, buf } = await fileHash(item.absPath);
    if (!opts.force && prior && prior.content_hash === hash) {
      // mtime moved but content didn't — record the new mtime and skip.
      state[item.relPath] = { mtime_ms: s.mtimeMs, content_hash: hash, uri: item.uri };
      return { status: "skipped", reason: "same content" };
    }

    if (opts.dryRun) {
      return { status: "pushed", reason: "(dry-run)" };
    }

    const body: Record<string, unknown> = {
      uri: item.uri,
      name: item.relPath.split(/[\\/]/).pop()!,
      content_type: item.contentType,
      summary: `cv watch · ${new Date().toISOString()}`,
    };
    if (item.isText) {
      body.content = buf.toString("utf8");
    } else {
      body.content_b64 = buf.toString("base64");
    }

    // Try create first; if 409 (already exists), PUT a new version.
    try {
      await call("/api/cv/artifacts/", { method: "POST", body });
    } catch (e: unknown) {
      if (e instanceof CvError && e.status === 409) {
        await call(`/api/cv/artifacts/${encodeURIComponent(item.uri)}`, {
          method: "PUT",
          body,
        });
      } else {
        throw e;
      }
    }

    state[item.relPath] = { mtime_ms: s.mtimeMs, content_hash: hash, uri: item.uri };
    return { status: "pushed" };
  } catch (e: unknown) {
    return {
      status: "failed",
      reason: e instanceof CvError ? `${e.code} (${e.status})` : (e as Error).message,
    };
  }
}

async function processQueue(
  queue: PushItem[],
  state: StateMap,
  opts: { dryRun?: boolean; force?: boolean },
): Promise<{ pushed: number; skipped: number; failed: number }> {
  const totals = { pushed: 0, skipped: 0, failed: 0 };
  const idxRef = { i: 0 };
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (idxRef.i < queue.length) {
        const i = idxRef.i++;
        const item = queue[i];
        const r = await pushOne(item, state, opts);
        if (r.status === "pushed") {
          totals.pushed++;
          console.log(
            chalk.green("✓ ") +
              chalk.bold(item.relPath) +
              chalk.gray(`  →  ${item.uri}`) +
              (r.reason ? chalk.gray(`  ${r.reason}`) : ""),
          );
        } else if (r.status === "skipped") {
          totals.skipped++;
        } else {
          totals.failed++;
          console.log(chalk.red("✗ ") + chalk.bold(item.relPath) + chalk.red(`  ${r.reason}`));
        }
      }
    }),
  );
  return totals;
}

export async function watchCommand(rawDir: string, opts: WatchOpts): Promise<void> {
  const auth = requireAuth();
  const absDir = resolve(process.cwd(), rawDir);
  if (!existsSync(absDir)) {
    console.error(chalk.red(`directory not found: ${absDir}`));
    process.exit(1);
  }

  const vaultRoot = opts.to
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .map(slugifySegment)
    .filter(Boolean)
    .join("/");
  if (!vaultRoot || !vaultRoot.includes("/")) {
    console.error(
      chalk.red(
        "--to must include at least a department + folder, e.g. 'engineering/local'",
      ),
    );
    process.exit(1);
  }

  const hash = configHash({ orgId: auth.orgId, dir: absDir, vaultRoot });
  const state = loadState(auth.orgId, hash);

  const banner = opts.once ? "one-shot sync" : "watching for changes";
  console.log(
    chalk.gray(`cv watch · ${banner}\n`) +
      chalk.gray(`  local:  ${absDir}\n`) +
      chalk.gray(`  vault:  ctx://${auth.orgId}/${vaultRoot}/...\n`) +
      chalk.gray(`  state:  ${statePath(auth.orgId, hash)}\n`) +
      (opts.dryRun ? chalk.yellow("  (dry-run — no actual pushes)\n") : "") +
      (opts.force ? chalk.yellow("  (force — push every file)\n") : ""),
  );

  // Initial scan: walk the dir, queue everything.
  const initial: PushItem[] = await walkDir(absDir, vaultRoot, auth.orgId);
  console.log(chalk.gray(`Found ${initial.length} file${initial.length === 1 ? "" : "s"}.`));
  if (initial.length > 0) {
    const totals = await processQueue(initial, state, opts);
    if (!opts.dryRun) saveState(auth.orgId, hash, state);
    console.log(
      chalk.gray(
        `\nInitial sync: ${totals.pushed} pushed, ${totals.skipped} unchanged, ${totals.failed} failed.`,
      ),
    );
  }

  if (opts.once) {
    process.exit(0);
  }

  // Live watch
  const watcher = chokidar.watch(absDir, {
    ignoreInitial: true,
    persistent: true,
    ignored: (path: string) => {
      const parts = path.split(sep);
      return parts.some((p) => SKIP_DIRS.has(p) || p.startsWith("."));
    },
  });
  let dirty = false;

  watcher.on("add", (path) => queue(path, "added"));
  watcher.on("change", (path) => queue(path, "changed"));
  watcher.on("error", (err) => console.error(chalk.red(`watcher error: ${err}`)));

  async function queue(path: string, _event: string): Promise<void> {
    const rel = relative(absDir, path);
    if (rel.startsWith("..")) return;
    if (rel.split(sep).some((p) => SKIP_DIRS.has(p) || p.startsWith("."))) return;
    const item: PushItem = {
      absPath: path,
      relPath: rel.split(sep).join("/"),
      uri: relpathToUri(auth.orgId, vaultRoot, rel),
      ...contentTypeFor(path),
    };
    const r = await pushOne(item, state, opts);
    if (r.status === "pushed") {
      console.log(
        chalk.green("✓ ") + chalk.bold(item.relPath) + chalk.gray(`  →  ${item.uri}`),
      );
      dirty = true;
    } else if (r.status === "failed") {
      console.log(chalk.red("✗ ") + chalk.bold(item.relPath) + chalk.red(`  ${r.reason}`));
    }
  }

  // Persist state periodically rather than on every push (chatty fs).
  const flushTimer = setInterval(() => {
    if (dirty && !opts.dryRun) {
      saveState(auth.orgId, hash, state);
      dirty = false;
    }
  }, 5000);

  // Graceful exit: flush state on Ctrl-C.
  const onExit = () => {
    clearInterval(flushTimer);
    if (dirty && !opts.dryRun) saveState(auth.orgId, hash, state);
    watcher.close().catch(() => undefined);
    console.log(chalk.gray("\nbye"));
    process.exit(0);
  };
  process.on("SIGINT", onExit);
  process.on("SIGTERM", onExit);

  console.log(chalk.gray("Watching. Press Ctrl-C to stop.\n"));
}

async function walkDir(
  rootAbs: string,
  vaultRoot: string,
  orgId: string,
): Promise<PushItem[]> {
  const out: PushItem[] = [];
  const stack: string[] = [rootAbs];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = await import("node:fs/promises").then((m) => m.readdir(dir, { withFileTypes: true }));
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".")) continue;
      if (SKIP_DIRS.has(ent.name)) continue;
      const abs = join(dir, ent.name);
      if (ent.isDirectory()) {
        stack.push(abs);
      } else if (ent.isFile()) {
        const rel = relative(rootAbs, abs).split(sep).join("/");
        out.push({
          absPath: abs,
          relPath: rel,
          uri: relpathToUri(orgId, vaultRoot, rel),
          ...contentTypeFor(ent.name),
        });
      }
    }
  }
  return out;
}
