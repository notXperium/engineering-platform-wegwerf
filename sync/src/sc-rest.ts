// Szenarien 14–16: LFS-Umzug, Plattformfallen, Anmeldung.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { Repo } from './engine.ts';
import { GITATTRIBUTES, P_BOARD, P_DATENBLATT, P_DECKEL, P_GEHAEUSE, SMALL, cloneModel, content, fid, findObj, sha256, sha256File, writeFileEnsured } from './fixtures.ts';
import type { Auth, AuthMethod } from './gitx.ts';
import { type Ctx, type Manifest, Skip, checkClean, checkLocalOids, checkWorktree, dirSize, exists } from './harness.ts';
import { portabilityProblems } from './portable.ts';
import { lfsOids, lfsPaths, put, putModel } from './proj.ts';
import { setupPair } from './sc-sync.ts';

const firstLine = (s: string): string => s.trim().split('\n')[0] ?? '';

/** In welcher Unicode-Form steht ein Name? */
function form(name: string | undefined): string {
  if (name === undefined) return 'fehlt';
  const nfc = name === name.normalize('NFC');
  const nfd = name === name.normalize('NFD');
  return nfc && nfd ? 'ASCII' : nfc ? 'NFC' : nfd ? 'NFD' : 'gemischt';
}

// ---------------------------------------------------------------------------------------------
// 14 LFS-Umzug

