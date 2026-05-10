"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { chat as chatApi, ApiError, type ChatMessage } from "@/lib/api";
import { useDashboard } from "@/contexts/DashboardContext";

interface ChatState {
  messages: ChatMessage[];
  open: boolean;
  sending: boolean;
  loading: boolean;
  error: string | null;
  send: (text: string) => Promise<void>;
  clear: () => Promise<void>;
  setOpen: (next: boolean) => void;
  toggle: () => void;
  lastUsage: { input?: number; output?: number; cache_read?: number } | null;
}

const Ctx = createContext<ChatState | undefined>(undefined);

export function useChat(): ChatState {
  const c = useContext(Ctx);
  if (!c) throw new Error("useChat must be used inside <ChatProvider>");
  return c;
}

const OPEN_KEY_PREFIX = "cv-chat-open-";

export function ChatProvider({
  orgId,
  isDemo,
  children,
}: {
  orgId: string;
  isDemo: boolean;
  children: React.ReactNode;
}) {
  const { refresh: refreshDashboard } = useDashboard();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [open, setOpenState] = useState(false);
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUsage, setLastUsage] = useState<{
    input?: number;
    output?: number;
    cache_read?: number;
  } | null>(null);
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelledRef = useRef(false);

  // Hydrate open/closed from localStorage (per-org)
  useEffect(() => {
    try {
      const stored = localStorage.getItem(OPEN_KEY_PREFIX + orgId);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (stored === "1") setOpenState(true);
      else if (stored === "0") setOpenState(false);
    } catch {
      /* private mode */
    }
  }, [orgId]);

  // Load history on org change
  useEffect(() => {
    cancelledRef.current = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    chatApi.history
      .get(orgId)
      .then((r) => {
        if (!cancelledRef.current) {
          setMessages(r.messages);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (!cancelledRef.current) {
          setError(e instanceof ApiError ? `${e.code} (${e.status})` : String(e));
        }
      })
      .finally(() => {
        if (!cancelledRef.current) setLoading(false);
      });
    return () => {
      cancelledRef.current = true;
    };
  }, [orgId]);

  const persist = useCallback(
    (next: ChatMessage[]) => {
      if (persistTimer.current) clearTimeout(persistTimer.current);
      persistTimer.current = setTimeout(() => {
        chatApi.history.put(orgId, next).catch(() => undefined);
      }, 600);
    },
    [orgId],
  );

  const setOpen = useCallback(
    (next: boolean) => {
      setOpenState(next);
      try {
        localStorage.setItem(OPEN_KEY_PREFIX + orgId, next ? "1" : "0");
      } catch {
        /* ignore */
      }
    },
    [orgId],
  );

  const send = useCallback(
    async (text: string) => {
      if (!text.trim() || sending || isDemo) return;
      const userMsg: ChatMessage = {
        role: "user",
        content: text,
        ts: new Date().toISOString(),
      };
      const next = [...messages, userMsg];
      setMessages(next);
      setSending(true);
      setError(null);

      try {
        const wireMessages = next.map((m) => ({ role: m.role, content: m.content }));
        const reply = await chatApi.send(orgId, wireMessages);
        const assistantMsg: ChatMessage = {
          role: "assistant",
          content: reply.reply,
          ts: new Date().toISOString(),
          writes: reply.writes && reply.writes.length > 0 ? reply.writes : undefined,
        };
        const final = [...next, assistantMsg];
        setMessages(final);
        if (reply.usage) {
          setLastUsage({
            input: reply.usage.input_tokens,
            output: reply.usage.output_tokens,
            cache_read: reply.usage.cache_read_input_tokens,
          });
        }
        // If MetisOS performed any successful writes, force-refresh the
        // dashboard's artifact + edge cache. SSE already does this in the
        // happy path, but the reply telling us is a cheap belt-and-suspenders
        // — it covers SSE-disconnected windows (daemon restart, network blip)
        // so writes are never silently invisible.
        if (reply.writes?.some((w) => w.ok)) {
          refreshDashboard();
        }
        persist(final);
      } catch (e: unknown) {
        const msg = e instanceof ApiError ? `${e.code} (${e.status})` : String(e);
        setError(msg);
        const errored: ChatMessage = {
          role: "assistant",
          content: "",
          ts: new Date().toISOString(),
          error: msg,
        };
        const final = [...next, errored];
        setMessages(final);
        persist(final);
      } finally {
        setSending(false);
      }
    },
    [orgId, messages, sending, isDemo, persist, refreshDashboard],
  );

  const clear = useCallback(async () => {
    setMessages([]);
    try {
      await chatApi.history.clear(orgId);
    } catch {
      /* ignore */
    }
  }, [orgId]);

  const value = useMemo<ChatState>(
    () => ({
      messages,
      open,
      sending,
      loading,
      error,
      send,
      clear,
      setOpen,
      toggle: () => setOpen(!open),
      lastUsage,
    }),
    [messages, open, sending, loading, error, send, clear, setOpen, lastUsage],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
