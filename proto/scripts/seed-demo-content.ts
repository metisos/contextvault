// Populates the demo workspace with the manifest in `seeds/demo-manifest.ts`:
// folders, artifacts (with LLM-generated bodies cached on disk), edges, and
// demo operators with sample provenance.
//
// Idempotent: re-running skips artifacts already at the same content_hash,
// and uses INSERT OR REPLACE for folder_metadata. Bodies are generated once
// per slug + cached at `proto/scripts/seeds/cache/<slug>.md`.
//
// Required env:
//   ANTHROPIC_API_KEY  — used to expand `purpose` into a real document body
//
// Optional env:
//   RCOM_ROOT          — path to the .rcom data dir (default: ../.rcom relative to this script)
//   RCOM_DEMO_ORG_ID   — workspace id (default: ws-demo-acme; must match manifest.org.id)
//
// Run:
//   ANTHROPIC_API_KEY=... npx tsx proto/scripts/seed-demo-content.ts

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import Database from "better-sqlite3";
import Anthropic from "@anthropic-ai/sdk";
import { BlobStore } from "../src/blobstore.js";
import { extractMetadata } from "../src/extract_metadata.js";
import { buildCtxUri } from "../src/uri.js";
import { MANIFEST, EDGES, type DemoArtifact } from "./seeds/demo-manifest.js";

// ── env / paths ─────────────────────────────────────────────────────────────
// Run this script from the repo root (`/root/filetesting/proto`) so the default
// paths resolve correctly: `proto/.rcom`, `proto/scripts/seeds/cache`.
const CWD = process.cwd();
const SCRIPTS_DIR = path.resolve(CWD, "scripts");

const ROOT = process.env.RCOM_ROOT ?? path.resolve(CWD, ".rcom");
const ORG_ID = process.env.RCOM_DEMO_ORG_ID ?? "ws-demo-acme";
const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY;
const CACHE_DIR = path.join(SCRIPTS_DIR, "seeds", "cache");

if (!ANTHROPIC_KEY) {
  console.error(
    "[seed-demo-content] ANTHROPIC_API_KEY env required (used to expand artifact bodies). " +
      "Read it from the daemon process: cat /proc/<daemon-pid>/environ | tr '\\0' '\\n' | grep ANTHROPIC",
  );
  process.exit(1);
}
if (ORG_ID !== MANIFEST.org.id) {
  console.error(
    `[seed-demo-content] env RCOM_DEMO_ORG_ID=${ORG_ID} doesn't match manifest org.id=${MANIFEST.org.id}`,
  );
  process.exit(1);
}
if (!existsSync(ROOT)) {
  console.error(`[seed-demo-content] RCOM root not found: ${ROOT}`);
  process.exit(1);
}
mkdirSync(CACHE_DIR, { recursive: true });

