// Szenarien 7–13: abwechselnd arbeiten, zusammenführen, Konflikte, Notausgang, Zurücksetzen, Offline.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Engine, type MergeOptions, type Repo, pointerOnDisk } from './engine.ts';
import {
  P_BOARD,
  P_DATENBLATT,
  P_DECKEL,
  P_GEHAEUSE,
  SMALL,
  boardText,
  cloneModel,
  content,
  element,
  fid,
  findObj,
  link,
  nid,
  requirement,
  sha256,
  sha256File,
} from './fixtures.ts';
import { type Ctx, type Manifest, type ProjectRef, checkClean, checkLocalOids, checkWorktree, exists } from './harness.ts';
import { type Model, type Obj, parseModel } from './model.ts';
import { expectModel, lfsPaths, put, putModel, seedProject } from './proj.ts';

export interface Pair {
  ref: ProjectRef;
  A: Repo;
  B: Repo;
  /** erwarteter Stand nach dem ersten Commit */
  man: Manifest;
  model: Model;
  base: string;
}

/** Ein Projekt mit zwei Arbeitskopien: A hat angelegt (alles geladen), B hat ohne große Dateien geladen. */
export async function setupPair(ctx: Ctx, name: string): Promise<Pair> {
  const ref = await ctx.project(name);
  const man: Manifest = {};
  const A = await ctx.engine.init(ctx.dir(`${name}-A`), ref.url, ref.branch, 'A');
  const model = await seedProject(A, man, 'small');
  const base = (await ctx.engine.save(A, 'Projekt angelegt'))!;
  const pushed = await ctx.engine.push(A, true);
  if (pushed.status !== 'ok') throw new Error(`Push beim Einrichten fehlgeschlagen: ${JSON.stringify(pushed)}`);
  const B = await ctx.engine.cloneLazy(ref.url, ref.branch, ctx.dir(`${name}-B`), 'B');
  return { ref, A, B, man, model, base };
}

const edit = (m: Model, fn: (m: Model) => void): Model => {
  const c = cloneModel(m);
  fn(c);
  return c;
};
const reqs = (m: Model): Obj[] => m.files.requirements!;
const els = (m: Model): Obj[] => m.files.elements!;
const links = (m: Model): Obj[] => m.files.links!;
const counters = (m: Model): Record<string, number> => m.project.counters as Record<string, number>;
const R = (n: number): string => fid('R', n);
const E = (n: number): string => fid('E', n);
const K = (n: number): string => fid('K', n);

async function modelAt(ctx: Ctx, repo: Repo, rev: string): Promise<Model> {
  return parseModel(await ctx.engine.modelTexts(repo, rev));
}

async function parents(ctx: Ctx, repo: Repo, rev = 'HEAD'): Promise<string[]> {
  return (await ctx.git.out(['rev-list', '--parents', '-n', '1', rev], repo.dir)).split(' ').slice(1);
}

async function isAncestor(ctx: Ctx, repo: Repo, ancestor: string, descendant: string): Promise<boolean> {
  return (await ctx.git.run(['merge-base', '--is-ancestor', ancestor, descendant], repo.dir, { ok: [0, 1], quiet: true })).exitCode === 0;
}

async function remoteTip(ctx: Ctx, p: { ref: ProjectRef; A: Repo }): Promise<string> {
  const out = await ctx.git.out(['ls-remote', p.ref.url, `refs/heads/${p.ref.branch}`], p.A.dir);
  return out.split(/\s+/)[0] ?? '';
}

/** Schaltet für die Dauer von `fn` das Netz „ab“: die Adresse des Remotes wird auf ein unerreichbares Ziel umgeschrieben. */
async function offline<T>(ctx: Ctx, ref: ProjectRef, fn: () => Promise<T>): Promise<T> {
  const before = ctx.git.overrideConfig;
  ctx.git.overrideConfig =
    ctx.env.mode === 'github' ? [['url.https://127.0.0.1:9/.insteadOf', 'https://github.com/']] : [['url.file:///spike-sync-nicht-erreichbar/x.git.insteadOf', ref.url]];
  try {
    return await fn();
  } finally {
    ctx.git.overrideConfig = before;
  }
}

// ---------------------------------------------------------------------------------------------
// 7 Abwechselnd arbeiten

