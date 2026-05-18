// CVClient — the typed entry point to a Context Vault daemon.
//
// Stateless. Safe to share across requests in a serverless / multi-tenant
// runtime; safe to construct fresh per call too. Inject your own fetch if
// you need custom timeouts, retries, or instrumentation.
//
//   const client = new CVClient({
//     baseUrl: "https://contextvault.metisos.co/api/cv",
//     token: "cv_…",
//     workspaceId: "ws-mngwr1n8-uhqfgq",
//   });
//
//   await client.artifacts.get("ctx://ws-…/engineering/foo.md");
//   await client.artifacts.save("ctx://ws-…/engineering/foo.md", "# Hi");
//
// `baseUrl` is the prefix the daemon's routes live under — either the
// direct daemon ("http://localhost:7787") or the dashboard's proxy
// ("https://contextvault.metisos.co/api/cv"). The SDK appends route
// paths like "/artifacts" without further assumptions.

import { z } from "zod";
import {
  CVError,
  CVNetworkError,
  CVSchemaError,
  errorFromStatus,
} from "./errors.js";
import { ErrorEnvelopeSchema } from "./schemas.js";
import { makeArtifacts } from "./artifacts.js";
import { makeSearch } from "./search.js";
import { makeCatalog } from "./catalog.js";
import { makeEdges } from "./edges.js";
import { makeWorkers } from "./workers.js";
import { makeProvenance } from "./provenance.js";
import { makeFolders } from "./folders.js";
import { makeActors } from "./actors.js";
import { makePermissions } from "./permissions.js";
import { makeSubscriptions } from "./subscriptions.js";
import { makeChat } from "./chat.js";
import { makeHealth } from "./health.js";
import { makeUsc } from "./usc.js";

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface CVClientOptions {
  /** Daemon base URL — e.g. "http://localhost:7787" or "https://contextvault.metisos.co/api/cv". No trailing slash. */
  baseUrl: string;
  /** Bearer token — either a Firebase ID token (humans) or a cv_… API key (agents). */
  token: string;
  /** Default workspace (org) id. Resource methods accept a per-call override. */
  workspaceId?: string;
  /** Custom fetch (Node 20+ ships one globally; pass your own for retry/timeout policy). */
  fetch?: FetchLike;
  /** If true, validate every response body against its Zod schema. Off by default — pay the cost only in dev/tests. */
  validateResponses?: boolean;
  /** Extra headers added to every request (e.g. a tracing X-Request-Id). */
  defaultHeaders?: Record<string, string>;
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE" | "PATCH";
  path: string;
  query?: Record<string, string | number | boolean | null | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
  workspaceId?: string;
  /** Optional Zod schema to validate the response body against. */
  responseSchema?: z.ZodType;
  /** Set to true if the response is not JSON (e.g. /artifacts/blob). */
  raw?: boolean;
}

export class CVClient {
  readonly baseUrl: string;
  readonly token: string;
  readonly workspaceId: string | null;
  readonly fetch: FetchLike;
  readonly validateResponses: boolean;
  readonly defaultHeaders: Record<string, string>;

  // Resource modules — populated in the constructor so users hit them
  // ergonomically: `client.artifacts.get(uri)` etc.
  readonly artifacts: ReturnType<typeof makeArtifacts>;
  readonly search: ReturnType<typeof makeSearch>;
  readonly catalog: ReturnType<typeof makeCatalog>;
  readonly edges: ReturnType<typeof makeEdges>;
  readonly workers: ReturnType<typeof makeWorkers>;
  readonly provenance: ReturnType<typeof makeProvenance>;
  readonly folders: ReturnType<typeof makeFolders>;
  readonly actors: ReturnType<typeof makeActors>;
  readonly permissions: ReturnType<typeof makePermissions>;
  readonly subscriptions: ReturnType<typeof makeSubscriptions>;
  readonly chat: ReturnType<typeof makeChat>;
  readonly health: ReturnType<typeof makeHealth>;
  readonly usc: ReturnType<typeof makeUsc>;

