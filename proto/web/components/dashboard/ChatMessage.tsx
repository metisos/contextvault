"use client";

import { useDashboard } from "@/contexts/DashboardContext";
import type { ChatMessage as ChatMessageT } from "@/lib/api";
import { MarkdownMessage } from "./MarkdownMessage";

export function ChatMessage({ msg }: { msg: ChatMessageT }) {
  const { artifacts, setSelectedUri, setViewerUri } = useDashboard();
  const isUser = msg.role === "user";
  const isError = !!msg.error;
  const knownUris = new Set(artifacts.map((a) => a.uri));

  return (
    <div className={`cv-chat-msg ${isUser ? "user" : "assistant"} ${isError ? "error" : ""}`}>
      <div className="cv-chat-msg-role">{isUser ? "you" : "metisos"}</div>
      <div className="cv-chat-msg-body">
        {isError && (
          <div style={{ color: "#b91c1c", fontSize: 12.5, fontFamily: "var(--font-mono)" }}>
            failed: {msg.error}
          </div>
        )}
        {!isError && isUser && <span>{msg.content}</span>}
        {!isError && !isUser && <MarkdownMessage text={msg.content} />}
        {msg.writes && msg.writes.length > 0 && (
          <div className="cv-chat-writes">
            {msg.writes.map((w, i) => (
              <div key={i} className={`cv-chat-write ${w.ok ? "ok" : "fail"}`}>
                <span className="mono" style={{ fontSize: 10, textTransform: "uppercase" }}>
                  {w.tool}
                </span>
                {w.ok ? (
                  w.uri ? (
                    <button
                      className="cv-chat-cite"
                      onClick={() => {
                        if (!knownUris.has(w.uri!)) return;
                        setSelectedUri(w.uri!);
                        setViewerUri(w.uri!);
                      }}
                      disabled={!knownUris.has(w.uri!)}
                    >
                      {w.uri.split("/").slice(-2).join("/")}
                    </button>
                  ) : (
                    <span style={{ fontSize: 11 }}>edge added</span>
                  )
                ) : (
                  <span style={{ fontSize: 11, color: "#b91c1c" }}>
                    {String(w.detail || "failed")}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
