// Eigenschaftstests (fast-check) für merge3 und mergeModel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { type Conflict, type Resolutions, type Side, merge3, mergeModel } from '../src/merge3.ts';
import { type Json, type Model, type Obj, parseJsonl, parseJsonlLines, parseModel, parseModels, serializeJsonl, serializeModel } from '../src/model.ts';

const RUNS = Number(process.env.SPIKE_FC_RUNS ?? 300);
const opts = { numRuns: RUNS };

// ---------------------------------------------------------------------------------------------
// Erzeuger

const idArb = fc.integer({ min: 0, max: 14 }).map((n) => `01JFA7M3K2Q8ZV5T9XH4B6N${String(n).padStart(3, '0')}`);
const scalarArb: fc.Arbitrary<Json> = fc.oneof(
  fc.string({ maxLength: 5 }),
  fc.integer({ min: -3, max: 3 }),
  fc.boolean(),
  fc.constant(null),
  fc.array(fc.integer({ min: 0, max: 2 }), { maxLength: 2 }),
);
const propsArb = fc.dictionary(fc.constantFrom('priority', 'risk', 'owner', 'cost'), scalarArb, { maxKeys: 4, noNullPrototype: true });
const bodyArb = fc.record(
  {
    type: fc.constantFrom('requirement', 'element'),
    title: fc.string({ maxLength: 6 }),
    status: fc.constantFrom('draft', 'approved', 'rejected'),
    props: fc.oneof(propsArb, scalarArb),
    description: fc.string({ maxLength: 4 }),
    extra: scalarArb,
  },
  { requiredKeys: [] },
);
/** Beliebige Datei: bis zu 12 Objekte aus einem kleinen id-Vorrat, damit sich die drei Stände stark überschneiden. */
const fileArb: fc.Arbitrary<Obj[]> = fc
  .uniqueArray(fc.tuple(idArb, bodyArb), { selector: (t) => t[0], maxLength: 12 })
  .map((list) => list.map(([id, body]) => ({ id, ...body }) as Obj));

const text = (objs: readonly Obj[]): string => serializeJsonl(objs);

function swap(c: Conflict): Record<string, unknown> {
  const { ours, theirs, deletedBy, ...rest } = c;
  const out: Record<string, unknown> = { ...rest };
  if (theirs !== undefined) out.ours = theirs;
  if (ours !== undefined) out.theirs = ours;
  if (deletedBy) out.deletedBy = deletedBy === 'ours' ? 'theirs' : 'ours';
  if (c.kind === 'delete-vs-modify') out.message = deletedBy === 'ours' ? 'dort gelöscht, hier geändert' : 'hier gelöscht, dort geändert';
  return out;
}
const plain = (c: Conflict): Record<string, unknown> => ({ ...c });
const other = (s: Side): Side => (s === 'ours' ? 'theirs' : 'ours');
const choicesArb = fc.array(fc.constantFrom<Side>('ours', 'theirs'), { minLength: 16, maxLength: 16 });

// ---------------------------------------------------------------------------------------------
// merge3 je Datei

test('merge3(b, a, b) = a   (nur wir haben geändert)', async () => {
  await fc.assert(
    fc.property(fileArb, fileArb, (b, a) => {
      const r = merge3(b, a, b);
      assert.deepEqual(r.conflicts, []);
      assert.equal(text(r.objects), text(a));
    }),
    opts,
  );
});

test('merge3(b, b, t) = t   (nur die andere Seite hat geändert)', async () => {
  await fc.assert(
    fc.property(fileArb, fileArb, (b, t) => {
      const r = merge3(b, b, t);
      assert.deepEqual(r.conflicts, []);
      assert.equal(text(r.objects), text(t));
    }),
    opts,
  );
});

test('merge3(b, a, a) = a   (beide haben dasselbe getan)', async () => {
  await fc.assert(
    fc.property(fileArb, fileArb, (b, a) => {
      const r = merge3(b, a, a);
      assert.deepEqual(r.conflicts, []);
      assert.equal(text(r.objects), text(a));
    }),
    opts,
  );
});

