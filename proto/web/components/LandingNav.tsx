"use client";

import Link from "next/link";
import { useAuth } from "@/contexts/AuthContext";

// Right-side nav block for the public landing page. Auth-aware: shows a
// "Sign in / Start free" pair when signed-out, swaps to the user's email
// + a "Lobby" button once Firebase reports a session. Renders an invisible
// signed-out shape during the brief loading window so layout doesn't jitter.
export function LandingNav() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <nav
        style={{
          display: "flex",
          gap: 16,
          alignItems: "center",
          visibility: "hidden",
        }}
      >
        <span className="cv-landing-nav-signin">Sign in</span>
        <span className="cv-landing-nav-cta">Start free →</span>
      </nav>
    );
  }

  if (user) {
    return (
      <nav style={{ display: "flex", gap: 14, alignItems: "center" }}>
        <span
          style={{
            fontSize: 12.5,
            color: "#6f6963",
            fontFamily: "var(--font-mono)",
          }}
        >
          {user.email}
        </span>
        <Link href="/orgs" className="cv-landing-nav-cta">
          Lobby →
        </Link>
      </nav>
    );
  }

  return (
    <nav style={{ display: "flex", gap: 14, alignItems: "center" }}>
      <Link href="/sign-in" className="cv-landing-nav-signin">
        Sign in
      </Link>
      <Link href="/sign-up" className="cv-landing-nav-cta">
        Start free →
      </Link>
    </nav>
  );
}

// Auth-aware "Try the demo workspace" / primary CTA — when signed in, jumps
// the user straight into the demo org; otherwise routes to sign-up so they
// land in the demo as a side-effect of creating an account.
export function LandingDemoCTA({
  className,
  style,
}: {
  className?: string;
  style?: React.CSSProperties;
}) {
  const { user, loading } = useAuth();
  const demoOrgId = process.env.NEXT_PUBLIC_DEMO_ORG_ID || "ws-demo-acme";
  const href = !loading && user ? `/orgs/${demoOrgId}/workspace` : "/sign-up";
  return (
    <Link href={href} className={className} style={style}>
      Try the demo workspace <span style={{ opacity: 0.6 }}>→</span>
    </Link>
  );
}
