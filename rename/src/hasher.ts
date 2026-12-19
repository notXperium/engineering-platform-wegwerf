import { Worker } from 'node:worker_threads';
import os from 'node:os';
import fs from 'node:fs/promises';

export type Algo = 'sha256' | 'blake3' | 'blake3-wasm' | 'xxh128-wasm' | 'xxh3-wasm';

interface Task { id: number; file: string; algo: Algo; resolve: (r: { hash: string; bytes: number }) => void; reject: (e: Error) => void }

/** Kleiner Pool von Worker-Threads, die Dateien gestreamt hashen. */
export class HashPool {
  private workers: { w: Worker; busy: Task | null }[] = [];
  private queue: Task[] = [];
  private nextId = 1;
  readonly size: number;
  readonly algo: Algo;

  constructor(size = Math.max(1, Math.min(4, os.availableParallelism())), algo: Algo = 'sha256') {
    this.size = size;
    this.algo = algo;
    for (let i = 0; i < size; i++) {
      const w = new Worker(new URL('./hash-worker.ts', import.meta.url));
      const slot = { w, busy: null as Task | null };
      w.on('message', (m: { id: number; hash?: string; bytes?: number; error?: string }) => {
        const t = slot.busy!;
        slot.busy = null;
        if (m.error) t.reject(new Error(m.error));
        else t.resolve({ hash: m.hash!, bytes: m.bytes! });
        this.pump();
      });
      this.workers.push(slot);
    }
  }

  hash(file: string, algo: Algo = this.algo): Promise<{ hash: string; bytes: number }> {
    return new Promise((resolve, reject) => {
      this.queue.push({ id: this.nextId++, file, algo, resolve, reject });
      this.pump();
    });
  }

  private pump() {
    for (const s of this.workers) {
      if (s.busy || !this.queue.length) continue;
      const t = this.queue.shift()!;
      s.busy = t;
      s.w.postMessage({ id: t.id, file: t.file, algo: t.algo });
    }
  }

  async close() {
    await Promise.all(this.workers.map((s) => s.w.terminate()));
  }
}

export interface StatLite { size: number; mtimeNs: string; ino: string; mtimeMs: number }

export async function statLite(p: string): Promise<StatLite> {
  const s = await fs.stat(p, { bigint: true });
  return { size: Number(s.size), mtimeNs: s.mtimeNs.toString(), ino: s.ino.toString(), mtimeMs: Number(s.mtimeNs / 1000000n) };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface StableOpts {
  /** so lange muss die Änderungszeit zurückliegen, bevor gehasht wird */
  settleMs?: number;
  /** danach aufgeben -> "pending" */
  timeoutMs?: number;
}

/**
 * Hasht erst, wenn Größe und Änderungszeit stabil sind: Änderungszeit liegt >= settleMs zurück,
 * und vor/nach dem Hashen sind Größe+Zeit gleich. Sonst warten und erneut versuchen.
 */
export async function hashStable(pool: HashPool, raw: string, opts: StableOpts = {}):
  Promise<{ hash: string; st: StatLite; waits: number } | { unstable: true; st?: StatLite; waits: number; error?: string }> {
  const settleMs = opts.settleMs ?? 500;
  const deadline = Date.now() + (opts.timeoutMs ?? 15000);
  let waits = 0;
  let lastErr: string | undefined;
  while (Date.now() < deadline) {
    let st: StatLite;
    try { st = await statLite(raw); } catch (e: any) { return { unstable: true, waits, error: e.code }; }
    const age = Date.now() - st.mtimeMs;
    if (age < settleMs && age > -5000) { waits++; await sleep(Math.min(settleMs - age + 20, settleMs)); continue; }
    try {
      const { hash, bytes } = await pool.hash(raw);
      const st2 = await statLite(raw);
      if (st2.size === st.size && st2.mtimeNs === st.mtimeNs && bytes === st.size) return { hash, st, waits };
    } catch (e: any) { lastErr = e.message; }
    waits++;
    await sleep(settleMs / 2);
  }
  return { unstable: true, waits, error: lastErr };
}
