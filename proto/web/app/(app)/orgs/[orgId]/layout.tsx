"use client";

import { useEffect } from "react";
import { use } from "react";
import Link from "next/link";
import { useOrg } from "@/lib/hooks/useOrg";
import { DashboardProvider, useDashboard } from "@/contexts/DashboardContext";
import { ChatProvider } from "@/contexts/ChatContext";
import { Header } from "@/components/dashboard/Header";
import { Sidebar } from "@/components/dashboard/Sidebar";
import { ChatPanel } from "@/components/dashboard/ChatPanel";
import { DocumentViewer } from "@/components/dashboard/DocumentViewer";

export default function OrgLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ orgId: string }>;
}) {
  const { orgId } = use(params);
  const { org, error, loading } = useOrg(orgId);

  useEffect(() => {
    document.body.setAttribute("data-app", "dashboard");
    return () => {
      document.body.removeAttribute("data-app");
    };
  }, []);

  if (loading) return <div className="cv-loading">Loading workspace…</div>;
  if (error || !org) {
    return (
      <div className="cv-error">
        Could not load workspace: {error || "not found"}
      </div>
    );
  }

  return (
    <DashboardProvider org={org}>
      <ChatProvider orgId={org.id} isDemo={!!org.isDemo}>
        <div className="cv-app">
          <Header />
          {org.isDemo && <DemoBanner />}
          <div className="cv-body">
            <Sidebar org={org} />
            {children}
            <ChatPanel />
          </div>
          <ViewerOverlay />
        </div>
      </ChatProvider>
    </DashboardProvider>
  );
}

function DemoBanner() {
  return (
    <div className="cv-demo-banner">
      <span className="cv-demo-banner-pill">Demo</span>
      <span className="cv-demo-banner-text">
        You&apos;re viewing a sample workspace. Browse anything you like — uploads, edits, and
        agent actions are disabled.
      </span>
      <Link href="/orgs" className="cv-demo-banner-cta">
        Create your own workspace →
      </Link>
    </div>
  );
}

function ViewerOverlay() {
  const { viewerUri, setViewerUri } = useDashboard();
  if (!viewerUri) return null;
  return <DocumentViewer uri={viewerUri} onClose={() => setViewerUri(null)} />;
}
