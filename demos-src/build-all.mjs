#!/usr/bin/env node
// Builds every repository demo configured in demos-src/repos.json into site/demos/ and writes
// site/data/runtimes.json. One failing demo never stops the others: it falls back to the
// Codespaces entry and is left out of the published demos.
//
// node demos-src/build-all.mjs [--site site] [--work <tmp>] [--src-root <dir with checkouts>]
//                              [--only a,b] [--smoke] [--python python3] [--skip-build]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { consolePage, notebookIndexPage, webDemoPage } from './lib/pages.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : 'true']);
  return acc;
}, []));
const site = path.resolve(args.site || 'site');
const work = path.resolve(args.work || path.join(os.tmpdir(), 'antomys-demos'));
const only = args.only ? new Set(args.only.split(',')) : null;
const python = args.python || (process.platform === 'win32' ? 'python' : 'python3');
const owner = 'antomys';
const config = JSON.parse(fs.readFileSync(path.join(here, 'repos.json'), 'utf8')).repositories;
const snapshot = JSON.parse(fs.readFileSync(path.join(site, 'data', 'repositories.json'), 'utf8'));
const publicRepos = new Map(snapshot.repositories.filter((r) => !r.private && r.visibility !== 'private').map((r) => [r.name, r]));
const runtimesFile = path.join(site, 'data', 'runtimes.json');
const previous = fs.existsSync(runtimesFile) ? JSON.parse(fs.readFileSync(runtimesFile, 'utf8')).repositories || {} : {};
const report = [];

const log = (...m) => console.log(...m);
const sh = (cmd, argv, opts = {}) => spawnSync(cmd, argv, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...opts });
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const codespacesUrl = (repo) => 'https://codespaces.new/' + owner + '/' + repo;

function baseEntry(repo, c) {
  return { kind: c.kind, title: titleFor(c.kind), demoUrl: null, notebooks: [], binderUrl: null, codespacesUrl: codespacesUrl(repo),
    instructions: c.instructions || null, notRunnableReason: c.notRunnableReason || null };
}
function titleFor(kind) {
  return { 'wasm-console': 'Run in browser', 'web-demo': 'Live demo', notebook: 'Notebooks', pyodide: 'Run in browser', codespaces: 'Open in Codespaces', none: 'Not runnable' }[kind];
}
function fallback(repo, c, reason) {
  const e = baseEntry(repo, { ...c, kind: 'codespaces' });
  e.instructions = (c.fallbackInstructions || 'Open the repository in a codespace and run it with the project’s usual build commands.') ;
  e.notRunnableReason = null;
  report.push({ repo, kind: c.kind, status: 'fallback', detail: reason });
  return e;
}

function checkout(repo, branch, { sparse } = {}) {
  if (args['src-root']) {
    const p = path.join(path.resolve(args['src-root']), repo);
    if (fs.existsSync(p)) return p;
  }
  const dest = path.join(work, 'clones', repo);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const url = 'https://github.com/' + owner + '/' + repo + '.git';
  const base = ['-c', 'advice.detachedHead=false', 'clone', '--quiet', '--depth', '1', '--branch', branch];
  let r;
  if (sparse) {
    r = sh('git', [...base, '--filter=blob:none', '--sparse', url, dest]);
    if (r.status === 0) r = sh('git', ['-C', dest, 'sparse-checkout', 'set', '--no-cone', ...sparse]);
  } else {
    r = sh('git', [...base, url, dest]);
  }
  if (r.status !== 0) throw new Error('git clone failed: ' + (r.stderr || '').trim().slice(-400));
  return dest;
}

function listFiles(dir, re, acc = [], rootDir = dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git' || e.name === 'node_modules' || e.name === '.ipynb_checkpoints') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) listFiles(p, re, acc, rootDir);
    else if (re.test(e.name)) acc.push(path.relative(rootDir, p).split(path.sep).join('/'));
  }
  return acc;
}