test('Symmetrie: merge3(b, a, t) und merge3(b, t, a) melden dieselben Konflikte mit vertauschten Rollen; ohne Konflikte ist das Ergebnis gleich', async () => {
  await fc.assert(
    fc.property(fileArb, fileArb, fileArb, (b, a, t) => {
      const r1 = merge3(b, a, t, 'f');
      const r2 = merge3(b, t, a, 'f');
      assert.deepEqual(r1.conflicts.map(plain), r2.conflicts.map(swap));
      if (r1.conflicts.length === 0) assert.equal(text(r1.objects), text(r2.objects));
    }),
    opts,
  );
});

test('Symmetrie mit Entscheidungen: merge3(b, a, t, R) = merge3(b, t, a, R vertauscht), und es bleibt kein Konflikt offen', async () => {
  await fc.assert(
    fc.property(fileArb, fileArb, fileArb, choicesArb, (b, a, t, choices) => {
      const open = merge3(b, a, t, 'f').conflicts;
      const res: Record<string, Side> = {};
      const swapped: Record<string, Side> = {};
      let n = 0;
      for (const c of open) {
        const s = choices[n++ % choices.length]!;
        res[c.key] = s;
        swapped[c.key] = other(s);
      }
      const r1 = merge3(b, a, t, 'f', res);
      const r2 = merge3(b, t, a, 'f', swapped);
      assert.deepEqual(r1.conflicts, []);
      assert.deepEqual(r2.conflicts, []);
      assert.equal(text(r1.objects), text(r2.objects));
    }),
    opts,
  );
});

test('Ergebnis hängt nicht von der Zeilenreihenfolge der Eingaben ab und ist nach id sortiert', async () => {
  const shuffled = (objs: Obj[]): fc.Arbitrary<Obj[]> => fc.shuffledSubarray(objs, { minLength: objs.length });
  await fc.assert(
    fc.property(
      fc.tuple(fileArb, fileArb, fileArb).chain(([b, a, t]) => fc.tuple(fc.constant([b, a, t] as const), shuffled(b), shuffled(a), shuffled(t))),
      ([[b, a, t], b2, a2, t2]) => {
        const r1 = merge3(b, a, t, 'f');
        // zusätzlich über den Text gehen: schreiben, Zeilen umdrehen, lesen
        const viaText = (objs: Obj[]): Obj[] => parseJsonl(objs.map((o) => JSON.stringify(o)).reverse().join('\r\n'));
        const r2 = merge3(viaText(b2), viaText(a2), viaText(t2), 'f');
        assert.equal(text(r1.objects), text(r2.objects));
        assert.deepEqual(r1.conflicts, r2.conflicts);
        const ids = r1.objects.map((o) => o.id);
        assert.deepEqual(ids, [...ids].sort());
        assert.equal(new Set(ids).size, ids.length);
      },
    ),
    opts,
  );
});

test('Schreiben ist stabil: lesen(schreiben(x)) neu geschrieben ergibt denselben Text', async () => {
  await fc.assert(
    fc.property(fileArb, (a) => {
      const t1 = text(a);
      assert.equal(text(parseJsonl(t1)), t1);
      assert.ok(t1 === '' || (t1.endsWith('\n') && !t1.endsWith('\n\n') && !t1.includes('\r')));
    }),
    opts,
  );
});

// --- nicht überlappende Änderungen gehen nie verloren
//
// Aus einer Basis werden Änderungen erzeugt und jede Änderung genau einer Seite zugeteilt.
// Eine Stelle (Objekt × Feld bzw. Objekt × props-Schlüssel) gehört höchstens einer Seite.

type Edit =
  | { kind: 'set'; id: string; field: 'title' | 'status' | 'description'; value: string }
  | { kind: 'prop'; id: string; prop: string; value: Json | undefined }
  | { kind: 'delete'; id: string }
  | { kind: 'add'; obj: Obj };

const baseObjArb = fc.record({
  type: fc.constant('requirement'),
  title: fc.string({ maxLength: 6 }),
  status: fc.constantFrom('draft', 'approved'),
  props: fc.dictionary(fc.constantFrom('priority', 'risk', 'owner'), fc.string({ maxLength: 3 }), { maxKeys: 3, noNullPrototype: true }),
  description: fc.string({ maxLength: 4 }),
});

