"use client";

import { useSearchParams } from "next/navigation";
import { useDashboard } from "@/contexts/DashboardContext";
import { WorkspaceView } from "@/components/dashboard/views/WorkspaceView";

export default function WorkspacePage() {
  const { loading, error } = useDashboard();
  const searchParams = useSearchParams();
  const mode = (searchParams.get("mode") === "files" ? "files" : "graph") as "graph" | "files";
  const folderPath = searchParams.get("folder") || "";

  if (loading) return <div className="cv-loading">Loading workspace data…</div>;
  if (error) return <div className="cv-error">{error}</div>;

  return <WorkspaceView mode={mode} folderPath={folderPath} />;
}
