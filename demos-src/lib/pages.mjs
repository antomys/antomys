// HTML page templates for demos. Output is static and carries its own Content-Security-Policy.
export const languages = {
  'Python': ['#f3eedc', '#735d24'], 'C#': ['#eaf0e7', '#35634c'], 'Jupyter Notebook': ['#f5eae3', '#905537'],
  'Java': ['#e9eff4', '#426178'], 'JavaScript': ['#f3eedc', '#735d24'], 'Kotlin': ['#efeaf4', '#6a5381'], 'F#': ['#e6f0ed', '#3b695f'],
};
export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const consoleCsp = "default-src 'none'; script-src 'self' blob: 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; " +
  "style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'";
const staticCsp = "default-src 'none'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'";

function shell({ repo, title, language, eyebrow, lede, meta, body, csp, scripts = '', head = '' }) {
  const lang = { 'C#': 'csharp', 'F#': 'fsharp', 'Jupyter Notebook': 'jupyter', 'Python': 'python', 'Java': 'java', 'JavaScript': 'javascript', 'Kotlin': 'kotlin' }[language] || 'neutral';
  return '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<meta http-equiv="Content-Security-Policy" content="' + csp + '">\n' +
    '<meta name="referrer" content="no-referrer">\n' +
    '<title>' + esc(title) + ' · ' + esc(repo) + ' demo</title>\n' +
    '<link rel="stylesheet" href="../_shared/demo.css">\n' + head +
    '</head>\n<body data-lang="' + lang + '">\n<div class="shell">\n<header class="topbar">\n' +
    '<a class="crumb" href="../../repo.html?name=' + encodeURIComponent(repo) + '" target="_top">← ' + esc(repo) + ' in the repository index</a>\n' +
    '<a class="ext" href="https://github.com/antomys/' + encodeURIComponent(repo) + '" target="_blank" rel="noopener noreferrer">Source on GitHub</a>\n' +
    '</header>\n<section class="hero">\n<p class="eyebrow">' + esc(eyebrow) + '</p>\n<h1>' + esc(title) + '</h1>\n' +
    '<p class="lede">' + lede + '</p>\n<p class="meta">' + meta + '</p>\n</section>\n<main>\n' + body + '\n</main>\n' +
    '<footer>Built from the public <a href="https://github.com/antomys/' + encodeURIComponent(repo) + '" target="_blank" rel="noopener noreferrer">antomys/' + esc(repo) +
    '</a> repository by the index’s CI. Programs run entirely in your browser; nothing you type is sent anywhere.</footer>\n</div>\n' + scripts + '</body>\n</html>\n';
}

export function consolePage({ repo, language, description, instructions, branch, runtimeLabel, defaultProgram, engine = 'dotnet', notes = [] }) {
  const body = '<section class="panel" data-console data-engine="' + esc(engine) + '"' + (defaultProgram ? ' data-default="' + esc(defaultProgram) + '"' : '') + '>\n' +
    '<div class="toolbar">\n<div class="group" id="program-row" hidden>\n<label for="program">Program</label>\n<select id="program"></select>\n</div>\n' +
    '<div class="group">\n<label for="args">Arguments</label>\n<input type="text" id="args" class="args" spellcheck="false" autocomplete="off" placeholder="none" aria-describedby="args-hint">\n<span class="visually-hidden" id="args-hint" hidden>Command-line arguments; press Enter to restart with them.</span>\n</div>\n<div class="group">\n<span class="count" id="program-count"></span>\n<button type="button" id="stop" disabled>Stop</button>\n<button type="button" class="primary" id="restart">Restart</button>\n</div>\n</div>\n' +
    '<div class="terminal-wrap"><div id="terminal" role="application" aria-label="Program terminal. Type here when the program asks for input."></div></div>\n' +
    '<div class="inputs">\n<div class="line-form" id="line-form">\n' +
    '<input type="text" id="line-input" placeholder="Type input for the program and press Enter" autocomplete="off" aria-label="Input line for the program" disabled spellcheck="false">\n' +
    '<button type="button" disabled>Send</button>\n</div>\n' +
    '<div class="key-bar" id="key-bar" hidden aria-label="Send a key">' +
    ['ArrowUp|↑', 'ArrowDown|↓', 'ArrowLeft|←', 'ArrowRight|→', 'Enter|Enter', ' |Space', 'Escape|Esc', 'y|y', 'n|n', '1|1', '2|2', '3|3'].map((k) => {
      const [key, label] = k.split('|'); return '<button type="button" data-key="' + esc(key) + '">' + esc(label) + '</button>';
    }).join('') + '</div>\n</div>\n' +
    '<p class="status" id="status" role="status" aria-live="polite">Loading the .NET runtime…</p>\n</section>\n' +
    '<div class="notes">\n<div class="note"><h2>How to use it</h2><p>' + instructions + '</p>' +
    '<p><a id="program-source" href="https://github.com/antomys/' + encodeURIComponent(repo) + '" target="_blank" rel="noopener noreferrer">Source</a></p></div>\n' +
    '<div class="note"><h2>How it runs</h2><ul>' +
    '<li>The repository’s own code is compiled to WebAssembly (' + esc(runtimeLabel) + ') from the <code>' + esc(branch) + '</code> branch.</li>' +
    '<li>Each answer you type re-runs the program from the start with all previous input, so prompts appear in the same order. Random values are fixed per session; Restart picks new ones.</li>' +
    '<li>Files are kept in memory and reset on every run. Threads, network calls and desktop UI are not available in the browser.</li>' +
    notes.map((n) => '<li>' + n + '</li>').join('') + '</ul></div>\n</div>';
  return shell({ repo, title: repo, language, eyebrow: 'Run in browser · ' + runtimeLabel, lede: esc(description),
    meta: '<span>' + esc(language || 'Console') + '</span><a href="https://codespaces.new/antomys/' + encodeURIComponent(repo) + '" target="_blank" rel="noopener noreferrer">Open in Codespaces</a>',
    body, csp: consoleCsp, head: '<link rel="stylesheet" href="../_shared/vendor/xterm/xterm.css">\n',
    scripts: '<script type="module" src="../_shared/console.js"></script>\n' });
}

