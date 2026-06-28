# Plan — Uniform editorial aesthetic across the app

**Status:** Draft, awaiting sign-off
**Owner:** Christian
**Date:** 2026-05-11

---

## Why

The landing page (cream + dark ink + Instrument Serif accents + terminal panel
+ "Powered by MetisOS" mark) reads like a polished product. Cross the auth
boundary and the rest of the app — lobby, dashboard, admin — feels generic
by comparison: too much cream-on-cream, no serif voice, no display rhythm.
The accent (tan `#c89b6a`) disappears against the cream background because
nothing dark anchors it.

Goal: lift the landing's visual vocabulary into the whole app so the
product feels like one thing from welcome.html → dashboard → settings.

---

## What "the landing page look" actually is

Reading it apart so we can port it deliberately rather than vibe-copy:

| Element                | Spec                                                                |
| ---------------------- | ------------------------------------------------------------------- |
| Page bg                | `#fbfaf7` cream                                                     |
| Ink (primary CTA, logo)| `#1c1917` near-black                                                |
| Accent                 | `#c89b6a` tan, used sparingly — eyebrow dot, italic accents, hovers |
| Body font              | Inter, 400/500/600                                                  |
| Editorial font         | Instrument Serif, normal + italic — for H1, display numerals, italic emphasis |
| Mono                   | JetBrains Mono — terminal panel + meta strings                      |
| Eyebrow line           | `STATUS · v0.1.0 · Apache-2.0` w/ dot, mono, uppercase, letter-spaced |
| H1                     | Instrument Serif, ~64px, `text-wrap: balance`, italic emphasis on key noun |
| Stats triple           | Big serif numeral (~48px) over a mono caption                       |
| Terminal panel         | `#1c1917` bg, cream text, mono, faux prompt, real commands          |
| Footer mark            | "Powered by MetisOS" — square M tile + serif italic                 |
| Side padding           | 56px nav/footer, 1640px hero cap                                    |

---

## Surfaces that need to change

In rough order of user-impact:

1. **Lobby** (`/orgs`) — front door after sign-in, currently sparse
2. **Dashboard chrome** (header, side nav, status pills) — most-used surface
3. **Workspace views** (Workspace, Graph, Activity, Import, Admin) — interior
4. **Auth pages** (sign in, accept invite) — first impression
5. **Admin tabs + settings** — least frequent

Items 4 + 5 are basically free once the design tokens are unified.

---

## Plan

### Phase A — Design system pass (no UX change yet)

Goal: get tokens + typography + helpers in place so subsequent phases just
swap class names rather than re-deriving the look each time.

- A.1 — Add `--font-display` (Instrument Serif), `--font-body` (Inter)
        as first-class tokens. Keep `--font-ui` (DM Sans) for tabular UI
        chrome where Inter feels too prose-y.
- A.2 — Add helper classes in `globals.css`:
        `.cv-eyebrow`, `.cv-h-display`, `.cv-stat-numeral`,
        `.cv-terminal-panel`, `.cv-mark-metis`. Each is one-purpose,
        ports the landing's exact rules.
- A.3 — Pull dark `#1c1917` into a token (`--ink`) and dark-on-cream
        button variant (`cv-btn-ink`) so primary CTAs match the landing's
        "Start free →" pill.
- A.4 — Audit hardcoded blue/slate hex values dashboard-wide (the
        remaining `#060a12`, etc.) and route everything through tokens.

Phase A ships with zero visible change beyond a couple of buttons; safe.

### Phase B — Lobby redesign

Anchored in landing language. Mock:

```
┌─────────────────────────────────────────────────────────────────┐
│  [cv] Context Vault                       cjohnson@…  ⚙  Sign out│
├─────────────────────────────────────────────────────────────────┤
│  WORKSPACES · 1 · DEMO READY                                    │
│                                                                  │
│  Welcome back,                          ┌─────────────────────┐ │
│  Christian.                             │ cjohnson@metisos.co │ │
│  (serif italic on name)                 │ ─────────────────── │ │
│                                         │ $ cv ls             │ │
│  ┌───────────────┐  ┌───────────────┐   │ ws-mgper1n8-…       │ │
│  │ MW    Owner   │  │ + New         │   │ helios (demo)       │ │
│  │ My Workspace  │  │ workspace     │   │                     │ │
│  │ 5 / 2 / 1     │  │               │   │ $ _                 │ │
│  └───────────────┘  └───────────────┘   └─────────────────────┘ │
│                                                                  │
│  ── Try Context Vault ──────────────────────────────────────    │
│  Helios Robotics · 100 artifacts · 5 depts · 71 edges → demo    │
│                                                                  │
│  contextvault.metisos.co · Apache-2.0       [M] Powered by Metis│
└─────────────────────────────────────────────────────────────────┘
```

