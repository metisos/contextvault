// Uploads view — drop zone + processed file list

const { useState: useStateU, useRef: useRefU, useEffect: useEffectU } = React;

const SEED_UPLOADS = [
  { id: 'u1', name: 'acme-msa-v2.pdf',           ext: 'pdf', size: '124 KB', uri: 'ctx://acme/legal/contract-acme',         status: 'extracted', author: 'extraction-bot', time: '1w ago' },
  { id: 'u2', name: 'q3-incident-transcript.md', ext: 'md',  size: '8.4 KB', uri: 'ctx://acme/engineering/q3-postmortem',   status: 'extracted', author: 'sarah.chen',     time: '2m ago' },
  { id: 'u3', name: 'globex-call-recording.vtt', ext: 'vtt', size: '12.1 KB',uri: 'ctx://acme/sales/call-globex-q4',        status: 'extracted', author: 'extraction-bot', time: '5h ago' },
  { id: 'u4', name: 'pricing-deck-draft.pptx',   ext: 'pptx',size: '2.8 MB', uri: 'ctx://acme/sales/off-price-deck',        status: 'extracted', author: 'mike.ross',      time: '1h ago' },
];

function bytesToLabel(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}

function extOf(name) {
  const m = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : 'bin';
}

function slugify(s) {
  return s.toLowerCase().replace(/\.[^.]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
}

function UploadsView() {
  const [files, setFiles] = useStateU(SEED_UPLOADS);
  const [drag, setDrag] = useStateU(false);
  const [target, setTarget] = useStateU('ctx://acme/sales/');
  const inputRef = useRefU(null);

  // Drive any "uploading" entries to "extracted"
  useEffectU(() => {
    const t = setInterval(() => {
      setFiles(curr => curr.map(f => {
        if (f.status === 'uploading') {
          const p = (f.progress || 0) + 8 + Math.random() * 14;
          if (p >= 100) return { ...f, progress: 100, status: 'extracting' };
          return { ...f, progress: p };
        }
        if (f.status === 'extracting') {
          const p = (f.extractProgress || 0) + 12 + Math.random() * 18;
          if (p >= 100) return { ...f, extractProgress: 100, status: 'extracted', author: 'extraction-bot' };
          return { ...f, extractProgress: p };
        }
        return f;
      }));
    }, 320);
    return () => clearInterval(t);
  }, []);

  const addFiles = (fileList) => {
    const arr = Array.from(fileList);
    const now = Date.now();
    const newOnes = arr.map((f, i) => ({
      id: 'u' + (now + i),
      name: f.name,
      ext: extOf(f.name),
      size: bytesToLabel(f.size),
      uri: target + slugify(f.name),
      status: 'uploading',
      progress: 0,
      author: '—',
      time: 'now',
    }));
    setFiles(curr => [...newOnes, ...curr]);
  };

  const onDrop = (e) => {
    e.preventDefault(); setDrag(false);
    if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
  };

  const onPick = (e) => {
    if (e.target.files?.length) addFiles(e.target.files);
    e.target.value = '';
  };

  const remove = (id) => setFiles(curr => curr.filter(f => f.id !== id));

  // Summary
  const total = files.length;
  const inFlight = files.filter(f => f.status !== 'extracted').length;
  const totalSizeMB = (files.reduce((s, f) => {
    const m = f.size.match(/([\d.]+)\s*(B|KB|MB)/);
    if (!m) return s;
    const v = parseFloat(m[1]);
    return s + (m[2] === 'MB' ? v : m[2] === 'KB' ? v / 1024 : v / 1024 / 1024);
  }, 0)).toFixed(2);

  return (
    <div style={{ flex: 1, overflow: 'auto', padding: '0 var(--view-pad, 28px) 32px' }}>
      <div style={{ maxWidth: 920 }}>

        {/* Drop zone */}
        <div
          className={`cv-drop ${drag ? 'dragover' : ''}`}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={onDrop}
        >
          <div className="cv-drop-icon">
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
              <path d="M10 13V4M10 4L6 8M10 4L14 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M3 14V16C3 16.5523 3.44772 17 4 17H16C16.5523 17 17 16.5523 17 16V14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </div>
          <div className="cv-drop-title">Drop files to ingest</div>
          <div className="cv-drop-sub">PDF, Markdown, DOCX, VTT, PPTX up to 50 MB. Files are extracted, embedded, and registered as artifacts.</div>
          <span className="cv-drop-cta">Choose files</span>
          <input ref={inputRef} type="file" multiple style={{ display: 'none' }} onChange={onPick} />
        </div>

        {/* Target URI */}
        <div className="cv-upload-target">
          <span className="cv-upload-target-label">target prefix</span>
          <input
            className="cv-upload-target-input"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            spellCheck={false}
          />
        </div>

        {/* List */}
        <div className="cv-upload-list">
          {files.length === 0 && (
            <div className="cv-upload-empty">No uploads yet.</div>
          )}
          {files.map(f => {
            const isExtracted = f.status === 'extracted';
            const isUploading = f.status === 'uploading';
            const isExtracting = f.status === 'extracting';
            return (
              <div key={f.id} className="cv-upload-row">
                <div className="cv-upload-icon">{f.ext}</div>
                <div style={{ minWidth: 0 }}>
                  <div className="cv-upload-name">{f.name}</div>
                  <div className="cv-upload-uri">{f.uri}</div>
                  {(isUploading || isExtracting) && (
                    <div className="cv-upload-progress">
                      <div className="cv-upload-progress-bar" style={{
                        width: (isUploading ? (f.progress || 0) : (f.extractProgress || 0)) + '%'
                      }} />
                    </div>
                  )}
                </div>
                <span className="cv-upload-size">{f.size}</span>
                <span className={`cv-upload-status ${!isExtracted ? 'processing' : ''}`}>
                  {isUploading && (
                    <>
                      <Spinner />
                      uploading
                    </>
                  )}
                  {isExtracting && (
                    <>
                      <Spinner />
                      extracting
                    </>
                  )}
                  {isExtracted && (
                    <>
                      <CheckIcon />
                      extracted
                    </>
                  )}
                </span>
                <span className="cv-upload-time mono">{f.time}</span>
                <button className="cv-upload-x" onClick={() => remove(f.id)} title="remove">×</button>
              </div>
            );
          })}
        </div>

        {/* Summary */}
        <div className="cv-uploads-summary">
          <div className="cv-summary-card">
            <div className="cv-summary-label">total files</div>
            <div className="cv-summary-value">{total}</div>
            <div className="cv-summary-sub">across {new Set(files.map(f => f.ext)).size} formats</div>
          </div>
          <div className="cv-summary-card">
            <div className="cv-summary-label">total size</div>
            <div className="cv-summary-value">{totalSizeMB} <span style={{ fontSize: 13, color: 'var(--text-3)' }}>MB</span></div>
            <div className="cv-summary-sub">post-extraction, stored as artifacts</div>
          </div>
          <div className="cv-summary-card">
            <div className="cv-summary-label">in flight</div>
            <div className="cv-summary-value" style={{ color: inFlight > 0 ? 'var(--accent-text)' : 'var(--text-1)' }}>{inFlight}</div>
            <div className="cv-summary-sub">{inFlight === 0 ? 'pipeline idle' : 'extraction-bot working'}</div>
          </div>
        </div>

      </div>
    </div>
  );
}

function Spinner() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12">
      <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeOpacity="0.2" strokeWidth="1.4" fill="none" />
      <path d="M6 1.5 A 4.5 4.5 0 0 1 10.5 6" stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" />
    </svg>
  );
}
function CheckIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12">
      <path d="M2.5 6.5 L 5 9 L 9.5 3.5" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

window.UploadsView = UploadsView;
