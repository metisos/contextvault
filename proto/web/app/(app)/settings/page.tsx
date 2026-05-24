"use client";

import { useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Logo } from "@/components/Logo";
import { useAuth } from "@/contexts/AuthContext";
import { orgs as orgsApi } from "@/lib/api";
import type { Org } from "@/lib/types";

export default function SettingsPage() {
  const { user, signOut } = useAuth();
  const router = useRouter();
  const [workspaces, setWorkspaces] = useState<Org[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    orgsApi
      .list()
      .then((r) => { if (alive) setWorkspaces(r.orgs || []); })
      .catch(() => { /* non-fatal */ })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  const agents = workspaces.filter((o) => o.workspace_type === "agent");

  const handleSignOut = async () => {
    try {
      await signOut();
      router.replace("/sign-in");
    } catch { /* layout will redirect on auth loss */ }
  };

  const card: CSSProperties = {
    border: "1px solid var(--cv-border, #2a2a2a)",
    borderRadius: 10,
    padding: 18,
    marginBottom: 16,
    background: "var(--cv-card, rgba(255,255,255,0.02))",
  };
  const label: CSSProperties = { fontSize: 13, opacity: 0.6, marginBottom: 6 };
  const value: CSSProperties = { fontSize: 15, marginBottom: 14 };

  return (
    <div className="cv-lobby-shell">
      <header className="cv-lobby-head">
        <Link href="/orgs" className="cv-lobby-head-brand" aria-label="Context Vault — home">
          <Logo />
          <span className="cv-lobby-head-wm">Context Vault</span>
        </Link>
        <div className="cv-lobby-head-right">
          <span className="cv-lobby-head-email">{user?.email}</span>
        </div>
      </header>

      <section className="cv-lobby-section" style={{ maxWidth: 720, margin: "0 auto", padding: "8px 0 48px" }}>
        <h2 className="cv-lobby-section-title" style={{ marginBottom: 20 }}>Settings</h2>

        {/* Account */}
        <div style={card}>
          <div style={label}>Signed in as</div>
          <div style={value}>{user?.email || "—"}</div>
          <button
            onClick={handleSignOut}
            style={{
              border: "1px solid var(--cv-border, #2a2a2a)", borderRadius: 8,
              padding: "8px 14px", fontSize: 14, cursor: "pointer",
              background: "transparent", color: "inherit",
            }}
          >
            Sign out
          </button>
        </div>

        {/* Operator (agent) workspaces */}
        <div style={card}>
          <div style={label}>Operator workspaces</div>
          {loading ? (
            <div style={{ opacity: 0.6, fontSize: 14 }}>Loading…</div>
          ) : agents.length > 0 ? (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 14, lineHeight: 1.9 }}>
              {agents.map((o) => (
                <li key={o.id}>
                  <Link href={`/orgs/${o.id}`} style={{ color: "var(--cv-accent, #c9a96a)" }}>{o.name}</Link>
                  <span style={{ opacity: 0.5 }}> · {o.id}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p style={{ fontSize: 14, lineHeight: 1.7, opacity: 0.8, margin: 0 }}>
              No operator workspaces yet. Agent (operator) workspaces are created from the{" "}
              <strong>MetisOS platform</strong>: open{" "}
              <strong>Settings → API → Agent Workspace → Enable</strong> for your Digital Operator.
              Once created it appears here and under <strong>Operators</strong> on your lobby.
            </p>
          )}
        </div>

        <Link href="/orgs" style={{ fontSize: 14, color: "var(--cv-accent, #c9a96a)" }}>← Back to your vaults</Link>
      </section>
    </div>
  );
}
