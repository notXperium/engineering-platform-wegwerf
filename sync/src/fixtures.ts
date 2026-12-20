// Testdaten: deterministisch aus festen Startwerten, in jedem Lauf und auf jedem Betriebssystem bytegleich.
// So liegen die LFS-Inhalte bei GitHub nur einmal, egal wie oft der Versuch läuft.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { type Model, type Obj, PROJECT_FILE, dataPath, parseModel, serializeModel } from './model.ts';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** `size` Bytes, vollständig bestimmt durch `seed` (kurzer Textkopf + Pseudozufall, xorshift32, little-endian). */
export function genBytes(seed: string, size: number): Buffer {
  const buf = Buffer.allocUnsafe(size);
  const header = Buffer.from(`SPIKE-SYNC ${seed}\n`, 'utf8');
  const h = Math.min(header.length, size);
  header.copy(buf, 0, 0, h);
  let x = fnv1a(seed) || 0x9e3779b9;
  let i = h;
  while (i + 4 <= size) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    buf.writeUInt32LE(x, i);
    i += 4;
  }
  while (i < size) buf[i++] = 0x2e;
  return buf;
}

export function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

export async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const s = createReadStream(file);
    s.on('data', (chunk) => hash.update(chunk));
    s.on('error', reject);
    s.on('end', () => resolve());
  });
  return hash.digest('hex');
}

// ---------------------------------------------------------------------------------------------
// Große Dateien (LFS)

export const P_GEHAEUSE = 'files/mechanical/gehaeuse.step';
export const P_DECKEL = 'files/mechanical/deckel.stl';
export const P_DATENBLATT = 'files/documentation/datenblatt.pdf';
export const P_BAUGRUPPE = 'files/mechanical/baugruppe.step';
export const P_BOARD = 'files/electronics/board.kicad_sch';

interface Blob {
  bytes: Buffer;
  sha: string;
  size: number;
}
const cache = new Map<string, Blob>();
let generatedBytes = 0;

/** Inhalt einer großen Datei. `set` = groß (Messszenarien 1–6) oder klein (alle anderen). */
export function content(name: string, version: string | number, size: number): Blob {
  const seed = `${name}#${version}#${size}`;
  let b = cache.get(seed);
  if (!b) {
    const bytes = genBytes(seed, size);
    b = { bytes, sha: sha256(bytes), size };
    cache.set(seed, b);
    generatedBytes += size;
  }
  return b;
}

/** Summe aller verschiedenen erzeugten LFS-Inhalte dieses Laufs (für die Mengenbegrenzung bei GitHub). */
export function distinctGeneratedBytes(): number {
  return generatedBytes;
}

const MB = 1_000_000;
/** Große Fassungen für die Messszenarien: insgesamt 11,65 MB. */
export const BIG = {
  gehaeuse: (v: 1 | 2) => content('gehaeuse', `big-v${v}`, v === 1 ? 2 * MB : 2.1 * MB),
  deckel: (v: 1 | 2) => content('deckel', `big-v${v}`, v === 1 ? 1 * MB : 1.05 * MB),
  datenblatt: () => content('datenblatt', 'big-v1', 0.5 * MB),
  baugruppe: () => content('baugruppe', 'big-v1', 5 * MB),
};
/** Kleine Fassungen (0,2–0,3 MB) für alle anderen Szenarien. */
export const SMALL = {
  gehaeuse: (v: string | number) => content('gehaeuse', `s-${v}`, 300_000),
  deckel: (v: string | number) => content('deckel', `s-${v}`, 250_000),
  datenblatt: (v: string | number) => content('datenblatt', `s-${v}`, 200_000),
  extra: (name: string) => content(name, 's-1', 200_000),
};

// ---------------------------------------------------------------------------------------------
// Modell

/** ULID-artige ids mit festem Präfix: Art (E/R/K) + laufende Nummer. */
export function fid(kind: 'E' | 'R' | 'K', n: number): string {
  return `01JFA7M3K2${kind}${String(n).padStart(15, '0')}`;
}
/** ids für Objekte, die im Test auf Rechner A bzw. B neu entstehen (größer als alle Basis-ids). */
export function nid(machine: 'A' | 'B', kind: 'E' | 'R' | 'K', n: number): string {
  return `01JFB${machine === 'A' ? '1' : '2'}0000${kind}${String(n).padStart(15, '0')}`;
}

export function requirement(id: string, n: number, title: string, extra: Record<string, unknown> = {}): Obj {
  return {
    id,
    type: 'requirement',
    key: `REQ-${String(n).padStart(3, '0')}`,
    title,
    status: 'draft',
    props: { priority: 'must' },
    description: '',
    ...extra,
  } as Obj;
}
export function element(id: string, n: number, title: string, extra: Record<string, unknown> = {}): Obj {
  return { id, type: 'element', key: `EL-${String(n).padStart(3, '0')}`, title, status: 'draft', props: {}, description: '', ...extra } as Obj;
}
export function link(id: string, type: string, source: string, target: string): Obj {
  return { id, type, source, target };
}

