"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Org } from "@/lib/types";
import { useAuth } from "@/contexts/AuthContext";
import { OrgSwitcher } from "./OrgSwitcher";
import { DepartmentsTree } from "./DepartmentsTree";

const VIEWS = [
  { id: "workspace", label: "Workspace", icon: WorkspaceIcon, ownerOnly: false },
  { id: "uploads", label: "Uploads", icon: UploadsIcon, ownerOnly: false },
  { id: "import", label: "Import", icon: ImportIcon, ownerOnly: true },
  { id: "members", label: "Team Members", icon: WorkersIcon, ownerOnly: false },
  { id: "provenance", label: "Provenance", icon: ProvenanceIcon, ownerOnly: false },
  { id: "sdk", label: "SDK", icon: SDKIcon, ownerOnly: false },
  { id: "admin", label: "Admin", icon: AdminIcon, ownerOnly: true },
] as const;

export function Sidebar({ org }: { org: Org }) {
  const pathname = usePathname();
  const { user } = useAuth();
  const orgId = org.id;
  const base = `/orgs/${orgId}`;
  const activeView = VIEWS.find((v) =>
    pathname.startsWith(`${base}/${v.id}`),
  )?.id || "workspace";
  const isOwner = !!user && org.userId === user.uid;
  const visibleViews = VIEWS.filter((v) => !v.ownerOnly || isOwner);

  return (
    <aside className="cv-sidebar">
      <OrgSwitcher active={org} />

      <div className="cv-side-section">
        <div className="cv-side-label">navigation</div>
        <nav className="cv-nav">
          {visibleViews.map((v) => {
            const Icon = v.icon;
            return (
              <Link
                key={v.id}
                href={`${base}/${v.id}`}
                className={`cv-nav-item ${activeView === v.id ? "active" : ""}`}
              >
                <span className="cv-nav-icon">
                  <Icon />
                </span>
                <span>{v.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="cv-side-section" style={{ flex: 1, overflow: "auto", minHeight: 0 }}>
        {/* Label + tree adapt to workspace type — personal vaults read as
         * "spaces" (notes/, projects/, etc.) rather than corporate-flavored
         * "departments" (Engineering, Legal). Data model is identical;
         * just the surface terminology differs. */}
        <div className="cv-side-label">
          {org.workspace_type === "personal" ? "spaces" : "departments"}
        </div>
        <DepartmentsTree orgId={orgId} personal={org.workspace_type === "personal"} />
      </div>

      <div className="cv-side-foot">
        <div>v0.4.2</div>
        <div>protocol ctx/1</div>
        <div className="cv-side-foot-sep" />
        <a
          href="https://github.com/metisos/contextsync-protocol"
          className="cv-side-foot-link"
          target="_blank"
          rel="noopener noreferrer"
        >
          docs ↗
        </a>
      </div>
    </aside>
  );
}

function WorkspaceIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <circle cx="3.5" cy="3.5" r="2" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="12.5" cy="3.5" r="2" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="8" cy="12.5" r="2" stroke="currentColor" strokeWidth="1.3" />
      <line x1="5" y1="4.5" x2="11" y2="4.5" stroke="currentColor" strokeWidth="1.1" />
      <line x1="4.5" y1="5" x2="7.2" y2="11" stroke="currentColor" strokeWidth="1.1" />
      <line x1="11.5" y1="5" x2="8.8" y2="11" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  );
}
function UploadsIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <path d="M8 10.5V3M8 3L5 6M8 3L11 6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2.5 11V13C2.5 13.4 2.8 13.5 3.2 13.5H12.8C13.2 13.5 13.5 13.4 13.5 13V11" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}
function ImportIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <path d="M2 4.5L6 4.5L8 6.5L14 6.5L14 12C14 12.5 13.6 13 13 13L3 13C2.4 13 2 12.5 2 12L2 4.5Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M8 8.5V12M8 12L6 10M8 12L10 10" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function WorkersIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <circle cx="5" cy="6" r="2" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="11" cy="6" r="2" stroke="currentColor" strokeWidth="1.2" />
      <path d="M2 13C2 11 3.5 10 5 10C6.5 10 8 11 8 13" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M8 13C8 11 9.5 10 11 10C12.5 10 14 11 14 13" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}
function ProvenanceIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <line x1="4" y1="2.5" x2="4" y2="13.5" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="4" cy="4.5" r="1.4" fill="currentColor" />
      <circle cx="4" cy="8" r="1.4" stroke="currentColor" strokeWidth="1.2" fill="none" />
      <circle cx="4" cy="11.5" r="1.4" fill="currentColor" />
      <line x1="6.5" y1="4.5" x2="13" y2="4.5" stroke="currentColor" strokeWidth="1" opacity="0.6" />
      <line x1="6.5" y1="8" x2="11" y2="8" stroke="currentColor" strokeWidth="1" opacity="0.6" />
      <line x1="6.5" y1="11.5" x2="12" y2="11.5" stroke="currentColor" strokeWidth="1" opacity="0.6" />
    </svg>
  );
}
function SDKIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <polyline points="5.5,4 2.5,8 5.5,12" stroke="currentColor" strokeWidth="1.3" fill="none" strokeLinejoin="round" strokeLinecap="round" />
      <polyline points="10.5,4 13.5,8 10.5,12" stroke="currentColor" strokeWidth="1.3" fill="none" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
function AdminIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <path
        d="M8 1.5L13 4V8C13 11 11 13 8 14.5C5 13 3 11 3 8V4L8 1.5Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path
        d="M5.5 8L7 9.5L10.5 6"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
