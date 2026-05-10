// Artifacts, Operators, Provenance, SDK views — theme-aware via CSS vars

const { useState: useStateV, useMemo: useMemoV } = React;

// ---------- shared bits ----------

function ActorChip({ actor, size = 'sm' }) {
  const isAg = window.isAgent(actor);
  const dot = size === 'sm' ? 7 : 9;
  if (isAg) {
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
        <svg width={dot + 1} height={dot + 1} viewBox="0 0 10 10" style={{ flexShrink: 0 }}>
          <polygon points="5,0.5 9.5,3 9.5,7 5,9.5 0.5,7 0.5,3"
            fill="#22c55e" fillOpacity="0.18"
            stroke="#22c55e" strokeWidth="1" />
        </svg>
        <span style={{
          color: 'var(--accent-text)',
          fontFamily: 'var(--font-mono)',
          fontSize: 12,
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>{actor}</span>
      </span>
    );
  }
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
      <span style={{
        width: dot, height: dot, borderRadius: '50%',
        background: 'var(--text-4)',
        flexShrink: 0,
      }} />
      <span style={{
        color: 'var(--text-1)', fontSize: 12.5,
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      }}>{actor}</span>
    </span>
  );
}
window.ActorChip = ActorChip;

// ---------- Artifacts View ----------

