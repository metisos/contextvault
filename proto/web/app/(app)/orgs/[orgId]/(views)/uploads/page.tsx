"use client";

import { useMemo, useRef, useState, useEffect } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { useDashboard } from "@/contexts/DashboardContext";
import { artifacts as artifactsApi, ApiError } from "@/lib/api";
import { parseCtxUri } from "@/lib/types";
import { deptColor, deptLabel } from "@/lib/depts";

interface UploadEntry {
  id: string;
  name: string;
  ext: string;
  bytes: number;
  uri: string;
  status: "uploading" | "done" | "error";
  progress: number;
  error?: string;
  finishedAt?: number;
}

function bytesToLabel(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
function extOf(name: string): string {
  return name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || "bin";
}
function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || "file"
  );
}
function normalizePath(s: string): string {
  // collapse repeated slashes, trim leading/trailing slashes, lowercase the
  // path-segment chars we don't want spaces or weird punctuation in.
  return s
    .toLowerCase()
    .split("/")
    .map((seg) => seg.trim().replace(/[^a-z0-9_-]+/g, "-").replace(/^-|-$/g, ""))
    .filter(Boolean)
    .join("/");
}
function guessContentType(ext: string): string {
  const map: Record<string, string> = {
    md: "text/markdown",
    txt: "text/plain",
    json: "application/json",
    csv: "text/csv",
    yaml: "application/yaml",
    yml: "application/yaml",
    pdf: "application/pdf",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    html: "text/html",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    vtt: "text/vtt",
  };
  return map[ext] || "application/octet-stream";
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  let binary = "";
  const bytes = new Uint8Array(buf);
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(binary);
}

const NEW_SENTINEL = "__new__";

