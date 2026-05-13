# PLAN — Infinite graph canvas + click-to-inspect

**Status:** Draft, awaiting sign-off
**Scope:** `proto/web/components/dashboard/views/GraphView.tsx` only. No daemon changes, no schema changes, no new deps.

## Motivation

Two UX problems in the current Workspace → Graph view:

1. **Nodes can't be moved beyond the viewport.** Force-sim clamps positions to `[padX, size.w − padX] × [padY, size.h − padY − 80]` on every tick (`GraphView.tsx:463-464`), and the drag handler reads raw screen coords relative to the SVG rect (`GraphView.tsx:548-549`). So "drag this group to the right" hits a hard wall at the viewport edge — there is no "right" to drag to.
2. **Clicking an artifact node jumps straight to the document viewer**, skipping the metadata inspector (`GraphView.tsx:595-598` calls both `setSelectedUri` and `setViewerUri`). The user wanted: click node → DetailPanel opens for inspection → user clicks "Open" to actually load the doc.

## Approach

### Part A — Pan/zoom infinite canvas

Adopt the standard Figma/Miro pattern. Nodes live in a virtual world; the SVG viewport is a window onto it.

**Viewport state** (one new piece of `useState`):
```ts
const [view, setView] = useState({ tx: 0, ty: 0, scale: 1 });
```

**Render transform.** Wrap the existing `<g>` groups for containment edges, typed edges, and nodes in one outer group:
```tsx
<g transform={`translate(${view.tx} ${view.ty}) scale(${view.scale})`}>
  {/* existing containment edges, typed edges, nodes — unchanged */}
</g>
```
Background dot grid moves with `backgroundPosition: ${view.tx}px ${view.ty}px` so panning looks continuous. (Zoom on the grid is optional; ignoring it for v1 keeps the dots a stable reference frame.)

**Pan trigger.** Space-key-held + mouse drag on empty canvas. Why space-drag over middle-drag or wheel-pan:
- Wheel is reserved for zoom (the strong convention — fighting it costs us users).
- Middle-button drag is invisible on trackpads.
- Space-drag is the Figma/Photoshop pattern; discoverable via a one-line hint in the toolbar.

Implementation: track `spaceHeld` via `keydown`/`keyup`. When `spaceHeld && pointerDown && !drag.node` → update `view.tx/ty` on pointermove.

**Zoom trigger.** Wheel = zoom toward cursor. Math:
```
const z = e.deltaY < 0 ? 1.1 : 1/1.1;
const newScale = clamp(view.scale * z, 0.2, 3);
const k = newScale / view.scale;
const cx = e.clientX - rect.left;
const cy = e.clientY - rect.top;
const tx = cx - (cx - view.tx) * k;
const ty = cy - (cy - view.ty) * k;
```
`preventDefault()` on the wheel handler to stop page scroll. Scale clamp range `[0.2, 3]` covers "see the whole org" and "label-readable on artifact nodes."

**Drag coordinate conversion.** The drag handler currently writes raw screen coords into `fx/fy`. Change to:
```ts
const worldX = (e.clientX - drag.rect.left - view.tx) / view.scale;
const worldY = (e.clientY - drag.rect.top - view.ty) / view.scale;
```
The force sim and edge routing already work in world coords — they don't change.

**Loosen clamps.** Replace the per-tick clamp with a wide soft bound (±10,000 world units) just to keep runaway nodes from numerical drift:
```ts
n.x = Math.max(-10000, Math.min(10000, n.x));
n.y = Math.max(-10000, Math.min(10000, n.y));
```
Drop the `overflow: "hidden"` so SVG content can render past the wrapper if needed (the transform handles the actual clipping). Or keep it — either is fine; the SVG itself bounds rendering. Keep for now.

**Toolbar additions:**
- **Fit** — compute bbox of visible nodes, pick `scale = min(w/bboxW, h/bboxH) * 0.9`, center.
- **Reset** — `{tx:0, ty:0, scale:1}`.
- One-line hint: `Space-drag to pan · Wheel to zoom` in the toolbar's `<span style={{ color: var(--text-5) }}>`.

**Open questions for sign-off:**
1. **Persist viewport per-workspace?** Trivial — `localStorage` keyed on `cv-graph-view-{orgId}`. Recommend yes; it preserves spatial memory across sessions.
2. **Two-finger trackpad pan** (wheel events with `ctrlKey === false` from macOS gesture) — handle as pan instead of zoom? Standard but adds branching. Recommend yes, since 90% of users are on trackpads.
3. **Touch / pinch-zoom** — out of scope for v1?

### Part B — Click artifact → DetailPanel, not viewer

`GraphView.tsx:594-602` runs on plain-click (no drag, no alt). Today:
```ts
if (node.kind === "artifact") {
  const uri = node.id.replace(/^artifact:/, "");
  setSelectedUri(uri);
  setViewerUri(uri);   // ← drop this
}
```
Remove `setViewerUri(uri)`. The DetailPanel already has a primary **Open** button (`DetailPanel.tsx:83-90`) that calls `setViewerUri(a.uri)`. So the flow becomes: click node → metadata panel slides in → "Open" → viewer.

No other call sites affected. `FilesView` already opens DetailPanel-first on row click (verify during impl).

## Files touched

- `proto/web/components/dashboard/views/GraphView.tsx` — pan/zoom logic, drag conversion, clamp loosening, toolbar buttons, click-handler change.

That's it. No CSS additions strictly required (toolbar buttons reuse `cv-btn cv-btn-ghost`).

## Risk

- **react-hooks/set-state-in-effect** in Next 16 — if we add a `useEffect` that hydrates `view` from localStorage on mount, it needs the same disable-line treatment as the existing `setExpanded` block at line 167.
- **SSR mismatch** — `localStorage` access must be gated `typeof window !== "undefined"` in initial state if we read it synchronously, or done in `useEffect`. Standard.
- **Force-sim alpha** — when zoomed out, repel force feels weaker because it's measured in world units. Probably fine; verify on the demo org's 100-artifact view.
- **Empty-state path** still bypasses the SVG entirely (`GraphView.tsx:618-635`). Unchanged.

## Smoke checklist (no build, no push — manual only per request)

- [ ] Drag a node 1000px to the right of the viewport edge — it stays where dropped, viewport pans to follow only on explicit pan.
- [ ] Wheel-zoom in/out on the cursor — the point under the cursor stays put.
- [ ] Space-drag on empty canvas — pans. Space-drag on a node — drags the node (existing behavior wins).
- [ ] Click an artifact node — DetailPanel opens, viewer does NOT.
- [ ] Click "Open" in DetailPanel — viewer opens.
- [ ] Click a dept/folder node — still toggles expand (unchanged).
- [ ] Alt-click a pinned node — releases pin (unchanged).
- [ ] Fit + Reset toolbar buttons frame / center the graph correctly.
- [ ] Demo org (100 artifacts, isDemo: true) — pan/zoom works; write affordances still hidden.

## Out of scope

- Minimap.
- Persisted node positions per-workspace (today they reset on browser reload — separate, larger change).
- Touch / pinch.
- "Auto-frame on filter change" — could be nice but adds animation infra.
