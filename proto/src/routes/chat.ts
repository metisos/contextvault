// /chat endpoint — conversational MetisOS agent with full read access to the
// vault AND the ability to write artifacts and edges via tool calling.
//
// On each user turn the daemon:
//   1. Pulls every artifact the user can read + recent edges
//   2. Sends them to Anthropic Claude Haiku 4.5 alongside the conversation
//      history and tool defs. The artifacts/edges block is wrapped in a
//      cache_control breakpoint — within a session it's read at ~10% cost.
//   3. Loops on tool_use blocks (max N) — each create_artifact / add_edge
//      call writes to the vault as the metisos actor.
//   4. Returns the final assistant text + the writes performed.

import { Router } from "express";
import type { Database } from "better-sqlite3";
import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { BlobStore } from "../blobstore.js";
import { badRequest, errorResponse } from "../lib/errors.js";
import { can } from "../permissions.js";
import { EventBus } from "../events.js";
import type { ChangeEvent } from "../types.js";
import {
  buildWorkspaceCatalog,
  buildDeptCatalog,
  buildFolderCatalog,
  type ArtifactCard,
} from "../catalog.js";
import { extractText, isExtractable } from "../extract.js";

const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY;
const MODEL = process.env.ANTHROPIC_MODEL ?? "claude-haiku-4-5";
const MAX_TOOL_ITERATIONS = 8;
const MAX_OUTPUT_TOKENS = 4096;
const AGENT_ID = "metisos";
const AGENT_NAME = "MetisOS";
const AGENT_DESCRIPTION = "Conversational MetisOS assistant grounded in the workspace.";
const AGENT_WATCH_PATTERN = "ctx://**";
const HEARTBEAT_MS = 30_000;

const SYSTEM_PREAMBLE = `You are MetisOS, an AI assistant inside an organization's Context Vault. The vault is the org's source of truth: every document, decision, customer call, contract, postmortem, and policy lives here as a typed, versioned, provenance-tracked artifact.

You navigate the vault like a researcher uses a library. The system prompt below contains the **catalog** — a small index of everything that exists, organized as workspace → departments → folders → docs. Each artifact has a card with its URI, name, headline (one-line self-introduction), doc_kind, word count, and incident edges. The catalog is your *map*; it is intentionally small.

You do NOT receive full document content in the prompt. When the catalog tells you a doc exists and its headline is relevant to the question, **call \`read_artifact(uri)\`** to fetch the body. When the user's question doesn't match anything obvious in the catalog, **call \`search(query)\`** to scan headlines, first paragraphs, and content. When you want to follow citations and related-works links, **call \`traverse(uri, hops)\`**.

You have six tools:
- \`list_folder(folder_path)\` — list the docs in a folder when the catalog only shows you counts. Use \`folder_path\` like \`engineering/auth-design\`.
- \`read_artifact(uri)\` — open one artifact and read its full content. Use this to cite specific facts.
- \`search(query, limit?, filters?)\` — keyword search across name + headline + first_paragraph + content. Returns ranked URIs with snippets.
- \`traverse(uri, hops?, edge_type?, direction?)\` — walk typed edges from an artifact to find related ones. Returns the local subgraph with cards (no bodies).
- \`create_artifact(domain, slug, title, content, summary?)\` — draft a new artifact when the user asks you to write something.
- \`add_edge(source_uri, target_uri, edge_type)\` — record a relationship between two existing artifacts.

Be concise and direct — short paragraphs or short bullets, not essays. Cite URIs when you reference an artifact. If the answer is not in the vault, say so plainly. Every write you perform is permanently recorded under your identity.

Edge types in this vault: \`cites\`, \`derives\`, \`supersedes\`, \`contains\`, \`implements\`, \`informed-by\`, \`flagged-for-review\`. Use them to trace decisions across departments.`;