/** Kleines Ausgangsmodell: 7 Elemente (ein Baum), 12 Anforderungen, 14 Verknüpfungen. */
export function baseModel(name = 'Versuchsprojekt'): Model {
  const titles = ['Gerät', 'Gehäuse', 'Elektronik', 'Deckel', 'Boden', 'Hauptplatine', 'Netzteil'];
  const elements = titles.map((t, i) => element(fid('E', i + 1), i + 1, t));
  const reqTitles = [
    'Schutzart IP54',
    'Betrieb von −10 °C bis +50 °C',
    'Masse höchstens 1,2 kg',
    'Versorgung 24 V DC',
    'Leistungsaufnahme unter 15 W',
    'Deckel ohne Werkzeug zu öffnen',
    'EMV nach EN 61000-6-2',
    'Status-LED sichtbar',
    'Befestigung auf Hutschiene',
    'Lebensdauer 10 Jahre',
    'RoHS-konform',
    'Seriennummer lesbar',
  ];
  const requirements = reqTitles.map((t, i) => requirement(fid('R', i + 1), i + 1, t));
  const contains: Array<[number, number]> = [
    [1, 2],
    [1, 3],
    [2, 4],
    [2, 5],
    [3, 6],
    [3, 7],
  ];
  const satisfies: Array<[number, number]> = [
    [2, 1],
    [2, 3],
    [4, 6],
    [6, 7],
    [6, 8],
    [7, 4],
    [7, 5],
    [5, 9],
  ];
  let k = 0;
  const links: Obj[] = [];
  for (const [p, c] of contains) links.push(link(fid('K', ++k), 'contains', fid('E', p), fid('E', c)));
  for (const [e, r] of satisfies) links.push(link(fid('K', ++k), 'satisfies', fid('E', e), fid('R', r)));
  return {
    project: { formatVersion: 1, name, counters: { REQ: requirements.length, EL: elements.length } },
    files: { elements, requirements, links },
  };
}

export function cloneModel(m: Model): Model {
  return structuredClone(m);
}

export function findObj(m: Model, file: string, id: string): Obj {
  const o = m.files[file]?.find((x) => x.id === id);
  if (!o) throw new Error(`Objekt ${id} fehlt in ${file}`);
  return o;
}

// ---------------------------------------------------------------------------------------------
// Projektordner

export const GITATTRIBUTES = [
  '# Von der App verwaltet.',
  '# Git führt nichts inhaltlich zusammen (-merge): bei beidseitiger Änderung bleiben die drei Stände stehen,',
  '# die App entscheidet. Textdateien werden als LF gespeichert.',
  '* text=auto eol=lf',
  '.platform/** text eol=lf -merge',
  'files/** -merge',
  '*.step filter=lfs diff=lfs -merge -text',
  '*.stp filter=lfs diff=lfs -merge -text',
  '*.stl filter=lfs diff=lfs -merge -text',
  '*.pdf filter=lfs diff=lfs -merge -text',
  '*.bin filter=lfs diff=lfs -merge -text',
  '',
].join('\n');

export const GITIGNORE = ['.DS_Store', 'Thumbs.db', 'desktop.ini', '~$*', '*.tmp', '.platform/local/', ''].join('\n');

export function boardText(version: number): string {
  const lines = ['(kicad_sch (version 20231120) (generator "spike")', '  (paper "A4")'];
  for (let i = 1; i <= 40; i++) lines.push(`  (symbol (lib_id "Device:R") (at ${10 * i} 50 0) (property "Value" "${i * (version === 1 ? 100 : 110)}"))`);
  lines.push(')');
  return lines.join('\n') + '\n';
}

export async function writeFileEnsured(file: string, data: Buffer | string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
}

export async function writeModel(dir: string, model: Model): Promise<Record<string, string>> {
  const texts = serializeModel(model);
  for (const [rel, text] of Object.entries(texts)) await writeFileEnsured(path.join(dir, rel), text);
  return texts;
}

export async function readModelFromDisk(dir: string): Promise<Model> {
  const texts: Record<string, string | undefined> = {};
  texts[PROJECT_FILE] = await fs.readFile(path.join(dir, PROJECT_FILE), 'utf8');
  for (const entry of await fs.readdir(path.join(dir, '.platform/data'))) {
    if (entry.endsWith('.jsonl')) texts[`.platform/data/${entry}`] = await fs.readFile(path.join(dir, '.platform/data', entry), 'utf8');
  }
  return parseModel(texts);
}

export { dataPath };
