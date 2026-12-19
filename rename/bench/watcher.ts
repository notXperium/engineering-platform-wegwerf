// Verhalten von @parcel/watcher und Live-Latenz; Datei-ID-Studie; Laufwerkswechsel.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Fx, mkTmp, content, kicadProject, writeProject } from './fixtures.ts';
import { HashPool } from '../src/hasher.ts';
import { initialIndex, startupReconcile } from '../src/disk.ts';
import { LiveReconciler } from '../src/live.ts';
import { toKey } from '../src/paths.ts';

const require = createRequire(import.meta.url);
const watcher = require('@parcel/watcher') as typeof import('@parcel/watcher');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const r1 = (x: number) => Math.round(x * 10) / 10;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };

/** Rohereignisse für typische Operationen, jeweils isoliert. */
export async function eventCatalogue() {
  const out: Record<string, unknown> = {};
  const ops: [string, (fx: Fx) => void, (fx: Fx) => void][] = [
    ['Umbenennen', (fx) => fx.file('a/x.pdf', 1), (fx) => fx.rename('a/x.pdf', 'a/y.pdf')],
    ['Verschieben', (fx) => { fx.file('a/x.pdf', 1); fx.write('b/.keep', 'k'); }, (fx) => fx.rename('a/x.pdf', 'b/x.pdf')],
    ['Groß/klein', (fx) => fx.file('a/Teil.STEP', 1), (fx) => fx.rename('a/Teil.STEP', 'a/teil.step')],
    ['Sicheres Speichern', (fx) => fx.file('a/x.docx', 1), (fx) => fx.safeSave('a/x.docx', content(2, 3000))],
    ['Sicheres Speichern + .bak', (fx) => fx.file('a/x.docx', 1), (fx) => fx.safeSave('a/x.docx', content(2, 3000), true)],
    ['Ordner umbenennen (10 Dateien)', (fx) => { for (let i = 0; i < 10; i++) fx.file(`a/s/f${i}.txt`, i); }, (fx) => fx.rename('a/s', 'a/t')],
    ['Ändern (anhängen)', (fx) => fx.file('a/x.csv', 1), (fx) => fx.append('a/x.csv', 'z')],
    ['Kopieren', (fx) => fx.file('a/x.pdf', 1), (fx) => fx.copy('a/x.pdf', 'a/x2.pdf')],
    ['Löschen', (fx) => fx.file('a/x.pdf', 1), (fx) => fx.rm('a/x.pdf')],
    ['Neu', (fx) => fx.write('a/.keep', 'k'), (fx) => fx.file('a/neu.pdf', 3)],
  ];
  for (const [name, setup, act] of ops) {
    const root = mkTmp('evc-');
    const fx = new Fx(root);
    setup(fx);
    const evs: { dt: number; type: string; path: string }[] = [];
    let t0 = 0;
    const sub = await watcher.subscribe(root, (_e, es) => { const t = performance.now(); for (const e of es) evs.push({ dt: r1(t - t0), type: e.type, path: toKey(root, e.path) }); });
    await sleep(300);
    evs.length = 0;
    t0 = performance.now();
    act(fx);
    await sleep(1500);
    await sub.unsubscribe();
    out[name] = evs;
    fs.rmSync(root, { recursive: true, force: true });
  }
  return out;
}

