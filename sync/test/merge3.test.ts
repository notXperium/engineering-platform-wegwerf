// Beispieltests: jede Regel aus der Aufgabenstellung einmal konkret.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkIntegrity, merge3, mergeModel, mergeProject } from '../src/merge3.ts';
import { type Model, type Obj, parseJsonl, serializeJsonl, serializeModel, serializeObject, serializeProject } from '../src/model.ts';

const req = (id: string, extra: Record<string, unknown> = {}): Obj =>
  ({ id, type: 'requirement', key: `REQ-${id.slice(-3)}`, title: `T ${id}`, status: 'draft', props: { priority: 'must' }, description: '', ...extra }) as Obj;
const el = (id: string, extra: Record<string, unknown> = {}): Obj =>
  ({ id, type: 'element', key: `EL-${id.slice(-3)}`, title: `E ${id}`, status: 'draft', props: {}, description: '', ...extra }) as Obj;
const link = (id: string, type: string, source: string, target: string): Obj => ({ id, type, source, target });

test('Schreiben: feste Feldreihenfolge, sortiert nach id, LF, ein abschließender Zeilenumbruch', () => {
  const text = serializeJsonl([
    { description: 'd', props: { z: 1, a: 2 }, id: 'B', zusatz: true, title: 't', key: 'REQ-002', type: 'requirement', status: 'approved' },
    { id: 'A', target: 'B', source: 'A', type: 'contains' },
  ]);
  assert.equal(
    text,
    '{"id":"A","type":"contains","source":"A","target":"B"}\n' +
      '{"id":"B","type":"requirement","key":"REQ-002","title":"t","status":"approved","props":{"a":2,"z":1},"description":"d","zusatz":true}\n',
  );
  assert.equal(serializeJsonl([]), '');
  assert.equal(serializeProject({ counters: { REQ: 12, EL: 7 }, name: 'P', formatVersion: 1 }), '{"formatVersion":1,"name":"P","counters":{"EL":7,"REQ":12}}\n');
  assert.equal(serializeObject({ id: 'x', title: 'ä"\n' }), '{"id":"x","title":"ä\\"\\n"}');
});

test('Lesen: CRLF, Leerzeilen und unsortierte Zeilen sind erlaubt; doppelte id ist ein Fehler', () => {
  const objs = parseJsonl('{"id":"B"}\r\n\r\n{"id":"A"}');
  assert.deepEqual(objs.map((o) => o.id), ['B', 'A']);
  assert.throws(() => parseJsonl('{"id":"A"}\n{"id":"A"}\n'));
  assert.throws(() => parseJsonl('{"title":"ohne id"}\n'));
});

test('nur eine Seite ändert ein Feld → übernommen; verschiedene Felder desselben Objekts → beides', () => {
  const base = [req('001'), req('002')];
  const ours = [req('001', { title: 'neu von uns' }), req('002')];
  const theirs = [req('001', { status: 'approved' }), req('002', { props: { priority: 'should' } })];
  const r = merge3(base, ours, theirs);
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(r.objects, [req('001', { title: 'neu von uns', status: 'approved' }), req('002', { props: { priority: 'should' } })]);
});

test('beide ändern gleich → übernommen; beide verschieden → Konflikt mit Basis-, Unser- und Deren-Wert', () => {
  const base = [req('001')];
  const same = merge3(base, [req('001', { title: 'X' })], [req('001', { title: 'X' })]);
  assert.deepEqual(same.conflicts, []);
  assert.equal(same.objects[0]!.title, 'X');

  const r = merge3(base, [req('001', { title: 'A' })], [req('001', { title: 'B' })], 'requirements');
  assert.equal(r.conflicts.length, 1);
  const c = r.conflicts[0]!;
  assert.deepEqual(
    { kind: c.kind, file: c.file, id: c.id, field: c.field, base: c.base, ours: c.ours, theirs: c.theirs },
    { kind: 'field', file: 'requirements', id: '001', field: 'title', base: 'T 001', ours: 'A', theirs: 'B' },
  );
  assert.equal(r.objects[0]!.title, 'A', 'vorläufig bleibt unser Wert stehen');
  const resolved = merge3(base, [req('001', { title: 'A' })], [req('001', { title: 'B' })], 'requirements', { [c.key]: 'theirs' });
  assert.deepEqual(resolved.conflicts, []);
  assert.equal(resolved.objects[0]!.title, 'B');
});

