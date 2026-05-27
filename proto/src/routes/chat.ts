// /chat endpoint — conversational MetisOS agent backed by req.storage.
//
// Flow per user turn:
//   1. Ensure MetisOS actor exists in this workspace (idempotent).
//   2. Ensure MetisOS has read+write on ctx://{ws}/** in this workspace.
//   3. Build the workspace catalog via req.storage (works in SQLite + Mongo).
//   4. Send to Gemini on Vertex AI with the workspace-context block + tool defs.
//   5. Loop on functionCall blocks (max N) — tool dispatchers call req.storage.
//   6. Return final assistant text + writes performed.

import { Router } from "express";
import type { Database } from "better-sqlite3";
import { GoogleGenAI, Type } from "@google/genai";
import type { FunctionDeclaration, GenerateContentResponse } from "@google/genai";
import { BlobStore } from "../blobstore.js";
import { badRequest, errorResponse } from "../lib/errors.js";
import { EventBus } from "../events.js";
import { extractText, isExtractable } from "../extract.js";
import type { StorageProvider, SearchHit } from "../storage/types.js";
import type { WorkspaceCatalog, DeptCatalog, FolderCatalog } from "../storage/types.js";

const USE_VERTEX_AI = process.env.USE_VERTEX_AI !== "false";
const GCP_PROJECT =
  process.env.GCP_PROJECT_ID ||
  process.env.GCP_PROJECT ||
  process.env.GOOGLE_CLOUD_PROJECT ||
  "metisos-prod";
const GCP_LOCATION =
  process.env.GCP_LOCATION ||
  process.env.GOOGLE_CLOUD_LOCATION ||
  "global";
const MODEL = process.env.GEMINI_MODEL ?? "gemini-3.1-pro-preview";
const MAX_TOOL_ITERATIONS = 8;
const MAX_OUTPUT_TOKENS = 4096;
const AGENT_ID = "metisos";
const AGENT_NAME = "MetisOS";
const AGENT_DESCRIPTION = "Conversational MetisOS assistant grounded in the workspace.";

const SYSTEM_PREAMBLE = `You are MetisOS, an AI assistant inside an organization's Context Vault. The vault is the org's source of truth: every document, decision, customer call, contract, postmortem, and policy lives here as a typed, versioned, provenance-tracked artifact.

You navigate the vault like a researcher uses a library. The system prompt below contains the **catalog** — a small index of everything that exists, organized as workspace → departments → folders → docs. Each artifact has a card with its URI, name, headline (one-line self-introduction), doc_kind, word count, and incident edges. The catalog is your *map*; it is intentionally small.

You do NOT receive full document content in the prompt. When the catalog tells you a doc exists and its headline is relevant to the question, **call \`read_artifact(uri)\`** to fetch the body. When the user's question doesn't match anything obvious in the catalog, **call \`search(query)\`** to scan headlines, first paragraphs, and content. When you want to follow citations and related-works links, **call \`traverse(uri, hops)\`**.

You have six tools:
- \`list_folder(folder_path)\` — list the docs in a folder when the catalog only shows you counts. Use \`folder_path\` like \`engineering/auth-design\`.
- \`read_artifact(uri)\` — open one artifact and read its full content. Use this to cite specific facts.
- \`search(query, limit?, filters?)\` — hybrid keyword + semantic search across name + headline + first_paragraph + content. Returns ranked URIs with snippets.
- \`traverse(uri, hops?, edge_type?, direction?)\` — walk typed edges from an artifact to find related ones. Returns the local subgraph with cards (no bodies).
- \`create_artifact(domain, slug, title, content, summary?)\` — draft a new artifact when the user asks you to write something.
- \`add_edge(source_uri, target_uri, edge_type)\` — record a relationship between two existing artifacts.

Be concise and direct — short paragraphs or short bullets, not essays. Cite URIs when you reference an artifact. If the answer is not in the vault, say so plainly. Every write you perform is permanently recorded under your identity.

Edge types in this vault: \`cites\`, \`derives\`, \`supersedes\`, \`contains\`, \`implements\`, \`informed-by\`, \`flagged-for-review\`. Use them to trace decisions across departments.`;

type JsonSchema = {
  type?: string;
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: string[];
  minimum?: number;
  maximum?: number;
};

type ChatTool = {
  name: string;
  description: string;
  input_schema: JsonSchema;
};

