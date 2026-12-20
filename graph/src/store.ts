// External ("controlled") state: model + view object live OUTSIDE React Flow.
// React Flow only receives derived nodes/edges and reports changes as events.
import type { Edge, Node, NodeChange } from '@xyflow/react';
import { state as bridgeState } from './bridge';
import {
  type Model, type ModelElement, type ViewObject, type XY, type WH,
  COLLAPSED_H, COLLAPSED_W, PAD, HEADER,
} from './model';

export interface RfState { selected?: boolean; dragging?: boolean; measured?: { width?: number; height?: number } }

export interface NodeData extends Record<string, unknown> {
  el: ModelElement;
  childCount: number;
  collapsed: boolean;
}
export type SysNode = Node<NodeData>;
export interface EdgeData extends Record<string, unknown> { count: number; aggregated: boolean }
export type SysEdge = Edge<EdgeData>;

export type OutEvent =
  | { type: 'move'; id: string; pos: XY; dragging: boolean }
  | { type: 'reparent'; id: string; from: string | null; to: string | null; pos: XY }
  | { type: 'toggle'; id: string; collapsed: boolean }
  | { type: 'resize'; id: string; size: WH }
  | { type: 'select'; id: string; selected: boolean }
  | { type: 'layout'; count: number };

export interface Snapshot {
  version: number;
  structureVersion: number; // changes on collapse / reparent / load (affects edges & node set)
  model: Model;
  view: ViewObject;
  rf: Map<string, RfState>;
}

export class GraphStore {
  private snap: Snapshot;
  private listeners = new Set<() => void>();
  eventCount = 0;
  eventLog: OutEvent[] = []; // last few events, to demonstrate the outward event stream
  onEvent?: (e: OutEvent) => void;

  constructor(model: Model, view: ViewObject) {
    this.snap = { version: 0, structureVersion: 0, model, view, rf: new Map() };
  }
  subscribe = (l: () => void) => { this.listeners.add(l); return () => this.listeners.delete(l); };
  getSnapshot = () => this.snap;

  private emit(e: OutEvent) {
    this.eventCount++;
    if (this.eventLog.length > 50) this.eventLog.shift();
    this.eventLog.push(e);
    this.onEvent?.(e);
  }
  private commit(structural: boolean) {
    const s = this.snap;
    this.snap = { ...s, version: s.version + 1, structureVersion: structural ? s.structureVersion + 1 : s.structureVersion };
    for (const l of this.listeners) l();
  }

  /** Apply React Flow change events to the external state. */
  applyNodeChanges = (changes: Iterable<NodeChange<SysNode>>) => {
    const { view, rf } = this.snap;
    let changed = false;
    for (const c of changes) {
      if (c.type === 'position') {
        if (c.position) { view.pos.set(c.id, { x: c.position.x, y: c.position.y }); this.emit({ type: 'move', id: c.id, pos: c.position, dragging: !!c.dragging }); }
        const prev = rf.get(c.id) ?? {};
        if (prev.dragging !== c.dragging) rf.set(c.id, { ...prev, dragging: c.dragging });
        changed = true;
      } else if (c.type === 'dimensions') {
        const prev = rf.get(c.id) ?? {};
        if (c.dimensions && (prev.measured?.width !== c.dimensions.width || prev.measured?.height !== c.dimensions.height)) {
          rf.set(c.id, { ...prev, measured: { width: c.dimensions.width, height: c.dimensions.height } });
          changed = true;
        }
      } else if (c.type === 'select') {
        const prev = rf.get(c.id) ?? {};
        if (prev.selected !== c.selected) { rf.set(c.id, { ...prev, selected: c.selected }); this.emit({ type: 'select', id: c.id, selected: c.selected }); changed = true; }
      }
      // 'remove' / 'add' / 'replace' are ignored: the model is the source of truth.
    }
    if (changed) this.commit(false);
  };

  toggle(id: string) {
    const { view } = this.snap;
    const collapsed = !view.collapsed.has(id);
    if (collapsed) view.collapsed.add(id); else view.collapsed.delete(id);
    this.emit({ type: 'toggle', id, collapsed });
    this.commit(true);
  }