test('verschachtelte props werden je Schlüssel zusammengeführt', () => {
  const base = [req('001', { props: { priority: 'must', risk: 'low' } })];
  const ours = [req('001', { props: { priority: 'should', risk: 'low' } })];
  const theirs = [req('001', { props: { priority: 'must', risk: 'high', owner: 'x' } })];
  const r = merge3(base, ours, theirs);
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(r.objects[0]!.props, { priority: 'should', risk: 'high', owner: 'x' });

  const c = merge3(base, [req('001', { props: { priority: 'a', risk: 'low' } })], [req('001', { props: { priority: 'b', risk: 'low' } })]);
  assert.equal(c.conflicts.length, 1);
  assert.equal(c.conflicts[0]!.field, 'props.priority');
});

test('gelöscht gegen unverändert → gelöscht; gelöscht gegen geändert → Konflikt', () => {
  const base = [req('001'), req('002')];
  const deleted = merge3(base, [req('002')], base);
  assert.deepEqual(deleted.objects.map((o) => o.id), ['002']);
  assert.deepEqual(deleted.conflicts, []);

  const r = merge3(base, [req('002')], [req('001', { title: 'geändert' }), req('002')], 'requirements');
  assert.equal(r.conflicts.length, 1);
  assert.equal(r.conflicts[0]!.kind, 'delete-vs-modify');
  assert.equal(r.conflicts[0]!.deletedBy, 'ours');
  assert.equal(r.conflicts[0]!.message, 'hier gelöscht, dort geändert');
  assert.deepEqual(r.objects.map((o) => o.id), ['001', '002'], 'das geänderte Objekt bleibt vorläufig erhalten');
  const key = r.conflicts[0]!.key;
  assert.deepEqual(merge3(base, [req('002')], [req('001', { title: 'geändert' }), req('002')], 'requirements', { [key]: 'ours' }).objects.map((o) => o.id), ['002']);
  assert.deepEqual(merge3(base, [req('002')], [req('001', { title: 'geändert' }), req('002')], 'requirements', { [key]: 'theirs' }).objects.map((o) => o.id), ['001', '002']);
});

test('auf beiden Seiten neu angelegte Objekte mit verschiedenen ids → beide bleiben', () => {
  const base = [req('001')];
  const r = merge3(base, [req('001'), req('010')], [req('001'), req('020')]);
  assert.deepEqual(r.objects.map((o) => o.id), ['001', '010', '020']);
  assert.deepEqual(r.conflicts, []);
});

test('project.json: Zähler sind das Maximum beider Seiten, nie ein Konflikt', () => {
  const base = { formatVersion: 1, name: 'P', counters: { REQ: 12, EL: 7 } };
  const r = mergeProject(base, { ...base, counters: { REQ: 13, EL: 7 } }, { ...base, name: 'Q', counters: { REQ: 15, EL: 9, DOC: 1 } });
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(r.project, { formatVersion: 1, name: 'Q', counters: { REQ: 15, EL: 9, DOC: 1 } });
});

function model(files: Record<string, Obj[]>, counters: Record<string, number> = { REQ: 3, EL: 3 }): Model {
  return { project: { formatVersion: 1, name: 'P', counters }, files };
}

test('Integrität: Verknüpfung auf gelöschtes Objekt wird entfernt und gemeldet', () => {
  const base = model({ elements: [el('001'), el('002')], requirements: [req('001')], links: [link('L1', 'contains', '001', '002')] });
  // wir löschen Element 002 samt Verknüpfung, die andere Seite hängt eine Anforderung an 002
  const ours = model({ elements: [el('001')], requirements: [req('001')], links: [] });
  const theirs = model({ ...base.files, links: [...base.files.links!, link('L2', 'satisfies', '002', '001')] });
  const r = mergeModel(base, ours, theirs);
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(r.model.files.links, []);
  assert.deepEqual(r.notices.map((n) => [n.kind, n.id]), [['dangling-link-removed', 'L2']]);
});

test('Integrität: doppeltes Kürzel → Objekt mit der größeren id bekommt das nächste freie Kürzel, Zähler zählt hoch', () => {
  const base = model({ requirements: [req('001', { key: 'REQ-012' })] }, { REQ: 12 });
  const ours = model({ requirements: [req('001', { key: 'REQ-012' }), req('AAA', { key: 'REQ-013', title: 'von uns' })] }, { REQ: 13 });
  const theirs = model(
    { requirements: [req('001', { key: 'REQ-012' }), req('BBB', { key: 'REQ-013', title: 'von dort' }), req('CCC', { key: 'REQ-014' })] },
    { REQ: 14 },
  );
  const r = mergeModel(base, ours, theirs);
  assert.deepEqual(r.conflicts, []);
  const keys = Object.fromEntries(r.model.files.requirements!.map((o) => [o.id, o.key]));
  assert.deepEqual(keys, { '001': 'REQ-012', AAA: 'REQ-013', BBB: 'REQ-015', CCC: 'REQ-014' });
  assert.deepEqual((r.model.project.counters as Record<string, number>).REQ, 15);
  assert.deepEqual(r.notices.map((n) => [n.kind, n.id, n.detail?.newKey]), [['key-renumbered', 'BBB', 'REQ-015']]);
  // symmetrisch: es ist egal, welche Seite „unsere“ ist
  const s = mergeModel(base, theirs, ours);
  assert.deepEqual(serializeModel(s.model), serializeModel(r.model));
});

