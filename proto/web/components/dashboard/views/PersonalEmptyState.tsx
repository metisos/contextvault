"use client";

// Personal vault first-run experience. Shows a friendly panel inviting the
// user to seed a handful of starter spaces (notes, inbox, drafts, projects,
// reading). Each space is created as a `welcome.md` artifact so the folder
// shows up in the catalog + sidebar. The user can delete what they don't
// want; nothing here is sticky.

import { useState } from "react";
import { useDashboard } from "@/contexts/DashboardContext";
import { artifacts as artifactsApi, ApiError } from "@/lib/api";

interface Starter {
  /** First-segment folder (becomes the "space" name in the sidebar). */
  space: string;
  /** Glyph shown on the row — single unicode char. */
  glyph: string;
  /** What this space is for, in human language. */
  tagline: string;
  /** Body of the welcome.md artifact, gives the model + the user a hook. */
  welcomeBody: string;
}

const STARTERS: Starter[] = [
  {
    space: "inbox",
    glyph: "↘",
    tagline: "Quick captures — paste here, sort later",
    welcomeBody:
      "# Inbox\n\nDrop anything here — links you'll read later, half-thoughts, ideas, screenshots.\n" +
      "Triage in batches: move keepers to `notes/` or `projects/`, delete the rest.\n",
  },
  {
    space: "notes",
    glyph: "✎",
    tagline: "Permanent notes, journal entries, learning",
    welcomeBody:
      "# Notes\n\nLong-form thinking lives here. One topic per file.\n" +
      "Good notes are short, in your own words, and link to other notes.\n",
  },
  {
    space: "drafts",
    glyph: "✱",
    tagline: "Work in progress — essays, replies, plans",
    welcomeBody:
      "# Drafts\n\nUnfinished writing — emails you're composing, blog posts, " +
      "proposals. Promote to `notes/` or send when ready.\n",
  },
  {
    space: "projects",
    glyph: "▢",
    tagline: "Active personal projects",
    welcomeBody:
      "# Projects\n\nOne folder per active project. Plans, status notes, " +
      "decisions, follow-ups all live with the work.\n",
  },
  {
    space: "reading",
    glyph: "❑",
    tagline: "Saved articles, books, longform",
    welcomeBody:
      "# Reading\n\nArticles + books worth keeping. Paste the URL on top, " +
      "your notes underneath. Comes in handy when an agent asks 'what did " +
      "you read about X recently?'\n",
  },
];

export function PersonalEmptyState() {
  const { org, refresh } = useDashboard();
  const [seeding, setSeeding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function seed() {
    setSeeding(true);
    setError(null);
    try {
      // Best-effort sequential creates. Each artifact lands under the
      // workspace's ctx:// namespace at {space}/welcome.md. Conflicts on
      // re-run are tolerated (we only land here if the catalog was empty,
      // so conflicts mean concurrent seeding — let it succeed).
      for (const s of STARTERS) {
        const uri = `ctx://${org.id}/${s.space}/welcome.md`;
        try {
          await artifactsApi.create(org.id, {
            uri,
            name: "welcome.md",
            content_type: "text/markdown",
            content: s.welcomeBody,
            summary: `Starter space: ${s.space}`,
          });
        } catch (e) {
          // Tolerate 409 conflict — the space already exists.
          if (e instanceof ApiError && e.status === 409) continue;
          throw e;
        }
      }
      // Pull the catalog so the new spaces immediately appear in the sidebar.
      await refresh();
    } catch (e) {
      setError(
        e instanceof ApiError
          ? `${e.code} (${e.status})`
          : (e as Error).message,
      );
    } finally {
      setSeeding(false);
    }
  }

  return (
    <div className="cv-personal-empty">
      <div className="cv-personal-empty-inner">
        <div className="cv-eyebrow">
          <span className="dot" /> Personal vault · empty
        </div>
        <h2 className="cv-h-display-sm" style={{ margin: "8px 0 6px", fontSize: 40 }}>
          A clean slate, <em>just for you</em>.
        </h2>
        <p
          style={{
            fontFamily: "var(--font-body)",
            fontSize: 15,
            color: "var(--text-3)",
            lineHeight: 1.55,
            maxWidth: 540,
            margin: "0 0 28px",
          }}
        >
          You can start by uploading files, or seed your vault with a handful of
          starter spaces. Each one&apos;s a single welcome note in a named folder —
          delete what you don&apos;t need; the structure is yours.
        </p>

        <div className="cv-personal-starter-list">
          {STARTERS.map((s) => (
            <div key={s.space} className="cv-personal-starter">
              <span className="cv-personal-starter-glyph">{s.glyph}</span>
              <div className="cv-personal-starter-text">
                <div className="cv-personal-starter-name">{s.space}/</div>
                <div className="cv-personal-starter-tagline">{s.tagline}</div>
              </div>
            </div>
          ))}
        </div>

        {error && (
          <div className="cv-error" style={{ margin: "16px 0 0" }}>
            {error}
          </div>
        )}

        <div style={{ display: "flex", gap: 10, marginTop: 24, alignItems: "center" }}>
          <button
            className="cv-btn-ink"
            onClick={seed}
            disabled={seeding}
          >
            {seeding ? "Setting up…" : "Set up starter spaces"}
          </button>
          <span
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 11,
              color: "var(--text-4)",
            }}
          >
            or skip and create your own
          </span>
        </div>
      </div>
    </div>
  );
}