const disjointEditsArb = fc
  .uniqueArray(fc.integer({ min: 0, max: 30 }), { minLength: 1, maxLength: 14 })
  .chain((nums) => {
    const ids = nums.map((n) => `B${String(n).padStart(3, '0')}`);
    const base = fc.tuple(...ids.map((id) => baseObjArb.map((body) => ({ id, ...body }) as Obj)));
    // je Objekt: entweder ganz in Ruhe lassen, löschen (eine Seite) oder Feld-Änderungen je Stelle verteilen
    const perObject = fc.tuple(
      ...ids.map((id) =>
        fc.oneof(
          { weight: 1, arbitrary: fc.constant<Array<[Side, Edit]>>([]) },
          { weight: 1, arbitrary: fc.constantFrom<Side>('ours', 'theirs').map((s): Array<[Side, Edit]> => [[s, { kind: 'delete', id }]]) },
          {
            weight: 4,
            arbitrary: fc
              .uniqueArray(
                fc.tuple(
                  fc.constantFrom('title', 'status', 'description', 'p:priority', 'p:risk', 'p:owner', 'p:cost'),
                  fc.constantFrom<Side>('ours', 'theirs'),
                  fc.string({ minLength: 1, maxLength: 4 }),
                  fc.boolean(),
                ),
                { selector: (t) => t[0], maxLength: 7 },
              )
              .map((slots) =>
                slots.map(([slot, side, value, remove]): [Side, Edit] =>
                  slot.startsWith('p:')
                    ? [side, { kind: 'prop', id, prop: slot.slice(2), value: remove ? undefined : `neu-${value}` }]
                    : [side, { kind: 'set', id, field: slot as 'title', value: `neu-${value}` }],
                ),
              ),
          },
        ),
      ),
    );
    const adds = fc.uniqueArray(fc.tuple(fc.integer({ min: 0, max: 20 }), fc.constantFrom<Side>('ours', 'theirs'), baseObjArb), {
      selector: (t) => t[0],
      maxLength: 5,
    });
    return fc.tuple(base, perObject, adds).map(([b, per, added]) => {
      const edits: Array<[Side, Edit]> = per.flat();
      for (const [n, side, body] of added) edits.push([side, { kind: 'add', obj: { id: `N${String(n).padStart(3, '0')}`, ...body } as Obj }]);
      return { base: b as Obj[], edits };
    });
  });

function apply(base: readonly Obj[], edits: readonly Edit[]): Obj[] {
  const map = new Map(base.map((o) => [o.id, structuredClone(o) as Obj]));
  for (const e of edits) {
    if (e.kind === 'delete') map.delete(e.id);
    else if (e.kind === 'add') map.set(e.obj.id, structuredClone(e.obj));
    else if (e.kind === 'set') map.get(e.id)![e.field] = e.value;
    else {
      const props = map.get(e.id)!.props as Record<string, Json>;
      if (e.value === undefined) delete props[e.prop];
      else props[e.prop] = e.value;
    }
  }
  return [...map.values()];
}

test('nicht überlappende Änderungen gehen nie verloren und erzeugen keinen Konflikt', async () => {
  await fc.assert(
    fc.property(disjointEditsArb, ({ base, edits }) => {
      const ours = apply(base, edits.filter(([s]) => s === 'ours').map(([, e]) => e));
      const theirs = apply(base, edits.filter(([s]) => s === 'theirs').map(([, e]) => e));
      const r = merge3(base, ours, theirs);
      assert.deepEqual(r.conflicts, []);
      const merged = new Map(r.objects.map((o) => [o.id, o]));
      for (const [, e] of edits) {
        if (e.kind === 'delete') assert.equal(merged.has(e.id), false, `gelöschtes Objekt ${e.id} ist wieder da`);
        else if (e.kind === 'add') assert.deepEqual(merged.get(e.obj.id), e.obj);
        else if (e.kind === 'set') assert.equal(merged.get(e.id)![e.field], e.value);
        else assert.deepEqual((merged.get(e.id)!.props as Record<string, Json>)[e.prop], e.value);
      }
      // und es ist genau die Summe beider Seiten: alles zusammen auf die Basis angewandt
      assert.equal(text(r.objects), text(apply(base, edits.map(([, e]) => e))));
    }),
    opts,
  );
});

