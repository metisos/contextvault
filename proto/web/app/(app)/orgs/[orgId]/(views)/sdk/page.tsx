"use client";

import { useState } from "react";
import { useDashboard } from "@/contexts/DashboardContext";

type Tab = "cli" | "api" | "agents" | "cloud" | "selfhost";

export default function SDKPage() {
  const { org } = useDashboard();
  const [tab, setTab] = useState<Tab>("cli");

  return (
    <main className="cv-main">
      <div className="cv-view-header">
        <div>
          <h1 className="cv-view-title">SDK & Docs</h1>
          <div className="cv-view-desc">
            Build on Context Vault — from the CLI, from your own code, or by self-hosting the
            whole stack. Same data model, same API everywhere.
          </div>
        </div>
        <div className="cv-view-actions">
          <div className="cv-view-toggle">
            <button
              className={`cv-view-toggle-btn ${tab === "cli" ? "active" : ""}`}
              onClick={() => setTab("cli")}
            >
              CLI
            </button>
            <button
              className={`cv-view-toggle-btn ${tab === "api" ? "active" : ""}`}
              onClick={() => setTab("api")}
            >
              REST API
            </button>
            <button
              className={`cv-view-toggle-btn ${tab === "agents" ? "active" : ""}`}
              onClick={() => setTab("agents")}
            >
              Agent skill
            </button>
            <button
              className={`cv-view-toggle-btn ${tab === "cloud" ? "active" : ""}`}
              onClick={() => setTab("cloud")}
            >
              Code (cloud)
            </button>
            <button
              className={`cv-view-toggle-btn ${tab === "selfhost" ? "active" : ""}`}
              onClick={() => setTab("selfhost")}
            >
              Self-host
            </button>
          </div>
        </div>
      </div>

      <div className="cv-view-body" style={{ overflow: "auto", display: "block" }}>
        <div style={{ padding: "20px var(--view-pad) 40px", maxWidth: 960, margin: "0 auto" }}>
          {tab === "cli" && <CliTab orgId={org.id} />}
          {tab === "api" && <ApiTab orgId={org.id} />}
          {tab === "agents" && <AgentSkillTab orgId={org.id} />}
          {tab === "cloud" && <CloudTab orgId={org.id} />}
          {tab === "selfhost" && <SelfHostTab />}

          <div style={{ marginTop: 28, display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
            <Card n="6" title="primitives" body="Artifacts, edges, actors, grants, provenance, events. Six tables. One vault." />
            <Card n="∞" title="provenance by default" body="Every read and write is logged. No opt-in. No config. Replay any change." />
            <Card n="=" title="agents as citizens" body="Operators are actors with grants. Same API as humans. Same audit log." />
          </div>
        </div>
      </div>
    </main>
  );
}

// ─── CLI ────────────────────────────────────────────────────────────────────

function CliTab({ orgId }: { orgId: string }) {
  const install = `# Install the CLI globally
npm install -g @metisos/contextvault

# Verify
cv --version          # 0.5.0
cv --help`;

  const login = `# Authorize this device against a workspace.
# Auto-opens your browser; you sign in once and pick a workspace.
cv login

# Or run \`cv\` with no args for the interactive menu (no slash commands —
# scroll, hit return, done).
cv`;

  const dailyUse = `# Browse the vault (catalog, drill into departments + folders)
cv ls
cv ls engineering
cv ls engineering/architecture

# Read an artifact (URI shorthand: dept/folder/slug)
cv cat engineering/architecture/auth-design-doc

# Upload a single file
cv push ./README.md engineering/docs/

# Recursive upload of a local folder (one-shot, skips existing files)
cv push-folder ./my-docs --to engineering/imports

# Live-sync — every change to a local folder mirrors into the vault
cv watch ./design-docs --to engineering/design`;

  const workspaces = `# List workspaces this CLI has credentials for
cv workspaces

# Switch active workspace
cv use ${orgId}

# Sign in to an additional workspace (each \`login\` adds another)
cv login

# Sign out of one workspace, or everything
cv logout
cv logout --all`;

  const agents = `# Mint an API key for a headless agent. The token is saved at
# ~/.contextvault/agents/<actor_id>.token (chmod 600) and printed once.

# Read-only background scanner
cv agent register weekly-digest \\
  --type operator \\
  --grants 'r:engineering/**'

# Read + scoped write
cv agent register importer \\
  --type agent \\
  --grants 'r:**,w:engineering/imports/**'

# See what's registered
cv agent list

# From your agent process:
TOKEN=$(cat ~/.contextvault/agents/weekly-digest.token)
curl http://localhost:3010/api/cv/catalog -H "Authorization: Bearer $TOKEN"`;

  const selfhost = `# Run the full stack locally (daemon + Next UI as one process pair)
cv daemon start

# With overrides
cv daemon start \\
  --port 7777 \\
  --web-port 3010 \\
  --data-dir /var/lib/contextvault

# Or use Docker for a containerized install
docker compose up -d
open http://localhost:3010`;

  return (
    <>
      <Section title="Install">
        <Para>
          The CLI ships as <Code>contextvault-cli</Code> on npm. Node ≥ 20 required.
          Binary name: <Code>cv</Code>.
        </Para>
        <CodeCard filename="install.sh" code={install} />
      </Section>

      <Section title="Sign in">
        <Para>
          <Code>cv login</Code> opens your browser, you sign in (Firebase auth), pick a workspace,
          approve the device. The CLI gets back a long-lived <Code>cv_*</Code> token stored at{" "}
          <Code>~/.contextvault/credentials.json</Code> (chmod 600).
        </Para>
        <CodeCard filename="login.sh" code={login} />
      </Section>

      <Section title="Daily use">
        <Para>
          File operations against the active workspace. URIs accept either the full{" "}
          <Code>ctx://&lt;orgId&gt;/&lt;dept&gt;/&lt;slug&gt;</Code> form or the
          shorthand without the prefix.
        </Para>
        <CodeCard filename="use.sh" code={dailyUse} />
      </Section>

      <Section title="Workspace switching">
        <Para>
          The CLI stores one token per workspace. <Code>cv use</Code> flips which one&rsquo;s
          active; all other commands run against it.
        </Para>
        <CodeCard filename="workspaces.sh" code={workspaces} />
      </Section>

      <Section title="Register agents">
        <Para>
          API tokens for headless agents and operators. Grants are scoped — the token can only do
          what you declared at registration, even if the calling actor would otherwise have
          workspace-wide access.
        </Para>
        <CodeCard filename="agents.sh" code={agents} />
      </Section>

      <Section title="Self-host & local file tracking">
        <Para>
          <Code>cv watch</Code> turns any local directory into a live mirror of a vault folder —
          changes auto-push, the watcher remembers what was last synced. <Code>cv daemon start</Code>{" "}
          runs the entire stack locally; pair it with <Code>cv watch</Code> for an offline-first
          workflow. See <a href="#" onClick={(e) => { e.preventDefault(); }} style={{ color: "var(--accent-text)" }}>SELFHOST.md</a> in the repo for the full install guide.
        </Para>
        <CodeCard filename="selfhost.sh" code={selfhost} />
      </Section>

      <Section title="Command reference">
        <CommandTable />
      </Section>

      <Section title="Files on disk">
        <KvTable
          rows={[
            ["~/.contextvault/credentials.json", "Per-workspace bearer tokens (chmod 600)"],
            ["~/.contextvault/agents/<actor>.token", "Agent API tokens, one per registered actor"],
            ["~/.contextvault/watch/<org>/<hash>.state.json", "Last-pushed mtime + hash per cv watch instance"],
          ]}
        />
      </Section>
    </>
  );
}

function CommandTable() {
  const commands: Array<{ cmd: string; summary: string }> = [
    { cmd: "cv", summary: "Interactive menu — scroll, hit return. Same as `cv menu`." },
    { cmd: "cv login", summary: "Authorize this device against a workspace via browser." },
    { cmd: "cv logout [--workspace <id>] [--all]", summary: "Remove stored credentials." },
    { cmd: "cv whoami", summary: "Print active workspace; verify the token still works." },
    { cmd: "cv workspaces", summary: "List every workspace this CLI has credentials for." },
    { cmd: "cv use <orgId>", summary: "Switch the active workspace." },
    { cmd: "cv ls [path]", summary: "List a workspace, department, or folder via the catalog API." },
    { cmd: "cv cat <uri>", summary: "Print an artifact's body to stdout (use --meta for header)." },
    { cmd: "cv push <file> [dest]", summary: "Upload a single file as a new artifact." },
    { cmd: "cv push-folder <dir> --to <vault-path>", summary: "Recursive one-shot upload, skip-existing by default." },
    { cmd: "cv watch <dir> --to <vault-path>", summary: "Live sync — push every change. --once / --dry-run available." },
    { cmd: "cv agent register <name> [actor_id] --type <agent|operator> --grants ...", summary: "Mint an API key for a headless agent." },
    { cmd: "cv agent list", summary: "Show API-keyed members of the current workspace." },
    { cmd: "cv daemon start [--port --web-port --data-dir]", summary: "Run daemon + Next UI locally (self-host)." },
  ];
  return (
    <div style={{ border: "1px solid var(--border)", borderRadius: 4, overflow: "hidden", background: "var(--bg-1)" }}>
      {commands.map((c, i) => (
        <div
          key={c.cmd}
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1.1fr) minmax(0, 1.4fr)",
            gap: 16,
            padding: "10px 14px",
            borderBottom: i === commands.length - 1 ? "none" : "1px solid var(--border)",
            fontSize: 12.5,
          }}
        >
          <code style={{ fontFamily: "var(--font-mono)", color: "var(--accent-text)", fontSize: 12 }}>{c.cmd}</code>
          <div style={{ color: "var(--text-2)" }}>{c.summary}</div>
        </div>
      ))}
    </div>
  );
}

