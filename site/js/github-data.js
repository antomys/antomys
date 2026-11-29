// Allow-listed GitHub data normalisers shared by the browser pages and the build snapshot
// (scripts/update-repository-data.mjs). Pure functions only: no DOM, no network.
// Only public fields are kept; emails, tokens, permissions and private metadata never pass.
export const OWNER = 'antomys';
// Every account whose public repositories are listed: the owner's own repositories plus the
// public repositories of organizations they work in. Private repositories are never listed.
export const OWNERS = [
  { login: 'antomys', type: 'user' },
  { login: 'User-Avatar-BackEnd', type: 'org' }
];
export const ownerPattern = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
// Canonical login from OWNERS (case-insensitive), or null for any other account.
export function knownOwner(login) {
  const lower = String(login || '').toLowerCase();
  return OWNERS.find(entry => entry.login.toLowerCase() === lower)?.login || null;
}
export function listPath(entry, page) {
  const login = encodeURIComponent(entry.login);
  return entry.type === 'org'
    ? '/orgs/' + login + '/repos?type=public&sort=full_name&per_page=100&page=' + page
    : '/users/' + login + '/repos?type=owner&sort=full_name&per_page=100&page=' + page;
}
// Identity used by the pages (tiles, carousel, manifest, runtimes): the bare name for the
// primary owner, "owner/name" for everyone else.
export function repoKey(owner, name) {
  const login = knownOwner(owner) || owner || OWNER;
  return login.toLowerCase() === OWNER.toLowerCase() ? String(name) : login + '/' + name;
}

const str = value => typeof value === 'string' ? value : null;
const num = value => Number.isFinite(value) ? value : null;
export function httpsUrl(value, prefixes) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return null;
    if (prefixes && !prefixes.some(prefix => url.href.startsWith(prefix))) return null;
    return url.href;
  } catch { return null; }
}
export const githubUrl = value => httpsUrl(value, ['https://github.com/']);
export function repoUrl(name, owner = OWNER) { return 'https://github.com/' + encodeURIComponent(owner) + '/' + encodeURIComponent(name); }
export function isPublicRepo(repo) {
  return Boolean(repo) && typeof repo.name === 'string' && repo.private === false && (!repo.visibility || repo.visibility === 'public');
}
// Public and owned by one of OWNERS (and by `owner`, when given).
export function isOwnedPublicRepo(repo, owner) {
  const login = knownOwner(repo?.owner?.login);
  return isPublicRepo(repo) && Boolean(login) && (!owner || login.toLowerCase() === String(owner).toLowerCase());
}

// Fields used by the index tiles and carousel.
export function pickListRepo(repo) {
  const owner = knownOwner(repo.owner?.login) || OWNER;
  return {
    id: num(repo.id),
    owner,
    name: String(repo.name),
    description: str(repo.description),
    language: str(repo.language),
    pushedAt: str(repo.pushed_at),
    updatedAt: str(repo.updated_at),
    archived: Boolean(repo.archived),
    fork: Boolean(repo.fork),
    repositoryUrl: githubUrl(repo.html_url) || repoUrl(repo.name, owner),
    homepage: httpsUrl(repo.homepage),
    defaultBranch: str(repo.default_branch),
    topics: Array.isArray(repo.topics) ? repo.topics.filter(topic => typeof topic === 'string').slice(0, 20) : [],
    stars: num(repo.stargazers_count),
    forks: num(repo.forks_count)
  };
}

// Full metadata for the detail page (GET /repos/{owner}/{repo}).
export function pickRepo(repo) {
  const parent = repo.parent && isPublicRepo(repo.parent) ? {
    fullName: String(repo.parent.full_name || repo.parent.name),
    url: githubUrl(repo.parent.html_url)
  } : null;
  const license = repo.license && typeof repo.license === 'object' ? {
    spdx: str(repo.license.spdx_id),
    name: str(repo.license.name)
  } : null;
  return {
    ...pickListRepo(repo),
    createdAt: str(repo.created_at),
    watchers: num(repo.subscribers_count),
    openIssues: num(repo.open_issues_count),
    size: num(repo.size),
    license,
    parent,
    hasIssues: repo.has_issues !== false
  };
}

export function pickLanguages(languages) {
  if (!languages || typeof languages !== 'object' || Array.isArray(languages)) return [];
  return Object.entries(languages)
    .filter(([name, bytes]) => typeof name === 'string' && Number.isFinite(bytes) && bytes > 0)
    .map(([name, bytes]) => ({ name, bytes }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 30);
}

export function pickCommits(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 10).map(item => {
    const message = str(item?.commit?.message) || '';
    const author = item?.author && typeof item.author === 'object' ? item.author : null;
    return {
      sha: str(item?.sha),
      message: message.split(/\r?\n/)[0].slice(0, 300),
      authorName: str(item?.commit?.author?.name),
      authorLogin: str(author?.login),
      authorUrl: githubUrl(author?.html_url),
      date: str(item?.commit?.author?.date) || str(item?.commit?.committer?.date),
      url: githubUrl(item?.html_url)
    };
  }).filter(commit => commit.sha);
}

export function pickRelease(list) {
  const release = Array.isArray(list) ? list.find(item => item && item.draft !== true) : null;
  if (!release) return null;
  return {
    name: str(release.name),
    tag: str(release.tag_name),
    url: githubUrl(release.html_url),
    publishedAt: str(release.published_at) || str(release.created_at),
    prerelease: Boolean(release.prerelease)
  };
}

export function pickTags(list, name, owner = OWNER) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 5).filter(tag => typeof tag?.name === 'string').map(tag => ({
    name: tag.name,
    url: repoUrl(name, owner) + '/tree/' + encodeURIComponent(tag.name)
  }));
}

export function pickTree(list) {
  if (!Array.isArray(list)) return [];
  const order = { dir: 0, submodule: 1, symlink: 2, file: 3 };
  return list.filter(item => typeof item?.name === 'string').slice(0, 300).map(item => ({
    name: item.name,
    path: str(item.path) || item.name,
    type: ['dir', 'file', 'symlink', 'submodule'].includes(item.type) ? item.type : 'file',
    size: item.type === 'file' ? num(item.size) : null,
    url: githubUrl(item.html_url)
  })).sort((a, b) => (order[a.type] - order[b.type]) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

export function decodeBase64Utf8(value) {
  const binary = atob(String(value).replace(/\s/g, ''));
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function pickReadme(file, maxChars = 120000) {
  if (!file || file.encoding !== 'base64' || typeof file.content !== 'string') return null;
  let text = decodeBase64Utf8(file.content);
  if (text.length > maxChars) text = text.slice(0, maxChars) + '\n\n…';
  return { path: str(file.path) || 'README.md', url: githubUrl(file.html_url), text };
}