export async function s14(ctx: Ctx): Promise<void> {
  const { engine, git } = ctx;
  const p = await setupPair(ctx, 'umzug');
  const { A } = p;
  const man = { ...p.man };
  const all = new Set<string>(lfsOids(man));
  await put(A, man, P_GEHAEUSE, SMALL.gehaeuse(2).bytes);
  await put(A, man, P_DECKEL, SMALL.deckel(2).bytes);
  await engine.save(A, 'Fassung 2');
  lfsOids(man).forEach((o) => all.add(o));
  await put(A, man, P_GEHAEUSE, SMALL.gehaeuse(3).bytes);
  await putModel(A, man, (() => {
    const m = cloneModel(p.model);
    findObj(m, 'requirements', fid('R', 1)).status = 'approved';
    return m;
  })());
  await engine.save(A, 'Fassung 3');
  lfsOids(man).forEach((o) => all.add(o));
  ctx.equal('Vorbereitung: A pusht drei Fassungen', (await engine.sync(A)).status, 'pushed');
  const expected = [...all].sort();
  ctx.equal('Vorbereitung: sechs verschiedene LFS-Objekte über alle Fassungen', expected.length, 6);
  const commits = (await git.out(['rev-list', 'HEAD'], A.dir)).split('\n');

  // --- Umzug: aus einer frischen Arbeitskopie alles holen und zum zweiten Remote samt eigenem LFS-Speicher übertragen
  const M = await engine.cloneLazy(p.ref.url, p.ref.branch, ctx.dir('umzug-M'), 'M');
  const target = await ctx.localRemote('ziel', p.ref.branch);
  await ctx.recipe('LFS-Umzug zu einem zweiten Remote', async () => {
    await ctx.timed('alleFassungenHolenMs', () => git.run(['lfs', 'fetch', '--all', 'origin'], M.dir));
    await git.run(['remote', 'add', 'ziel', target.url], M.dir);
    await ctx.timed('alleFassungenUebertragenMs', () => git.run(['lfs', 'push', '--all', 'ziel'], M.dir));
    await git.run(['push', '-q', 'ziel', p.ref.branch], M.dir);
  });
  await checkLocalOids(ctx, M, expected, 'nach „git lfs fetch --all“: alle Fassungen');
  const missing: string[] = [];
  for (const oid of expected) {
    if (!(await exists(path.join(target.bareDir!, 'lfs', 'objects', oid.slice(0, 2), oid.slice(2, 4), oid)))) missing.push(oid.slice(0, 12));
  }
  ctx.check('der neue LFS-Speicher enthält alle Objekte aller Fassungen', missing.length === 0, missing);

  // --- frisch vom neuen Remote klonen
  const N = await engine.cloneLazy(target.url, p.ref.branch, ctx.dir('umzug-N'), 'N');
  ctx.equal('Commit-IDs sind nach dem Umzug identisch (ganze Historie)', (await git.out(['rev-list', 'HEAD'], N.dir)).split('\n'), commits);
  const tmp = path.join(ctx.env.root, `s${ctx.id}-fassung.bin`);
  let read = 0;
  const wrong: string[] = [];
  for (const c of commits) {
    for (const e of await engine.lfsEntries(N, c)) {
      await engine.readVersion(N, c, e.path, tmp);
      read++;
      if ((await sha256File(tmp)) !== e.oid) wrong.push(`${c.slice(0, 7)}:${e.path}`);
    }
  }
  ctx.check(`alle Fassungen aller großen Dateien sind vom neuen Remote abrufbar (${read} Abrufe, SHA-256)`, read === 9 && wrong.length === 0, { read, wrong });
  await checkLocalOids(ctx, N, expected, 'nach dem Abruf aller Fassungen');
  await engine.hydrateAll(N);
  await checkWorktree(ctx, N, man, lfsPaths(man), 'frischer Klon vom neuen Remote');
  await checkClean(ctx, N, 'frischer Klon vom neuen Remote');

  // --- Variante: Git bleibt, nur der LFS-Speicher zieht um (lfs.url)
  const gitOnly = await ctx.localRemote('nur-git', p.ref.branch);
  await ctx.recipe('Variante: nur der LFS-Speicher zieht um (lfs.url)', async () => {
    await git.run(['remote', 'add', 'nurgit', gitOnly.url], M.dir);
    await git.run(['push', '-q', 'nurgit', p.ref.branch], M.dir, { env: { GIT_LFS_SKIP_PUSH: '1' } });
  });
  const lfsInGitOnly = await dirSize(path.join(gitOnly.bareDir!, 'lfs', 'objects'));
  ctx.equal('das reine Git-Remote enthält keine LFS-Objekte', lfsInGitOnly.files, 0);
  const N2 = await engine.cloneLazy(gitOnly.url, p.ref.branch, ctx.dir('umzug-N2'), 'N2');
  await git.run(['config', 'lfs.url', target.url], N2.dir);
  await engine.hydrate(N2, [P_GEHAEUSE]);
  ctx.equal('mit lfs.url kommt der Inhalt aus dem neuen Speicher (SHA-256)', await sha256File(path.join(N2.dir, P_GEHAEUSE)), man[P_GEHAEUSE]!.sha);
  await engine.readVersion(N2, commits[commits.length - 1]!, P_GEHAEUSE, tmp);
  ctx.equal('mit lfs.url ist auch die älteste Fassung abrufbar', await sha256File(tmp), SMALL.gehaeuse(1).sha);
  await checkClean(ctx, N2, 'Klon mit lfs.url');

  // --- Variante: der neue Speicher steht im Projekt (.lfsconfig) – ein zusätzlicher Commit, alte Commits bleiben
  await git.run(['config', '--unset', 'lfs.url'], N2.dir);
  await writeFileEnsured(path.join(N2.dir, '.lfsconfig'), `[lfs]\n\turl = ${target.url}\n`);
  await engine.save(N2, 'LFS-Speicher umgezogen (.lfsconfig)');
  const pushed = await engine.push(N2);
  ctx.check('Commit mit .lfsconfig lässt sich pushen', pushed.status === 'ok', pushed);
  const N3 = await engine.cloneLazy(gitOnly.url, p.ref.branch, ctx.dir('umzug-N3'), 'N3');
  await engine.hydrate(N3, [P_DECKEL]);
  ctx.equal('mit .lfsconfig findet ein frischer Klon den neuen Speicher von selbst (SHA-256)', await sha256File(path.join(N3.dir, P_DECKEL)), man[P_DECKEL]!.sha);
  ctx.equal('die bisherigen Commits sind unverändert (IDs gleich), einer ist dazugekommen', (await git.out(['rev-list', 'HEAD~1'], N3.dir)).split('\n'), commits);
}

