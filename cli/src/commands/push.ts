// `cv push <file> [dest]` — upload a single local file as an artifact.
//
// dest forms:
//   - "engineering/architecture/auth.md"       → exact target slug
//   - "engineering/architecture/"              → keep file's basename as slug
//   - "engineering" or omitted                 → file goes at dept/<basename>
//
// The active workspace orgId is prefixed automatically; you don't have to
// type `ctx://<orgId>/` (though you can).

import chalk from "chalk";
import { readFile, stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import { call, CvError, requireAuth } from "../lib/client.js";

interface PushOpts {
  summary?: string;
  /** Allow overwriting an existing artifact with a new version (default: no). */
  force?: boolean;
  /** USC provenance: source_type for the captured artifact. Override the
   *  daemon's default ("manual_upload") when you're importing from a known
   *  source — e.g. `--usc-source slack_decision` keeps that semantics intact.
   *  Conventions are listed in SPEC §9.2 of the contextvault docs. */
  uscSource?: string;
  /** USC provenance: stable external URL pointing back to the original source.
   *  Pair with --usc-source when you have a permalink to preserve. */
  uscSourceUri?: string;
}

// POST returns {artifact, version, ...}; PUT returns {uri, version, ...} with
// no artifact object. version.content_bytes is the byte count in both.
interface CreateResponse {
  artifact?: { uri: string; head_version: number };
  version: { version: number; content_bytes: number };
}

const TEXT_EXTS = new Set([
  "md", "txt", "json", "csv", "yaml", "yml", "html", "xml",
  "log", "tsv", "vtt", "py", "js", "ts", "tsx", "jsx", "css",
  "rs", "go", "java", "c", "h", "cpp", "hpp", "rb", "php", "sh",
  "toml", "ini", "conf", "sql",
]);

function contentTypeFor(name: string): { type: string; isText: boolean } {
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
  const type = mimes[ext] || (TEXT_EXTS.has(ext) ? "text/plain" : "application/octet-stream");
  return { type, isText: TEXT_EXTS.has(ext) || type.startsWith("text/") };
}

function slugify(name: string): string {
  // Drop extension, lower-case, hyphenate non-alphanumeric. Falls back to
  // "file" if everything sanitizes away.
  return (
    name
      .toLowerCase()
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 80) || "file"
  );
}

function buildUri(orgId: string, destInput: string | undefined, sourceName: string): {
  uri: string;
  displayName: string;
} {
  const fileSlug = slugify(sourceName) + (extname(sourceName) || "");
  const fallback = `engineering/${fileSlug}`;

  let target = (destInput || fallback).trim();
  if (target.startsWith("ctx://")) {
    return { uri: target, displayName: sourceName };
  }
  // Strip leading slash; expand trailing-slash → append basename.
  target = target.replace(/^\/+/, "");
  if (target.endsWith("/")) {
    target = target + fileSlug;
  } else if (!target.includes("/")) {
    // Single segment → treat as dept; append basename.
    target = `${target}/${fileSlug}`;
  }
  return { uri: `ctx://${orgId}/${target}`, displayName: sourceName };
}

export async function pushCommand(
  filePath: string,
  destInput: string | undefined,
  opts: PushOpts,
): Promise<void> {
  const auth = requireAuth();
  let buf: Buffer;
  let s;
  try {
    s = await stat(filePath);
    if (!s.isFile()) throw new Error("not a regular file");
    buf = await readFile(filePath);
  } catch (e: unknown) {
    console.error(chalk.red(`cannot read ${filePath}: ${(e as Error).message}`));
    process.exit(1);
  }

  const name = basename(filePath);
  const { uri } = buildUri(auth.orgId, destInput, name);
  const { type, isText } = contentTypeFor(name);

  const body: Record<string, unknown> = {
    uri,
    name,
    content_type: type,
    summary: opts.summary,
  };
  if (isText) {
    body.content = buf.toString("utf8");
  } else {
    body.content_b64 = buf.toString("base64");
  }

  // USC provenance override (Phase 1+, SPEC §9). When the caller specifies a
  // source, we synthesize a full UscPrimitiveBlock so the daemon stamps
  // accurate provenance instead of the default "manual_upload".
  if (opts.uscSource) {
    const now = new Date().toISOString();
    body.usc = {
      spatial: null,
      temporal: { t: now, σt: 1 },
      provenance: {
        source_type: opts.uscSource,
        source_uri: opts.uscSourceUri ?? uri,
        fidelity: "high",
        captured_at: now,
        captured_by: "cli-user",
      },
      tier: "cognitive",
    };
  }

  try {
    const r = await call<CreateResponse>("/api/cv/artifacts/", {
      method: "POST",
      body,
    });
    console.log(
      chalk.green("✓") +
        ` ${chalk.bold(uri)} ` +
        chalk.gray(`v${r.version.version}, ${r.version.content_bytes} bytes`),
    );
  } catch (e: unknown) {
    if (e instanceof CvError && e.status === 409) {
      if (!opts.force) {
        console.error(
          chalk.red(`✗ ${uri} already exists. Pass --force to push as a new version.`),
        );
        process.exit(1);
      }
      // Force: PUT with ?uri= to create a new version (the daemon has no
      // path-param artifact route).
      try {
        const r = await call<CreateResponse>(
          `/api/cv/artifacts?uri=${encodeURIComponent(uri)}`,
          { method: "PUT", body },
        );
        console.log(
          chalk.green("✓") +
            ` ${chalk.bold(uri)} ` +
            chalk.gray(`v${r.version.version}, ${r.version.content_bytes} bytes (new version)`),
        );
        return;
      } catch (e2: unknown) {
        console.error(chalk.red(`push failed: ${(e2 as Error).message}`));
        process.exit(1);
      }
    }
    if (e instanceof CvError) {
      console.error(chalk.red(`push failed: ${e.code} (${e.status})`));
    } else {
      console.error(chalk.red(`push failed: ${(e as Error).message}`));
    }
    process.exit(1);
  }
}