// Anthropic tool-use schema (different shape from OpenAI's function-calling).
const TOOLS: Anthropic.Tool[] = [
  {
    name: "list_folder",
    description:
      "List the contents of a folder in the Context Vault. Returns the folder's metadata, its subfolders, and the artifact cards (uri, name, headline, doc_kind, word_count, edges) for docs directly in this folder. Use when the workspace catalog showed counts and you need to see specific docs.",
    input_schema: {
      type: "object",
      properties: {
        folder_path: {
          type: "string",
          description:
            "Path from the workspace root, e.g. 'engineering' (department-level) or 'engineering/auth-design' (folder-level).",
        },
      },
      required: ["folder_path"],
    },
  },
  {
    name: "read_artifact",
    description:
      "Open an artifact and return its full content. Use this when you've identified the specific document you need to cite, after checking the catalog and/or list_folder.",
    input_schema: {
      type: "object",
      properties: {
        uri: {
          type: "string",
          description: "The full ctx:// URI of the artifact to read.",
        },
      },
      required: ["uri"],
    },
  },
  {
    name: "search",
    description:
      "Keyword search across artifact name + headline + first_paragraph + extracted text. Use when the catalog doesn't surface anything obvious for the user's question. Returns ranked URIs with snippets — call read_artifact on the URIs you want to cite.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query (terms ANDed)." },
        limit: { type: "number", description: "Max hits to return (default 10, max 50)." },
        dept: {
          type: "string",
          description: "Optional dept filter (e.g. 'engineering').",
        },
        folder: {
          type: "string",
          description:
            "Optional folder prefix filter (e.g. 'engineering/auth-design').",
        },
        doc_kind: {
          type: "string",
          description:
            "Optional filter by doc_kind: design-doc | postmortem | adr | contract | brief | report | notes | spec | policy | meeting-notes | document.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "traverse",
    description:
      "Walk typed edges outward from an artifact. Returns the local subgraph (nodes as cards, edges with types) within N hops. Use to follow citations, derivations, and related-work links.",
    input_schema: {
      type: "object",
      properties: {
        uri: { type: "string", description: "The starting artifact's ctx:// URI." },
        hops: {
          type: "number",
          description: "Max hops outward (default 1, max 3).",
        },
        edge_type: {
          type: "string",
          description: "Optional filter — only follow edges of this type (e.g. 'cites').",
        },
        direction: {
          type: "string",
          description:
            "'outbound' (this artifact's outgoing edges), 'inbound' (this artifact's incoming edges), 'both' (default).",
        },
      },
      required: ["uri"],
    },
  },
  {
    name: "create_artifact",
    description:
      "Create a new artifact in the Context Vault. Use this to draft a summary, action item, decision record, follow-up doc, or any new content the user asks for. The artifact will be authored under the MetisOS agent's identity and become permanently visible in the vault.",
    input_schema: {
      type: "object",
      properties: {
        domain: {
          type: "string",
          description:
            "The org domain to write into. Pick the most appropriate: engineering, sales, compliance, legal, product, hr, exec.",
        },
        slug: {
          type: "string",
          description:
            "A short kebab-case identifier (e.g., 'action-items-q4-board' or 'summary-customer-asks').",
        },
        title: {
          type: "string",
          description: "Human-readable title for the artifact.",
        },
        content: {
          type: "string",
          description:
            "The full markdown body of the artifact. Should be self-contained and well-structured.",
        },
        summary: {
          type: "string",
          description: "A short one-line summary of why this artifact was created.",
        },
      },
      required: ["domain", "slug", "title", "content"],
    },
  },
  {
    name: "add_edge",
    description:
      "Add a typed directed edge between two existing artifacts. Use this to link a new artifact to its sources, or to record a relationship the user pointed out (e.g., 'this contract supersedes the old MSA').",
    input_schema: {
      type: "object",
      properties: {
        source_uri: {
          type: "string",
          description: "ctx:// URI of the source artifact (where the edge starts).",
        },
        target_uri: {
          type: "string",
          description: "ctx:// URI of the target artifact (where the edge points to).",
        },
        edge_type: {
          type: "string",
          description:
            "One of: cites, derives, supersedes, contains, implements, informed-by, flagged-for-review.",
        },
      },
      required: ["source_uri", "target_uri", "edge_type"],
    },
  },
];

function ensureChatAgent(db: Database) {
  const now = new Date().toISOString();
  const exists = db.prepare("SELECT actor_id FROM actors WHERE actor_id = ?").get(AGENT_ID);
  if (!exists) {
    db.prepare(
      `INSERT INTO actors (actor_id, actor_type, name, agent_class, description, watch_pattern, last_seen_at, created_at)
       VALUES (?, 'operator', ?, NULL, ?, ?, ?, ?)`,
    ).run(AGENT_ID, AGENT_NAME, AGENT_DESCRIPTION, AGENT_WATCH_PATTERN, now, now);
  }
  // One-time migration: remove the legacy `ctx://**` workspace-agnostic grant.
  // MetisOS now gets a per-workspace grant on first chat in each org (see
  // ensureMetisosOrgGrant below). Without this, MetisOS could read across
  // workspaces — a privacy boundary leak.
  const removed = db
    .prepare(`DELETE FROM grants WHERE actor_id = ? AND artifact_pattern = 'ctx://**'`)
    .run(AGENT_ID);
  if (removed.changes > 0) {
    console.log(`[chat] removed ${removed.changes} legacy global grant(s) for ${AGENT_ID}`);
  }
}

