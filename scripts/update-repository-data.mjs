#!/usr/bin/env node
// Regenerates the public snapshot used by the static site in site/:
//   site/data/repositories.json  catalogue (index tiles + carousel)
//   site/data/readmes.json       README text per repository
//   site/data/details.json       per-repository detail (metadata, languages, commits,
//                                release/tags, root file listing) for repo.html fallback
// Only allow-listed public fields are written (normalisers in site/js/github-data.js, shared
// with the browser). A token supplied through GITHUB_TOKEN is used solely for request headers
// and is never written to output. Failed requests keep the previous snapshot entry.
//
// Accounts: every entry of OWNERS in site/js/github-data.js (antomys plus the
// User-Avatar-BackEnd organization). Override with REPOSITORY_OWNERS="login:user,login:org"
// (or the older REPOSITORY_OWNER for a single user). Organizations are listed through
// /orgs/{org}/repos?type=public, users through /users/{user}/repos?type=owner; only public
// repositories owned by that account are kept, deduplicated by id.
// Keys: readmes.json and details.json are keyed by repository name and carry an owner field;
// a repository whose name is already used by an earlier account is keyed "owner/name".
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const data = await import(pathToFileURL(resolve(root, 'site', 'js', 'github-data.js')).href);
const { isPublicRepo, pickListRepo, pickRepo, pickLanguages, pickCommits, pickRelease, pickTags, pickTree, pickReadme, listPath } = data;

const accounts = process.env.REPOSITORY_OWNERS
  ? process.env.REPOSITORY_OWNERS.split(',').map(item => item.trim()).filter(Boolean).map(item => {
      const [login, type = 'user'] = item.split(':');
      return { login, type: type === 'org' ? 'org' : 'user' };
    })
  : process.env.REPOSITORY_OWNER ? [{ login: process.env.REPOSITORY_OWNER, type: 'user' }] : data.OWNERS;
for (const account of accounts) if (!data.ownerPattern.test(account.login)) throw new Error('Invalid owner login: ' + account.login);
const owner = accounts[0].login;
const sameLogin = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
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

async function listPublicRepositories(account) {
  const all = [];
  for (let page = 1; page <= 50; page++) {
    const batch = await getJson(listPath(account, page));
    if (!Array.isArray(batch)) throw new Error('Unexpected repository list response');
    all.push(...batch);
    if (batch.length < 100) break;
  }
  // Never keep private or internal repositories, or repositories of other accounts, whatever
  // the token can see.
  return all.filter(repo => isPublicRepo(repo) && sameLogin(repo.owner?.login, account.login));
}
function isAccountPublicRepo(repo, login) { return isPublicRepo(repo) && sameLogin(repo.owner?.login, login); }

async function fetchDetail(repo, login, previous) {
  const base = '/repos/' + encodeURIComponent(login) + '/' + encodeURIComponent(repo.name);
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
    if (!isAccountPublicRepo(full, login)) throw new Error('not a public repository of ' + login);
    return pickRepo(full);
  });
  await part('languages', async () => pickLanguages(await getJson(base + '/languages')));
  await part('commits', async () => pickCommits(await getJson(base + '/commits?per_page=10', { empty: { 409: [] } })));
  await part('release', async () => pickRelease(await getJson(base + '/releases?per_page=5')));
  await part('tags', async () => pickTags(await getJson(base + '/tags?per_page=5', { empty: { 404: [] } }), repo.name, login));
  await part('tree', async () => pickTree(await getJson(base + '/contents/', { empty: { 404: [] } })));
  return { detail: { owner: login, ...detail }, failures };
}

async function fetchReadme(name, login) {
  const file = await getJson('/repos/' + encodeURIComponent(login) + '/' + encodeURIComponent(name) + '/readme', { empty: { 404: null } });
  if (file === null) return { missing: true };
  const readme = pickReadme(file);
  if (!readme) throw new Error('README content unavailable');
  return readme;
}

// Previous entry for owner/name, whichever key it was written under (entries without an
// owner field predate multi-owner snapshots and belong to the primary owner).
function previousEntry(table, login, name) {
  const full = login + '/' + name;
  if (Object.prototype.hasOwnProperty.call(table, full)) return table[full];
  const entry = Object.prototype.hasOwnProperty.call(table, name) ? table[name] : null;
  const entryOwner = entry?.owner ?? entry?.repo?.owner ?? owner;
  return entry && sameLogin(entryOwner, login) ? entry : null;
}

