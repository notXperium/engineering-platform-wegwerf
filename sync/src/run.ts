// Führt alle Szenarien gegen ein oder mehrere Remotes aus und schreibt das Ergebnis als JSON.
//
//   node src/run.ts --remote file --out results/linux-local.json
//   node src/run.ts --remote file,github --out results/ubuntu.json      (GitHub: braucht SPIKE_GH_TOKEN oder einen Proxy, der anmeldet)
//   node src/run.ts --remote file --only 08,09                          (einzelne Szenarien)
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { benchMerge3 } from './bench-merge3.ts';
import { distinctGeneratedBytes } from './fixtures.ts';
import { type Auth, Git, dugiteGitBinary, dugiteGitDir } from './gitx.ts';
import { Ctx, Engine, type RemoteMode, type RunEnv, type ScenarioResult, Skip, dirSize } from './harness.ts';
import { SCENARIOS } from './scenarios.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(here, '..');

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string): boolean => process.argv.includes(`--${name}`);

const osTag = process.env.SPIKE_OS_TAG ?? ({ linux: 'linux', darwin: 'macos', win32: 'windows' } as Record<string, string>)[process.platform] ?? process.platform;
const runId = (process.env.SPIKE_RUN_ID ?? `local${Date.now().toString(36)}`).replace(/[^A-Za-z0-9_-]/g, '-');
const modes = (arg('remote') ?? 'file').split(',').filter(Boolean) as RemoteMode[];
const only = arg('only')?.split(',');
const outFile = arg('out');
const token = process.env.SPIKE_GH_TOKEN ?? '';
const githubRepo = process.env.SPIKE_GH_REPO ?? 'notXperium/engineering-platform-wegwerf';
const githubUrl = `https://github.com/${githubRepo}.git`;

async function tmpRoot(): Promise<string> {
  const base = process.env.SPIKE_TMP ?? process.env.RUNNER_TEMP ?? os.tmpdir();
  // echten Pfad nehmen: unter macOS ist /var ein Verweis, unter Windows kann der Temp-Pfad eine 8.3-Kurzform sein
  const real = await fs.realpath(base).catch(() => base);
  return fs.mkdtemp(path.join(real, 'spike-sync-'));
}

async function rmrf(dir: string): Promise<void> {
  // LFS-Objekte und Git-Objekte sind schreibgeschützt; fs.rm kommt damit zurecht, braucht unter Windows aber manchmal einen zweiten Anlauf
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
}

/** Versionen, Größe und Eigenheiten der mitgelieferten Git-Umgebung. */
async function environmentInfo(git: Git, scratch: string): Promise<Record<string, unknown>> {
  const gitDir = dugiteGitDir();
  const dugitePkg = JSON.parse(await fs.readFile(path.join(projectDir, 'node_modules', 'dugite', 'package.json'), 'utf8')) as { version: string };
  const total = await dirSize(path.join(projectDir, 'node_modules', 'dugite'));
  const embedded = await dirSize(gitDir);
  const parts: Record<string, number> = {};
  for (const e of await fs.readdir(gitDir, { withFileTypes: true })) {
    if (e.isDirectory()) parts[e.name] = (await dirSize(path.join(gitDir, e.name))).bytes;
  }
  // die größten Einzeldateien: zeigt, was sich beim Verpacken einsparen ließe
  const big: Array<{ file: string; bytes: number }> = [];
  const walk = async (d: string): Promise<void> => {
    for (const e of await fs.readdir(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) await walk(full);
      else {
        const st = await fs.lstat(full);
        if (st.size > 3_000_000) big.push({ file: path.relative(gitDir, full).split(path.sep).join('/'), bytes: st.size });
      }
    }
  };
  await walk(gitDir);
  big.sort((a, b) => b.bytes - a.bytes);
  const lfsExe = (await git.out(['--exec-path'], scratch)).trim();
  // Dateien des Git Credential Manager (eigene .NET-Laufzeit und Oberfläche) – am Namen erkannt, daher ungefähr
  const GCM = /^(git-credential-manager|gcmcore|GitCredentialManager|Microsoft\.|System\.|Avalonia|Atlassian|GitHub\.|GitLab\.|MicroCom|Tmds|SkiaSharp|HarfBuzzSharp|libSkiaSharp|libHarfBuzzSharp|libcoreclr|libclrjit|libclrgc|libhostfxr|libhostpolicy|libmscordaccore|libmscordbi|libSystem\.|createdump|av_libglesv2|mscorlib|netstandard|WindowsBase|coreclr|clrjit|hostfxr|hostpolicy|Azure\.|Polly|Newtonsoft)/i;
  let gcm = 0;
  const walkGcm = async (d: string): Promise<void> => {
    for (const e of await fs.readdir(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) await walkGcm(full);
      else if (GCM.test(e.name)) gcm += (await fs.lstat(full)).size;
    }
  };
  await walkGcm(gitDir);
  const sys = await git.run(['config', '--system', '--list', '--show-origin'], scratch, { ok: [0, 1, 128], quiet: true, env: { GIT_CONFIG_NOSYSTEM: undefined } });
  const effective = await git.run(['config', '--list', '--show-origin'], scratch, { quiet: true });
  return {
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    osVersion: os.version(),
    cpus: os.cpus().length,
    cpuModel: os.cpus()[0]?.model ?? '',
    node: process.version,
    dugite: dugitePkg.version,
    git: (await git.out(['--version'], scratch)).replace('git version ', ''),
    gitLfs: (await git.out(['lfs', 'version'], scratch)).trim(),
    gitBinary: path.relative(projectDir, dugiteGitBinary()).split(path.sep).join('/'),
    execPath: path.relative(projectDir, lfsExe).split(path.sep).join('/'),
    dugiteInstallBytes: total.bytes,
    dugiteInstallFiles: total.files,
    embeddedGitBytes: embedded.bytes,
    embeddedGitParts: parts,
    largestFiles: big.slice(0, 8),
    credentialManagerBytesApprox: gcm,
    buildOptions: (await git.out(['version', '--build-options'], scratch)).split('\n'),
    systemConfigShippedByDugite: git.redact(sys.stdout).split('\n').filter(Boolean).map((l) => l.replace(gitDir, '<dugite>/git').replace(gitDir.split(path.sep).join('/'), '<dugite>/git')),
    effectiveConfigOfTheApp: git.redact(effective.stdout).split('\n').filter(Boolean).map((l) => l.replace(/^file:[^\t]*gitconfig\t/, 'app:\t').replace(gitDir.split(path.sep).join('/'), '<dugite>/git')),
  };
}

