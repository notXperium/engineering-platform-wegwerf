// Zeiten: Hash-Durchsatz, Erstindex, Abgleich beim Start (nichts geändert / 20 umbenannt).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { Fx, mkTmp, rng, content } from './fixtures.ts';
import { HashPool, type Algo } from '../src/hasher.ts';
import { initialIndex, startupReconcile, applyResult, scanDir } from '../src/disk.ts';
import type { Artifact } from '../src/types.ts';

const require = createRequire(import.meta.url);
const MB = 1024 * 1024;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const r1 = (x: number) => Math.round(x * 10) / 10;

/** Seiten-Cache leeren, wenn möglich (Linux: drop_caches, macOS: purge). Windows: nicht möglich. */
export function dropCaches(): string | null {
  try {
    if (process.platform === 'linux') {
      execSync('sync');
      try { fs.writeFileSync('/proc/sys/vm/drop_caches', '3'); return 'drop_caches'; } catch { /* kein root */ }
      execSync('echo 3 | sudo -n tee /proc/sys/vm/drop_caches > /dev/null', { stdio: 'ignore' });
      return 'sudo drop_caches';
    }
    if (process.platform === 'darwin') { execSync('sync && sudo -n purge', { stdio: 'ignore' }); return 'purge'; }
  } catch { /* nicht möglich */ }
  return null;
}

export async function hashBench(workers: number) {
  const out: Record<string, unknown> = {};
  // 1) reine CPU, Hauptthread, 256 MB im Speicher
  const buf = content(4242, 256 * MB);
  const cpu: Record<string, number> = {};
  const runMem = async (name: string, f: () => void) => {
    f(); // Aufwärmen (kleiner Teil reicht nicht für WASM-Init, daher ganz)
    const t = performance.now(); f(); cpu[name] = r1(256 / ((performance.now() - t) / 1000));
  };
  const chunked = (upd: (b: Buffer) => void) => { for (let o = 0; o < buf.length; o += MB) upd(buf.subarray(o, o + MB)); };
  await runMem('sha256', () => { const h = createHash('sha256'); chunked((b) => h.update(b)); h.digest('hex'); });
  await runMem('sha1', () => { const h = createHash('sha1'); chunked((b) => h.update(b)); h.digest('hex'); });
  const { Blake3Hasher } = require('@napi-rs/blake-hash');
  await runMem('blake3 (napi, nativ)', () => { const h = new Blake3Hasher(); chunked((b) => h.update(b)); h.digest('hex'); });
  const hw = await import('hash-wasm');
  const b3 = await hw.createBLAKE3(); const x128 = await hw.createXXHash128(); const x3 = await hw.createXXHash3();
  await runMem('blake3 (hash-wasm)', () => { b3.init(); chunked((b) => b3.update(b)); b3.digest('hex'); });
  await runMem('xxh128 (hash-wasm)', () => { x128.init(); chunked((b) => x128.update(b)); x128.digest('hex'); });
  await runMem('xxh3-64 (hash-wasm)', () => { x3.init(); chunked((b) => x3.update(b)); x3.digest('hex'); });
  out.memoryMBps = cpu;

  // 2) gestreamt aus Datei (warmer Cache), ein Worker, eine 256-MB-Datei
  const dir = mkTmp('hb-');
  const big = path.join(dir, 'big.bin');
  fs.writeFileSync(big, buf);
  const single: Record<string, number> = {};
  const pool1 = new HashPool(1);
  for (const algo of ['sha256', 'blake3', 'blake3-wasm', 'xxh128-wasm', 'xxh3-wasm'] as Algo[]) {
    await pool1.hash(big, algo);
    const t = performance.now(); await pool1.hash(big, algo); single[algo] = r1(256 / ((performance.now() - t) / 1000));
  }
  await pool1.close();
  out.streamSingleFileMBps = single;

  // 3) parallel: 8 Dateien à 64 MB, Pool mit n Workern
  const files: string[] = [];
  for (let i = 0; i < 8; i++) { const f = path.join(dir, `p${i}.bin`); fs.writeFileSync(f, content(500 + i, 64 * MB)); files.push(f); }
  const par: Record<string, number> = {};
  for (const n of [1, 2, workers].filter((v, i, a) => a.indexOf(v) === i)) {
    const pool = new HashPool(n);
    for (const algo of ['sha256', 'blake3'] as Algo[]) {
      await Promise.all(files.map((f) => pool.hash(f, algo)));
      const t = performance.now(); await Promise.all(files.map((f) => pool.hash(f, algo)));
      par[`${algo} x${n}`] = r1(512 / ((performance.now() - t) / 1000));
    }
    await pool.close();
  }
  out.parallel8x64MBps = par;
  // 4) kalter Cache, wenn möglich
  const how = dropCaches();
  if (how) {
    const pool = new HashPool(workers);
    const t = performance.now(); await Promise.all(files.map((f) => pool.hash(f, 'sha256')));
    out.coldParallelSha256MBps = r1(512 / ((performance.now() - t) / 1000));
    out.coldMethod = how;
    await pool.close();
  } else out.coldMethod = 'nicht möglich';
  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}

