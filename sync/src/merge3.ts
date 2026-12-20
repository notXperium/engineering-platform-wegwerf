// Drei-Wege-Zusammenführung des Projektmodells als reine Funktion.
//
//   merge3(basis, unsere, deren)        je Datei, auf Objekten nach id, feldweise (verschachtelte Objekte je Schlüssel)
//   mergeModel(basis, unsere, deren)    alle Dateien + project.json + Integritätsprüfung über das ganze Modell
//
// Kein Dateisystem, kein Git, keine Uhr, kein Zufall: gleiche Eingaben ergeben immer dieselbe Ausgabe.

import {
  type Json,
  type JsonObject,
  type Model,
  type Obj,
  LINKS_FILE,
  compareStrings,
  isPlainObject,
  jsonEqual,
} from './model.ts';

export type Side = 'ours' | 'theirs';

export interface Conflict {
  /** Stabiler Schlüssel; unter ihm wird eine Entscheidung (`ours`/`theirs`) übergeben. */
  key: string;
  kind: 'field' | 'delete-vs-modify' | 'two-parents' | 'cycle';
  /** logischer Dateiname: elements, requirements, links, project */
  file: string;
  /** betroffenes Objekt */
  id: string;
  /** Feldpfad, z. B. `title` oder `props.priority` (nur kind=field) */
  field?: string;
  base?: Json;
  ours?: Json;
  theirs?: Json;
  /** kind=delete-vs-modify: welche Seite gelöscht hat */
  deletedBy?: Side;
  /** kind=two-parents/cycle: beteiligte Objekte bzw. Verknüpfungen */
  ids?: string[];
  links?: string[];
  message: string;
}

export interface Notice {
  kind: 'dangling-link-removed' | 'duplicate-link-removed' | 'key-renumbered';
  file: string;
  id: string;
  message: string;
  detail?: JsonObject;
}

/** Entscheidungen des Nutzers je Konfliktschlüssel. */
export type Resolutions = Readonly<Record<string, Side>>;

export interface Merge3Result {
  objects: Obj[];
  conflicts: Conflict[];
}

export interface MergeModelResult {
  model: Model;
  conflicts: Conflict[];
  notices: Notice[];
}

interface Ctx {
  file: string;
  id: string;
  conflicts: Conflict[];
  resolutions: Resolutions;
}

function indexById(objects: readonly Obj[]): Map<string, Obj> {
  const m = new Map<string, Obj>();
  for (const o of objects) m.set(o.id, o);
  return m;
}

/**
 * Feldweise Zusammenführung zweier Fassungen eines Objekts gegen die Basis.
 * Regeln je Feld: beide gleich → übernehmen; nur eine Seite geändert → übernehmen;
 * beide verschieden → sind alle Werte Objekte, je Schlüssel weiter; sonst Konflikt.
 * Bei einem Konflikt bleibt vorläufig unser Wert stehen (bzw. der gewählte).
 */
