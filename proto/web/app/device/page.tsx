"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/contexts/AuthContext";
import { Logo } from "@/components/Logo";
import { ApiError, orgs as orgsApi } from "@/lib/api";
import type { Org } from "@/lib/types";

export default function DevicePage() {
  return (
    <Suspense
      fallback={
        <div className="cv-auth-shell">
          <div className="cv-loading">Loading…</div>
        </div>
      }
    >
      <DeviceInner />
    </Suspense>
  );
}

function DeviceInner() {
  const router = useRouter();
  const search = useSearchParams();
  const initialCode = (search.get("code") || "").toUpperCase();
  const { user, loading: authLoading } = useAuth();

  const [code, setCode] = useState(initialCode);
  const [orgs, setOrgs] = useState<Org[] | null>(null);
  const [selectedOrg, setSelectedOrg] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  // Once authed, load the orgs picker.
  useEffect(() => {
    if (authLoading) return;
    if (!user) return;
    if (orgs !== null) return;
    orgsApi
      .list()
      .then((r) => {
        // Only workspaces the user is actually a member of (skip demo, which
        // is read-only — CLI tokens shouldn't be issued for it).
        const eligible = r.orgs.filter((o) => !o.isDemo);
        setOrgs(eligible);
        if (eligible.length === 1) setSelectedOrg(eligible[0].id);
      })
      .catch((e: unknown) => setError(formatErr(e)));
  }, [authLoading, user, orgs]);

  async function onApprove(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!code.trim() || !selectedOrg) {
      setError("Enter the code from your CLI and pick a workspace.");
      return;
    }
    if (!user) {
      router.push(`/sign-in?returnTo=${encodeURIComponent("/device?code=" + code)}`);
      return;
    }
    setSubmitting(true);
    try {
      const idToken = await user.getIdToken();
      const res = await fetch("/api/cli/approve", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          user_code: code.trim().toUpperCase(),
          org_id: selectedOrg,
        }),
      });
      if (!res.ok) {
        const detail = (await res.json().catch(() => ({}))) as {
          error?: string;
          reason?: string;
        };
        throw new Error(detail.reason || detail.error || `http_${res.status}`);
      }
      setDone(true);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="cv-auth-shell">
      <div className="cv-auth-card" style={{ maxWidth: 520 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 18 }}>
          <Logo />
          <span className="cv-wordmark">Context Vault</span>
        </div>

        {done ? (
          <>
            <h1 className="cv-auth-title">Device authorized</h1>
            <p className="cv-auth-sub">
              Return to your terminal — the CLI should pick up the token automatically and finish
              signing in.
            </p>
            <Link href="/orgs" className="cv-btn cv-btn-primary" style={{ marginTop: 18 }}>
              Back to lobby
            </Link>
          </>
        ) : (
          <>
            <h1 className="cv-auth-title">Authorize a device</h1>
            <p className="cv-auth-sub" style={{ lineHeight: 1.55 }}>
              The Context Vault CLI is asking for access. Enter the code shown in your terminal
              and pick the workspace this device should connect to.
            </p>

            {!user && !authLoading && (
              <div
                className="cv-info-banner"
                style={{ marginTop: 12, marginBottom: 8 }}
              >
                You&rsquo;ll need to sign in to authorize. <Link
                  href={`/sign-in?returnTo=${encodeURIComponent("/device" + (code ? "?code=" + code : ""))}`}
                  style={{ fontWeight: 600, color: "var(--accent-text)" }}
                >Sign in →</Link>
              </div>
            )}

            <form onSubmit={onApprove} style={{ marginTop: 18 }}>
              <div className="cv-form-row">
                <label className="cv-input-label" htmlFor="cv-user-code">
                  Device code
                </label>
                <input
                  id="cv-user-code"
                  className="cv-input mono"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="ABCD-1234"
                  required
                  autoFocus={!initialCode}
                  disabled={submitting}
                  style={{ letterSpacing: 1, fontSize: 16, textAlign: "center" }}
                />
              </div>

              <div className="cv-form-row">
                <label className="cv-input-label">Workspace</label>
                {!user ? (
                  <div style={{ fontSize: 12.5, color: "var(--text-3)" }}>
                    Sign in to choose a workspace.
                  </div>
                ) : orgs === null ? (
                  <div className="cv-loading" style={{ padding: 12 }}>Loading…</div>
                ) : orgs.length === 0 ? (
                  <div className="cv-error">
                    You don&rsquo;t own or belong to any workspaces yet.
                  </div>
                ) : (
                  <select
                    className="cv-input"
                    value={selectedOrg}
                    onChange={(e) => setSelectedOrg(e.target.value)}
                    required
                    disabled={submitting}
                  >
                    <option value="">— pick a workspace —</option>
                    {orgs.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                        {o.myRole === "owner" ? " · owner" : ""}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {error && <div className="cv-error">{error}</div>}

              <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
                <button
                  type="submit"
                  className="cv-btn cv-btn-primary"
                  disabled={submitting || !user || orgs?.length === 0}
                >
                  {submitting ? "Authorizing…" : "Authorize CLI"}
                </button>
                <Link href="/orgs" className="cv-btn">
                  Cancel
                </Link>
              </div>
            </form>
          </>
        )}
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
