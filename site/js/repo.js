// Repository page (repo.html?repo=<owner>/<name>; the older repo.html?name=<name> resolves to
// antomys first, then the other OWNERS): a shareable, full-width view of one public
// repository. Every section is revalidated live against the GitHub API (ETag, so 304s do
// not use the anonymous quota) and falls back to the local cache, then to the build
// snapshot in data/details.json + data/readmes.json. The "Run / interact" section follows
// data/runtimes.json (owned by the runtime build); without an entry it offers Codespaces
// and a clone command.
import { byId, make, own, safeRelative, externalLink, applyRepoPalette, exactDate, toDate, timeAgo, timeElement,
  loadManifest, artworkFor, repoArt, gh, peek, writeStore, describeError, describeSource, repoNamePattern,
  HttpError, icon, repoTitle, locale } from './core.js';
import { OWNER, OWNERS, knownOwner, repoKey, httpsUrl, githubUrl, repoUrl, isOwnedPublicRepo, pickRepo, pickLanguages, pickCommits, pickRelease, pickTags, pickTree, pickReadme } from './github-data.js';
import { renderMarkdown } from './markdown.js';

const number = new Intl.NumberFormat(locale);
const compact = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 });
const decimal = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
const languageColors = { 'C#': '#35634c', 'Python': '#735d24', 'Jupyter Notebook': '#905537', 'Java': '#426178', 'JavaScript': '#9a7b22', 'Kotlin': '#6a5381', 'F#': '#3b695f', 'TypeScript': '#3d6487', 'HTML': '#a0563a', 'CSS': '#5b4f7a', 'Shell': '#5d7a3a', 'PowerShell': '#2f5470', 'Dockerfile': '#43575e', 'Dafny': '#8a7a2a' };
const spare = ['#6f8a78', '#8a7a5c', '#5f7486', '#86677a', '#5c7d73', '#7d7559', '#6b6f8c', '#8b6b52'];

// The repository on screen: owner (one of OWNERS) and name.
const params = new URLSearchParams(location.search);
let owner = OWNER;
let ownerGiven = false;
let name = (params.get('name') || '').trim();
{
  const full = (params.get('repo') || '').trim();
  const slash = full.indexOf('/');
  if (slash > 0) { owner = full.slice(0, slash); name = full.slice(slash + 1); ownerGiven = true; }
  else if (full) name = full;
}
const isPrimary = () => owner.toLowerCase() === OWNER.toLowerCase();
const key = () => repoKey(owner, name);
const pageUrl = (repoName = name, repoOwner = owner) => 'repo.html?repo=' + encodeURIComponent(repoOwner) + '/' + encodeURIComponent(repoName);
const pageTitle = label => label + (isPrimary() ? '' : ' · ' + owner) + ' · antomys repositories';
const ownerOf = entry => knownOwner(entry?.owner ?? entry?.repo?.owner ?? OWNER);
const sameOwner = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
let assets;
let snapshot = { list: [], listAt: null, details: {}, detailsAt: null };
let runtimes = null;
let readmeSnapshot;
let controller;
let lastLoad = 0;
let loading = false;
const sources = {};
let notFound = false;

