// Die Sync-Schicht des Versuchs: alles, was die App mit einer Arbeitskopie tut, als benannte Arbeitsschritte.
// Jeder Schritt ist eine kurze, feste Folge von Git-Befehlen (über dugite).
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { type Git, GitFailed } from './gitx.ts';
import { type Conflict, type Notice, type Resolutions, mergeModel } from './merge3.ts';
import { type Model, MODEL_DIR, parseModels, serializeModel } from './model.ts';

export interface Repo {
  /** Ordner der Arbeitskopie */
  dir: string;
  /** Zweig, lokal und im Remote gleich benannt */
  branch: string;
  url: string;
  /** Kürzel fürs Protokoll (A, B, …) */
  name: string;
}

export interface LfsPointer {
  oid: string;
  size: number;
}

export interface LfsEntry extends LfsPointer {
  path: string;
  blob: string;
}

const POINTER_PREFIX = 'version https://git-lfs.github.com/spec/v1\n';
const ZERO = '0'.repeat(40);

export function parsePointer(data: Buffer | string): LfsPointer | null {
  const text = typeof data === 'string' ? data : data.subarray(0, 400).toString('utf8');
  if (!text.startsWith(POINTER_PREFIX)) return null;
  const oid = /^oid sha256:([0-9a-f]{64})$/m.exec(text);
  const size = /^size (\d+)$/m.exec(text);
  if (!oid || !size) return null;
  return { oid: oid[1]!, size: Number(size[1]) };
}

/** Ist die Datei in der Arbeitskopie nur ein LFS-Zeiger? */
export async function pointerOnDisk(file: string): Promise<LfsPointer | null> {
  const st = await fs.stat(file);
  if (st.size > 1024) return null;
  return parsePointer(await fs.readFile(file));
}

export type FileChoice = 'ours' | 'theirs' | 'both';

export interface StageInfo {
  mode: string;
  blob: string;
  lfs?: LfsPointer;
}

export interface FileConflict {
  path: string;
  kind: 'both-modified' | 'both-added' | 'deleted-by-us' | 'deleted-by-them';
  base?: StageInfo;
  ours?: StageInfo;
  theirs?: StageInfo;
}

export interface MergeOptions {
  /** plumbing: merge-tree + commit-tree, die Arbeitskopie wird erst am Ende vorgespult. index: git merge --no-commit. */
  strategy?: 'plumbing' | 'index';
  /** Entscheidungen zu Modellkonflikten (Schlüssel aus Conflict.key) */
  resolutions?: Resolutions;
  /** Entscheidungen zu Dateikonflikten je Pfad */
  files?: Record<string, FileChoice>;
  message?: string;
}

export type MergeOutcome =
  | {
      status: 'merged';
      commit: string;
      tree: string;
      notices: Notice[];
      /** Pfade, die „beide behalten“ zusätzlich angelegt hat */
      addedCopies: string[];
    }
  | { status: 'conflicts'; conflicts: Conflict[]; fileConflicts: FileConflict[]; notices: Notice[] };

export type PushResult = { status: 'ok' } | { status: 'rejected'; detail: string } | { status: 'failed'; detail: string };

export type SyncOutcome =
  | { status: 'up-to-date' | 'fast-forward' | 'pushed'; head: string }
  | { status: 'merged'; head: string; notices: Notice[]; addedCopies: string[] }
  | { status: 'conflicts'; conflicts: Conflict[]; fileConflicts: FileConflict[]; notices: Notice[] }
  | { status: 'offline'; detail: string };

export class Engine {
  readonly git: Git;
  constructor(git: Git) {
    this.git = git;
  }

  // -------------------------------------------------------------------------------------------
  // Anlegen und Laden

  /** Neues Projekt: leeres Repository mit genau einem verfolgten Zweig des Remotes. */
  async init(dir: string, url: string, branch: string, name: string): Promise<Repo> {
    await fs.mkdir(dir, { recursive: true });
    this.git.label(dir, name);
    await this.git.run(['init', '-q', '-b', branch], dir);
    await this.git.run(['remote', 'add', '-t', branch, 'origin', url], dir);
    await this.git.run(['config', 'remote.origin.tagOpt', '--no-tags'], dir);
    return { dir, url, branch, name };
  }