test('Integrität: zwei Eltern ist ein Konflikt; die Entscheidung behält die Verknüpfung einer Seite', () => {
  const baseLinks = [link('L1', 'contains', '001', '003')];
  const base = model({ elements: [el('001'), el('002'), el('003'), el('004')], links: baseLinks });
  // beide verschieben 003: wir unter 002, die andere Seite unter 004 (alte Verknüpfung gelöscht, neue angelegt)
  const ours = model({ elements: base.files.elements!, links: [link('L2', 'contains', '002', '003')] });
  const theirs = model({ elements: base.files.elements!, links: [link('L3', 'contains', '004', '003')] });
  const r = mergeModel(base, ours, theirs);
  assert.equal(r.conflicts.length, 1);
  const c = r.conflicts[0]!;
  assert.deepEqual({ kind: c.kind, id: c.id, ours: c.ours, theirs: c.theirs }, { kind: 'two-parents', id: '003', ours: ['002'], theirs: ['004'] });
  assert.equal(r.model.files.links!.length, 2, 'vorläufig bleiben beide Verknüpfungen erhalten');
  assert.deepEqual(mergeModel(base, ours, theirs, { [c.key]: 'ours' }).model.files.links!.map((l) => l.id), ['L2']);
  const theirsResolved = mergeModel(base, ours, theirs, { [c.key]: 'theirs' });
  assert.deepEqual(theirsResolved.model.files.links!.map((l) => l.id), ['L3']);
  assert.deepEqual(theirsResolved.conflicts, []);
});

test('Integrität: Zyklus in contains ist ein Konflikt; die Entscheidung stellt die Eltern einer Seite her', () => {
  const base = model({ elements: [el('001'), el('002'), el('003')], links: [link('L1', 'contains', '001', '002'), link('L2', 'contains', '001', '003')] });
  // wir hängen 003 unter 002; die andere Seite hängt 002 unter 003
  const ours = model({ elements: base.files.elements!, links: [link('L1', 'contains', '001', '002'), link('L4', 'contains', '002', '003')] });
  const theirs = model({ elements: base.files.elements!, links: [link('L2', 'contains', '001', '003'), link('L5', 'contains', '003', '002')] });
  const r = mergeModel(base, ours, theirs);
  assert.equal(r.conflicts.length, 1);
  const c = r.conflicts[0]!;
  assert.equal(c.kind, 'cycle');
  assert.deepEqual(c.ids, ['002', '003']);
  const o = mergeModel(base, ours, theirs, { [c.key]: 'ours' });
  assert.deepEqual(o.conflicts, []);
  assert.deepEqual(o.model.files.links!.map((l) => l.id), ['L1', 'L4']);
  const t = mergeModel(base, ours, theirs, { [c.key]: 'theirs' });
  assert.deepEqual(t.conflicts, []);
  assert.deepEqual(t.model.files.links!.map((l) => l.id), ['L2', 'L5']);
});

test('Integrität: dieselbe Verknüpfung auf beiden Seiten angelegt → eine bleibt, kein Zwei-Eltern-Konflikt', () => {
  const base = model({ elements: [el('001'), el('002')], links: [] });
  const ours = model({ elements: base.files.elements!, links: [link('LA', 'contains', '001', '002')] });
  const theirs = model({ elements: base.files.elements!, links: [link('LB', 'contains', '001', '002')] });
  const r = mergeModel(base, ours, theirs);
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(r.model.files.links!.map((l) => l.id), ['LA']);
  assert.deepEqual(r.notices.map((n) => n.kind), ['duplicate-link-removed']);
});

test('Integritätsprüfung verändert ein gültiges Modell nicht', () => {
  const m = model({ elements: [el('001'), el('002')], requirements: [req('001')], links: [link('L1', 'contains', '001', '002'), link('L2', 'satisfies', '002', '001')] });
  const r = checkIntegrity(m);
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(r.notices, []);
  assert.deepEqual(serializeModel(r.model), serializeModel(m));
});