export async function s07(ctx: Ctx): Promise<void> {
  const { engine } = ctx;
  const p = await setupPair(ctx, 'wechsel');
  const { A, B, man } = p;
  let model = p.model;
  const gV1 = man[P_GEHAEUSE]!.sha;

  await engine.hydrate(B, [P_GEHAEUSE]);
  await checkLocalOids(ctx, B, [gV1], 'B vor Runde 1');
  const expectedB = new Set<string>([gV1]);

  // Runde 1: A ändert Modell + Gehäuse
  model = edit(model, (m) => (findObj(m, 'requirements', R(1)).title = 'Schutzart IP65'));
  await putModel(A, man, model);
  const gV2 = await put(A, man, P_GEHAEUSE, SMALL.gehaeuse(2).bytes);
  await engine.save(A, 'Runde 1 (A): Schutzart, Gehäuse');
  const s1 = await ctx.recipe('Sichern und abgleichen (nur eine Seite hat geändert)', () => engine.sync(A));
  ctx.equal('Runde 1: A sichert und pusht', s1.status, 'pushed');
  const b1 = await ctx.recipe('Holen ohne große Dateien (Vorspulen)', () => engine.sync(B));
  ctx.equal('Runde 1: B holt per Vorspulen', b1.status, 'fast-forward');
  await checkWorktree(ctx, B, man, [], 'Runde 1: B sieht die Änderung (Modell stimmt, Gehäuse ist Zeiger auf die neue Fassung)');
  await checkLocalOids(ctx, B, [...expectedB], 'Runde 1: Holen hat nichts Großes geladen');
  ctx.observe('nachVorspulen_geladeneDateiWirdZeiger', (await pointerOnDisk(path.join(B.dir, P_GEHAEUSE))) !== null);
  await engine.hydrate(B, [P_GEHAEUSE]);
  expectedB.add(gV2);
  ctx.equal('Runde 1: B lädt die neue Fassung bei Bedarf (SHA-256)', await sha256File(path.join(B.dir, P_GEHAEUSE)), gV2);
  await checkClean(ctx, B, 'Runde 1: B');

  // Runde 2: B ändert Modell + Deckel (den B nie geladen hatte: neue Datei ersetzt den Zeiger)
  model = edit(model, (m) => (findObj(m, 'requirements', R(3)).props = { priority: 'should' }));
  await putModel(B, man, model);
  const dV2 = await put(B, man, P_DECKEL, SMALL.deckel(2).bytes);
  expectedB.add(dV2);
  await engine.save(B, 'Runde 2 (B): Masse, Deckel');
  ctx.equal('Runde 2: B sichert und pusht', (await engine.sync(B)).status, 'pushed');
  ctx.equal('Runde 2: A holt per Vorspulen', (await engine.sync(A)).status, 'fast-forward');
  await checkWorktree(ctx, A, man, [P_GEHAEUSE, P_DATENBLATT], 'Runde 2: A (Deckel ist jetzt Zeiger auf die neue Fassung)');
  await engine.hydrate(A, [P_DECKEL]);
  ctx.equal('Runde 2: A lädt den neuen Deckel (SHA-256)', await sha256File(path.join(A.dir, P_DECKEL)), dV2);

  // Runde 3: A ändert Gehäuse erneut + legt eine Anforderung an
  model = edit(model, (m) => {
    reqs(m).push(requirement(nid('A', 'R', 1), 13, 'Kabeldurchführung M16'));
    counters(m).REQ = 13;
  });
  await putModel(A, man, model);
  const gV3 = await put(A, man, P_GEHAEUSE, SMALL.gehaeuse(3).bytes);
  await engine.save(A, 'Runde 3 (A): Kabeldurchführung, Gehäuse');
  ctx.equal('Runde 3: A pusht', (await engine.sync(A)).status, 'pushed');
  ctx.equal('Runde 3: B holt', (await engine.sync(B)).status, 'fast-forward');
  await checkLocalOids(ctx, B, [...expectedB], 'Runde 3: Holen hat nichts Großes geladen');

  // Runde 4: B ändert das Datenblatt (nie geladen) und die Textdatei
  const pV2 = await put(B, man, P_DATENBLATT, SMALL.datenblatt(2).bytes);
  expectedB.add(pV2);
  await put(B, man, P_BOARD, boardText(2));
  await engine.save(B, 'Runde 4 (B): Datenblatt, Schaltplan');
  ctx.equal('Runde 4: B pusht', (await engine.sync(B)).status, 'pushed');
  ctx.equal('Runde 4: A holt', (await engine.sync(A)).status, 'fast-forward');

  // Abschluss: beide laden alles; beide Arbeitskopien müssen bytegleich sein
  await engine.hydrateAll(A);
  await engine.hydrateAll(B);
  expectedB.add(gV3);
  await checkWorktree(ctx, A, man, lfsPaths(man), 'Abschluss A');
  await checkWorktree(ctx, B, man, lfsPaths(man), 'Abschluss B');
  await checkLocalOids(ctx, B, [...expectedB], 'Abschluss: B hat nur geladen, was angefordert oder selbst erzeugt war');
  ctx.equal('beide Arbeitskopien stehen auf demselben Commit', await engine.head(A), await engine.head(B));
  ctx.equal('Historie: 5 Commits, linear', (await ctx.git.out(['rev-list', '--count', 'HEAD'], A.dir)).trim(), '5');
  await checkClean(ctx, A, 'Abschluss A');
  await checkClean(ctx, B, 'Abschluss B');
}

// ---------------------------------------------------------------------------------------------
// 8 Beidseitige Änderung ohne Überschneidung

async function run08(ctx: Ctx, strategy: 'plumbing' | 'index'): Promise<string> {
  const { engine } = ctx;
  const tag = strategy === 'plumbing' ? 'Plumbing' : 'Index';
  const p = await setupPair(ctx, `auto-${strategy}`);
  const { A, B } = p;
  const manA = { ...p.man };
  const manB = { ...p.man };

  const editA = (m: Model): void => {
    findObj(m, 'requirements', R(1)).title = 'Schutzart IP65';
    reqs(m).push(requirement(nid('A', 'R', 1), 13, 'Kabeldurchführung M16'));
    counters(m).REQ = 13;
  };
  const editB = (m: Model): void => {
    findObj(m, 'requirements', R(1)).status = 'approved'; // dasselbe Objekt, anderes Feld
    (findObj(m, 'requirements', R(2)).props as Record<string, string>).priority = 'should';
    els(m).push(element(nid('B', 'E', 1), 8, 'Kabelsatz'));
    links(m).push(link(nid('B', 'K', 1), 'contains', E(3), nid('B', 'E', 1)));
    counters(m).EL = 8;
  };

  await putModel(A, manA, edit(p.model, editA));
  const gV2 = await put(A, manA, P_GEHAEUSE, SMALL.gehaeuse(2).bytes);
  const aCommit = (await engine.save(A, 'A: Schutzart, neue Anforderung, Gehäuse'))!;
  ctx.equal(`${tag}: A pusht zuerst`, (await engine.sync(A)).status, 'pushed');

  await putModel(B, manB, edit(p.model, editB));
  const dV2 = await put(B, manB, P_DECKEL, SMALL.deckel(2).bytes);
  await put(B, manB, P_BOARD, boardText(2));
  const bCommit = (await engine.save(B, 'B: Freigabe, neues Element, Deckel, Schaltplan'))!;

  const options: MergeOptions = { strategy };
  const out = await ctx.recipe(
    strategy === 'plumbing' ? 'Zusammenführen mit eigener Logik (Plumbing: merge-tree + commit-tree)' : 'Zusammenführen mit eigener Logik (Index: git merge --no-commit)',
    () => ctx.timed(`zusammenfuehren_${strategy}_Ms`, () => engine.sync(B, options)),
  );
  ctx.equal(`${tag}: wird von selbst zusammengeführt`, out.status, 'merged');

  // erwartetes Ergebnis: beide Änderungssätze auf die Basis angewandt
  const expected: Manifest = { ...p.man };
  expectModel(expected, edit(edit(p.model, editA), editB));
  expected[P_GEHAEUSE] = manA[P_GEHAEUSE]!;
  expected[P_DECKEL] = manB[P_DECKEL]!;
  expected[P_BOARD] = manB[P_BOARD]!;
  await checkWorktree(ctx, B, expected, [P_DECKEL], `${tag}: Ergebnis enthält beide Seiten (B)`);
  ctx.equal(`${tag}: Merge-Commit hat zwei Eltern (B zuerst, dann A)`, await parents(ctx, B), [bCommit, aCommit]);
  await checkLocalOids(ctx, B, [dV2], `${tag}: Zusammenführen hat keine LFS-Objekte geladen`);
  await checkClean(ctx, B, `${tag}: B nach dem Zusammenführen`);
  ctx.check(`${tag}: kein angefangener Merge bleibt zurück`, !(await exists(path.join(B.dir, '.git', 'MERGE_HEAD'))));
  ctx.equal(`${tag}: Remote zeigt auf den Merge-Commit`, await remoteTip(ctx, p), await engine.head(B));

  ctx.equal(`${tag}: A holt per Vorspulen`, (await engine.sync(A)).status, 'fast-forward');
  await checkWorktree(ctx, A, expected, [P_GEHAEUSE, P_DATENBLATT], `${tag}: Ergebnis enthält beide Seiten (A)`);
  await checkClean(ctx, A, `${tag}: A`);
  const merged = await modelAt(ctx, A, 'HEAD');
  const r1 = findObj(merged, 'requirements', R(1));
  ctx.check(`${tag}: verschiedene Felder desselben Objekts sind beide übernommen`, r1.title === 'Schutzart IP65' && r1.status === 'approved', r1);
  ctx.equal(`${tag}: Zähler ist das Maximum beider Seiten`, merged.project.counters, { EL: 8, REQ: 13 });
  if (gV2 !== expected[P_GEHAEUSE]!.sha) throw new Error('interner Fehler im Test');
  return engine.rev(A, 'HEAD^{tree}');
}

