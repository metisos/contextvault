"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useDashboard } from "@/contexts/DashboardContext";
import { deptColor, deptLabel } from "@/lib/depts";
import { parseCtxUri } from "@/lib/types";
import type { Artifact } from "@/lib/types";
import { MoveModal } from "@/components/dashboard/MoveModal";

interface ArtifactRow {
  artifact: Artifact;
  ext: string;
  folder: string;
}

export function FilesView({ folderPath }: { folderPath: string }) {
  const { org, artifacts, selectedUri, setSelectedUri, setViewerUri } = useDashboard();
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [draggingOver, setDraggingOver] = useState(false);
  const [movingUri, setMovingUri] = useState<string | null>(null);

  const rows: ArtifactRow[] = useMemo(() => {
    return artifacts
      .map((a) => {
        const parsed = parseCtxUri(a.uri);
        if (!parsed) return null;
        const ext = (a.name.match(/\.([a-z0-9]+)$/i)?.[1] || "md").toLowerCase();
        return { artifact: a, ext, folder: parsed.folder_path };
      })
      .filter(Boolean) as ArtifactRow[];
  }, [artifacts]);

  // Direct children: folders one segment deeper than current path; files at exactly current path.
  const childFolders = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows) {
      if (folderPath === "") {
        const top = r.folder.split("/")[0];
        if (top) set.add(top);
      } else if (r.folder === folderPath) {
        // file directly in current folder; no subfolder
      } else if (r.folder.startsWith(folderPath + "/")) {
        const rest = r.folder.slice(folderPath.length + 1);
        const next = rest.split("/")[0];
        if (next) set.add(folderPath + "/" + next);
      }
    }
    return Array.from(set).sort();
  }, [rows, folderPath]);

  const childFiles = useMemo(() => {
    return rows.filter((r) => r.folder === folderPath);
  }, [rows, folderPath]);

  const q = search.trim().toLowerCase();
  const filteredFolders = q
    ? childFolders.filter((p) => p.toLowerCase().includes(q))
    : childFolders;
  const filteredFiles = q
    ? childFiles.filter(
        (r) =>
          r.artifact.name.toLowerCase().includes(q) ||
          r.artifact.uri.toLowerCase().includes(q),
      )
    : childFiles;

  const segments = folderPath ? folderPath.split("/") : [];

  function go(p: string) {
    const qs = new URLSearchParams({ mode: "files" });
    if (p) qs.set("folder", p);
    router.push(`/orgs/${org.id}/workspace?${qs.toString()}`);
  }

  function countInFolder(prefix: string): number {
    return rows.filter((r) => r.folder === prefix || r.folder.startsWith(prefix + "/")).length;
  }

  return (
    <div
      className="cv-files-wrap"
      onDragEnter={(e) => {
        e.preventDefault();
        if (!org.isDemo) setDraggingOver(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setDraggingOver(false);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        setDraggingOver(false);
        if (!org.isDemo) {
          const dest = folderPath
            ? `/orgs/${org.id}/uploads?path=${encodeURIComponent(folderPath)}`
            : `/orgs/${org.id}/uploads`;
          router.push(dest);
        }
      }}
    >
      {/* Breadcrumb */}
      <div className="cv-files-breadcrumb">
        <button className={`cv-bc-crumb ${!folderPath ? "current" : ""}`} onClick={() => go("")}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
            <path
              d="M2 7.5L8 2.5L14 7.5V13C14 13.27 13.77 13.5 13.5 13.5H10V9.5H6V13.5H2.5C2.23 13.5 2 13.27 2 13V7.5Z"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
          </svg>
          {org.name}
        </button>
        {segments.map((seg, i) => {
          const path = segments.slice(0, i + 1).join("/");
          const isLast = i === segments.length - 1;
          const label = i === 0 ? deptLabel(seg) : seg;
          return (
            <span key={path} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <span className="cv-bc-sep">/</span>
              <button
                className={`cv-bc-crumb ${isLast ? "current" : ""}`}
                onClick={() => go(path)}
              >
                {i === 0 && (
                  <span
                    className="cv-domain-dot"
                    style={{ background: deptColor(seg) }}
                  />
                )}
                {label}
              </button>
            </span>
          );
        })}
      </div>

      {/* Toolbar */}
      <div className="cv-files-toolbar">
        <div className="cv-files-search">
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
            <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.3" />
            <line
              x1="10.5"
              y1="10.5"
              x2="13.5"
              y2="13.5"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
            />
          </svg>
          <input
            type="text"
            placeholder={
              folderPath
                ? `Search in ${segments[segments.length - 1]}`
                : org.workspace_type === "personal"
                ? "Search all spaces"
                : "Search all departments"
            }
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="cv-files-mode-actions">
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--text-3)" }}>
            {filteredFolders.length + filteredFiles.length} items
          </span>
          {!org.isDemo && (
            <Link
              href={
                folderPath
                  ? `/orgs/${org.id}/uploads?path=${encodeURIComponent(folderPath)}`
                  : `/orgs/${org.id}/uploads`
              }
              className="cv-btn"
            >
              <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
                <path d="M6 9V2M6 2L3 5M6 2L9 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M2 10H10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              Upload
            </Link>
          )}
        </div>
      </div>

      <div className="cv-files-table-head">
        <div></div>
        <div>name</div>
        <div>updated</div>
        <div>type</div>
        <div>version</div>
        <div style={{ textAlign: "right" }}>size</div>
        <div></div>
      </div>

      <div className="cv-files-list">
        {filteredFolders.length === 0 && filteredFiles.length === 0 && (
          <div style={{ padding: "60px 28px", textAlign: "center", color: "var(--text-3)", fontSize: 13 }}>
            {q ? "No matches" : "This folder is empty"}
          </div>
        )}

        {filteredFolders.map((path) => {
          const segs = path.split("/");
          const name = segs[segs.length - 1];
          const isDeptRoot = segs.length === 1;
          const color = isDeptRoot ? deptColor(segs[0]) : "var(--accent-text)";
          return (
            <div
              key={path}
              className="cv-files-row"
              onClick={() => go(path)}
              onDoubleClick={() => go(path)}
            >
              <div className="cv-file-icon folder" style={{ color }}>
                <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
                  <path
                    d="M1.5 4.5C1.5 3.95 1.95 3.5 2.5 3.5H6L7.5 5H13.5C14.05 5 14.5 5.45 14.5 6V12.5C14.5 13.05 14.05 13.5 13.5 13.5H2.5C1.95 13.5 1.5 13.05 1.5 12.5V4.5Z"
                    fill="currentColor"
                    fillOpacity="0.18"
                    stroke="currentColor"
                    strokeWidth="1.1"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="cv-file-name">{isDeptRoot ? deptLabel(name) : name}</div>
                <div className="cv-file-uri">{path}</div>
              </div>
              <div className="cv-file-meta">{countInFolder(path)} items</div>
              <div className="cv-file-meta">folder</div>
              <div></div>
              <div className="cv-file-meta" style={{ textAlign: "right" }}>—</div>
              <div></div>
            </div>
          );
        })}

        {filteredFiles.map((r) => {
          const a = r.artifact;
          const isSelected = selectedUri === a.uri;
          return (
            <div
              key={a.uri}
              className={`cv-files-row ${isSelected ? "selected" : ""}`}
              onClick={() => {
                setSelectedUri(a.uri);
                setViewerUri(a.uri);
              }}
            >
              <div className={`cv-file-icon ext-${r.ext}`}>{r.ext.toUpperCase()}</div>
              <div style={{ minWidth: 0 }}>
                <div className="cv-file-name">{a.name}</div>
                <div className="cv-file-uri">{a.uri}</div>
              </div>
              <div className="cv-file-meta">{shortTime(a.created_at)}</div>
              <div className="cv-file-meta" title={a.content_type}>
                <ContentTypeChip ct={a.content_type} />
              </div>
              <div>
                <span className="cv-file-version">v{a.head_version}</span>
              </div>
              <div className="cv-file-meta" style={{ textAlign: "right" }}>—</div>
              <div onClick={(e) => e.stopPropagation()}>
                {!org.isDemo && (
                  <button
                    className="cv-row-action-btn"
                    title="Move…"
                    aria-label="Move"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMovingUri(a.uri);
                    }}
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
                      <path
                        d="M2 4.5C2 3.95 2.45 3.5 3 3.5H6L7.5 5H13C13.55 5 14 5.45 14 6V12C14 12.55 13.55 13 13 13H3C2.45 13 2 12.55 2 12V4.5Z"
                        stroke="currentColor"
                        strokeWidth="1.2"
                        strokeLinejoin="round"
                      />
                      <path
                        d="M6 9L9 9M9 9L7.5 7.5M9 9L7.5 10.5"
                        stroke="currentColor"
                        strokeWidth="1.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {draggingOver && (
        <div className="cv-files-drop-overlay">
          <div style={{ textAlign: "center" }}>
            <div className="cv-files-drop-msg">Drop to upload</div>
            <div className="cv-files-drop-msg-mono">→ {folderPath || org.name}</div>
          </div>
        </div>
      )}

      {movingUri && <MoveModal uri={movingUri} onClose={() => setMovingUri(null)} />}
    </div>
  );
}

function ContentTypeChip({ ct }: { ct: string }) {
  const short = ct.split(";")[0].split("/").pop() || ct;
  return <span className="mono">{short}</span>;
}

// Stripped of unused imports — provide local helper since DetailPanel has its own
function shortTime(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const ago = Date.now() - d.getTime();
  if (ago < 60_000) return "just now";
  if (ago < 3600_000) return `${Math.floor(ago / 60_000)}m`;
  if (ago < 86400_000) return `${Math.floor(ago / 3600_000)}h`;
  if (ago < 7 * 86400_000) return `${Math.floor(ago / 86400_000)}d`;
  return d.toISOString().slice(0, 10);
}