Concrete changes:
- B.1 — Header matches landing nav exactly (same logo+wordmark, same
        right-cluster sizing). Settings gear lands between email and Sign out.
- B.2 — Greeting becomes a display H1 with italic on the first name.
        Eyebrow line above it (mono, uppercase: `WORKSPACES · N · DEMO READY`).
- B.3 — Right column: a dark terminal panel showing the user's actual
        recent `cv` activity (or, if none, a sample). Mirrors the
        landing's terminal — same dark ink, same mono, same chrome.
- B.4 — Workspace cards: tighter, serif numerals for the count, "Owner"
        badge restyled as a small uppercase mono chip (landing-style).
- B.5 — Demo block becomes a single horizontal row with the same
        editorial rhythm, not a separate "card" with a different look.
- B.6 — Footer matches landing footer 1:1.

### Phase C — Dashboard chrome

The view that gets the most eyeballs. Goal: looks like a continuation of
the lobby, not a tool that opened.

- C.1 — Header reuses the lobby/landing nav. Wordmark + workspace
        breadcrumb in landing style (`org / metis-corp`).
- C.2 — Status pills (e.g. "5/5 operators online") restyled as
        landing-style eyebrows: mono, uppercase, dot prefix.
- C.3 — View titles inside each tab become serif display H2, not the
        current DM Sans bold.
- C.4 — Side nav: cream bg, ink labels, mono section headers
        (DEPARTMENTS, AGENTS), tan active indicator (left bar).
- C.5 — Primary CTAs across all views (Push, Invite, Create, Save)
        adopt `cv-btn-ink` so the dark color anchors each view.

### Phase D — Settings page

New surface — does not exist today. Lives at `/settings`, reachable
from the gear in lobby header and a profile menu in dashboard header.

- D.1 — Sections: Profile · Theme · Notifications · API Keys (personal) · Sessions
- D.2 — Theme section: mode toggle, accent picker, density,
        font (DM Sans / Plex). Mirrors the existing ThemeProvider
        already wired in dashboard.
- D.3 — Profile: name (Firebase displayName), email (read-only),
        avatar (uploaded blob → `users/{uid}/avatar`).
- D.4 — API Keys (personal): tokens scoped to the user, not a workspace.
        Stub for now if there's no use yet — render an empty state pointing
        at workspace keys.
- D.5 — Sessions: list Firebase sessions, "sign out everywhere" button.

### Phase E — Auth + edge surfaces

- E.1 — Sign-in page: match landing's editorial hero half + dark
        right panel (today it's an unstyled centered form).
- E.2 — Accept-invite landing: same editorial framing.
- E.3 — Workspace switcher (when present): same eyebrow + mono chips.

### Phase F — Cleanup

- F.1 — Delete legacy `cv-lobby-*` styles superseded by helpers.
- F.2 — Visual regression pass: every screen at light + dark.
- F.3 — Update README / `docs/SCREENSHOTS.md` (if exists).

---

## Out of scope (deliberately)

- New features — this is purely visual unification.
- Mobile responsive — landing is desktop-only today; we keep parity.
- Animations — landing has none, keep it that way.
- Dashboard view internals (graph, activity feed) — chrome only this pass.

---

## Risk / open questions

1. **DM Sans vs Inter**: today the dashboard is DM Sans. Inter for body
   on the landing. Should we standardize on Inter for everything, or
   keep DM Sans for table-heavy UI (data feels tighter)?
   — **Recommendation:** Inter for prose, DM Sans for tabular chrome.
   Cleaner than picking one font.
2. **Settings vs Admin overlap**: workspace-level admin (members, API
   keys) already exists under `/orgs/[id]/admin`. User-level settings
   would be a new `/settings`. Keep both? Yes — they're scoped differently.
3. **Terminal panel content on lobby**: do we run live commands against
   the daemon for the signed-in user, or just static sample? Live is
   nicer but adds an SSE dep for the lobby route. Static for v1.

---

## Phasing recommendation

Ship A → B as one batch (the lobby pass demands the design system).
Then C separately. D + E + F can interleave.

A+B is ~1 focused session. C is similar.

---

## Sign-off needed on

- [ ] Overall direction (port landing aesthetic to the rest of the app)
- [ ] Phase A scope (token + helper pass, no UX change)
- [ ] Phase B lobby mock (above)
- [ ] DM Sans vs Inter resolution (recommendation: split by role)
- [ ] Terminal panel static-vs-live (recommendation: static v1)
- [ ] Whether to keep the existing dashboard ThemeToggle widget visible
      in the header once Settings page exists (recommendation: drop the
      header toggle in favor of Settings → Theme to reduce chrome)

Once these are settled, I'll start with Phase A.
