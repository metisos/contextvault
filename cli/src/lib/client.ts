// HTTP client for the Context Vault API. Wraps fetch with the bearer token
// from credentials + X-Org-Id when needed. Daemon routes go through the
// Next.js `/api/cv/*` proxy so we never depend on the daemon's port being
// reachable from outside localhost in production.

import { getActiveCredential, getApiBase, readCredentials } from "./config.js";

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

/** Hit a Next.js API route directly (e.g. /api/orgs). */
export async function call<T>(path: string, opts: RequestOpts = {}): Promise<T> {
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

/** Hit a daemon route via /api/cv/<path>. */
export function callDaemon<T>(daemonPath: string, opts: RequestOpts = {}): Promise<T> {
  const prefix = daemonPath.startsWith("/") ? daemonPath : `/${daemonPath}`;
  return call<T>(`/api/cv${prefix}`, opts);
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export function requireAuth(): { token: string; orgId: string; orgName?: string } {
  const cred = getActiveCredential();
  if (!cred) {
    const credsPath = readCredentials();
    void credsPath;
    throw new CvError(
      401,
      "not_logged_in",
      "Run `cv login` first — no active workspace credentials.",
    );
  }
  return { token: cred.token, orgId: cred.org_id, orgName: cred.org_name };
}
