// Repository Index — static GitHub Pages implementation of the approved handoff prototype.
// Data: data/repositories.json (build snapshot), assets/manifest.json (icons, artwork),
// data/runtimes.json (optional, browser-runnable demos). On every load the public repository
// list is revalidated live against the GitHub API (ETag; 304s are free) and replaces the
// snapshot. Tiles and the carousel open the dedicated, shareable page repo.html?name=<repo>.
import { owner, byId, make, own, repoPageUrl, applyRepoPalette, dateLabel, exactDate, toDate, loadManifest, artworkFor, repoArt,
  gh, readStore, writeStore, describeError, describeSource, icon, breakable, integer } from './core.js';
import { isPublicRepo, pickListRepo } from './github-data.js';

const grid = byId('grid');
const query = byId('search');
const sort = byId('sort');
const refresh = byId('refresh');
const dialog = byId('detail');
const detailBody = byId('detail-body');
const statusLine = byId('catalog-status');
let assets = { artwork:{}, icons:{}, demos:{}, fallbackIcon:'assets/icons/repo.svg', iconPaths:new Map() };
let runtimes = {};
let repositories = [];
let carouselRepos = [];
let carouselIndex = 0;
let lastRefresh = 0;
let requestPending = false;
let openingControl;
let points;
let demoCanvas;
let demoObserver;
let shown = { source:'snapshot', at:null, error:null };

function normalizeSnapshotRepo(repo) {
  return {
    id: repo.id ?? null,
    name: String(repo.name),
    description: repo.description ?? null,
    language: repo.language ?? null,
    pushedAt: repo.pushedAt ?? null,
    archived: Boolean(repo.archived),
    fork: Boolean(repo.fork),
    repositoryUrl: repo.repositoryUrl ?? null,
    documentationUrl: repo.documentationUrl ?? null,
    homepage: repo.homepage ?? null,
    defaultBranch: repo.defaultBranch ?? null,
    topics: Array.isArray(repo.topics) ? repo.topics : []
  };
}
async function loadSnapshot() {
  try {
    const response = await fetch('data/repositories.json');
    if (!response.ok) throw new Error('snapshot');
    const data = await response.json();
    const list = Array.isArray(data) ? data : data.repositories;
    if (!Array.isArray(list)) return { repositories:[], generatedAt:null };
    return {
      repositories: list.filter(repo => repo && typeof repo.name === 'string' && repo.private !== true && repo.visibility !== 'private').map(normalizeSnapshotRepo),
      generatedAt: data.generatedAt ?? null
    };
  } catch {
    return { repositories:[], generatedAt:null };
  }
}
async function loadRuntimes() {
  try {
    const response = await fetch('data/runtimes.json',{cache:'no-cache'});
    if (!response.ok) return {};
    const data = await response.json();
    return data && typeof data.repositories === 'object' && data.repositories ? data.repositories : {};
  } catch { return {}; }
}
function runBadge(name) {
  const entry = own(runtimes,name) ? runtimes[name] : null;
  if (entry && ['wasm-console','web-demo','pyodide'].includes(entry.kind)) return 'Runs in browser';
  if (entry?.kind === 'notebook') return 'Notebooks';
  if (own(assets.demos,name)) return 'Live demo';
  return '';
}
function compareByPush(a,b) {
  const left = toDate(a.pushedAt), right = toDate(b.pushedAt);
  if (left && !right) return -1;
  if (!left && right) return 1;
  return ((right?.getTime() || 0) - (left?.getTime() || 0)) || a.name.localeCompare(b.name);
}

