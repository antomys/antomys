// Runs every program of a console demo once in headless Chrome (no input) and reports which
// ones crash immediately, so the build can drop them. Requires playwright-core and Chrome.
import { chromium } from 'playwright-core';

// Failures caused by the browser environment (not by the program's own logic). A program that
// throws its own exception on purpose (several lecture demos do) is kept: that is what it does natively too.
const FAIL = /PlatformNotSupportedException|Cannot wait on monitors|The runtime stopped|Failed to load|RuntimeError|TypeLoadException|TypeInitializationException|MissingMethodException|MissingFieldException|JsonSerializerIsReflectionDisabled|FileNotFoundException|DirectoryNotFoundException|DllNotFoundException|EntryPointNotFoundException|NotSupportedException: .*(Reflection\.Emit|dynamic code)|Worker error|out of memory|Maximum call stack/i;

export async function smokeDemo(demoUrl, programs, { timeoutMs = 15000, concurrency = 4 } = {}) {
  const exe = process.env.CHROME_PATH;
  const browser = await chromium.launch(exe ? { executablePath: exe } : { channel: 'chrome' });
  const results = {};
  try {
    const queue = [...programs];
    const runOne = async (p) => {
      const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
      const started = Date.now();
      let state = 'timeout', text = '';
      try {
        await page.goto(demoUrl + '?program=' + encodeURIComponent(p.id));
        await page.waitForFunction(() => window.__demo && window.__demo.session, null, { timeout: 15000 });
        while (Date.now() - started < timeoutMs) {
          const mode = await page.evaluate(() => window.__demo.session && window.__demo.session.mode);
          if (mode === 'line' || mode === 'key' || mode === 'exited') { state = mode; break; }
          await page.waitForTimeout(200);
        }
        text = await page.evaluate(() => window.__demo.text());
      } catch (e) { state = 'error'; text = String(e.message || e); }
      const failed = state === 'error' || FAIL.test(text);
      results[p.id] = { state, failed, seconds: +((Date.now() - started) / 1000).toFixed(1), tail: (text.split('\n').find((l) => /Unhandled exception|Exception:|Error:/.test(l)) || '') + '\n' + text.split('\n').filter(Boolean).slice(-6).join('\n').slice(0, 600) };
      await page.close();
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (queue.length) {
        const p = queue.shift();
        let timer;
        await Promise.race([runOne(p), new Promise((resolve) => { timer = setTimeout(() => {
          results[p.id] ??= { state: 'hung', failed: true, seconds: 60, tail: 'page did not respond' }; resolve();
        }, 60000); })]);
        clearTimeout(timer);
      }
    }));
  } finally {
    await browser.close();
  }
  return results;
}
