"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useDashboard } from "@/contexts/DashboardContext";
import { useAuth } from "@/contexts/AuthContext";
import { ApiError, members as membersApi } from "@/lib/api";
import type { Member, Worker } from "@/lib/types";

type Filter = "all" | "human" | "agent" | "operator";

// Merge Firestore members (the canonical roster) with daemon workers (live
// status, actor metadata). The result is one row per distinct actor_id.
// Humans appear even if they haven't done anything yet ("ghost members");
// system actors (metisos) appear via the daemon path even without a
// Firestore member doc.
interface TeamMember {
  id: string;
  display_name: string;
  email?: string;
  member_type: "human" | "agent" | "operator";
  role?: "owner" | "member";
  description?: string;
  agent_class?: string;
  watch_pattern?: string;
  is_system: boolean;
  is_self: boolean;
  online: boolean | null;
  last_seen_at?: string;
  joined_at?: string;
}

export default function TeamMembersPage() {
  const { workers, org } = useDashboard();
  const { user } = useAuth();
  const [members, setMembers] = useState<Member[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");

  const reload = useCallback(async () => {
    try {
      const r = await membersApi.list(org.id);
      setMembers(r.members);
      setError(null);
    } catch (e: unknown) {
      setError(e instanceof ApiError ? `${e.code} (${e.status})` : String(e));
    } finally {
      setLoadingMembers(false);
    }
  }, [org.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    reload();
  }, [reload]);

  const merged = useMemo(
    () => mergeMembersAndWorkers(members, workers, user?.uid),
    [members, workers, user?.uid],
  );

  const filtered = useMemo(() => {
    if (filter === "all") return merged;
    return merged.filter((m) => m.member_type === filter);
  }, [merged, filter]);

  const counts = useMemo(() => {
    const out = { all: merged.length, human: 0, agent: 0, operator: 0 };
    for (const m of merged) out[m.member_type]++;
    return out;
  }, [merged]);

  return (
    <main className="cv-main">
      <div className="cv-view-header">
        <div>
          <h1 className="cv-view-title">Team Members</h1>
          <div className="cv-view-desc">
            Humans, agents, and operators with access to this workspace. Invite humans by email
            from the Admin tab; register agents via the CLI.
          </div>
        </div>
        <div className="cv-view-actions">
          {(["all", "human", "agent", "operator"] as const).map((f) => (
            <button
              key={f}
              className={`cv-btn ${filter === f ? "cv-btn-primary" : ""}`}
              onClick={() => setFilter(f)}
              style={{ fontSize: 11, padding: "4px 10px" }}
            >
              {f}
              <span style={{ marginLeft: 6, opacity: 0.7 }}>
                {f === "all" ? counts.all : counts[f]}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="cv-view-body" style={{ overflow: "auto", display: "block" }}>
        <div style={{ padding: "20px var(--view-pad) 32px" }}>
          {error && <div className="cv-error">{error}</div>}
          {loadingMembers && members.length === 0 ? (
            <div className="cv-loading">Loading members…</div>
          ) : filtered.length === 0 ? (
            <div style={{ padding: 40, textAlign: "center", color: "var(--text-3)", fontSize: 13 }}>
              No {filter === "all" ? "team members" : filter + "s"} yet.
            </div>
          ) : (
            <div className="cv-card-grid" style={{ padding: 0 }}>
              {filtered.map((m) => (
                <MemberCard key={m.id} m={m} />
              ))}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

function mergeMembersAndWorkers(
  members: Member[],
  workers: Worker[],
  selfUid: string | undefined,
): TeamMember[] {
  const byId = new Map<string, TeamMember>();

  // First pass: Firestore members are the canonical roster.
  for (const m of members) {
    byId.set(m.memberId, {
      id: m.memberId,
      display_name: m.email || m.display_name || m.memberId,
      email: m.email,
      member_type: m.member_type,
      role: m.role,
      is_system: false,
      is_self: m.memberId === selfUid,
      online: null,
      joined_at: m.added_at,
    });
  }

  // Second pass: augment with daemon worker data (or insert as-is for system
  // actors that don't have a member doc, e.g. metisos).
  for (const w of workers) {
    const existing = byId.get(w.actor_id);
    if (existing) {
      existing.description = w.description ?? existing.description;
      existing.agent_class = w.agent_class ?? existing.agent_class;
      existing.watch_pattern = w.watch_pattern ?? existing.watch_pattern;
      existing.online = w.online ?? null;
      existing.last_seen_at = w.last_seen_at ?? existing.last_seen_at;
      if (w.is_system) existing.is_system = true;
    } else {
      byId.set(w.actor_id, {
        id: w.actor_id,
        display_name: w.name,
        member_type: (w.actor_type ?? "agent") as "human" | "agent" | "operator",
        is_system: !!w.is_system,
        is_self: w.actor_id === selfUid,
        online: w.online ?? null,
        last_seen_at: w.last_seen_at ?? undefined,
        description: w.description ?? undefined,
        agent_class: w.agent_class ?? undefined,
        watch_pattern: w.watch_pattern ?? undefined,
        joined_at: w.created_at,
      });
    }
  }

  // Order: humans first, then operators (online first), then agents, then by name.
  return [...byId.values()].sort((a, b) => {
    const order = { human: 0, operator: 1, agent: 2 } as const;
    const c = order[a.member_type] - order[b.member_type];
    if (c !== 0) return c;
    if (a.member_type === "operator") {
      if (!!a.online !== !!b.online) return a.online ? -1 : 1;
    }
    return a.display_name.localeCompare(b.display_name);
  });
}

function MemberCard({ m }: { m: TeamMember }) {
  const typeColor =
    m.member_type === "human"
      ? "var(--text-2)"
      : m.member_type === "agent"
      ? "#22c55e"
      : "var(--accent-text)";

  return (
    <div className="cv-worker-card">
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          marginBottom: 14,
          gap: 12,
        }}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
            {m.member_type !== "human" ? (
              <svg width={11} height={11} viewBox="0 0 10 10" style={{ flexShrink: 0 }}>
                <polygon
                  points="5,0.5 9.5,3 9.5,7 5,9.5 0.5,7 0.5,3"
                  fill="#22c55e"
                  fillOpacity="0.18"
                  stroke="#22c55e"
                  strokeWidth="1"
                />
              </svg>
            ) : (
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  background: "var(--text-4)",
                  flexShrink: 0,
                }}
              />
            )}
            <span
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: 13,
                color: "var(--text-1)",
                fontWeight: 500,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
              title={m.id}
            >
              {m.display_name}
            </span>
            {m.is_self && (
              <span className="cv-members-self" style={{ marginLeft: "auto" }}>
                you
              </span>
            )}
          </div>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--text-4)" }}>
            {m.id}
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-end" }}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "3px 8px",
              fontSize: 10,
              fontFamily: "var(--font-mono)",
              border: `1px solid ${typeColor}55`,
              color: typeColor,
              borderRadius: 999,
              letterSpacing: 0.6,
            }}
          >
            {m.member_type.toUpperCase()}
          </span>
          {m.is_system && (
            <span
              className="cv-op-chip system"
              style={{ alignSelf: "flex-end", fontSize: 9.5 }}
            >
              system
            </span>
          )}
        </div>
      </div>

      <div style={{ display: "grid", gap: 10, fontSize: 12 }}>
        {m.role && (
          <Row label="role">
            <span
              className={`cv-members-pill cv-members-pill-${m.role}`}
              style={{ padding: "2px 7px" }}
            >
              {m.role}
            </span>
          </Row>
        )}
        {m.description && <Row label="info">{m.description}</Row>}
        {m.watch_pattern && (
          <Row label="watch">
            <span style={{ fontFamily: "var(--font-mono)", color: "var(--accent-text)" }}>
              {m.watch_pattern}
            </span>
          </Row>
        )}
        {m.agent_class && (
          <Row label="class">
            <span style={{ fontFamily: "var(--font-mono)" }}>{m.agent_class}</span>
          </Row>
        )}
        {m.member_type === "operator" && (
          <Row label="status">
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "2px 8px",
                fontSize: 11,
                fontFamily: "var(--font-mono)",
                border: `1px solid ${m.online ? "var(--accent-line)" : "var(--border)"}`,
                background: m.online ? "var(--accent-soft)" : "transparent",
                color: m.online ? "var(--accent-text)" : "var(--text-3)",
                borderRadius: 999,
              }}
            >
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: "50%",
                  background: m.online ? "var(--accent)" : "var(--text-4)",
                  boxShadow: m.online ? "0 0 6px var(--accent)" : "none",
                }}
              />
              {m.online ? "online" : "offline"}
            </span>
            {m.last_seen_at && (
              <span
                style={{
                  marginLeft: 10,
                  fontFamily: "var(--font-mono)",
                  fontSize: 10.5,
                  color: "var(--text-4)",
                }}
              >
                last seen {shortAgo(m.last_seen_at)}
              </span>
            )}
          </Row>
        )}
        {m.joined_at && (
          <Row label={m.member_type === "human" ? "joined" : "added"}>
            <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-3)", fontSize: 11 }}>
              {new Date(m.joined_at).toISOString().slice(0, 10)}
            </span>
          </Row>
        )}
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "70px 1fr", alignItems: "baseline", gap: 8 }}>
      <span
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: 10.5,
          color: "var(--text-4)",
          textTransform: "uppercase",
          letterSpacing: 0.6,
        }}
      >
        {label}
      </span>
      <div style={{ fontSize: 12, color: "var(--text-2)" }}>{children}</div>
    </div>
  );
}

function shortAgo(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const ago = Date.now() - d.getTime();
  if (ago < 60_000) return "just now";
  if (ago < 3600_000) return `${Math.floor(ago / 60_000)}m ago`;
  if (ago < 86400_000) return `${Math.floor(ago / 3600_000)}h ago`;
  return d.toISOString().slice(0, 10);
}