// ---------------------------------------------------------------------------------------------
// 15 Plattformfallen

export async function s15(ctx: Ctx): Promise<void> {
  const { engine, git } = ctx;
  const p = await setupPair(ctx, 'fallen');
  const { A, B } = p;
  const man = { ...p.man };
  ctx.observe('dateisystem', { plattform: process.platform, ignorecase: await git.out(['config', '--get', 'core.ignorecase'], B.dir, { ok: [0, 1] }), precomposeunicode: await git.out(['config', '--get', 'core.precomposeunicode'], B.dir, { ok: [0, 1] }) });

  // (a) Leerzeichen, Komma, Klammern, Umlaut im Pfad einer großen Datei  (b) Pfad über 260 Zeichen  (c) Umlaut in NFC
  const special = 'files/documentation/Datenblatt Rev 2 (final), geprüft [v1].pdf'.normalize('NFC');
  const longDir = 'files/mechanical/' + [1, 2, 3, 4, 5].map((i) => `baugruppe-mit-einem-sehr-langen-namen-${String(i).padStart(2, '0')}`).join('/');
  const longLfs = `${longDir}/traeger-links-vorn.step`;
  const longTxt = `${longDir}/notiz zum träger.txt`.normalize('NFC');
  const nfcRel = 'files/documentation/Gehäuse-Übersicht.txt'.normalize('NFC');
  await put(A, man, special, SMALL.extra('sonderzeichen').bytes);
  await put(A, man, longLfs, SMALL.extra('langer-pfad').bytes);
  await put(A, man, longTxt, 'Notiz in einem sehr tiefen Ordner\n');
  await put(A, man, nfcRel, 'Übersicht\n');
  await engine.save(A, 'Sonderzeichen, langer Pfad, Umlaut');
  ctx.equal('A pusht Dateien mit Leerzeichen, Sonderzeichen, Umlaut und sehr langem Pfad', (await engine.sync(A)).status, 'pushed');
  const absLen = Math.max(path.join(A.dir, longLfs).length, path.join(B.dir, longLfs).length);
  ctx.metric('laengsterPfadZeichen', absLen);
  ctx.check('der lange Pfad ist wirklich länger als 260 Zeichen', absLen > 260, absLen);
  ctx.equal('B holt', (await engine.sync(B)).status, 'fast-forward');

  await git.run(['lfs', 'pull', 'origin', `--include=${special}`], B.dir, { ok: [0, 1, 2] });
  ctx.observe('sonderzeichen_lfsPullInclude', (await engine.localOids(B)).length === 0 ? 'lädt nichts (Komma trennt Muster, Klammern sind Muster) – ohne Fehlermeldung' : 'lädt');
  await engine.hydrate(B, [special, longLfs]);
  await checkWorktree(ctx, B, man, [special, longLfs], 'B: Sonderzeichen, langer Pfad, Umlaut');
  await checkLocalOids(ctx, B, [man[special]!.sha, man[longLfs]!.sha], 'B: genau die zwei angeforderten Dateien');
  await checkClean(ctx, B, 'B: Sonderzeichen, langer Pfad, Umlaut');
  const treeNames = (await git.out(['ls-tree', '-r', '-z', '--name-only', 'HEAD'], B.dir)).split('\0').filter(Boolean);
  ctx.check('alle vier Namen kommen bytegleich im Commit an', [special, longLfs, longTxt, nfcRel].every((n) => treeNames.includes(n)));
  const docsB = path.join(B.dir, 'files/documentation');
  const nfcOnDisk = (await fs.readdir(docsB)).find((n) => n.normalize('NFC') === path.posix.basename(nfcRel));
  ctx.check('Umlaut-Datei liegt bei B auf der Platte', nfcOnDisk !== undefined);
  ctx.observe('umlautNFC_nameAufPlatte', form(nfcOnDisk));
  ctx.check('die Namensprüfung meldet die überlangen Pfade', portabilityProblems(treeNames).filter((x) => x.kind === 'pfad-lang').length === 2);

  // Gegenprobe: ohne core.longpaths
  const noLong = ctx.dir('fallen-ohne-longpaths');
  git.label(noLong, 'ohne-longpaths');
  const nl = await git.run(['-c', 'core.longpaths=false', 'clone', '-q', '--single-branch', '--branch', p.ref.branch, '--no-tags', p.ref.url, noLong], ctx.env.root, { ok: [0, 1, 128] });
  ctx.observe('ohneLongpaths', { rueckgabe: nl.exitCode, langeDateiDa: await exists(path.join(noLong, longTxt)), meldung: git.redact(firstLine(nl.stderr)).slice(0, 200) });

  // (c) Umlaut in NFD auf der Platte (so legen manche macOS-Programme Dateien an)
  const nfdBase = 'Größenänderung.txt';
  const nfdRel = `files/documentation/${nfdBase.normalize('NFD')}`;
  await writeFileEnsured(path.join(A.dir, nfdRel), 'zerlegt\n');
  await git.run(['add', '-A'], A.dir);
  const staged = (await git.out(['ls-files', '-z'], A.dir)).split('\0').filter((n) => n.normalize('NFC') === `files/documentation/${nfdBase}`.normalize('NFC'));
  ctx.observe('umlautNFD_aufPlatteAngelegt_imIndexAls', staged.map(form));
  ctx.equal('Datei mit zerlegtem Umlaut steht genau einmal im Index', staged.length, 1);
  await engine.save(A, 'Umlaut zerlegt');
  await engine.sync(A);
  ctx.equal('B holt die Datei mit zerlegtem Umlaut', (await engine.sync(B)).status, 'fast-forward');
  await checkClean(ctx, A, 'A mit zerlegtem Umlaut');
  await checkClean(ctx, B, 'B mit zerlegtem Umlaut');
  const nfdOnDisk = (await fs.readdir(docsB)).filter((n) => n.normalize('NFC') === nfdBase.normalize('NFC'));
  ctx.check('bei B liegt genau eine solche Datei, Inhalt stimmt', nfdOnDisk.length === 1 && (await fs.readFile(path.join(docsB, nfdOnDisk[0]!), 'utf8')) === 'zerlegt\n', nfdOnDisk.map(form));
  ctx.observe('umlautNFD_beiB_nameAufPlatte', nfdOnDisk.map(form));
  const headNames = (await git.out(['ls-tree', '-r', '-z', '--name-only', 'HEAD'], B.dir)).split('\0').filter(Boolean);
  ctx.observe('umlautNFD_namensprüfungMeldetNichtNFC', portabilityProblems(headNames).some((x) => x.kind === 'nicht-NFC'));

  // (d) Umbenennen nur in Groß-/Kleinschreibung
  const renamed = 'files/documentation/Datenblatt.pdf';
  await ctx.recipe('Umbenennen nur in Groß-/Kleinschreibung', async () => {
    await git.run(['mv', '-f', P_DATENBLATT, renamed], A.dir, { literal: true });
  });
  man[renamed] = man[P_DATENBLATT]!;
  delete man[P_DATENBLATT];
  await engine.save(A, 'Datenblatt groß geschrieben');
  await engine.sync(A);
  ctx.equal('B holt die Umbenennung', (await engine.sync(B)).status, 'fast-forward');
  const namesAfter = (await git.out(['ls-tree', '-r', '-z', '--name-only', 'HEAD'], B.dir)).split('\0').filter(Boolean);
  ctx.check('im Commit steht nur noch der neue Name', namesAfter.includes(renamed) && !namesAfter.includes(P_DATENBLATT));
  const diskNames = (await fs.readdir(docsB)).filter((n) => n.toLowerCase() === 'datenblatt.pdf');
  ctx.equal('bei B heißt die Datei auf der Platte wie im Commit', diskNames, ['Datenblatt.pdf']);
  await checkClean(ctx, B, 'B nach der Umbenennung');
  await checkWorktree(ctx, B, man, [special, longLfs], 'B nach der Umbenennung');
  // naheliegender Weg: nur auf der Platte umbenennen
  await fs.rename(path.join(A.dir, P_BOARD), path.join(A.dir, 'files/electronics/Board.kicad_sch'));
  ctx.observe('nurAufPlatteUmbenannt_gitBemerktEs', (await engine.status(A)).length > 0);
  await fs.rename(path.join(A.dir, 'files/electronics/Board.kicad_sch'), path.join(A.dir, P_BOARD));
  await checkClean(ctx, A, 'A nach zurückgenommener Umbenennung');

  // (e) Zeilenenden
  const eol = (await git.out(['ls-files', '--eol', '--', '.platform'], B.dir, { literal: true })).split('\n').filter(Boolean);
  ctx.check('Modelldateien: im Index LF, in der Arbeitskopie LF, Attribut eol=lf', eol.length === 4 && eol.every((l) => /^i\/lf\s+w\/lf\s+attr\/text eol=lf/.test(l)), eol);
  const crlfClone = ctx.dir('fallen-autocrlf');
  git.label(crlfClone, 'autocrlf');
  await git.run(['-c', 'core.autocrlf=true', 'clone', '-q', '--single-branch', '--branch', p.ref.branch, '--no-tags', p.ref.url, crlfClone], ctx.env.root);
  const withCr: string[] = [];
  for (const rel of ['.platform/project.json', '.platform/data/elements.jsonl', '.platform/data/requirements.jsonl', '.platform/data/links.jsonl', P_BOARD]) {
    if ((await fs.readFile(path.join(crlfClone, rel))).includes(13)) withCr.push(rel);
  }
  ctx.check('selbst mit core.autocrlf=true bleiben Modelldateien und Textdateien LF', withCr.length === 0, withCr);
  // Falle: eine Textdatei mit CRLF unter `* text=auto eol=lf`
  const crlfData = 'Zeile 1\r\nZeile 2\r\n';
  const crlf1 = 'files/electronics/notiz-crlf.txt';
  await writeFileEnsured(path.join(A.dir, crlf1), crlfData);
  await engine.save(A, 'Textdatei mit CRLF');
  await engine.sync(A);
  await engine.sync(B);
  const shaA = await sha256File(path.join(A.dir, crlf1));
  const shaB = await sha256File(path.join(B.dir, crlf1));
  ctx.observe('crlfTextdatei_unter_textAuto_eolLf', { bytegleichZwischenAundB: shaA === shaB, bei_A_CRLF: shaA === sha256(crlfData), bei_B_LF: shaB === sha256(crlfData.replaceAll('\r\n', '\n')) });
  // Abhilfe: Dateien unter files/ gar nicht umwandeln (-text)
  await fs.rm(path.join(A.dir, crlf1));
  await put(A, man, '.gitattributes', GITATTRIBUTES + 'files/** -text\n');
  const crlf2 = 'files/electronics/notiz-crlf-2.txt';
  await put(A, man, crlf2, crlfData);
  await engine.save(A, 'Dateien unter files/ nicht mehr umwandeln');
  await engine.sync(A);
  await engine.sync(B);
  ctx.equal('mit „files/** -text“ bleibt eine CRLF-Datei bytegleich (SHA-256)', await sha256File(path.join(B.dir, crlf2)), sha256(crlfData));
  await checkWorktree(ctx, B, man, [special, longLfs], 'B am Ende');
  await checkClean(ctx, A, 'A am Ende');
  await checkClean(ctx, B, 'B am Ende');

  // (f) Namen, die sich nur in Groß-/Kleinschreibung oder Unicode-Form unterscheiden – als fertiger Stand von einem
  //     Rechner, auf dem das möglich ist. Der Baum wird ohne Dateisystem gebaut, damit der Test überall gleich läuft.
  const q = await ctx.project('namen');
  const X = await engine.init(ctx.dir('namen-X'), q.url, q.branch, 'X');
  await writeFileEnsured(path.join(X.dir, '.gitattributes'), GITATTRIBUTES);
  await writeFileEnsured(path.join(X.dir, 'liesmich.txt'), 'Anfang\n');
  await engine.save(X, 'Anfang');
  const blob = async (text: string): Promise<string> => (await git.run(['hash-object', '-w', '--stdin'], X.dir, { stdin: text, quiet: true })).stdout.trim();
  const upper = 'files/documentation/Notiz.txt';
  const lower = 'files/documentation/notiz.txt';
  const nfdTree = `files/documentation/${'Zähler.txt'.normalize('NFD')}`;
  const info = [`100644 ${await blob('eins\n')}\t${upper}`, `100644 ${await blob('zwei\n')}\t${lower}`, `100644 ${await blob('zerlegt\n')}\t${nfdTree}`];
  await git.run(['update-index', '--add', '--index-info'], X.dir, { stdin: info.join('\n') + '\n' });
  const pre = portabilityProblems((await git.out(['ls-files', '-z'], X.dir)).split('\0').filter(Boolean));
  const collision = (list: typeof pre): boolean => list.some((x) => x.kind === 'gleich-bis-auf-schreibweise' && x.paths.includes(upper) && x.paths.includes(lower));
  ctx.check('Prüfung vor dem Sichern erkennt zwei Namen, die sich nur in Groß-/Kleinschreibung unterscheiden', collision(pre), pre);
  ctx.check('Prüfung vor dem Sichern erkennt den zerlegten Umlaut', pre.some((x) => x.kind === 'nicht-NFC' && x.paths.includes(nfdTree)), pre);
  await git.run(['commit', '-q', '-m', 'Stand mit Namensfallen'], X.dir);
  const px = await engine.push(X, true);
  ctx.check('der Stand mit Namensfallen lässt sich pushen', px.status === 'ok', px);
  const yDir = ctx.dir('namen-Y');
  git.label(yDir, 'Y');
  const cl = await git.run(['clone', '-q', '--single-branch', '--branch', q.branch, '--no-tags', q.url, yDir], ctx.env.root, { ok: [0, 1, 128] });
  const Y: Repo = { dir: yDir, url: q.url, branch: q.branch, name: 'Y' };
  const docsY = await fs.readdir(path.join(yDir, 'files/documentation')).catch(() => [] as string[]);
  const statusY = cl.exitCode === 0 ? await engine.status(Y) : ['Klon fehlgeschlagen'];
  ctx.observe('namenskollision_nachKlon', {
    rueckgabe: cl.exitCode,
    gitWarntVorKollision: /collided/.test(cl.stderr),
    dateienAufPlatte: docsY.filter((n) => n.toLowerCase() === 'notiz.txt'),
    gitStatus: statusY.length === 0 ? 'sauber' : statusY.map((l) => l.normalize('NFC')),
    zerlegterUmlaut_nameAufPlatte: form(docsY.find((n) => n.normalize('NFC') === 'Zähler.txt'.normalize('NFC'))),
  });
  ctx.note('Auf macOS/Windows liegt nach dem Laden nur eine der beiden Dateien auf der Platte und git status meldet eine Änderung, die niemand gemacht hat. Ein blindes „alles sichern“ würde den Inhalt der einen Datei über die andere schreiben. Deshalb: Namen prüfen, bevor ein Stand übernommen oder gesichert wird.');
  if (cl.exitCode === 0) {
    const received = (await git.out(['ls-tree', '-r', '-z', '--name-only', 'HEAD'], yDir)).split('\0').filter(Boolean);
    const post = portabilityProblems(received);
    ctx.check('Prüfung des empfangenen Stands erkennt die Kollision und nennt beide Namen', collision(post), post);
    ctx.check('Prüfung des empfangenen Stands erkennt den zerlegten Umlaut', post.some((x) => x.kind === 'nicht-NFC'), post);
    const [one, two] = await engine.catFiles(Y, [`HEAD:${upper}`, `HEAD:${lower}`]);
    ctx.check('beide Inhalte bleiben aus Git lesbar, auch wenn nur eine Datei auf der Platte liegt', one?.toString() === 'eins\n' && two?.toString() === 'zwei\n');
  } else ctx.check('Klon des Stands mit Namensfallen gelingt', false, git.redact(cl.stderr).slice(0, 300));
  // unter Windows verbotene Zeichen: nimmt Git den Namen überhaupt an?
  const colon = await git.run(['update-index', '--add', '--index-info'], X.dir, { stdin: `100644 ${await blob('x\n')}\tfiles/documentation/a:b.txt\n`, ok: [0, 1, 128] });
  const colonInIndex = (await git.out(['ls-files', '-z'], X.dir)).split('\0').includes('files/documentation/a:b.txt');
  ctx.observe('doppelpunktImNamen', { rueckgabe: colon.exitCode, stehtDanachImIndex: colonInIndex, meldung: firstLine(colon.stderr).slice(0, 160) });
  ctx.check('die Namensprüfung meldet unter Windows verbotene Zeichen', portabilityProblems(['files/documentation/a:b.txt']).some((x) => x.kind === 'windows-zeichen'));
}

