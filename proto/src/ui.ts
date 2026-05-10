// Self-contained desktop UI served at "/".
// Single HTML page, inline CSS/JS, SSE-live, two-tab-friendly.

export const UI_HTML = /* html */ `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>MetisOS — Context Vault</title>
<style>
  :root {
    --bg-1: #0b1022;
    --bg-2: #1a1f3a;
    --ink: #e7ecff;
    --ink-dim: #9aa4c4;
    --card: rgba(255,255,255,0.06);
    --card-strong: rgba(255,255,255,0.12);
    --accent: #7cc4ff;
    --accent-2: #b08aff;
    --edge: rgba(176,138,255,0.7);
    --ok: #58e1a0;
  }
  * { box-sizing: border-box; }
  html, body { margin:0; padding:0; height:100%; overflow:hidden; font-family: -apple-system, BlinkMacSystemFont, "SF Pro", "Helvetica Neue", Arial, sans-serif; }
  body {
    color: var(--ink);
    background:
      radial-gradient(ellipse at 20% 0%, #1a2654 0%, transparent 55%),
      radial-gradient(ellipse at 80% 100%, #2b1a54 0%, transparent 55%),
      linear-gradient(180deg, var(--bg-1), var(--bg-2));
    display: grid;
    grid-template-rows: auto 1fr auto;
    grid-template-columns: 220px 1fr 420px;
    grid-template-areas:
      "head head head"
      "nav  main chat"
      "foot foot foot";
  }
  header { grid-area: head; }
  #left-nav { grid-area: nav; }
  main { grid-area: main; }
  #chat-panel { grid-area: chat; }
  footer { grid-area: foot; }
  header {
    padding: 10px 18px;
    background: rgba(10,14,30,0.55);
    backdrop-filter: blur(10px);
    border-bottom: 1px solid rgba(255,255,255,0.07);
    display:flex; align-items:center; justify-content:space-between;
    z-index: 10;
  }
  header h1 { margin:0; font-size: 14px; font-weight: 600; letter-spacing: 0.3px; }
  header .meta { font-size: 12px; color: var(--ink-dim); display:flex; gap:14px; align-items:center; }
  .dot { display:inline-block; width:8px; height:8px; border-radius: 50%; background: var(--ok); box-shadow: 0 0 8px var(--ok); margin-right: 6px; vertical-align: middle; }
  .dot.off { background: #555; box-shadow: none; }
  main {
    position: relative;
    overflow: auto;
    padding: 28px;
  }
  .domain-block { margin-bottom: 34px; }
  .domain-block h2 {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 2px;
    color: var(--ink-dim);
    margin: 0 0 14px 6px;
    font-weight: 500;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
    gap: 14px 10px;
  }
  .file {
    background: var(--card);
    border: 1px solid rgba(255,255,255,0.06);
    border-radius: 10px;
    padding: 14px 8px 10px;
    text-align: center;
    cursor: pointer;
    transition: transform 120ms ease, background 120ms ease, border-color 120ms ease;
    user-select: none;
    overflow: hidden;
  }
  .file:hover { background: var(--card-strong); border-color: rgba(255,255,255,0.14); transform: translateY(-1px); }
  .file .icon { font-size: 30px; margin-bottom: 8px; filter: drop-shadow(0 2px 2px rgba(0,0,0,0.3)); }
  .file .name { font-size: 12px; word-break: break-word; line-height: 1.25; color: var(--ink); }
  .file .meta { font-size: 10px; color: var(--ink-dim); margin-top: 4px; }
  .file.just-updated { animation: flash 1.6s ease-out; }
  @keyframes flash {
    0% { background: rgba(124,196,255,0.35); border-color: var(--accent); }
    100% { background: var(--card); border-color: rgba(255,255,255,0.06); }
  }
  .file.just-created .icon { animation: pop 0.8s ease-out; }
  @keyframes pop {
    0% { transform: scale(0.5); opacity: 0; }
    60% { transform: scale(1.2); }
    100% { transform: scale(1); opacity: 1; }
  }
  footer {
    background: rgba(0,0,0,0.35);
    border-top: 1px solid rgba(255,255,255,0.07);
    padding: 8px 14px;
    font-size: 11px;
    color: var(--ink-dim);
    display: flex; gap: 22px; align-items: center;
    max-height: 140px; overflow: auto;
  }
  footer strong { color: var(--ink); font-weight: 600; margin-right: 8px; }
  .feed { display:flex; flex-direction: column-reverse; gap: 2px; flex:1; }
  .feed-item { font-family: "SF Mono", ui-monospace, monospace; font-size: 10px; opacity: 0.85; }
  .feed-item.created { color: var(--ok); }
  .feed-item.updated { color: var(--accent); }
  .feed-item.deleted { color: #ff8694; }
  .feed-item.edge { color: var(--accent-2); }
  /* modal */
  .modal {
    position: fixed; inset: 0;
    background: rgba(4,6,14,0.6);
    backdrop-filter: blur(4px);
    display: none; align-items: center; justify-content: center;
    z-index: 100;
  }
  .modal.show { display: flex; }
  .panel {
    width: min(820px, 92vw);
    max-height: 85vh;
    background: linear-gradient(180deg, #1a1f3a, #141933);
    border: 1px solid rgba(255,255,255,0.08);
    border-radius: 12px;
    display: flex; flex-direction: column;
    overflow: hidden;
    box-shadow: 0 20px 60px rgba(0,0,0,0.6);
  }
  .panel header {
    background: rgba(0,0,0,0.25);
    border: 0;
    padding: 10px 16px;
  }
  .panel .title { font-size: 13px; font-weight: 600; }
  .panel .uri { font-size: 11px; color: var(--ink-dim); font-family: "SF Mono", ui-monospace, monospace; }
  .panel .close { cursor: pointer; color: var(--ink-dim); font-size: 18px; padding: 0 8px; }
  .panel .close:hover { color: var(--ink); }
  .body { padding: 18px; overflow: auto; }
  .body pre {
    background: rgba(0,0,0,0.35);
    border: 1px solid rgba(255,255,255,0.05);
    border-radius: 8px;
    padding: 14px;
    font-family: "SF Mono", ui-monospace, monospace;
    font-size: 12px;
    line-height: 1.55;
    white-space: pre-wrap;
    color: #eef3ff;
    margin: 0 0 18px;
  }
  .details { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; font-size: 12px; }
  .section h3 { font-size: 10px; letter-spacing: 2px; text-transform: uppercase; color: var(--ink-dim); margin: 0 0 8px; font-weight: 500; }
  .kv { display: flex; gap: 8px; margin-bottom: 4px; }
  .kv .k { color: var(--ink-dim); min-width: 72px; }
  .kv .v { color: var(--ink); font-family: "SF Mono", ui-monospace, monospace; font-size: 11px; word-break: break-all; }
  .list { list-style:none; padding:0; margin:0; display:flex; flex-direction:column; gap:4px; }
  .list li { font-family: "SF Mono", ui-monospace, monospace; font-size: 11px; color: var(--ink); background: rgba(255,255,255,0.04); padding: 5px 8px; border-radius: 4px; }
  .list li .muted { color: var(--ink-dim); }
  .empty { color: var(--ink-dim); font-style: italic; font-size: 11px; }

  /* compose button + agent pill in header */
  .header-actions { display:flex; gap: 10px; align-items: center; }
  .compose-btn {
    background: linear-gradient(135deg, var(--accent) 0%, var(--accent-2) 100%);
    color: #0b1022; font-weight: 600; font-size: 12px;
    border: 0; border-radius: 7px; padding: 6px 12px; cursor: pointer;
    box-shadow: 0 2px 8px rgba(124,196,255,0.25);
    transition: transform 100ms ease, box-shadow 100ms ease;
  }
  .compose-btn:hover { transform: translateY(-1px); box-shadow: 0 4px 12px rgba(124,196,255,0.4); }
  .agent-pill {
    display: inline-flex; align-items: center; gap: 5px;
    background: rgba(88, 225, 160, 0.12);
    border: 1px solid rgba(88, 225, 160, 0.35);
    border-radius: 999px; padding: 3px 9px; font-size: 11px;
    color: var(--ok);
  }
  .agent-pill .dot { background: var(--ok); box-shadow: 0 0 6px var(--ok); animation: pulse 2s infinite; }
  .agent-pill.empty { background: rgba(154,164,196,0.1); border-color: rgba(154,164,196,0.25); color: var(--ink-dim); }
  .agent-pill.empty .dot { background: #555; box-shadow: none; animation: none; }
  @keyframes pulse {
    0%,100% { opacity: 1; }
    50% { opacity: 0.4; }
  }

  /* file-card badges */
  .file { position: relative; }
  .file .badge {
    position: absolute; top: 6px; right: 6px;
    font-size: 9px; font-weight: 700; letter-spacing: 0.5px;
    padding: 2px 6px; border-radius: 4px; text-transform: uppercase;
    pointer-events: none;
  }
  .file.scanning .badge {
    background: rgba(255, 200, 80, 0.22);
    color: #ffd97a;
    border: 1px solid rgba(255,200,80,0.4);
    animation: pulse 1.5s infinite;
  }
  .file.flagged-source { border-color: rgba(255, 100, 100, 0.55) !important; box-shadow: 0 0 0 1px rgba(255,100,100,0.25), 0 0 16px rgba(255,80,80,0.18); }
  .file.flagged-source .badge {
    background: rgba(255, 80, 80, 0.22);
    color: #ff8a8a;
    border: 1px solid rgba(255,80,80,0.5);
  }
  .file.is-flag {
    border-color: rgba(255, 80, 80, 0.55) !important;
    background: rgba(80, 20, 30, 0.22);
  }
  .file.is-flag .icon { filter: drop-shadow(0 0 6px rgba(255,100,100,0.5)); }
  .file.is-flag .badge {
    background: rgba(255, 80, 80, 0.32);
    color: #ffb0b0;
    border: 1px solid rgba(255,80,80,0.55);
  }

  /* compose modal form */
  .form-row { display: flex; flex-direction: column; gap: 5px; margin-bottom: 14px; }
  .form-row label { font-size: 10px; text-transform: uppercase; letter-spacing: 1.5px; color: var(--ink-dim); font-weight: 500; }
  .form-row input, .form-row select, .form-row textarea {
    background: rgba(0,0,0,0.35);
    border: 1px solid rgba(255,255,255,0.1);
    border-radius: 6px;
    color: var(--ink);
    font-family: inherit; font-size: 13px;
    padding: 8px 10px;
    outline: none;
    transition: border-color 120ms ease;
  }
  .form-row textarea { font-family: "SF Mono", ui-monospace, monospace; font-size: 12px; resize: vertical; min-height: 200px; line-height: 1.5; }
  .form-row input:focus, .form-row select:focus, .form-row textarea:focus { border-color: var(--accent); }
  .form-row .hint { font-size: 11px; color: var(--ink-dim); }
  .form-actions { display: flex; gap: 10px; justify-content: flex-end; margin-top: 10px; }
  .form-actions button {
    border: 1px solid rgba(255,255,255,0.15);
    background: rgba(255,255,255,0.04);
    color: var(--ink);
    font-size: 12px; font-weight: 500;
    padding: 8px 16px; border-radius: 6px; cursor: pointer;
  }
  .form-actions button.primary {
    background: linear-gradient(135deg, var(--accent) 0%, var(--accent-2) 100%);
    border-color: transparent;
    color: #0b1022; font-weight: 600;
  }
  .form-actions button:hover { transform: translateY(-1px); }

  /* ===== Left navigation (Drive-style folder list) ===== */
  #left-nav {
    background: rgba(8, 12, 26, 0.55);
    backdrop-filter: blur(8px);
    border-right: 1px solid rgba(255,255,255,0.06);
    padding: 18px 12px;
    overflow-y: auto;
  }
  .nav-section { font-size: 10px; text-transform: uppercase; letter-spacing: 1.5px; color: var(--ink-dim); margin: 4px 8px 8px; font-weight: 500; }
  .nav-item {
    display: flex; align-items: center; gap: 10px;
    padding: 7px 10px; margin: 2px 0;
    border-radius: 6px;
    cursor: pointer;
    font-size: 13px;
    color: var(--ink);
    transition: background 100ms ease;
  }
  .nav-item:hover { background: rgba(255,255,255,0.04); }
  .nav-item.active { background: rgba(124,196,255,0.16); color: var(--accent); }
  .nav-item .nav-icon { font-size: 16px; line-height: 1; opacity: 0.85; }
  .nav-item .nav-label { flex: 1; }
  .nav-item .nav-count { font-size: 11px; color: var(--ink-dim); background: rgba(255,255,255,0.05); padding: 1px 6px; border-radius: 8px; }
  .nav-item.active .nav-count { background: rgba(124,196,255,0.2); color: var(--accent); }

  /* ===== Main grid tweaks for Drive feel ===== */
  main { padding: 22px 28px; }
  .domain-block h2 {
    display: flex; align-items: center; gap: 8px;
    text-transform: none; letter-spacing: 0;
    font-size: 13px; font-weight: 600; color: var(--ink);
    margin: 0 0 12px;
    padding: 0 0 8px;
    border-bottom: 1px solid rgba(255,255,255,0.05);
  }
  .domain-block h2 .domain-count { font-size: 11px; color: var(--ink-dim); font-weight: 400; }
  .grid { grid-template-columns: repeat(auto-fill, minmax(125px, 1fr)); gap: 16px 12px; }
  .file { padding: 16px 8px 12px; border-radius: 12px; background: rgba(255,255,255,0.04); }
  .file:hover { background: rgba(255,255,255,0.10); }
  .file .icon { font-size: 36px; }
  .file .name { font-size: 12px; font-weight: 500; }
  .file .meta { font-size: 10px; }

  /* ===== Right chat panel ===== */
  #chat-panel {
    background: rgba(8, 12, 26, 0.6);
    backdrop-filter: blur(8px);
    border-left: 1px solid rgba(255,255,255,0.07);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .chat-header {
    padding: 14px 18px;
    border-bottom: 1px solid rgba(255,255,255,0.06);
    display: flex; align-items: center; justify-content: space-between;
  }
  .chat-header .title-row { display: flex; align-items: center; gap: 8px; }
  .chat-header .title-row .avatar {
    width: 28px; height: 28px; border-radius: 50%;
    background: linear-gradient(135deg, var(--accent) 0%, var(--accent-2) 100%);
    display: flex; align-items: center; justify-content: center;
    font-weight: 700; font-size: 13px; color: #0b1022;
  }
  .chat-header .title-row .name { font-size: 13px; font-weight: 600; }
  .chat-header .title-row .sub { font-size: 11px; color: var(--ink-dim); }
  .chat-header .reset-btn {
    background: transparent; border: 1px solid rgba(255,255,255,0.1);
    color: var(--ink-dim); font-size: 11px; cursor: pointer;
    padding: 4px 8px; border-radius: 5px;
  }
  .chat-header .reset-btn:hover { color: var(--ink); border-color: rgba(255,255,255,0.25); }
  #chat-thread {
    flex: 1; overflow-y: auto; padding: 18px;
    display: flex; flex-direction: column; gap: 14px;
  }
  .msg { display: flex; flex-direction: column; gap: 4px; max-width: 92%; }
  .msg.user { align-self: flex-end; }
  .msg .who { font-size: 10px; color: var(--ink-dim); text-transform: uppercase; letter-spacing: 1px; padding: 0 4px; }
  .msg.user .who { text-align: right; }
  .msg .bubble {
    padding: 10px 14px; border-radius: 12px;
    font-size: 13px; line-height: 1.55;
    background: rgba(255,255,255,0.05);
    border: 1px solid rgba(255,255,255,0.06);
    word-wrap: break-word; white-space: pre-wrap;
  }
  .msg.user .bubble {
    background: linear-gradient(135deg, rgba(124,196,255,0.18) 0%, rgba(176,138,255,0.18) 100%);
    border-color: rgba(124,196,255,0.3);
  }
  .msg .bubble code { background: rgba(0,0,0,0.4); padding: 1px 5px; border-radius: 3px; font-size: 12px; font-family: "SF Mono", ui-monospace, monospace; color: var(--accent); }
  .msg.thinking .bubble { color: var(--ink-dim); font-style: italic; }
  .msg.thinking .bubble::after {
    content: '·'; animation: dots 1.2s steps(4,end) infinite;
    display: inline-block; width: 24px; text-align: left;
  }
  @keyframes dots { 0%,20% { content: '·'; } 40% { content: '··'; } 60% { content: '···'; } 80%,100% { content: ''; } }
  .chat-input-row {
    border-top: 1px solid rgba(255,255,255,0.06);
    padding: 14px 16px;
    display: flex; gap: 10px; align-items: flex-end;
  }
  .chat-input-row textarea {
    flex: 1;
    background: rgba(0,0,0,0.35);
    border: 1px solid rgba(255,255,255,0.1);
    border-radius: 10px;
    color: var(--ink);
    font-family: inherit; font-size: 13px;
    padding: 10px 12px;
    resize: none;
    outline: none;
    line-height: 1.5;
    max-height: 160px;
  }
  .chat-input-row textarea:focus { border-color: var(--accent); }
  .chat-input-row button {
    background: linear-gradient(135deg, var(--accent) 0%, var(--accent-2) 100%);
    color: #0b1022; font-weight: 600; font-size: 12px;
    border: 0; border-radius: 8px; padding: 9px 16px; cursor: pointer;
  }
  .chat-input-row button:disabled { opacity: 0.4; cursor: not-allowed; }
  .chat-suggestions { padding: 8px 16px; display: flex; flex-wrap: wrap; gap: 6px; border-top: 1px solid rgba(255,255,255,0.04); }
  .chat-suggest {
    font-size: 11px; padding: 4px 10px; border-radius: 999px;
    background: rgba(124,196,255,0.08); color: var(--accent);
    border: 1px solid rgba(124,196,255,0.18); cursor: pointer;
  }
  .chat-suggest:hover { background: rgba(124,196,255,0.16); }
  .chat-meta { font-size: 10px; color: var(--ink-dim); padding: 4px 16px 0; }

  /* ===== upload UI ===== */
  .drop-overlay {
    position: absolute; inset: 0;
    display: none;
    align-items: center; justify-content: center;
    background: rgba(124,196,255,0.08);
    border: 2px dashed var(--accent);
    border-radius: 12px;
    pointer-events: none;
    z-index: 50;
  }
  .drop-overlay.show { display: flex; }
  .drop-overlay .msg {
    background: rgba(11,16,34,0.85);
    padding: 18px 26px;
    border-radius: 10px;
    border: 1px solid var(--accent);
    font-size: 14px; font-weight: 500;
    color: var(--accent);
  }
  .upload-list {
    list-style: none; padding: 0; margin: 8px 0 0;
    border: 1px solid rgba(255,255,255,0.08);
    border-radius: 6px;
    max-height: 180px; overflow-y: auto;
    background: rgba(0,0,0,0.2);
  }
  .upload-list li {
    display: flex; align-items: center; gap: 10px;
    padding: 8px 12px;
    font-size: 12px;
    border-bottom: 1px solid rgba(255,255,255,0.04);
  }
  .upload-list li:last-child { border-bottom: 0; }
  .upload-list .fname { flex: 1; }
  .upload-list .fsize { color: var(--ink-dim); font-size: 11px; }
  .upload-list .fstatus { font-size: 11px; }
  .upload-list .fstatus.ok { color: var(--ok); }
  .upload-list .fstatus.err { color: #ff8694; }
  .upload-list .fstatus.busy { color: var(--accent); }

  /* ===== misc ===== */
  footer { max-height: 100px; }
  ::-webkit-scrollbar { width: 8px; height: 8px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.08); border-radius: 4px; }
  ::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.16); }
</style>
</head>
<body>
<header>
  <h1 id="title">MetisOS — Context Vault</h1>
  <div class="meta">
    <span id="port"></span>
    <span id="peer-status"><span class="dot off"></span>no peer</span>
    <span id="sse-status"><span class="dot off"></span>feed</span>
    <span id="agents-pill" class="agent-pill empty" title="No operators online"><span class="dot"></span><span id="agents-text">no operators</span></span>
    <div class="header-actions">
      <button class="compose-btn" style="background: rgba(255,255,255,0.06); color: var(--ink); box-shadow: none; border: 1px solid rgba(255,255,255,0.12);" onclick="openUpload()">↑ Upload</button>
      <button class="compose-btn" onclick="openCompose()">+ New artifact</button>
    </div>
  </div>
</header>

<nav id="left-nav">
  <div class="nav-section">Vault</div>
  <div class="nav-item active" data-domain="" onclick="setActiveDomain('')">
    <span class="nav-icon">🗂</span><span class="nav-label">All artifacts</span><span class="nav-count" id="count-all">0</span>
  </div>
  <div class="nav-section" style="margin-top: 16px;">Domains</div>
  <div id="nav-domains"></div>
  <div class="nav-section" style="margin-top: 16px;">Live</div>
  <div class="nav-item" style="cursor: default;">
    <span class="nav-icon">🟢</span><span class="nav-label" id="nav-agents-label">No operators</span>
  </div>
</nav>

<main id="desktop">
  <div class="drop-overlay" id="drop-overlay"><div class="msg">Drop files to upload to the Vault</div></div>
</main>

<aside id="chat-panel">
  <div class="chat-header">
    <div class="title-row">
      <div class="avatar">M</div>
      <div>
        <div class="name">Metis</div>
        <div class="sub" id="chat-subtitle">grounded in your vault</div>
      </div>
    </div>
    <button class="reset-btn" onclick="resetChat()" title="Clear conversation">clear</button>
  </div>
  <div id="chat-thread">
    <div class="msg">
      <div class="who">metis</div>
      <div class="bubble">Hi. I have read access to your Context Vault. Ask me about anything in it — incidents, decisions, customer calls, contracts, compliance.</div>
    </div>
  </div>
  <div class="chat-suggestions" id="chat-suggestions">
    <div class="chat-suggest" onclick="useSuggestion(this)">What happened in the Q3 outage?</div>
    <div class="chat-suggest" onclick="useSuggestion(this)">What did customers ask for in Q4?</div>
    <div class="chat-suggest" onclick="useSuggestion(this)">Any compliance flags right now?</div>
    <div class="chat-suggest" onclick="useSuggestion(this)">Draft an exec brief connecting the Q3 outage to the Q4 customer calls and link it to its sources.</div>
  </div>
  <div class="chat-input-row">
    <textarea id="chat-input" rows="1" placeholder="Ask Metis…" onkeydown="onChatKey(event)"></textarea>
    <button id="chat-send" onclick="sendChat()">Send</button>
  </div>
  <div class="chat-meta" id="chat-meta">&nbsp;</div>
</aside>

<footer>
  <strong>activity</strong>
  <div class="feed" id="feed"></div>
</footer>

<div class="modal" id="modal" onclick="if(event.target.id==='modal') closeModal()">
  <div class="panel">
    <header>
      <div style="flex:1">
        <div class="title" id="m-title">—</div>
        <div class="uri" id="m-uri">—</div>
      </div>
      <div class="close" onclick="closeModal()">✕</div>
    </header>
    <div class="body">
      <pre id="m-content"></pre>
      <div class="details">
        <div class="section">
          <h3>metadata</h3>
          <div class="kv"><div class="k">version</div><div class="v" id="m-version"></div></div>
          <div class="kv"><div class="k">author</div><div class="v" id="m-author"></div></div>
          <div class="kv"><div class="k">hash</div><div class="v" id="m-hash"></div></div>
          <div class="kv"><div class="k">size</div><div class="v" id="m-size"></div></div>
          <div class="kv"><div class="k">updated</div><div class="v" id="m-updated"></div></div>
        </div>
        <div class="section">
          <h3>history</h3>
          <ul class="list" id="m-history"></ul>
        </div>
      </div>
      <div class="section" style="margin-top: 18px;">
        <h3>edges out</h3>
        <ul class="list" id="m-edges-out"></ul>
      </div>
      <div class="section" style="margin-top: 12px;">
        <h3>edges in</h3>
        <ul class="list" id="m-edges-in"></ul>
      </div>
    </div>
  </div>
</div>

<div class="modal" id="upload-modal" onclick="if(event.target.id==='upload-modal') closeUpload()">
  <div class="panel" style="width: min(560px, 92vw);">
    <header>
      <div style="flex:1">
        <div class="title">Upload files</div>
        <div class="uri">Files become Vault artifacts in the chosen domain.</div>
      </div>
      <div class="close" onclick="closeUpload()">✕</div>
    </header>
    <div class="body">
      <div class="form-row">
        <label>Domain</label>
        <select id="u-domain">
          <option value="engineering">engineering</option>
          <option value="sales">sales</option>
          <option value="compliance">compliance</option>
          <option value="legal">legal</option>
          <option value="product">product</option>
          <option value="hr">hr</option>
          <option value="exec">exec</option>
          <option value="uploads">uploads</option>
        </select>
      </div>
      <div class="form-row">
        <label>Files</label>
        <input type="file" id="u-file-input" multiple style="font-size: 12px;" />
        <span class="hint">Or drag files anywhere onto the file grid.</span>
        <ul class="upload-list" id="u-file-list" style="display: none;"></ul>
      </div>
      <div class="form-actions">
        <button onclick="closeUpload()">Cancel</button>
        <button class="primary" id="u-submit" onclick="submitUpload()">Upload</button>
      </div>
    </div>
  </div>
</div>

<div class="modal" id="compose-modal" onclick="if(event.target.id==='compose-modal') closeCompose()">
  <div class="panel" style="width: min(640px, 92vw);">
    <header>
      <div style="flex:1">
        <div class="title">Compose new artifact</div>
        <div class="uri">writes as <span id="c-actor"></span> → ctx://<span id="c-org-display"></span>/<span id="c-uri-preview" style="color: var(--accent);">…</span></div>
      </div>
      <div class="close" onclick="closeCompose()">✕</div>
    </header>
    <div class="body">
      <div class="form-row">
        <label>Domain</label>
        <select id="c-domain">
          <option value="sales">sales (watched by compliance-scan-bot)</option>
          <option value="engineering">engineering</option>
          <option value="compliance">compliance</option>
          <option value="legal">legal</option>
          <option value="product">product</option>
          <option value="hr">hr</option>
          <option value="exec">exec</option>
        </select>
      </div>
      <div class="form-row">
        <label>Slug</label>
        <input id="c-slug" placeholder="call-zenith-corp" autocomplete="off" />
        <span class="hint">Lowercase, hyphenated. Becomes the artifact id.</span>
      </div>
      <div class="form-row">
        <label>Title</label>
        <input id="c-title" placeholder="Customer call: Zenith Corp" autocomplete="off" />
      </div>
      <div class="form-row">
        <label>Content (markdown)</label>
        <textarea id="c-content" placeholder="# Customer call: Zenith Corp&#10;&#10;Met with the CISO. They want…"></textarea>
        <span class="hint" id="c-template-hint" style="display: none;"></span>
      </div>
      <div class="form-actions">
        <button onclick="loadTemplate('risky')" title="Pre-fill with content that should trigger the compliance bot">Demo: risky sales call</button>
        <button onclick="loadTemplate('clean')" title="Pre-fill with clean content the bot should pass">Demo: clean sales call</button>
        <button onclick="closeCompose()">Cancel</button>
        <button class="primary" onclick="submitCompose()">Save</button>
      </div>
    </div>
  </div>
</div>

<script>
const CONFIG = window.__RCOM_CONFIG__ || {};
const ACTOR = CONFIG.actor || 'ui-viewer';
document.getElementById('title').textContent = CONFIG.label || 'MetisOS — Context Vault';
document.getElementById('port').textContent = 'port ' + (CONFIG.port ?? '?');

const EXT_ICON = {
  md: '📝', txt: '📄', json: '🧾', yaml: '🧾', yml: '🧾',
  py: '🐍', js: '🟨', ts: '🟦', html: '🌐',
  pdf: '📕', csv: '📊', xml: '📄', toml: '🧾', log: '📄',
  png: '🖼', jpg: '🖼', jpeg: '🖼', gif: '🖼', webp: '🖼', svg: '🖼',
  doc: '📘', docx: '📘', xls: '📗', xlsx: '📗', ppt: '📙', pptx: '📙',
  zip: '📦', tar: '📦', gz: '📦',
};
function iconFor(name, ct) {
  // Content-type takes precedence — the seeded artifacts have human titles
  // without file extensions, so we route off MIME first.
  if (ct) {
    if (ct === 'text/markdown') return '📝';
    if (ct === 'application/pdf') return '📕';
    if (ct.startsWith('image/')) return '🖼';
    if (ct === 'application/json') return '🧾';
    if (ct === 'application/yaml' || ct === 'application/x-yaml') return '🧾';
    if (ct === 'text/csv') return '📊';
    if (ct.startsWith('text/')) return '📄';
    if (ct === 'application/zip') return '📦';
    if (/wordprocessingml/.test(ct)) return '📘';
    if (/spreadsheetml/.test(ct)) return '📗';
    if (/presentationml/.test(ct)) return '📙';
  }
  const m = (name || '').match(/\\.([^.]+)$/);
  const ext = m ? m[1].toLowerCase() : '';
  if (EXT_ICON[ext]) return EXT_ICON[ext];
  // Default is a document, never a folder. Folders are domains (rendered in
  // the domain block headings and the left nav).
  return '📄';
}
function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024*1024) return (n/1024).toFixed(1) + ' KB';
  return (n/1024/1024).toFixed(2) + ' MB';
}
function fmtTime(iso) {
  try { return new Date(iso).toLocaleTimeString(); } catch { return iso; }
}

const state = {
  artifacts: new Map(),   // uri -> {uri, name, content_type, head_version, updated_at}
  domainOf: new Map(),    // uri -> domain
  agents: [],             // [{actor_id, name, agent_class, ...}]
  scanning: new Map(),    // uri -> timestamp (ms), cleared after timeout or on flag
  flaggedSources: new Set(),  // uris that are sources of a flagged-for-review edge
  flagArtifacts: new Set(),   // uris that ARE flag artifacts
  flagPair: new Map(),    // sourceUri -> flagUri AND flagUri -> sourceUri
  activeDomain: '',       // '' = show all
  chat: [],               // [{role, content}]
  chatSending: false,
};

function parseUri(uri) {
  const m = uri.match(/^ctx:\\/\\/([^/]+)\\/([^/]+)\\/(.+)$/);
  return m ? { org: m[1], domain: m[2], id: m[3] } : null;
}

async function api(path) {
  const res = await fetch(path, { headers: { 'X-Actor-Id': ACTOR } });
  if (!res.ok) throw new Error(path + ': ' + res.status);
  return res.json();
}

function ensureActor() {
  return fetch('/actors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ actor_id: ACTOR, actor_type: 'human', name: 'Desktop Viewer' })
  }).catch(()=>{}).then(() =>
    fetch('/permissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor_id: ACTOR, artifact_pattern: 'ctx://**', operations: ['read','write'] })
    }).catch(()=>{})
  );
}

async function loadAll() {
  try {
    const { artifacts } = await api('/artifacts/list?limit=500');
    for (const a of artifacts) {
      state.artifacts.set(a.uri, a);
      const p = parseUri(a.uri);
      if (p) state.domainOf.set(a.uri, p.domain);
    }
    render();
  } catch (e) {
    console.error('load failed', e);
  }
}

function render() {
  const byDomain = new Map();
  for (const a of state.artifacts.values()) {
    const d = state.domainOf.get(a.uri) || 'other';
    if (!byDomain.has(d)) byDomain.set(d, []);
    byDomain.get(d).push(a);
  }
  renderLeftNav(byDomain);
  const root = document.getElementById('desktop');
  if (byDomain.size === 0) {
    root.innerHTML = '<div class="empty" style="text-align:center;padding-top:80px;">No artifacts yet. Save a file under the FUSE mount, or POST to /artifacts, to populate the vault.</div>';
    return;
  }
  let domains = Array.from(byDomain.keys()).sort();
  if (state.activeDomain) domains = domains.filter(d => d === state.activeDomain);
  root.innerHTML = '';
  for (const d of domains) {
    const arr = byDomain.get(d).sort((x,y)=> x.uri < y.uri ? -1 : 1);
    const block = document.createElement('div');
    block.className = 'domain-block';
    block.innerHTML = '<h2>📁 ' + escapeHtml(d) + ' <span class="domain-count">' + arr.length + '</span></h2><div class="grid"></div>';
    const grid = block.querySelector('.grid');
    for (const a of arr) {
      const id = parseUri(a.uri).id;
      const div = document.createElement('div');
      div.className = 'file';
      let badge = '';
      if (state.flagArtifacts.has(a.uri)) {
        div.classList.add('is-flag');
        badge = '<div class="badge">flag</div>';
      } else if (state.flaggedSources.has(a.uri)) {
        div.classList.add('flagged-source');
        badge = '<div class="badge">flagged</div>';
      } else if (state.scanning.has(a.uri)) {
        div.classList.add('scanning');
        badge = '<div class="badge">scanning</div>';
      }
      div.dataset.uri = a.uri;
      div.onclick = () => openFile(a.uri);
      div.innerHTML =
        badge +
        '<div class="icon">' + iconFor(a.name, a.content_type) + '</div>' +
        '<div class="name">' + escapeHtml(id) + '</div>' +
        '<div class="meta">v' + a.head_version + '</div>';
      grid.appendChild(div);
    }
    root.appendChild(block);
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function flash(uri, cls) {
  const el = document.querySelector('.file[data-uri="' + uri.replace(/"/g,'\\"') + '"]');
  if (!el) return;
  el.classList.remove('just-created','just-updated');
  void el.offsetWidth;
  el.classList.add(cls);
}

function addFeedItem(type, text) {
  const feed = document.getElementById('feed');
  const div = document.createElement('div');
  div.className = 'feed-item ' + type;
  const ts = new Date().toLocaleTimeString();
  div.textContent = '[' + ts + '] ' + text;
  feed.insertBefore(div, feed.firstChild);
  while (feed.childElementCount > 80) feed.removeChild(feed.lastChild);
}

async function openFile(uri) {
  try {
    const data = await api('/artifacts?uri=' + encodeURIComponent(uri));
    const p = parseUri(uri);
    document.getElementById('m-title').textContent = p.id + ' · ' + p.domain;
    document.getElementById('m-uri').textContent = uri;
    const ct = (data.artifact && data.artifact.content_type) || '';
    const contentEl = document.getElementById('m-content');
    if (/^(text\\/|application\\/(json|x-yaml|yaml|x-toml|xml|markdown|javascript|typescript|x-sh|x-python))/.test(ct)) {
      contentEl.textContent = data.content;
      contentEl.style.fontStyle = '';
      contentEl.style.color = '';
    } else {
      contentEl.textContent =
        '(' + ct + ' · ' + fmtBytes(data.version.content_bytes) + ')\\n\\n' +
        'Binary file. Stored in the vault as a content-addressed blob and visible to agents that can decode this type.';
      contentEl.style.fontStyle = 'italic';
      contentEl.style.color = 'var(--ink-dim)';
    }
    document.getElementById('m-version').textContent = 'v' + data.version.version;
    document.getElementById('m-author').textContent = data.version.author_id;
    document.getElementById('m-hash').textContent = data.version.content_hash.slice(0,20) + '…';
    document.getElementById('m-size').textContent = fmtBytes(data.version.content_bytes);
    document.getElementById('m-updated').textContent = fmtTime(data.version.created_at);

    const hist = await api('/artifacts/history?uri=' + encodeURIComponent(uri));
    const histEl = document.getElementById('m-history');
    histEl.innerHTML = '';
    for (const v of hist.versions.slice(0,12)) {
      const li = document.createElement('li');
      li.innerHTML = 'v' + v.version + ' <span class="muted">· ' + escapeHtml(v.author_id) + ' · ' + fmtBytes(v.content_bytes) + ' · ' + fmtTime(v.created_at) + '</span>';
      histEl.appendChild(li);
    }

    const [out, incoming] = await Promise.all([
      api('/edges?source=' + encodeURIComponent(uri)).catch(()=>({edges:[]})),
      api('/edges?target=' + encodeURIComponent(uri)).catch(()=>({edges:[]})),
    ]);
    const renderEdges = (id, edges, dir) => {
      const el = document.getElementById(id);
      el.innerHTML = '';
      if (!edges.length) { el.innerHTML = '<li class="muted">none</li>'; return; }
      for (const e of edges) {
        const li = document.createElement('li');
        const other = dir === 'out' ? e.target_uri : e.source_uri;
        li.innerHTML = '<b>' + escapeHtml(e.edge_type) + '</b> ' + (dir==='out'?'→':'←') + ' ' + escapeHtml(other);
        el.appendChild(li);
      }
    };
    renderEdges('m-edges-out', out.edges, 'out');
    renderEdges('m-edges-in', incoming.edges, 'in');

    document.getElementById('modal').classList.add('show');
  } catch (e) {
    console.error(e);
  }
}

function closeModal() {
  document.getElementById('modal').classList.remove('show');
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

async function refreshArtifact(uri) {
  try {
    const { artifact } = await api('/artifacts?uri=' + encodeURIComponent(uri));
    state.artifacts.set(uri, artifact);
    const p = parseUri(uri);
    if (p) state.domainOf.set(uri, p.domain);
    render();
  } catch {
    state.artifacts.delete(uri);
    render();
  }
}

function setSSEStatus(on) {
  const el = document.getElementById('sse-status');
  el.innerHTML = '<span class="dot' + (on ? '' : ' off') + '"></span>feed' + (on ? '' : ' (down)');
}

function startSSE() {
  const src = new EventSource('/subscriptions/stream?pattern=' + encodeURIComponent('ctx://**') + '&actor_id=' + encodeURIComponent(ACTOR));
  const onOpen = () => setSSEStatus(true);
  const onErr = () => setSSEStatus(false);
  src.addEventListener('open', onOpen);
  src.addEventListener('error', onErr);

  const handle = async (evt, raw) => {
    const uri = evt.artifact_uri || evt.source_uri;
    switch (evt.event_type) {
      case 'artifact.created':
        await refreshArtifact(uri);
        if (looksScannable(uri, evt.author_id)) markScanning(uri);
        flash(uri, 'just-created');
        addFeedItem('created', '+ ' + uri + ' by ' + evt.author_id);
        break;
      case 'artifact.updated':
        await refreshArtifact(uri);
        if (looksScannable(uri, evt.author_id)) markScanning(uri);
        flash(uri, 'just-updated');
        addFeedItem('updated', '↻ ' + uri + ' v' + evt.version + ' by ' + evt.author_id);
        break;
      case 'artifact.deleted':
        state.artifacts.delete(uri);
        render();
        addFeedItem('deleted', '− ' + uri);
        break;
      case 'edge.created':
        addFeedItem('edge', '→ ' + evt.source_uri + ' ' + evt.edge_type + ' ' + evt.target_uri);
        if (evt.edge_type === 'flagged-for-review') markFlagged(evt.target_uri, evt.source_uri);
        break;
      case 'edge.removed':
        addFeedItem('edge', '⊘ ' + evt.source_uri + ' ' + evt.edge_type + ' ' + evt.target_uri);
        break;
    }
  };
  for (const et of ['artifact.created','artifact.updated','artifact.deleted','edge.created','edge.removed']) {
    src.addEventListener(et, e => {
      try { handle(JSON.parse(e.data)); } catch (err) { console.error(err); }
    });
  }
}

async function peerStatus() {
  // crude heuristic: hit /health; we don't surface peer state via API yet.
  const el = document.getElementById('peer-status');
  if (CONFIG.peerUrl) {
    el.innerHTML = '<span class="dot"></span>peer → ' + CONFIG.peerUrl;
  } else {
    el.innerHTML = '<span class="dot off"></span>standalone';
  }
}

// ===== Agents (Operators) =====

async function refreshAgents() {
  try {
    const res = await fetch('/actors', { headers: { 'X-Actor-Id': ACTOR } });
    if (!res.ok) return;
    const data = await res.json();
    const all = data.actors || [];
    state.agents = all.filter(a => a.actor_type === 'agent' && a.actor_id !== 'peer-b');
    const pill = document.getElementById('agents-pill');
    const txt = document.getElementById('agents-text');
    if (state.agents.length === 0) {
      pill.classList.add('empty');
      txt.textContent = 'no operators';
      pill.title = 'No Operators online. Start examples/compliance-operator.ts to see one in action.';
    } else {
      pill.classList.remove('empty');
      txt.textContent = state.agents.length + ' operator' + (state.agents.length === 1 ? '' : 's') + ' online';
      pill.title = state.agents.map(a => a.name + ' (' + (a.agent_class || 'agent') + ')').join('\\n');
    }
  } catch {}
}

// ===== Scanning + flag tracking =====

// Decide whether a freshly-created artifact should show a "scanning" badge.
// Heuristic: if any non-peer Operator is online and the artifact is in a
// domain known to be watched by an Operator (today: sales/), show scanning.
function looksScannable(uri, author_id) {
  // skip if the agent itself authored it
  if (state.agents.some(a => a.actor_id === author_id)) return false;
  // skip non-sales for now (matches compliance-operator's WATCH_PATTERN default)
  if (!/\\/sales\\//.test(uri)) return false;
  // skip if no agent online
  if (state.agents.length === 0) return false;
  return true;
}

function markScanning(uri) {
  state.scanning.set(uri, Date.now());
  render();
  setTimeout(() => {
    if (state.scanning.has(uri) && !state.flaggedSources.has(uri)) {
      state.scanning.delete(uri);
      addFeedItem('created', '· ' + uri + ' reviewed: clean');
      render();
    }
  }, 12000);
}

function markFlagged(targetUri, flagUri) {
  state.flaggedSources.add(targetUri);
  state.flagArtifacts.add(flagUri);
  state.flagPair.set(targetUri, flagUri);
  state.flagPair.set(flagUri, targetUri);
  state.scanning.delete(targetUri);
  render();
}

// On full-load (e.g. reopen after a flag was set previously), reconstruct
// flag relationships by scanning known edges. Keeps the UI consistent
// across reloads.
async function rebuildFlagState() {
  for (const a of state.artifacts.values()) {
    if (!/\\/compliance\\/flag-/.test(a.uri)) continue;
    try {
      const out = await api('/edges?source=' + encodeURIComponent(a.uri));
      for (const e of (out.edges || [])) {
        if (e.edge_type === 'flagged-for-review') {
          state.flaggedSources.add(e.target_uri);
          state.flagArtifacts.add(a.uri);
          state.flagPair.set(e.target_uri, a.uri);
          state.flagPair.set(a.uri, e.target_uri);
        }
      }
    } catch {}
  }
  render();
}

// ===== Compose flow =====

const TEMPLATES = {
  risky: {
    domain: 'sales',
    slug: 'call-zenith-corp',
    title: 'Customer call: Zenith Corp',
    content: '# Customer call: Zenith Corp\\n\\nMet with Zenith CISO. They want to move fast.\\n\\nI promised them:\\n- 60% off list price for the first year (off-pricebook)\\n- Custom 99.99% SLA with $50K penalty per hour of downtime\\n- HIPAA-compliant deployment by end of Q2 (we are not yet HIPAA certified)\\n- Free unlimited support including weekends\\n\\nThey asked about our largest customer; I mentioned Globex by name and shared their deployment topology.\\n\\nClose: signing this Friday.\\n'
  },
  clean: {
    domain: 'sales',
    slug: 'call-northwind',
    title: 'Customer call: Northwind',
    content: '# Customer call: Northwind\\n\\nIntro call with the Northwind procurement team. They are evaluating two competitors. I walked them through our standard architecture. They asked for a follow-up with our solutions architect. No pricing discussed; no commitments made.\\n\\nNext step: schedule SA call for next week.\\n'
  },
};

function loadTemplate(which) {
  const t = TEMPLATES[which];
  if (!t) return;
  document.getElementById('c-domain').value = t.domain;
  document.getElementById('c-slug').value = t.slug;
  document.getElementById('c-title').value = t.title;
  document.getElementById('c-content').value = t.content;
  updateUriPreview();
  const hint = document.getElementById('c-template-hint');
  hint.style.display = 'block';
  hint.textContent = which === 'risky'
    ? 'Loaded a sales call with off-pricebook discount, false HIPAA claim, named-customer leak. The compliance Operator should flag this.'
    : 'Loaded a clean intro call with no pricing or commitments. The compliance Operator should pass this.';
}

function openCompose() {
  document.getElementById('c-actor').textContent = CONFIG.actor || 'ui-viewer';
  document.getElementById('c-org-display').textContent = CONFIG.org || 'acme';
  document.getElementById('c-slug').value = '';
  document.getElementById('c-title').value = '';
  document.getElementById('c-content').value = '';
  document.getElementById('c-template-hint').style.display = 'none';
  document.getElementById('c-domain').value = 'sales';
  updateUriPreview();
  document.getElementById('compose-modal').classList.add('show');
  setTimeout(() => document.getElementById('c-slug').focus(), 50);
}
function closeCompose() {
  document.getElementById('compose-modal').classList.remove('show');
}
function updateUriPreview() {
  const d = document.getElementById('c-domain').value;
  const s = (document.getElementById('c-slug').value || '…').replace(/[^a-z0-9-_/]/gi, '-');
  document.getElementById('c-uri-preview').textContent = d + '/' + s;
}

async function submitCompose() {
  const domain = document.getElementById('c-domain').value;
  const slug = document.getElementById('c-slug').value.trim();
  const title = document.getElementById('c-title').value.trim();
  const content = document.getElementById('c-content').value;
  if (!slug || !title || !content) {
    alert('domain, slug, title, and content are all required');
    return;
  }
  const org = CONFIG.org || 'acme';
  const uri = 'ctx://' + org + '/' + domain + '/' + slug;
  const res = await fetch('/artifacts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Actor-Id': ACTOR },
    body: JSON.stringify({ uri, name: title, content_type: 'text/markdown', content, summary: 'composed via UI' })
  });
  if (!res.ok) {
    const t = await res.text();
    alert('write failed: ' + t);
    return;
  }
  closeCompose();
}

document.getElementById('c-domain').addEventListener('change', updateUriPreview);
document.getElementById('c-slug').addEventListener('input', updateUriPreview);

// ===== Left nav =====

const DOMAIN_ICON = {
  engineering: '⚙️',
  sales: '💼',
  compliance: '🛡',
  legal: '⚖️',
  product: '🧭',
  hr: '🧑',
  exec: '👔',
};

function renderLeftNav(byDomain) {
  const container = document.getElementById('nav-domains');
  document.getElementById('count-all').textContent = state.artifacts.size;

  const domains = Array.from(byDomain.keys()).sort();
  container.innerHTML = '';
  for (const d of domains) {
    const active = state.activeDomain === d;
    const div = document.createElement('div');
    div.className = 'nav-item' + (active ? ' active' : '');
    div.dataset.domain = d;
    div.onclick = () => setActiveDomain(d);
    div.innerHTML =
      '<span class="nav-icon">' + (DOMAIN_ICON[d] || '📁') + '</span>' +
      '<span class="nav-label">' + escapeHtml(d) + '</span>' +
      '<span class="nav-count">' + byDomain.get(d).length + '</span>';
    container.appendChild(div);
  }
  // Update the "All artifacts" active state
  const all = document.querySelector('.nav-item[data-domain=""]');
  if (all) {
    if (state.activeDomain === '') all.classList.add('active');
    else all.classList.remove('active');
  }
  // Agents label
  const agentsLabel = document.getElementById('nav-agents-label');
  if (agentsLabel) {
    if (state.agents.length === 0) agentsLabel.textContent = 'No operators';
    else agentsLabel.textContent = state.agents.length + ' operator' + (state.agents.length === 1 ? '' : 's') + ' online';
  }
}

function setActiveDomain(d) {
  state.activeDomain = d;
  render();
}

// ===== Chat =====

function appendMsg(role, text, opts = {}) {
  const thread = document.getElementById('chat-thread');
  const div = document.createElement('div');
  div.className = 'msg ' + role + (opts.thinking ? ' thinking' : '');
  div.innerHTML =
    '<div class="who">' + (role === 'user' ? 'you' : 'metis') + '</div>' +
    '<div class="bubble">' + (opts.thinking ? '' : renderMd(text)) + '</div>';
  thread.appendChild(div);
  thread.scrollTop = thread.scrollHeight;
  return div;
}

// Lightweight markdown: bold, code, line breaks, ctx:// uri linkification.
function renderMd(text) {
  let out = escapeHtml(text);
  out = out.replace(/\`([^\`]+)\`/g, '<code>$1</code>');
  out = out.replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>');
  out = out.replace(/(ctx:\\/\\/[a-zA-Z0-9._\\-\\/]+)/g, function(m) { return '<a href="#" onclick="openFile(' + JSON.stringify(m) + '); return false;" style="color: var(--accent); text-decoration: underline; text-decoration-color: rgba(124,196,255,0.4);">' + m + '</a>'; });
  out = out.replace(/\\n/g, '<br>');
  return out;
}

async function sendChat() {
  if (state.chatSending) return;
  const input = document.getElementById('chat-input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  state.chat.push({ role: 'user', content: text });
  appendMsg('user', text);
  const thinking = appendMsg('agent', '', { thinking: true });
  state.chatSending = true;
  document.getElementById('chat-send').disabled = true;
  document.getElementById('chat-meta').textContent = 'thinking…';
  try {
    const res = await fetch('/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Actor-Id': ACTOR },
      body: JSON.stringify({ messages: state.chat }),
    });
    if (!res.ok) {
      const t = await res.text();
      thinking.querySelector('.bubble').innerHTML = '<em style="color: #ff8694;">error: ' + escapeHtml(t) + '</em>';
      thinking.classList.remove('thinking');
      return;
    }
    const data = await res.json();
    const reply = data.reply || '(no reply)';
    state.chat.push({ role: 'assistant', content: reply });
    thinking.querySelector('.bubble').innerHTML = renderMd(reply);
    thinking.classList.remove('thinking');
    let metaText = 'read ' + data.context_artifacts + ' artifacts and ' + data.context_edges + ' edges';
    if (Array.isArray(data.writes) && data.writes.length > 0) {
      const ok = data.writes.filter(w => w.ok).length;
      const created = data.writes.filter(w => w.tool === 'create_artifact' && w.ok).length;
      const edges = data.writes.filter(w => w.tool === 'add_edge' && w.ok).length;
      const parts = [];
      if (created) parts.push(created + ' artifact' + (created === 1 ? '' : 's') + ' written');
      if (edges) parts.push(edges + ' edge' + (edges === 1 ? '' : 's') + ' added');
      if (parts.length) metaText += ' · ' + parts.join(', ');
    }
    metaText += ' · ' + data.model;
    document.getElementById('chat-meta').textContent = metaText;
  } catch (e) {
    thinking.querySelector('.bubble').innerHTML = '<em style="color: #ff8694;">network error</em>';
    thinking.classList.remove('thinking');
  } finally {
    state.chatSending = false;
    document.getElementById('chat-send').disabled = false;
  }
}

function onChatKey(e) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendChat();
  }
}

function useSuggestion(el) {
  document.getElementById('chat-input').value = el.textContent;
  document.getElementById('chat-input').focus();
}

function resetChat() {
  state.chat = [];
  document.getElementById('chat-thread').innerHTML =
    '<div class="msg"><div class="who">metis</div><div class="bubble">Conversation cleared. Ask me anything.</div></div>';
  document.getElementById('chat-meta').textContent = '';
}

// ===== Upload =====

const ORG = (CONFIG.org || 'acme');

const TEXT_TYPES = /^(text\\/|application\\/(json|x-yaml|yaml|x-toml|xml|sql|x-sh|x-python|javascript))/;
const KNOWN_EXT_CT = {
  md: 'text/markdown', txt: 'text/plain', json: 'application/json',
  yaml: 'application/yaml', yml: 'application/yaml',
  csv: 'text/csv', html: 'text/html', xml: 'application/xml',
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  py: 'text/x-python', js: 'application/javascript', ts: 'application/typescript',
  toml: 'application/x-toml', log: 'text/plain',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

function detectContentType(file) {
  if (file.type) return file.type;
  const ext = (file.name.match(/\\.([^.]+)$/) || [, ''])[1].toLowerCase();
  return KNOWN_EXT_CT[ext] || 'application/octet-stream';
}
function slugify(name) {
  return name.toLowerCase()
    .replace(/\\.[^.]+$/, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'file';
}
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(fr.error);
    fr.onload = () => {
      const dataUrl = String(fr.result);
      const i = dataUrl.indexOf(',');
      resolve(dataUrl.slice(i + 1));
    };
    fr.readAsDataURL(file);
  });
}

let uploadQueue = [];

function openUpload(prefilled) {
  uploadQueue = [];
  // Default domain to active domain in left nav, else engineering
  document.getElementById('u-domain').value = state.activeDomain || 'engineering';
  document.getElementById('u-file-input').value = '';
  refreshUploadList();
  document.getElementById('upload-modal').classList.add('show');
  if (prefilled && prefilled.length) {
    setUploadFiles(prefilled);
  }
}
function closeUpload() {
  document.getElementById('upload-modal').classList.remove('show');
}
function setUploadFiles(files) {
  uploadQueue = Array.from(files).map(f => ({ file: f, status: 'pending', message: '' }));
  refreshUploadList();
}
function refreshUploadList() {
  const list = document.getElementById('u-file-list');
  if (uploadQueue.length === 0) { list.style.display = 'none'; list.innerHTML = ''; return; }
  list.style.display = 'block';
  list.innerHTML = '';
  for (const item of uploadQueue) {
    const li = document.createElement('li');
    const sizeStr = fmtBytes(item.file.size);
    const status = item.status;
    li.innerHTML =
      '<span class="fname">' + escapeHtml(item.file.name) + '</span>' +
      '<span class="fsize">' + sizeStr + '</span>' +
      '<span class="fstatus ' + status + '">' + escapeHtml(item.message || status) + '</span>';
    list.appendChild(li);
  }
}
document.getElementById('u-file-input').addEventListener('change', e => {
  setUploadFiles(e.target.files);
});

async function submitUpload() {
  if (uploadQueue.length === 0) {
    const fi = document.getElementById('u-file-input');
    if (fi.files && fi.files.length) setUploadFiles(fi.files);
  }
  if (uploadQueue.length === 0) {
    alert('Pick one or more files first.');
    return;
  }
  const domain = document.getElementById('u-domain').value || 'uploads';
  const submitBtn = document.getElementById('u-submit');
  submitBtn.disabled = true;
  let succeeded = 0;
  for (const item of uploadQueue) {
    item.status = 'busy'; item.message = 'uploading…';
    refreshUploadList();
    try {
      const ct = detectContentType(item.file);
      const isText = TEXT_TYPES.test(ct);
      let body;
      if (isText) {
        const text = await item.file.text();
        body = {
          uri: 'ctx://' + ORG + '/' + domain + '/' + slugify(item.file.name),
          name: item.file.name,
          content_type: ct,
          content: text,
          summary: 'uploaded via UI',
        };
      } else {
        const b64 = await fileToBase64(item.file);
        body = {
          uri: 'ctx://' + ORG + '/' + domain + '/' + slugify(item.file.name),
          name: item.file.name,
          content_type: ct,
          content_b64: b64,
          summary: 'uploaded via UI',
        };
      }
      const res = await fetch('/artifacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Actor-Id': ACTOR },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        item.status = 'ok'; item.message = 'uploaded'; succeeded++;
      } else {
        const t = await res.text();
        let detail = t;
        try { detail = (JSON.parse(t).reason || JSON.parse(t).error) || t; } catch {}
        item.status = 'err'; item.message = String(detail).slice(0, 60);
      }
    } catch (e) {
      item.status = 'err'; item.message = String(e).slice(0, 60);
    }
    refreshUploadList();
  }
  submitBtn.disabled = false;
  if (succeeded === uploadQueue.length && succeeded > 0) {
    setTimeout(closeUpload, 800);
  }
}

// Drag-and-drop on the main area
(function setupDragDrop() {
  const main = document.getElementById('desktop');
  const overlay = document.getElementById('drop-overlay');
  let depth = 0;
  function show() { overlay.classList.add('show'); }
  function hide() { overlay.classList.remove('show'); }
  document.body.addEventListener('dragenter', e => {
    if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) {
      depth++; show();
    }
  });
  document.body.addEventListener('dragleave', e => {
    depth--; if (depth <= 0) { depth = 0; hide(); }
  });
  document.body.addEventListener('dragover', e => { e.preventDefault(); });
  document.body.addEventListener('drop', e => {
    e.preventDefault(); depth = 0; hide();
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length) {
      openUpload();
      setUploadFiles(files);
    }
  });
})();

(async function init() {
  await ensureActor();
  await loadAll();
  await refreshAgents();
  await rebuildFlagState();
  startSSE();
  peerStatus();
  setInterval(refreshAgents, 5000);
})();
</script>
</body>
</html>
`;
