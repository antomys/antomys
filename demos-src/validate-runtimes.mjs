#!/usr/bin/env node
// Final guard before publishing: every runtimes.json entry must belong to a public repository in
// the snapshot, and any entry whose demo files are missing (e.g. the demo job failed) is turned
// into the Codespaces fallback so the detail page never embeds a 404.
//   node demos-src/validate-runtimes.mjs [site]
import fs from 'node:fs';
import path from 'node:path';

const site = path.resolve(process.argv[2] || 'site');
const file = path.join(site, 'data', 'runtimes.json');
if (!fs.existsSync(file)) { console.log('no runtimes.json; detail pages use the Codespaces fallback'); process.exit(0); }
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const snapshot = JSON.parse(fs.readFileSync(path.join(site, 'data', 'repositories.json'), 'utf8'));
const publicNames = new Set(snapshot.repositories.filter((r) => !r.private && r.visibility !== 'private').map((r) => r.name));
const out = {};
let fixed = 0;
for (const [name, e] of Object.entries(data.repositories || {})) {
  if (!publicNames.has(name)) { console.log('dropping ' + name + ': not a public repository in the snapshot'); fixed++; continue; }
  const exists = (u) => u && !/^[a-z]+:/i.test(u) && fs.existsSync(path.join(site, decodeURIComponent(u.split(/[?#]/)[0])));
  if (e.demoUrl && !exists(e.demoUrl)) {
    console.log(name + ': ' + e.demoUrl + ' missing, using the Codespaces fallback');
    out[name] = { kind: 'codespaces', title: 'Open in Codespaces', demoUrl: null, notebooks: [], binderUrl: null,
      codespacesUrl: e.codespacesUrl || 'https://codespaces.new/antomys/' + name,
      instructions: 'Open the repository in a codespace and run it with the project’s usual build commands.', notRunnableReason: null };
    fixed++;
    continue;
  }
  if (Array.isArray(e.notebooks)) for (const n of e.notebooks) if (n.renderedUrl && !exists(n.renderedUrl)) { n.renderedUrl = null; fixed++; }
  out[name] = e;
}
data.repositories = out;
fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
console.log(Object.keys(out).length + ' runtime entries, ' + fixed + ' corrected');