// Idempotent per-workspace grant. Called from the chat route handler so
// MetisOS automatically gains read+write access to whatever org the request
// is being made in. Mirrors the org-middleware owner-grant pattern.
function ensureMetisosOrgGrant(db: Database, orgId: string) {
  const pattern = `ctx://${orgId}/**`;
  const existing = db
    .prepare(
      `SELECT id FROM grants
       WHERE actor_id = ? AND artifact_pattern = ? AND operations = 'read,write'`,
    )
    .get(AGENT_ID, pattern);
  if (existing) return;
  db.prepare(
    `INSERT INTO grants (actor_id, agent_class, artifact_pattern, operations, created_at)
     VALUES (?, NULL, ?, 'read,write', ?)`,
  ).run(AGENT_ID, pattern, new Date().toISOString());
}

function startHeartbeat(db: Database): NodeJS.Timeout {
  const update = db.prepare(`UPDATE actors SET last_seen_at = ? WHERE actor_id = ?`);
  update.run(new Date().toISOString(), AGENT_ID);
  return setInterval(() => {
    update.run(new Date().toISOString(), AGENT_ID);
  }, HEARTBEAT_MS).unref();
}

type ToolResult = { ok: boolean; uri?: string; error?: string; detail?: unknown };

// Build a labeled-section company context block from the workspace's admin-set
// fields. Only includes sections the admin actually filled in. Sits in the
// cached system-prompt prefix alongside the artifacts/edges block, so the
// per-turn cost is ~10× lower after the first turn.
function buildCompanyContext(org: {
  name: string;
  description?: string;
  aboutMission?: string;
  voiceConventions?: string;
  glossary?: string;
  extraMarkdown?: string;
}): string {
  const sections: string[] = [];
  sections.push(`This conversation is grounded in the workspace "${org.name}".`);
  if (org.description && org.description.trim()) {
    sections.push(`Workspace description: ${org.description.trim()}`);
  }
  if (org.aboutMission && org.aboutMission.trim()) {
    sections.push(`=== ABOUT THIS ORGANIZATION ===\n${org.aboutMission.trim()}`);
  }
  if (org.voiceConventions && org.voiceConventions.trim()) {
    sections.push(`=== VOICE & CONVENTIONS ===\n${org.voiceConventions.trim()}`);
  }
  if (org.glossary && org.glossary.trim()) {
    sections.push(`=== GLOSSARY ===\n${org.glossary.trim()}`);
  }
  if (org.extraMarkdown && org.extraMarkdown.trim()) {
    sections.push(`=== ADDITIONAL CONTEXT ===\n${org.extraMarkdown.trim()}`);
  }
  return sections.join("\n\n");
}

// New library-shaped context. The cached prefix carries the workspace catalog
// (depts overview) and every dept's catalog (folders + their direct-attached
// artifact cards). It does NOT carry full bodies. The agent navigates further
// via tool calls (list_folder, read_artifact, search, traverse).
//
// Sizing: at 1000 artifacts across 10 depts ≈ 30KB cached prefix. At 10K ≈ 80KB.
function buildVaultIndex(
  db: Database,
  actor: string,
  orgObj: {
    id: string;
    name: string;
    description?: string;
    aboutMission?: string;
    voiceConventions?: string;
    glossary?: string;
    extraMarkdown?: string;
  },
) {
  const ws = buildWorkspaceCatalog(db, orgObj.id, actor, {
    name: orgObj.name,
    description: orgObj.description,
    aboutMission: orgObj.aboutMission,
    voiceConventions: orgObj.voiceConventions,
    glossary: orgObj.glossary,
    extraMarkdown: orgObj.extraMarkdown,
  });

  const lines: string[] = [];
  lines.push(`=== WORKSPACE: ${ws.workspace.name} ===`);
  lines.push(
    `${ws.artifact_count} artifacts across ${ws.departments.length} departments, ${ws.edge_count} typed edges.`,
  );
  lines.push("");
  lines.push("Departments (browse with list_folder('<dept>') for folder details):");
  for (const d of ws.departments) {
    const desc = d.description ? ` — ${d.description}` : "";
    lines.push(`  • ${d.name} (${d.artifact_count} artifacts, ${d.folder_count} folders)${desc}`);
  }
  lines.push("");

  // Per-dept catalogs (folder index + direct-root artifacts as cards)
  for (const d of ws.departments) {
    const dc = buildDeptCatalog(db, orgObj.id, actor, d.name);
    lines.push(`=== DEPT: ${d.name} ===`);
    if (dc.metadata.description) lines.push(`Description: ${dc.metadata.description}`);
    if (dc.folders.length > 0) {
      lines.push("Folders:");
      for (const f of dc.folders) {
        const desc = f.description ? ` — ${f.description}` : "";
        lines.push(`  • ${f.path} (${f.artifact_count} artifacts, ${f.subfolder_count} subfolders)${desc}`);
      }
    }
    if (dc.artifacts.length > 0) {
      lines.push(`Direct artifacts (${dc.artifacts.length}):`);
      for (const a of dc.artifacts) {
        lines.push(formatCard(a));
      }
    }
    lines.push("");
  }

  return {
    contextText: lines.join("\n"),
    artifactCount: ws.artifact_count,
    edgeCount: ws.edge_count,
  };
}

