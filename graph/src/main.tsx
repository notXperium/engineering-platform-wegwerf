import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ReactFlow, ReactFlowProvider, Background, BackgroundVariant, useReactFlow, useReactFlowStoreApi,
  type NodeMouseHandler, type OnNodeDrag, type Viewport, type ReactFlowInstance,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './style.css';

import { generateModel, gridLayout, collapseForRealistic, countVisible, HEADER, PAD, type GeneratedInfo } from './model';
import { GraphStore, createCachedDeriver, deriveNaive, type SysNode, type SysEdge } from './store';
import { nodeTypesMemo, nodeTypesStandard } from './nodes';
import { CONFIGS, LOD_ZOOM, state, markChange, type FlowConfig } from './bridge';
import { getElk, resetElk, toElkGraph, fromElk } from './elk';

type StoresApi = ReturnType<typeof useReactFlowStoreApi<SysNode, SysEdge>>;
const runtime = {
  rf: null as ReactFlowInstance<SysNode, SysEdge> | null,
  stores: null as StoresApi | null,
  info: null as GeneratedInfo | null,
  config: CONFIGS.optimized as FlowConfig,
  wrap: null as HTMLDivElement | null,
};

// ------------------------------------------------------------------ Flow
function FlowInner({ store, config }: { store: GraphStore; config: FlowConfig }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const deriver = useMemo(() => (config.cachedDerive ? createCachedDeriver() : deriveNaive), [config]);
  const { nodes, edges } = useMemo(() => deriver(snap), [deriver, snap]);
  const rf = useReactFlow<SysNode, SysEdge>();
  const stores = useReactFlowStoreApi<SysNode, SysEdge>();
  const wrapRef = useRef<HTMLDivElement>(null);
  runtime.rf = rf; runtime.stores = stores;

  useEffect(() => {
    const unsubs = [stores.nodesStore.subscribe(markChange), stores.edgesStore.subscribe(markChange), stores.viewportStore.subscribe(() => { if (!state.ignoreViewport) markChange(); }), store.subscribe(markChange)];
    runtime.wrap = wrapRef.current;
    return () => unsubs.forEach((u) => u());
  }, [stores, store]);

  const onMove = useCallback((_: unknown, vp: Viewport) => {
    if (!config.lod || !wrapRef.current) return;
    const low = vp.zoom < LOD_ZOOM;
    if (wrapRef.current.classList.contains('lod-low') !== low) wrapRef.current.classList.toggle('lod-low', low);
  }, [config]);

  const onNodeDragStop: OnNodeDrag<SysNode> = useCallback((event, node) => {
    const s = store.getSnapshot();
    const lookup = stores.nodesStore.getState().nodeLookup;
    const me = event as MouseEvent;
    const p = rf.screenToFlowPosition({ x: me.clientX, y: me.clientY });
    const isDesc = (cand: string, anc: string) => { let c: string | null = cand; while (c) { if (c === anc) return true; c = s.model.elements.get(c)?.parent ?? null; } return false; };
    const depth = (id: string) => { let d = 0; let c = s.model.elements.get(id)?.parent ?? null; while (c) { d++; c = s.model.elements.get(c)?.parent ?? null; } return d; };
    let best: string | null = null; let bestDepth = -1;
    for (const [id, n] of lookup) {
      if (n.type !== 'group' && n.type !== 'collapsed') continue;
      if (isDesc(id, node.id)) continue;
      const { x, y } = n.internals.positionAbsolute;
      const w = n.measured.width ?? n.width ?? 0, h = n.measured.height ?? n.height ?? 0;
      if (p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h) {
        const d = depth(id);
        if (d > bestDepth) { best = id; bestDepth = d; }
      }
    }
    const cur = s.model.elements.get(node.id)!.parent;
    const self = lookup.get(node.id)!;
    const abs = self.internals.positionAbsolute;
    if (best === cur) { if (cur) store.fitParent(cur); return; }
    let rel = { x: abs.x, y: abs.y };
    if (best) {
      if (s.view.collapsed.has(best)) rel = { x: PAD, y: HEADER };
      else { const pa = lookup.get(best)!.internals.positionAbsolute; rel = { x: abs.x - pa.x, y: abs.y - pa.y }; }
    }
    store.reparent(node.id, best, rel);
  }, [store, stores, rf]);

  const onNodeDoubleClick: NodeMouseHandler<SysNode> = useCallback((event, node) => {
    if (node.type === 'group' || node.type === 'collapsed') { state.toggleT0 = event.timeStamp; store.toggle(node.id); }
  }, [store]);

  return (
    <div ref={wrapRef} className={`flow-wrap cfg-${config.name}`}>
      <ReactFlow<SysNode, SysEdge>
        nodes={nodes}
        edges={edges}
        nodeTypes={config.memoNodes ? nodeTypesMemo : nodeTypesStandard}
        onNodesChange={store.applyNodeChanges}
        onNodeDragStop={onNodeDragStop}
        onNodeDoubleClick={onNodeDoubleClick}
        onMove={onMove}
        onInit={(inst) => { runtime.rf = inst; }}
        onlyRenderVisibleElements={config.onlyVisible}
        minZoom={0.02}
        maxZoom={2}
        fitView
        fitViewOptions={{ padding: 0.06 }}
        zoomOnDoubleClick={false}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={24} />
      </ReactFlow>
    </div>
  );
}

