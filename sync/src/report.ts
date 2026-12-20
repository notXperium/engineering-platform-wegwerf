// Baut aus den Rohdaten in results/*.json die Tabellen für ERGEBNIS.md (Markdown auf die Standardausgabe).
//   node src/report.ts > results/TABELLEN.md
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'results');

interface Sc {
  id: string;
  title: string;
  status: string;
  durationMs: number;
  checks: Array<{ name: string; ok: boolean }>;
  metrics: Record<string, number | string>;
  observations: Record<string, unknown>;
  gitCalls: number;
  skipReason?: string;
}
interface Mode {
  mode: string;
  durationMs: number;
  gitCalls: number;
  forcedPushes: number;
  environment: Record<string, any>;
  scenarios: Sc[];
}
interface Result {
  os: string;
  runId: string;
  githubRun?: { id: string; sha: string; image?: string; imageVersion?: string };
  merge3: { bench: any; propertyTests: any };
  modes: Mode[];
}

const order = ['linux-local', 'ubuntu', 'macos', 'windows'];
const results: Result[] = order.filter((o) => fs.existsSync(path.join(dir, `${o}.json`))).map((o) => JSON.parse(fs.readFileSync(path.join(dir, `${o}.json`), 'utf8')) as Result);

const cols: Array<{ label: string; r: Result; m: Mode }> = [];
for (const r of results) for (const m of r.modes) cols.push({ label: `${r.os} · ${m.mode === 'github' ? 'GitHub' : 'file://'}`, r, m });

const out: string[] = [];
const line = (s = ''): void => void out.push(s);
const sec = (ms: number): string => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);
const num = (v: unknown, digits = 0): string => (typeof v === 'number' ? v.toFixed(digits).replace('.', ',') : '–');

line('<!-- erzeugt von src/report.ts aus results/*.json – nicht von Hand ändern -->');
line();
line('### Szenario × Umgebung');
line();
line(`| Szenario | ${cols.map((c) => c.label).join(' | ')} |`);
line(`|---|${cols.map(() => '---').join('|')}|`);
const first = cols[0]!.m.scenarios;
for (const s of first) {
  const cells = cols.map((c) => {
    const x = c.m.scenarios.find((y) => y.id === s.id);
    if (!x) return '–';
    if (x.status === 'skip') return 'entfällt';
    return `${x.status === 'pass' ? '✔' : '✘'} ${sec(x.durationMs)}`;
  });
  line(`| ${s.id} ${s.title} | ${cells.join(' | ')} |`);
}
line(`| **bestanden / nicht bestanden / entfällt** | ${cols.map((c) => `${c.m.scenarios.filter((x) => x.status === 'pass').length} / ${c.m.scenarios.filter((x) => x.status === 'fail').length} / ${c.m.scenarios.filter((x) => x.status === 'skip').length}`).join(' | ')} |`);
line(`| Einzelprüfungen (bestanden / gesamt) | ${cols.map((c) => `${c.m.scenarios.reduce((n, x) => n + x.checks.filter((k) => k.ok).length, 0)} / ${c.m.scenarios.reduce((n, x) => n + x.checks.length, 0)}`).join(' | ')} |`);
line(`| Git-Aufrufe · Dauer gesamt | ${cols.map((c) => `${c.m.gitCalls} · ${sec(c.m.durationMs)}`).join(' | ')} |`);
line(`| erzwungene Pushes | ${cols.map((c) => String(c.m.forcedPushes)).join(' | ')} |`);
line();

const failed = cols.flatMap((c) => c.m.scenarios.filter((x) => x.status === 'fail').map((x) => ({ c, x })));
if (failed.length > 0) {
  line('### Nicht bestandene Prüfungen');
  line();
  for (const { c, x } of failed) {
    line(`- **${c.label}, Szenario ${x.id}:** ${x.checks.filter((k) => !k.ok).map((k) => k.name).join('; ') || 'Abbruch mit Fehler'}`);
  }
  line();
}

