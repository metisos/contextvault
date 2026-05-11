// Background import runner for the bulk-import flow.
//
// Architecture (v1):
//   - In-memory job store (Map keyed on jobId). Single-process only — fine for
//     the dev / single-machine production deployment we run on. Will need
//     promotion to Firestore-backed jobs once we run multi-instance.
//   - Per-file work: download from Arcade, POST to the daemon's POST /artifacts.
//   - Concurrency 4. Per-file failures don't abort the batch.
//   - Captures the user's Firebase ID token at job-start so daemon calls auth
//     correctly. Token has ~1h validity; jobs taking longer than that will
//     start failing once the token expires (acceptable for v1; flag in error).

import "server-only";
import { randomUUID } from "node:crypto";
import { downloadDriveFile, type ConnectorType } from "./arcade";

const DAEMON_URL = process.env.DAEMON_URL || "http://localhost:7777";
const MAX_FILES_PER_JOB = 500;
const CONCURRENCY = 4;

export interface ImportFileSpec {
  /** Arcade-side file id, e.g. Drive file_id. */
  source_id: string;
  /** Display name. */
  name: string;
  /** Drive mime type. We translate to artifact content_type at upload time. */
  mime_type: string;
  /** Path under destinationRoot, e.g. "marketing/q1-deck/intro.pdf". */
  rel_path: string;
}

export type FileStatus = "pending" | "running" | "done" | "skipped" | "failed";

export interface ImportFileResult {
  source_id: string;
  rel_path: string;
  status: FileStatus;
  uri?: string;
  error?: string;
  byte_count?: number;
}

export interface ImportJob {
  id: string;
  org_id: string;
  source: ConnectorType;
  arcade_user_id: string;
  destination_root: string;
  /** Bearer token captured from the start request — used for daemon auth. */
  bearer_token: string;
  status: "pending" | "running" | "done" | "failed";
  total: number;
  done: number;
  failed: number;
  skipped: number;
  files: ImportFileResult[];
  started_at: string;
  finished_at?: string;
  error?: string;
}

const jobs = new Map<string, ImportJob>();

export function getJob(id: string): ImportJob | undefined {
  return jobs.get(id);
}

export function listJobs(orgId: string): ImportJob[] {
  return Array.from(jobs.values())
    .filter((j) => j.org_id === orgId)
    .sort((a, b) => b.started_at.localeCompare(a.started_at));
}

export interface StartImportArgs {
  orgId: string;
  source: ConnectorType;
  arcadeUserId: string;
  bearerToken: string;
  destinationRoot: string;
  files: ImportFileSpec[];
}

export function startImport(args: StartImportArgs): { jobId: string; error?: string } {
  if (args.files.length === 0) {
    return { jobId: "", error: "no files supplied" };
  }
  if (args.files.length > MAX_FILES_PER_JOB) {
    return {
      jobId: "",
      error: `too many files: ${args.files.length} (max ${MAX_FILES_PER_JOB})`,
    };
  }

  const jobId = randomUUID();
  const job: ImportJob = {
    id: jobId,
    org_id: args.orgId,
    source: args.source,
    arcade_user_id: args.arcadeUserId,
    destination_root: args.destinationRoot.replace(/^\/+|\/+$/g, ""),
    bearer_token: args.bearerToken,
    status: "pending",
    total: args.files.length,
    done: 0,
    failed: 0,
    skipped: 0,
    files: args.files.map((f) => ({
      source_id: f.source_id,
      rel_path: f.rel_path,
      status: "pending",
    })),
    started_at: new Date().toISOString(),
  };
  jobs.set(jobId, job);

  // Fire-and-forget — the API route returns the jobId immediately.
  void runJob(job, args.files).catch((err) => {
    job.status = "failed";
    job.error = err instanceof Error ? err.message : String(err);
    job.finished_at = new Date().toISOString();
  });

  return { jobId };
}

async function runJob(job: ImportJob, specs: ImportFileSpec[]): Promise<void> {
  job.status = "running";
  const queue = specs.map((s, i) => ({ spec: s, idx: i }));
  const workers = Array.from({ length: CONCURRENCY }, () => worker(job, queue));
  await Promise.all(workers);
  job.status = "done";
  job.finished_at = new Date().toISOString();
}

