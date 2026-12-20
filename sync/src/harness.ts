// Gerüst für die Szenarien: Prüfungen sammeln, Messwerte festhalten, Remotes bereitstellen.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Engine, type Repo, pointerOnDisk } from './engine.ts';
import { sha256File } from './fixtures.ts';
import type { Git } from './gitx.ts';

export type RemoteMode = 'file' | 'github';

export interface Check {
  name: string;
  ok: boolean;
  detail?: unknown;
}

export interface ScenarioResult {
  id: string;
  title: string;
  status: 'pass' | 'fail' | 'skip';
  durationMs: number;
  checks: Check[];
  metrics: Record<string, number | string>;
  observations: Record<string, unknown>;
  notes: string[];
  /** Befehlsfolgen, wie sie in diesem Lauf wirklich ausgeführt wurden */
  recipes: Record<string, string[]>;
  gitCalls: number;
  error?: string;
  skipReason?: string;
}

export class Skip extends Error {}

/** Gemeinsamer Zustand eines Laufs gegen ein Remote. */
export interface RunEnv {
  mode: RemoteMode;
  osTag: string;
  runId: string;
  /** vorübergehender Ordner dieses Laufs – außerhalb des Klons */
  root: string;
  git: Git;
  engine: Engine;
  /** Adresse des GitHub-Repositorys (nur mode=github) */
  githubUrl?: string;
  /** im Remote angelegte Testzweige (zum Aufräumen) */
  createdBranches: string[];
  /** Zustand, den Szenarien einander weiterreichen (1 → 2 → … → 6) */
  shared: Record<string, unknown>;
  hasToken: boolean;
}

export interface ProjectRef {
  url: string;
  branch: string;
  /** nur mode=file: Ordner des bare-Repositorys */
  bareDir?: string;
}

export class Ctx {
  readonly env: RunEnv;
  readonly id: string;
  readonly result: ScenarioResult;
  private dirCount = 0;

  constructor(env: RunEnv, id: string, title: string) {
    this.env = env;
    this.id = id;
    this.result = { id, title, status: 'pass', durationMs: 0, checks: [], metrics: {}, observations: {}, notes: [], recipes: {}, gitCalls: 0 };
  }

  get git(): Git {
    return this.env.git;
  }
  get engine(): Engine {
    return this.env.engine;
  }

  check(name: string, ok: boolean, detail?: unknown): boolean {
    const c: Check = { name, ok };
    if (detail !== undefined && !ok) c.detail = detail;
    this.result.checks.push(c);
    if (!ok) this.result.status = 'fail';
    return ok;
  }

  equal(name: string, actual: unknown, expected: unknown): boolean {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    return this.check(name, a === e, { ist: actual, soll: expected });
  }

  metric(name: string, value: number | string): void {
    this.result.metrics[name] = typeof value === 'number' ? Math.round(value * 100) / 100 : value;
  }

  observe(name: string, value: unknown): void {
    this.result.observations[name] = value;
  }

  note(text: string): void {
    this.result.notes.push(text);
  }

  /** Führt `fn` aus und hält die dabei ausgeführten Git-Befehle unter `name` fest. */
  async recipe<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const from = this.git.log.length;
    try {
      return await fn();
    } finally {
      if (!this.result.recipes[name]) this.result.recipes[name] = this.git.commandsSince(from);
    }
  }

  /** Misst die Dauer von `fn` in Millisekunden. */
  async timed<T>(metricName: string, fn: () => Promise<T>): Promise<T> {
    const t0 = performance.now();
    const r = await fn();
    this.metric(metricName, performance.now() - t0);
    return r;
  }

  /** Neuer, leerer Ordnerpfad für eine Arbeitskopie (wird nicht angelegt). */
  dir(name: string): string {
    return path.join(this.env.root, `s${this.id}`, `${++this.dirCount}-${name}`);
  }

  /** Ein neues, unabhängiges Projekt im Remote dieses Laufs: eigenes bare-Repository bzw. eigener Testzweig. */
  async project(name = 'p'): Promise<ProjectRef> {
    const branch = `synctest/${this.env.runId}-${this.env.osTag}/s${this.id}-${name}`;
    if (this.env.mode === 'github') {
      this.env.createdBranches.push(branch);
      return { url: this.env.githubUrl!, branch };
    }
    return this.localRemote(name, branch);
  }

  /** Immer lokal: ein zweites Remote samt eigenem LFS-Speicher (Ziel des Umzugs). */
  async localRemote(name: string, branch = 'main'): Promise<ProjectRef> {
    const bareDir = path.join(this.env.root, 'remotes', `s${this.id}-${name}.git`);
    await fs.mkdir(bareDir, { recursive: true });
    await this.git.run(['init', '-q', '--bare'], bareDir, { quiet: true });
    this.git.label(bareDir, `<remote:${name}>`);
    return { url: pathToFileURL(bareDir).href, branch, bareDir };
  }
}

