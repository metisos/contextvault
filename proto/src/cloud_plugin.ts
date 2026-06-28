// Cloud plugin seam — how the OSS core daemon reaches optional cloud providers
// WITHOUT shipping any cloud code.
//
// The OSS package (`contextvault-daemon`) contains ZERO Firebase/Mongo/Vertex
// source. Those live in a separate package (`contextvault-cloud`) that the Metis
// cloud deployment installs. When the env selects a cloud provider
// (STORAGE_PROVIDER=mongo, AUTH_PROVIDER=firebase, ORG_PROVIDER=firestore), the
// core factories call loadCloudPlugin() to dynamic-import it. If it isn't
// installed, the caller gets a clear "install contextvault-cloud" error — never
// a crash, and the OSS build never statically references the cloud package.

import type { AuthProvider, VerifiedApiKey, ApiKeyGrant } from "./auth/types.js";
import type { OrgProvider } from "./org/types.js";
import type { StorageProvider } from "./storage/types.js";
import type { EventBus } from "./events.js";
import type { Router } from "express";

/** Something that can be closed on daemon shutdown (e.g. a MongoClient). */
export interface Closable {
  close(): Promise<void>;
}

export interface CloudStorageResult {
  provider: StorageProvider;
  /** Held so the daemon can close the connection on shutdown. */
  client: Closable | null;
}

/**
 * The contract `contextvault-cloud` implements. Every method is optional; a
 * cloud build may ship only the pieces it supports. The core calls exactly the
 * one it needs for the selected provider.
 */
export interface CloudPlugin {
  /** AUTH_PROVIDER=firebase */
  makeAuthProvider?(): AuthProvider;
  /** ORG_PROVIDER=firestore */
  makeOrgProvider?(): OrgProvider;
  /** STORAGE_PROVIDER=mongo */
  makeMongoStorage?(events: EventBus): Promise<CloudStorageResult>;
  /** Verify a cloud (Firestore-backed) cv_ api key. */
  verifyApiKey?(bearer: string | undefined | null): Promise<VerifiedApiKey | null>;
  /** Durable grant update for cloud api keys (permissions editor, cloud mode). */
  updateApiKeyGrantsByActor?(
    workspaceId: string,
    actorId: string,
    grants: ApiKeyGrant[],
  ): Promise<number>;
  /** The Vertex-backed /chat router (BYO-key cloud feature). */
  makeChatRouter?(opts: { db: unknown; blobs: unknown; bus: EventBus }): Router;
}

let cached: CloudPlugin | null | undefined;

function notInstalled(cause?: unknown): Error {
  const e = new Error(
    "This feature needs the cloud plugin. Install it:  npm i contextvault-cloud\n" +
      "(Firebase / Mongo / Vertex are not part of the open-source daemon.)",
  );
  if (cause) (e as { cause?: unknown }).cause = cause;
  return e;
}

/**
 * Resolve the cloud plugin. Tries the published `contextvault-cloud` package
 * first; in a monorepo dev checkout falls back to a sibling `../cloud/dist`
 * (or CONTEXTVAULT_CLOUD_PATH). Throws notInstalled() if absent — the OSS core
 * never depends on the cloud package, so this import is dynamic by design.
 */
export async function loadCloudPlugin(): Promise<CloudPlugin> {
  if (cached !== undefined) {
    if (cached) return cached;
    throw notInstalled();
  }
  const candidates = [
    "contextvault-cloud",
    process.env.CONTEXTVAULT_CLOUD_PATH,
    new URL("../../cloud/dist/index.js", import.meta.url).href,
  ].filter(Boolean) as string[];

  let lastErr: unknown;
  for (const spec of candidates) {
    try {
      const mod = (await import(spec)) as {
        getCloudPlugin?: () => CloudPlugin;
        default?: CloudPlugin;
      };
      const plugin = mod.getCloudPlugin?.() ?? mod.default ?? (mod as unknown as CloudPlugin);
      cached = plugin;
      return plugin;
    } catch (e) {
      lastErr = e;
    }
  }
  cached = null;
  throw notInstalled(lastErr);
}

/** True if a cloud provider name is selected for any of the three seams. */
export function cloudSelected(): boolean {
  const auth = (process.env.AUTH_PROVIDER ?? "").toLowerCase();
  const org = (process.env.ORG_PROVIDER ?? "").toLowerCase();
  const storage = (process.env.STORAGE_PROVIDER ?? "").toLowerCase();
  return auth === "firebase" || org === "firestore" || storage === "mongo";
}