/**
 * Probe für den dritten Weg: ein eigener Merge-Treiber (merge=platform in .gitattributes, Befehl in der Git-Konfiguration).
 * Nur eine Beobachtung – der Treiber sieht je Aufruf eine Datei, die Prüfung über das ganze Modell bräuchte es zusätzlich.
 */
async function probeMergeDriver(ctx: Ctx): Promise<void> {
  const { engine, git } = ctx;
  const p = await setupPair(ctx, 'treiber');
  const { A, B } = p;
  const man = { ...p.man };
  const attrs = (await fs.readFile(path.join(A.dir, '.gitattributes'), 'utf8')) + '.platform/data/*.jsonl text eol=lf merge=platform\n';
  await put(A, man, '.gitattributes', attrs);
  await engine.save(A, 'Merge-Treiber für Modelldateien');
  await engine.sync(A);
  await engine.sync(B);
  await putModel(A, man, edit(p.model, (m) => (findObj(m, 'requirements', R(1)).title = 'A: Titel')));
  await engine.save(A, 'A ändert Titel');
  await engine.sync(A);
  await putModel(B, { ...man }, edit(p.model, (m) => (findObj(m, 'requirements', R(1)).status = 'approved')));
  await engine.save(B, 'B ändert Status');
  await engine.fetch(B);
  const script = fileURLToPath(new URL('./merge-driver.ts', import.meta.url)).split(path.sep).join('/');
  const node = process.execPath.split(path.sep).join('/');
  const driver = `"${node}" "${script}" %O %A %B %P`;
  const r = await ctx.recipe('Probe: eigener Merge-Treiber', () =>
    git.run(['-c', `merge.platform.driver=${driver}`, 'merge', '--no-commit', '--no-ff', `origin/${B.branch}`], B.dir, { ok: [0, 1, 2, 128] }),
  );
  const unmerged = (await git.out(['ls-files', '-u'], B.dir)).trim();
  const obj = findObj(parseModel({ '.platform/project.json': '{}', '.platform/data/requirements.jsonl': await fs.readFile(path.join(B.dir, '.platform/data/requirements.jsonl'), 'utf8') }), 'requirements', R(1));
  ctx.observe('mergeTreiber', {
    rueckgabe: r.exitCode,
    ohneOffeneDateien: unmerged === '',
    beideFelderImErgebnis: obj.title === 'A: Titel' && obj.status === 'approved',
    meldung: r.exitCode === 0 ? '' : git.redact(r.stderr.trim().split('\n')[0] ?? '').slice(0, 200),
  });
  await git.run(['merge', '--abort'], B.dir, { ok: [0, 1, 128] });
}

export async function s08(ctx: Ctx): Promise<void> {
  const treePlumbing = await run08(ctx, 'plumbing');
  const treeIndex = await run08(ctx, 'index');
  ctx.equal('beide Wege (Plumbing und Index) liefern denselben Baum', treePlumbing, treeIndex);
  if (ctx.env.mode === 'file') {
    try {
      await probeMergeDriver(ctx);
    } catch (e) {
      ctx.observe('mergeTreiber', { fehler: ctx.git.redact(e instanceof Error ? e.message : String(e)).slice(0, 300) });
    }
  }
}

// ---------------------------------------------------------------------------------------------
// 9 Echter Modellkonflikt

