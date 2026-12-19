// Zufallstest: 2.000 Dateien, 200 zufällige Aktionen (fester Startwert), danach Abgleich gegen die Wahrheit.
import fs from 'node:fs';
import { Fx, mkTmp, rng, content } from './fixtures.ts';
import { initialIndex, startupReconcile } from '../src/disk.ts';
import { LiveReconciler, type Verdict } from '../src/live.ts';
import { viewFromResult, type View } from './check.ts';
import type { HashPool } from '../src/hasher.ts';
import type { Artifact } from '../src/types.ts';

interface FileModel { seed: number; size: number; artifact: string | null; lineage: Set<string> }

export interface RandomReport {
  mode: 'start' | 'live'; seed: number; files: number; actions: number;
  actionCounts: Record<string, number>;
  counts: Record<string, number>;
  movedSame: { total: number; auto: number; question: number; missing: number };
  falseAuto: number; falseList: string[]; misses: string[]; ms: number; idle?: boolean; events?: number; errors?: string[];
}

const EXTS = ['pdf', 'step', 'jpg', 'png', 'docx', 'xlsx', 'txt', 'csv', 'FCStd', 'dxf'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runRandom(pool: HashPool, mode: 'start' | 'live', seed = 20261219, nFiles = 2000, nActions = 200): Promise<RandomReport> {
  const r = rng(seed);
  const pick = <T>(a: T[]): T => a[Math.floor(r() * a.length)];
  const root = mkTmp(`rnd-${mode}-`);
  const fx = new Fx(root);
  const files = new Map<string, FileModel>();
  let seedCounter = 1;
  let nameCounter = 0;
  const dirs: string[] = [];
  for (let i = 0; i < 12; i++) { dirs.push(`d${i}`); for (let j = 0; j < 3; j++) dirs.push(`d${i}/s${j}`); }
  const fresh = (ext: string) => `datei_${++nameCounter}_${Math.floor(r() * 1e6).toString(36)}.${ext}`;
  const writeNew = (p: string, s: number, size: number) => { fx.write(p, content(s, size)); files.set(p, { seed: s, size, artifact: null, lineage: new Set() }); };
  for (let i = 0; i < nFiles; i++) {
    const p = `${pick(dirs)}/${fresh(pick(EXTS))}`;
    if (i > 50 && r() < 0.03) {
      // inhaltsgleiche Datei zu einer vorhandenen (Normen, Datenblätter doppelt abgelegt)
      const src = pick([...files.values()]);
      writeNew(p, src.seed, src.size);
    } else writeNew(p, seedCounter++, 500 + Math.floor(r() * 20000));
  }
  const idx = await initialIndex(root, pool, { settleMs: 0 });
  const store = idx.value;
  const origPath = new Map<string, string>();
  for (const a of store) { files.get(a.members[0].path)!.artifact = a.id; origPath.set(a.id, a.members[0].path); }
  const origContent = new Map<string, string>(store.map((a) => [a.id, a.members[0].hash]));

  let lr: LiveReconciler | null = null;
  if (mode === 'live') { lr = new LiveReconciler(root, store, pool, { quietMs: 150, maxWaitMs: 1000, settleMs: 400 }); await lr.start(); await sleep(300); }

  const actionCounts: Record<string, number> = {};
  const allPaths = () => [...files.keys()];
  const move = (from: string, to: string) => { fx.rename(from, to); const m = files.get(from)!; files.delete(from); files.set(to, m); };
  const dirOf = (p: string) => p.slice(0, p.lastIndexOf('/'));
  const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
  const extOf = (p: string) => p.slice(p.lastIndexOf('.') + 1);
  const t0 = performance.now();
  const kinds = ['rename', 'move', 'rename+move', 'folder-rename', 'rename+edit', 'copy', 'delete', 'create', 'edit', 'safe-save', 'case', 'dup-create', 'replace', 'copy+delete'];
  for (let i = 0; i < nActions; i++) {
    const k = pick(kinds);
    actionCounts[k] = (actionCounts[k] ?? 0) + 1;
    const p = pick(allPaths());
    const m = files.get(p)!;
    switch (k) {
      case 'rename': move(p, `${dirOf(p)}/${fresh(extOf(p))}`); break;
      case 'move': { let d = pick(dirs); if (d === dirOf(p)) d = pick(dirs); if (d !== dirOf(p) && !files.has(`${d}/${baseOf(p)}`)) move(p, `${d}/${baseOf(p)}`); else move(p, `${d}/${fresh(extOf(p))}`); break; }
      case 'rename+move': move(p, `${pick(dirs)}/${fresh(extOf(p))}`); break;
      case 'folder-rename': {
        const leaves = dirs.filter((d) => d.includes('/'));
        const d = pick(leaves);
        const nd = `${d.slice(0, d.lastIndexOf('/'))}/r${++nameCounter}`;
        fx.rename(d, nd);
        for (const q of allPaths()) if (q.startsWith(d + '/')) { const mm = files.get(q)!; files.delete(q); files.set(nd + q.slice(d.length), mm); }
        dirs[dirs.indexOf(d)] = nd;
        break;
      }
      case 'rename+edit': { fx.append(p, 'x'.repeat(10 + Math.floor(r() * 100))); m.seed = -(seedCounter++); move(p, `${dirOf(p)}/${baseOf(p).replace('.', '_v2.')}`); break; }
      case 'copy': { const q = `${pick(dirs)}/${fresh(extOf(p))}`; fx.copy(p, q); files.set(q, { seed: m.seed, size: m.size, artifact: null, lineage: new Set([...m.lineage, ...(m.artifact ? [m.artifact] : [])]) }); break; }
      case 'delete': fx.rm(p); files.delete(p); break;
      case 'create': writeNew(`${pick(dirs)}/${fresh(pick(EXTS))}`, seedCounter++, 500 + Math.floor(r() * 20000)); break;
      case 'edit': fx.append(p, 'Ä'); m.seed = -(seedCounter++); break;
      case 'safe-save': { fx.safeSave(p, content(seedCounter, m.size + 7)); m.seed = seedCounter++; m.size += 7; break; }
      case 'case': { const b = baseOf(p); const nb = b === b.toUpperCase() ? b.toLowerCase() : b.toUpperCase(); if (nb !== b && !allPaths().some((q) => q.toLowerCase() === `${dirOf(p)}/${nb}`.toLowerCase() && q !== p)) move(p, `${dirOf(p)}/${nb}`); break; }
      case 'dup-create': { writeNew(`${pick(dirs)}/${fresh(extOf(p))}`, m.seed, m.size); fx.copy(p, [...files.keys()].pop()!); break; }
      case 'replace': { const q = `${dirOf(p)}/${fresh(extOf(p))}`; move(p, q); writeNew(p, seedCounter++, 500 + Math.floor(r() * 20000)); break; }
      case 'copy+delete': { // Verschieben zwischen Laufwerken
        const q = `${pick(dirs)}/${baseOf(p).replace('.', '_x.')}`;
        if (files.has(q)) break;
        fx.copy(p, q); fx.rm(p); files.delete(p); files.set(q, m); break;
      }
    }
    if (lr && r() < 0.5) await sleep(Math.floor(r() * 30));
  }

  // ---- Abgleich
  let view: View;
  let idle: boolean | undefined;
  if (lr) {
    idle = await lr.idle(1000, 60000, performance.now());
    await lr.stop();
    if (process.env.LIVE_DEBUG) fs.writeFileSync(process.env.LIVE_DEBUG, JSON.stringify(lr.debug, null, 1));
    view = { verdicts: lr.verdicts, added: lr.added };
  } else {
    await sleep(600);
    const res = await startupReconcile(root, store, pool, { settleMs: 500 });
    view = viewFromResult(res.value);
  }
  const ms = performance.now() - t0;

  // ---- Wahrheit
  const truthPath = new Map<string, string | null>();
  for (const a of store) truthPath.set(a.id, null);
  for (const [p, m] of files) if (m.artifact) truthPath.set(m.artifact, p);
  const counts: Record<string, number> = {};
  const inc = (k: string) => { counts[k] = (counts[k] ?? 0) + 1; };
  const falseList: string[] = [];
  const misses: string[] = [];
  const movedSame = { total: 0, auto: 0, question: 0, missing: 0 };
  const hashNow = (p: string) => { const m = files.get(p); return m ? `${m.seed}/${m.size}` : null; };
  const origKey = new Map<string, string>();
  for (const [p, m] of files) void p, void m;
  for (const a of store) { const s = a.members[0]; origKey.set(a.id, s.hash); }
  const autoTargets = new Map<string, string>();
  for (const a of store) {
    const id = a.id;
    const v: Verdict = view.verdicts.get(id) ?? { status: 'unchanged', t: 0 };
    const tp = truthPath.get(id) ?? null;
    const op = origPath.get(id)!;
    const fm = tp ? files.get(tp)! : null;
    const sameContent = fm ? fs.existsSync(fx.abs(tp!)) && sha(fx, tp!) === origContent.get(id) : false;
    if (v.status === 'renamed') {
      if (autoTargets.has(v.path!)) { inc('FALSCH'); falseList.push(`${id} und ${autoTargets.get(v.path!)} beide → ${v.path}`); continue; }
      autoTargets.set(v.path!, id);
      if (v.path === tp) { inc('auto-richtig'); if (sameContent) { movedSame.total++; movedSame.auto++; } continue; }
      const tgt = files.get(v.path!);
      if (tp === null && tgt && sha(fx, v.path!) === origContent.get(id)) { inc(tgt.lineage.has(id) ? 'gleichwertig (Kopie+Löschen)' : 'gleichwertig (gelöscht, inhaltsgleiche Datei neu)'); continue; }
      inc('FALSCH'); falseList.push(`${id} (${op}) → ${v.path}, Wahrheit: ${tp ?? 'gelöscht'}`); continue;
    }
    if (tp === null) {
      if (v.status === 'missing') inc('fehlt-richtig');
      else if (v.status === 'question') inc('Rückfrage (gelöscht, harmlos)');
      else { inc('fehler'); misses.push(`${id} gelöscht, gemeldet ${v.status}`); }
      continue;
    }
    if (tp === op) {
      if (sameContent ? (v.status === 'unchanged' || v.status === 'touched') : v.status === 'modified') inc('unverändert/geändert-richtig');
      else if (v.status === 'question') inc('Rückfrage (am Ort, harmlos)');
      else { inc('fehler'); misses.push(`${id} am Ort ${sameContent ? 'gleich' : 'geändert'}, gemeldet ${v.status}`); }
      continue;
    }
    // verschoben
    if (sameContent) {
      movedSame.total++;
      if (v.status === 'question') { movedSame.question++; inc(v.candidates?.some((c) => c.path === tp) ? 'Rückfrage-richtig (mehrdeutig)' : 'Rückfrage ohne richtigen Kandidaten'); }
      else if (v.status === 'missing') { movedSame.missing++; inc('verfehlt'); misses.push(`${id} ${op} → ${tp} gleich, gemeldet fehlt`); }
      else if (v.status !== 'pending') { inc('FALSCH'); falseList.push(`${id} ${op} → ${tp} (gleich), aber am alten Pfad als ${v.status} behalten`); }
      else { inc('fehler'); misses.push(`${id} ${op} → ${tp} gleich, gemeldet ${v.status}`); }
    } else {
      if (v.status === 'question') inc(v.candidates?.some((c) => c.path === tp) ? 'Rückfrage-richtig (geändert)' : 'Rückfrage ohne richtigen Kandidaten');
      else if (v.status === 'missing') inc('fehlt (verschoben+geändert, kein Kandidat)');
      else if (v.status !== 'pending') { inc('FALSCH'); falseList.push(`${id} ${op} → ${tp} (geändert), aber am alten Pfad als ${v.status} behalten`); }
      else { inc('fehler'); misses.push(`${id} ${op} → ${tp} geändert, gemeldet ${v.status}`); }
    }
  }
  void hashNow;
  fs.rmSync(root, { recursive: true, force: true });
  return {
    mode, seed, files: nFiles, actions: nActions, actionCounts, counts, movedSame,
    falseAuto: counts['FALSCH'] ?? 0, falseList, misses: misses.slice(0, 30), ms,
    ...(lr ? { idle, events: lr.rawEvents.length, errors: lr.errors.length ? lr.errors : undefined } : {}),
  };
}

import { createHash } from 'node:crypto';
function sha(fx: Fx, p: string) { return createHash('sha256').update(fx.read(p)).digest('hex'); }
export type { Artifact };