// Search, sort and scroll survive a round trip to a repository page.
const stateKey = 'index-state';
function rememberIndexState(name) {
  writeStore(stateKey,{query:query.value,sort:sort.value,scrollY:Math.round(window.scrollY),name:name || null,at:Date.now()},sessionStorage);
}
function restoreIndexState() {
  const navigation = performance.getEntriesByType?.('navigation')?.[0];
  const returning = navigation?.type === 'back_forward' || readStore('returning',sessionStorage);
  writeStore('returning',false,sessionStorage);
  const state = readStore(stateKey,sessionStorage);
  if (!returning || !state || Date.now() - state.at > 6 * 3600 * 1000) return null;
  if (typeof state.query === 'string') query.value = state.query;
  if (state.sort === 'name' || state.sort === 'recent') sort.value = state.sort;
  return state;
}
// Search and sort are also reflected in the URL (?q=…&sort=name) so a filtered view can be shared.
function readUrlState() {
  const params = new URLSearchParams(location.search);
  if (params.has('q')) query.value = params.get('q').slice(0, 100);
  const order = params.get('sort');
  if (order === 'name' || order === 'recent') sort.value = order;
}
function writeUrlState() {
  const params = new URLSearchParams(location.search);
  const term = query.value.trim();
  if (term) params.set('q', term); else params.delete('q');
  if (sort.value === 'name') params.set('sort', 'name'); else params.delete('sort');
  const search = params.toString();
  const url = location.pathname + (search ? '?' + search : '') + location.hash;
  if (url !== location.pathname + location.search + location.hash) history.replaceState(history.state, '', url);
}
function screenshotImage(art, className) {
  const image = make('img', className);
  image.src = art.ui;
  image.alt = '';
  if (art.width && art.height) { image.width = art.width; image.height = art.height; }
  image.decoding = 'async';
  return image;
}
function applyReturnFocus(state) {
  if (!state) return;
  const tile = state.name ? grid.querySelector('[data-repo="' + CSS.escape(state.name) + '"]') : null;
  if (Number.isFinite(state.scrollY)) window.scrollTo({top:state.scrollY,behavior:'instant'});
  tile?.focus({preventScroll:true});
}

