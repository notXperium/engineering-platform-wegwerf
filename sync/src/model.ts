// Projektmodell des Versuchs: Lesen und deterministisches Schreiben der Modelldateien.
//
// Format (Annahme der Architektur):
//   .platform/project.json            {"formatVersion":1,"name":"…","counters":{"REQ":12,"EL":7}}
//   .platform/data/<name>.jsonl       eine Zeile je Objekt, sortiert nach id, feste Feldreihenfolge
//
// Alles hier ist reine Logik ohne Dateisystem und ohne Git.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

/** Ein Modellobjekt: flaches JSON-Objekt mit Pflichtfeld `id`. */
export interface Obj {
  id: string;
  [field: string]: Json;
}

/** Der ganze Modellstand eines Commits. `files` ist nach logischem Namen geordnet (elements, requirements, links …). */
export interface Model {
  project: JsonObject;
  files: Record<string, Obj[]>;
}

export const MODEL_DIR = '.platform';
export const PROJECT_FILE = '.platform/project.json';
export const DATA_DIR = '.platform/data';
/** Dateien, die der Versuch kennt. Weitere *.jsonl-Dateien würden genauso behandelt. */
export const DATA_FILES = ['elements', 'requirements', 'links'] as const;
export const LINKS_FILE = 'links';

export function dataPath(name: string): string {
  return `${DATA_DIR}/${name}.jsonl`;
}

/** Feste Feldreihenfolge; unbekannte Felder folgen alphabetisch. */
const FIELD_ORDER = ['id', 'type', 'key', 'title', 'status', 'source', 'target', 'props', 'description'];
const FIELD_RANK = new Map(FIELD_ORDER.map((f, i) => [f, i]));
const PROJECT_ORDER = ['formatVersion', 'name', 'counters'];
const PROJECT_RANK = new Map(PROJECT_ORDER.map((f, i) => [f, i]));

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function orderedKeys(obj: JsonObject, rank: Map<string, number> | undefined): string[] {
  const keys = Object.keys(obj);
  if (keys.length < 2) return keys;
  if (!rank) {
    // Schnellweg: schon alphabetisch (der Normalfall bei Dateien, die die App selbst geschrieben hat)
    let sorted = true;
    for (let i = 1; i < keys.length; i++) {
      if (keys[i - 1]! > keys[i]!) {
        sorted = false;
        break;
      }
    }
    return sorted ? keys : keys.sort(compareStrings);
  }
  return keys.sort((a, b) => {
    const ra = rank.get(a);
    const rb = rank.get(b);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return compareStrings(a, b);
  });
}

function isPlainObject(v: unknown): v is JsonObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** JSON ohne Leerraum; Schlüssel der obersten Ebene nach `rank`, darunter alphabetisch. Felder mit `undefined` entfallen. */
function stringifyOrdered(value: Json, rank: Map<string, number> | undefined): string {
  if (Array.isArray(value)) {
    return '[' + value.map((v) => stringifyOrdered(v, undefined)).join(',') + ']';
  }
  if (isPlainObject(value)) {
    const parts: string[] = [];
    for (const k of orderedKeys(value, rank)) {
      const v = value[k];
      if (v === undefined) continue;
      parts.push(JSON.stringify(k) + ':' + stringifyOrdered(v, undefined));
    }
    return '{' + parts.join(',') + '}';
  }
  return JSON.stringify(value);
}

/** Stehen die Schlüssel schon in der Normalreihenfolge (oben nach `rank`, darunter alphabetisch)? Dann genügt JSON.stringify. */
function isCanonical(value: Json, rank: Map<string, number> | undefined): boolean {
  if (typeof value !== 'object' || value === null) return true;
  if (Array.isArray(value)) {
    for (const v of value) if (!isCanonical(v, undefined)) return false;
    return true;
  }
  let prevKey: string | undefined;
  let prevRank = -1;
  for (const k in value) {
    const v = value[k];
    if (v === undefined) return false;
    if (rank) {
      const r = rank.get(k);
      if (r !== undefined) {
        if (prevKey !== undefined && (prevRank === Infinity || r < prevRank)) return false;
        prevRank = r;
      } else {
        if (prevRank === Infinity && prevKey! > k) return false;
        prevRank = Infinity;
      }
    } else if (prevKey !== undefined && prevKey > k) return false;
    prevKey = k;
    if (typeof v === 'object' && v !== null && !isCanonical(v, undefined)) return false;
  }
  return true;
}

export function serializeObject(obj: Obj): string {
  return isCanonical(obj, FIELD_RANK) ? JSON.stringify(obj) : stringifyOrdered(obj, FIELD_RANK);
}

/** Schreibt eine JSONL-Datei deterministisch: sortiert nach id, LF, ein abschließender Zeilenumbruch. Leere Liste → leere Datei. */
export function serializeJsonl(objects: readonly Obj[]): string {
  if (objects.length === 0) return '';
  let inOrder = true;
  for (let i = 1; i < objects.length; i++) {
    if (objects[i - 1]!.id > objects[i]!.id) {
      inOrder = false;
      break;
    }
  }
  const sorted = inOrder ? objects : [...objects].sort((a, b) => compareStrings(a.id, b.id));
  let out = '';
  for (const o of sorted) out += serializeObject(o) + '\n';
  return out;
}

export function serializeProject(project: JsonObject): string {
  return stringifyOrdered(project, PROJECT_RANK) + '\n';
}

export class ModelFormatError extends Error {}

/** Eine gelesene Datei: `lines[i]` ist die Textzeile, aus der `objects[i]` entstand. */
export interface ParsedFile {
  objects: Obj[];
  lines: string[];
}