/** 1.000 Umbenennungen auf einmal: Rohereignisse zählen + Ende-zu-Ende mit LiveReconciler. */
export async function burst(pool: HashPool, n = 1000) {
  const out: Record<string, unknown> = {};
  // a) roh
  {
    const root = mkTmp('burst-');
    const fx = new Fx(root);
    for (let i = 0; i < n; i++) fx.write(`d/f${i}.txt`, `inhalt ${i}`);
    const evs: { t: number; type: string; key: string }[] = [];
    const errs: string[] = [];
    let calls = 0;
    const sub = await watcher.subscribe(root, (e, es) => { calls++; if (e) errs.push(String(e)); const t = performance.now(); for (const x of es) evs.push({ t, type: x.type, key: toKey(root, x.path) }); });
    await sleep(300);
    evs.length = 0; calls = 0;
    const t0 = performance.now();
    for (let i = 0; i < n; i++) fx.rename(`d/f${i}.txt`, `d/g${i}.txt`);
    const tEnd = performance.now();
    await sleep(3000);
    await sub.unsubscribe();
    const del = new Set(evs.filter((e) => e.type === 'delete').map((e) => e.key));
    const cre = new Set(evs.filter((e) => e.type === 'create').map((e) => e.key));
    let missDel = 0, missCre = 0;
    for (let i = 0; i < n; i++) { if (!del.has(`d/f${i}.txt`)) missDel++; if (!cre.has(`d/g${i}.txt`)) missCre++; }
    out.raw = {
      renames: n, renameLoopMs: r1(tEnd - t0), events: evs.length, callbacks: calls, errors: errs,
      missingDeleteEvents: missDel, missingCreateEvents: missCre,
      firstEventMs: evs.length ? r1(evs[0].t - t0) : null, lastEventMs: evs.length ? r1(evs[evs.length - 1].t - t0) : null,
    };
    fs.rmSync(root, { recursive: true, force: true });
  }
  // b) Ende-zu-Ende: alle n als umbenannt erkannt?
  for (const strategy of ['region', 'full'] as const) {
    const root = mkTmp('burst2-');
    const fx = new Fx(root);
    for (let i = 0; i < n; i++) fx.write(`d/f${i}.txt`, `inhalt ${i} ${'x'.repeat(i % 50)}`);
    const idx = await initialIndex(root, pool, { settleMs: 0 });
    const lr = new LiveReconciler(root, idx.value, pool, { strategy });
    await lr.start();
    await sleep(300);
    const t0 = performance.now();
    for (let i = 0; i < n; i++) fx.rename(`d/f${i}.txt`, `d/g${i}.txt`);
    const tEnd = performance.now();
    const idle = await lr.idle(1000, 30000, tEnd);
    await lr.stop();
    const vs = [...lr.verdicts.values()];
    const ok = idx.value.filter((a) => { const v = lr.verdicts.get(a.id); return v?.status === 'renamed' && v.path === a.members[0].path.replace('/f', '/g'); }).length;
    out[`endToEnd_${strategy}`] = {
      idle, renamedCorrect: ok, of: n, wrong: vs.filter((v) => v.status === 'renamed').length - ok,
      questions: vs.filter((v) => v.status === 'question').length, missing: vs.filter((v) => v.status === 'missing').length,
      doneAfterMs: vs.length ? r1(Math.max(...vs.map((v) => v.t)) - tEnd) : null, batches: lr.batches.length, retried: lr.retriedBatches, errors: lr.errors,
      loopMs: r1(tEnd - t0),
    };
    fs.rmSync(root, { recursive: true, force: true });
  }
  return out;
}

/** Latenz: Umbenennen -> fertige Zuordnung, in einem Bestand von 2.000 kleinen Dateien (+ eine 200-MB-Datei). */
export async function latency(pool: HashPool, bigMB = 200) {
  const out: Record<string, unknown> = {};
  const root = mkTmp('lat-');
  const fx = new Fx(root);
  for (let i = 0; i < 2000; i++) fx.file(`b${i % 40}/f${i}.pdf`, i, 1000 + (i % 7) * 1000);
  fx.write('gross/modell.step', content(9999, bigMB * 1024 * 1024));
  for (let i = 0; i < 100; i++) fx.file(`ordner/teil${i}.pdf`, 5000 + i, 3000);
  const idx = await initialIndex(root, pool, { settleMs: 0 });
  const rawDelay: number[] = [];
  for (const strategy of ['region', 'full'] as const) {
    for (const quietMs of strategy === 'region' ? [50, 150, 300] : [150]) {
      const lr = new LiveReconciler(root, idx.value, pool, { strategy, quietMs });
      await lr.start();
      await sleep(300);
      const small: number[] = [];
      for (let k = 0; k < 10; k++) {
        const i = k * 37;
        const from = `b${i % 40}/f${i}.pdf`;
        const to = `b${(i + 1) % 40}/f${i}-${strategy}${quietMs}.pdf`;
        const id = idx.value.find((a) => a.members[0].path === from)?.id ?? lr.store.find((a) => a.members[0].path === from)!.id;
        lr.rawEvents.length = 0;
        const t0 = performance.now();
        fx.rename(from, to);
        while (performance.now() - t0 < 5000 && !(lr.verdicts.get(id)?.status === 'renamed' && lr.verdicts.get(id)?.path === to)) await sleep(2);
        small.push(performance.now() - t0);
        if (lr.rawEvents.length) rawDelay.push(lr.rawEvents[0].t - t0);
        fx.rename(to, from);
        await lr.idle(300, 5000);
        lr.verdicts.clear();
      }
      const big: number[] = [];
      for (let k = 0; k < 2; k++) {
        const id = lr.store.find((a) => a.members[0].path === 'gross/modell.step')!.id;
        const t0 = performance.now();
        fx.rename('gross/modell.step', 'gross/modell-v.step');
        while (performance.now() - t0 < 10000 && lr.verdicts.get(id)?.status !== 'renamed') await sleep(5);
        big.push(performance.now() - t0);
        fx.rename('gross/modell-v.step', 'gross/modell.step');
        await lr.idle(300, 10000);
        lr.verdicts.clear();
      }
      // Ordner mit 100 Dateien
      const ids = lr.store.filter((a) => a.members[0].path.startsWith('ordner/')).map((a) => a.id);
      const t0 = performance.now();
      fx.rename('ordner', 'ordner-neu');
      while (performance.now() - t0 < 10000 && !ids.every((id) => lr.verdicts.get(id)?.status === 'renamed')) await sleep(5);
      const folder = performance.now() - t0;
      fx.rename('ordner-neu', 'ordner');
      await lr.idle(300, 10000);
      await lr.stop();
      out[`${strategy}_quiet${quietMs}`] = {
        smallMedianMs: r1(median(small)), smallMaxMs: r1(Math.max(...small)),
        bigMs: big.map(r1), folder100Ms: r1(folder), errors: lr.errors,
      };
    }
  }
  out.rawEventDelayMs = { median: r1(median(rawDelay)), max: r1(Math.max(...rawDelay)), n: rawDelay.length };
  fs.rmSync(root, { recursive: true, force: true });
  return out;
}