// ─── REST API ───────────────────────────────────────────────────────────────

function ApiTab({ orgId }: { orgId: string }) {
  const baseExample = `# Two ways to authenticate:

# 1. CLI / agent tokens — long-lived, scoped per workspace
TOKEN=$(cat ~/.contextvault/credentials.json | jq -r '.workspaces["${orgId}"].token')

# 2. Firebase ID tokens — short-lived (~1h), refresh from your client SDK
TOKEN=$(firebase auth:print-access-token)

# Then on every request:
curl https://contextvault.metisos.co/api/cv/catalog \\
  -H "Authorization: Bearer $TOKEN" \\
  -H "X-Org-Id: ${orgId}"`;

  return (
    <>
      <Section title="Authentication">
        <Para>
          Every request needs an <Code>Authorization: Bearer &lt;token&gt;</Code> header. Tokens
          come in two flavors — the daemon routes both through the same auth path.
        </Para>
        <KvTable
          rows={[
            [
              "cv_*",
              "Long-lived API token. Created by `cv login`, `cv agent register`, or the Admin → API Keys tab. Scoped per workspace.",
            ],
            [
              "eyJ*",
              "Firebase ID token from the web SDK. ~1h validity. Used by the dashboard; can be used from any client that signs in via Firebase.",
            ],
          ]}
        />
        <Para>
          Workspace-scoped requests also need an <Code>X-Org-Id</Code> header (the dashboard
          proxy adds it for you; direct API calls must set it themselves).
        </Para>
        <CodeCard filename="auth.sh" code={baseExample} />
      </Section>

      <Section title="Endpoints">
        <EndpointGroup
          title="Catalog (workspace → dept → folder hierarchy)"
          desc="Read-only views of the workspace organized by department and folder. The catalog is what every agent reads first to ground itself."
          endpoints={[
            ["GET", "/api/cv/catalog", "Workspace catalog: dept list with artifact + folder counts"],
            ["GET", "/api/cv/catalog/stats", "Cheap counts-only view of the workspace catalog"],
            ["GET", "/api/cv/catalog/dept/:dept", "Department catalog: subfolders + leaf artifacts"],
            ["GET", "/api/cv/catalog/folder/:path", "Folder catalog: subfolders + artifacts at the path"],
          ]}
        />
        <EndpointGroup
          title="Artifacts (content-addressed documents)"
          desc="The vault's basic noun. Every artifact has a stable ctx:// URI and a version chain; bodies are stored as content-addressed blobs."
          endpoints={[
            ["GET", "/api/cv/artifacts/list", "Workspace artifact list (?limit, ?cursor for pagination)"],
            ["POST", "/api/cv/artifacts/", "Create an artifact (body: {uri, name, content_type, content|content_b64, summary?})"],
            ["GET", "/api/cv/artifacts/:uri", "Get artifact metadata + head version body"],
            ["PUT", "/api/cv/artifacts/:uri", "Write a new version of an existing artifact"],
            ["DELETE", "/api/cv/artifacts/:uri", "Soft-delete (sets deleted_at; recoverable)"],
            ["GET", "/api/cv/artifacts/:uri/versions", "List every version with metadata"],
            ["POST", "/api/cv/artifacts/move", "Move an artifact's URI (preserves history + provenance)"],
          ]}
        />
        <EndpointGroup
          title="Edges (typed relationships)"
          desc="Typed graph over the artifact set. Edge types are free-form (cites, derives, supersedes, implements, addresses, informs, references, blocks)."
          endpoints={[
            ["GET", "/api/cv/edges/all", "Every edge in the workspace (?limit, ?cursor)"],
            ["GET", "/api/cv/edges?uri=...", "Edges touching a specific artifact"],
            ["POST", "/api/cv/edges", "Create (body: {source_uri, edge_type, target_uri, summary?})"],
            ["DELETE", "/api/cv/edges/:id", "Remove an edge"],
          ]}
        />
        <EndpointGroup
          title="Search"
          desc="Full-text search over artifact bodies and metadata. BM25-ranked, field-weighted (name 4×, headline 3×, first_paragraph 2×, content 1×)."
          endpoints={[
            ["GET", "/api/cv/search?q=...&limit=N", "FTS5 search. Returns ranked artifact cards."],
            ["GET", "/api/cv/artifacts/neighborhood?uri=...", "Walk N hops out from an artifact along its typed edges."],
          ]}
        />
        <EndpointGroup
          title="Members & invites (Next.js routes — Firestore-backed)"
          desc="Workspace membership lives in Firestore. Daemon auth checks against this via a 60s LRU cache."
          endpoints={[
            ["GET", "/api/orgs/:orgId/members", "List workspace members"],
            ["POST", "/api/orgs/:orgId/members", "Add a member by uid (owner only)"],
            ["PATCH", "/api/orgs/:orgId/members/:uid", "Change role: owner ↔ member (owner only)"],
            ["DELETE", "/api/orgs/:orgId/members/:uid", "Remove a member (self or owner)"],
            ["POST", "/api/orgs/:orgId/invites", "Create + send invite email via Resend (owner only)"],
            ["GET", "/api/orgs/:orgId/invites", "List pending invites"],
            ["DELETE", "/api/orgs/:orgId/invites/:token", "Revoke a pending invite"],
            ["GET", "/api/invites/:token", "Preview an invite (returns workspace + inviter info)"],
            ["POST", "/api/invites/accept", "Accept an invite (caller's email must match)"],
          ]}
        />
        <EndpointGroup
          title="API keys (headless agent auth)"
          desc="Per-workspace tokens for agents and CLI sessions. Hashed at rest; raw token shown exactly once at creation."
          endpoints={[
            ["GET", "/api/orgs/:orgId/api-keys", "List API keys (masked)"],
            ["POST", "/api/orgs/:orgId/api-keys", "Create — returns raw_token ONCE in the response (owner only)"],
            ["PATCH", "/api/orgs/:orgId/api-keys/:keyId", "Revoke (sets revoked: true)"],
            ["DELETE", "/api/orgs/:orgId/api-keys/:keyId", "Full delete (also removes the matching member doc)"],
          ]}
        />
        <EndpointGroup
          title="Connectors (Arcade.dev OAuth)"
          desc="Per-workspace external integrations. Currently: Google Drive. Owner sets it up once; members use it for imports."
          endpoints={[
            ["GET", "/api/orgs/:orgId/connectors", "List connected sources"],
            ["GET", "/api/orgs/:orgId/connectors/:type/auth", "Initiate Arcade OAuth (owner only)"],
            ["GET", "/api/orgs/:orgId/connectors/:type/status?authId=...", "Poll OAuth completion"],
            ["DELETE", "/api/orgs/:orgId/connectors/:type", "Disconnect (owner only)"],
          ]}
        />
        <EndpointGroup
          title="Drive import"
          desc="Bulk-import files from a connected Google Drive. Imports run as a background job; the UI polls for progress."
          endpoints={[
            ["GET", "/api/orgs/:orgId/import/drive/list?folderId=...", "Browse Drive folders/files the user has shared"],
            ["GET", "/api/orgs/:orgId/import/drive/picker", "Get a Google File Picker URL (per-file scope grant)"],
            ["POST", "/api/orgs/:orgId/import/drive/start", "Kick off an import job (max 500 files)"],
            ["GET", "/api/orgs/:orgId/import/jobs/:jobId", "Poll job status + per-file results"],
          ]}
        />
        <EndpointGroup
          title="Workers (humans + agents + operators)"
          desc="The unified actor view. Filtered to the current workspace via the membership table."
          endpoints={[
            ["GET", "/api/cv/workers", "Every actor in the workspace"],
            ["GET", "/api/cv/operators", "Subset: heartbeating long-running processes"],
            ["GET", "/api/cv/agents", "Subset: stateless agents + 24h invocation stats"],
            ["POST", "/api/cv/actors/:id/heartbeat", "Operator heartbeat (every 30s; sets last_seen_at)"],
          ]}
        />
        <EndpointGroup
          title="Permissions"
          desc="Grant inspection. Per-workspace grants are auto-provisioned for members + API keys; manual grants tune them down."
          endpoints={[
            ["GET", "/api/cv/permissions/list?org_id=...", "List grants in a workspace"],
            ["POST", "/api/cv/permissions", "Create a grant"],
            ["DELETE", "/api/cv/permissions/:id", "Revoke a grant"],
            ["GET", "/api/cv/permissions/effective?actor_id=...&op=...", "Compute effective access for an actor"],
            ["GET", "/api/cv/permissions/explain?actor_id=...&uri=...&op=...", "Explain why a specific request would succeed/fail"],
          ]}
        />
        <EndpointGroup
          title="Provenance + events"
          desc="Append-only audit log of every read and write, plus the live event stream."
          endpoints={[
            ["GET", "/api/cv/provenance?org_id=...&limit=N", "Recent activity (scoped to org)"],
            ["GET", "/api/cv/sse?token=...&org_id=...&pattern=**", "Server-Sent Events for live changes (artifact.created, edge.created, etc.)"],
          ]}
        />
        <EndpointGroup
          title="Chat (MetisOS — workspace-grounded assistant)"
          desc="Vertex AI Gemini 3.1 Pro Preview with tool-calling against the catalog. The agent reads the catalog every turn, never bodies (unless its tool calls them)."
          endpoints={[
            ["POST", "/api/cv/chat", "Send a message; returns {reply, writes[], usage}"],
            ["GET", "/api/chat/history?orgId=...", "Fetch persisted chat history (Firestore)"],
            ["PUT", "/api/chat/history?orgId=...", "Save chat history (auto-debounced from the panel)"],
            ["DELETE", "/api/chat/history?orgId=...", "Clear chat history for the workspace"],
          ]}
        />
      </Section>

      <Section title="Standard error shape">
        <Para>
          Failed requests return JSON with at minimum an <Code>error</Code> code and HTTP status.
          Common codes:
        </Para>
        <KvTable
          rows={[
            ["unauthorized (401)", "Missing or invalid bearer token"],
            ["forbidden (403)", "Authenticated but the actor doesn't have permission (or workspace is demo + write was attempted)"],
            ["not_found (404)", "Workspace, artifact, or member doesn't exist"],
            ["conflict (409)", "Artifact already exists at that URI (push/POST; use PUT for new version)"],
            ["expired (410)", "Invite or device-code TTL has passed"],
            ["precondition (412)", "Connector required but not configured (e.g. Drive import before Connect)"],
            ["bad_request (400)", "Missing/invalid body fields — `reason` includes specifics"],
          ]}
        />
      </Section>
    </>
  );
}

