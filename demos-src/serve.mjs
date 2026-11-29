#!/usr/bin/env node
// Minimal static server for local checks of site/. Mimics GitHub Pages: correct MIME types and
// "Access-Control-Allow-Origin: *" (needed by demos running inside sandboxed iframes).
// CLI: node demos-src/serve.mjs [root=site] [port=8137]   (paths are served under /antomys/ too)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.dat': 'application/octet-stream', '.ico': 'image/x-icon', '.txt': 'text/plain' };

export function startServer(rootDir, port = 0) {
  const root = path.resolve(rootDir);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let p = path.join(root, decodeURIComponent(url.pathname.replace(/^\/antomys\//, '/')));
    if (!p.startsWith(root)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
    if (process.env.SERVE_LOG) console.log(req.method, url.pathname, fs.existsSync(p) ? '' : '404');
    if (!fs.existsSync(p)) { res.writeHead(404, { 'Access-Control-Allow-Origin': '*' }); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': mime[path.extname(p).toLowerCase()] || 'application/octet-stream', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=600' });
    fs.createReadStream(p).pipe(res);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, origin: 'http://127.0.0.1:' + server.address().port })));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { origin } = await startServer(process.argv[2] || 'site', Number(process.argv[3] || 8137));
  console.log('serving ' + path.resolve(process.argv[2] || 'site') + ' on ' + origin + '/antomys/');
}