async function run09(ctx: Ctx, strategy: 'plumbing' | 'index'): Promise<string> {
  const { engine, git } = ctx;
  const tag = strategy === 'plumbing' ? 'Plumbing' : 'Index';
  const p = await setupPair(ctx, `konflikt-${strategy}`);
  const { A, B } = p;
  const manA = { ...p.man };
  const manB = { ...p.man };
  const baseTitle = String(findObj(p.model, 'requirements', R(3)).title);

  const modelA = edit(p.model, (m) => {
    findObj(m, 'requirements', R(3)).title = 'Masse höchstens 1,0 kg';
    m.files.requirements = reqs(m).filter((o) => o.id !== R(5)); // gelöscht …
    m.files.links = links(m).filter((l) => l.target !== R(5) && l.id !== K(3)); // … samt Verknüpfung; Deckel wird verschoben
    reqs(m).push(requirement(nid('A', 'R', 1), 13, 'A: Erdungsanschluss'));
    counters(m).REQ = 13;
    links(m).push(link(nid('A', 'K', 1), 'contains', E(3), E(4)));
  });
  const modelB = edit(p.model, (m) => {
    findObj(m, 'requirements', R(3)).title = 'Masse höchstens 1,5 kg';
    findObj(m, 'requirements', R(5)).description = 'Im Leerlauf unter 2 W.';
    reqs(m).push(requirement(nid('B', 'R', 1), 13, 'B: Typenschild'));
    reqs(m).push(requirement(nid('B', 'R', 2), 14, 'B: Verpackung'));
    counters(m).REQ = 14;
    m.files.links = links(m).filter((l) => l.id !== K(3));
    links(m).push(link(nid('B', 'K', 1), 'contains', E(5), E(4)));
  });

  await putModel(A, manA, modelA);
  const aCommit = (await engine.save(A, 'A: Masse, Leistungsaufnahme gestrichen, Erdung, Deckel verschoben'))!;
  ctx.equal(`${tag}: A pusht zuerst`, (await engine.sync(A)).status, 'pushed');
  await putModel(B, manB, modelB);
  const bCommit = (await engine.save(B, 'B: Masse, Leerlauf, Typenschild, Verpackung, Deckel verschoben'))!;

  const first = await ctx.recipe(`Modellkonflikt erkennen (${tag})`, () => engine.sync(B, { strategy }));
  ctx.equal(`${tag}: Konflikt wird erkannt`, first.status, 'conflicts');
  if (first.status !== 'conflicts') return '';
  const byKey = new Map(first.conflicts.map((c) => [c.key, c]));
  const kField = `requirements/${R(3)}/title`;
  const kDelete = `requirements/${R(5)}/delete-vs-modify`;
  const kParents = `links/${E(4)}/two-parents`;
  ctx.equal(`${tag}: gemeldet werden genau drei Konflikte`, [...byKey.keys()].sort(), [kParents, kDelete, kField].sort());
  const f = byKey.get(kField);
  ctx.check(`${tag}: Feldkonflikt nennt Objekt, Feld, Basis- und beide Werte`, f?.id === R(3) && f.field === 'title' && f.base === baseTitle && f.ours === 'Masse höchstens 1,5 kg' && f.theirs === 'Masse höchstens 1,0 kg', f);
  const d = byKey.get(kDelete);
  ctx.check(`${tag}: „dort gelöscht, hier geändert“ wird gemeldet`, d?.kind === 'delete-vs-modify' && d.deletedBy === 'theirs' && d.message === 'dort gelöscht, hier geändert', d);
  const tp = byKey.get(kParents);
  ctx.check(`${tag}: zwei Eltern werden gemeldet (beide Eltern genannt)`, tp?.kind === 'two-parents' && JSON.stringify(tp.ours) === JSON.stringify([E(5)]) && JSON.stringify(tp.theirs) === JSON.stringify([E(3)]), tp);
  const renum = first.notices.filter((n) => n.kind === 'key-renumbered');
  ctx.check(`${tag}: doppeltes Kürzel REQ-013 wird gemeldet (neu: REQ-015 für das Objekt mit der größeren id)`, renum.length === 1 && renum[0]!.id === nid('B', 'R', 1) && renum[0]!.detail?.newKey === 'REQ-015', renum);
  // solange Konflikte offen sind, ist nichts verändert
  ctx.equal(`${tag}: B steht unverändert auf seinem Commit`, await engine.head(B), bCommit);
  await checkWorktree(ctx, B, manB, [], `${tag}: Arbeitskopie von B ist unverändert`);
  await checkClean(ctx, B, `${tag}: B bei offenem Konflikt`);
  ctx.check(`${tag}: kein angefangener Merge bleibt zurück`, !(await exists(path.join(B.dir, '.git', 'MERGE_HEAD'))));
  ctx.equal(`${tag}: der Stand der anderen Seite liegt lokal vor (nichts verloren)`, await engine.rev(B, `origin/${B.branch}`), aCommit);

  // Entscheidungen: Titel von dort, gelöschtes Objekt behalten (unsere Änderung), Deckel bleibt unter unserem Elternteil
  const resolutions = { [kField]: 'theirs', [kDelete]: 'ours', [kParents]: 'ours' } as const;
  const second = await ctx.recipe(`Modellkonflikt auflösen (${tag})`, () => engine.sync(B, { strategy, resolutions }));
  ctx.equal(`${tag}: mit Entscheidungen wird zusammengeführt`, second.status, 'merged');
  const m = await modelAt(ctx, B, 'HEAD');
  const req = new Map(reqs(m).map((o) => [o.id, o]));
  ctx.equal(`${tag}: Titel wie entschieden (von dort)`, req.get(R(3))?.title, 'Masse höchstens 1,0 kg');
  ctx.equal(`${tag}: gelöscht-gegen-geändert wie entschieden (behalten, mit unserer Änderung)`, req.get(R(5))?.description, 'Im Leerlauf unter 2 W.');
  ctx.equal(
    `${tag}: Kürzel sind eindeutig, das neuere Objekt wurde umnummeriert`,
    [req.get(nid('A', 'R', 1))?.key, req.get(nid('B', 'R', 1))?.key, req.get(nid('B', 'R', 2))?.key],
    ['REQ-013', 'REQ-015', 'REQ-014'],
  );
  ctx.equal(`${tag}: Zähler steht auf dem höchsten vergebenen Kürzel`, counters(m).REQ, 15);
  const containsDeckel = links(m).filter((l) => l.type === 'contains' && l.target === E(4)).map((l) => l.source);
  ctx.equal(`${tag}: Deckel hat genau einen Elternteil (unseren)`, containsDeckel, [E(5)]);
  const allKeys = [...reqs(m), ...els(m)].map((o) => o.key);
  ctx.equal(`${tag}: kein Kürzel doppelt`, new Set(allKeys).size, allKeys.length);
  ctx.equal(`${tag}: Merge-Commit hat zwei Eltern`, await parents(ctx, B), [bCommit, aCommit]);
  // nichts geht verloren: die unterlegenen Werte stehen weiter in der Historie
  const oldB = await git.out(['show', `${bCommit}:.platform/data/requirements.jsonl`], B.dir);
  ctx.check(`${tag}: der überstimmte Wert bleibt in der Historie abrufbar`, oldB.includes('Masse höchstens 1,5 kg'));
  await checkClean(ctx, B, `${tag}: B nach dem Auflösen`);
  ctx.equal(`${tag}: A holt per Vorspulen`, (await engine.sync(A)).status, 'fast-forward');
  ctx.equal(`${tag}: A und B haben denselben Inhalt`, await engine.rev(A, 'HEAD^{tree}'), await engine.rev(B, 'HEAD^{tree}'));
  return engine.rev(A, 'HEAD^{tree}');
}