// ---------------------------------------------------------------------------------------------
// Hilfen für Prüfungen

export interface Expected {
  /** SHA-256 des Inhalts */
  sha: string;
  /** LFS-Datei? Dann darf in der Arbeitskopie auch nur der Zeiger liegen. */
  lfs: boolean;
}
export type Manifest = Record<string, Expected>;

/**
 * Prüft die Arbeitskopie gegen die erwarteten Hashes.
 * LFS-Dateien: liegt der Inhalt vor, muss sein SHA-256 stimmen; liegt nur der Zeiger vor, muss die Objekt-id stimmen.
 * `hydrated` legt fest, welche LFS-Dateien als Inhalt vorliegen müssen – alle anderen müssen Zeiger sein.
 */
export async function checkWorktree(ctx: Ctx, repo: Repo, manifest: Manifest, hydrated: readonly string[] | 'any', label: string): Promise<boolean> {
  const problems: string[] = [];
  for (const [rel, exp] of Object.entries(manifest)) {
    const file = path.join(repo.dir, rel);
    let pointer;
    try {
      pointer = exp.lfs ? await pointerOnDisk(file) : null;
    } catch {
      problems.push(`${rel}: fehlt`);
      continue;
    }
    if (pointer) {
      if (pointer.oid !== exp.sha) problems.push(`${rel}: Zeiger auf ${pointer.oid.slice(0, 12)}, erwartet ${exp.sha.slice(0, 12)}`);
      if (hydrated !== 'any' && hydrated.includes(rel)) problems.push(`${rel}: nur Zeiger, Inhalt erwartet`);
    } else {
      const sha = await sha256File(file);
      if (sha !== exp.sha) problems.push(`${rel}: SHA-256 ${sha.slice(0, 12)}, erwartet ${exp.sha.slice(0, 12)}`);
      if (exp.lfs && hydrated !== 'any' && !hydrated.includes(rel)) problems.push(`${rel}: Inhalt geladen, obwohl nicht angefordert`);
    }
  }
  return ctx.check(`${label}: alle ${Object.keys(manifest).length} Dateien stimmen (SHA-256)`, problems.length === 0, problems);
}

/** Prüft, dass lokal genau die erwarteten LFS-Objekte liegen – nicht mehr und nicht weniger. */
export async function checkLocalOids(ctx: Ctx, repo: Repo, expected: readonly string[], label: string): Promise<boolean> {
  const actual = await ctx.engine.localOids(repo);
  const want = [...new Set(expected)].sort();
  const extra = actual.filter((o) => !want.includes(o)).map((o) => o.slice(0, 12));
  const missing = want.filter((o) => !actual.includes(o)).map((o) => o.slice(0, 12));
  return ctx.check(`${label}: lokal liegen genau ${want.length} LFS-Objekte`, extra.length === 0 && missing.length === 0, { zuviel: extra, fehlt: missing });
}

export async function checkClean(ctx: Ctx, repo: Repo, label: string): Promise<boolean> {
  const st = await ctx.engine.status(repo);
  return ctx.check(`${label}: git status ist sauber`, st.length === 0, st);
}

export interface DirSize {
  bytes: number;
  files: number;
}

export async function dirSize(dir: string, skip: (rel: string) => boolean = () => false): Promise<DirSize> {
  let bytes = 0;
  let files = 0;
  const walk = async (d: string, rel: string): Promise<void> => {
    let entries;
    try {
      entries = await fs.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (skip(r)) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) await walk(full, r);
      else {
        try {
          bytes += (await fs.lstat(full)).size;
          files++;
        } catch {
          /* zwischenzeitlich verschwunden */
        }
      }
    }
  };
  await walk(dir, '');
  return { bytes, files };
}

/** Platzbedarf einer Arbeitskopie: Dateien des Nutzers, Git-Daten ohne LFS, lokaler LFS-Speicher. */
export async function repoSizes(repo: Repo): Promise<{ worktree: number; git: number; lfs: number; total: number }> {
  const worktree = (await dirSize(repo.dir, (r) => r === '.git')).bytes;
  const git = (await dirSize(path.join(repo.dir, '.git'), (r) => r === 'lfs')).bytes;
  const lfs = (await dirSize(path.join(repo.dir, '.git', 'lfs'))).bytes;
  return { worktree, git, lfs, total: worktree + git + lfs };
}

export function mb(bytes: number): number {
  return Math.round((bytes / 1_000_000) * 100) / 100;
}

export async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export { Engine };
