# Repository demos

Source and build scripts for the interactive demos under `site/demos/` and the
`site/data/runtimes.json` contract read by the repository detail page. Built demos are **not**
committed; the `demos` job in `.github/workflows/pages.yml` builds them on every deploy (cached by
upstream commit) and publishes them with the site.

| Path | Purpose |
|---|---|
| `repos.json` | Runnability decision per public repository (kind, instructions, build options). |
| `build-all.mjs` | Clones each repository, builds its demo, smoke-tests it and writes `runtimes.json`. |
| `dotnet/build-dotnet-demo.mjs` | Compiles every runnable .NET console project of a repo into one browser WebAssembly runtime. |
| `dotnet/WasmConsole.Shim`, `WasmHost`, `WasmConsole.Spectre` | Console bridge (stdin/stdout, `ReadKey`, colours, Spectre.Console prompts) and the program launcher. |
| `notebooks/render_notebooks.py` | nbconvert static rendering (saved outputs, scripts stripped, strict CSP). |
| `lib/pages.mjs` | Demo page templates (light index design, per-page Content-Security-Policy). |
| `test/check-console.mjs`, `test/smoke.mjs` | Headless Chrome checks: scripted interaction and start-up smoke test. |
| `cache-key.mjs`, `validate-runtimes.mjs` | CI cache key; final guard that drops entries whose demo files are missing. |
| `../site/demos/_shared/` | Committed runtime: terminal page (`console.js`, xterm.js 6), `dotnet-worker.js`, `demo.css`. |

## How the console demos work

* The repository's own projects are retargeted to `net9.0` and referenced by a small
  `Microsoft.NET.Sdk.WebAssembly` host (no wasm workload needed). Projects that need threads,
  sockets, HTTP servers, databases, desktop UI or BenchmarkDotNet are skipped with a reason
  (see `programs.json` → `skipped`). A project that fails to compile is dropped and the build retried.
* C# programs get `global using Console = WasmConsole.Shim.ShimConsole;` so `ReadKey`, `Clear`,
  colours and cursor calls work; output goes through `System.Console.Out` to the page.
* The browser thread cannot block, so input is **replayed**: every run happens in a fresh worker
  with all keys typed so far. When a program wants more input the worker reports it and the page
  restarts it once the user answers. Randomness is seeded per session so replays are identical.
  This needs no SharedArrayBuffer, so demos also run inside the detail page's sandboxed iframe
  (`sandbox="allow-scripts allow-downloads allow-popups"`, opaque origin; GitHub Pages sends
  `Access-Control-Allow-Origin: *`).

## Local use

```sh
npm install --prefix demos-src                      # playwright-core for smoke tests
node demos-src/build-all.mjs --site site --smoke --only KataSolutions   # needs .NET 9 SDK
node demos-src/serve.mjs site 8137                  # http://127.0.0.1:8137/antomys/demos/KataSolutions/
CHROME_PATH=... node demos-src/test/check-console.mjs <url> '[{"wait":"Enter"},{"line":"42"}]' --frame
```

Notebook rendering needs Python with `nbconvert`. `--src-root <dir>` reuses existing checkouts.
