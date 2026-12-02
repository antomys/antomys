// Interactive terminal for repository console programs compiled to WebAssembly.
// Each run happens in a fresh worker; input typed so far is replayed (see dotnet-worker.js).
import { Terminal } from './vendor/xterm/xterm.mjs';
import { FitAddon } from './vendor/xterm/addon-fit.mjs';

const root = document.querySelector('[data-console]');
const engine = root.dataset.engine || 'dotnet';
const workerUrl = new URL('./' + engine + '-worker.js', import.meta.url).href;
const frameworkBase = new URL(root.dataset.framework || './_framework/', document.baseURI).href;
const picker = document.getElementById('program');
const pickerRow = document.getElementById('program-row');
const statusEl = document.getElementById('status');
const sourceLink = document.getElementById('program-source');
const lineForm = document.getElementById('line-form');
const lineInput = document.getElementById('line-input');
const keyBar = document.getElementById('key-bar');
const restartBtn = document.getElementById('restart');
const stopBtn = document.getElementById('stop');
const argsInput = document.getElementById('args') || { value: '', addEventListener() {} };

// Shell-like split: spaces separate arguments, double quotes group them.
function splitArgs(text) {
  const out = []; let cur = ''; let quoted = false; let any = false;
  for (const ch of text) {
    if (ch === '"') { quoted = !quoted; any = true; continue; }
    if (!quoted && /\s/.test(ch)) { if (any) { out.push(cur); cur = ''; any = false; } continue; }
    cur += ch; any = true;
  }
  if (any) out.push(cur);
  return out;
}
const joinArgs = (a) => (a || []).map((x) => (/\s/.test(x) || x === '' ? '"' + x + '"' : x)).join(' ');

const KEY = { Enter: 13, Backspace: 8, Tab: 9, Escape: 27, ' ': 32, PageUp: 33, PageDown: 34, End: 35, Home: 36,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Insert: 45, Delete: 46 };
function toKey(ev) {
  let key = KEY[ev.key] || 0;
  let ch = ev.key.length === 1 ? ev.key.charCodeAt(0) : 0;
  if (!key && ev.key.length === 1) {
    const up = ev.key.toUpperCase();
    if (up >= 'A' && up <= 'Z') key = up.charCodeAt(0);
    else if (up >= '0' && up <= '9') key = 48 + Number(up);
    else key = 0;
  }
  if (/^F([1-9]|1[0-2])$/.test(ev.key)) key = 111 + Number(ev.key.slice(1));
  if (ev.key === 'Enter') ch = 13;
  if (ev.key === 'Backspace') ch = 8;
  if (ev.key === 'Tab') ch = 9;
  if (ev.key === 'Escape') ch = 27;
  const mods = (ev.shiftKey ? 1 : 0) | (ev.altKey ? 2 : 0) | (ev.ctrlKey ? 4 : 0);
  return { key, ch, mods };
}
const charKey = (c) => toKey({ key: c, shiftKey: c !== c.toLowerCase() });

const term = new Terminal({
  convertEol: true,
  cursorBlink: true,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
  fontSize: 14,
  lineHeight: 1.15,
  scrollback: 5000,
  // Monochrome page tokens (demo.css); the dark theme follows the reader's system setting.
  theme: matchMedia('(prefers-color-scheme: dark)').matches ? {
    background: '#0a0a0a', foreground: '#ededed', cursor: '#8cc9a3', cursorAccent: '#0a0a0a',
    selectionBackground: '#2f5c46',
    black: '#3a3a3a', red: '#f08070', green: '#7cc495', yellow: '#e0b45c', blue: '#7fb0e0', magenta: '#c99ad6', cyan: '#6fc4c8', white: '#d4d4d4',
    brightBlack: '#8f8f8f', brightRed: '#f59a8c', brightGreen: '#9bd6af', brightYellow: '#ebc77e', brightBlue: '#9cc4ea', brightMagenta: '#d8b3e2', brightCyan: '#8fd3d6', brightWhite: '#ffffff',
  } : {
    background: '#ffffff', foreground: '#0a0a0a', cursor: '#294d3b', cursorAccent: '#ffffff',
    selectionBackground: '#d4e4d9',
    black: '#0a0a0a', red: '#a63d32', green: '#2f6b45', yellow: '#80620f', blue: '#2f5c8a', magenta: '#7a4a86', cyan: '#2a6f73', white: '#525252',
    brightBlack: '#737373', brightRed: '#c0503f', brightGreen: '#3d8456', brightYellow: '#946f12', brightBlue: '#3b6fa3', brightMagenta: '#8c5a99', brightCyan: '#2f8287', brightWhite: '#404040',
  },
});
const fit = new FitAddon();
term.loadAddon(fit);
term.open(document.getElementById('terminal'));
const refit = () => { try { fit.fit(); } catch { /* hidden */ } };
refit();
new ResizeObserver(refit).observe(document.getElementById('terminal'));