export default function UploadsPage() {
  const { org, artifacts, refresh } = useDashboard();
  const searchParams = useSearchParams();
  const router = useRouter();
  const isDemo = !!org.isDemo;
  const isPersonal = org.workspace_type === "personal";
  // Vocabulary pivot — internal data shape (URI segments, the `dept` variable,
  // routing) is unchanged; only user-facing copy differs.
  const unitLabel = isPersonal ? "Space" : "Department";
  const unitLower = isPersonal ? "space" : "department";
  const unitExamples = isPersonal
    ? "e.g. inbox, notes, drafts, projects, reading"
    : "e.g. engineering, sales, legal";
  const folderExamples = isPersonal
    ? "e.g. 2026-launch, draft-pitches"
    : "e.g. q4-board, contracts/2026";
  const inputRef = useRef<HTMLInputElement>(null);

  // Existing depts and folders, derived from artifact URIs.
  const { depts, foldersByDept } = useMemo(() => {
    const deptSet = new Set<string>();
    const folders: Record<string, Set<string>> = {};
    for (const a of artifacts) {
      const parsed = parseCtxUri(a.uri);
      if (!parsed) continue;
      deptSet.add(parsed.dept);
      if (parsed.folders.length > 0) {
        if (!folders[parsed.dept]) folders[parsed.dept] = new Set();
        // store every prefix path under the dept (so "auth/sessions" appears)
        for (let i = 1; i <= parsed.folders.length; i++) {
          folders[parsed.dept].add(parsed.folders.slice(0, i).join("/"));
        }
      }
    }
    const folderArrays: Record<string, string[]> = {};
    for (const [d, set] of Object.entries(folders)) {
      folderArrays[d] = Array.from(set).sort();
    }
    return { depts: Array.from(deptSet).sort(), foldersByDept: folderArrays };
  }, [artifacts]);

  // Initial dept/folder from ?path= query param (set by Files view's Upload button)
  const initialPath = searchParams.get("path") || "";
  const initialDept = initialPath.split("/")[0] || "";
  const initialFolder = initialPath.split("/").slice(1).join("/");

  const [dept, setDept] = useState<string>(initialDept);
  const [folder, setFolder] = useState<string>(initialFolder);
  const [deptMode, setDeptMode] = useState<"select" | "custom">(
    initialDept && !depts.includes(initialDept) ? "custom" : "select",
  );
  const [folderMode, setFolderMode] = useState<"select" | "custom">("select");
  const [files, setFiles] = useState<UploadEntry[]>([]);
  const [dragOver, setDragOver] = useState(false);

  // Available folders for the currently selected dept
  const availableFolders = useMemo(
    () => (dept && foldersByDept[dept]) || [],
    [dept, foldersByDept],
  );

  // When `dept` changes, reset folder selection and the folder-mode toggle if
  // the existing folder isn't valid under the new dept.
  useEffect(() => {
    if (folderMode === "select" && folder && !availableFolders.includes(folder)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFolder("");
    }
  }, [dept, availableFolders, folder, folderMode]);

  const cleanDept = normalizePath(dept).split("/")[0] || "";
  const cleanFolder = normalizePath(folder);

  const targetPrefix = cleanDept
    ? `ctx://${org.id}/${cleanDept}${cleanFolder ? "/" + cleanFolder : ""}/`
    : "";

  const sampleSlug = "your-file"; // placeholder for the URI preview

  async function startUpload(rawFiles: FileList | File[]) {
    if (!cleanDept) return;
    const arr = Array.from(rawFiles);
    const now = Date.now();
    const newEntries: UploadEntry[] = arr.map((f, i) => ({
      id: `u${now}-${i}`,
      name: f.name,
      ext: extOf(f.name),
      bytes: f.size,
      uri: `${targetPrefix}${slugify(f.name)}`,
      status: "uploading",
      progress: 0,
    }));
    setFiles((prev) => [...newEntries, ...prev]);

    await Promise.all(
      arr.map(async (file, i) => {
        const entry = newEntries[i];
        try {
          const b64 = await fileToBase64(file);
          await artifactsApi.create(org.id, {
            uri: entry.uri,
            name: file.name,
            content_type: guessContentType(entry.ext),
            content_b64: b64,
            summary: `Uploaded via dashboard`,
          });
          setFiles((prev) =>
            prev.map((f) =>
              f.id === entry.id
                ? { ...f, status: "done", progress: 100, finishedAt: Date.now() }
                : f,
            ),
          );
        } catch (e: unknown) {
          const msg =
            e instanceof ApiError
              ? `${e.code} (${e.status})`
              : e instanceof Error
              ? e.message
              : String(e);
          setFiles((prev) => prev.map((f) => (f.id === entry.id ? { ...f, status: "error", error: msg } : f)));
        }
      }),
    );
    refresh();
  }

  const inFlight = files.filter((f) => f.status === "uploading").length;
  const totalBytes = files.reduce((s, f) => s + f.bytes, 0);
  const canUpload = !isDemo && cleanDept.length > 0;

  function viewInFiles() {
    if (!cleanDept) return;
    const path = cleanFolder ? `${cleanDept}/${cleanFolder}` : cleanDept;
    router.push(`/orgs/${org.id}/workspace?mode=files&folder=${encodeURIComponent(path)}`);
  }

  return (
    <main className="cv-main">
      <div className="cv-view-header">
        <div>
          <h1 className="cv-view-title">Uploads</h1>
          <div className="cv-view-desc">
            Pick a destination, then drop files. Each upload becomes a content-addressed artifact
            with a typed `ctx://` URI.
          </div>
        </div>
        <div className="cv-view-actions">
          <button
            className="cv-btn"
            disabled={!cleanDept || files.filter((f) => f.status === "done").length === 0}
            onClick={viewInFiles}
          >
            View in files
          </button>
          <button
            className="cv-btn cv-btn-primary"
            disabled={!canUpload}
            onClick={() => inputRef.current?.click()}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M6 2V10M2 6H10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
            New upload
          </button>
        </div>
      </div>

      <div className="cv-view-body" style={{ padding: "24px var(--view-pad) 32px", display: "block", overflow: "auto" }}>
        <div style={{ maxWidth: 920, margin: "0 auto" }}>
          {isDemo && (
            <div className="cv-error" style={{ margin: "0 0 18px" }}>
              This is a demo workspace and is read-only. Create your own organization to upload files.
            </div>
          )}

          {/* Destination picker */}
          <div className="cv-dest-card">
            <div className="cv-dest-head">
              <span className="cv-dest-label">destination</span>
              <span className="cv-dest-path">
                {targetPrefix ? (
                  <>
                    <span style={{ color: "var(--text-3)" }}>{targetPrefix}</span>
                    <span style={{ color: "var(--text-1)", fontWeight: 500 }}>{sampleSlug}</span>
                  </>
                ) : (
                  <span style={{ color: "var(--text-4)" }}>pick a {unitLower} to begin</span>
                )}
              </span>
            </div>

            <div className="cv-dest-grid">
              {/* Destination unit picker (Department in orgs, Space in personal vaults) */}
              <div>
                <div className="cv-dest-field-label">{unitLabel}</div>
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
                      }
                    }}
                    disabled={isDemo}
                  >
                    <option value="" disabled>
                      Choose a {unitLower}…
                    </option>
                    {depts.map((d) => (
                      <option key={d} value={d}>
                        {deptLabel(d)} ({d})
                      </option>
                    ))}
                    <option value={NEW_SENTINEL}>+ New {unitLower}…</option>
                  </select>
                ) : (
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      className="cv-input"
                      placeholder={unitExamples}
                      value={dept}
                      onChange={(e) => setDept(e.target.value)}
                      disabled={isDemo}
                      autoFocus={deptMode === "custom"}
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
                {dept && (
                  <div style={{ marginTop: 6, display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--text-3)" }}>
                    <span className="cv-domain-dot" style={{ background: deptColor(cleanDept) }} />
                    <span className="mono">{cleanDept || "(invalid)"}</span>
                  </div>
                )}
              </div>

              {/* Folder picker */}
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
                    disabled={isDemo || !cleanDept}
                  >
                    <option value="">(top level of {cleanDept || unitLower})</option>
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
                      placeholder={folderExamples}
                      value={folder}
                      onChange={(e) => setFolder(e.target.value)}
                      disabled={isDemo || !cleanDept}
                      autoFocus={folderMode === "custom"}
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
                <div style={{ marginTop: 6, fontSize: 11.5, color: "var(--text-4)", fontFamily: "var(--font-mono)" }}>
                  {cleanFolder || "(no sub-folder)"}
                </div>
              </div>
            </div>
          </div>

          {/* Drop zone */}
          <div
            className={`cv-drop ${dragOver ? "dragover" : ""}`}
            onClick={() => canUpload && inputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              if (canUpload) setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (!canUpload) return;
              if (e.dataTransfer.files?.length) startUpload(e.dataTransfer.files);
            }}
            style={!canUpload ? { opacity: 0.5, cursor: "not-allowed" } : { marginTop: 18 }}
          >
            <div className="cv-drop-icon">
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                <path d="M10 13V4M10 4L6 8M10 4L14 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M3 14V16C3 16.5523 3.44772 17 4 17H16C16.5523 17 17 16.5523 17 16V14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </div>
            <div className="cv-drop-title">
              {canUpload ? "Drop files to ingest" : `Pick a ${unitLower} first`}
            </div>
            <div className="cv-drop-sub">
              Any file type. Each becomes a content-addressed artifact with provenance and an editable URI.
            </div>
            <span className="cv-drop-cta">Choose files</span>
            <input
              ref={inputRef}
              type="file"
              multiple
              style={{ display: "none" }}
              onChange={(e) => {
                if (e.target.files?.length) startUpload(e.target.files);
                e.target.value = "";
              }}
            />
          </div>

          <div className="cv-upload-list">
            {files.length === 0 && <div className="cv-upload-empty">No uploads yet.</div>}
            {files.map((f) => (
              <div key={f.id} className="cv-upload-row">
                <div className="cv-upload-icon">{f.ext}</div>
                <div style={{ minWidth: 0 }}>
                  <div className="cv-upload-name">{f.name}</div>
                  <div className="cv-upload-uri">{f.uri}</div>
                  {f.status === "uploading" && (
                    <div className="cv-upload-progress">
                      <div className="cv-upload-progress-bar" style={{ width: `${f.progress}%` }} />
                    </div>
                  )}
                  {f.status === "error" && f.error && (
                    <div style={{ marginTop: 4, fontSize: 11, color: "#b91c1c", fontFamily: "var(--font-mono)" }}>
                      {f.error}
                    </div>
                  )}
                </div>
                <span className="cv-upload-size">{bytesToLabel(f.bytes)}</span>
                <span
                  className={`cv-upload-status ${
                    f.status === "uploading" ? "processing" : f.status === "error" ? "error" : ""
                  }`}
                >
                  {f.status === "uploading" && (
                    <>
                      <Spinner /> uploading
                    </>
                  )}
                  {f.status === "done" && (
                    <>
                      <Check /> stored
                    </>
                  )}
                  {f.status === "error" && <>failed</>}
                </span>
                <span className="cv-upload-time mono">{f.finishedAt ? "just now" : "—"}</span>
                <button
                  className="cv-upload-x"
                  onClick={() => setFiles((prev) => prev.filter((x) => x.id !== f.id))}
                  title="remove from list"
                >
                  ×
                </button>
              </div>
            ))}
          </div>

          <div className="cv-uploads-summary">
            <div className="cv-summary-card">
              <div className="cv-summary-label">total uploads</div>
              <div className="cv-summary-value">{files.length}</div>
              <div className="cv-summary-sub">across {new Set(files.map((f) => f.ext)).size} formats</div>
            </div>
            <div className="cv-summary-card">
              <div className="cv-summary-label">total size</div>
              <div className="cv-summary-value">{bytesToLabel(totalBytes)}</div>
              <div className="cv-summary-sub">stored as content-addressed blobs</div>
            </div>
            <div className="cv-summary-card">
              <div className="cv-summary-label">in flight</div>
              <div
                className="cv-summary-value"
                style={{ color: inFlight > 0 ? "var(--accent-text)" : "var(--text-1)" }}
              >
                {inFlight}
              </div>
              <div className="cv-summary-sub">{inFlight === 0 ? "pipeline idle" : "uploading"}</div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}

function Spinner() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12">
      <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeOpacity="0.2" strokeWidth="1.4" fill="none" />
      <path d="M6 1.5 A 4.5 4.5 0 0 1 10.5 6" stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" />
    </svg>
  );
}
function Check() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12">
      <path d="M2.5 6.5 L 5 9 L 9.5 3.5" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
