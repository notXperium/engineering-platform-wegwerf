// Laufzeit von mergeModel für ein großes Modell: 5.000 Objekte + 15.000 Verknüpfungen.
// Gemessen wird der ganze Weg, den die App geht: drei Stände lesen (Text → Objekte),
// zusammenführen samt Integritätsprüfung, Ergebnis deterministisch schreiben.
import { pathToFileURL } from 'node:url';
import { mergeModel } from './merge3.ts';
import { type Model, type Obj, PROJECT_FILE, dataPath, parseModel, serializeModel } from './model.ts';
import { mulberry32 } from './fixtures.ts';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** ULID-artige, nach n sortierbare id (26 Zeichen). */
export function ulidLike(n: number, salt = 0): string {
  let s = '';
  let v = n * 7919 + salt;
  for (let i = 0; i < 10; i++) {
    s = CROCKFORD[v % 32]! + s;
    v = Math.floor(v / 32);
  }
  let t = '';
  let w = n;
  for (let i = 0; i < 10; i++) {
    t = CROCKFORD[w % 32]! + t;
    w = Math.floor(w / 32);
  }
  return `01JFA7${t}${s}`;
}

export interface BenchInput {
  base: Record<string, string>;
  ours: Record<string, string>;
  theirs: Record<string, string>;
  objects: number;
  links: number;
  changes: { oursChanged: number; theirsChanged: number; overlapping: number; added: number; deleted: number };
}

