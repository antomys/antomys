#!/usr/bin/env node
// Drives a console demo in headless Chrome: optionally inside a sandboxed iframe like the
// repository detail page. Usage: node check-console.mjs <url> <steps.json|inline-json> [--frame]
// Steps: {"program":"id"} {"wait":"regex"} {"line":"text"} {"key":"ArrowDown"} {"sleep":ms}
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const [url, stepsArg, ...flags] = process.argv.slice(2);
const steps = stepsArg ? JSON.parse(fs.existsSync(stepsArg) ? fs.readFileSync(stepsArg, 'utf8') : stepsArg) : [];
const inFrame = flags.includes('--frame');
const exe = process.env.CHROME_PATH;
const browser = await chromium.launch(exe ? { executablePath: exe } : { channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
const logs = [];
page.on('console', (m) => logs.push(m.type() + ': ' + m.text()));
page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
page.on('response', (r) => { if (r.status() >= 400) logs.push('HTTP ' + r.status() + ' ' + r.url()); });
page.on('requestfailed', (r) => logs.push('failed ' + r.url() + ' ' + (r.failure()?.errorText || '')));
let target;
if (inFrame) {
  const host = new URL(url);
  await page.route(host.origin + '/__frame_host.html', (r) => r.fulfill({ contentType: 'text/html',
    body: '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; frame-src \'self\'"><iframe id="f" sandbox="allow-scripts allow-downloads allow-popups" width="1150" height="850" src="' + url + '"></iframe>' }));
  await page.goto(host.origin + '/__frame_host.html');
  await page.waitForSelector('iframe');
  target = page.frames().find((f) => f !== page.mainFrame());
  for (let i = 0; i < 50 && !target?.url().startsWith('http'); i++) { await page.waitForTimeout(100); target = page.frames().find((f) => f !== page.mainFrame()); }
} else {
  await page.goto(url);
  target = page.mainFrame();
}
const text = () => target.evaluate(() => window.__demo ? window.__demo.text() : '');
const mode = () => target.evaluate(() => window.__demo?.session?.mode || 'none');
async function waitFor(re, timeout = 60000) {
  const rx = new RegExp(re, 'm');
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const t = await text().catch(() => '');
    if (rx.test(t)) return t;
    await page.waitForTimeout(150);
  }
  throw new Error('Timed out waiting for /' + re + '/. Terminal:\n' + (await text().catch(() => '')) + '\nLogs:\n' + logs.slice(-20).join('\n'));
}
async function waitIdle(timeout = 60000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const m = await mode(); if (m === 'line' || m === 'key' || m === 'exited') return m; await page.waitForTimeout(100); }
  throw new Error('program did not become idle');
}
let ok = true;
const started = Date.now();
try {
  await target.waitForFunction(() => window.__demo && window.__demo.session, null, { timeout: 30000 });
  for (const s of steps) {
    if (s.program) { await target.selectOption('#program', s.program); await page.waitForTimeout(200); }
    if (s.wait) await waitFor(s.wait, s.timeout);
    if (s.idle) await waitIdle();
    if (s.line !== undefined) { await waitIdle(); await target.click('#terminal'); await page.keyboard.type(s.line, { delay: 5 }); await page.keyboard.press('Enter'); await page.waitForTimeout(500); }
    if (s.field !== undefined) { await waitIdle(); await target.fill('#line-input', s.field); await target.press('#line-input', 'Enter'); await page.waitForTimeout(300); }
    if (s.key) { await waitIdle(); await target.click('#terminal'); await page.keyboard.press(s.key); await page.waitForTimeout(500); }
    if (s.sleep) await page.waitForTimeout(s.sleep);
  }
  if (steps.length === 0) await waitIdle();
} catch (e) { ok = false; console.error(String(e.message || e)); }
const final = await text().catch(() => '');
console.log('--- terminal (' + ((Date.now() - started) / 1000).toFixed(1) + 's, mode=' + (await mode().catch(() => '?')) + ') ---\n' + final.split('\n').slice(-40).join('\n'));
if (!ok) console.log('--- logs ---\n' + logs.slice(-15).join('\n'));
await browser.close();
process.exit(ok ? 0 : 1);