/**
 * Liest eine JSONL-Datei. Verträgt CRLF, Leerzeilen und beliebige Zeilenreihenfolge. Doppelte ids sind ein Formatfehler.
 *
 * Mit `ref` (derselben Datei in einem anderen Stand, z. B. der Basis) werden textgleiche Zeilen nicht noch einmal
 * gelesen: das Objekt des anderen Stands wird wiederverwendet. Weil die Dateien nach id sortiert sind, genügt ein
 * mitlaufender Zeiger; bei unsortierten Dateien wird nur seltener wiederverwendet, das Ergebnis bleibt gleich.
 * Wiederverwendete Objekte dürfen nicht verändert werden.
 */
export function parseJsonlLines(text: string, fileLabel = 'jsonl', ref?: ParsedFile): ParsedFile {
  const objects: Obj[] = [];
  const lines: string[] = [];
  const seen = new Set<string>();
  const refLines = ref?.lines;
  const refObjects = ref?.objects;
  const refLen = refLines?.length ?? 0;
  let k = 0;
  let start = 0;
  let lineNo = 0;
  const len = text.length;
  while (start < len) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = len;
    lineNo++;
    let line = text.slice(start, end);
    start = end + 1;
    if (line.endsWith('\r')) line = line.slice(0, -1);
    if (line.charCodeAt(0) !== 123 && line.trim() === '') continue;
    let obj: Obj;
    if (k < refLen && refLines![k] === line) {
      obj = refObjects![k++]!;
    } else {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch (e) {
        throw new ModelFormatError(`${fileLabel}:${lineNo}: kein gültiges JSON (${(e as Error).message})`);
      }
      if (!isPlainObject(parsed) || typeof parsed.id !== 'string' || parsed.id === '') {
        throw new ModelFormatError(`${fileLabel}:${lineNo}: Objekt ohne id`);
      }
      obj = parsed as Obj;
      // Zeiger im anderen Stand nachführen: dort gelöschte Zeilen überspringen, die geänderte Zeile selbst auch
      while (k < refLen && refObjects![k]!.id < obj.id) k++;
      if (k < refLen && refObjects![k]!.id === obj.id) k++;
    }
    if (seen.has(obj.id)) throw new ModelFormatError(`${fileLabel}:${lineNo}: id ${obj.id} kommt doppelt vor`);
    seen.add(obj.id);
    objects.push(obj);
    lines.push(line);
  }
  return { objects, lines };
}

export function parseJsonl(text: string, fileLabel = 'jsonl'): Obj[] {
  return parseJsonlLines(text, fileLabel).objects;
}

export function parseProject(text: string): JsonObject {
  if (text.trim() === '') return {};
  const parsed: unknown = JSON.parse(text);
  if (!isPlainObject(parsed)) throw new ModelFormatError('project.json: kein Objekt');
  return parsed;
}

/** Texte je Pfad → Modell. Fehlende Dateien gelten als leer. */
export function parseModel(texts: Record<string, string | undefined>): Model {
  const files: Record<string, Obj[]> = {};
  for (const [path, text] of Object.entries(texts)) {
    if (path === PROJECT_FILE || text === undefined) continue;
    const m = /^\.platform\/data\/(.+)\.jsonl$/.exec(path);
    if (!m) continue;
    files[m[1]!] = parseJsonl(text, path);
  }
  return { project: parseProject(texts[PROJECT_FILE] ?? ''), files };
}

/**
 * Liest mehrere Stände desselben Modells (Basis zuerst, dann unsere und deren Fassung). Zeilen, die mit der Basis
 * textgleich sind, werden nur einmal gelesen und stehen als dasselbe Objekt in allen Ständen – das spart beim
 * üblichen Fall (fast alles unverändert) zwei Drittel der Lesezeit und macht den Vergleich beim Zusammenführen billig.
 */
export function parseModels(states: ReadonlyArray<Record<string, string | undefined>>): Model[] {
  const baseFiles = new Map<string, ParsedFile>();
  return states.map((texts, i) => {
    const files: Record<string, Obj[]> = {};
    for (const [path, text] of Object.entries(texts)) {
      if (path === PROJECT_FILE || text === undefined) continue;
      const m = /^\.platform\/data\/(.+)\.jsonl$/.exec(path);
      if (!m) continue;
      const parsed = parseJsonlLines(text, path, i === 0 ? undefined : baseFiles.get(m[1]!));
      if (i === 0) baseFiles.set(m[1]!, parsed);
      files[m[1]!] = parsed.objects;
    }
    return { project: parseProject(texts[PROJECT_FILE] ?? ''), files };
  });
}

/** Modell → Texte je Pfad (deterministisch). */
export function serializeModel(model: Model): Record<string, string> {
  const out: Record<string, string> = {};
  out[PROJECT_FILE] = serializeProject(model.project);
  for (const name of Object.keys(model.files).sort(compareStrings)) {
    out[dataPath(name)] = serializeJsonl(model.files[name]!);
  }
  return out;
}

/** Strukturgleichheit von JSON-Werten; die Reihenfolge von Objektschlüsseln spielt keine Rolle. */
export function jsonEqual(a: Json | undefined, b: Json | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const aArr = Array.isArray(a);
  const bArr = Array.isArray(b);
  if (aArr !== bArr) return false;
  if (aArr && bArr) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!jsonEqual(a[i], b[i])) return false;
    return true;
  }
  const ao = a as JsonObject;
  const bo = b as JsonObject;
  let countA = 0;
  for (const k in ao) {
    if (ao[k] === undefined) continue;
    countA++;
    if (!jsonEqual(ao[k], bo[k])) return false;
  }
  let countB = 0;
  for (const k in bo) if (bo[k] !== undefined) countB++;
  return countA === countB;
}

export { isPlainObject, compareStrings };
