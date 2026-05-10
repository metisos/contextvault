"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { useDashboard } from "@/contexts/DashboardContext";
import { permissions as permsApi, ApiError, type EffectiveAccess } from "@/lib/api";
import type { Grant, Worker } from "@/lib/types";
import { ActorChip } from "@/components/dashboard/ActorChip";
import { AddGrantModal } from "./AddGrantModal";

export function PermissionsTab() {
  const { workers, org } = useDashboard();
  const [grants, setGrants] = useState<Grant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Worker | null>(null);
  const [showAdd, setShowAdd] = useState<string | null>(null);

  const loadGrants = useCallback(() => {
    permsApi
      .list(org.id)
      .then((r) => {
        setGrants(r.grants);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof ApiError ? `${e.code} (${e.status})` : String(e)))
      .finally(() => setLoading(false));
  }, [org.id]);

  useEffect(() => {
    loadGrants();
  }, [loadGrants]);

  const grantCountByActor = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const g of grants) {
      if (g.actor_id) counts[g.actor_id] = (counts[g.actor_id] || 0) + 1;
    }
    return counts;
  }, [grants]);

  const orderedWorkers = useMemo(() => {
    return [...workers].sort((a, b) => {
      const order = { human: 0, operator: 1, agent: 2 } as const;
      return order[a.actor_type] - order[b.actor_type] || a.name.localeCompare(b.name);
    });
  }, [workers]);

  return (
    <div style={{ maxWidth: 1100 }}>
      {error && <div className="cv-error">{error}</div>}
      {loading ? (
        <div className="cv-loading">Loading…</div>
      ) : orderedWorkers.length === 0 ? (
        <div style={{ padding: 40, textAlign: "center", color: "var(--text-3)", fontSize: 13 }}>
          No actors registered with this daemon yet.
        </div>
      ) : (
        <div className="cv-grants-table">
          <div className="cv-grants-row cv-grants-head" style={{ gridTemplateColumns: "minmax(0,2fr) 90px 90px 100px 90px" }}>
            <div>Actor</div>
            <div>Type</div>
            <div>Online</div>
            <div>Grants here</div>
            <div></div>
          </div>
          {orderedWorkers.map((w) => {
            const count = grantCountByActor[w.actor_id] ?? 0;
            return (
              <div
                key={w.actor_id}
                className="cv-grants-row cv-clickable"
                style={{ gridTemplateColumns: "minmax(0,2fr) 90px 90px 100px 90px" }}
                onClick={() => setSelected(w)}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                  <ActorChip actor={w.actor_id} />
                  {w.is_system && <span className="cv-op-chip system">system</span>}
                </div>
                <div>
                  <span className={`cv-op-chip type-${w.actor_type}`}>{w.actor_type}</span>
                </div>
                <div className="mono" style={{ fontSize: 11.5, color: "var(--text-3)" }}>
                  {w.actor_type === "operator"
                    ? w.online
                      ? "online"
                      : "offline"
                    : "—"}
                </div>
                <div className="mono" style={{ fontSize: 12 }}>
                  {count > 0 ? (
                    <span style={{ color: "var(--accent-text)" }}>{count}</span>
                  ) : (
                    <span style={{ color: "var(--text-4)" }}>0</span>
                  )}
                </div>
                <div style={{ textAlign: "right" }}>
                  <button
                    className="cv-btn"
                    style={{ fontSize: 11, padding: "3px 9px" }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowAdd(w.actor_id);
                    }}
                  >
                    + Grant
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selected && (
        <MemberDrawer
          actor={selected}
          allGrants={grants}
          onClose={() => setSelected(null)}
          onAddGrant={() => {
            setShowAdd(selected.actor_id);
          }}
          onChange={loadGrants}
        />
      )}

      {showAdd && (
        <AddGrantModal
          initialActorId={showAdd}
          onClose={() => setShowAdd(null)}
          onCreated={() => {
            setShowAdd(null);
            loadGrants();
          }}
        />
      )}
    </div>
  );
}

function MemberDrawer({
  actor,
  allGrants,
  onClose,
  onAddGrant,
  onChange,
}: {
  actor: Worker;
  allGrants: Grant[];
  onClose: () => void;
  onAddGrant: () => void;
  onChange: () => void;
}) {
  const { org } = useDashboard();
  const [effective, setEffective] = useState<EffectiveAccess | null>(null);
  const [effLoading, setEffLoading] = useState(true);
  const [revoking, setRevoking] = useState<number | null>(null);

  const myGrants = allGrants.filter(
    (g) =>
      g.actor_id === actor.actor_id ||
      (g.agent_class != null && g.agent_class === actor.agent_class),
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setEffLoading(true);
    permsApi
      .effective(org.id, actor.actor_id, "read")
      .then((r) => setEffective(r))
      .catch(() => setEffective(null))
      .finally(() => setEffLoading(false));
  }, [actor.actor_id, org.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function revoke(id: number) {
    if (!confirm("Revoke this grant?")) return;
    setRevoking(id);
    try {
      await permsApi.remove(id);
      onChange();
    } catch (e: unknown) {
      alert(e instanceof ApiError ? `${e.code} (${e.status})` : String(e));
    } finally {
      setRevoking(null);
    }
  }

  return (
    <div className="cv-modal-backdrop" onClick={onClose}>
      <div className="cv-modal" style={{ width: 600 }} onClick={(e) => e.stopPropagation()}>
        <div className="cv-modal-head">
          <h2 className="cv-modal-title" style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {actor.name}
            {actor.is_system && <span className="cv-op-chip system">system</span>}
          </h2>
          <button className="cv-detail-close" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="cv-modal-section">
          <div className="cv-meta-grid">
            <div>actor_id</div>
            <div className="mono" style={{ fontSize: 11.5, wordBreak: "break-all" }}>
              {actor.actor_id}
            </div>
            <div>type</div>
            <div>
              <span className={`cv-op-chip type-${actor.actor_type}`}>{actor.actor_type}</span>
            </div>
            {actor.agent_class && (
              <>
                <div>class</div>
                <div className="mono">{actor.agent_class}</div>
              </>
            )}
            {actor.watch_pattern && (
              <>
                <div>watch</div>
                <div className="mono" style={{ fontSize: 11.5 }}>
                  {actor.watch_pattern}
                </div>
              </>
            )}
            {actor.description && (
              <>
                <div>info</div>
                <div style={{ fontSize: 12 }}>{actor.description}</div>
              </>
            )}
          </div>
        </div>

        <div className="cv-modal-section">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <div className="cv-dest-field-label" style={{ marginBottom: 0 }}>
              Grants in {org.name}
              {myGrants.length > 0 && (
                <span style={{ marginLeft: 6, color: "var(--text-3)" }}>· {myGrants.length}</span>
              )}
            </div>
            <button className="cv-btn cv-btn-primary" style={{ fontSize: 11, padding: "4px 10px" }} onClick={onAddGrant}>
              + Add grant
            </button>
          </div>
          {myGrants.length === 0 ? (
            <div
              style={{
                padding: "16px 18px",
                fontSize: 12.5,
                color: "var(--text-3)",
                background: "var(--bg-1)",
                border: "1px solid var(--border-soft)",
                borderRadius: 4,
              }}
            >
              No grants in this workspace. This actor cannot read or write any artifacts here.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {myGrants.map((g) => (
                <div key={g.id} className="cv-member-grant">
                  <div className="mono" style={{ fontSize: 12, wordBreak: "break-all" }}>
                    {g.artifact_pattern}
                  </div>
                  <div style={{ display: "flex", gap: 4 }}>
                    {g.operations.map((op) => (
                      <span key={op} className={`cv-op-chip op-${op}`}>
                        {op}
                      </span>
                    ))}
                  </div>
                  <button
                    className="cv-btn"
                    style={{ fontSize: 11, padding: "3px 9px" }}
                    onClick={() => revoke(g.id)}
                    disabled={revoking === g.id || !!actor.is_system}
                    title={
                      actor.is_system
                        ? "System actor — grant is managed automatically."
                        : ""
                    }
                  >
                    {revoking === g.id ? "…" : "Revoke"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="cv-modal-section">
          <div className="cv-dest-field-label">Effective read access</div>
          {effLoading ? (
            <div className="cv-loading" style={{ padding: 12 }}>computing…</div>
          ) : effective ? (
            <div>
              <div style={{ fontSize: 12.5, color: "var(--text-2)", marginBottom: 6 }}>
                Can read{" "}
                <strong style={{ color: "var(--accent-text)" }}>{effective.matched}</strong>{" "}
                of {effective.total_artifacts} artifacts in this workspace.
              </div>
              {effective.sample.length > 0 && (
                <div
                  style={{
                    fontSize: 11.5,
                    fontFamily: "var(--font-mono)",
                    color: "var(--text-3)",
                    background: "var(--bg-1)",
                    border: "1px solid var(--border-soft)",
                    borderRadius: 4,
                    padding: "8px 10px",
                    maxHeight: 160,
                    overflow: "auto",
                  }}
                >
                  {effective.sample.slice(0, 12).map((s) => (
                    <div key={s.uri} style={{ wordBreak: "break-all" }}>
                      {s.uri}
                    </div>
                  ))}
                  {effective.sample.length > 12 && (
                    <div style={{ marginTop: 4, color: "var(--text-4)" }}>
                      …and {effective.matched - 12} more
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="cv-error" style={{ margin: 0, fontSize: 12 }}>
              Could not compute effective access.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