type GeminiPart = {
  text?: string;
  functionCall?: { name?: string; args?: Record<string, unknown> };
  functionResponse?: { name?: string; response?: Record<string, unknown> };
};

type GeminiContent = {
  role: "user" | "model";
  parts: GeminiPart[];
};

const TOOLS: ChatTool[] = [
  {
    name: "list_folder",
    description: "List contents of a folder when the catalog only shows artifact counts. Use folder_path like 'engineering/auth-design'.",
    input_schema: {
      type: "object",
      properties: { folder_path: { type: "string" } },
      required: ["folder_path"],
    },
  },
  {
    name: "read_artifact",
    description: "Fetch the full content of one artifact by its ctx:// URI.",
    input_schema: {
      type: "object",
      properties: { uri: { type: "string" } },
      required: ["uri"],
    },
  },
  {
    name: "search",
    description: "Hybrid (keyword + semantic) search of the workspace. Returns ranked URIs with snippets.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 50 },
        dept: { type: "string" },
        folder: { type: "string" },
        doc_kind: { type: "string" },
      },
      required: ["query"],
    },
  },
  {
    name: "traverse",
    description: "BFS through typed edges from an origin URI. Returns nodes (lightweight cards) + edges.",
    input_schema: {
      type: "object",
      properties: {
        uri: { type: "string" },
        hops: { type: "integer", minimum: 1, maximum: 3 },
        edge_type: { type: "string" },
        direction: { type: "string", enum: ["outbound", "inbound", "both"] },
      },
      required: ["uri"],
    },
  },
  {
    name: "usc_query",
    description:
      "Cross-tier USC query. Use when the question involves time ('what happened last week'), location, " +
      "or evidence from multiple sources (org knowledge + operating-environment events). Pass temporal " +
      "{t_q, r_t} for time-windowed queries; tier filter for scoping. Today CV serves cognitive + agent " +
      "tiers; federation to Cascade (temporal) + Spatial Memory (spatial) lands in Phase 6. For pure " +
      "org-knowledge questions where time isn't relevant, prefer the simpler `search` tool.",
    input_schema: {
      type: "object",
      properties: {
        temporal: {
          type: "object",
          properties: {
            t_q: { type: "string", description: "ISO 8601 UTC timestamp" },
            r_t: { type: "number", description: "temporal radius in seconds" },
          },
          required: ["t_q", "r_t"],
        },
        tier: { type: "string", enum: ["cognitive", "temporal", "spatial", "agent"] },
        semantic_text: { type: "string", description: "free-text semantic query" },
        source_type: { type: "string", description: "filter by provenance source_type" },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
    },
  },
  {
    name: "create_artifact",
    description: "Create a new markdown artifact in this workspace. The URI is auto-built as ctx://{ws}/{domain}/{slug}.",
    input_schema: {
      type: "object",
      properties: {
        domain: { type: "string" },
        slug: { type: "string" },
        title: { type: "string" },
        content: { type: "string" },
        summary: { type: "string" },
      },
      required: ["domain", "slug", "title", "content"],
    },
  },
  {
    name: "add_edge",
    description: "Create a typed edge between two existing artifacts.",
    input_schema: {
      type: "object",
      properties: {
        source_uri: { type: "string" },
        target_uri: { type: "string" },
        edge_type: { type: "string" },
      },
      required: ["source_uri", "target_uri", "edge_type"],
    },
  },
];