async function worker(
  job: ImportJob,
  queue: Array<{ spec: ImportFileSpec; idx: number }>,
): Promise<void> {
  while (queue.length > 0) {
    const next = queue.shift();
    if (!next) return;
    const { spec, idx } = next;
    const result = job.files[idx];
    result.status = "running";
    try {
      const ingested = await ingestOne(job, spec);
      Object.assign(result, ingested);
    } catch (e: unknown) {
      result.status = "failed";
      result.error = e instanceof Error ? e.message : String(e);
      job.failed++;
    }
  }
}

async function ingestOne(
  job: ImportJob,
  spec: ImportFileSpec,
): Promise<Partial<ImportFileResult>> {
  // 0. Pre-flight: Arcade's GoogleDrive.DownloadFile tool can't pull
  //    native Google Workspace files (Docs, Sheets, Slides, etc.) —
  //    those need to be EXPORTED via Drive's /export endpoint, not
  //    downloaded as binary. Without this guard, the runner would
  //    save the Arcade error response itself as an artifact.
  //    User-facing fix: convert the doc to .docx in Drive and re-import.
  if (isGoogleWorkspaceMime(spec.mime_type)) {
    job.skipped++;
    return {
      status: "skipped",
      error:
        `google_workspace_unsupported: '${spec.name}' is a ` +
        `${humanGoogleType(spec.mime_type)}. ` +
        `Convert it to .docx / .xlsx / .pdf in Drive and re-import.`,
    };
  }

  // 1. Download via Arcade.
  const dl = await downloadDriveFile(job.arcade_user_id, spec.source_id);
  if (!dl.ok) {
    if (dl.needsAuth) {
      return { status: "failed", error: `connector_needs_reauth: ${dl.authUrl ?? ""}` };
    }
    return { status: "failed", error: dl.error || "download_failed" };
  }

  // Defensive: even after a 200, Arcade may return a serialized error
  // object in the `output` slot (e.g. for unsupported Google Workspace
  // types that slipped past the pre-flight check). Detect + fail cleanly
  // instead of letting normalizeDriveOutput JSON-stringify the error
  // into the daemon.
  if (looksLikeArcadeError(dl.output)) {
    job.failed++;
    return {
      status: "failed",
      error: `arcade_tool_error: ${describeArcadeError(dl.output)}`,
    };
  }

  // Drive returns either a string (text formats) or { content_b64, mime_type } —
  // implementations vary. Normalize to a Buffer + a content_type label.
  const { buffer, contentType } = normalizeDriveOutput(dl.output, spec.mime_type);

  // 2. Build the destination URI. Daemon expects ctx://{orgId}/{dept}/{...folders}/{slug}.
  // The first segment under destinationRoot is the department; everything else
  // becomes folders + slug. If destinationRoot is empty, the spec's rel_path
  // must already lead with a department.
  const fullPath = job.destination_root
    ? `${job.destination_root}/${spec.rel_path}`
    : spec.rel_path;
  const segments = fullPath.split("/").filter(Boolean);
  if (segments.length < 2) {
    return {
      status: "failed",
      error: `bad destination path: '${fullPath}' — need at least dept/file`,
    };
  }
  const dept = segments[0];
  const slug = sanitizeSlug(segments[segments.length - 1]);
  const folders = segments.slice(1, -1).map(sanitizeSlug);
  const uri = buildCtxUri(job.org_id, dept, folders, slug);

  // 3. POST to daemon. Use content_b64 for binary, content for text.
  const isText = isTextish(contentType);
  const body: Record<string, unknown> = {
    uri,
    name: spec.name,
    content_type: contentType,
  };
  if (isText) {
    body.content = buffer.toString("utf8");
  } else {
    body.content_b64 = buffer.toString("base64");
  }

  const res = await fetch(`${DAEMON_URL}/artifacts/`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${job.bearer_token}`,
      "X-Org-Id": job.org_id,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (res.status === 409) {
    job.skipped++;
    return { status: "skipped", uri, error: "already_exists" };
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    job.failed++;
    return { status: "failed", uri, error: `daemon_${res.status}: ${detail.slice(0, 200)}` };
  }

  job.done++;
  return { status: "done", uri, byte_count: buffer.byteLength };
}

// ── helpers ─────────────────────────────────────────────────────────────────

function normalizeDriveOutput(
  output: unknown,
  fallbackMime: string,
): { buffer: Buffer; contentType: string } {
  // Arcade returns text content as a plain string for Google Docs / plain
  // files, and a structured object for binary. Normalize.
  if (typeof output === "string") {
    return { buffer: Buffer.from(output, "utf8"), contentType: mapMime(fallbackMime) };
  }
  if (output && typeof output === "object") {
    const o = output as { content_b64?: string; content?: string; mime_type?: string };
    if (typeof o.content_b64 === "string") {
      return {
        buffer: Buffer.from(o.content_b64, "base64"),
        contentType: o.mime_type || fallbackMime,
      };
    }
    if (typeof o.content === "string") {
      return { buffer: Buffer.from(o.content, "utf8"), contentType: o.mime_type || mapMime(fallbackMime) };
    }
  }
  // Last-resort: stringify the output (better than dropping it).
  return {
    buffer: Buffer.from(JSON.stringify(output), "utf8"),
    contentType: "application/json",
  };
}

function mapMime(driveMime: string): string {
  // Drive's Google-native mime types convert to text on download via Arcade.
  if (driveMime === "application/vnd.google-apps.document") return "text/plain";
  if (driveMime === "application/vnd.google-apps.spreadsheet") return "text/csv";
  if (driveMime === "application/vnd.google-apps.presentation") return "text/plain";
  return driveMime || "application/octet-stream";
}

/** Native Google Workspace types — Drive stores no binary for them; they
 * need an /export call, not a /files?alt=media download. Arcade's current
 * GoogleDrive.DownloadFile tool refuses these. */
function isGoogleWorkspaceMime(mime: string | undefined): boolean {
  return !!mime && mime.startsWith("application/vnd.google-apps.");
}

function humanGoogleType(mime: string): string {
  switch (mime) {
    case "application/vnd.google-apps.document":
      return "Google Doc";
    case "application/vnd.google-apps.spreadsheet":
      return "Google Sheet";
    case "application/vnd.google-apps.presentation":
      return "Google Slides deck";
    case "application/vnd.google-apps.form":
      return "Google Form";
    case "application/vnd.google-apps.drawing":
      return "Google Drawing";
    case "application/vnd.google-apps.folder":
      return "folder";
    default:
      return "Google Workspace file";
  }
}

/** Arcade error responses surface as objects with an `error.message` or
 * `error.kind` shape even when the HTTP wrapper says 200. Catches the
 * "TOOL_RUNTIME_FATAL" responses that would otherwise be JSON-stringified
 * straight into an artifact. */
function looksLikeArcadeError(output: unknown): boolean {
  if (!output || typeof output !== "object") return false;
  const o = output as Record<string, unknown>;
  if (!o.error || typeof o.error !== "object") return false;
  const e = o.error as Record<string, unknown>;
  return typeof e.message === "string" || typeof e.kind === "string";
}

function describeArcadeError(output: unknown): string {
  const o = output as { error?: { message?: string; kind?: string } };
  return (o.error?.message || o.error?.kind || "unknown_arcade_error").slice(0, 240);
}

function isTextish(contentType: string): boolean {
  return (
    contentType.startsWith("text/") ||
    contentType === "application/json" ||
    contentType === "application/xml"
  );
}

function sanitizeSlug(s: string): string {
  // Daemon's URI parser rejects empty segments and trailing slashes; trim the
  // free-form Drive name into a URI-safe slug. Keep dots (file extensions
  // matter for the dashboard's content_type-by-extension hints).
  return s
    .trim()
    .replace(/[/\\]+/g, "-")
    .replace(/[\s]+/g, "-")
    .replace(/[^A-Za-z0-9._-]/g, "")
    .slice(0, 200) || "untitled";
}

function buildCtxUri(orgId: string, dept: string, folders: string[], slug: string): string {
  const middle = folders.length > 0 ? `${dept}/${folders.join("/")}/${slug}` : `${dept}/${slug}`;
  return `ctx://${orgId}/${middle}`;
}
