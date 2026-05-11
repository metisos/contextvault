"use client";

import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useDashboard } from "@/contexts/DashboardContext";
import { deptColor, deptLabel } from "@/lib/depts";
import { parseCtxUri } from "@/lib/types";

interface Folder {
  path: string;
  dept: string;
  count: number;
}

export function DepartmentsTree({
  orgId,
  personal,
}: {
  orgId: string;
  /** Personal vaults read "all spaces" / "No spaces yet" instead of the
   * organization-flavored "departments" wording. Same tree underneath. */
  personal?: boolean;
}) {
  const { artifacts } = useDashboard();
  const router = useRouter();
  const searchParams = useSearchParams();
  const folderPath = searchParams.get("folder") || "";
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  const { depts, foldersByDept, deptCounts } = useMemo(() => {
    const deptSet = new Set<string>();
    const counts: Record<string, number> = {};
    const foldersMap: Record<string, Map<string, number>> = {};
    for (const a of artifacts) {
      const parsed = parseCtxUri(a.uri);
      if (!parsed) continue;
      deptSet.add(parsed.dept);
      counts[parsed.dept] = (counts[parsed.dept] || 0) + 1;
      // Each folder level under the dept
      if (parsed.folders.length > 0) {
        if (!foldersMap[parsed.dept]) foldersMap[parsed.dept] = new Map();
        for (let i = 1; i <= parsed.folders.length; i++) {
          const path = [parsed.dept, ...parsed.folders.slice(0, i)].join("/");
          foldersMap[parsed.dept].set(path, (foldersMap[parsed.dept].get(path) || 0) + 1);
        }
      }
    }
    const deptArr = Array.from(deptSet).sort();
    const folders: Record<string, Folder[]> = {};
    for (const [dept, m] of Object.entries(foldersMap)) {
      folders[dept] = Array.from(m.entries())
        .filter(([p]) => p.split("/").length === 2) // only direct children of dept
        .map(([path, count]) => ({ path, dept, count }))
        .sort((a, b) => a.path.localeCompare(b.path));
    }
    return { depts: deptArr, foldersByDept: folders, deptCounts: counts };
  }, [artifacts]);

  function go(path: string) {
    const url = path
      ? `/orgs/${orgId}/workspace?folder=${encodeURIComponent(path)}&mode=files`
      : `/orgs/${orgId}/workspace`;
    router.push(url);
  }

  function toggle(dept: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(dept)) next.delete(dept);
      else next.add(dept);
      return next;
    });
  }

  return (
    <div className="cv-domains">
      <button
        className={`cv-dept-row ${!folderPath ? "active" : ""}`}
        onClick={() => go("")}
      >
        <span className="cv-dept-caret empty" />
        <span className="cv-domain-dot" style={{ background: "var(--text-4)" }} />
        <span style={{ flex: 1, fontFamily: "var(--font-mono)", fontSize: 12 }}>
          {personal ? "all spaces" : "all departments"}
        </span>
        <span className="cv-domain-count">{artifacts.length}</span>
      </button>

      {depts.length === 0 && (
        <div style={{ padding: "10px 12px", fontSize: 11.5, color: "var(--text-4)" }}>
          {personal ? "No spaces yet." : "No artifacts yet."}
        </div>
      )}

      {depts.map((d) => {
        const isOpen = expanded.has(d);
        const folders = foldersByDept[d] || [];
        const isActiveDept = folderPath === d || folderPath.startsWith(d + "/");
        const color = deptColor(d);
        return (
          <div key={d}>
            <button
              className={`cv-dept-row ${folderPath === d ? "active" : ""}`}
              onClick={() => {
                if (folderPath !== d) go(d);
                if (folders.length > 0) {
                  setExpanded((prev) => {
                    const next = new Set(prev);
                    next.add(d);
                    return next;
                  });
                }
              }}
            >
              <span
                className={`cv-dept-caret ${isOpen ? "open" : ""} ${folders.length === 0 ? "empty" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (folders.length > 0) toggle(d);
                }}
              >
                <Caret />
              </span>
              <span
                className="cv-domain-dot"
                style={{ background: color, boxShadow: `0 0 6px ${color}80` }}
              />
              <span style={{ flex: 1, fontSize: 12.5 }}>{deptLabel(d)}</span>
              <span className="cv-domain-count">{deptCounts[d] || 0}</span>
            </button>
            {isOpen && folders.length > 0 && (
              <div>
                {folders.map((f) => {
                  const name = f.path.split("/")[1];
                  return (
                    <button
                      key={f.path}
                      className={`cv-dept-row ${folderPath === f.path ? "active" : ""}`}
                      style={{ paddingLeft: 30 }}
                      onClick={() => go(f.path)}
                    >
                      <span className="cv-dept-caret empty" />
                      <span className="cv-domain-dot" style={{ background: "var(--text-4)" }} />
                      <span
                        style={{
                          flex: 1,
                          fontSize: 11.5,
                          fontFamily: "var(--font-mono)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {name}
                      </span>
                      <span className="cv-domain-count">{f.count}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {isActiveDept && !isOpen && null}
          </div>
        );
      })}
    </div>
  );
}

function Caret() {
  return (
    <svg width="8" height="8" viewBox="0 0 8 8" fill="none">
      <path
        d="M2.5 1.5L5.5 4L2.5 6.5"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
