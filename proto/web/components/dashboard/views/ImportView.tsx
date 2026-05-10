"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useDashboard } from "@/contexts/DashboardContext";
import { useAuth } from "@/contexts/AuthContext";
import {
  ApiError,
  connectors as connectorsApi,
  importDrive as importApi,
  type DriveFile,
  type ImportFileSpec,
  type ImportJob,
  type OrgConnector,
} from "@/lib/api";
import { parseCtxUri } from "@/lib/types";

// Drive's folder mime type — reliably distinguishes folders from files.
const DRIVE_FOLDER_MIME = "application/vnd.google-apps.folder";

export function ImportView() {
  const { org, artifacts, refresh } = useDashboard();
  const { user } = useAuth();
  const isOwner = !!user && org.userId === user.uid;
  const isDemo = !!org.isDemo;

  const [connector, setConnector] = useState<OrgConnector | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  // Load this org's Drive connector on mount.
  const reloadConnector = useCallback(async () => {
    try {
      const r = await connectorsApi.list(org.id);
      const drive = r.connectors.find((c) => c.type === "google_drive") || null;
      setConnector(drive);
    } catch (e: unknown) {
      setError(formatError(e));
      setConnector(null);
    }
  }, [org.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    reloadConnector();
  }, [reloadConnector]);

  if (isDemo) {
    return (
      <main className="cv-main">
        <div className="cv-view-header">
          <div>
            <h1 className="cv-view-title">Import</h1>
            <div className="cv-view-desc">
              Bring data in from Google Drive. Per-org connection, owner-managed.
            </div>
          </div>
        </div>
        <div className="cv-view-body" style={{ padding: "24px var(--view-pad)" }}>
          <div className="cv-error">
            This is a demo workspace. Create your own to import from Drive.
          </div>
        </div>
      </main>
    );
  }
  if (!isOwner) {
    return (
      <main className="cv-main">
        <div className="cv-view-header">
          <div>
            <h1 className="cv-view-title">Import</h1>
          </div>
        </div>
        <div className="cv-view-body" style={{ padding: "24px var(--view-pad)" }}>
          <div className="cv-error">
            Only the workspace owner can connect external sources or run imports.
          </div>
        </div>
      </main>
    );
  }

  if (connector === undefined) {
    return (
      <main className="cv-main">
        <div className="cv-view-body" style={{ padding: "24px var(--view-pad)" }}>
          <div className="cv-loading">Loading connectors…</div>
        </div>
      </main>
    );
  }

  return (
    <main className="cv-main">
      <div className="cv-view-header">
        <div>
          <h1 className="cv-view-title">Import</h1>
          <div className="cv-view-desc">
            Bring documents in from Google Drive. The owner connects once, then anyone in the
            workspace can pick what to ingest.
          </div>
        </div>
      </div>

      <div
        className="cv-view-body"
        style={{ padding: "24px var(--view-pad) 32px", display: "block", overflow: "auto" }}
      >
        <div style={{ maxWidth: 1080, margin: "0 auto" }}>
          {error && <div className="cv-error" style={{ marginBottom: 16 }}>{error}</div>}

          {!connector ? (
            <ConnectorPicker
              orgId={org.id}
              onConnected={async () => {
                setError(null);
                await reloadConnector();
              }}
              onError={(e) => setError(e)}
            />
          ) : (
            <DriveImporter
              orgId={org.id}
              connector={connector}
              onDisconnect={async () => {
                if (!confirm("Disconnect Drive for this workspace?")) return;
                try {
                  await connectorsApi.disconnect(org.id, "google_drive");
                  await reloadConnector();
                } catch (e: unknown) {
                  setError(formatError(e));
                }
              }}
              existingArtifactDepts={existingDepts(artifacts)}
              onImported={refresh}
            />
          )}
        </div>
      </div>
    </main>
  );
}

// ─── Connector picker ────────────────────────────────────────────────────────

