// Prüfung von Dateinamen auf Fallen zwischen macOS, Windows und Linux – reine Funktion über eine Pfadliste
// (z. B. aus `git ls-files` vor dem Sichern oder aus `git ls-tree -r` vor dem Übernehmen eines fremden Stands).

export interface PathProblem {
  kind:
    | 'nicht-NFC' // Name ist nicht in Unicode-Normalform C (z. B. zerlegte Umlaute von macOS)
    | 'gleich-bis-auf-schreibweise' // zwei Namen unterscheiden sich nur in Groß-/Kleinschreibung oder Unicode-Form
    | 'windows-zeichen' // < > : " | ? * \ oder Steuerzeichen
    | 'windows-name' // CON, PRN, AUX, NUL, COM1…, LPT1…
    | 'endet-auf-punkt-oder-leerzeichen'
    | 'namensteil-zu-lang' // ein Ordner- oder Dateiname über 255 Bytes
    | 'pfad-lang'; // relativer Pfad so lang, dass der volle Pfad unter Windows leicht über 260 Zeichen kommt
  paths: string[];
  detail: string;
}

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const BAD_CHARS = /[<>:"|?*\\\u0000-\u001f]/;

/** Schlüssel, unter dem macOS (APFS/HFS+) und Windows (NTFS) zwei Namen als denselben ansehen. */
export function foldName(p: string): string {
  return p.normalize('NFC').toLowerCase().normalize('NFC');
}

export function portabilityProblems(paths: readonly string[], maxRelativeLength = 180): PathProblem[] {
  const problems: PathProblem[] = [];
  // Kollisionen: ganze Pfade und jede Ordnerebene
  const spellings = new Map<string, Set<string>>();
  const add = (p: string): void => {
    const key = foldName(p);
    let set = spellings.get(key);
    if (!set) spellings.set(key, (set = new Set()));
    set.add(p);
  };
  for (const p of paths) {
    add(p);
    const parts = p.split('/');
    for (let i = 1; i < parts.length; i++) add(parts.slice(0, i).join('/') + '/');
  }
  for (const set of spellings.values()) {
    if (set.size > 1) {
      const list = [...set].sort();
      problems.push({ kind: 'gleich-bis-auf-schreibweise', paths: list, detail: 'unter macOS und Windows ist das derselbe Name; nur eine der Dateien landet auf der Platte' });
    }
  }
  for (const p of paths) {
    if (p !== p.normalize('NFC')) problems.push({ kind: 'nicht-NFC', paths: [p], detail: 'zerlegte Umlaute; macOS-Git sieht die Datei unter anderem Namen' });
    const parts = p.split('/');
    for (const part of parts) {
      if (BAD_CHARS.test(part)) problems.push({ kind: 'windows-zeichen', paths: [p], detail: `„${part}“ enthält ein unter Windows verbotenes Zeichen` });
      if (RESERVED.test(part)) problems.push({ kind: 'windows-name', paths: [p], detail: `„${part}“ ist unter Windows ein Gerätename` });
      if (/[. ]$/.test(part)) problems.push({ kind: 'endet-auf-punkt-oder-leerzeichen', paths: [p], detail: `„${part}“ endet auf Punkt oder Leerzeichen` });
      if (Buffer.byteLength(part, 'utf8') > 255) problems.push({ kind: 'namensteil-zu-lang', paths: [p], detail: 'ein Namensteil hat mehr als 255 Bytes' });
    }
    if (p.length > maxRelativeLength) problems.push({ kind: 'pfad-lang', paths: [p], detail: `${p.length} Zeichen; mit dem Projektordner davor über 260 Zeichen – Git und die App können das, viele Windows-Programme nicht` });
  }
  return problems;
}