// ----- helpers -------------------------------------------------------------------------
function sectionBody(id) { return byId(id).querySelector('.panel-body'); }
function setEmpty(id, message) { sectionBody(id).replaceChildren(make('p', 'panel-empty', message)); }
function encodePath(path) { return String(path).split('/').map(encodeURIComponent).join('/'); }
function formatSize(kb) {
  if (!Number.isFinite(kb)) return 'Unknown';
  return kb < 1024 ? number.format(kb) + '\u00a0KB' : decimal.format(kb / 1024) + '\u00a0MB';
}
function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024) return number.format(bytes) + '\u00a0B';
  return bytes < 1048576 ? decimal.format(bytes / 1024) + '\u00a0KB' : decimal.format(bytes / 1048576) + '\u00a0MB';
}
function setName(element, value) {
  element.replaceChildren(repoTitle(value, owner));
}
async function fetchJson(url) {
  try {
    const response = await fetch(url, { cache: 'no-cache' });
    return response.ok ? await response.json() : null;
  } catch { return null; }
}
// Canonical owner and name from the snapshot. Without an owner (repo.html?name=…) antomys
// wins, then the other OWNERS in order.
function resolveRepo() {
  const lower = name.toLowerCase();
  const matches = snapshot.list.filter(repo => repo.name.toLowerCase() === lower);
  const order = login => OWNERS.findIndex(entry => sameOwner(entry.login, login));
  const found = ownerGiven ? matches.find(repo => sameOwner(ownerOf(repo), owner)) : matches.sort((a, b) => order(ownerOf(a)) - order(ownerOf(b)))[0];
  if (found) { owner = ownerOf(found); name = found.name; return; }
  owner = knownOwner(owner) || owner;
}
// Snapshot records are keyed by name (with an owner field), or by "owner/name" when two
// accounts share a name. Entries without an owner belong to antomys.
function snapshotLookup(table) {
  const full = owner + '/' + name;
  const exact = Object.keys(table).find(entry => entry.toLowerCase() === full.toLowerCase());
  if (exact) return table[exact];
  return own(table, name) && sameOwner(ownerOf(table[name]), owner) ? table[name] : null;
}
function snapshotEntry() { return snapshotLookup(snapshot.details); }
function listEntry() { return snapshot.list.find(repo => repo.name === name && sameOwner(ownerOf(repo), owner)) || null; }
function apiBase() { return '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(name); }

// ----- sync status -----------------------------------------------------------------------
const rank = { live: 0, cached: 1, snapshot: 2, none: 3 };
function paintSync() {
  const status = byId('sync-status');
  const entries = Object.values(sources);
  if (!entries.length) return;
  if (loading && entries.every(entry => entry.pending)) { status.textContent = 'Checking GitHub…'; return; }
  const settled = entries.filter(entry => !entry.pending);
  const worst = settled.reduce((current, entry) => rank[entry.source] > rank[current.source] ? entry : current, settled[0] || { source: 'live' });
  const oldest = settled.filter(entry => entry.source === worst.source && entry.at).reduce((min, entry) => Math.min(min, entry.at), Infinity);
  const error = settled.find(entry => entry.error)?.error;
  const parts = [];
  if (worst.source === 'none') parts.push('Some sections are unavailable');
  else parts.push(describeSource(worst.source, Number.isFinite(oldest) ? oldest : null));
  if (error) parts.push(describeError(error));
  if (loading) parts.push('checking GitHub…');
  status.textContent = parts.join(' · ');
  status.dataset.source = worst.source;
  status.title = Number.isFinite(oldest) ? 'Data from ' + exactDate.format(new Date(oldest)) : '';
  status.classList.toggle('is-warning', Boolean(error));
}

// ----- rendering ---------------------------------------------------------------------------
function chip(text, className = 'chip') { return make('span', className, text); }
function renderHero(meta) {
  const hero = byId('repo-hero');
  applyRepoPalette(hero, meta.language);
  applyRepoPalette(document.body, meta.language);
  setName(byId('repo-title'), meta.name);
  byId('crumb-name').textContent = key();
  byId('repo-language').textContent = meta.language || 'No language listed';
  byId('repo-description').textContent = meta.description || 'No description';
  const icon = byId('repo-icon');
  icon.replaceChildren(repoArt(assets, key()));
  const screenshot = artworkFor(assets, key());
  const art = byId('repo-art');
  hero.classList.toggle('has-ui', Boolean(screenshot));
  if (!screenshot) art.replaceChildren();
  else if (art.querySelector('img')?.getAttribute('src') !== screenshot.ui) {
    const image = make('img');
    image.src = screenshot.ui;
    image.alt = '';
    if (screenshot.width && screenshot.height) { image.width = screenshot.width; image.height = screenshot.height; }
    image.fetchPriority = 'high';
    image.decoding = 'async';
    art.replaceChildren(image);
  }
  const flags = byId('repo-flags');
  flags.replaceChildren();
  flags.append(chip('Public'));
  if (meta.archived) flags.append(chip('Archived', 'chip warn'));
  if (meta.fork) {
    if (meta.parent?.url) {
      const fork = make('span', 'chip');
      fork.append('Fork of ');
      const anchor = make('a', '', meta.parent.fullName);
      anchor.href = meta.parent.url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.translate = false;
      fork.append(anchor);
      flags.append(fork);
    } else flags.append(chip('Fork'));
  }
  for (const topic of meta.topics || []) { const tag = chip('#' + topic, 'chip topic'); tag.translate = false; flags.append(tag); }
  renderActions(meta);
  renderStats(meta);
  document.title = pageTitle(meta.name);
  document.querySelector('meta[name="description"]')?.setAttribute('content', (meta.description || meta.name + ' — public repository by ' + owner + '.').slice(0, 300));
}
let readmeUrl = null;
function renderActions(meta) {
  const actions = byId('repo-actions');
  const url = githubUrl(meta.repositoryUrl) || repoUrl(meta.name, owner);
  const docs = readmeUrl || githubUrl(listEntry()?.documentationUrl) || url + '#readme';
  actions.replaceChildren(externalLink('View on GitHub', url, 'action primary'), externalLink('README on GitHub', docs));
  const homepage = httpsUrl(meta.homepage);
  if (homepage && homepage !== url) actions.append(externalLink('Homepage', homepage));
  if (own(assets.demos, key())) actions.append(externalLink('Live demo', assets.demos[key()]));
  const jump = make('a', 'action secondary', 'Run / interact');
  jump.href = '#run';
  actions.append(jump);
}
function stat(label, value, title) {
  const item = make('li');
  const strong = make('strong', '', value);
  if (title) strong.title = title;
  item.append(strong, make('span', '', label));
  return item;
}
function renderStats(meta) {
  const stats = byId('repo-stats');
  stats.replaceChildren();
  const count = value => Number.isFinite(value) ? compact.format(value) : '—';
  const exact = value => Number.isFinite(value) ? number.format(value) : 'Unknown';
  stats.append(stat('stars', count(meta.stars), exact(meta.stars)), stat('forks', count(meta.forks), exact(meta.forks)),
    stat('watchers', count(meta.watchers), exact(meta.watchers)), stat('open issues', count(meta.openIssues), exact(meta.openIssues)));
  const pushed = toDate(meta.pushedAt);
  const pushedItem = make('li');
  const pushedValue = make('strong', '', pushed ? timeAgo(pushed) : 'Unknown');
  if (pushed) pushedValue.title = exactDate.format(pushed);
  pushedItem.append(make('span', '', 'pushed'), pushedValue);
  stats.append(pushedItem);
  const license = meta.license?.spdx && meta.license.spdx !== 'NOASSERTION' ? meta.license.spdx : meta.license?.name;
  stats.append(license ? stat('license', license) : stat('', 'No license'));
}
function renderAbout(meta) {
  const list = make('dl', 'facts');
  const row = (term, value) => {
    const dt = make('dt', '', term);
    const dd = make('dd');
    if (value instanceof Node) dd.append(value); else dd.textContent = value ?? 'Unknown';
    list.append(dt, dd);
  };
  const ownerName = make('span', '', owner);
  ownerName.translate = false;
  row('Owner', ownerName);
  row('Visibility', 'Public');
  if (meta.defaultBranch) { const branch = make('code', 'sha', meta.defaultBranch); branch.translate = false; row('Default branch', branch); } else row('Default branch', 'Unknown');
  row('License', meta.license ? (meta.license.name || meta.license.spdx) : 'None declared');
  row('Primary language', meta.language || 'None listed');
  row('Size', formatSize(meta.size));
  row('Stars', Number.isFinite(meta.stars) ? number.format(meta.stars) : 'Unknown');
  row('Forks', Number.isFinite(meta.forks) ? number.format(meta.forks) : 'Unknown');
  row('Watchers', Number.isFinite(meta.watchers) ? number.format(meta.watchers) : 'Unknown');
  row('Open issues', Number.isFinite(meta.openIssues) ? number.format(meta.openIssues) : 'Unknown');
  row('Created', timeElement(meta.createdAt));
  row('Updated', timeElement(meta.updatedAt));
  row('Last push', timeElement(meta.pushedAt));
  row('Archived', meta.archived ? 'Yes' : 'No');
  if (meta.fork) {
    if (meta.parent?.url) {
      const anchor = make('a', '', meta.parent.fullName);
      anchor.href = meta.parent.url; anchor.target = '_blank'; anchor.rel = 'noopener noreferrer';
      row('Forked from', anchor);
    } else row('Fork', 'Yes');
  }
  sectionBody('about').replaceChildren(list);
}
function colorFor(language, index) { return languageColors[language] || spare[index % spare.length]; }
function renderLanguages(list) {
  const body = sectionBody('languages');
  if (!list.length) { setEmpty('languages', 'GitHub reports no language data for this repository.'); return; }
  const total = list.reduce((sum, entry) => sum + entry.bytes, 0);
  const bar = make('div', 'language-bar');
  bar.setAttribute('role', 'img');
  bar.setAttribute('aria-label', 'Language breakdown: ' + list.map(entry => entry.name + ' ' + percent.format(entry.bytes / total)).join(', '));
  const legend = make('ul', 'language-legend');
  list.forEach((entry, index) => {
    const share = entry.bytes / total;
    const segment = make('span', 'language-segment');
    segment.style.setProperty('width', Math.max(share * 100, 0.6) + '%');
    segment.style.setProperty('background', colorFor(entry.name, index));
    segment.title = entry.name + ' ' + percent.format(share);
    bar.append(segment);
    const item = make('li');
    const swatch = make('span', 'swatch');
    swatch.style.setProperty('background', colorFor(entry.name, index));
    item.append(swatch, make('span', 'language-name', entry.name), make('span', 'language-share', percent.format(share)));
    item.title = number.format(entry.bytes) + ' bytes';
    legend.append(item);
  });
  body.replaceChildren(bar, legend);
}
function renderCommits(list) {
  if (!list.length) { setEmpty('commits', 'No commits on the default branch.'); return; }
  const ol = make('ol', 'commit-list');
  for (const commit of list) {
    const item = make('li');
    const message = commit.url ? make('a', 'commit-message', commit.message || 'No commit message') : make('span', 'commit-message', commit.message || 'No commit message');
    if (commit.url) { message.href = commit.url; message.target = '_blank'; message.rel = 'noopener noreferrer'; }
    const meta = make('span', 'commit-meta');
    const who = commit.authorLogin || commit.authorName || 'Unknown author';
    if (commit.authorUrl) {
      const author = make('a', '', who);
      author.href = commit.authorUrl; author.target = '_blank'; author.rel = 'noopener noreferrer';
      meta.append(author);
    } else meta.append(make('span', '', who));
    const sha = make('code', 'sha', (commit.sha || '').slice(0, 7));
    sha.translate = false;
    meta.append(' · ', timeElement(commit.date, { ago: true }), ' · ', sha);
    item.append(message, meta);
    ol.append(item);
  }
  const more = make('a', 'panel-more', 'All commits on GitHub');
  more.href = repoUrl(name, owner) + '/commits';
  more.target = '_blank'; more.rel = 'noopener noreferrer';
  sectionBody('commits').replaceChildren(ol, more);
}
function renderRelease(release, tags) {
  const body = sectionBody('release');
  body.replaceChildren();
  if (release) {
    const card = make('div', 'release-card');
    const title = make('a', 'release-name', release.name || release.tag || 'Release');
    title.href = release.url || repoUrl(name, owner) + '/releases';
    title.target = '_blank'; title.rel = 'noopener noreferrer';
    const meta = make('p', 'release-meta');
    if (release.tag) { const tag = make('code', '', release.tag); tag.translate = false; meta.append(tag, ' · '); }
    meta.append(timeElement(release.publishedAt));
    if (release.prerelease) meta.append(' · ', chip('Pre-release', 'chip warn'));
    card.append(title, meta);
    body.append(card);
  }
  if (tags?.length) {
    body.append(make('p', 'panel-label', release ? 'Recent tags' : 'No releases yet · recent tags'));
    const list = make('ul', 'tag-list');
    for (const tag of tags) {
      const item = make('li');
      const anchor = make('a', '', tag.name);
      anchor.href = tag.url; anchor.target = '_blank'; anchor.rel = 'noopener noreferrer';
      anchor.translate = false;
      item.append(anchor);
      list.append(item);
    }
    body.append(list);
  }
  if (!release && !tags?.length) body.append(make('p', 'panel-empty', 'No releases or tags published.'));
}
function renderTree(items) {
  if (!items.length) { setEmpty('files', 'The repository root is empty.'); return; }
  const list = make('ul', 'file-list');
  for (const item of items) {
    const row = make('li', 'file-' + item.type);
    const glyph = icon(item.type === 'dir' ? 'folder' : item.type === 'submodule' ? 'folder-git' : 'file', 'file-icon');
    const label = item.url ? make('a', 'file-name', item.name + (item.type === 'dir' ? '/' : '')) : make('span', 'file-name', item.name);
    label.translate = false;
    if (item.url) { label.href = item.url; label.target = '_blank'; label.rel = 'noopener noreferrer'; }
    label.setAttribute('aria-label', (item.type === 'dir' ? 'Folder ' : item.type === 'submodule' ? 'Submodule ' : 'File ') + item.name);
    row.append(glyph, label);
    if (Number.isFinite(item.size)) row.append(make('span', 'file-size', formatBytes(item.size)));
    list.append(row);
  }
  const more = make('a', 'panel-more', 'Browse files on GitHub');
  more.href = repoUrl(name, owner);
  more.target = '_blank'; more.rel = 'noopener noreferrer';
  sectionBody('files').replaceChildren(list, more);
}
let currentBranch = null;
function renderReadme(readme) {
  const body = sectionBody('readme');
  if (!readme) { setEmpty('readme', 'This repository has no README.'); return; }
  const branch = currentBranch || 'HEAD';
  const dir = readme.path.includes('/') ? readme.path.slice(0, readme.path.lastIndexOf('/') + 1) : '';
  const linkBase = repoUrl(name, owner) + '/blob/' + encodePath(branch) + '/' + encodePath(dir);
  const imageBase = 'https://raw.githubusercontent.com/' + encodeURIComponent(owner) + '/' + encodeURIComponent(name) + '/' + encodePath(branch) + '/' + encodePath(dir);
  const article = make('div', 'readme markdown-body');
  renderMarkdown(article, readme.text, { linkBase, imageBase, idPrefix: 'readme-' });
  body.replaceChildren(article);
  const url = githubUrl(readme.url);
  if (url && url.startsWith(repoUrl(name, owner) + '/')) {
    readmeUrl = url;
    const link = byId('readme-source');
    link.href = url;
    link.hidden = false;
  }
}

// ----- run / interact ------------------------------------------------------------------------
function text(value, max = 600) { return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null; }
function demoPath(value) { const path = safeRelative(value); return path && path.startsWith('demos/') ? path : null; }
function sanitizeRuntime(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const kinds = ['wasm-console', 'web-demo', 'notebook', 'pyodide', 'codespaces', 'none'];
  return {
    kind: kinds.includes(entry.kind) ? entry.kind : 'none',
    title: text(entry.title, 80),
    demoUrl: demoPath(entry.demoUrl),
    notebooks: (Array.isArray(entry.notebooks) ? entry.notebooks : []).slice(0, 50).map(notebook => ({
      path: text(notebook?.path, 300),
      renderedUrl: demoPath(notebook?.renderedUrl),
      colabUrl: httpsUrl(notebook?.colabUrl, ['https://colab.research.google.com/']),
      githubUrl: httpsUrl(notebook?.githubUrl, ['https://github.com/' + owner + '/'])
    })).filter(notebook => notebook.path),
    binderUrl: httpsUrl(entry.binderUrl, ['https://mybinder.org/']),
    codespacesUrl: httpsUrl(entry.codespacesUrl, ['https://codespaces.new/' + owner + '/', 'https://github.com/codespaces/new']),
    instructions: text(entry.instructions),
    notRunnableReason: text(entry.notRunnableReason)
  };
}
function cloneBox(repoName) {
  const command = 'git clone https://github.com/' + owner + '/' + repoName + '.git';
  const box = make('div', 'clone-box');
  const label = make('span', 'clone-label', 'Clone');
  const code = make('code', 'clone-command', command);
  code.id = 'clone-command';
  code.translate = false;
  const button = make('button', 'button secondary copy-button', 'Copy');
  button.type = 'button';
  button.setAttribute('aria-label', 'Copy clone command');
  const status = make('span', 'visually-hidden');
  status.setAttribute('role', 'status');
  button.addEventListener('click', async () => {
    let ok = false;
    try { await navigator.clipboard.writeText(command); ok = true; } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      try { ok = document.execCommand('copy'); } catch {}
    }
    button.textContent = ok ? 'Copied' : 'Press Ctrl+C';
    status.textContent = ok ? 'Clone command copied' : 'Clone command selected; press Control C to copy';
    window.setTimeout(() => { button.textContent = 'Copy'; }, 2200);
  });
  box.append(label, code, button, status);
  return box;
}
function renderRun() {
  const body = sectionBody('run');
  body.replaceChildren();
  const entry = runtimes && own(runtimes, key()) ? sanitizeRuntime(runtimes[key()]) : null;
  const heading = byId('run-kind');
  heading.textContent = entry?.title || (entry ? '' : 'Develop in the cloud');
  heading.hidden = !heading.textContent;
  if (entry?.instructions) body.append(make('p', 'run-instructions', entry.instructions));
  if (entry?.demoUrl) {
    const shell = make('div', 'run-shell');
    const bar = make('div', 'run-bar');
    bar.append(make('span', 'run-label', entry.title || 'Interactive demo'));
    const full = externalLink('Open full screen', entry.demoUrl, 'action secondary small');
    bar.append(full);
    const frame = make('iframe', 'run-frame');
    frame.src = entry.demoUrl;
    frame.title = name + ' — ' + (entry.title || 'interactive demo');
    frame.loading = 'lazy';
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('sandbox', 'allow-scripts allow-downloads allow-popups');
    shell.append(bar, frame);
    body.append(shell);
  }
  if (entry?.notebooks.length) {
    body.append(make('h3', 'panel-subhead', 'Notebooks'));
    const list = make('ul', 'notebook-list');
    for (const notebook of entry.notebooks) {
      const item = make('li');
      const path = make('code', 'notebook-path', notebook.path);
      path.translate = false;
      item.append(path);
      const links = make('span', 'notebook-links');
      if (notebook.renderedUrl) links.append(externalLink('View rendered', notebook.renderedUrl, 'action secondary small'));
      if (notebook.colabUrl) links.append(externalLink('Open in Colab', notebook.colabUrl, 'action secondary small'));
      if (notebook.githubUrl) links.append(externalLink('GitHub', notebook.githubUrl, 'action secondary small'));
      item.append(links);
      list.append(item);
    }
    body.append(list);
  }
  if (!entry?.demoUrl && own(assets.demos, key())) {
    // Curated external demo from assets/manifest.json (e.g. the CuriousBenchmarks dashboard).
    const preview = assets.demos[key()];
    const shell = make('div', 'run-shell');
    const bar = make('div', 'run-bar');
    bar.append(make('span', 'run-label', 'Live dashboard'), externalLink('Open full screen', preview, 'action secondary small'));
    const frame = make('iframe', 'run-frame');
    frame.src = preview;
    frame.title = name + ' live dashboard';
    frame.loading = 'lazy';
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('sandbox', new URL(preview).origin === location.origin ? 'allow-scripts allow-popups allow-popups-to-escape-sandbox' : 'allow-scripts allow-same-origin allow-popups');
    shell.append(bar, frame);
    body.append(shell);
  }
  if (entry?.notRunnableReason) body.append(make('p', 'run-note', entry.notRunnableReason));
  if (!entry && !own(assets.demos, key())) body.append(make('p', 'run-note', 'No in-browser demo is configured for this repository. Open it in GitHub Codespaces or clone it to run it locally.'));
  const actions = make('div', 'actions');
  actions.append(externalLink('Open in Codespaces', entry?.codespacesUrl || 'https://codespaces.new/' + encodeURIComponent(owner) + '/' + encodeURIComponent(name), 'action primary'));
  if (entry?.binderUrl) actions.append(externalLink('Launch Binder', entry.binderUrl));
  body.append(actions, cloneBox(name));
}

