// Repository Index — static GitHub Pages implementation of the approved handoff prototype.
// Data: data/repositories.json (build snapshot), assets/manifest.json (icons, artwork),
// data/runtimes.json (optional, browser-runnable demos). On every load the public repository
// list is revalidated live against the GitHub API (ETag; 304s are free) and replaces the
// snapshot. Repositories come from every account in OWNERS (github-data.js): antomys's own
// and the public repositories of the User-Avatar-BackEnd organization. Tiles and the carousel
// open the dedicated, shareable page repo.html?repo=<owner>/<name>.
import { byId, make, own, repoPageUrl, dateLabel, exactDate, toDate, loadManifest, artworkFor, repoArt,
  gh, readStore, writeStore, describeError, describeSource, icon, repoTitle, repoKey, integer } from './core.js';
import { OWNER, OWNERS, knownOwner, listPath, isOwnedPublicRepo, isPublicRepo, pickListRepo } from './github-data.js';

const grid = byId('grid');
const query = byId('search');
const sort = byId('sort');
const refresh = byId('refresh');
const statusLine = byId('catalog-status');
let assets = { artwork:{}, icons:{}, demos:{}, fallbackIcon:'assets/icons/repo.svg', iconPaths:new Map() };
let runtimes = {};
let repositories = [];
let carouselRepos = [];
let carouselIndex = 0;
let lastRefresh = 0;
let requestPending = false;
let shown = { source:'snapshot', at:null, error:null };