let setApp: (a: { key: number; store: GraphStore; config: FlowConfig } | null) => void = () => {};
function App() {
  const [app, _setApp] = useState<{ key: number; store: GraphStore; config: FlowConfig } | null>(null);
  setApp = _setApp;
  if (!app) return <div className="empty">bereit</div>;
  return (
    <ReactFlowProvider key={app.key}>
      <FlowInner store={app.store} config={app.config} />
    </ReactFlowProvider>
  );
}

// ------------------------------------------------------------------ bench API
const raf = () => new Promise<number>((r) => requestAnimationFrame(r));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function allRenderedVisible(): boolean {
  const els = document.querySelectorAll<HTMLElement>('.react-flow__node');
  for (const el of els) if (el.style.visibility === 'hidden') return false;
  return els.length > 0;
}

/** Wait until React Flow has committed and measured everything; returns the rAF time of the first stable frame. */
async function waitStable(timeoutMs = 60000): Promise<number> {
  const start = performance.now();
  let seen = -1; let candidate = 0; let quiet = 0;
  while (performance.now() - start < timeoutMs) {
    const t = await raf();
    const ok = allRenderedVisible();
    if (ok && state.lastChange === seen) {
      if (quiet === 0) candidate = t;
      quiet++;
      if (quiet >= 3) return candidate;
    } else { quiet = 0; seen = state.lastChange; }
  }
  return -1;
}

let frameTimes: number[] = [];
let recording = false;
let loafs: { duration: number; blocking: number; script: number; layout: number; render: number }[] = [];
const loop = (t: number) => { if (recording) frameTimes.push(t); requestAnimationFrame(loop); };
requestAnimationFrame(loop);
try {
  new PerformanceObserver((list) => {
    if (!recording) return;
    for (const e of list.getEntries() as any[]) {
      const scripts = (e.scripts ?? []).reduce((a: number, s: any) => a + s.duration, 0);
      const render = e.renderStart ? e.startTime + e.duration - e.renderStart : 0;
      const layout = e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0;
      loafs.push({ duration: e.duration, blocking: e.blockingDuration ?? 0, script: scripts, layout, render });
    }
  }).observe({ type: 'long-animation-frame', buffered: false });
} catch { /* not supported */ }

function pct(arr: number[], p: number) {
  if (!arr.length) return NaN;
  const a = [...arr].sort((x, y) => x - y);
  const i = Math.min(a.length - 1, Math.max(0, Math.ceil((p / 100) * a.length) - 1));
  return a[i];
}

function domCounts() {
  return { nodes: document.querySelectorAll('.react-flow__node').length, edges: document.querySelectorAll('.react-flow__edge').length, all: document.getElementsByTagName('*').length };
}

