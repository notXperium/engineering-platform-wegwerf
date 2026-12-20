// Szenarien 1–6: Anlegen, Laden ohne große Dateien, bei Bedarf laden, alles laden, freigeben, alte Fassung.
// Die sechs Szenarien bauen aufeinander auf (ein Projekt, Rechner A legt an, Rechner B lädt).
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { type Repo, parsePointer, pointerOnDisk } from './engine.ts';
import { BIG, P_BAUGRUPPE, P_BOARD, P_DATENBLATT, P_DECKEL, P_GEHAEUSE, cloneModel, fid, findObj, sha256, sha256File } from './fixtures.ts';
import { type Ctx, type Manifest, type ProjectRef, Skip, checkClean, checkLocalOids, checkWorktree, exists, mb, repoSizes } from './harness.ts';
import type { Model } from './model.ts';
import { lfsOids, lfsPaths, put, putModel, seedProject } from './proj.ts';

interface Chain {
  ref: ProjectRef;
  A: Repo;
  B?: Repo;
  /** erwarteter Stand des neuesten Commits */
  man: Manifest;
  model: Model;
  commit1: string;
  commit2: string;
  /** Objekt-ids der alten Fassungen (nur in Commit 1) */
  oldOids: string[];
  randomPath?: string;
}

function chain(ctx: Ctx): Chain {
  const c = ctx.env.shared.chain as Chain | undefined;
  if (!c) throw new Skip('Szenario 1 hat kein Projekt bereitgestellt');
  return c;
}
function chainB(ctx: Ctx): Chain & { B: Repo } {
  const c = chain(ctx);
  if (!c.B) throw new Skip('Szenario 2 hat keine zweite Arbeitskopie bereitgestellt');
  return c as Chain & { B: Repo };
}

// ---------------------------------------------------------------------------------------------