let programs = [];
let session = null;

function setStatus(text) { statusEl.textContent = text; }
function setMode(mode) {
  root.dataset.mode = mode;
  const waiting = mode === 'line' || mode === 'key';
  lineInput.disabled = !waiting;
  lineForm.querySelector('button').disabled = !waiting;
  keyBar.hidden = mode !== 'key';
  stopBtn.disabled = !(mode === 'running' || waiting);
  if (mode === 'line' && document.activeElement !== lineInput && !root.contains(document.activeElement)) { /* keep focus where it is */ }
}

function newSession(program) {
  if (session && session.worker) session.worker.terminate();
  session = { program, args: splitArgs(argsInput.value), seed: (Math.random() * 2 ** 32) >>> 0, keys: [], line: '', worker: null, mode: 'starting', runs: 0, needPos: 0, keyQueue: [] };
  term.reset();
  run();
}

let workerSource;
async function makeWorker() {
  // A blob worker also works inside sandboxed (opaque-origin) frames, where a URL worker is blocked.
  workerSource ??= await (await fetch(workerUrl)).text();
  return new Worker(URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' })));
}

async function run() {
  const s = session;
  if (s.worker) s.worker.terminate();
  s.runs++;
  s.mode = 'running';
  setMode('running');
  setStatus(s.runs === 1 ? 'Starting ' + s.program + '…' : 'Running with ' + countLines(s.keys) + ' input' + (countLines(s.keys) === 1 ? '' : 's') + '…');
  const w = await makeWorker();
  if (session !== s) { w.terminate(); return; }
  s.worker = w;
  let buffer = '';
  let reset = s.runs > 1;
  let flushed = false;
  const flushBuffer = () => {
    if (flushed) return;
    flushed = true;
    if (reset) term.reset();
    if (buffer) term.write(buffer);
    buffer = '';
  };
  const timer = setTimeout(flushBuffer, 400);
  w.onmessage = (ev) => {
    if (session !== s || s.worker !== w) return;
    const m = ev.data;
    if (m.t === 'out') {
      s.outChars = (s.runs === s.outRun ? s.outChars : 0) + m.s.length;
      s.outRun = s.runs;
      if (s.outChars > 2000000) { // runaway output (e.g. an endless loop): stop instead of freezing the page
        clearTimeout(timer); flushBuffer(); stop();
        term.write('\r\n\x1b[90m[stopped after 2 MB of output]\x1b[0m\r\n');
        return;
      }
      const text = m.err ? '\x1b[31m' + m.s + '\x1b[0m' : m.s;
      if (flushed) term.write(text); else buffer += text;
    } else if (m.t === 'need') {
      clearTimeout(timer);
      flushBuffer();
      s.needPos = m.pos;
      if (s.keys.length > m.pos) { run(); return; } // more input was typed meanwhile
      s.mode = m.kind;
      s.lastMode = m.kind;
      setMode(m.kind);
      if (m.kind === 'key' && s.keyQueue.length) { submitKeys(s.keyQueue.splice(0)); return; }
      if (m.kind === 'line' && s.line) term.write(s.line);
      if (m.kind === 'line' && s.submitPending) { s.submitPending = false; submitLine(); return; }
      setStatus(m.kind === 'line' ? 'Waiting for a line of input. Type in the terminal or the field below and press Enter.' : 'Waiting for a key press. Use the keyboard in the terminal or the key buttons.');
    } else if (m.t === 'exit' || m.t === 'error') {
      clearTimeout(timer);
      flushBuffer();
      w.terminate();
      s.worker = null;
      s.mode = 'exited';
      setMode('exited');
      if (m.t === 'error') {
        term.write('\r\n\x1b[31m' + m.message.split('\n')[0] + '\x1b[0m\r\n');
        setStatus('The runtime stopped with an error. Restart to try again.');
      } else {
        term.write('\r\n\x1b[90m[process exited with code ' + m.code + ']\x1b[0m\r\n');
        setStatus('Program finished (exit code ' + m.code + '). Press Restart to run it again.');
      }
    }
  };
  w.onerror = (e) => { if (session === s) { setStatus('Worker error: ' + (e.message || 'failed to start')); setMode('exited'); } };
  const info = programs.find((p) => p.id === s.program) || {};
  w.postMessage({ t: 'start', base: frameworkBase, filesBase: new URL('./files/', document.baseURI).href, files: info.files || [], program: s.program, args: s.args, keys: s.keys, seed: s.seed, cols: term.cols, rows: term.rows });
}

function countLines(keys) { return keys.filter((k) => k.key === 13).length || keys.length; }

function submitKeys(keys) {
  const s = session;
  if (!s) return;
  s.keys.push(...keys);
  run();
}
function submitLine() {
  const s = session;
  const keys = [...s.line].map(charKey);
  keys.push({ key: 13, ch: 13, mods: 0 });
  s.line = '';
  submitKeys(keys);
}

// In key mode (ReadKey, Spectre prompts) keystrokes are collected briefly and sent together,
// so typing a word costs one re-run instead of one per character.
let keyTimer = 0;
function queueKey(k) {
  const s = session;
  s.keyQueue.push(k);
  if (k.ch >= 32 && s.mode === 'key') term.write(String.fromCharCode(k.ch));
  clearTimeout(keyTimer);
  if (s.mode === 'key') keyTimer = setTimeout(() => { if (session === s && s.mode === 'key' && s.keyQueue.length) submitKeys(s.keyQueue.splice(0)); }, 350);
}
term.onKey(({ domEvent: ev }) => {
  const s = session;
  if (!s) return;
  if (ev.ctrlKey && ev.key === 'c') { stop(); return; }
  if (s.mode === 'key' || (s.mode === 'running' && s.lastMode === 'key')) { queueKey(toKey(ev)); return; }
  if (s.mode === 'exited') return;
  if (ev.key === 'Enter') {
    if (s.mode === 'line') submitLine(); else s.submitPending = true;
  } else if (ev.key === 'Backspace') {
    if (s.line) { s.line = s.line.slice(0, -1); if (s.mode === 'line') term.write('\b \b'); }
  } else if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey) {
    s.line += ev.key;
    if (s.mode === 'line') term.write(ev.key);
  }
});
term.onData((data) => {
  // Paste support: xterm reports pasted text through onData only.
  if (!session || session.mode !== 'line' || data.length < 2 || data.startsWith('\x1b')) return;
  const lines = data.replace(/\r\n?/g, '\n').split('\n');
  const last = lines.pop();
  if (!lines.length) { session.line += data; term.write(data); return; }
  const keys = [];
  lines.forEach((l, i) => { [...(i === 0 ? session.line + l : l)].forEach((c) => keys.push(charKey(c))); keys.push({ key: 13, ch: 13, mods: 0 }); });
  session.line = last;
  submitKeys(keys);
});