export async function s09(ctx: Ctx): Promise<void> {
  const t1 = await run09(ctx, 'plumbing');
  if (ctx.env.mode === 'file') {
    const t2 = await run09(ctx, 'index');
    ctx.equal('beide Wege (Plumbing und Index) liefern denselben Baum', t1, t2);
  }
}

// ---------------------------------------------------------------------------------------------
// 10 Konflikt an einer großen Datei

async function run10(ctx: Ctx, strategy: 'plumbing' | 'index'): Promise<void> {
  const { engine } = ctx;
  const tag = strategy === 'plumbing' ? 'Plumbing' : 'Index';
  const p = await setupPair(ctx, `datei-${strategy}`);
  const { A, B } = p;
  const man = { ...p.man };
  const v = (name: string): { bytes: Buffer; sha: string } => content('gehaeuse', `konflikt-${name}`, 200_000);
  await engine.hydrate(B, [P_GEHAEUSE]);

  // --- Runde 1: „eigene Fassung“ (und eine Textdatei: „andere Fassung“)
  await put(A, man, P_GEHAEUSE, v('A1').bytes);
  const boardA = boardText(2);
  await put(A, man, P_BOARD, boardA);
  const a1 = (await engine.save(A, 'A: Gehäuse A1, Schaltplan'))!;
  await engine.sync(A);
  await fs.writeFile(path.join(B.dir, P_GEHAEUSE), v('B1').bytes);
  await fs.writeFile(path.join(B.dir, P_BOARD), boardText(1) + '(text "von B")\n');
  const b1 = (await engine.save(B, 'B: Gehäuse B1, Schaltplan'))!;

  const open = await ctx.recipe(`Dateikonflikt erkennen (${tag})`, () => engine.sync(B, { strategy }));
  ctx.equal(`${tag}: Konflikt an der großen Datei wird erkannt`, open.status, 'conflicts');
  if (open.status !== 'conflicts') return;
  ctx.equal(`${tag}: betroffen sind genau die beidseitig geänderten Dateien`, open.fileConflicts.map((c) => [c.path, c.kind]), [
    [P_BOARD, 'both-modified'],
    [P_GEHAEUSE, 'both-modified'],
  ]);
  const gc = open.fileConflicts.find((c) => c.path === P_GEHAEUSE);
  ctx.check(`${tag}: die drei Fassungen der großen Datei sind benannt (LFS-Objekt-ids)`, gc?.base?.lfs?.oid === p.man[P_GEHAEUSE]!.sha && gc?.ours?.lfs?.oid === v('B1').sha && gc?.theirs?.lfs?.oid === v('A1').sha, gc);
  if (strategy === 'index') {
    ctx.observe('indexWeg_nachAbbruch_ausLokalemSpeicherWiederhergestellt', [...engine.lastRehydrated]);
    ctx.note('Index-Weg: `git merge --no-commit` und `git merge --abort` schreiben die beidseitig geänderte große Datei als Zeiger in die Arbeitskopie; der Versuch stellt sie danach aus dem lokalen LFS-Speicher wieder her (Nacharbeit, die der Plumbing-Weg nicht braucht).');
  }
  ctx.equal(`${tag}: bei offenem Konflikt ist nichts verändert`, [await engine.head(B), await sha256File(path.join(B.dir, P_GEHAEUSE))], [b1, v('B1').sha]);
  await checkClean(ctx, B, `${tag}: B bei offenem Dateikonflikt`);

  const r1 = await ctx.recipe(`Dateikonflikt auflösen: eigene Fassung (${tag})`, () => engine.sync(B, { strategy, files: { [P_GEHAEUSE]: 'ours', [P_BOARD]: 'theirs' } }));
  ctx.equal(`${tag}: Auflösung „eigene Fassung“ wird zusammengeführt`, r1.status, 'merged');
  ctx.equal(`${tag}: eigene Fassung liegt in der Arbeitskopie (weiter als Inhalt)`, await sha256File(path.join(B.dir, P_GEHAEUSE)), v('B1').sha);
  ctx.equal(`${tag}: Textdatei wie entschieden (andere Fassung)`, sha256(await fs.readFile(path.join(B.dir, P_BOARD))), sha256(boardA));
  await checkClean(ctx, B, `${tag}: B nach „eigene Fassung“`);
  const C = await engine.cloneLazy(p.ref.url, p.ref.branch, ctx.dir(`datei-${strategy}-C`), 'C');
  ctx.equal(`${tag}: im Remote steht die eigene Fassung`, (await pointerOnDisk(path.join(C.dir, P_GEHAEUSE)))?.oid, v('B1').sha);
  const tmp = path.join(ctx.env.root, `s${ctx.id}-${strategy}-alt.bin`);
  await engine.readVersion(C, a1, P_GEHAEUSE, tmp);
  ctx.equal(`${tag}: die andere Fassung bleibt aus der Historie abrufbar (SHA-256)`, await sha256File(tmp), v('A1').sha);

  // --- Runde 2: „andere Fassung“
  await engine.sync(A);
  await put(A, man, P_GEHAEUSE, v('A2').bytes);
  await engine.save(A, 'A: Gehäuse A2');
  await engine.sync(A);
  await fs.writeFile(path.join(B.dir, P_GEHAEUSE), v('B2').bytes);
  const b2 = (await engine.save(B, 'B: Gehäuse B2'))!;
  const r2 = await ctx.recipe(`Dateikonflikt auflösen: andere Fassung (${tag})`, () => engine.sync(B, { strategy, files: { [P_GEHAEUSE]: 'theirs' } }));
  ctx.equal(`${tag}: Auflösung „andere Fassung“ wird zusammengeführt`, r2.status, 'merged');
  ctx.equal(`${tag}: in der Arbeitskopie steht der Zeiger auf die andere Fassung (nichts geladen)`, (await pointerOnDisk(path.join(B.dir, P_GEHAEUSE)))?.oid, v('A2').sha);
  await checkClean(ctx, B, `${tag}: B nach „andere Fassung“`);
  await engine.hydrate(B, [P_GEHAEUSE]);
  ctx.equal(`${tag}: andere Fassung lässt sich laden (SHA-256)`, await sha256File(path.join(B.dir, P_GEHAEUSE)), v('A2').sha);
  ctx.equal(`${tag}: C holt`, (await engine.sync(C)).status, 'fast-forward');
  await engine.readVersion(C, b2, P_GEHAEUSE, tmp);
  ctx.equal(`${tag}: die eigene, überstimmte Fassung ist im Remote angekommen und abrufbar (SHA-256)`, await sha256File(tmp), v('B2').sha);

  // --- Runde 3: „beide behalten“
  await engine.sync(A);
  await put(A, man, P_GEHAEUSE, v('A3').bytes);
  const a3 = (await engine.save(A, 'A: Gehäuse A3'))!;
  await engine.sync(A);
  await fs.writeFile(path.join(B.dir, P_GEHAEUSE), v('B3').bytes);
  await engine.save(B, 'B: Gehäuse B3');
  const r3 = await ctx.recipe(`Dateikonflikt auflösen: beide behalten (${tag})`, () => engine.sync(B, { strategy, files: { [P_GEHAEUSE]: 'both' } }));
  ctx.equal(`${tag}: Auflösung „beide behalten“ wird zusammengeführt`, r3.status, 'merged');
  const copy = Engine.copyName(P_GEHAEUSE, a3.slice(0, 7));
  ctx.equal(`${tag}: die zweite Datei trägt einen Namenszusatz`, r3.status === 'merged' ? r3.addedCopies : [], [copy]);
  ctx.equal(`${tag}: eigene Fassung unter dem alten Namen`, await sha256File(path.join(B.dir, P_GEHAEUSE)), v('B3').sha);
  ctx.equal(`${tag}: andere Fassung als zweite Datei (Zeiger, nichts geladen)`, (await pointerOnDisk(path.join(B.dir, copy)))?.oid, v('A3').sha);
  await checkClean(ctx, B, `${tag}: B nach „beide behalten“`);
  ctx.equal(`${tag}: C holt den Stand mit beiden Dateien`, (await engine.sync(C)).status, 'fast-forward');
  await engine.hydrate(C, [P_GEHAEUSE, copy]);
  ctx.equal(`${tag}: beide Inhalte sind abrufbar (SHA-256)`, [await sha256File(path.join(C.dir, P_GEHAEUSE)), await sha256File(path.join(C.dir, copy))], [v('B3').sha, v('A3').sha]);
  await checkClean(ctx, C, `${tag}: C am Ende`);
  ctx.equal(`${tag}: A holt per Vorspulen`, (await engine.sync(A)).status, 'fast-forward');
  await checkClean(ctx, A, `${tag}: A am Ende`);
}