  /** Move element to another subsystem (model change) and keep its absolute position (view change). */
  reparent(id: string, to: string | null, relPos: XY) {
    const { model, view } = this.snap;
    const el = model.elements.get(id)!;
    const from = el.parent;
    if (from === to) return;
    const fromList = model.children.get(from) ?? [];
    model.children.set(from, fromList.filter((k) => k !== id));
    const toList = model.children.get(to) ?? [];
    model.children.set(to, [...toList, id]);
    model.elements.set(id, { ...el, parent: to });
    view.pos.set(id, relPos);
    this.emit({ type: 'reparent', id, from, to, pos: relPos });
    if (to) this.growToFit(to);
    this.commit(true);
  }

  /** Grow subsystem (and its ancestors) so that all children fit. */
  growToFit(id: string) {
    const { model, view } = this.snap;
    let cur: string | null = id;
    while (cur) {
      if (view.collapsed.has(cur)) break;
      const kids = model.children.get(cur) ?? [];
      const sz = view.size.get(cur) ?? { w: COLLAPSED_W, h: COLLAPSED_H };
      let w = sz.w, h = sz.h;
      for (const k of kids) {
        const p = view.pos.get(k); if (!p) continue;
        const ks = nodeSize(this.snap, k);
        w = Math.max(w, p.x + ks.w + PAD);
        h = Math.max(h, p.y + ks.h + PAD);
      }
      if (w !== sz.w || h !== sz.h) { view.size.set(cur, { w, h }); this.emit({ type: 'resize', id: cur, size: { w, h } }); }
      cur = model.elements.get(cur)!.parent;
    }
  }

  fitParent(id: string) { this.growToFit(id); this.commit(false); }

  applyLayout(pos: Map<string, XY>, size: Map<string, WH>) {
    const { view } = this.snap;
    for (const [k, v] of pos) view.pos.set(k, v);
    for (const [k, v] of size) view.size.set(k, v);
    this.emit({ type: 'layout', count: pos.size });
    this.commit(true);
  }
}

export function nodeSize(s: Snapshot, id: string): WH {
  const el = s.model.elements.get(id)!;
  if (el.kind === 'subsystem') {
    if (s.view.collapsed.has(id)) return { w: COLLAPSED_W, h: COLLAPSED_H };
    return s.view.size.get(id)!;
  }
  const m = s.rf.get(id)?.measured;
  return { w: m?.width ?? 180, h: m?.height ?? 64 };
}

/** Visible representative of each element (nearest ancestor-or-self whose ancestors are all expanded). */
export function visibleRep(s: Snapshot): Map<string, string> {
  const rep = new Map<string, string>();
  const walk = (p: string | null, hiddenUnder: string | null) => {
    for (const k of s.model.children.get(p) ?? []) {
      const r = hiddenUnder ?? k;
      rep.set(k, r);
      walk(k, hiddenUnder ?? (s.view.collapsed.has(k) ? k : null));
    }
  };
  walk(null, null);
  return rep;
}

// ---------------------------------------------------------------- derivation

function buildNode(s: Snapshot, el: ModelElement, data: NodeData): SysNode {
  const id = el.id;
  const rfs = s.rf.get(id);
  const isSub = el.kind === 'subsystem';
  const collapsed = data.collapsed;
  const n: SysNode = {
    id,
    type: isSub ? (collapsed ? 'collapsed' : 'group') : 'element',
    position: s.view.pos.get(id)!,
    data,
    selected: rfs?.selected,
    dragging: rfs?.dragging,
    measured: rfs?.measured,
  };
  if (el.parent) n.parentId = el.parent;
  if (isSub && !collapsed) {
    const sz = s.view.size.get(id)!;
    n.width = sz.w; n.height = sz.h;
    n.dragHandle = '.sys-header';
  }
  return n;
}

/** Naive derivation: rebuilds every node and edge object on every change ("standard"). */
export function deriveNaive(s: Snapshot): { nodes: SysNode[]; edges: SysEdge[] } {
  const nodes: SysNode[] = [];
  const walk = (p: string | null) => {
    for (const k of s.model.children.get(p) ?? []) {
      const el = s.model.elements.get(k)!;
      const collapsed = s.view.collapsed.has(k);
      nodes.push(buildNode(s, el, { el, childCount: (s.model.children.get(k) ?? []).length, collapsed }));
      if (el.kind === 'subsystem' && !collapsed) walk(k);
    }
  };
  walk(null);
  return { nodes, edges: deriveEdges(s, visibleRep(s)) };
}