// ---------------------------------------------------------------------------------------------
// mergeModel: ganzes Modell mit Integritätsprüfung

const eid = (n: number): string => `E${String(n).padStart(3, '0')}`;
const rid = (n: number): string => `R${String(n).padStart(3, '0')}`;

/** Gültiges Modell: eindeutige Kürzel, contains ist ein Wald, keine Verknüpfung ins Leere, keine doppelte Verknüpfung. */
const validModelArb: fc.Arbitrary<Model> = fc
  .record({
    elements: fc.uniqueArray(fc.integer({ min: 0, max: 9 }), { maxLength: 8 }),
    requirements: fc.uniqueArray(fc.integer({ min: 0, max: 9 }), { maxLength: 8 }),
    parentSeeds: fc.array(fc.option(fc.nat(), { nil: undefined }), { minLength: 10, maxLength: 10 }),
    satisfies: fc.uniqueArray(fc.tuple(fc.nat({ max: 9 }), fc.nat({ max: 9 })), { selector: (t) => `${t[0]}-${t[1]}`, maxLength: 6 }),
    keyShift: fc.nat({ max: 3 }),
    titles: fc.array(fc.string({ maxLength: 3 }), { minLength: 20, maxLength: 20 }),
    linkSalt: fc.constantFrom('a', 'b', 'c'),
  })
  .map(({ elements, requirements, parentSeeds, satisfies, keyShift, titles, linkSalt }) => {
    const es = [...elements].sort((x, y) => x - y);
    const elementObjs = es.map((n, i) => ({ id: eid(n), type: 'element', key: `EL-${String(i + 1 + keyShift).padStart(3, '0')}`, title: titles[n]!, props: {} }) as Obj);
    const requirementObjs = requirements.map((n, i) => ({ id: rid(n), type: 'requirement', key: `REQ-${String(i + 1 + keyShift).padStart(3, '0')}`, title: titles[10 + n]!, status: 'draft' }) as Obj);
    const links: Obj[] = [];
    es.forEach((n, i) => {
      const seed = parentSeeds[n];
      if (i === 0 || seed === undefined) return;
      const parent = es[seed % i]!; // Eltern haben immer den kleineren Index → kein Zyklus
      links.push({ id: `LC-${linkSalt}-${eid(parent)}-${eid(n)}`, type: 'contains', source: eid(parent), target: eid(n) });
    });
    for (const [e, r] of satisfies) {
      if (es.includes(e) && requirements.includes(r)) links.push({ id: `LS-${linkSalt}-${eid(e)}-${rid(r)}`, type: 'satisfies', source: eid(e), target: rid(r) });
    }
    return {
      project: { formatVersion: 1, name: 'P', counters: { EL: es.length + keyShift, REQ: requirements.length + keyShift } },
      files: { elements: elementObjs, requirements: requirementObjs, links },
    };
  });

const modelText = (m: Model): string => JSON.stringify(serializeModel(m));