// Not a <form> submit: sandboxed frames without allow-forms block form submission events.
function sendField() {
  const s = session;
  if (!s || (s.mode !== 'line' && s.mode !== 'key')) return;
  const text = lineInput.value;
  lineInput.value = '';
  if (s.mode === 'line') { s.line = text; submitLine(); } else { submitKeys([...s.keyQueue.splice(0), ...[...text].map(charKey), { key: 13, ch: 13, mods: 0 }]); }
  lineInput.focus();
}
lineInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); sendField(); } });
lineForm.querySelector('button').addEventListener('click', (ev) => { ev.preventDefault(); sendField(); });
keyBar.addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-key]');
  if (!b || !session || session.mode !== 'key') return;
  const k = b.dataset.key;
  queueKey(k.length === 1 ? charKey(k) : toKey({ key: k }));
});

function stop() {
  const s = session;
  if (!s || !s.worker) return;
  s.worker.terminate();
  s.worker = null;
  s.mode = 'exited';
  setMode('exited');
  term.write('^C\r\n\x1b[90m[stopped]\x1b[0m\r\n');
  setStatus('Stopped. Press Restart to run again.');
}
stopBtn.addEventListener('click', stop);
restartBtn.addEventListener('click', () => { newSession(picker.value || programs[0].id); term.focus(); });
argsInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); newSession(picker.value || programs[0].id); } });
picker.addEventListener('change', () => { selectProgram(picker.value); newSession(picker.value); });

function selectProgram(id) {
  const p = programs.find((x) => x.id === id) || programs[0];
  picker.value = p.id;
  argsInput.value = joinArgs(p.args);
  sourceLink.href = p.sourceUrl;
  sourceLink.textContent = 'Source: ' + p.title;
  const url = new URL(location.href);
  if (programs.length > 1) { url.searchParams.set('program', p.id); try { history.replaceState(null, '', url); } catch { /* sandboxed */ } }
  return p;
}

(async () => {
  try {
    const data = await (await fetch(new URL('./programs.json', document.baseURI))).json();
    programs = data.programs;
  } catch (e) {
    setStatus('Could not load the program list.');
    return;
  }
  for (const p of programs) picker.add(new Option(p.title + (p.usesInput ? '  · interactive' : ''), p.id));
  pickerRow.hidden = programs.length < 2;
  document.getElementById('program-count').textContent = programs.length + (programs.length === 1 ? ' program' : ' programs');
  const wanted = new URLSearchParams(location.search).get('program');
  const p = selectProgram(wanted && programs.some((x) => x.id === wanted) ? wanted : (root.dataset.default || programs[0].id));
  newSession(p.id);
})();

// Exposed for automated checks.
window.__demo = { get session() { return session; }, term, text: () => {
  const b = term.buffer.active; const out = [];
  for (let i = 0; i < b.length; i++) out.push(b.getLine(i).translateToString(true));
  return out.join('\n').replace(/\n+$/, '');
} };
