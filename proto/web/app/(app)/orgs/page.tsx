"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Logo } from "@/components/Logo";
import { useAuth } from "@/contexts/AuthContext";
import { orgs as orgsApi, catalog as catalogApi, ApiError } from "@/lib/api";
import type { Org } from "@/lib/types";

interface OrgWithStats extends Org {
  stats?: {
    artifactCount: number;
    departmentCount: number;
    edgeCount: number;
  };
  statsLoading?: boolean;
}

function glyph(name: string) {
  return (name || "??").trim().slice(0, 2).toLowerCase();
}

// "christian.johnson" → "Christian"
function firstNameFor(email?: string | null): string | null {
  if (!email) return null;
  const handle = email.split("@")[0];
  const first = handle.split(/[._-]/)[0];
  if (!first) return null;
  return first.charAt(0).toUpperCase() + first.slice(1);
}

function statLine(workspaces: OrgWithStats[]): string {
  const totals = workspaces.reduce(
    (acc, w) => {
      if (!w.stats) return acc;
      acc.artifacts += w.stats.artifactCount;
      acc.edges += w.stats.edgeCount;
      return acc;
    },
    { artifacts: 0, edges: 0 },
  );
  const parts: string[] = [];
  parts.push(`${workspaces.length} workspace${workspaces.length === 1 ? "" : "s"}`);
  if (totals.artifacts) parts.push(`${totals.artifacts} artifact${totals.artifacts === 1 ? "" : "s"}`);
  if (totals.edges) parts.push(`${totals.edges} typed edges`);
  return parts.join(" · ");
}