/** Lift both ends to the two sibling ancestors directly below their lowest common ancestor. */
export function liftToSiblings(model: Model, a: string, b: string): [string, string] {
  const chain = (id: string) => { const c: string[] = []; let x: string | null = id; while (x) { c.unshift(x); x = model.elements.get(x)!.parent; } return c; };
  const ca = chain(a), cb = chain(b);
  let i = 0;
  while (i < ca.length && i < cb.length && ca[i] === cb[i]) i++;
  if (i >= ca.length || i >= cb.length) return [a, b]; // one is an ancestor of the other
  return ca[i] < cb[i] ? [ca[i], cb[i]] : [cb[i], ca[i]];
}

function deriveEdges(s: Snapshot, rep: Map<string, string>): SysEdge[] {
  const out = new Map<string, SysEdge>();
  const lifted = bridgeState.edgeMode === 'lifted';
  for (const r of s.model.relations) {
    let a = rep.get(r.source), b = rep.get(r.target);
    if (!a || !b || a === b) continue;
    const aggregated = a !== r.source || b !== r.target;
    if (aggregated && lifted) [a, b] = liftToSiblings(s.model, a, b);
    const id = aggregated ? `agg:${a}->${b}` : r.id;
    const ex = out.get(id);
    if (ex) { ex.data!.count++; continue; }
    out.set(id, {
      id, source: a, target: b,
      data: { count: 1, aggregated },
      className: aggregated ? 'agg' : r.kind,
    });
  }
  return [...out.values()];
}

/**
 * Identity-preserving derivation ("optimized"): node objects are only recreated when their
 * inputs changed, edges only when the structure (collapse / reparent) changed.
 */
export function createCachedDeriver() {
  type Entry = { node: SysNode; pos: XY; size: WH | undefined; rfs: RfState | undefined; el: ModelElement; collapsed: boolean; childCount: number; parent: string | null };
  const cache = new Map<string, Entry>();
  let edgeCache: { sv: number; model: Model | null; edges: SysEdge[] } = { sv: -1, model: null, edges: [] };
  let lastNodes: SysNode[] = [];
  let lastVersion = -1;
  let lastSnap: Snapshot | null = null;
  return (s: Snapshot): { nodes: SysNode[]; edges: SysEdge[] } => {
    if (s === lastSnap) return { nodes: lastNodes, edges: edgeCache.edges };
    const nodes: SysNode[] = [];
    let anyChange = false;
    const walk = (p: string | null) => {
      for (const k of s.model.children.get(p) ?? []) {
        const el = s.model.elements.get(k)!;
        const collapsed = s.view.collapsed.has(k);
        const childCount = (s.model.children.get(k) ?? []).length;
        const pos = s.view.pos.get(k)!;
        const size = el.kind === 'subsystem' ? s.view.size.get(k) : undefined;
        const rfs = s.rf.get(k);
        const e = cache.get(k);
        if (e && e.pos === pos && e.size === size && e.rfs === rfs && e.el === el && e.collapsed === collapsed && e.childCount === childCount && e.parent === el.parent) {
          nodes.push(e.node);
        } else {
          const data = e && e.el === el && e.collapsed === collapsed && e.childCount === childCount ? e.node.data : { el, childCount, collapsed };
          const node = buildNode(s, el, data);
          cache.set(k, { node, pos, size, rfs, el, collapsed, childCount, parent: el.parent });
          nodes.push(node);
          anyChange = true;
        }
        if (el.kind === 'subsystem' && !collapsed) walk(k);
      }
    };
    walk(null);
    if (edgeCache.sv !== s.structureVersion || edgeCache.model !== s.model) {
      edgeCache = { sv: s.structureVersion, model: s.model, edges: deriveEdges(s, visibleRep(s)) };
    }
    if (!anyChange && nodes.length === lastNodes.length) {
      // keep array identity when nothing changed
      let same = true;
      for (let i = 0; i < nodes.length; i++) if (nodes[i] !== lastNodes[i]) { same = false; break; }
      if (same) { lastSnap = s; return { nodes: lastNodes, edges: edgeCache.edges } }
    }
    lastNodes = nodes;
    lastVersion = s.version;
    void lastVersion;
    lastSnap = s;
    return { nodes, edges: edgeCache.edges };
  };
}

export { HEADER, PAD };
