// MCP smoke — drives `cv mcp` with a real MCP client over stdio and exercises
// the vault tools. Expects MCP_TEST_HOME to point at a HOME whose active profile
// is a running local vault (the runner sets this up with `cv init`).

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { resolve } from "node:path";

const HOME = process.env.MCP_TEST_HOME;
if (!HOME) { console.error("set MCP_TEST_HOME"); process.exit(2); }
const cliBin = resolve(process.cwd(), "dist/index.js");

let pass = 0, fail = 0;
function assert(c: boolean, m: string) { if (!c) { console.log("  ✗ " + m); fail++; } else { console.log("  ✓ " + m); pass++; } }
const dump = (x: unknown) => JSON.stringify(x);

const transport = new StdioClientTransport({
  command: "node",
  args: [cliBin, "mcp"],
  env: { ...process.env, HOME } as Record<string, string>,
});
const client = new Client({ name: "mcp-smoke", version: "1.0.0" });
await client.connect(transport);

const { tools } = await client.listTools();
const names = tools.map((t) => t.name);
assert(
  ["vault_search", "vault_read", "vault_list", "vault_catalog", "vault_neighborhood", "vault_write"].every((n) => names.includes(n)),
  `6 tools advertised: ${names.join(", ")}`,
);

const uri = "ctx://local/notes/mcp-test.md";
const w = await client.callTool({ name: "vault_write", arguments: { uri, name: "MCP Test", content: "# MCP\n\nWritten via MCP." } });
assert(dump(w).toLowerCase().includes("created"), "vault_write created an artifact");

const r = await client.callTool({ name: "vault_read", arguments: { uri } });
assert(dump(r).includes("Written via MCP"), "vault_read returns the content");

const l = await client.callTool({ name: "vault_list", arguments: {} });
assert(dump(l).includes("mcp-test.md"), "vault_list shows the new artifact");

const c = await client.callTool({ name: "vault_catalog", arguments: {} });
assert(dump(c).includes("notes"), "vault_catalog shows the notes space");

let searchOk = true;
try { await client.callTool({ name: "vault_search", arguments: { query: "MCP" } }); } catch { searchOk = false; }
assert(searchOk, "vault_search runs without error");

await client.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