function drawCatalog() {
  const term = query.value.trim().toLowerCase();
  const visible = repositories.filter(repo => [repo.name,repo.description,repo.language,...(repo.topics || [])].some(value => value && value.toLowerCase().includes(term)));
  visible.sort(sort.value === 'name' ? (a,b) => a.name.localeCompare(b.name) : compareByPush);
  byId('count').textContent = term ? integer.format(visible.length) + ' of ' + integer.format(repositories.length) : integer.format(repositories.length);
  const focusedName = document.activeElement?.closest?.('.tile')?.dataset.repo;
  grid.replaceChildren();
  if (!visible.length) grid.append(emptyState(query.value.trim()));
  for (const repo of visible) {
    const tile = make('a','tile');
    tile.href = repoPageUrl(repo.name);
    tile.dataset.repo = repo.name;
    applyRepoPalette(tile,repo.language);
    const screenshot = artworkFor(assets,repo.name);
    if (screenshot) {
      const image = screenshotImage(screenshot,'tile-screenshot');
      image.loading = 'lazy';
      tile.append(image);
    }
    const top = make('span','tile-top');
    const name = make('span','tile-name');
    name.translate = false;
    name.append(breakable(repo.name));
    top.append(name,icon('arrow-right','tile-arrow'));
    const iconRow = make('span','tile-icon-row');
    const emblem = make('span','repo-icon');
    emblem.setAttribute('aria-hidden','true');
    emblem.append(repoArt(assets,repo.name,'',true));
    iconRow.append(emblem);
    const badge = runBadge(repo.name);
    if (badge) iconRow.append(make('span','preview-badge',badge));
    if (repo.archived) iconRow.append(make('span','preview-badge muted','Archived'));
    const description = make('span','tile-desc',repo.description || 'No description');
    const metadata = make('span','tile-bottom');
    metadata.append(make('span','tile-language',repo.language || 'No language listed'));
    const pushed = toDate(repo.pushedAt);
    if (pushed) {
      const date = make('time','',dateLabel.format(pushed));
      date.dateTime = repo.pushedAt;
      date.title = exactDate.format(pushed);
      metadata.append(date);
    } else {
      metadata.append(make('span','unknown','No push date'));
    }
    tile.append(top,iconRow,description,metadata);
    tile.addEventListener('click',() => rememberIndexState(repo.name));
    grid.append(tile);
  }
  if (focusedName) grid.querySelector('[data-repo="' + CSS.escape(focusedName) + '"]')?.focus({preventScroll:true});
}
function emptyState(term) {
  const box = make('div','empty');
  if (!repositories.length) {
    box.append(make('p','empty-title','No public repositories to show yet'), make('p','','Refresh to check GitHub again.'));
    return box;
  }
  const title = make('p','empty-title','No repositories match “' + term + '”');
  const clear = make('button','button secondary','Clear search');
  clear.type = 'button';
  clear.addEventListener('click',() => { query.value = ''; drawCatalog(); writeUrlState(); query.focus(); });
  box.append(title, make('p','','Search covers names, descriptions, languages and topics.'), clear);
  return box;
}
function catalogKey(list) {
  return JSON.stringify(list.map(repo => [repo.name,repo.description,repo.language,repo.pushedAt,repo.archived,repo.repositoryUrl,repo.defaultBranch,repo.topics]));
}
function paintStatus() {
  const parts = [describeSource(shown.source,shown.at)];
  if (shown.error) parts.push(describeError(shown.error));
  statusLine.textContent = parts.join(' · ');
  statusLine.title = shown.at ? exactDate.format(new Date(shown.at)) : '';
  statusLine.dataset.source = shown.source;
  statusLine.classList.toggle('is-warning',Boolean(shown.error));
}
function replaceCatalog(list) {
  if (catalogKey(list) === catalogKey(repositories)) {
    repositories = list;
    return;
  }
  repositories = list;
  drawCatalog();
  syncCarousel();
}
async function syncCatalog() {
  if (requestPending) return;
  requestPending = true;
  refresh.disabled = true;
  refresh.setAttribute('aria-busy','true');
  statusLine.textContent = 'Checking GitHub…';
  try {
    const all = [];
    let source = 'live', fetchedAt = Date.now(), error = null;
    for (let page = 1; page <= 50; page++) {
      const result = await gh('/users/' + owner + '/repos?type=owner&sort=full_name&per_page=100&page=' + page,{
        pick: batch => {
          if (!Array.isArray(batch)) throw new Error('Invalid GitHub response');
          return { count: batch.length, items: batch.filter(isPublicRepo).map(pickListRepo) };
        }
      });
      if (result.source !== 'live') { source = 'cached'; error = result.error; }
      fetchedAt = Math.min(fetchedAt,result.fetchedAt || fetchedAt);
      all.push(...result.data.items);
      if (result.data.count < 100) break;
    }
    if (source !== 'live') throw error || new Error('GitHub request failed');
    const previousDocs = new Map(repositories.map(repo => [repo.name,repo.documentationUrl]));
    const latest = Array.from(new Map(all.filter(repo => isPublicRepo({...repo,private:false})).map(repo => [repo.id ?? repo.name,{...repo,documentationUrl:previousDocs.get(repo.name) ?? null}])).values());
    writeStore('catalog',{repositories:latest,fetchedAt:Date.now()});
    replaceCatalog(latest);
    shown = { source:'live', at:Date.now(), error:null };
  } catch (error) {
    // Keep what is on screen (cached list or bundled snapshot) and say why.
    shown = { ...shown, error };
  } finally {
    lastRefresh = Date.now();
    paintStatus();
    refresh.disabled = false;
    refresh.removeAttribute('aria-busy');
    requestPending = false;
  }
}
function openDetail(title, kicker, control) {
  openingControl = control;
  byId('detail-title').textContent = title;
  byId('detail-kicker').textContent = kicker;
  detailBody.replaceChildren();
  if (!dialog.open) dialog.showModal();
  scheduleSlide();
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
  openDetail('Voronoi diagram','Interactive example',event.currentTarget);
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
  applyRepoPalette(slide,repo?.language);
  if (repo) featureIcon.append(repoArt(assets,repo.name));
  const preview = repo ? artworkFor(assets,repo.name) : null;
  hero.parentElement.classList.toggle('has-ui',Boolean(preview));
  if (!preview) return;
  const product = make('div','product-preview');
  const image = screenshotImage(preview);
  if (firstPaint) image.fetchPriority = 'high';
  firstPaint = false;
  product.append(image);
  hero.append(product);
}
// Largest font size (from the CSS base down to 18px) at which the whole name fits the fixed
// two-line title box without overflowing sideways; only as a last resort may a word break.
const featureTitle = byId('feature-title');
function fitTitle() {
  featureTitle.style.removeProperty('font-size');
  featureTitle.classList.remove('is-squeezed');
  const overflows = () => featureTitle.scrollHeight > featureTitle.clientHeight + 1 || featureTitle.scrollWidth > featureTitle.clientWidth + 1;
  let size = parseFloat(getComputedStyle(featureTitle).fontSize);
  while (size > 18 && overflows()) {
    size -= 2;
    featureTitle.style.fontSize = size + 'px';
  }
  if (overflows()) featureTitle.classList.add('is-squeezed');
}
let fitFrame;
window.addEventListener('resize',() => { cancelAnimationFrame(fitFrame); fitFrame = requestAnimationFrame(fitTitle); });
let firstPaint = true;
function showSlide(index, announce = true) {
  const total = carouselRepos.length;
  carouselIndex = total ? (index+total)%total : 0;
  const repo = carouselRepos[carouselIndex];
  const name = repo?.name || 'No repositories available';
  featureTitle.replaceChildren(breakable(name));
  byId('feature-language').textContent = repo?.language || 'Public repositories';
  byId('feature-description').textContent = repo?.description || (repo ? 'No description' : 'Refresh to load public projects from GitHub.');
  byId('feature-meta').textContent = toDate(repo?.pushedAt) ? 'Last pushed ' + dateLabel.format(toDate(repo.pushedAt)) : '';
  byId('carousel-position').textContent = integer.format(total ? carouselIndex+1 : 0) + ' / ' + integer.format(total);
  if (repo) {
    featureOpen.href = repoPageUrl(repo.name);
    featureOpen.removeAttribute('aria-disabled');
    featureOpen.setAttribute('aria-label','View project ' + repo.name);
  } else {
    featureOpen.removeAttribute('href');
    featureOpen.setAttribute('aria-disabled','true');
  }
  previous.disabled = next.disabled = rotation.disabled = total < 2;
  jump.disabled = !total;
  jump.value = repo?.name || '';
  if (announce) byId('carousel-announcement').textContent = name + ', ' + integer.format(carouselIndex+1) + ' of ' + integer.format(total);
  paintCarousel();
  fitTitle();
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
  rotation.dataset.playing = String(autoplay);
  rotation.setAttribute('aria-label',autoplay ? 'Pause carousel' : 'Play carousel');
  rotation.title = autoplay ? 'Pause' : 'Play';
  scheduleSlide();
});
featureOpen.addEventListener('click',() => { if (carouselRepos[carouselIndex]) rememberIndexState(carouselRepos[carouselIndex].name); });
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

