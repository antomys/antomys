#!/usr/bin/env node
// Regenerates the public snapshot used by the static site in site/:
//   site/data/repositories.json  catalogue (index tiles + carousel)
//   site/data/readmes.json       README text per repository
//   site/data/details.json       per-repository detail (metadata, languages, commits,
//                                release/tags, root file listing) for repo.html fallback
// Only allow-listed public fields are written (normalisers in site/js/github-data.js, shared
// with the browser). A token supplied through GITHUB_TOKEN is used solely for request headers
// and is never written to output. Failed requests keep the previous snapshot entry.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const data = await import(pathToFileURL(resolve(root, 'site', 'js', 'github-data.js')).href);
const { isPublicRepo, isOwnedPublicRepo, pickListRepo, pickRepo, pickLanguages, pickCommits, pickRelease, pickTags, pickTree, pickReadme } = data;

const owner = process.env.REPOSITORY_OWNER || data.OWNER;
const api = 'https://api.github.com';
const dataDir = resolve(root, 'site', 'data');
const repositoriesFile = resolve(dataDir, 'repositories.json');
const readmesFile = resolve(dataDir, 'readmes.json');
const detailsFile = resolve(dataDir, 'details.json');
const strict = process.argv.includes('--strict');
const concurrency = 4;

const headers = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': owner + '-repository-index'
};
if (process.env.GITHUB_TOKEN) headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;

class HttpError extends Error {
  constructor(status, path) { super('HTTP ' + status + ' for ' + path); this.status = status; }
}
async function getJson(path, { empty = {} } = {}) {
  const response = await fetch(api + path, { headers, signal: AbortSignal.timeout(20000) });
  if (Object.prototype.hasOwnProperty.call(empty, response.status)) return empty[response.status];
  if (!response.ok) throw new HttpError(response.status, path);
  return response.json();
}
async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; }
}
async function mapLimit(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index], index);
    }
  }));
  return results;
}

async function listPublicRepositories() {
  const all = [];
  for (let page = 1; page <= 50; page++) {
    const batch = await getJson('/users/' + encodeURIComponent(owner) + '/repos?type=owner&sort=full_name&per_page=100&page=' + page);
    if (!Array.isArray(batch)) throw new Error('Unexpected repository list response');
    all.push(...batch);
    if (batch.length < 100) break;
  }
  const byId = new Map();
  for (const repo of all) {
    // Never keep private or internal repositories, whatever the token can see.
    if (!isPublicRepo(repo)) continue;
    if (!byId.has(repo.id)) byId.set(repo.id, repo);
  }
  return [...byId.values()];
}

async function fetchDetail(repo, previous) {
  const base = '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo.name);
  const detail = {};
  const failures = [];
  const part = async (key, run) => {
    try { detail[key] = await run(); } catch (error) {
      failures.push(key + ': ' + error.message);
      if (previous && Object.prototype.hasOwnProperty.call(previous, key)) detail[key] = previous[key];
    }
  };
  await part('repo', async () => {
    const full = await getJson(base);
    if (!isOwnedPublicRepo(full)) throw new Error('not an owned public repository');
    return pickRepo(full);
  });
  await part('languages', async () => pickLanguages(await getJson(base + '/languages')));
  await part('commits', async () => pickCommits(await getJson(base + '/commits?per_page=10', { empty: { 409: [] } })));
  await part('release', async () => pickRelease(await getJson(base + '/releases?per_page=5')));
  await part('tags', async () => pickTags(await getJson(base + '/tags?per_page=5', { empty: { 404: [] } }), repo.name));
  await part('tree', async () => pickTree(await getJson(base + '/contents/', { empty: { 404: [] } })));
  return { detail, failures };
}

async function fetchReadme(name) {
  const file = await getJson('/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(name) + '/readme', { empty: { 404: null } });
  if (file === null) return { missing: true };
  const readme = pickReadme(file);
  if (!readme) throw new Error('README content unavailable');
  return readme;
}

async function main() {
  const previousReadmes = await readJson(readmesFile, {});
  const previous = await readJson(repositoriesFile, { repositories: [] });
  const previousDetails = (await readJson(detailsFile, { repositories: {} })).repositories || {};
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
  const details = {};
  let readmeFailures = 0;
  let detailFailures = 0;
  await mapLimit(repos, concurrency, async repo => {
    try {
      const readme = await fetchReadme(repo.name);
      if (!readme.missing) readmes[repo.name] = { url: readme.url, path: readme.path, text: readme.text };
    } catch (error) {
      readmeFailures++;
      // Keep the last successful README for this repository (partial cache).
      if (previousReadmes[repo.name]) readmes[repo.name] = previousReadmes[repo.name];
      console.warn('README for ' + repo.name + ': ' + error.message);
    }
    const { detail, failures } = await fetchDetail(repo, previousDetails[repo.name]);
    if (failures.length) {
      detailFailures++;
      console.warn('Details for ' + repo.name + ': ' + failures.join('; '));
    }
    if (detail.repo || previousDetails[repo.name]) details[repo.name] = detail;
  });
  const repositories = repos.map(repo => {
    const listed = pickListRepo(repo);
    return {
      ...listed,
      documentationUrl: readmes[repo.name]?.url || previousDocs.get(repo.name) || listed.repositoryUrl + '#readme'
    };
  });
  const generatedAt = new Date().toISOString();
  const byName = (a, b) => a.localeCompare(b);
  await mkdir(dataDir, { recursive: true });
  await writeFile(repositoriesFile, JSON.stringify({ owner, scope: 'public', generatedAt, repositories }, null, 2) + '\n');
  await writeFile(readmesFile, JSON.stringify(Object.fromEntries(Object.keys(readmes).sort(byName).map(name => [name, readmes[name]]))) + '\n');
  await writeFile(detailsFile, JSON.stringify({ owner, scope: 'public', generatedAt, repositories: Object.fromEntries(Object.keys(details).sort(byName).map(name => [name, details[name]])) }) + '\n');
  console.log('Wrote ' + repositories.length + ' public repositories, ' + Object.keys(readmes).length + ' READMEs (' + readmeFailures + ' failures) and ' + Object.keys(details).length + ' detail records (' + detailFailures + ' with partial failures).');
}

await main();
