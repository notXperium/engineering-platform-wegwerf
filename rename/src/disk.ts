// Dünne Hülle um die Platte: Durchlaufen, stat, (stabil) hashen, Abgleich beim Start.
import fs from 'node:fs/promises';
import path from 'node:path';
import { isIgnoredDir, isIgnoredFile, toKey } from './paths.ts';
import { HashPool, hashStable, type StableOpts } from './hasher.ts';
import { buildStore, planHashing, reconcile, type DiskSnapshot } from './reconcile.ts';
import type { Artifact, DiskEntry, ReconcileResult } from './types.ts';

/** Ordner durchlaufen (rekursiv), Hilfsdateien auslassen, Namen normalisieren, Kollisionen melden. */
export async function scanDir(root: string, sub = '', recursive = true): Promise<DiskSnapshot> {
  const entries: DiskEntry[] = [];
  const conflicts: { key: string; raws: string[] }[] = [];
  const queue: string[] = [sub ? path.join(root, sub) : root];
  while (queue.length) {
    const dir = queue.shift()!;
    let list;
    try { list = await fs.readdir(dir, { withFileTypes: true }); } catch { continue; }
    const seen = new Map<string, string[]>();
    const files: string[] = [];
    for (const de of list) {
      const abs = path.join(dir, de.name);
      if (de.isDirectory()) { if (recursive && !isIgnoredDir(de.name)) queue.push(abs); continue; }
      if (!de.isFile()) continue; // Symlinks u. a. bewusst ausgelassen
      if (isIgnoredFile(de.name)) continue;
      const key = toKey(root, abs);
      const s = seen.get(key);
      if (s) s.push(abs); else seen.set(key, [abs]);
      files.push(abs);
    }
    for (const [key, raws] of seen) if (raws.length > 1) conflicts.push({ key, raws });
    const stats = await Promise.all(files.map(async (abs) => {
      try { return [abs, await fs.stat(abs, { bigint: true })] as const; } catch { return null; }
    }));
    for (const x of stats) {
      if (!x) continue;
      const [abs, s] = x;
      const key = toKey(root, abs);
      if (seen.get(key)!.length > 1) continue;
      entries.push({ path: key, raw: abs, size: Number(s.size), mtimeNs: s.mtimeNs.toString(), ino: s.ino.toString() });
    }
  }
  return { entries, conflicts };
}

export interface HashStats { files: number; bytes: number; ms: number; waits: number; unstable: number }

/** Hasht die Einträge parallel (große zuerst) mit Stabilitätsprüfung; füllt hash/unstable. */
export async function hashEntries(pool: HashPool, list: DiskEntry[], opts: StableOpts = {}): Promise<HashStats> {
  const t0 = performance.now();
  const sorted = [...list].sort((a, b) => b.size - a.size);
  let bytes = 0, waits = 0, unstable = 0;
  await Promise.all(sorted.map(async (d) => {
    const r = await hashStable(pool, d.raw, opts);
    waits += r.waits;
    if ('hash' in r) {
      d.hash = r.hash; d.size = r.st.size; d.mtimeNs = r.st.mtimeNs; d.ino = r.st.ino;
      bytes += r.st.size;
    } else { d.unstable = true; unstable++; }
  }));
  return { files: list.length, bytes, ms: performance.now() - t0, waits, unstable };
}

export interface Timed<T> { value: T; scanMs: number; hash: HashStats; reconcileMs: number; totalMs: number; entries?: DiskEntry[] }

export async function initialIndex(root: string, pool: HashPool, opts: StableOpts = {}): Promise<Timed<Artifact[]>> {
  const t0 = performance.now();
  const snap = await scanDir(root);
  const t1 = performance.now();
  const hash = await hashEntries(pool, snap.entries, opts);
  const t2 = performance.now();
  const value = buildStore(snap.entries.filter((e) => !e.unstable));
  const t3 = performance.now();
  return { value, scanMs: t1 - t0, hash, reconcileMs: t3 - t2, totalMs: t3 - t0 };
}

/** Abgleich beim Start: scannen, nur Neues/Abweichendes hashen, reine Funktion anwenden. */
export async function startupReconcile(root: string, known: Artifact[], pool: HashPool, opts: StableOpts = {}): Promise<Timed<ReconcileResult>> {
  const t0 = performance.now();
  const snap = await scanDir(root);
  const t1 = performance.now();
  const need = planHashing(known, snap.entries);
  const hash = await hashEntries(pool, need, opts);
  const t2 = performance.now();
  const value = reconcile(known, snap);
  const t3 = performance.now();
  return { value, scanMs: t1 - t0, hash, reconcileMs: t3 - t2, totalMs: t3 - t0, entries: snap.entries };
}

/** Ergebnis in den Speicher übernehmen (umbenannt/geändert/unverändert). Fehlende bleiben stehen. */
export function applyResult(known: Artifact[], r: ReconcileResult): Artifact[] {
  const moved = new Map(r.renamed.map((x) => [x.id, x]));
  return known.map((a) => {
    const u = r.updates[a.id];
    if (!u) return a;
    const n: Artifact = { ...a, members: u };
    const mv = moved.get(a.id);
    if (a.kind === 'bundle' && mv) {
      const i = mv.to.lastIndexOf('/');
      n.dir = i < 0 ? '' : mv.to.slice(0, i);
      n.stem = i < 0 ? mv.to : mv.to.slice(i + 1);
    }
    return n;
  });
}
