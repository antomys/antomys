'use strict';
// Repository Index — static GitHub Pages implementation of the approved handoff prototype.
// Data: data/repositories.json (public snapshot), data/readmes.json (cached README text),
// assets/manifest.json (icons, artwork, demos). The live GitHub API refreshes the catalogue.
(() => {
const owner = 'antomys';
const api = 'https://api.github.com';
const byId = id => document.getElementById(id);
const grid = byId('grid');
const query = byId('search');
const sort = byId('sort');
const refresh = byId('refresh');
const dialog = byId('detail');
const detailBody = byId('detail-body');
const dateLabel = new Intl.DateTimeFormat('en-US', {month:'short',day:'numeric',year:'numeric',});
const exactDate = new Intl.DateTimeFormat('en-US', {month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
const palette = {
  'Python':['#f3eedc','#735d24'],
  'C#':['#eaf0e7','#35634c'],
  'Jupyter Notebook':['#f5eae3','#905537'],
  'Java':['#e9eff4','#426178'],
  'JavaScript':['#f3eedc','#735d24'],
  'Kotlin':['#efeaf4','#6a5381'],
  'F#':['#e6f0ed','#3b695f']
};
const fallbackGlyph = 'M5 4h14v16H5z M8 4v16 M11 8h5 M11 12h5';
let repositoryArtwork = {};
let repositoryIcons = {};
let demos = {};
let fallbackIcon = 'assets/icons/repo.svg';
const iconPaths = new Map();
let readmeCache = Promise.resolve({});

function make(tag, className, message) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (message !== undefined) element.textContent = message;
  return element;
}
function own(object, key) { return Object.prototype.hasOwnProperty.call(object, key); }
function artworkFor(name) {
  return own(repositoryArtwork,name) ? repositoryArtwork[name] : null;
}
function repoArt(repo, className) {
  const holder = make('span','repo-art ' + className);
  holder.setAttribute('aria-hidden','true');
  const logo = artworkFor(repo.name)?.logo;
  if (logo) {
    const image = make('img');
    image.src = logo;
    image.alt = '';
    holder.append(image);
    return holder;
  }
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('fill','none');
  svg.setAttribute('stroke','currentColor');
  svg.setAttribute('stroke-width','1.65');
  svg.setAttribute('stroke-linecap','round');
  svg.setAttribute('stroke-linejoin','round');
  const path = document.createElementNS(svg.namespaceURI,'path');
  const icon = own(repositoryIcons,repo.name) ? repositoryIcons[repo.name] : fallbackIcon;
  path.setAttribute('d',iconPaths.get(icon) || iconPaths.get(fallbackIcon) || fallbackGlyph);
  svg.append(path);
  holder.append(svg);
  return holder;
}

// Icons are the editable SVG files in assets/icons. Their path data is read once and drawn
// inline so the stroke follows the repository accent colour (currentColor), as in the design.
async function loadIcon(url) {
  try {
    const response = await fetch(url);
    if (!response.ok) return;
    const doc = new DOMParser().parseFromString(await response.text(),'image/svg+xml');
    const d = [...doc.querySelectorAll('path')].map(path => path.getAttribute('d') || '').filter(Boolean).join(' ');
    if (d && /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]+$/.test(d)) iconPaths.set(url,d);
  } catch {}
}
function safeRelative(path) {
  return typeof path === 'string' && /^[A-Za-z0-9._\/-]+$/.test(path) && !path.includes('..') ? path : null;
}
async function loadManifest() {
  try {
    const response = await fetch('assets/manifest.json');
    if (!response.ok) throw new Error('manifest');
    const manifest = await response.json();
    const base = safeRelative(manifest.pathsRelativeTo) || 'assets/';
    const local = path => safeRelative(path) ? base + path : null;
    fallbackIcon = local(manifest.fallbackIcon) || fallbackIcon;
    for (const [name, entry] of Object.entries(manifest.repositories || {})) {
      const icon = local(entry.icon);
      if (icon) repositoryIcons[name] = icon;
      const art = {};
      const logo = local(entry.logo?.src);
      const ui = local(entry.screenshot?.src);
      if (logo) art.logo = logo;
      if (ui) art.ui = ui;
      if (logo || ui) repositoryArtwork[name] = art;
      if (typeof entry.demoUrl === 'string' && entry.demoUrl.startsWith('https://')) demos[name] = entry.demoUrl;
    }
  } catch {}
  await Promise.all([...new Set([fallbackIcon, ...Object.values(repositoryIcons)])].map(loadIcon));
}
function normalizeSnapshotRepo(repo) {
  return {
    name: String(repo.name),
    description: repo.description ?? null,
    language: repo.language ?? null,
    pushedAt: repo.pushedAt ?? null,
    archived: Boolean(repo.archived),
    id: repo.id ?? null,
    repositoryUrl: repo.repositoryUrl ?? null,
    documentationUrl: repo.documentationUrl ?? null,
    defaultBranch: repo.defaultBranch ?? null
  };
}
async function loadSnapshot() {
  try {
    const response = await fetch('data/repositories.json');
    if (!response.ok) throw new Error('snapshot');
    const data = await response.json();
    const list = Array.isArray(data) ? data : data.repositories;
    if (!Array.isArray(list)) return [];
    return list.filter(repo => repo && typeof repo.name === 'string' && repo.private !== true).map(normalizeSnapshotRepo);
  } catch {
    return [];
  }
}
function loadReadmeCache() {
  readmeCache = fetch('data/readmes.json')
    .then(response => response.ok ? response.json() : {})
    .then(data => data && typeof data === 'object' ? data : {})
    .catch(() => ({}));
}

let repositories = [];
let carouselRepos = [];
let carouselIndex = 0;
let lastRefresh = 0;
let requestPending = false;
let activeDetail;
let openingControl;
let readmeRequest;
let points;
let demoCanvas;
let demoObserver;
function githubUrl(value) {
  return typeof value === 'string' && value.startsWith('https://github.com/') ? value : null;
}
function repoLink(repo) { return githubUrl(repo.repositoryUrl) || 'https://github.com/' + owner + '/' + encodeURIComponent(repo.name); }
function action(label, url) {
  const anchor = make('a','action secondary',label);
  const icon = make('span','external');
  icon.setAttribute('aria-hidden','true');
  anchor.append(icon);
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  return anchor;
}
function compareByPush(a,b) {
  if (a.pushedAt && !b.pushedAt) return -1;
  if (!a.pushedAt && b.pushedAt) return 1;
  return (b.pushedAt || '').localeCompare(a.pushedAt || '') || a.name.localeCompare(b.name);
}
function applyRepoPalette(element, repo) {
  const [base, accent] = palette[repo?.language] || ['#f0f2ec','#4d6355'];
  element.style.setProperty('--tile',base);
  element.style.setProperty('--mark',accent);
}
function drawCatalog() {
  const term = query.value.trim().toLowerCase();
  const shown = repositories.filter(repo => [repo.name,repo.description,repo.language].some(value => value && value.toLowerCase().includes(term)));
  shown.sort(sort.value === 'name'
    ? (a,b) => a.name.localeCompare(b.name)
    : compareByPush);
  byId('count').textContent = term ? shown.length + ' / ' + repositories.length : repositories.length;
  grid.replaceChildren();
  if (!shown.length) grid.append(make('p','empty',repositories.length ? 'No repositories match your search.' : 'No public repositories to show yet.'));
  for (const repo of shown) {
    const tile = make('button','tile');
    tile.type = 'button';
    applyRepoPalette(tile,repo);
    const screenshot = artworkFor(repo.name)?.ui;
    if (screenshot) {
      const image = make('img','tile-screenshot');
      image.src = screenshot;
      image.alt = '';
      image.loading = 'lazy';
      tile.append(image);
    }
    const top = make('span','tile-top');
    const name = make('span','tile-name',repo.name);
    const arrow = make('span','tile-arrow');
    arrow.setAttribute('aria-hidden','true');
    top.append(name,arrow);
    const iconRow = make('span','tile-icon-row');
    const emblem = make('span','repo-icon');
    emblem.setAttribute('aria-hidden','true');
    emblem.append(repoArt(repo,''));
    iconRow.append(emblem);
    if (own(demos,repo.name)) iconRow.append(make('span','preview-badge','Live demo'));
    const description = make('span','tile-desc',repo.description || 'No description provided.');
    const metadata = make('span','tile-bottom');
    metadata.append(make('span','tile-language',repo.language || 'No language listed'));
    if (repo.pushedAt && !Number.isNaN(Date.parse(repo.pushedAt))) {
      const date = make('time','',dateLabel.format(new Date(repo.pushedAt)));
      date.dateTime = repo.pushedAt;
      date.title = exactDate.format(new Date(repo.pushedAt));
      metadata.append(date);
    } else {
      metadata.append(make('span','unknown','No push date'));
    }
    tile.append(top,iconRow,description,metadata);
    tile.addEventListener('click',() => showRepository(repo,tile));
    grid.append(tile);
  }
}
function catalogKey(list) {
  return JSON.stringify(list.map(repo => [repo.name,repo.description,repo.language,repo.pushedAt,repo.archived,repo.repositoryUrl,repo.defaultBranch]));
}
async function syncCatalog() {
  if (requestPending) return;
  requestPending = true;
  refresh.disabled = true;
  byId('catalog-status').textContent = 'Checking GitHub…';
  try {
    const all = [];
    for (let page = 1; page <= 50; page++) {
      const url = api + '/users/' + owner + '/repos?type=owner&sort=full_name&per_page=100&page=' + page;
      const response = await fetch(url,{cache:'no-store',headers:{Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(8000)});
      if (!response.ok) throw new Error('GitHub request failed');
      const batch = await response.json();
      if (!Array.isArray(batch)) throw new Error('Invalid GitHub response');
      all.push(...batch.filter(repo => repo && repo.private === false && (!repo.visibility || repo.visibility === 'public')));
      if (batch.length < 100) break;
    }
    const activeTile = document.activeElement?.closest('.tile');
    const activeName = activeTile?.querySelector('.tile-name').textContent;
    const previousDocs = new Map(repositories.map(repo => [repo.name,repo.documentationUrl]));
    const latest = Array.from(new Map(all.map(repo => [repo.id, {
      name:repo.name,
      description:repo.description ?? null,
      language:repo.language ?? null,
      pushedAt:repo.pushed_at ?? null,
      archived:Boolean(repo.archived),
      id:repo.id,
      repositoryUrl:githubUrl(repo.html_url),
      documentationUrl:previousDocs.get(repo.name) ?? null,
      defaultBranch:repo.default_branch ?? null
    }])).values());
    if (catalogKey(latest) !== catalogKey(repositories)) {
      repositories = latest;
      drawCatalog();
      syncCarousel();
      if (activeName) [...grid.children].find(tile => tile.querySelector('.tile-name')?.textContent === activeName)?.focus();
    }
    lastRefresh = Date.now();
    byId('catalog-status').textContent = 'Synced with GitHub';
  } catch {
    lastRefresh = Date.now();
    byId('catalog-status').textContent = 'GitHub unavailable · showing saved data';
  } finally {
    refresh.disabled = false;
    requestPending = false;
  }
}
function openDetail(key, title, kicker, control) {
  activeDetail = key;
  openingControl = control;
  byId('detail-title').textContent = title;
  byId('detail-kicker').textContent = kicker;
  detailBody.replaceChildren();
  if (!dialog.open) dialog.showModal();
  scheduleSlide();
}

// Builds README DOM from a supported Markdown subset. Text is only ever assigned through
// text nodes; raw HTML is dropped and only http(s) links (resolved against the README) survive.
function renderReadme(target, text, baseUrl) {
  target.replaceChildren();
  if (!text.trim()) {
    target.textContent = 'The README is empty.';
    return;
  }
  let paragraph = [];
  let list;
  let fence;
  let codeLines = [];
  const source = text.replace(/<!--[\s\S]*?-->/g,'').split(/\r?\n/);
  const definition = /^\s{0,3}\[([^\]]+)\]:\s*<?([^\s>]+)>?(?:\s+["'(].*)?$/;
  const references = new Map();
  {
    let open = null;
    for (const rawLine of source) {
      const marker = rawLine.trim().match(/^(\x60{3,}|~{3,})/)?.[1];
      if (open) { if (marker?.[0] === open[0] && marker.length >= open.length && rawLine.trim() === marker) open = null; continue; }
      if (marker) { open = marker; continue; }
      const found = rawLine.match(definition);
      if (found && !references.has(found[1].toLowerCase())) references.set(found[1].toLowerCase(),found[2]);
    }
  }
  function inline(target, value) {
    // Images are shown by their alt text (inline and reference forms), so badges collapse to labels.
    value = value.replace(/!\[([^\]]*)\](?:\([^)\s]*(?:\s+"[^"]*")?\)|\[[^\]]*\])/g,'$1');
    const pattern = /\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\x60([^\x60]+)\x60|\*\*([^*]+)\*\*|\[([^\]]+)\]\[([^\]]*)\]/g;
    let cursor = 0;
    for (const match of value.matchAll(pattern)) {
      target.append(value.slice(cursor,match.index));
      cursor = match.index + match[0].length;
      if (match[3]) { target.append(make('code','',match[3])); continue; }
      if (match[4]) { target.append(make('strong','',match[4])); continue; }
      const label = match[5] !== undefined ? match[5] : match[1];
      const href = match[5] !== undefined ? references.get((match[6] || match[5]).toLowerCase()) : match[2];
      if (!href) { target.append(match[0]); continue; }
      try {
        const resolved = new URL(href,baseUrl);
        if (['https:','http:'].includes(resolved.protocol) && label) {
          const link = make('a','',label);
          link.href = resolved.href;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          target.append(link);
        } else target.append(label);
      } catch { target.append(label); }
    }
    target.append(value.slice(cursor));
  }
  const stripTags = value => value.replace(/<\/?(?:[a-z][a-z0-9]*)(?:\s[^>]*)?\s*\/?>/gi,'');
  function flushParagraph() {
    if (!paragraph.length) return;
    const block = make('p');
    inline(block,paragraph.join(' '));
    target.append(block);
    paragraph = [];
  }
  function flushCode() {
    const block = make('pre');
    block.append(make('code','',codeLines.join('\n')));
    target.append(block);
    codeLines = [];
    fence = null;
  }
  for (const rawLine of source) {
    const line = rawLine.trim();
    const marker = line.match(/^(\x60{3,}|~{3,})/)?.[1];
    if (fence) {
      if (marker?.[0] === fence[0] && marker.length >= fence.length && line === marker) flushCode();
      else codeLines.push(rawLine);
      continue;
    }
    if (marker) {
      flushParagraph();
      list = null;
      fence = marker;
      continue;
    }
    if (definition.test(rawLine)) continue;
    if (/^(?:-\s*){3,}$|^(?:\*\s*){3,}$|^(?:_\s*){3,}$/.test(line)) {
      flushParagraph();
      list = null;
      target.append(make('hr'));
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    const item = line.match(/^([-+*]|\d+\.)\s+(.+)$/);
    if (heading) {
      flushParagraph();
      list = null;
      const block = make('h' + Math.min(6,3+heading[1].length));
      inline(block,stripTags(heading[2]));
      target.append(block);
    } else if (item) {
      flushParagraph();
      const tag = /^\d/.test(item[1]) ? 'ol' : 'ul';
      if (list?.localName !== tag) {
        list = make(tag);
        target.append(list);
      }
      const entry = make('li');
      inline(entry,stripTags(item[2]));
      list.append(entry);
    } else if (line) {
      list = null;
      const cleanLine = stripTags(line);
      if (cleanLine) paragraph.push(cleanLine);
    } else {
      flushParagraph();
      list = null;
    }
  }
  if (fence) flushCode();
  flushParagraph();
}
function demoFrame(name, preview) {
  // Cross-origin demos keep the prototype sandbox. A demo served from this site's own origin is
  // given an opaque origin (no allow-same-origin) so it can never script this page.
  const sameOrigin = new URL(preview).origin === location.origin;
  const frame = make('iframe','demo-frame');
  frame.src = preview;
  frame.title = name + ' project preview';
  frame.loading = 'lazy';
  frame.referrerPolicy = 'no-referrer';
  frame.setAttribute('sandbox',sameOrigin ? 'allow-scripts allow-popups allow-popups-to-escape-sandbox' : 'allow-scripts allow-same-origin');
  return frame;
}
async function showRepository(repo, control) {
  const name = repo.name;
  const url = repoLink(repo);
  const kicker = [owner,repo.language,repo.archived ? 'Archived' : '',repo.pushedAt ? 'Last pushed ' + exactDate.format(new Date(repo.pushedAt)) : ''].filter(Boolean).join('  /  ');
  openDetail(name,name,kicker,control);
  detailBody.append(make('p','',repo.description || 'No description provided.'));
  const links = make('div','actions');
  const documentation = action('Documentation',githubUrl(repo.documentationUrl) || url + '#readme');
  links.append(action('View repository',url),documentation);
  detailBody.append(links);
  if (own(demos,name)) {
    const preview = demos[name];
    links.append(action('Open full demo',preview));
    detailBody.append(make('h3','','Project preview'),demoFrame(name,preview));
  }
  detailBody.append(make('hr','rule'),make('h3','','README'));
  const readme = make('div','readme');
  readme.textContent = 'Loading README…';
  readme.tabIndex = 0;
  detailBody.append(readme);
  const controller = new AbortController();
  readmeRequest?.abort();
  readmeRequest = controller;
  const readmes = await readmeCache;
  if (activeDetail !== name || controller.signal.aborted) return;
  const cached = own(readmes,name) && typeof readmes[name]?.text === 'string' ? readmes[name] : null;
  const cachedUrl = githubUrl(cached?.url);
  if (cachedUrl && cachedUrl.startsWith(url + '/')) documentation.href = cachedUrl;
  if (cached?.text) renderReadme(readme,cached.text,documentation.href);
  try {
    const response = await fetch(api + '/repos/' + owner + '/' + encodeURIComponent(name) + '/readme',{headers:{Accept:'application/vnd.github+json'},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])});
    if (response.status === 404) {
      if (activeDetail === name) readme.textContent = 'No root README found.';
      return;
    }
    if (!response.ok) throw new Error('README request failed');
    const file = await response.json();
    if (activeDetail !== name || controller.signal.aborted) return;
    if (file.html_url?.startsWith(url + '/')) documentation.href = file.html_url;
    if (file.encoding !== 'base64' || typeof file.content !== 'string') throw new Error('README content unavailable');
    const bytes = Uint8Array.from(atob(file.content.replace(/\s/g,'')),character => character.charCodeAt(0));
    renderReadme(readme,new TextDecoder().decode(bytes),documentation.href);
  } catch {
    if (!controller.signal.aborted && activeDetail === name && !cached?.text) {
      readme.textContent = 'README unavailable here. Use Documentation to check on GitHub.';
    }
  }
}
const initialPoints = [[.05,.13],[.18,.39],[.25,.05],[.43,.25],[.57,.06],[.67,.34],[.83,.14],[.97,.33],[.10,.79],[.28,.87],[.40,.61],[.55,.85],[.72,.71],[.89,.92],[.93,.62],[.57,.48]];
const colors = ['#d1e2cf','#e5ead7','#bcd8c7','#b5d0b9','#e9ebdb','#d2e6d5','#c2d7bd','#e3eddd','#b9d1c2','#dfe8d1','#c6ddce','#ebebd2','#afcbbc','#cadbc3','#dce9df','#dce5c5'];
function clipCell(vertices, site, other) {
  const [dx,dy] = [other[0]-site[0],other[1]-site[1]];
  const middle = [(site[0]+other[0])/2,(site[1]+other[1])/2];
  const distance = point => (point[0]-middle[0])*dx + (point[1]-middle[1])*dy;
  return vertices.flatMap((end,index) => {
    const start = vertices[(index+vertices.length-1)%vertices.length];
    const a = distance(start), b = distance(end);
    const result = [];
    if ((a <= 0) !== (b <= 0)) {
      const portion = a/(a-b);
      result.push([start[0]+(end[0]-start[0])*portion,start[1]+(end[1]-start[1])*portion]);
    }
    if (b <= 0) result.push(end);
    return result;
  });
}
function drawVoronoi(canvas, normalized, cellColors = colors, lineColor = '#537663') {
  const {width,height} = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(width*dpr);
  canvas.height = Math.round(height*dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr,dpr);
  const sites = normalized.map(([x,y]) => [x*width,y*height]);
  for (let index=0; index<sites.length; index++) {
    const site = sites[index];
    let cell = [[0,0],[width,0],[width,height],[0,height]];
    for (const other of sites) {
      if (other !== site) cell = clipCell(cell,site,other);
    }
    if (!cell.length) continue;
    ctx.beginPath();
    cell.forEach(([x,y],i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
    ctx.closePath();
    ctx.fillStyle = cellColors[index%cellColors.length];
    ctx.fill();
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  for (const [x,y] of sites) {
    ctx.beginPath();
    ctx.arc(x,y,3.15,0,Math.PI*2);
    ctx.fillStyle = '#244737';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#f3f8e8';
    ctx.stroke();
  }
}
function demoButton(label, handler) {
  const control = make('button','button secondary',label);
  control.type = 'button';
  control.addEventListener('click',handler);
  return control;
}
function showDemo(event) {
  openDetail(Symbol('demo'),'Voronoi diagram','Interactive example',event.currentTarget);
  detailBody.append(make('p','','Each region contains the locations closest to its point. Click the diagram or choose Add point to see the regions recalculate.'));
  points = initialPoints.slice();
  demoCanvas = make('canvas','demo-canvas');
  demoCanvas.setAttribute('role','img');
  demoCanvas.setAttribute('aria-label','Voronoi diagram based on points. Use the buttons below to change it.');
  const controls = make('div','demo-controls');
  const count = make('span');
  count.setAttribute('role','status');
  const update = () => {
    drawVoronoi(demoCanvas,points);
    count.textContent = points.length + ' points' + (points.length >= 64 ? ' · limit reached' : '');
  };
  const add = (x,y) => {
    if (points.length >= 64) return;
    if (points.some(([px,py]) => Math.hypot(px-x,py-y) < .005)) return;
    points.push([x,y]);
    update();
  };
  const random = () => .04 + Math.random()*.92;
  demoCanvas.addEventListener('click',event => {
    const bounds = demoCanvas.getBoundingClientRect();
    add((event.clientX-bounds.left)/bounds.width,(event.clientY-bounds.top)/bounds.height);
  });
  controls.append(demoButton('Add point',() => add(random(),random())),
    demoButton('Shuffle',() => { points = Array.from({length:16},() => [random(),random()]); update(); }),
    demoButton('Reset',() => { points = initialPoints.slice(); update(); }),count);
  detailBody.append(demoCanvas,controls);
  demoObserver?.disconnect();
  demoObserver = new ResizeObserver(update);
  demoObserver.observe(demoCanvas);
  update();
}
dialog.addEventListener('click',event => { if (event.target === dialog) dialog.close(); });
dialog.addEventListener('close',() => {
  activeDetail = null;
  readmeRequest?.abort();
  demoObserver?.disconnect();
  detailBody.replaceChildren();
  if (openingControl?.isConnected) openingControl.focus();
  else query.focus();
  scheduleSlide();
});
byId('open-demo').addEventListener('click',showDemo);
const hero = byId('hero-art');
const carousel = byId('repository-carousel');
const jump = byId('carousel-jump');
const previous = byId('carousel-prev');
const next = byId('carousel-next');
const featureOpen = byId('feature-open');
const featureIcon = byId('feature-icon');
const slide = byId('carousel-slide');
const rotation = byId('carousel-toggle');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const slideInterval = 5000;
let autoplay = true;
let slideTimer;
let slideAnimations = [];
let swipeStart;
function paintCarousel() {
  const repo = carouselRepos[carouselIndex];
  hero.replaceChildren();
  featureIcon.replaceChildren();
  applyRepoPalette(slide,repo);
  if (repo) featureIcon.append(repoArt(repo,''));
  const preview = repo ? artworkFor(repo.name)?.ui : null;
  hero.parentElement.classList.toggle('has-ui',Boolean(preview));
  if (!preview) return;
  const product = make('div','product-preview');
  const image = make('img');
  image.src = preview;
  image.alt = '';
  product.append(image);
  hero.append(product);
}
function showSlide(index, announce = true) {
  const total = carouselRepos.length;
  carouselIndex = total ? (index+total)%total : 0;
  const repo = carouselRepos[carouselIndex];
  const name = repo?.name || 'No repositories available';
  byId('feature-title').textContent = name;
  byId('feature-language').textContent = repo?.language || 'Public repositories';
  byId('feature-description').textContent = repo?.description || (repo ? 'No description provided.' : 'Check GitHub again to load public projects.');
  byId('feature-meta').textContent = repo?.pushedAt ? 'Last pushed ' + dateLabel.format(new Date(repo.pushedAt)) : '';
  byId('carousel-position').textContent = (total ? carouselIndex+1 : 0) + ' / ' + total;
  featureOpen.disabled = !repo;
  previous.disabled = next.disabled = rotation.disabled = total < 2;
  jump.disabled = !total;
  jump.value = repo?.name || '';
  if (announce) byId('carousel-announcement').textContent = name + ', ' + (carouselIndex+1) + ' of ' + total;
  paintCarousel();
}
function syncCarousel() {
  const selected = carouselRepos[carouselIndex]?.name;
  carouselRepos = repositories.slice().sort(compareByPush);
  jump.replaceChildren(...carouselRepos.map(repo => {
    const option = make('option','',repo.name);
    option.value = repo.name;
    return option;
  }));
  const index = carouselRepos.findIndex(repo => repo.name === selected);
  showSlide(Math.max(0,index),false);
  scheduleSlide();
}
function moveSlide(index, announce = true) {
  const direction = Math.sign(index-carouselIndex);
  if (!direction) return;
  for (const animation of slideAnimations) animation.cancel();
  const animate = !reduceMotion.matches;
  let outgoing;
  if (animate) {
    outgoing = slide.cloneNode(true);
    outgoing.removeAttribute('id');
    outgoing.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'));
    outgoing.classList.add('slide-outgoing');
    outgoing.setAttribute('aria-hidden','true');
    outgoing.inert = true;
    slide.before(outgoing);
  }
  showSlide(index,announce);
  if (outgoing) {
    const timing = {duration:680,easing:'cubic-bezier(.22,.68,.26,1)'};
    const enter = slide.animate([
      {transform:'translateX(' + direction*100 + '%)'},{transform:'translateX(0)'}
    ],timing);
    const exit = outgoing.animate([
      {transform:'translateX(0)'},{transform:'translateX(' + -direction*100 + '%)'}
    ],timing);
    slideAnimations = [enter,exit];
    exit.finished.catch(() => {}).finally(() => outgoing.remove());
  }
  scheduleSlide();
}
function scheduleSlide() {
  window.clearTimeout(slideTimer);
  if (!autoplay || swipeStart || document.hidden || dialog.open || carouselRepos.length < 2) return;
  slideTimer = window.setTimeout(() => moveSlide(carouselIndex+1,false),slideInterval);
}
previous.addEventListener('click',() => moveSlide(carouselIndex-1));
next.addEventListener('click',() => moveSlide(carouselIndex+1));
jump.addEventListener('change',() => moveSlide(jump.selectedIndex));
rotation.addEventListener('click',() => {
  autoplay = !autoplay;
  rotation.textContent = autoplay ? 'Pause' : 'Play';
  rotation.setAttribute('aria-label',autoplay ? 'Pause carousel' : 'Play carousel');
  scheduleSlide();
});
featureOpen.addEventListener('click',() => { if (carouselRepos[carouselIndex]) showRepository(carouselRepos[carouselIndex],featureOpen); });
carousel.addEventListener('keydown',event => {
  if (event.target === jump || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || carouselRepos.length < 2) return;
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  moveSlide(carouselIndex+(event.key === 'ArrowLeft' ? -1 : 1));
});
const viewport = slide.parentElement;
viewport.addEventListener('touchstart',event => {
  if (event.touches.length !== 1 || carouselRepos.length < 2) {
    swipeStart = null;
  } else {
    const touch = event.touches[0];
    swipeStart = {identifier:touch.identifier,x:touch.clientX,y:touch.clientY};
  }
  scheduleSlide();
},{passive:true});
viewport.addEventListener('touchend',event => {
  if (!swipeStart) return;
  const touch = [...event.changedTouches].find(point => point.identifier === swipeStart.identifier);
  if (!touch) return;
  const horizontal = touch.clientX-swipeStart.x;
  const vertical = touch.clientY-swipeStart.y;
  swipeStart = null;
  if (Math.abs(horizontal) >= 45 && Math.abs(horizontal) > Math.abs(vertical)*1.35) {
    if (event.cancelable) event.preventDefault();
    moveSlide(carouselIndex+(horizontal < 0 ? 1 : -1));
  } else {
    scheduleSlide();
  }
},{passive:false});
viewport.addEventListener('touchcancel',() => {
  swipeStart = null;
  scheduleSlide();
},{passive:true});
query.addEventListener('input',drawCatalog);
sort.addEventListener('change',drawCatalog);
refresh.addEventListener('click',syncCatalog);
document.addEventListener('visibilitychange',() => {
  scheduleSlide();
  if (!document.hidden && Date.now()-lastRefresh > 300000) syncCatalog();
});

async function start() {
  const [snapshot] = await Promise.all([loadSnapshot(), loadManifest()]);
  repositories = snapshot;
  syncCarousel();
  drawCatalog();
  loadReadmeCache();
  syncCatalog();
}
start();
})();