// ----- states --------------------------------------------------------------------------------
function showMissing(kind, error) {
  notFound = kind === 'missing';
  byId('repo-content').hidden = true;
  const panel = byId('repo-missing');
  panel.hidden = false;
  const title = byId('missing-title');
  const message = byId('missing-message');
  byId('crumb-name').textContent = kind === 'missing' ? 'Not found' : 'Unavailable';
  const retry = byId('missing-retry');
  if (kind === 'missing') {
    title.textContent = 'Repository not found';
    message.textContent = !name
      ? 'No repository was selected.'
      : !knownOwner(owner)
        ? 'This index lists public repositories from ' + OWNERS.map(entry => entry.login).join(' and ') + ' only.'
        : 'There is no public repository named “' + name + '” for ' + owner + '. It may have been renamed, made private or deleted.';
    retry.hidden = true;
    document.title = 'Repository not found · antomys repositories';
  } else {
    title.textContent = 'Repository unavailable right now';
    message.textContent = 'Could not load “' + name + '” from GitHub and no saved copy exists. ' + describeError(error) + '.';
    retry.hidden = false;
    document.title = 'Repository unavailable · antomys repositories';
  }
  const suggestions = byId('missing-suggestions');
  suggestions.replaceChildren();
  const needle = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const close = needle ? snapshot.list.filter(repo => {
    const hay = repo.name.toLowerCase().replace(/[^a-z0-9]/g, '');
    return hay.includes(needle.slice(0, 4)) || needle.includes(hay.slice(0, 5));
  }).slice(0, 4) : [];
  for (const repo of close) {
    const item = make('li');
    const anchor = make('a', '', repoKey(ownerOf(repo), repo.name));
    anchor.href = pageUrl(repo.name, ownerOf(repo));
    anchor.translate = false;
    item.append(anchor);
    suggestions.append(item);
  }
  suggestions.hidden = !close.length;
  byId('missing-suggest-label').hidden = !close.length;
  title.focus();
}
function showContent() {
  byId('repo-missing').hidden = true;
  byId('repo-content').hidden = false;
}

