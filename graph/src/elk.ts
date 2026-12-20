// ELK layout for the nested (visible) graph. Runs in a Web Worker (elk-worker.min.js).
import ELK from 'elkjs/lib/elk-api.js';
import type { ElkNode, ElkExtendedEdge } from 'elkjs/lib/elk-api';
import type { Snapshot } from './store';
import { nodeSize, visibleRep, liftToSiblings } from './store';
import { state as bridgeState } from './bridge';
import type { XY, WH } from './model';
import { HEADER, PAD } from './model';

let elkWorker: InstanceType<typeof ELK> | null = null;
export function getElk() {
  if (!elkWorker) elkWorker = new ELK({ workerFactory: () => new Worker('./elk-worker.min.js') });
  return elkWorker;
}

export function resetElk() { try { elkWorker?.terminateWorker(); } catch { /* ignore */ } elkWorker = null; }

export const ELK_ROOT_OPTIONS: Record<string, string> = {
  'elk.algorithm': 'layered',
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.direction': 'RIGHT',
  'elk.spacing.nodeNode': '24',
  'elk.layered.spacing.nodeNodeBetweenLayers': '40',
  'elk.layered.spacing.edgeNodeBetweenLayers': '16',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  'elk.aspectRatio': '1.6',
};
const GROUP_OPTIONS: Record<string, string> = {
  'elk.padding': `[top=${HEADER + 8},left=${PAD},bottom=${PAD},right=${PAD}]`,
};

export function toElkGraph(s: Snapshot): { graph: ElkNode; nodeCount: number; edgeCount: number } {
  const elkNodes = new Map<string, ElkNode>();
  const parentOf = new Map<string, string | null>();
  let nodeCount = 0;
  const build = (id: string): ElkNode => {
    const el = s.model.elements.get(id)!;
    nodeCount++;
    if (el.kind === 'subsystem' && !s.view.collapsed.has(id)) {
      const n: ElkNode = { id, layoutOptions: GROUP_OPTIONS, children: [], edges: [] };
      for (const k of s.model.children.get(id) ?? []) { parentOf.set(k, id); n.children!.push(build(k)); }
      elkNodes.set(id, n);
      return n;
    }
    const sz = nodeSize(s, id);
    const n: ElkNode = { id, width: sz.w, height: sz.h };
    elkNodes.set(id, n);
    return n;
  };
  const root: ElkNode = { id: '__root', layoutOptions: ELK_ROOT_OPTIONS, children: [], edges: [] };
  for (const k of s.model.children.get(null) ?? []) { parentOf.set(k, null); root.children!.push(build(k)); }

  // edges (visible / aggregated), each placed in the lowest common ancestor container
  const rep = visibleRep(s);
  const seen = new Set<string>();
  const ancestors = (id: string) => { const a: (string | null)[] = []; let c: string | null = parentOf.get(id) ?? null; while (c) { a.push(c); c = parentOf.get(c) ?? null; } a.push(null); return a; };
  let edgeCount = 0;
  for (const r of s.model.relations) {
    let a = rep.get(r.source)!, b = rep.get(r.target)!;
    if (a === b) continue;
    if (bridgeState.edgeMode === 'lifted' && (a !== r.source || b !== r.target)) [a, b] = liftToSiblings(s.model, a, b);
    const key = `${a}->${b}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const aa = ancestors(a); const bb = new Set(ancestors(b));
    // an edge from a node to its own descendant/ancestor: container is the ancestor's parent chain
    let lca: string | null = null;
    for (const x of aa) if (bb.has(x) && x !== a && x !== b) { lca = x; break; }
    const container = lca ? elkNodes.get(lca)! : root;
    const e: ElkExtendedEdge = { id: `elk_${key}`, sources: [a], targets: [b] };
    container.edges!.push(e);
    edgeCount++;
  }
  return { graph: root, nodeCount, edgeCount };
}

export function fromElk(result: ElkNode): { pos: Map<string, XY>; size: Map<string, WH> } {
  const pos = new Map<string, XY>();
  const size = new Map<string, WH>();
  const walk = (n: ElkNode) => {
    for (const c of n.children ?? []) {
      pos.set(c.id, { x: c.x ?? 0, y: c.y ?? 0 }); // ELK coordinates are relative to the parent
      if (Array.isArray(c.children)) size.set(c.id, { w: c.width ?? 0, h: c.height ?? 0 });
      walk(c);
    }
  };
  walk(result);
  return { pos, size };
}