async function runMode(mode: RemoteMode): Promise<Record<string, unknown>> {
  const root = await tmpRoot();
  const appDir = path.join(root, 'app');
  let auth: Auth | undefined;
  if (mode === 'github' && token) auth = { method: 'extraheader', urlPrefix: 'https://github.com/', username: 'x-access-token', token };
  const git = new Git({ appDir, auth });
  if (token) git.addSecret(token);
  await git.setup();
  git.label(root, '<tmp>');
  const engine = new Engine(git);
  const env: RunEnv = { mode, osTag, runId, root, git, engine, createdBranches: [], shared: {}, hasToken: !!token };
  if (mode === 'github') env.githubUrl = githubUrl;
  const started = Date.now();
  const results: ScenarioResult[] = [];
  let info: Record<string, unknown> = {};
  try {
    info = await environmentInfo(git, root);
    for (const sc of SCENARIOS) {
      if (only && !only.includes(sc.id)) continue;
      const ctx = new Ctx(env, sc.id, sc.title);
      const t0 = performance.now();
      const calls0 = git.log.length;
      try {
        if (sc.modes && !sc.modes.includes(mode)) throw new Skip(sc.skipReason ?? `nur für ${sc.modes.join(', ')}`);
        await sc.run(ctx);
      } catch (e) {
        if (e instanceof Skip) {
          ctx.result.status = 'skip';
          ctx.result.skipReason = e.message;
        } else {
          ctx.result.status = 'fail';
          ctx.result.error = git.redact(e instanceof Error ? (e.stack ?? e.message) : String(e));
        }
      }
      ctx.result.durationMs = Math.round(performance.now() - t0);
      ctx.result.gitCalls = git.log.length - calls0;
      results.push(ctx.result);
      const mark = ctx.result.status === 'pass' ? 'OK  ' : ctx.result.status === 'skip' ? 'SKIP' : 'FAIL';
      console.log(`[${mode}] ${mark} ${sc.id} ${sc.title}  (${ctx.result.durationMs} ms, ${ctx.result.gitCalls} Git-Aufrufe)`);
      if (ctx.result.status === 'fail') {
        for (const c of ctx.result.checks.filter((x) => !x.ok)) console.log(`         ✗ ${c.name}  ${c.detail === undefined ? '' : JSON.stringify(c.detail).slice(0, 600)}`);
        if (ctx.result.error) console.log(`         Fehler: ${ctx.result.error.split('\n').slice(0, 12).join('\n         ')}`);
      }
    }
  } finally {
    // Testzweige im Remote wieder löschen
    if (mode === 'github' && env.createdBranches.length > 0 && !flag('keep')) {
      const scratch = path.join(root, 'cleanup');
      await fs.mkdir(scratch, { recursive: true });
      await git.run(['init', '-q'], scratch, { quiet: true });
      const refs = [...new Set(env.createdBranches)].map((b) => `:refs/heads/${b}`);
      const r = await git.run(['push', '-q', githubUrl, ...refs], scratch, { ok: [0, 1, 128], quiet: true });
      if (r.exitCode !== 0) {
        // einzelne Zweige gab es evtl. nie: einzeln löschen und Fehler hinnehmen
        for (const ref of refs) await git.run(['push', '-q', githubUrl, ref], scratch, { ok: [0, 1, 128], quiet: true });
      }
      const left = await git.run(['ls-remote', '--heads', githubUrl, `synctest/${runId}-${osTag}/*`], scratch, { ok: [0, 1, 128], quiet: true });
      console.log(`[${mode}] Testzweige gelöscht; übrig: ${left.stdout.trim() === '' ? 'keine' : left.stdout.trim().split('\n').length}`);
    }
    if (!flag('keep')) await rmrf(root);
    else console.log(`[${mode}] Ordner bleibt stehen: ${root}`);
  }
  // Über den ganzen Lauf: nie wurde ein Push erzwungen
  const forced = git.log.filter((c) => /^git push\b/.test(c.cmd) && /(\s--force\b|\s-f\b|\s\+refs|\s--force-with-lease\b|\s--mirror\b)/.test(c.cmd));
  return {
    mode,
    remote: mode === 'github' ? githubUrl : 'file:// (bare-Repository im Temp-Ordner)',
    auth: mode === 'github' ? (token ? 'Token über http.extraheader (Umgebung)' : 'kein Token; Anmeldung durch den Proxy der Sitzung') : 'keine',
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    gitCalls: git.log.length,
    http429Retries: git.count429,
    forcedPushes: forced.length,
    distinctLfsBytesGenerated: distinctGeneratedBytes(),
    environment: info,
    scenarios: results,
  };
}

