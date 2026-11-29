#!/usr/bin/env node
// Builds a browser (WebAssembly) console demo for every runnable .NET console project in a
// repository checkout. All selected programs share one runtime; the page picks one at start.
//
// node demos-src/dotnet/build-dotnet-demo.mjs --repo <name> --src <checkout> --out <site/demos/name>
//      [--work <dir>] [--include <regex>] [--exclude <regex>] [--tfm net9.0] [--branch main]
//
// Writes <out>/_framework/* and <out>/programs.json. Exits non-zero when nothing could be built.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : 'true']);
  return acc;
}, []));
const repo = args.repo;
const srcIn = path.resolve(args.src);
const out = path.resolve(args.out);
const tfm = args.tfm || 'net9.0';
const branch = args.branch || 'main';
const work = path.resolve(args.work || path.join(os.tmpdir(), 'demo-work', repo));
const include = args.include ? new RegExp(args.include, 'i') : null;
const exclude = args.exclude ? new RegExp(args.exclude, 'i') : null;
const removePackages = args['remove-packages'] ? new RegExp(args['remove-packages'], 'i') : null;
const programArgs = args['args-json'] ? JSON.parse(args['args-json']) : {};
const maxDataBytes = 3 * 1024 * 1024;
const log = (...m) => console.log('[' + repo + ']', ...m);

// Packages and APIs that cannot work in a single-threaded browser sandbox without a server.
const blockedPackages = /^(BenchmarkDotNet|Microsoft\.NET\.Test\.Sdk|xunit|NUnit|MSTest|Microsoft\.Orleans|MassTransit|Grpc\.|MySql|Npgsql|MongoDB|Microsoft\.EntityFrameworkCore|RabbitMQ|Microsoft\.Extensions\.Hosting|Microsoft\.AspNetCore|Confluent\.Kafka|StackExchange\.Redis|Dapper|dbup|Microsoft\.Data\.SqlClient|System\.Data\.SqlClient|Polly|Microsoft\.DotNet\.ILCompiler|WireMock|RestSharp)/i;
const blockedSource = [
  [/new\s+Thread\s*\(/, 'starts threads'],
  [/\bParallel\.(For|ForEach|Invoke)/, 'uses Parallel loops'],
  [/\.AsParallel\s*\(/, 'uses PLINQ'],
  [/\bBlockingCollection\b/, 'blocks on collections'],
  [/\bnew\s+HttpClient\b|IHttpClientFactory|HttpClient\s+\w+\s*=/, 'needs network access to a server'],
  [/\bnew\s+(Tcp|Udp)(Client|Listener)\b|\bSocket\s*\(/, 'uses sockets'],
  [/\bProcess\.Start\b/, 'starts processes'],
  [/\bThreadPool\.QueueUserWorkItem\b/, 'uses the thread pool synchronously'],
  [/\bManualResetEvent\b|\bAutoResetEvent\b|\bSemaphore\s*\(|\bCountdownEvent\b|\bBarrier\s*\(/, 'blocks on wait handles'],
  [/\bMonitor\.(Wait|Enter)\b/, 'blocks on monitors'],
  [/BenchmarkRunner/, 'runs BenchmarkDotNet'],
  [/System\.Windows\.Forms|System\.Windows\.Controls/, 'needs a desktop UI'],
];

function rmrf(p) { fs.rmSync(p, { recursive: true, force: true }); }
function walk(dir, filter, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git' || e.name === 'bin' || e.name === 'obj' || e.name === 'node_modules' || e.name === 'packages') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, filter, acc); else if (filter(p)) acc.push(p);
  }
  return acc;
}
function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (e.name === '.git' || e.name === 'bin' || e.name === 'obj') continue;
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b); else if (e.isFile()) fs.copyFileSync(a, b);
  }
}
const rel = (p) => path.relative(src, p).split(path.sep).join('/');
const xmlEscape = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

log('work dir', work);
rmrf(work);
const src = path.join(work, 'src');
copyDir(srcIn, src);
for (const g of walk(src, (p) => /^global\.json$/i.test(path.basename(p)))) fs.rmSync(g);

// Retarget every project and MSBuild props file to the browser-capable framework.
const msbuildFiles = walk(src, (p) => /\.(csproj|fsproj|props|targets)$/i.test(p));
for (const f of msbuildFiles) {
  let x = fs.readFileSync(f, 'utf8');
  const before = x;
  x = x.replace(/<TargetFrameworks?>[^<]*<\/TargetFrameworks?>/g, '<TargetFramework>' + tfm + '</TargetFramework>');
  if (removePackages) x = x.replace(/<PackageReference\s+Include="([^"]+)"[^>]*?(\/>|>[\s\S]*?<\/PackageReference>)/g, (m, id) => (removePackages.test(id) ? '' : m));
  x = x.replace(/<(RuntimeIdentifiers?|PublishAot|SelfContained|PublishTrimmed|PublishSingleFile|PublishReadyToRun|TreatWarningsAsErrors|CodeAnalysisRuleSet)>[^<]*<\/\1>/g, '');
  if (x !== before) fs.writeFileSync(f, x);
}