function ConnectorPicker({
  orgId,
  onConnected,
  onError,
}: {
  orgId: string;
  onConnected: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [pending, setPending] = useState(false);
  const [authId, setAuthId] = useState<string | null>(null);
  const popupRef = useRef<Window | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };
  useEffect(() => stopPolling, []);

  const startConnect = async () => {
    setPending(true);
    try {
      const r = await connectorsApi.initAuth(orgId, "google_drive");
      if (r.alreadyAuthorized) {
        await onConnected();
        return;
      }
      if (!r.authUrl || !r.authId) {
        onError("Arcade did not return an auth URL");
        setPending(false);
        return;
      }
      // Open the OAuth flow in a popup so the user stays in context.
      popupRef.current = window.open(
        r.authUrl,
        "_blank",
        "width=520,height=700,noopener=no",
      );
      setAuthId(r.authId);

      // Poll every 2s for completion.
      pollRef.current = setInterval(async () => {
        try {
          const s = await connectorsApi.pollAuth(orgId, "google_drive", r.authId!);
          if (s.status === "completed") {
            stopPolling();
            popupRef.current?.close();
            setAuthId(null);
            setPending(false);
            await onConnected();
          } else if (s.status === "failed") {
            stopPolling();
            popupRef.current?.close();
            setAuthId(null);
            setPending(false);
            onError("Authorization failed. Try again.");
          }
        } catch (e: unknown) {
          stopPolling();
          setPending(false);
          onError(formatError(e));
        }
      }, 2000);
    } catch (e: unknown) {
      onError(formatError(e));
      setPending(false);
    }
  };

  const cancelConnect = () => {
    stopPolling();
    popupRef.current?.close();
    setAuthId(null);
    setPending(false);
  };

  return (
    <div className="cv-import-picker">
      <div className="cv-import-source">
        <div className="cv-import-source-icon">
          <DriveLogo />
        </div>
        <div className="cv-import-source-body">
          <div className="cv-import-source-name">Google Drive</div>
          <div className="cv-import-source-desc">
            Pick folders or files from your company Drive and ingest into this workspace. The
            connection is per-org — anyone in this workspace can use it for imports once you
            connect.
          </div>
        </div>
        <div className="cv-import-source-action">
          {!pending ? (
            <button
              className="cv-btn cv-btn-primary"
              onClick={startConnect}
              disabled={pending}
            >
              Connect Drive
            </button>
          ) : (
            <>
              <span style={{ fontSize: 12, color: "var(--text-3)", whiteSpace: "nowrap" }}>
                {authId ? "Waiting for authorization…" : "Initializing…"}
              </span>
              <button className="cv-btn" onClick={cancelConnect}>
                Cancel
              </button>
            </>
          )}
        </div>
      </div>

      <div className="cv-import-source cv-import-source-disabled">
        <div className="cv-import-source-icon">
          <NotionLogo />
        </div>
        <div className="cv-import-source-body">
          <div className="cv-import-source-name">Notion</div>
          <div className="cv-import-source-desc">
            Coming soon — same per-org connection model.
          </div>
        </div>
        <div className="cv-import-source-action">
          <span className="cv-org-card-badge">soon</span>
        </div>
      </div>

      <div className="cv-import-source cv-import-source-disabled">
        <div className="cv-import-source-icon">
          <SlackLogo />
        </div>
        <div className="cv-import-source-body">
          <div className="cv-import-source-name">Slack</div>
          <div className="cv-import-source-desc">
            Coming soon — channel exports + thread imports.
          </div>
        </div>
        <div className="cv-import-source-action">
          <span className="cv-org-card-badge">soon</span>
        </div>
      </div>
    </div>
  );
}

// ─── Drive importer (browser + import flow) ─────────────────────────────────

interface BreadcrumbEntry {
  id: string;
  name: string;
}

