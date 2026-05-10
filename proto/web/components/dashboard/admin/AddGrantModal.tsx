"use client";

import { useEffect, useState } from "react";
import { useDashboard } from "@/contexts/DashboardContext";
import { permissions as permsApi, ApiError } from "@/lib/api";
import { PathPicker, type PathPickerValue } from "./PathPicker";

const OP_OPTIONS = [
  { id: "read", label: "Read", desc: "Can view the artifact and its content" },
  { id: "write", label: "Write", desc: "Can create and update artifacts under this pattern" },
  { id: "admin", label: "Admin", desc: "Implies all other operations" },
] as const;

export function AddGrantModal({
  onClose,
  onCreated,
  initialActorId,
}: {
  onClose: () => void;
  onCreated: () => void;
  initialActorId?: string;
}) {
  const { org, workers } = useDashboard();
  const [actorMode, setActorMode] = useState<"actor" | "class">("actor");
  const [actorId, setActorId] = useState(initialActorId || "");
  const [agentClass, setAgentClass] = useState("");
  const [path, setPath] = useState<PathPickerValue>({
    scope: "workspace",
    pattern: `ctx://${org.id}/**`,
  });
  const [ops, setOps] = useState<Set<string>>(() => new Set(["read"]));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Sort actors so humans appear first, then agents/operators
  const orderedWorkers = [...workers].sort((a, b) => {
    const order = { human: 0, operator: 1, agent: 2 } as const;
    return order[a.actor_type] - order[b.actor_type] || a.name.localeCompare(b.name);
  });

  const canSubmit =
    !submitting &&
    !!path.pattern &&
    ops.size > 0 &&
    ((actorMode === "actor" && !!actorId) || (actorMode === "class" && agentClass.trim()));

  async function submit() {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      await permsApi.create(org.id, {
        actor_id: actorMode === "actor" ? actorId : null,
        agent_class: actorMode === "class" ? agentClass.trim() : null,
        artifact_pattern: path.pattern,
        operations: Array.from(ops),
      });
      onCreated();
    } catch (e: unknown) {
      setError(
        e instanceof ApiError
          ? `${e.code} (${e.status})`
          : e instanceof Error
          ? e.message
          : String(e),
      );
      setSubmitting(false);
    }
  }

  function toggleOp(op: string) {
    setOps((prev) => {
      const next = new Set(prev);
      if (next.has(op)) next.delete(op);
      else next.add(op);
      return next;
    });
  }

  return (
    <div className="cv-modal-backdrop" onClick={onClose}>
      <div className="cv-modal" style={{ width: 580 }} onClick={(e) => e.stopPropagation()}>
        <div className="cv-modal-head">
          <h2 className="cv-modal-title">Add grant</h2>
          <button className="cv-detail-close" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="cv-modal-section">
          <div className="cv-dest-field-label">Who gets the grant</div>
          <div className="cv-view-toggle" style={{ marginBottom: 10 }}>
            <button
              className={`cv-view-toggle-btn ${actorMode === "actor" ? "active" : ""}`}
              onClick={() => setActorMode("actor")}
            >
              A specific actor
            </button>
            <button
              className={`cv-view-toggle-btn ${actorMode === "class" ? "active" : ""}`}
              onClick={() => setActorMode("class")}
            >
              An agent class
            </button>
          </div>
          {actorMode === "actor" ? (
            <select
              className="cv-input"
              value={actorId}
              onChange={(e) => setActorId(e.target.value)}
            >
              <option value="">Choose an actor…</option>
              {orderedWorkers.map((w) => (
                <option key={w.actor_id} value={w.actor_id}>
                  {w.name} ({w.actor_type}) — {w.actor_id.slice(0, 32)}
                  {w.actor_id.length > 32 ? "…" : ""}
                </option>
              ))}
            </select>
          ) : (
            <input
              className="cv-input"
              value={agentClass}
              onChange={(e) => setAgentClass(e.target.value)}
              placeholder="e.g. compliance-scanner, summarizer"
            />
          )}
          <div style={{ marginTop: 6, fontSize: 11.5, color: "var(--text-3)" }}>
            {actorMode === "actor"
              ? "The grant is keyed to this exact actor_id."
              : "Any actor with this agent_class (set on the actor row) gets this grant."}
          </div>
        </div>

        <div className="cv-modal-section">
          <PathPicker value={path} onChange={setPath} />
        </div>

        <div className="cv-modal-section">
          <div className="cv-dest-field-label">Operations</div>
          <div style={{ display: "grid", gap: 8 }}>
            {OP_OPTIONS.map((opt) => (
              <label key={opt.id} className="cv-op-check">
                <input
                  type="checkbox"
                  checked={ops.has(opt.id)}
                  onChange={() => toggleOp(opt.id)}
                />
                <div>
                  <div style={{ fontSize: 13, fontWeight: 500 }}>{opt.label}</div>
                  <div style={{ fontSize: 11.5, color: "var(--text-3)" }}>{opt.desc}</div>
                </div>
              </label>
            ))}
          </div>
        </div>

        {error && <div className="cv-error" style={{ margin: "12px 0 0" }}>{error}</div>}

        <div className="cv-modal-actions">
          <button type="button" className="cv-btn" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button
            type="button"
            className="cv-btn cv-btn-primary"
            onClick={submit}
            disabled={!canSubmit}
          >
            {submitting ? "Adding…" : "Add grant"}
          </button>
        </div>
      </div>
    </div>
  );
}