async function buildConsole(repo, c, meta, branch) {
  const src = checkout(repo, branch);
  const out = path.join(site, 'demos', repo);
  fs.rmSync(out, { recursive: true, force: true });
  const argv = [path.join(here, 'dotnet', 'build-dotnet-demo.mjs'), '--repo', repo, '--src', src, '--out', out,
    '--work', path.join(work, 'build', repo), '--branch', branch, '--tfm', c.tfm || 'net9.0'];
  if (c.include) argv.push('--include', c.include);
  if (c.exclude) argv.push('--exclude', c.exclude);
  if (c.removePackages) argv.push('--remove-packages', c.removePackages);
  if (c.programArgs) argv.push('--args-json', JSON.stringify(c.programArgs));
  const r = sh(process.execPath, argv, { stdio: ['ignore', 'pipe', 'pipe'] });
  process.stdout.write(r.stdout || '');
  if (r.status !== 0) throw new Error('build failed: ' + ((r.stderr || '') + (r.stdout || '')).trim().split('\n').slice(-6).join(' | ').slice(0, 600));
  const programsFile = path.join(out, 'programs.json');
  const data = JSON.parse(fs.readFileSync(programsFile, 'utf8'));
  if (args.smoke) {
    const { startServer } = await import('./serve.mjs');
    const { smokeDemo } = await import('./test/smoke.mjs');
    fs.writeFileSync(path.join(out, 'index.html'), page());
    const { server, origin } = await startServer(site);
    try {
      const results = await smokeDemo(origin + '/demos/' + encodeURIComponent(repo) + '/index.html', data.programs);
      const failed = data.programs.filter((p) => results[p.id].failed);
      for (const p of failed) {
        log('  smoke: dropping ' + p.id + ' (' + results[p.id].state + '): ' + results[p.id].tail.replace(/\s+/g, ' ').slice(0, 200));
        data.skipped.push({ project: p.project, reason: 'fails at start in the browser: ' + ((results[p.id].tail.split('\n').find((l) => /exception|error/i.test(l)) || results[p.id].state).trim().slice(0, 160)) });
      }
      data.programs = data.programs.filter((p) => !results[p.id].failed);
      data.smoke = Object.fromEntries(Object.entries(results).map(([k, v]) => [k, { state: v.state, failed: v.failed, seconds: v.seconds }]));
      fs.writeFileSync(programsFile, JSON.stringify(data, null, 2) + '\n');
    } finally { server.close(); }
  }
  if (!data.programs.length) throw new Error('no program survived the browser smoke test');
  if (c.defaultProgram && !data.programs.some((p) => p.id === c.defaultProgram)) c.defaultProgram = undefined;
  fs.writeFileSync(path.join(out, 'index.html'), page());
  report.push({ repo, kind: c.kind, status: 'built', detail: data.programs.length + ' programs (' + data.skipped.length + ' projects skipped)' });
  return { count: data.programs.length };
  function page() {
    return consolePage({ repo, language: meta.language, description: meta.description || '', instructions: c.instructions, branch,
      runtimeLabel: '.NET ' + (c.tfm || 'net9.0').replace('net', '') + ' WebAssembly', defaultProgram: c.defaultProgram });
  }
}

function buildNotebooks(repo, c, meta, branch) {
  const sparse = c.sparse ? ['*.ipynb', '**/*.ipynb'] : null;
  const src = checkout(repo, branch, { sparse });
  const all = listFiles(src, /\.ipynb$/i).sort();
  const wanted = all.filter((p) => c.notebooks.some((g) => g === '**/*.ipynb' || g === p));
  if (!wanted.length) throw new Error('no notebooks found');
  const out = path.join(site, 'demos', repo);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'nb'), { recursive: true });
  const r = sh(python, [path.join(here, 'notebooks', 'render_notebooks.py'), repo, branch, src, path.join(out, 'nb'), String(c.maxBytes || 9 * 1024 * 1024), ...wanted]);
  if (r.status !== 0 && !r.stdout) throw new Error('nbconvert failed: ' + (r.stderr || '').trim().slice(-400));
  const rendered = Object.fromEntries((r.stdout || '').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((x) => [x.path, x]));
  const notebooks = wanted.map((p) => ({
    path: p,
    renderedUrl: rendered[p]?.html ? 'demos/' + repo + '/nb/' + rendered[p].html : null,
    colabUrl: 'https://colab.research.google.com/github/' + owner + '/' + repo + '/blob/' + enc(branch) + '/' + enc(p),
    githubUrl: 'https://github.com/' + owner + '/' + repo + '/blob/' + enc(branch) + '/' + enc(p),
    note: rendered[p]?.note || (rendered[p] ? null : 'Not rendered'),
  }));
  const binderUrl = 'https://mybinder.org/v2/gh/' + owner + '/' + repo + '/' + enc(branch);
  fs.writeFileSync(path.join(out, 'index.html'), notebookIndexPage({ repo, language: meta.language, description: meta.description || '', notebooks, branch, binderUrl }));
  const ok = notebooks.filter((n) => n.renderedUrl).length;
  report.push({ repo, kind: 'notebook', status: ok ? 'built' : 'links-only', detail: ok + '/' + notebooks.length + ' notebooks rendered' });
  return { notebooks: notebooks.map(({ note, ...n }) => n), binderUrl };
}

