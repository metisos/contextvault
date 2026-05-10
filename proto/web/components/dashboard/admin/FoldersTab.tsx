"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { useDashboard } from "@/contexts/DashboardContext";
import {
  folders as foldersApi,
  ApiError,
  type FolderMetadata,
} from "@/lib/api";
import { parseCtxUri } from "@/lib/types";
import { deptColor, deptLabel } from "@/lib/depts";

interface DerivedFolder {
  path: string;          // e.g. "engineering" or "engineering/auth-design"
  depth: number;         // 0 for dept-level, 1+ for nested
  artifact_count: number;
  description: string | null;
  owner_actor: string | null;
}

export function FoldersTab() {
  const { org, artifacts, workers } = useDashboard();
  const [metadata, setMetadata] = useState<FolderMetadata[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<DerivedFolder | null>(null);
  const [filter, setFilter] = useState("");

  const load = useCallback(() => {
    foldersApi
      .list(org.id)
      .then((r) => {
        setMetadata(r.folders);
        setError(null);
      })
      .catch((e: unknown) => {
        setError(e instanceof ApiError ? `${e.code} (${e.status})` : String(e));
      });
  }, [org.id]);

  useEffect(() => {
    load();
  }, [load]);

  // Derive folder list from the artifact URIs (depts + every nested folder
  // path). Merge in metadata. Sort: depts alphabetical, then folders within.
  const folderList: DerivedFolder[] = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of artifacts) {
      const parsed = parseCtxUri(a.uri);
      if (!parsed) continue;
      // Always count the dept
      counts.set(parsed.dept, (counts.get(parsed.dept) ?? 0) + 1);
      // Each prefix folder
      for (let i = 1; i <= parsed.folders.length; i++) {
        const path = `${parsed.dept}/${parsed.folders.slice(0, i).join("/")}`;
        counts.set(path, (counts.get(path) ?? 0) + 1);
      }
    }
    const metaByPath = new Map((metadata ?? []).map((m) => [m.folder_path, m]));
    const arr: DerivedFolder[] = [];
    for (const [path, count] of counts) {
      const meta = metaByPath.get(path);
      arr.push({
        path,
        depth: path.split("/").length - 1,
        artifact_count: count,
        description: meta?.description ?? null,
        owner_actor: meta?.owner_actor ?? null,
      });
    }
    arr.sort((a, b) => a.path.localeCompare(b.path));
    return arr;
  }, [artifacts, metadata]);

  const filtered = filter
    ? folderList.filter((f) => f.path.toLowerCase().includes(filter.toLowerCase()))
    : folderList;

  return (
    <div style={{ maxWidth: 920 }}>
      <div className="cv-admin-toolbar">
        <input
          className="cv-input"
          placeholder="Filter by path"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          style={{ width: 240 }}
        />
        <span style={{ flex: 1 }} />
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--text-3)" }}>
          {folderList.length} folders · {metadata?.filter((m) => m.description).length ?? 0} described
        </span>
      </div>

      <div
        style={{
          marginBottom: 14,
          padding: "10px 14px",
          fontSize: 12.5,
          color: "var(--text-3)",
          background: "var(--bg-1)",
          border: "1px solid var(--border-soft)",
          borderRadius: 6,
          lineHeight: 1.55,
        }}
      >
        Folder descriptions are part of the catalog every agent reads. A good description
        tells an agent what kind of work belongs here and what it shouldn&apos;t look for elsewhere.
        Example: <em>&quot;Q4 board materials. Anything legally privileged stays in /legal.&quot;</em>
      </div>

      {error && <div className="cv-error">{error}</div>}

      {metadata == null ? (
        <div className="cv-loading">Loading folder metadata…</div>
      ) : folderList.length === 0 ? (
        <div style={{ padding: 40, textAlign: "center", color: "var(--text-3)", fontSize: 13 }}>
          No folders yet. Upload artifacts to see folder paths here.
        </div>
      ) : (
        <div className="cv-grants-table">
          <div
            className="cv-grants-row cv-grants-head"
            style={{ gridTemplateColumns: "minmax(0,1fr) 60px minmax(0,1.6fr) 120px 80px" }}
          >
            <div>Path</div>
            <div style={{ textAlign: "right" }}>Items</div>
            <div>Description</div>
            <div>Owner</div>
            <div></div>
          </div>
          {filtered.map((f) => {
            const dept = f.path.split("/")[0];
            const ownerName =
              workers.find((w) => w.actor_id === f.owner_actor)?.name ?? f.owner_actor ?? "—";
            return (
              <div
                key={f.path}
                className="cv-grants-row"
                style={{
                  gridTemplateColumns: "minmax(0,1fr) 60px minmax(0,1.6fr) 120px 80px",
                  paddingLeft: 14 + f.depth * 16,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                  <span
                    className="cv-domain-dot"
                    style={{ background: deptColor(dept), flexShrink: 0 }}
                  />
                  <span
                    className="mono"
                    style={{
                      fontSize: 12,
                      color: "var(--text-1)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                    title={f.path}
                  >
                    {f.depth === 0 ? deptLabel(dept) : f.path.split("/").slice(-1)[0]}
                  </span>
                </div>
                <div
                  className="mono"
                  style={{ fontSize: 11.5, color: "var(--text-3)", textAlign: "right" }}
                >
                  {f.artifact_count}
                </div>
                <div
                  style={{
                    fontSize: 12,
                    color: f.description ? "var(--text-1)" : "var(--text-4)",
                    fontStyle: f.description ? "normal" : "italic",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                  title={f.description ?? "(no description)"}
                >
                  {f.description ?? "(no description)"}
                </div>
                <div className="mono" style={{ fontSize: 11, color: "var(--text-3)" }}>
                  {ownerName}
                </div>
                <div style={{ textAlign: "right" }}>
                  <button
                    className="cv-btn"
                    style={{ fontSize: 11, padding: "3px 9px" }}
                    onClick={() => setEditing(f)}
                  >
                    Edit
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editing && (
        <FolderEditModal
          folder={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function FolderEditModal({
  folder,
  onClose,
  onSaved,
}: {
  folder: DerivedFolder;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { org, workers } = useDashboard();
  const [description, setDescription] = useState(folder.description ?? "");
  const [ownerActor, setOwnerActor] = useState<string>(folder.owner_actor ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function save() {
    setSubmitting(true);
    setError(null);
    try {
      await foldersApi.upsert(org.id, folder.path, {
        description: description.trim(),
        owner_actor: ownerActor.trim() || null,
      });
      onSaved();
    } catch (e: unknown) {
      setError(e instanceof ApiError ? `${e.code} (${e.status})` : String(e));
      setSubmitting(false);
    }
  }

  async function clear() {
    if (!confirm("Remove all metadata for this folder? Path stays; only the description and owner are cleared.")) return;
    setSubmitting(true);
    try {
      await foldersApi.remove(org.id, folder.path);
      onSaved();
    } catch (e: unknown) {
      setError(e instanceof ApiError ? `${e.code} (${e.status})` : String(e));
      setSubmitting(false);
    }
  }

  // Sort actor list: humans first, operators next, agents last
  const orderedWorkers = [...workers].sort((a, b) => {
    const order = { human: 0, operator: 1, agent: 2 } as const;
    return order[a.actor_type] - order[b.actor_type] || a.name.localeCompare(b.name);
  });

  return (
    <div className="cv-modal-backdrop" onClick={onClose}>
      <div className="cv-modal" style={{ width: 560 }} onClick={(e) => e.stopPropagation()}>
        <div className="cv-modal-head">
          <h2 className="cv-modal-title">Folder metadata</h2>
          <button className="cv-detail-close" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="cv-modal-section">
          <div className="cv-dest-field-label">Path</div>
          <div
            className="mono"
            style={{
              fontSize: 12,
              padding: "6px 10px",
              background: "var(--bg-1)",
              border: "1px solid var(--border)",
              borderRadius: 4,
              wordBreak: "break-all",
            }}
          >
            ctx://{org.id}/{folder.path}/
          </div>
        </div>

        <div className="cv-modal-section">
          <div className="cv-dest-field-label">Description</div>
          <textarea
            className="cv-input cv-textarea"
            rows={4}
            placeholder="What kind of work lives here? What should an agent NOT look for here? Surface in the catalog every agent reads."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            disabled={submitting}
          />
          <div style={{ marginTop: 4, fontSize: 11.5, color: "var(--text-4)" }}>
            ~{Math.round(description.length / 4)} tokens — read by every agent on every chat turn.
          </div>
        </div>

        <div className="cv-modal-section">
          <div className="cv-dest-field-label">Owner (optional)</div>
          <select
            className="cv-input"
            value={ownerActor}
            onChange={(e) => setOwnerActor(e.target.value)}
            disabled={submitting}
          >
            <option value="">— no owner —</option>
            {orderedWorkers.map((w) => (
              <option key={w.actor_id} value={w.actor_id}>
                {w.name} ({w.actor_type})
              </option>
            ))}
          </select>
          <div style={{ marginTop: 4, fontSize: 11.5, color: "var(--text-4)" }}>
            Surfaces in the catalog as the responsible actor. Doesn&apos;t change permissions.
          </div>
        </div>

        {error && <div className="cv-error" style={{ margin: "12px 0 0" }}>{error}</div>}

        <div className="cv-modal-actions">
          <button
            type="button"
            className="cv-btn"
            onClick={clear}
            disabled={submitting || (!folder.description && !folder.owner_actor)}
            style={{ marginRight: "auto", color: "#b91c1c" }}
            title="Remove the metadata row entirely"
          >
            Clear metadata
          </button>
          <button type="button" className="cv-btn" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button type="button" className="cv-btn cv-btn-primary" onClick={save} disabled={submitting}>
            {submitting ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
