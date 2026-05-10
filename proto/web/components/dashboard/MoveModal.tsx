"use client";

import { useEffect, useMemo, useState } from "react";
import { useDashboard } from "@/contexts/DashboardContext";
import { artifacts as artifactsApi, ApiError } from "@/lib/api";
import { parseCtxUri } from "@/lib/types";
import { deptColor, deptLabel } from "@/lib/depts";

const NEW_SENTINEL = "__new__";

function normalizePath(s: string): string {
  return s
    .toLowerCase()
    .split("/")
    .map((seg) => seg.trim().replace(/[^a-z0-9_-]+/g, "-").replace(/^-|-$/g, ""))
    .filter(Boolean)
    .join("/");
}

export function MoveModal({ uri, onClose }: { uri: string; onClose: () => void }) {
  const { org, artifacts, refresh, setSelectedUri } = useDashboard();
  const a = artifacts.find((x) => x.uri === uri);
  const parsed = a ? parseCtxUri(a.uri) : null;

  // Existing depts/folders for the picker (same shape as Uploads page)
  const { depts, foldersByDept } = useMemo(() => {
    const deptSet = new Set<string>();
    const folders: Record<string, Set<string>> = {};
    for (const art of artifacts) {
      const p = parseCtxUri(art.uri);
      if (!p) continue;
      deptSet.add(p.dept);
      if (p.folders.length > 0) {
        if (!folders[p.dept]) folders[p.dept] = new Set();
        for (let i = 1; i <= p.folders.length; i++) {
          folders[p.dept].add(p.folders.slice(0, i).join("/"));
        }
      }
    }
    const folderArrays: Record<string, string[]> = {};
    for (const [d, set] of Object.entries(folders)) folderArrays[d] = Array.from(set).sort();
    return { depts: Array.from(deptSet).sort(), foldersByDept: folderArrays };
  }, [artifacts]);

  const initialDept = parsed?.dept || "";
  const initialFolder = parsed?.folders.join("/") || "";
  const initialSlug = parsed?.slug || "";

  const [dept, setDept] = useState<string>(initialDept);
  const [folder, setFolder] = useState<string>(initialFolder);
  const [slug, setSlug] = useState<string>(initialSlug);
  const [deptMode, setDeptMode] = useState<"select" | "custom">("select");
  const [folderMode, setFolderMode] = useState<"select" | "custom">("select");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const availableFolders = useMemo(
    () => (dept && foldersByDept[dept]) || [],
    [dept, foldersByDept],
  );

  // Close on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!a || !parsed) return null;

  const cleanDept = normalizePath(dept).split("/")[0] || "";
  const cleanFolder = normalizePath(folder);
  const cleanSlug = normalizePath(slug).split("/").pop() || "";

  const newUri = cleanDept && cleanSlug
    ? `ctx://${org.id}/${cleanDept}${cleanFolder ? "/" + cleanFolder : ""}/${cleanSlug}`
    : "";

  const isSame = newUri === uri;
  const canMove = !!newUri && !isSame && !submitting;

  async function onSubmit() {
    if (!canMove || !newUri) return;
    setSubmitting(true);
    setError(null);
    try {
      await artifactsApi.move(org.id, uri, newUri);
      // Refresh the dashboard cache and re-select the moved artifact under its new URI.
      refresh();
      setSelectedUri(newUri);
      onClose();
    } catch (e: unknown) {
      const msg =
        e instanceof ApiError ? `${e.code} (${e.status})` : e instanceof Error ? e.message : String(e);
      setError(msg);
      setSubmitting(false);
    }
  }

  return (
    <div className="cv-modal-backdrop" onClick={onClose}>
      <div className="cv-modal" onClick={(e) => e.stopPropagation()}>
        <div className="cv-modal-head">
          <h2 className="cv-modal-title">Move artifact</h2>
          <button className="cv-detail-close" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="cv-modal-section">
          <div className="cv-dest-field-label">Current</div>
          <div
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              color: "var(--text-2)",
              padding: "6px 10px",
              background: "var(--bg-1)",
              border: "1px solid var(--border)",
              borderRadius: 4,
              wordBreak: "break-all",
            }}
          >
            {uri}
          </div>
        </div>

        <div className="cv-modal-section">
          <div className="cv-dest-field-label" style={{ marginBottom: 10 }}>New destination</div>
          <div className="cv-dest-grid">
            <div>
              <div className="cv-dest-field-label">Department</div>
              {deptMode === "select" && depts.length > 0 ? (
                <select
                  className="cv-input"
                  value={depts.includes(dept) ? dept : ""}
                  onChange={(e) => {
                    if (e.target.value === NEW_SENTINEL) {
                      setDeptMode("custom");
                      setDept("");
                    } else {
                      setDept(e.target.value);
                      setFolder("");
                    }
                  }}
                >
                  <option value="" disabled>
                    Choose a department…
                  </option>
                  {depts.map((d) => (
                    <option key={d} value={d}>
                      {deptLabel(d)} ({d})
                    </option>
                  ))}
                  <option value={NEW_SENTINEL}>+ New department…</option>
                </select>
              ) : (
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    className="cv-input"
                    placeholder="e.g. engineering, sales, legal"
                    value={dept}
                    onChange={(e) => setDept(e.target.value)}
                    autoFocus
                  />
                  {depts.length > 0 && (
                    <button
                      type="button"
                      className="cv-btn"
                      onClick={() => {
                        setDeptMode("select");
                        setDept("");
                      }}
                    >
                      ↺
                    </button>
                  )}
                </div>
              )}
              {cleanDept && (
                <div
                  style={{
                    marginTop: 6,
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 11.5,
                    color: "var(--text-3)",
                  }}
                >
                  <span className="cv-domain-dot" style={{ background: deptColor(cleanDept) }} />
                  <span className="mono">{cleanDept}</span>
                </div>
              )}
            </div>

            <div>
              <div className="cv-dest-field-label">Folder (optional)</div>
              {folderMode === "select" ? (
                <select
                  className="cv-input"
                  value={folder}
                  onChange={(e) => {
                    if (e.target.value === NEW_SENTINEL) {
                      setFolderMode("custom");
                      setFolder("");
                    } else {
                      setFolder(e.target.value);
                    }
                  }}
                  disabled={!cleanDept}
                >
                  <option value="">(top level of {cleanDept || "department"})</option>
                  {availableFolders.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                  <option value={NEW_SENTINEL}>+ New folder…</option>
                </select>
              ) : (
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    className="cv-input"
                    placeholder="e.g. q4-board, contracts/2026"
                    value={folder}
                    onChange={(e) => setFolder(e.target.value)}
                    disabled={!cleanDept}
                    autoFocus
                  />
                  <button
                    type="button"
                    className="cv-btn"
                    onClick={() => {
                      setFolderMode("select");
                      setFolder("");
                    }}
                  >
                    ↺
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="cv-modal-section">
          <div className="cv-dest-field-label">Slug</div>
          <input
            className="cv-input"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="kebab-case identifier"
          />
        </div>

        <div className="cv-modal-section">
          <div className="cv-dest-field-label">Preview</div>
          <div
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              padding: "6px 10px",
              background: isSame ? "var(--bg-soft)" : "var(--accent-soft)",
              border: `1px solid ${isSame ? "var(--border)" : "var(--accent-line)"}`,
              borderRadius: 4,
              wordBreak: "break-all",
              color: isSame ? "var(--text-3)" : "var(--accent-text)",
            }}
          >
            {newUri || <span style={{ color: "var(--text-4)" }}>fill in department + slug</span>}
            {isSame && (
              <span style={{ marginLeft: 8, color: "var(--text-4)", fontSize: 11 }}>
                (same as current)
              </span>
            )}
          </div>
        </div>

        {error && <div className="cv-error" style={{ margin: "12px 0 0" }}>{error}</div>}

        <div className="cv-modal-actions">
          <button type="button" className="cv-btn" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button type="button" className="cv-btn cv-btn-primary" onClick={onSubmit} disabled={!canMove}>
            {submitting ? "Moving…" : "Move"}
          </button>
        </div>
      </div>
    </div>
  );
}
