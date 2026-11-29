// Shared browser helpers for the index (app.js) and the repository page (repo.js).
import { OWNER, githubUrl, repoKey } from './github-data.js';

export const owner = OWNER;
export const api = 'https://api.github.com';
export const byId = id => document.getElementById(id);
export function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined && text !== null) element.textContent = text;
  return element;
}
export function own(object, key) { return Boolean(object) && Object.prototype.hasOwnProperty.call(object, key); }
export const repoNamePattern = /^[A-Za-z0-9._-]{1,100}$/;
// repo.html?repo=<owner>/<name>; repo.html?name=<name> still resolves (antomys first).
export function repoPageUrl(name, repoOwner = OWNER) { return 'repo.html?repo=' + encodeURIComponent(repoOwner) + '/' + encodeURIComponent(name); }
// Repository name with a muted "owner /" line above it for repositories outside the primary account.
export function repoTitle(name, repoOwner = OWNER) {
  const fragment = document.createDocumentFragment();
  if (repoOwner && repoOwner.toLowerCase() !== OWNER.toLowerCase()) {
    const prefix = make('span', 'owner-prefix', repoOwner + ' /');
    prefix.translate = false;
    fragment.append(prefix);
  }
  fragment.append(breakable(name));
  return fragment;
}
export { repoKey };
export function safeRelative(path) {
  return typeof path === 'string' && /^[A-Za-z0-9._\/-]+$/.test(path) && !path.includes('..') && !path.startsWith('/') ? path : null;
}

