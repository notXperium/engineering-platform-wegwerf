// Führt den ganzen Versuch aus, schreibt results/<name>.json und druckt eine Kurztabelle.
// Aufruf: node bench/run-all.ts [--name linux-local] [--quick]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { HashPool } from '../src/hasher.ts';
import { runScenarios, type ScenarioResult } from './run-scenarios.ts';
import { runRandom } from './random.ts';
import { hashBench, startupPerf, machineInfo } from './perf.ts';
import { eventCatalogue, burst, latency, inoStudy, crossVolume } from './watcher.ts';

const args = process.argv.slice(2);
const arg = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const quick = args.includes('--quick');
const name = arg('--name') ?? `${process.platform}-local`;
const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'results');
const workers = Math.max(1, Math.min(4, os.availableParallelism()));

const result: Record<string, unknown> = { name, startedAt: new Date().toISOString(), machine: machineInfo(), workers, quick };
const save = () => { fs.mkdirSync(outDir, { recursive: true }); fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(result, null, 1)); };
const step = async <T>(key: string, f: () => Promise<T> | T) => {
  const t = performance.now();
  process.stdout.write(`== ${key} ... `);
  try { const v = await f(); result[key] = v; console.log(`${Math.round(performance.now() - t)} ms`); return v; }
  catch (e: any) { result[key] = { error: String(e?.stack ?? e) }; console.log('FEHLER', e?.message ?? e); return undefined; }
  finally { save(); }
};

const pool = new HashPool(workers);
const sc: ScenarioResult[] = [];
await step('scenarios', async () => {
  for (const mode of ['start', 'live'] as const) sc.push(...await runScenarios(pool, mode));
  return sc;
});
if (process.env.SPIKE_HFS_VOLUME) {
  await step('scenariosHFS', async () => {
    const out: ScenarioResult[] = [];
    for (const mode of ['start', 'live'] as const) out.push(...await runScenarios(pool, mode, ['9', '10a', '10b', '10c', '10d', '10e'], process.env.SPIKE_HFS_VOLUME));
    return out;
  });
}
await step('random', async () => {
  const seeds = quick ? [20261219] : [20261219, 1, 2, 3, 4];
  const out = [];
  for (const s of seeds) for (const mode of ['start', 'live'] as const) out.push(await runRandom(pool, mode, s));
  return out;
});
await step('ino', () => inoStudy());
await step('crossVolume', () => crossVolume(pool));
await step('watcherEvents', () => eventCatalogue());
await step('burst1000', () => burst(pool, 1000));
await step('latency', () => latency(pool, quick ? 50 : 200));
await step('hashBench', () => hashBench(workers));
if (!quick) await step('startupPerf', () => startupPerf(workers));
await pool.close();
result.finishedAt = new Date().toISOString();
save();

// ---------- Kurztabelle ----------
const R = result as any;
console.log('\n### Szenarien (' + name + ')');
console.log('Szenario | start | live | live-Entscheidung ms');
const ids = [...new Set(sc.map((s) => s.id))];
for (const id of ids) {
  const a = sc.find((s) => s.id === id && s.mode === 'start');
  const b = sc.find((s) => s.id === id && s.mode === 'live');
  const f = (x?: ScenarioResult) => !x ? '-' : (x.ok ? 'OK' : 'NICHT OK') + (x.falseAuto ? ` FALSCH=${x.falseAuto}` : '');
  console.log(`${id.padEnd(5)} | ${f(a).padEnd(5)} | ${f(b).padEnd(5)} | ${b?.decisionMs !== undefined ? Math.round(b.decisionMs) : ''}`);
  for (const x of [a, b]) if (x && !x.ok) for (const l of x.lines) if (l.outcome === 'fehler' || l.outcome === 'FALSCH') console.log(`      ${x.mode}: ${l.exp} => ${l.got} [${l.outcome}]${x.postError ? ' ' + x.postError : ''}`);
  for (const x of [a, b]) if (x?.postError) console.log(`      ${x.mode}: ${x.postError.slice(0, 300)}`);
}
if (R.scenariosHFS) for (const x of R.scenariosHFS as ScenarioResult[]) console.log(`HFS+ ${x.id} ${x.mode}: ${x.ok ? 'OK' : 'NICHT OK'} ${x.lines.filter((l) => l.outcome === 'fehler' || l.outcome === 'FALSCH').map((l) => l.exp + '=>' + l.got).join('; ')}`);
console.log('Falsche automatische Zuordnungen (Szenarien):', sc.reduce((a, s) => a + s.falseAuto, 0));
if (Array.isArray(R.random)) for (const r of R.random) console.log(`Zufall seed=${r.seed} ${r.mode}: FALSCH=${r.falseAuto} verschoben-gleich auto ${r.movedSame.auto}/${r.movedSame.total}, Rückfrage ${r.movedSame.question}, fehlt ${r.movedSame.missing}; ${JSON.stringify(r.counts)}`);
console.log('Datei-ID:', JSON.stringify(R.ino));
console.log('Laufwerkswechsel:', JSON.stringify(R.crossVolume));
console.log('1000 Umbenennungen:', JSON.stringify(R.burst1000));
console.log('Latenz:', JSON.stringify(R.latency));
console.log('Hash:', JSON.stringify(R.hashBench));
console.log('Start-Abgleich:', JSON.stringify(R.startupPerf));
