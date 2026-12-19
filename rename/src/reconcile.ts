// Der Abgleich als reine Funktion: keine Platte, keine Uhr, kein Zufall.
// Eingabe: bekannter Bestand (Artefakte) + aktueller Zustand (DiskEntry[], Hashes dort gefüllt,
// wo planHashing() es verlangt). Ausgabe: ReconcileResult.

import { detectBundles, isGenericMember, roleOf, type BundleShape } from './bundles.ts';
import { baseOf, dirOf, extOf, joinKey, stemOf } from './paths.ts';
import type {
  Artifact, Candidate, DiskEntry, FileState, Question, ReconcileResult,
} from './types.ts';

export interface DiskSnapshot {
  entries: DiskEntry[];
  /** normalisierter Schlüssel -> mehrere echte Namen (z. B. NFC und NFD nebeneinander auf ext4/NTFS) */
  conflicts?: { key: string; raws: string[] }[];
}

/**
 * Gleiche Metadaten? Größe exakt, Änderungszeit auf < 1 ms genau: Kopierwerkzeuge "erhalten" die Zeit oft nur
 * auf Millisekunden (z. B. Node fs.cp, viele Sync-Programme) – ein exakter ns-Vergleich würde alles neu hashen.
 */
export function sameMeta(a: { size: number; mtimeNs: string }, b: { size: number; mtimeNs: string }): boolean {
  if (a.size !== b.size) return false;
  const d = BigInt(a.mtimeNs) - BigInt(b.mtimeNs);
  return d > -1000000n && d < 1000000n;
}

/** Welche Pfade müssen gehasht werden? Nur neue oder in Größe/Zeit abweichende. */
export function planHashing(known: Artifact[], disk: DiskEntry[]): DiskEntry[] {
  const byPath = new Map<string, FileState>();
  for (const a of known) for (const m of a.members) byPath.set(m.path, m);
  return disk.filter((d) => {
    const m = byPath.get(d.path);
    return !m || !sameMeta(m, d);
  });
}

function stateOf(d: DiskEntry): FileState {
  if (d.hash === undefined) throw new Error('Hash fehlt für ' + d.path);
  const s: FileState = { path: d.path, size: d.size, mtimeNs: d.mtimeNs, hash: d.hash };
  if (d.ino !== undefined) s.ino = d.ino;
  return s;
}

