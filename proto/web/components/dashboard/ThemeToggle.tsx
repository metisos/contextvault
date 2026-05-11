"use client";

import { useTheme } from "@/lib/theme";

// Two-state sun/moon toggle. Flips data-theme on <html>, which the dashboard
// + auth-page CSS pick up via var(--bg-0) etc. The landing page uses hex
// literals so it stays in its editorial light mode regardless.
export function ThemeToggle() {
  const { mode, set } = useTheme();
  const next = mode === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      onClick={() => set("mode", next)}
      title={`Switch to ${next} mode`}
      aria-label={`Switch to ${next} mode`}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: 30,
        height: 30,
        borderRadius: 6,
        border: "1px solid var(--border)",
        background: "var(--bg-2)",
        color: "var(--text-2)",
        cursor: "pointer",
        transition: "border-color 120ms, color 120ms",
        padding: 0,
      }}
    >
      {mode === "dark" ? <SunIcon /> : <MoonIcon />}
    </button>
  );
}

function SunIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="3.2" stroke="currentColor" strokeWidth="1.3" />
      <g stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
        <line x1="8" y1="1.5" x2="8" y2="3" />
        <line x1="8" y1="13" x2="8" y2="14.5" />
        <line x1="1.5" y1="8" x2="3" y2="8" />
        <line x1="13" y1="8" x2="14.5" y2="8" />
        <line x1="3.3" y1="3.3" x2="4.4" y2="4.4" />
        <line x1="11.6" y1="11.6" x2="12.7" y2="12.7" />
        <line x1="3.3" y1="12.7" x2="4.4" y2="11.6" />
        <line x1="11.6" y1="4.4" x2="12.7" y2="3.3" />
      </g>
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M13.5 9.6a5.5 5.5 0 1 1 -7.1 -7.1 0.5 0.5 0 0 1 0.6 0.7 4.5 4.5 0 0 0 5.8 5.8 0.5 0.5 0 0 1 0.7 0.6Z"
        fill="currentColor"
      />
    </svg>
  );
}