const bench = {
  configs: CONFIGS,
  async load(stage: number | 'realistic' | 'realistic-lifted', configName: string) {
    setApp(null);
    await raf(); await raf();
    const t0g = performance.now();
    const realistic = typeof stage === 'string';
    state.edgeMode = stage === 'realistic-lifted' ? 'lifted' : 'pair';
    const total = realistic ? 5000 : stage;
    const { model, info } = generateModel(total);
    const collapsed = realistic ? collapseForRealistic(model, info, 150) : new Set<string>();
    const view = gridLayout(model, collapsed);
    const store = new GraphStore(model, view);
    const genMs = performance.now() - t0g;
    state.store = store; runtime.info = info; runtime.config = CONFIGS[configName];
    (window as any).gc?.();
    await raf();
    const t0 = performance.now();
    setApp({ key: Math.random(), store, config: CONFIGS[configName] });
    const t1 = await waitStable();
    const s = store.getSnapshot();
    return {
      stage, config: configName, genMs, firstRenderMs: t1 - t0,
      modelElements: info.total, visibleNodes: countVisible(model, collapsed), relations: model.relations.length,
      rfNodes: runtime.stores!.nodesStore.getState().nodes.length, rfEdges: runtime.stores!.edgesStore.getState().edges.length,
      dom: domCounts(), zoom: runtime.rf!.getViewport().zoom, version: s.version, info,
    };
  },
  async fit() {
    runtime.rf!.fitView({ padding: 0.06 });
    await waitStable();
    return runtime.rf!.getViewport();
  },
  /** Screen points (client coordinates) for the input driver; each is verified with elementFromPoint. */
  debugAt(x: number, y: number) { const el = document.elementFromPoint(x, y); return el ? `${el.tagName}.${el.className}` : null; },
  points() {
    const info = runtime.info!;
    const res: Record<string, { x: number; y: number; ok: boolean; what?: string } | null> = {};
    // pane point (empty canvas), preferring points near the window border
    let pane = null as null | { x: number; y: number; ok: boolean };
    const W = window.innerWidth, H = window.innerHeight;
    const cands: [number, number][] = [];
    for (let x = 6; x < W; x += 12) for (let y = 6; y < H; y += 12) cands.push([x, y]);
    cands.sort((a, b) => Math.min(a[0], W - a[0], a[1], H - a[1]) - Math.min(b[0], W - b[0], b[1], H - b[1]) || Math.abs(a[1] - H / 2) - Math.abs(b[1] - H / 2));
    for (const [x, y] of cands) {
      const el = document.elementFromPoint(x, y);
      if (el && el.classList.contains('react-flow__pane')) { pane = { x, y, ok: true }; break; }
    }
    res.pane = pane;
    const vp = runtime.rf!.getViewport();
    const lookup = runtime.stores!.nodesStore.getState().nodeLookup;
    const nodeAt = (x: number, y: number) => (document.elementFromPoint(x, y)?.closest('.react-flow__node') as HTMLElement | null)?.dataset.id;
    const leaf = lookup.get(info.targetLeaf);
    if (leaf) {
      const a = leaf.internals.positionAbsolute;
      const x = Math.round(a.x * vp.zoom + vp.x + (leaf.measured.width ?? 180) * vp.zoom / 2);
      const y = Math.round(a.y * vp.zoom + vp.y + (leaf.measured.height ?? 64) * vp.zoom / 2);
      res.leaf = { x, y, ok: nodeAt(x, y) === info.targetLeaf, what: nodeAt(x, y) };
    }
    const g = lookup.get(info.targetSubsystem);
    if (g) {
      const a = g.internals.positionAbsolute;
      const hx = Math.round((a.x + 120) * vp.zoom + vp.x);
      const hy = Math.round((a.y + 18) * vp.zoom + vp.y);
      const el = document.elementFromPoint(hx, hy);
      res.groupHeader = { x: hx, y: hy, ok: nodeAt(hx, hy) === info.targetSubsystem && !!el?.closest('.sys-header'), what: nodeAt(hx, hy) };
    }
    return { ...res, zoom: vp.zoom, targetSubsystem: info.targetSubsystem, targetLeaf: info.targetLeaf, otherSubsystem: info.otherSubsystem };
  },
  startFrames() { frameTimes = []; loafs = []; recording = true; performance.mark('bench-start'); },
  stopFrames() {
    recording = false;
    performance.mark('bench-stop');
    const ft = frameTimes;
    const d: number[] = [];
    for (let i = 1; i < ft.length; i++) d.push(ft[i] - ft[i - 1]);
    const dur = ft.length > 1 ? ft[ft.length - 1] - ft[0] : 0;
    const sum = (k: keyof (typeof loafs)[number]) => loafs.reduce((a, l) => a + l[k], 0);
    return {
      frames: d.length, durationMs: dur, fps: d.length ? (d.length * 1000) / dur : 0,
      median: pct(d, 50), p95: pct(d, 95), max: d.length ? Math.max(...d) : NaN, mean: d.length ? d.reduce((a, b) => a + b, 0) / d.length : NaN,
      over33: d.filter((x) => x > 33.4).length, over50: d.filter((x) => x > 50).length,
      loaf: { count: loafs.length, totalMs: sum('duration'), scriptMs: sum('script'), styleLayoutMs: sum('layout'), renderMs: sum('render'), blockingMs: sum('blocking') },
      dom: domCounts(),
    };
  },
  /** Arm the toggle timer; resolves with time from the input event to the first stable frame. */
  async waitToggle(timeoutMs = 30000) {
    const start = performance.now();
    while (state.toggleT0 === 0 && performance.now() - start < timeoutMs) await raf();
    if (state.toggleT0 === 0) return { ok: false };
    const t0 = state.toggleT0; state.toggleT0 = 0;
    const t1 = await waitStable();
    return { ok: true, ms: t1 - t0, collapsed: state.store!.getSnapshot().view.collapsed.has(runtime.info!.targetSubsystem), rfNodes: runtime.stores!.nodesStore.getState().nodes.length, rfEdges: runtime.stores!.edgesStore.getState().edges.length, dom: domCounts() };
  },
  resetToggle() { state.toggleT0 = 0; },
  isCollapsed(id?: string) { return state.store!.getSnapshot().view.collapsed.has(id ?? runtime.info!.targetSubsystem); },
  /** ELK in the worker; resolves when the new layout is on screen. */
  async layout(opts: { fit?: boolean; timeoutMs?: number } = {}) {
    const s = state.store!.getSnapshot();
    const t0 = performance.now();
    const { graph, nodeCount, edgeCount } = toElkGraph(s);
    const t1 = performance.now();
    let res;
    const timeoutMs = opts.timeoutMs ?? 30000;
    try {
      res = await Promise.race([getElk().layout(graph), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs))]);
    } catch (e) {
      resetElk(); // terminate the busy worker
      return { ok: false, error: String(e), timedOut: String(e).includes('timeout'), timeoutMs, nodeCount, edgeCount, elkMs: performance.now() - t1 };
    }
    const t2 = performance.now();
    const { pos, size } = fromElk(res);
    state.ignoreViewport = true; // the user may keep panning while the layout is applied
    state.store!.applyLayout(pos, size);
    const t3 = await waitStable();
    state.ignoreViewport = false;
    if (opts.fit) await bench.fit();
    return { ok: true, nodeCount, edgeCount, buildMs: t1 - t0, elkMs: t2 - t1, applyRenderMs: t3 - t2, totalMs: t3 - t0, width: res.width, height: res.height, quality: layoutQuality() };
  },
  /** Same layout on the main thread (elk.bundled.js), only to show the blocking effect. */
  async layoutMainThread() {
    if (!(window as any).ELK) {
      await new Promise<void>((resolve, reject) => { const sc = document.createElement('script'); sc.src = './elk.bundled.js'; sc.onload = () => resolve(); sc.onerror = reject; document.head.appendChild(sc); });
    }
    const ELKCls = (window as any).ELK;
    const elk = new ELKCls();
    const { graph } = toElkGraph(state.store!.getSnapshot());
    const t0 = performance.now();
    await elk.layout(graph);
    return { elkMs: performance.now() - t0 };
  },
  async elkWarmup() {
    const t0 = performance.now();
    await getElk().layout({ id: 'w', children: [{ id: 'a', width: 10, height: 10 }, { id: 'b', width: 10, height: 10 }], edges: [{ id: 'e', sources: ['a'], targets: ['b'] }] });
    return { coldStartMs: performance.now() - t0 };
  },
  memory() {
    const m = (performance as any).memory;
    return m ? { usedJSHeap: m.usedJSHeapSize, totalJSHeap: m.totalJSHeapSize } : null;
  },
  /** Functional checks (feasibility): parents, nesting, collapse rerouting. */
  state() {
    const s = state.store!.getSnapshot();
    const info = runtime.info!;
    const lookup = runtime.stores!.nodesStore.getState().nodeLookup;
    const abs = (id: string) => lookup.get(id)?.internals.positionAbsolute;
    return {
      leafParent: s.model.elements.get(info.targetLeaf)!.parent,
      leafAbs: abs(info.targetLeaf), leafRel: s.view.pos.get(info.targetLeaf),
      otherSize: s.view.size.get(info.otherSubsystem),
      eventCount: state.store!.eventCount, lastEvents: state.store!.eventLog.slice(-5),
      rfNodes: runtime.stores!.nodesStore.getState().nodes.length, rfEdges: runtime.stores!.edgesStore.getState().edges.length,
      aggEdges: runtime.stores!.edgesStore.getState().edges.filter((e) => e.data?.aggregated).length,
      crossEdges: crossEdges(),
    };
  },
  pointsFor(id: string, where: 'center' | 'header' = 'center') {
    const vp = runtime.rf!.getViewport();
    const n = runtime.stores!.nodesStore.getState().nodeLookup.get(id);
    if (!n) return null;
    const a = n.internals.positionAbsolute;
    const w = n.measured.width ?? n.width ?? 0, h = n.measured.height ?? n.height ?? 0;
    const fx = where === 'header' ? a.x + Math.min(120, w / 2) : a.x + w / 2;
    const fy = where === 'header' ? a.y + 18 : a.y + h / 2;
    return { x: Math.round(fx * vp.zoom + vp.x), y: Math.round(fy * vp.zoom + vp.y), zoom: vp.zoom };
  },
  async zoomTo(id: string, zoom = 1) {
    const n = runtime.stores!.nodesStore.getState().nodeLookup.get(id)!;
    const a = n.internals.positionAbsolute;
    runtime.rf!.setCenter(a.x + (n.measured.width ?? 0) / 2, a.y + (n.measured.height ?? 0) / 2, { zoom });
    await waitStable();
  },
  waitStable,
  parentOf(id: string) {
    const s = state.store!.getSnapshot();
    const kids = s.model.children.get(id) ?? [];
    return { parent: s.model.elements.get(id)!.parent, children: kids.length, firstChildRel: kids.length ? s.view.pos.get(kids[0]) : null };
  },
  bodyPoint(id: string) {
    // a point inside the subsystem's padding (bottom-right corner), not on a child
    const vp = runtime.rf!.getViewport();
    const n = runtime.stores!.nodesStore.getState().nodeLookup.get(id);
    if (!n) return null;
    const a = n.internals.positionAbsolute;
    const w = n.measured.width ?? n.width ?? 0, h = n.measured.height ?? n.height ?? 0;
    const x = Math.round((a.x + w - 8) * vp.zoom + vp.x), y = Math.round((a.y + h - 8) * vp.zoom + vp.y);
    const el = document.elementFromPoint(x, y);
    return { x, y, under: (el?.closest('.react-flow__node') as HTMLElement | null)?.dataset.id ?? el?.className };
  },
  danglingEdges() {
    const ids = new Set(runtime.stores!.nodesStore.getState().nodes.map((n) => n.id));
    return runtime.stores!.edgesStore.getState().edges.filter((e) => !ids.has(e.source) || !ids.has(e.target)).length;
  },
  viewport() { return runtime.rf!.getViewport(); },
  lodActive() { return runtime.wrap?.classList.contains('lod-low') ?? false; },
};

