"use client";

import { useEffect, useMemo, useState } from "react";
import { useDashboard } from "@/contexts/DashboardContext";
import { parseCtxUri } from "@/lib/types";

export type Scope = "workspace" | "dept" | "folder" | "artifact";

export interface PathPickerValue {
  scope: Scope;
  pattern: string; // computed glob
  dept?: string;
  folder?: string;
  slug?: string;
}

const NEW_SENTINEL = "__new__";

function normalize(s: string): string {
  return s
    .toLowerCase()
    .split("/")
    .map((seg) => seg.trim().replace(/[^a-z0-9_-]+/g, "-").replace(/^-|-$/g, ""))
    .filter(Boolean)
    .join("/");
}

export function PathPicker({
  value,
  onChange,
}: {
  value: PathPickerValue;
  onChange: (v: PathPickerValue) => void;
}) {
  const { org, artifacts } = useDashboard();

  // Existing depts/folders/slugs derived from artifact URIs.
  const { depts, foldersByDept, slugsByFolder } = useMemo(() => {
    const deptSet = new Set<string>();
    const folders: Record<string, Set<string>> = {};
    const slugs: Record<string, Array<{ slug: string; uri: string; name: string }>> = {};
    for (const a of artifacts) {
      const p = parseCtxUri(a.uri);
      if (!p) continue;
      deptSet.add(p.dept);
      if (p.folders.length > 0) {
        if (!folders[p.dept]) folders[p.dept] = new Set();
        for (let i = 1; i <= p.folders.length; i++) {
          folders[p.dept].add(p.folders.slice(0, i).join("/"));
        }
      }
      const folderKey = `${p.dept}|${p.folders.join("/")}`;
      if (!slugs[folderKey]) slugs[folderKey] = [];
      slugs[folderKey].push({ slug: p.slug, uri: a.uri, name: a.name });
    }
    return {
      depts: Array.from(deptSet).sort(),
      foldersByDept: Object.fromEntries(
        Object.entries(folders).map(([k, v]) => [k, Array.from(v).sort()]),
      ),
      slugsByFolder: slugs,
    };
  }, [artifacts]);

  const [scope, setScope] = useState<Scope>(value.scope);
  const [dept, setDept] = useState(value.dept ?? "");
  const [folder, setFolder] = useState(value.folder ?? "");
  const [slug, setSlug] = useState(value.slug ?? "");
  const [deptCustom, setDeptCustom] = useState(false);
  const [folderCustom, setFolderCustom] = useState(false);

  // Compute the glob pattern from current selections.
  const pattern = useMemo(() => {
    const d = normalize(dept).split("/")[0] || "";
    const f = normalize(folder);
    const s = normalize(slug).split("/").pop() || "";
    if (scope === "workspace") return `ctx://${org.id}/**`;
    if (scope === "dept") return d ? `ctx://${org.id}/${d}/**` : "";
    if (scope === "folder") {
      if (!d) return "";
      return f ? `ctx://${org.id}/${d}/${f}/**` : `ctx://${org.id}/${d}/**`;
    }
    if (scope === "artifact") {
      if (!d || !s) return "";
      return f ? `ctx://${org.id}/${d}/${f}/${s}` : `ctx://${org.id}/${d}/${s}`;
    }
    return "";
  }, [scope, dept, folder, slug, org.id]);

  // Push computed value upward whenever any input changes.
  useEffect(() => {
    onChange({ scope, pattern, dept: dept || undefined, folder: folder || undefined, slug: slug || undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pattern, scope]);

  const availableFolders = (dept && foldersByDept[dept]) || [];
  const availableSlugs = slugsByFolder[`${dept}|${folder}`] || [];

  return (
    <div>
      <div className="cv-dest-field-label">Scope</div>
      <div className="cv-scope-grid">
        {(
          [
            { id: "workspace", label: "Whole workspace", sub: "All artifacts in this org" },
            { id: "dept", label: "A department", sub: "All artifacts in one department" },
            { id: "folder", label: "A folder", sub: "All artifacts under a folder (recursive)" },
            { id: "artifact", label: "Single artifact", sub: "One specific URI" },
          ] as Array<{ id: Scope; label: string; sub: string }>
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            className={`cv-scope-card ${scope === opt.id ? "active" : ""}`}
            onClick={() => setScope(opt.id)}
          >
            <div className="cv-scope-label">{opt.label}</div>
            <div className="cv-scope-sub">{opt.sub}</div>
          </button>
        ))}
      </div>

      {(scope === "dept" || scope === "folder" || scope === "artifact") && (
        <div className="cv-modal-section">
          <div className="cv-dest-field-label">Department</div>
          {!deptCustom && depts.length > 0 ? (
            <select
              className="cv-input"
              value={depts.includes(dept) ? dept : ""}
              onChange={(e) => {
                if (e.target.value === NEW_SENTINEL) {
                  setDeptCustom(true);
                  setDept("");
                } else {
                  setDept(e.target.value);
                  setFolder("");
                  setSlug("");
                }
              }}
            >
              <option value="" disabled>
                Choose a department…
              </option>
              {depts.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
              <option value={NEW_SENTINEL}>+ New department…</option>
            </select>
          ) : (
            <div style={{ display: "flex", gap: 6 }}>
              <input
                className="cv-input"
                placeholder="e.g. engineering"
                value={dept}
                onChange={(e) => setDept(e.target.value)}
                autoFocus
              />
              {depts.length > 0 && (
                <button type="button" className="cv-btn" onClick={() => setDeptCustom(false)}>
                  ↺
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {(scope === "folder" || scope === "artifact") && dept && (
        <div className="cv-modal-section">
          <div className="cv-dest-field-label">
            Folder {scope === "folder" ? "(optional)" : ""}
          </div>
          {!folderCustom ? (
            <select
              className="cv-input"
              value={folder}
              onChange={(e) => {
                if (e.target.value === NEW_SENTINEL) {
                  setFolderCustom(true);
                  setFolder("");
                } else {
                  setFolder(e.target.value);
                  setSlug("");
                }
              }}
            >
              <option value="">(top level of {dept})</option>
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
                placeholder="e.g. q4-board"
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
                autoFocus
              />
              <button type="button" className="cv-btn" onClick={() => setFolderCustom(false)}>
                ↺
              </button>
            </div>
          )}
        </div>
      )}

      {scope === "artifact" && dept && (
        <div className="cv-modal-section">
          <div className="cv-dest-field-label">Artifact</div>
          {availableSlugs.length > 0 ? (
            <select
              className="cv-input"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
            >
              <option value="">Choose an artifact…</option>
              {availableSlugs.map((s) => (
                <option key={s.uri} value={s.slug}>
                  {s.name} — {s.slug}
                </option>
              ))}
            </select>
          ) : (
            <input
              className="cv-input"
              placeholder="kebab-case slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
            />
          )}
        </div>
      )}

      <div className="cv-modal-section">
        <div className="cv-dest-field-label">Pattern</div>
        <div
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 12,
            padding: "6px 10px",
            background: pattern ? "var(--accent-soft)" : "var(--bg-1)",
            border: `1px solid ${pattern ? "var(--accent-line)" : "var(--border)"}`,
            borderRadius: 4,
            wordBreak: "break-all",
            color: pattern ? "var(--accent-text)" : "var(--text-4)",
          }}
        >
          {pattern || "fill in the fields above to see the pattern"}
        </div>
      </div>
    </div>
  );
}