function DriveImporter({
  orgId,
  connector,
  onDisconnect,
  existingArtifactDepts,
  onImported,
}: {
  orgId: string;
  connector: OrgConnector;
  onDisconnect: () => Promise<void>;
  existingArtifactDepts: string[];
  onImported: () => void;
}) {
  const [crumbs, setCrumbs] = useState<BreadcrumbEntry[]>([{ id: "", name: "Files you've shared" }]);
  const [files, setFiles] = useState<DriveFile[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [needsReauth, setNeedsReauth] = useState<{ authUrl?: string } | null>(null);
  const [selected, setSelected] = useState<Map<string, DriveFile>>(new Map());
  const [destDept, setDestDept] = useState<string>("");
  const [destFolder, setDestFolder] = useState<string>("");
  const [job, setJob] = useState<ImportJob | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pickerOpening, setPickerOpening] = useState(false);
  const pickerWindowRef = useRef<Window | null>(null);
  const pickerWatchRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const currentFolderId = crumbs[crumbs.length - 1]?.id;

  const loadFolder = useCallback(
    async (folderId: string) => {
      setFiles(null);
      setListError(null);
      setNeedsReauth(null);
      try {
        const r = await importApi.list(orgId, folderId || undefined);
        // Sort folders first, then by name.
        const sorted = [...r.files].sort((a, b) => {
          const aFolder = a.mimeType === DRIVE_FOLDER_MIME;
          const bFolder = b.mimeType === DRIVE_FOLDER_MIME;
          if (aFolder !== bFolder) return aFolder ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
        setFiles(sorted);
      } catch (e: unknown) {
        if (e instanceof ApiError && e.status === 412) {
          const detail = e.detail as { needsAuth?: boolean; authUrl?: string } | undefined;
          if (detail?.needsAuth) {
            setNeedsReauth({ authUrl: detail.authUrl });
            return;
          }
        }
        setListError(formatError(e));
      }
    },
    [orgId],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadFolder(currentFolderId);
  }, [loadFolder, currentFolderId]);

  // Open Google's File Picker in a popup so the user can grant `drive.file`
  // scope access to specific files. Once they close it, refresh the list —
  // the picked files become accessible to SearchFiles.
  const stopPickerWatch = useCallback(() => {
    if (pickerWatchRef.current) {
      clearInterval(pickerWatchRef.current);
      pickerWatchRef.current = null;
    }
  }, []);
  useEffect(() => stopPickerWatch, [stopPickerWatch]);

  const openPicker = async () => {
    setPickerOpening(true);
    try {
      const r = await importApi.pickerUrl(orgId);
      if (!r.url) {
        setListError("Couldn't open Drive picker.");
        return;
      }
      pickerWindowRef.current = window.open(
        r.url,
        "_blank",
        "width=900,height=620,noopener=no",
      );
      // When the picker window closes, refresh the list.
      stopPickerWatch();
      pickerWatchRef.current = setInterval(() => {
        if (pickerWindowRef.current?.closed) {
          stopPickerWatch();
          loadFolder(currentFolderId);
        }
      }, 800);
    } catch (e: unknown) {
      setListError(formatError(e));
    } finally {
      setPickerOpening(false);
    }
  };

  const enterFolder = (folder: DriveFile) => {
    setCrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
    setSelected(new Map());
  };
  const navTo = (index: number) => {
    setCrumbs((prev) => prev.slice(0, index + 1));
    setSelected(new Map());
  };
  const toggleSelect = (file: DriveFile) => {
    if (file.mimeType === DRIVE_FOLDER_MIME) return; // folder selection unsupported v1
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(file.id)) next.delete(file.id);
      else next.set(file.id, file);
      return next;
    });
  };

  const selectableFiles = (files ?? []).filter((f) => f.mimeType !== DRIVE_FOLDER_MIME);
  const allSelected =
    selectableFiles.length > 0 && selectableFiles.every((f) => selected.has(f.id));
  const toggleSelectAll = () => {
    if (allSelected) {
      setSelected((prev) => {
        const next = new Map(prev);
        for (const f of selectableFiles) next.delete(f.id);
        return next;
      });
    } else {
      setSelected((prev) => {
        const next = new Map(prev);
        for (const f of selectableFiles) next.set(f.id, f);
        return next;
      });
    }
  };

  const cleanDept = sanitizePathSegment(destDept);
  const cleanFolder = destFolder
    .split("/")
    .map(sanitizePathSegment)
    .filter(Boolean)
    .join("/");
  const destinationRoot = cleanFolder ? `${cleanDept}/${cleanFolder}` : cleanDept;

  const startImport = async () => {
    setSubmitError(null);
    if (selected.size === 0) return;
    if (!cleanDept) {
      setSubmitError("Pick a destination department.");
      return;
    }
    if (selected.size > 500) {
      setSubmitError(`Too many files: ${selected.size} (max 500). Select a smaller batch.`);
      return;
    }
    const specs: ImportFileSpec[] = Array.from(selected.values()).map((f) => ({
      source_id: f.id,
      name: f.name,
      mime_type: f.mimeType,
      // For v1: flat — every selected file goes directly under destinationRoot.
      // Folder-tree preservation can come later; selecting folders in the
      // browser is also v2. The UX is "pick files; pick destination; go."
      rel_path: f.name,
    }));
    try {
      const r = await importApi.start(orgId, { destinationRoot, files: specs });
      pollJob(r.jobId);
    } catch (e: unknown) {
      setSubmitError(formatError(e));
    }
  };

  const pollJob = useCallback(
    (jobId: string) => {
      let cancelled = false;
      const tick = async () => {
        if (cancelled) return;
        try {
          const r = await importApi.job(orgId, jobId);
          setJob(r.job);
          if (r.job.status === "done" || r.job.status === "failed") {
            onImported();
            return;
          }
        } catch (e: unknown) {
          setSubmitError(formatError(e));
          return;
        }
        setTimeout(tick, 1500);
      };
      tick();
      return () => {
        cancelled = true;
      };
    },
    [orgId, onImported],
  );

  // ── job-running view ────────────────────────────────────────────────────
  if (job) {
    return (
      <ImportProgress
        job={job}
        onClose={() => {
          setJob(null);
          setSelected(new Map());
        }}
      />
    );
  }

  // ── normal browse + select view ─────────────────────────────────────────
  return (
    <div>
      <div className="cv-import-header">
        <div className="cv-import-source-pill">
          <DriveLogo />
          <span style={{ fontWeight: 600, fontSize: 13 }}>Google Drive</span>
          <span style={{ fontSize: 11.5, color: "var(--text-3)", marginLeft: 6 }}>
            connected by {connector.connectedByName || connector.connectedBy}
          </span>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="cv-btn" onClick={openPicker} disabled={pickerOpening}>
            {pickerOpening ? "Opening picker…" : "Pick files in Drive"}
          </button>
          <button className="cv-btn cv-btn-ghost" onClick={onDisconnect}>
            Disconnect
          </button>
        </div>
      </div>

      <div className="cv-import-grid">
        {/* Drive browser */}
        <section className="cv-import-pane">
          <div className="cv-import-pane-head">
            <div className="cv-import-crumbs">
              {crumbs.map((c, i) => (
                <span key={c.id || "root"} className="cv-import-crumb">
                  <button
                    onClick={() => navTo(i)}
                    className={i === crumbs.length - 1 ? "cv-import-crumb-active" : ""}
                  >
                    {c.name}
                  </button>
                  {i < crumbs.length - 1 && <span className="cv-import-crumb-sep">/</span>}
                </span>
              ))}
            </div>
            {selectableFiles.length > 0 && (
              <button className="cv-btn cv-btn-ghost" onClick={toggleSelectAll}>
                {allSelected ? "Clear all" : "Select all files"}
              </button>
            )}
          </div>

          {needsReauth && (
            <div className="cv-error" style={{ margin: "0 0 12px" }}>
              Drive token expired or scope changed.{" "}
              {needsReauth.authUrl && (
                <a href={needsReauth.authUrl} target="_blank" rel="noopener noreferrer">
                  Re-authorize
                </a>
              )}
            </div>
          )}

          {listError && (
            <div className="cv-error" style={{ margin: "0 0 12px" }}>{listError}</div>
          )}

          {files === null && !listError && !needsReauth ? (
            <div className="cv-loading">Listing Drive…</div>
          ) : files && files.length === 0 ? (
            <div className="cv-import-empty">
              <div className="cv-import-empty-title">No files shared with Context Vault yet.</div>
              <div className="cv-import-empty-body">
                Google&rsquo;s OAuth scope grants per-file access only — you have to pick the
                files you want this app to see in Google Drive&rsquo;s own picker. Click below
                to open it.
              </div>
              <button
                className="cv-btn cv-btn-primary"
                onClick={openPicker}
                disabled={pickerOpening}
                style={{ marginTop: 12 }}
              >
                {pickerOpening ? "Opening picker…" : "Pick files in Google Drive"}
              </button>
            </div>
          ) : (
            <div className="cv-import-list">
              {(files ?? []).map((f) => {
                const isFolder = f.mimeType === DRIVE_FOLDER_MIME;
                const checked = selected.has(f.id);
                return (
                  <div
                    key={f.id}
                    className={`cv-import-row ${checked ? "selected" : ""}`}
                    onClick={() => (isFolder ? enterFolder(f) : toggleSelect(f))}
                  >
                    <div className="cv-import-row-icon">
                      {isFolder ? <FolderIcon /> : <FileIcon mime={f.mimeType} />}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div className="cv-import-row-name">{f.name}</div>
                      <div className="cv-import-row-meta">
                        {isFolder ? "folder" : prettyMime(f.mimeType)}
                        {f.size && !isFolder ? ` · ${formatBytes(f.size)}` : ""}
                        {f.modifiedTime ? ` · ${shortDate(f.modifiedTime)}` : ""}
                      </div>
                    </div>
                    {!isFolder && (
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelect(f)}
                        onClick={(e) => e.stopPropagation()}
                        className="cv-import-row-check"
                      />
                    )}
                    {isFolder && <span className="cv-import-row-arrow">→</span>}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Destination + summary */}
        <aside className="cv-import-side">
          <div className="cv-import-side-card">
            <div className="cv-import-side-label">
              {selected.size === 0 ? "Pick files" : `${selected.size} selected`}
            </div>
            {selected.size > 500 && (
              <div className="cv-error" style={{ margin: "8px 0" }}>
                Max 500 per import.
              </div>
            )}
            {selected.size > 0 && (
              <div className="cv-import-selected-list">
                {Array.from(selected.values())
                  .slice(0, 8)
                  .map((f) => (
                    <div key={f.id} className="cv-import-selected-item">
                      • {f.name}
                    </div>
                  ))}
                {selected.size > 8 && (
                  <div className="cv-import-selected-more">
                    + {selected.size - 8} more
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="cv-import-side-card">
            <div className="cv-import-side-label">Destination</div>
            <div className="cv-form-row" style={{ marginTop: 8 }}>
              <label className="cv-input-label">Department</label>
              <input
                className="cv-input"
                list="cv-dept-suggestions"
                placeholder="engineering"
                value={destDept}
                onChange={(e) => setDestDept(e.target.value)}
              />
              <datalist id="cv-dept-suggestions">
                {existingArtifactDepts.map((d) => (
                  <option key={d} value={d} />
                ))}
              </datalist>
            </div>
            <div className="cv-form-row">
              <label className="cv-input-label">Folder (optional)</label>
              <input
                className="cv-input"
                placeholder="briefs/q2"
                value={destFolder}
                onChange={(e) => setDestFolder(e.target.value)}
              />
            </div>
            <div className="cv-import-uri-preview">
              <span style={{ color: "var(--text-3)" }}>
                ctx://{orgId}/{destinationRoot || "…"}/
              </span>
              <span style={{ color: "var(--text-1)" }}>your-file</span>
            </div>
          </div>

          {submitError && <div className="cv-error">{submitError}</div>}

          <button
            className="cv-btn cv-btn-primary"
            disabled={selected.size === 0 || !cleanDept}
            onClick={startImport}
          >
            Import {selected.size > 0 ? `${selected.size} ` : ""}
            {selected.size === 1 ? "file" : "files"}
          </button>
          <div className="cv-import-side-foot">
            Each file becomes a content-addressed artifact with V4 metadata
            (headline, doc_kind) extracted on ingest.
          </div>
        </aside>
      </div>
    </div>
  );
}

// ─── Progress view ──────────────────────────────────────────────────────────

function ImportProgress({ job, onClose }: { job: ImportJob; onClose: () => void }) {
  const total = job.total;
  const done = job.done;
  const failed = job.failed;
  const skipped = job.skipped;
  const remaining = total - done - failed - skipped;
  const pct = Math.round(((done + failed + skipped) / Math.max(1, total)) * 100);
  const isRunning = job.status === "pending" || job.status === "running";

  return (
    <div className="cv-import-progress">
      <div className="cv-import-progress-head">
        <div>
          <div className="cv-import-progress-title">
            {isRunning ? "Importing from Drive…" : job.status === "done" ? "Import complete" : "Import failed"}
          </div>
          <div className="cv-import-progress-sub">
            {done}/{total} done · {failed} failed · {skipped} skipped
            {remaining > 0 && ` · ${remaining} pending`}
          </div>
        </div>
        {!isRunning && (
          <button className="cv-btn cv-btn-primary" onClick={onClose}>
            Done
          </button>
        )}
      </div>

      <div className="cv-import-bar">
        <div className="cv-import-bar-fill" style={{ width: `${pct}%` }} />
      </div>

      <div className="cv-import-rows">
        {job.files.map((f) => (
          <div key={f.source_id} className={`cv-import-row-status status-${f.status}`}>
            <span className="cv-import-row-status-name">{f.rel_path}</span>
            <span className="cv-import-row-status-pill">{f.status}</span>
            {f.error && (
              <span className="cv-import-row-status-error mono">{f.error}</span>
            )}
          </div>
        ))}
      </div>

      {job.error && (
        <div className="cv-error" style={{ marginTop: 12 }}>
          Job error: {job.error}
        </div>
      )}
    </div>
  );
}

// ─── helpers ────────────────────────────────────────────────────────────────

function formatError(e: unknown): string {
  if (e instanceof ApiError) {
    const detail = e.detail as { reason?: string } | undefined;
    return detail?.reason ? `${e.code}: ${detail.reason}` : `${e.code} (${e.status})`;
  }
  return e instanceof Error ? e.message : String(e);
}

function sanitizePathSegment(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-|-$/g, "");
}

function prettyMime(mime: string): string {
  if (mime === "application/vnd.google-apps.document") return "Google Doc";
  if (mime === "application/vnd.google-apps.spreadsheet") return "Sheet";
  if (mime === "application/vnd.google-apps.presentation") return "Slides";
  if (mime === "application/pdf") return "PDF";
  if (mime.startsWith("image/")) return mime.replace("image/", "img/");
  if (mime.startsWith("text/")) return mime.replace("text/", "");
  if (mime.includes("wordprocessingml")) return "Word doc";
  return mime;
}

function formatBytes(n: number | string): string {
  const num = typeof n === "string" ? parseInt(n, 10) : n;
  if (!num || isNaN(num)) return "";
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / 1024 / 1024).toFixed(1)} MB`;
}

function shortDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString();
  } catch {
    return iso;
  }
}

function existingDepts(artifacts: Array<{ uri: string }>): string[] {
  const set = new Set<string>();
  for (const a of artifacts) {
    const p = parseCtxUri(a.uri);
    if (p) set.add(p.dept);
  }
  return Array.from(set).sort();
}

// ─── Logo / icon SVGs ───────────────────────────────────────────────────────

function DriveLogo() {
  return (
    <svg width="20" height="20" viewBox="0 0 87.3 78" xmlns="http://www.w3.org/2000/svg">
      <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da"/>
      <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47"/>
      <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335"/>
      <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d"/>
      <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc"/>
      <path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00"/>
    </svg>
  );
}
function NotionLogo() {
  return (
    <div style={{ width: 20, height: 20, borderRadius: 4, background: "#000", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "serif", fontWeight: 700, fontSize: 14 }}>
      N
    </div>
  );
}
function SlackLogo() {
  return (
    <svg width="20" height="20" viewBox="0 0 122.8 122.8" xmlns="http://www.w3.org/2000/svg">
      <path d="m25.8 77.6c0 7.1-5.8 12.9-12.9 12.9s-12.9-5.8-12.9-12.9 5.8-12.9 12.9-12.9h12.9zm6.5 0c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9v32.3c0 7.1-5.8 12.9-12.9 12.9-7.1 0-12.9-5.8-12.9-12.9z" fill="#e01e5a"/>
      <path d="m45.2 25.8c-7.1 0-12.9-5.8-12.9-12.9s5.8-12.9 12.9-12.9 12.9 5.8 12.9 12.9v12.9zm0 6.5c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9h-32.3c-7.1 0-12.9-5.8-12.9-12.9s5.8-12.9 12.9-12.9z" fill="#36c5f0"/>
      <path d="m97 45.2c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9-5.8 12.9-12.9 12.9h-12.9zm-6.5 0c0 7.1-5.8 12.9-12.9 12.9-7.1 0-12.9-5.8-12.9-12.9v-32.3c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9z" fill="#2eb67d"/>
      <path d="m77.6 97c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9c-7.1 0-12.9-5.8-12.9-12.9v-12.9zm0-6.5c-7.1 0-12.9-5.8-12.9-12.9 0-7.1 5.8-12.9 12.9-12.9h32.3c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9z" fill="#ecb22e"/>
    </svg>
  );
}
function FolderIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path d="M2 4.5C2 3.95 2.45 3.5 3 3.5H6L7.5 5H13C13.55 5 14 5.45 14 6V12C14 12.55 13.55 13 13 13H3C2.45 13 2 12.55 2 12V4.5Z" fill="var(--accent-soft)" stroke="var(--accent-line)" strokeWidth="1" strokeLinejoin="round"/>
    </svg>
  );
}
function FileIcon({ mime }: { mime: string }) {
  const isDoc = mime === "application/vnd.google-apps.document" || mime.includes("wordprocessingml");
  const isSheet = mime === "application/vnd.google-apps.spreadsheet";
  const isPdf = mime === "application/pdf";
  const color = isPdf ? "#b91c1c" : isSheet ? "#16a34a" : isDoc ? "#2563eb" : "var(--text-3)";
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <path d="M3.5 2H10L13 5V13.5C13 13.78 12.78 14 12.5 14H3.5C3.22 14 3 13.78 3 13.5V2.5C3 2.22 3.22 2 3.5 2Z" stroke={color} strokeWidth="1.2" fill="none" strokeLinejoin="round"/>
      <path d="M10 2V5H13" stroke={color} strokeWidth="1.2" strokeLinejoin="round"/>
    </svg>
  );
}
