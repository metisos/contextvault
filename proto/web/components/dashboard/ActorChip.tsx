"use client";

import { useDashboard } from "@/contexts/DashboardContext";

export function ActorChip({ actor, size = "sm" }: { actor: string; size?: "sm" | "md" }) {
  const { workers } = useDashboard();
  const w = workers.find((x) => x.actor_id === actor);
  const isAgent = w?.actor_type === "agent" || w?.actor_type === "operator";
  const dot = size === "sm" ? 7 : 9;
  const label = w?.name || actor;

  if (isAgent) {
    return (
      <span style={{ display: "inline-flex", alignItems: "center", gap: 7, minWidth: 0 }}>
        <svg width={dot + 1} height={dot + 1} viewBox="0 0 10 10" style={{ flexShrink: 0 }}>
          <polygon
            points="5,0.5 9.5,3 9.5,7 5,9.5 0.5,7 0.5,3"
            fill="#22c55e"
            fillOpacity="0.18"
            stroke="#22c55e"
            strokeWidth="1"
          />
        </svg>
        <span
          style={{
            color: "var(--accent-text)",
            fontFamily: "var(--font-mono)",
            fontSize: 12,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
          title={actor}
        >
          {label}
        </span>
      </span>
    );
  }
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 7, minWidth: 0 }}>
      <span
        style={{
          width: dot,
          height: dot,
          borderRadius: "50%",
          background: "var(--text-4)",
          flexShrink: 0,
        }}
      />
      <span
        style={{
          color: "var(--text-1)",
          fontSize: 12.5,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
        title={actor}
      >
        {label}
      </span>
    </span>
  );
}