/** Überlebt fs.stat().ino ein Umbenennen? Wird sie wiederverwendet? Genauigkeit als Zahl? */
export function inoStudy() {
  const root = mkTmp('ino-');
  const fx = new Fx(root);
  const res: Record<string, unknown> = {};
  const same = (label: string, setup: () => string, op: () => string) => {
    const before = setup(); const after = op();
    res[label] = before === after;
  };
  fx.file('a/x.bin', 1);
  same('Umbenennen gleicher Ordner', () => fx.ino('a/x.bin'), () => { fx.rename('a/x.bin', 'a/y.bin'); return fx.ino('a/y.bin'); });
  fx.write('b/.k', 'k');
  same('Verschieben anderer Ordner', () => fx.ino('a/y.bin'), () => { fx.rename('a/y.bin', 'b/y.bin'); return fx.ino('b/y.bin'); });
  same('Groß/klein', () => fx.ino('b/y.bin'), () => { fx.rename('b/y.bin', 'b/Y.BIN'); return fx.ino('b/Y.BIN'); });
  same('Ändern an Ort (anhängen)', () => fx.ino('b/Y.BIN'), () => { fx.append('b/Y.BIN', 'x'); return fx.ino('b/Y.BIN'); });
  same('Sicheres Speichern (tmp + rename)', () => fx.ino('b/Y.BIN'), () => { fx.safeSave('b/Y.BIN', 'neu'); return fx.ino('b/Y.BIN'); });
  same('Ordner umbenannt (Datei darin)', () => fx.ino('b/Y.BIN'), () => { fx.rename('b', 'c'); return fx.ino('c/Y.BIN'); });
  same('Kopie + Löschen', () => fx.ino('c/Y.BIN'), () => { fx.copy('c/Y.BIN', 'c/Z.BIN'); fx.rm('c/Y.BIN'); return fx.ino('c/Z.BIN'); });
  // Wiederverwendung: löschen, sofort neu anlegen
  let reused = 0;
  for (let i = 0; i < 20; i++) {
    fx.write(`r/a${i}`, 'x'); const ino = fx.ino(`r/a${i}`); fx.rm(`r/a${i}`); fx.write(`r/b${i}`, 'y');
    if (fx.ino(`r/b${i}`) === ino) reused++;
  }
  res['Wiederverwendung nach Löschen (von 20)'] = reused;
  const big = BigInt(fx.ino('c/Z.BIN'));
  res.inoBeispiel = big.toString();
  res['ino > 2^53 (Zahl ungenau)'] = big > BigInt(Number.MAX_SAFE_INTEGER);
  res.nonBigintIno = fs.statSync(fx.abs('c/Z.BIN')).ino;
  fs.rmSync(root, { recursive: true, force: true });
  return res;
}