// Compact card rendering — uri + name + headline + doc_kind + word_count + edges.
// ~120-150 chars per artifact. Leans on the agent's understanding that this is
// metadata, not body content, so it knows to call read_artifact for full text.
function formatCard(a: ArtifactCard): string {
  const out: string[] = [];
  out.push(`    - ${a.uri}`);
  const meta: string[] = [];
  meta.push(a.doc_kind);
  if (a.word_count != null) meta.push(`${a.word_count}w`);
  meta.push(`v${a.head_version}`);
  out.push(`        name: ${a.name}  [${meta.join(" · ")}]`);
  if (a.headline) out.push(`        headline: ${a.headline}`);
  const edges: string[] = [];
  for (const e of a.edges.outbound) edges.push(`→${e.type}→ ${e.target_uri}`);
  for (const e of a.edges.inbound) edges.push(`←${e.type}← ${e.source_uri}`);
  if (edges.length > 0) {
    const head = edges.slice(0, 4).join("; ");
    const more = edges.length > 4 ? ` (+${edges.length - 4} more)` : "";
    out.push(`        edges: ${head}${more}`);
  }
  return out.join("\n");
}

// ----- New read-side tool dispatchers ------------------------------------

function execListFolder(
  args: Record<string, unknown>,
  ctx: { db: Database; org: string; actor: string },
): { ok: boolean; folder?: ReturnType<typeof buildFolderCatalog>; error?: string; detail?: unknown } {
  const folder_path = String(args.folder_path ?? "");
  if (!folder_path) return { ok: false, error: "missing_field" };
  const cat = buildFolderCatalog(ctx.db, ctx.org, ctx.actor, folder_path);
  if (!cat) return { ok: false, error: "not_found", detail: folder_path };
  return { ok: true, folder: cat };
}

async function execReadArtifact(
  args: Record<string, unknown>,
  ctx: { db: Database; blobs: BlobStore; actor: string },
): Promise<{
  ok: boolean;
  artifact?: { uri: string; name: string; content_type: string; head_version: number };
  content?: string;
  truncated?: boolean;
  error?: string;
  detail?: unknown;
}> {
  const uri = String(args.uri ?? "");
  if (!uri) return { ok: false, error: "missing_field" };
  const decision = can({ db: ctx.db }, ctx.actor, uri, "read");
  if (!decision.allowed) return { ok: false, error: "forbidden", detail: decision.reason };

  const art = ctx.db.prepare("SELECT * FROM artifacts WHERE uri = ?").get(uri) as
    | { uri: string; name: string; content_type: string; head_version: number; deleted_at: string | null }
    | undefined;
  if (!art) return { ok: false, error: "not_found" };

  const ver = ctx.db
    .prepare("SELECT content_hash, text_extract FROM versions WHERE uri = ? AND version = ?")
    .get(uri, art.head_version) as
    | { content_hash: string; text_extract: string | null }
    | undefined;
  if (!ver) return { ok: false, error: "version_not_found" };

  let content = "";
  if (ver.text_extract && ver.text_extract.length > 0) {
    content = ver.text_extract;
  } else if (art.content_type.startsWith("text/")) {
    try {
      content = ctx.blobs.read(ver.content_hash).toString("utf8");
    } catch {
      content = "";
    }
  } else if (isExtractable(art.content_type)) {
    try {
      const buf = ctx.blobs.read(ver.content_hash);
      const extracted = await extractText(art.content_type, buf);
      if (extracted) {
        content = extracted;
        // Cache for next reader
        ctx.db
          .prepare(`UPDATE versions SET text_extract = ? WHERE uri = ? AND version = ?`)
          .run(extracted, uri, art.head_version);
      }
    } catch {
      /* fall through */
    }
  }

  const MAX = 16_000; // ~4K tokens; agent gets the meaningful body without blowing context
  let truncated = false;
  if (content.length > MAX) {
    content = content.slice(0, MAX) + "\n\n…[truncated; full doc is " + content.length + " chars]";
    truncated = true;
  }

  // Provenance row — agent reads are first-class
  ctx.db
    .prepare(
      `INSERT INTO provenance (actor_id, operation, artifact_uri, version, created_at)
       VALUES (?, 'read', ?, ?, ?)`,
    )
    .run(ctx.actor, uri, art.head_version, new Date().toISOString());

  return {
    ok: true,
    artifact: { uri: art.uri, name: art.name, content_type: art.content_type, head_version: art.head_version },
    content,
    truncated,
  };
}

