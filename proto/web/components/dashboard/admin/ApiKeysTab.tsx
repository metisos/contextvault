"use client";

import { useCallback, useEffect, useState } from "react";
import { useDashboard } from "@/contexts/DashboardContext";
import { ApiError, apiKeys as apiKeysApi, agentPermissions } from "@/lib/api";
import type { AgentCapabilities, ApiKey, ApiKeyGrant } from "@/lib/types";

const CAPABILITY_FIELDS: { key: keyof AgentCapabilities; label: string; hint: string; danger?: boolean }[] = [
  { key: "read", label: "Read", hint: "View documents in scope" },
  { key: "create", label: "Create", hint: "Add new documents" },
  { key: "update_own", label: "Revise own", hint: "Edit documents it created" },
  { key: "update_any", label: "Revise any", hint: "Edit ANY document, including humans'", danger: true },
  { key: "delete", label: "Delete", hint: "Soft-delete documents", danger: true },
  { key: "move", label: "Move", hint: "Move / rename documents", danger: true },
];

export function ApiKeysTab() {
  const { org } = useDashboard();
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [createdToken, setCreatedToken] = useState<{ key: ApiKey; raw: string } | null>(null);
  const [permsTarget, setPermsTarget] = useState<ApiKey | null>(null);

  const reload = useCallback(async () => {
    try {
      const r = await apiKeysApi.list(org.id);
      setKeys(r.apiKeys);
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

  async function onRevoke(k: ApiKey) {
    if (!confirm(`Revoke API key "${k.name}"? Existing token will stop working within ~60s.`))
      return;
    try {
      await apiKeysApi.revoke(org.id, k.id);
      reload();
    } catch (e: unknown) {
      setError(formatErr(e));
    }
  }

  async function onDelete(k: ApiKey) {
    if (
      !confirm(
        `Delete API key "${k.name}" and remove its actor from the workspace? This is permanent.`,
      )
    )
      return;
    try {
      await apiKeysApi.delete(org.id, k.id);
      reload();
    } catch (e: unknown) {
      setError(formatErr(e));
    }
  }

  return (
    <div style={{ maxWidth: 880 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          marginBottom: 18,
          gap: 16,
        }}
      >
        <p style={{ fontSize: 13, color: "var(--text-3)", margin: 0, lineHeight: 1.55, maxWidth: 600 }}>
          API keys authenticate headless agents and operators that connect via the CLI or
          custom integrations. Each key is scoped to specific grant patterns — the agent gets
          exactly what you issue and nothing more.
        </p>
        <button
          className="cv-btn cv-btn-primary"
          onClick={() => setShowCreate(true)}
          style={{ flexShrink: 0 }}
        >
          + New API key
        </button>
      </div>

      {error && <div className="cv-error">{error}</div>}

      {loading ? (
        <div className="cv-loading">Loading…</div>
      ) : keys.length === 0 ? (
        <div
          style={{
            padding: 30,
            textAlign: "center",
            border: "1px dashed var(--border-strong)",
            borderRadius: 6,
            color: "var(--text-3)",
            fontSize: 13,
            background: "var(--bg-1)",
          }}
        >
          No API keys yet. Create one to let an agent or the CLI connect to this workspace.
        </div>
      ) : (
        <div className="cv-members-table">
          {keys.map((k) => (
            <div key={k.id} className="cv-members-row">
              <div style={{ minWidth: 0 }}>
                <div className="cv-members-name">
                  {k.name}
                  {k.revoked && <span className="cv-members-pill" style={{ color: "#b91c1c" }}>revoked</span>}
                </div>
                <div className="cv-members-meta mono">
                  {k.prefix}… · actor:{k.actor_id} · {k.grants.length}{" "}
                  grant{k.grants.length === 1 ? "" : "s"}
                  {k.last_used_at ? ` · used ${timeAgo(k.last_used_at)}` : " · never used"}
                </div>
              </div>
              <span
                className={`cv-members-pill cv-members-pill-${k.member_type === "operator" ? "owner" : "member"}`}
              >
                {k.member_type}
              </span>
              {/* Where this key was minted. Useful when a user has keys
               * scattered across dashboard, CLI, and connected apps
               * (MetisOS) — at a glance you can see "this came from
               * MetisOS" vs "I made this in the CLI." */}
              <span
                className="cv-members-pill"
                style={{
                  fontSize: 9.5,
                  letterSpacing: 0.12 + "em",
                  textTransform: "uppercase",
                  color: "var(--text-4)",
                  borderColor: "var(--border)",
                }}
                title={`Created via ${k.source}`}
              >
                {k.source === "metisos" ? "MetisOS" : k.source}
              </span>
              <div className="cv-members-actions">
                {!k.revoked && k.member_type !== "human" && (
                  <button
                    className="cv-btn"
                    onClick={() => setPermsTarget(k)}
                    style={{ fontSize: 11.5 }}
                  >
                    Permissions
                  </button>
                )}
                {!k.revoked && (
                  <button
                    className="cv-btn"
                    onClick={() => onRevoke(k)}
                    style={{ fontSize: 11.5 }}
                  >
                    Revoke
                  </button>
                )}
                <button
                  className="cv-btn"
                  onClick={() => onDelete(k)}
                  style={{ fontSize: 11.5 }}
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {showCreate && (
        <CreateApiKeyModal
          orgId={org.id}
          onClose={() => setShowCreate(false)}
          onCreated={(key, raw) => {
            setShowCreate(false);
            setCreatedToken({ key, raw });
            reload();
          }}
        />
      )}

      {createdToken && (
        <RevealTokenModal
          apiKey={createdToken.key}
          raw={createdToken.raw}
          onClose={() => setCreatedToken(null)}
        />
      )}

      {permsTarget && (
        <PermissionsModal
          orgId={org.id}
          apiKey={permsTarget}
          onClose={() => setPermsTarget(null)}
          onSaved={() => {
            setPermsTarget(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function PermissionsModal({
  orgId,
  apiKey,
  onClose,
  onSaved,
}: {
  orgId: string;
  apiKey: ApiKey;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [caps, setCaps] = useState<AgentCapabilities | null>(null);
  const [pattern, setPattern] = useState<string>(`ctx://${orgId}/**`);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const p = await agentPermissions.get(orgId, apiKey.actor_id);
        if (!live) return;
        setCaps(p.capabilities);
        setPattern(p.pattern);
      } catch (e: unknown) {
        if (live) setError(formatErr(e));
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [orgId, apiKey.actor_id]);

  function toggle(key: keyof AgentCapabilities) {
    setCaps((prev) => (prev ? { ...prev, [key]: !prev[key] } : prev));
  }

  async function onSave() {
    if (!caps) return;
    setSaving(true);
    setError(null);
    try {
      await agentPermissions.update(orgId, apiKey.actor_id, { capabilities: caps, pattern });
      onSaved();
    } catch (e: unknown) {
      setError(formatErr(e));
      setSaving(false);
    }
  }

  return (
    <div className="cv-modal-backdrop" onClick={onClose}>
      <div className="cv-modal" style={{ width: 520 }} onClick={(e) => e.stopPropagation()}>
        <div className="cv-modal-head">
          <h2 className="cv-modal-title">Permissions — {apiKey.name}</h2>
          <button className="cv-detail-close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="cv-modal-section">
          <p style={{ fontSize: 12.5, color: "var(--text-3)", marginTop: 0, lineHeight: 1.55 }}>
            What <code>{apiKey.actor_id}</code> may do in this workspace. New agents default to
            create + revise-own — they add documents and edit their own work, but never change
            documents created by people or other agents.
          </p>
          {error && <div className="cv-error">{error}</div>}
          {loading || !caps ? (
            <div className="cv-loading">Loading…</div>
          ) : (
            <>
              <div style={{ display: "flex", flexDirection: "column", gap: 4, marginBottom: 14 }}>
                {CAPABILITY_FIELDS.map((f) => (
                  <label
                    key={f.key}
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 10,
                      padding: "7px 8px",
                      borderRadius: 5,
                      cursor: "pointer",
                      background: caps[f.key] ? "var(--bg-1)" : "transparent",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={caps[f.key]}
                      onChange={() => toggle(f.key)}
                      disabled={saving}
                      style={{ marginTop: 2 }}
                    />
                    <span style={{ minWidth: 0 }}>
                      <span style={{ fontSize: 13, fontWeight: 500, color: f.danger ? "#b45309" : "var(--text-1)" }}>
                        {f.label}
                      </span>
                      <span style={{ display: "block", fontSize: 11.5, color: "var(--text-4)" }}>{f.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
              <div className="cv-form-row">
                <label className="cv-input-label">Scope</label>
                <input
                  className="cv-input mono"
                  value={pattern}
                  onChange={(e) => setPattern(e.target.value)}
                  disabled={saving}
                />
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
                <button className="cv-btn" onClick={onClose} disabled={saving}>
                  Cancel
                </button>
                <button className="cv-btn cv-btn-primary" onClick={onSave} disabled={saving}>
                  {saving ? "Saving…" : "Save permissions"}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function CreateApiKeyModal({
  orgId,
  onClose,
  onCreated,
}: {
  orgId: string;
  onClose: () => void;
  onCreated: (k: ApiKey, raw: string) => void;
}) {
  const [name, setName] = useState("");
  const [actorId, setActorId] = useState("");
  const [memberType, setMemberType] = useState<"agent" | "operator">("agent");
  // Default to a workspace-wide read + write grant. The daemon downgrades a
  // bare "write" for agents to create + revise-own, so a new agent can add
  // documents and revise its own work but not edit others'. Tune per-key later
  // via the Permissions editor.
  const [grants, setGrants] = useState<ApiKeyGrant[]>([
    { op: "read", pattern: `ctx://${orgId}/**` },
    { op: "write", pattern: `ctx://${orgId}/**` },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function updateGrant(i: number, patch: Partial<ApiKeyGrant>) {
    setGrants((prev) => prev.map((g, idx) => (idx === i ? { ...g, ...patch } : g)));
  }
  function addGrant() {
    setGrants((prev) => [...prev, { op: "read", pattern: `ctx://${orgId}/` }]);
  }
  function removeGrant(i: number) {
    setGrants((prev) => prev.filter((_, idx) => idx !== i));
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !actorId.trim()) {
      setError("name and actor_id are required");
      return;
    }
    setSubmitting(true);
    try {
      const r = await apiKeysApi.create(orgId, {
        name: name.trim(),
        actor_id: actorId.trim(),
        member_type: memberType,
        grants: grants.filter((g) => g.pattern.trim().length > 0),
      });
      onCreated(r.apiKey, r.raw_token);
    } catch (e: unknown) {
      setError(formatErr(e));
      setSubmitting(false);
    }
  }

  return (
    <div className="cv-modal-backdrop" onClick={onClose}>
      <div className="cv-modal" style={{ width: 560 }} onClick={(e) => e.stopPropagation()}>
        <div className="cv-modal-head">
          <h2 className="cv-modal-title">New API key</h2>
          <button className="cv-detail-close" onClick={onClose}>
            ×
          </button>
        </div>
        <form onSubmit={onSubmit} className="cv-modal-section">
          <div className="cv-form-row">
            <label className="cv-input-label">Display name</label>
            <input
              className="cv-input"
              autoFocus
              required
              placeholder="production-curator"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={submitting}
            />
          </div>
          <div className="cv-form-row">
            <label className="cv-input-label">actor_id</label>
            <input
              className="cv-input mono"
              required
              placeholder="curator-prod"
              value={actorId}
              onChange={(e) => setActorId(e.target.value.toLowerCase())}
              disabled={submitting}
              pattern="[a-z0-9][a-z0-9_-]{1,63}"
              title="2–64 chars, lowercase, alphanumeric + - + _"
            />
            <div style={{ marginTop: 4, fontSize: 11, color: "var(--text-4)" }}>
              How this agent appears in provenance and Team Members. Lowercase alphanumeric
              plus <code>-</code> and <code>_</code>.
            </div>
          </div>
          <div className="cv-form-row">
            <label className="cv-input-label">Type</label>
            <div style={{ display: "flex", gap: 8 }}>
              {(["agent", "operator"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`cv-btn ${memberType === t ? "cv-btn-primary" : ""}`}
                  onClick={() => setMemberType(t)}
                  disabled={submitting}
                >
                  {t}
                </button>
              ))}
            </div>
            <div style={{ marginTop: 4, fontSize: 11, color: "var(--text-4)" }}>
              Agents are stateless (per-request); operators are stateful and heartbeat.
            </div>
          </div>

          <div className="cv-form-row">
            <label className="cv-input-label">Grants</label>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {grants.map((g, i) => (
                <div key={i} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <select
                    className="cv-input"
                    value={g.op}
                    onChange={(e) =>
                      updateGrant(i, { op: e.target.value as "read" | "write" })
                    }
                    disabled={submitting}
                    style={{ width: 100 }}
                  >
                    <option value="read">read</option>
                    <option value="write">write</option>
                  </select>
                  <input
                    className="cv-input mono"
                    value={g.pattern}
                    onChange={(e) => updateGrant(i, { pattern: e.target.value })}
                    placeholder={`ctx://${orgId}/**`}
                    disabled={submitting}
                    style={{ flex: 1, fontSize: 12 }}
                  />
                  {grants.length > 1 && (
                    <button
                      type="button"
                      className="cv-btn"
                      onClick={() => removeGrant(i)}
                      disabled={submitting}
                      title="Remove"
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
              <button
                type="button"
                className="cv-btn"
                onClick={addGrant}
                disabled={submitting}
                style={{ alignSelf: "flex-start", fontSize: 12 }}
              >
                + Add grant
              </button>
            </div>
            <div style={{ marginTop: 4, fontSize: 11, color: "var(--text-4)" }}>
              Must start with <code>ctx://{orgId}/</code>. Use{" "}
              <code>**</code> for recursive, <code>*</code> for one segment.
            </div>
          </div>

          {error && <div className="cv-error">{error}</div>}

          <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
            <button type="submit" className="cv-btn cv-btn-primary" disabled={submitting}>
              {submitting ? "Creating…" : "Create key"}
            </button>
            <button type="button" className="cv-btn" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function RevealTokenModal({
  apiKey,
  raw,
  onClose,
}: {
  apiKey: ApiKey;
  raw: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  function onCopy() {
    navigator.clipboard.writeText(raw).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      },
      () => undefined,
    );
  }

  return (
    <div className="cv-modal-backdrop" onClick={onClose}>
      <div className="cv-modal" style={{ width: 560 }} onClick={(e) => e.stopPropagation()}>
        <div className="cv-modal-head">
          <h2 className="cv-modal-title">{apiKey.name}</h2>
          <button className="cv-detail-close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="cv-modal-section">
          <div className="cv-error" style={{ marginBottom: 12 }}>
            ⚠ Copy this token now. We never show it again. Anyone with it can act as{" "}
            <strong>{apiKey.actor_id}</strong> in this workspace.
          </div>
          <div
            style={{
              padding: 12,
              background: "var(--bg-2)",
              border: "1px solid var(--border)",
              borderRadius: 4,
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              wordBreak: "break-all",
              userSelect: "all",
            }}
          >
            {raw}
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
            <button className="cv-btn cv-btn-primary" onClick={onCopy}>
              {copied ? "Copied ✓" : "Copy token"}
            </button>
            <button className="cv-btn" onClick={onClose}>
              I&apos;ve saved it
            </button>
          </div>
          <div style={{ marginTop: 12, fontSize: 11.5, color: "var(--text-3)", lineHeight: 1.55 }}>
            Use it as a bearer credential against the Context Vault API:
            <pre
              style={{
                marginTop: 6,
                padding: 8,
                background: "var(--bg-1)",
                border: "1px solid var(--border)",
                borderRadius: 4,
                fontSize: 11,
                overflow: "auto",
              }}
            >
              {`curl ${typeof window !== "undefined" ? window.location.origin : ""}/api/cv/catalog \\
  -H "Authorization: Bearer ${raw.slice(0, 16)}…"`}
            </pre>
          </div>
        </div>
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

function timeAgo(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (isNaN(ms)) return iso;
  if (ms < 60_000) return "just now";
  if (ms < 3600_000) return `${Math.floor(ms / 60_000)}m ago`;
  if (ms < 86400_000) return `${Math.floor(ms / 3600_000)}h ago`;
  return `${Math.floor(ms / 86400_000)}d ago`;
}
