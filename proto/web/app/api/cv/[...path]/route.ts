import { NextRequest } from "next/server";
import { verifyBearer } from "@/lib/firebase-admin";

const DAEMON_URL = process.env.DAEMON_URL || "http://localhost:7777";

// Generic loopback proxy. Browser hits /api/cv/<anything>; we forward to
// the daemon at localhost:7777 with the user's bearer token + X-Org-Id.
// Daemon does its own auth verification — we re-verify here to fail fast
// when the token is bad and to keep the daemon's port truly internal.
async function proxy(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  // Two auth shapes are accepted here, distinguished by the token prefix:
  //   1. Bearer <firebase-id-token>  → dashboard / cross-app callers; verify
  //      against Firebase Admin before forwarding so a bad token fails fast.
  //   2. Bearer cv_<random>          → agent / operator tokens minted by the
  //      daemon itself; pass straight through (daemon hashes + verifies them).
  // Both end up with the daemon as the final authority.
  const authHeader = req.headers.get("authorization") || "";
  const isCvToken = /^Bearer\s+cv_/i.test(authHeader);
  if (!isCvToken) {
    const me = await verifyBearer(req);
    if (!me) return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const url = new URL(req.url);
  const upstream = new URL(`${DAEMON_URL}/${path.join("/")}`);
  url.searchParams.forEach((v, k) => upstream.searchParams.set(k, v));

  const headers = new Headers();
  const auth = req.headers.get("authorization");
  if (auth) headers.set("Authorization", auth);
  const orgId = req.headers.get("x-org-id");
  if (orgId) headers.set("X-Org-Id", orgId);
  const ct = req.headers.get("content-type");
  if (ct) headers.set("Content-Type", ct);

  let body: BodyInit | undefined;
  if (req.method !== "GET" && req.method !== "HEAD") {
    const buf = await req.arrayBuffer();
    if (buf.byteLength > 0) body = buf;
  }

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(upstream.toString(), {
      method: req.method,
      headers,
      body,
      // Avoid Next.js cache on dynamic data
      cache: "no-store",
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: "daemon_unreachable", detail: String(err) }),
      { status: 502, headers: { "Content-Type": "application/json" } },
    );
  }

  const respHeaders = new Headers();
  const passthrough = ["content-type", "content-length", "x-org-id"];
  for (const h of passthrough) {
    const v = upstreamRes.headers.get(h);
    if (v) respHeaders.set(h, v);
  }
  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    headers: respHeaders,
  });
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