function propertyTests(): Record<string, unknown> {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['--test', 'test/merge3.test.ts', 'test/merge3.prop.test.ts', 'test/portable.test.ts'], { cwd: projectDir, encoding: 'utf8', env: { ...process.env, SPIKE_FC_RUNS: process.env.SPIKE_FC_RUNS ?? '300' } });
  const num = (label: string): number => Number(new RegExp(`^# ${label} (\\d+)`, 'm').exec(r.stdout)?.[1] ?? new RegExp(`^ℹ ${label} (\\d+)`, 'm').exec(r.stdout)?.[1] ?? -1);
  return { exitCode: r.status, tests: num('tests'), pass: num('pass'), fail: num('fail'), runsPerProperty: Number(process.env.SPIKE_FC_RUNS ?? '300'), durationMs: Date.now() - t0 };
}

function printTable(byMode: Array<Record<string, unknown>>): void {
  const ids = SCENARIOS.filter((s) => !only || only.includes(s.id));
  const cell = (r: ScenarioResult | undefined): string => {
    if (!r) return '–';
    const t = r.durationMs >= 1000 ? `${(r.durationMs / 1000).toFixed(1)} s` : `${r.durationMs} ms`;
    return `${r.status === 'pass' ? 'bestanden' : r.status === 'skip' ? 'entfällt' : 'NICHT BESTANDEN'} (${t})`;
  };
  console.log('');
  console.log(`Ergebnis ${osTag} (${process.platform}/${process.arch}), Lauf ${runId}`);
  console.log(['Szenario'.padEnd(46), ...byMode.map((m) => String(m.mode).padEnd(26))].join(' | '));
  console.log('-'.repeat(46 + byMode.length * 29));
  for (const s of ids) {
    const cells = byMode.map((m) => cell((m.scenarios as ScenarioResult[]).find((r) => r.id === s.id)).padEnd(26));
    console.log([`${s.id} ${s.title}`.slice(0, 46).padEnd(46), ...cells].join(' | '));
  }
  console.log('');
}

async function main(): Promise<void> {
  const started = new Date();
  console.log(`Sync-Versuch: ${osTag}, Remotes: ${modes.join(', ')}, Lauf ${runId}`);
  const props = flag('skip-tests') ? { skipped: true } : propertyTests();
  console.log(`Eigenschaftstests merge3: ${JSON.stringify(props)}`);
  const bench = benchMerge3();
  console.log(`merge3 mit ${bench.objects} Objekten + ${bench.links} Verknüpfungen: Median ${bench.totalMs.median} ms, p95 ${bench.totalMs.p95} ms (Ziel < ${bench.targetMs} ms)`);
  const byMode: Array<Record<string, unknown>> = [];
  for (const mode of modes) byMode.push(await runMode(mode));
  printTable(byMode);
  const all = byMode.flatMap((m) => m.scenarios as ScenarioResult[]);
  const failed = all.filter((r) => r.status === 'fail');
  const output = {
    spike: 'sync',
    os: osTag,
    runId,
    githubRun: process.env.GITHUB_RUN_ID ? { id: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT, sha: process.env.GITHUB_SHA, runner: process.env.RUNNER_OS, image: process.env.ImageOS, imageVersion: process.env.ImageVersion } : undefined,
    startedAt: started.toISOString(),
    finishedAt: new Date().toISOString(),
    summary: { pass: all.filter((r) => r.status === 'pass').length, fail: failed.length, skip: all.filter((r) => r.status === 'skip').length },
    merge3: { bench, propertyTests: props },
    modes: byMode,
  };
  if (outFile) {
    const target = path.resolve(process.cwd(), outFile);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, JSON.stringify(output, null, 2) + '\n');
    console.log(`Ergebnis geschrieben: ${outFile}`);
  }
  if (failed.length > 0 || (props as { fail?: number }).fail || !bench.withinTarget) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 2;
});
