// Context Vault — main app, theme-aware, with Tweaks + Uploads view
const { useState, useMemo, useEffect } = React;

const VIEWS = [
  { id: 'workspace',  label: 'Workspace',  desc: 'Your organization\u2019s context as a graph or as folders' },
  { id: 'uploads',    label: 'Uploads',    desc: 'Drop files to ingest, extract, and register as artifacts' },
  { id: 'operators',  label: 'Operators',  desc: 'Registered AI agents with watch patterns' },
  { id: 'provenance', label: 'Provenance', desc: 'Append-only audit log of every read and write' },
  { id: 'sdk',        label: 'SDK',        desc: 'Build on Context Vault from your codebase' },
];

const NAV_ICONS = {
  workspace: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <circle cx="3.5" cy="3.5" r="2" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="12.5" cy="3.5" r="2" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="8" cy="12.5" r="2" stroke="currentColor" strokeWidth="1.3" />
      <line x1="5" y1="4.5" x2="11" y2="4.5" stroke="currentColor" strokeWidth="1.1" />
      <line x1="4.5" y1="5" x2="7.2" y2="11" stroke="currentColor" strokeWidth="1.1" />
      <line x1="11.5" y1="5" x2="8.8" y2="11" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  ),
  uploads: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <path d="M8 10.5V3M8 3L5 6M8 3L11 6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2.5 11V13C2.5 13.4 2.8 13.5 3.2 13.5H12.8C13.2 13.5 13.5 13.4 13.5 13V11" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  ),
  operators: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <polygon points="8,1.5 14,4.5 14,11.5 8,14.5 2,11.5 2,4.5"
        stroke="currentColor" strokeWidth="1.2" />
      <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  ),
  provenance: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <line x1="4" y1="2.5" x2="4" y2="13.5" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="4" cy="4.5" r="1.4" fill="currentColor" />
      <circle cx="4" cy="8" r="1.4" stroke="currentColor" strokeWidth="1.2" fill="none" />
      <circle cx="4" cy="11.5" r="1.4" fill="currentColor" />
      <line x1="6.5" y1="4.5" x2="13" y2="4.5" stroke="currentColor" strokeWidth="1" opacity="0.6" />
      <line x1="6.5" y1="8" x2="11" y2="8" stroke="currentColor" strokeWidth="1" opacity="0.6" />
      <line x1="6.5" y1="11.5" x2="12" y2="11.5" stroke="currentColor" strokeWidth="1" opacity="0.6" />
    </svg>
  ),
  sdk: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
      <polyline points="5.5,4 2.5,8 5.5,12" stroke="currentColor" strokeWidth="1.3" fill="none" strokeLinejoin="round" strokeLinecap="round" />
      <polyline points="10.5,4 13.5,8 10.5,12" stroke="currentColor" strokeWidth="1.3" fill="none" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  ),
};

const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{
  "theme": "light",
  "accentHex": "#c89b6a",
  "density": "regular",
  "fontKey": "dm"
}/*EDITMODE-END*/;

const ACCENT_BY_HEX = {
  '#c89b6a': 'metis',
  '#3ecf8e': 'emerald',
  '#1f6feb': 'blue',
  '#7c3aed': 'violet',
  '#d97706': 'amber',
};
const FONT_BY_KEY = {
  'dm':   'DM Sans',
  'plex': 'IBM Plex',
};

