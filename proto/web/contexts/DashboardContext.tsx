"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  artifacts as artifactsApi,
  edges as edgesApi,
  workers as workersApi,
  ApiError,
} from "@/lib/api";
import { subscribe } from "@/lib/sse";
import type { Artifact, ChangeEvent, Edge, Org, Worker } from "@/lib/types";

interface DashboardState {
  org: Org;
  artifacts: Artifact[];
  edges: Edge[];
  workers: Worker[];
  loading: boolean;
  error: string | null;
  refresh: () => void;
  selectedUri: string | null;
  setSelectedUri: (u: string | null) => void;
  viewerUri: string | null;
  setViewerUri: (u: string | null) => void;
}

const Ctx = createContext<DashboardState | undefined>(undefined);

export function useDashboard(): DashboardState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useDashboard must be used inside <DashboardProvider>");
  return ctx;
}

const REFRESH_DEBOUNCE_MS = 250;
const WORKERS_POLL_MS = 30_000;

export function DashboardProvider({ org, children }: { org: Org; children: React.ReactNode }) {
  const orgId = org.id;
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedUri, setSelectedUri] = useState<string | null>(null);
  const [viewerUri, setViewerUri] = useState<string | null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelledRef = useRef(false);

  const loadArtifactsAndEdges = useCallback(async () => {
    try {
      const [aRes, eRes, wRes] = await Promise.all([
        artifactsApi.list(orgId, { limit: 1000 }),
        edgesApi.all(orgId, { limit: 1000 }),
        workersApi.list(orgId).catch(() => ({ workers: [] as Worker[] })),
      ]);
      if (cancelledRef.current) return;
      setArtifacts(aRes.artifacts);
      setEdges(eRes.edges);
      setWorkers(wRes.workers);
      setError(null);
    } catch (e: unknown) {
      if (cancelledRef.current) return;
      setError(e instanceof ApiError ? `${e.code} (${e.status})` : String(e));
    } finally {
      if (!cancelledRef.current) setLoading(false);
    }
  }, [orgId]);

  const debouncedRefresh = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(loadArtifactsAndEdges, REFRESH_DEBOUNCE_MS);
  }, [loadArtifactsAndEdges]);

  useEffect(() => {
    cancelledRef.current = false;
    // Reset loading on orgId change so the user sees a transition.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    loadArtifactsAndEdges();
    const handle = subscribe({
      orgId,
      pattern: "**",
      onEvent: (ev: ChangeEvent) => {
        if (
          ev.event_type === "artifact.created" ||
          ev.event_type === "artifact.updated" ||
          ev.event_type === "artifact.deleted" ||
          ev.event_type === "artifact.moved" ||
          ev.event_type === "edge.created" ||
          ev.event_type === "edge.removed"
        ) {
          debouncedRefresh();
        }
      },
    });
    const workerPoll = setInterval(() => {
      workersApi
        .list(orgId)
        .then((r) => {
          if (!cancelledRef.current) setWorkers(r.workers);
        })
        .catch(() => undefined);
    }, WORKERS_POLL_MS);
    return () => {
      cancelledRef.current = true;
      handle.close();
      clearInterval(workerPoll);
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, [orgId, loadArtifactsAndEdges, debouncedRefresh]);

  const value = useMemo<DashboardState>(
    () => ({
      org,
      artifacts,
      edges,
      workers,
      loading,
      error,
      refresh: loadArtifactsAndEdges,
      selectedUri,
      setSelectedUri,
      viewerUri,
      setViewerUri,
    }),
    [org, artifacts, edges, workers, loading, error, loadArtifactsAndEdges, selectedUri, viewerUri],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
