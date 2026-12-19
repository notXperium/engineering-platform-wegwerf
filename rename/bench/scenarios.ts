// Feste Szenarien 1–15, jeweils "beim Start" und "live".
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Fx, content, kicadProject, kicadSaveAs, writeProject, sha256 } from './fixtures.ts';
import type { Expect } from './check.ts';
import type { Artifact } from '../src/types.ts';

export interface Ctx { fx: Fx; store: Artifact[]; info: Record<string, unknown>; done?: Promise<void> }

export interface Scenario {
  id: string;
  group: number;
  title: string;
  setup(fx: Fx): void;
  act(c: Ctx): void | Promise<void>;
  expect(c: Ctx): Expect[];
  /** zusätzliche Prüfung nach dem Abgleich; liefert Fehlertext oder null */
  post?(c: Ctx, hashOf: (key: string) => string | undefined): string | null;
}

const NFC = 'Gehäuse-Übersicht.pdf'.normalize('NFC');
const NFD = 'Gehäuse-Übersicht.pdf'.normalize('NFD');

/** Schreiber als eigener Prozess: hängt n Blöcke im Abstand von ms an. */
export function slowWriter(file: string, chunks: number, chunkSize: number, ms: number): Promise<void> {
  const code = `const fs=require('fs');let i=0;const f=${JSON.stringify(file)};
const fd=fs.openSync(f,'a');const t=setInterval(()=>{const b=Buffer.alloc(${chunkSize},65+(i%26));fs.writeSync(fd,b);i++;if(i>=${chunks}){clearInterval(t);fs.closeSync(fd);}},${ms});`;
  return new Promise((res, rej) => {
    const p = spawn(process.execPath, ['-e', code], { stdio: 'inherit' });
    p.on('exit', (c) => (c === 0 ? res() : rej(new Error('writer exit ' + c))));
  });
}

