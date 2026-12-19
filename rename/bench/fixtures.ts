// Hilfen für Testdaten: deterministische Inhalte, Dateioperationen, KiCad-Projekte.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

export function rng(seed: number) {
  let s = (seed >>> 0) || 0x9e3779b9;
  return () => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 0x100000000;
  };
}

let block: Buffer | null = null;
function bigBlock(): Buffer {
  if (!block) {
    block = Buffer.alloc(8 << 20);
    const r = rng(12345);
    for (let i = 0; i < block.length; i += 4) block.writeUInt32LE((r() * 0x100000000) >>> 0, i);
  }
  return block;
}

/** Deterministischer, je Seed eindeutiger Inhalt beliebiger Größe (schnell, auch für 200 MB). */
export function content(seed: number, size: number): Buffer {
  const b = bigBlock();
  const out = Buffer.allocUnsafe(size);
  const header = Buffer.from(`seed=${seed};size=${size};`);
  let off = 0;
  let pos = (Math.abs(seed) * 7919) % (b.length - 1);
  while (off < size) {
    const n = Math.min(size - off, b.length - pos);
    b.copy(out, off, pos, pos + n);
    off += n; pos = 0;
  }
  header.copy(out, 0, 0, Math.min(header.length, size));
  return out;
}

export function sha256(buf: Buffer | string): string {
  return createHash('sha256').update(buf).digest('hex');
}

export function mkTmp(prefix: string, base = process.env.SPIKE_BASE ?? os.tmpdir()): string {
  // realpath: macOS /var -> /private/var, Windows 8.3-Kurznamen (RUNNER~1)
  return fs.realpathSync.native(fs.mkdtempSync(path.join(base, prefix)));
}

export class Fx {
  root: string;
  constructor(root: string) { this.root = root; }
  abs(rel: string) { return path.join(this.root, ...rel.split('/')); }
  write(rel: string, data: Buffer | string) {
    const p = this.abs(rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, data);
  }
  file(rel: string, seed: number, size = 2000 + (seed % 5000)) { this.write(rel, content(seed, size)); }
  rename(a: string, b: string) {
    fs.mkdirSync(path.dirname(this.abs(b)), { recursive: true });
    fs.renameSync(this.abs(a), this.abs(b));
  }
  rm(rel: string) { fs.rmSync(this.abs(rel), { recursive: true, force: true }); }
  copy(a: string, b: string) { fs.mkdirSync(path.dirname(this.abs(b)), { recursive: true }); fs.copyFileSync(this.abs(a), this.abs(b)); }
  read(rel: string) { return fs.readFileSync(this.abs(rel)); }
  append(rel: string, s: string) { fs.appendFileSync(this.abs(rel), s); }
  exists(rel: string) { return fs.existsSync(this.abs(rel)); }
  list(rel = ''): string[] { return fs.readdirSync(this.abs(rel)); }
  ino(rel: string) { return fs.statSync(this.abs(rel), { bigint: true }).ino.toString(); }
  /** "Sicheres Speichern": temporäre Datei schreiben, über das Original umbenennen */
  safeSave(rel: string, data: Buffer | string, backup = false) {
    const tmp = rel + '.tmp';
    this.write(tmp, data);
    if (backup) fs.renameSync(this.abs(rel), this.abs(rel + '.bak'));
    fs.renameSync(this.abs(tmp), this.abs(rel));
  }
  filler(dir: string, n: number, seed: number) { for (let i = 0; i < n; i++) this.file(`${dir}/notiz-${i}.txt`, seed + i, 300 + i * 17); }
}

// ---------- KiCad (strukturell realistisch, KiCad-8-Format, selbst erzeugt) ----------
function uuid(r: () => number): string {
  const h = () => Math.floor(r() * 16).toString(16);
  const s = (n: number) => Array.from({ length: n }, h).join('');
  return `${s(8)}-${s(4)}-4${s(3)}-a${s(3)}-${s(12)}`;
}

export interface KiProject { files: Record<string, string> }

/**
 * Erzeugt ein KiCad-8-Projekt. projectInSheets: Symbol-Instanzen tragen den Projektnamen
 * (so speichert KiCad 7/8 es in JEDEM Blatt: (instances (project "name" ...))).
 */