const projects = walk(src, (p) => /\.(csproj|fsproj)$/i.test(p)).map((file) => {
  const xml = fs.readFileSync(file, 'utf8');
  const dir = path.dirname(file);
  const lang = file.endsWith('.fsproj') ? 'fs' : 'cs';
  const name = (xml.match(/<AssemblyName>([^<]+)</) || [])[1] || path.basename(file).replace(/\.(cs|fs)proj$/i, '');
  const sources = walk(dir, (p) => (lang === 'cs' ? /\.cs$/ : /\.fs$/).test(p));
  const text = sources.map((s) => fs.readFileSync(s, 'utf8')).join('\n');
  const packages = [...xml.matchAll(/PackageReference\s+Include="([^"]+)"/g)].map((m) => m[1]);
  const refs = [...xml.matchAll(/ProjectReference\s+Include="([^"]+)"/g)].map((m) => path.resolve(dir, m[1].replace(/\\/g, '/')));
  return { file, dir, xml, lang, name, sources, text, packages, refs };
});
// Libraries with the same assembly name in different folders (e.g. two "Common" projects) would
// overwrite each other in the shared runtime: give later ones a unique, folder-based name.
{
  const seen = new Set();
  for (const p of projects) {
    if (/<OutputType>\s*Exe\s*</i.test(p.xml)) continue;
    const key = p.name.toLowerCase();
    if (seen.has(key)) {
      const unique = p.name + '.' + path.relative(src, p.dir).split(path.sep).join('.').replace(/[^A-Za-z0-9_.]+/g, '.');
      fs.writeFileSync(p.file, fs.readFileSync(p.file, 'utf8').replace(/<\/Project>\s*$/, '  <PropertyGroup><AssemblyName>' + unique + '</AssemblyName></PropertyGroup>\n</Project>\n'));
      p.name = unique;
    }
    seen.add(p.name.toLowerCase());
  }
}
const byFile = new Map(projects.map((p) => [path.resolve(p.file), p]));
function closure(p, seen = new Set()) {
  for (const r of p.refs) {
    const q = byFile.get(path.resolve(r));
    if (q && !seen.has(q)) { seen.add(q); closure(q, seen); }
  }
  return seen;
}