const result = {};
for (const [repo, c0] of Object.entries(config)) {
  const meta = publicRepos.get(repo);
  if (!meta) { log('skip ' + repo + ': not in the public snapshot'); continue; }
  const c = { ...c0 };
  const branch = meta.defaultBranch || meta.default_branch || 'main';
  if (only && !only.has(repo)) { if (previous[repo]) result[repo] = previous[repo]; continue; }
  let entry = baseEntry(repo, c);
  log('== ' + repo + ' (' + c.kind + ')');
  try {
    if (c.kind === 'wasm-console' && c.engine === 'dotnet') {
      if (args['skip-build'] && fs.existsSync(path.join(site, 'demos', repo, 'programs.json'))) {
        const n = JSON.parse(fs.readFileSync(path.join(site, 'demos', repo, 'programs.json'), 'utf8')).programs.length;
        fs.writeFileSync(path.join(site, 'demos', repo, 'index.html'), consolePage({ repo, language: meta.language, description: meta.description || '', instructions: c.instructions, branch, runtimeLabel: '.NET 9 WebAssembly', defaultProgram: c.defaultProgram }));
        entry.programCount = n;
      } else {
        entry.programCount = (await buildConsole(repo, c, meta, branch)).count;
      }
      entry.demoUrl = 'demos/' + repo + '/index.html';
    } else if (c.kind === 'notebook') {
      const nb = buildNotebooks(repo, c, meta, branch);
      entry.notebooks = nb.notebooks;
      entry.binderUrl = nb.binderUrl;
      entry.demoUrl = 'demos/' + repo + '/index.html';
    } else if (c.kind === 'web-demo') {
      const out = path.join(site, 'demos', repo);
      fs.rmSync(out, { recursive: true, force: true });
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(path.join(out, 'index.html'), webDemoPage({ repo, language: meta.language, description: meta.description || '', instructions: c.instructions, externalUrl: c.externalUrl }));
      entry.demoUrl = 'demos/' + repo + '/index.html';
      report.push({ repo, kind: c.kind, status: 'built', detail: c.externalUrl });
    } else {
      report.push({ repo, kind: c.kind, status: 'entry', detail: c.notRunnableReason || 'codespaces link' });
    }
  } catch (e) {
    log('  FAILED: ' + e.message);
    fs.rmSync(path.join(site, 'demos', repo), { recursive: true, force: true });
    entry = fallback(repo, c, e.message);
  }
  result[repo] = entry;
}

// Only public repositories, sorted, with a fixed set of fields.
const ordered = Object.fromEntries(Object.keys(result).filter((n) => publicRepos.has(n)).sort((a, b) => a.localeCompare(b)).map((n) => [n, result[n]]));
fs.writeFileSync(runtimesFile, JSON.stringify({ generatedAt: new Date().toISOString(), repositories: ordered }, null, 2) + '\n');
console.log('\nrepo | kind | status | detail');
for (const r of report) console.log([r.repo, r.kind, r.status, r.detail].join(' | '));
fs.mkdirSync(work, { recursive: true });
fs.writeFileSync(path.join(work, 'report.json'), JSON.stringify(report, null, 2));
