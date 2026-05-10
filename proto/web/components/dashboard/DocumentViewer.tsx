"use client";

import { useEffect, useState } from "react";
import { useDashboard } from "@/contexts/DashboardContext";
import { artifacts as artifactsApi, ApiError } from "@/lib/api";
import type { Artifact, Version } from "@/lib/types";
import { parseCtxUri } from "@/lib/types";
import { deptColor } from "@/lib/depts";
import { ActorChip } from "./ActorChip";
import { MarkdownMessage } from "./MarkdownMessage";

function isImageType(ct: string): boolean {
  return ct.startsWith("image/");
}

function isPdfType(ct: string): boolean {
  return ct === "application/pdf";
}

function isMarkdownType(ct: string): boolean {
  return ct === "text/markdown" || ct === "text/x-markdown";
}

function isPreviewableTextType(ct: string): boolean {
  if (ct.startsWith("text/")) return true;
  if (ct === "application/json") return true;
  if (ct === "application/yaml" || ct === "application/x-yaml") return true;
  return false;
}

function humanBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

interface LoadedDoc {
  artifact: Artifact;
  version: Version;
  content: string;
  extracted: boolean;
}

export function DocumentViewer({ uri, onClose }: { uri: string; onClose: () => void }) {
  const { org, artifacts } = useDashboard();
  const [doc, setDoc] = useState<LoadedDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [blobError, setBlobError] = useState<string | null>(null);
  const [showInfo, setShowInfo] = useState(true);

  // Load artifact + (for binary preview types) the raw blob.
  useEffect(() => {
    let cancelled = false;
    let revokedUrl: string | null = null;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDoc(null);
    setError(null);
    setBlobUrl(null);
    setBlobError(null);

    artifactsApi
      .get(org.id, uri)
      .then(async (r) => {
        if (cancelled) return;
        const loaded: LoadedDoc = {
          artifact: r.artifact,
          version: r.version,
          content: r.content,
          extracted: r.extracted,
        };
        setDoc(loaded);
        if (isImageType(r.artifact.content_type) || isPdfType(r.artifact.content_type)) {
          try {
            const b = await artifactsApi.blobUrl(org.id, uri);
            if (cancelled) {
              URL.revokeObjectURL(b.url);
              return;
            }
            setBlobUrl(b.url);
            revokedUrl = b.url;
          } catch (e) {
            if (!cancelled) {
              setBlobError(
                e instanceof ApiError ? `${e.code} (${e.status})` : String(e),
              );
            }
          }
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setError(e instanceof ApiError ? `${e.code} (${e.status})` : String(e));
        }
      });

    return () => {
      cancelled = true;
      if (revokedUrl) URL.revokeObjectURL(revokedUrl);
    };
  }, [org.id, uri]);

  // Esc closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  function downloadBlob() {
    if (!blobUrl || !doc) return;
    const a = document.createElement("a");
    a.href = blobUrl;
    a.download = doc.artifact.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  const a = doc?.artifact;
  const parsed = a ? parseCtxUri(a.uri) : null;
  const dept = parsed?.dept || null;
  const otherEdges = a
    ? null /* could surface here later */
    : null;
  void otherEdges;

  return (
    <div className="cv-viewer-shell" role="dialog" aria-modal="true">
      {/* Top bar */}
      <div className="cv-viewer-bar">
        <div className="cv-viewer-bar-left">
          <button
            className="cv-btn cv-btn-ghost"
            onClick={onClose}
            title="Close (Esc)"
            aria-label="Close"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path
                d="M11.5 4.5L4.5 11.5M4.5 4.5L11.5 11.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
          <div style={{ minWidth: 0 }}>
            <div className="cv-viewer-title" title={a?.name}>
              {a?.name || "Loading…"}
            </div>
            <div className="cv-viewer-sub">
              {dept && (
                <>
                  <span
                    className="cv-domain-dot"
                    style={{ background: deptColor(dept), marginRight: 6 }}
                  />
                  <span style={{ marginRight: 8 }}>{dept}</span>
                </>
              )}
              {a && (
                <>
                  <span className="mono" style={{ marginRight: 8 }}>
                    v{a.head_version}
                  </span>
                  <span className="mono" style={{ color: "var(--text-4)" }}>
                    {a.content_type}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="cv-viewer-bar-right">
          {(blobUrl || (doc && doc.content)) && (
            <button
              className="cv-btn"
              onClick={() => {
                if (blobUrl) downloadBlob();
                else if (doc) {
                  const blob = new Blob([doc.content], { type: a?.content_type || "text/plain" });
                  const url = URL.createObjectURL(blob);
                  const link = document.createElement("a");
                  link.href = url;
                  link.download = a?.name || "download.txt";
                  link.click();
                  URL.revokeObjectURL(url);
                }
              }}
              style={{ fontSize: 12 }}
            >
              Download
            </button>
          )}
          <button
            className={`cv-btn ${showInfo ? "cv-btn-primary" : ""}`}
            onClick={() => setShowInfo((v) => !v)}
            style={{ fontSize: 12 }}
            title="Toggle info panel"
          >
            Info
          </button>
        </div>
      </div>

      <div className="cv-viewer-body">
        <div className="cv-viewer-content">
          {error && <div className="cv-error" style={{ margin: 24 }}>{error}</div>}
          {!error && !doc && <div className="cv-loading">Loading document…</div>}
          {doc && a && (
            <ViewerContent
              doc={doc}
              blobUrl={blobUrl}
              blobError={blobError}
            />
          )}
        </div>
        {showInfo && doc && a && (
          <ViewerInfoPanel doc={doc} otherArtifacts={artifacts.length} />
        )}
      </div>
    </div>
  );
}

function ViewerContent({
  doc,
  blobUrl,
  blobError,
}: {
  doc: LoadedDoc;
  blobUrl: string | null;
  blobError: string | null;
}) {
  const ct = doc.artifact.content_type;

  if (isImageType(ct)) {
    if (blobError) return <ContentError msg={`Image failed to load: ${blobError}`} />;
    if (!blobUrl) return <div className="cv-loading">Loading image…</div>;
    return (
      <div className="cv-viewer-image-wrap">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={blobUrl} alt={doc.artifact.name} />
      </div>
    );
  }

  if (isPdfType(ct)) {
    if (blobError) return <ContentError msg={`PDF failed to load: ${blobError}`} />;
    if (!blobUrl) return <div className="cv-loading">Loading PDF…</div>;
    return (
      <div className="cv-viewer-pdf-wrap">
        <embed src={blobUrl} type="application/pdf" />
      </div>
    );
  }

  // Markdown / extracted-text / plain text — render with markdown for
  // readability when extracted (server-side mammoth output is paragraph-y);
  // raw markdown is also rendered; everything else displayed as preformatted.
  if (doc.extracted || isMarkdownType(ct)) {
    return (
      <div className="cv-viewer-prose">
        <MarkdownMessage text={doc.content} />
      </div>
    );
  }

  if (isPreviewableTextType(ct)) {
    return (
      <div className="cv-viewer-prose">
        <pre
          style={{
            margin: 0,
            fontFamily: "var(--font-mono)",
            fontSize: 12.5,
            lineHeight: 1.55,
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
          }}
        >
          {doc.content}
        </pre>
      </div>
    );
  }

  return (
    <ContentError
      msg={`No inline preview available for ${ct}. Use Download to save the file.`}
    />
  );
}

function ContentError({ msg }: { msg: string }) {
  return (
    <div
      style={{
        padding: 40,
        textAlign: "center",
        color: "var(--text-3)",
        fontSize: 13,
      }}
    >
      {msg}
    </div>
  );
}

function ViewerInfoPanel({ doc, otherArtifacts }: { doc: LoadedDoc; otherArtifacts: number }) {
  void otherArtifacts;
  const a = doc.artifact;
  return (
    <aside className="cv-viewer-info">
      <div className="cv-detail-section">
        <div className="cv-detail-label">uri</div>
        <div
          className="mono"
          style={{ fontSize: 11.5, wordBreak: "break-all", color: "var(--text-2)" }}
        >
          {a.uri}
        </div>
      </div>
      <div className="cv-detail-section">
        <div className="cv-detail-label">metadata</div>
        <div className="cv-meta-grid">
          <div>author</div>
          <div><ActorChip actor={doc.version.author_id} /></div>
          <div>version</div>
          <div className="mono">v{a.head_version}</div>
          <div>size</div>
          <div className="mono">{humanBytes(doc.version.content_bytes)}</div>
          <div>created</div>
          <div className="mono">
            {new Date(a.created_at).toISOString().slice(0, 10)}
          </div>
          <div>type</div>
          <div className="mono">{a.content_type}</div>
          {doc.extracted && (
            <>
              <div>extract</div>
              <div className="mono" style={{ color: "var(--accent-text)" }}>
                server-side
              </div>
            </>
          )}
        </div>
      </div>
    </aside>
  );
}
