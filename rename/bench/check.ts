// Bewertung: Ergebnis (Start-Abgleich oder Live) gegen erwartete Wahrheit.
import type { Artifact, Candidate, ReconcileResult } from '../src/types.ts';
import type { Verdict } from '../src/live.ts';

export type Expect =
  | { of: string; is: 'unchanged' | 'modified' | 'missing' }
  | { of: string; is: 'renamed'; to: string }
  | { of: string; is: 'question'; cand?: string; reason?: string }
  | { of: string; is: 'missing-or-question'; cand?: string }
  | { added: string }
  | { notAdded: string };

export type Outcome = 'auto-richtig' | 'rueckfrage-richtig' | 'neu/fehlt/geaendert-richtig' | 'FALSCH' | 'fehler';

export interface CheckLine { exp: string; outcome: Outcome; got: string; top1?: boolean }

export interface View { verdicts: Map<string, Verdict>; added: Set<string> }

export function viewFromResult(r: ReconcileResult): View {
  const v = new Map<string, Verdict>();
  const t = 0;
  for (const id of r.unchanged) v.set(id, { status: 'unchanged', t });
  for (const id of r.touched) v.set(id, { status: 'touched', t });
  for (const m of r.modified) v.set(m.id, { status: 'modified', t });
  for (const x of r.renamed) v.set(x.id, { status: 'renamed', path: x.to, via: x.via, t });
  for (const q of r.questions) v.set(q.id, { status: 'question', reason: q.reason, candidates: q.candidates, t });
  for (const id of r.missing) v.set(id, { status: 'missing', t });
  for (const id of r.pending) if (!v.has(id)) v.set(id, { status: 'pending', t });
  const added = new Set(r.added);
  for (const b of r.addedBundles) for (const k of b.members) added.add(k);
  return { verdicts: v, added };
}

/** Artefakt-ID über einen Pfad des Erstindex finden (Datei-Pfad, oder "dir/stem" eines Bündels). */
export function idOf(store: Artifact[], label: string): string {
  for (const a of store) {
    if (a.kind === 'file' && a.members[0].path === label) return a.id;
    if (a.kind === 'bundle' && (a.dir ? `${a.dir}/${a.stem}` : a.stem) === label) return a.id;
  }
  throw new Error('kein Artefakt für ' + label);
}

const fmt = (v?: Verdict) => !v ? 'unchanged' : v.status + (v.path ? `→${v.path}` : '') + (v.reason ? `(${v.reason})` : '') +
  (v.candidates ? '[' + v.candidates.map((c: Candidate) => c.path).join(',') + ']' : '');

export function evaluate(store: Artifact[], view: View, exps: Expect[]): { lines: CheckLine[]; falseAuto: number; ok: boolean } {
  const lines: CheckLine[] = [];
  const expectedRename = new Map<string, string>();
  for (const e of exps) {
    if ('added' in e) {
      const ok = view.added.has(e.added);
      lines.push({ exp: `neu ${e.added}`, outcome: ok ? 'neu/fehlt/geaendert-richtig' : 'fehler', got: ok ? 'neu' : 'nicht als neu gemeldet' });
      continue;
    }
    if ('notAdded' in e) {
      const ok = !view.added.has(e.notAdded);
      lines.push({ exp: `nicht neu ${e.notAdded}`, outcome: ok ? 'neu/fehlt/geaendert-richtig' : 'fehler', got: ok ? 'ignoriert' : 'als neu gemeldet' });
      continue;
    }
    const id = idOf(store, e.of);
    const v = view.verdicts.get(id);
    const st = v?.status ?? 'unchanged';
    const got = fmt(v);
    let outcome: Outcome = 'fehler';
    let top1: boolean | undefined;
    if (e.is === 'renamed') {
      expectedRename.set(id, e.to);
      if (st === 'renamed') outcome = v!.path === e.to ? 'auto-richtig' : 'FALSCH';
    } else if (st === 'renamed') {
      outcome = 'FALSCH';
    } else if (e.is === 'unchanged') {
      if (st === 'unchanged' || st === 'touched') outcome = 'neu/fehlt/geaendert-richtig';
    } else if (e.is === 'modified') {
      if (st === 'modified') outcome = 'neu/fehlt/geaendert-richtig';
    } else if (e.is === 'missing') {
      if (st === 'missing') outcome = 'neu/fehlt/geaendert-richtig';
    } else if (e.is === 'question' || e.is === 'missing-or-question') {
      if (st === 'question') {
        const c = v!.candidates ?? [];
        const has = !e.cand || c.some((x) => x.path === e.cand);
        const reasonOk = !(e.is === 'question' && e.reason) || v!.reason === e.reason;
        if (has && reasonOk) outcome = 'rueckfrage-richtig';
        if (e.cand) top1 = c[0]?.path === e.cand;
      } else if (e.is === 'missing-or-question' && st === 'missing') outcome = 'neu/fehlt/geaendert-richtig';
    }
    lines.push({ exp: `${e.of}: ${e.is}${'to' in e ? '→' + e.to : ''}${'cand' in e && e.cand ? ' mit ' + e.cand : ''}`, outcome, got, ...(top1 !== undefined ? { top1 } : {}) });
  }
  // jede automatische Zuordnung, die nicht erwartet war, ist falsch
  for (const [id, v] of view.verdicts) {
    if (v.status !== 'renamed') continue;
    if (expectedRename.get(id) === v.path) continue;
    if (lines.some((l) => l.outcome === 'FALSCH' && l.got === fmt(v))) continue;
    lines.push({ exp: `(keine Zuordnung für ${id} erwartet)`, outcome: 'FALSCH', got: fmt(v) });
  }
  const falseAuto = lines.filter((l) => l.outcome === 'FALSCH').length;
  return { lines, falseAuto, ok: lines.every((l) => l.outcome !== 'FALSCH' && l.outcome !== 'fehler') };
}