async function main() {
  const previousReadmes = await readJson(readmesFile, {});
  const previous = await readJson(repositoriesFile, { repositories: [] });
  const previousDetails = (await readJson(detailsFile, { repositories: {} })).repositories || {};
  const previousList = previous.repositories || [];
  // items: { login, raw } fetched now, or { login, kept } carried over from the last snapshot
  // when that account's listing failed.
  const items = [];
  let listed = 0;
  for (const account of accounts) {
    try {
      for (const raw of await listPublicRepositories(account)) items.push({ login: account.login, raw });
      listed++;
    } catch (error) {
      console.warn('::warning::' + account.login + ': ' + error.message + ' - keeping its committed snapshot entries.');
      if (strict) process.exitCode = 1;
      for (const kept of previousList.filter(repo => sameLogin(repo.owner ?? owner, account.login))) items.push({ login: account.login, kept });
    }
  }
  if (!listed) {
    console.warn('::warning::No repository list could be fetched - keeping the committed snapshot.');
    return;
  }
  const seen = new Set();
  const names = new Set();
  const entries = [];
  for (const item of items) {
    const id = item.raw ? item.raw.id : item.kept.id;
    if (id !== null && id !== undefined && seen.has(id)) continue;
    if (id !== null && id !== undefined) seen.add(id);
    const name = item.raw ? item.raw.name : item.kept.name;
    const key = names.has(name.toLowerCase()) ? item.login + '/' + name : name;
    names.add(name.toLowerCase());
    entries.push({ ...item, name, key });
  }
  const readmes = {};
  const details = {};
  let readmeFailures = 0;
  let detailFailures = 0;
  await mapLimit(entries, concurrency, async entry => {
    const label = entry.login + '/' + entry.name;
    const oldReadme = previousEntry(previousReadmes, entry.login, entry.name);
    const oldDetail = previousEntry(previousDetails, entry.login, entry.name);
    if (entry.kept) {
      if (oldReadme) readmes[entry.key] = { owner: entry.login, ...oldReadme };
      if (oldDetail) details[entry.key] = { owner: entry.login, ...oldDetail };
      return;
    }
    try {
      const readme = await fetchReadme(entry.name, entry.login);
      if (!readme.missing) readmes[entry.key] = { owner: entry.login, url: readme.url, path: readme.path, text: readme.text };
    } catch (error) {
      readmeFailures++;
      // Keep the last successful README for this repository (partial cache).
      if (oldReadme) readmes[entry.key] = { owner: entry.login, ...oldReadme };
      console.warn('README for ' + label + ': ' + error.message);
    }
    const { detail, failures } = await fetchDetail(entry.raw, entry.login, oldDetail);
    if (failures.length) {
      detailFailures++;
      console.warn('Details for ' + label + ': ' + failures.join('; '));
    }
    if (detail.repo || oldDetail) details[entry.key] = detail;
  });
  const repositories = entries.map(entry => {
    if (entry.kept) return entry.kept;
    const listedRepo = pickListRepo(entry.raw);
    const oldDocs = previousList.find(repo => repo.name === entry.name && sameLogin(repo.owner ?? owner, entry.login))?.documentationUrl;
    return {
      ...listedRepo,
      owner: entry.login,
      documentationUrl: readmes[entry.key]?.url || oldDocs || listedRepo.repositoryUrl + '#readme'
    };
  });
  const generatedAt = new Date().toISOString();
  const byName = (a, b) => a.localeCompare(b);
  const owners = accounts.map(account => ({ login: account.login, type: account.type }));
  await mkdir(dataDir, { recursive: true });
  await writeFile(repositoriesFile, JSON.stringify({ owner, owners, scope: 'public', generatedAt, repositories }, null, 2) + '\n');
  await writeFile(readmesFile, JSON.stringify(Object.fromEntries(Object.keys(readmes).sort(byName).map(name => [name, readmes[name]]))) + '\n');
  await writeFile(detailsFile, JSON.stringify({ owner, owners, scope: 'public', generatedAt, repositories: Object.fromEntries(Object.keys(details).sort(byName).map(name => [name, details[name]])) }) + '\n');
  console.log('Wrote ' + repositories.length + ' public repositories from ' + accounts.map(account => account.login).join(', ') + ', ' + Object.keys(readmes).length + ' READMEs (' + readmeFailures + ' failures) and ' + Object.keys(details).length + ' detail records (' + detailFailures + ' with partial failures).');
}

await main();