function crossEdges() {
  const s = state.store!.getSnapshot();
  let n = 0;
  for (const e of runtime.stores!.edgesStore.getState().edges) {
    const a = s.model.elements.get(e.source)?.parent, b = s.model.elements.get(e.target)?.parent;
    if (a !== b) n++;
  }
  return n;
}

function layoutQuality() {
  // overlaps between siblings after layout (should be 0) and whether children are inside their parents
  const s = state.store!.getSnapshot();
  const lookup = runtime.stores!.nodesStore.getState().nodeLookup;
  let overlaps = 0, outside = 0, checked = 0;
  const byParent = new Map<string, string[]>();
  for (const [id, n] of lookup) { const p = n.parentId ?? '__root'; (byParent.get(p) ?? byParent.set(p, []).get(p)!).push(id); }
  const rect = (id: string) => { const n = lookup.get(id)!; return { x: n.position.x, y: n.position.y, w: n.measured.width ?? n.width ?? 0, h: n.measured.height ?? n.height ?? 0 }; };
  for (const [p, kids] of byParent) {
    const rs = kids.map(rect);
    if (p !== '__root') {
      const pr = rect(p);
      for (const r of rs) { checked++; if (r.x < 0 || r.y < 0 || r.x + r.w > pr.w + 0.5 || r.y + r.h > pr.h + 0.5) outside++; }
    }
    if (rs.length < 400) for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) {
      const a = rs[i], b = rs[j];
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) overlaps++;
    }
  }
  void s;
  return { overlaps, outside, checked };
}

(window as any).bench = bench;
createRoot(document.getElementById('root')!).render(<App />);