function execSearch(
  args: Record<string, unknown>,
  ctx: { db: Database; org: string; actor: string },
): { ok: boolean; hits?: Array<{ uri: string; name: string; snippet: string; score: number }>; total?: number; error?: string; detail?: unknown } {
  const query = String(args.query ?? "").trim();
  if (!query) return { ok: false, error: "missing_field" };
  const limit = Math.min(Math.max(1, Number(args.limit ?? 10)), 50);
  const dept = args.dept ? String(args.dept) : null;
  const folder = args.folder ? String(args.folder) : null;
  const docKind = args.doc_kind ? String(args.doc_kind) : null;

  // Reuse the same FTS query path as the HTTP route (simplified inline).
  const terms = query.split(/\s+/).filter(Boolean).map((t) => `"${t.replace(/"/g, '""')}"`);
  const ftsQuery = terms.join(" AND ");
  const orgPrefix = `ctx://${ctx.org}/`;
  let rows: Array<{ uri: string; name: string; headline: string; first_paragraph: string; content: string; score: number }>;
  try {
    rows = ctx.db
      .prepare(
        `SELECT uri, name, headline, first_paragraph, content,
                -bm25(artifacts_fts, 0.0, 4.0, 3.0, 2.0, 1.0) AS score
         FROM artifacts_fts
         WHERE artifacts_fts MATCH ? AND uri LIKE ?
         ORDER BY score DESC LIMIT ?`,
      )
      .all(ftsQuery, orgPrefix + "%", limit * 3) as typeof rows;
  } catch (e) {
    return { ok: false, error: "bad_query", detail: (e as Error).message };
  }

  const hits: Array<{ uri: string; name: string; snippet: string; score: number; doc_kind?: string | null }> = [];
  for (const r of rows) {
    if (!can({ db: ctx.db }, ctx.actor, r.uri, "read").allowed) continue;
    // Filter by dept/folder/doc_kind
    if (dept) {
      const m = r.uri.match(/^ctx:\/\/[^/]+\/([^/]+)/);
      if (m?.[1] !== dept) continue;
    }
    if (folder) {
      const stripped = r.uri.replace(/^ctx:\/\/[^/]+\//, "");
      const folders = stripped.split("/").slice(0, -1).join("/");
      if (!folders.startsWith(folder)) continue;
    }
    let dk: string | null = null;
    if (docKind) {
      const meta = ctx.db
        .prepare(
          `SELECT v.doc_kind FROM versions v
           JOIN artifacts a ON a.uri = v.uri AND a.head_version = v.version
           WHERE a.uri = ?`,
        )
        .get(r.uri) as { doc_kind: string | null } | undefined;
      dk = meta?.doc_kind ?? null;
      if (dk !== docKind) continue;
    }
    // Snippet (best-effort)
    const lcq = query.toLowerCase();
    const fullText = r.content || r.first_paragraph || r.headline || r.name;
    const idx = fullText.toLowerCase().indexOf(lcq);
    let snippet: string;
    if (idx === -1) {
      snippet = fullText.slice(0, 160) + (fullText.length > 160 ? "…" : "");
    } else {
      const start = Math.max(0, idx - 50);
      const end = Math.min(fullText.length, idx + 110);
      snippet = (start > 0 ? "…" : "") + fullText.slice(start, end) + (end < fullText.length ? "…" : "");
    }
    hits.push({ uri: r.uri, name: r.name, snippet, score: r.score });
    if (hits.length >= limit) break;
  }
  return { ok: true, total: hits.length, hits };
}

interface NeighborhoodResult {
  origin_uri: string;
  hops: number;
  nodes: Array<{
    uri: string;
    name: string;
    headline: string | null;
    doc_kind: string;
    distance_from_origin: number;
  }>;
  edges: Array<{ source_uri: string; target_uri: string; type: string; distance_from_origin: number }>;
  truncated?: boolean;
}

function execTraverse(
  args: Record<string, unknown>,
  ctx: { db: Database; actor: string },
): { ok: boolean; result?: NeighborhoodResult; error?: string; detail?: unknown } {
  const origin = String(args.uri ?? "");
  if (!origin) return { ok: false, error: "missing_field" };
  const decision = can({ db: ctx.db }, ctx.actor, origin, "read");
  if (!decision.allowed) return { ok: false, error: "forbidden", detail: decision.reason };

  const hops = Math.min(Math.max(1, Number(args.hops ?? 1)), 3);
  const direction = (args.direction ? String(args.direction) : "both") as
    | "outbound"
    | "inbound"
    | "both";
  const edgeTypeFilter = args.edge_type ? String(args.edge_type) : null;

  const MAX_NODES = 64;
  const nodes = new Map<string, { distance: number }>([[origin, { distance: 0 }]]);
  const edges: Array<{ source_uri: string; target_uri: string; type: string; distance_from_origin: number }> = [];
  let frontier = [origin];
  let truncated = false;

  for (let h = 0; h < hops && !truncated; h++) {
    const next: string[] = [];
    for (const u of frontier) {
      if (nodes.size >= MAX_NODES) {
        truncated = true;
        break;
      }
      const queries: Array<{ sql: string; pickOther: (row: { source_uri: string; target_uri: string }) => string }> = [];
      if (direction === "outbound" || direction === "both") {
        queries.push({
          sql: `SELECT source_uri, target_uri, edge_type FROM edges WHERE source_uri = ?`,
          pickOther: (r) => r.target_uri,
        });
      }
      if (direction === "inbound" || direction === "both") {
        queries.push({
          sql: `SELECT source_uri, target_uri, edge_type FROM edges WHERE target_uri = ?`,
          pickOther: (r) => r.source_uri,
        });
      }
      for (const q of queries) {
        const rows = ctx.db.prepare(q.sql).all(u) as Array<{ source_uri: string; target_uri: string; edge_type: string }>;
        for (const e of rows) {
          if (edgeTypeFilter && e.edge_type !== edgeTypeFilter) continue;
          if (!can({ db: ctx.db }, ctx.actor, e.source_uri, "read").allowed) continue;
          if (!can({ db: ctx.db }, ctx.actor, e.target_uri, "read").allowed) continue;
          edges.push({
            source_uri: e.source_uri,
            target_uri: e.target_uri,
            type: e.edge_type,
            distance_from_origin: h + 1,
          });
          const other = q.pickOther(e);
          if (!nodes.has(other)) {
            nodes.set(other, { distance: h + 1 });
            next.push(other);
            if (nodes.size >= MAX_NODES) {
              truncated = true;
              break;
            }
          }
        }
        if (truncated) break;
      }
    }
    frontier = next;
  }

  // Resolve nodes to lightweight cards (uri, name, headline, doc_kind)
  const ids = Array.from(nodes.keys());
  const cards = ids.length === 0 ? [] : (ctx.db
    .prepare(
      `SELECT a.uri, a.name, v.headline, v.doc_kind FROM artifacts a
       JOIN versions v ON v.uri = a.uri AND v.version = a.head_version
       WHERE a.uri IN (${ids.map(() => "?").join(",")})`,
    )
    .all(...ids) as Array<{ uri: string; name: string; headline: string | null; doc_kind: string | null }>);

  return {
    ok: true,
    result: {
      origin_uri: origin,
      hops,
      nodes: cards.map((c) => ({
        uri: c.uri,
        name: c.name,
        headline: c.headline,
        doc_kind: c.doc_kind ?? "document",
        distance_from_origin: nodes.get(c.uri)?.distance ?? 0,
      })),
      edges,
      truncated,
    },
  };
}

function execCreateArtifact(
  args: Record<string, unknown>,
  ctx: { db: Database; blobs: BlobStore; bus: EventBus; org: string },
): ToolResult {
  const { db, blobs, bus, org } = ctx;
  const domain = String(args.domain ?? "");
  const slug = String(args.slug ?? "");
  const title = String(args.title ?? "");
  const content = String(args.content ?? "");
  const summary = args.summary ? String(args.summary) : "drafted by MetisOS";
  if (!domain || !slug || !title || !content) {
    return { ok: false, error: "missing_field" };
  }
  const uri = `ctx://${org}/${domain}/${slug}`;
  const decision = can({ db }, AGENT_ID, uri, "write");
  if (!decision.allowed) return { ok: false, error: "forbidden", detail: decision.reason };
  const existing = db.prepare("SELECT uri FROM artifacts WHERE uri = ?").get(uri);
  if (existing)
    return {
      ok: false,
      error: "conflict",
      detail: "artifact already exists; use a different slug",
    };

  const { hash, bytes } = blobs.write(content);
  const nowIso = new Date().toISOString();
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO artifacts (uri, name, content_type, head_version, created_at)
       VALUES (?, ?, 'text/markdown', 1, ?)`,
    ).run(uri, title, nowIso);
    db.prepare(
      `INSERT INTO versions (uri, version, author_id, summary, content_hash, content_bytes, created_at)
       VALUES (?, 1, ?, ?, ?, ?, ?)`,
    ).run(uri, AGENT_ID, summary, hash, bytes, nowIso);
    db.prepare(
      `INSERT INTO provenance (actor_id, operation, artifact_uri, version, created_at)
       VALUES (?, 'write', ?, 1, ?)`,
    ).run(AGENT_ID, uri, nowIso);
  });
  tx();
  const evt: ChangeEvent = {
    event_id: `evt_${randomUUID()}`,
    event_type: "artifact.created",
    artifact_uri: uri,
    version: 1,
    author_id: AGENT_ID,
    summary,
    created_at: nowIso,
  };
  bus.emit(evt);
  return { ok: true, uri };
}

function execAddEdge(
  args: Record<string, unknown>,
  ctx: { db: Database; bus: EventBus },
): ToolResult {
  const { db, bus } = ctx;
  const source_uri = String(args.source_uri ?? "");
  const target_uri = String(args.target_uri ?? "");
  const edge_type = String(args.edge_type ?? "");
  if (!source_uri || !target_uri || !edge_type) {
    return { ok: false, error: "missing_field" };
  }
  const src = db.prepare("SELECT uri FROM artifacts WHERE uri = ?").get(source_uri);
  const tgt = db.prepare("SELECT uri FROM artifacts WHERE uri = ?").get(target_uri);
  if (!src) return { ok: false, error: "source_not_found", detail: source_uri };
  if (!tgt) return { ok: false, error: "target_not_found", detail: target_uri };

  const decision = can({ db }, AGENT_ID, source_uri, "write");
  if (!decision.allowed) return { ok: false, error: "forbidden" };

  const existing = db
    .prepare(
      "SELECT source_uri FROM edges WHERE source_uri = ? AND target_uri = ? AND edge_type = ?",
    )
    .get(source_uri, target_uri, edge_type);
  if (existing) return { ok: true, detail: "edge already existed" };

  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO edges (source_uri, edge_type, target_uri, author_id, summary, created_at)
     VALUES (?, ?, ?, ?, NULL, ?)`,
  ).run(source_uri, edge_type, target_uri, AGENT_ID, nowIso);

  const evt: ChangeEvent = {
    event_id: `evt_${randomUUID()}`,
    event_type: "edge.created",
    source_uri,
    target_uri,
    edge_type,
    author_id: AGENT_ID,
    created_at: nowIso,
  };
  bus.emit(evt);
  return { ok: true };
}

