"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { useDashboard } from "@/contexts/DashboardContext";
import { Logo } from "@/components/Logo";
import { ChatToggle } from "./ChatToggle";
import { ThemeToggle } from "./ThemeToggle";

export function Header() {
  const { org, artifacts, edges, workers } = useDashboard();
  const { user, signOut } = useAuth();
  const router = useRouter();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const operatorsOnline = workers.filter((w) => w.actor_type === "operator" && w.online).length;
  const totalOperators = workers.filter((w) => w.actor_type === "operator").length;
  const depts = new Set(
    artifacts
      .map((a) => a.uri.match(/^ctx:\/\/[^/]+\/([^/]+)/)?.[1])
      .filter(Boolean) as string[],
  ).size;

  const clock = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;

  return (
    <header className="cv-header">
      <div className="cv-brand">
        <Link href="/" className="cv-logo cv-logo-link" aria-label="Context Vault — landing">
          <Logo />
        </Link>
        <Link href="/orgs" className="cv-wordmark cv-wordmark-link">
          Context Vault
        </Link>
        <div className="cv-divider" />
        <div className="cv-project">
          <span style={{ color: "var(--text-4)" }}>org</span>
          <span style={{ color: "var(--text-3)" }}>/</span>
          <span style={{ color: "var(--accent-text)" }}>{org.name}</span>
          {org.isDemo && (
            <span
              style={{
                marginLeft: 8,
                padding: "2px 6px",
                fontSize: 10,
                fontFamily: "var(--font-mono)",
                textTransform: "uppercase",
                letterSpacing: 0.6,
                border: "1px solid var(--accent-line)",
                background: "var(--accent-soft)",
                color: "var(--accent-text)",
                borderRadius: 3,
              }}
            >
              demo
            </span>
          )}
        </div>
      </div>

      <div className="cv-header-right">
        <div className="cv-status-pill">
          <span className="cv-status-dot" />
          <span>
            {operatorsOnline}/{totalOperators} operators online
          </span>
        </div>
        <div className="cv-meta">
          <span>{artifacts.length} artifacts</span>
          <span className="cv-meta-sep">·</span>
          <span>{edges.length} edges</span>
          <span className="cv-meta-sep">·</span>
          <span>{depts} depts</span>
        </div>
        <div className="cv-clock">{clock}</div>
        <ThemeToggle />
        <ChatToggle />
        <button
          className="cv-btn cv-btn-ghost"
          style={{ fontSize: 12 }}
          onClick={() => signOut().then(() => router.push("/"))}
          title={user?.email || ""}
        >
          {user?.email?.split("@")[0] || "sign out"}
        </button>
      </div>
    </header>
  );
}
