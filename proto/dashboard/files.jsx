// Files view — Google Drive-style browser of org context

const { useState: useStateF, useMemo: useMemoF, useRef: useRefF, useEffect: useEffectF } = React;

function getFolderChildren(allFolders, parentPath) {
  // returns folder paths whose parent is exactly `parentPath`
  return allFolders
    .filter(f => {
      const parts = f.path.split('/');
      const parent = parts.slice(0, -1).join('/');
      return parent === parentPath;
    })
    .map(f => f.path);
}

function FolderIcon({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none">
      <path d="M1.5 4.5C1.5 3.95 1.95 3.5 2.5 3.5H6L7.5 5H13.5C14.05 5 14.5 5.45 14.5 6V12.5C14.5 13.05 14.05 13.5 13.5 13.5H2.5C1.95 13.5 1.5 13.05 1.5 12.5V4.5Z"
        fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
    </svg>
  );
}
window.FolderIcon = FolderIcon;

function CaretIcon() {
  return (
    <svg width="8" height="8" viewBox="0 0 8 8" fill="none">
      <path d="M2.5 1.5L5.5 4L2.5 6.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
window.CaretIcon = CaretIcon;

// ---------- Files View ----------

function FilesView({ folderPath, setFolderPath, selectedId, setSelectedId, onUpload }) {
  const D = window.CV_DATA;
  const [search, setSearch] = useStateF('');
  const [draggingOver, setDraggingOver] = useStateF(false);
  const dragCount = useRefF(0);

  // Children of current folder
  const childFolders = useMemoF(() => {
    // Org root: list department roots (depts ARE the top-level folders)
    if (!folderPath) {
      return D.domains.map(d => d.id);
    }
    return getFolderChildren(D.folders, folderPath);
  }, [folderPath]);

  // Files directly in current folder
  const childFiles = useMemoF(() => {
    return D.artifacts.filter(a => a.folder === folderPath);
  }, [folderPath]);

  // Apply search across both
  const q = search.trim().toLowerCase();
  const filteredFolders = q
    ? childFolders.filter(p => p.toLowerCase().includes(q))
    : childFolders;
  const filteredFiles = q
    ? childFiles.filter(a => a.title.toLowerCase().includes(q) || a.id.toLowerCase().includes(q) || a.author.toLowerCase().includes(q))
    : childFiles;

  // Breadcrumb segments
  const segments = folderPath ? folderPath.split('/') : [];
  const dept = segments[0] ? D.domains.find(d => d.id === segments[0]) : null;

  // Folder size counts
  const countInFolder = (path) => {
    const prefix = path + '/';
    return D.artifacts.filter(a => a.folder === path || a.folder.startsWith(prefix)).length;
  };

  const handleDragEnter = (e) => {
    e.preventDefault();
    dragCount.current++;
    setDraggingOver(true);
  };
  const handleDragLeave = (e) => {
    e.preventDefault();
    dragCount.current--;
    if (dragCount.current <= 0) {
      dragCount.current = 0;
      setDraggingOver(false);
    }
  };
  const handleDragOver = (e) => { e.preventDefault(); };
  const handleDrop = (e) => {
    e.preventDefault();
    dragCount.current = 0;
    setDraggingOver(false);
    if (onUpload) onUpload();
  };

  return (
    <div
      className="cv-files-wrap"
      style={{ position: 'relative' }}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {/* Breadcrumb */}
      <div className="cv-files-breadcrumb">
        <button className={`cv-bc-crumb ${!folderPath ? 'current' : ''}`} onClick={() => setFolderPath('')}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
            <path d="M2 7.5L8 2.5L14 7.5V13C14 13.27 13.77 13.5 13.5 13.5H10V9.5H6V13.5H2.5C2.23 13.5 2 13.27 2 13V7.5Z"
              stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
          </svg>
          {D.org.name}
        </button>
        {segments.map((seg, i) => {
          const path = segments.slice(0, i + 1).join('/');
          const isLast = i === segments.length - 1;
          const label = i === 0 ? (D.domains.find(d => d.id === seg)?.label || seg) : seg;
          return (
            <React.Fragment key={path}>
              <span className="cv-bc-sep">/</span>
              <button
                className={`cv-bc-crumb ${isLast ? 'current' : ''}`}
                onClick={() => setFolderPath(path)}
              >
                {i === 0 && (
                  <span className="cv-domain-dot" style={{ background: dept ? dept.color : 'var(--text-4)' }} />
                )}
                {label}
              </button>
            </React.Fragment>
          );
        })}
      </div>

      {/* Toolbar */}
      <div className="cv-files-toolbar">
        <div className="cv-files-search">
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
            <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.3" />
            <line x1="10.5" y1="10.5" x2="13.5" y2="13.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          </svg>
          <input
            type="text"
            placeholder={folderPath ? `Search in ${segments[segments.length - 1]}` : 'Search all departments'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="cv-files-mode-actions">
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-3)' }}>
            {filteredFolders.length + filteredFiles.length} items
          </span>
          <button className="cv-btn" onClick={onUpload}>
            <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
              <path d="M6 9V2M6 2L3 5M6 2L9 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M2 10H10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            Upload
          </button>
          <button className="cv-btn cv-btn-primary">
            <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
              <path d="M6 2V10M2 6H10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
            New
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="cv-files-table-head">
        <div></div>
        <div>name</div>
        <div>owner</div>
        <div>updated</div>
        <div>version</div>
        <div style={{ textAlign: 'right' }}>size</div>
      </div>
      <div className="cv-files-list">
        {filteredFolders.length === 0 && filteredFiles.length === 0 && (
          <div style={{ padding: '60px 28px', textAlign: 'center', color: 'var(--text-3)', fontSize: 13 }}>
            {q ? 'No matches' : 'This folder is empty'}
          </div>
        )}

        {/* Folders first */}
        {filteredFolders.map(path => {
          const segs = path.split('/');
          const name = segs[segs.length - 1];
          const isDeptRoot = segs.length === 1;
          const d = isDeptRoot ? D.domains.find(x => x.id === segs[0]) : null;
          return (
            <div key={path} className="cv-files-row" onDoubleClick={() => setFolderPath(path)} onClick={() => setFolderPath(path)}>
              <div className="cv-file-icon folder" style={{ color: d ? d.color : 'var(--accent-text)' }}>
                <FolderIcon size={20} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="cv-file-name">{isDeptRoot ? d.label : name}</div>
                <div className="cv-file-uri">{path}</div>
              </div>
              <div className="cv-file-meta">{countInFolder(path)} items</div>
              <div className="cv-file-meta">—</div>
              <div></div>
              <div className="cv-file-meta" style={{ textAlign: 'right' }}>folder</div>
            </div>
          );
        })}

        {/* Files */}
        {filteredFiles.map(a => {
          return (
            <div
              key={a.id}
              className={`cv-files-row ${selectedId === a.id ? 'selected' : ''}`}
              onClick={() => setSelectedId(a.id)}
            >
              <div className={`cv-file-icon ext-${a.ext || 'md'}`}>{(a.ext || 'md').toUpperCase()}</div>
              <div style={{ minWidth: 0 }}>
                <div className="cv-file-name">{a.title}</div>
                <div className="cv-file-uri">{a.uri}</div>
              </div>
              <div className="cv-file-meta">
                <ActorChip actor={a.author} />
              </div>
              <div className="cv-file-meta">{a.updated}</div>
              <div><span className="cv-file-version">v{a.version}</span></div>
              <div className="cv-file-meta" style={{ textAlign: 'right' }}>{a.size}</div>
            </div>
          );
        })}
      </div>

      {/* Drop overlay */}
      {draggingOver && (
        <div className="cv-files-drop-overlay">
          <div style={{ textAlign: 'center' }}>
            <div className="cv-files-drop-msg">Drop to upload</div>
            <div className="cv-files-drop-msg-mono">→ {folderPath || D.org.id}</div>
          </div>
        </div>
      )}
    </div>
  );
}
window.FilesView = FilesView;

// ---------- Department tree (sidebar) ----------

function DepartmentsTree({ folderPath, setFolderPath, openMode, setOpenMode }) {
  const D = window.CV_DATA;
  const [expanded, setExpanded] = useStateF(() => new Set(['engineering']));

  const counts = useMemoF(() => {
    const map = {};
    for (const a of D.artifacts) map[a.domain] = (map[a.domain] || 0) + 1;
    return map;
  }, []);

  const toggle = (id) => {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  return (
    <div className="cv-domains">
      <button
        className={`cv-dept-row ${!folderPath ? 'active' : ''}`}
        onClick={() => { setFolderPath(''); setOpenMode('files'); }}
      >
        <span className="cv-dept-caret empty" />
        <span className="cv-domain-dot" style={{ background: 'var(--text-4)' }} />
        <span style={{ flex: 1, fontFamily: 'var(--font-mono)', fontSize: 12 }}>all departments</span>
        <span className="cv-domain-count">{D.artifacts.length}</span>
      </button>

      {D.domains.map(d => {
        const isOpen = expanded.has(d.id);
        const folders = D.folders.filter(f => f.dept === d.id && f.path.split('/').length === 2);
        const isActive = folderPath === d.id || folderPath.startsWith(d.id + '/');
        return (
          <React.Fragment key={d.id}>
            <button
              className={`cv-dept-row ${folderPath === d.id ? 'active' : ''}`}
              onClick={() => {
                if (folderPath !== d.id) {
                  setFolderPath(d.id);
                  setOpenMode('files');
                  setExpanded(prev => new Set(prev).add(d.id));
                } else {
                  toggle(d.id);
                }
              }}
            >
              <span
                className={`cv-dept-caret ${isOpen ? 'open' : ''} ${folders.length === 0 ? 'empty' : ''}`}
                onClick={(e) => { e.stopPropagation(); toggle(d.id); }}
              >
                <CaretIcon />
              </span>
              <span className="cv-domain-dot" style={{ background: d.color, boxShadow: `0 0 6px ${d.color}80` }} />
              <span style={{ flex: 1, fontSize: 12.5 }}>{d.label}</span>
              <span className="cv-domain-count">{counts[d.id] || 0}</span>
            </button>
            {isOpen && folders.map(f => {
              const name = f.path.split('/')[1];
              const count = D.artifacts.filter(a => a.folder === f.path || a.folder.startsWith(f.path + '/')).length;
              return (
                <button
                  key={f.path}
                  className={`cv-dept-folder ${folderPath === f.path ? 'active' : ''}`}
                  onClick={() => { setFolderPath(f.path); setOpenMode('files'); }}
                >
                  <span />
                  <span className="cv-dept-folder-icon"><FolderIcon size={12} /></span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
                  <span className="cv-dept-folder-count">{count}</span>
                </button>
              );
            })}
          </React.Fragment>
        );
      })}
    </div>
  );
}
window.DepartmentsTree = DepartmentsTree;

// ---------- Org switcher ----------

function OrgSwitcher() {
  const D = window.CV_DATA;
  const [open, setOpen] = useStateF(false);
  const [activeId, setActiveId] = useStateF(D.org.id);
  const wrapRef = useRefF(null);

  useEffectF(() => {
    if (!open) return;
    const onDoc = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const active = D.orgs.find(o => o.id === activeId) || D.org;
  const glyph = (name) => name.slice(0, 2).toUpperCase();

  return (
    <div className="cv-org-switcher" ref={wrapRef}>
      <button className="cv-org-button" onClick={() => setOpen(o => !o)}>
        <span className="cv-org-glyph">{glyph(active.name)}</span>
        <span style={{ minWidth: 0, overflow: 'hidden' }}>
          <div className="cv-org-name" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{active.name}</div>
          <div className="cv-org-plan">{active.plan} · {active.members} members</div>
        </span>
        <svg className="cv-org-caret" width="10" height="10" viewBox="0 0 10 10" fill="none">
          <path d="M2.5 4L5 6.5L7.5 4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div className="cv-org-menu">
          {D.orgs.map(o => (
            <button
              key={o.id}
              className={`cv-org-menu-item ${o.id === activeId ? 'active' : ''}`}
              onClick={() => { setActiveId(o.id); setOpen(false); }}
            >
              <span className="cv-org-glyph">{glyph(o.name)}</span>
              <span style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 500, fontSize: 12.5 }}>{o.name}</div>
                <div className="cv-org-menu-item-meta">{o.plan} · {o.members}</div>
              </span>
              {o.id === activeId && (
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                  <path d="M2.5 6L5 8.5L9.5 3.5" stroke="var(--accent-text)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </button>
          ))}
          <div className="cv-org-menu-divider" />
          <button className="cv-org-menu-action">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M6 2V10M2 6H10" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
            New organization
          </button>
        </div>
      )}
    </div>
  );
}
window.OrgSwitcher = OrgSwitcher;

// ---------- View Mode Toggle (Graph / Files) ----------

function ViewModeToggle({ mode, setMode }) {
  return (
    <div className="cv-view-toggle" role="tablist" aria-label="View mode">
      <button
        className={`cv-view-toggle-btn ${mode === 'graph' ? 'active' : ''}`}
        onClick={() => setMode('graph')}
        role="tab"
        aria-selected={mode === 'graph'}
      >
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
          <circle cx="3.5" cy="3.5" r="2" stroke="currentColor" strokeWidth="1.3" />
          <circle cx="12.5" cy="3.5" r="2" stroke="currentColor" strokeWidth="1.3" />
          <circle cx="8" cy="12.5" r="2" stroke="currentColor" strokeWidth="1.3" />
          <line x1="5" y1="4.5" x2="11" y2="4.5" stroke="currentColor" strokeWidth="1.1" />
          <line x1="4.5" y1="5" x2="7.2" y2="11" stroke="currentColor" strokeWidth="1.1" />
          <line x1="11.5" y1="5" x2="8.8" y2="11" stroke="currentColor" strokeWidth="1.1" />
        </svg>
        Graph
      </button>
      <button
        className={`cv-view-toggle-btn ${mode === 'files' ? 'active' : ''}`}
        onClick={() => setMode('files')}
        role="tab"
        aria-selected={mode === 'files'}
      >
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
          <path d="M1.5 4.5C1.5 3.95 1.95 3.5 2.5 3.5H6L7.5 5H13.5C14.05 5 14.5 5.45 14.5 6V12.5C14.5 13.05 14.05 13.5 13.5 13.5H2.5C1.95 13.5 1.5 13.05 1.5 12.5V4.5Z"
            stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
        </svg>
        Files
      </button>
    </div>
  );
}
window.ViewModeToggle = ViewModeToggle;