query.addEventListener('input',() => { drawCatalog(); writeUrlState(); });
sort.addEventListener('change',() => { drawCatalog(); writeUrlState(); });
refresh.addEventListener('click',syncCatalog);
document.addEventListener('visibilitychange',() => {
  scheduleSlide();
  if (!document.hidden && Date.now()-lastRefresh > 60000) syncCatalog();
});
window.addEventListener('pagehide',() => rememberIndexState(document.activeElement?.closest?.('.tile')?.dataset.repo));
window.addEventListener('pageshow',event => {
  if (event.persisted && Date.now()-lastRefresh > 60000) syncCatalog();
});
window.setInterval(() => { if (!requestPending && !document.hidden) paintStatus(); },30000);

async function start() {
  const restored = restoreIndexState();
  readUrlState();
  writeUrlState();
  const [snapshot, loadedAssets, loadedRuntimes] = await Promise.all([loadSnapshot(), loadManifest(), loadRuntimes()]);
  assets = loadedAssets;
  runtimes = loadedRuntimes;
  const snapshotAt = toDate(snapshot.generatedAt)?.getTime() || 0;
  const cached = readStore('catalog');
  if (cached && Array.isArray(cached.repositories) && cached.fetchedAt > snapshotAt) {
    const docs = new Map(snapshot.repositories.map(repo => [repo.name,repo.documentationUrl]));
    repositories = cached.repositories.filter(repo => repo && typeof repo.name === 'string').map(repo => ({...normalizeSnapshotRepo(repo),documentationUrl:docs.get(repo.name) ?? null}));
    shown = { source:'cached', at:cached.fetchedAt, error:null };
  } else {
    repositories = snapshot.repositories;
    shown = { source:'snapshot', at:snapshotAt || null, error:null };
  }
  syncCarousel();
  drawCatalog();
  paintStatus();
  applyReturnFocus(restored);
  syncCatalog();
}
start();