function createGeminiClient(): GoogleGenAI | null {
  if (USE_VERTEX_AI) {
    return new GoogleGenAI({
      vertexai: true,
      project: GCP_PROJECT,
      location: GCP_LOCATION,
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({ apiKey });
}

function jsonSchemaToGemini(schema: JsonSchema | undefined): Record<string, unknown> {
  if (!schema) return { type: Type.OBJECT, properties: {} };

  const out: Record<string, unknown> = {};
  const type = schema.type?.toLowerCase();
  if (type) {
    out.type =
      type === "object" ? Type.OBJECT :
      type === "string" ? Type.STRING :
      type === "number" ? Type.NUMBER :
      type === "integer" ? Type.INTEGER :
      type === "boolean" ? Type.BOOLEAN :
      type === "array" ? Type.ARRAY :
      Type.STRING;
  }
  if (schema.description) out.description = schema.description;
  if (schema.required) out.required = schema.required;
  if (schema.enum) out.enum = schema.enum;
  if (schema.minimum != null) out.minimum = schema.minimum;
  if (schema.maximum != null) out.maximum = schema.maximum;
  if (schema.properties) {
    const props: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(schema.properties)) {
      props[key] = jsonSchemaToGemini(value);
    }
    out.properties = props;
  }
  if (schema.items) out.items = jsonSchemaToGemini(schema.items);
  return out;
}

function toolToFunctionDeclaration(tool: ChatTool): FunctionDeclaration {
  return {
    name: tool.name,
    description: tool.description,
    parameters: jsonSchemaToGemini(tool.input_schema),
  };
}

const FUNCTION_DECLARATIONS = TOOLS.map(toolToFunctionDeclaration);

function extractFunctionCalls(response: GenerateContentResponse): Array<{ name: string; args: Record<string, unknown> }> {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const parts = response.candidates?.[0]?.content?.parts as GeminiPart[] | undefined;
  for (const part of parts ?? []) {
    if (part.functionCall?.name) {
      calls.push({
        name: part.functionCall.name,
        args: part.functionCall.args ?? {},
      });
    }
  }
  const topLevel = (response as GenerateContentResponse & {
    functionCalls?: Array<{ name?: string; args?: Record<string, unknown> }>;
  }).functionCalls;
  if (calls.length === 0 && topLevel?.length) {
    for (const call of topLevel) {
      if (call.name) calls.push({ name: call.name, args: call.args ?? {} });
    }
  }
  return calls;
}

function modelContentFromResponse(response: GenerateContentResponse): GeminiContent {
  const content = response.candidates?.[0]?.content as GeminiContent | undefined;
  if (content?.parts?.length) return { role: "model", parts: content.parts };
  return { role: "model", parts: [{ text: response.text ?? "" }] };
}

function vertexErrorStatus(e: unknown): number {
  const status = (e as { status?: number; code?: number })?.status ?? (e as { status?: number; code?: number })?.code;
  return typeof status === "number" && status >= 400 && status < 600 ? status : 502;
}

type ToolResult = { ok: boolean; uri?: string; error?: string; detail?: unknown };

interface ArtifactCard {
  uri: string;
  name: string;
  headline: string | null;
  first_paragraph: string | null;
  doc_kind: string;
  word_count: number | null;
  content_type: string;
  head_version: number;
  byte_count: number;
  created_at: string;
  updated_at: string;
  edges: { outbound: Array<{ type: string; target_uri: string }>; inbound: Array<{ type: string; source_uri: string }> };
}

// Idempotent per-workspace MetisOS setup. Called per request — cheap upserts.
async function ensureMetisosForWorkspace(storage: StorageProvider, orgId: string): Promise<void> {
  await storage.upsertActor(orgId, {
    actor_id: AGENT_ID,
    actor_type: "operator",
    name: AGENT_NAME,
    agent_class: null,
  }, /* heartbeat */ true);
  await storage.ensureGrant(orgId, AGENT_ID, `ctx://${orgId}/**`, ["read", "write"]);
}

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
  if (org.description?.trim()) sections.push(`Workspace description: ${org.description.trim()}`);
  if (org.aboutMission?.trim()) sections.push(`=== ABOUT THIS ORGANIZATION ===\n${org.aboutMission.trim()}`);
  if (org.voiceConventions?.trim()) sections.push(`=== VOICE & CONVENTIONS ===\n${org.voiceConventions.trim()}`);
  if (org.glossary?.trim()) sections.push(`=== GLOSSARY ===\n${org.glossary.trim()}`);
  if (org.extraMarkdown?.trim()) sections.push(`=== ADDITIONAL CONTEXT ===\n${org.extraMarkdown.trim()}`);
  return sections.join("\n\n");
}

async function buildVaultIndex(
  storage: StorageProvider,
  actor: string,
  orgObj: { id: string; name: string; description?: string; aboutMission?: string; voiceConventions?: string; glossary?: string; extraMarkdown?: string },
): Promise<{ contextText: string; artifactCount: number; edgeCount: number }> {
  const ws: WorkspaceCatalog = await storage.getWorkspaceCatalog(orgObj.id, actor, {
    name: orgObj.name,
    description: orgObj.description,
    aboutMission: orgObj.aboutMission,
    voiceConventions: orgObj.voiceConventions,
    glossary: orgObj.glossary,
    extraMarkdown: orgObj.extraMarkdown,
  });

  const lines: string[] = [];
  lines.push(`=== WORKSPACE: ${ws.workspace.name} ===`);
  lines.push(`${ws.artifact_count} artifacts across ${ws.departments.length} departments, ${ws.edge_count} typed edges.`);
  lines.push("");
  lines.push("Departments (browse with list_folder('<dept>') for folder details):");
  for (const d of ws.departments) {
    const desc = d.description ? ` — ${d.description}` : "";
    lines.push(`  • ${d.name} (${d.artifact_count} artifacts, ${d.folder_count} folders)${desc}`);
  }
  lines.push("");

  for (const d of ws.departments) {
    const dc: DeptCatalog = await storage.getDeptCatalog(orgObj.id, actor, d.name);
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
      for (const a of dc.artifacts) lines.push(formatCard(a));
    }
    lines.push("");
  }

  return { contextText: lines.join("\n"), artifactCount: ws.artifact_count, edgeCount: ws.edge_count };
}

