// Workers resource — list humans + agents + operators registered against
// the workspace. "online" is meaningful only for operators (heartbeat TTL).

import type { CVRequest } from "./client.js";
import * as s from "./schemas.js";
import type {
  AgentWorker,
  AgentsListResponse,
  OperatorsListResponse,
  Worker,
  WorkersListResponse,
} from "./types.js";

export function makeWorkers(request: CVRequest) {
  return {
    /** All actors (humans + agents + operators), optionally scoped to a workspace. */
    async list(opts?: { workspaceId?: string }): Promise<Worker[]> {
      const res = await request<WorkersListResponse>({
        method: "GET",
        path: "/workers",
        workspaceId: opts?.workspaceId,
        responseSchema: s.WorkersListResponseSchema,
      });
      return res.workers;
    },

    /** Just operators — adds the `online: boolean` semantic via heartbeat. */
    async operators(opts?: { workspaceId?: string }): Promise<Worker[]> {
      const res = await request<OperatorsListResponse>({
        method: "GET",
        path: "/operators",
        workspaceId: opts?.workspaceId,
        responseSchema: s.OperatorsListResponseSchema,
      });
      return res.operators;
    },

    /** Just agents — adds invocation counts + ok rate + avg latency. */
    async agents(opts?: { workspaceId?: string }): Promise<AgentWorker[]> {
      const res = await request<AgentsListResponse>({
        method: "GET",
        path: "/agents",
        workspaceId: opts?.workspaceId,
        responseSchema: s.AgentsListResponseSchema,
      });
      return res.agents;
    },
  };
}

export type WorkersResource = ReturnType<typeof makeWorkers>;
