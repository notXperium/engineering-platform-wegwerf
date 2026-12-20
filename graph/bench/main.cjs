// Electron main process: opens a 1600x1000 window and drives the benchmark with real input events
// (webContents.sendInputEvent). Writes one JSON file with all measurements.
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { analyzeTrace } = require('./trace.cjs');

const argv = process.argv;
const arg = (name, def) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def; };
const flag = (name) => argv.includes(`--${name}`);

const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(arg('out', path.join(ROOT, 'results', 'out.json')));
const QUICK = flag('quick');
const STAGES = arg('stages', QUICK ? '100,500,realistic' : '100,250,500,1000,2000,realistic').split(',').map((s) => (s.startsWith('realistic') ? s : Number(s)));
const CONFIGS = arg('configs', 'standard,lod').split(',');
const EXTRA = arg('extra', 'optimized:500,optimized:1000,optimized:2000,memo:500,memo:2000').split(',').filter((s) => s && s !== 'none').map((s) => { const [c, st] = s.split(':'); return { config: c, stage: st.startsWith('realistic') ? st : Number(st) }; });
const REPS = Number(arg('reps', QUICK ? '1' : '3'));
const BUDGET_MIN = Number(arg('budget-min', '19'));
const ELK_TIMEOUT = Number(arg('elk-timeout-ms', '30000'));
const TRACE = !flag('no-trace');
const SCREENS = arg('screens', path.join(ROOT, 'results', 'tmp', 'screens'));
const INTERACT_MS = Number(arg('interact-ms', '1500'));
const OS_LABEL = arg('label', `${process.platform}-${process.arch}`);

app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('js-flags', '--expose-gc');
app.commandLine.appendSwitch('enable-blink-features', 'LongAnimationFrameTiming');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0Global = Date.now();
const elapsedMin = () => (Date.now() - t0Global) / 60000;
const log = (...a) => console.log(`[${(elapsedMin()).toFixed(1)}m]`, ...a);