export function notebookIndexPage({ repo, language, description, notebooks, branch, binderUrl }) {
  const items = notebooks.map((n) => '<li><span class="name">' + esc(n.path) + '</span><span class="links">' +
    (n.renderedUrl ? '<a href="' + esc(n.renderedUrl.replace(/^demos\/[^/]+\//, '')) + '">View rendered notebook</a>' : '<span class="dim">' + esc(n.note || 'Too large to pre-render') + '</span>') +
    '<a href="' + esc(n.colabUrl) + '" target="_blank" rel="noopener noreferrer">Open in Colab</a>' +
    '<a href="' + esc(n.githubUrl) + '" target="_blank" rel="noopener noreferrer">GitHub</a></span></li>').join('\n');
  const body = '<ul class="list">\n' + items + '\n</ul>\n<div class="notes">\n<div class="note"><h2>How to use it</h2><p>Rendered pages show the notebooks with their saved outputs; nothing is executed. ' +
    'To run the code, open a notebook in Google Colab (sign-in required) ' + (binderUrl ? 'or start the whole repository on <a href="' + esc(binderUrl) + '" target="_blank" rel="noopener noreferrer">mybinder.org</a> (free, may take a few minutes to build)' : '') +
    '.</p></div>\n<div class="note"><h2>About the rendering</h2><p>Converted with Jupyter nbconvert from the <code>' + esc(branch) + '</code> branch. Interactive widgets and JavaScript outputs are disabled in the static pages.</p></div>\n</div>';
  return shell({ repo, title: repo, language, eyebrow: 'Notebooks · ' + notebooks.length, lede: esc(description),
    meta: '<span>' + esc(language || 'Jupyter Notebook') + '</span>' + (binderUrl ? '<a href="' + esc(binderUrl) + '" target="_blank" rel="noopener noreferrer">Launch Binder</a>' : ''),
    body, csp: staticCsp });
}

export function webDemoPage({ repo, language, description, instructions, externalUrl }) {
  const origin = new URL(externalUrl).origin;
  const csp = "default-src 'none'; style-src 'self'; img-src 'self' data:; frame-src " + origin + "; base-uri 'none'; form-action 'none'";
  const body = '<section class="panel">\n<div class="toolbar"><div class="group"><span class="count">' + esc(externalUrl) + '</span></div>' +
    '<div class="group"><a href="' + esc(externalUrl) + '" target="_blank" rel="noopener noreferrer">Open full screen</a></div></div>\n' +
    '<iframe class="embed" src="' + esc(externalUrl) + '" title="' + esc(repo) + ' live demo" loading="lazy" referrerpolicy="no-referrer" sandbox="allow-scripts allow-popups allow-downloads"></iframe>\n</section>\n' +
    '<div class="notes"><div class="note"><h2>How to use it</h2><p>' + instructions + '</p></div>' +
    '<div class="note"><h2>Where it comes from</h2><p>Published by the repository’s own GitHub Pages workflow and embedded here unchanged.</p></div></div>';
  return shell({ repo, title: repo, language, eyebrow: 'Live demo', lede: esc(description),
    meta: '<span>' + esc(language || '') + '</span><a href="' + esc(externalUrl) + '" target="_blank" rel="noopener noreferrer">Open full screen</a>', body, csp });
}