const skipped = [];
const names = new Set();
let candidates = [];
for (const p of projects) {
  const r = rel(p.file);
  const why = (() => {
    if (!/<OutputType>\s*Exe\s*</i.test(p.xml)) return 'not a console application';
    if (/Sdk="Microsoft\.NET\.Sdk\.(Web|Razor|Worker|BlazorWebAssembly|WindowsDesktop)/i.test(p.xml) || /UseWindowsForms|UseWPF|-windows/i.test(p.xml)) return 'web or desktop application';
    if (include && !include.test(r)) return 'not selected';
    if (exclude && exclude.test(r)) return 'excluded by configuration';
    const all = [p, ...closure(p)];
    const pkg = all.flatMap((q) => q.packages).find((n) => blockedPackages.test(n));
    if (pkg) return 'depends on ' + pkg;
    for (const q of all) for (const [re, reason] of blockedSource) if (re.test(q.text)) return reason;
    return null;
  })();
  if (why) { skipped.push({ project: r, reason: why }); continue; }
  if (names.has(p.name.toLowerCase())) {
    // Same assembly name in several folders (e.g. Homework_2/Task_1.1 and Homework_3/Task_1.1): make it unique.
    const unique = rel(p.dir).replace(/[^A-Za-z0-9_.]+/g, '.').replace(/^\.+|\.+$/g, '');
    fs.writeFileSync(p.file, fs.readFileSync(p.file, 'utf8').replace(/<\/Project>\s*$/, '  <PropertyGroup><AssemblyName>' + unique + '</AssemblyName></PropertyGroup>\n</Project>\n'));
    p.name = unique;
  }
  names.add(p.name.toLowerCase());
  candidates.push(p);
}
log(candidates.length + ' candidate programs, ' + skipped.length + ' projects skipped');
if (!candidates.length) { console.error('No runnable console programs'); process.exit(2); }

const shimProject = path.join(work, 'shim', 'WasmConsole.Shim.csproj');
copyDir(path.join(here, 'WasmConsole.Shim'), path.dirname(shimProject));
const spectreVersion = candidates.flatMap((p) => [p, ...closure(p)]).map((q) => (q.xml.match(/PackageReference\s+Include="Spectre\.Console"\s+Version="([^"]+)"/) || [])[1]).find(Boolean);
const spectreProject = path.join(work, 'spectre', 'WasmConsole.Spectre.csproj');
if (spectreVersion) {
  copyDir(path.join(here, 'WasmConsole.Spectre'), path.dirname(spectreProject));
  log('Spectre.Console ' + spectreVersion + ' detected; adding the browser input adapter');
}
const aliasFile = path.join(work, 'shim-alias', 'WasmConsoleAlias.cs');
fs.mkdirSync(path.dirname(aliasFile), { recursive: true });
fs.writeFileSync(aliasFile, '// Added by the demo build: unqualified Console calls use the browser terminal shim.\nglobal using Console = WasmConsole.Shim.ShimConsole;\n');

// Wire the shim into C# programs (alias for ReadKey/Clear/colours) unless they define their own alias.
for (const p of candidates) {
  if (p.lang === 'fs') {
    // F# has no global aliases: point Console.* calls at the shim in the (throwaway) copy of the sources.
    for (const s of p.sources) {
      const t = fs.readFileSync(s, 'utf8');
      const r = t.replace(/(?<![\w.])(?:System\.)?Console\.(?=[A-Z])/g, 'WasmConsole.Shim.ShimConsole.');
      if (r !== t) fs.writeFileSync(s, r);
    }
    const x = fs.readFileSync(p.file, 'utf8').replace(/<\/Project>\s*$/, '  <ItemGroup><ProjectReference Include="' + xmlEscape(shimProject) + '" /></ItemGroup>\n</Project>\n');
    fs.writeFileSync(p.file, x);
    continue;
  }
  if (p.lang !== 'cs') continue;
  for (const s of p.sources) {
    const t = fs.readFileSync(s, 'utf8');
    const r = t.replace(/using\s+static\s+System\.Console\s*;/g, 'using static WasmConsole.Shim.ShimConsole;')
      .replace(/(?<![\w.])(?:global::)?System\.Console\.(?=[A-Z])/g, 'WasmConsole.Shim.ShimConsole.');
    if (r !== t) fs.writeFileSync(s, r);
  }
  if (/using\s+Console\s*=/.test(p.text) || /\bclass\s+Console\b/.test(p.text)) {
    fs.writeFileSync(p.file, fs.readFileSync(p.file, 'utf8').replace(/<\/Project>\s*$/, '  <ItemGroup><ProjectReference Include="' + xmlEscape(shimProject) + '" /></ItemGroup>\n</Project>\n'));
    continue;
  }
  const extra = '\n  <!-- demo build: browser console shim -->\n  <PropertyGroup><LangVersion>latest</LangVersion></PropertyGroup>\n' +
    '  <ItemGroup>\n    <Compile Include="' + xmlEscape(aliasFile) + '" Link="WasmConsoleAlias.cs" />\n' +
    '    <ProjectReference Include="' + xmlEscape(shimProject) + '" />\n  </ItemGroup>\n';
  const x = fs.readFileSync(p.file, 'utf8').replace(/<\/Project>\s*$/, extra + '</Project>\n');
  fs.writeFileSync(p.file, x);
}

// Data files next to each program are mounted at /data/<program>/ (the working directory at start).
function dataFiles(p) {
  const files = walk(p.dir, (f) => /\.(txt|csv|json|xml|dat|md|tsv)$/i.test(f) && !/(launchSettings|\.deps|\.runtimeconfig|packages\.lock|stylecop)/i.test(f) && !/[\\/]Properties[\\/]/.test(f));
  let total = 0;
  return files.filter((f) => { total += fs.statSync(f).size; return total <= maxDataBytes; });
}

const hostDir = path.join(work, 'host');
function writeHost(list) {
  rmrf(hostDir);
  fs.mkdirSync(hostDir, { recursive: true });
  fs.copyFileSync(path.join(here, 'WasmHost', 'Program.cs'), path.join(hostDir, 'Program.cs'));
  const refs = list.map((p) => '    <ProjectReference Include="' + xmlEscape(p.file) + '" />').join('\n');
  fs.writeFileSync(path.join(hostDir, 'DemoHost.csproj'), [
    '<Project Sdk="Microsoft.NET.Sdk.WebAssembly">',
    '  <PropertyGroup>',
    '    <TargetFramework>' + tfm + '</TargetFramework>',
    '    <OutputType>Exe</OutputType>',
    '    <AssemblyName>DemoHost</AssemblyName>',
    '    <Nullable>enable</Nullable>',
    '    <AllowUnsafeBlocks>true</AllowUnsafeBlocks>',
    '    <InvariantGlobalization>true</InvariantGlobalization>',
    '    <UseSystemResourceKeys>false</UseSystemResourceKeys>',
    '    <JsonSerializerIsReflectionEnabledByDefault>true</JsonSerializerIsReflectionEnabledByDefault>',
    '    <TrimMode>partial</TrimMode>',
    '    <SuppressTrimAnalysisWarnings>true</SuppressTrimAnalysisWarnings>',
    '    <ValidateExecutableReferencesMatchSelfContained>false</ValidateExecutableReferencesMatchSelfContained>',
    '    <CompressionEnabled>false</CompressionEnabled>',
    '    <WasmFingerprintAssets>false</WasmFingerprintAssets>',
    '    <WasmFingerprintDotnetJs>false</WasmFingerprintDotnetJs>',
    '    <SatelliteResourceLanguages>en</SatelliteResourceLanguages>',
    '    <WasmEnableThreads>false</WasmEnableThreads>',
    '    <NoWarn>$(NoWarn);NETSDK1138;NETSDK1206;CA1416;IL2026;IL2104</NoWarn>',
    '  </PropertyGroup>',
    '  <ItemGroup>',
    '    <ProjectReference Include="' + xmlEscape(shimProject) + '" />',
    spectreVersion ? '    <ProjectReference Include="' + xmlEscape(spectreProject) + '" />' : '',
    refs,
    '  </ItemGroup>',
    '</Project>', ''].join('\n'));
}

function publish() {
  const res = spawnSync('dotnet', ['publish', path.join(hostDir, 'DemoHost.csproj'), '-c', 'Release', '-nologo', '-v', 'q', '-clp:NoSummary',
    '-p:TreatWarningsAsErrors=false', '-p:MSBuildTreatWarningsAsErrors=false', '-p:RunAnalyzers=false', '-p:EnforceCodeStyleInBuild=false',
    '-p:GenerateDocumentationFile=false', '-p:ErrorOnDuplicatePublishOutputFiles=false', '-p:RestoreIgnoreFailedSources=true', '-p:NuGetAudit=false', '-p:DemoTargetFramework=' + tfm, ...(spectreVersion ? ['-p:SpectreConsoleVersion=' + spectreVersion] : []), '-p:UseAppHost=false', '-p:IsPackable=false'],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' } });
  return { ok: res.status === 0, output: (res.stdout || '') + (res.stderr || '') };
}

let built = null;
for (let attempt = 1; attempt <= 8 && candidates.length; attempt++) {
  writeHost(candidates);
  log('publish attempt ' + attempt + ' with ' + candidates.length + ' programs');
  const r = publish();
  if (r.ok) { built = candidates; break; }
  const errors = r.output.split(/\r?\n/).filter((l) => /\berror\b/i.test(l));
  const failing = new Set();
  for (const l of errors) {
    const m = l.match(/\[([^\]]+\.(?:cs|fs)proj)(?:::[^\]]*)?\]\s*$/);
    if (m) failing.add(path.resolve(m[1]));
  }
  console.log(errors.slice(0, 15).join('\n'));
  const hostFailing = [...failing].some((f) => /DemoHost\.csproj$/i.test(f) || /WasmConsole\.Shim/i.test(f));
  const drop = candidates.filter((p) => failing.has(path.resolve(p.file)) || [...closure(p)].some((q) => failing.has(path.resolve(q.file))));
  if (!drop.length) {
    if (hostFailing && candidates.length > 1) {
      // Unknown culprit (e.g. duplicate output files): bisect by dropping the last half.
      const half = candidates.splice(Math.ceil(candidates.length / 2));
      half.forEach((p) => skipped.push({ project: rel(p.file), reason: 'host build failed with it (bisected)' }));
      continue;
    }
    console.error(r.output.slice(-4000));
    break;
  }
  for (const p of drop) skipped.push({ project: rel(p.file), reason: 'build failed: ' + (errors.find((l) => l.includes(path.basename(p.file)))?.replace(/^.*error /, '').slice(0, 160) || 'dependency failed') });
  candidates = candidates.filter((p) => !drop.includes(p));
}
if (!built) { console.error('Build failed for ' + repo); process.exit(1); }

const wwwroot = path.join(hostDir, 'bin', 'Release', tfm, 'publish', 'wwwroot');
const framework = path.join(wwwroot, '_framework');
if (!fs.existsSync(path.join(framework, 'dotnet.js'))) { console.error('dotnet.js missing in ' + framework); process.exit(1); }
rmrf(path.join(out, '_framework'));
fs.mkdirSync(out, { recursive: true });
copyDir(framework, path.join(out, '_framework'));
for (const f of walk(path.join(out, '_framework'), (p) => /\.(br|gz|pdb)$/.test(p))) fs.rmSync(f);

// Data files next to each program are served from files/<program>/ and written into the in-memory
// file system at /data/<program>/ (the working directory) before the program starts.
rmrf(path.join(out, 'files'));
const programs = built.map((p) => {
  const files = dataFiles(p).map((f) => {
    const relPath = path.relative(p.dir, f).split(path.sep).join('/');
    const dest = path.join(out, 'files', p.name, relPath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(f, dest);
    return relPath;
  });
  const r = rel(p.file);
  const dirRel = rel(p.dir);
  const main = p.sources.find((s) => /Program\.(cs|fs)$/i.test(s)) || p.sources[p.sources.length - 1];
  return {
    id: p.name,
    title: dirRel === '' ? p.name : dirRel,
    project: r,
    language: p.lang === 'fs' ? 'F#' : 'C#',
    usesInput: /ReadLine|ReadKey|Prompt|stdin\.ReadLine|Console\.Read\b/.test(p.text),
    files,
    args: programArgs[p.name] || [],
    sourceUrl: 'https://github.com/antomys/' + repo + '/blob/' + branch + '/' + (main ? rel(main) : r).split('/').map(encodeURIComponent).join('/'),
  };
}).sort((a, b) => a.title.localeCompare(b.title, 'en', { numeric: true }));
let bytes = 0;
for (const f of walk(path.join(out, '_framework'), () => true)) bytes += fs.statSync(f).size;
fs.writeFileSync(path.join(out, 'programs.json'), JSON.stringify({ engine: 'dotnet', framework: tfm, programs, skipped: skipped.sort((a, b) => a.project.localeCompare(b.project)) }, null, 2) + '\n');
log('built ' + programs.length + ' programs, runtime ' + (bytes / 1048576).toFixed(1) + ' MiB');