// Line icons (lucide geometry), one size and stroke everywhere. Decorative: aria-hidden.
const svgNS = 'http://www.w3.org/2000/svg';
const iconPaths = {
  'arrow-up-right': ['M7 7h10v10', 'M7 17 17 7'],
  'arrow-right': ['M5 12h14', 'm12 5 7 7-7 7'],
  'arrow-left': ['M19 12H5', 'm12 19-7-7 7-7'],
  'file': ['M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z', 'M14 2v4a2 2 0 0 0 2 2h4'],
  'folder': ['M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'],
  'folder-git': ['M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v5', 'M18 22v-6', 'M15 19l3 3 3-3'],
  'check': ['M20 6 9 17l-5-5'],
  'copy': ['M8 8h12v12H8z', 'M4 16V6a2 2 0 0 1 2-2h10']
};
export function icon(name, className = '') {
  const svg = document.createElementNS(svgNS, 'svg');
  for (const [key, value] of Object.entries({ class: ('icon icon-' + name + ' ' + className).trim(), viewBox: '0 0 24 24', width: '16', height: '16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(key, value);
  for (const d of iconPaths[name] || []) {
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
// Repository names are long identifiers (Microsoft.Orleans.Course, PM_Project_1_Notes_Manager).
// Offer line breaks after separators and between camelCase words instead of mid-word.
export function breakable(name) {
  const fragment = document.createDocumentFragment();
  String(name).split(/(?<=[._\-/])|(?<=[a-z0-9])(?=[A-Z][a-z])/).forEach((part, index) => {
    if (index) fragment.append(document.createElement('wbr'));
    fragment.append(part);
  });
  return fragment;
}
export function externalLink(label, url, className = 'action secondary') {
  const anchor = make('a', className, label);
  anchor.append(icon('arrow-up-right'));
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  return anchor;
}

// Shared language palette (design/tokens.json). Unmapped languages use the neutral pair.
export const palette = {
  'Python': ['#f3eedc', '#735d24'],
  'C#': ['#eaf0e7', '#35634c'],
  'Jupyter Notebook': ['#f5eae3', '#905537'],
  'Java': ['#e9eff4', '#426178'],
  'JavaScript': ['#f3eedc', '#735d24'],
  'Kotlin': ['#efeaf4', '#6a5381'],
  'F#': ['#e6f0ed', '#3b695f']
};
export const neutral = ['#f0f2ec', '#4d6355'];
export function applyRepoPalette(element, language) {
  const [base, accent] = palette[language] || neutral;
  element.style.setProperty('--tile', base);
  element.style.setProperty('--mark', accent);
}

// Dates and numbers. The interface is English, so use the reader's English variant
// (en-GB, en-IN, …) for date order and digit grouping, falling back to en-US.
export const locale = (() => {
  try {
    const preferred = (navigator.languages || [navigator.language]).find(tag => /^en(-|$)/i.test(tag || ''));
    return preferred ? Intl.getCanonicalLocales(preferred)[0] : 'en-US';
  } catch { return 'en-US'; }
})();
export const dateLabel = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric' });
export const exactDate = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
export const clockTime = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' });
export const integer = new Intl.NumberFormat(locale);
const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
export function toDate(value) {
  if (value === null || value === undefined || value === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
export function timeAgo(value, now = Date.now()) {
  const date = toDate(value);
  if (!date) return '';
  const seconds = Math.round((date.getTime() - now) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 45) return 'just now';
  const units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
  for (const [unit, size] of units) {
    if (abs >= size || unit === 'minute') return relative.format(Math.round(seconds / size), unit);
  }
  return '';
}
export function timeElement(value, { ago = false } = {}) {
  const date = toDate(value);
  if (!date) return make('span', 'unknown', 'Unknown date');
  const element = make('time', '', ago ? timeAgo(date) : dateLabel.format(date));
  element.dateTime = date.toISOString();
  element.title = exactDate.format(date);
  return element;
}

// Artwork manifest (assets/manifest.json): icons, logos, screenshots, optional external demo.
export async function loadManifest() {
  const assets = { artwork: {}, icons: {}, svgIcons: {}, demos: {}, fallbackIcon: 'assets/icons/repo.svg', iconPaths: new Map() };
  try {
    const response = await fetch('assets/manifest.json');
    if (!response.ok) throw new Error('manifest');
    const manifest = await response.json();
    const base = safeRelative(manifest.pathsRelativeTo) || 'assets/';
    const local = path => safeRelative(path) ? base + path : null;
    assets.fallbackIcon = local(manifest.fallbackIcon) || assets.fallbackIcon;
    for (const [name, entry] of Object.entries(manifest.repositories || {})) {
      const webp = local(entry.icon);
      const png = local(entry.iconFallback);
      if (webp && png) assets.icons[name] = { webp, png };
      // Line icon drawn in the language accent colour when no raster icon exists.
      const svg = local(entry.svgIcon);
      if (svg && svg.endsWith('.svg')) assets.svgIcons[name] = svg;
      const ui = local(entry.screenshot?.src);
      const size = value => Number.isInteger(value) && value > 0 && value <= 8000 ? value : null;
      if (ui) assets.artwork[name] = { ui, width: size(entry.screenshot.width), height: size(entry.screenshot.height) };
      if (typeof entry.demoUrl === 'string' && entry.demoUrl.startsWith('https://')) assets.demos[name] = entry.demoUrl;
    }
  } catch {}
  await Promise.all([...new Set([assets.fallbackIcon, ...Object.values(assets.svgIcons)])].map(async url => {
    try {
      const response = await fetch(url);
      if (!response.ok) return;
      const doc = new DOMParser().parseFromString(await response.text(), 'image/svg+xml');
      const d = [...doc.querySelectorAll('path')].map(path => path.getAttribute('d') || '').filter(Boolean).join(' ');
      if (d && /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]+$/.test(d)) assets.iconPaths.set(url, d);
    } catch {}
  }));
  return assets;
}
export function artworkFor(assets, name) { return own(assets.artwork, name) ? assets.artwork[name] : null; }
const fallbackGlyph = 'M5 4h14v16H5z M8 4v16 M11 8h5 M11 12h5';
export function repoArt(assets, name, className = '', lazy = false) {
  const holder = make('span', ('repo-art ' + className).trim());
  holder.setAttribute('aria-hidden', 'true');
  const art = own(assets.icons, name) ? assets.icons[name] : null;
  if (art) {
    const picture = document.createElement('picture');
    const source = document.createElement('source');
    source.type = 'image/webp';
    source.srcset = art.webp + ' 256w';
    const image = make('img');
    image.src = art.png;
    image.srcset = art.png + ' 128w, ' + art.webp + ' 256w';
    image.width = 128;
    image.height = 128;
    image.alt = '';
    image.decoding = 'async';
    if (lazy) image.loading = 'lazy';
    picture.append(source, image);
    holder.append(picture);
    return holder;
  }
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.65', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) svg.setAttribute(key, value);
  const path = document.createElementNS(svg.namespaceURI, 'path');
  const line = own(assets.svgIcons, name) ? assets.svgIcons[name] : assets.fallbackIcon;
  path.setAttribute('d', assets.iconPaths.get(line) || assets.iconPaths.get(assets.fallbackIcon) || fallbackGlyph);
  svg.append(path);
  holder.append(svg);
  return holder;
}

// Local storage cache. Entries hold only allow-listed public data plus the response ETag.
const prefix = 'repo-index:v1:';
export function readStore(key, storage = localStorage) {
  try {
    const raw = storage.getItem(prefix + key);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
function evictOldest() {
  let oldest = null;
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!key?.startsWith(prefix + 'gh:')) continue;
      let at = 0;
      try { at = JSON.parse(localStorage.getItem(key))?.fetchedAt || 0; } catch {}
      if (!oldest || at < oldest.at) oldest = { key, at };
    }
    if (oldest) localStorage.removeItem(oldest.key);
  } catch {}
  return Boolean(oldest);
}
export function writeStore(key, value, storage = localStorage) {
  let raw;
  try { raw = JSON.stringify(value); } catch { return false; }
  for (let attempt = 0; attempt < 12; attempt++) {
    try { storage.setItem(prefix + key, raw); return true; } catch {
      if (storage !== localStorage || !evictOldest()) return false;
    }
  }
  return false;
}
export function removeStore(key, storage = localStorage) { try { storage.removeItem(prefix + key); } catch {} }

// GitHub REST client with ETag revalidation. A 304 does not count against the anonymous
// 60 requests/hour limit, so every view revalidates instead of trusting a timer.
export class RateLimitError extends Error {
  constructor(reset) { super('GitHub rate limit reached'); this.name = 'RateLimitError'; this.reset = reset; }
}
export class HttpError extends Error {
  constructor(status) { super('GitHub responded with HTTP ' + status); this.name = 'HttpError'; this.status = status; }
}
export class NetworkError extends Error {
  constructor() { super('GitHub could not be reached'); this.name = 'NetworkError'; }
}
export function rateLimitState() { return readStore('ratelimit'); }
function blockedUntil() {
  const state = rateLimitState();
  return state && state.remaining <= 0 && state.reset > Date.now() ? state.reset : 0;
}
function noteRate(response) {
  const remaining = response.headers.get('x-ratelimit-remaining');
  const reset = Number(response.headers.get('x-ratelimit-reset'));
  if (remaining === null || !Number.isFinite(reset)) return;
  writeStore('ratelimit', { remaining: Number(remaining), limit: Number(response.headers.get('x-ratelimit-limit')) || null, reset: reset * 1000, at: Date.now() });
}
function rateLimitedReset(response) {
  if (response.status !== 403 && response.status !== 429) return 0;
  const remaining = response.headers.get('x-ratelimit-remaining');
  const retry = Number(response.headers.get('retry-after'));
  const reset = Number(response.headers.get('x-ratelimit-reset'));
  if (remaining === '0' && Number.isFinite(reset)) return reset * 1000;
  if (Number.isFinite(retry) && retry > 0) return Date.now() + retry * 1000;
  return 0;
}
export function peek(path) { return readStore('gh:' + path); }

/**
 * Fetch an API path. Resolves to { data, source: 'live' | 'cached', fetchedAt, error? }.
 * 'live' means GitHub answered now (200, or 304 confirming the cached copy). 'cached' means
 * GitHub could not be used and the last stored copy is returned with the error attached.
 * Rejects when there is no usable copy. Statuses listed in options.empty resolve to that value.
 */
export async function gh(path, { pick = value => value, signal, empty = {} } = {}) {
  const key = 'gh:' + path;
  const cached = readStore(key);
  const fallback = error => {
    if (cached && own(cached, 'data')) return { data: cached.data, source: 'cached', fetchedAt: cached.fetchedAt, error };
    throw error;
  };
  const until = blockedUntil();
  if (until) return fallback(new RateLimitError(until));
  let response;
  try {
    const headers = { Accept: 'application/vnd.github+json' };
    if (cached?.etag) headers['If-None-Match'] = cached.etag;
    const timeout = AbortSignal.timeout(12000);
    response = await fetch(api + path, { headers, cache: 'no-store', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  } catch (error) {
    if (signal?.aborted) throw error;
    return fallback(new NetworkError());
  }
  noteRate(response);
  if (response.status === 304 && cached && own(cached, 'data')) {
    cached.fetchedAt = Date.now();
    writeStore(key, cached);
    return { data: cached.data, source: 'live', fetchedAt: cached.fetchedAt };
  }
  if (response.ok) {
    let data;
    try { data = pick(await response.json()); } catch { return fallback(new HttpError(response.status)); }
    const entry = { etag: response.headers.get('etag'), data, fetchedAt: Date.now() };
    writeStore(key, entry);
    return { data, source: 'live', fetchedAt: entry.fetchedAt };
  }
  const reset = rateLimitedReset(response);
  if (reset) {
    writeStore('ratelimit', { remaining: 0, limit: null, reset, at: Date.now() });
    return fallback(new RateLimitError(reset));
  }
  if (own(empty, response.status)) {
    // e.g. no README (404) or an empty repository (409): a definitive live answer.
    removeStore(key);
    return { data: empty[response.status], source: 'live', fetchedAt: Date.now() };
  }
  if (response.status === 404 || response.status === 451) {
    // Gone, renamed away or no longer public: never keep serving the old copy.
    removeStore(key);
    throw new HttpError(response.status);
  }
  return fallback(new HttpError(response.status));
}

export function describeError(error) {
  if (error instanceof RateLimitError) {
    const reset = toDate(error.reset);
    return 'GitHub rate limit reached' + (reset ? ' · resets at ' + clockTime.format(reset) + ' (' + timeAgo(reset) + ')' : '');
  }
  if (error instanceof NetworkError) return 'GitHub is unreachable';
  if (error instanceof HttpError) return 'GitHub returned HTTP ' + error.status;
  return 'GitHub request failed';
}
export function describeSource(source, at) {
  const label = { live: 'Live', cached: 'Cached', snapshot: 'Snapshot' }[source] || 'Saved';
  const when = timeAgo(at);
  return label + (when ? ' · ' + (source === 'snapshot' ? 'generated ' : 'updated ') + when : '');
}
export { githubUrl };