// ----- loading -------------------------------------------------------------------------------
function track(key, pending, value) { sources[key] = { ...value, pending }; }
async function loadPart(key, path, options, snapshotValue, render, signal) {
  const cached = peek(path);
  const snapAt = toDate(snapshot.detailsAt)?.getTime() || 0;
  // Paint the best offline copy immediately, then revalidate.
  if (!sources[key] || sources[key].source === 'none') {
    if (cached && own(cached, 'data') && (cached.fetchedAt > snapAt || snapshotValue === undefined)) { render(cached.data); track(key, true, { source: 'cached', at: cached.fetchedAt }); }
    else if (snapshotValue !== undefined) { render(snapshotValue); track(key, true, { source: 'snapshot', at: snapAt }); }
    else track(key, true, { source: 'none' });
  } else sources[key].pending = true;
  paintSync();
  try {
    const result = await gh(path, { ...options, signal });
    if (signal.aborted) return null;
    render(result.data);
    track(key, false, { source: result.source, at: result.fetchedAt, error: result.error });
    paintSync();
    return result.data;
  } catch (error) {
    if (signal.aborted || error?.name === 'AbortError') return null;
    if (error instanceof HttpError && error.status === 404 && key === 'meta') throw error;
    const previous = sources[key];
    if (previous && previous.source !== 'none') track(key, false, { ...previous, error });
    else if (snapshotValue !== undefined) { render(snapshotValue); track(key, false, { source: 'snapshot', at: snapAt, error }); }
    else { track(key, false, { source: 'none', error }); options.onUnavailable?.(error); }
    paintSync();
    return null;
  }
}
function unavailable(id) {
  return error => setEmpty(id, 'Unavailable right now: ' + describeError(error) + '. Use Refresh to try again.');
}
async function loadReadmeSnapshot() {
  if (readmeSnapshot === undefined) {
    const data = await fetchJson('data/readmes.json');
    readmeSnapshot = data && typeof data === 'object' ? data : {};
  }
  const entry = snapshotLookup(readmeSnapshot);
  return entry && typeof entry.text === 'string' ? { path: typeof entry.path === 'string' ? entry.path : 'README.md', url: githubUrl(entry.url), text: entry.text } : undefined;
}