const db = new Database(path.join(ROOT, "ctx.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
const blobs = new BlobStore(path.join(ROOT, "objects"));
const anthropic = new Anthropic({ apiKey: ANTHROPIC_KEY });

const CURATOR_ID = "curator";

// ── body generation (cached on disk) ────────────────────────────────────────
async function generateBody(art: DemoArtifact): Promise<string> {
  const cachePath = path.join(CACHE_DIR, `${art.slug}.md`);
  if (existsSync(cachePath)) {
    return readFileSync(cachePath, "utf8");
  }

  const folderPath = art.folder ? `${art.dept}/${art.folder}` : art.dept;
  const sys = `You are writing realistic internal company documents for Helios Robotics, a Series B humanoid-robotics company.

Voice: ${MANIFEST.org.voiceConventions}

Glossary: ${MANIFEST.org.glossary}

Output ONLY the markdown body of the document. Do NOT include a top H1 (the title is rendered separately). Do NOT start with a generic header like "## Overview" or "## Introduction". Open with one strong, specific opening paragraph that establishes the document's substance — what it is, what it covers, and why it exists. The first sentence should be substantive enough that an agent reading only the first ~200 chars can answer "what is this document?". Then use H2 (##) for subsequent sections. Aim for 400–800 words. Use realistic specifics: dates in 2025–2026, dollar figures, percentages, named people only as titles ('the VP of Operations'), never as named individuals. No marketing fluff. No "I" or "we will revolutionize." Plain industrial-strength prose.`;

  const user = `Document type: ${art.doc_kind}
Folder: ${folderPath}
Title: ${art.name}

Purpose / brief:
${art.purpose}

Write the body now. Match the tone for a "${art.doc_kind}" — e.g., postmortem-style for postmortems, contractual register for contracts, OKR phrasing for OKRs.`;

  process.stdout.write(`  generating body for ${art.slug}... `);
  const t0 = Date.now();
  const reply = await anthropic.messages.create({
    model: "claude-haiku-4-5",
    max_tokens: 2000,
    system: sys,
    messages: [{ role: "user", content: user }],
  });
  const text = reply.content
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("\n")
    .trim();
  process.stdout.write(`${Date.now() - t0}ms (${text.length} chars)\n`);

  if (!text) throw new Error(`empty body for ${art.slug}`);
  writeFileSync(cachePath, text, "utf8");
  return text;
}

// ── seed actors ─────────────────────────────────────────────────────────────
function seedActors(): void {
  const stmt = db.prepare(
    `INSERT INTO actors (actor_id, actor_type, name, agent_class, description, watch_pattern, created_at)
     VALUES (?, ?, ?, NULL, ?, ?, ?)
     ON CONFLICT(actor_id) DO UPDATE SET
       actor_type    = excluded.actor_type,
       name          = excluded.name,
       description   = excluded.description,
       watch_pattern = excluded.watch_pattern`,
  );
  const now = new Date().toISOString();
  for (const a of MANIFEST.actors) {
    stmt.run(a.actor_id, a.type, a.name, a.description, a.watch_pattern ?? null, now);
  }
  console.log(`[actors] upserted ${MANIFEST.actors.length}`);
}

// ── seed folder_metadata ────────────────────────────────────────────────────
function seedFolders(): void {
  const stmt = db.prepare(
    `INSERT INTO folder_metadata (org_id, folder_path, description, owner_actor, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(org_id, folder_path) DO UPDATE SET
       description = excluded.description,
       owner_actor = excluded.owner_actor,
       updated_at  = excluded.updated_at`,
  );
  const now = new Date().toISOString();
  for (const f of MANIFEST.folders) {
    stmt.run(ORG_ID, f.path, f.description, f.owner_actor ?? null, now, now);
  }
  console.log(`[folders] upserted ${MANIFEST.folders.length}`);
}

// ── seed artifacts ──────────────────────────────────────────────────────────
function uriFor(art: DemoArtifact): string {
  const folders = art.folder ? art.folder.split("/").filter(Boolean) : [];
  return buildCtxUri({
    workspaceId: ORG_ID,
    dept: art.dept,
    folders,
    slug: art.slug,
  });
}

// Pre-generate bodies in parallel (cached to disk on success). DB inserts
// then proceed serially to keep ordering deterministic and progress legible.
async function pregenerateBodies(artifacts: DemoArtifact[], concurrency = 8): Promise<void> {
  const queue = [...artifacts];
  const total = queue.length;
  let done = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    while (queue.length > 0) {
      const art = queue.shift();
      if (!art) return;
      try {
        await generateBody(art);
      } catch (e) {
        console.error(`  [body] FAILED ${art.slug}:`, (e as Error).message);
      }
      done++;
      if (done % 5 === 0 || done === total) {
        console.log(`  [bodies] ${done}/${total} ready`);
      }
    }
  });
  await Promise.all(workers);
}