export async function s10(ctx: Ctx): Promise<void> {
  await run10(ctx, 'plumbing');
  if (ctx.env.mode === 'file') await run10(ctx, 'index');
}

// ---------------------------------------------------------------------------------------------
// 11 Notausgang für das ganze Projekt

export async function s11(ctx: Ctx): Promise<void> {
  const { engine } = ctx;
  const p = await setupPair(ctx, 'notausgang');
  const { A, B } = p;
  const manA = { ...p.man };
  const manB = { ...p.man };
  const v = (name: string): { bytes: Buffer; sha: string } => content('gehaeuse', `konflikt-${name}`, 200_000);

  // --- „Stand dieses Rechners“
  await putModel(A, manA, edit(p.model, (m) => (findObj(m, 'requirements', R(1)).title = 'A will IP65')));
  await put(A, manA, P_GEHAEUSE, v('A1').bytes);
  const a1 = (await engine.save(A, 'A: Stand 1'))!;
  await engine.sync(A);
  await putModel(B, manB, edit(p.model, (m) => (findObj(m, 'requirements', R(1)).title = 'B will IP67')));
  await put(B, manB, P_GEHAEUSE, v('B1').bytes);
  const b1 = (await engine.save(B, 'B: Stand 1'))!;
  await engine.fetch(B);
  const treeB1 = await engine.rev(B, 'HEAD^{tree}');
  const tipBefore = await remoteTip(ctx, p);
  const mine = await ctx.recipe('Notausgang: Stand dieses Rechners', async () => {
    const c = await engine.emergency(B, 'mine');
    const pushed = await engine.push(B);
    ctx.check('„dieser Rechner“: Push ohne Erzwingen gelingt', pushed.status === 'ok', pushed);
    return c;
  });
  ctx.equal('„dieser Rechner“: Merge-Commit mit zwei Eltern', await parents(ctx, B, mine), [b1, a1]);
  ctx.equal('„dieser Rechner“: Inhalt entspricht genau der eigenen Seite', await engine.rev(B, `${mine}^{tree}`), treeB1);
  ctx.equal('„dieser Rechner“: Remote zeigt auf den neuen Commit', await remoteTip(ctx, p), mine);
  ctx.check('„dieser Rechner“: der alte Remote-Stand ist Vorfahre (nichts umgeschrieben)', await isAncestor(ctx, B, tipBefore, mine));
  await checkWorktree(ctx, B, manB, [P_GEHAEUSE], '„dieser Rechner“: Arbeitskopie von B unverändert');
  await checkClean(ctx, B, '„dieser Rechner“: B');
  ctx.equal('A holt per Vorspulen', (await engine.sync(A)).status, 'fast-forward');
  await checkWorktree(ctx, A, manB, [P_DECKEL, P_DATENBLATT], 'A hat jetzt den Stand von B');
  const tmp = path.join(ctx.env.root, `s${ctx.id}-alt.bin`);
  const C = await engine.cloneLazy(p.ref.url, p.ref.branch, ctx.dir('notausgang-C'), 'C');
  await engine.readVersion(C, a1, P_GEHAEUSE, tmp);
  ctx.equal('die verworfene Seite (A) bleibt in der Historie abrufbar, auch ihre große Datei (SHA-256)', await sha256File(tmp), v('A1').sha);

  // --- „Stand des anderen Rechners“
  Object.assign(manA, manB);
  await putModel(A, manA, edit(p.model, (m) => (findObj(m, 'requirements', R(2)).title = 'A: bis +60 °C')));
  await put(A, manA, P_GEHAEUSE, v('A2').bytes);
  const a2 = (await engine.save(A, 'A: Stand 2'))!;
  await engine.sync(A);
  await putModel(B, manB, edit(p.model, (m) => (findObj(m, 'requirements', R(2)).title = 'B: bis +70 °C')));
  await put(B, manB, P_GEHAEUSE, v('B2').bytes);
  const b2 = (await engine.save(B, 'B: Stand 2'))!;
  await engine.fetch(B);
  const treeA2 = await engine.rev(B, `origin/${B.branch}^{tree}`);
  const tipBefore2 = await remoteTip(ctx, p);
  const theirs = await ctx.recipe('Notausgang: Stand des anderen Rechners', async () => {
    const c = await engine.emergency(B, 'theirs');
    const pushed = await engine.push(B);
    ctx.check('„anderer Rechner“: Push ohne Erzwingen gelingt', pushed.status === 'ok', pushed);
    return c;
  });
  ctx.equal('„anderer Rechner“: Merge-Commit mit zwei Eltern', await parents(ctx, B, theirs), [b2, a2]);
  ctx.equal('„anderer Rechner“: Inhalt entspricht genau der anderen Seite', await engine.rev(B, `${theirs}^{tree}`), treeA2);
  ctx.check('„anderer Rechner“: der alte Remote-Stand ist Vorfahre (nichts umgeschrieben)', await isAncestor(ctx, B, tipBefore2, theirs));
  await checkWorktree(ctx, B, manA, [], '„anderer Rechner“: Arbeitskopie von B zeigt den Stand von A (große Datei als Zeiger)');
  await checkClean(ctx, B, '„anderer Rechner“: B');
  ctx.equal('C holt', (await engine.sync(C)).status, 'fast-forward');
  await engine.readVersion(C, b2, P_GEHAEUSE, tmp);
  ctx.equal('die verworfene eigene Seite (B) ist im Remote angekommen und abrufbar (SHA-256)', await sha256File(tmp), v('B2').sha);
  ctx.equal('Historie: 7 Commits (Anlegen, 4 Arbeits-Commits beider Seiten, 2 Merge-Commits)', (await ctx.git.out(['rev-list', '--count', 'HEAD'], B.dir)).trim(), '7');
}