async function loadAll() {
  if (!name || !repoNamePattern.test(name) || !knownOwner(owner)) { showMissing('missing'); return; }
  controller?.abort();
  controller = new AbortController();
  const { signal } = controller;
  loading = true;
  const refresh = byId('repo-refresh');
  refresh.disabled = true;
  refresh.setAttribute('aria-busy', 'true');
  lastLoad = Date.now();
  const snap = snapshotEntry();
  const known = Boolean(snap || listEntry() || peek(apiBase()));
  const base = apiBase();
  const metaRender = meta => {
    if (!meta || meta.notOwned) return;
    currentBranch = meta.defaultBranch || currentBranch;
    showContent();
    renderHero(meta);
    renderAbout(meta);
  };
  const snapshotMeta = snap?.repo || (listEntry() ? { ...listEntry() } : undefined);
  if (!known) {
    byId('sync-status').textContent = 'Checking GitHub…';
  }
  const metaTask = loadPart('meta', base, {
    pick: repo => isOwnedPublicRepo(repo) ? pickRepo(repo) : { notOwned: true },
    onUnavailable: error => showMissing('unavailable', error)
  }, snapshotMeta, metaRender, signal);
  let meta;
  try {
    // Unknown names are checked first so a mistyped URL costs one request, not seven.
    if (!known) meta = await metaTask;
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) { finish(); showMissing('missing'); return; }
  }
  if (!known && (!meta || meta.notOwned)) {
    finish();
    if (meta?.notOwned) showMissing('missing');
    return;
  }
  renderRun();
  const parts = [
    metaTask.then(value => {
      if (value?.notOwned) { controller.abort(); showMissing('missing'); }
      if (value?.name && (value.name !== name || (value.owner && value.owner !== owner))) {
        // Renamed or transferred between OWNERS: keep the URL canonical.
        name = value.name;
        owner = value.owner || owner;
        history.replaceState(null, '', pageUrl());
      }
      return value;
    }).catch(error => {
      if (error instanceof HttpError && error.status === 404) { controller.abort(); showMissing('missing'); }
    }),
    loadPart('languages', base + '/languages', { pick: pickLanguages, onUnavailable: unavailable('languages') }, snap?.languages, renderLanguages, signal),
    loadPart('commits', base + '/commits?per_page=10', { pick: pickCommits, empty: { 409: [] }, onUnavailable: unavailable('commits') }, snap?.commits, renderCommits, signal),
    loadPart('files', base + '/contents/', { pick: pickTree, empty: { 404: [] }, onUnavailable: unavailable('files') }, snap?.tree, renderTree, signal),
    (async () => {
      const release = await loadPart('release', base + '/releases?per_page=5', { pick: pickRelease, onUnavailable: unavailable('release') }, snap ? snap.release ?? null : undefined, value => renderRelease(value, value ? [] : snap?.tags), signal);
      if (signal.aborted) return;
      if (release === null && sources.release?.source === 'live') {
        await loadPart('tags', base + '/tags?per_page=5', { pick: list => pickTags(list, name, owner), empty: { 404: [] } }, snap?.tags, tags => renderRelease(null, tags), signal);
      } else delete sources.tags;
    })(),
    (async () => {
      await metaTask.catch(() => {});
      if (signal.aborted) return;
      const fallback = await loadReadmeSnapshot();
      await loadPart('readme', base + '/readme', { pick: file => pickReadme(file), empty: { 404: null }, onUnavailable: unavailable('readme') }, fallback, renderReadme, signal);
      if (!signal.aborted) { const current = peek(base); if (current?.data && !current.data.notOwned) renderActions(current.data); else if (snapshotMeta) renderActions(snapshotMeta); }
    })()
  ];
  await Promise.allSettled(parts);
  if (controller.signal === signal) finish();
}
function finish() {
  loading = false;
  const refresh = byId('repo-refresh');
  refresh.disabled = false;
  refresh.removeAttribute('aria-busy');
  paintSync();
}

