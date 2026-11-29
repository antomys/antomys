// Safe README renderer: builds DOM nodes from a Markdown subset (GFM-style blocks, inline
// formatting, tables, a few inline HTML elements). Text only ever enters the page as text
// nodes; untrusted HTML is never parsed into the document. Links are limited to http(s) and
// mailto; images are limited to https GitHub-owned hosts and relative paths are resolved
// against raw.githubusercontent.com for the repository branch.
import { make } from './core.js';

const imageHosts = new Set(['raw.githubusercontent.com', 'github.com', 'user-images.githubusercontent.com', 'private-user-images.githubusercontent.com', 'avatars.githubusercontent.com', 'camo.githubusercontent.com', 'objects.githubusercontent.com']);
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', laquo: '«', raquo: '»', middot: '·', times: '×', rarr: '→', larr: '←', check: '✓', bull: '•' };
export function decodeEntities(value) {
  return value.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});/gi, (match, code) => {
    if (code[0] === '#') {
      const point = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return point > 0 && point < 0x110000 && !(point >= 0xd800 && point < 0xe000) ? String.fromCodePoint(point) : match;
    }
    return Object.prototype.hasOwnProperty.call(entities, code.toLowerCase()) ? entities[code.toLowerCase()] : match;
  });
}
function attributes(tag) {
  const result = {};
  for (const match of tag.matchAll(/([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    result[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return result;
}
export function slugify(value) {
  return value.trim().toLowerCase().replace(/<[^>]*>/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
}

/**
 * @param {Element} target
 * @param {string} text Markdown source
 * @param {{linkBase: string, imageBase: string, idPrefix?: string}} context
 */
export function renderMarkdown(target, text, context) {
  const idPrefix = context.idPrefix || 'readme-';
  const usedIds = new Map();
  const references = new Map();
  target.replaceChildren();
  const source = String(text).replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|iframe|object|embed|template)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/\t/g, '    ');
  const lines = source.split('\n');
  const definition = /^ {0,3}\[([^\]]+)\]:\s*<?([^\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*$/;
  {
    let fence = null;
    for (const line of lines) {
      const marker = line.match(/^ {0,3}(\x60{3,}|~{3,})/)?.[1];
      if (fence) { if (marker && marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = null; continue; }
      if (marker) { fence = marker; continue; }
      const found = line.match(definition);
      if (found && found[1][0] !== '^' && !references.has(found[1].toLowerCase())) references.set(found[1].toLowerCase(), found[2]);
    }
  }

  function resolveLink(href) {
    href = decodeEntities(String(href).trim());
    if (!href) return null;
    if (href.startsWith('#')) return { local: true, href: '#' + idPrefix + slugify(decodeURIComponent(href.slice(1))) };
    try {
      const url = new URL(href, context.linkBase);
      if (['https:', 'http:', 'mailto:'].includes(url.protocol)) return { local: false, href: url.href };
    } catch {}
    return null;
  }
  function resolveImage(src) {
    src = decodeEntities(String(src || '').trim());
    if (!src) return null;
    try {
      let url = new URL(src, context.imageBase);
      if (url.protocol !== 'https:' || !imageHosts.has(url.hostname)) return null;
      if (url.hostname === 'github.com') {
        const parts = url.pathname.split('/');
        // /{owner}/{repo}/blob|raw/{ref}/{path...} → raw.githubusercontent.com/{owner}/{repo}/{ref}/{path...}
        if (parts.length > 5 && (parts[3] === 'blob' || parts[3] === 'raw')) {
          url = new URL('https://raw.githubusercontent.com/' + [parts[1], parts[2], ...parts.slice(4)].join('/'));
        } else if (parts[1] !== 'user-attachments') return null;
      }
      return url.href;
    } catch { return null; }
  }
  function image(alt, src, title, width) {
    const resolved = resolveImage(src);
    const label = (alt || title || '').trim();
    if (!resolved) return label ? make('span', 'md-badge', label) : document.createTextNode('');
    const element = make('img', 'md-image');
    element.src = resolved;
    element.alt = label;
    if (title) element.title = title;
    const size = Number.parseInt(width, 10);
    if (Number.isFinite(size) && size > 0 && size <= 2000) element.width = size;
    element.loading = 'lazy';
    element.decoding = 'async';
    element.referrerPolicy = 'no-referrer';
    element.addEventListener('error', () => element.replaceWith(label ? make('span', 'md-badge', label) : document.createTextNode('')), { once: true });
    return element;
  }
  function link(href, fill) {
    const resolved = resolveLink(href);
    if (!resolved) { const span = make('span'); fill(span); return span; }
    const anchor = make('a');
    anchor.href = resolved.href;
    if (!resolved.local) { anchor.target = '_blank'; anchor.rel = 'noopener noreferrer'; }
    fill(anchor);
    return anchor;
  }
  // Find the matching closing bracket for '[' at index, allowing nesting and code spans.
  function closeBracket(value, index) {
    let depth = 0;
    for (let cursor = index; cursor < value.length; cursor++) {
      const character = value[cursor];
      if (character === '\\') { cursor++; continue; }
      if (character === '\x60') { const end = value.indexOf('\x60', cursor + 1); if (end > 0) { cursor = end; continue; } }
      if (character === '[') depth++;
      else if (character === ']' && --depth === 0) return cursor;
    }
    return -1;
  }
  // Parse "(destination "title")" starting at index (the '('). Returns {href, title, end}.
  function destination(value, index) {
    if (value[index] !== '(') return null;
    let cursor = index + 1;
    while (value[cursor] === ' ') cursor++;
    let href = '';
    if (value[cursor] === '<') {
      const end = value.indexOf('>', cursor);
      if (end < 0) return null;
      href = value.slice(cursor + 1, end);
      cursor = end + 1;
    } else {
      let depth = 0;
      for (; cursor < value.length; cursor++) {
        const character = value[cursor];
        if (character === '\\' && cursor + 1 < value.length) { href += value[++cursor]; continue; }
        if (character === ' ' || character === '\n') break;
        if (character === '(') depth++;
        if (character === ')') { if (depth === 0) break; depth--; }
        href += character;
      }
    }
    while (value[cursor] === ' ' || value[cursor] === '\n') cursor++;
    let title = '';
    const quote = value[cursor];
    if (quote === '"' || quote === "'" || quote === '(') {
      const closing = quote === '(' ? ')' : quote;
      const end = value.indexOf(closing, cursor + 1);
      if (end < 0) return null;
      title = value.slice(cursor + 1, end);
      cursor = end + 1;
      while (value[cursor] === ' ') cursor++;
    }
    if (value[cursor] !== ')') return null;
    return { href, title, end: cursor + 1 };
  }

  const inlineTags = { b: 'strong', strong: 'strong', i: 'em', em: 'em', code: 'code', kbd: 'kbd', sub: 'sub', sup: 'sup', s: 's', del: 's', ins: 'ins', mark: 'mark', u: 'ins', small: 'small' };
  function inline(parent, value) {
    let text = '';
    const flush = () => { if (text) { parent.append(decodeEntities(text)); text = ''; } };
    let index = 0;
    while (index < value.length) {
      const character = value[index];
      const rest = value.slice(index);
      let match;
      if (character === '\\' && /^[\\\x60*_{}\[\]()#+\-.!|~<>"]/.test(value[index + 1] || '')) { text += value[index + 1]; index += 2; continue; }
      if (character === '\\' && value[index + 1] === '\n') { flush(); parent.append(make('br')); index += 2; continue; }
      if (character === '\n') {
        if (/ {2,}$/.test(text)) { text = text.replace(/ +$/, ''); flush(); parent.append(make('br')); } else text += ' ';
        index++; continue;
      }
      if (character === '\x60' && (match = rest.match(/^(\x60+)([\s\S]*?[^\x60])\1(?!\x60)/))) {
        flush();
        const code = make('code', '', match[2].replace(/\n/g, ' ').replace(/^ (.*) $/, '$1'));
        code.translate = false;
        parent.append(code);
        index += match[0].length; continue;
      }
      if ((character === '!' && value[index + 1] === '[') || character === '[') {
        const start = character === '!' ? index + 1 : index;
        const close = closeBracket(value, start);
        if (close > 0) {
          const label = value.slice(start + 1, close);
          let href = null, title = '', end = close + 1;
          const inlineDest = destination(value, close + 1);
          if (inlineDest) { href = inlineDest.href; title = inlineDest.title; end = inlineDest.end; }
          else {
            const ref = value.slice(close + 1).match(/^\[([^\]]*)\]/);
            const key = (ref && ref[1] ? ref[1] : label).toLowerCase().trim();
            if (references.has(key)) { href = references.get(key); end = close + 1 + (ref ? ref[0].length : 0); }
          }
          if (href !== null && !(character === '[' && label.startsWith('^'))) {
            flush();
            if (character === '!') parent.append(image(decodeEntities(label.replace(/[*_\x60]/g, '')), href, decodeEntities(title)));
            else parent.append(link(href, anchor => inline(anchor, label)));
            index = end; continue;
          }
          if (character === '[' && /^\[[ xX]\]\s/.test(rest) && parent.childNodes.length === 0 && !text) {
            parent.append(make('span', 'md-task', rest[1] === ' ' ? '☐' : '☑'));
            index += 3; continue;
          }
        }
      }
      if (character === '<') {
        if ((match = rest.match(/^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i))) { flush(); parent.append(link(match[1], anchor => anchor.append(match[1]))); index += match[0].length; continue; }
        if ((match = rest.match(/^<img\b[^>]*>/i))) {
          flush();
          const attrs = attributes(match[0]);
          parent.append(image(attrs.alt || '', attrs.src, attrs.title || '', attrs.width));
          index += match[0].length; continue;
        }
        if ((match = rest.match(/^<a\b([^>]*)>([\s\S]*?)<\/a\s*>/i))) {
          flush();
          const attrs = attributes(match[1]);
          const inner = match[2];
          if (attrs.href) parent.append(link(attrs.href, anchor => inline(anchor, inner)));
          else inline(parent, inner);
          index += match[0].length; continue;
        }
        if ((match = rest.match(/^<br\s*\/?>/i))) { flush(); parent.append(make('br')); index += match[0].length; continue; }
        if ((match = rest.match(/^<([a-z]+)\b[^>]*>([\s\S]*?)<\/\1\s*>/i)) && Object.prototype.hasOwnProperty.call(inlineTags, match[1].toLowerCase())) {
          flush();
          const element = make(inlineTags[match[1].toLowerCase()]);
          if (element.localName === 'code') element.textContent = decodeEntities(match[2].replace(/<[^>]*>/g, ''));
          else inline(element, match[2]);
          parent.append(element);
          index += match[0].length; continue;
        }
        if ((match = rest.match(/^<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/))) { index += match[0].length; continue; }
      }
      if ((character === 'h' || character === 'w') && !/[\w/]$/.test(text) && (match = rest.match(/^(?:https?:\/\/|www\.)[^\s<>()\x60"']*[^\s<>()\x60"'.,;:!?*_~]/))) {
        flush();
        const url = match[0].startsWith('www.') ? 'https://' + match[0] : match[0];
        parent.append(link(url, anchor => anchor.append(match[0])));
        index += match[0].length; continue;
      }
      if (character === '*' || character === '_') {
        const before = index > 0 ? value[index - 1] : ' ';
        const wordy = character === '_' && /[\p{L}\p{N}]/u.test(before);
        if (!wordy) {
          const strong = character === '*' ? /^\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)/ : /^__(?=\S)([\s\S]*?\S)__(?![\p{L}\p{N}])/u;
          const em = character === '*' ? /^\*(?=[^\s*])([\s\S]*?[^\s*])\*(?!\*)/ : /^_(?=[^\s_])([\s\S]*?[^\s_])_(?![\p{L}\p{N}])/u;
          if ((match = rest.match(/^\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/))) { flush(); const outer = make('strong'); const inner = make('em'); inline(inner, match[1]); outer.append(inner); parent.append(outer); index += match[0].length; continue; }
          if ((match = rest.match(strong))) { flush(); const element = make('strong'); inline(element, match[1]); parent.append(element); index += match[0].length; continue; }
          if ((match = rest.match(em))) { flush(); const element = make('em'); inline(element, match[1]); parent.append(element); index += match[0].length; continue; }
        }
      }
      if (character === '~' && (match = rest.match(/^~~(?=\S)([\s\S]*?\S)~~/))) { flush(); const element = make('s'); inline(element, match[1]); parent.append(element); index += match[0].length; continue; }
      text += character;
      index++;
    }
    flush();
  }

  const fenceStart = /^ {0,3}(\x60{3,}|~{3,})\s*([^\s\x60]*)/;
  const atx = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
  const hr = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
  const bullet = /^( {0,12})([-+*]|\d{1,9}[.)])(?:[ \t]+(.*)|$)/;
  const quote = /^ {0,3}> ?/;
  const tableSeparator = /^ {0,3}\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
  const htmlBlock = /^ {0,3}<\/?(?:[A-Za-z][A-Za-z0-9-]*)(?:\s|\/?>|$)/;
  const splitRow = row => {
    let trimmed = row.trim();
    if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
    if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);
    const cells = [];
    let current = '', code = false;
    for (let index = 0; index < trimmed.length; index++) {
      const character = trimmed[index];
      if (character === '\\' && trimmed[index + 1] === '|') { current += '|'; index++; continue; }
      if (character === '\x60') code = !code;
      if (character === '|' && !code) { cells.push(current.trim()); current = ''; continue; }
      current += character;
    }
    cells.push(current.trim());
    return cells;
  };
  const startsBlock = (line, next) => fenceStart.test(line) || atx.test(line) || hr.test(line) || quote.test(line) || htmlBlock.test(line)
    || /^ {0,3}(?:[-+*]|1[.)])[ \t]+\S/.test(line) || (line.includes('|') && next !== undefined && tableSeparator.test(next) && next.includes('-'));

  function heading(parent, level, value) {
    const element = make('h' + Math.min(6, level + 2), 'md-heading');
    inline(element, value);
    const base = idPrefix + slugify(element.textContent);
    const count = usedIds.get(base) || 0;
    usedIds.set(base, count + 1);
    element.id = count ? base + '-' + count : base;
    parent.append(element);
  }

  function blocks(parent, input) {
    let index = 0;
    while (index < input.length) {
      const line = input[index];
      if (!line.trim()) { index++; continue; }
      if (definition.test(line)) { index++; continue; }
      let match;
      if ((match = line.match(fenceStart))) {
        const marker = match[1];
        const indent = line.match(/^ */)[0].length;
        const code = [];
        index++;
        while (index < input.length) {
          const current = input[index];
          const close = current.match(/^ {0,3}(\x60{3,}|~{3,})\s*$/);
          if (close && close[1][0] === marker[0] && close[1].length >= marker.length) { index++; break; }
          code.push(current.slice(Math.min(indent, current.match(/^ */)[0].length)));
          index++;
        }
        const pre = make('pre', 'md-code');
        const element = make('code', '', code.join('\n'));
        if (/^[\w#+.-]{1,30}$/.test(match[2] || '')) element.dataset.language = match[2];
        pre.append(element);
        pre.tabIndex = 0;
        pre.translate = false;
        parent.append(pre);
        continue;
      }
      if ((match = line.match(atx))) { heading(parent, match[1].length, match[2] || ''); index++; continue; }
      if (hr.test(line)) { parent.append(make('hr')); index++; continue; }
      if (quote.test(line)) {
        const inner = [];
        while (index < input.length && input[index].trim() && (quote.test(input[index]) || !startsBlock(input[index]))) {
          inner.push(input[index].replace(quote, ''));
          index++;
        }
        const element = make('blockquote');
        blocks(element, inner);
        // GitHub alerts: > [!NOTE] / [!TIP] / [!IMPORTANT] / [!WARNING] / [!CAUTION]
        const first = element.firstElementChild;
        const alert = first?.localName === 'p' && first.textContent.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i);
        if (alert) {
          element.classList.add('md-alert', 'md-alert-' + alert[1].toLowerCase());
          const node = first.firstChild;
          if (node?.nodeType === 3) node.textContent = node.textContent.replace(/^\[!\w+\]\s*/, '');
          first.prepend(make('strong', 'md-alert-title', alert[1][0].toUpperCase() + alert[1].slice(1).toLowerCase() + ' '));
        }
        parent.append(element);
        continue;
      }
      if (line.includes('|') && index + 1 < input.length && tableSeparator.test(input[index + 1]) && input[index + 1].includes('-')) {
        const header = splitRow(line);
        const aligns = splitRow(input[index + 1]).map(cell => cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : cell.startsWith(':') ? 'left' : '');
        index += 2;
        const wrapper = make('div', 'md-table');
        wrapper.tabIndex = 0;
        const table = make('table');
        const head = make('thead');
        const headRow = make('tr');
        header.forEach((cell, column) => {
          const th = make('th');
          th.scope = 'col';
          if (aligns[column]) th.dataset.align = aligns[column];
          inline(th, cell);
          headRow.append(th);
        });
        head.append(headRow);
        const body = make('tbody');
        while (index < input.length && input[index].trim() && input[index].includes('|') && !startsBlock(input[index], input[index + 1]) ) {
          const row = make('tr');
          const cells = splitRow(input[index]);
          header.forEach((_, column) => {
            const td = make('td');
            if (aligns[column]) td.dataset.align = aligns[column];
            inline(td, cells[column] ?? '');
            row.append(td);
          });
          body.append(row);
          index++;
        }
        table.append(head, body);
        wrapper.append(table);
        parent.append(wrapper);
        continue;
      }
      if ((match = line.match(bullet)) && (match[3] !== undefined || input[index + 1]?.trim())) {
        const ordered = /\d/.test(match[2]);
        const list = make(ordered ? 'ol' : 'ul');
        if (ordered) {
          const startNumber = parseInt(match[2], 10);
          if (startNumber !== 1 && Number.isFinite(startNumber)) list.start = startNumber;
        }
        const baseIndent = match[1].length;
        let loose = false;
        const items = [];
        while (index < input.length) {
          const current = input[index].match(bullet);
          if (!current || current[1].length > baseIndent + 3 || current[1].length < baseIndent || /\d/.test(current[2]) !== ordered) break;
          const contentIndent = current[1].length + current[2].length + 1;
          const content = [current[3] ?? ''];
          index++;
          let sawBlank = false;
          while (index < input.length) {
            const next = input[index];
            if (!next.trim()) { sawBlank = true; content.push(''); index++; continue; }
            const indent = next.match(/^ */)[0].length;
            if (indent >= Math.min(contentIndent, baseIndent + 2)) { if (sawBlank) loose = true; content.push(next.slice(Math.min(indent, contentIndent))); sawBlank = false; index++; continue; }
            if (!sawBlank && !startsBlock(next) && !bullet.test(next)) { content.push(next.trim()); index++; continue; }
            break;
          }
          while (content.length && !content[content.length - 1].trim()) { content.pop(); }
          items.push(content);
          if (sawBlank && index < input.length && input[index].match(bullet)?.[1].length === baseIndent) loose = true;
        }
        for (const content of items) {
          const item = make('li');
          blocks(item, content);
          if (!loose) {
            for (const paragraph of [...item.children].filter(child => child.localName === 'p')) paragraph.replaceWith(...paragraph.childNodes);
          }
          list.append(item);
        }
        parent.append(list);
        continue;
      }
      if (htmlBlock.test(line)) {
        const chunk = [];
        while (index < input.length && input[index].trim()) { chunk.push(input[index]); index++; }
        const joined = chunk.join('\n');
        const holder = make('div', 'md-html');
        const align = joined.match(/^\s*<(?:p|div|h\d)\b[^>]*\balign\s*=\s*["']?(center|right)/i);
        if (align) holder.dataset.align = align[1].toLowerCase();
        const headingTag = joined.match(/^\s*<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>\s*$/i);
        if (headingTag) { heading(parent, Number(headingTag[1]), headingTag[2].replace(/\n/g, ' ')); continue; }
        if (/^\s*<summary\b/i.test(joined)) holder.classList.add('md-summary');
        inline(holder, joined.replace(/<\/(?:p|div|li|tr|h\d|summary|details|table)>/gi, '$&\n').replace(/<(?:p|div|li|tr|h\d)\b[^>]*>/gi, '\n'));
        if (holder.textContent.trim() || holder.querySelector('img')) {
          // Collapse leading/trailing whitespace-only text nodes produced by stripped tags.
          parent.append(holder);
        }
        continue;
      }
      const paragraph = [];
      while (index < input.length && input[index].trim()) {
        const current = input[index];
        if (paragraph.length && startsBlock(current, input[index + 1])) break;
        if (paragraph.length && /^ {0,3}=+\s*$/.test(current)) { heading(parent, 1, paragraph.join(' ')); paragraph.length = 0; index++; break; }
        if (paragraph.length && /^ {0,3}-+\s*$/.test(current)) { heading(parent, 2, paragraph.join(' ')); paragraph.length = 0; index++; break; }
        paragraph.push(current.replace(/^ {0,3}/, ''));
        index++;
      }
      if (paragraph.length) {
        const element = make('p');
        inline(element, paragraph.join('\n'));
        parent.append(element);
      }
    }
  }

  blocks(target, lines);
  if (!target.childNodes.length) target.append(make('p', 'md-empty', 'The README is empty.'));
}
