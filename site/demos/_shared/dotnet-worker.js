// Runs one repository program inside a dedicated worker. The page creates a fresh worker for
// every run and passes all keystrokes typed so far; when the program asks for more input than
// it has, the worker reports it and the page restarts the program with the longer input list.
// This replay model needs no SharedArrayBuffer or cross-origin isolation.
let session;
let outBuf = '';

function post(msg) { self.postMessage(msg); }
function flush() { if (outBuf) { post({ t: 'out', s: outBuf }); outBuf = ''; } }
function write(text, error) {
  if (error) { flush(); post({ t: 'out', s: text, err: true }); return; }
  outBuf += text;
  if (outBuf.length > 4096) flush();
}

// Deterministic randomness: identical runs within a session make replays reproducible.
function seededRandom(seed) {
  let s = seed >>> 0 || 0x9e3779b9;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
}
function installSeed(seed) {
  const next = seededRandom(seed);
  const fill = (arr) => {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    for (let i = 0; i < bytes.length; i++) bytes[i] = next() & 0xff;
    return arr;
  };
  try { Object.defineProperty(self.crypto, 'getRandomValues', { value: fill, configurable: true }); } catch { /* keep native */ }
}

function needInput(kind) {
  flush();
  post({ t: 'need', kind, pos: session.pos });
  // Block this worker until the page terminates it and starts a replay with more input.
  const until = Date.now() + 120000;
  while (Date.now() < until) { /* waiting for termination */ }
  throw new Error('Timed out waiting for input');
}

const ENTER = 13, BACKSPACE = 8;
function isEof(k) { return k && (k.mods & 4) && (k.key === 68 || k.key === 90); }

function readLine() {
  const keys = session.keys;
  if (session.pos >= keys.length) needInput('line');
  if (isEof(keys[session.pos])) { session.pos++; return null; }
  let line = '';
  let i = session.pos;
  for (; i < keys.length; i++) {
    const k = keys[i];
    if (k.key === ENTER) break;
    if (k.key === BACKSPACE) { line = line.slice(0, -1); continue; }
    if (k.ch >= 32) line += String.fromCharCode(k.ch);
  }
  if (i >= keys.length) needInput('line');
  session.pos = i + 1;
  write(line + '\n');
  return line;
}

function readKey(echo) {
  if (session.pos >= session.keys.length) needInput('key');
  const k = session.keys[session.pos++];
  if (echo) write(k.key === ENTER ? '\n' : k.ch >= 32 ? String.fromCharCode(k.ch) : '');
  return k.key + '|' + (k.ch || 0) + '|' + (k.mods || 0);
}

// dotnet.js requests its boot config with credentials: 'include', which a CORS response with
// "Access-Control-Allow-Origin: *" rejects inside sandboxed (opaque-origin) frames. Never send credentials.
const nativeFetch = self.fetch.bind(self);
self.fetch = (input, init) => nativeFetch(input, { ...(init || {}), credentials: 'same-origin' });

async function runDotnet(m) {
  const { dotnet } = await import(m.base + 'dotnet.js');
  const runtime = await dotnet
    .withConfig({ cacheBootResources: false })
    .withModuleConfig({ print: (t) => write(t + '\n'), printErr: (t) => write(t + '\n', true) })
    .create();
  runtime.setModuleImports('wasmconsole', {
    write: (text, error) => write(text, error),
    readLine,
    readKey,
    columns: () => m.cols,
    rows: () => m.rows,
    program: () => m.program,
    args: () => (m.args || []).join('\u001f'),
  });
  if (m.files && m.files.length) {
    const FS = runtime.Module.FS;
    for (const f of m.files) {
      const target = '/data/' + m.program + '/' + f;
      const dir = target.slice(0, target.lastIndexOf('/'));
      try {
        const res = await nativeFetch(m.filesBase + encodeURIComponent(m.program) + '/' + f.split('/').map(encodeURIComponent).join('/'));
        if (!res.ok) continue;
        FS.mkdirTree(dir);
        FS.writeFile(target, new Uint8Array(await res.arrayBuffer()));
      } catch { /* missing data file: the program reports it */ }
    }
  }
  post({ t: 'started' });
  let code;
  try {
    code = await runtime.runMain('DemoHost', []);
  } catch (e) {
    if (e && typeof e.status === 'number') code = e.status; else throw e;
  }
  return code;
}

// Note: dotnet.js treats a worker whose global onmessage is set at import time as a primary
// (non-sidecar) worker and then never finishes start-up in single-threaded builds; use a listener.
self.addEventListener('message', async (ev) => {
  const m = ev.data;
  if (m.t !== 'start') return;
  session = { keys: m.keys || [], pos: 0 };
  installSeed(m.seed);
  try {
    const code = await runDotnet(m);
    flush();
    post({ t: 'exit', code: code ?? 0 });
  } catch (e) {
    flush();
    post({ t: 'error', message: String((e && (e.stack || e.message)) || e) });
  }
});
