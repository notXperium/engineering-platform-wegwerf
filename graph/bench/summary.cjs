// Prints the core numbers of one or more result files as Markdown tables.
// Usage: node bench/summary.cjs results/linux-local.json [results/macos-arm64.json ...]
'use strict';
const fs = require('node:fs');

const f = (x, d = 1) => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(d));
const STAGE_ORDER = ['100', '250', '500', '1000', '2000', 'realistic', 'realistic-lifted'];

function limitOf(summary, config) {
  // largest stage (all expanded) for which 30 fps holds in pan, zoom and both drags
  let lim = null;
  for (const st of ['100', '250', '500', '1000', '2000']) {
    const s = summary.find((x) => String(x.stage) === st && x.config === config);
    if (!s) continue;
    if (s.holds30fps) lim = Number(st); else break;
  }
  return lim;
}

function table(r) {
  const out = [];
  const m = r.meta;
  out.push(`### ${m.label} — ${m.cpuModel} (${m.cpuCount} Kerne), Electron ${m.versions.electron} / Chrome ${m.versions.chrome}`);
  out.push(`GPU: gpu_compositing=${m.gpuFeatureStatus?.gpu_compositing}, rasterization=${m.gpuFeatureStatus?.rasterization}; Fenster ${m.window?.contentSize?.join('×')} @${m.window?.devicePixelRatio}x; Laufzeit ${f(m.totalMinutes)} min`);
  out.push('');
  out.push('| Stufe | Einst. | sichtbar | Kanten | erste Darst. ms | Pan med/p95/max | Zoom med/p95/max | Blatt ziehen med/p95/max | Subsystem ziehen med/p95/max | Zuklappen ms | Aufklappen ms | ELK ms | Frames währ. ELK med/max | Renderer MB | 30 fps |');
  out.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  const rows = [...r.summary].sort((a, b) => STAGE_ORDER.indexOf(String(a.stage)) - STAGE_ORDER.indexOf(String(b.stage)) || a.config.localeCompare(b.config));
  const i3 = (s) => (s && s.n ? `${f(s.median)}/${f(s.p95)}/${f(s.max, 0)}` : 'n/a');
  for (const s of rows) {
    out.push(`| ${s.stage} | ${s.config} | ${s.visibleNodes} | ${s.rfEdges} | ${f(s.firstRenderMs, 0)} | ${i3(s.pan)} | ${i3(s.zoom)} | ${i3(s.dragLeaf)} | ${i3(s.dragGroup)} | ${f(s.collapseMs, 0)} | ${f(s.expandMs, 0)} | ${s.elk ? f(s.elk.elkMs, 0) : s.elkTimeouts ? `>${f(s.elkTimeouts / 1000, 0)}s (Abbruch)` : '–'} | ${s.elk ? `${f(s.elk.framesMedianDuring)}/${f(s.elk.framesMaxDuring, 0)}` : '–'} | ${f(s.rendererMB, 0)} | ${s.holds30fps ? 'ja' : 'nein'} |`);
  }
  out.push('');
  const configs = [...new Set(r.summary.map((s) => s.config))];
  out.push(`Grenze (größte Stufe mit Median ≤ 33,4 ms und p95 ≤ 50 ms (= 3 Bildintervalle, +0,5 ms Toleranz) in Pan, Zoom, Blatt- und Subsystem-Ziehen): ${configs.map((c) => `${c}=${limitOf(r.summary, c) ?? '<100'}`).join(', ')}`);
  if (r.traces?.length) {
    out.push('');
    out.push('Trace-Aufteilung je Bild (ms CPU-Zeit je erzeugtem Bild; Renderer-Hauptthread = Skript+Stil+Layout+Paint, Raster = Software-Raster-Threads, Viz = Compositor im GPU-Prozess):');
    out.push('');
    out.push('| Stufe | Einst. | Bedienung | Bilder | Hauptthread | davon Skript | Stil+Layout | Paint/Layerize | Commit-Warten | Raster (Summe Threads) | Viz |');
    out.push('|---|---|---|---|---|---|---|---|---|---|---|');
    for (const t of r.traces) for (const k of ['pan', 'dragLeaf']) {
      const x = t[k]; if (!x || x.error) continue;
      const mm = x.rendererMainPerFrameMs ?? {};
      out.push(`| ${t.stage} | ${t.config} | ${k} | ${x.frames} | ${f(x.perFrameMs?.rendererMain)} | ${f(mm.script)} | ${f((mm.style ?? 0) + (mm.layout ?? 0))} | ${f(mm.paint)} | ${f(mm.commit)} | ${f(x.perFrameMs?.raster)} | ${f(x.perFrameMs?.vizCompositor)} |`);
    }
  }
  if (r.feasibility?.checks) {
    out.push('');
    out.push('Machbarkeit: ' + Object.entries(r.feasibility.checks).map(([k, v]) => `${k}=${v.ok ? 'ok' : 'FEHLER'}`).join(', '));
  }
  if (r.skipped?.length) out.push(`\nÜbersprungen (Zeitbudget): ${r.skipped.length}`);
  return out.join('\n');
}

const files = process.argv.slice(2);
const parts = files.map((file) => table(JSON.parse(fs.readFileSync(file, 'utf8'))));
const text = parts.join('\n\n');
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n');
module.exports = { limitOf };
