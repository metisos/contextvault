"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useDashboard } from "@/contexts/DashboardContext";
import { deptColor, deptLabel, edgeColor, EDGE_DASHED } from "@/lib/depts";
import { parseCtxUri } from "@/lib/types";

// ---- Node model ----------------------------------------------------------

type NodeKind = "dept" | "folder" | "artifact";

interface NodeBase {
  id: string;          // unique across all kinds: "dept:engineering" / "folder:engineering/auth" / "artifact:ctx://..."
  kind: NodeKind;
  label: string;       // display label
  dept: string;        // dept this node belongs to (drives color)
  parentId: string | null;
  // For folders + artifacts, the count of artifacts at-or-below this node — drives the size badge.
  artifactCount: number;
}

interface NodeState extends NodeBase {
  x: number;
  y: number;
  vx: number;
  vy: number;
  fx: number | null;
  fy: number | null;
}

// Construct the full hierarchy from the artifact list. Node IDs are stable
// across renders so the simulation can reuse positions when the visible set
// changes (e.g. on expand/collapse).
function buildHierarchy(
  artifacts: Array<{ uri: string; name: string }>,
): { nodes: NodeBase[]; childrenByParent: Map<string, string[]> } {
  const nodes = new Map<string, NodeBase>();
  const counts = new Map<string, number>();

  function bumpCount(id: string) {
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }

  for (const a of artifacts) {
    const parsed = parseCtxUri(a.uri);
    if (!parsed) continue;
    const dept = parsed.dept;
    const deptId = `dept:${dept}`;

    if (!nodes.has(deptId)) {
      nodes.set(deptId, {
        id: deptId,
        kind: "dept",
        label: deptLabel(dept),
        dept,
        parentId: null,
        artifactCount: 0,
      });
    }
    bumpCount(deptId);

    // Each folder in the chain (engineering/auth, engineering/auth/sessions, …)
    let parentId = deptId;
    for (let i = 0; i < parsed.folders.length; i++) {
      const path = parsed.folders.slice(0, i + 1).join("/");
      const folderId = `folder:${dept}/${path}`;
      if (!nodes.has(folderId)) {
        nodes.set(folderId, {
          id: folderId,
          kind: "folder",
          label: parsed.folders[i],
          dept,
          parentId,
          artifactCount: 0,
        });
      }
      bumpCount(folderId);
      parentId = folderId;
    }

    const artifactId = `artifact:${a.uri}`;
    nodes.set(artifactId, {
      id: artifactId,
      kind: "artifact",
      label: parsed.slug,
      dept,
      parentId,
      artifactCount: 1,
    });
  }

  const arr = Array.from(nodes.values()).map((n) => ({
    ...n,
    artifactCount: counts.get(n.id) ?? n.artifactCount,
  }));

  const childrenByParent = new Map<string, string[]>();
  for (const n of arr) {
    if (n.parentId == null) continue;
    const list = childrenByParent.get(n.parentId) ?? [];
    list.push(n.id);
    childrenByParent.set(n.parentId, list);
  }

  return { nodes: arr, childrenByParent };
}

// Walk up from a hierarchy node id until we find one that's currently visible.
// Used to re-route typed edges whose endpoints are inside a collapsed parent.
function nearestVisibleAncestor(
  id: string,
  nodeMap: Map<string, NodeBase>,
  visible: Set<string>,
): string | null {
  let cur: string | null = id;
  while (cur != null) {
    if (visible.has(cur)) return cur;
    const node = nodeMap.get(cur);
    cur = node?.parentId ?? null;
  }
  return null;
}

// Map a ctx://... URI to its hierarchy node id.
function uriToNodeId(uri: string): string {
  return `artifact:${uri}`;
}

// Visual sizes per kind
function radiusFor(kind: NodeKind): number {
  return kind === "dept" ? 32 : kind === "folder" ? 22 : 18;
}

// ---- Component ----------------------------------------------------------