function assertModelInvariants(m: Model, conflicts: readonly Conflict[]): void {
  const ids = new Set<string>();
  const keys: string[] = [];
  for (const [name, list] of Object.entries(m.files)) {
    if (name === 'links') continue;
    for (const o of list) {
      ids.add(o.id);
      if (typeof o.key === 'string') keys.push(o.key);
    }
  }
  assert.equal(new Set(keys).size, keys.length, 'Kürzel sind eindeutig');
  const links = m.files.links ?? [];
  const sigs = new Set<string>();
  const parents = new Map<string, number>();
  for (const l of links) {
    assert.ok(ids.has(l.source as string) && ids.has(l.target as string), 'keine Verknüpfung ins Leere');
    const sig = `${l.type}|${l.source}|${l.target}`;
    assert.ok(!sigs.has(sig), 'keine doppelte Verknüpfung');
    sigs.add(sig);
    if (l.type === 'contains') parents.set(l.target as string, (parents.get(l.target as string) ?? 0) + 1);
  }
  const counters = (m.project.counters ?? {}) as Record<string, number>;
  for (const k of keys) {
    const mm = /^(.*)-(\d+)$/.exec(k)!;
    // Zähler darf nie hinter einem neu vergebenen Kürzel zurückbleiben – geprüft für alle Kürzel der Eingaben in den Tests
    assert.ok(typeof counters[mm[1]!] === 'number');
  }
  const structural = conflicts.filter((c) => c.kind === 'two-parents' || c.kind === 'cycle');
  if (structural.length === 0) {
    for (const [, n] of parents) assert.equal(n, 1, 'höchstens ein Elternteil');
    // kein Zyklus: von jedem Knoten aus endet der Weg nach oben
    const parentOf = new Map(links.filter((l) => l.type === 'contains').map((l) => [l.target as string, l.source as string]));
    for (const start of parentOf.keys()) {
      let cur: string | undefined = start;
      let steps = 0;
      while (cur !== undefined) {
        cur = parentOf.get(cur);
        assert.ok(++steps <= parentOf.size + 1, 'kein Zyklus');
      }
    }
  }
}

test('mergeModel(b, a, b) = a und mergeModel(b, b, t) = t für gültige Modelle (einzige Ausnahme: Zähler laufen nie rückwärts)', async () => {
  // Zähler sind bewusst das Maximum beider Seiten. Hat a einen Zähler gegenüber b gesenkt, bleibt der höhere stehen.
  const withMaxCounters = (a: Model, b: Model): Model => {
    const ca = a.project.counters as Record<string, number>;
    const cb = b.project.counters as Record<string, number>;
    const counters: Record<string, number> = {};
    for (const k of new Set([...Object.keys(ca), ...Object.keys(cb)])) counters[k] = Math.max(ca[k] ?? 0, cb[k] ?? 0);
    return { project: { ...a.project, counters }, files: a.files };
  };
  await fc.assert(
    fc.property(validModelArb, validModelArb, (b, a) => {
      const expected = modelText(withMaxCounters(a, b));
      const r1 = mergeModel(b, a, b);
      assert.deepEqual(r1.conflicts, []);
      assert.deepEqual(r1.notices, []);
      assert.equal(modelText(r1.model), expected);
      const r2 = mergeModel(b, b, a);
      assert.deepEqual(r2.conflicts, []);
      assert.equal(modelText(r2.model), expected);
      const r3 = mergeModel(b, a, a);
      assert.deepEqual(r3.conflicts, []);
      assert.equal(modelText(r3.model), modelText(a));
    }),
    opts,
  );
});

test('mergeModel: nach dem Zusammenführen gelten die Integritätsregeln (keine Verknüpfung ins Leere, Kürzel eindeutig, ohne Konflikt ein Wald)', async () => {
  await fc.assert(
    fc.property(validModelArb, validModelArb, validModelArb, (b, a, t) => {
      const r = mergeModel(b, a, t);
      assertModelInvariants(r.model, r.conflicts);
      // Zähler: mindestens das Maximum beider Seiten
      const c = r.model.project.counters as Record<string, number>;
      for (const side of [a, t]) for (const [k, v] of Object.entries(side.project.counters as Record<string, number>)) assert.ok(c[k]! >= v);
      // das Ergebnis lässt sich schreiben, lesen und erneut prüfen, ohne sich zu ändern
      const reparsed = parseModel(serializeModel(r.model));
      assert.equal(modelText(reparsed), modelText(r.model));
    }),
    opts,
  );
});

