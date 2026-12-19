import path from 'node:path';

/** Projekt-relativer, NFC-normalisierter Schlüssel mit "/" als Trenner. */
export function toKey(root: string, abs: string): string {
  const rel = path.relative(root, abs);
  return rel.split(path.sep).join('/').normalize('NFC');
}

export function dirOf(key: string): string {
  const i = key.lastIndexOf('/');
  return i < 0 ? '' : key.slice(0, i);
}

export function baseOf(key: string): string {
  const i = key.lastIndexOf('/');
  return i < 0 ? key : key.slice(i + 1);
}

export function extOf(key: string): string {
  const b = baseOf(key);
  const i = b.lastIndexOf('.');
  return i <= 0 ? '' : b.slice(i + 1).toLowerCase();
}

export function stemOf(key: string): string {
  const b = baseOf(key);
  const i = b.lastIndexOf('.');
  return i <= 0 ? b : b.slice(0, i);
}

export function joinKey(dir: string, name: string): string {
  return dir === '' ? name : dir + '/' + name;
}

/**
 * Hilfsdateien, die nie Artefakte werden. Ordnernamen werden beim Durchlaufen
 * übersprungen (isIgnoredDir), Dateinamen hier.
 */
const IGNORED_FILE_PATTERNS: RegExp[] = [
  /^\.DS_Store$/,
  /^\._/,                    // AppleDouble auf Fremd-Dateisystemen
  /^Thumbs\.db$/i,
  /^desktop\.ini$/i,
  /^~\$/,                    // Office-Sperrdateien ~$datei.xlsx
  /^\.~lock\..*#$/,          // LibreOffice
  /\.FCStd\d+$/,             // FreeCAD-Sicherungen datei.FCStd1
  /\.tmp$/i,
  /\.temp$/i,
  /\.bak$/i,
  /~$/,
  /\.swp$/,
  /^\.#/,
  /\.lck$/i,                 // KiCad-Sperrdateien (~name.kicad_sch.lck)
  /^_autosave-/,             // KiCad Autosave
  /^fp-info-cache$/,         // KiCad Cache
  /\.sb-[0-9a-f]+-[A-Za-z0-9]+$/, // macOS Safe-Save-Zwischendateien
  /\.crdownload$/i,
  /\.part$/i,
];

const IGNORED_DIR_PATTERNS: RegExp[] = [
  /-backups$/,               // KiCad name-backups/
  /^\.git$/,
  /^\.app$/,                 // eigener Datenordner der App
  /^#auto_saved_files#$/,
  /^\.Trash/,
  /^\$RECYCLE\.BIN$/i,
  /^\.TemporaryItems$/,
  /^node_modules$/,
];

export function isIgnoredFile(name: string): boolean {
  return IGNORED_FILE_PATTERNS.some((r) => r.test(name));
}

export function isIgnoredDir(name: string): boolean {
  return IGNORED_DIR_PATTERNS.some((r) => r.test(name));
}

/** Prüft jeden Abschnitt eines Schlüssels (für Watcher-Ereignisse). */
export function isIgnoredKey(key: string): boolean {
  const parts = key.split('/');
  for (let i = 0; i < parts.length - 1; i++) if (isIgnoredDir(parts[i])) return true;
  const last = parts[parts.length - 1];
  return isIgnoredFile(last) || isIgnoredDir(last);
}
