"use client";

import { useEffect, useState } from "react";
import { useDashboard } from "@/contexts/DashboardContext";
import {
  artifacts as artifactsApi,
  permissions as permsApi,
  provenance as provenanceApi,
} from "@/lib/api";
import type { Grant, ProvenanceRow, Version } from "@/lib/types";
import { matchUriPattern, parseCtxUri } from "@/lib/types";
import { deptColor } from "@/lib/depts";
import { ActorChip } from "./ActorChip";
import { edgeColor } from "@/lib/depts";

export function DetailPanel() {
  const { org, artifacts, edges, selectedUri, setSelectedUri, setViewerUri, refresh } = useDashboard();
  const [version, setVersion] = useState<Version | null>(null);
  const [content, setContent] = useState<string | null>(null);
  const [extracted, setExtracted] = useState(false);
  const [prov, setProv] = useState<ProvenanceRow[]>([]);
  const [accessGrants, setAccessGrants] = useState<Grant[] | null>(null);

  useEffect(() => {
    if (!selectedUri) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setVersion(null);
    setContent(null);
    setExtracted(false);
    setProv([]);
    setAccessGrants(null);
    artifactsApi
      .get(org.id, selectedUri)
      .then((r) => {
        if (!cancelled) {
          setVersion(r.version);
          setContent(r.content);
          setExtracted(!!r.extracted);
        }
      })
      .catch(() => undefined);
    provenanceApi
      .forUri(org.id, selectedUri)
      .then((r) => {
        if (!cancelled) setProv(r.provenance);
      })
      .catch(() => undefined);
    permsApi
      .list(org.id)
      .then((r) => {
        if (!cancelled) setAccessGrants(r.grants);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [selectedUri, org.id]);

  if (!selectedUri) return null;
  const a = artifacts.find((x) => x.uri === selectedUri);
  if (!a) return null;
  const parsed = parseCtxUri(a.uri);
  const dept = parsed?.dept || "—";
  const color = deptColor(dept);

  const outgoing = edges.filter((e) => e.source_uri === a.uri);
  const incoming = edges.filter((e) => e.target_uri === a.uri);

  return (
    <aside className="cv-detail">
      <div className="cv-detail-head">
        <div className="cv-detail-eyebrow">
          <span
            className="cv-domain-dot"
            style={{ background: color, boxShadow: `0 0 6px ${color}80` }}
          />
          <span>{dept}</span>
          <span style={{ color: "var(--text-5)" }}>·</span>
          <span>v{a.head_version}</span>
        </div>
        <div style={{ display: "flex", gap: 4 }}>
          <button
            className="cv-btn cv-btn-primary"
            style={{ fontSize: 11, padding: "3px 9px" }}
            onClick={() => setViewerUri(a.uri)}
            title="Open in viewer"
          >
            Open
          </button>
          {!org.isDemo && (
            <button
              className="cv-btn"
              style={{ fontSize: 11, padding: "3px 9px", color: "#b91c1c" }}
              onClick={async () => {
                if (!confirm(`Delete "${a.name}"? This soft-deletes; the artifact can be recovered from the daemon if needed.`)) return;
                try {
                  await artifactsApi.remove(org.id, a.uri);
                  // Close the panel and let the SSE subscription
                  // refresh the catalog. (DashboardContext listens for
                  // artifact.deleted events.)
                  setSelectedUri(null);
                  // Also call refresh as a fallback in case the SSE
                  // event misses (we're optimistic but not lazy).
                  refresh();
                } catch (e) {
                  alert(`Delete failed: ${(e as Error).message}`);
                }
              }}
              title="Delete this artifact"
            >
              Delete
            </button>
          )}
          <button className="cv-detail-close" onClick={() => setSelectedUri(null)}>
            ×
          </button>
        </div>
      </div>

      <h2 className="cv-detail-title">{a.name}</h2>
      <div className="cv-detail-uri">{a.uri}</div>

      <div className="cv-detail-section">
        <div className="cv-detail-label">metadata</div>
        <div className="cv-meta-grid">
          <div>author</div>
          <div>{version ? <ActorChip actor={version.author_id} /> : <span style={{ color: "var(--text-4)" }}>…</span>}</div>
          <div>version</div>
          <div><span className="mono">v{a.head_version}</span></div>
          <div>size</div>
          <div><span className="mono">{version?.content_bytes != null ? humanBytes(version.content_bytes) : "—"}</span></div>
          <div>updated</div>
          <div><span className="mono">{shortTime(a.created_at)}</span></div>
          <div>type</div>
          <div><span className="mono">{a.content_type}</span></div>
        </div>
      </div>

      {(outgoing.length > 0 || incoming.length > 0) && (
        <div className="cv-detail-section">
          <div className="cv-detail-label">
            edges <span className="cv-detail-count">{outgoing.length + incoming.length}</span>
          </div>
          <div className="cv-edges-list">
            {outgoing.map((e, i) => {
              const target = artifacts.find((x) => x.uri === e.target_uri);
              const c = edgeColor(e.edge_type);
              return (
                <button
                  key={`o${i}`}
                  className="cv-edge-row"
                  onClick={() => setSelectedUri(e.target_uri)}
                  disabled={!target}
                >
                  <span className="cv-edge-arrow" style={{ color: c }}>→</span>
                  <span className="cv-edge-type" style={{ color: c }}>{e.edge_type}</span>
                  <span className="cv-edge-target">{target?.name || e.target_uri}</span>
                </button>
              );
            })}
            {incoming.map((e, i) => {
              const src = artifacts.find((x) => x.uri === e.source_uri);
              const c = edgeColor(e.edge_type);
              return (
                <button
                  key={`i${i}`}
                  className="cv-edge-row"
                  onClick={() => setSelectedUri(e.source_uri)}
                  disabled={!src}
                >
                  <span className="cv-edge-arrow" style={{ color: c, opacity: 0.7 }}>←</span>
                  <span className="cv-edge-type" style={{ color: c, opacity: 0.85 }}>{e.edge_type}</span>
                  <span className="cv-edge-target">{src?.name || e.source_uri}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {content != null && content.length > 0 && (
        <div className="cv-detail-section">
          <div
            className="cv-detail-label"
            style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}
          >
            <span>content preview</span>
            {extracted && (
              <span
                className="cv-op-chip"
                style={{
                  color: "var(--accent-text)",
                  borderColor: "var(--accent-line)",
                  background: "var(--accent-soft)",
                }}
                title={`Original is binary (${a.content_type}). Text extracted server-side at upload.`}
              >
                extracted
              </span>
            )}
          </div>
          <pre
            style={{
              margin: 0,
              padding: "10px 12px",
              background: "var(--bg-1)",
              border: "1px solid var(--border)",
              borderRadius: 4,
              fontFamily: extracted ? "var(--font-ui)" : "var(--font-mono)",
              fontSize: 11.5,
              lineHeight: 1.5,
              color: "var(--text-1)",
              maxHeight: 280,
              overflow: "auto",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
            }}
          >
            {content.length > 4000 ? content.slice(0, 4000) + "\n…" : content}
          </pre>
        </div>
      )}

      {accessGrants && accessGrants.length > 0 && (
        <WhoHasAccessSection uri={a.uri} grants={accessGrants} />
      )}

      {prov.length > 0 && (
        <div className="cv-detail-section">
          <div className="cv-detail-label">
            provenance <span className="cv-detail-count">{prov.length}</span>
          </div>
          <div className="cv-prov-list">
            {prov.slice(0, 12).map((p, i) => (
              <div key={i} className="cv-prov-row">
                <span className="cv-prov-time">{shortTime(p.created_at)}</span>
                <span className={`cv-prov-op ${p.operation}`}>{p.operation}</span>
                <ActorChip actor={p.actor_id} />
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}

function WhoHasAccessSection({ uri, grants }: { uri: string; grants: Grant[] }) {
  const { workers } = useDashboard();
  // Match grants whose pattern covers this URI; collect actors per op.
  const matchingGrants = grants.filter((g) => matchUriPattern(g.artifact_pattern, uri));
  if (matchingGrants.length === 0) return null;

  // Group actors by their ops on this URI
  const actorOps = new Map<string, Set<string>>();
  for (const g of matchingGrants) {
    const targets: string[] = [];
    if (g.actor_id) {
      targets.push(g.actor_id);
    } else if (g.agent_class) {
      // Match every actor whose agent_class equals the grant's class
      for (const w of workers) {
        if (w.agent_class === g.agent_class) targets.push(w.actor_id);
      }
    }
    for (const t of targets) {
      const set = actorOps.get(t) ?? new Set<string>();
      for (const op of g.operations) set.add(op);
      actorOps.set(t, set);
    }
  }
  if (actorOps.size === 0) return null;

  const rows = Array.from(actorOps.entries()).sort(([a], [b]) => a.localeCompare(b));

  return (
    <div className="cv-detail-section">
      <div className="cv-detail-label">
        who has access <span className="cv-detail-count">{rows.length}</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {rows.map(([actorId, ops]) => (
          <div
            key={actorId}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "5px 8px",
              borderRadius: 4,
              background: "var(--bg-1)",
              border: "1px solid var(--border-soft)",
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <ActorChip actor={actorId} />
            </div>
            <div style={{ display: "flex", gap: 3, flexShrink: 0 }}>
              {Array.from(ops).map((op) => (
                <span key={op} className={`cv-op-chip op-${op}`}>
                  {op}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function humanBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function shortTime(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const now = Date.now();
  const ago = now - d.getTime();
  if (ago < 60_000) return "just now";
  if (ago < 3600_000) return `${Math.floor(ago / 60_000)}m ago`;
  if (ago < 86400_000) return `${Math.floor(ago / 3600_000)}h ago`;
  if (ago < 7 * 86400_000) return `${Math.floor(ago / 86400_000)}d ago`;
  return d.toISOString().slice(0, 10);
}