function ArtifactsView({ selectedId, setSelectedId, domainFilter }) {
  const D = window.CV_DATA;
  const list = D.artifacts.filter(a => !domainFilter || a.domain === domainFilter);

  return (
    <div style={{ flex: 1, overflow: 'auto', padding: '0 var(--view-pad) 32px' }}>
      <div style={{
        display: 'grid',
        gridTemplateColumns: '1fr 200px 64px 110px',
        gap: '0 20px',
        padding: '12px 14px',
        borderBottom: '1px solid var(--border)',
        fontFamily: 'var(--font-mono)',
        fontSize: 10.5,
        textTransform: 'uppercase',
        letterSpacing: 0.6,
        color: 'var(--text-4)',
        position: 'sticky', top: 0,
        background: 'var(--bg-0)',
        zIndex: 1,
      }}>
        <div>artifact</div>
        <div>author</div>
        <div style={{ textAlign: 'right' }}>version</div>
        <div style={{ textAlign: 'right' }}>updated</div>
      </div>
      {list.map(a => {
        const dom = D.domains.find(d => d.id === a.domain);
        const isSel = a.id === selectedId;
        return (
          <div
            key={a.id}
            onClick={() => setSelectedId(a.id === selectedId ? null : a.id)}
            className="cv-artifact-row"
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 200px 64px 110px',
              gap: '0 20px',
              padding: 'var(--row-pad)',
              borderBottom: '1px solid var(--border-soft)',
              cursor: 'pointer',
              background: isSel ? 'var(--accent-soft)' : 'transparent',
              borderLeft: isSel ? `2px solid ${dom.color}` : '2px solid transparent',
              transition: 'background 120ms',
              alignItems: 'center',
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                <span style={{
                  width: 6, height: 6, borderRadius: '50%', background: dom.color,
                  boxShadow: `0 0 6px ${dom.color}80`, flexShrink: 0,
                }} />
                <span style={{ color: 'var(--text-1)', fontSize: 14, fontWeight: 500 }}>
                  {a.title}
                </span>
              </div>
              <div style={{
                fontFamily: 'var(--font-mono)', fontSize: 11.5,
                color: 'var(--text-3)',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>{a.uri}</div>
            </div>
            <div style={{ minWidth: 0 }}><ActorChip actor={a.author} /></div>
            <div style={{
              textAlign: 'right',
              fontFamily: 'var(--font-mono)',
              fontSize: 12, color: 'var(--text-2)',
            }}>v{a.version}</div>
            <div style={{
              textAlign: 'right',
              fontFamily: 'var(--font-mono)',
              fontSize: 11.5, color: 'var(--text-3)',
            }}>{a.updated}</div>
          </div>
        );
      })}
      <style>{`
        .cv-artifact-row:hover { background: var(--bg-soft) !important; }
      `}</style>
    </div>
  );
}
window.ArtifactsView = ArtifactsView;

// ---------- Operators View ----------

function OperatorsView() {
  const D = window.CV_DATA;
  return (
    <div style={{ flex: 1, overflow: 'auto', padding: '0 var(--view-pad) 32px' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(380px, 1fr))', gap: 14 }}>
        {D.operators.map(op => {
          const isActive = op.status === 'active';
          return (
            <div key={op.id} style={{
              border: '1px solid var(--border)',
              background: 'var(--bg-2)',
              padding: '18px 20px',
              borderRadius: 4,
              boxShadow: 'var(--shadow-sm)',
            }}>
              <div style={{
                display: 'flex', alignItems: 'flex-start',
                justifyContent: 'space-between',
                marginBottom: 14, gap: 12,
              }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                    <svg width={11} height={11} viewBox="0 0 10 10" style={{ flexShrink: 0 }}>
                      <polygon points="5,0.5 9.5,3 9.5,7 5,9.5 0.5,7 0.5,3"
                        fill="#22c55e" fillOpacity="0.18" stroke="#22c55e" strokeWidth="1" />
                    </svg>
                    <span style={{
                      fontFamily: 'var(--font-mono)', fontSize: 13.5,
                      color: 'var(--text-1)', fontWeight: 500,
                      whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                    }}>{op.id}</span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-3)', fontFamily: 'var(--font-mono)' }}>
                    class: <span style={{ color: 'var(--text-2)' }}>{op.class}</span>
                  </div>
                </div>
                <span style={{
                  display: 'inline-flex', alignItems: 'center', gap: 6,
                  padding: '3px 9px',
                  fontSize: 11, fontFamily: 'var(--font-mono)',
                  border: `1px solid ${isActive ? 'var(--accent-line)' : 'var(--border)'}`,
                  background: isActive ? 'var(--accent-soft)' : 'transparent',
                  color: isActive ? 'var(--accent-text)' : 'var(--text-3)',
                  borderRadius: 999,
                  textTransform: 'lowercase',
                  flexShrink: 0,
                }}>
                  <span style={{
                    width: 6, height: 6, borderRadius: '50%',
                    background: isActive ? 'var(--accent)' : 'var(--text-4)',
                    boxShadow: isActive ? '0 0 6px var(--accent)' : 'none',
                  }} />
                  {op.status}
                </span>
              </div>

              <div style={{ display: 'grid', gap: 10, fontSize: 12 }}>
                <Row label="watch">
                  <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--accent-text)' }}>
                    {op.watch}
                  </span>
                </Row>
                <Row label="last">
                  <span style={{ color: 'var(--text-1)' }}>{op.lastAction}</span>
                  <span style={{
                    color: 'var(--text-4)', marginLeft: 8,
                    fontFamily: 'var(--font-mono)', fontSize: 11,
                  }}>{op.lastActionTime}</span>
                </Row>
                <Row label="actions">
                  <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-2)' }}>
                    {op.actions.toLocaleString()}
                  </span>
                </Row>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Row({ label, children }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '70px 1fr', alignItems: 'baseline', gap: 8 }}>
      <span style={{
        fontFamily: 'var(--font-mono)', fontSize: 10.5,
        color: 'var(--text-4)', textTransform: 'uppercase', letterSpacing: 0.6,
      }}>{label}</span>
      <div style={{ fontSize: 12.5 }}>{children}</div>
    </div>
  );
}
window.OperatorsView = OperatorsView;

// ---------- Provenance View ----------

function ProvenanceView() {
  const D = window.CV_DATA;
  return (
    <div style={{ flex: 1, overflow: 'auto', padding: '0 var(--view-pad) 32px' }}>
      <div style={{ position: 'relative', paddingLeft: 24 }}>
        <div style={{
          position: 'absolute', left: 7, top: 6, bottom: 6,
          width: 1, background: 'var(--border)',
        }} />

        {D.provenance.map((p, i) => {
          const isWrite = p.op === 'write';
          return (
            <div key={i} style={{
              display: 'grid',
              gridTemplateColumns: '90px 70px 200px 1fr 60px',
              gap: 18,
              padding: '12px 0',
              alignItems: 'center',
              borderBottom: i === D.provenance.length - 1 ? 'none' : '1px solid var(--border-soft)',
              position: 'relative',
            }}>
              <span style={{
                position: 'absolute', left: -22, top: '50%', transform: 'translateY(-50%)',
                width: 11, height: 11, borderRadius: '50%',
                background: isWrite ? 'var(--write)' : 'var(--bg-0)',
                border: `1.5px solid ${isWrite ? 'var(--write)' : 'var(--text-4)'}`,
                boxShadow: isWrite ? '0 0 8px var(--write-line)' : 'none',
              }} />
              <span style={{
                fontFamily: 'var(--font-mono)', fontSize: 12,
                color: 'var(--text-2)',
              }}>{p.time}</span>
              <span style={{
                display: 'inline-flex', justifyContent: 'center',
                fontFamily: 'var(--font-mono)',
                fontSize: 10.5,
                padding: '2px 0',
                width: 56,
                textAlign: 'center',
                textTransform: 'uppercase',
                letterSpacing: 0.6,
                border: `1px solid ${isWrite ? 'var(--write-line)' : 'var(--border)'}`,
                background: isWrite ? 'var(--write-soft)' : 'transparent',
                color: isWrite ? 'var(--write)' : 'var(--text-2)',
                borderRadius: 3,
              }}>{p.op}</span>
              <ActorChip actor={p.actor} />
              <span style={{
                fontFamily: 'var(--font-mono)', fontSize: 12,
                color: 'var(--text-1)',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              }}>{p.uri}</span>
              <span style={{
                fontFamily: 'var(--font-mono)', fontSize: 11.5,
                color: 'var(--text-3)', textAlign: 'right',
              }}>v{p.version}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
window.ProvenanceView = ProvenanceView;

// ---------- SDK View ----------

const SDK_CODE = `import { ContextVault } from '@contextvault/sdk'

const vault = new ContextVault({
  project: 'acme',
  key: process.env.CV_KEY
})

// Write an artifact
const doc = await vault.artifacts.create({
  uri: 'ctx://acme/sales/call-notes-q4',
  content: markdownContent,
  author: 'mike.ross'
})

// Add a typed edge
await vault.edges.create({
  source: doc.uri,
  type: 'informed-by',
  target: 'ctx://acme/product/roadmap-q4'
})

// Subscribe to events (build an Operator)
vault.events.on('ctx://acme/sales/**', async (evt) => {
  const content = await vault.artifacts.read(evt.uri)
  const review = await runComplianceScan(content)
  if (review.flagged) {
    await vault.artifacts.create({
      uri: \`ctx://acme/compliance/flag-\${Date.now()}\`,
      content: review.report,
      author: 'compliance-scan-bot'
    })
    await vault.edges.create({
      source: \`ctx://acme/compliance/flag-\${Date.now()}\`,
      type: 'flagged-for-review',
      target: evt.uri
    })
  }
})

// Query provenance
const trail = await vault.provenance.query({
  artifact: 'ctx://acme/legal/contract-acme'
})`;

function highlightTS(code) {
  const KEYWORDS = new Set([
    'import','from','const','let','var','async','await','if','new','return','function','export','default'
  ]);
  const out = [];
  const lines = code.split('\n');
  lines.forEach((line, lineIdx) => {
    const trimmed = line.trimStart();
    if (trimmed.startsWith('//')) {
      out.push(<div key={lineIdx}><span style={{ color: 'var(--syntax-comment)' }}>{line}</span></div>);
      return;
    }
    const tokens = [];
    let rest = line;
    const re = /('(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|"(?:[^"\\]|\\.)*")/;
    while (rest.length) {
      const m = rest.match(re);
      if (!m) { tokens.push({ t: 'code', v: rest }); break; }
      if (m.index > 0) tokens.push({ t: 'code', v: rest.slice(0, m.index) });
      tokens.push({ t: 'str', v: m[0] });
      rest = rest.slice(m.index + m[0].length);
    }
    out.push(
      <div key={lineIdx}>
        {tokens.map((tok, i) => {
          if (tok.t === 'str') {
            return <span key={i} style={{ color: 'var(--syntax-string)' }}>{tok.v}</span>;
          }
          const parts = tok.v.split(/(\b[a-zA-Z_][a-zA-Z0-9_]*\b)/);
          return parts.map((p, j) => {
            if (KEYWORDS.has(p)) {
              return <span key={`${i}-${j}`} style={{ color: 'var(--syntax-keyword)', fontWeight: 500 }}>{p}</span>;
            }
            return <span key={`${i}-${j}`} style={{ color: 'var(--syntax-string)' }}>{p}</span>;
          });
        })}
      </div>
    );
  });
  return out;
}

function SDKView() {
  const [copied, setCopied] = useStateV(false);
  const [copiedAll, setCopiedAll] = useStateV(false);

  const copy = (text, set) => {
    navigator.clipboard?.writeText(text);
    set(true);
    setTimeout(() => set(false), 1400);
  };

  const cards = [
    { n: '6', title: 'primitives', body: 'Artifacts, edges, actors, grants, provenance, events. Six tables. One vault.' },
    { n: '∞', title: 'provenance by default', body: 'Every read and write is logged. No opt-in. No config. Replay any change.' },
    { n: '=', title: 'agents as citizens', body: 'Operators are actors with grants. Same API as humans. Same audit log.' },
  ];

  return (
    <div style={{ flex: 1, overflow: 'auto', padding: '0 var(--view-pad) 40px' }}>
      <div style={{ maxWidth: 920 }}>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 28, flexWrap: 'wrap' }}>
          <div
            onClick={() => copy('npm i @contextvault/sdk', setCopied)}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 12,
              padding: '10px 14px',
              background: 'var(--bg-2)', border: '1px solid var(--border)',
              borderRadius: 4,
              fontFamily: 'var(--font-mono)', fontSize: 13,
              cursor: 'pointer',
              userSelect: 'none',
              whiteSpace: 'nowrap',
              boxShadow: 'var(--shadow-sm)',
              flexShrink: 0,
            }}
          >
            <span style={{ color: 'var(--text-4)' }}>$</span>
            <span style={{ color: 'var(--text-1)' }}>npm i </span>
            <span style={{ color: 'var(--accent-text)' }}>@contextvault/sdk</span>
            <span style={{
              color: copied ? 'var(--accent-text)' : 'var(--text-4)',
              marginLeft: 6, fontSize: 11, transition: 'color 200ms',
            }}>{copied ? '✓ copied' : '⧉'}</span>
          </div>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--text-4)' }}>
            v0.4.2 · MIT · 18 KB gzipped
          </span>
        </div>

        <div style={{
          border: '1px solid var(--code-border)', borderRadius: 4,
          background: 'var(--code-bg)',
          marginBottom: 28,
          boxShadow: 'var(--shadow-sm)',
          overflow: 'hidden',
        }}>
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '10px 14px', borderBottom: '1px solid var(--code-border)',
            fontFamily: 'var(--font-mono)', fontSize: 11.5,
            color: 'var(--text-3)',
          }}>
            <span>example.ts</span>
            <span
              onClick={() => copy(SDK_CODE, setCopiedAll)}
              style={{
                cursor: 'pointer',
                color: copiedAll ? 'var(--accent-text)' : 'var(--text-3)',
                transition: 'color 200ms'
              }}
            >{copiedAll ? '✓ copied' : 'copy'}</span>
          </div>
          <pre style={{
            margin: 0, padding: '18px 20px',
            fontFamily: 'var(--font-mono)',
            fontSize: 12.5, lineHeight: 1.7,
            color: 'var(--text-1)',
            overflow: 'auto',
          }}>
            <code>{highlightTS(SDK_CODE)}</code>
          </pre>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 14 }}>
          {cards.map((c, i) => (
            <div key={i} style={{
              border: '1px solid var(--border)',
              padding: '18px 20px',
              background: 'var(--bg-2)',
              borderRadius: 4,
              boxShadow: 'var(--shadow-sm)',
            }}>
              <div style={{
                fontFamily: 'var(--font-mono)', fontSize: 28,
                color: 'var(--accent-text)', fontWeight: 500,
                marginBottom: 8, letterSpacing: -0.5,
              }}>{c.n}</div>
              <div style={{
                fontSize: 13.5, color: 'var(--text-1)', fontWeight: 600,
                marginBottom: 6, letterSpacing: -0.2,
              }}>{c.title}</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-2)', lineHeight: 1.55 }}>
                {c.body}
              </div>
            </div>
          ))}
        </div>

      </div>
    </div>
  );
}
window.SDKView = SDKView;