// ---------------------------------------------------------------------------------------------
// 12 Zurücksetzen auf einen früheren Stand ohne Löschen

export async function s12(ctx: Ctx): Promise<void> {
  const { engine } = ctx;
  const p = await setupPair(ctx, 'zurueck');
  const { A, B } = p;
  const man1 = { ...p.man };
  const man = { ...p.man };
  const c1 = p.base;
  await putModel(A, man, edit(p.model, (m) => (findObj(m, 'requirements', R(1)).title = 'Stand 2')));
  await put(A, man, P_GEHAEUSE, SMALL.gehaeuse(2).bytes);
  await engine.save(A, 'Stand 2');
  await putModel(A, man, edit(p.model, (m) => (findObj(m, 'requirements', R(1)).title = 'Stand 3')));
  await put(A, man, P_GEHAEUSE, SMALL.gehaeuse(3).bytes);
  await put(A, man, 'files/mechanical/halter.stl', SMALL.extra('halter').bytes);
  const c3 = (await engine.save(A, 'Stand 3'))!;
  await engine.sync(A);
  const man3 = { ...man };
  ctx.equal('B holt Stand 3', (await engine.sync(B)).status, 'fast-forward');

  const c4 = await ctx.recipe('Zurücksetzen auf einen früheren Stand', async () => {
    const c = await engine.restore(A, c1);
    await engine.push(A);
    return c;
  });
  ctx.equal('neuer Commit hat den Inhalt des alten Commits', await engine.rev(A, `${c4}^{tree}`), await engine.rev(A, `${c1}^{tree}`));
  ctx.equal('neuer Commit hängt an der Spitze (ein Elternteil: Stand 3)', await parents(ctx, A, c4), [c3]);
  ctx.check('die in Stand 3 hinzugekommene Datei ist aus der Arbeitskopie verschwunden', !(await exists(path.join(A.dir, 'files/mechanical/halter.stl'))));
  await engine.hydrate(A, lfsPaths(man1));
  await checkWorktree(ctx, A, man1, lfsPaths(man1), 'A nach dem Zurücksetzen (inkl. großer Dateien)');
  await checkClean(ctx, A, 'A nach dem Zurücksetzen');
  ctx.equal('B holt den zurückgesetzten Stand', (await engine.sync(B)).status, 'fast-forward');
  await engine.hydrate(B, [P_GEHAEUSE]);
  await checkWorktree(ctx, B, man1, [P_GEHAEUSE], 'B nach dem Zurücksetzen (alte Fassung der großen Datei geladen)');
  await checkClean(ctx, B, 'B nach dem Zurücksetzen');

  const c5 = await engine.restore(A, c3);
  await engine.push(A);
  ctx.equal('wieder vorwärts: Inhalt von Stand 3', await engine.rev(A, `${c5}^{tree}`), await engine.rev(A, `${c3}^{tree}`));
  await engine.hydrate(A, lfsPaths(man3));
  await checkWorktree(ctx, A, man3, lfsPaths(man3), 'A wieder auf Stand 3');
  ctx.equal('B holt Stand 3 erneut', (await engine.sync(B)).status, 'fast-forward');
  await engine.hydrate(B, [P_GEHAEUSE, 'files/mechanical/halter.stl']);
  await checkWorktree(ctx, B, man3, [P_GEHAEUSE, 'files/mechanical/halter.stl'], 'B wieder auf Stand 3');
  ctx.equal('Historie: 5 Commits, nichts gelöscht', (await ctx.git.out(['rev-list', '--count', 'HEAD'], B.dir)).trim(), '5');
  ctx.check('alle früheren Stände sind Vorfahren der Spitze', (await isAncestor(ctx, B, c1, 'HEAD')) && (await isAncestor(ctx, B, c3, 'HEAD')) && (await isAncestor(ctx, B, c4, 'HEAD')));
  await checkClean(ctx, B, 'B am Ende');
}

