"use client";

// Browser-side SSE wrapper. EventSource can't set Authorization headers,
// so the Next.js /api/cv/sse route accepts the token in the querystring
// and verifies it server-side before opening the upstream daemon stream.

import { auth } from "@/lib/firebase";
import type { ChangeEvent } from "@/lib/types";

export interface SSEHandle {
  close(): void;
}

export interface SSEOptions {
  orgId: string;
  pattern?: string;
  onEvent: (e: ChangeEvent) => void;
  onError?: (e: unknown) => void;
}

export function subscribe(opts: SSEOptions): SSEHandle {
  let closed = false;
  let es: EventSource | null = null;
  let retryDelay = 1000;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const open = async () => {
    if (closed) return;
    if (!auth?.currentUser) {
      retryTimer = setTimeout(open, 500);
      return;
    }
    try {
      const token = await auth.currentUser.getIdToken();
      const qs = new URLSearchParams({ token, org_id: opts.orgId });
      if (opts.pattern) qs.set("pattern", opts.pattern);
      const url = `/api/cv/sse?${qs.toString()}`;
      es = new EventSource(url);
      es.onopen = () => {
        retryDelay = 1000;
      };
      es.onmessage = (msg) => {
        try {
          const data = JSON.parse(msg.data) as ChangeEvent;
          opts.onEvent(data);
        } catch {
          /* heartbeat or malformed — ignore */
        }
      };
      es.onerror = (err) => {
        if (closed) return;
        opts.onError?.(err);
        es?.close();
        es = null;
        retryTimer = setTimeout(open, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 30_000);
      };
    } catch (err) {
      opts.onError?.(err);
      retryTimer = setTimeout(open, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30_000);
    }
  };

  open();

  return {
    close() {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      es?.close();
    },
  };
}
