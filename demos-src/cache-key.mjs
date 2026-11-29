#!/usr/bin/env node
// Prints "key=<hash>" for the demo build cache: upstream HEAD commits of every repository that
// has a built demo, the demo sources, the shared runtime and the committed public snapshot, plus
// the ISO week so runtimes are refreshed weekly. Unchanged inputs => the previous build is reused.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const hash = crypto.createHash('sha256');
const config = JSON.parse(fs.readFileSync(path.join(here, 'repos.json'), 'utf8')).repositories;
for (const [repo, c] of Object.entries(config)) {
  if (!['wasm-console', 'notebook', 'web-demo', 'pyodide'].includes(c.kind)) continue;
  let head = 'unknown';
  try {
    head = execFileSync('git', ['ls-remote', 'https://github.com/antomys/' + repo + '.git', 'HEAD'], { encoding: 'utf8', timeout: 30000 }).split(/\s/)[0];
  } catch { head = 'error-' + Date.now(); }
  hash.update(repo + '=' + head + '\n');
}
function addTree(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name === 'node_modules' || e.name === 'bin' || e.name === 'obj') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) addTree(p); else { hash.update(path.relative(root, p) + '\n'); hash.update(fs.readFileSync(p)); }
  }
}
addTree(here);
addTree(path.join(root, 'site', 'demos', '_shared'));
const snapshot = JSON.parse(fs.readFileSync(path.join(root, 'site', 'data', 'repositories.json'), 'utf8'));
hash.update(JSON.stringify(snapshot.repositories.map((r) => [r.name, r.description, r.language, r.defaultBranch])));
const now = new Date();
const week = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.UTC(now.getUTCFullYear(), 0, 1)) / 604800000);
hash.update(now.getUTCFullYear() + '-w' + week);
console.log('key=' + hash.digest('hex').slice(0, 40));