async function seedArtifacts(): Promise<Map<string, string>> {
  const slugToUri = new Map<string, string>();
  const insertArt = db.prepare(
    `INSERT INTO artifacts (uri, name, content_type, head_version, created_at)
     VALUES (?, ?, 'text/markdown', 1, ?)`,
  );
  const insertVer = db.prepare(
    `INSERT INTO versions
       (uri, version, author_id, summary, content_hash, content_bytes,
        created_at, text_extract,
        headline, first_paragraph, word_count, doc_kind)
     VALUES (?, 1, ?, '', ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const checkUri = db.prepare(
    `SELECT a.head_version, v.content_hash FROM artifacts a
     JOIN versions v ON v.uri = a.uri AND v.version = a.head_version
     WHERE a.uri = ? AND a.deleted_at IS NULL`,
  );

  const limit = Number(process.env.RCOM_DEMO_LIMIT ?? MANIFEST.artifacts.length);
  const total = Math.min(limit, MANIFEST.artifacts.length);
  if (total < MANIFEST.artifacts.length) {
    console.log(`[artifacts] RCOM_DEMO_LIMIT=${total} (of ${MANIFEST.artifacts.length}); test run`);
  }
  const slice = MANIFEST.artifacts.slice(0, total);
  await pregenerateBodies(slice);

  let created = 0;
  let skipped = 0;
  for (let i = 0; i < total; i++) {
    const art = slice[i];
    const uri = uriFor(art);
    slugToUri.set(art.slug, uri);

    const body = await generateBody(art);
    const author = art.author ?? CURATOR_ID;

    const existing = checkUri.get(uri) as { head_version: number; content_hash: string } | undefined;
    const { hash, bytes } = blobs.write(body);
    if (existing && existing.content_hash === hash) {
      skipped++;
      continue;
    }
    if (existing) {
      // body changed — delete + reinsert at v1 (no version churn for the demo)
      db.prepare(`DELETE FROM versions WHERE uri = ?`).run(uri);
      db.prepare(`DELETE FROM artifacts WHERE uri = ?`).run(uri);
    }

    const meta = extractMetadata(body, "text/markdown", art.name);
    // The manifest knows the canonical doc_kind for each artifact (design-doc,
    // postmortem, prd, etc.). Always trust manifest over the heuristic — the
    // heuristic falls back to "notes" or "document" when no signal is found,
    // which doesn't reflect the document's actual purpose in the demo.
    const docKind = art.doc_kind;
    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      insertArt.run(uri, art.name, now);
      insertVer.run(
        uri,
        author,
        hash,
        bytes,
        now,
        body, // text_extract for markdown is the body itself
        meta.headline,
        meta.first_paragraph,
        meta.word_count,
        docKind,
      );
    });
    tx();
    created++;
    console.log(
      `  [${String(i + 1).padStart(3, " ")}/${total}] +${art.slug.padEnd(40, " ")}  [${docKind}] ${(meta.headline ?? "").slice(0, 60)}`,
    );
  }
  console.log(`[artifacts] created ${created}, skipped (unchanged) ${skipped}`);
  return slugToUri;
}

// ── seed edges ──────────────────────────────────────────────────────────────
function seedEdges(slugToUri: Map<string, string>): void {
  const stmt = db.prepare(
    `INSERT OR REPLACE INTO edges (source_uri, edge_type, target_uri, author_id, summary, created_at)
     VALUES (?, ?, ?, ?, NULL, ?)`,
  );
  const now = new Date().toISOString();
  let created = 0;
  let missing = 0;
  for (const e of EDGES) {
    const src = slugToUri.get(e.source);
    const tgt = slugToUri.get(e.target);
    if (!src || !tgt) {
      console.warn(
        `[edges] skipping ${e.source} -[${e.type}]-> ${e.target} (missing ${!src ? "source" : "target"})`,
      );
      missing++;
      continue;
    }
    stmt.run(src, e.type, tgt, CURATOR_ID, now);
    created++;
  }
  console.log(`[edges] created ${created}, skipped (missing slug) ${missing}`);
}

// ── seed sample provenance for the demo agents ─────────────────────────────
function seedSampleProvenance(slugToUri: Map<string, string>): void {
  // Provenance schema: actor_id, operation, artifact_uri, downstream_uri, created_at, version
  const stmt = db.prepare(
    `INSERT INTO provenance (actor_id, operation, artifact_uri, version, downstream_uri, created_at)
     VALUES (?, ?, ?, 1, NULL, ?)`,
  );

  // Spread reads/writes over the past 14 days so the timeline looks lived-in.
  const now = Date.now();
  const day = 24 * 3600 * 1000;
  let count = 0;

  // Compliance scanner reads new uploads in legal/compliance and policies
  const complianceTargets = [
    "soc2-readiness-tracker",
    "gdpr-data-map",
    "ccpa-policy",
    "security-questionnaire-master",
    "vendor-due-diligence-checklist",
    "privacy-policy",
    "data-retention-policy",
    "vendor-aws",
    "vendor-okta",
    "vendor-stripe",
    "vendor-datadog",
  ];
  for (let i = 0; i < complianceTargets.length; i++) {
    const uri = slugToUri.get(complianceTargets[i]);
    if (!uri) continue;
    const ts = new Date(now - (i % 14) * day - 3600 * 1000 * (1 + (i % 6))).toISOString();
    stmt.run("compliance-scanner", "read", uri, ts);
    count++;
  }

  // Release drafter reads engineering, drafts blog
  const releaseSources = [
    "auth-design-doc",
    "sso-saml-spec",
    "multi-region-arch",
    "api-gateway-design",
    "prd-helios-pro",
    "ios-architecture",
    "android-architecture",
  ];
  for (let i = 0; i < releaseSources.length; i++) {
    const uri = slugToUri.get(releaseSources[i]);
    if (!uri) continue;
    const ts = new Date(now - (i + 2) * day).toISOString();
    stmt.run("release-drafter", "read", uri, ts);
    count++;
  }
  const blogUri = slugToUri.get("blog-post-launching-helios-pro");
  if (blogUri) {
    const ts = new Date(now - day).toISOString();
    stmt.run("release-drafter", "create", blogUri, ts);
    count++;
  }

  // Weekly digest reads broadly across departments, creates wbr-2026-w16
  const digestSources = [
    "wbr-2026-w14",
    "wbr-2026-w15",
    "q1-okrs",
    "feature-usage-study",
    "nps-survey-q4",
    "campaign-report-2025-q4",
    "retro-helios-pro-launch",
    "postmortem-2026-01-30-outage",
    "customer-story-zenith-mfg",
    "customer-story-orbit-logistics",
  ];
  for (let i = 0; i < digestSources.length; i++) {
    const uri = slugToUri.get(digestSources[i]);
    if (!uri) continue;
    const ts = new Date(now - (i + 1) * 6 * 3600 * 1000).toISOString();
    stmt.run("weekly-digest", "read", uri, ts);
    count++;
  }
  const wbrUri = slugToUri.get("wbr-2026-w16");
  if (wbrUri) {
    const ts = new Date(now - 6 * 3600 * 1000).toISOString();
    stmt.run("weekly-digest", "create", wbrUri, ts);
    count++;
  }

  console.log(`[provenance] inserted ${count} sample entries for demo agents`);
}

// ── main ────────────────────────────────────────────────────────────────────
(async () => {
  console.log(`[seed-demo-content] root=${ROOT} org=${ORG_ID}`);
  console.log(
    `[seed-demo-content] manifest: ${MANIFEST.artifacts.length} artifacts, ` +
      `${MANIFEST.folders.length} folders, ${EDGES.length} edges, ` +
      `${MANIFEST.actors.length} actors`,
  );

  seedActors();
  seedFolders();
  const slugToUri = await seedArtifacts();
  seedEdges(slugToUri);
  seedSampleProvenance(slugToUri);

  db.close();
  console.log("[seed-demo-content] done");
  console.log(
    "  Note: bounce the daemon (or wait for cache TTL) to clear the catalog cache.",
  );
  process.exit(0);
})().catch((err) => {
  console.error("[seed-demo-content] failed:", err);
  process.exit(1);
});
