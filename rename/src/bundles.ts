import { baseOf, dirOf, extOf, joinKey, stemOf } from './paths.ts';

export interface BundleShape {
  dir: string;
  stem: string;
  members: string[]; // projekt-relative Schlüssel, sortiert
}

/** Dateien, die in vielen Projekten identisch sind – zählen nicht für die Mehrheit. */
export const GENERIC_MEMBERS = new Set(['sym-lib-table', 'fp-lib-table']);

export function isGenericMember(key: string): boolean {
  return GENERIC_MEMBERS.has(baseOf(key));
}

const STEM_EXTS = ['kicad_pro', 'kicad_sch', 'kicad_pcb', 'kicad_prl', 'kicad_dru'];

/**
 * Erkennt KiCad-Projekte in einer Liste von Schlüsseln (reine Funktion).
 * Regel: Ordner mit name.kicad_pro -> Bündel aus name.{kicad_pro,kicad_sch,kicad_pcb,kicad_prl,kicad_dru},
 * sym-lib-table, fp-lib-table und – wenn genau ein .kicad_pro im Ordner liegt – allen weiteren
 * .kicad_sch (Schaltplanblätter) direkt im Ordner. Backups/Caches/Sperren sind über paths.ts ausgeblendet.
 */
export function detectBundles(keys: Iterable<string>): BundleShape[] {
  const byDir = new Map<string, string[]>();
  for (const k of keys) {
    const d = dirOf(k);
    let a = byDir.get(d);
    if (!a) byDir.set(d, (a = []));
    a.push(k);
  }
  const out: BundleShape[] = [];
  for (const [dir, files] of byDir) {
    const pros = files.filter((k) => extOf(k) === 'kicad_pro');
    if (pros.length === 0) continue;
    const names = new Set(files.map(baseOf));
    for (const pro of pros) {
      const stem = stemOf(pro);
      const members = new Set<string>();
      for (const e of STEM_EXTS) if (names.has(`${stem}.${e}`)) members.add(joinKey(dir, `${stem}.${e}`));
      for (const g of GENERIC_MEMBERS) if (names.has(g)) members.add(joinKey(dir, g));
      if (pros.length === 1) for (const k of files) if (extOf(k) === 'kicad_sch') members.add(k);
      out.push({ dir, stem, members: [...members].sort() });
    }
  }
  return out;
}

/** Relativer Pfad eines Mitglieds im Bündel, mit Stamm ersetzt durch "{stem}" (für Rollen-Zuordnung). */
export function roleOf(memberKey: string, dir: string, stem: string): string {
  const rel = dir === '' ? memberKey : memberKey.slice(dir.length + 1);
  return rel.startsWith(stem + '.') ? '{stem}' + rel.slice(stem.length) : rel;
}
