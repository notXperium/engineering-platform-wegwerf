// Shared hooks between the React app and the benchmark driver (window.bench).
import type { GraphStore } from './store';

export const LOD_ZOOM = 0.45;

export interface FlowConfig {
  name: string;
  memoNodes: boolean; // memoized node components
  cachedDerive: boolean; // identity-preserving derivation of nodes/edges from the external store
  onlyVisible: boolean; // onlyRenderVisibleElements
  lod: boolean; // simplified nodes at small zoom (CSS class switch, no React re-render)
}

export const CONFIGS: Record<string, FlowConfig> = {
  standard: { name: 'standard', memoNodes: false, cachedDerive: false, onlyVisible: false, lod: false },
  memo: { name: 'memo', memoNodes: true, cachedDerive: true, onlyVisible: false, lod: false },
  lod: { name: 'lod', memoNodes: true, cachedDerive: true, onlyVisible: false, lod: true },
  optimized: { name: 'optimized', memoNodes: true, cachedDerive: true, onlyVisible: true, lod: true },
};

export const state = {
  store: null as GraphStore | null,
  lastChange: 0,
  ignoreViewport: false,
  toggleT0: 0,
  toggleDone: null as null | ((t: number) => void),
  // 'pair': one aggregated edge per directed pair of visible nodes (first measurement).
  // 'lifted': aggregated edges are drawn between the two sibling ancestors below the lowest common ancestor.
  edgeMode: 'pair' as 'pair' | 'lifted',
};

export function markChange() { state.lastChange = performance.now(); }

export function toggleFromNode(id: string, t0: number) {
  if (!state.store) return;
  state.toggleT0 = t0;
  state.store.toggle(id);
}