export function kicadProject(stem: string, seed: number, sheets: string[], projectInSheets = true): KiProject {
  const r = rng(seed);
  const rootUuid = uuid(r);
  const files: Record<string, string> = {};
  const sym = (ref: string, value: string, x: number, y: number, sheetPath: string, proj: boolean) => `  (symbol (lib_id "Device:R") (at ${x} ${y} 0) (unit 1)
    (in_bom yes) (on_board yes) (dnp no) (uuid "${uuid(r)}")
    (property "Reference" "${ref}" (at ${x + 2} ${y - 1} 0) (effects (font (size 1.27 1.27))))
    (property "Value" "${value}" (at ${x + 2} ${y + 1} 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" "Resistor_SMD:R_0603_1608Metric" (at ${x} ${y} 0) (effects (font (size 1.27 1.27)) hide))
    (pin "1" (uuid "${uuid(r)}")) (pin "2" (uuid "${uuid(r)}"))
${proj ? `    (instances (project "${stem}" (path "${sheetPath}" (reference "${ref}") (unit 1))))\n` : ''}  )
`;
  const sheetUuids = sheets.map(() => uuid(r));
  let main = `(kicad_sch (version 20231120) (generator "eeschema") (generator_version "8.0")
  (uuid "${rootUuid}")
  (paper "A4")
  (title_block (title "${stem}") (rev "A"))
  (lib_symbols
    (symbol "Device:R" (pin_numbers hide) (pin_names (offset 0)) (exclude_from_sim no) (in_bom yes) (on_board yes)
      (property "Reference" "R" (at 2.032 0 90) (effects (font (size 1.27 1.27))))
      (symbol "R_0_1" (rectangle (start -1.016 -2.54) (end 1.016 2.54) (stroke (width 0.254) (type default)) (fill (type none))))
      (symbol "R_1_1" (pin passive line (at 0 3.81 270) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
        (pin passive line (at 0 -3.81 90) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27))))))
    )
  )
`;
  for (let i = 0; i < 12; i++) main += sym(`R${i + 1}`, `${(i + 1) * 10}k`, 50 + i * 5, 60, `/${rootUuid}`, true);
  sheets.forEach((sh, i) => {
    main += `  (sheet (at ${100 + i * 30} 100) (size 25 15) (fields_autoplaced yes) (stroke (width 0.1524) (type solid)) (fill (color 0 0 0 0.0000))
    (uuid "${sheetUuids[i]}")
    (property "Sheetname" "${sh}" (at ${100 + i * 30} 99 0) (effects (font (size 1.27 1.27)) (justify left bottom)))
    (property "Sheetfile" "${sh}.kicad_sch" (at ${100 + i * 30} 116 0) (effects (font (size 1.27 1.27)) (justify left top)))
    (instances (project "${stem}" (path "/${rootUuid}" (page "${i + 2}"))))
  )
`;
  });
  main += `  (sheet_instances (path "/" (page "1")))\n)\n`;
  files[`${stem}.kicad_sch`] = main;
  sheets.forEach((sh, i) => {
    let s = `(kicad_sch (version 20231120) (generator "eeschema") (generator_version "8.0")
  (uuid "${uuid(r)}")
  (paper "A4")
  (title_block (title "${sh}"))
  (lib_symbols)
`;
    for (let k = 0; k < 20; k++) s += sym(`R${100 * (i + 1) + k}`, `${k + 1}k`, 40 + k * 4, 80, `/${rootUuid}/${sheetUuids[i]}`, projectInSheets);
    s += ')\n';
    files[`${sh}.kicad_sch`] = s;
  });
  files[`${stem}.kicad_pro`] = JSON.stringify({
    board: { design_settings: { defaults: { board_outline_line_width: 0.1, copper_line_width: 0.2 }, rules: { min_clearance: 0.2 } }, layer_presets: [] },
    boards: [], cvpcb: { equivalence_files: [] }, libraries: { pinned_footprint_libs: [], pinned_symbol_libs: [] },
    meta: { filename: `${stem}.kicad_pro`, version: 1 },
    net_settings: { classes: [{ name: 'Default', clearance: 0.2, track_width: 0.25 }], meta: { version: 3 } },
    pcbnew: { last_paths: { gencad: '', idf: '', netlist: '', step: `${stem}.step` }, page_layout_descr_file: '' },
    schematic: { legacy_lib_dir: '', legacy_lib_list: [] },
    sheets: [[rootUuid, 'Root'], ...sheets.map((s, i) => [sheetUuids[i], s])],
    text_variables: {},
  }, null, 2) + '\n';
  files[`${stem}.kicad_prl`] = JSON.stringify({
    board: { active_layer: 0, visible_layers: 'fffffff_ffffffff', high_contrast_mode: 0 },
    meta: { filename: `${stem}.kicad_prl`, version: 3 },
    project: { files: [] },
  }, null, 2) + '\n';
  let pcb = `(kicad_pcb (version 20240108) (generator "pcbnew") (generator_version "8.0")
  (general (thickness 1.6) (legacy_teardrops no))
  (paper "A4")
  (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "")
`;
  for (let i = 0; i < 30; i++) pcb += `  (footprint "Resistor_SMD:R_0603_1608Metric" (layer "F.Cu") (uuid "${uuid(r)}") (at ${10 + i * 3} 20)
    (property "Reference" "R${i + 1}" (at 0 -1.4 0) (layer "F.SilkS") (uuid "${uuid(r)}"))
    (pad "1" smd roundrect (at -0.8 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25))
    (pad "2" smd roundrect (at 0.8 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25))
  )
`;
  pcb += ')\n';
  files[`${stem}.kicad_pcb`] = pcb;
  files['sym-lib-table'] = '(sym_lib_table\n  (version 7)\n  (lib (name "Projekt")(type "KiCad")(uri "${KIPRJMOD}/lib/projekt.kicad_sym")(options "")(descr ""))\n)\n';
  files['fp-lib-table'] = '(fp_lib_table\n  (version 7)\n  (lib (name "Projekt")(type "KiCad")(uri "${KIPRJMOD}/lib/projekt.pretty")(options "")(descr ""))\n)\n';
  return { files };
}

/** "Speichern unter": neuer Stamm; Projektname in .kicad_pro/.kicad_prl/Hauptblatt (und ggf. allen Blättern) ersetzt. */
export function kicadSaveAs(p: KiProject, oldStem: string, newStem: string): KiProject {
  const files: Record<string, string> = {};
  for (const [name, txt] of Object.entries(p.files)) {
    const nn = name.startsWith(oldStem + '.') ? newStem + name.slice(oldStem.length) : name;
    files[nn] = txt.split(`"${oldStem}`).join(`"${newStem}`).split(`(title "${oldStem}")`).join(`(title "${newStem}")`);
  }
  return { files };
}

export function writeProject(fx: Fx, dir: string, p: KiProject) {
  for (const [n, t] of Object.entries(p.files)) fx.write(dir ? `${dir}/${n}` : n, t);
}
