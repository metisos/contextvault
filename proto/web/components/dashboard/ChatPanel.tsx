"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@/contexts/ChatContext";
import { useDashboard } from "@/contexts/DashboardContext";
import { artifacts as artifactsApi, ApiError } from "@/lib/api";
import type { Artifact, Org } from "@/lib/types";
import { ChatMessage } from "./ChatMessage";

/** Derive 2-3 starter prompts from the workspace's actual content so the
 * chips read as "things you might ask about THIS vault" rather than the
 * generic demo-flavored prompts (compliance/engineering/postmortems) that
 * meant nothing in a personal or new-org workspace. */
function buildSuggestions(org: Org, artifacts: Artifact[]): string[] {
  const isPersonal = org.workspace_type === "personal";
  const spaceLabel = isPersonal ? "space" : "department";
  const wsName = org.name;

  // ── No artifacts: nudge the user toward first-use prompts ─────────────
  if (artifacts.length === 0) {
    return isPersonal
      ? [
          "Help me think about how to organize my notes",
          "What can I do with my personal vault?",
          "Suggest a starter set of folders for journaling",
        ]
      : [
          `What can ${wsName} do for my team?`,
          "How do I add artifacts to this workspace?",
          "Walk me through Context Vault's primitives",
        ];
  }

  // ── Count artifacts per top-level segment (dept / space) ──────────────
  const deptCounts: Record<string, number> = {};
  for (const a of artifacts) {
    const m = a.uri.match(/^ctx:\/\/[^/]+\/([^/]+)/);
    if (m) deptCounts[m[1]] = (deptCounts[m[1]] || 0) + 1;
  }
  const sortedDepts = Object.entries(deptCounts).sort((a, b) => b[1] - a[1]);
  const topDept = sortedDepts[0]?.[0];

  // ── Pick the most recent artifact for a "tell me about X" prompt ──────
  const mostRecent = [...artifacts].sort((a, b) =>
    (b.created_at || "").localeCompare(a.created_at || ""),
  )[0];
  // Strip the file extension so "Sales-Forecast.md" reads as "Sales-Forecast".
  const recentLabel = mostRecent?.name.replace(/\.[^.]+$/, "");

  const out: string[] = [];
  if (topDept && sortedDepts.length === 1) {
    // Single dept — ask about it directly.
    out.push(`What's in my ${topDept} ${spaceLabel}?`);
  } else {
    out.push(`Summarize what's in ${wsName}`);
  }
  if (recentLabel) {
    out.push(`Tell me about "${recentLabel}"`);
  }
  if (sortedDepts.length > 1 && topDept) {
    out.push(`What's the biggest ${spaceLabel} here?`);
  } else if (isPersonal) {
    out.push("What did I capture this week?");
  } else {
    out.push("What's been updated recently?");
  }
  return out.slice(0, 3);
}

const ATTACHMENT_FOLDER = "chat-attachments";

interface PendingAttachment {
  id: string;
  file: File;
  status: "pending" | "uploading" | "done" | "error";
  uri?: string;
  error?: string;
}