function App() {
  const D = window.CV_DATA;
  const [tweaks, setTweak] = useTweaks(TWEAK_DEFAULTS);
  const [view, setView] = useState('workspace');
  const [workspaceMode, setWorkspaceMode] = useState('graph'); // 'graph' | 'files'
  const [folderPath, setFolderPath] = useState(''); // current folder in Files view
  const [selectedId, setSelectedId] = useState(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Apply theme attributes to document root
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', tweaks.theme);
    root.setAttribute('data-accent', ACCENT_BY_HEX[tweaks.accentHex] || 'emerald');
    root.setAttribute('data-density', tweaks.density);
    root.setAttribute('data-font', tweaks.fontKey === 'plex' ? 'plex' : '');
  }, [tweaks.theme, tweaks.accentHex, tweaks.density, tweaks.fontKey]);

  useEffect(() => {
    if (view !== 'workspace') setSelectedId(null);
  }, [view]);

  // Domain filter (graph mode) is derived from folder path
  const domainFilter = useMemo(() => {
    if (!folderPath) return null;
    const dept = folderPath.split('/')[0];
    return D.domains.some(d => d.id === dept) ? dept : null;
  }, [folderPath]);

  const showDetail = view === 'workspace' && selectedId;
  const activeView = VIEWS.find(v => v.id === view);
  const onlineOps = D.operators.filter(o => o.status === 'active').length;

  const clock = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}:${String(now.getSeconds()).padStart(2,'0')}`;

  const logoFill = 'var(--bg-2)';

  return (
    <div className="cv-app" data-screen-label="Context Vault Dashboard">
      {/* HEADER */}
      <header className="cv-header">
        <div className="cv-brand">
          <div className="cv-logo">
            <svg width="22" height="22" viewBox="0 0 22 22">
              <rect x="0.5" y="0.5" width="21" height="21" rx="4" fill={logoFill} stroke="currentColor" strokeWidth="1.2" style={{ color: 'var(--accent)' }} />
              <text x="11" y="14.5" textAnchor="middle"
                fontFamily="var(--font-mono)"
                fontSize="10.5" fontWeight="700"
                fill="var(--accent)" letterSpacing="-0.5">CV</text>
            </svg>
          </div>
          <div className="cv-wordmark">Context Vault</div>
          <div className="cv-divider" />
          <div className="cv-project">
            <span style={{ color: 'var(--text-4)' }}>org</span>
            <span style={{ color: 'var(--text-3)' }}>/</span>
            <span style={{ color: 'var(--accent-text)' }}>{D.org.id}</span>
          </div>
        </div>

        <div className="cv-header-right">
          <div className="cv-status-pill">
            <span className="cv-status-dot" />
            <span>{onlineOps} operators online</span>
          </div>
          <div className="cv-meta">
            <span>{D.artifacts.length} artifacts</span>
            <span className="cv-meta-sep">·</span>
            <span>{D.edges.length} edges</span>
            <span className="cv-meta-sep">·</span>
            <span>{D.domains.length} depts</span>
          </div>
          <div className="cv-clock">{clock}</div>
        </div>
      </header>

      {/* BODY */}
      <div className="cv-body">
        {/* SIDEBAR */}
        <aside className="cv-sidebar">
          <OrgSwitcher />

          <div className="cv-side-section">
            <div className="cv-side-label">navigation</div>
            <nav className="cv-nav">
              {VIEWS.map(v => (
                <button
                  key={v.id}
                  className={`cv-nav-item ${view === v.id ? 'active' : ''}`}
                  onClick={() => setView(v.id)}
                >
                  <span className="cv-nav-icon">{NAV_ICONS[v.id]}</span>
                  <span>{v.label}</span>
                </button>
              ))}
            </nav>
          </div>

          <div className="cv-side-section" style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>
            <div className="cv-side-label">departments</div>
            <DepartmentsTree
              folderPath={folderPath}
              setFolderPath={(p) => { setFolderPath(p); setView('workspace'); }}
              openMode={workspaceMode}
              setOpenMode={setWorkspaceMode}
            />
          </div>

          <div className="cv-side-foot">
            <div>v0.4.2</div>
            <div>protocol ctx/1</div>
            <div className="cv-side-foot-sep" />
            <div className="cv-side-foot-link">docs ↗</div>
          </div>
        </aside>

        {/* MAIN */}
        <main className="cv-main">
          <div className="cv-view-header">
            <div>
              <h1 className="cv-view-title">{activeView.label}</h1>
              <div className="cv-view-desc">{activeView.desc}</div>
            </div>
            <div className="cv-view-actions">
              {view === 'workspace' && (
                <ViewModeToggle mode={workspaceMode} setMode={setWorkspaceMode} />
              )}
              {view === 'workspace' && workspaceMode === 'graph' && domainFilter && (
                <span className="cv-filter-chip">
                  <span className="cv-domain-dot" style={{ background: D.domains.find(d => d.id === domainFilter).color }} />
                  filter: {domainFilter}
                  <button onClick={() => setFolderPath('')}>×</button>
                </span>
              )}
              {view === 'uploads' && (
                <button className="cv-btn cv-btn-primary">
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                    <path d="M6 2V10M2 6H10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                  New upload
                </button>
              )}
            </div>
          </div>

          <div className="cv-view-body" style={{ position: 'relative' }}>
            {view === 'workspace' && workspaceMode === 'graph' && (
              <GraphView
                selectedId={selectedId}
                setSelectedId={setSelectedId}
                domainFilter={domainFilter}
              />
            )}
            {view === 'workspace' && workspaceMode === 'files' && (
              <FilesView
                folderPath={folderPath}
                setFolderPath={setFolderPath}
                selectedId={selectedId}
                setSelectedId={setSelectedId}
                onUpload={() => setView('uploads')}
              />
            )}
            {view === 'uploads'    && <UploadsView />}
            {view === 'operators'  && <OperatorsView />}
            {view === 'provenance' && <ProvenanceView />}
            {view === 'sdk'        && <SDKView />}
          </div>
        </main>

        {/* DETAIL PANEL */}
        {showDetail && (
          <DetailPanel
            artifactId={selectedId}
            onClose={() => setSelectedId(null)}
            onSelect={setSelectedId}
          />
        )}
      </div>

      {/* TWEAKS PANEL */}
      <TweaksPanel>
        <TweakSection label="Theme" />
        <TweakRadio
          label="Mode"
          value={tweaks.theme}
          options={['light', 'dark']}
          onChange={(v) => setTweak('theme', v)}
        />
        <TweakColor
          label="Accent"
          value={tweaks.accentHex}
          options={['#c89b6a', '#3ecf8e', '#1f6feb', '#7c3aed', '#d97706']}
          onChange={(v) => setTweak('accentHex', v)}
        />

        <TweakSection label="Layout" />
        <TweakRadio
          label="Density"
          value={tweaks.density}
          options={['compact', 'regular', 'comfy']}
          onChange={(v) => setTweak('density', v)}
        />
        <TweakRadio
          label="UI font"
          value={FONT_BY_KEY[tweaks.fontKey]}
          options={['DM Sans', 'IBM Plex']}
          onChange={(v) => setTweak('fontKey', v === 'IBM Plex' ? 'plex' : 'dm')}
        />
      </TweaksPanel>
    </div>
  );
}

function DetailPanel({ artifactId, onClose, onSelect }) {
  const D = window.CV_DATA;
  const a = D.artifacts.find(x => x.id === artifactId);
  if (!a) return null;
  const dom = D.domains.find(d => d.id === a.domain);

  const outgoing = D.edges.filter(e => e.source === a.id);
  const incoming = D.edges.filter(e => e.target === a.id);
  const provEntries = D.provenance.filter(p => p.uri === `${a.domain}/${a.id}`);

  return (
    <aside className="cv-detail">
      <div className="cv-detail-head">
        <div className="cv-detail-eyebrow">
          <span className="cv-domain-dot" style={{ background: dom.color, boxShadow: `0 0 6px ${dom.color}80` }} />
          <span>{a.domain}</span>
          <span style={{ color: 'var(--text-5)' }}>·</span>
          <span>v{a.version}</span>
        </div>
        <button className="cv-detail-close" onClick={onClose}>×</button>
      </div>

      <h2 className="cv-detail-title">{a.title}</h2>
      <div className="cv-detail-uri">{a.uri}</div>

      <div className="cv-detail-section">
        <div className="cv-detail-label">metadata</div>
        <div className="cv-meta-grid">
          <div>author</div><div><ActorChip actor={a.author} /></div>
          <div>version</div><div><span className="mono">v{a.version}</span></div>
          <div>size</div><div><span className="mono">{a.size}</span></div>
          <div>updated</div><div><span className="mono">{a.updated}</span></div>
        </div>
      </div>

      {(outgoing.length > 0 || incoming.length > 0) && (
        <div className="cv-detail-section">
          <div className="cv-detail-label">edges <span className="cv-detail-count">{outgoing.length + incoming.length}</span></div>
          <div className="cv-edges-list">
            {outgoing.map((e, i) => {
              const tgt = D.artifacts.find(x => x.id === e.target);
              const info = D.edgeTypes[e.type];
              return (
                <button key={`o${i}`} className="cv-edge-row" onClick={() => onSelect(tgt.id)}>
                  <span className="cv-edge-arrow" style={{ color: info.color }}>→</span>
                  <span className="cv-edge-type" style={{ color: info.color }}>{e.type}</span>
                  <span className="cv-edge-target">{tgt.id}</span>
                </button>
              );
            })}
            {incoming.map((e, i) => {
              const src = D.artifacts.find(x => x.id === e.source);
              const info = D.edgeTypes[e.type];
              return (
                <button key={`i${i}`} className="cv-edge-row" onClick={() => onSelect(src.id)}>
                  <span className="cv-edge-arrow" style={{ color: info.color, opacity: 0.6 }}>←</span>
                  <span className="cv-edge-type" style={{ color: info.color, opacity: 0.85 }}>{e.type}</span>
                  <span className="cv-edge-target">{src.id}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {provEntries.length > 0 && (
        <div className="cv-detail-section">
          <div className="cv-detail-label">provenance <span className="cv-detail-count">{provEntries.length}</span></div>
          <div className="cv-prov-list">
            {provEntries.map((p, i) => (
              <div key={i} className="cv-prov-row">
                <span className="cv-prov-time">{p.time}</span>
                <span className={`cv-prov-op ${p.op}`}>{p.op}</span>
                <ActorChip actor={p.actor} />
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(<App />);
