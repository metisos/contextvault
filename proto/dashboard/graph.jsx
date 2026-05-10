// Force-directed graph view for Context Vault

const { useEffect, useRef, useState, useMemo } = React;

function GraphView({ selectedId, setSelectedId, domainFilter }) {
  const D = window.CV_DATA;
  const wrapRef = useRef(null);
  const [size, setSize] = useState({ w: 1000, h: 700 });
  const [nodes, setNodes] = useState(null);
  const draggingRef = useRef(null);
  const alphaRef = useRef(1);

  useEffect(() => {
    if (!wrapRef.current) return;
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      setSize({ w: width, h: height });
    });
    ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, []);

  // Initial node positions + pre-stabilize
  useEffect(() => {
    if (nodes || !size.w) return;
    const cx = size.w / 2, cy = size.h / 2;
    // Use two concentric rings + golden-angle spread to avoid initial bunching
    const ga = Math.PI * (3 - Math.sqrt(5));
    const rOuter = Math.min(size.w, size.h) * 0.42;
    const rInner = Math.min(size.w, size.h) * 0.22;
    let init = D.artifacts.map((a, i) => {
      const angle = i * ga;
      const r = i % 2 === 0 ? rOuter : rInner;
      return {
        id: a.id,
        x: cx + Math.cos(angle) * r,
        y: cy + Math.sin(angle) * r,
        vx: 0, vy: 0,
        fx: null, fy: null,
      };
    });

    // Scale forces to canvas area
    const area = size.w * size.h;
    const scale = Math.sqrt(area / (1000 * 700));
    const REPEL = 4200 * scale * scale;
    const LINK_LEN = 170 * scale;
    const LINK_K = 0.035;
    const GRAVITY = 0.006;

    // Pre-stabilize: 300 iterations before rendering
    let alpha = 1.2;
    const idIndex = new Map(init.map((n, i) => [n.id, i]));
    for (let iter = 0; iter < 300; iter++) {
      for (let i = 0; i < init.length; i++) {
        for (let j = i + 1; j < init.length; j++) {
          const a = init[i], b = init[j];
          let dx = b.x - a.x, dy = b.y - a.y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 4) { d2 = 4; dx = (Math.random() - 0.5); dy = (Math.random() - 0.5); }
          const d = Math.sqrt(d2);
          const f = REPEL / d2;
          a.vx -= (dx / d) * f * alpha; a.vy -= (dy / d) * f * alpha;
          b.vx += (dx / d) * f * alpha; b.vy += (dy / d) * f * alpha;
        }
      }
      for (const e of D.edges) {
        const a = init[idIndex.get(e.source)], b = init[idIndex.get(e.target)];
        const dx = b.x - a.x, dy = b.y - a.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const f = (d - LINK_LEN) * LINK_K;
        a.vx += (dx / d) * f * alpha; a.vy += (dy / d) * f * alpha;
        b.vx -= (dx / d) * f * alpha; b.vy -= (dy / d) * f * alpha;
      }
      for (const n of init) {
        n.vx += (cx - n.x) * GRAVITY * alpha;
        n.vy += (cy - n.y) * GRAVITY * alpha;
        n.vx *= 0.82; n.vy *= 0.82;
        n.x += n.vx; n.y += n.vy;
        n.x = Math.max(90, Math.min(size.w - 90, n.x));
        n.y = Math.max(60, Math.min(size.h - 150, n.y));
      }
      alpha *= 0.99;
    }

    // Stash params for runtime tick
    alphaRef.current = 0.05;
    setNodes(init);
  }, [size.w, size.h]);

  // Force simulation — runs continuously, alpha resets on interaction
  useEffect(() => {
    if (!nodes || !size.w) return;
    let raf;
    const cx = size.w / 2, cy = size.h / 2;

    const tick = () => {
      const alpha = alphaRef.current;
      // Keep ticking even at very low alpha so dragging always works.
      // Below 0.02, do barely-perceptible work.
      const ns = nodes.map(n => ({ ...n }));
      const idIndex = new Map(ns.map((n, i) => [n.id, i]));

      // Repulsion (Coulomb) — scaled by canvas area
      const area = size.w * size.h;
      const scale = Math.sqrt(area / (1000 * 700));
      const REPEL = 4200 * scale * scale;
      for (let i = 0; i < ns.length; i++) {
        for (let j = i + 1; j < ns.length; j++) {
          const a = ns[i], b = ns[j];
          let dx = b.x - a.x, dy = b.y - a.y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 4) { d2 = 4; dx = (Math.random() - 0.5); dy = (Math.random() - 0.5); }
          const d = Math.sqrt(d2);
          const f = REPEL / d2;
          const fx = (dx / d) * f, fy = (dy / d) * f;
          a.vx -= fx * alpha; a.vy -= fy * alpha;
          b.vx += fx * alpha; b.vy += fy * alpha;
        }
      }

      // Spring (links)
      const LINK_LEN = 170 * scale;
      const LINK_K = 0.035;
      for (const e of D.edges) {
        const ai = idIndex.get(e.source), bi = idIndex.get(e.target);
        if (ai == null || bi == null) continue;
        const a = ns[ai], b = ns[bi];
        const dx = b.x - a.x, dy = b.y - a.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const f = (d - LINK_LEN) * LINK_K;
        const fx = (dx / d) * f, fy = (dy / d) * f;
        a.vx += fx * alpha; a.vy += fy * alpha;
        b.vx -= fx * alpha; b.vy -= fy * alpha;
      }

      // Mild center gravity
      const GRAVITY = 0.006;
      for (const n of ns) {
        n.vx += (cx - n.x) * GRAVITY * alpha;
        n.vy += (cy - n.y) * GRAVITY * alpha;
      }

      // Apply velocity, damping, padding bounds — extra room for labels
      const padX = 90, padY = 60;
      for (const n of ns) {
        if (n.fx != null) { n.x = n.fx; n.y = n.fy; n.vx = 0; n.vy = 0; continue; }
        n.vx *= 0.82; n.vy *= 0.82;
        // velocity cap
        const v2 = n.vx * n.vx + n.vy * n.vy;
        if (v2 > 400) { const s = 20 / Math.sqrt(v2); n.vx *= s; n.vy *= s; }
        n.x += n.vx; n.y += n.vy;
        n.x = Math.max(padX, Math.min(size.w - padX, n.x));
        n.y = Math.max(padY, Math.min(size.h - padY - 90, n.y)); // clear legend block
      }

      // Decay alpha; never below 0.02 so layout stays alive for dragging
      alphaRef.current = Math.max(0.02, alpha * 0.992);
      setNodes(ns);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => raf && cancelAnimationFrame(raf);
    // eslint-disable-next-line
  }, [size.w, size.h, nodes === null]);

  const nodeMap = useMemo(() => {
    if (!nodes) return new Map();
    return new Map(nodes.map(n => [n.id, n]));
  }, [nodes]);

  const connected = useMemo(() => {
    if (!selectedId) return null;
    const set = new Set([selectedId]);
    for (const e of D.edges) {
      if (e.source === selectedId) set.add(e.target);
      if (e.target === selectedId) set.add(e.source);
    }
    return set;
  }, [selectedId]);

  const onPointerDown = (id, e) => {
    e.stopPropagation();
    const svg = e.currentTarget.ownerSVGElement;
    const rect = svg.getBoundingClientRect();
    draggingRef.current = { id, rect, moved: false };
    alphaRef.current = 0.6;
    if (nodes) setNodes(nodes.map(n => n.id === id ? { ...n, fx: n.x, fy: n.y } : n));
  };
  useEffect(() => {
    const onMove = (e) => {
      const drag = draggingRef.current;
      if (!drag || !nodes) return;
      drag.moved = true;
      const x = e.clientX - drag.rect.left;
      const y = e.clientY - drag.rect.top;
      alphaRef.current = 0.5;
      setNodes(ns => ns.map(n => n.id === drag.id ? { ...n, fx: x, fy: y, x, y } : n));
    };
    const onUp = () => {
      const drag = draggingRef.current;
      if (drag && nodes) setNodes(ns => ns.map(n => n.id === drag.id ? { ...n, fx: null, fy: null } : n));
      if (drag && !drag.moved) {
        // Treat as click: toggle selection
        setSelectedId(drag.id === selectedId ? null : drag.id);
      }
      draggingRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [nodes, selectedId]);

  if (!nodes) {
    return <div ref={wrapRef} style={{ flex: 1, position: 'relative', minHeight: 0 }} />;
  }

  const domainColor = (id) => {
    const a = D.artifacts.find(x => x.id === id);
    return D.domains.find(d => d.id === a.domain).color;
  };

  const dimNode = (id) => {
    if (!connected) return false;
    return !connected.has(id);
  };

  const dimEdge = (e) => {
    if (!selectedId) return false;
    return e.source !== selectedId && e.target !== selectedId;
  };

  const visibleNodeIds = new Set(
    D.artifacts
      .filter(a => !domainFilter || a.domain === domainFilter)
      .map(a => a.id)
  );

  return (
    <div ref={wrapRef} style={{ flex: 1, position: 'relative', minHeight: 0, overflow: 'hidden' }}>
      <div style={{
        position: 'absolute', inset: 0,
        backgroundImage: 'radial-gradient(circle, var(--grid-dot) 1px, transparent 1px)',
        backgroundSize: '24px 24px',
      }} />
      <svg
        width={size.w}
        height={size.h}
        style={{ position: 'absolute', inset: 0 }}
        onClick={() => setSelectedId(null)}
      >
        <defs>
          {Object.entries(D.edgeTypes).map(([type, info]) => (
            <marker key={type} id={`arrow-${type}`}
              viewBox="0 0 10 10" refX="9" refY="5"
              markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill={info.color} />
            </marker>
          ))}
          {D.domains.map(d => (
            <radialGradient key={d.id} id={`glow-${d.id}`}>
              <stop offset="0%" stopColor={d.color} stopOpacity="0.45" />
              <stop offset="100%" stopColor={d.color} stopOpacity="0" />
            </radialGradient>
          ))}
        </defs>

        {/* Edges */}
        <g>
          {D.edges.map((e, i) => {
            const a = nodeMap.get(e.source);
            const b = nodeMap.get(e.target);
            if (!a || !b) return null;
            const info = D.edgeTypes[e.type];
            const dim = dimEdge(e) || (!visibleNodeIds.has(e.source) || !visibleNodeIds.has(e.target));
            const isHighlighted = selectedId && (e.source === selectedId || e.target === selectedId);
            const opacity = dim ? 0.08 : (isHighlighted ? 1 : 0.5);

            const dx = b.x - a.x, dy = b.y - a.y;
            const d = Math.sqrt(dx * dx + dy * dy) || 1;
            const nodeR = 22;
            const x1 = a.x + (dx / d) * nodeR;
            const y1 = a.y + (dy / d) * nodeR;
            const x2 = b.x - (dx / d) * (nodeR + 4);
            const y2 = b.y - (dy / d) * (nodeR + 4);
            const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;

            return (
              <g key={i} style={{ pointerEvents: 'none' }}>
                <line x1={x1} y1={y1} x2={x2} y2={y2}
                  stroke={info.color}
                  strokeWidth={isHighlighted ? 1.8 : 1.2}
                  strokeOpacity={opacity}
                  strokeDasharray={info.dashed ? '4 4' : 'none'}
                  markerEnd={`url(#arrow-${e.type})`}
                />
                {isHighlighted && (
                  <g transform={`translate(${mx},${my})`}>
                    <rect x={-(e.type.length * 3.2 + 6)} y={-7}
                      width={e.type.length * 6.4 + 12} height={14}
                      rx={3}
                      fill="var(--bg-2)" stroke={info.color} strokeOpacity={0.4} strokeWidth={0.5}
                    />
                    <text x={0} y={3.5} fill={info.color}
                      fontSize="9.5" fontFamily="var(--font-mono, monospace)" textAnchor="middle">
                      {e.type}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </g>

        {/* Nodes */}
        <g>
          {nodes.map(n => {
            const a = D.artifacts.find(x => x.id === n.id);
            if (!a) return null;
            const color = domainColor(n.id);
            const isSelected = n.id === selectedId;
            const isAg = window.isAgent(a.author);
            const visible = visibleNodeIds.has(n.id);
            const dim = (!visible) || dimNode(n.id);
            const opacity = dim ? 0.15 : 1;

            return (
              <g key={n.id} transform={`translate(${n.x},${n.y})`} style={{ opacity, transition: 'opacity 200ms' }}>
                {isSelected && (
                  <circle r={42} fill={`url(#glow-${a.domain})`} />
                )}
                <circle r={22}
                  fill="var(--node-bg)"
                  stroke={color}
                  strokeWidth={isSelected ? 2 : 1.4}
                  style={{ cursor: 'grab' }}
                  onPointerDown={(e) => onPointerDown(n.id, e)}
                />
                <text textAnchor="middle" y={5}
                  fontFamily="var(--font-ui, sans-serif)" fontSize="14" fontWeight={600}
                  fill={color}
                  style={{ pointerEvents: 'none', userSelect: 'none' }}>
                  {a.domain[0].toUpperCase()}
                </text>
                {isAg && (
                  <circle cx={16} cy={-16} r={4} fill="#22c55e" stroke="var(--node-bg)" strokeWidth={1.5} />
                )}
                <text textAnchor="middle" y={40}
                  fontFamily="var(--font-mono, monospace)" fontSize="10.5"
                  fill={isSelected ? 'var(--text-1)' : 'var(--text-2)'}
                  style={{ pointerEvents: 'none', userSelect: 'none' }}>
                  {a.id}
                </text>
              </g>
            );
          })}
        </g>
      </svg>

      {/* Edge type legend */}
      <div style={{
        position: 'absolute', left: 20, bottom: 16,
        display: 'flex', flexWrap: 'wrap', gap: '14px 18px',
        padding: '10px 14px',
        background: 'var(--legend-bg)',
        backdropFilter: 'blur(6px)',
        border: '1px solid var(--border)',
        borderRadius: 4,
        fontFamily: 'var(--font-mono, monospace)',
        fontSize: 10.5,
        color: 'var(--text-2)',
        maxWidth: 'calc(100% - 40px)',
        boxShadow: 'var(--shadow-sm)',
      }}>
        {Object.entries(D.edgeTypes).map(([type, info]) => (
          <div key={type} style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <svg width={22} height={6}>
              <line x1={0} y1={3} x2={22} y2={3}
                stroke={info.color} strokeWidth={1.5}
                strokeDasharray={info.dashed ? '3 3' : 'none'} />
            </svg>
            {type}
          </div>
        ))}
      </div>

      <div style={{
        position: 'absolute', right: 20, top: 16,
        fontFamily: 'var(--font-mono, monospace)',
        fontSize: 10.5,
        color: 'var(--text-4)',
      }}>
        {D.artifacts.length} artifacts · {D.edges.length} edges
      </div>
    </div>
  );
}

window.GraphView = GraphView;