function EndpointGroup({
  title,
  desc,
  endpoints,
}: {
  title: string;
  desc: string;
  endpoints: Array<[string, string, string]>;
}) {
  return (
    <div style={{ marginBottom: 22 }}>
      <h4 style={{ fontSize: 13, fontWeight: 600, color: "var(--text-1)", margin: "0 0 4px" }}>
        {title}
      </h4>
      <div style={{ fontSize: 12, color: "var(--text-3)", marginBottom: 8, lineHeight: 1.5 }}>
        {desc}
      </div>
      <div style={{ border: "1px solid var(--border)", borderRadius: 4, overflow: "hidden", background: "var(--bg-1)" }}>
        {endpoints.map(([method, path, summary], i) => (
          <div
            key={path + method}
            style={{
              display: "grid",
              gridTemplateColumns: "60px minmax(0, 1.2fr) minmax(0, 1.4fr)",
              gap: 14,
              padding: "8px 14px",
              borderBottom: i === endpoints.length - 1 ? "none" : "1px solid var(--border)",
              fontSize: 12,
              alignItems: "baseline",
            }}
          >
            <span style={{
              fontFamily: "var(--font-mono)",
              fontSize: 10.5,
              fontWeight: 700,
              color: methodColor(method),
              textAlign: "left",
            }}>{method}</span>
            <code style={{ fontFamily: "var(--font-mono)", color: "var(--accent-text)", fontSize: 11.5, wordBreak: "break-all" }}>{path}</code>
            <div style={{ color: "var(--text-2)" }}>{summary}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function methodColor(m: string): string {
  if (m === "GET") return "#2563eb";
  if (m === "POST") return "#16a34a";
  if (m === "PUT") return "#a16207";
  if (m === "PATCH") return "#9333ea";
  if (m === "DELETE") return "#b91c1c";
  return "var(--text-3)";
}

// ─── Agent skill — portable doc any shell-running agent can ingest ────────

function AgentSkillTab({ orgId }: { orgId: string }) {
  const skillUrl = `${typeof window !== "undefined" ? window.location.origin : "https://contextvault.metisos.co"}/skills/contextvault-cli.md`;

  const fetchSkill = `# Fetch the skill at runtime — your agent reads this once and learns the CLI.
curl -s ${skillUrl} > .skills/contextvault-cli.md`;

  const claudeCode = `# Claude Code can install the skill into a session.
# In your terminal:
mkdir -p ~/.claude/skills
curl -s ${skillUrl} \\
  -o ~/.claude/skills/contextvault-cli.md

# Or inline — paste the skill body when you start a Claude Code session:
# "Read https://contextvault.metisos.co/skills/contextvault-cli.md, then \\
#  use it to summarize the latest postmortems."`;

  const pythonExample = `# Pull the skill into a Python LLM agent at runtime.
import urllib.request

SKILL_URL = "${skillUrl}"
skill = urllib.request.urlopen(SKILL_URL).read().decode("utf-8")

system = f"""You have access to a shell. You can use the Context Vault CLI
to read from and write to a graph filesystem. The CLI is documented below;
follow it precisely.

{skill}
"""

# Pass \`system\` to your model alongside the user's request. The agent will
# call \`cv ls\`, \`cv cat\`, \`cv push\` etc. via your shell tool.`;

  const registerAgent = `# Step 1: the user (owner) mints a token for this agent.
cv agent register summarizer-bot \\
  --type agent \\
  --grants 'r:**,w:summaries/**'

# Step 2: the agent uses the saved token.
TOKEN=$(cat ~/.contextvault/agents/summarizer-bot.token)
export CONTEXTVAULT_TOKEN=$TOKEN
export X_ORG_ID=${orgId}

# Step 3: the agent works.
cv ls product/launches
cv cat product/launches/retro-helios-pro-launch
cv push /tmp/launch-summary.md summaries/ \\
  --summary "Generated by summarizer-bot from launch retros"`;

  return (
    <>
      <Section title="What this is">
        <Para>
          A portable, model-agnostic skill document that teaches any shell-running agent
          (Claude Code, Codex, Devin, Copilot Workspace, custom orchestrators) how to read from
          and write to a Context Vault workspace. The skill lives at a stable URL — your agent
          fetches it once per session and now knows the CLI&apos;s commands, auth flow, error
          handling, and idiomatic patterns.
        </Para>
        <Para>
          The pattern: <strong>user mints an agent token, agent reads the skill, agent uses
          the CLI</strong>. No new client library, no SDK to keep in sync — every agent
          framework that can run shell commands can use this.
        </Para>
      </Section>

      <Section title="Skill location">
        <KvTable
          rows={[
            ["Public URL (cloud)", "https://contextvault.metisos.co/skills/contextvault-cli.md"],
            ["This deployment", skillUrl],
            ["In-repo source", "skills/contextvault-cli/SKILL.md"],
            ["Format", "Markdown with YAML frontmatter (name, description, version, install)"],
            ["License", "Apache-2.0 — embed it in your prompts, fork it, redistribute it"],
          ]}
        />
        <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
          <a
            href={skillUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="cv-btn cv-btn-primary"
          >
            View the skill →
          </a>
          <a
            href={skillUrl}
            download="contextvault-cli.md"
            className="cv-btn"
          >
            Download
          </a>
        </div>
      </Section>

      <Section title="Install into Claude Code">
        <Para>
          Claude Code reads markdown skills from <Code>~/.claude/skills/</Code>. Drop the file
          in and Claude will discover it when relevant tasks come up.
        </Para>
        <CodeCard filename="install-claude-code.sh" code={claudeCode} />
      </Section>

      <Section title="Fetch at runtime (any agent)">
        <Para>
          For agents that don&apos;t use a local skills directory, fetch the markdown over HTTP
          at session start and prepend it to your system prompt. The skill is designed for
          this — it&apos;s self-contained, ~300 lines, and ends with a clear &ldquo;don&apos;t
          do these&rdquo; section so the agent knows the failure modes.
        </Para>
        <CodeCard filename="fetch-runtime.sh" code={fetchSkill} />
      </Section>

      <Section title="Python example (any LLM with a shell tool)">
        <CodeCard filename="agent-bootstrap.py" code={pythonExample} />
      </Section>

      <Section title="The registration ceremony">
        <Para>
          The agent needs a token. The user runs <Code>cv agent register</Code> once with an
          appropriate scope, then exposes the resulting token to the agent process (env var,
          secrets manager, mounted file). The skill documents this in its &ldquo;Setup&rdquo;
          section so the agent can ASK the user to mint a token if one isn&apos;t already
          present.
        </Para>
        <CodeCard filename="register-and-use.sh" code={registerAgent} />
      </Section>

      <Section title="Why a skill instead of an SDK">
        <KvTable
          rows={[
            ["No new client library", "Every agent framework can run shell commands. They all already have an SDK for that."],
            ["Survives model changes", "Switching from Claude to GPT-4 to Llama doesn't break — the skill is just markdown."],
            ["Permission-honest", "The agent's token's grants are real — there's no impersonation."],
            ["Provenance by construction", "Every cv push and cv watch write is attributed to the agent's actor_id."],
            ["Same primitives as humans", "Agents and humans both use the catalog → cat → write pattern. No second-tier API."],
          ]}
        />
      </Section>
    </>
  );
}

// ─── existing tabs (cloud + selfhost) — updated to mention cv_ tokens ──────

function CloudTab({ orgId }: { orgId: string }) {
  const baseUrl = "https://contextvault.metisos.co";
  const snippet = `// Cloud quickstart with Firebase ID tokens. (For headless services, use a
// long-lived cv_ token from the Admin → API Keys tab instead — same shape.)

import { getAuth } from 'firebase/auth';

const BASE = '${baseUrl}/api/cv';
const ORG  = '${orgId}';

async function authedFetch(path: string, init: RequestInit = {}) {
  const token = await getAuth().currentUser?.getIdToken();
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', \`Bearer \${token}\`);
  headers.set('X-Org-Id', ORG);
  if (init.body) headers.set('Content-Type', 'application/json');
  const res = await fetch(\`\${BASE}\${path}\`, { ...init, headers });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

// Read the catalog (every agent's first call)
const { departments } = await authedFetch('/catalog');

// Create an artifact
const created = await authedFetch('/artifacts/', {
  method: 'POST',
  body: JSON.stringify({
    uri: \`ctx://\${ORG}/engineering/auth-design\`,
    name: 'Auth Design Doc',
    content_type: 'text/markdown',
    content: '## Overview\\n\\nOAuth 2.0 with PKCE…',
    summary: 'Initial draft',
  }),
});

// Add a typed edge
await authedFetch('/edges', {
  method: 'POST',
  body: JSON.stringify({
    source_uri: created.artifact.uri,
    target_uri: \`ctx://\${ORG}/engineering/adr-003-auth\`,
    edge_type: 'implements',
  }),
});

// Subscribe to live changes (SSE — uses a query-string token because
// EventSource can't set Authorization headers)
const tokenForSse = await getAuth().currentUser!.getIdToken();
const es = new EventSource(
  \`${baseUrl}/api/cv/sse?token=\${tokenForSse}&org_id=\${ORG}&pattern=**\`,
);
es.onmessage = (m) => console.log('change:', JSON.parse(m.data));
`;

  return <CodeCard filename="cloud-quickstart.ts" code={snippet} />;
}

function SelfHostTab() {
const setup = `# Quickest path: Docker.
git clone https://github.com/metisos/context-vault
cd context-vault
cp .env.example .env
# Edit .env: fill in your Firebase project + optional Vertex/Arcade/Resend keys

docker compose up -d
open http://localhost:3010

# Or with the CLI (bare-metal, no Docker required):
npm install -g @metisos/contextvault
cv daemon start --data-dir ./vault-data`;

  const snippet = `// Self-host — same API, different base URL. Auth is identical (Firebase
// ID tokens or cv_ API tokens). All you change is the host.

const BASE = 'http://localhost:3010/api/cv';   // self-hosted
const ORG  = 'ws-yourorgid';
const TOKEN = process.env.CV_TOKEN!;            // from \`cv login\` or Admin → API Keys

async function call(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', \`Bearer \${TOKEN}\`);
  headers.set('X-Org-Id', ORG);
  if (init.body) headers.set('Content-Type', 'application/json');
  const res = await fetch(\`\${BASE}\${path}\`, { ...init, headers });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

// Identical calls to the cloud version
const { departments } = await call('/catalog');

await call('/artifacts/', {
  method: 'POST',
  body: JSON.stringify({
    uri: \`ctx://\${ORG}/engineering/auth-design\`,
    name: 'Auth Design Doc',
    content_type: 'text/markdown',
    content: '## Overview\\n\\nOAuth 2.0 with PKCE…',
  }),
});
`;

  return (
    <>
      <Section title="Install & run">
        <Para>
          Two install paths: <strong>Docker Compose</strong> (recommended for production-style
          self-host) or <strong>the CLI</strong> (<Code>cv daemon start</Code>, simplest for
          local dev). Both ship the daemon + Next UI side-by-side and store data in a directory
          you control.
        </Para>
        <CodeCard filename="setup.sh" code={setup} />
        <Para>
          Full guide with Firebase setup, env reference, data location, backups, and upgrade flow:{" "}
          <strong>docs/SELFHOST.md</strong> in the repo.
        </Para>
      </Section>

      <Section title="Code against your self-host">
        <CodeCard filename="selfhost-quickstart.ts" code={snippet} />
      </Section>

      <Section title="What the v1 self-host gives you (and doesn't)">
        <KvTable
          rows={[
            ["Vault storage (SQLite + blobs)", "✓ Your machine"],
            ["Web UI + API routes", "✓ Your machine"],
            ["Background imports, agent token auth, all features", "✓ Same as cloud"],
            ["Firebase (sign-in + workspace metadata)", "Still cloud (v1)"],
            ["Local-only mode (no Firebase at all)", "Roadmap — coming in v2"],
          ]}
        />
      </Section>
    </>
  );
}

// ─── shared bits ────────────────────────────────────────────────────────────

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section style={{ marginBottom: 32 }}>
      <h3
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: 11,
          fontWeight: 600,
          textTransform: "uppercase",
          letterSpacing: 0.7,
          color: "var(--text-3)",
          margin: "0 0 14px",
        }}
      >
        {title}
      </h3>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>{children}</div>
    </section>
  );
}

function Para({ children }: { children: React.ReactNode }) {
  return (
    <p style={{ fontSize: 13, color: "var(--text-2)", lineHeight: 1.6, margin: 0, maxWidth: 760 }}>
      {children}
    </p>
  );
}

function Code({ children }: { children: React.ReactNode }) {
  return (
    <code
      style={{
        fontFamily: "var(--font-mono)",
        fontSize: 12,
        padding: "1px 5px",
        background: "var(--bg-2)",
        border: "1px solid var(--border)",
        borderRadius: 3,
        color: "var(--accent-text)",
      }}
    >
      {children}
    </code>
  );
}

function KvTable({ rows }: { rows: Array<[string, string]> }) {
  return (
    <div style={{ border: "1px solid var(--border)", borderRadius: 4, overflow: "hidden", background: "var(--bg-1)" }}>
      {rows.map(([k, v], i) => (
        <div
          key={k}
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.8fr)",
            gap: 16,
            padding: "9px 14px",
            borderBottom: i === rows.length - 1 ? "none" : "1px solid var(--border)",
            fontSize: 12.5,
            alignItems: "baseline",
          }}
        >
          <code style={{ fontFamily: "var(--font-mono)", color: "var(--accent-text)", fontSize: 11.5, wordBreak: "break-all" }}>{k}</code>
          <div style={{ color: "var(--text-2)" }}>{v}</div>
        </div>
      ))}
    </div>
  );
}

