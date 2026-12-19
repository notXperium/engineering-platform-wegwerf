import fs from 'node:fs';
import { Fx, mkTmp } from './fixtures.ts';
import { scenarios, type Ctx } from './scenarios.ts';
import { evaluate, viewFromResult, type CheckLine } from './check.ts';
import { initialIndex, startupReconcile, applyResult } from '../src/disk.ts';
import { LiveReconciler } from '../src/live.ts';
import { toKey } from '../src/paths.ts';
import type { HashPool } from '../src/hasher.ts';

export interface ScenarioResult {
  id: string; group: number; title: string; mode: 'start' | 'live';
  ok: boolean; falseAuto: number; lines: CheckLine[]; postError?: string | null;
  info: Record<string, unknown>; ms: number; decisionMs?: number;
  events?: { dt: number; type: string; path: string }[]; eventCount?: number; batches?: number; errors?: string[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runScenarios(pool: HashPool, mode: 'start' | 'live', only?: string[], base?: string): Promise<ScenarioResult[]> {
  const out: ScenarioResult[] = [];
  for (const sc of scenarios) {
    if (only && !only.includes(sc.id)) continue;
    const root = mkTmp(`sc${sc.id}-`, base);
    const fx = new Fx(root);
    sc.setup(fx);
    // Startzeitpunkt der Dateien in die Vergangenheit legen wäre unrealistisch; stattdessen
    // kurz warten, damit settleMs beim Erstindex nicht greift.
    const idx = await initialIndex(root, pool, { settleMs: 0 });
    const c: Ctx = { fx, store: idx.value, info: {} };
    try {
      if (mode === 'start') {
        await sleep(20);
        const t0 = performance.now();
        await sc.act(c);
        if (sc.id === '12') await sleep(300);
        const r = await startupReconcile(root, idx.value, pool, { settleMs: 500, timeoutMs: 15000 });
        await c.done;
        const view = viewFromResult(r.value);
        const ev = evaluate(idx.value, view, sc.expect(c));
        const after = applyResult(idx.value, r.value);
        const byKey = new Map<string, string>();
        for (const a of after) for (const m of a.members) byKey.set(m.path, m.hash);
        for (const e of r.entries ?? []) if (e.hash && !byKey.has(e.path)) byKey.set(e.path, e.hash);
        const postError = sc.post ? sc.post(c, (k) => byKey.get(k)) : null;
        out.push({ id: sc.id, group: sc.group, title: sc.title, mode, ok: ev.ok && !postError, falseAuto: ev.falseAuto, lines: ev.lines, postError, info: c.info, ms: performance.now() - t0 });
      } else {
        const lr = new LiveReconciler(root, idx.value, pool, { quietMs: 150, maxWaitMs: 1000, settleMs: 400 });
        await lr.start();
        await sleep(300);
        lr.rawEvents.length = 0;
        const t0 = performance.now();
        await sc.act(c);
        const tActEnd = performance.now();
        await c.done;
        const idle = await lr.idle(800, 20000, tActEnd);
        await lr.stop();
        const view = { verdicts: lr.verdicts, added: lr.added };
        const ev = evaluate(idx.value, view, sc.expect(c));
        const byKey = new Map<string, string>();
        for (const a of lr.store) for (const m of a.members) byKey.set(m.path, m.hash);
        for (const [k, e] of lr.newPool) if (e.hash && !byKey.has(k)) byKey.set(k, e.hash);
        const postError = sc.post ? sc.post(c, (k) => byKey.get(k)) : null;
        const ts = [...lr.verdicts.values()].map((v) => v.t).filter((t) => t >= t0);
        out.push({
          id: sc.id, group: sc.group, title: sc.title, mode, ok: ev.ok && !postError && idle, falseAuto: ev.falseAuto, lines: ev.lines,
          postError: postError ?? (idle ? null : 'Beobachter kam nicht zur Ruhe'), info: c.info, ms: performance.now() - t0,
          decisionMs: ts.length ? Math.max(...ts) - tActEnd : undefined,
          events: lr.rawEvents.slice(0, 40).map((e) => ({ dt: Math.round((e.t - t0) * 10) / 10, type: e.type, path: toKey(lr.root, e.path) })),
          eventCount: lr.rawEvents.length, batches: lr.batches.length, errors: lr.errors.length ? lr.errors : undefined,
        });
      }
    } catch (e: any) {
      out.push({ id: sc.id, group: sc.group, title: sc.title, mode, ok: false, falseAuto: 0, lines: [], postError: 'Ausnahme: ' + (e?.stack ?? e), info: c.info, ms: 0 });
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
  return out;
}
