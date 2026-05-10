"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/contexts/AuthContext";
import { Logo } from "@/components/Logo";
import { ApiError, invites as invitesApi } from "@/lib/api";

export default function AcceptInvitePage() {
  return (
    <Suspense
      fallback={
        <div className="cv-auth-shell">
          <div className="cv-loading">Loading invite…</div>
        </div>
      }
    >
      <AcceptInviteInner />
    </Suspense>
  );
}

interface InvitePreview {
  invite: {
    email: string;
    expires_at: string;
    invited_by_name?: string;
  };
  org: { id: string; name: string; description?: string };
  inviter?: { display_name?: string; email?: string };
}

function AcceptInviteInner() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();

  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [accepting, setAccepting] = useState(false);

  // Build the returnTo so the sign-in page sends the user back here.
  const returnTo = `/accept-invite?token=${encodeURIComponent(token)}`;

  // Load the invite preview once we know we have an auth'd user.
  useEffect(() => {
    if (!token) {
      /* eslint-disable react-hooks/set-state-in-effect */
      setLoadingPreview(false);
      setError("Missing or invalid invite link.");
      /* eslint-enable react-hooks/set-state-in-effect */
      return;
    }
    if (authLoading) return;
    if (!user) {
      // Not signed in yet — show the prompt; don't try to load preview.
      setLoadingPreview(false);
      return;
    }
    invitesApi
      .preview(token)
      .then((r) => {
        setPreview(r as InvitePreview);
        setError(null);
      })
      .catch((e: unknown) => {
        setError(formatErr(e));
      })
      .finally(() => setLoadingPreview(false));
  }, [token, user, authLoading]);

  async function onAccept() {
    if (!preview) return;
    setAccepting(true);
    setError(null);
    try {
      const r = await invitesApi.accept(token);
      router.replace(`/orgs/${r.orgId}/workspace`);
    } catch (e: unknown) {
      setError(formatErr(e));
      setAccepting(false);
    }
  }

  return (
    <div className="cv-auth-shell">
      <div className="cv-auth-card" style={{ maxWidth: 520 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 18 }}>
          <Logo />
          <span className="cv-wordmark">Context Vault</span>
        </div>

        <h1 className="cv-auth-title">You&rsquo;re invited</h1>

        {!token ? (
          <>
            <p className="cv-auth-sub">
              This invite link is missing its token. Ask the person who invited you to send a
              fresh link.
            </p>
            <Link href="/" className="cv-btn cv-btn-ghost" style={{ marginTop: 16 }}>
              Back to home
            </Link>
          </>
        ) : authLoading ? (
          <div className="cv-loading">Checking your sign-in…</div>
        ) : !user ? (
          <>
            <p className="cv-auth-sub">
              Sign in to accept your invitation. You&rsquo;ll need to use the same email address
              the invite was sent to.
            </p>
            <div style={{ display: "flex", gap: 8, marginTop: 18 }}>
              <Link
                href={`/sign-in?returnTo=${encodeURIComponent(returnTo)}`}
                className="cv-btn cv-btn-primary"
              >
                Sign in
              </Link>
              <Link
                href={`/sign-up?returnTo=${encodeURIComponent(returnTo)}`}
                className="cv-btn cv-btn-ghost"
              >
                Create account
              </Link>
            </div>
          </>
        ) : loadingPreview ? (
          <div className="cv-loading">Loading invitation…</div>
        ) : error ? (
          <>
            <div className="cv-auth-error" style={{ marginTop: 8 }}>{error}</div>
            <Link href="/orgs" className="cv-btn" style={{ marginTop: 16 }}>
              Go to lobby
            </Link>
          </>
        ) : preview ? (
          <>
            <p className="cv-auth-sub" style={{ lineHeight: 1.55 }}>
              <strong style={{ color: "var(--text-1)" }}>
                {preview.inviter?.display_name || preview.inviter?.email || "Someone"}
              </strong>{" "}
              invited you to join{" "}
              <strong style={{ color: "var(--accent-text)" }}>{preview.org.name}</strong>{" "}
              on Context Vault.
            </p>
            {preview.org.description && (
              <div
                style={{
                  marginTop: 12,
                  padding: "10px 12px",
                  background: "var(--bg-1)",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  fontSize: 12.5,
                  color: "var(--text-2)",
                  lineHeight: 1.55,
                }}
              >
                {preview.org.description}
              </div>
            )}
            <div
              style={{
                marginTop: 14,
                fontSize: 12,
                color: "var(--text-3)",
                fontFamily: "var(--font-mono)",
              }}
            >
              invited as {preview.invite.email}
              {user.email?.toLowerCase().trim() !== preview.invite.email && (
                <span style={{ display: "block", marginTop: 6, color: "#b91c1c" }}>
                  ⚠ You&rsquo;re signed in as {user.email}. Sign out and back in with{" "}
                  {preview.invite.email} to accept.
                </span>
              )}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 20 }}>
              <button
                className="cv-btn cv-btn-primary"
                onClick={onAccept}
                disabled={
                  accepting ||
                  user.email?.toLowerCase().trim() !== preview.invite.email
                }
              >
                {accepting ? "Joining…" : "Accept and join"}
              </button>
              <Link href="/orgs" className="cv-btn">
                Skip
              </Link>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

function formatErr(e: unknown): string {
  if (e instanceof ApiError) {
    const detail = e.detail as { reason?: string } | undefined;
    return detail?.reason ? `${e.code}: ${detail.reason}` : `${e.code} (${e.status})`;
  }
  return e instanceof Error ? e.message : String(e);
}