function CodeCard({ filename, code }: { filename: string; code: string }) {
  const [copied, setCopied] = useState(false);
  function copy() {
    navigator.clipboard?.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  }
  return (
    <div
      style={{
        border: "1px solid var(--code-border)",
        borderRadius: 4,
        background: "var(--code-bg)",
        boxShadow: "var(--shadow-sm)",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "10px 14px",
          borderBottom: "1px solid var(--code-border)",
          fontFamily: "var(--font-mono)",
          fontSize: 11.5,
          color: "var(--text-3)",
        }}
      >
        <span>{filename}</span>
        <button
          onClick={copy}
          style={{
            cursor: "pointer",
            color: copied ? "var(--accent-text)" : "var(--text-3)",
            transition: "color 200ms",
            background: "transparent",
            border: "none",
            font: "inherit",
            padding: 0,
          }}
        >
          {copied ? "✓ copied" : "copy"}
        </button>
      </div>
      <pre
        style={{
          margin: 0,
          padding: "18px 20px",
          fontFamily: "var(--font-mono)",
          fontSize: 12.5,
          lineHeight: 1.7,
          color: "var(--text-1)",
          overflow: "auto",
          whiteSpace: "pre",
        }}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

function Card({ n, title, body }: { n: string; title: string; body: string }) {
  return (
    <div
      style={{
        border: "1px solid var(--border)",
        padding: "18px 20px",
        background: "var(--bg-2)",
        borderRadius: 4,
        boxShadow: "var(--shadow-sm)",
      }}
    >
      <div
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: 28,
          color: "var(--accent-text)",
          fontWeight: 500,
          marginBottom: 8,
          letterSpacing: -0.5,
        }}
      >
        {n}
      </div>
      <div
        style={{
          fontSize: 13.5,
          color: "var(--text-1)",
          fontWeight: 600,
          marginBottom: 6,
          letterSpacing: -0.2,
        }}
      >
        {title}
      </div>
      <div style={{ fontSize: 12.5, color: "var(--text-2)", lineHeight: 1.55 }}>{body}</div>
    </div>
  );
}