export function GraphView({ dept }: { dept: string | null }) {
  const { org, artifacts, edges, selectedUri, setSelectedUri } = useDashboard();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1000, h: 700 });

  // Viewport — pan/zoom over a virtual world. Persisted per workspace.
  const [view, setView] = useState<{ tx: number; ty: number; scale: number }>(() => {
    if (typeof window === "undefined") return { tx: 0, ty: 0, scale: 1 };
    try {
      const raw = window.localStorage.getItem(`cv-graph-view-${org.id}`);
      if (raw) {
        const v = JSON.parse(raw);
        if (typeof v?.tx === "number" && typeof v?.ty === "number" && typeof v?.scale === "number") {
          return { tx: v.tx, ty: v.ty, scale: Math.max(0.2, Math.min(3, v.scale)) };
        }
      }
    } catch {}
    return { tx: 0, ty: 0, scale: 1 };
  });
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
    try {
      window.localStorage.setItem(`cv-graph-view-${org.id}`, JSON.stringify(view));
    } catch {}
  }, [view, org.id]);

  // Panning + pinch state. Mutually exclusive with node drag — node circles
  // stopPropagation in their own pointerdown, so canvas pointer events only
  // fire on empty space.
  const [spaceHeld, setSpaceHeld] = useState(false);
  const spaceHeldRef = useRef(false);
  const panRef = useRef<{ startX: number; startY: number; startTx: number; startTy: number } | null>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ dist: number; midX: number; midY: number; scale: number; tx: number; ty: number } | null>(null);

  // Hierarchy is derived from artifacts; recomputed when the artifact set changes.
  const { nodes: hierarchy, childrenByParent } = useMemo(
    () => buildHierarchy(artifacts.map((a) => ({ uri: a.uri, name: a.name }))),
    [artifacts],
  );
  const hierarchyMap = useMemo(
    () => new Map(hierarchy.map((n) => [n.id, n])),
    [hierarchy],
  );

  // Expanded sets — store the node ids that are currently expanded.
  // Default: when the workspace is first loaded, all depts collapsed.
  // When a dept filter is active (sidebar), auto-expand it on first load.
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const set = new Set<string>();
    if (dept) set.add(`dept:${dept}`);
    return set;
  });

  // Re-apply auto-expand when the dept filter changes.
  const lastDeptRef = useRef<string | null>(dept);
  useEffect(() => {
    if (lastDeptRef.current === dept) return;
    lastDeptRef.current = dept;
    if (!dept) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setExpanded((prev) => {
      const next = new Set(prev);
      next.add(`dept:${dept}`);
      return next;
    });
  }, [dept]);

  // Compute the visible node set: all depts (filtered by `dept` prop), plus
  // descendants of any expanded ancestor.
  const visibleNodeIds = useMemo(() => {
    const set = new Set<string>();
    for (const n of hierarchy) {
      if (n.kind === "dept") {
        if (!dept || n.dept === dept) set.add(n.id);
        continue;
      }
      // For non-dept: include if EVERY ancestor up to the dept is expanded
      let cur: NodeBase | undefined = n;
      let ok = true;
      while (cur && cur.parentId) {
        if (!expanded.has(cur.parentId)) {
          ok = false;
          break;
        }
        cur = hierarchyMap.get(cur.parentId);
      }
      if (!ok) continue;
      // And the dept itself must pass the dept filter
      if (dept && cur && cur.dept !== dept) continue;
      set.add(n.id);
    }
    return set;
  }, [hierarchy, hierarchyMap, expanded, dept]);

  // The simulation tracks a position per HIERARCHY node (so dept positions
  // persist when you collapse/re-expand). Visible nodes are a subset.
  const [simNodes, setSimNodes] = useState<Map<string, NodeState> | null>(null);
  const draggingRef = useRef<{ id: string; rect: DOMRect; moved: boolean } | null>(null);
  const alphaRef = useRef(1);
  const lastSigRef = useRef<string>("");

  // Initialize / extend positions when hierarchy changes.
  useEffect(() => {
    if (!size.w || hierarchy.length === 0) return;
    const sig = hierarchy.map((n) => n.id).sort().join("|");
    if (sig === lastSigRef.current && simNodes && simNodes.size === hierarchy.length) return;
    lastSigRef.current = sig;

    const cx = size.w / 2;
    const cy = size.h / 2;
    const ga = Math.PI * (3 - Math.sqrt(5));

    const next = new Map<string, NodeState>();
    let i = 0;
    for (const n of hierarchy) {
      const cached = simNodes?.get(n.id);
      if (cached) {
        next.set(n.id, cached);
        continue;
      }
      // Position new nodes near their parent (if positioned), else on a ring.
      const parent = n.parentId ? next.get(n.parentId) ?? simNodes?.get(n.parentId) : null;
      let x: number;
      let y: number;
      if (parent) {
        const angle = i * ga;
        const r = n.kind === "folder" ? 90 : 70;
        x = parent.x + Math.cos(angle) * r;
        y = parent.y + Math.sin(angle) * r;
      } else {
        // dept ring
        const angle = i * ga;
        const r = Math.min(size.w, size.h) * 0.32;
        x = cx + Math.cos(angle) * r;
        y = cy + Math.sin(angle) * r;
      }
      next.set(n.id, { ...n, x, y, vx: 0, vy: 0, fx: null, fy: null });
      i++;
    }

    // Pre-stabilize fresh layouts (the very first render).
    if (!simNodes) {
      const arr = Array.from(next.values());
      const idx = new Map(arr.map((n, k) => [n.id, k]));
      const area = size.w * size.h;
      const scale = Math.sqrt(area / (1000 * 700));
      const REPEL = 4200 * scale * scale;
      const LINK_LEN = 140 * scale;
      const LINK_K = 0.045;
      const GRAVITY = 0.006;

      let alpha = 1.2;
      for (let iter = 0; iter < 250; iter++) {
        for (let a = 0; a < arr.length; a++) {
          for (let b = a + 1; b < arr.length; b++) {
            const A = arr[a];
            const B = arr[b];
            let dx = B.x - A.x;
            let dy = B.y - A.y;
            let d2 = dx * dx + dy * dy;
            if (d2 < 4) {
              d2 = 4;
              dx = Math.random() - 0.5;
              dy = Math.random() - 0.5;
            }
            const d = Math.sqrt(d2);
            const f = REPEL / d2;
            A.vx -= (dx / d) * f * alpha;
            A.vy -= (dy / d) * f * alpha;
            B.vx += (dx / d) * f * alpha;
            B.vy += (dy / d) * f * alpha;
          }
        }
        // Containment springs (parent ↔ child)
        for (const n of arr) {
          if (!n.parentId) continue;
          const pi = idx.get(n.parentId);
          if (pi == null) continue;
          const P = arr[pi];
          const dx = P.x - n.x;
          const dy = P.y - n.y;
          const d = Math.sqrt(dx * dx + dy * dy) || 1;
          const f = (d - LINK_LEN) * LINK_K;
          n.vx += (dx / d) * f * alpha;
          n.vy += (dy / d) * f * alpha;
          P.vx -= (dx / d) * f * alpha * 0.5;
          P.vy -= (dy / d) * f * alpha * 0.5;
        }
        for (const n of arr) {
          n.vx += (cx - n.x) * GRAVITY * alpha;
          n.vy += (cy - n.y) * GRAVITY * alpha;
          n.vx *= 0.82;
          n.vy *= 0.82;
          n.x += n.vx;
          n.y += n.vy;
          // Soft world bound to guard against numerical drift (no longer
          // viewport-bound — the canvas is virtually infinite).
          n.x = Math.max(-10000, Math.min(10000, n.x));
          n.y = Math.max(-10000, Math.min(10000, n.y));
        }
        alpha *= 0.99;
      }
      for (const n of arr) next.set(n.id, n);
    }

    alphaRef.current = 0.1;
    setSimNodes(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w, size.h, hierarchy]);

  // ResizeObserver to track canvas size
  useEffect(() => {
    if (!wrapRef.current) return;
    const el = wrapRef.current;
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      setSize({ w: width, h: height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Translate the workspace's typed edges into edges between visible nodes.
  // Endpoints whose node is inside a collapsed parent get re-routed to the
  // nearest visible ancestor — so cross-dept relationships still show even
  // when a dept is collapsed.
  const visibleTypedEdges = useMemo(() => {
    const result: Array<{
      sourceId: string;
      targetId: string;
      edge_type: string;
    }> = [];
    for (const e of edges) {
      const srcVisible = nearestVisibleAncestor(uriToNodeId(e.source_uri), hierarchyMap, visibleNodeIds);
      const tgtVisible = nearestVisibleAncestor(uriToNodeId(e.target_uri), hierarchyMap, visibleNodeIds);
      if (!srcVisible || !tgtVisible || srcVisible === tgtVisible) continue;
      result.push({ sourceId: srcVisible, targetId: tgtVisible, edge_type: e.edge_type });
    }
    return result;
  }, [edges, hierarchyMap, visibleNodeIds]);

  // Structural "contains" edges between visible parent-child pairs.
  const visibleContainsEdges = useMemo(() => {
    const result: Array<{ sourceId: string; targetId: string }> = [];
    for (const id of visibleNodeIds) {
      const n = hierarchyMap.get(id);
      if (!n || !n.parentId) continue;
      if (visibleNodeIds.has(n.parentId)) {
        result.push({ sourceId: n.parentId, targetId: id });
      }
    }
    return result;
  }, [visibleNodeIds, hierarchyMap]);

  // Continuous force simulation (over visible nodes only — collapsed nodes are inert)
  useEffect(() => {
    if (!simNodes || !size.w) return;
    let raf = 0;
    const cx = size.w / 2;
    const cy = size.h / 2;

    const tick = () => {
      const alpha = alphaRef.current;
      const next = new Map<string, NodeState>();
      for (const [k, v] of simNodes) next.set(k, { ...v });

      const visibleArr: NodeState[] = [];
      for (const id of visibleNodeIds) {
        const n = next.get(id);
        if (n) visibleArr.push(n);
      }

      const area = size.w * size.h;
      const scale = Math.sqrt(area / (1000 * 700));
      const REPEL = 3800 * scale * scale;
      // Repulsion (pairwise)
      for (let i = 0; i < visibleArr.length; i++) {
        for (let j = i + 1; j < visibleArr.length; j++) {
          const A = visibleArr[i];
          const B = visibleArr[j];
          let dx = B.x - A.x;
          let dy = B.y - A.y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 4) {
            d2 = 4;
            dx = Math.random() - 0.5;
            dy = Math.random() - 0.5;
          }
          const d = Math.sqrt(d2);
          const f = REPEL / d2;
          A.vx -= (dx / d) * f * alpha;
          A.vy -= (dy / d) * f * alpha;
          B.vx += (dx / d) * f * alpha;
          B.vy += (dy / d) * f * alpha;
        }
      }

      // Contains-springs (stronger so children stay near parents)
      const CONTAINS_LEN = 90 * scale;
      const CONTAINS_K = 0.05;
      for (const e of visibleContainsEdges) {
        const A = next.get(e.sourceId);
        const B = next.get(e.targetId);
        if (!A || !B) continue;
        const dx = B.x - A.x;
        const dy = B.y - A.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const f = (d - CONTAINS_LEN) * CONTAINS_K;
        A.vx += (dx / d) * f * alpha;
        A.vy += (dy / d) * f * alpha;
        B.vx -= (dx / d) * f * alpha;
        B.vy -= (dy / d) * f * alpha;
      }

      // Typed-edge springs (weaker — they're informational, not structural)
      const TYPED_LEN = 170 * scale;
      const TYPED_K = 0.02;
      for (const e of visibleTypedEdges) {
        const A = next.get(e.sourceId);
        const B = next.get(e.targetId);
        if (!A || !B) continue;
        const dx = B.x - A.x;
        const dy = B.y - A.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const f = (d - TYPED_LEN) * TYPED_K;
        A.vx += (dx / d) * f * alpha;
        A.vy += (dy / d) * f * alpha;
        B.vx -= (dx / d) * f * alpha;
        B.vy -= (dy / d) * f * alpha;
      }

      // Mild center gravity
      const GRAVITY = 0.006;
      for (const n of visibleArr) {
        n.vx += (cx - n.x) * GRAVITY * alpha;
        n.vy += (cy - n.y) * GRAVITY * alpha;
      }

      for (const n of visibleArr) {
        if (n.fx != null) {
          n.x = n.fx;
          n.y = n.fy!;
          n.vx = 0;
          n.vy = 0;
          continue;
        }
        n.vx *= 0.82;
        n.vy *= 0.82;
        const v2 = n.vx * n.vx + n.vy * n.vy;
        if (v2 > 400) {
          const s = 20 / Math.sqrt(v2);
          n.vx *= s;
          n.vy *= s;
        }
        n.x += n.vx;
        n.y += n.vy;
        // Soft world bound — canvas is virtually infinite via pan/zoom.
        n.x = Math.max(-10000, Math.min(10000, n.x));
        n.y = Math.max(-10000, Math.min(10000, n.y));
      }

      alphaRef.current = Math.max(0.02, alpha * 0.992);
      setSimNodes(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      if (raf) cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w, size.h, simNodes === null, visibleNodeIds, visibleContainsEdges, visibleTypedEdges]);

  // Selection highlight set (current artifact + its hierarchy ancestors)
  const highlightSet = useMemo(() => {
    if (!selectedUri) return null;
    const set = new Set<string>([uriToNodeId(selectedUri)]);
    let cur: NodeBase | undefined = hierarchyMap.get(uriToNodeId(selectedUri));
    while (cur && cur.parentId) {
      set.add(cur.parentId);
      cur = hierarchyMap.get(cur.parentId);
    }
    return set;
  }, [selectedUri, hierarchyMap]);

  // ---- Click / drag handlers ----------------------------------------------

  function toggleExpand(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        // Collapse this and every descendant (stops orphaned-expanded weirdness)
        const stack = [id];
        while (stack.length) {
          const cur = stack.pop()!;
          next.delete(cur);
          const kids = childrenByParent.get(cur);
          if (kids) for (const k of kids) stack.push(k);
        }
      } else {
        next.add(id);
      }
      return next;
    });
    alphaRef.current = 0.5; // kick the simulation
  }

  function expandAll() {
    const set = new Set<string>();
    for (const n of hierarchy) {
      if (n.kind === "dept" || n.kind === "folder") set.add(n.id);
    }
    setExpanded(set);
    alphaRef.current = 0.5;
  }

  function collapseAll() {
    setExpanded(new Set());
    alphaRef.current = 0.5;
  }

  const onPointerDown = (id: string, e: React.PointerEvent<SVGCircleElement>) => {
    e.stopPropagation();
    const svg = e.currentTarget.ownerSVGElement;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    draggingRef.current = { id, rect, moved: false };
    alphaRef.current = 0.6;
    setSimNodes((prev) => {
      if (!prev) return prev;
      const n = prev.get(id);
      if (!n) return prev;
      const next = new Map(prev);
      next.set(id, { ...n, fx: n.x, fy: n.y });
      return next;
    });
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const drag = draggingRef.current;
      if (!drag) return;
      drag.moved = true;
      // Screen → world: subtract the viewport translation, then unscale.
      const v = viewRef.current;
      const x = (e.clientX - drag.rect.left - v.tx) / v.scale;
      const y = (e.clientY - drag.rect.top - v.ty) / v.scale;
      alphaRef.current = 0.5;
      setSimNodes((prev) => {
        if (!prev) return prev;
        const n = prev.get(drag.id);
        if (!n) return prev;
        const next = new Map(prev);
        next.set(drag.id, { ...n, fx: x, fy: y, x, y });
        return next;
      });
    };
    const onUp = (e: PointerEvent) => {
      const drag = draggingRef.current;
      if (drag) {
        if (drag.moved) {
          // Drag finished — leave the node pinned where it was dropped.
          // The simulation respects fx/fy as a hard constraint so the
          // node stays put while related nodes continue to flow around it.
          // Alt-click on the node to release the pin.
          alphaRef.current = 0.05;
        } else if (e.altKey) {
          // Alt-click on a pinned node releases it back to the force layout.
          setSimNodes((prev) => {
            if (!prev) return prev;
            const n = prev.get(drag.id);
            if (!n) return prev;
            const next = new Map(prev);
            next.set(drag.id, { ...n, fx: null, fy: null });
            return next;
          });
          alphaRef.current = 0.4;
        } else {
          // Plain click — release any temporary fx/fy we set on pointer-down
          // (so the node didn't drift mid-tap) and run the click semantics:
          //   dept / folder → toggle expand
          //   artifact      → open in viewer + select for detail panel
          setSimNodes((prev) => {
            if (!prev) return prev;
            const n = prev.get(drag.id);
            if (!n) return prev;
            const next = new Map(prev);
            next.set(drag.id, { ...n, fx: null, fy: null });
            return next;
          });
          const node = hierarchyMap.get(drag.id);
          if (node) {
            if (node.kind === "artifact") {
              // Click selects the node so DetailPanel slides in for inspection.
              // Opening the doc itself is a deliberate second action via the
              // panel's "Open" button — protects against accidental loads.
              const uri = node.id.replace(/^artifact:/, "");
              setSelectedUri(uri);
            } else {
              toggleExpand(node.id);
            }
          }
        }
      }
      draggingRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hierarchyMap]);

  // ---- Pan / zoom: canvas interaction --------------------------------------

  // Space-key held = "pan mode" — clicking and dragging on empty canvas
  // translates the viewport instead of doing nothing. Cursor flips to "grab".
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && !spaceHeldRef.current) {
        // Don't hijack space when an input has focus.
        const t = e.target as HTMLElement | null;
        const tag = t?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || t?.isContentEditable) return;
        spaceHeldRef.current = true;
        setSpaceHeld(true);
        e.preventDefault();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        spaceHeldRef.current = false;
        setSpaceHeld(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  // Canvas pan + pinch. Pointers that land on a node call stopPropagation in
  // onPointerDown (line ~558), so these handlers only fire on empty canvas.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;

    const onDown = (e: PointerEvent) => {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointersRef.current.size === 2) {
        // Two pointers — start a pinch. Compute initial distance + midpoint
        // in screen coords (translated by wrapper rect).
        const rect = wrap.getBoundingClientRect();
        const pts = Array.from(pointersRef.current.values());
        const [a, b] = pts;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const midX = (a.x + b.x) / 2 - rect.left;
        const midY = (a.y + b.y) / 2 - rect.top;
        pinchRef.current = {
          dist,
          midX,
          midY,
          scale: viewRef.current.scale,
          tx: viewRef.current.tx,
          ty: viewRef.current.ty,
        };
        panRef.current = null;
        return;
      }
      if (spaceHeldRef.current) {
        panRef.current = {
          startX: e.clientX,
          startY: e.clientY,
          startTx: viewRef.current.tx,
          startTy: viewRef.current.ty,
        };
        (wrap as HTMLElement).setPointerCapture?.(e.pointerId);
        e.preventDefault();
      }
    };

    const onMove = (e: PointerEvent) => {
      if (pointersRef.current.has(e.pointerId)) {
        pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      const pinch = pinchRef.current;
      if (pinch && pointersRef.current.size >= 2) {
        const pts = Array.from(pointersRef.current.values()).slice(0, 2);
        const [a, b] = pts;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const k = dist / pinch.dist;
        const newScale = Math.max(0.2, Math.min(3, pinch.scale * k));
        const realK = newScale / pinch.scale;
        // Zoom anchored on the initial pinch midpoint, in screen coords.
        const tx = pinch.midX - (pinch.midX - pinch.tx) * realK;
        const ty = pinch.midY - (pinch.midY - pinch.ty) * realK;
        setView({ tx, ty, scale: newScale });
        return;
      }
      const pan = panRef.current;
      if (pan) {
        setView({
          tx: pan.startTx + (e.clientX - pan.startX),
          ty: pan.startTy + (e.clientY - pan.startY),
          scale: viewRef.current.scale,
        });
      }
    };

    const onUp = (e: PointerEvent) => {
      pointersRef.current.delete(e.pointerId);
      if (pointersRef.current.size < 2) pinchRef.current = null;
      if (panRef.current) panRef.current = null;
    };

    // Wheel — ctrl/meta = zoom-to-cursor (also catches macOS pinch which
    // delivers a synthesized ctrlKey wheel event). Otherwise = pan by delta
    // (the natural mapping for trackpad two-finger swipe and mouse wheel).
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = wrap.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const v = viewRef.current;
      if (e.ctrlKey || e.metaKey) {
        const zoom = Math.exp(-e.deltaY * 0.01);
        const newScale = Math.max(0.2, Math.min(3, v.scale * zoom));
        const k = newScale / v.scale;
        setView({
          tx: cx - (cx - v.tx) * k,
          ty: cy - (cy - v.ty) * k,
          scale: newScale,
        });
      } else {
        setView({
          tx: v.tx - e.deltaX,
          ty: v.ty - e.deltaY,
          scale: v.scale,
        });
      }
    };

    wrap.addEventListener("pointerdown", onDown);
    wrap.addEventListener("pointermove", onMove);
    wrap.addEventListener("pointerup", onUp);
    wrap.addEventListener("pointercancel", onUp);
    wrap.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      wrap.removeEventListener("pointerdown", onDown);
      wrap.removeEventListener("pointermove", onMove);
      wrap.removeEventListener("pointerup", onUp);
      wrap.removeEventListener("pointercancel", onUp);
      wrap.removeEventListener("wheel", onWheel);
    };
  }, []);

  function fitToContent() {
    if (!simNodes || visibleNodeIds.size === 0) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const id of visibleNodeIds) {
      const n = simNodes.get(id);
      if (!n) continue;
      const r = radiusFor(n.kind) + 40; // padding for label
      if (n.x - r < minX) minX = n.x - r;
      if (n.y - r < minY) minY = n.y - r;
      if (n.x + r > maxX) maxX = n.x + r;
      if (n.y + r > maxY) maxY = n.y + r;
    }
    if (!isFinite(minX)) return;
    const bboxW = Math.max(1, maxX - minX);
    const bboxH = Math.max(1, maxY - minY);
    const scale = Math.max(0.2, Math.min(3, Math.min(size.w / bboxW, size.h / bboxH) * 0.9));
    const tx = size.w / 2 - ((minX + maxX) / 2) * scale;
    const ty = size.h / 2 - ((minY + maxY) / 2) * scale;
    setView({ tx, ty, scale });
  }

  function resetView() {
    setView({ tx: 0, ty: 0, scale: 1 });
  }

  // ---- Render -------------------------------------------------------------

  if (artifacts.length === 0) {
    return (
      <div ref={wrapRef} style={{ flex: 1, position: "relative", minHeight: 0 }}>
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--text-3)",
            fontSize: 13,
          }}
        >
          No artifacts yet. Upload some to see the graph.
        </div>
      </div>
    );
  }

  if (!simNodes) {
    return <div ref={wrapRef} style={{ flex: 1, position: "relative", minHeight: 0 }} />;
  }

  const distinctEdgeTypes = Array.from(
    new Set(visibleTypedEdges.map((e) => e.edge_type)),
  );
  const visibleNodes = Array.from(visibleNodeIds)
    .map((id) => simNodes.get(id))
    .filter((n): n is NodeState => n != null);

  return (
    <div
      ref={wrapRef}
      style={{
        flex: 1,
        position: "relative",
        minHeight: 0,
        overflow: "hidden",
        cursor: spaceHeld ? "grab" : "default",
        touchAction: "none",
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          backgroundImage: "radial-gradient(circle, var(--grid-dot) 1px, transparent 1px)",
          backgroundSize: `${24 * view.scale}px ${24 * view.scale}px`,
          backgroundPosition: `${view.tx}px ${view.ty}px`,
        }}
      />

      <svg
        width={size.w}
        height={size.h}
        style={{ position: "absolute", inset: 0 }}
        onClick={(e) => {
          // Only clear selection on a clean canvas click — not when the click
          // is the tail end of a pan gesture (panRef would have been set).
          if (e.target === e.currentTarget) setSelectedUri(null);
        }}
      >
        <defs>
          {distinctEdgeTypes.map((type) => (
            <marker
              key={type}
              id={`arrow-${type}`}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" fill={edgeColor(type)} />
            </marker>
          ))}
        </defs>

        {/* Viewport transform — nodes/edges live in world space; this group
            maps world → screen via pan (tx,ty) + zoom (scale). */}
        <g transform={`translate(${view.tx} ${view.ty}) scale(${view.scale})`}>
        {/* Containment edges (parent → child) — soft dotted gray */}
        <g>
          {visibleContainsEdges.map((e, i) => {
            const A = simNodes.get(e.sourceId);
            const B = simNodes.get(e.targetId);
            if (!A || !B) return null;
            return (
              <line
                key={`c${i}`}
                x1={A.x}
                y1={A.y}
                x2={B.x}
                y2={B.y}
                stroke="var(--border-strong)"
                strokeWidth={1}
                strokeDasharray="3 4"
                strokeOpacity={0.55}
                style={{ pointerEvents: "none" }}
              />
            );
          })}
        </g>

        {/* Typed edges */}
        <g>
          {visibleTypedEdges.map((e, i) => {
            const A = simNodes.get(e.sourceId);
            const B = simNodes.get(e.targetId);
            if (!A || !B) return null;
            const isHighlighted =
              highlightSet &&
              (highlightSet.has(e.sourceId) || highlightSet.has(e.targetId));
            const opacity = highlightSet && !isHighlighted ? 0.12 : isHighlighted ? 1 : 0.55;
            const c = edgeColor(e.edge_type);
            const dx = B.x - A.x;
            const dy = B.y - A.y;
            const d = Math.sqrt(dx * dx + dy * dy) || 1;
            const rA = radiusFor(A.kind);
            const rB = radiusFor(B.kind);
            const x1 = A.x + (dx / d) * rA;
            const y1 = A.y + (dy / d) * rA;
            const x2 = B.x - (dx / d) * (rB + 4);
            const y2 = B.y - (dy / d) * (rB + 4);
            return (
              <line
                key={`t${i}`}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={c}
                strokeWidth={isHighlighted ? 1.8 : 1.2}
                strokeOpacity={opacity}
                strokeDasharray={EDGE_DASHED.has(e.edge_type) ? "4 4" : undefined}
                markerEnd={`url(#arrow-${e.edge_type})`}
                style={{ pointerEvents: "none" }}
              />
            );
          })}
        </g>

        {/* Nodes */}
        <g>
          {visibleNodes.map((n) => {
            const c = deptColor(n.dept);
            const r = radiusFor(n.kind);
            const isSelected = selectedUri ? n.id === uriToNodeId(selectedUri) : false;
            const isExpanded = expanded.has(n.id);
            const dimmed = highlightSet && !highlightSet.has(n.id);
            const opacity = dimmed ? 0.18 : 1;
            const fill =
              n.kind === "dept"
                ? `${c}1f` // 12% alpha hex
                : n.kind === "folder"
                ? `${c}14` // 8% alpha hex
                : "var(--node-bg)";
            const initial =
              n.kind === "dept"
                ? n.dept[0]?.toUpperCase() || "·"
                : n.kind === "folder"
                ? "/"
                : (n.label[0] || "·").toUpperCase();
            return (
              <g
                key={n.id}
                transform={`translate(${n.x},${n.y})`}
                style={{ opacity, transition: "opacity 200ms" }}
              >
                {isSelected && (
                  <circle r={r + 14} fill={c} fillOpacity={0.18} />
                )}
                <circle
                  r={r}
                  fill={fill}
                  stroke={c}
                  strokeWidth={isSelected ? 2.4 : isExpanded ? 1.8 : 1.4}
                  style={{ cursor: "grab" }}
                  onPointerDown={(e) => onPointerDown(n.id, e)}
                />
                {/* Center label: dept letter / folder slash / artifact letter */}
                <text
                  textAnchor="middle"
                  y={n.kind === "dept" ? 4 : n.kind === "folder" ? 4 : 5}
                  fontFamily="var(--font-ui)"
                  fontSize={n.kind === "dept" ? 18 : n.kind === "folder" ? 14 : 13}
                  fontWeight={n.kind === "dept" ? 700 : 600}
                  fill={c}
                  style={{ pointerEvents: "none", userSelect: "none" }}
                >
                  {initial}
                </text>
                {/* Expand / collapse caret on dept + folder nodes */}
                {(n.kind === "dept" || n.kind === "folder") && (
                  <g transform={`translate(${r - 8},${-r + 8})`} style={{ pointerEvents: "none" }}>
                    <circle r={6} fill="var(--bg-2)" stroke={c} strokeWidth={1} />
                    <text
                      x={0}
                      y={3}
                      textAnchor="middle"
                      fontFamily="var(--font-mono)"
                      fontSize={9}
                      fontWeight={600}
                      fill={c}
                    >
                      {isExpanded ? "−" : "+"}
                    </text>
                  </g>
                )}
                {/* Label below — name + count for non-artifact, slug for artifact */}
                <text
                  textAnchor="middle"
                  y={r + (n.kind === "dept" ? 18 : 16)}
                  fontFamily={n.kind === "artifact" ? "var(--font-mono)" : "var(--font-ui)"}
                  fontSize={n.kind === "dept" ? 12 : n.kind === "folder" ? 11 : 10.5}
                  fontWeight={n.kind === "dept" ? 600 : 500}
                  fill={isSelected ? "var(--text-1)" : "var(--text-2)"}
                  style={{ pointerEvents: "none", userSelect: "none" }}
                >
                  {n.kind === "artifact"
                    ? n.label.length > 22
                      ? n.label.slice(0, 21) + "…"
                      : n.label
                    : n.label.length > 18
                    ? n.label.slice(0, 17) + "…"
                    : n.label}
                </text>
                {n.kind !== "artifact" && (
                  <text
                    textAnchor="middle"
                    y={r + (n.kind === "dept" ? 32 : 28)}
                    fontFamily="var(--font-mono)"
                    fontSize={9.5}
                    fill="var(--text-4)"
                    style={{ pointerEvents: "none", userSelect: "none" }}
                  >
                    {n.artifactCount} {n.artifactCount === 1 ? "artifact" : "artifacts"}
                  </text>
                )}
              </g>
            );
          })}
        </g>
        </g>
      </svg>

      {/* Toolbar (top-right) */}
      <div
        style={{
          position: "absolute",
          right: 16,
          top: 14,
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "5px 8px",
          background: "var(--legend-bg)",
          backdropFilter: "blur(6px)",
          border: "1px solid var(--border)",
          borderRadius: 4,
          boxShadow: "var(--shadow-sm)",
          fontFamily: "var(--font-mono)",
          fontSize: 11,
          color: "var(--text-3)",
        }}
      >
        <span>
          {visibleNodes.length} visible · {artifacts.length} files
        </span>
        <span style={{ color: "var(--text-5)" }}>·</span>
        <button
          className="cv-btn cv-btn-ghost"
          style={{ fontSize: 11, padding: "2px 7px" }}
          onClick={expandAll}
          title="Expand every department and folder"
        >
          Expand all
        </button>
        <button
          className="cv-btn cv-btn-ghost"
          style={{ fontSize: 11, padding: "2px 7px" }}
          onClick={collapseAll}
          title="Collapse to departments only"
          disabled={expanded.size === 0}
        >
          Collapse all
        </button>
        <span style={{ color: "var(--text-5)" }}>·</span>
        <button
          className="cv-btn cv-btn-ghost"
          style={{ fontSize: 11, padding: "2px 7px" }}
          onClick={fitToContent}
          title="Frame all visible nodes"
        >
          Fit
        </button>
        <button
          className="cv-btn cv-btn-ghost"
          style={{ fontSize: 11, padding: "2px 7px" }}
          onClick={resetView}
          title="Reset pan and zoom"
          disabled={view.tx === 0 && view.ty === 0 && view.scale === 1}
        >
          Reset
        </button>
      </div>

      {/* Pan/zoom hint (bottom-right) */}
      <div
        style={{
          position: "absolute",
          right: 16,
          bottom: 16,
          padding: "4px 8px",
          background: "var(--legend-bg)",
          backdropFilter: "blur(6px)",
          border: "1px solid var(--border)",
          borderRadius: 4,
          fontFamily: "var(--font-mono)",
          fontSize: 10,
          color: "var(--text-4)",
          pointerEvents: "none",
        }}
      >
        space-drag pan · ⌘-wheel zoom · pinch
      </div>

      {/* Edge legend (bottom-left) */}
      {distinctEdgeTypes.length > 0 && (
        <div
          style={{
            position: "absolute",
            left: 20,
            bottom: 16,
            display: "flex",
            flexWrap: "wrap",
            gap: "10px 16px",
            padding: "10px 14px",
            background: "var(--legend-bg)",
            backdropFilter: "blur(6px)",
            border: "1px solid var(--border)",
            borderRadius: 4,
            fontFamily: "var(--font-mono)",
            fontSize: 10.5,
            color: "var(--text-2)",
            maxWidth: "calc(100% - 40px)",
            boxShadow: "var(--shadow-sm)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <svg width={22} height={6}>
              <line
                x1={0}
                y1={3}
                x2={22}
                y2={3}
                stroke="var(--border-strong)"
                strokeWidth={1}
                strokeDasharray="3 4"
                strokeOpacity={0.7}
              />
            </svg>
            contains
          </div>
          {distinctEdgeTypes.map((type) => (
            <div key={type} style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <svg width={22} height={6}>
                <line
                  x1={0}
                  y1={3}
                  x2={22}
                  y2={3}
                  stroke={edgeColor(type)}
                  strokeWidth={1.5}
                  strokeDasharray={EDGE_DASHED.has(type) ? "3 3" : undefined}
                />
              </svg>
              {type}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
