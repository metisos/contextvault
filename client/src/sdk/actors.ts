// Actors resource — register agents/operators and update heartbeat status.
// Not org-scoped (auth-only) by design — actors are global, scoped to orgs
// by the grants they hold.

import type { CVRequest } from "./client.js";
import * as s from "./schemas.js";
import type { Actor, CreateActorRequest, HeartbeatResponse } from "./types.js";

function idemHeader(key?: string): Record<string, string> | undefined {
  return key ? { "Idempotency-Key": key } : undefined;
}

export function makeActors(request: CVRequest) {
  return {
    /** Register a new actor (human/agent/operator). */
    async create(input: CreateActorRequest, opts?: { idempotencyKey?: string }): Promise<Actor> {
      return request<Actor>({
        method: "POST",
        path: "/actors",
        body: input,
        headers: idemHeader(opts?.idempotencyKey),
        responseSchema: s.ActorSchema,
      });
    },

    /** List every actor in the daemon (across all orgs). */
    async list(): Promise<Actor[]> {
      const res = await request<{ actors: Actor[] }>({
        method: "GET",
        path: "/actors",
      });
      return res.actors;
    },

    /** Fetch one actor by id. */
    async get(actorId: string): Promise<Actor> {
      return request<Actor>({
        method: "GET",
        path: `/actors/${encodeURIComponent(actorId)}`,
        responseSchema: s.ActorSchema,
      });
    },

    /** Heartbeat — operator-only. Bumps last_seen_at so the dashboard
     *  shows "online" status. Call every 30s while the operator is running. */
    async heartbeat(actorId: string): Promise<HeartbeatResponse> {
      return request<HeartbeatResponse>({
        method: "POST",
        path: `/actors/${encodeURIComponent(actorId)}/heartbeat`,
        body: {},
        responseSchema: s.HeartbeatResponseSchema,
      });
    },
  };
}

export type ActorsResource = ReturnType<typeof makeActors>;
