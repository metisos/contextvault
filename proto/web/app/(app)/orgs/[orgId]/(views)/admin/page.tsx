"use client";

import { useSearchParams, useRouter } from "next/navigation";
import { useDashboard } from "@/contexts/DashboardContext";
import { useAuth } from "@/contexts/AuthContext";
import { ApiKeysTab } from "@/components/dashboard/admin/ApiKeysTab";
import { GrantsTab } from "@/components/dashboard/admin/GrantsTab";
import { MembersTab } from "@/components/dashboard/admin/MembersTab";
import { PermissionsTab } from "@/components/dashboard/admin/PermissionsTab";
import { WorkspaceTab } from "@/components/dashboard/admin/WorkspaceTab";
import { FoldersTab } from "@/components/dashboard/admin/FoldersTab";

const TABS = [
  { id: "members", label: "Members" },
  { id: "api-keys", label: "API Keys" },
  { id: "permissions", label: "Permissions" },
  { id: "grants", label: "Grants" },
  { id: "folders", label: "Folders" },
  { id: "workspace", label: "Workspace" },
] as const;
type TabId = (typeof TABS)[number]["id"];

export default function AdminPage() {
  const { org } = useDashboard();
  const { user } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const tab = (searchParams.get("tab") as TabId) || "members";

  const isOwner = !!user && org.userId === user.uid;

  if (!isOwner) {
    return (
      <main className="cv-main">
        <div className="cv-view-header">
          <div>
            <h1 className="cv-view-title">Admin</h1>
            <div className="cv-view-desc">
              Only the workspace owner can manage permissions.
            </div>
          </div>
        </div>
        <div className="cv-view-body" style={{ display: "block", padding: "var(--view-pad)" }}>
          <div className="cv-error" style={{ margin: 0 }}>
            Forbidden — you are not the owner of {org.name}.
          </div>
        </div>
      </main>
    );
  }

  function setTab(id: TabId) {
    const qs = new URLSearchParams();
    qs.set("tab", id);
    router.push(`/orgs/${org.id}/admin?${qs.toString()}`);
  }

  return (
    <main className="cv-main">
      <div className="cv-view-header">
        <div>
          <h1 className="cv-view-title">Admin</h1>
          <div className="cv-view-desc">
            Manage who can read and write artifacts in {org.name}.
          </div>
        </div>
        <div className="cv-view-actions">
          <div className="cv-view-toggle" role="tablist">
            {TABS.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                className={`cv-view-toggle-btn ${tab === t.id ? "active" : ""}`}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="cv-view-body" style={{ display: "block", overflow: "auto" }}>
        <div style={{ padding: "20px var(--view-pad) 32px" }}>
          {tab === "members" && <MembersTab />}
          {tab === "api-keys" && <ApiKeysTab />}
          {tab === "permissions" && <PermissionsTab />}
          {tab === "grants" && <GrantsTab />}
          {tab === "folders" && <FoldersTab />}
          {tab === "workspace" && <WorkspaceTab />}
        </div>
      </div>
    </main>
  );
}
