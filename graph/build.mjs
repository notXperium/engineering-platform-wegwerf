// Bundles the renderer with esbuild and copies the ELK worker. Writes dist/bundle-sizes.json.
import { build } from 'esbuild';
import { mkdirSync, copyFileSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

mkdirSync('dist', { recursive: true });
const res = await build({
  entryPoints: { renderer: 'src/main.tsx' },
  bundle: true, minify: true, format: 'iife', target: 'chrome130', outdir: 'dist',
  define: { 'process.env.NODE_ENV': '"production"' }, metafile: true, logLevel: 'warning',
});
copyFileSync('src/index.html', 'dist/index.html');
copyFileSync('node_modules/elkjs/lib/elk-worker.min.js', 'dist/elk-worker.min.js');
copyFileSync('node_modules/elkjs/lib/elk.bundled.js', 'dist/elk.bundled.js');

const size = (f) => { const b = readFileSync(f); return { bytes: b.length, gzip: gzipSync(b).length }; };
// share of each package in the renderer bundle (input bytes after minification)
const out = Object.values(res.metafile.outputs).find((o) => o.entryPoint);
const byPkg = {};
for (const [file, info] of Object.entries(out.inputs)) {
  const m = file.match(/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)/);
  const k = m ? m[1] : 'app';
  byPkg[k] = (byPkg[k] ?? 0) + info.bytesInOutput;
}
const sizes = {
  'renderer.js': size('dist/renderer.js'),
  'renderer.css': size('dist/renderer.css'),
  'elk-worker.min.js': size('dist/elk-worker.min.js'),
  'elk-api.js (unminified, in renderer bundle)': { bytes: statSync('node_modules/elkjs/lib/elk-api.js').size },
  rendererBytesByPackage: byPkg,
};
writeFileSync('dist/bundle-sizes.json', JSON.stringify(sizes, null, 2));
console.log('build ok', JSON.stringify({ renderer: sizes['renderer.js'], elkWorker: sizes['elk-worker.min.js'] }));
