"use client";

import { useCallback, useEffect, useState } from "react";
import { useDashboard } from "@/contexts/DashboardContext";
import { useAuth } from "@/contexts/AuthContext";
import {
  ApiError,
  invites as invitesApi,
  members as membersApi,
} from "@/lib/api";
import type { Invite, Member } from "@/lib/types";

export function MembersTab() {
  const { org } = useDashboard();
  const { user } = useAuth();
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [flash, setFlash] = useState<{ type: "info" | "error"; text: string } | null>(null);

  const reload = useCallback(async () => {
    try {
      const [m, i] = await Promise.all([
        membersApi.list(org.id),
        invitesApi.list(org.id).catch(() => ({ invites: [] as Invite[] })),
      ]);
      setMembers(m.members);
      setInvites(i.invites);
      setError(null);
    } catch (e: unknown) {
      setError(formatErr(e));
    } finally {
      setLoading(false);
    }
  }, [org.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    reload();
  }, [reload]);

  async function onInvite(e: React.FormEvent) {
    e.preventDefault();
    const email = inviteEmail.trim();
    if (!email) return;
    setSubmitting(true);
    setFlash(null);
    try {
      const r = await invitesApi.create(org.id, { email });
      setInviteEmail("");
      // Surface deliverability status so the owner knows whether to chase a
      // separate channel (Slack, etc.) — Resend failures don't 500 the API.
      const raw = (r as unknown as { email_sent?: boolean; email_error?: string });
      if (raw.email_sent === false) {
        setFlash({
          type: "error",
          text: `Invite created but email failed: ${raw.email_error || "unknown error"}. Use the "Copy link" button to share manually.`,
        });
      } else {
        setFlash({ type: "info", text: `Invitation sent to ${email}.` });
      }
      reload();
    } catch (e: unknown) {
      setFlash({ type: "error", text: formatErr(e) });
    } finally {
      setSubmitting(false);
    }
  }

  async function onRevokeInvite(token: string, email: string) {
    if (!confirm(`Revoke pending invite for ${email}?`)) return;
    try {
      await invitesApi.revoke(org.id, token);
      reload();
    } catch (e: unknown) {
      setFlash({ type: "error", text: formatErr(e) });
    }
  }

  async function onRemoveMember(m: Member) {
    if (m.memberId === user?.uid && !confirm("Leave this workspace? You'll lose access immediately.")) {
      return;
    }
    if (m.memberId !== user?.uid && !confirm(`Remove ${m.email || m.memberId} from the workspace?`)) {
      return;
    }
    try {
      await membersApi.remove(org.id, m.memberId);
      reload();
    } catch (e: unknown) {
      setFlash({ type: "error", text: formatErr(e) });
    }
  }

  async function onChangeRole(m: Member) {
    const next = m.role === "owner" ? "member" : "owner";
    if (!confirm(`Change ${m.email || m.memberId}'s role to "${next}"?`)) return;
    try {
      await membersApi.setRole(org.id, m.memberId, next);
      reload();
    } catch (e: unknown) {
      setFlash({ type: "error", text: formatErr(e) });
    }
  }

  function copyInviteLink(token: string) {
    const url = `${window.location.origin}/accept-invite?token=${encodeURIComponent(token)}&org=${encodeURIComponent(org.id)}`;
    navigator.clipboard.writeText(url).then(
      () => setFlash({ type: "info", text: "Invite link copied to clipboard." }),
      () => setFlash({ type: "error", text: "Couldn't copy — your browser blocked it." }),
    );
  }

  return (
    <div style={{ maxWidth: 880 }}>
      <p style={{ fontSize: 13, color: "var(--text-3)", marginBottom: 18, lineHeight: 1.55 }}>
        Invite humans to {org.name} by email. Members get read+write on every artifact in the
        workspace; tune individual permissions in the <strong>Permissions</strong> tab.
      </p>

      {/* Invite form */}
      <form onSubmit={onInvite} className="cv-form-card" style={{ marginBottom: 24 }}>
        <div className="cv-dest-field-label">Invite by email</div>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <input
            className="cv-input"
            type="email"
            placeholder="teammate@company.com"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            required
            disabled={submitting}
            style={{ flex: 1 }}
          />
          <button
            type="submit"
            className="cv-btn cv-btn-primary"
            disabled={submitting || !inviteEmail.trim()}
          >
            {submitting ? "Sending…" : "Send invite"}
          </button>
        </div>
        <div style={{ marginTop: 6, fontSize: 11.5, color: "var(--text-4)" }}>
          We&rsquo;ll email a unique link that expires in 7 days. The recipient must sign in
          with the same email to accept.
        </div>
      </form>

      {flash && (
        <div
          className={flash.type === "error" ? "cv-error" : "cv-info-banner"}
          style={{ marginBottom: 18 }}
        >
          {flash.text}
        </div>
      )}

      {error && <div className="cv-error">{error}</div>}

      {loading ? (
        <div className="cv-loading">Loading…</div>
      ) : (
        <>
          {/* Pending invites */}
          {invites.length > 0 && (
            <section style={{ marginBottom: 28 }}>
              <h3 className="cv-section-title">Pending invites · {invites.length}</h3>
              <div className="cv-members-table">
                {invites.map((inv) => (
                  <div key={inv.token} className="cv-members-row">
                    <div style={{ minWidth: 0 }}>
                      <div className="cv-members-name">{inv.email}</div>
                      <div className="cv-members-meta">
                        invited {timeAgo(inv.invited_at)} · expires {dateOnly(inv.expires_at)}
                      </div>
                    </div>
                    <span className="cv-members-pill cv-members-pill-pending">pending</span>
                    <div className="cv-members-actions">
                      <button
                        className="cv-btn"
                        onClick={() => copyInviteLink(inv.token)}
                        style={{ fontSize: 11.5 }}
                      >
                        Copy link
                      </button>
                      <button
                        className="cv-btn"
                        onClick={() => onRevokeInvite(inv.token, inv.email)}
                        style={{ fontSize: 11.5 }}
                      >
                        Revoke
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Active members */}
          <section>
            <h3 className="cv-section-title">Members · {members.length}</h3>
            <div className="cv-members-table">
              {members.length === 0 ? (
                <div style={{ padding: 16, fontSize: 12.5, color: "var(--text-3)" }}>
                  No members yet — invite someone above to get started.
                </div>
              ) : (
                members.map((m) => {
                  const isSelf = m.memberId === user?.uid;
                  return (
                    <div key={m.memberId} className="cv-members-row">
                      <div style={{ minWidth: 0 }}>
                        <div className="cv-members-name">
                          {m.email || m.display_name || m.memberId}
                          {isSelf && (
                            <span className="cv-members-self">you</span>
                          )}
                        </div>
                        <div className="cv-members-meta mono">{m.memberId}</div>
                      </div>
                      <span
                        className={`cv-members-pill cv-members-pill-${m.role === "owner" ? "owner" : "member"}`}
                      >
                        {m.role}
                      </span>
                      <div className="cv-members-actions">
                        <button
                          className="cv-btn"
                          onClick={() => onChangeRole(m)}
                          style={{ fontSize: 11.5 }}
                        >
                          {m.role === "owner" ? "Demote" : "Promote"}
                        </button>
                        <button
                          className="cv-btn"
                          onClick={() => onRemoveMember(m)}
                          style={{ fontSize: 11.5 }}
                        >
                          {isSelf ? "Leave" : "Remove"}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </>
      )}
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

function timeAgo(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (isNaN(ms)) return iso;
  if (ms < 60_000) return "just now";
  if (ms < 3600_000) return `${Math.floor(ms / 60_000)}m ago`;
  if (ms < 86400_000) return `${Math.floor(ms / 3600_000)}h ago`;
  return `${Math.floor(ms / 86400_000)}d ago`;
}

function dateOnly(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString();
  } catch {
    return iso;
  }
}