export default function LobbyPage() {
  const router = useRouter();
  const { user, signOut } = useAuth();
  const [orgs, setOrgs] = useState<OrgWithStats[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");

  useEffect(() => {
    let cancelled = false;
    orgsApi
      .list()
      .then(async (r) => {
        if (cancelled) return;
        const initial: OrgWithStats[] = r.orgs.map((o) => ({ ...o, statsLoading: true }));
        setOrgs(initial);
        const results = await Promise.allSettled(
          r.orgs.map((o) => catalogApi.workspace(o.id)),
        );
        if (cancelled) return;
        setOrgs(
          r.orgs.map((o, idx): OrgWithStats => {
            const res = results[idx];
            if (res.status === "fulfilled") {
              return {
                ...o,
                stats: {
                  artifactCount: res.value.artifact_count,
                  departmentCount: res.value.departments.length,
                  edgeCount: res.value.edge_count,
                },
                statsLoading: false,
              };
            }
            return { ...o, statsLoading: false };
          }),
        );
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(e instanceof ApiError ? `${e.code} (${e.status})` : String(e));
        setOrgs([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const { personal, organizations, agents, demo } = useMemo(() => {
    const list = orgs ?? [];
    // workspace_type "personal" is canonical, but fall back gracefully:
    // legacy workspaces (no workspace_type) are treated as organizations,
    // demo workspace falls into its own bucket, agent workspaces are surfaced
    // separately so the user can see their operators' notes at a glance.
    return {
      personal: list.find((o) => o.workspace_type === "personal") ?? null,
      organizations: list.filter(
        (o) =>
          !o.isDemo &&
          o.workspace_type !== "personal" &&
          o.workspace_type !== "agent",
      ),
      agents: list.filter((o) => o.workspace_type === "agent"),
      demo: list.find((o) => o.isDemo) ?? null,
    };
  }, [orgs]);

  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const r = await orgsApi.create({ name: name.trim(), description: description.trim() });
      router.push(`/orgs/${r.org.id}/workspace`);
    } catch (e: unknown) {
      setError(e instanceof ApiError ? `${e.code} (${e.status})` : String(e));
      setCreating(false);
    }
  }

  const firstName = firstNameFor(user?.email);
  // Eyebrow line summarizes everything visible at a glance:
  //   "WORKSPACES · 1 PERSONAL · 2 ORGS · 100 ARTIFACTS · DEMO READY"
  const eyebrowParts: string[] = [];
  if (personal) eyebrowParts.push("1 personal");
  if (organizations.length) eyebrowParts.push(`${organizations.length} org${organizations.length === 1 ? "" : "s"}`);
  if (agents.length) eyebrowParts.push(`${agents.length} operator${agents.length === 1 ? "" : "s"}`);
  const allOwned = [...(personal ? [personal] : []), ...organizations, ...agents];
  const totalArtifacts = allOwned.reduce((n, w) => n + (w.stats?.artifactCount ?? 0), 0);
  if (totalArtifacts) eyebrowParts.push(`${totalArtifacts} artifacts`);
  if (demo) eyebrowParts.push("demo ready");
  const eyebrow = orgs == null
    ? "WORKSPACES · LOADING…"
    : `WORKSPACES · ${eyebrowParts.join(" · ").toUpperCase()}`;

  return (
    <div className="cv-lobby-shell">
      <header className="cv-lobby-head">
        <Link href="/" className="cv-lobby-head-brand" aria-label="Context Vault — landing">
          <Logo />
          <span className="cv-lobby-head-wm">Context Vault</span>
        </Link>
        <div className="cv-lobby-head-right">
          <span className="cv-lobby-head-email">{user?.email}</span>
          <Link
            href="/settings"
            className="cv-lobby-head-icon"
            aria-label="Settings"
            title="Settings"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path
                d="M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <path
                d="M13 8.4v-.8l1.3-1-1.3-2.2-1.5.4a4 4 0 0 0-1.4-.8L9.7 2.5h-3.4l-.4 1.5a4 4 0 0 0-1.4.8l-1.5-.4L1.7 6.6 3 7.6v.8l-1.3 1 1.3 2.2 1.5-.4a4 4 0 0 0 1.4.8l.4 1.5h3.4l.4-1.5a4 4 0 0 0 1.4-.8l1.5.4 1.3-2.2-1.3-1Z"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
            </svg>
          </Link>
          <button
            onClick={() => signOut().then(() => router.push("/"))}
            className="cv-lobby-head-icon"
            aria-label="Sign out"
            title="Sign out"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path
                d="M6 2H3a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3M10 11l3-3-3-3M13 8H6"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      </header>

      <main className="cv-lobby-body">
        <div className="cv-lobby-hero">
          <div className="cv-eyebrow">
            <span className="dot" />
            {eyebrow}
          </div>
          <h1 className="cv-lobby-greeting">
            {firstName ? (
              <>
                Welcome back, <em>{firstName}</em>.
              </>
            ) : (
              "Welcome to Context Vault."
            )}
          </h1>
          <p className="cv-lobby-sub">
            Pick a workspace below, or open the demo to see Context Vault running at scale.
          </p>
        </div>

        <aside className="cv-lobby-aside">
          <LobbyTerminal
            email={user?.email}
            workspaces={[...(personal ? [personal] : []), ...organizations]}
            demo={demo}
          />
        </aside>

        {error && (
          <div className="cv-lobby-section">
            <div className="cv-error">{error}</div>
          </div>
        )}

        {orgs && (
          <>
            {personal && (
              <section className="cv-lobby-section">
                <div className="cv-lobby-section-head">
                  <h2 className="cv-lobby-section-title">Your personal vault</h2>
                  <span className="cv-lobby-section-meta">just you</span>
                </div>
                <div className="cv-lobby-grid">
                  <WorkspaceCard workspace={personal} variant="personal" />
                </div>
              </section>
            )}

            <section className="cv-lobby-section">
              <div className="cv-lobby-section-head">
                <h2 className="cv-lobby-section-title">Organizations</h2>
                <span className="cv-lobby-section-meta">
                  {organizations.length === 0
                    ? "share with a team"
                    : `${organizations.length} workspace${organizations.length === 1 ? "" : "s"}`}
                </span>
              </div>

              <div className="cv-lobby-grid">
                {organizations.map((o) => (
                  <WorkspaceCard key={o.id} workspace={o} variant="org" />
                ))}
                {!showCreate && (
                  <button
                    className="cv-lobby-add"
                    onClick={() => setShowCreate(true)}
                    type="button"
                  >
                    <span className="cv-lobby-add-glyph">
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                        <path
                          d="M6 2V10M2 6H10"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                        />
                      </svg>
                    </span>
                    <span className="cv-lobby-add-title">New organization</span>
                    <span className="cv-lobby-add-sub">
                      Shared workspace for a team, with invites + per-member grants.
                    </span>
                  </button>
                )}
              </div>

              {showCreate && (
                <form onSubmit={onCreate} className="cv-lobby-create-form">
                  <div className="cv-form-row">
                    <label className="cv-input-label" htmlFor="org-name">
                      Workspace name
                    </label>
                    <input
                      id="org-name"
                      className="cv-input"
                      autoFocus
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Acme Corp"
                    />
                  </div>
                  <div className="cv-form-row">
                    <label className="cv-input-label" htmlFor="org-desc">
                      Description (optional)
                    </label>
                    <input
                      id="org-desc"
                      className="cv-input"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="What does this workspace contain?"
                    />
                  </div>
                  <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
                    <button
                      type="submit"
                      disabled={creating}
                      className="cv-btn-ink cv-btn-ink-sm"
                    >
                      {creating ? "Creating…" : "Create workspace"}
                    </button>
                    <button
                      type="button"
                      className="cv-btn"
                      onClick={() => {
                        setShowCreate(false);
                        setName("");
                        setDescription("");
                      }}
                      disabled={creating}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </section>

            {agents.length > 0 && (
              <section className="cv-lobby-section">
                <div className="cv-lobby-section-head">
                  <h2 className="cv-lobby-section-title">Operators</h2>
                  <span className="cv-lobby-section-meta">
                    {`${agents.length} agent workspace${agents.length === 1 ? "" : "s"} · your DOs' notes`}
                  </span>
                </div>
                <div className="cv-lobby-grid">
                  {agents.map((o) => (
                    <WorkspaceCard key={o.id} workspace={o} variant="org" />
                  ))}
                </div>
              </section>
            )}

            {demo && (
              <section className="cv-lobby-section">
                <div className="cv-lobby-section-head">
                  <h2 className="cv-lobby-section-title">Try Context Vault</h2>
                  <span className="cv-lobby-section-meta">Demo · read-only</span>
                </div>
                <Link href={`/orgs/${demo.id}/workspace`} className="cv-lobby-demo">
                  <span className="cv-lobby-demo-glyph">{glyph(demo.name)}</span>
                  <div className="cv-lobby-demo-text">
                    <span className="cv-lobby-demo-eyebrow">Sample workspace · at scale</span>
                    <span className="cv-lobby-demo-title">{demo.name}</span>
                    <span className="cv-lobby-demo-sub">
                      {demo.description ||
                        "A fully-stocked workspace with realistic departments, agent activity, and a typed graph."}
                    </span>
                    {demo.stats && (
                      <div className="cv-lobby-demo-stats" style={{ marginTop: 10 }}>
                        <div className="cv-lobby-card-stat">
                          <span className="cv-lobby-card-stat-n">{demo.stats.artifactCount}</span>
                          <span className="cv-lobby-card-stat-l">Artifacts</span>
                        </div>
                        <div className="cv-lobby-card-stat">
                          <span className="cv-lobby-card-stat-n">{demo.stats.departmentCount}</span>
                          <span className="cv-lobby-card-stat-l">Depts</span>
                        </div>
                        <div className="cv-lobby-card-stat">
                          <span className="cv-lobby-card-stat-n">{demo.stats.edgeCount}</span>
                          <span className="cv-lobby-card-stat-l">Typed edges</span>
                        </div>
                      </div>
                    )}
                  </div>
                  <span className="cv-lobby-demo-cta">
                    Open
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                      <path
                        d="M3 7H11M11 7L7 3M11 7L7 11"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                </Link>
              </section>
            )}
          </>
        )}
      </main>

      <footer className="cv-lobby-foot">
        <span>contextvault.metisos.co · Apache-2.0 · Built on the ContextSync open spec</span>
        <span className="cv-mark-metis">
          <span className="m">M</span> Powered by MetisOS
        </span>
      </footer>
    </div>
  );
}

// Single workspace card. Two variants:
//   - "personal" — bronze accent glyph, "Personal" badge instead of "Owner",
//     subtle subtitle "Just you · private".
//   - "org" — the existing card look (ink glyph, "Owner" badge).
// Both share the same stats footer + hover treatment.
function WorkspaceCard({
  workspace,
  variant,
}: {
  workspace: OrgWithStats;
  variant: "personal" | "org";
}) {
  const o = workspace;
  return (
    <Link
      key={o.id}
      href={`/orgs/${o.id}/workspace`}
      className={`cv-lobby-card${variant === "personal" ? " cv-lobby-card-personal" : ""}`}
    >
      <div className="cv-lobby-card-row">
        <span className="cv-lobby-card-glyph">{glyph(o.name)}</span>
        <span className="cv-lobby-card-badge">
          {variant === "personal" ? "Personal" : "Owner"}
        </span>
      </div>
      <div className="cv-lobby-card-name">{o.name}</div>
      {o.description ? (
        <div className="cv-lobby-card-desc">{o.description}</div>
      ) : (
        <div className="cv-lobby-card-desc cv-lobby-card-desc-muted">
          {variant === "personal" ? "Just you · private" : o.id}
        </div>
      )}
      <div className="cv-lobby-card-stats">
        {o.statsLoading ? (
          <span className="cv-lobby-card-stat-muted">loading…</span>
        ) : o.stats ? (
          <>
            <div className="cv-lobby-card-stat">
              <span className="cv-lobby-card-stat-n">{o.stats.artifactCount}</span>
              <span className="cv-lobby-card-stat-l">
                {o.stats.artifactCount === 1 ? "Artifact" : "Artifacts"}
              </span>
            </div>
            <div className="cv-lobby-card-stat">
              <span className="cv-lobby-card-stat-n">{o.stats.departmentCount}</span>
              <span className="cv-lobby-card-stat-l">
                {variant === "personal"
                  ? o.stats.departmentCount === 1 ? "Space" : "Spaces"
                  : o.stats.departmentCount === 1 ? "Dept" : "Depts"}
              </span>
            </div>
            <div className="cv-lobby-card-stat">
              <span className="cv-lobby-card-stat-n">{o.stats.edgeCount}</span>
              <span className="cv-lobby-card-stat-l">Edges</span>
            </div>
          </>
        ) : (
          <span className="cv-lobby-card-stat-muted">stats unavailable</span>
        )}
      </div>
    </Link>
  );
}

// Right-column terminal panel showing the user a glimpse of what's in
// their vault. Static "cv ls" output sourced from the loaded workspace
// list — no live SSE for v1 (kept simple per the plan).
function LobbyTerminal({
  email,
  workspaces,
  demo,
}: {
  email?: string | null;
  workspaces: OrgWithStats[];
  demo: OrgWithStats | null;
}) {
  const handle = email ? email.split("@")[0] : "you";
  const allWorkspaces = [...workspaces, ...(demo ? [demo] : [])];
  return (
    <div className="cv-terminal-panel">
      <div className="cv-terminal-panel-bar">
        <div className="cv-terminal-panel-dots">
          <i />
          <i />
          <i />
        </div>
        <span className="cv-terminal-panel-title">{handle}@contextvault — bash</span>
      </div>
      <div className="cv-terminal-panel-body">
        <span className="pr">$ </span>
        <span className="kw">cv</span>{" "}
        <span className="st">login</span>
        <br />
        <span className="out">✓ authenticated as {email || "you"}</span>
        <br />
        <span className="cm"># your workspaces</span>
        <br />
        <span className="pr">$ </span>
        <span className="kw">cv</span>{" "}
        <span className="st">ls --workspaces</span>
        <br />
        {allWorkspaces.length === 0 ? (
          <>
            <span className="out">  (none yet — create one to get started)</span>
            <br />
          </>
        ) : (
          allWorkspaces.map((w) => (
            <span key={w.id}>
              <span className="out">  {w.id.padEnd(28)} </span>
              <span className="ok">
                {w.stats ? `${w.stats.artifactCount} artifacts` : ""}
              </span>
              {w.isDemo && <span className="cm"> (demo)</span>}
              <br />
            </span>
          ))
        )}
        <br />
        <span className="cm"># pick one above to enter</span>
        <br />
        <span className="pr">$ </span>
        <span className="blink" />
      </div>
      <div className="cv-terminal-panel-meta">
        <span>contextvault-cli · v0.1.0</span>
        <span>READY</span>
      </div>
    </div>
  );
}
