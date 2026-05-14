// Health resource — public endpoint (no auth required by the daemon, but
// the SDK sends auth anyway for consistency).

import type { CVRequest } from "./client.js";
import * as s from "./schemas.js";
import type { HealthResponse } from "./types.js";

export function makeHealth(request: CVRequest) {
  return {
    /** Daemon liveness check. */
    async check(): Promise<HealthResponse> {
      return request<HealthResponse>({
        method: "GET",
        path: "/health",
        responseSchema: s.HealthResponseSchema,
      });
    },
  };
}

export type HealthResource = ReturnType<typeof makeHealth>;