function serve(dir) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
  const srv = http.createServer((req, res) => {
    const p = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!p.startsWith(dir) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': types[path.extname(p)] ?? 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

function median(a) { const b = a.filter((x) => Number.isFinite(x)).sort((x, y) => x - y); if (!b.length) return null; const m = Math.floor(b.length / 2); return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; }
function spread(a) { const b = a.filter((x) => Number.isFinite(x)); return b.length ? { min: Math.min(...b), max: Math.max(...b) } : null; }

let win, wc;
const ev = (code) => wc.executeJavaScript(code, true);
const send = (e) => wc.sendInputEvent(e);

async function down(x, y) { send({ type: 'mouseMove', x, y }); await sleep(16); send({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 }); await sleep(30); }
async function up(x, y) { send({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 }); await sleep(30); }
function move(x, y) { send({ type: 'mouseMove', x: Math.round(x), y: Math.round(y), button: 'left', modifiers: ['leftButtonDown'] }); }

/** Drag along a closed path (returns to the start point). Events every ~8 ms (125 Hz mouse). */
async function dragPath(x0, y0, ampX, ampY, ms, until) {
  await down(x0, y0);
  const start = Date.now();
  let n = 0;
  // small initial move to pass drag thresholds
  move(x0 + 3, y0 + 2); await sleep(8);
  while (true) {
    const el = Date.now() - start;
    if (until ? (await until()) && el > 300 : el >= ms) break;
    if (el > 120000) break;
    const t = (el % ms) / ms;
    move(x0 + (ampX * (1 - Math.cos(2 * Math.PI * t))) / 2, y0 + ampY * Math.sin(2 * Math.PI * t));
    n++;
    await sleep(8);
  }
  move(x0, y0); await sleep(16);
  await up(x0, y0);
  return n;
}

/** amplitudes for a pan path that stays inside the window (moves towards the centre) */
function panAmp(p, ax, ay) {
  return [p.x > 800 ? -ax : ax, Math.max(0, Math.min(ay, p.y - 5, 995 - p.y))];
}

let wheelSign = -1; let wheelDelta = 20;
async function calibrateWheel() {
  await ev('bench.fit()');
  const z0 = (await ev('bench.viewport()')).zoom;
  for (let i = 0; i < 5; i++) { send({ type: 'mouseWheel', x: 800, y: 500, deltaX: 0, deltaY: -20, canScroll: true }); await sleep(30); }
  await sleep(100);
  const z1 = (await ev('bench.viewport()')).zoom;
  const perEvent = Math.log2(z1 / z0) / 5; // log2 zoom per event of deltaY=-20
  if (!Number.isFinite(perEvent) || Math.abs(perEvent) < 1e-4) return { ok: false, z0, z1 };
  wheelSign = perEvent > 0 ? -1 : 1; // sign that zooms IN
  // target: 2 doublings (4x) over ~0.75 s with an event every 10 ms (75 events)
  wheelDelta = Math.min(200, Math.max(2, 20 * (2 / 75) / Math.abs(perEvent)));
  await ev('bench.fit()');
  return { ok: true, z0, z1, perEventLog2: perEvent, wheelSign, wheelDelta };
}

async function wheelZoom(ms) {
  const half = ms / 2; const start = Date.now(); let n = 0;
  send({ type: 'mouseMove', x: 800, y: 500 }); await sleep(16);
  while (Date.now() - start < ms) {
    const dir = Date.now() - start < half ? 1 : -1;
    send({ type: 'mouseWheel', x: 800, y: 500, deltaX: 0, deltaY: wheelSign * dir * wheelDelta, canScroll: true });
    n++;
    await sleep(10);
  }
  return n;
}

async function dblclick(x, y) {
  send({ type: 'mouseMove', x, y }); await sleep(16);
  send({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 }); send({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
  await sleep(40);
  send({ type: 'mouseDown', x, y, button: 'left', clickCount: 2 }); send({ type: 'mouseUp', x, y, button: 'left', clickCount: 2 });
}

function memory() {
  const pid = wc.getOSProcessId();
  const metrics = app.getAppMetrics();
  const r = metrics.find((m) => m.pid === pid);
  const gpu = metrics.find((m) => m.type === 'GPU');
  const total = metrics.reduce((a, m) => a + (m.memory?.workingSetSize ?? 0), 0);
  return {
    rendererWorkingSetMB: r ? r.memory.workingSetSize / 1024 : null,
    rendererPeakWorkingSetMB: r ? r.memory.peakWorkingSetSize / 1024 : null,
    rendererPrivateMB: r?.memory.privateBytes != null ? r.memory.privateBytes / 1024 : null,
    gpuProcessWorkingSetMB: gpu ? gpu.memory.workingSetSize / 1024 : null,
    allProcessesWorkingSetMB: total / 1024,
  };
}

async function capture(name) {
  try {
    fs.mkdirSync(SCREENS, { recursive: true });
    const img = await wc.capturePage();
    fs.writeFileSync(path.join(SCREENS, `${name}.png`), img.toPNG());
  } catch (e) { log('capture failed', String(e)); }
}

// ------------------------------------------------------------------ one measured run
async function measureInteraction(kind, pts) {
  await ev('bench.fit()');
  await sleep(150);
  await ev('bench.startFrames()');
  let events = 0, inputOk = true, note;
  if (kind === 'pan') {
    if (!pts.pane) { inputOk = false; note = 'no pane point'; }
    else events = await dragPath(pts.pane.x, pts.pane.y, ...panAmp(pts.pane, 400, 90), INTERACT_MS);
  } else if (kind === 'zoom') {
    events = await wheelZoom(INTERACT_MS);
  } else if (kind === 'dragLeaf') {
    if (!pts.leaf?.ok) { inputOk = false; note = `leaf point not hittable (${pts.leaf?.what})`; }
    else events = await dragPath(pts.leaf.x, pts.leaf.y, 140, 60, INTERACT_MS);
  } else if (kind === 'dragGroup') {
    if (!pts.groupHeader?.ok) { inputOk = false; note = `group header not hittable (${pts.groupHeader?.what})`; }
    else events = await dragPath(pts.groupHeader.x, pts.groupHeader.y, 140, 60, INTERACT_MS);
  }
  await sleep(50);
  const stats = await ev('bench.stopFrames()');
  return { ...stats, inputEvents: events, inputOk, note };
}

async function freshPage() {
  // reload for clean memory/state per run; warm up the ELK worker so that layout times are warm times
  await new Promise((res) => { wc.once("did-finish-load", res); wc.reload(); });
  await sleep(300);
  return ev('bench.elkWarmup()');
}

async function runOne(stage, config, rep, opts) {
  const r = { stage, config, rep };
  r.elkWarmup = await freshPage();
  r.load = await ev(`bench.load(${JSON.stringify(stage)}, ${JSON.stringify(config)})`);
  delete r.load.info;
  await sleep(200);
  r.memoryAfterLoad = { ...memory(), js: await ev('bench.memory()') };
  await ev('bench.fit()');
  const pts = await ev('bench.points()');
  r.points = pts;
  if (!pts.pane) log('no pane point; at (10,500):', await ev('bench.debugAt(10,500)'), 'at (100,500):', await ev('bench.debugAt(100,500)'));
  if (opts.screens) await capture(`${OS_LABEL}-${stage}-${config}-load`);
  r.interactions = {};
  for (const kind of ['pan', 'zoom', 'dragLeaf', 'dragGroup']) {
    r.interactions[kind] = await measureInteraction(kind, pts);
  }
  // collapse / expand of the subsystem with 20 children via double click on its header
  await ev('bench.fit()');
  const p2 = await ev('bench.points()');
  for (const phase of ['collapse', 'expand']) {
    await ev('bench.resetToggle()');
    let res;
    if (p2.groupHeader?.ok) {
      await dblclick(p2.groupHeader.x, p2.groupHeader.y);
      res = await ev('bench.waitToggle()');
      res.input = 'dblclick';
    } else {
      res = { ok: false, input: 'none', note: 'header not hittable' };
    }
    r[phase] = res;
    if (opts.screens && phase === 'collapse') await capture(`${OS_LABEL}-${stage}-${config}-collapsed`);
    await sleep(150);
  }
  r.memoryAfterInteractions = { ...memory(), js: await ev('bench.memory()') };

  if (opts.elk) {
    // ELK in the worker while the user keeps panning
    await ev('bench.fit()');
    const pane = (await ev('bench.points()')).pane;
    await ev('window.__elkDone = false; window.__elkRes = null; bench.startFrames(); bench.layout({ timeoutMs: ' + ELK_TIMEOUT + ' }).then(r => { window.__elkRes = r; window.__elkDone = true; })');
    const n = pane ? await dragPath(pane.x, pane.y, ...panAmp(pane, 300, 80), 600, async () => ev('window.__elkDone')) : 0;
    while (!(await ev('window.__elkDone'))) await sleep(50);
    const frames = await ev('bench.stopFrames()');
    r.elk = { ...(await ev('window.__elkRes')), framesDuringLayout: frames, panEventsDuringLayout: n };
    await ev('bench.fit()');
    if (opts.screens) await capture(`${OS_LABEL}-${stage}-${config}-elk`);
    if (opts.elkMain) {
      // same layout on the main thread, with the same concurrent pan, to show the blocking effect
      await ev('window.__elkDone = false; bench.startFrames(); bench.layoutMainThread().then(r => { window.__elkRes = r; window.__elkDone = true; })');
      const n2 = pane ? await dragPath(pane.x, pane.y, ...panAmp(pane, 300, 80), 600, async () => ev('window.__elkDone')) : 0;
      while (!(await ev('window.__elkDone'))) await sleep(50);
      r.elkMainThread = { ...(await ev('window.__elkRes')), framesDuringLayout: await ev('bench.stopFrames()'), panEventsDuringLayout: n2 };
    }
    r.memoryAfterElk = { ...memory(), js: await ev('bench.memory()') };
  }
  return r;
}

async function traceRun(stage, config) {
  // separate pass (not part of the frame statistics): CPU time split per thread during pan and leaf drag
  await freshPage();
  await ev(`bench.load(${JSON.stringify(stage)}, ${JSON.stringify(config)})`);
  await ev('bench.fit()');
  const pts = await ev('bench.points()');
  const out = { stage, config };
  for (const kind of ['pan', 'dragLeaf']) {
    const dbg = wc.debugger;
    if (!dbg.isAttached()) dbg.attach('1.3');
    const events = [];
    let resolveDone;
    const done = new Promise((r) => { resolveDone = r; });
    const onMsg = (_e, method, params) => {
      if (method === 'Tracing.dataCollected') for (const v of params.value) events.push(v);
      if (method === 'Tracing.tracingComplete') resolveDone();
    };
    dbg.on('message', onMsg);
    await dbg.sendCommand('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { recordMode: 'recordAsMuchAsPossible', includedCategories: ['toplevel', 'devtools.timeline', 'disabled-by-default-devtools.timeline', 'v8', 'blink.user_timing', '__metadata'] } });
    await sleep(100);
    const m = await measureInteraction(kind, pts);
    await dbg.sendCommand('Tracing.end');
    await Promise.race([done, sleep(30000)]);
    dbg.removeListener('message', onMsg);
    try {
      out[kind] = { frames: m.frames, median: m.median, ...analyzeTrace(events, m.durationMs, m.frames) };
    } catch (e) { out[kind] = { error: String(e?.stack ?? e) }; }
  }
  try { wc.debugger.detach(); } catch { /* ignore */ }
  return out;
}

// ------------------------------------------------------------------ feasibility (functional checks with real input)
async function feasibility() {
  const res = { checks: {} };
  const check = (name, ok, detail) => { res.checks[name] = { ok: !!ok, detail }; log('check', name, ok ? 'OK' : 'FAIL', JSON.stringify(detail)); };
  await ev('bench.load(100, "lod")');
  const info = await ev('bench.points()');
  const leaf = info.targetLeaf, tgt = info.targetSubsystem, other = info.otherSubsystem;
  // zoom to readable size around the two subsystems
  await ev(`bench.zoomTo(${JSON.stringify(tgt)}, 0.7)`);
  await sleep(200);
  let s0 = await ev('bench.state()');
  const pLeaf = await ev(`bench.pointsFor(${JSON.stringify(leaf)})`);
  const pOther = await ev(`bench.pointsFor(${JSON.stringify(other)})`);
  await capture(`${OS_LABEL}-feasibility-0`);
  // 1) drag leaf into the other subsystem (drop on its centre)
  await down(pLeaf.x, pLeaf.y);
  const steps = 30;
  for (let i = 1; i <= steps; i++) { move(pLeaf.x + ((pOther.x - pLeaf.x) * i) / steps, pLeaf.y + ((pOther.y - pLeaf.y) * i) / steps); await sleep(12); }
  await sleep(50);
  const leafBeforeDrop = await ev(`bench.pointsFor(${JSON.stringify(leaf)})`);
  await up(pOther.x, pOther.y);
  await ev('bench.waitStable()');
  let s1 = await ev('bench.state()');
  check('reparentIntoOtherSubsystem', s1.leafParent === other, { from: s0.leafParent, to: s1.leafParent });
  // absolute position must not jump when the parent changes (relative coordinates recomputed)
  const pLeafAfter = await ev(`bench.pointsFor(${JSON.stringify(leaf)})`);
  check('noJumpAfterReparent', Math.abs(pLeafAfter.x - leafBeforeDrop.x) <= 1 && Math.abs(pLeafAfter.y - leafBeforeDrop.y) <= 1, { beforeDrop: leafBeforeDrop, afterDrop: pLeafAfter, pointer: pOther, note: 'first mousemove after mousedown only starts the drag (node lags pointer by one step)' });
  const inside = s1.leafRel.x >= 0 && s1.leafRel.y >= 0 && s1.leafRel.x + 180 <= s1.otherSize.w && s1.leafRel.y + 64 <= s1.otherSize.h;
  check('childInsideNewParent', inside, { rel: s1.leafRel, parentSizeBefore: s0.otherSize, parentSizeAfter: s1.otherSize });
  await capture(`${OS_LABEL}-feasibility-1-reparented`);
  // 2) drag leaf out of all subsystems onto the empty pane
  const pane = (await ev('bench.points()')).pane;
  await down(pLeafAfter.x, pLeafAfter.y);
  for (let i = 1; i <= steps; i++) { move(pLeafAfter.x + ((pane.x + 40 - pLeafAfter.x) * i) / steps, pLeafAfter.y + ((pane.y - pLeafAfter.y) * i) / steps); await sleep(12); }
  await up(pane.x + 40, pane.y);
  await ev('bench.waitStable()');
  const s2 = await ev('bench.state()');
  const hit = await ev(`(() => { const p = bench.pointsFor(${JSON.stringify(leaf)}); const el = document.elementFromPoint(${pane.x + 40}, ${pane.y}); return { p, under: el?.closest('.react-flow__node')?.dataset.id ?? el?.className }; })()`);
  check('dragOutToRoot', s2.leafParent === null || s2.leafParent !== other, { parent: s2.leafParent, hit });
  await capture(`${OS_LABEL}-feasibility-2-out`);
  // 3) collapse the target subsystem: edges to its children are rerouted to the collapsed node
  await ev('bench.fit()');
  const before = await ev('bench.state()');
  const ph = (await ev('bench.points()')).groupHeader;
  await ev('bench.resetToggle()');
  await dblclick(ph.x, ph.y);
  const tg = await ev('bench.waitToggle()');
  const after = await ev('bench.state()');
  const dangling = await ev('bench.danglingEdges()');
  check('collapseReroutesEdges', tg.collapsed && after.aggEdges > 0 && after.rfNodes < before.rfNodes && dangling === 0, { nodesBefore: before.rfNodes, nodesAfter: after.rfNodes, edgesBefore: before.rfEdges, edgesAfter: after.rfEdges, aggregatedEdges: after.aggEdges, edgesToHiddenNodes: dangling });
  await capture(`${OS_LABEL}-feasibility-3-collapsed`);
  await ev('bench.resetToggle()');
  await dblclick(ph.x, ph.y);
  const tg2 = await ev('bench.waitToggle()');
  check('expandRestores', !tg2.collapsed && tg2.rfNodes === before.rfNodes, { nodes: tg2.rfNodes });
  // 4) cross-subsystem edges
  check('crossSubsystemEdges', after.crossEdges > 0, { crossEdges: (await ev('bench.state()')).crossEdges });
  // 5) controlled mode: every change arrived as an event in the external store
  const s5 = await ev('bench.state()');
  check('controlledEventsEmitted', s5.eventCount > 0, { eventCount: s5.eventCount, lastEvents: s5.lastEvents.map((e) => e.type) });
  // 5b) can the user pan by dragging on the (empty) body of a big subsystem?
  await ev('bench.fit()');
  const body = await ev(`(() => { const p = bench.pointsFor(${JSON.stringify(tgt)}, 'center'); const b = bench.bodyPoint(${JSON.stringify(tgt)}); return b; })()`);
  if (body) {
    const vp0 = await ev('bench.viewport()');
    const g0 = await ev(`bench.pointsFor(${JSON.stringify(tgt)})`);
    await down(body.x, body.y);
    for (let i = 1; i <= 10; i++) { move(body.x - 8 * i, body.y); await sleep(12); }
    await up(body.x - 80, body.y);
    await ev('bench.waitStable()');
    const vp1 = await ev('bench.viewport()');
    const g1 = await ev(`bench.pointsFor(${JSON.stringify(tgt)})`);
    check('panOnSubsystemBody', Math.abs(vp1.x - vp0.x) > 20, { viewportDx: vp1.x - vp0.x, groupMovedPx: g1.x - g0.x, under: body.under, note: 'false = dragging on the body of a subsystem neither pans nor moves (body is "nopan", drag handle is the header)' });
  }
  // 6) drag a whole subsystem out of its parent onto the pane (group reparent, children follow)
  await ev('bench.fit()');
  const pg = await ev(`bench.pointsFor(${JSON.stringify(other)}, 'header')`);
  const pane2 = (await ev('bench.points()')).pane;
  const grpBefore = await ev(`bench.parentOf(${JSON.stringify(other)})`);
  await down(pg.x, pg.y);
  for (let i = 1; i <= steps; i++) { move(pg.x + ((pane2.x + 30 - pg.x) * i) / steps, pg.y + ((pane2.y - pg.y) * i) / steps); await sleep(12); }
  await up(pane2.x + 30, pane2.y);
  await ev('bench.waitStable()');
  const grpAfter = await ev(`bench.parentOf(${JSON.stringify(other)})`);
  check('dragSubsystemOut', grpAfter.parent !== grpBefore.parent && grpAfter.firstChildRel && JSON.stringify(grpAfter.firstChildRel) === JSON.stringify(grpBefore.firstChildRel), { before: grpBefore, after: grpAfter });
  await capture(`${OS_LABEL}-feasibility-4-group-out`);
  return res;
}

// ------------------------------------------------------------------ main
async function main() {
  const dist = path.join(ROOT, 'dist');
  const srv = await serve(dist);
  win = new BrowserWindow({ width: 1600, height: 1000, useContentSize: true, show: true, enableLargerThanScreen: true, x: 0, y: 0, webPreferences: { backgroundThrottling: false, contextIsolation: true } });
  wc = win.webContents;
  wc.on('console-message', (e) => { const m = e.message ?? ''; if (/error|warn/i.test(e.level ?? '') || /\[React Flow\]/.test(m)) log('renderer:', e.level, m.slice(0, 300)); });
  await win.loadURL(`http://127.0.0.1:${srv.address().port}/index.html`);
  win.focus();
  // runners often have a 1024x768 desktop: try to force the 1600x1000 content size anyway
  const cs = win.getContentSize();
  if (cs[0] !== 1600 || cs[1] !== 1000) { win.setContentSize(1600, 1000); await sleep(300); log('content size', JSON.stringify(cs), '->', JSON.stringify(win.getContentSize())); }
  await sleep(500);

  const gpuInfo = await app.getGPUInfo('basic').catch((e) => ({ error: String(e) }));
  const results = {
    meta: {
      label: OS_LABEL, date: new Date().toISOString(), platform: process.platform, arch: process.arch,
      osRelease: os.release(), cpuModel: os.cpus()[0]?.model, cpuCount: os.cpus().length, totalMemGB: os.totalmem() / 2 ** 30,
      versions: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, v8: process.versions.v8 },
      packages: pkgVersions(),
      gpuFeatureStatus: app.getGPUFeatureStatus(), gpuInfo,
      window: { contentSize: win.getContentSize(), devicePixelRatio: await ev('window.devicePixelRatio'), screen: await ev('({w: screen.width, h: screen.height})') },
      settings: { stages: STAGES, configs: CONFIGS, extra: EXTRA, reps: REPS, interactMs: INTERACT_MS, budgetMin: BUDGET_MIN, inputRateHz: 125 },
      env: { ci: !!process.env.CI, runnerOs: process.env.RUNNER_OS ?? null, runnerArch: process.env.RUNNER_ARCH ?? null, imageOS: process.env.ImageOS ?? null },
    },
    bundle: JSON.parse(fs.readFileSync(path.join(dist, 'bundle-sizes.json'), 'utf8')),
    runs: [], traces: [], skipped: [],
  };
  const save = () => { fs.mkdirSync(path.dirname(OUT), { recursive: true }); results.summary = summarize(results.runs); results.meta.totalMinutes = elapsedMin(); fs.writeFileSync(OUT, JSON.stringify(results, null, 1)); };
  log('gpu', JSON.stringify(results.meta.gpuFeatureStatus));

  results.elkWarmup = await ev('bench.elkWarmup()');
  await ev('bench.load(100, "optimized")');
  results.wheelCalibration = await calibrateWheel();
  log('wheel', JSON.stringify(results.wheelCalibration));

  if (!flag('no-feasibility')) {
    try { results.feasibility = await feasibility(); } catch (e) { results.feasibility = { error: String(e?.stack ?? e) }; log('feasibility error', e); }
    save();
  }

  const plan = [];
  // main configs for all stages first (interleaved per repetition), extra configs afterwards
  for (const stage of STAGES) for (let rep = 0; rep < REPS; rep++) for (const config of CONFIGS) plan.push({ stage, config, rep });
  for (const x of EXTRA) for (let rep = 0; rep < REPS; rep++) plan.push({ stage: x.stage, config: x.config, rep });
  const elkConfig = arg('elk-config', CONFIGS[CONFIGS.length - 1]);
  for (const p of plan) {
    if (elapsedMin() > BUDGET_MIN) { results.skipped.push(p); continue; }
    const t = Date.now();
    try {
      const r = await runOne(p.stage, p.config, p.rep, {
        elk: p.config === elkConfig,
        elkMain: p.config === elkConfig && p.rep === 0 && p.stage === 500,
        screens: p.rep === 0 && (p.stage === 100 || p.stage === 500 || String(p.stage).startsWith('realistic') || p.stage === 2000),
      });
      results.runs.push(r);
      const i = r.interactions;
      log(`${p.stage}/${p.config}/#${p.rep} first=${r.load.firstRenderMs.toFixed(0)}ms pan=${fmt(i.pan)} zoom=${fmt(i.zoom)} leaf=${fmt(i.dragLeaf)} group=${fmt(i.dragGroup)} collapse=${r.collapse?.ms?.toFixed(0)} expand=${r.expand?.ms?.toFixed(0)} elk=${r.elk ? r.elk.elkMs?.toFixed(0) + 'ms (frames med ' + r.elk.framesDuringLayout?.median?.toFixed(1) + ')' : '-'} mem=${r.memoryAfterInteractions.rendererWorkingSetMB?.toFixed(0)}MB (${((Date.now() - t) / 1000).toFixed(0)}s)`);
    } catch (e) {
      log('run failed', p, e?.stack ?? e);
      results.runs.push({ ...p, error: String(e?.stack ?? e) });
    }
    save();
  }
  if (TRACE) {
    for (const stage of ['realistic', 'realistic-lifted', 500, 2000].filter((s) => STAGES.includes(s))) {
      for (const config of CONFIGS) {
        if (elapsedMin() > BUDGET_MIN + 2) { results.skipped.push({ trace: true, stage, config }); continue; }
        try { const tr = await traceRun(stage, config); results.traces.push(tr); log('trace', stage, config, JSON.stringify({ pan: tr.pan?.perFrameMs, leaf: tr.dragLeaf?.perFrameMs })); } catch (e) { results.traces.push({ stage, config, error: String(e) }); }
        save();
      }
    }
  }
  save();
  printSummary(results);
  srv.close();
  app.quit();
}

function fmt(s) { return s && s.inputOk !== false ? `${s.median?.toFixed(1)}/${s.p95?.toFixed(1)}/${s.max?.toFixed(0)}` : 'n/a'; }

function pkgVersions() {
  const out = {};
  for (const p of ['@xyflow/react', 'elkjs', 'react', 'react-dom', 'electron', 'esbuild', 'typescript']) {
    try {
      const pj = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', p, 'package.json'), 'utf8'));
      out[p] = { version: pj.version, license: pj.license };
    } catch { out[p] = null; }
  }
  return out;
}

function summarize(runs) {
  const groups = new Map();
  for (const r of runs) {
    if (r.error) continue;
    const k = `${r.stage}|${r.config}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const out = [];
  for (const [k, rs] of groups) {
    const [stage, config] = k.split('|');
    const s = { stage, config, reps: rs.length, visibleNodes: rs[0].load.visibleNodes, rfEdges: rs[0].load.rfEdges, modelElements: rs[0].load.modelElements };
    const m = (f) => median(rs.map(f));
    s.firstRenderMs = m((r) => r.load.firstRenderMs); s.firstRenderSpread = spread(rs.map((r) => r.load.firstRenderMs));
    for (const kind of ['pan', 'zoom', 'dragLeaf', 'dragGroup']) {
      const valid = rs.filter((r) => r.interactions[kind]?.inputOk !== false);
      s[kind] = valid.length ? {
        median: median(valid.map((r) => r.interactions[kind].median)),
        p95: median(valid.map((r) => r.interactions[kind].p95)),
        max: median(valid.map((r) => r.interactions[kind].max)),
        maxOfAll: Math.max(...valid.map((r) => r.interactions[kind].max)),
        fps: median(valid.map((r) => r.interactions[kind].fps)),
        medianSpread: spread(valid.map((r) => r.interactions[kind].median)),
        p95Spread: spread(valid.map((r) => r.interactions[kind].p95)),
        loafScriptMsPerSec: median(valid.map((r) => (r.interactions[kind].loaf.scriptMs * 1000) / r.interactions[kind].durationMs)),
        n: valid.length,
      } : { n: 0, note: rs.map((r) => r.interactions[kind]?.note).join('; ') };
    }
    s.collapseMs = m((r) => (r.collapse?.ok ? r.collapse.ms : NaN));
    s.expandMs = m((r) => (r.expand?.ok ? r.expand.ms : NaN));
    s.collapseSpread = spread(rs.map((r) => (r.collapse?.ok ? r.collapse.ms : NaN)));
    s.rendererMB = m((r) => r.memoryAfterInteractions?.rendererWorkingSetMB);
    s.rendererPrivateMB = m((r) => r.memoryAfterInteractions?.rendererPrivateMB ?? NaN);
    s.jsHeapMB = m((r) => (r.memoryAfterInteractions?.js?.usedJSHeap ?? NaN) / 2 ** 20);
    const elk = rs.filter((r) => r.elk?.ok);
    const to = rs.find((r) => r.elk?.timedOut);
    if (to) s.elkTimeouts = to.elk.timeoutMs;
    if (elk.length) {
      s.elk = {
        elkMs: median(elk.map((r) => r.elk.elkMs)), elkSpread: spread(elk.map((r) => r.elk.elkMs)),
        totalMs: median(elk.map((r) => r.elk.totalMs)),
        framesMedianDuring: median(elk.map((r) => r.elk.framesDuringLayout.median)),
        framesP95During: median(elk.map((r) => r.elk.framesDuringLayout.p95)),
        framesMaxDuring: median(elk.map((r) => r.elk.framesDuringLayout.max)),
        quality: elk[0].elk.quality, nodeCount: elk[0].elk.nodeCount, edgeCount: elk[0].elk.edgeCount,
      };
      const mt = rs.find((r) => r.elkMainThread);
      if (mt) s.elkMainThread = { elkMs: mt.elkMainThread.elkMs, framesMax: mt.elkMainThread.framesDuringLayout.max, framesP95: mt.elkMainThread.framesDuringLayout.p95 };
    }
    // targets: 30 fps => median <= 33.4 ms and p95 <= 50 ms for pan/zoom/dragLeaf/dragGroup
    const kinds = ['pan', 'zoom', 'dragLeaf', 'dragGroup'];
    s.holds30fps = kinds.every((kd) => s[kd].n > 0 && s[kd].median <= 33.4 && s[kd].p95 <= 50.5) // vsync quantisation: 2 frames = 33.3 ms, 3 frames = 50.0 ms (+timer jitter);
    s.holds50fps = kinds.every((kd) => s[kd].n > 0 && s[kd].median <= 20);
    out.push(s);
  }
  return out;
}

function printSummary(results) {
  console.log('\n===== SUMMARY', results.meta.label, '=====');
  console.log('GPU:', JSON.stringify(results.meta.gpuFeatureStatus));
  console.log('stage\tconfig\tvisible\tfirst\tpan med/p95\tzoom med/p95\tleaf med/p95\tgroup med/p95\tcollapse\texpand\telk\tmemMB\t30fps');
  const f = (x) => (x == null || !Number.isFinite(x) ? '-' : x.toFixed(1));
  for (const s of results.summary) {
    console.log([s.stage, s.config, s.visibleNodes, f(s.firstRenderMs), `${f(s.pan.median)}/${f(s.pan.p95)}`, `${f(s.zoom.median)}/${f(s.zoom.p95)}`, `${f(s.dragLeaf.median)}/${f(s.dragLeaf.p95)}`, `${f(s.dragGroup.median)}/${f(s.dragGroup.p95)}`, f(s.collapseMs), f(s.expandMs), s.elk ? f(s.elk.elkMs) : '-', f(s.rendererMB), s.holds30fps ? 'yes' : 'NO'].join('\t'));
  }
  if (results.skipped.length) console.log('SKIPPED (time budget):', JSON.stringify(results.skipped));
}

app.whenReady().then(() => main().catch((e) => { console.error(e); app.exit(1); }));