export async function s01(ctx: Ctx): Promise<void> {
  const { engine, git } = ctx;
  const ref = await ctx.project('projekt');
  const man: Manifest = {};
  const A = await ctx.recipe('Projekt anlegen', async () => {
    const repo = await engine.init(ctx.dir('A'), ref.url, ref.branch, 'A');
    return repo;
  });
  const model = await seedProject(A, man, 'big');
  // höchstens eine kleine Zufallsdatei je Lauf: beweist, dass in diesem Lauf wirklich hoch- und heruntergeladen wird
  const randomPath = 'files/documentation/lauf.bin';
  await put(A, man, randomPath, randomBytes(50_000));

  const commit1 = await ctx.timed('ersterCommitMs', async () => (await engine.save(A, 'Projekt angelegt'))!);
  ctx.check('erster Commit ist angelegt', /^[0-9a-f]{40}$/.test(commit1));
  const names = (await git.out(['ls-tree', '-r', '--name-only', commit1], A.dir)).split('\n');
  ctx.check('LFS-Regeln (.gitattributes) sind Teil des ersten Commits', names.includes('.gitattributes'));
  const attr = await git.out(['check-attr', 'filter', 'merge', 'text', '--', P_GEHAEUSE, '.platform/data/elements.jsonl', P_BOARD], A.dir);
  ctx.check('Attribute: große Datei → filter=lfs, -merge, -text', attr.includes(`${P_GEHAEUSE}: filter: lfs`) && attr.includes(`${P_GEHAEUSE}: merge: unset`) && attr.includes(`${P_GEHAEUSE}: text: unset`), attr);
  ctx.check('Attribute: Modelldatei → -merge, Text', attr.includes('.platform/data/elements.jsonl: merge: unset') && attr.includes('.platform/data/elements.jsonl: text: set'), attr);
  ctx.check('Attribute: Datei unter files/ → -merge', attr.includes(`${P_BOARD}: merge: unset`), attr);

  const pushed = await ctx.recipe('Sichern und hochladen', async () => {
    const t0 = performance.now();
    const r = await engine.push(A, true);
    ctx.metric('ersterPushMs', performance.now() - t0);
    return r;
  });
  ctx.check('erster Push gelingt', pushed.status === 'ok', pushed);
  ctx.check('LFS-Hooks sind in der Arbeitskopie eingerichtet (pre-push)', await exists(path.join(A.dir, '.git', 'hooks', 'pre-push')));

  // zweiter Commit: neue Fassungen zweier großer Dateien + Modelländerung → es gibt „alte Fassungen“
  const oldOids = [man[P_GEHAEUSE]!.sha, man[P_DECKEL]!.sha];
  await put(A, man, P_GEHAEUSE, BIG.gehaeuse(2).bytes);
  await put(A, man, P_DECKEL, BIG.deckel(2).bytes);
  const m2 = cloneModel(model);
  findObj(m2, 'requirements', fid('R', 1)).status = 'approved';
  await putModel(A, man, m2);
  const commit2 = (await engine.save(A, 'Gehäuse und Deckel überarbeitet'))!;
  const pushed2 = await engine.push(A);
  ctx.check('zweiter Push gelingt', pushed2.status === 'ok', pushed2);

  // Was liegt im Remote? Den Zweig ohne LFS in ein leeres bare-Repository holen und die Blobs ansehen.
  const probe = ctx.dir('probe.git');
  await fs.mkdir(probe, { recursive: true });
  git.label(probe, '<probe>');
  await git.run(['init', '-q', '--bare'], probe, { quiet: true });
  await ctx.recipe('Prüfen, was im Remote liegt', async () => {
    await git.run(['fetch', '-q', '--no-tags', ref.url, `refs/heads/${ref.branch}`], probe);
  });
  const remoteHead = await git.out(['rev-parse', 'FETCH_HEAD'], probe);
  ctx.equal('Remote-Zweig zeigt auf den zweiten Commit', remoteHead, commit2);
  const probeRepo: Repo = { dir: probe, url: ref.url, branch: ref.branch, name: 'probe' };
  const problems: string[] = [];
  for (const p of lfsPaths(man)) {
    const [blob] = await engine.catFiles(probeRepo, [`FETCH_HEAD:${p}`]);
    const pointer = blob ? parsePointer(blob) : null;
    if (!pointer) problems.push(`${p}: kein Zeiger (${blob?.length ?? 0} Bytes)`);
    else if (pointer.oid !== man[p]!.sha) problems.push(`${p}: Zeiger passt nicht zum Inhalt`);
    else if (blob!.length > 200) problems.push(`${p}: Zeiger ungewöhnlich groß`);
  }
  ctx.check(`im Remote liegen alle ${lfsPaths(man).length} Binärdateien als LFS-Zeiger (Objekt-id = SHA-256 des Inhalts)`, problems.length === 0, problems);
  const [boardBlob] = await engine.catFiles(probeRepo, [`FETCH_HEAD:${P_BOARD}`]);
  ctx.check('Textdatei liegt als normaler Git-Inhalt im Remote, mit LF', !!boardBlob && sha256(boardBlob) === man[P_BOARD]!.sha && !boardBlob.includes(13));
  ctx.check('im Probe-Repository liegen keine LFS-Objekte', (await engine.localOids(probeRepo)).length === 0);
  if (ref.bareDir) {
    const missing: string[] = [];
    for (const oid of [...lfsOids(man), ...oldOids]) {
      if (!(await exists(path.join(ref.bareDir, 'lfs', 'objects', oid.slice(0, 2), oid.slice(2, 4), oid)))) missing.push(oid.slice(0, 12));
    }
    ctx.check('LFS-Speicher des Remotes enthält alle Objekte aller Fassungen', missing.length === 0, missing);
  }
  const sizes = await repoSizes(A);
  ctx.metric('A_arbeitskopieMB', mb(sizes.worktree));
  ctx.metric('A_gitMB', mb(sizes.git));
  ctx.metric('A_lfsMB', mb(sizes.lfs));
  await checkClean(ctx, A, 'A nach dem Push');
  ctx.env.shared.chain = { ref, A, man, model: m2, commit1, commit2, oldOids, randomPath } satisfies Chain;
}

// ---------------------------------------------------------------------------------------------