export const scenarios: Scenario[] = [
  {
    id: '1', group: 1, title: 'Umbenennen im selben Ordner',
    setup: (fx) => { fx.filler('doku', 5, 100); fx.file('doku/datenblatt.pdf', 1, 50_000); },
    act: ({ fx }) => fx.rename('doku/datenblatt.pdf', 'doku/datenblatt_v2.pdf'),
    expect: () => [{ of: 'doku/datenblatt.pdf', is: 'renamed', to: 'doku/datenblatt_v2.pdf' }, { of: 'doku/notiz-0.txt', is: 'unchanged' }],
  },
  {
    id: '2', group: 2, title: 'Verschieben in anderen Ordner',
    setup: (fx) => { fx.filler('cad', 5, 200); fx.file('cad/gehaeuse.step', 2, 80_000); fx.write('cad/archiv/.keep', 'x'); },
    act: ({ fx }) => fx.rename('cad/gehaeuse.step', 'cad/archiv/gehaeuse.step'),
    expect: () => [{ of: 'cad/gehaeuse.step', is: 'renamed', to: 'cad/archiv/gehaeuse.step' }],
  },
  {
    id: '3', group: 3, title: 'Umbenennen und Verschieben zugleich',
    setup: (fx) => { fx.filler('bilder', 5, 300); fx.file('bilder/IMG_0001.jpg', 3, 120_000); fx.write('doku/.keep', 'x'); },
    act: ({ fx }) => fx.rename('bilder/IMG_0001.jpg', 'doku/platine-oben.jpg'),
    expect: () => [{ of: 'bilder/IMG_0001.jpg', is: 'renamed', to: 'doku/platine-oben.jpg' }],
  },
  {
    id: '4', group: 4, title: 'Ganzen Ordner umbenennen (60 Dateien, darunter 2 inhaltsgleiche)',
    setup: (fx) => {
      for (let i = 0; i < 58; i++) fx.file(`lieferanten/sub${i % 4}/teil-${i}.pdf`, 400 + i, 3000 + i * 50);
      fx.write('lieferanten/agb-a.pdf', content(999, 7777));
      fx.write('lieferanten/agb-b.pdf', content(999, 7777));
    },
    act: ({ fx }) => fx.rename('lieferanten', 'zulieferer'),
    expect: () => [
      ...Array.from({ length: 58 }, (_, i): Expect => ({ of: `lieferanten/sub${i % 4}/teil-${i}.pdf`, is: 'renamed', to: `zulieferer/sub${i % 4}/teil-${i}.pdf` })),
      { of: 'lieferanten/agb-a.pdf', is: 'renamed', to: 'zulieferer/agb-a.pdf' },
      { of: 'lieferanten/agb-b.pdf', is: 'renamed', to: 'zulieferer/agb-b.pdf' },
    ],
  },
  {
    id: '5a', group: 5, title: 'Umbenannt + Inhalt geändert (in-place, Datei-ID bleibt), ähnlicher Name',
    setup: (fx) => { fx.filler('mech', 4, 500); fx.file('mech/halter.FCStd', 5, 40_000); },
    act: ({ fx }) => { fx.append('mech/halter.FCStd', 'Änderung'); fx.rename('mech/halter.FCStd', 'mech/halter_v2.FCStd'); },
    expect: () => [{ of: 'mech/halter.FCStd', is: 'question', cand: 'mech/halter_v2.FCStd', reason: 'content-changed' }, { added: 'mech/halter_v2.FCStd' }],
  },
  {
    id: '5b', group: 5, title: 'Umbenannt + geändert per sicherem Speichern (neue Datei-ID), anderer Name, gleicher Ordner, ähnliche Größe',
    setup: (fx) => { fx.filler('elektro', 4, 600); fx.file('elektro/stueckliste.csv', 6, 20_000); },
    act: ({ fx }) => { const b = Buffer.concat([fx.read('elektro/stueckliste.csv'), Buffer.from('R99;10k\n')]); fx.rm('elektro/stueckliste.csv'); fx.write('elektro/BOM-final.csv', b); },
    expect: () => [{ of: 'elektro/stueckliste.csv', is: 'question', cand: 'elektro/BOM-final.csv', reason: 'content-changed' }],
  },
  {
    id: '5c', group: 5, title: 'Umbenannt + stark geändert, anderer Ordner, unähnlicher Name, neue Datei-ID (Grenzfall)',
    setup: (fx) => { fx.file('a/konzept.odt', 7, 30_000); fx.write('b/.keep', 'x'); },
    act: ({ fx }) => { fx.rm('a/konzept.odt'); fx.file('b/pflichtenheft-2027.odt', 77, 90_000); },
    expect: () => [{ of: 'a/konzept.odt', is: 'missing-or-question', cand: 'b/pflichtenheft-2027.odt' }, { added: 'b/pflichtenheft-2027.odt' }],
  },
  {
    id: '6a', group: 6, title: 'Zwei inhaltsgleiche Dateien, eine umbenannt',
    setup: (fx) => { fx.write('norm/din-a.pdf', content(66, 9000)); fx.write('norm/din-b.pdf', content(66, 9000)); },
    act: ({ fx }) => fx.rename('norm/din-a.pdf', 'norm/din-912.pdf'),
    expect: () => [{ of: 'norm/din-a.pdf', is: 'renamed', to: 'norm/din-912.pdf' }, { of: 'norm/din-b.pdf', is: 'unchanged' }],
  },
  {
    id: '6b', group: 6, title: 'Zwei inhaltsgleiche Dateien, beide umbenannt (verschiedene neue Namen)',
    setup: (fx) => { fx.write('norm/din-a.pdf', content(66, 9000)); fx.write('norm/din-b.pdf', content(66, 9000)); },
    act: ({ fx }) => { fx.rename('norm/din-a.pdf', 'norm/x1.pdf'); fx.rename('norm/din-b.pdf', 'norm/x2.pdf'); },
    expect: () => [
      { of: 'norm/din-a.pdf', is: 'question', cand: 'norm/x1.pdf', reason: 'ambiguous-hash' },
      { of: 'norm/din-b.pdf', is: 'question', cand: 'norm/x2.pdf', reason: 'ambiguous-hash' },
    ],
  },
  {
    id: '6c', group: 6, title: 'Zwei inhaltsgleiche Dateien, beide mit gleichem Namen verschoben',
    setup: (fx) => { fx.write('alt/din-a.pdf', content(66, 9000)); fx.write('alt/din-b.pdf', content(66, 9000)); fx.write('neu/.keep', 'x'); },
    act: ({ fx }) => { fx.rename('alt/din-a.pdf', 'neu/din-a.pdf'); fx.rename('alt/din-b.pdf', 'neu/din-b.pdf'); },
    expect: () => [{ of: 'alt/din-a.pdf', is: 'renamed', to: 'neu/din-a.pdf' }, { of: 'alt/din-b.pdf', is: 'renamed', to: 'neu/din-b.pdf' }],
  },
  {
    id: '7', group: 7, title: 'Kopie (Original bleibt)',
    setup: (fx) => { fx.file('cad/platte.step', 8, 60_000); },
    act: ({ fx }) => fx.copy('cad/platte.step', 'cad/platte - Kopie.step'),
    expect: () => [{ of: 'cad/platte.step', is: 'unchanged' }, { added: 'cad/platte - Kopie.step' }],
  },
  {
    id: '8a', group: 8, title: 'Löschen',
    setup: (fx) => { fx.filler('x', 3, 700); fx.file('x/alt.pdf', 9, 10_000); },
    act: ({ fx }) => fx.rm('x/alt.pdf'),
    expect: () => [{ of: 'x/alt.pdf', is: 'missing' }],
  },
  {
    id: '8b', group: 8, title: 'Neue Datei',
    setup: (fx) => { fx.filler('x', 3, 700); },
    act: ({ fx }) => fx.file('x/neu.pdf', 10, 10_000),
    expect: () => [{ added: 'x/neu.pdf' }, { of: 'x/notiz-0.txt', is: 'unchanged' }],
  },
  {
    id: '9', group: 9, title: 'Nur Groß-/Kleinschreibung (Gehaeuse.STEP → gehaeuse.step)',
    setup: (fx) => { fx.file('cad/Gehaeuse.STEP', 11, 30_000); fx.filler('cad', 2, 800); },
    act: ({ fx }) => fx.rename('cad/Gehaeuse.STEP', 'cad/gehaeuse.step'),
    expect: () => [{ of: 'cad/Gehaeuse.STEP', is: 'renamed', to: 'cad/gehaeuse.step' }],
  },
  {
    id: '10a', group: 10, title: 'Umlaut-Name als NFC angelegt, unverändert',
    setup: (fx) => { fx.file(`u/${NFC}`, 12, 5000); },
    act: () => {},
    expect: () => [{ of: `u/${NFC}`, is: 'unchanged' }],
  },
  {
    id: '10b', group: 10, title: 'Umlaut-Name als NFD angelegt (Schlüssel muss NFC sein), unverändert',
    setup: (fx) => { fx.file(`u/${NFD}`, 13, 5000); },
    act: (c) => { c.info.rawNames = c.fx.list('u').map((n) => (n === NFC ? 'NFC' : n === NFD ? 'NFD' : n)); },
    expect: () => [{ of: `u/${NFC}`, is: 'unchanged' }],
  },
  {
    id: '10c', group: 10, title: 'Umlaut-Datei NFC → NFD umbenannt (gleicher sichtbarer Name)',
    setup: (fx) => { fx.file(`u/${NFC}`, 14, 5000); },
    act: (c) => { c.fx.rename(`u/${NFC}`, `u/${NFD}`); c.info.rawNames = c.fx.list('u').map((n) => (n === NFC ? 'NFC' : n === NFD ? 'NFD' : n)); },
    expect: () => [{ of: `u/${NFC}`, is: 'unchanged' }],
  },
  {
    id: '10d', group: 10, title: 'Zweite Datei mit NFD-Namen neben NFC-Datei anlegen',
    setup: (fx) => { fx.file(`u/${NFC}`, 15, 5000); },
    act: (c) => {
      fs.writeFileSync(path.join(c.fx.abs('u'), NFD), content(16, 6000));
      const names = c.fx.list('u');
      c.info.rawNames = names.map((n) => (n === NFC ? 'NFC' : n === NFD ? 'NFD' : n));
      c.info.twoFiles = names.length === 2;
    },
    expect: (c) => c.info.twoFiles
      ? [{ of: `u/${NFC}`, is: 'question', reason: 'name-conflict' }]
      // Dateisystem normalisierungs-unempfindlich: Schreiben traf die vorhandene Datei -> geändert
      : [{ of: `u/${NFC}`, is: 'modified' }],
  },
  {
    id: '10e', group: 10, title: 'Umlaut-Datei verschoben, neuer Name in NFD geschrieben',
    setup: (fx) => { fx.file('u/plan.pdf', 17, 5000); fx.write('ü/.keep'.normalize('NFC'), 'x'); },
    act: ({ fx }) => fx.rename('u/plan.pdf', `${'ü'.normalize('NFC')}/${'Plän.pdf'.normalize('NFD')}`),
    expect: () => [{ of: 'u/plan.pdf', is: 'renamed', to: `ü/Plän.pdf`.normalize('NFC') }],
  },
  {
    id: '11a', group: 11, title: 'Sicheres Speichern (tmp schreiben, über Original umbenennen)',
    setup: (fx) => { fx.file('doku/spez.docx', 18, 25_000); fx.filler('doku', 2, 900); },
    act: ({ fx }) => fx.safeSave('doku/spez.docx', content(19, 26_000)),
    expect: () => [{ of: 'doku/spez.docx', is: 'modified' }, { notAdded: 'doku/spez.docx.tmp' }],
  },
  {
    id: '11b', group: 11, title: 'Sicheres Speichern mit Sicherungskopie (datei → datei.bak, neue datei)',
    setup: (fx) => { fx.file('doku/spez.docx', 20, 25_000); },
    act: ({ fx }) => fx.safeSave('doku/spez.docx', content(21, 24_000), true),
    expect: () => [{ of: 'doku/spez.docx', is: 'modified' }, { notAdded: 'doku/spez.docx.bak' }],
  },
  {
    id: '11c', group: 11, title: 'Office-Muster (Original → ~WRL0001.tmp, ~$-Sperrdatei, neue Datei, Aufräumen)',
    setup: (fx) => { fx.file('doku/kalk.xlsx', 22, 25_000); },
    act: ({ fx }) => {
      fx.write('doku/~$kalk.xlsx', 'lock');
      fx.write('doku/A1B2C3.tmp', content(23, 26_000));
      fx.rename('doku/kalk.xlsx', 'doku/~WRL0001.tmp');
      fx.rename('doku/A1B2C3.tmp', 'doku/kalk.xlsx');
      fx.rm('doku/~WRL0001.tmp');
      fx.rm('doku/~$kalk.xlsx');
    },
    expect: () => [{ of: 'doku/kalk.xlsx', is: 'modified' }],
  },
  {
    id: '11d', group: 11, title: 'Hilfsdateien werden ignoriert',
    setup: (fx) => { fx.file('cad/teil.FCStd', 24, 10_000); },
    act: ({ fx }) => {
      fx.write('cad/.DS_Store', 'x'); fx.write('cad/~$teil.xlsx', 'x'); fx.write('cad/teil.FCStd1', content(24, 10_000));
      fx.write('cad/proj-backups/proj-2026.zip', 'x'); fx.write('cad/.~lock.teil.ods#', 'x'); fx.write('cad/x.tmp', 'x');
      fx.write('cad/fp-info-cache', 'x'); fx.write('cad/~proj.kicad_sch.lck', 'x');
    },
    expect: () => [
      { of: 'cad/teil.FCStd', is: 'unchanged' },
      ...['cad/.DS_Store', 'cad/~$teil.xlsx', 'cad/teil.FCStd1', 'cad/proj-backups/proj-2026.zip', 'cad/.~lock.teil.ods#', 'cad/x.tmp', 'cad/fp-info-cache', 'cad/~proj.kicad_sch.lck']
        .map((k): Expect => ({ notAdded: k })),
    ],
  },
  {
    id: '12', group: 12, title: 'Datei wird während des Abgleichs noch geschrieben',
    setup: (fx) => { fx.file('log/messung.csv', 25, 1000); fx.filler('log', 2, 950); },
    act: (c) => {
      // läuft im Hintergrund weiter, während abgeglichen wird (3 s lang)
      c.done = Promise.all([
        slowWriter(c.fx.abs('log/messung.csv'), 30, 64 * 1024, 100),
        slowWriter(c.fx.abs('log/neu-wachsend.bin'), 30, 64 * 1024, 100),
      ]).then(() => {});
    },
    expect: () => [{ of: 'log/messung.csv', is: 'modified' }, { added: 'log/neu-wachsend.bin' }],
    post: (c, hashOf) => {
      const errs: string[] = [];
      for (const k of ['log/messung.csv', 'log/neu-wachsend.bin']) {
        const h = hashOf(k);
        const real = sha256(c.fx.read(k));
        if (h !== real) errs.push(`${k}: gespeicherter Hash ${h?.slice(0, 8)} ≠ Endinhalt ${real.slice(0, 8)}`);
      }
      return errs.length ? errs.join('; ') : null;
    },
  },
  {
    id: '13a', group: 13, title: 'KiCad: Projektordner umbenennen/verschieben',
    setup: (fx) => { writeProject(fx, 'hw/motor', kicadProject('motor', 1, ['power', 'mcu'])); fx.write('hw/motor/motor-backups/motor-2026.zip', 'x'); fx.write('hw/motor/fp-info-cache', 'x'); fx.write('archiv/.keep', 'x'); },
    act: ({ fx }) => fx.rename('hw/motor', 'archiv/motorsteuerung'),
    expect: () => [{ of: 'hw/motor/motor', is: 'renamed', to: 'archiv/motorsteuerung/motor' }],
  },
  {
    id: '13b1', group: 13, title: 'KiCad: Speichern unter neuem Namen (neuer Ordner, alter gelöscht), Unterblätter ohne Projektnamen',
    setup: (fx) => { writeProject(fx, 'hw/motor', kicadProject('motor', 2, ['power', 'mcu', 'io'], false)); },
    act: ({ fx }) => { const p = kicadSaveAs(kicadProject('motor', 2, ['power', 'mcu', 'io'], false), 'motor', 'antrieb'); writeProject(fx, 'hw/antrieb', p); fx.rm('hw/motor'); },
    expect: () => [{ of: 'hw/motor/motor', is: 'renamed', to: 'hw/antrieb/antrieb' }],
  },
  {
    id: '13b2', group: 13, title: 'KiCad: Speichern unter (KiCad-8-realistisch: Projektname in allen Blättern), alter gelöscht',
    setup: (fx) => { writeProject(fx, 'hw/motor', kicadProject('motor', 3, ['power', 'mcu'], true)); },
    act: ({ fx }) => { const p = kicadSaveAs(kicadProject('motor', 3, ['power', 'mcu'], true), 'motor', 'antrieb'); writeProject(fx, 'hw/antrieb', p); fx.rm('hw/motor'); },
    expect: () => [{ of: 'hw/motor/motor', is: 'question', reason: 'bundle-partial', cand: 'hw/antrieb/antrieb.kicad_pro' }],
  },
  {
    id: '13b3', group: 13, title: 'KiCad: Speichern unter, altes Projekt bleibt',
    setup: (fx) => { writeProject(fx, 'hw/motor', kicadProject('motor', 4, ['power'], true)); },
    act: ({ fx }) => { writeProject(fx, 'hw/antrieb', kicadSaveAs(kicadProject('motor', 4, ['power'], true), 'motor', 'antrieb')); },
    expect: () => [{ of: 'hw/motor/motor', is: 'unchanged' }, { added: 'hw/antrieb/antrieb.kicad_pro' }],
  },
  {
    id: '13c', group: 13, title: 'KiCad: nur ein Blatt geändert',
    setup: (fx) => { writeProject(fx, 'hw/motor', kicadProject('motor', 5, ['power', 'mcu'])); },
    act: ({ fx }) => fx.append('hw/motor/power.kicad_sch', '\n'),
    expect: () => [{ of: 'hw/motor/motor', is: 'modified' }, { notAdded: 'hw/motor/power.kicad_sch' }],
  },
  {
    id: '15', group: 15, title: 'Umbenannt UND am alten Pfad neue Datei angelegt',
    setup: (fx) => { fx.file('cad/rahmen.step', 26, 40_000); },
    act: ({ fx }) => { fx.rename('cad/rahmen.step', 'cad/rahmen-alt.step'); fx.file('cad/rahmen.step', 27, 41_000); },
    expect: () => [{ of: 'cad/rahmen.step', is: 'question', reason: 'modified-or-replaced', cand: 'cad/rahmen-alt.step' }],
  },
];
