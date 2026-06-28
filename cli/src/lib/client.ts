// CLI HTTP client. Two paths under one `call()` surface so the command
// files don't need to know which path they're on:
//
//   /api/cv/*  → routed through the typed CVClient SDK
//   anything else → plain fetch against the configured API base (used for
//                   /api/orgs, /api/cli/device-code, /api/orgs/{id}/api-keys, etc.)
//
// CvError is preserved as the throw type so existing `instanceof CvError`
// branches in commands keep working. Underneath it wraps the SDK's typed
// CVError hierarchy when daemon paths fail.

import { CVClient, CVError, CVConflictError } from "contextvault-client";
import {
  getActiveCredential,
  getApiBase,
  isLocalCredential,
  LOCAL_PLACEHOLDER_TOKEN,
  readCredentials,
} from "./config.js";

export class CvError extends Error {
  constructor(public status: number, public code: string, public detail?: unknown) {
    super(`${status} ${code}`);
  }
}

interface RequestOpts {
  method?: string;
  body?: unknown;
  /** Send as multipart/form-data — body must be a FormData. */
  form?: boolean;
  /** Pass an explicit token to override the active credential (used by cv login itself). */
  token?: string;
  /** Add X-Org-Id header (defaults to the active workspace). Pass false to suppress. */
  orgId?: string | false;
  /** Don't parse the response body — return the raw Response. */
  raw?: boolean;
  /** Don't throw on non-2xx — return the body anyway. */
  allowError?: boolean;
}

/** Lazy-build a CVClient against the active workspace's credential.
 *
 * Cloud profiles route through the Next.js proxy at `${api_base}/api/cv`.
 * Local profiles talk directly to the loopback daemon (which serves its routes
 * at the root, not under /api/cv) using a placeholder token the daemon ignores.
 */
function buildSdkClient(overrideToken?: string, overrideOrgId?: string | false): CVClient | null {
  const cred = getActiveCredential();
  const orgId =
    overrideOrgId === false
      ? undefined
      : (typeof overrideOrgId === "string" ? overrideOrgId : cred?.org_id);

  if (isLocalCredential(cred)) {
    return new CVClient({
      baseUrl: cred!.daemon_base!.replace(/\/+$/, ""),
      token: overrideToken ?? cred!.token ?? LOCAL_PLACEHOLDER_TOKEN,
      workspaceId: orgId ?? undefined,
    });
  }

  const token = overrideToken ?? cred?.token;
  if (!token) return null;
  return new CVClient({
    baseUrl: `${getApiBase()}/api/cv`,
    token,
    workspaceId: orgId ?? undefined,
  });
}

/** Translate a CVError thrown by the SDK into the CvError shape command
 *  code already catches. Keeps the migration zero-change for command files. */
function translateError(e: unknown): CvError {
  if (e instanceof CVError) {
    return new CvError(e.status, e.code, e.response ?? e.reason);
  }
  if (e instanceof Error) {
    return new CvError(0, "transport_error", e.message);
  }
  return new CvError(0, "unknown_error", String(e));
}

/** Generic HTTP call — daemon paths route through the SDK, everything else
 *  goes through plain fetch. */
export async function call<T>(path: string, opts: RequestOpts = {}): Promise<T> {
  // Daemon paths take the SDK fast path. The SDK already handles auth +
  // X-Org-Id + error envelope parsing; we just translate the typed error
  // back to CvError for the existing call sites.
  if (path.startsWith("/api/cv/") || path.startsWith("/api/cv?")) {
    const sdk = buildSdkClient(opts.token, opts.orgId);
    if (!sdk) {
      if (opts.allowError) return null as T;
      throw new CvError(401, "not_logged_in", "No active workspace credential.");
    }
    // Strip the /api/cv prefix; SDK already includes it via baseUrl.
    const stripped = path.replace(/^\/api\/cv/, "") || "/";
    const [pathPart, queryString] = stripped.split("?");
    const query: Record<string, string> = {};
    if (queryString) {
      const params = new URLSearchParams(queryString);
      for (const [k, v] of params.entries()) query[k] = v;
    }
    try {
      return await sdk.request<T>({
        method: (opts.method as never) ?? "GET",
        path: pathPart,
        query,
        body: opts.body,
        raw: opts.raw,
      });
    } catch (e) {
      if (opts.allowError) {
        const err = translateError(e);
        return (err.detail as T) ?? (null as T);
      }
      throw translateError(e);
    }
  }

  // Non-daemon paths (Next.js admin/auth) — plain fetch.
  const base = getApiBase();
  const url = path.startsWith("http") ? path : `${base}${path}`;
  const headers: Record<string, string> = {};

  const token = opts.token ?? getActiveCredential()?.token;
  if (token) headers.Authorization = `Bearer ${token}`;

  if (opts.orgId !== false) {
    const o = opts.orgId ?? getActiveCredential()?.org_id;
    if (o) headers["X-Org-Id"] = o;
  }

  let body: BodyInit | undefined;
  if (opts.form && opts.body instanceof FormData) {
    body = opts.body;
  } else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }

  const res = await fetch(url, {
    method: opts.method ?? "GET",
    headers,
    body,
  });

  if (opts.raw) {
    return res as unknown as T;
  }

  const text = await res.text();
  const data = text ? safeParse(text) : null;

  if (!res.ok && !opts.allowError) {
    const code = (data as { error?: string })?.error || `http_${res.status}`;
    throw new CvError(res.status, code, data);
  }
  return data as T;
}

/** Hit a daemon route via /api/cv/<path>. Kept as a back-compat shim; new
 *  command code should prefer `getClient()` and use typed SDK methods. */
export function callDaemon<T>(daemonPath: string, opts: RequestOpts = {}): Promise<T> {
  const prefix = daemonPath.startsWith("/") ? daemonPath : `/${daemonPath}`;
  return call<T>(`/api/cv${prefix}`, opts);
}

/** Direct access to a typed CVClient — for new code that wants SDK methods
 *  instead of the `call()` veneer. */
export function getClient(): CVClient {
  const sdk = buildSdkClient();
  if (!sdk) {
    throw new CvError(
      401,
      "not_logged_in",
      "Run `cv login` first — no active workspace credentials.",
    );
  }
  return sdk;
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export function requireAuth(): {
  token: string;
  orgId: string;
  orgName?: string;
  kind: "cloud" | "local";
  daemonBase?: string;
} {
  const cred = getActiveCredential();
  if (!cred) {
    const credsPath = readCredentials();
    void credsPath;
    throw new CvError(
      401,
      "not_logged_in",
      "No active workspace. Run `cv login` to connect to the cloud, or `cv init` to create a local vault.",
    );
  }
  return {
    token: cred.token,
    orgId: cred.org_id,
    orgName: cred.org_name,
    kind: cred.kind === "local" ? "local" : "cloud",
    daemonBase: cred.daemon_base,
  };
}

// Re-export SDK error classes so command code can `instanceof CVConflictError`
// directly if it wants to (without going through CvError translation).
export { CVError, CVConflictError };