const keyOf = repo => repoKey(repo.owner, repo.name);
function normalizeSnapshotRepo(repo) {
  return {
    id: repo.id ?? null,
    owner: knownOwner(repo.owner) || OWNER,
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
      repositories: list.filter(repo => repo && typeof repo.name === 'string' && repo.private !== true && repo.visibility !== 'private' && knownOwner(repo.owner ?? OWNER)).map(normalizeSnapshotRepo),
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
function compareByName(a,b) { return a.name.localeCompare(b.name) || a.owner.localeCompare(b.owner); }
function compareByPush(a,b) {
  const left = toDate(a.pushedAt), right = toDate(b.pushedAt);
  if (left && !right) return -1;
  if (!left && right) return 1;
  return ((right?.getTime() || 0) - (left?.getTime() || 0)) || compareByName(a,b);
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
  const visible = repositories.filter(repo => [repo.name,repo.owner,repo.description,repo.language,...(repo.topics || [])].some(value => value && value.toLowerCase().includes(term)));
  visible.sort(sort.value === 'name' ? compareByName : compareByPush);
  byId('count').textContent = term ? integer.format(visible.length) + ' of ' + integer.format(repositories.length) : integer.format(repositories.length);
  const focusedName = document.activeElement?.closest?.('.tile')?.dataset.repo;
  grid.replaceChildren();
  if (!visible.length) grid.append(emptyState(query.value.trim()));
  for (const repo of visible) {
    const tile = make('a','tile');
    const key = keyOf(repo);
    tile.href = repoPageUrl(repo.name,repo.owner);
    tile.dataset.repo = key;
    const screenshot = artworkFor(assets,key);
    if (screenshot) {
      const image = screenshotImage(screenshot,'tile-screenshot');
      image.loading = 'lazy';
      tile.append(image);
    }
    const top = make('span','tile-top');
    const name = make('span','tile-name');
    name.translate = false;
    name.append(repoTitle(repo.name,repo.owner));
    top.append(name,icon('arrow-right','tile-arrow'));
    const iconRow = make('span','tile-icon-row');
    const emblem = make('span','repo-icon');
    emblem.setAttribute('aria-hidden','true');
    emblem.append(repoArt(assets,key,'',true));
    iconRow.append(emblem);
    const badge = runBadge(key);
    if (badge) iconRow.append(make('span',badge === 'Notebooks' ? 'preview-badge' : 'preview-badge runs',badge));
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
    tile.addEventListener('click',() => rememberIndexState(key));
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
  return JSON.stringify(list.map(repo => [repo.owner,repo.name,repo.description,repo.language,repo.pushedAt,repo.archived,repo.repositoryUrl,repo.defaultBranch,repo.topics]));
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
    for (const account of OWNERS) {
      for (let page = 1; page <= 50; page++) {
        const result = await gh(listPath(account,page),{
          pick: batch => {
            if (!Array.isArray(batch)) throw new Error('Invalid GitHub response');
            // Public repositories owned by this account only; never private or internal ones.
            return { count: batch.length, items: batch.filter(repo => isOwnedPublicRepo(repo,account.login)).map(pickListRepo) };
          }
        });
        if (result.source !== 'live') { source = 'cached'; error = result.error; }
        fetchedAt = Math.min(fetchedAt,result.fetchedAt || fetchedAt);
        all.push(...result.data.items);
        if (result.data.count < 100) break;
      }
    }
    if (source !== 'live') throw error || new Error('GitHub request failed');
    const previousDocs = new Map(repositories.map(repo => [keyOf(repo),repo.documentationUrl]));
    const latest = Array.from(new Map(all.filter(repo => isPublicRepo({...repo,private:false}) && knownOwner(repo.owner)).map(repo => [repo.id ?? keyOf(repo),{...repo,documentationUrl:previousDocs.get(keyOf(repo)) ?? null}])).values());
    writeStore('catalog-v2',{repositories:latest,fetchedAt:Date.now()});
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
  if (repo) featureIcon.append(repoArt(assets,keyOf(repo)));
  const preview = repo ? artworkFor(assets,keyOf(repo)) : null;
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
  featureTitle.replaceChildren(repo ? repoTitle(repo.name,repo.owner) : name);
  byId('feature-language').textContent = repo?.language || 'Public repositories';
  const runnable = repo ? runBadge(keyOf(repo)) : '';
  const runTag = byId('feature-run');
  runTag.textContent = runnable && runnable !== 'Notebooks' ? runnable : '';
  runTag.hidden = !runTag.textContent;
  byId('feature-description').textContent = repo?.description || (repo ? 'No description' : 'Refresh to load public projects from GitHub.');
  byId('feature-meta').textContent = toDate(repo?.pushedAt) ? 'Last pushed ' + dateLabel.format(toDate(repo.pushedAt)) : '';
  byId('carousel-position').textContent = integer.format(total ? carouselIndex+1 : 0) + ' / ' + integer.format(total);
  if (repo) {
    featureOpen.href = repoPageUrl(repo.name,repo.owner);
    featureOpen.removeAttribute('aria-disabled');
    featureOpen.setAttribute('aria-label','View project ' + repo.name);
  } else {
    featureOpen.removeAttribute('href');
    featureOpen.setAttribute('aria-disabled','true');
  }
  previous.disabled = next.disabled = rotation.disabled = total < 2;
  jump.disabled = !total;
  jump.value = repo ? keyOf(repo) : '';
  if (announce) byId('carousel-announcement').textContent = name + ', ' + integer.format(carouselIndex+1) + ' of ' + integer.format(total);
  paintCarousel();
  fitTitle();
}
function syncCarousel() {
  const selected = carouselRepos[carouselIndex] ? keyOf(carouselRepos[carouselIndex]) : null;
  carouselRepos = repositories.slice().sort(compareByPush);
  jump.replaceChildren(...carouselRepos.map(repo => {
    const option = make('option','',keyOf(repo));
    option.value = keyOf(repo);
    return option;
  }));
  const index = carouselRepos.findIndex(repo => keyOf(repo) === selected);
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
  if (!autoplay || swipeStart || document.hidden || carouselRepos.length < 2) return;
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
featureOpen.addEventListener('click',() => { if (carouselRepos[carouselIndex]) rememberIndexState(keyOf(carouselRepos[carouselIndex])); });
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
  const cached = readStore('catalog-v2');
  if (cached && Array.isArray(cached.repositories) && cached.fetchedAt > snapshotAt) {
    const docs = new Map(snapshot.repositories.map(repo => [keyOf(repo),repo.documentationUrl]));
    repositories = cached.repositories.filter(repo => repo && typeof repo.name === 'string' && knownOwner(repo.owner)).map(normalizeSnapshotRepo).map(repo => ({...repo,documentationUrl:docs.get(keyOf(repo)) ?? null}));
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
