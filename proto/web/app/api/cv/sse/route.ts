import { NextRequest } from "next/server";
import { verifyTokenString } from "@/lib/firebase-admin";

const DAEMON_URL = process.env.DAEMON_URL || "http://localhost:7777";

// SSE proxy. EventSource on the browser can't set Authorization, so we
// accept ?token=<idToken>&org_id=<id>[&pattern=...] and verify server-side
// before opening the upstream stream from the daemon.
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const token = url.searchParams.get("token");
  const orgId = url.searchParams.get("org_id");
  const pattern = url.searchParams.get("pattern") || "**";
  if (!token) return new Response("missing token", { status: 401 });
  if (!orgId) return new Response("missing org_id", { status: 400 });

  const me = await verifyTokenString(token);
  if (!me) return new Response("unauthorized", { status: 401 });

  const upstreamUrl = new URL(`${DAEMON_URL}/subscriptions/stream`);
  upstreamUrl.searchParams.set("pattern", pattern);

  const headers = new Headers({
    Authorization: `Bearer ${token}`,
    "X-Org-Id": orgId,
    Accept: "text/event-stream",
  });

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl.toString(), { headers, cache: "no-store" });
  } catch (err) {
    return new Response(`daemon_unreachable: ${String(err)}`, { status: 502 });
  }
  if (!upstream.ok || !upstream.body) {
    return new Response(`upstream_${upstream.status}`, { status: upstream.status });
  }

  // Pipe upstream → client. EventSource handles parsing; we keep frames intact.
  const stream = new ReadableStream({
    async start(controller) {
      const reader = upstream.body!.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          controller.enqueue(value);
        }
      } catch (err) {
        try { controller.error(err); } catch { /* ignore */ }
      } finally {
        try { controller.close(); } catch { /* ignore */ }
      }
    },
    cancel() {
      // Client disconnected; let the upstream connection drop naturally
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