/** Normalisierte Levenshtein-Ähnlichkeit 0..1 */
export function similarity(a: string, b: string): number {
  a = a.toLowerCase(); b = b.toLowerCase();
  if (a === b) return 1;
  const n = a.length, m = b.length;
  if (!n || !m) return 0;
  let prev = new Array<number>(m + 1);
  let cur = new Array<number>(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    for (let j = 1; j <= m; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    [prev, cur] = [cur, prev];
  }
  return 1 - prev[m] / Math.max(n, m);
}

/** Hinweise für "umbenannt UND geändert". Liefert null, wenn kein brauchbarer Kandidat. */
export function scoreCandidate(m: FileState, n: DiskEntry): Candidate | null {
  const sameExt = extOf(m.path) === extOf(n.path);
  const sameIno = m.ino !== undefined && n.ino !== undefined && m.ino === n.ino;
  const sameDir = dirOf(m.path) === dirOf(n.path);
  const sim = similarity(stemOf(m.path), stemOf(n.path));
  const ratio = Math.min(m.size, n.size) / Math.max(m.size, n.size, 1);
  const qualifies = sameIno || (sameExt && (sim >= 0.5 || (sameDir && ratio >= 0.8)));
  if (!qualifies) return null;
  let s = 0;
  const hints: string[] = [];
  if (sameExt) { s += 1; hints.push('endung'); }
  if (sameIno) { s += 2; hints.push('datei-id'); }
  if (sameDir) { s += 1; hints.push('ordner'); }
  if (sim >= 0.5) { s += 2 * sim; hints.push('name ' + sim.toFixed(2)); }
  if (ratio >= 0.5) { s += ratio; hints.push('größe ' + ratio.toFixed(2)); }
  return { path: n.path, score: Math.round(s * 100) / 100, hints };
}

function emptyResult(): ReconcileResult {
  return {
    unchanged: [], touched: [], modified: [], renamed: [], questions: [], missing: [],
    added: [], addedBundles: [], conflicts: [], pending: [], updates: {},
  };
}

export function reconcile(known: Artifact[], snap: DiskSnapshot): ReconcileResult {
  const res = emptyResult();
  const conflictKeys = new Map<string, string[]>();
  for (const c of snap.conflicts ?? []) { conflictKeys.set(c.key, c.raws); res.conflicts.push(c); }

  const diskByPath = new Map<string, DiskEntry>();
  for (const d of snap.entries) if (!conflictKeys.has(d.path)) diskByPath.set(d.path, d);
  const used = new Set<string>();

  // ---- 0. Bündel auf der Platte erkennen (ohne Pfade, die bekannte Einzeldateien sind)
  const knownSinglePaths = new Set<string>();
  for (const a of known) if (a.kind === 'file') knownSinglePaths.add(a.members[0].path);
  const diskBundles = detectBundles([...diskByPath.keys()].filter((k) => !knownSinglePaths.has(k)));
  const claimed = new Set<string>();
  for (const b of diskBundles) for (const k of b.members) claimed.add(k);

  // ---- 1. Einzeldateien am alten Pfad
  const missingSingles: Artifact[] = [];
  const modifiedSingles: { a: Artifact; d: DiskEntry }[] = [];
  for (const a of known) {
    if (a.kind !== 'file') continue;
    const m = a.members[0];
    const raws = conflictKeys.get(m.path);
    if (raws) {
      res.questions.push({ id: a.id, reason: 'name-conflict', candidates: raws.map((r) => ({ path: r, score: 0, hints: ['gleicher normalisierter Name'] })) });
      continue;
    }
    const d = diskByPath.get(m.path);
    if (!d) { missingSingles.push(a); continue; }
    used.add(d.path);
    if (d.unstable) { res.pending.push(a.id); continue; }
    if (sameMeta(d, m)) {
      res.unchanged.push(a.id);
      res.updates[a.id] = [{ ...m, ...(d.ino !== undefined ? { ino: d.ino } : {}) }];
    } else if (d.hash === m.hash) {
      res.touched.push(a.id);
      res.updates[a.id] = [stateOf(d)];
    } else {
      modifiedSingles.push({ a, d });
    }
  }

  // ---- 2. Bündel am alten Ort (Ordner + Stamm)
  const missingBundles: Artifact[] = [];
  const matchedDisk = new Set<BundleShape>();
  for (const a of known) {
    if (a.kind !== 'bundle') continue;
    const db = diskBundles.find((b) => b.dir === a.dir && b.stem === a.stem && !matchedDisk.has(b));
    if (!db) { missingBundles.push(a); continue; }
    matchedDisk.add(db);
    for (const k of db.members) used.add(k);
    const entries = db.members.map((k) => diskByPath.get(k)!);
    if (entries.some((e) => e.unstable)) { res.pending.push(a.id); continue; }
    const byPath = new Map(a.members.map((m) => [m.path, m]));
    const changed: string[] = [], added: string[] = [];
    let touched = false;
    for (const e of entries) {
      const m = byPath.get(e.path);
      if (!m) { added.push(e.path); continue; }
      if (sameMeta(e, m)) continue;
      if (e.hash === m.hash) { touched = true; continue; }
      changed.push(e.path);
    }
    const removed = a.members.filter((m) => !db.members.includes(m.path)).map((m) => m.path);
    res.updates[a.id] = entries.map((e) => {
      const m = byPath.get(e.path);
      return m && sameMeta(e, m) ? { ...m } : stateOf(e);
    });
    if (changed.length || added.length || removed.length) {
      res.modified.push({ id: a.id, changedMembers: changed, addedMembers: added, removedMembers: removed });
    } else if (touched) res.touched.push(a.id);
    else res.unchanged.push(a.id);
  }
  const newBundles = diskBundles.filter((b) => !matchedDisk.has(b));

  // ---- 3. Fehlende Bündel gegen neue Bündel (alle gleich / Mehrheit unter neuem Ort)
  interface BScore { n: BundleShape; matches: number; core: number; all: boolean }
  const bScores = new Map<Artifact, BScore[]>();
  const qualifiedBy = new Map<BundleShape, Artifact[]>();
  for (const b of missingBundles) {
    const list: BScore[] = [];
    for (const n of newBundles) {
      const nEntries = n.members.map((k) => diskByPath.get(k)!);
      if (nEntries.some((e) => e.unstable || e.hash === undefined)) continue;
      const pool = new Map<string, number>();
      for (const e of nEntries) pool.set(e.hash!, (pool.get(e.hash!) ?? 0) + 1);
      const core = b.members.filter((m) => !isGenericMember(m.path));
      const coreSet = core.length ? core : b.members;
      let matches = 0;
      for (const m of coreSet) {
        const c = pool.get(m.hash) ?? 0;
        if (c > 0) { matches++; pool.set(m.hash, c - 1); }
      }
      const roleHashes = (dir: string, stem: string, xs: { path: string; hash: string }[]) =>
        xs.map((x) => roleOf(x.path, dir, stem) + '\0' + x.hash).sort().join('\n');
      const all = b.members.length === nEntries.length &&
        roleHashes(b.dir!, b.stem!, b.members) === roleHashes(n.dir, n.stem, nEntries.map((e) => ({ path: e.path, hash: e.hash! })));
      if (matches > 0 || all) list.push({ n, matches, core: coreSet.length, all });
      if (all || matches * 2 > coreSet.length) {
        let q = qualifiedBy.get(n);
        if (!q) qualifiedBy.set(n, (q = []));
        q.push(b);
      }
    }
    bScores.set(b, list);
  }
  const consumedBundles = new Set<BundleShape>();
  for (const b of missingBundles) {
    const list = bScores.get(b)!;
    const qual = list.filter((s) => s.all || s.matches * 2 > s.core);
    if (qual.length === 1 && qualifiedBy.get(qual[0].n)!.length === 1) {
      const n = qual[0].n;
      consumedBundles.add(n);
      const nEntries = n.members.map((k) => diskByPath.get(k)!);
      const free = [...b.members];
      const changed: string[] = [];
      for (const e of nEntries) {
        let i = free.findIndex((m) => m.hash === e.hash);
        if (i < 0) {
          i = free.findIndex((m) => roleOf(m.path, b.dir!, b.stem!) === roleOf(e.path, n.dir, n.stem));
          changed.push(e.path);
        }
        if (i >= 0) free.splice(i, 1);
      }
      for (const k of n.members) used.add(k);
      res.renamed.push({
        id: b.id, from: joinKey(b.dir!, b.stem!), to: joinKey(n.dir, n.stem),
        via: qual[0].all ? 'bundle-all' : 'bundle-majority',
        ...(changed.length ? { changedMembers: changed } : {}),
      });
      res.updates[b.id] = nEntries.map(stateOf);
    } else if (list.length) {
      res.questions.push({
        id: b.id, reason: 'bundle-partial',
        candidates: list.sort((x, y) => y.matches - x.matches).map((s) => ({
          path: joinKey(s.n.dir, s.n.stem + '.kicad_pro'), score: s.matches / s.core,
          hints: [`${s.matches}/${s.core} Mitglieder mit gleichem Hash`],
        })),
      });
    } else res.missing.push(b.id);
  }
  for (const n of newBundles) {
    if (consumedBundles.has(n)) continue;
    if (n.members.some((k) => diskByPath.get(k)!.unstable)) { res.pending.push(...n.members); }
    else res.addedBundles.push({ dir: n.dir, stem: n.stem, members: n.members });
    for (const k of n.members) used.add(k);
  }

  // ---- 4. Neue Einzeldateien
  const newSingles: DiskEntry[] = [];
  for (const d of diskByPath.values()) {
    if (used.has(d.path) || claimed.has(d.path)) continue;
    if (d.unstable) { res.pending.push(d.path); continue; }
    newSingles.push(d);
  }
  const newByHash = new Map<string, DiskEntry[]>();
  for (const d of newSingles) {
    let a = newByHash.get(d.hash!);
    if (!a) newByHash.set(d.hash!, (a = []));
    a.push(d);
  }
  const missByHash = new Map<string, Artifact[]>();
  for (const a of missingSingles) {
    let x = missByHash.get(a.members[0].hash);
    if (!x) missByHash.set(a.members[0].hash, (x = []));
    x.push(a);
  }
  const modByOldHash = new Map<string, { a: Artifact; d: DiskEntry }[]>();
  for (const x of modifiedSingles) {
    let y = modByOldHash.get(x.a.members[0].hash);
    if (!y) modByOldHash.set(x.a.members[0].hash, (y = []));
    y.push(x);
  }

  const decided = new Set<string>();  // Artefakt-IDs
  const assigned = new Set<string>(); // Pfade neuer Dateien, die zugeordnet wurden
  const nameRank = (m: FileState, ns: DiskEntry[]): Candidate[] =>
    ns.map((n) => {
      const sim = similarity(baseOf(m.path), baseOf(n.path));
      const hints = ['gleicher Hash'];
      if (dirOf(m.path) === dirOf(n.path)) hints.push('ordner');
      if (m.ino && m.ino === n.ino) hints.push('datei-id');
      return { path: n.path, score: Math.round((10 + sim * 2 + (hints.includes('ordner') ? 1 : 0) + (hints.includes('datei-id') ? 2 : 0)) * 100) / 100, hints };
    }).sort((x, y) => y.score - x.score);

  for (const [h, news] of newByHash) {
    const miss = missByHash.get(h) ?? [];
    const mods = modByOldHash.get(h) ?? [];
    if (!miss.length && !mods.length) continue;
    if (miss.length === 1 && !mods.length && news.length === 1) {
      const a = miss[0], n = news[0];
      res.renamed.push({ id: a.id, from: a.members[0].path, to: n.path, via: 'hash' });
      res.updates[a.id] = [stateOf(n)];
      decided.add(a.id); assigned.add(n.path);
      continue;
    }
    if (miss.length && !mods.length && miss.length === news.length) {
      // gleiche Inhalte mehrfach: nur zuordnen, wenn die Dateinamen eine eindeutige Eins-zu-eins-Zuordnung ergeben
      const pairs: [Artifact, DiskEntry][] = [];
      let ok = true;
      const nb = new Map<string, DiskEntry[]>();
      for (const n of news) { const k = baseOf(n.path); nb.set(k, [...(nb.get(k) ?? []), n]); }
      const seen = new Set<string>();
      for (const a of miss) {
        const k = baseOf(a.members[0].path);
        const c = nb.get(k);
        if (!c || c.length !== 1 || seen.has(k)) { ok = false; break; }
        seen.add(k); pairs.push([a, c[0]]);
      }
      if (ok) {
        for (const [a, n] of pairs) {
          res.renamed.push({ id: a.id, from: a.members[0].path, to: n.path, via: 'hash+name' });
          res.updates[a.id] = [stateOf(n)];
          decided.add(a.id); assigned.add(n.path);
        }
        continue;
      }
    }
    for (const a of miss) {
      res.questions.push({ id: a.id, reason: 'ambiguous-hash', candidates: nameRank(a.members[0], news) });
      decided.add(a.id);
    }
    for (const { a, d } of mods) {
      res.questions.push({
        id: a.id, reason: 'modified-or-replaced',
        candidates: [{ path: d.path, score: 10, hints: ['gleicher Pfad, Inhalt geändert'] }, ...nameRank(a.members[0], news)],
      });
      decided.add(a.id);
    }
  }

  // Pfad da, Inhalt anders, Datei-ID anders – und die ALTE Datei-ID taucht bei einer neuen Datei auf:
  // dann wurde vermutlich umbenannt und am alten Pfad etwas Neues angelegt -> Rückfrage statt "geändert".
  for (const { a, d } of modifiedSingles) {
    if (decided.has(a.id)) continue;
    const m = a.members[0];
    if (!m.ino || !d.ino || m.ino === d.ino) continue;
    const same = newSingles.filter((n) => n.ino === m.ino && !assigned.has(n.path));
    if (!same.length) continue;
    res.questions.push({
      id: a.id, reason: 'modified-or-replaced',
      candidates: [{ path: d.path, score: 10, hints: ['gleicher Pfad, Inhalt geändert'] }, ...same.map((n) => ({ path: n.path, score: 11, hints: ['datei-id'] }))],
    });
    decided.add(a.id);
  }
  for (const { a, d } of modifiedSingles) {
    if (decided.has(a.id)) continue;
    res.modified.push({ id: a.id, changedMembers: [d.path] });
    res.updates[a.id] = [stateOf(d)];
  }

  // ---- 5. Fehlende ohne gleichen Hash: Kandidaten über Hinweise -> Rückfrage, sonst "fehlt"
  const freeNew = newSingles.filter((n) => !assigned.has(n.path));
  for (const a of missingSingles) {
    if (decided.has(a.id)) continue;
    const cands = freeNew.map((n) => scoreCandidate(a.members[0], n)).filter((c): c is Candidate => c !== null)
      .sort((x, y) => y.score - x.score).slice(0, 5);
    if (cands.length) res.questions.push({ id: a.id, reason: 'content-changed', candidates: cands });
    else res.missing.push(a.id);
  }
  for (const n of freeNew) res.added.push(n.path);
  return res;
}

/** Erstindex: alle Einträge gehasht -> Artefakte (Bündel erkannt). IDs deterministisch über Zähler. */
export function buildStore(entries: DiskEntry[], idPrefix = 'a'): Artifact[] {
  const out: Artifact[] = [];
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const bundles = detectBundles(byPath.keys());
  const claimed = new Set<string>();
  let i = 0;
  for (const b of bundles) {
    for (const k of b.members) claimed.add(k);
    out.push({ id: `${idPrefix}${++i}`, kind: 'bundle', dir: b.dir, stem: b.stem, members: b.members.map((k) => stateOf(byPath.get(k)!)) });
  }
  for (const e of [...entries].sort((x, y) => (x.path < y.path ? -1 : 1))) {
    if (claimed.has(e.path)) continue;
    out.push({ id: `${idPrefix}${++i}`, kind: 'file', members: [stateOf(e)] });
  }
  return out;
}

export type { Question };