function bytesToLabel(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function extOf(name: string): string {
  return name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || "bin";
}

function slugify(name: string): string {
  const stem =
    name
      .toLowerCase()
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "file";
  return `${stem}-${Date.now().toString(36)}`;
}

function guessContentType(ext: string): string {
  const map: Record<string, string> = {
    md: "text/markdown",
    txt: "text/plain",
    json: "application/json",
    csv: "text/csv",
    yaml: "application/yaml",
    yml: "application/yaml",
    pdf: "application/pdf",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    html: "text/html",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    vtt: "text/vtt",
  };
  return map[ext] || "application/octet-stream";
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  let binary = "";
  const bytes = new Uint8Array(buf);
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(binary);
}

export function ChatPanel() {
  const { open, messages, sending, send, clear, setOpen, lastUsage, error, loading } = useChat();
  const { org, artifacts, refresh } = useDashboard();
  // Suggestions adapt to what's actually in the workspace — see buildSuggestions
  // above. Memoized on artifacts so we don't recompute on every keystroke.
  const suggestions = useMemo(
    () => buildSuggestions(org, artifacts),
    [org, artifacts],
  );
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragCount = useRef(0);
  const isDemo = !!org.isDemo;

  // Auto-scroll on new messages
  useEffect(() => {
    if (!open) return;
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, sending, open]);

  if (!open) return null;

  function addFiles(fileList: FileList | File[]) {
    const arr = Array.from(fileList);
    const now = Date.now();
    const newOnes: PendingAttachment[] = arr.map((f, i) => ({
      id: `att-${now}-${i}`,
      file: f,
      status: "pending",
    }));
    setAttachments((prev) => [...prev, ...newOnes]);
  }

  function removeAttachment(id: string) {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  }

  async function uploadAll(): Promise<PendingAttachment[]> {
    setUploading(true);
    const pending = attachments.filter((a) => a.status === "pending" || a.status === "error");
    const results = await Promise.all(
      pending.map(async (a) => {
        const file = a.file;
        const slug = slugify(file.name);
        const uri = `ctx://${org.id}/${ATTACHMENT_FOLDER}/${slug}`;
        try {
          setAttachments((prev) =>
            prev.map((x) => (x.id === a.id ? { ...x, status: "uploading" as const } : x)),
          );
          const b64 = await fileToBase64(file);
          await artifactsApi.create(org.id, {
            uri,
            name: file.name,
            content_type: guessContentType(extOf(file.name)),
            content_b64: b64,
            summary: "Attached via chat",
          });
          const updated: PendingAttachment = { ...a, status: "done", uri };
          setAttachments((prev) => prev.map((x) => (x.id === a.id ? updated : x)));
          return updated;
        } catch (e: unknown) {
          const msg =
            e instanceof ApiError
              ? `${e.code} (${e.status})`
              : e instanceof Error
              ? e.message
              : String(e);
          const failed: PendingAttachment = { ...a, status: "error", error: msg };
          setAttachments((prev) => prev.map((x) => (x.id === a.id ? failed : x)));
          return failed;
        }
      }),
    );
    setUploading(false);
    return results;
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (sending || uploading) return;
    if (!input.trim() && attachments.length === 0) return;

    let attachmentRefs: string[] = [];
    if (attachments.length > 0) {
      const uploaded = await uploadAll();
      const successful = uploaded.filter((a) => a.status === "done" && a.uri);
      attachmentRefs = successful.map((a) => a.uri!);
      // Refresh dashboard so the new artifacts are visible to the agent's context.
      refresh();
      // If any failed, leave them as chips with error state so the user can retry.
      const stillFailing = uploaded.some((a) => a.status === "error");
      if (stillFailing) {
        // Don't send the chat — let the user fix or remove the failed attachments.
        return;
      }
    }

    const text = input.trim();
    const refsBlock = attachmentRefs.length
      ? attachmentRefs.map((u) => `[Attached: ${u}]`).join(" ") + (text ? "\n\n" : "")
      : "";
    const finalMessage = `${refsBlock}${text}`;

    setInput("");
    setAttachments([]);
    void send(finalMessage);
  }

  function applySuggestion(s: string) {
    setInput(s);
  }

  return (
    <aside
      className="cv-chat-panel"
      style={{
        width: 360,
        minWidth: 360,
        maxWidth: 360,
        flex: "0 0 360px",
        borderLeft: "1px solid var(--border)",
        background: "var(--bg-panel)",
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        overflow: "hidden",
        boxSizing: "border-box",
        position: "relative",
      }}
      onDragEnter={(e) => {
        e.preventDefault();
        if (isDemo) return;
        dragCount.current++;
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        dragCount.current = Math.max(0, dragCount.current - 1);
        if (dragCount.current === 0) setDragOver(false);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        dragCount.current = 0;
        setDragOver(false);
        if (isDemo) return;
        if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
      }}
    >
      <div
        className="cv-chat-head"
        style={{
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "8px 12px",
          borderBottom: "1px solid var(--border)",
          flexShrink: 0,
          width: "100%",
          boxSizing: "border-box",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: "1 1 auto" }}>
          <svg width="14" height="14" viewBox="0 0 10 10" style={{ flexShrink: 0 }}>
            <polygon
              points="5,0.5 9.5,3 9.5,7 5,9.5 0.5,7 0.5,3"
              fill="#22c55e"
              fillOpacity="0.18"
              stroke="#22c55e"
              strokeWidth="1"
            />
          </svg>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-1)" }}>MetisOS</div>
            <div style={{ fontSize: 11, color: "var(--text-3)" }}>
              grounded in {org.name}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "row", gap: 4, flexShrink: 0 }}>
          <button
            className="cv-btn cv-btn-ghost"
            style={{ fontSize: 11, padding: "3px 7px" }}
            onClick={clear}
            title="Clear conversation"
            disabled={messages.length === 0}
          >
            clear
          </button>
          <button
            className="cv-btn cv-btn-ghost"
            style={{ fontSize: 14, padding: "0 9px", lineHeight: 1 }}
            onClick={() => setOpen(false)}
            title="Close"
          >
            ×
          </button>
        </div>
      </div>

      <div
        className="cv-chat-thread"
        ref={threadRef}
      >
        {loading && (
          <div className="cv-chat-empty">
            <div className="mono" style={{ fontSize: 11, color: "var(--text-4)" }}>
              loading history…
            </div>
          </div>
        )}
        {!loading && messages.length === 0 && (
          <div className="cv-chat-empty">
            <div style={{ fontSize: 13, color: "var(--text-2)", marginBottom: 10 }}>
              Ask about anything in this workspace. MetisOS reads every artifact you can see.
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              {suggestions.map((s, i) => (
                <button
                  key={i}
                  className="cv-chat-suggest"
                  onClick={() => applySuggestion(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <ChatMessage key={i} msg={m} />
        ))}
        {(sending || uploading) && (
          <div className="cv-chat-msg assistant">
            <div className="cv-chat-msg-role">metisos</div>
            <div className="cv-chat-msg-body">
              <span className="cv-chat-typing">
                <span /> <span /> <span />
              </span>
            </div>
          </div>
        )}
        {error && !sending && (
          <div className="cv-error" style={{ margin: "8px 16px", fontSize: 12 }}>
            {error}
          </div>
        )}
      </div>

      {lastUsage && (
        <div className="cv-chat-meta">
          {lastUsage.input ?? 0}↑ · {lastUsage.output ?? 0}↓ tokens
          {lastUsage.cache_read ? ` · ${lastUsage.cache_read} cache read` : ""}
        </div>
      )}

      {attachments.length > 0 && (
        <div className="cv-chat-attachments">
          {attachments.map((a) => (
            <div key={a.id} className={`cv-chat-att ${a.status}`}>
              <span className="cv-chat-att-ext">{extOf(a.file.name)}</span>
              <span className="cv-chat-att-name" title={a.file.name}>
                {a.file.name}
              </span>
              <span className="cv-chat-att-size">{bytesToLabel(a.file.size)}</span>
              {a.status === "uploading" && (
                <span className="cv-chat-att-status">…</span>
              )}
              {a.status === "done" && <span className="cv-chat-att-status ok">✓</span>}
              {a.status === "error" && (
                <span className="cv-chat-att-status err" title={a.error}>!</span>
              )}
              <button
                type="button"
                className="cv-chat-att-x"
                onClick={() => removeAttachment(a.id)}
                title="Remove"
                disabled={uploading}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      <form
        className="cv-chat-input-row"
        onSubmit={onSubmit}
        style={{
          display: "flex",
          flexDirection: "row",
          alignItems: "stretch",
          gap: 6,
          padding: "8px 10px 10px",
          borderTop: "1px solid var(--border)",
          flexShrink: 0,
          width: "100%",
          boxSizing: "border-box",
        }}
      >
        <button
          type="button"
          className="cv-btn cv-btn-ghost"
          onClick={() => fileInputRef.current?.click()}
          disabled={isDemo || sending || uploading}
          title="Attach files"
          style={{
            flex: "0 0 auto",
            alignSelf: "stretch",
            padding: "0 9px",
          }}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
            <path
              d="M11.5 5L6.5 10C5.7 10.8 4.4 10.8 3.6 10C2.8 9.2 2.8 7.9 3.6 7.1L9 1.7C9.5 1.2 10.3 1.2 10.8 1.7C11.3 2.2 11.3 3 10.8 3.5L5.4 8.9C5.2 9.1 4.9 9.1 4.7 8.9C4.5 8.7 4.5 8.4 4.7 8.2L9.1 3.8"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          style={{ display: "none" }}
          onChange={(e) => {
            if (e.target.files?.length) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <textarea
          rows={2}
          placeholder={
            isDemo
              ? "Demo workspace — chat is read-only."
              : attachments.length > 0
              ? "Add a note about these files (optional)…"
              : "Ask MetisOS anything…"
          }
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              onSubmit(e as unknown as React.FormEvent);
            }
          }}
          disabled={isDemo || sending || uploading}
          style={{
            flex: "1 1 auto",
            minWidth: 0,
            width: "auto",
            appearance: "none",
            background: "var(--bg-2)",
            border: "1px solid var(--border)",
            borderRadius: 6,
            padding: "8px 10px",
            fontFamily: "var(--font-ui)",
            fontSize: 13,
            color: "var(--text-1)",
            outline: "none",
            resize: "none",
            display: "block",
            boxSizing: "border-box",
          }}
        />
        <button
          type="submit"
          className="cv-btn cv-btn-primary"
          disabled={
            isDemo ||
            sending ||
            uploading ||
            (!input.trim() && attachments.length === 0)
          }
          style={{
            flex: "0 0 auto",
            alignSelf: "stretch",
            whiteSpace: "nowrap",
            padding: "0 14px",
          }}
        >
          {sending || uploading ? "…" : "send"}
        </button>
      </form>

      {dragOver && !isDemo && (
        <div className="cv-chat-drop-overlay">
          <div style={{ textAlign: "center" }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--accent-text)" }}>
              Drop to attach
            </div>
            <div
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: 11,
                color: "var(--text-3)",
                marginTop: 4,
              }}
            >
              → ctx://{org.id}/{ATTACHMENT_FOLDER}/
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