/** Bestand: 2.000 Dateien, ~1 GB (7 große: 2×200, 2×100, 3×50 MB; Rest log-normal verteilt). */
function makeDataset(root: string, seed = 7) {
  const r = rng(seed);
  const fx = new Fx(root);
  const big = [200, 200, 100, 100, 50, 50, 50].map((m) => m * MB);
  const nSmall = 2000 - big.length;
  const target = 1024 * MB - big.reduce((a, b) => a + b, 0);
  const gauss = () => { const u = Math.max(r(), 1e-9), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  let sizes = Array.from({ length: nSmall }, () => Math.exp(gauss() * 1.2));
  const scale = target / sizes.reduce((a, b) => a + b, 0);
  sizes = sizes.map((s) => Math.max(200, Math.round(s * scale)));
  const dirs: string[] = [];
  for (let i = 0; i < 20; i++) for (let j = 0; j < 3; j++) dirs.push(`bereich${i}/ordner${j}`);
  const paths: string[] = [];
  const t0 = performance.now();
  big.forEach((s, i) => { const p = `cad/gross-${i}.step`; fx.write(p, content(10_000 + i, s)); paths.push(p); });
  sizes.forEach((s, i) => { const p = `${dirs[i % dirs.length]}/datei-${i}.${['pdf', 'jpg', 'step', 'txt', 'docx'][i % 5]}`; fx.write(p, content(20_000 + i, s)); paths.push(p); });
  return { fx, paths, bytes: big.reduce((a, b) => a + b, 0) + sizes.reduce((a, b) => a + b, 0), writeMs: performance.now() - t0 };
}

export async function startupPerf(workers: number) {
  const root = mkTmp('perf-');
  const ds = makeDataset(root);
  const out: Record<string, unknown> = { files: ds.paths.length, totalMB: r1(ds.bytes / MB), writeMs: Math.round(ds.writeMs), workers };
  await new Promise((r) => setTimeout(r, 600));
  const pool = new HashPool(workers);

  // (c) Erstlauf warm (Dateien gerade geschrieben -> im Seiten-Cache)
  let idx = await initialIndex(root, pool, { settleMs: 0 });
  out.firstRunWarm = { ms: Math.round(idx.totalMs), scanMs: Math.round(idx.scanMs), hashMs: Math.round(idx.hash.ms), MBps: r1(ds.bytes / MB / (idx.hash.ms / 1000)) };
  let store: Artifact[] = idx.value;
  const how = dropCaches();
  out.coldMethod = how ?? 'nicht möglich';
  if (how) {
    idx = await initialIndex(root, pool, { settleMs: 0 });
    out.firstRunCold = { ms: Math.round(idx.totalMs), scanMs: Math.round(idx.scanMs), hashMs: Math.round(idx.hash.ms), MBps: r1(ds.bytes / MB / (idx.hash.ms / 1000)) };
    store = idx.value;
  }

  // (a) nichts geändert
  const runsA: number[] = [];
  const scans: number[] = [];
  for (let i = 0; i < 5; i++) {
    const r = await startupReconcile(root, store, pool);
    if (r.value.unchanged.length !== store.length) throw new Error('a: nicht alles unverändert');
    runsA.push(r.totalMs); scans.push(r.scanMs);
  }
  out.unchangedWarm = { medianMs: r1(median(runsA)), maxMs: r1(Math.max(...runsA)), scanMedianMs: r1(median(scans)) };
  if (how) {
    dropCaches();
    const r = await startupReconcile(root, store, pool);
    out.unchangedCold = { ms: r1(r.totalMs), scanMs: r1(r.scanMs) };
  }

  // (b) 20 umbenannt/verschoben, davon 2 große
  const doMoves = (tag: string, bigOnes: string[]) => {
    const small = ds.paths.filter((p) => !p.startsWith('cad/'));
    const r = rng(tag.length * 31);
    const moves: [string, string][] = [];
    for (const b of bigOnes) moves.push([b, b.replace('cad/', `cad/${tag}-`)]);
    while (moves.length < 20) {
      const p = small[Math.floor(r() * small.length)];
      if (moves.some((m) => m[0] === p)) continue;
      const to = moves.length % 2 ? `verschoben-${tag}/${path.posix.basename(p)}` : p.replace('datei-', `${tag}-datei-`);
      moves.push([p, to]);
    }
    for (const [a, b] of moves) ds.fx.rename(a, b);
    for (const m of moves) ds.paths[ds.paths.indexOf(m[0])] = m[1];
    return moves;
  };
  const checkMoves = (res: Awaited<ReturnType<typeof startupReconcile>>, moves: [string, string][]) => {
    const ok = moves.every(([, b]) => res.value.renamed.some((x) => x.to === b));
    return { ok, renamed: res.value.renamed.length, questions: res.value.questions.length, missing: res.value.missing.length };
  };
  {
    const moves = doMoves('w', ['cad/gross-0.step', 'cad/gross-1.step']);
    await new Promise((r) => setTimeout(r, 10));
    const res = await startupReconcile(root, store, pool, { settleMs: 0 });
    out.renamed20Warm = { ms: r1(res.totalMs), scanMs: r1(res.scanMs), hashMs: r1(res.hash.ms), hashedFiles: res.hash.files, hashedMB: r1(res.hash.bytes / MB), ...checkMoves(res, moves) };
    store = applyResult(store, res.value);
  }
  if (how) {
    const moves = doMoves('k', ['cad/w-gross-0.step', 'cad/w-gross-1.step']);
    dropCaches();
    const res = await startupReconcile(root, store, pool, { settleMs: 0 });
    out.renamed20Cold = { ms: r1(res.totalMs), scanMs: r1(res.scanMs), hashMs: r1(res.hash.ms), hashedFiles: res.hash.files, hashedMB: r1(res.hash.bytes / MB), ...checkMoves(res, moves) };
    store = applyResult(store, res.value);
  }
  // Kosten eines vollständigen stat-Laufs (für Live-Strategie "full")
  const fs0 = performance.now(); await scanDir(root); out.fullStatScanMs = r1(performance.now() - fs0);
  await pool.close();
  fs.rmSync(root, { recursive: true, force: true });
  return out;
}

export function machineInfo() {
  const cpus = os.cpus();
  return { platform: process.platform, arch: process.arch, release: os.release(), node: process.version, cpu: cpus[0]?.model, cores: cpus.length, availableParallelism: os.availableParallelism(), memGB: Math.round(os.totalmem() / 1024 ** 3), tmpdir: os.tmpdir() };
}
