"use client";

import { useEffect, useState } from "react";
import { orgs as orgsApi, ApiError } from "@/lib/api";
import type { Org } from "@/lib/types";

export function useOrg(orgId: string) {
  const [org, setOrg] = useState<Org | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Reset on orgId change — flashing stale data is worse than a brief flash of loading.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOrg(null);
    setError(null);
    orgsApi
      .get(orgId)
      .then((r) => {
        if (!cancelled) setOrg(r.org);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof ApiError ? `${e.code} (${e.status})` : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  return { org, error, loading: org == null && !error };
}
