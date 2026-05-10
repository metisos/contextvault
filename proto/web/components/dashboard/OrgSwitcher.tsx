"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { orgs as orgsApi } from "@/lib/api";
import type { Org } from "@/lib/types";

function glyph(name: string) {
  return (name || "??").trim().slice(0, 2).toUpperCase();
}

export function OrgSwitcher({ active }: { active: Org }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [orgs, setOrgs] = useState<Org[] | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || orgs) return;
    orgsApi.list().then((r) => setOrgs(r.orgs)).catch(() => setOrgs([]));
  }, [open, orgs]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  return (
    <div className="cv-org-switcher" ref={wrapRef}>
      <button className="cv-org-button" onClick={() => setOpen((o) => !o)}>
        <span className="cv-org-glyph">{glyph(active.name)}</span>
        <span style={{ minWidth: 0, overflow: "hidden" }}>
          <div className="cv-org-name" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {active.name}
          </div>
          <div className="cv-org-plan">
            {active.isDemo ? "demo · read-only" : "owner"}
          </div>
        </span>
        <svg className="cv-org-caret" width="10" height="10" viewBox="0 0 10 10" fill="none">
          <path d="M2.5 4L5 6.5L7.5 4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div className="cv-org-menu">
          {orgs == null ? (
            <div style={{ padding: 12, fontSize: 12, color: "var(--text-3)" }}>Loading…</div>
          ) : (
            <>
              {orgs.map((o) => (
                <Link
                  key={o.id}
                  href={`/orgs/${o.id}/workspace`}
                  className={`cv-org-menu-item ${o.id === active.id ? "active" : ""}`}
                  onClick={() => setOpen(false)}
                >
                  <span className="cv-org-glyph">{glyph(o.name)}</span>
                  <span style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 500, fontSize: 12.5 }}>{o.name}</div>
                    <div className="cv-org-menu-item-meta">
                      {o.isDemo ? "demo · read-only" : (o.myRole === "owner" ? "owner" : "member")}
                    </div>
                  </span>
                  {o.id === active.id && (
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                      <path d="M2.5 6L5 8.5L9.5 3.5" stroke="var(--accent-text)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </Link>
              ))}
              <div className="cv-org-menu-divider" />
              <button
                className="cv-org-menu-action"
                onClick={() => {
                  setOpen(false);
                  router.push("/orgs");
                }}
              >
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                  <path
                    d="M7.5 2.5L4 6L7.5 9.5"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                All workspaces
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