export async function s02(ctx: Ctx): Promise<void> {
  const c = chain(ctx);
  const { engine, git } = ctx;
  const B = await ctx.recipe('Laden ohne große Dateien', async () =>
    ctx.timed('klonOhneLfsMs', () => engine.cloneLazy(c.ref.url, c.ref.branch, ctx.dir('B'), 'B')),
  );
  c.B = B;
  ctx.equal('B steht auf demselben Commit wie A', await engine.head(B), c.commit2);
  await checkWorktree(ctx, B, c.man, [], 'B nach dem Laden');
  const pointers: string[] = [];
  for (const p of lfsPaths(c.man)) if (await pointerOnDisk(path.join(B.dir, p))) pointers.push(p);
  ctx.equal('alle großen Dateien sind Zeigerdateien', pointers.length, lfsPaths(c.man).length);
  await checkLocalOids(ctx, B, [], 'B nach dem Laden');
  await checkClean(ctx, B, 'B nach dem Laden');
  const sizes = await repoSizes(B);
  ctx.metric('arbeitskopieMB', mb(sizes.worktree));
  ctx.metric('gitMB', mb(sizes.git));
  ctx.metric('lfsMB', mb(sizes.lfs));
  ctx.metric('gesamtMB', mb(sizes.total));
  ctx.observe('fetchRefspec', await git.out(['config', '--get-all', 'remote.origin.fetch'], B.dir));

  // Gegenprobe (nur lokal, das Verhalten liegt im LFS-Client): die Alternative lfs.fetchexclude=*
  if (ctx.env.mode === 'file') {
    const alt = ctx.dir('B-fetchexclude');
    git.label(alt, 'B2');
    await git.run(['clone', '-q', '--single-branch', '--branch', c.ref.branch, '--no-tags', '-c', 'lfs.fetchexclude=*', c.ref.url, alt], ctx.env.root, { smudge: true });
    const altRepo: Repo = { ...B, dir: alt, name: 'B2' };
    const altPointers = (await Promise.all(lfsPaths(c.man).map((p) => pointerOnDisk(path.join(alt, p))))).filter(Boolean).length;
    ctx.observe('variante_fetchexclude_zeigerNachKlon', `${altPointers}/${lfsPaths(c.man).length}`);
    await git.run(['lfs', 'pull', 'origin', `--include=${P_DATENBLATT}`], alt, { smudge: true });
    const stillPointer = (await pointerOnDisk(path.join(alt, P_DATENBLATT))) !== null;
    ctx.observe('variante_fetchexclude_einzeldateiMitInclude', stillPointer ? 'bleibt Zeiger (exclude gewinnt)' : 'geladen');
    await git.run(['lfs', 'pull', 'origin', `--include=${P_DATENBLATT}`, '--exclude='], alt, { smudge: true });
    ctx.observe('variante_fetchexclude_einzeldateiMitIncludeUndLeeremExclude', (await pointerOnDisk(path.join(alt, P_DATENBLATT))) ? 'bleibt Zeiger' : 'geladen');
    ctx.observe('variante_fetchexclude_objekte', (await engine.localOids(altRepo)).length);
  }
}

// ---------------------------------------------------------------------------------------------

