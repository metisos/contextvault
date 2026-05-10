"use client";

import { useChat } from "@/contexts/ChatContext";

export function ChatToggle() {
  const { open, toggle, messages, sending } = useChat();
  const dot = messages.length > 0 || sending;
  return (
    <button
      className="cv-btn cv-btn-ghost"
      onClick={toggle}
      title={open ? "Close MetisOS chat" : "Open MetisOS chat"}
      aria-pressed={open}
      style={{
        position: "relative",
        padding: "5px 10px",
        background: open ? "var(--accent-soft)" : undefined,
        color: open ? "var(--accent-text)" : undefined,
        borderColor: open ? "var(--accent-line)" : undefined,
      }}
    >
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
        <path
          d="M2 4C2 3 3 2 4 2H12C13 2 14 3 14 4V10C14 11 13 12 12 12H6L3 14.5V12C2.4 11.7 2 11 2 10V4Z"
          stroke="currentColor"
          strokeWidth="1.2"
          fill="none"
          strokeLinejoin="round"
        />
      </svg>
      <span style={{ fontSize: 12 }}>MetisOS</span>
      {dot && !open && (
        <span
          style={{
            position: "absolute",
            top: 4,
            right: 6,
            width: 5,
            height: 5,
            borderRadius: "50%",
            background: "var(--accent)",
            boxShadow: "0 0 4px var(--accent)",
          }}
        />
      )}
    </button>
  );
}