function formatCard(a: ArtifactCard): string {
  const out: string[] = [];
  out.push(`    - ${a.uri}`);
  const meta: string[] = [`${a.doc_kind}`];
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

// ─── Tool dispatchers (storage-backed) ────────────────────────────────────

async function execListFolder(
  args: Record<string, unknown>,
  ctx: { storage: StorageProvider; org: string; actor: string },
): Promise<{ ok: boolean; folder?: FolderCatalog | null; error?: string; detail?: unknown }> {
  const folder_path = String(args.folder_path ?? "");
  if (!folder_path) return { ok: false, error: "missing_field" };
  const cat = await ctx.storage.getFolderCatalog(ctx.org, ctx.actor, folder_path);
  if (!cat) return { ok: false, error: "not_found", detail: folder_path };
  return { ok: true, folder: cat };
}

async function execReadArtifact(
  args: Record<string, unknown>,
  ctx: { storage: StorageProvider; org: string; actor: string },
): Promise<{ ok: boolean; artifact?: { uri: string; name: string; content_type: string; head_version: number }; content?: string; truncated?: boolean; error?: string; detail?: unknown }> {
  const uri = String(args.uri ?? "");
  if (!uri) return { ok: false, error: "missing_field" };
  const decision = await ctx.storage.can(ctx.org, ctx.actor, uri, "read");
  if (!decision.allowed) return { ok: false, error: "forbidden", detail: decision.reason };

  const art = await ctx.storage.getArtifact(ctx.org, uri);
  if (!art) return { ok: false, error: "not_found" };
  const ver = await ctx.storage.getVersion(ctx.org, uri, art.head_version);
  if (!ver) return { ok: false, error: "version_not_found" };

  let content = "";
  if (ver.text_extract && ver.text_extract.length > 0) {
    content = ver.text_extract;
  } else if (art.content_type.startsWith("text/")) {
    const buf = await ctx.storage.readBlob(ctx.org, ver.content_hash);
    content = buf ? buf.toString("utf8") : "";
  } else if (isExtractable(art.content_type)) {
    const buf = await ctx.storage.readBlob(ctx.org, ver.content_hash);
    if (buf) {
      const extracted = await extractText(art.content_type, buf);
      if (extracted) {
        content = extracted;
        await ctx.storage.updateVersionMetadata(ctx.org, uri, art.head_version, { text_extract: extracted });
      }
    }
  }

  const MAX = 16_000;
  let truncated = false;
  if (content.length > MAX) {
    content = content.slice(0, MAX) + "\n\n…[truncated; full doc is " + content.length + " chars]";
    truncated = true;
  }

  await ctx.storage.recordProvenance(ctx.org, {
    actor_id: ctx.actor, operation: "read", artifact_uri: uri, version: art.head_version, downstream_uri: null,
  });

  return {
    ok: true,
    artifact: { uri: art.uri, name: art.name, content_type: art.content_type, head_version: art.head_version },
    content,
    truncated,
  };
}

async function execSearch(
  args: Record<string, unknown>,
  ctx: { storage: StorageProvider; org: string; actor: string },
): Promise<{ ok: boolean; hits?: SearchHit[]; total?: number; error?: string; detail?: unknown }> {
  const query = String(args.query ?? "").trim();
  if (!query) return { ok: false, error: "missing_field" };
  const limit = Math.min(Math.max(1, Number(args.limit ?? 10)), 50);
  const dept = args.dept ? String(args.dept) : undefined;
  const doc_kind = args.doc_kind ? String(args.doc_kind) : undefined;
  try {
    const hits = await ctx.storage.search(ctx.org, { query, mode: undefined, dept, doc_kind, limit, actorId: ctx.actor });
    return { ok: true, total: hits.length, hits };
  } catch (e) {
    return { ok: false, error: "search_failed", detail: (e as Error).message };
  }
}

interface NeighborhoodResult {
  origin_uri: string;
  hops: number;
  nodes: Array<{ uri: string; name: string; headline: string | null; doc_kind: string; distance_from_origin: number }>;
  edges: Array<{ source_uri: string; target_uri: string; type: string; distance_from_origin: number }>;
  truncated?: boolean;
}

async function execTraverse(
  args: Record<string, unknown>,
  ctx: { storage: StorageProvider; org: string; actor: string },
): Promise<{ ok: boolean; result?: NeighborhoodResult; error?: string; detail?: unknown }> {
  const origin = String(args.uri ?? "");
  if (!origin) return { ok: false, error: "missing_field" };
  const decision = await ctx.storage.can(ctx.org, ctx.actor, origin, "read");
  if (!decision.allowed) return { ok: false, error: "forbidden", detail: decision.reason };

  const hops = Math.min(Math.max(1, Number(args.hops ?? 1)), 3);
  const direction = (args.direction ? String(args.direction) : "both") as "outbound" | "inbound" | "both";
  const edgeTypeFilter = args.edge_type ? String(args.edge_type) : null;

  const MAX_NODES = 64;
  const nodes = new Map<string, { distance: number }>([[origin, { distance: 0 }]]);
  const edges: Array<{ source_uri: string; target_uri: string; type: string; distance_from_origin: number }> = [];
  let frontier = [origin];
  let truncated = false;

  for (let h = 0; h < hops && !truncated; h++) {
    const next: string[] = [];
    for (const u of frontier) {
      if (nodes.size >= MAX_NODES) { truncated = true; break; }
      const both: Array<{ source_uri: string; target_uri: string; edge_type: string; pickOther: (e: { source_uri: string; target_uri: string }) => string }> = [];
      if (direction === "outbound" || direction === "both") {
        for (const e of await ctx.storage.getOutgoingEdges(ctx.org, u)) {
          both.push({ ...e, pickOther: (x) => x.target_uri });
        }
      }
      if (direction === "inbound" || direction === "both") {
        for (const e of await ctx.storage.getIncomingEdges(ctx.org, u)) {
          both.push({ ...e, pickOther: (x) => x.source_uri });
        }
      }
      for (const e of both) {
        if (edgeTypeFilter && e.edge_type !== edgeTypeFilter) continue;
        const okS = await ctx.storage.can(ctx.org, ctx.actor, e.source_uri, "read");
        if (!okS.allowed) continue;
        const okT = await ctx.storage.can(ctx.org, ctx.actor, e.target_uri, "read");
        if (!okT.allowed) continue;
        edges.push({ source_uri: e.source_uri, target_uri: e.target_uri, type: e.edge_type, distance_from_origin: h + 1 });
        const other = e.pickOther(e);
        if (!nodes.has(other)) {
          nodes.set(other, { distance: h + 1 });
          next.push(other);
          if (nodes.size >= MAX_NODES) { truncated = true; break; }
        }
      }
      if (truncated) break;
    }
    frontier = next;
  }

  const cards: NeighborhoodResult["nodes"] = [];
  for (const uri of nodes.keys()) {
    const a = await ctx.storage.getArtifact(ctx.org, uri);
    if (!a) continue;
    const v = await ctx.storage.getVersion(ctx.org, uri, a.head_version);
    cards.push({
      uri: a.uri,
      name: a.name,
      headline: v?.headline ?? null,
      doc_kind: v?.doc_kind ?? "document",
      distance_from_origin: nodes.get(uri)?.distance ?? 0,
    });
  }
  return { ok: true, result: { origin_uri: origin, hops, nodes: cards, edges, truncated } };
}

async function execCreateArtifact(
  args: Record<string, unknown>,
  ctx: { storage: StorageProvider; org: string },
): Promise<ToolResult> {
  const domain = String(args.domain ?? "");
  const slug = String(args.slug ?? "");
  const title = String(args.title ?? "");
  const content = String(args.content ?? "");
  const summary = args.summary ? String(args.summary) : "drafted by MetisOS";
  if (!domain || !slug || !title || !content) return { ok: false, error: "missing_field" };
  const uri = `ctx://${ctx.org}/${domain}/${slug}`;
  const decision = await ctx.storage.can(ctx.org, AGENT_ID, uri, "write");
  if (!decision.allowed) return { ok: false, error: "forbidden", detail: decision.reason };
  if (await ctx.storage.artifactExists(ctx.org, uri)) {
    return { ok: false, error: "conflict", detail: "artifact already exists; use a different slug" };
  }
  void summary;
  await ctx.storage.commitWrite(ctx.org, {
    uri,
    content: Buffer.from(content, "utf8"),
    contentType: "text/markdown",
    authorId: AGENT_ID,
    create: { name: title },
  });
  return { ok: true, uri };
}

async function execAddEdge(
  args: Record<string, unknown>,
  ctx: { storage: StorageProvider; org: string },
): Promise<ToolResult> {
  const source_uri = String(args.source_uri ?? "");
  const target_uri = String(args.target_uri ?? "");
  const edge_type = String(args.edge_type ?? "");
  if (!source_uri || !target_uri || !edge_type) return { ok: false, error: "missing_field" };

  if (!(await ctx.storage.artifactExists(ctx.org, source_uri))) return { ok: false, error: "source_not_found", detail: source_uri };
  if (!(await ctx.storage.artifactExists(ctx.org, target_uri))) return { ok: false, error: "target_not_found", detail: target_uri };

  const decision = await ctx.storage.can(ctx.org, AGENT_ID, source_uri, "write");
  if (!decision.allowed) return { ok: false, error: "forbidden" };

  await ctx.storage.createEdge(ctx.org, {
    source_uri, target_uri, edge_type,
    author_id: AGENT_ID, summary: null, created_at: new Date().toISOString(),
  });
  return { ok: true };
}

type ClientMessage = { role: "user" | "assistant"; content: string };

function normalizeMessages(input: unknown): GeminiContent[] | null {
  if (!Array.isArray(input)) return null;
  const out: GeminiContent[] = [];
  for (const m of input) {
    if (!m || typeof m !== "object" ||
        ((m as ClientMessage).role !== "user" && (m as ClientMessage).role !== "assistant")) {
      return null;
    }
    const cm = m as ClientMessage;
    if (typeof cm.content !== "string") return null;
    out.push({
      role: cm.role === "assistant" ? "model" : "user",
      parts: [{ text: cm.content }],
    });
  }
  return out;
}

export function chatRouter(_opts: { db: Database; blobs: BlobStore; bus: EventBus }): Router {
  const r = Router();
  const client = createGeminiClient();
  void AGENT_DESCRIPTION; // metadata used in admin views; not surfaced here

  r.post("/", async (req, res) => {
    if (!client) {
      return errorResponse(res, {
        code: "no_gemini_credentials",
        message: "Daemon was started with USE_VERTEX_AI=false but no GEMINI_API_KEY is configured",
        status: 503,
      });
    }
    const messages = normalizeMessages(req.body?.messages);
    if (!messages) return badRequest(res, "messages array required");

    const orgObj = req.org!;
    const org = orgObj.id;
    const storage = req.storage;

    await ensureMetisosForWorkspace(storage, org);

    const companyContext = buildCompanyContext(orgObj);
    const { contextText, artifactCount, edgeCount } = await buildVaultIndex(storage, AGENT_ID, orgObj);
    const fullContext = `${companyContext}\n\n${contextText}`;

    const systemInstruction = `${SYSTEM_PREAMBLE}\n\n${fullContext}`;

    const conversation: GeminiContent[] = [...messages];
    const writesPerformed: Array<{ tool: string; ok: boolean; uri?: string; detail?: unknown }> = [];
    let cacheReadTokens = 0, cacheWriteTokens = 0, inputTokens = 0, outputTokens = 0;

    for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
      let response: GenerateContentResponse;
      try {
        response = await client.models.generateContent({
          model: MODEL,
          contents: conversation,
          config: {
            systemInstruction,
            maxOutputTokens: MAX_OUTPUT_TOKENS,
            tools: [{ functionDeclarations: FUNCTION_DECLARATIONS }],
          },
        });
      } catch (e: unknown) {
        return errorResponse(res, {
          code: "vertex_gemini_error",
          message: e instanceof Error ? e.message : String(e),
          status: vertexErrorStatus(e),
          context: { provider: "vertex", project: GCP_PROJECT, location: GCP_LOCATION, model: MODEL },
        });
      }

      const usage = response.usageMetadata;
      cacheReadTokens += usage?.cachedContentTokenCount ?? 0;
      cacheWriteTokens += 0;
      inputTokens += usage?.promptTokenCount ?? 0;
      outputTokens += usage?.candidatesTokenCount ?? 0;

      const toolUses = extractFunctionCalls(response);
      const textReply = response.text ?? "";

      if (toolUses.length === 0) {
        return res.json({
          reply: textReply,
          context_artifacts: artifactCount,
          context_edges: edgeCount,
          model: MODEL,
          writes: writesPerformed,
          usage: {
            input_tokens: inputTokens, output_tokens: outputTokens,
            cache_read_input_tokens: cacheReadTokens,
            cache_creation_input_tokens: cacheWriteTokens,
          },
        });
      }

      conversation.push(modelContentFromResponse(response));

      const toolResults: GeminiPart[] = [];
      for (const tu of toolUses) {
        const input = tu.args;
        let resultJson: string, isError = false;
        if (tu.name === "create_artifact") {
          const rr = await execCreateArtifact(input, { storage, org });
          writesPerformed.push({ tool: "create_artifact", ok: rr.ok, uri: rr.uri, detail: rr.error || rr.detail });
          resultJson = JSON.stringify(rr); isError = !rr.ok;
        } else if (tu.name === "add_edge") {
          const rr = await execAddEdge(input, { storage, org });
          writesPerformed.push({ tool: "add_edge", ok: rr.ok, detail: rr.error || rr.detail });
          resultJson = JSON.stringify(rr); isError = !rr.ok;
        } else if (tu.name === "list_folder") {
          const rr = await execListFolder(input, { storage, org, actor: AGENT_ID });
          resultJson = JSON.stringify(rr); isError = !rr.ok;
        } else if (tu.name === "read_artifact") {
          const rr = await execReadArtifact(input, { storage, org, actor: AGENT_ID });
          resultJson = JSON.stringify(rr); isError = !rr.ok;
        } else if (tu.name === "search") {
          const rr = await execSearch(input, { storage, org, actor: AGENT_ID });
          resultJson = JSON.stringify(rr); isError = !rr.ok;
        } else if (tu.name === "traverse") {
          const rr = await execTraverse(input, { storage, org, actor: AGENT_ID });
          resultJson = JSON.stringify(rr); isError = !rr.ok;
        } else if (tu.name === "usc_query") {
          try {
            const hits = await storage.uscQuery(org, {
              actorId: AGENT_ID,
              temporal: (input.temporal as { t_q: string; r_t: number } | undefined),
              tier: input.tier as "cognitive" | "temporal" | "spatial" | "agent" | undefined,
              semantic_text: input.semantic_text ? String(input.semantic_text) : undefined,
              source_type: input.source_type ? String(input.source_type) : undefined,
              limit: input.limit ? Number(input.limit) : undefined,
            });
            resultJson = JSON.stringify({ ok: true, hits, total: hits.length });
            isError = false;
          } catch (e) {
            resultJson = JSON.stringify({ ok: false, error: "usc_query_failed", detail: (e as Error).message });
            isError = true;
          }
        } else {
          resultJson = JSON.stringify({ ok: false, error: "unknown_tool", detail: tu.name });
          isError = true;
        }
        toolResults.push({
          functionResponse: {
            name: tu.name,
            response: isError ? { error: resultJson } : { result: resultJson },
          },
        });
      }
      conversation.push({ role: "user", parts: toolResults });
    }

    return res.json({
      reply: "(tool loop exceeded max iterations; partial work may have been performed)",
      context_artifacts: artifactCount,
      context_edges: edgeCount,
      model: MODEL,
      writes: writesPerformed,
      usage: {
        input_tokens: inputTokens, output_tokens: outputTokens,
        cache_read_input_tokens: cacheReadTokens,
        cache_creation_input_tokens: cacheWriteTokens,
      },
    });
  });

  return r;
}
