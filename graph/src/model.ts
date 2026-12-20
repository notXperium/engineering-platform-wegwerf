// Synthetic model + "view object" (positions/sizes/collapsed state kept separately from the model).
// Deterministic (seeded) so that every OS measures exactly the same graph.

export type ElementKind = 'subsystem' | 'element';
export type Status = 'ok' | 'warn' | 'error' | 'draft';

export interface ModelElement {
  id: string;
  kind: ElementKind;
  parent: string | null; // containment (model relation)
  title: string;
  code: string; // short code, rendered in monospace
  status: Status;
  info: string;
}

export interface ModelRelation {
  id: string;
  source: string;
  target: string;
  kind: 'interface' | 'relation';
}

export interface Model {
  elements: Map<string, ModelElement>;
  children: Map<string | null, string[]>; // ordered children per parent (null = root)
  relations: ModelRelation[];
}

export interface XY { x: number; y: number }
export interface WH { w: number; h: number }

export interface ViewObject {
  pos: Map<string, XY>; // position relative to (visible) parent
  size: Map<string, WH>; // expanded size of subsystems
  collapsed: Set<string>;
}

export const LEAF_W = 180;
export const LEAF_H = 64;
export const COLLAPSED_W = 200;
export const COLLAPSED_H = 72;
export const PAD = 16;
export const HEADER = 36;
export const GAP = 20;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = ['Pumpe', 'Ventil', 'Sensor', 'Regler', 'Motor', 'Netzteil', 'Steuerung', 'Filter', 'Kühlung', 'Antrieb', 'Gehäuse', 'Display', 'Bus', 'Schnittstelle', 'Speicher', 'Wandler'];
const STATUS: Status[] = ['ok', 'ok', 'ok', 'warn', 'error', 'draft'];

export interface GeneratedInfo {
  total: number;
  leaves: number;
  subsystems: number;
  depth: number;
  targetSubsystem: string; // subsystem with exactly 20 children (for drag/collapse tests)
  otherSubsystem: string; // another low-level subsystem (reparent target)
  targetLeaf: string;
}

/**
 * Tree: top subsystem -> mid subsystem -> low subsystem -> element  (depth 4)
 * Exactly `total` elements (subsystems + elements). Relations ~ 1.5 x total between elements.
 */
export function generateModel(total: number, seed = 42): { model: Model; info: GeneratedInfo } {
  const r = rng(seed + total);
  // plan low-level group sizes until total reached
  const lowSizes: number[] = [];
  let leaves = 0;
  const count = () => {
    const lows = lowSizes.length;
    const mids = Math.ceil(lows / 4);
    const tops = Math.ceil(mids / 3);
    return leaves + lows + mids + tops;
  };
  while (count() < total) {
    const s = lowSizes.length === 0 ? 20 : 12 + Math.floor(r() * 9); // 12..20
    lowSizes.push(s);
    leaves += s;
  }
  // trim leaves from the last groups to hit total exactly
  while (count() > total) {
    const i = lowSizes.length - 1;
    if (lowSizes[i] > 2 && i > 0) { lowSizes[i]--; leaves--; }
    else { leaves -= lowSizes.pop()!; }
  }
  // if trimming whole groups undershot, add leaves to the last group
  while (count() < total) { lowSizes[lowSizes.length - 1]++; leaves++; }

  const elements = new Map<string, ModelElement>();
  const children = new Map<string | null, string[]>();
  const add = (e: ModelElement) => {
    elements.set(e.id, e);
    const list = children.get(e.parent) ?? [];
    list.push(e.id);
    children.set(e.parent, list);
  };
  const mk = (id: string, kind: ElementKind, parent: string | null, n: number): ModelElement => ({
    id, kind, parent,
    title: `${kind === 'subsystem' ? 'Subsystem ' : ''}${WORDS[n % WORDS.length]} ${n}`,
    code: `${kind === 'subsystem' ? 'SS' : 'EL'}-${String(n).padStart(4, '0')}`,
    status: STATUS[Math.floor(r() * STATUS.length)],
    info: kind === 'subsystem' ? 'Baugruppe' : `Typ ${String.fromCharCode(65 + (n % 6))} · Rev ${1 + (n % 4)}`,
  });

  const lows = lowSizes.length;
  const mids = Math.ceil(lows / 4);
  const tops = Math.ceil(mids / 3);
  let n = 0;
  const topIds: string[] = [];
  for (let t = 0; t < tops; t++) { const id = `t${t}`; topIds.push(id); add(mk(id, 'subsystem', null, n++)); }
  const midIds: string[] = [];
  for (let m = 0; m < mids; m++) { const id = `m${m}`; midIds.push(id); add(mk(id, 'subsystem', topIds[Math.floor(m / 3)], n++)); }
  const lowIds: string[] = [];
  const leafGroups: string[][] = [];
  for (let l = 0; l < lows; l++) {
    const id = `l${l}`; lowIds.push(id); add(mk(id, 'subsystem', midIds[Math.floor(l / 4)], n++));
    const g: string[] = [];
    for (let k = 0; k < lowSizes[l]; k++) { const eid = `e${l}_${k}`; g.push(eid); add(mk(eid, 'element', id, n++)); }
    leafGroups.push(g);
  }

  // relations
  const relations: ModelRelation[] = [];
  const seen = new Set<string>();
  const E = Math.round(total * 1.5);
  const allLeaves = leafGroups.flat();
  const leafLow = new Map<string, number>();
  leafGroups.forEach((g, i) => g.forEach((e) => leafLow.set(e, i)));
  let guard = 0;
  while (relations.length < E && guard++ < E * 20) {
    const a = allLeaves[Math.floor(r() * allLeaves.length)];
    const la = leafLow.get(a)!;
    const p = r();
    let b: string;
    if (p < 0.55) { const g = leafGroups[la]; b = g[Math.floor(r() * g.length)]; }
    else if (p < 0.8) { const base = Math.floor(la / 4) * 4; const lb = Math.min(lows - 1, base + Math.floor(r() * 4)); const g = leafGroups[lb]; b = g[Math.floor(r() * g.length)]; }
    else { b = allLeaves[Math.floor(r() * allLeaves.length)]; }
    if (a === b) continue;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    relations.push({ id: `r${relations.length}`, source: a, target: b, kind: r() < 0.6 ? 'interface' : 'relation' });
  }

  const info: GeneratedInfo = {
    total: elements.size,
    leaves,
    subsystems: tops + mids + lows,
    depth: 4,
    targetSubsystem: lowIds[0],
    otherSubsystem: lowIds[Math.min(1, lowIds.length - 1)],
    targetLeaf: leafGroups[0][6],
  };
  return { model: { elements, children, relations }, info };
}