function findOtherVolume(): string | null {
  const cands = [process.env.SPIKE_OTHER_VOLUME, process.platform === 'linux' ? '/dev/shm' : undefined, process.platform === 'win32' ? process.env.RUNNER_TEMP : undefined].filter(Boolean) as string[];
  const tmpDev = fs.statSync(mkTmpBase()).dev;
  for (const c of cands) {
    try { if (fs.statSync(c).dev !== tmpDev) return c; } catch { /* fehlt */ }
  }
  return null;
}
function mkTmpBase() { return fs.realpathSync.native(require('node:os').tmpdir()); }

/** Szenario 14: Projekt auf anderes Laufwerk verschieben (kopieren + löschen); Einzeldatei über Laufwerk hin und zurück. */
export async function crossVolume(pool: HashPool) {
  const other = findOtherVolume();
  if (!other) return { skipped: 'kein zweites Dateisystem gefunden' };
  const out: Record<string, unknown> = { otherVolume: other };
  for (const preserve of [true, false]) {
    const root = mkTmp('xv-');
    const fx = new Fx(root);
    for (let i = 0; i < 50; i++) fx.file(`doku/f${i}.pdf`, i, 5000);
    writeProject(fx, 'hw/motor', kicadProject('motor', 9, ['power']));
    await sleep(50);
    const idx = await initialIndex(root, pool, { settleMs: 0 });
    const dest = fs.realpathSync.native(fs.mkdtempSync(path.join(other, 'xv-')));
    fs.cpSync(root, dest, { recursive: true, preserveTimestamps: preserve });
    fs.rmSync(root, { recursive: true, force: true });
    const res = await startupReconcile(dest, idx.value, pool, { settleMs: 0 });
    const v = res.value;
    out[preserve ? 'projektVerschoben_zeitErhalten' : 'projektVerschoben_zeitNeu'] = {
      artifacts: idx.value.length, unchanged: v.unchanged.length, touched: v.touched.length, modified: v.modified.length,
      renamed: v.renamed.length, missing: v.missing.length, questions: v.questions.length, hashedFiles: res.hash.files, ms: r1(res.totalMs),
      ok: v.unchanged.length + v.touched.length === idx.value.length,
    };
    fs.rmSync(dest, { recursive: true, force: true });
  }
  // Einzeldatei: raus auf anderes Laufwerk, zurück unter neuem Namen (je Betriebsart)
  for (const mode of ['start', 'live'] as const) {
    const root = mkTmp('xv1-');
    const fx = new Fx(root);
    fx.file('cad/teil.step', 77, 30000); fx.file('cad/anderes.step', 78, 30000);
    const idx = await initialIndex(root, pool, { settleMs: 0 });
    const lr = mode === 'live' ? new LiveReconciler(root, idx.value, pool) : null;
    if (lr) { await lr.start(); await sleep(300); }
    const tmpOther = path.join(fs.realpathSync.native(fs.mkdtempSync(path.join(other, 'xv1-'))), 'teil.step');
    const ino0 = fx.ino('cad/teil.step');
    const t0 = performance.now();
    fs.copyFileSync(fx.abs('cad/teil.step'), tmpOther); fs.rmSync(fx.abs('cad/teil.step'));
    fs.mkdirSync(fx.abs('archiv'), { recursive: true });
    fs.copyFileSync(tmpOther, fx.abs('archiv/teil-alt.step')); fs.rmSync(tmpOther);
    const tEnd = performance.now();
    const id = idx.value.find((a) => a.members[0].path === 'cad/teil.step')!.id;
    let status: string | undefined, to: string | undefined;
    if (lr) { await lr.idle(800, 10000, tEnd); await lr.stop(); status = lr.verdicts.get(id)?.status; to = lr.verdicts.get(id)?.path; }
    else { const r = await startupReconcile(root, idx.value, pool); const x = r.value.renamed.find((q) => q.id === id); status = x ? 'renamed' : 'other'; to = x?.to; }
    out[`einzeldatei_hinUndZurueck_${mode}`] = { status, to, ok: status === 'renamed' && to === 'archiv/teil-alt.step', inoGleich: ino0 === fx.ino('archiv/teil-alt.step'), ms: r1(performance.now() - t0) };
    fs.rmSync(root, { recursive: true, force: true });
  }
  return out;
}
