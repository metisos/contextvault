"use client";

import { useRouter } from "next/navigation";
import { useDashboard } from "@/contexts/DashboardContext";
import { GraphView } from "./GraphView";
import { FilesView } from "./FilesView";
import { DetailPanel } from "@/components/dashboard/DetailPanel";
import { PersonalEmptyState } from "./PersonalEmptyState";
import { deptColor, deptLabel } from "@/lib/depts";

export function WorkspaceView({ mode, folderPath }: { mode: "graph" | "files"; folderPath: string }) {
  const { org, artifacts, selectedUri } = useDashboard();
  const router = useRouter();
  // Personal vault + no artifacts yet = show the friendly empty state with
  // a "set up starter spaces" button. Suppress the graph/files view in
  // that case; once the user seeds, they'll see the normal workspace.
  const showPersonalEmpty =
    org.workspace_type === "personal" && artifacts.length === 0;

  function setMode(next: "graph" | "files") {
    const qs = new URLSearchParams();
    qs.set("mode", next);
    if (folderPath) qs.set("folder", folderPath);
    router.push(`/orgs/${org.id}/workspace?${qs.toString()}`);
  }

  function clearFolder() {
    const qs = new URLSearchParams();
    if (mode !== "graph") qs.set("mode", mode);
    router.push(qs.toString() ? `/orgs/${org.id}/workspace?${qs.toString()}` : `/orgs/${org.id}/workspace`);
  }

  const dept = folderPath.split("/")[0];

  return (
    <main className="cv-main">
      <div className="cv-view-header">
        <div>
          <h1 className="cv-view-title">
            {org.workspace_type === "personal" ? "Your vault" : "Workspace"}
          </h1>
          <div className="cv-view-desc">
            {org.workspace_type === "personal"
              ? "Your private context — notes, drafts, projects, saved reading."
              : "Your organization's context as a graph or as folders."}
          </div>
        </div>
        <div className="cv-view-actions">
          {!showPersonalEmpty && <ViewModeToggle mode={mode} setMode={setMode} />}
          {!showPersonalEmpty && mode === "graph" && dept && (
            <span className="cv-filter-chip">
              <span className="cv-domain-dot" style={{ background: deptColor(dept) }} />
              filter: {deptLabel(dept)}
              <button onClick={clearFolder}>×</button>
            </span>
          )}
        </div>
      </div>

      <div className="cv-view-body" style={{ position: "relative" }}>
        {showPersonalEmpty ? (
          <PersonalEmptyState />
        ) : mode === "graph" ? (
          <GraphView dept={dept || null} />
        ) : (
          <FilesView folderPath={folderPath} />
        )}
        {selectedUri && <DetailPanel />}
      </div>
    </main>
  );
}

function ViewModeToggle({
  mode,
  setMode,
}: {
  mode: "graph" | "files";
  setMode: (m: "graph" | "files") => void;
}) {
  return (
    <div className="cv-view-toggle" role="tablist" aria-label="View mode">
      <button
        className={`cv-view-toggle-btn ${mode === "graph" ? "active" : ""}`}
        onClick={() => setMode("graph")}
        role="tab"
        aria-selected={mode === "graph"}
      >
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
          <circle cx="3.5" cy="3.5" r="2" stroke="currentColor" strokeWidth="1.3" />
          <circle cx="12.5" cy="3.5" r="2" stroke="currentColor" strokeWidth="1.3" />
          <circle cx="8" cy="12.5" r="2" stroke="currentColor" strokeWidth="1.3" />
          <line x1="5" y1="4.5" x2="11" y2="4.5" stroke="currentColor" strokeWidth="1.1" />
          <line x1="4.5" y1="5" x2="7.2" y2="11" stroke="currentColor" strokeWidth="1.1" />
          <line x1="11.5" y1="5" x2="8.8" y2="11" stroke="currentColor" strokeWidth="1.1" />
        </svg>
        Graph
      </button>
      <button
        className={`cv-view-toggle-btn ${mode === "files" ? "active" : ""}`}
        onClick={() => setMode("files")}
        role="tab"
        aria-selected={mode === "files"}
      >
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
          <path
            d="M1.5 4.5C1.5 3.95 1.95 3.5 2.5 3.5H6L7.5 5H13.5C14.05 5 14.5 5.45 14.5 6V12.5C14.5 13.05 14.05 13.5 13.5 13.5H2.5C1.95 13.5 1.5 13.05 1.5 12.5V4.5Z"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </svg>
        Files
      </button>
    </div>
  );
}