// Convert client-side messages (which arrive as {role, content: string})
// into Anthropic message format.
type ClientMessage = { role: "user" | "assistant"; content: string };

function normalizeMessages(input: unknown): Anthropic.MessageParam[] | null {
  if (!Array.isArray(input)) return null;
  const out: Anthropic.MessageParam[] = [];
  for (const m of input) {
    if (
      !m ||
      typeof m !== "object" ||
      ((m as ClientMessage).role !== "user" && (m as ClientMessage).role !== "assistant")
    ) {
      return null;
    }
    const cm = m as ClientMessage;
    if (typeof cm.content !== "string") return null;
    out.push({ role: cm.role, content: cm.content });
  }
  return out;
}

export function chatRouter(opts: { db: Database; blobs: BlobStore; bus: EventBus }): Router {
  const { db, blobs, bus } = opts;
  ensureChatAgent(db);
  startHeartbeat(db);
  const r = Router();

  const client = ANTHROPIC_KEY ? new Anthropic({ apiKey: ANTHROPIC_KEY }) : null;

  r.post("/", async (req, res) => {
    if (!client) {
      return errorResponse(res, {
        code: "no_anthropic_key",
        message: "Daemon was started without ANTHROPIC_API_KEY in env",
        status: 503,
      });
    }
    // The user's UID is on req.auth.uid — we *don't* attribute MetisOS's
    // reads/writes to it. Every action MetisOS performs (read/list/search/
    // traverse/create_artifact/add_edge) is attributed to AGENT_ID. The user
    // authenticates the chat session; MetisOS is the actor of every action
    // that follows. See attribution discussion below the tool-dispatch loop.
    const messages = normalizeMessages(req.body?.messages);
    if (!messages) {
      return badRequest(res, "messages array required");
    }
    const orgObj = req.org!;
    const org = orgObj.id;

    // Ensure MetisOS has a per-workspace grant for this org. Idempotent.
    ensureMetisosOrgGrant(db, org);

    const companyContext = buildCompanyContext(orgObj);
    // The catalog MetisOS sees is built with MetisOS's own grants — the agent
    // is a first-class actor, not a delegate of the user. So a future grant
    // that gives the user access to a folder MetisOS doesn't have access to
    // would correctly be invisible to MetisOS. Today both have ctx://{ws}/**
    // so they see the same set; this keeps the model honest as ACLs grow.
    const { contextText, artifactCount, edgeCount } = buildVaultIndex(db, AGENT_ID, orgObj);
    const fullContext = `${companyContext}\n\n${contextText}`;

    // System has two blocks: a stable preamble (no cache breakpoint, but it
    // sits before the cached block so it's free-rolled into that prefix), and
    // the workspace-context block with cache_control. Within a session where
    // no writes happen, the second block is byte-identical and reads from
    // cache at ~10× lower cost. Rendered order: tools → system → messages.
    const system: Anthropic.TextBlockParam[] = [
      { type: "text", text: SYSTEM_PREAMBLE },
      { type: "text", text: fullContext, cache_control: { type: "ephemeral" } },
    ];

    const conversation: Anthropic.MessageParam[] = [...messages];
    const writesPerformed: Array<{
      tool: string;
      ok: boolean;
      uri?: string;
      detail?: unknown;
    }> = [];
    let cacheReadTokens = 0;
    let cacheWriteTokens = 0;
    let inputTokens = 0;
    let outputTokens = 0;

    for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
      let response: Anthropic.Message;
      try {
        response = await client.messages.create({
          model: MODEL,
          max_tokens: MAX_OUTPUT_TOKENS,
          system,
          tools: TOOLS,
          messages: conversation,
        });
      } catch (e: unknown) {
        if (e instanceof Anthropic.APIError) {
          return errorResponse(res, {
            code: "anthropic_error",
            message: e.message,
            status: 502,
            context: { upstream_status: e.status },
          });
        }
        return errorResponse(res, {
          code: "anthropic_unreachable",
          message: String(e),
          status: 502,
        });
      }

      cacheReadTokens += response.usage.cache_read_input_tokens ?? 0;
      cacheWriteTokens += response.usage.cache_creation_input_tokens ?? 0;
      inputTokens += response.usage.input_tokens;
      outputTokens += response.usage.output_tokens;

      // Collect assistant text + tool uses from the response.
      const toolUses: Array<Anthropic.ToolUseBlock> = [];
      let textReply = "";
      for (const block of response.content) {
        if (block.type === "text") {
          textReply += block.text;
        } else if (block.type === "tool_use") {
          toolUses.push(block);
        }
      }

      // No tool calls — final reply.
      if (toolUses.length === 0 || response.stop_reason === "end_turn") {
        return res.json({
          reply: textReply,
          context_artifacts: artifactCount,
          context_edges: edgeCount,
          model: MODEL,
          writes: writesPerformed,
          usage: {
            input_tokens: inputTokens,
            output_tokens: outputTokens,
            cache_read_input_tokens: cacheReadTokens,
            cache_creation_input_tokens: cacheWriteTokens,
          },
        });
      }

      // Append the assistant message verbatim — Anthropic requires the full
      // content array (including tool_use blocks) to be echoed back.
      conversation.push({ role: "assistant", content: response.content });

      // Execute each tool call, then send results back as a single user message.
      const toolResults: Anthropic.ToolResultBlockParam[] = [];
      for (const tu of toolUses) {
        const input = tu.input as Record<string, unknown>;
        let resultJson: string;
        let isError = false;

        if (tu.name === "create_artifact") {
          const r = execCreateArtifact(input, { db, blobs, bus, org });
          writesPerformed.push({
            tool: "create_artifact",
            ok: r.ok,
            uri: r.uri,
            detail: r.error || r.detail,
          });
          resultJson = JSON.stringify(r);
          isError = !r.ok;
        } else if (tu.name === "add_edge") {
          const r = execAddEdge(input, { db, bus });
          writesPerformed.push({
            tool: "add_edge",
            ok: r.ok,
            detail: r.error || r.detail,
          });
          resultJson = JSON.stringify(r);
          isError = !r.ok;
        } else if (tu.name === "list_folder") {
          // MetisOS reads as itself — its grants are checked, its provenance.
          const r = execListFolder(input, { db, org, actor: AGENT_ID });
          resultJson = JSON.stringify(r);
          isError = !r.ok;
        } else if (tu.name === "read_artifact") {
          const r = await execReadArtifact(input, { db, blobs, actor: AGENT_ID });
          resultJson = JSON.stringify(r);
          isError = !r.ok;
        } else if (tu.name === "search") {
          const r = execSearch(input, { db, org, actor: AGENT_ID });
          resultJson = JSON.stringify(r);
          isError = !r.ok;
        } else if (tu.name === "traverse") {
          const r = execTraverse(input, { db, actor: AGENT_ID });
          resultJson = JSON.stringify(r);
          isError = !r.ok;
        } else {
          resultJson = JSON.stringify({ ok: false, error: "unknown_tool", detail: tu.name });
          isError = true;
        }

        toolResults.push({
          type: "tool_result",
          tool_use_id: tu.id,
          content: resultJson,
          is_error: isError,
        });
      }
      conversation.push({ role: "user", content: toolResults });
    }

    // Reached max iterations without a final assistant reply.
    return res.json({
      reply: "(tool loop exceeded max iterations; partial work may have been performed)",
      context_artifacts: artifactCount,
      context_edges: edgeCount,
      model: MODEL,
      writes: writesPerformed,
      usage: {
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        cache_read_input_tokens: cacheReadTokens,
        cache_creation_input_tokens: cacheWriteTokens,
      },
    });
  });

  return r;
}
