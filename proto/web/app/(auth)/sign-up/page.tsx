"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { Logo } from "@/components/Logo";

function safeReturnTo(raw: string | null): string {
  if (!raw) return "/orgs";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/orgs";
  return raw;
}

export default function SignUpPage() {
  // useSearchParams must be inside a Suspense boundary for static rendering.
  return (
    <Suspense
      fallback={
        <div className="cv-auth-shell">
          <div className="cv-loading">Loading…</div>
        </div>
      }
    >
      <SignUpInner />
    </Suspense>
  );
}

function SignUpInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnTo = safeReturnTo(searchParams.get("returnTo"));
  const { user, loading, signUp, signInWithGoogle } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && user) router.replace(returnTo);
  }, [user, loading, router, returnTo]);

  async function onEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    setSubmitting(true);
    try {
      await signUp(email, password);
      router.replace(returnTo);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Sign-up failed");
    } finally {
      setSubmitting(false);
    }
  }

  async function onGoogle() {
    setError(null);
    setSubmitting(true);
    try {
      await signInWithGoogle();
      router.replace(returnTo);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Google sign-up failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="cv-auth-shell">
      <div className="cv-auth-card">
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 18 }}>
          <Logo />
          <span className="cv-wordmark">Context Vault</span>
        </div>

        <h1 className="cv-auth-title">Create your workspace</h1>
        <p className="cv-auth-sub">
          Free to start. Self-host any time — your data is content-addressed and portable.
        </p>

        {error && <div className="cv-auth-error">{error}</div>}

        <button onClick={onGoogle} disabled={submitting} className="cv-auth-google" type="button">
          <GoogleIcon />
          <span>Continue with Google</span>
        </button>

        <div className="cv-auth-divider">or with email</div>

        <form onSubmit={onEmailSubmit}>
          <div className="cv-form-row">
            <label className="cv-input-label" htmlFor="email">Email</label>
            <input
              id="email"
              className="cv-input"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="cv-form-row">
            <label className="cv-input-label" htmlFor="password">Password</label>
            <input
              id="password"
              className="cv-input"
              type="password"
              autoComplete="new-password"
              minLength={6}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <button type="submit" disabled={submitting} className="cv-btn cv-btn-primary" style={{ width: "100%", justifyContent: "center", padding: "9px 12px" }}>
            {submitting ? "Creating…" : "Create account"}
          </button>
        </form>

        <div className="cv-auth-foot">
          Already have an account? <Link href="/sign-in">Sign in</Link>
        </div>
      </div>
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden>
      <path
        fill="#EA4335"
        d="M9 3.5c1.78 0 3.07.77 3.78 1.42l2.78-2.7C13.84.95 11.62 0 9 0 5.4 0 2.31 2.07.74 5.05l3.16 2.45C4.65 5.13 6.6 3.5 9 3.5z"
      />
      <path
        fill="#4285F4"
        d="M17.64 9.2c0-.63-.06-1.25-.16-1.84H9v3.5h4.84c-.21 1.13-.85 2.1-1.83 2.74l2.85 2.21c1.66-1.54 2.78-3.8 2.78-6.61z"
      />
      <path
        fill="#FBBC05"
        d="M3.9 10.5a5.4 5.4 0 010-3l-3.16-2.45A9 9 0 000 9c0 1.45.35 2.82.96 4.05l3.16-2.55z"
      />
      <path
        fill="#34A853"
        d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.85-2.21c-.79.53-1.81.85-3.11.85-2.4 0-4.43-1.62-5.16-3.79l-3.16 2.55C2.31 15.93 5.4 18 9 18z"
      />
    </svg>
  );
}