  /** Lädt ein Projekt ohne große Dateien: nur der eine Zweig, LFS-Dateien bleiben Zeiger. */
  async cloneLazy(url: string, branch: string, dir: string, name: string): Promise<Repo> {
    this.git.label(dir, name);
    await fs.mkdir(path.dirname(dir), { recursive: true });
    await this.git.run(['clone', '-q', '--single-branch', '--branch', branch, '--no-tags', url, dir], path.dirname(dir));
    return { dir, url, branch, name };
  }

  // -------------------------------------------------------------------------------------------
  // Zustand lesen

  async head(repo: Repo): Promise<string> {
    return this.git.out(['rev-parse', 'HEAD'], repo.dir);
  }

  async rev(repo: Repo, spec: string): Promise<string> {
    return this.git.out(['rev-parse', '--verify', spec], repo.dir);
  }

  /** Zeilen von `git status --porcelain`; leer = sauber. */
  async status(repo: Repo): Promise<string[]> {
    const out = await this.git.run(['status', '--porcelain=v1', '-z', '--untracked-files=all'], repo.dir, { quiet: true });
    return out.stdout.split('\0').filter((l) => l !== '');
  }

  /** Mehrere Objekte in einem Aufruf lesen (`rev:pfad`). Fehlende liefern undefined. */
  async catFiles(repo: Repo, specs: string[]): Promise<Array<Buffer | undefined>> {
    if (specs.length === 0) return [];
    const out = await this.git.bytes(['cat-file', '--batch'], repo.dir, { stdin: specs.join('\n') + '\n', quiet: true });
    const result: Array<Buffer | undefined> = [];
    let pos = 0;
    for (let i = 0; i < specs.length; i++) {
      const nl = out.indexOf(10, pos);
      if (nl === -1) throw new Error('cat-file --batch: Ausgabe endet unerwartet');
      const header = out.subarray(pos, nl).toString('utf8');
      pos = nl + 1;
      if (header.endsWith(' missing')) {
        result.push(undefined);
        continue;
      }
      const m = /^[0-9a-f]+ \w+ (\d+)$/.exec(header);
      if (!m) throw new Error(`cat-file --batch: unerwartete Kopfzeile „${header}“`);
      const size = Number(m[1]);
      result.push(out.subarray(pos, pos + size));
      pos += size + 1;
    }
    return result;
  }

  /** Alle LFS-Dateien eines Stands mit ihrer Objekt-id – aus dem Commit gelesen, unabhängig von der Arbeitskopie. */
  async lfsEntries(repo: Repo, rev = 'HEAD'): Promise<LfsEntry[]> {
    const out = await this.git.run(['ls-tree', '-r', '-z', '--format=%(objectname) %(objectsize) %(path)', rev], repo.dir, { quiet: true });
    const candidates: Array<{ blob: string; path: string }> = [];
    for (const line of out.stdout.split('\0')) {
      if (!line) continue;
      const m = /^([0-9a-f]+) +(\d+|-) (.*)$/s.exec(line);
      if (!m || m[2] === '-') continue;
      const size = Number(m[2]);
      if (size >= 100 && size <= 400) candidates.push({ blob: m[1]!, path: m[3]! });
    }
    const blobs = await this.catFiles(repo, candidates.map((c) => c.blob));
    const entries: LfsEntry[] = [];
    candidates.forEach((c, i) => {
      const p = blobs[i] ? parsePointer(blobs[i]!) : null;
      if (p) entries.push({ path: c.path, blob: c.blob, ...p });
    });
    return entries;
  }

  async lfsObjectsDir(repo: Repo): Promise<string> {
    const rel = await this.git.out(['rev-parse', '--git-path', 'lfs/objects'], repo.dir);
    return path.resolve(repo.dir, rel);
  }