// ---------------------------------------------------------------------------------------------
// 13 Offline

export async function s13(ctx: Ctx): Promise<void> {
  const { engine } = ctx;
  const p = await setupPair(ctx, 'offline');
  const { A, B } = p;
  const manA = { ...p.man };
  const manB = { ...p.man };

  // A arbeitet ohne Netz: zwei Commits, einer mit großer Datei
  const editA1 = (m: Model): void => void (findObj(m, 'requirements', R(1)).title = 'A offline: IP65');
  await putModel(A, manA, edit(p.model, editA1));
  const gA = await put(A, manA, P_GEHAEUSE, SMALL.gehaeuse(2).bytes);
  const a1 = (await engine.save(A, 'A offline 1'))!;
  const failed = await ctx.recipe('Push ohne Netz', () => offline(ctx, p.ref, () => ctx.timed('pushOhneNetzMs', () => engine.push(A))));
  ctx.equal('Push ohne Netz schlägt fehl (als Netzfehler erkannt, nicht als Abweisung)', failed.status, 'failed');
  ctx.equal('der lokale Commit bleibt erhalten', await engine.head(A), a1);
  ctx.equal('A ist einen Commit voraus', await engine.aheadBehind(A), { ahead: 1, behind: 0 });
  const off = await offline(ctx, p.ref, () => engine.sync(A));
  ctx.equal('Abgleich ohne Netz meldet „offline“ und ändert nichts', [off.status, await engine.head(A)], ['offline', a1]);
  await checkClean(ctx, A, 'A ohne Netz');
  ctx.equal('im Remote ist nichts angekommen', await remoteTip(ctx, p), p.base);

  // inzwischen pusht die andere Seite (ohne Überschneidung)
  const editB1 = (m: Model): void => void (findObj(m, 'requirements', R(4)).status = 'approved');
  await putModel(B, manB, edit(p.model, editB1));
  const dB = await put(B, manB, P_DECKEL, SMALL.deckel(2).bytes);
  await engine.save(B, 'B online 1');
  ctx.equal('B pusht inzwischen', (await engine.sync(B)).status, 'pushed');

  // A ist wieder online: Push wird abgewiesen → holen, zusammenführen, pushen
  const direct = await engine.push(A);
  ctx.equal('späterer Push wird abgewiesen, weil die andere Seite schneller war', direct.status, 'rejected');
  const s = await ctx.recipe('Abgleich nach Offline-Phase', () => engine.sync(A));
  ctx.equal('Abgleich führt beide Seiten zusammen (wie Szenario 8)', s.status, 'merged');
  const expected: Manifest = { ...p.man };
  expectModel(expected, edit(edit(p.model, editA1), editB1));
  expected[P_GEHAEUSE] = { sha: gA, lfs: true };
  expected[P_DECKEL] = { sha: dB, lfs: true };
  await checkWorktree(ctx, A, expected, [P_GEHAEUSE, P_DATENBLATT], 'A nach dem Abgleich');
  ctx.equal('B holt', (await engine.sync(B)).status, 'fast-forward');
  await engine.hydrate(B, [P_GEHAEUSE]);
  ctx.equal('die offline entstandene große Datei ist bei B abrufbar (SHA-256)', await sha256File(path.join(B.dir, P_GEHAEUSE)), gA);
  await checkWorktree(ctx, B, expected, [P_GEHAEUSE, P_DECKEL], 'B nach dem Abgleich');

  // zweite Offline-Phase mit echter Überschneidung (wie Szenario 9)
  const base2 = await modelAt(ctx, A, 'HEAD');
  await putModel(A, manA, edit(base2, (m) => (findObj(m, 'requirements', R(6)).title = 'A offline: Deckel mit Rändelschraube')));
  const a2 = (await engine.save(A, 'A offline 2'))!;
  ctx.equal('zweiter Push ohne Netz schlägt fehl', (await offline(ctx, p.ref, () => engine.push(A))).status, 'failed');
  await putModel(B, manB, edit(base2, (m) => (findObj(m, 'requirements', R(6)).title = 'B: Deckel mit Schnellverschluss')));
  await engine.save(B, 'B online 2');
  await engine.sync(B);
  const conflict = await engine.sync(A);
  ctx.equal('nach der Offline-Phase wird der Modellkonflikt erkannt', conflict.status, 'conflicts');
  ctx.equal('A steht bei offenem Konflikt weiter auf seinem Commit', await engine.head(A), a2);
  if (conflict.status === 'conflicts') {
    ctx.equal('gemeldet: dasselbe Feld', conflict.conflicts.map((c) => [c.id, c.field, c.ours, c.theirs]), [[R(6), 'title', 'A offline: Deckel mit Rändelschraube', 'B: Deckel mit Schnellverschluss']]);
    const resolved = await engine.sync(A, { resolutions: { [conflict.conflicts[0]!.key]: 'ours' } });
    ctx.equal('mit Entscheidung zusammengeführt und gepusht', resolved.status, 'merged');
  }
  ctx.equal('B holt', (await engine.sync(B)).status, 'fast-forward');
  ctx.equal('beide Seiten haben denselben Inhalt', await engine.rev(A, 'HEAD^{tree}'), await engine.rev(B, 'HEAD^{tree}'));
  ctx.equal('Ergebnis wie entschieden', findObj(await modelAt(ctx, B, 'HEAD'), 'requirements', R(6)).title, 'A offline: Deckel mit Rändelschraube');
  await checkClean(ctx, A, 'A am Ende');
  await checkClean(ctx, B, 'B am Ende');
}