// ---------------------------------------------------------------------------------------------
// 16 Anmeldung

async function findSecret(dir: string, needles: string[]): Promise<string[]> {
  const hits: string[] = [];
  const walk = async (d: string): Promise<void> => {
    for (const e of await fs.readdir(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) await walk(full);
      else {
        const st = await fs.stat(full);
        if (st.size > 20_000_000) continue;
        const data = await fs.readFile(full);
        if (needles.some((n) => data.includes(n))) hits.push(path.relative(dir, full));
      }
    }
  };
  await walk(dir);
  return hits;
}

export async function s16(ctx: Ctx): Promise<void> {
  const { engine, git } = ctx;
  if (ctx.env.mode !== 'github') throw new Skip('nur gegen GitHub prüfbar – ein file://-Remote kennt keine Anmeldung');
  const base = git.auth;
  if (!base || !ctx.env.hasToken) throw new Skip('in dieser Umgebung gibt es kein Token (der Proxy der Sitzung meldet an)');
  const needles = [base.token, Buffer.from(`${base.username}:${base.token}`).toString('base64')];
  const p = await setupPair(ctx, 'anmeldung'); // A hat mit dem Token (http.extraheader) angelegt und gepusht
  const { A } = p;
  const methods: AuthMethod[] = ['extraheader', 'helper', 'askpass'];
  const results: Record<string, unknown> = {};
  let n = 0;
  try {
    for (const method of methods) {
      const auth: Auth = { ...base, method };
      git.auth = auth;
      const tag = `Weg „${method}“`;
      try {
        const W = await engine.cloneLazy(p.ref.url, p.ref.branch, ctx.dir(`anmeldung-${method}`), `W-${method}`);
        await engine.sync(W);
        // eine große Datei ändern → der Push braucht Git UND die LFS-Schnittstelle
        const data = content('anmeldung', `${method}`, 200_000);
        await writeFileEnsured(path.join(W.dir, P_DECKEL), data.bytes);
        await engine.save(W, `Anmeldung über ${method}`);
        const t0 = performance.now();
        const pushed = await ctx.recipe(`Anmeldung: ${method}`, () => engine.push(W));
        const ms = Math.round(performance.now() - t0);
        const lfsUp = await git.run(['lfs', 'push', 'origin', W.branch], W.dir, { ok: [0, 1, 2, 128] });
        const hits = await findSecret(W.dir, needles);
        const config = await fs.readFile(path.join(W.dir, '.git', 'config'), 'utf8');
        results[method] = { push: pushed.status, lfsPush: lfsUp.exitCode === 0 ? 'ok' : git.redact(firstLine(lfsUp.stderr)).slice(0, 200), ms, tokenInDateien: hits, detail: pushed.status === 'ok' ? undefined : git.redact(JSON.stringify(pushed)).slice(0, 400) };
        if (method === 'extraheader') {
          ctx.check(`${tag}: Push mit geänderter großer Datei gelingt (Git und LFS)`, pushed.status === 'ok' && lfsUp.exitCode === 0, results[method]);
          ctx.check(`${tag}: kein Token in .git/config`, !needles.some((x) => config.includes(x)));
          ctx.check(`${tag}: kein Token in irgendeiner Datei der Arbeitskopie (auch nicht unter .git)`, hits.length === 0, hits);
          ctx.observe('gitConfigNachPush', git.redact(config).split('\n').filter((l) => l.trim() !== ''));
          // Gegenlesen: frischer Klon lädt die Datei über LFS
          const V = await engine.cloneLazy(p.ref.url, p.ref.branch, ctx.dir('anmeldung-gegenlesen'), 'V');
          await engine.hydrate(V, [P_DECKEL]);
          ctx.equal(`${tag}: die hochgeladene Datei kommt bytegleich zurück (SHA-256)`, await sha256File(path.join(V.dir, P_DECKEL)), data.sha);
        }
        n++;
      } catch (e) {
        results[method] = { fehler: git.redact(e instanceof Error ? e.message : String(e)).slice(0, 400) };
        if (method === 'extraheader') throw e;
      }
    }
  } finally {
    git.auth = base;
  }
  ctx.observe('wege', results);
  ctx.metric('funktionierendeWege', n);

  // Gegenprobe: ohne Token wird der Push abgewiesen – schnell und ohne Rückfrage
  await engine.sync(A);
  await writeFileEnsured(path.join(A.dir, P_GEHAEUSE), content('anmeldung', 'ohne-token', 200_000).bytes);
  const commit = (await engine.save(A, 'ohne Token'))!;
  const t0 = performance.now();
  const noAuth = await git.run(['push', '--porcelain', 'origin', A.branch], A.dir, { ok: [0, 1, 128], auth: null });
  const ms = performance.now() - t0;
  ctx.check('ohne Token schlägt der Push fehl', noAuth.exitCode !== 0, { rueckgabe: noAuth.exitCode });
  ctx.check('ohne Token hängt nichts (keine Rückfrage, unter 30 s)', ms < 30_000, Math.round(ms));
  ctx.metric('pushOhneTokenMs', ms);
  ctx.observe('ohneToken_meldung', git.redact(firstLine(noAuth.stderr)).slice(0, 200));
  const noAuthLfs = await git.run(['lfs', 'push', 'origin', A.branch], A.dir, { ok: [0, 1, 2, 128], auth: null });
  ctx.check('ohne Token schlägt auch der LFS-Upload allein fehl', noAuthLfs.exitCode !== 0, { rueckgabe: noAuthLfs.exitCode });
  ctx.observe('ohneToken_lfsMeldung', git.redact(firstLine(noAuthLfs.stderr)).slice(0, 200));
  ctx.equal('der lokale Commit bleibt erhalten', await engine.head(A), commit);
  const withAuth = await engine.sync(A);
  ctx.check('mit Token gelingt derselbe Push danach', withAuth.status === 'pushed' || withAuth.status === 'merged', withAuth.status);
  const hitsA = await findSecret(A.dir, needles);
  ctx.check('auch in der Arbeitskopie A steht nirgends ein Token', hitsA.length === 0, hitsA);
  const appHits = await findSecret(git.appDir, needles);
  ctx.check('auch die Konfiguration der App enthält kein Token', appHits.length === 0, appHits);
}
