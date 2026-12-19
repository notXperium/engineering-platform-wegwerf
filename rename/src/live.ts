// Dünne Hülle für den Live-Betrieb: @parcel/watcher-Ereignisse -> entprellen -> betroffene Ordner
// neu lesen -> dieselbe reine Funktion reconcile() auf dem Ausschnitt (+ Pools für "fehlt"/"neu").
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { dirOf, isIgnoredKey, toKey } from './paths.ts';
import { reconcile, sameMeta } from './reconcile.ts';
import { scanDir, hashEntries, applyResult } from './disk.ts';
import type { HashPool } from './hasher.ts';
import type { Artifact, Candidate, DiskEntry, ReconcileResult } from './types.ts';

const require = createRequire(import.meta.url);
const watcher = require('@parcel/watcher') as typeof import('@parcel/watcher');

export interface Verdict {
  status: 'unchanged' | 'touched' | 'modified' | 'renamed' | 'question' | 'missing' | 'pending';
  path?: string;
  via?: string;
  reason?: string;
  candidates?: Candidate[];
  t: number; // performance.now() der Entscheidung
}

export interface LiveOpts {
  quietMs?: number;   // Entprellung: so lange Ruhe abwarten
  maxWaitMs?: number; // spätestens nach so langer Sammelzeit verarbeiten
  settleMs?: number;  // Stabilität beim Hashen
  recordRaw?: boolean;
  /** region: nur betroffene Ordner lesen; full: bei jedem Stapel das ganze Projekt per stat lesen */
  strategy?: 'region' | 'full';
  /** Stapel verwerfen und neu rechnen, wenn währenddessen neue Ereignisse kamen (max. so oft) */
  maxRetries?: number;
}

export class LiveReconciler {
  root: string;
  store: Artifact[];
  private pool: HashPool;
  private opts: Required<LiveOpts>;
  private sub: { unsubscribe(): Promise<void> } | null = null;
  private pendingPaths = new Set<string>();     // absolute Pfade aus Ereignissen
  private firstEventAt = 0;
  private timer: NodeJS.Timeout | null = null;
  private busy: Promise<void> | null = null;
  private missingPool = new Set<string>();       // Artefakt-IDs
  newPool = new Map<string, DiskEntry>(); // Schlüssel -> Eintrag (nicht zugeordnet)
  private hashCache = new Map<string, string>();
  verdicts = new Map<string, Verdict>();
  added = new Set<string>();
  rawEvents: { t: number; type: string; path: string }[] = [];
  batches: { t: number; events: number; ms: number; dirs: number }[] = [];
  errors: string[] = [];
  debug: any[] = [];
  lastActivity = 0;

  constructor(root: string, store: Artifact[], pool: HashPool, opts: LiveOpts = {}) {
    this.root = fs.realpathSync.native(root); // macOS: /var -> /private/var; Windows: 8.3-Kurznamen
    this.store = store;
    this.pool = pool;
    this.opts = { quietMs: opts.quietMs ?? 150, maxWaitMs: opts.maxWaitMs ?? 1000, settleMs: opts.settleMs ?? 400, recordRaw: opts.recordRaw ?? true, strategy: opts.strategy ?? 'region', maxRetries: opts.maxRetries ?? 5 };
  }

  async start() {
    this.sub = await watcher.subscribe(this.root, (err, events) => {
      const t = performance.now();
      if (err) { this.errors.push(String(err.message ?? err)); this.fullRescanNeeded = true; }
      this.evCount += events.length;
      for (const e of events) {
        if (this.opts.recordRaw) this.rawEvents.push({ t, type: e.type, path: e.path });
        this.pendingPaths.add(e.path);
      }
      this.lastActivity = t;
      if (!this.firstEventAt) this.firstEventAt = t;
      this.schedule();
    }, { ignore: ['.app', '.git'] });
  }