  constructor(opts: CVClientOptions) {
    if (!opts.baseUrl) throw new Error("CVClient: baseUrl is required");
    if (!opts.token) throw new Error("CVClient: token is required");

    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.token = opts.token;
    this.workspaceId = opts.workspaceId ?? null;
    this.fetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
    this.validateResponses = opts.validateResponses ?? false;
    this.defaultHeaders = opts.defaultHeaders ?? {};

    const bound = this.request.bind(this);
    this.artifacts = makeArtifacts(bound);
    this.search = makeSearch(bound);
    this.catalog = makeCatalog(bound);
    this.edges = makeEdges(bound);
    this.workers = makeWorkers(bound);
    this.provenance = makeProvenance(bound);
    this.folders = makeFolders(bound);
    this.actors = makeActors(bound);
    this.permissions = makePermissions(bound);
    this.subscriptions = makeSubscriptions(this);
    this.chat = makeChat(bound);
    this.health = makeHealth(bound);
    this.usc = makeUsc(bound);
  }

  /** Low-level request — exposed for callers that need a path not covered by
   *  a resource module yet, or for adding new endpoints during prototyping. */
  async request<T = unknown>(opts: RequestOptions): Promise<T> {
    const url = this.buildUrl(opts.path, opts.query);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      Accept: "application/json",
      ...this.defaultHeaders,
      ...(opts.headers ?? {}),
    };
    const workspaceId = opts.workspaceId ?? this.workspaceId;
    if (workspaceId) headers["X-Org-Id"] = workspaceId;

    let body: string | undefined;
    if (opts.body !== undefined && opts.body !== null) {
      body = JSON.stringify(opts.body);
      headers["Content-Type"] = headers["Content-Type"] ?? "application/json";
    }

    let res: Response;
    try {
      res = await this.fetch(url, {
        method: opts.method ?? "GET",
        headers,
        body,
      });
    } catch (e) {
      throw new CVNetworkError(
        `Network error fetching ${opts.method ?? "GET"} ${opts.path}: ${(e as Error).message}`,
        e,
      );
    }

    if (!res.ok) {
      const envelope = await tryParseErrorEnvelope(res);
      throw errorFromStatus(res.status, envelope);
    }

    if (opts.raw) {
      // Caller wants the Response itself (binary blobs, etc.).
      return res as unknown as T;
    }

    let parsed: unknown;
    try {
      parsed = await res.json();
    } catch (e) {
      throw new CVSchemaError({
        reason: `Failed to parse response JSON for ${opts.method ?? "GET"} ${opts.path}: ${(e as Error).message}`,
      });
    }

    if (this.validateResponses && opts.responseSchema) {
      const result = opts.responseSchema.safeParse(parsed);
      if (!result.success) {
        throw new CVSchemaError({
          reason: `Response shape didn't match ${opts.path}: ${result.error.message}`,
          issues: result.error.issues,
        });
      }
      return result.data as T;
    }

    return parsed as T;
  }

  /** Build absolute URL from a path + query map. Skips null/undefined query values. */
  private buildUrl(
    path: string,
    query?: Record<string, string | number | boolean | null | undefined>,
  ): string {
    const base = this.baseUrl;
    const p = path.startsWith("/") ? path : `/${path}`;
    if (!query) return `${base}${p}`;
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null) continue;
      params.set(k, String(v));
    }
    const qs = params.toString();
    return qs ? `${base}${p}?${qs}` : `${base}${p}`;
  }

  /** Return the URL the SSE proxy uses — handy for browsers where SSE
   *  goes through a different transport (token-in-querystring). */
  getSseUrl(pattern?: string, workspaceId?: string): string {
    const params: Record<string, string | undefined> = {
      token: this.token,
      org_id: workspaceId ?? this.workspaceId ?? undefined,
      pattern,
    };
    return this.buildUrl("/subscriptions/stream", params);
  }
}

// ─── Helpers ───────────────────────────────────────────────────────────────

async function tryParseErrorEnvelope(res: Response) {
  try {
    const body = await res.text();
    if (!body) return null;
    const json = JSON.parse(body);
    const parsed = ErrorEnvelopeSchema.safeParse(json);
    if (parsed.success) return parsed.data;
    return { error: typeof json.error === "string" ? json.error : `http_${res.status}` };
  } catch {
    return null;
  }
}

export type CVRequest = CVClient["request"];

// Re-export the error class so users can `catch (e) { if (e instanceof CVError) … }`.
export { CVError };
