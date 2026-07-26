// `cv push-folder <dir> --to <vault-path>` — recursive one-shot push.
//
// Walks the directory, uploads every file. Skips files that already exist
// at the target URI by default; --force pushes a new version anyway. No
// state file is maintained — for ongoing sync use `cv watch`.

import chalk from "chalk";
import { existsSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { call, CvError, requireAuth } from "../lib/client.js";

const CONCURRENCY = 4;
const SKIP_DIRS = new Set([
  "node_modules", ".git", ".next", ".rcom", "dist", "build", "__pycache__",
]);
const TEXT_EXTS = new Set([
  "md", "txt", "json", "csv", "yaml", "yml", "html", "xml", "tsv",
  "py", "js", "ts", "tsx", "jsx", "css", "rs", "go", "java", "c",
  "h", "cpp", "hpp", "rb", "php", "sh", "toml", "ini", "conf", "sql",
]);

interface Opts {
  to: string;
  force?: boolean;
}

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
    s.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "file"
  );
}

function relpathToUri(orgId: string, vaultRoot: string, rel: string): string {
  const segs = rel.split(/[\\/]/).filter(Boolean);
  if (segs.length === 0) return `ctx://${orgId}/${vaultRoot}/file`;
  const last = segs[segs.length - 1];
  const ext = last.match(/\.[a-z0-9]+$/i)?.[0] ?? "";
  const tail = slugifySegment(last.replace(/\.[a-z0-9]+$/i, "")) + ext;
  const middle = segs.slice(0, -1).map(slugifySegment).filter(Boolean);
  const path = [vaultRoot, ...middle, tail].join("/");
  return `ctx://${orgId}/${path}`;
}

interface PushItem {
  absPath: string;
  relPath: string;
  uri: string;
  contentType: string;
  isText: boolean;
}

async function walkDir(rootAbs: string, vaultRoot: string, orgId: string): Promise<PushItem[]> {
  const out: PushItem[] = [];
  const stack = [rootAbs];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".")) continue;
      if (SKIP_DIRS.has(ent.name)) continue;
      const abs = join(dir, ent.name);
      if (ent.isDirectory()) stack.push(abs);
      else if (ent.isFile()) {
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

async function pushOne(item: PushItem, force: boolean): Promise<"pushed" | "skipped" | "failed"> {
  try {
    const buf = await readFile(item.absPath);
    const body: Record<string, unknown> = {
      uri: item.uri,
      name: item.relPath.split(/[\\/]/).pop()!,
      content_type: item.contentType,
      summary: `cv push-folder · ${new Date().toISOString()}`,
    };
    if (item.isText) body.content = buf.toString("utf8");
    else body.content_b64 = buf.toString("base64");

    try {
      await call("/api/cv/artifacts/", { method: "POST", body });
      return "pushed";
    } catch (e: unknown) {
      if (e instanceof CvError && e.status === 409) {
        if (!force) return "skipped";
        await call(`/api/cv/artifacts?uri=${encodeURIComponent(item.uri)}`, {
          method: "PUT",
          body,
        });
        return "pushed";
      }
      throw e;
    }
  } catch (e: unknown) {
    const msg = e instanceof CvError ? `${e.code} (${e.status})` : (e as Error).message;
    console.log(chalk.red("✗ ") + chalk.bold(item.relPath) + chalk.red(`  ${msg}`));
    return "failed";
  }
}

export async function pushFolderCommand(rawDir: string, opts: Opts): Promise<void> {
  const auth = requireAuth();
  const absDir = resolve(process.cwd(), rawDir);
  if (!existsSync(absDir)) {
    console.error(chalk.red(`directory not found: ${absDir}`));
    process.exit(1);
  }
  const st = await stat(absDir).catch(() => null);
  if (!st?.isDirectory()) {
    console.error(chalk.red(`not a directory: ${absDir}`));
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
      chalk.red("--to must include at least dept + folder, e.g. 'engineering/q2-imports'"),
    );
    process.exit(1);
  }

  const queue = await walkDir(absDir, vaultRoot, auth.orgId);
  console.log(
    chalk.gray(`cv push-folder · ${queue.length} file${queue.length === 1 ? "" : "s"}\n`) +
      chalk.gray(`  local: ${absDir}\n`) +
      chalk.gray(`  vault: ctx://${auth.orgId}/${vaultRoot}/...\n`),
  );

  const totals = { pushed: 0, skipped: 0, failed: 0 };
  const idx = { i: 0 };
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (idx.i < queue.length) {
        const i = idx.i++;
        const r = await pushOne(queue[i], !!opts.force);
        totals[r]++;
        if (r === "pushed") {
          console.log(
            chalk.green("✓ ") + chalk.bold(queue[i].relPath) + chalk.gray(`  →  ${queue[i].uri}`),
          );
        } else if (r === "skipped") {
          console.log(chalk.gray("· skip  " + queue[i].relPath + "  (already exists; --force to overwrite)"));
        }
      }
    }),
  );

  console.log(
    chalk.gray(
      `\nDone: ${totals.pushed} pushed, ${totals.skipped} skipped, ${totals.failed} failed.`,
    ),
  );
  if (totals.failed > 0) process.exit(1);
}