  fullRescanNeeded = false;
  private evCount = 0;
  private retries = 0;
  retriedBatches = 0;

  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    const waited = performance.now() - this.firstEventAt;
    const delay = Math.max(0, Math.min(this.opts.quietMs, this.opts.maxWaitMs - waited));
    this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, delay);
  }

  /** Wartet, bis keine Ereignisse und keine Verarbeitung mehr laufen (für Tests). */
  async idle(quietFor = 400, timeoutMs = 15000, since = performance.now()) {
    const end = performance.now() + timeoutMs;
    while (performance.now() < end) {
      if (!this.timer && !this.busy && !this.pendingPaths.size && performance.now() - Math.max(this.lastActivity, since) > quietFor) return true;
      await new Promise((r) => setTimeout(r, 25));
    }
    return false;
  }

  private async flush() {
    if (this.busy) { await this.busy; if (!this.timer && this.pendingPaths.size) this.schedule(); return; }
    const paths = [...this.pendingPaths];
    this.pendingPaths.clear();
    this.firstEventAt = 0;
    if (!paths.length) return;
    this.busy = this.process(paths).catch((e) => { this.errors.push(String(e?.stack ?? e)); });
    await this.busy;
    this.busy = null;
    this.lastActivity = performance.now();
    if (this.pendingPaths.size && !this.timer) this.schedule();
  }

  private async process(absPaths: string[]) {
    const t0 = performance.now();
    const evAtStart = this.evCount;
    const entries = new Map<string, DiskEntry>();
    const conflicts: { key: string; raws: string[] }[] = [];
    let covered: (k: string) => boolean;
    let nDirs = 0;
    let directDirs: string[] = [], recDirs: string[] = [];
    if (this.opts.strategy === 'full' || this.fullRescanNeeded) {
      this.fullRescanNeeded = false;
      const s = await scanDir(this.root);
      for (const e of s.entries) entries.set(e.path, e);
      conflicts.push(...(s.conflicts ?? []));
      covered = () => true;
      nDirs = -1;
    } else {
      // Bereiche bestimmen: direkte Ordner (nicht rekursiv) und rekursive Präfixe
      const direct = new Set<string>();
      const recursive = new Set<string>();
      const knownDirs = new Set<string>();
      for (const a of this.store) for (const m of a.members) { let d = dirOf(m.path); while (d && !knownDirs.has(d)) { knownDirs.add(d); d = dirOf(d); } }
      for (const k of this.newPool.keys()) { let d = dirOf(k); while (d && !knownDirs.has(d)) { knownDirs.add(d); d = dirOf(d); } }
      for (const abs of absPaths) {
        const key = toKey(this.root, abs);
        if (key.startsWith('..') || key === '' || isIgnoredKey(key)) continue;
        let st: fs.Stats | null = null;
        try { st = await fsp.lstat(abs); } catch { /* weg */ }
        if (st?.isDirectory()) recursive.add(key);
        else {
          direct.add(dirOf(key));
          if (!st && knownDirs.has(key)) recursive.add(key);
        }
      }
      // Unbekannte Unterordner direkt gelesener Ordner mitnehmen (Ereignis kann fehlen oder noch unterwegs sein)
      for (const d of [...direct]) {
        try {
          for (const de of await fsp.readdir(d ? path.join(this.root, d) : this.root, { withFileTypes: true })) {
            if (!de.isDirectory()) continue;
            const k = (d ? d + '/' : '') + de.name.normalize('NFC');
            if (!knownDirs.has(k) && !isIgnoredKey(k)) recursive.add(k);
          }
        } catch { /* weg */ }
      }
      const recList = [...recursive];
      const inRec = (k: string) => recList.some((r) => k === r || k.startsWith(r + '/'));
      directDirs = [...direct].filter((d) => !inRec(d));
      recDirs = recList.filter((r) => !recList.some((o) => o !== r && r.startsWith(o + '/')));
      if (!directDirs.length && !recDirs.length) { this.batches.push({ t: t0, events: absPaths.length, ms: 0, dirs: 0 }); return; }
      for (const d of directDirs) {
        const s = await scanDir(this.root, d, false);
        for (const e of s.entries) entries.set(e.path, e);
        conflicts.push(...(s.conflicts ?? []));
      }
      for (const d of recDirs) {
        const s = await scanDir(this.root, d, true);
        for (const e of s.entries) entries.set(e.path, e);
        conflicts.push(...(s.conflicts ?? []));
      }
      const dd = new Set(directDirs);
      covered = (k: string) => dd.has(dirOf(k)) || recDirs.some((r) => k.startsWith(r + '/'));
      nDirs = directDirs.length + recDirs.length;
    }
    // Pool "neu" dazunehmen (falls noch vorhanden)
    for (const [k, e] of this.newPool) {
      if (entries.has(k) || covered(k)) continue;
      try { const s = await fsp.stat(e.raw, { bigint: true }); entries.set(k, { ...e, size: Number(s.size), mtimeNs: s.mtimeNs.toString(), hash: undefined, unstable: undefined }); }
      catch { this.newPool.delete(k); this.added.delete(k); }
    }
    for (const k of [...this.newPool.keys()]) if (covered(k) && !entries.has(k)) { this.newPool.delete(k); this.added.delete(k); }
    // betroffene bekannte Artefakte + Pool "fehlt"
    const subset = this.store.filter((a) => this.missingPool.has(a.id) || a.members.some((m) => covered(m.path)));
    // hashen, wo nötig (mit Cache)
    const byPath = new Map<string, { size: number; mtimeNs: string; hash: string }>();
    for (const a of subset) for (const m of a.members) byPath.set(m.path, m);
    const need: DiskEntry[] = [];
    for (const e of entries.values()) {
      const m = byPath.get(e.path);
      if (m && sameMeta(m, e)) continue;
      const c = this.hashCache.get(`${e.path}|${e.size}|${e.mtimeNs}`);
      if (c) { e.hash = c; continue; }
      need.push(e);
    }
    await hashEntries(this.pool, need, { settleMs: this.opts.settleMs, timeoutMs: 3000 });
    for (const e of need) if (e.hash) this.hashCache.set(`${e.path}|${e.size}|${e.mtimeNs}`, e.hash);

    const res = reconcile(subset, { entries: [...entries.values()], conflicts });
    // Sperre gegen Teilansichten: kamen während der Verarbeitung neue Ereignisse, Ergebnis verwerfen und neu rechnen
    if (this.evCount !== evAtStart && this.retries < this.opts.maxRetries) {
      this.retries++; this.retriedBatches++;
      for (const p of absPaths) this.pendingPaths.add(p);
      return;
    }
    this.retries = 0;
    if (process.env.LIVE_DEBUG) this.debug.push({ t: t0, paths: absPaths.map((p) => toKey(this.root, p)), directDirs, recDirs, renamed: res.renamed, questions: res.questions.map((q) => q.id), added: res.added, missing: res.missing });
    this.apply(res, entries);
    this.batches.push({ t: t0, events: absPaths.length, ms: performance.now() - t0, dirs: nDirs });
    // instabile Dateien später erneut ansehen
    const unstable = [...entries.values()].filter((e) => e.unstable).map((e) => e.raw);
    if (unstable.length) setTimeout(() => { for (const p of unstable) this.pendingPaths.add(p); this.lastActivity = performance.now(); if (!this.firstEventAt) this.firstEventAt = performance.now(); this.schedule(); }, 300);
  }

  private apply(r: ReconcileResult, entries: Map<string, DiskEntry>) {
    const t = performance.now();
    this.store = applyResult(this.store, r);
    const set = (id: string, v: Omit<Verdict, 't'>) => this.verdicts.set(id, { ...v, t });
    const soft = (id: string) => { const v = this.verdicts.get(id); return !v || v.status === 'missing' || v.status === 'question' || v.status === 'pending'; };
    for (const id of r.unchanged) { this.missingPool.delete(id); if (soft(id)) set(id, { status: 'unchanged' }); }
    for (const id of r.touched) { this.missingPool.delete(id); const v = this.verdicts.get(id); if (!v || v.status === 'unchanged' || v.status === 'missing') set(id, { status: 'touched' }); }
    for (const m of r.modified) {
      this.missingPool.delete(m.id);
      const v = this.verdicts.get(m.id);
      // "umbenannt" bleibt "umbenannt", auch wenn danach noch geändert
      if (v?.status === 'renamed') continue;
      set(m.id, { status: 'modified' });
    }
    for (const x of r.renamed) {
      this.missingPool.delete(x.id);
      set(x.id, { status: 'renamed', path: x.to, via: x.via });
      const a = this.store.find((s) => s.id === x.id)!;
      for (const m of a.members) { this.newPool.delete(m.path); this.added.delete(m.path); }
    }
    for (const q of r.questions) {
      this.missingPool.add(q.id);
      set(q.id, { status: 'question', reason: q.reason, candidates: q.candidates });
    }
    for (const id of r.missing) { this.missingPool.add(id); set(id, { status: 'missing' }); }
    for (const id of r.pending) if (!id.includes('/') && this.store.some((a) => a.id === id)) { const v = this.verdicts.get(id); if (!v) set(id, { status: 'pending' }); }
    for (const k of r.added) { const e = entries.get(k); if (e) { this.newPool.set(k, e); this.added.add(k); } }
    for (const b of r.addedBundles) for (const k of b.members) { const e = entries.get(k); if (e) { this.newPool.set(k, e); this.added.add(k); } }
    // neue Dateien, die verschwunden sind
    for (const k of [...this.added]) if (!entries.has(k) && !this.newPool.has(k)) this.added.delete(k);
    for (const k of [...this.newPool.keys()]) {
      const covered = entries.has(k);
      if (!covered) continue;
      if (!r.added.includes(k) && !r.addedBundles.some((b) => b.members.includes(k))) { this.newPool.delete(k); this.added.delete(k); }
    }
  }

  async stop() {
    if (this.timer) clearTimeout(this.timer);
    await this.sub?.unsubscribe();
    this.sub = null;
  }
}