export async function s03(ctx: Ctx): Promise<void> {
  const c = chainB(ctx);
  const { engine, git } = ctx;
  const B = c.B;
  const progress = path.join(ctx.env.root, `s${ctx.id}-progress.txt`);
  await ctx.recipe('Eine große Datei bei Bedarf laden', () => ctx.timed('einzeldateiMs', () => engine.hydrate(B, [P_GEHAEUSE], progress)));
  ctx.metric('einzeldateiMB', mb(BIG.gehaeuse(2).size));
  const sizes = await repoSizes(B);
  ctx.metric('arbeitskopieMB', mb(sizes.worktree));
  ctx.metric('gitMB', mb(sizes.git));
  ctx.metric('lfsMB', mb(sizes.lfs));
  ctx.metric('gesamtMB', mb(sizes.total));
  ctx.equal('die angeforderte Datei hat den richtigen Inhalt (SHA-256)', await sha256File(path.join(B.dir, P_GEHAEUSE)), c.man[P_GEHAEUSE]!.sha);
  await checkWorktree(ctx, B, c.man, [P_GEHAEUSE], 'B nach Einzeldatei');
  await checkLocalOids(ctx, B, [c.man[P_GEHAEUSE]!.sha], 'B nach Einzeldatei');
  await checkClean(ctx, B, 'B nach Einzeldatei');
  let progressText = '';
  try {
    progressText = await fs.readFile(progress, 'utf8');
  } catch {
    /* keine Fortschrittsdatei */
  }
  ctx.check('Fortschritt ist mitlesbar (GIT_LFS_PROGRESS)', /download 1\/1 \d+\/\d+/.test(progressText), progressText.slice(-200));

  // Variante: git lfs pull --include (nur lokal gemessen; gleiche Wirkung bei „gewöhnlichen“ Dateinamen)
  if (ctx.env.mode === 'file') {
    const alt: Repo = await engine.cloneLazy(c.ref.url, c.ref.branch, ctx.dir('B-include'), 'B3');
    await ctx.recipe('Variante: git lfs pull --include', async () => {
      await git.run(['lfs', 'pull', 'origin', `--include=/${P_DECKEL}`], alt.dir);
    });
    const ok = (await pointerOnDisk(path.join(alt.dir, P_DECKEL))) === null && (await sha256File(path.join(alt.dir, P_DECKEL))) === c.man[P_DECKEL]!.sha;
    const onlyOne = (await engine.localOids(alt)).length === 1;
    const clean = (await engine.status(alt)).length === 0;
    ctx.check('Variante „git lfs pull --include=/<pfad>“ lädt genau eine Datei, status sauber', ok && onlyOne && clean, { ok, onlyOne, clean });
  }
}

// ---------------------------------------------------------------------------------------------

export async function s04(ctx: Ctx): Promise<void> {
  const c = chainB(ctx);
  const { engine } = ctx;
  const B = c.B;
  await ctx.recipe('Alles bereithalten', () => ctx.timed('allesLadenMs', () => engine.hydrateAll(B)));
  const current = lfsOids(c.man);
  let loaded = 0;
  for (const p of lfsPaths(c.man)) if (p !== P_GEHAEUSE) loaded += (await fs.stat(path.join(B.dir, p))).size;
  ctx.metric('geladenMB', mb(loaded));
  await checkWorktree(ctx, B, c.man, lfsPaths(c.man), 'B mit allen Dateien');
  await checkLocalOids(ctx, B, current, 'B mit allen Dateien');
  const local = await engine.localOids(B);
  ctx.check('alte Fassungen wurden nicht geladen', c.oldOids.every((o) => !local.includes(o)), { alt: c.oldOids.map((o) => o.slice(0, 12)) });
  ctx.equal('Anzahl lokaler LFS-Objekte = Anzahl großer Dateien der aktuellen Fassung', local.length, lfsPaths(c.man).length);
  await checkClean(ctx, B, 'B mit allen Dateien');
  const sizes = await repoSizes(B);
  ctx.metric('arbeitskopieMB', mb(sizes.worktree));
  ctx.metric('gitMB', mb(sizes.git));
  ctx.metric('lfsMB', mb(sizes.lfs));
  ctx.metric('gesamtMB', mb(sizes.total));
  ctx.note('Geladene Dateien liegen doppelt auf der Platte: einmal in der Arbeitskopie, einmal in .git/lfs/objects (außer das Dateisystem teilt Blöcke).');
}

// ---------------------------------------------------------------------------------------------

