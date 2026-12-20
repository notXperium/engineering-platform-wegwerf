// Analyses a Chromium trace (contentTracing) recorded during one interaction:
// busy time per thread group and a breakdown of the renderer main thread (script / style / layout / paint),
// normalised per produced frame. Used to separate CPU (script+layout) from raster/compositing.
'use strict';
const fs = require('node:fs');

const BUCKET = {
  FunctionCall: 'script', EvaluateScript: 'script', TimerFire: 'script', EventDispatch: 'script', FireAnimationFrame: 'script',
  RunMicrotasks: 'script', 'v8.run': 'script', 'V8.Execute': 'script', 'v8.callFunction': 'script', HandlePostMessage: 'script',
  MajorGC: 'gc', MinorGC: 'gc', 'V8.GCScavenger': 'gc', 'V8.GCCompactor': 'gc', 'V8.GCFinalizeMC': 'gc', 'BlinkGC.AtomicPhase': 'gc', ThreadState_runIdleTask: 'gc',
  UpdateLayoutTree: 'style', RecalculateStyles: 'style', ParseAuthorStyleSheet: 'style',
  Layout: 'layout', UpdateLayout: 'layout',
  PrePaint: 'paint', Paint: 'paint', PaintImage: 'paint', Layerize: 'paint', UpdateLayer: 'paint', 'LocalFrameView::RunPostLifecycleSteps': 'paint',
  HitTest: 'hitTest',
  Commit: 'commit', 'ProxyMain::BeginMainFrame::commit': 'commit',
};

function threadGroup(proc, thread) {
  if (/^CrRendererMain/.test(thread)) return 'rendererMain';
  if (/^Compositor$/.test(thread) && /Renderer/i.test(proc)) return 'rendererCompositor';
  if (/CompositorTileWorker|RasterWorker/.test(thread)) return 'raster';
  if (/ThreadPoolForegroundWorker/.test(thread) && /Renderer/i.test(proc)) return 'raster'; // software raster tasks run on the renderer thread pool
  if (/VizCompositorThread/.test(thread)) return 'vizCompositor';
  if (/^CrGpuMain/.test(thread)) return 'gpuMain';
  if (/^CrBrowserMain/.test(thread)) return 'browserMain';
  if (/DedicatedWorker/.test(thread)) return 'worker';
  return null;
}

function analyzeTrace(input, durationMs, frames) {
  let events = input;
  if (typeof input === 'string') { const raw = JSON.parse(fs.readFileSync(input, 'utf8')); events = Array.isArray(raw) ? raw : raw.traceEvents; }
  const procName = new Map(); const thName = new Map();
  for (const e of events) {
    if (e.ph !== 'M') continue;
    if (e.name === 'process_name') procName.set(e.pid, e.args?.name ?? '');
    if (e.name === 'thread_name') thName.set(`${e.pid}:${e.tid}`, e.args?.name ?? '');
  }
  // interaction window from performance.mark('bench-start'/'bench-stop') (blink.user_timing)
  let winS = -Infinity, winE = Infinity;
  for (const e of events) { if (e.name === 'bench-start') winS = e.ts; if (e.name === 'bench-stop') winE = e.ts; }
  // collect complete events per thread (B/E converted to X)
  const perThread = new Map();
  const open = new Map();
  const topNames = new Map();
  for (const e of events) {
    const key = `${e.pid}:${e.tid}`;
    let x = null;
    if (e.ph === 'X' && e.dur != null) x = { name: e.name, ts: e.ts, dur: e.dur };
    else if (e.ph === 'B') { (open.get(key) ?? open.set(key, []).get(key)).push(e); }
    else if (e.ph === 'E') { const st = open.get(key); const b = st?.pop(); if (b) x = { name: b.name, ts: b.ts, dur: e.ts - b.ts }; }
    if (!x) continue;
    if (process.env.TRACE_NAMES && (thName.get(key) ?? '').startsWith('CrRendererMain')) { const k = x.name; topNames.set(k, (topNames.get(k) ?? 0) + x.dur); }
    // clip to interaction window
    const s0 = Math.max(x.ts, winS), e0 = Math.min(x.ts + x.dur, winE);
    if (e0 <= s0) continue;
    x.ts = s0; x.dur = e0 - s0;
    (perThread.get(key) ?? perThread.set(key, []).get(key)).push(x);
  }
  const groups = {};
  let rendererMainKey = null; let rendererMainBusy = -1;
  let t0 = Infinity, t1 = -Infinity;
  for (const [key, evs] of perThread) for (const x of evs) { if (x.ts < t0) t0 = x.ts; if (x.ts + x.dur > t1) t1 = x.ts + x.dur; }
  for (const [key, evs] of perThread) {
    const pid = Number(key.split(':')[0]);
    const g = threadGroup(procName.get(pid) ?? '', thName.get(key) ?? '') ?? (process.env.TRACE_ALL ? `${procName.get(pid)}/${thName.get(key)}` : null);
    if (!g) continue;
    evs.sort((a, b) => a.ts - b.ts || b.dur - a.dur);
    // union of intervals = busy time
    let busy = 0, curS = -1, curE = -1;
    for (const x of evs) {
      if (x.ts > curE) { if (curE > curS) busy += curE - curS; curS = x.ts; curE = x.ts + x.dur; } else if (x.ts + x.dur > curE) curE = x.ts + x.dur;
    }
    if (curE > curS) busy += curE - curS;
    groups[g] = (groups[g] ?? 0) + busy / 1000;
    if (g === 'rendererMain' && busy > rendererMainBusy) { rendererMainBusy = busy; rendererMainKey = key; }
  }
  // renderer main thread breakdown by self time
  const breakdown = { script: 0, gc: 0, style: 0, layout: 0, paint: 0, hitTest: 0, commit: 0, other: 0 };
  if (rendererMainKey) {
    const evs = perThread.get(rendererMainKey);
    const stack = [];
    const self = new Map(); // event -> self time
    const close = (until) => {
      while (stack.length && stack[stack.length - 1].ts + stack[stack.length - 1].dur <= until) stack.pop();
    };
    for (const x of evs) {
      close(x.ts);
      x.self = x.dur; x.parent = stack[stack.length - 1] ?? null;
      if (x.parent) x.parent.self -= x.dur;
      stack.push(x);
      self.set(x, true);
    }
    for (const x of evs) {
      let b = null; let c = x;
      while (c && !b) { b = BUCKET[c.name] ?? null; c = c.parent; }
      breakdown[b ?? 'other'] += Math.max(0, x.self) / 1000;
    }
  }
  const f = Math.max(1, frames);
  const perFrameMs = {};
  for (const [k, v] of Object.entries(groups)) perFrameMs[k] = +(v / f).toFixed(2);
  const mainPerFrame = {};
  for (const [k, v] of Object.entries(breakdown)) mainPerFrame[k] = +(v / f).toFixed(2);
  if (process.env.TRACE_NAMES) console.log([...topNames].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, v]) => `${k}=${(v / 1000).toFixed(0)}`).join(' '));
  return { windowFound: Number.isFinite(winS) && Number.isFinite(winE), traceSpanMs: (t1 - t0) / 1000, busyMs: groups, perFrameMs, rendererMainPerFrameMs: mainPerFrame, events: events.length };
}

module.exports = { analyzeTrace };