/** Simple deterministic grid layout (bottom-up sizes), used as initial "view object" (no ELK). */
export function gridLayout(model: Model, collapsed: Set<string>, view?: ViewObject): ViewObject {
  const pos = new Map<string, XY>();
  const size = new Map<string, WH>();
  const sizeOf = (id: string): WH => {
    const el = model.elements.get(id)!;
    if (el.kind === 'element') return { w: LEAF_W, h: LEAF_H };
    if (collapsed.has(id)) {
      // still compute expanded size for later expansion
      layoutChildren(id);
      return { w: COLLAPSED_W, h: COLLAPSED_H };
    }
    return layoutChildren(id);
  };
  const layoutChildren = (id: string): WH => {
    const kids = model.children.get(id) ?? [];
    const sizes = kids.map(sizeOf);
    const cols = Math.max(1, Math.ceil(Math.sqrt(kids.length * 0.8)));
    let x = PAD, y = HEADER, rowH = 0, maxW = 0;
    kids.forEach((k, i) => {
      if (i > 0 && i % cols === 0) { x = PAD; y += rowH + GAP; rowH = 0; }
      pos.set(k, { x, y });
      x += sizes[i].w + GAP;
      rowH = Math.max(rowH, sizes[i].h);
      maxW = Math.max(maxW, x - GAP + PAD);
    });
    const wh = { w: Math.max(maxW, COLLAPSED_W + 2 * PAD), h: y + rowH + PAD };
    size.set(id, wh);
    return wh;
  };
  const roots = model.children.get(null) ?? [];
  const rootSizes = roots.map(sizeOf);
  const cols = Math.max(1, Math.ceil(Math.sqrt(roots.length)));
  let x = 0, y = 0, rowH = 0;
  roots.forEach((k, i) => {
    if (i > 0 && i % cols === 0) { x = 0; y += rowH + 60; rowH = 0; }
    pos.set(k, { x, y });
    x += rootSizes[i].w + 60;
    rowH = Math.max(rowH, rootSizes[i].h);
  });
  return { pos, size, collapsed: new Set(view?.collapsed ?? collapsed) };
}

/** Realistic scenario: collapse subsystems until ~targetVisible nodes are visible. */
export function collapseForRealistic(model: Model, info: GeneratedInfo, targetVisible = 150): Set<string> {
  const collapsed = new Set<string>();
  const subs = [...model.elements.values()].filter((e) => e.kind === 'subsystem');
  // collapse all mids and lows
  for (const s of subs) if (s.id.startsWith('m') || s.id.startsWith('l')) collapsed.add(s.id);
  const visibleCount = () => countVisible(model, collapsed);
  // expand mids in order until target is near
  const mids = subs.filter((s) => s.id.startsWith('m'));
  // always expand the mid containing the target subsystem and the target subsystem itself
  const targetMid = model.elements.get(info.targetSubsystem)!.parent!;
  collapsed.delete(targetMid);
  collapsed.delete(info.targetSubsystem);
  for (const m of mids) {
    if (visibleCount() >= targetVisible) break;
    collapsed.delete(m.id);
  }
  return collapsed;
}

export function countVisible(model: Model, collapsed: Set<string>): number {
  let c = 0;
  const walk = (p: string | null) => {
    for (const k of model.children.get(p) ?? []) {
      c++;
      if (!collapsed.has(k)) walk(k);
    }
  };
  walk(null);
  return c;
}