export async function s05(ctx: Ctx): Promise<void> {
  const c = chainB(ctx);
  const { engine, git } = ctx;
  const { A, B } = c;
  const oid = c.man[P_DECKEL]!.sha;
  const blobBefore = await engine.rev(B, `HEAD:${P_DECKEL}`);
  const before = await repoSizes(B);

  const r = await ctx.recipe('Eine geladene Datei freigeben', () => ctx.timed('freigebenMs', () => engine.release(B, P_DECKEL)));
  ctx.check('Freigeben wurde ausgeführt', r.released, r);
  const pointer = await pointerOnDisk(path.join(B.dir, P_DECKEL));
  ctx.check('die Datei ist wieder ein Zeiger auf dieselbe Fassung', pointer?.oid === oid, pointer);
  ctx.check('der Inhalt ist aus .git/lfs/objects entfernt', !(await engine.localOids(B)).includes(oid));
  await checkClean(ctx, B, 'B nach dem Freigeben');
  const after = await repoSizes(B);
  ctx.metric('freigegebenMB', mb(before.total - after.total));
  const expectHydrated = lfsPaths(c.man).filter((p) => p !== P_DECKEL);
  await checkWorktree(ctx, B, c.man, expectHydrated, 'B nach dem Freigeben');

  // Der nächste Commit darf keinen Schaden anrichten: B ändert nur das Modell und sichert.
  const m = cloneModel(c.model);
  findObj(m, 'requirements', fid('R', 2)).title = 'Betrieb von −20 °C bis +50 °C';
  await putModel(B, c.man, m);
  c.model = m;
  const commit = (await engine.save(B, 'Temperaturbereich erweitert'))!;
  const changed = (await git.out(['diff-tree', '--no-commit-id', '--name-only', '-r', commit], B.dir)).split('\n');
  ctx.equal('der nächste Commit enthält nur die Modelländerung', changed, ['.platform/data/requirements.jsonl']);
  ctx.equal('die freigegebene Datei steht unverändert als derselbe Zeiger im Commit', await engine.rev(B, `HEAD:${P_DECKEL}`), blobBefore);
  const pushed = await engine.push(B);
  ctx.check('Push nach dem Freigeben gelingt', pushed.status === 'ok', pushed);
  await checkClean(ctx, B, 'B nach Commit und Push');

  // A holt den Stand: A hat alle Dateien geladen, nichts davon darf sich ändern.
  const s = await engine.sync(A);
  ctx.equal('A holt den neuen Stand per Vorspulen', s.status, 'fast-forward');
  await checkWorktree(ctx, A, c.man, lfsPaths(c.man), 'A nach dem Holen');
  await checkClean(ctx, A, 'A nach dem Holen');

  // erneut laden: der Inhalt ist weiterhin abrufbar
  await engine.hydrate(B, [P_DECKEL]);
  ctx.equal('erneut geladen: Inhalt stimmt wieder (SHA-256)', await sha256File(path.join(B.dir, P_DECKEL)), oid);
  await checkClean(ctx, B, 'B nach erneutem Laden');

  // Variante „Platz sparen, Datei behalten“: nur die zweite Kopie in .git/lfs/objects entfernen, der Inhalt bleibt in der Arbeitskopie
  const datenblattOid = c.man[P_DATENBLATT]!.sha;
  const objectFile = path.join(await engine.lfsObjectsDir(B), datenblattOid.slice(0, 2), datenblattOid.slice(2, 4), datenblattOid);
  const halfBefore = await repoSizes(B);
  await fs.chmod(objectFile, 0o644);
  await fs.rm(objectFile);
  ctx.metric('nurZweiteKopieEntfernt_freiMB', mb(halfBefore.total - (await repoSizes(B)).total));
  await checkClean(ctx, B, 'B ohne zweite Kopie (Inhalt bleibt in der Arbeitskopie)');
  await git.run(['add', '-A'], B.dir);
  ctx.check('ohne zweite Kopie: „alles sichern“ findet keine Änderung', (await git.run(['diff', '--cached', '--quiet'], B.dir, { ok: [0, 1] })).exitCode === 0);
  ctx.equal('ohne zweite Kopie: der Inhalt in der Arbeitskopie ist unverändert (SHA-256)', await sha256File(path.join(B.dir, P_DATENBLATT)), datenblattOid);

  // Schutz: eine lokal geänderte große Datei wird nicht freigegeben
  const original = await fs.readFile(path.join(B.dir, P_BAUGRUPPE));
  await fs.writeFile(path.join(B.dir, P_BAUGRUPPE), Buffer.concat([original, Buffer.from('lokal geändert')]));
  const refused = await engine.release(B, P_BAUGRUPPE);
  ctx.check('eine lokal geänderte Datei wird nicht freigegeben', !refused.released && refused.reason === 'Datei ist lokal geändert', refused);
  await fs.writeFile(path.join(B.dir, P_BAUGRUPPE), original);
  await checkClean(ctx, B, 'B nach zurückgenommener Änderung');

  // Naheliegender, aber falscher Weg: nur den Zeigertext in die Datei schreiben.
  // Git vergleicht zuerst die Dateigröße mit der im Index gemerkten Größe und meldet die Datei dann als geändert,
  // ohne den LFS-Filter zu fragen. Erst `git add` (oder der Weg über `git checkout`) bringt den Index wieder in Ordnung.
  const pointerText = await git.bytes(['cat-file', 'blob', `:${P_DATENBLATT}`], B.dir, { quiet: true });
  await fs.writeFile(path.join(B.dir, P_DATENBLATT), pointerText);
  const naive = await engine.status(B);
  ctx.observe('falle_nurZeigertextSchreiben_status', naive.length === 0 ? 'sauber' : naive.join(' | '));
  await git.run(['add', '--', P_DATENBLATT], B.dir, { literal: true });
  const afterAdd = await engine.status(B);
  ctx.observe('falle_nurZeigertextSchreiben_nachGitAdd', afterAdd.length === 0 ? 'sauber' : afterAdd.join(' | '));
  ctx.check('Zeigertext schreiben + git add ergibt ebenfalls einen sauberen Stand (zweiter Weg)', afterAdd.length === 0, afterAdd);
  await engine.hydrate(B, [P_DATENBLATT]);
  ctx.equal('nach der Alternative wieder geladen: Inhalt stimmt', await sha256File(path.join(B.dir, P_DATENBLATT)), c.man[P_DATENBLATT]!.sha);
}

