"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDashboard } from "@/contexts/DashboardContext";
import { provenance as provenanceApi, ApiError } from "@/lib/api";
import { subscribe } from "@/lib/sse";
import { ActorChip } from "@/components/dashboard/ActorChip";
import type { ProvenanceRow } from "@/lib/types";

type Op = "all" | "read" | "write";

export default function ProvenancePage() {
  const { org } = useDashboard();
  const [rows, setRows] = useState<ProvenanceRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [op, setOp] = useState<Op>("all");
  const [actor, setActor] = useState<string>("");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelledRef = useRef(false);

  const load = useCallback(() => {
    provenanceApi
      .list(org.id, { limit: 200 })
      .then((r) => {
        if (!cancelledRef.current) {
          setRows(r.provenance);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (!cancelledRef.current) {
          setError(e instanceof ApiError ? `${e.code} (${e.status})` : String(e));
        }
      });
  }, [org.id]);

  useEffect(() => {
    cancelledRef.current = false;
    load();
    const handle = subscribe({
      orgId: org.id,
      pattern: "**",
      onEvent: () => {
        if (debounceRef.current) clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(load, 300);
      },
    });
    return () => {
      cancelledRef.current = true;
      handle.close();
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [org.id, load]);

  const filtered = useMemo(() => {
    if (!rows) return null;
    let out = rows;
    if (op !== "all") {
      out = out.filter((r) => (op === "write" ? r.operation !== "read" : r.operation === "read"));
    }
    const q = actor.trim().toLowerCase();
    if (q) out = out.filter((r) => r.actor_id.toLowerCase().includes(q));
    return out;
  }, [rows, op, actor]);

  return (
    <main className="cv-main">
      <div className="cv-view-header">
        <div>
          <h1 className="cv-view-title">Provenance</h1>
          <div className="cv-view-desc">
            Append-only audit log of every read and write. Updates live via SSE.
          </div>
        </div>
        <div className="cv-view-actions">
          {(["all", "write", "read"] as const).map((o) => (
            <button
              key={o}
              className={`cv-btn ${op === o ? "cv-btn-primary" : ""}`}
              onClick={() => setOp(o)}
              style={{ fontSize: 11, padding: "4px 10px" }}
            >
              {o}
            </button>
          ))}
          <input
            className="cv-input"
            placeholder="filter by actor"
            value={actor}
            onChange={(e) => setActor(e.target.value)}
            style={{ width: 180, fontSize: 12, padding: "5px 9px" }}
          />
        </div>
      </div>

      <div className="cv-view-body" style={{ overflow: "auto", display: "block" }}>
        <div style={{ padding: "16px var(--view-pad) 32px" }}>
          {error && <div className="cv-error" style={{ margin: "0 0 12px" }}>{error}</div>}
          {filtered == null ? (
            <div className="cv-loading">Loading…</div>
          ) : filtered.length === 0 ? (
            <div style={{ padding: 40, textAlign: "center", color: "var(--text-3)", fontSize: 13 }}>
              No provenance rows match.
            </div>
          ) : (
            <div style={{ position: "relative", paddingLeft: 24 }}>
              <div
                style={{
                  position: "absolute",
                  left: 7,
                  top: 6,
                  bottom: 6,
                  width: 1,
                  background: "var(--border)",
                }}
              />
              {filtered.map((p, i) => {
                const isWrite = p.operation !== "read";
                return (
                  <div
                    key={`${p.created_at}-${p.actor_id}-${p.artifact_uri}-${i}`}
                    className="cv-prov-list-row"
                  >
                    <span
                      style={{
                        position: "absolute",
                        left: -22,
                        top: "50%",
                        transform: "translateY(-50%)",
                        width: 11,
                        height: 11,
                        borderRadius: "50%",
                        background: isWrite ? "var(--write)" : "var(--bg-0)",
                        border: `1.5px solid ${isWrite ? "var(--write)" : "var(--text-4)"}`,
                        boxShadow: isWrite ? "0 0 8px var(--write-line)" : "none",
                      }}
                    />
                    <span
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontSize: 12,
                        color: "var(--text-2)",
                      }}
                    >
                      {shortTime(p.created_at)}
                    </span>
                    <span className={`cv-prov-op ${p.operation}`}>{p.operation}</span>
                    <ActorChip actor={p.actor_id} />
                    <span
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontSize: 11.5,
                        color: "var(--text-1)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                      title={p.artifact_uri}
                    >
                      {p.artifact_uri}
                    </span>
                    <span
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontSize: 11,
                        color: "var(--text-3)",
                        textAlign: "right",
                      }}
                    >
                      {p.version != null ? `v${p.version}` : "—"}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

function shortTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toISOString().slice(11, 19);
}
