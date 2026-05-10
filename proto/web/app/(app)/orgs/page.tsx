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
  return (name || "??").trim().slice(0, 2).toUpperCase();
}

function greetingFor(email?: string | null): string {
  if (!email) return "Welcome to Context Vault.";
  const handle = email.split("@")[0];
  // "christian.johnson" → "Christian"
  const first = handle.split(/[._-]/)[0];
  if (!first) return "Welcome back.";
  return `Welcome back, ${first.charAt(0).toUpperCase() + first.slice(1)}.`;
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

  // Load org list + per-org stats (stats are best-effort).
  useEffect(() => {
    let cancelled = false;
    orgsApi
      .list()
      .then(async (r) => {
        if (cancelled) return;
        const initial: OrgWithStats[] = r.orgs.map((o) => ({ ...o, statsLoading: true }));
        setOrgs(initial);
        // Fan out stats fetches in parallel; tolerate per-org failures.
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

  const { workspaces, demo } = useMemo(() => {
    const list = orgs ?? [];
    return {
      workspaces: list.filter((o) => !o.isDemo),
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

  return (
    <div className="cv-lobby-shell">
      <header className="cv-lobby-head">
        <Link
          href="/"
          style={{ display: "flex", alignItems: "center", gap: 10, textDecoration: "none", color: "inherit" }}
          aria-label="Context Vault — landing"
        >
          <Logo />
          <span className="cv-wordmark">Context Vault</span>
        </Link>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 13, color: "var(--text-3)" }}>{user?.email}</span>
          <button
            onClick={() => signOut().then(() => router.push("/"))}
            className="cv-btn cv-btn-ghost"
          >
            Sign out
          </button>
        </div>
      </header>

      <main className="cv-lobby-body">
        <h1 className="cv-lobby-greeting">{greetingFor(user?.email)}</h1>
        <p className="cv-lobby-sub">
          Pick a workspace to enter, or explore the demo to see Context Vault running at scale.
        </p>

        {error && (
          <div className="cv-error" style={{ margin: "0 0 16px" }}>
            {error}
          </div>
        )}

        {orgs == null ? (
          <div className="cv-loading">Loading workspaces…</div>
        ) : (
          <>
            <section className="cv-lobby-section">
              <div className="cv-lobby-section-head">
                <h2 className="cv-lobby-section-title">Your workspaces</h2>
                {!showCreate && workspaces.length > 0 && (
                  <button
                    className="cv-btn cv-btn-ghost cv-lobby-add-btn"
                    onClick={() => setShowCreate(true)}
                  >
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                      <path
                        d="M6 2V10M2 6H10"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                      />
                    </svg>
                    New workspace
                  </button>
                )}
              </div>

              {workspaces.length === 0 && !showCreate ? (
                <button
                  className="cv-lobby-empty-card"
                  onClick={() => setShowCreate(true)}
                  type="button"
                >
                  <div className="cv-lobby-empty-glyph">
                    <svg width="20" height="20" viewBox="0 0 12 12" fill="none">
                      <path
                        d="M6 2V10M2 6H10"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                      />
                    </svg>
                  </div>
                  <div>
                    <div className="cv-lobby-empty-title">Create your first workspace</div>
                    <div className="cv-lobby-empty-sub">
                      Workspaces hold your artifacts, agents, and grants. Or skip ahead and try
                      the demo below.
                    </div>
                  </div>
                </button>
              ) : (
                <div className="cv-lobby-grid">
                  {workspaces.map((o) => (
                    <Link
                      key={o.id}
                      href={`/orgs/${o.id}/workspace`}
                      className="cv-lobby-card"
                    >
                      <div className="cv-lobby-card-row">
                        <span className="cv-lobby-card-glyph">{glyph(o.name)}</span>
                        <span className="cv-org-card-badge">Owner</span>
                      </div>
                      <div className="cv-lobby-card-name">{o.name}</div>
                      {o.description ? (
                        <div className="cv-lobby-card-desc">{o.description}</div>
                      ) : (
                        <div className="cv-lobby-card-desc cv-lobby-card-desc-muted">
                          {o.id}
                        </div>
                      )}
                      <div className="cv-lobby-card-stats">
                        {o.statsLoading ? (
                          <span className="cv-lobby-card-stat">…</span>
                        ) : o.stats ? (
                          <>
                            <span className="cv-lobby-card-stat">
                              <strong>{o.stats.artifactCount}</strong>{" "}
                              {o.stats.artifactCount === 1 ? "artifact" : "artifacts"}
                            </span>
                            <span className="cv-lobby-card-stat-sep">·</span>
                            <span className="cv-lobby-card-stat">
                              <strong>{o.stats.departmentCount}</strong>{" "}
                              {o.stats.departmentCount === 1 ? "dept" : "depts"}
                            </span>
                            <span className="cv-lobby-card-stat-sep">·</span>
                            <span className="cv-lobby-card-stat">
                              <strong>{o.stats.edgeCount}</strong> edges
                            </span>
                          </>
                        ) : (
                          <span className="cv-lobby-card-stat cv-lobby-card-stat-muted">
                            Stats unavailable
                          </span>
                        )}
                      </div>
                    </Link>
                  ))}
                </div>
              )}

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
                  <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                    <button
                      type="submit"
                      disabled={creating}
                      className="cv-btn cv-btn-primary"
                    >
                      {creating ? "Creating…" : "Create"}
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

            {demo && (
              <section className="cv-lobby-section">
                <h2 className="cv-lobby-section-title">Try Context Vault</h2>
                <Link href={`/orgs/${demo.id}/workspace`} className="cv-lobby-demo-card">
                  <div className="cv-lobby-demo-badge">Demo · read-only</div>
                  <div className="cv-lobby-demo-title">{demo.name}</div>
                  <div className="cv-lobby-demo-sub">
                    {demo.description ||
                      "Explore a fully-stocked workspace with realistic departments, agent activity, and a typed graph at scale."}
                  </div>
                  <div className="cv-lobby-demo-stats">
                    {demo.statsLoading ? (
                      <span>Loading sample data…</span>
                    ) : demo.stats ? (
                      <>
                        <span>
                          <strong>{demo.stats.artifactCount}</strong> artifacts
                        </span>
                        <span className="cv-lobby-card-stat-sep">·</span>
                        <span>
                          <strong>{demo.stats.departmentCount}</strong> departments
                        </span>
                        <span className="cv-lobby-card-stat-sep">·</span>
                        <span>
                          <strong>{demo.stats.edgeCount}</strong> typed edges
                        </span>
                      </>
                    ) : (
                      <span>A fully-stocked sample workspace.</span>
                    )}
                  </div>
                  <div className="cv-lobby-demo-cta">
                    Open demo
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                      <path
                        d="M3 7H11M11 7L7 3M11 7L7 11"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </div>
                </Link>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
