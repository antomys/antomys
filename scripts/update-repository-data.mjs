#!/usr/bin/env node
// Regenerates the public repository snapshot used by the static index in site/.
// Writes only public metadata (allow-listed fields). A token, when supplied through
// GITHUB_TOKEN, is used solely for request headers and is never written to output.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const owner = process.env.REPOSITORY_OWNER || 'antomys';
const api = 'https://api.github.com';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = resolve(root, 'site', 'data');
const repositoriesFile = resolve(dataDir, 'repositories.json');
const readmesFile = resolve(dataDir, 'readmes.json');
const strict = process.argv.includes('--strict');
const maxReadmeChars = 120000;

const headers = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': owner + '-repository-index'
};
if (process.env.GITHUB_TOKEN) headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;

async function get(path) {
  const response = await fetch(api + path, { headers, signal: AbortSignal.timeout(20000) });
  return response;
}

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; }
}

async function listPublicRepositories() {
  const all = [];
  for (let page = 1; ; page++) {
    const response = await get('/users/' + encodeURIComponent(owner) + '/repos?type=owner&sort=full_name&per_page=100&page=' + page);
    if (!response.ok) throw new Error('Repository list request failed with HTTP ' + response.status);
    const batch = await response.json();
    if (!Array.isArray(batch)) throw new Error('Unexpected repository list response');
    all.push(...batch);
    if (batch.length < 100) break;
  }
  const byId = new Map();
  for (const repo of all) {
    // Never keep private or internal repositories, whatever the token can see.
    if (repo.private !== false) continue;
    if (repo.visibility && repo.visibility !== 'public') continue;
    if (!byId.has(repo.id)) byId.set(repo.id, repo);
  }
  return [...byId.values()];
}

async function fetchReadme(name) {
  const response = await get('/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(name) + '/readme');
  if (response.status === 404) return { missing: true };
  if (!response.ok) throw new Error('README request failed with HTTP ' + response.status);
  const file = await response.json();
  if (file.encoding !== 'base64' || typeof file.content !== 'string') throw new Error('README content unavailable');
  let text = Buffer.from(file.content, 'base64').toString('utf8');
  if (text.length > maxReadmeChars) text = text.slice(0, maxReadmeChars) + '\n\n…';
  const url = typeof file.html_url === 'string' && file.html_url.startsWith('https://github.com/') ? file.html_url : null;
  return { url, text };
}

async function main() {
  const previousReadmes = await readJson(readmesFile, {});
  const previous = await readJson(repositoriesFile, { repositories: [] });
  const previousDocs = new Map((previous.repositories || []).map(repo => [repo.name, repo.documentationUrl]));
  let repos;
  try {
    repos = await listPublicRepositories();
  } catch (error) {
    console.warn('::warning::' + error.message + ' - keeping the committed snapshot.');
    if (strict) process.exitCode = 1;
    return;
  }
  const readmes = {};
  let readmeFailures = 0;
  for (const repo of repos) {
    try {
      const readme = await fetchReadme(repo.name);
      if (!readme.missing) readmes[repo.name] = { url: readme.url, text: readme.text };
    } catch (error) {
      readmeFailures++;
      // Keep the last successful README for this repository (partial cache).
      if (previousReadmes[repo.name]) readmes[repo.name] = previousReadmes[repo.name];
      console.warn('README for ' + repo.name + ': ' + error.message);
    }
  }
  const repositories = repos.map(repo => {
    const repositoryUrl = typeof repo.html_url === 'string' && repo.html_url.startsWith('https://github.com/')
      ? repo.html_url
      : 'https://github.com/' + owner + '/' + encodeURIComponent(repo.name);
    return {
      name: repo.name,
      description: repo.description ?? null,
      language: repo.language ?? null,
      pushedAt: repo.pushed_at ?? null,
      archived: Boolean(repo.archived),
      id: repo.id,
      repositoryUrl,
      documentationUrl: readmes[repo.name]?.url || previousDocs.get(repo.name) || repositoryUrl + '#readme',
      defaultBranch: repo.default_branch ?? null
    };
  });
  await mkdir(dataDir, { recursive: true });
  const snapshot = { owner, scope: 'public', generatedAt: new Date().toISOString(), repositories };
  await writeFile(repositoriesFile, JSON.stringify(snapshot, null, 2) + '\n');
  const sortedReadmes = Object.fromEntries(Object.keys(readmes).sort((a, b) => a.localeCompare(b)).map(name => [name, readmes[name]]));
  await writeFile(readmesFile, JSON.stringify(sortedReadmes) + '\n');
  console.log('Wrote ' + repositories.length + ' public repositories and ' + Object.keys(readmes).length + ' READMEs (' + readmeFailures + ' README failures).');
}

await main();