  /** Objekt-ids, deren Inhalt lokal in .git/lfs/objects liegt. */
  async localOids(repo: Repo): Promise<string[]> {
    const root = await this.lfsObjectsDir(repo);
    const oids: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.isDirectory()) await walk(path.join(dir, e.name));
        else if (/^[0-9a-f]{64}$/.test(e.name)) oids.push(e.name);
      }
    };
    await walk(root);
    return oids.sort();
  }

  /** Welche LFS-Dateien liegen in der Arbeitskopie als Inhalt vor (true) bzw. nur als Zeiger (false)? */
  async hydration(repo: Repo): Promise<Record<string, boolean>> {
    const out: Record<string, boolean> = {};
    for (const e of await this.lfsEntries(repo)) {
      try {
        out[e.path] = (await pointerOnDisk(path.join(repo.dir, e.path))) === null;
      } catch {
        out[e.path] = false;
      }
    }
    return out;
  }

  // -------------------------------------------------------------------------------------------
  // Große Dateien bei Bedarf

  /**
   * Lädt genau die genannten Dateien (Zeiger → Inhalt).
   * Weg: Zeigerdatei löschen, dann `git checkout -- <pfad>` mit eingeschaltetem LFS-Filter und wörtlichen Pfaden.
   * Der Filter lädt dabei nur die Objekte dieser Pfade; der Index bleibt stimmig, `git status` ist sauber.
   */
  async hydrate(repo: Repo, paths: string[], progressFile?: string): Promise<void> {
    const todo: string[] = [];
    for (const p of paths) {
      const file = path.join(repo.dir, p);
      if (await pointerOnDisk(file)) {
        await fs.rm(file);
        todo.push(p);
      }
    }
    for (let i = 0; i < todo.length; i += 50) {
      const env = progressFile ? { GIT_LFS_PROGRESS: progressFile } : undefined;
      await this.git.run(['checkout', '--', ...todo.slice(i, i + 50)], repo.dir, { smudge: true, literal: true, env });
    }
  }

  /** „Alles bereithalten“: die aktuelle Fassung aller großen Dateien laden – keine alten Fassungen. */
  async hydrateAll(repo: Repo): Promise<void> {
    await this.git.run(['lfs', 'pull', 'origin'], repo.dir);
  }

  /**
   * Gibt eine geladene Datei wieder frei: zurück zum Zeiger, Inhalt aus .git/lfs/objects entfernt.
   * Nur erlaubt, wenn die Datei unverändert ist und ihre Fassung schon im Remote liegt.
   */
  async release(repo: Repo, p: string): Promise<{ released: boolean; reason?: string; oid?: string }> {
    const file = path.join(repo.dir, p);
    const [indexBlob] = await this.catFiles(repo, [`:${p}`]);
    const pointer = indexBlob ? parsePointer(indexBlob) : null;
    if (!pointer) return { released: false, reason: 'keine LFS-Datei' };
    const dirty = await this.git.out(['status', '--porcelain=v1', '--', p], repo.dir, { literal: true });
    if (dirty !== '') return { released: false, reason: 'Datei ist lokal geändert' };
    const local = await this.git.run(['rev-parse', '--verify', '-q', `:${p}`], repo.dir, { ok: [0, 1], quiet: true });
    const remote = await this.git.run(['rev-parse', '--verify', '-q', `origin/${repo.branch}:${p}`], repo.dir, { ok: [0, 1], quiet: true });
    if (remote.exitCode !== 0 || remote.stdout.trim() !== local.stdout.trim()) {
      return { released: false, reason: 'diese Fassung ist noch nicht im Remote' };
    }
    if (!(await pointerOnDisk(file))) {
      await fs.rm(file);
      await this.git.run(['checkout', '--', p], repo.dir, { literal: true });
    }
    const objectFile = path.join(await this.lfsObjectsDir(repo), pointer.oid.slice(0, 2), pointer.oid.slice(2, 4), pointer.oid);
    try {
      await fs.chmod(objectFile, 0o644); // unter Windows sind LFS-Objekte schreibgeschützt
      await fs.rm(objectFile);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    return { released: true, oid: pointer.oid };
  }

  /**
   * Schreibt die Fassung einer großen Datei aus einem beliebigen Commit in `outFile`, ohne die Arbeitskopie anzufassen.
   * Der Zeiger kommt aus dem Commit, `git lfs smudge` lädt genau dieses eine Objekt (falls es lokal fehlt).
   */
  async readVersion(repo: Repo, rev: string, p: string, outFile: string): Promise<LfsPointer> {
    const blob = await this.git.bytes(['cat-file', 'blob', `${rev}:${p}`], repo.dir);
    const pointer = parsePointer(blob);
    if (!pointer) {
      await fs.writeFile(outFile, blob);
      return { oid: '', size: blob.length };
    }
    await this.git.toFile(['lfs', 'smudge', '--', p], repo.dir, outFile, { stdin: blob, smudge: true });
    return pointer;
  }

  /** Entfernt alte, nicht mehr gebrauchte LFS-Objekte (nie die der aktuellen Fassung, nie ungepushte). */
  async pruneOld(repo: Repo): Promise<void> {
    await this.git.run(['-c', 'lfs.fetchrecentrefsdays=0', '-c', 'lfs.fetchrecentcommitsdays=0', '-c', 'lfs.pruneoffsetdays=0', 'lfs', 'prune'], repo.dir);
  }

  // -------------------------------------------------------------------------------------------
  // Sichern und Abgleichen

  /** Alles Geänderte als Commit sichern. Liefert null, wenn es nichts zu sichern gab. */
  async save(repo: Repo, message: string): Promise<string | null> {
    await this.git.run(['add', '-A'], repo.dir);
    const diff = await this.git.run(['diff', '--cached', '--quiet'], repo.dir, { ok: [0, 1] });
    if (diff.exitCode === 0) return null;
    await this.git.run(['commit', '-q', '-m', message], repo.dir);
    return this.head(repo);
  }

  async push(repo: Repo, firstPush = false): Promise<PushResult> {
    const args = ['push', '--porcelain'];
    if (firstPush) args.push('-u');
    args.push('origin', repo.branch);
    const r = await this.git.run(args, repo.dir, { ok: [0, 1, 128] });
    if (r.exitCode === 0) return { status: 'ok' };
    if (/\[rejected\]|\(fetch first\)|\(non-fast-forward\)/.test(r.stdout + r.stderr)) {
      return { status: 'rejected', detail: this.git.redact((r.stdout + r.stderr).trim()) };
    }
    return { status: 'failed', detail: this.git.redact((r.stderr || r.stdout).trim()) };
  }

  async fetch(repo: Repo): Promise<{ ok: boolean; detail: string }> {
    const r = await this.git.run(['fetch', '-q', '--no-tags', 'origin'], repo.dir, { ok: [0, 1, 128] });
    return { ok: r.exitCode === 0, detail: this.git.redact(r.stderr.trim()) };
  }

  /** Wie viele Commits sind wir voraus bzw. zurück gegenüber dem zuletzt geholten Remote-Stand? */
  async aheadBehind(repo: Repo): Promise<{ ahead: number; behind: number }> {
    const out = await this.git.out(['rev-list', '--left-right', '--count', `HEAD...origin/${repo.branch}`], repo.dir);
    const [ahead, behind] = out.split(/\s+/).map(Number);
    return { ahead: ahead ?? 0, behind: behind ?? 0 };
  }

  async fastForward(repo: Repo, to?: string): Promise<void> {
    await this.git.run(['merge', '-q', '--ff-only', to ?? `origin/${repo.branch}`], repo.dir);
  }

  /** Liest alle Modelldateien eines Stands als Text. */
  async modelTexts(repo: Repo, rev: string): Promise<Record<string, string>> {
    const ls = await this.git.run(['ls-tree', '-r', '-z', '--name-only', rev, '--', MODEL_DIR], repo.dir, { quiet: true, literal: true });
    const paths = ls.stdout.split('\0').filter((p) => p !== '');
    const blobs = await this.catFiles(repo, paths.map((p) => `${rev}:${p}`));
    const texts: Record<string, string> = {};
    paths.forEach((p, i) => {
      if (blobs[i]) texts[p] = blobs[i]!.toString('utf8');
    });
    return texts;
  }

  private parseStages(z: string): Map<string, { 1?: StageInfo; 2?: StageInfo; 3?: StageInfo }> {
    const map = new Map<string, { 1?: StageInfo; 2?: StageInfo; 3?: StageInfo }>();
    for (const entry of z.split('\0')) {
      const m = /^(\d+) ([0-9a-f]+) ([123])\t(.*)$/s.exec(entry);
      if (!m) continue;
      let e = map.get(m[4]!);
      if (!e) map.set(m[4]!, (e = {}));
      e[Number(m[3]) as 1 | 2 | 3] = { mode: m[1]!, blob: m[2]! };
    }
    return map;
  }

  private async fileConflictsFrom(repo: Repo, stages: Map<string, { 1?: StageInfo; 2?: StageInfo; 3?: StageInfo }>): Promise<FileConflict[]> {
    const list: FileConflict[] = [];
    for (const [p, s] of stages) {
      if (p === MODEL_DIR || p.startsWith(MODEL_DIR + '/')) continue;
      const kind: FileConflict['kind'] = s[2] && s[3] ? (s[1] ? 'both-modified' : 'both-added') : s[2] ? 'deleted-by-them' : 'deleted-by-us';
      const c: FileConflict = { path: p, kind };
      if (s[1]) c.base = s[1];
      if (s[2]) c.ours = s[2];
      if (s[3]) c.theirs = s[3];
      list.push(c);
    }
    // LFS-Zeiger der drei Stände dazulesen (für Anzeige und spätere Abrufe)
    const infos = list.flatMap((c) => [c.base, c.ours, c.theirs].filter((x): x is StageInfo => x !== undefined));
    const blobs = await this.catFiles(repo, infos.map((i) => i.blob));
    infos.forEach((info, i) => {
      const p = blobs[i] ? parsePointer(blobs[i]!) : null;
      if (p) info.lfs = p;
    });
    return list.sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  /** Name der zweiten Datei bei „beide behalten“. */
  static copyName(p: string, tag: string): string {
    const ext = path.posix.extname(p);
    return `${p.slice(0, p.length - ext.length)} (Konflikt ${tag})${ext}`;
  }

  /**
   * Führt den lokalen Stand mit origin/<zweig> zusammen (beide Seiten haben Commits).
   * Die Modelldateien führt immer die App zusammen – über das ganze Modell, aus den drei Commits gelesen.
   * Bei offenen Konflikten wird nichts verändert; mit Entscheidungen erneut aufrufen.
   */
  async merge(repo: Repo, options: MergeOptions = {}): Promise<MergeOutcome> {
    const strategy = options.strategy ?? 'plumbing';
    const dir = repo.dir;
    const ours = await this.rev(repo, 'HEAD');
    const theirs = await this.rev(repo, `origin/${repo.branch}`);
    const bases = (await this.git.out(['merge-base', '--all', ours, theirs], dir)).split('\n').filter(Boolean);
    if (bases.length !== 1) throw new Error(`Zusammenführen braucht genau eine gemeinsame Basis, gefunden: ${bases.length}`);
    const base = bases[0]!;

    // 1. Modell: drei Stände lesen, zusammenführen, prüfen
    const [bt, ot, tt] = await Promise.all([this.modelTexts(repo, base), this.modelTexts(repo, ours), this.modelTexts(repo, theirs)]);
    const [bm, om, tm] = parseModels([bt, ot, tt]) as [Model, Model, Model];
    const merged = mergeModel(bm, om, tm, options.resolutions ?? {});
    const mergedTexts = serializeModel(merged.model);

    const message = options.message ?? `Zusammengeführt: ${repo.name} und Remote`;
    const short = theirs.slice(0, 7);
    const choices = options.files ?? {};

    if (strategy === 'plumbing') {
      // 2. Git rechnet den Baum aus, ohne Arbeitskopie und Index anzufassen
      const mt = await this.git.run(['merge-tree', '--write-tree', '-z', '--no-messages', '-X', 'no-renames', ours, theirs], dir, { ok: [0, 1] });
      const parts = mt.stdout.split('\0');
      const tree = parts[0]!.trim();
      const stages = this.parseStages(parts.slice(1).join('\0'));
      const fileConflicts = await this.fileConflictsFrom(repo, stages);
      const openFiles = fileConflicts.filter((c) => !choices[c.path]);
      if (merged.conflicts.length > 0 || openFiles.length > 0) {
        return { status: 'conflicts', conflicts: merged.conflicts, fileConflicts: openFiles, notices: merged.notices };
      }
      // 3. Baum mit unseren Ergebnissen bauen: eigener, vorübergehender Index
      const gitDir = path.resolve(dir, await this.git.out(['rev-parse', '--git-dir'], dir));
      const tmpIndex = path.join(gitDir, 'app-merge-index');
      const env = { GIT_INDEX_FILE: tmpIndex };
      const info: string[] = [];
      const addedCopies: string[] = [];
      try {
        await this.git.run(['read-tree', tree], dir, { env });
        for (const [p, text] of Object.entries(mergedTexts)) {
          const blob = (await this.git.run(['hash-object', '-w', '--stdin'], dir, { stdin: text })).stdout.trim();
          info.push(`100644 ${blob}\t${p}`);
        }
        for (const c of fileConflicts) {
          const choice = choices[c.path]!;
          const keep = choice === 'theirs' ? c.theirs : (c.ours ?? (choice === 'both' ? c.theirs : undefined));
          info.push(keep ? `${keep.mode} ${keep.blob}\t${c.path}` : `0 ${ZERO}\t${c.path}`);
          if (choice === 'both' && c.ours && c.theirs) {
            const copy = Engine.copyName(c.path, short);
            info.push(`${c.theirs.mode} ${c.theirs.blob}\t${copy}`);
            addedCopies.push(copy);
          }
        }
        await this.git.run(['update-index', '--add', '--index-info'], dir, { env, stdin: info.join('\n') + '\n' });
        const finalTree = (await this.git.run(['write-tree'], dir, { env })).stdout.trim();
        const commit = (await this.git.run(['commit-tree', finalTree, '-p', ours, '-p', theirs, '-m', message], dir)).stdout.trim();
        // 4. Arbeitskopie vorspulen: der neue Commit ist Nachfahre von HEAD
        await this.git.run(['merge', '-q', '--ff-only', commit], dir);
        return { status: 'merged', commit, tree: finalTree, notices: merged.notices, addedCopies };
      } finally {
        await fs.rm(tmpIndex, { force: true });
      }
    }

    // --- Weg über den Index: git merge --no-commit lässt beidseitig geänderte Dateien als :1: :2: :3: stehen
    // Nebenwirkung dieses Wegs: Git schreibt beidseitig geänderte Dateien neu in die Arbeitskopie. Weil der LFS-Filter
    // dabei keine Inhalte liefert, wird eine geladene große Datei zum Zeiger – auch bei „eigene Fassung“ und auch nach
    // `git merge --abort`. Deshalb vorher merken, was geladen war, und danach aus dem lokalen LFS-Speicher wiederherstellen.
    const hydratedBefore = await this.hydration(repo);
    this.lastRehydrated = [];
    await this.git.run(['merge', '--no-commit', '--no-ff', '-X', 'no-renames', theirs], dir, { ok: [0, 1] });
    try {
      const unmerged = await this.git.run(['ls-files', '-u', '-z'], dir);
      const stages = this.parseStages(unmerged.stdout);
      const fileConflicts = await this.fileConflictsFrom(repo, stages);
      const openFiles = fileConflicts.filter((c) => !choices[c.path]);
      if (merged.conflicts.length > 0 || openFiles.length > 0) {
        await this.git.run(['merge', '--abort'], dir);
        await this.rehydrateLocal(repo, hydratedBefore);
        return { status: 'conflicts', conflicts: merged.conflicts, fileConflicts: openFiles, notices: merged.notices };
      }
      for (const [p, text] of Object.entries(mergedTexts)) {
        await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
        await fs.writeFile(path.join(dir, p), text);
      }
      await this.git.run(['add', '--', MODEL_DIR], dir, { literal: true });
      const addedCopies: string[] = [];
      for (const c of fileConflicts) {
        const choice = choices[c.path]!;
        const keepTheirs = choice === 'theirs' || (choice === 'both' && !c.ours);
        const keep = keepTheirs ? c.theirs : c.ours;
        if (!keep) {
          await this.git.run(['rm', '-q', '-f', '--ignore-unmatch', '--', c.path], dir, { literal: true });
          await fs.rm(path.join(dir, c.path), { force: true });
        } else if (keepTheirs) {
          await this.git.run(['checkout', '--theirs', '--', c.path], dir, { literal: true });
          await this.git.run(['add', '--', c.path], dir, { literal: true });
        } else {
          // unsere Fassung liegt unverändert in der Arbeitskopie (-merge): nur als gelöst markieren
          await this.git.run(['add', '--', c.path], dir, { literal: true });
        }
        if (choice === 'both' && c.ours && c.theirs) {
          const copy = Engine.copyName(c.path, short);
          await this.git.run(['update-index', '--add', '--cacheinfo', `${c.theirs.mode},${c.theirs.blob},${copy}`], dir);
          await this.git.run(['checkout-index', '--', copy], dir, { literal: true });
          addedCopies.push(copy);
        }
      }
      await this.git.run(['commit', '-q', '-m', message], dir);
      await this.rehydrateLocal(repo, hydratedBefore);
      const commit = await this.head(repo);
      const tree = await this.rev(repo, 'HEAD^{tree}');
      return { status: 'merged', commit, tree, notices: merged.notices, addedCopies };
    } catch (e) {
      await this.git.run(['merge', '--abort'], dir, { ok: [0, 1, 128] });
      throw e;
    }
  }

  /** Pfade, die der Index-Weg beim letzten Zusammenführen aus dem lokalen LFS-Speicher wiederherstellen musste. */
  lastRehydrated: string[] = [];

  /**
   * Stellt geladene Dateien wieder her, die ein Git-Befehl zum Zeiger gemacht hat – nur aus dem lokalen LFS-Speicher,
   * nie aus dem Netz (liegt das Objekt lokal nicht vor, bleibt der Zeiger stehen).
   */
  private async rehydrateLocal(repo: Repo, before: Record<string, boolean>): Promise<void> {
    const local = new Set(await this.localOids(repo));
    const todo: string[] = [];
    for (const [p, was] of Object.entries(before)) {
      if (!was) continue;
      let pointer: LfsPointer | null = null;
      try {
        pointer = await pointerOnDisk(path.join(repo.dir, p));
      } catch {
        continue; // Datei gibt es nicht mehr
      }
      if (pointer && local.has(pointer.oid)) todo.push(p);
    }
    if (todo.length > 0) await this.hydrate(repo, todo);
    this.lastRehydrated = todo;
  }

  /**
   * Ein Abgleich: holen, dann je nach Lage vorspulen, pushen oder zusammenführen und pushen.
   * Weist das Remote den Push ab (die andere Seite war schneller), beginnt die Runde von vorn.
   */
  async sync(repo: Repo, options: MergeOptions = {}): Promise<SyncOutcome> {
    for (let round = 0; round < 4; round++) {
      const fetched = await this.fetch(repo);
      if (!fetched.ok) return { status: 'offline', detail: fetched.detail };
      const { ahead, behind } = await this.aheadBehind(repo);
      if (ahead === 0 && behind === 0) return { status: 'up-to-date', head: await this.head(repo) };
      if (ahead === 0) {
        await this.fastForward(repo);
        return { status: 'fast-forward', head: await this.head(repo) };
      }
      let merged: Extract<MergeOutcome, { status: 'merged' }> | undefined;
      if (behind > 0) {
        const m = await this.merge(repo, options);
        if (m.status === 'conflicts') return m;
        merged = m;
      }
      const pushed = await this.push(repo);
      if (pushed.status === 'ok') {
        const head = await this.head(repo);
        return merged ? { status: 'merged', head, notices: merged.notices, addedCopies: merged.addedCopies } : { status: 'pushed', head };
      }
      if (pushed.status === 'failed') return { status: 'offline', detail: pushed.detail };
    }
    throw new Error('Abgleich: nach vier Runden immer noch abgewiesen');
  }

  /**
   * Notausgang: ein Merge-Commit mit zwei Eltern, dessen Inhalt genau einer Seite entspricht.
   * Die andere Seite bleibt als zweiter Elternteil in der Historie. Nichts wird umgeschrieben.
   */
  async emergency(repo: Repo, keep: 'mine' | 'theirs'): Promise<string> {
    const ours = await this.rev(repo, 'HEAD');
    const theirs = await this.rev(repo, `origin/${repo.branch}`);
    const tree = await this.rev(repo, `${keep === 'mine' ? ours : theirs}^{tree}`);
    const message = keep === 'mine' ? 'Notausgang: Stand dieses Rechners übernommen' : 'Notausgang: Stand des anderen Rechners übernommen';
    const commit = (await this.git.run(['commit-tree', tree, '-p', ours, '-p', theirs, '-m', message], repo.dir)).stdout.trim();
    await this.git.run(['merge', '-q', '--ff-only', commit], repo.dir);
    return commit;
  }

  /** Zurücksetzen ohne Löschen: ein neuer Commit mit dem Inhalt eines früheren Commits. */
  async restore(repo: Repo, commit: string): Promise<string> {
    const tree = await this.rev(repo, `${commit}^{tree}`);
    const head = await this.rev(repo, 'HEAD');
    const c = (await this.git.run(['commit-tree', tree, '-p', head, '-m', `Zurückgesetzt auf den Stand ${commit.slice(0, 7)}`], repo.dir)).stdout.trim();
    await this.git.run(['merge', '-q', '--ff-only', c], repo.dir);
    return c;
  }
}

export { GitFailed };