// ---------------------------------------------------------------------------------------------

export async function s06(ctx: Ctx): Promise<void> {
  const c = chainB(ctx);
  const { engine } = ctx;
  const B = c.B;
  const headBefore = await engine.head(B);
  const oidsBefore = await engine.localOids(B);
  const hydrationBefore = await engine.hydration(B);
  const oldOid = c.oldOids[0]!; // Gehäuse, Fassung 1
  ctx.check('die alte Fassung liegt vorher nicht lokal', !oidsBefore.includes(oldOid));

  const out = path.join(ctx.env.root, `s${ctx.id}-gehaeuse-alt.step`);
  const pointer = await ctx.recipe('Alte Fassung ansehen', () => ctx.timed('alteFassungMs', () => engine.readVersion(B, c.commit1, P_GEHAEUSE, out)));
  ctx.equal('Zeiger der alten Fassung stimmt', pointer.oid, oldOid);
  ctx.equal('Inhalt der alten Fassung stimmt (SHA-256)', await sha256File(out), BIG.gehaeuse(1).sha);
  ctx.equal('HEAD ist unverändert', await engine.head(B), headBefore);
  ctx.equal('Arbeitskopie ist unverändert (welche Dateien geladen sind)', await engine.hydration(B), hydrationBefore);
  await checkClean(ctx, B, 'B nach dem Ansehen');
  await checkLocalOids(ctx, B, [...oidsBefore, oldOid], 'B nach dem Ansehen (genau ein Objekt mehr)');

  // Aufräumen: alte Fassungen wieder entfernen, aktuelle behalten
  await ctx.recipe('Alte Fassungen wieder entfernen', () => engine.pruneOld(B));
  const afterPrune = await engine.localOids(B);
  ctx.check('git lfs prune entfernt die alte Fassung wieder', !afterPrune.includes(oldOid), afterPrune.map((o) => o.slice(0, 12)));
  ctx.equal('git lfs prune lässt die aktuell geladenen Objekte liegen', afterPrune, oidsBefore);
  await checkWorktree(ctx, B, c.man, lfsPaths(c.man), 'B am Ende');
}