/** Baut drei Textstände: Basis, unsere und deren Änderungen (je ~2 % geändert, einige neu, einige gelöscht, wenige Überschneidungen). */
export function buildBenchInput(objects = 5000, links = 15000): BenchInput {
  const rnd = mulberry32(20261219);
  const nEl = Math.floor(objects * 0.4);
  const nReq = objects - nEl;
  const elements: Obj[] = [];
  const requirements: Obj[] = [];
  for (let i = 0; i < nEl; i++) {
    elements.push({
      id: ulidLike(i, 1),
      type: 'element',
      key: `EL-${String(i + 1).padStart(3, '0')}`,
      title: `Baugruppe ${i} Gehäuse Träger links`,
      status: i % 3 === 0 ? 'approved' : 'draft',
      props: { mass: i % 50, material: 'AlMg3', layer: `L${i % 7}` },
      description: 'Trägt die Leiterplatte und schirmt gegen Störungen ab. Toleranzen nach ISO 2768-m.',
    });
  }
  for (let i = 0; i < nReq; i++) {
    requirements.push({
      id: ulidLike(100000 + i, 2),
      type: 'requirement',
      key: `REQ-${String(i + 1).padStart(3, '0')}`,
      title: `Das Gerät muss Anforderung ${i} erfüllen`,
      status: i % 4 === 0 ? 'approved' : 'draft',
      props: { priority: i % 2 === 0 ? 'must' : 'should', source: 'Lastenheft', verification: 'Test' },
      description: 'Bei 40 °C Umgebungstemperatur darf die Oberfläche 60 °C nicht überschreiten; Nachweis durch Messung.',
    });
  }
  const linkObjs: Obj[] = [];
  let l = 0;
  // contains: ein Baum über alle Elemente
  for (let i = 1; i < nEl; i++) {
    linkObjs.push({ id: ulidLike(200000 + l++, 3), type: 'contains', source: elements[Math.floor(rnd() * i)]!.id, target: elements[i]!.id });
  }
  const seen = new Set<string>();
  while (linkObjs.length < links) {
    const e = elements[Math.floor(rnd() * nEl)]!.id;
    const r = requirements[Math.floor(rnd() * nReq)]!.id;
    const sig = `${e}|${r}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    linkObjs.push({ id: ulidLike(200000 + l++, 3), type: 'satisfies', source: e, target: r, props: { coverage: 'full' } });
  }
  const baseModel: Model = {
    project: { formatVersion: 1, name: 'Großes Projekt', counters: { EL: nEl, REQ: nReq } },
    files: { elements, requirements, links: linkObjs },
  };

  const clone = (m: Model): Model => structuredClone(m);
  const ours = clone(baseModel);
  const theirs = clone(baseModel);
  const nChange = Math.floor(objects * 0.02);
  let overlapping = 0;
  for (let i = 0; i < nChange; i++) {
    const o = ours.files.requirements![Math.floor(rnd() * nReq)]!;
    o.title = `${String(o.title)} (überarbeitet A${i})`;
    const t = theirs.files.requirements![Math.floor(rnd() * nReq)]!;
    (t.props as Record<string, unknown>).priority = 'could';
    const e = theirs.files.elements![Math.floor(rnd() * nEl)]!;
    e.description = `${String(e.description)} Ergänzt B${i}.`;
  }
  // einige echte Überschneidungen (dasselbe Feld)
  for (let i = 0; i < 5; i++) {
    ours.files.requirements![i * 11]!.status = 'rejected';
    theirs.files.requirements![i * 11]!.status = 'review';
    overlapping++;
  }
  // neu angelegt: je 50, mit doppelten Kürzeln (beide zählen offline weiter)
  const added = 50;
  for (let i = 0; i < added; i++) {
    const key = `REQ-${String(nReq + 1 + i).padStart(3, '0')}`;
    const a: Obj = { id: ulidLike(300000 + i, 4), type: 'requirement', key, title: `Neu A ${i}`, status: 'draft', props: {}, description: '' };
    const b: Obj = { id: ulidLike(400000 + i, 5), type: 'requirement', key, title: `Neu B ${i}`, status: 'draft', props: {}, description: '' };
    ours.files.requirements!.push(a);
    theirs.files.requirements!.push(b);
    ours.files.links!.push({ id: ulidLike(500000 + i, 6), type: 'satisfies', source: elements[i]!.id, target: a.id });
    theirs.files.links!.push({ id: ulidLike(600000 + i, 7), type: 'satisfies', source: elements[i]!.id, target: b.id });
  }
  (ours.project.counters as Record<string, number>).REQ = nReq + added;
  (theirs.project.counters as Record<string, number>).REQ = nReq + added;
  // gelöscht: wir löschen 20 Anforderungen samt ihrer Verknüpfungen; die andere Seite kennt die Verknüpfungen noch
  const deleted = 20;
  const gone = new Set(ours.files.requirements!.slice(1000, 1000 + deleted).map((o) => o.id));
  ours.files.requirements = ours.files.requirements!.filter((o) => !gone.has(o.id));
  ours.files.links = ours.files.links!.filter((x) => !gone.has(x.target as string));
  let d = 0;
  for (const target of gone) theirs.files.links!.push({ id: ulidLike(700000 + d, 8), type: 'satisfies', source: elements[3000 % nEl + d++]!.id, target });

  return {
    base: serializeModel(baseModel),
    ours: serializeModel(ours),
    theirs: serializeModel(theirs),
    objects,
    links,
    changes: { oursChanged: nChange, theirsChanged: nChange * 2, overlapping, added: added * 2, deleted },
  };
}

function quantile(sorted: number[], q: number): number {
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[i]!;
}

export interface BenchResult {
  objects: number;
  links: number;
  inputBytes: number;
  iterations: number;
  /** ganzer Weg: lesen + zusammenführen + prüfen + schreiben */
  totalMs: { min: number; median: number; p95: number; max: number };
  parseMs: number;
  mergeMs: number;
  serializeMs: number;
  conflicts: number;
  notices: Record<string, number>;
  outputObjects: number;
  targetMs: number;
  withinTarget: boolean;
}

export function benchMerge3(iterations = 30, objects = 5000, links = 15000): BenchResult {
  const input = buildBenchInput(objects, links);
  const inputBytes = [input.base, input.ours, input.theirs].reduce(
    (sum, texts) => sum + Object.values(texts).reduce((s, t) => s + Buffer.byteLength(t), 0),
    0,
  );
  const totals: number[] = [];
  const parse: number[] = [];
  const merge: number[] = [];
  const ser: number[] = [];
  let conflicts = 0;
  let outputObjects = 0;
  const notices: Record<string, number> = {};
  // 5 Läufe zum Warmwerden, dann messen
  for (let i = -5; i < iterations; i++) {
    const t0 = performance.now();
    const b = parseModel(input.base);
    const o = parseModel(input.ours);
    const t = parseModel(input.theirs);
    const t1 = performance.now();
    const r = mergeModel(b, o, t);
    const t2 = performance.now();
    const out = serializeModel(r.model);
    const t3 = performance.now();
    if (i < 0) continue;
    totals.push(t3 - t0);
    parse.push(t1 - t0);
    merge.push(t2 - t1);
    ser.push(t3 - t2);
    if (i === 0) {
      conflicts = r.conflicts.length;
      for (const n of r.notices) notices[n.kind] = (notices[n.kind] ?? 0) + 1;
      outputObjects = Object.values(r.model.files).reduce((s, list) => s + list.length, 0);
      if (!out[PROJECT_FILE] || !out[dataPath('links')]) throw new Error('Ausgabe unvollständig');
    }
  }
  const sorted = (xs: number[]): number[] => [...xs].sort((x, y) => x - y);
  const round = (x: number): number => Math.round(x * 10) / 10;
  const s = sorted(totals);
  const targetMs = 200;
  return {
    objects,
    links,
    inputBytes,
    iterations,
    totalMs: { min: round(s[0]!), median: round(quantile(s, 0.5)), p95: round(quantile(s, 0.95)), max: round(s[s.length - 1]!) },
    parseMs: round(quantile(sorted(parse), 0.5)),
    mergeMs: round(quantile(sorted(merge), 0.5)),
    serializeMs: round(quantile(sorted(ser), 0.5)),
    conflicts,
    notices,
    outputObjects,
    targetMs,
    withinTarget: quantile(s, 0.95) < targetMs,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(benchMerge3(), null, 2));
}
