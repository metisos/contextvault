"use client";

import Link from "next/link";
import { useAuth } from "@/contexts/AuthContext";

// The signed-out / signed-in nav variant for the public landing page.
// Server-rendered when auth is unknown (loading), then swaps client-side
// once Firebase decides — avoids a flash of "Sign in" for already-auth'd users.
export function LandingNav() {
  const { user, loading } = useAuth();

  if (loading) {
    // Render the signed-out shape but invisible — keeps layout stable, hides
    // the flash. Once `loading` flips, the right CTA pops in.
    return (
      <nav
        style={{
          display: "flex",
          gap: 12,
          alignItems: "center",
          visibility: "hidden",
        }}
      >
        <span className="cv-btn cv-btn-ghost">Sign in</span>
        <span className="cv-btn cv-btn-primary">Get started</span>
      </nav>
    );
  }

  if (user) {
    return (
      <nav style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <span style={{ fontSize: 13, color: "var(--text-3)" }}>{user.email}</span>
        <Link href="/orgs" className="cv-btn cv-btn-primary">
          Lobby
        </Link>
      </nav>
    );
  }

  return (
    <nav style={{ display: "flex", gap: 12, alignItems: "center" }}>
      <Link href="/sign-in" className="cv-btn cv-btn-ghost">
        Sign in
      </Link>
      <Link href="/sign-up" className="cv-btn cv-btn-primary">
        Get started
      </Link>
    </nav>
  );
}

// Auth-aware "Try the demo workspace" CTA — when signed in, jumps the user
// straight into the demo org workspace; otherwise routes to sign-in.
export function LandingDemoCTA({
  className,
  style,
}: {
  className?: string;
  style?: React.CSSProperties;
}) {
  const { user, loading } = useAuth();
  const demoOrgId = process.env.NEXT_PUBLIC_DEMO_ORG_ID || "ws-demo-acme";
  const href = !loading && user ? `/orgs/${demoOrgId}/workspace` : "/sign-in";
  return (
    <Link href={href} className={className} style={style}>
      Try the demo workspace
    </Link>
  );
}