// ----- wiring --------------------------------------------------------------------------------
function wireBackLink() {
  const back = byId('back-link');
  const indexUrl = new URL('./', location.href);
  back.addEventListener('click', event => {
    writeStore('returning', true, sessionStorage);
    try {
      const referrer = new URL(document.referrer);
      const fromIndex = referrer.origin === location.origin && [indexUrl.pathname, indexUrl.pathname + 'index.html'].includes(referrer.pathname);
      if (fromIndex && history.length > 1 && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.button === 0) {
        event.preventDefault();
        history.back();
      }
    } catch {}
  });
  byId('missing-back').addEventListener('click', () => writeStore('returning', true, sessionStorage));
}

async function start() {
  wireBackLink();
  byId('repo-refresh').addEventListener('click', () => { if (!loading) loadAll(); });
  byId('missing-retry').addEventListener('click', () => { showContent(); loadAll(); });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !loading && !notFound && Date.now() - lastLoad > 60000) loadAll();
  });
  window.addEventListener('pageshow', event => { if (event.persisted && !loading && !notFound && Date.now() - lastLoad > 60000) loadAll(); });
  window.setInterval(() => { if (!document.hidden) { paintSync(); const meta = peek(apiBase())?.data; if (meta && !meta.notOwned) renderStats(meta); } }, 30000);
  const [loadedAssets, list, details, runtimeData] = await Promise.all([
    loadManifest(), fetchJson('data/repositories.json'), fetchJson('data/details.json'), fetchJson('data/runtimes.json')
  ]);
  assets = loadedAssets;
  snapshot = {
    list: Array.isArray(list?.repositories) ? list.repositories.filter(repo => repo && typeof repo.name === 'string' && repo.private !== true) : [],
    listAt: list?.generatedAt ?? null,
    details: details && typeof details.repositories === 'object' && details.repositories ? details.repositories : {},
    detailsAt: details?.generatedAt ?? list?.generatedAt ?? null
  };
  runtimes = runtimeData && typeof runtimeData.repositories === 'object' ? runtimeData.repositories : null;
  if (name) resolveRepo();
  if (name && repoNamePattern.test(name) && knownOwner(owner)) {
    const url = pageUrl();
    if (location.search !== url.slice('repo.html'.length)) history.replaceState(null, '', url);
    byId('crumb-name').textContent = key();
    setName(byId('repo-title'), name);
    document.title = pageTitle(name);
  }
  await loadAll();
}
start();
