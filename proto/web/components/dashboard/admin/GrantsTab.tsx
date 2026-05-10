"use client";

import { useCallback, useEffect, useState } from "react";
import { useDashboard } from "@/contexts/DashboardContext";
import { permissions as permsApi, ApiError } from "@/lib/api";
import type { Grant } from "@/lib/types";
import { ActorChip } from "@/components/dashboard/ActorChip";
import { AddGrantModal } from "./AddGrantModal";

function shortTime(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const ago = Date.now() - d.getTime();
  if (ago < 60_000) return "just now";
  if (ago < 3600_000) return `${Math.floor(ago / 60_000)}m ago`;
  if (ago < 86400_000) return `${Math.floor(ago / 3600_000)}h ago`;
  if (ago < 7 * 86400_000) return `${Math.floor(ago / 86400_000)}d ago`;
  return d.toISOString().slice(0, 10);
}

export function GrantsTab() {
  const { org, workers } = useDashboard();
  const systemActorIds = new Set(workers.filter((w) => w.is_system).map((w) => w.actor_id));
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actorFilter, setActorFilter] = useState("");
  const [patternFilter, setPatternFilter] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [revoking, setRevoking] = useState<number | null>(null);

  const load = useCallback(() => {
    permsApi
      .list(org.id)
      .then((r) => {
        setGrants(r.grants);
        setError(null);
      })
      .catch((e: unknown) => {
        setError(e instanceof ApiError ? `${e.code} (${e.status})` : String(e));
      });
  }, [org.id]);

  useEffect(() => {
    load();
  }, [load]);

  async function revoke(id: number) {
    if (!confirm("Revoke this grant? The actor will lose the listed access immediately.")) return;
    setRevoking(id);
    try {
      await permsApi.remove(id);
      load();
    } catch (e: unknown) {
      alert(e instanceof ApiError ? `${e.code} (${e.status}): ${JSON.stringify(e.detail)}` : String(e));
    } finally {
      setRevoking(null);
    }
  }

  const filtered = (grants || []).filter((g) => {
    if (actorFilter) {
      const aId = g.actor_id?.toLowerCase() ?? "";
      const aClass = g.agent_class?.toLowerCase() ?? "";
      const q = actorFilter.toLowerCase();
      if (!aId.includes(q) && !aClass.includes(q)) return false;
    }
    if (patternFilter && !g.artifact_pattern.toLowerCase().includes(patternFilter.toLowerCase())) {
      return false;
    }
    return true;
  });

  return (
    <div style={{ maxWidth: 1100 }}>
      <div className="cv-admin-toolbar">
        <input
          className="cv-input"
          placeholder="Filter by actor"
          value={actorFilter}
          onChange={(e) => setActorFilter(e.target.value)}
          style={{ width: 200 }}
        />
        <input
          className="cv-input"
          placeholder="Filter by pattern"
          value={patternFilter}
          onChange={(e) => setPatternFilter(e.target.value)}
          style={{ width: 240 }}
        />
        <span style={{ flex: 1 }} />
        <button className="cv-btn cv-btn-primary" onClick={() => setShowAdd(true)}>
          <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
            <path d="M6 2V10M2 6H10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          Add grant
        </button>
      </div>

      {error && <div className="cv-error">{error}</div>}
      {grants == null ? (
        <div className="cv-loading">Loading grants…</div>
      ) : filtered.length === 0 ? (
        <div style={{ padding: 40, textAlign: "center", color: "var(--text-3)", fontSize: 13 }}>
          {grants.length === 0
            ? "No grants in this workspace yet. Add one to give an actor access."
            : "No grants match those filters."}
        </div>
      ) : (
        <div className="cv-grants-table">
          <div className="cv-grants-row cv-grants-head">
            <div>Actor</div>
            <div>Pattern</div>
            <div>Operations</div>
            <div>Created</div>
            <div></div>
          </div>
          {filtered.map((g) => {
            const isSystem = !!g.actor_id && systemActorIds.has(g.actor_id);
            return (
              <div key={g.id} className="cv-grants-row">
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                  {g.actor_id ? (
                    <ActorChip actor={g.actor_id} />
                  ) : (
                    <span
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontSize: 11.5,
                        color: "var(--text-3)",
                      }}
                      title="agent_class — matches any actor of this class"
                    >
                      class:{g.agent_class}
                    </span>
                  )}
                  {isSystem && <span className="cv-op-chip system">system</span>}
                </div>
                <div className="cv-grants-pattern" title={g.artifact_pattern}>
                  {g.artifact_pattern}
                </div>
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                  {g.operations.map((op) => (
                    <span key={op} className={`cv-op-chip op-${op}`}>
                      {op}
                    </span>
                  ))}
                </div>
                <div className="mono" style={{ fontSize: 11, color: "var(--text-3)" }}>
                  {shortTime(g.created_at)}
                </div>
                <div style={{ textAlign: "right" }}>
                  <button
                    className="cv-btn"
                    style={{ fontSize: 11, padding: "3px 9px" }}
                    onClick={() => revoke(g.id)}
                    disabled={revoking === g.id || isSystem}
                    title={
                      isSystem
                        ? "System grant — managed automatically by the daemon. Cannot be revoked."
                        : ""
                    }
                  >
                    {revoking === g.id ? "…" : "Revoke"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showAdd && (
        <AddGrantModal
          onClose={() => setShowAdd(false)}
          onCreated={() => {
            setShowAdd(false);
            load();
          }}
        />
      )}
    </div>
  );
}