function mergeFields(
  base: JsonObject | undefined,
  ours: JsonObject,
  theirs: JsonObject,
  path: string,
  ctx: Ctx,
): JsonObject {
  const out: JsonObject = {};
  const keys = new Set<string>(Object.keys(ours));
  for (const k of Object.keys(theirs)) keys.add(k);
  for (const k of keys) {
    const vb = base?.[k];
    const vo = ours[k];
    const vt = theirs[k];
    let v: Json | undefined;
    if (jsonEqual(vo, vt)) v = vo;
    else if (jsonEqual(vb, vo)) v = vt;
    else if (jsonEqual(vb, vt)) v = vo;
    else if (isPlainObject(vo) && isPlainObject(vt) && (vb === undefined || isPlainObject(vb))) {
      v = mergeFields(vb, vo, vt, path + k + '.', ctx);
    } else {
      const field = path + k;
      const key = `${ctx.file}/${ctx.id}/${field}`;
      const choice = ctx.resolutions[key];
      if (choice === undefined) {
        const c: Conflict = {
          key,
          kind: 'field',
          file: ctx.file,
          id: ctx.id,
          field,
          message: `Feld „${field}“ wurde auf beiden Seiten verschieden geändert`,
        };
        if (vb !== undefined) c.base = vb;
        if (vo !== undefined) c.ours = vo;
        if (vt !== undefined) c.theirs = vt;
        ctx.conflicts.push(c);
      }
      v = choice === 'theirs' ? vt : vo;
    }
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/**
 * Drei-Wege-Zusammenführung einer Datei (Liste von Objekten) nach id.
 * Die Reihenfolge der Eingaben ist egal; das Ergebnis ist nach id sortiert.
 */
export function merge3(
  base: readonly Obj[],
  ours: readonly Obj[],
  theirs: readonly Obj[],
  file = 'objects',
  resolutions: Resolutions = {},
): Merge3Result {
  const b = indexById(base);
  const o = indexById(ours);
  const t = indexById(theirs);
  const conflicts: Conflict[] = [];
  const objects: Obj[] = [];

  const visit = (id: string): void => {
    const bo = b.get(id);
    const oo = o.get(id);
    const to = t.get(id);
    if (oo && to) {
      if (jsonEqual(oo, to)) objects.push(oo);
      else if (bo && jsonEqual(bo, oo)) objects.push(to);
      else if (bo && jsonEqual(bo, to)) objects.push(oo);
      else objects.push(mergeFields(bo, oo, to, '', { file, id, conflicts, resolutions }) as Obj);
      return;
    }
    const present = oo ?? to;
    if (!present) return; // auf beiden Seiten gelöscht
    if (!bo) {
      objects.push(present); // nur auf einer Seite neu angelegt
      return;
    }
    if (jsonEqual(bo, present)) return; // eine Seite gelöscht, andere unverändert → gelöscht
    const deletedBy: Side = oo ? 'theirs' : 'ours';
    const key = `${file}/${id}/delete-vs-modify`;
    const choice = resolutions[key];
    if (choice === undefined) {
      const c: Conflict = {
        key,
        kind: 'delete-vs-modify',
        file,
        id,
        deletedBy,
        base: bo,
        message:
          deletedBy === 'ours'
            ? 'hier gelöscht, dort geändert'
            : 'dort gelöscht, hier geändert',
      };
      if (oo) c.ours = oo;
      if (to) c.theirs = to;
      conflicts.push(c);
      objects.push(present); // vorläufig behalten: nichts geht verloren
    } else if (choice !== deletedBy) {
      objects.push(present);
    }
  };

  for (const id of o.keys()) visit(id);
  for (const id of t.keys()) if (!o.has(id)) visit(id);
  objects.sort((x, y) => compareStrings(x.id, y.id));
  conflicts.sort((x, y) => compareStrings(x.key, y.key));
  return { objects, conflicts };
}

// ---------------------------------------------------------------------------------------------
// Projektdatei

function mergeCounters(ours: Json | undefined, theirs: Json | undefined): JsonObject | undefined {
  if (!isPlainObject(ours) && !isPlainObject(theirs)) return undefined;
  const out: JsonObject = {};
  for (const src of [ours, theirs]) {
    if (!isPlainObject(src)) continue;
    for (const [k, v] of Object.entries(src)) {
      const prev = out[k];
      if (typeof v === 'number' && (typeof prev !== 'number' || v > prev)) out[k] = v;
      else if (prev === undefined) out[k] = v;
    }
  }
  return out;
}

function withoutCounters(p: JsonObject): JsonObject {
  const { counters: _ignored, ...rest } = p;
  return rest;
}

/** project.json: Felder wie bei Objekten; Zähler sind das Maximum beider Seiten und nie ein Konflikt. */
export function mergeProject(
  base: JsonObject,
  ours: JsonObject,
  theirs: JsonObject,
  resolutions: Resolutions = {},
): { project: JsonObject; conflicts: Conflict[] } {
  const conflicts: Conflict[] = [];
  const ctx: Ctx = { file: 'project', id: 'project', conflicts, resolutions };
  const project = mergeFields(withoutCounters(base), withoutCounters(ours), withoutCounters(theirs), '', ctx);
  const counters = mergeCounters(ours.counters, theirs.counters);
  if (counters !== undefined) project.counters = counters;
  return { project, conflicts };
}

// ---------------------------------------------------------------------------------------------
// Integritätsprüfung über das ganze Modell

const KEY_PATTERN = /^(.*?)-(\d+)$/;

function linkIds(model: Model | undefined): Set<string> {
  const s = new Set<string>();
  for (const l of model?.files[LINKS_FILE] ?? []) s.add(l.id);
  return s;
}

/** Stark zusammenhängende Komponenten (Tarjan, ohne Rekursion). Liefert nur Komponenten, die einen Zyklus enthalten. */
function findCycles(edges: ReadonlyArray<readonly [string, string]>): string[][] {
  const adj = new Map<string, string[]>();
  for (const [from, to] of edges) {
    let list = adj.get(from);
    if (!list) adj.set(from, (list = []));
    list.push(to);
    if (!adj.has(to)) adj.set(to, []);
  }
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  let counter = 0;
  for (const root of adj.keys()) {
    if (index.has(root)) continue;
    const work: Array<{ node: string; next: number }> = [{ node: root, next: 0 }];
    index.set(root, counter);
    low.set(root, counter);
    counter++;
    stack.push(root);
    onStack.add(root);
    while (work.length > 0) {
      const frame = work[work.length - 1]!;
      const children = adj.get(frame.node)!;
      if (frame.next < children.length) {
        const child = children[frame.next++]!;
        if (!index.has(child)) {
          index.set(child, counter);
          low.set(child, counter);
          counter++;
          stack.push(child);
          onStack.add(child);
          work.push({ node: child, next: 0 });
        } else if (onStack.has(child)) {
          low.set(frame.node, Math.min(low.get(frame.node)!, index.get(child)!));
        }
      } else {
        work.pop();
        const parent = work[work.length - 1];
        if (parent) low.set(parent.node, Math.min(low.get(parent.node)!, low.get(frame.node)!));
        if (low.get(frame.node) === index.get(frame.node)) {
          const comp: string[] = [];
          for (;;) {
            const n = stack.pop()!;
            onStack.delete(n);
            comp.push(n);
            if (n === frame.node) break;
          }
          const selfLoop = comp.length === 1 && adj.get(comp[0]!)!.includes(comp[0]!);
          if (comp.length > 1 || selfLoop) cycles.push(comp.sort(compareStrings));
        }
      }
    }
  }
  return cycles.sort((x, y) => compareStrings(x[0]!, y[0]!));
}

export interface IntegrityInput {
  /** Die Eingangsstände; nur nötig, um Entscheidungen bei two-parents/cycle einer Seite zuzuordnen. */
  ours?: Model;
  theirs?: Model;
  resolutions?: Resolutions;
}

/**
 * Prüft das ganze Modell und repariert, was nach festen Regeln reparierbar ist:
 *  - Verknüpfungen auf nicht vorhandene Objekte werden entfernt (Meldung),
 *  - doppelte Verknüpfungen (gleicher Typ, gleiche Quelle, gleiches Ziel) werden auf eine reduziert (Meldung),
 *  - doppelte Kürzel: das Objekt mit der größeren id bekommt das nächste freie Kürzel (Meldung),
 *  - zwei Eltern (zwei contains-Verknüpfungen mit demselben Ziel) und Zyklen in contains sind Konflikte.
 * Die Eingabe wird nicht verändert.
 */
export function checkIntegrity(model: Model, input: IntegrityInput = {}): MergeModelResult {
  const resolutions = input.resolutions ?? {};
  const conflicts: Conflict[] = [];
  const notices: Notice[] = [];
  const files: Record<string, Obj[]> = { ...model.files };
  let project = model.project;

  // --- vorhandene Objekte (alles außer Verknüpfungen)
  const objectIds = new Set<string>();
  for (const [name, list] of Object.entries(files)) {
    if (name === LINKS_FILE) continue;
    for (const o of list) objectIds.add(o.id);
  }

  // --- Verknüpfungen ins Leere und doppelte Verknüpfungen
  let links = files[LINKS_FILE];
  if (links) {
    const kept: Obj[] = [];
    const seen = new Map<string, string>();
    const sorted = [...links].sort((x, y) => compareStrings(x.id, y.id));
    for (const l of sorted) {
      const missing: string[] = [];
      if (typeof l.source === 'string' && !objectIds.has(l.source)) missing.push(l.source);
      if (typeof l.target === 'string' && !objectIds.has(l.target)) missing.push(l.target);
      if (missing.length > 0) {
        notices.push({
          kind: 'dangling-link-removed',
          file: LINKS_FILE,
          id: l.id,
          message: `Verknüpfung entfernt: ${missing.join(', ')} gibt es nicht mehr`,
          detail: { link: l, missing },
        });
        continue;
      }
      if (typeof l.source === 'string' && typeof l.target === 'string') {
        const sig = `${String(l.type)}\u0000${l.source}\u0000${l.target}`;
        const first = seen.get(sig);
        if (first !== undefined) {
          notices.push({
            kind: 'duplicate-link-removed',
            file: LINKS_FILE,
            id: l.id,
            message: `Doppelte Verknüpfung entfernt (gleich wie ${first})`,
            detail: { link: l, keptLink: first },
          });
          continue;
        }
        seen.set(sig, l.id);
      }
      kept.push(l);
    }
    links = kept;
  }

  // --- doppelte Kürzel
  const byKey = new Map<string, Array<{ file: string; obj: Obj }>>();
  const usedKeys = new Set<string>();
  for (const [name, list] of Object.entries(files)) {
    if (name === LINKS_FILE) continue;
    for (const obj of list) {
      if (typeof obj.key !== 'string') continue;
      usedKeys.add(obj.key);
      let group = byKey.get(obj.key);
      if (!group) byKey.set(obj.key, (group = []));
      group.push({ file: name, obj });
    }
  }
  const renamed = new Map<string, Map<string, Obj>>(); // Datei → id → neues Objekt
  let counters: JsonObject | undefined;
  for (const key of [...byKey.keys()].sort(compareStrings)) {
    const group = byKey.get(key)!;
    if (group.length < 2) continue;
    group.sort((x, y) => compareStrings(x.obj.id, y.obj.id));
    const m = KEY_PATTERN.exec(key);
    const prefix = m ? m[1]! : key;
    const width = m ? Math.max(3, m[2]!.length) : 3;
    counters ??= isPlainObject(project.counters) ? { ...project.counters } : {};
    for (let i = 1; i < group.length; i++) {
      const { file, obj } = group[i]!;
      const current = counters[prefix];
      let n = typeof current === 'number' ? current : 0;
      let candidate: string;
      do {
        n++;
        candidate = `${prefix}-${String(n).padStart(width, '0')}`;
      } while (usedKeys.has(candidate));
      counters[prefix] = n;
      usedKeys.add(candidate);
      let perFile = renamed.get(file);
      if (!perFile) renamed.set(file, (perFile = new Map()));
      perFile.set(obj.id, { ...obj, key: candidate });
      notices.push({
        kind: 'key-renumbered',
        file,
        id: obj.id,
        message: `Kürzel ${key} war doppelt vergeben; das neuere Objekt heißt jetzt ${candidate}`,
        detail: { oldKey: key, newKey: candidate, keptBy: group[0]!.obj.id },
      });
    }
  }
  if (renamed.size > 0) {
    for (const [file, perFile] of renamed) {
      files[file] = files[file]!.map((o) => perFile.get(o.id) ?? o);
    }
    project = { ...project, counters: counters! };
  }

  // --- contains: zwei Eltern, Zyklen
  if (links) {
    const oursLinkIds = linkIds(input.ours);
    const theirsLinkIds = linkIds(input.theirs);
    const sideLinkIds = (side: Side): Set<string> => (side === 'ours' ? oursLinkIds : theirsLinkIds);
    const sideModel = (side: Side): Model | undefined => (side === 'ours' ? input.ours : input.theirs);
    const isContains = (l: Obj): boolean =>
      l.type === 'contains' && typeof l.source === 'string' && typeof l.target === 'string';

    const removed = new Set<string>();
    const parents = new Map<string, Obj[]>();
    for (const l of links) {
      if (!isContains(l)) continue;
      const target = l.target as string;
      let list = parents.get(target);
      if (!list) parents.set(target, (list = []));
      list.push(l);
    }
    for (const target of [...parents.keys()].sort(compareStrings)) {
      const list = parents.get(target)!;
      if (list.length < 2) continue;
      const key = `${LINKS_FILE}/${target}/two-parents`;
      const choice = resolutions[key];
      if (choice !== undefined) {
        const keep = sideLinkIds(choice);
        for (const l of list) if (!keep.has(l.id)) removed.add(l.id);
        continue;
      }
      conflicts.push({
        key,
        kind: 'two-parents',
        file: LINKS_FILE,
        id: target,
        ours: list.filter((l) => oursLinkIds.has(l.id)).map((l) => l.source as string),
        theirs: list.filter((l) => theirsLinkIds.has(l.id)).map((l) => l.source as string),
        ids: list.map((l) => l.source as string),
        links: list.map((l) => l.id),
        message: `Element hat nach dem Zusammenführen ${list.length} Eltern`,
      });
    }
    if (removed.size > 0) links = links.filter((l) => !removed.has(l.id));

    const containsEdges = (ls: readonly Obj[]): Array<[string, string]> =>
      ls.filter(isContains).map((l) => [l.source as string, l.target as string]);
    let cycles = findCycles(containsEdges(links));
    if (cycles.length > 0) {
      // Entscheidungen anwenden: für die Knoten des Zyklus gelten die contains-Verknüpfungen der gewählten Seite.
      let changed = false;
      for (const members of cycles) {
        const key = `${LINKS_FILE}/${members[0]}/cycle`;
        const choice = resolutions[key];
        if (choice === undefined) continue;
        const memberSet = new Set(members);
        const side = sideModel(choice);
        const sideLinks = (side?.files[LINKS_FILE] ?? []).filter(
          (l) =>
            isContains(l) &&
            memberSet.has(l.target as string) &&
            objectIds.has(l.source as string) &&
            objectIds.has(l.target as string),
        );
        const sideIds = new Set(sideLinks.map((l) => l.id));
        const present = new Set(links.map((l) => l.id));
        links = links.filter((l) => !(isContains(l) && memberSet.has(l.target as string) && !sideIds.has(l.id)));
        for (const l of sideLinks) if (!present.has(l.id)) links.push(l);
        changed = true;
      }
      if (changed) cycles = findCycles(containsEdges(links));
      for (const members of cycles) {
        const memberSet = new Set(members);
        const involved = links.filter(
          (l) => isContains(l) && memberSet.has(l.source as string) && memberSet.has(l.target as string),
        );
        conflicts.push({
          key: `${LINKS_FILE}/${members[0]}/cycle`,
          kind: 'cycle',
          file: LINKS_FILE,
          id: members[0]!,
          ids: members,
          links: involved.map((l) => l.id).sort(compareStrings),
          ours: involved.filter((l) => oursLinkIds.has(l.id)).map((l) => l.id).sort(compareStrings),
          theirs: involved.filter((l) => theirsLinkIds.has(l.id)).map((l) => l.id).sort(compareStrings),
          message: `Zyklus in „enthält“ über ${members.length} Elemente`,
        });
      }
    }
    files[LINKS_FILE] = [...links].sort((x, y) => compareStrings(x.id, y.id));
  }

  return { model: { project, files }, conflicts, notices };
}

// ---------------------------------------------------------------------------------------------
// Ganzes Modell

/**
 * Führt zwei Modellstände gegen die gemeinsame Basis zusammen und prüft danach das ganze Modell.
 * Ohne offene Konflikte ist `conflicts` leer; sonst steht im Ergebnis der vorläufige Stand
 * (unser Wert bzw. das geänderte Objekt bleibt stehen), bis Entscheidungen übergeben werden.
 */
export function mergeModel(base: Model, ours: Model, theirs: Model, resolutions: Resolutions = {}): MergeModelResult {
  const conflicts: Conflict[] = [];
  const names = new Set<string>([...Object.keys(ours.files), ...Object.keys(theirs.files), ...Object.keys(base.files)]);
  const files: Record<string, Obj[]> = {};
  for (const name of [...names].sort(compareStrings)) {
    const r = merge3(base.files[name] ?? [], ours.files[name] ?? [], theirs.files[name] ?? [], name, resolutions);
    files[name] = r.objects;
    conflicts.push(...r.conflicts);
  }
  const p = mergeProject(base.project, ours.project, theirs.project, resolutions);
  conflicts.push(...p.conflicts);
  const checked = checkIntegrity({ project: p.project, files }, { ours, theirs, resolutions });
  conflicts.push(...checked.conflicts);
  return { model: checked.model, conflicts, notices: checked.notices };
}
