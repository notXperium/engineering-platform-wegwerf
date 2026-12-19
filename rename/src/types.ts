// Gemeinsame Typen. Alle Pfade in diesen Strukturen sind projekt-relativ,
// Unicode-NFC-normalisiert und mit "/" als Trenner (siehe paths.ts).

/** Gespeicherter Stand einer Datei (Mitglied eines Artefakts). */
export interface FileState {
  path: string;
  size: number;
  /** Änderungszeit in Nanosekunden als Zeichenkette (exakter Vergleich, kein Float). */
  mtimeNs: string;
  /** SHA-256 (hex) über den Inhalt. */
  hash: string;
  /** Datei-ID/Inode als Zeichenkette – NUR Hinweis, nie Beweis. */
  ino?: string;
}

export interface Artifact {
  id: string;
  kind: 'file' | 'bundle';
  /** file: genau ein Mitglied. bundle: alle Mitglieder (projekt-relative Pfade). */
  members: FileState[];
  /** nur bundle: Ordner (projekt-relativ, '' = Wurzel) und Stamm (z. B. "motor" für motor.kicad_pro) */
  dir?: string;
  stem?: string;
}

/** Aktueller Zustand einer Datei auf der Platte. */
export interface DiskEntry {
  path: string;          // normalisierter Schlüssel
  raw: string;           // echter absoluter Pfad, so wie das OS ihn liefert (zum Öffnen)
  size: number;
  mtimeNs: string;
  ino?: string;
  hash?: string;         // nur gefüllt, wo nötig (planHashing)
  unstable?: boolean;    // wird noch geschrieben -> nicht entscheiden
}

export interface Candidate {
  path: string;
  score: number;
  hints: string[];
}

export type QuestionReason =
  | 'content-changed'       // fehlt, kein gleicher Hash, aber ähnliche neue Dateien
  | 'ambiguous-hash'        // gleicher Hash, aber mehrere Kandidaten / mehrere Anspruchsteller
  | 'modified-or-replaced'  // Pfad da, Inhalt neu, alter Inhalt taucht woanders auf
  | 'bundle-partial'        // Bündel: Überlappung, aber keine eindeutige Mehrheit
  | 'name-conflict';        // zwei Namen auf der Platte ergeben denselben normalisierten Pfad

export interface Question {
  id: string;
  reason: QuestionReason;
  candidates: Candidate[];
}

export interface Renamed {
  id: string;
  from: string;   // file: alter Pfad; bundle: alter Ordner/Stamm
  to: string;
  via: 'hash' | 'hash+name' | 'bundle-all' | 'bundle-majority';
  /** Bündel: Mitglieder, deren Inhalt sich dabei geändert hat */
  changedMembers?: string[];
}

export interface Modified {
  id: string;
  changedMembers: string[];
  addedMembers?: string[];
  removedMembers?: string[];
}

export interface ReconcileResult {
  unchanged: string[];
  touched: string[];          // Zeit geändert, Inhalt gleich (Hash bestätigt)
  modified: Modified[];
  renamed: Renamed[];
  questions: Question[];
  missing: string[];
  added: string[];            // neue Einzeldateien ohne Zuordnung
  addedBundles: { dir: string; stem: string; members: string[] }[];
  conflicts: { key: string; raws: string[] }[];
  pending: string[];          // instabile Dateien: später erneut prüfen
  /** neuer Stand der Mitglieder je Artefakt (für den Speicher) */
  updates: Record<string, FileState[]>;
}