const metric = (c: (typeof cols)[number], id: string, name: string): number | string | undefined => c.m.scenarios.find((x) => x.id === id)?.metrics[name];
const rows: Array<[string, string, string, number]> = [
  ['Erster Commit (8,5 MB durch den LFS-Filter)', '01', 'ersterCommitMs', 0],
  ['Erster Push (8,5 MB LFS)', '01', 'ersterPushMs', 0],
  ['Klon ohne große Dateien', '02', 'klonOhneLfsMs', 0],
  ['Eine Datei bei Bedarf (2,1 MB)', '03', 'einzeldateiMs', 0],
  ['Alles laden (6,6 MB, 4 Dateien)', '04', 'allesLadenMs', 0],
  ['Freigeben (1 Datei)', '05', 'freigebenMs', 0],
  ['Alte Fassung laden (2 MB)', '06', 'alteFassungMs', 0],
  ['Zusammenführen samt Holen und Push (Plumbing)', '08', 'zusammenfuehren_plumbing_Ms', 0],
  ['Zusammenführen samt Holen und Push (Index)', '08', 'zusammenfuehren_index_Ms', 0],
  ['Push ohne Netz bis zur Fehlermeldung', '13', 'pushOhneNetzMs', 0],
  ['Umzug: alle Fassungen holen (6 Objekte, 1,5 MB)', '14', 'alleFassungenHolenMs', 0],
  ['Umzug: alle Fassungen übertragen', '14', 'alleFassungenUebertragenMs', 0],
];
line('### Zeiten (Millisekunden)');
line();
line(`| Vorgang | ${cols.map((c) => c.label).join(' | ')} |`);
line(`|---|${cols.map(() => '---:').join('|')}|`);
for (const [label, id, name, digits] of rows) line(`| ${label} | ${cols.map((c) => num(metric(c, id, name), digits)).join(' | ')} |`);
line();

line('### Größe der Arbeitskopie in drei Zuständen (MB: Dateien des Nutzers + .git ohne LFS + .git/lfs)');
line();
line(`| Zustand | ${cols.map((c) => c.label).join(' | ')} |`);
line(`|---|${cols.map(() => '---:').join('|')}|`);
const size = (c: (typeof cols)[number], id: string): string => {
  const g = (n: string): unknown => metric(c, id, n);
  return typeof g('gesamtMB') === 'number' ? `${num(g('gesamtMB'), 2)} (${num(g('arbeitskopieMB'), 2)} + ${num(g('gitMB'), 2)} + ${num(g('lfsMB'), 2)})` : '–';
};
line(`| nur Zeiger (nach dem Laden ohne große Dateien) | ${cols.map((c) => size(c, '02')).join(' | ')} |`);
line(`| eine Datei geladen (2,1 MB) | ${cols.map((c) => size(c, '03')).join(' | ')} |`);
line(`| alles geladen (5 große Dateien, 8,7 MB) | ${cols.map((c) => size(c, '04')).join(' | ')} |`);
line(`| Platz, den „nur die zweite Kopie entfernen“ bei einer 0,5-MB-Datei zurückgibt | ${cols.map((c) => num(metric(c, '05', 'nurZweiteKopieEntfernt_freiMB'), 2)).join(' | ')} |`);
line(`| Platz, den das Freigeben einer 1-MB-Datei zurückgibt | ${cols.map((c) => num(metric(c, '05', 'freigegebenMB'), 2)).join(' | ')} |`);
line();

