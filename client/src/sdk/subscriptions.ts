// Subscriptions resource — Server-Sent Events stream of change events.
//
// Two consumption styles:
//   1. AsyncIterable (Node, server-side): `for await (const evt of client.subscriptions.stream(...))`.
//   2. Direct URL for browser EventSource: `client.getSseUrl(pattern)` returns
//      the URL with token+org_id as query params (browser SSE can't set
//      Authorization headers).

import type { CVClient } from "./client.js";
import { CVNetworkError, errorFromStatus } from "./errors.js";
import type { ChangeEvent } from "./types.js";
import { ChangeEventSchema } from "./schemas.js";

export interface StreamOptions {
  /** Glob pattern on URIs. Empty/missing = workspace-wide (ctx://{org}/**). */
  pattern?: string;
  /** Workspace override. */
  workspaceId?: string;
  /** AbortSignal to stop iteration. Recommended. */
  signal?: AbortSignal;
}

export function makeSubscriptions(client: CVClient) {
  return {
    /** Open an SSE stream. Yields ChangeEvent objects until the connection
     *  closes or the AbortSignal fires. */
    async *stream(opts: StreamOptions = {}): AsyncGenerator<ChangeEvent, void, void> {
      const url = client.getSseUrl(opts.pattern, opts.workspaceId);
      // SSE requires Accept: text/event-stream and we keep the bearer
      // header for server-to-server consumers (the token-in-querystring
      // path returned by getSseUrl is for browser EventSource only).
      let res: Response;
      try {
        res = await client.fetch(url, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${client.token}`,
            Accept: "text/event-stream",
            ...(opts.workspaceId || client.workspaceId
              ? { "X-Org-Id": opts.workspaceId ?? client.workspaceId! }
              : {}),
          },
          signal: opts.signal,
        });
      } catch (e) {
        throw new CVNetworkError(
          `SSE network error: ${(e as Error).message}`,
          e,
        );
      }

      if (!res.ok) {
        // Try to parse error envelope; SSE failures usually return JSON.
        let envelope = null;
        try {
          envelope = await res.json();
        } catch {
          /* swallow — error envelope is best-effort */
        }
        throw errorFromStatus(res.status, envelope);
      }

      if (!res.body) {
        throw new CVNetworkError("SSE response body missing");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          // SSE messages are separated by blank lines. Process complete
          // messages and keep the trailing partial buffered.
          const messages = buffer.split(/\r?\n\r?\n/);
          buffer = messages.pop() ?? "";

          for (const msg of messages) {
            const evt = parseEventMessage(msg);
            if (!evt) continue;
            yield evt;
          }
        }
      } finally {
        try {
          await reader.cancel();
        } catch {
          /* ignore */
        }
      }
    },
  };
}

export type SubscriptionsResource = ReturnType<typeof makeSubscriptions>;

// ─── SSE message parser ────────────────────────────────────────────────────
//
// SSE wire format we care about:
//   event: <type>
//   id: <event_id>
//   data: <json>
//
// Lines starting with ":" are comments (heartbeats). We ignore them.

function parseEventMessage(raw: string): ChangeEvent | null {
  const lines = raw.split(/\r?\n/);
  let dataPayload = "";
  for (const line of lines) {
    if (line.startsWith(":") || line.length === 0) continue;
    const idx = line.indexOf(":");
    const field = idx === -1 ? line : line.slice(0, idx);
    const value = idx === -1 ? "" : line.slice(idx + 1).replace(/^ /, "");
    if (field === "data") {
      dataPayload += (dataPayload ? "\n" : "") + value;
    }
    // We could read `event:` and `id:` here too, but the daemon
    // already includes event_type + event_id in the data JSON.
  }
  if (!dataPayload) return null;
  try {
    const parsed = JSON.parse(dataPayload);
    const result = ChangeEventSchema.safeParse(parsed);
    if (!result.success) {
      // Unknown event shape — yield best-effort so the caller can decide.
      return parsed as ChangeEvent;
    }
    return result.data;
  } catch {
    return null;
  }
}