test('mergeModel ist symmetrisch: gleiche Meldungen, Konflikte mit vertauschten Rollen, gleiches Ergebnis bei vertauschten Entscheidungen', async () => {
  await fc.assert(
    fc.property(validModelArb, validModelArb, validModelArb, choicesArb, (b, a, t, choices) => {
      const r1 = mergeModel(b, a, t);
      const r2 = mergeModel(b, t, a);
      assert.deepEqual(r1.conflicts.map((c) => c.key).sort(), r2.conflicts.map((c) => c.key).sort());
      // Solange Konflikte offen sind, steht vorläufig „unser“ Wert im Ergebnis; Meldungen der Integritätsprüfung
      // (z. B. neu vergebene Kürzel) können deshalb erst ohne offene Konflikte verglichen werden.
      if (r1.conflicts.length === 0) {
        assert.equal(modelText(r1.model), modelText(r2.model));
        assert.deepEqual(r1.notices, r2.notices);
      }
      const res: Record<string, Side> = {};
      const swapped: Record<string, Side> = {};
      let n = 0;
      for (const c of r1.conflicts) {
        const s = choices[n++ % choices.length]!;
        res[c.key] = s;
        swapped[c.key] = other(s);
      }
      const x1 = mergeModel(b, a, t, res as Resolutions);
      const x2 = mergeModel(b, t, a, swapped as Resolutions);
      assert.equal(modelText(x1.model), modelText(x2.model));
      assert.deepEqual(x1.notices, x2.notices);
      assert.deepEqual(x1.conflicts.map((c) => c.key).sort(), x2.conflicts.map((c) => c.key).sort());
      // entschiedene Feld- und Lösch-Konflikte tauchen nicht wieder auf
      const still = new Set(x1.conflicts.map((c) => c.key));
      for (const c of r1.conflicts) if (c.kind === 'field' || c.kind === 'delete-vs-modify' || c.kind === 'two-parents') assert.ok(!still.has(c.key));
    }),
    opts,
  );
});

test('mergeModel hängt nicht von der Zeilenreihenfolge ab', async () => {
  await fc.assert(
    fc.property(validModelArb, validModelArb, validModelArb, (b, a, t) => {
      const reversed = (m: Model): Model => ({ project: m.project, files: Object.fromEntries(Object.entries(m.files).map(([k, v]) => [k, [...v].reverse()])) });
      const r1 = mergeModel(b, a, t);
      const r2 = mergeModel(reversed(b), reversed(a), reversed(t));
      assert.equal(modelText(r1.model), modelText(r2.model));
      assert.deepEqual(r1.conflicts, r2.conflicts);
      assert.deepEqual(r1.notices, r2.notices);
    }),
    opts,
  );
});

test('gemeinsames Lesen (parseModels, parseJsonlLines mit Bezugsstand) liefert dasselbe wie einzelnes Lesen – auch bei unsortierten Zeilen', async () => {
  await fc.assert(
    fc.property(fileArb, fileArb, fc.boolean(), (b, a, shuffle) => {
      // a enthält teils dieselben Objekte wie b (kleiner id-Vorrat); zusätzlich einige Zeilen wörtlich aus b übernehmen
      const mixed = [...a.filter((o) => !b.some((x) => x.id === o.id)), ...b.filter((_, i) => i % 2 === 0)];
      const toText = (objs: Obj[], rev: boolean): string => {
        const lines = serializeJsonl(objs).split('\n').filter(Boolean);
        return (rev ? lines.reverse() : lines).join('\n') + (lines.length ? '\n' : '');
      };
      const bt = toText(b, false);
      const mt = toText(mixed, shuffle);
      const ref = parseJsonlLines(bt);
      const shared = parseJsonlLines(mt, 'x', ref).objects;
      assert.equal(text(shared), text(parseJsonl(mt)));
      assert.deepEqual(shared.map((o) => o.id), parseJsonl(mt).map((o) => o.id));
    }),
    opts,
  );
  await fc.assert(
    fc.property(validModelArb, validModelArb, validModelArb, (b, a, t) => {
      const texts = [b, a, t].map((m) => serializeModel(m));
      const shared = parseModels(texts);
      const single = texts.map((x) => parseModel(x));
      assert.equal(JSON.stringify(shared.map(serializeModel)), JSON.stringify(single.map(serializeModel)));
      const r1 = mergeModel(shared[0]!, shared[1]!, shared[2]!);
      const r2 = mergeModel(single[0]!, single[1]!, single[2]!);
      assert.equal(modelText(r1.model), modelText(r2.model));
      assert.deepEqual(r1.conflicts, r2.conflicts);
    }),
    opts,
  );
});
