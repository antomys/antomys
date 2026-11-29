#!/usr/bin/env node
// Re-renders index.html of already built console demos (after template changes) without rebuilding.
//   node demos-src/regen-pages.mjs [site]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { consolePage } from './lib/pages.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(process.argv[2] || 'site');
const config = JSON.parse(fs.readFileSync(path.join(here, 'repos.json'), 'utf8')).repositories;
const snap = JSON.parse(fs.readFileSync(path.join(site, 'data', 'repositories.json'), 'utf8')).repositories;
for (const [repo, c] of Object.entries(config)) {
  if (c.kind !== 'wasm-console' || !fs.existsSync(path.join(site, 'demos', repo, 'programs.json'))) continue;
  const meta = snap.find((r) => r.name === repo) || {};
  fs.writeFileSync(path.join(site, 'demos', repo, 'index.html'), consolePage({ repo, language: meta.language, description: meta.description || '',
    instructions: c.instructions, branch: meta.defaultBranch || 'main', runtimeLabel: '.NET ' + (c.tfm || 'net9.0').replace('net', '') + ' WebAssembly', defaultProgram: c.defaultProgram }));
  console.log('regenerated', repo);
}
