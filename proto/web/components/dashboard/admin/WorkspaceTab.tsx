"use client";

import { useState } from "react";
import { useDashboard } from "@/contexts/DashboardContext";
import { orgs as orgsApi, ApiError } from "@/lib/api";

export function WorkspaceTab() {
  const { org } = useDashboard();
  const [name, setName] = useState(org.name);
  const [description, setDescription] = useState(org.description ?? "");
  const [aboutMission, setAboutMission] = useState(org.aboutMission ?? "");
  const [voiceConventions, setVoiceConventions] = useState(org.voiceConventions ?? "");
  const [glossary, setGlossary] = useState(org.glossary ?? "");
  const [extraMarkdown, setExtraMarkdown] = useState(org.extraMarkdown ?? "");
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const dirty =
    name !== org.name ||
    description !== (org.description ?? "") ||
    aboutMission !== (org.aboutMission ?? "") ||
    voiceConventions !== (org.voiceConventions ?? "") ||
    glossary !== (org.glossary ?? "") ||
    extraMarkdown !== (org.extraMarkdown ?? "");

  async function save() {
    if (!name.trim()) {
      setError("Name cannot be empty.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await orgsApi.update(org.id, {
        name: name.trim(),
        description: description.trim(),
        aboutMission: aboutMission.trim(),
        voiceConventions: voiceConventions.trim(),
        glossary: glossary.trim(),
        extraMarkdown: extraMarkdown.trim(),
      });
      setSavedAt(Date.now());
      setTimeout(() => location.reload(), 700);
    } catch (e: unknown) {
      setError(e instanceof ApiError ? `${e.code} (${e.status})` : String(e));
    } finally {
      setSaving(false);
    }
  }

  function reset() {
    setName(org.name);
    setDescription(org.description ?? "");
    setAboutMission(org.aboutMission ?? "");
    setVoiceConventions(org.voiceConventions ?? "");
    setGlossary(org.glossary ?? "");
    setExtraMarkdown(org.extraMarkdown ?? "");
    setError(null);
  }

  // approximate token estimate for the company context block (4 chars ≈ 1 token)
  const ctxText = [aboutMission, voiceConventions, glossary, extraMarkdown]
    .filter((s) => s.trim())
    .join("\n\n");
  const approxTokens = Math.round(ctxText.length / 4);

  return (
    <div style={{ maxWidth: 720 }}>
      {/* Identity */}
      <div className="cv-card" style={{ padding: "20px 22px" }}>
        <div className="cv-section-title">Identity</div>

        <div className="cv-modal-section" style={{ marginTop: 8 }}>
          <div className="cv-dest-field-label">Workspace ID</div>
          <div
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              color: "var(--text-3)",
              padding: "6px 10px",
              background: "var(--bg-1)",
              border: "1px solid var(--border)",
              borderRadius: 4,
            }}
          >
            {org.id}
          </div>
          <div style={{ marginTop: 4, fontSize: 11.5, color: "var(--text-4)" }}>
            URIs in this workspace are prefixed with <span className="mono">ctx://{org.id}/</span>.
            The ID is immutable.
          </div>
        </div>

        <div className="cv-modal-section">
          <div className="cv-dest-field-label">Name</div>
          <input
            className="cv-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={saving}
          />
        </div>

        <div className="cv-modal-section">
          <div className="cv-dest-field-label">Description</div>
          <textarea
            className="cv-input cv-textarea"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Short one-liner shown on the workspace switcher and chat header"
            disabled={saving}
          />
        </div>
      </div>

      {/* Company context */}
      <div className="cv-card" style={{ padding: "20px 22px", marginTop: 18 }}>
        <div className="cv-section-title">
          Company context
          {approxTokens > 0 && (
            <span
              style={{
                marginLeft: 10,
                fontFamily: "var(--font-mono)",
                fontSize: 10.5,
                color: "var(--text-4)",
                fontWeight: 400,
                textTransform: "none",
                letterSpacing: 0,
              }}
            >
              ~{approxTokens} tokens
            </span>
          )}
        </div>
        <div
          style={{
            fontSize: 12.5,
            color: "var(--text-3)",
            marginBottom: 14,
            lineHeight: 1.5,
          }}
        >
          What MetisOS knows about your organization. Each section is injected as a labeled block
          into the agent&apos;s cached system prompt — only sections you fill in are sent. Cached
          across turns, so most of the cost is paid once.
        </div>

        <div className="cv-modal-section" style={{ marginTop: 4 }}>
          <div className="cv-dest-field-label">About / mission</div>
          <textarea
            className="cv-input cv-textarea"
            rows={3}
            value={aboutMission}
            onChange={(e) => setAboutMission(e.target.value)}
            placeholder={
              "e.g. We're a fintech compliance platform serving mid-market banks in EMEA. Our customers are heads of compliance and risk; success means we help them ship audits faster."
            }
            disabled={saving}
          />
        </div>

        <div className="cv-modal-section">
          <div className="cv-dest-field-label">Voice & conventions</div>
          <textarea
            className="cv-input cv-textarea"
            rows={3}
            value={voiceConventions}
            onChange={(e) => setVoiceConventions(e.target.value)}
            placeholder={
              "e.g. We refer to customers as 'partners'. All decisions are recorded as ADRs (Architecture Decision Records) numbered ADR-NNN. Q4 means calendar Q4, never fiscal."
            }
            disabled={saving}
          />
        </div>

        <div className="cv-modal-section">
          <div className="cv-dest-field-label">Glossary</div>
          <textarea
            className="cv-input cv-textarea"
            rows={4}
            value={glossary}
            onChange={(e) => setGlossary(e.target.value)}
            placeholder={
              "Domain acronyms, one per line:\n- ADR: Architecture Decision Record\n- MSA: Master Service Agreement\n- POV: Proof of Value (paid pilot)"
            }
            disabled={saving}
          />
        </div>

        <div className="cv-modal-section">
          <div className="cv-dest-field-label">Additional context (markdown, optional)</div>
          <textarea
            className="cv-input cv-textarea"
            rows={4}
            value={extraMarkdown}
            onChange={(e) => setExtraMarkdown(e.target.value)}
            placeholder={
              "Anything else MetisOS should know — stakeholders, key docs, current priorities, ongoing initiatives. Plain markdown supported."
            }
            disabled={saving}
            style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}
          />
        </div>
      </div>

      {error && <div className="cv-error" style={{ margin: "16px 0 0" }}>{error}</div>}
      {savedAt && !error && (
        <div
          style={{
            margin: "16px 0 0",
            padding: "8px 10px",
            borderRadius: 4,
            background: "var(--accent-soft)",
            border: "1px solid var(--accent-line)",
            color: "var(--accent-text)",
            fontSize: 12,
          }}
        >
          Saved. Reloading…
        </div>
      )}

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
        <button type="button" className="cv-btn" onClick={reset} disabled={!dirty || saving}>
          Reset
        </button>
        <button
          type="button"
          className="cv-btn cv-btn-primary"
          onClick={save}
          disabled={!dirty || saving}
        >
          {saving ? "Saving…" : "Save changes"}
        </button>
      </div>

      <div
        style={{
          marginTop: 24,
          padding: "12px 14px",
          border: "1px solid var(--border)",
          background: "var(--bg-1)",
          borderRadius: 6,
          fontSize: 12,
          color: "var(--text-3)",
          lineHeight: 1.55,
        }}
      >
        <strong style={{ color: "var(--text-2)" }}>Tip:</strong> after saving, open the chat
        panel and ask &ldquo;What do you know about my organization?&rdquo; to see the new
        context land. Workspace members (multi-owner), API tokens, and visibility/sharing
        controls are all on the roadmap.
      </div>
    </div>
  );
}
