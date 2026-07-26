// `cv mcp` — expose the active vault over the Model Context Protocol (stdio) so
// any MCP client (Claude Desktop / Claude Code, Cursor, …) can read and write it
// natively. Works against whatever profile is active: a local vault (cv init) or
// a cloud workspace (cv login).
//
// IMPORTANT: in stdio mode, stdout IS the JSON-RPC channel. This command must
// never write to stdout (no banners, no console.log) — diagnostics go to stderr.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { getClient } from "../lib/client.js";
import { getActiveCredential } from "../lib/config.js";

function text(s: string) {
  return { content: [{ type: "text" as const, text: s }] };
}

export async function mcpCommand(): Promise<void> {
  const cred = getActiveCredential();
  if (!cred) {
    process.stderr.write("No active vault. Run `cv init` (local) or `cv login` (cloud) first.\n");
    process.exit(1);
  }
  const client = getClient(); // SDK bound to the active profile
  const where = cred.kind === "local" ? `local vault (${cred.daemon_base})` : `workspace ${cred.org_id}`;
  process.stderr.write(`[cv mcp] serving ${where} over stdio\n`);

  const server = new McpServer({ name: "contextvault", version: "0.6.1" });

  server.tool(
    "vault_search",
    "Search the context vault for relevant documents. Returns ranked hits, each with a ctx:// URI you can pass to vault_read.",
    {
      query: z.string().describe("What to search for"),
      limit: z.number().optional().describe("Max hits to return"),
    },
    async ({ query, limit }) => {
      const res = await client.search.query(limit ? { q: query, limit } : { q: query });
      const hits = (res as { hits?: Array<{ uri?: string; name?: string; headline?: string; snippet?: string }> }).hits ?? [];
      if (hits.length === 0) return text(`No results for "${query}".`);
      const lines = hits.map((h) => `📄 ${h.uri ?? "?"}  ${h.name ?? h.headline ?? ""}${h.snippet ? `\n    ${h.snippet}` : ""}`);
      return text(`${hits.length} result(s). Call vault_read with a URI to fetch full content.\n\n${lines.join("\n")}`);
    },
  );

  server.tool(
    "vault_read",
    "Fetch the full content of one artifact by its ctx:// URI.",
    { uri: z.string().describe("The ctx:// URI of the artifact") },
    async ({ uri }) => {
      const res = await client.artifacts.get(uri);
      const a = (res as { artifact?: { name?: string }; content?: string }).artifact;
      const content = (res as { content?: string }).content ?? "";
      return text(`# ${a?.name ?? uri}\n${uri}\n\n${content}`);
    },
  );

  server.tool(
    "vault_list",
    "List artifacts in the vault (optionally within a department/folder). Each line is a complete URI for vault_read.",
    {
      domain: z.string().optional().describe("Optional top-level department/space to scope the list"),
      limit: z.number().optional().describe("Max items (default 100)"),
    },
    async ({ domain, limit }) => {
      const arts = await client.artifacts.list({ domain, limit });
      if (!arts.length) return text("The vault is empty.");
      return text(arts.map((a) => `📄 ${a.uri}  ${a.name ?? ""}`).join("\n"));
    },
  );

  server.tool(
    "vault_catalog",
    "Get the high-level structure of the vault: departments/spaces and their artifact counts.",
    {},
    async () => {
      const cat = await client.catalog.workspace();
      return text(JSON.stringify(cat, null, 2));
    },
  );

  server.tool(
    "vault_neighborhood",
    "Explore the typed-edge graph around an artifact (what it cites, derives from, etc.).",
    {
      uri: z.string().describe("Origin artifact URI"),
      hops: z.number().optional().describe("How many edge hops to traverse (1-3, default 1)"),
    },
    async ({ uri, hops }) => {
      const h = hops ? (Math.min(3, Math.max(1, Math.round(hops))) as 1 | 2 | 3) : undefined;
      const res = await client.artifacts.neighborhood(uri, h ? { hops: h } : undefined);
      return text(JSON.stringify(res, null, 2));
    },
  );

  server.tool(
    "vault_write",
    "Create a new artifact in the vault. Subject to the same permission policy as any write (agents may be restricted to create + revise-own).",
    {
      uri: z.string().describe("Target ctx:// URI (must not already exist)"),
      name: z.string().describe("Human-readable name"),
      content: z.string().describe("Document body (text/markdown)"),
      content_type: z.string().optional().describe("MIME type (default text/markdown)"),
    },
    async ({ uri, name, content, content_type }) => {
      const res = await client.artifacts.create({
        uri, name, content, content_type: content_type ?? "text/markdown",
      });
      const v = (res as { version?: number }).version;
      return text(`Created ${uri}${v ? ` (v${v})` : ""}.`);
    },
  );

  await server.connect(new StdioServerTransport());
  process.stderr.write("[cv mcp] connected. Tools: vault_search, vault_read, vault_list, vault_catalog, vault_neighborhood, vault_write\n");
}