line('### dugite je Betriebssystem');
line();
line(`| | ${results.map((r) => r.os).join(' | ')} |`);
line(`|---|${results.map(() => '---').join('|')}|`);
const env = (r: Result): Record<string, any> => r.modes[0]!.environment;
const mbs = (b: unknown): string => (typeof b === 'number' ? `${(b / 1_000_000).toFixed(0)} MB` : '–');
line(`| Plattform | ${results.map((r) => `${env(r).platform}/${env(r).arch}`).join(' | ')} |`);
line(`| Runner-Abbild | ${results.map((r) => (r.githubRun ? `${r.githubRun.image ?? ''} ${r.githubRun.imageVersion ?? ''}`.trim() : 'Sitzung')).join(' | ')} |`);
line(`| Node | ${results.map((r) => env(r).node).join(' | ')} |`);
line(`| dugite | ${results.map((r) => env(r).dugite).join(' | ')} |`);
line(`| Git | ${results.map((r) => env(r).git).join(' | ')} |`);
line(`| Git LFS | ${results.map((r) => String(env(r).gitLfs).split(' ')[0]).join(' | ')} |`);
line(`| Installationsgröße node_modules/dugite | ${results.map((r) => `${mbs(env(r).dugiteInstallBytes)} (${env(r).dugiteInstallFiles} Dateien)`).join(' | ')} |`);
line(`| davon Git Credential Manager (ungefähr) | ${results.map((r) => mbs(env(r).credentialManagerBytesApprox)).join(' | ')} |`);
line(`| größte Einzeldateien | ${results.map((r) => (env(r).largestFiles as Array<{ file: string; bytes: number }>).slice(0, 3).map((f) => `${path.posix.basename(f.file)} ${mbs(f.bytes)}`).join(', ')).join(' | ')} |`);
line(`| git.exe / git | ${results.map((r) => '`' + String(env(r).gitBinary).replace('node_modules/dugite/', '') + '`').join(' | ')} |`);
line(`| Systemkonfiguration, die dugite mitbringt | ${results.map((r) => `${(env(r).systemConfigShippedByDugite as string[]).length} Einträge`).join(' | ')} |`);
line();

line('### merge3 (5.000 Objekte + 15.000 Verknüpfungen; lesen + zusammenführen + prüfen + schreiben)');
line();
line(`| | ${results.map((r) => r.os).join(' | ')} |`);
line(`|---|${results.map(() => '---:').join('|')}|`);
const b = (r: Result): any => r.merge3.bench;
line(`| Median (ms) | ${results.map((r) => num(b(r).totalMs.median, 1)).join(' | ')} |`);
line(`| 95 %-Wert (ms) | ${results.map((r) => num(b(r).totalMs.p95, 1)).join(' | ')} |`);
line(`| davon lesen / zusammenführen + prüfen / schreiben (ms, Median) | ${results.map((r) => `${num(b(r).parseMs, 0)} / ${num(b(r).mergeMs, 0)} / ${num(b(r).serializeMs, 0)}`).join(' | ')} |`);
line(`| Zielwert < 200 ms eingehalten | ${results.map((r) => (b(r).withinTarget ? 'ja' : 'nein')).join(' | ')} |`);
line(`| Tests bestanden (Beispiele + Eigenschaften) | ${results.map((r) => `${r.merge3.propertyTests.pass} von ${r.merge3.propertyTests.tests}`).join(' | ')} |`);
line();

// Beobachtungen, die sich je Betriebssystem unterscheiden (Szenario 15 und 16)
const obsKeys = new Set<string>();
for (const c of cols) for (const id of ['02', '05', '07', '08', '10', '15', '16']) for (const k of Object.keys(c.m.scenarios.find((x) => x.id === id)?.observations ?? {})) obsKeys.add(`${id}:${k}`);
line('### Beobachtungen je Umgebung');
line();
line(`| Beobachtung | ${cols.map((c) => c.label).join(' | ')} |`);
line(`|---|${cols.map(() => '---').join('|')}|`);
for (const key of [...obsKeys].sort()) {
  const [id, k] = key.split(':') as [string, string];
  if (k === 'gitConfigNachPush') continue;
  const cells = cols.map((c) => {
    const v = c.m.scenarios.find((x) => x.id === id)?.observations[k];
    if (v === undefined) return '–';
    const text = typeof v === 'string' ? v : JSON.stringify(v);
    return text.replaceAll('|', '\\|').slice(0, 260);
  });
  line(`| ${id} ${k} | ${cells.join(' | ')} |`);
}
line();
console.log(out.join('\n'));
