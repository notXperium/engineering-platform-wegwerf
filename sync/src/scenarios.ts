// Liste aller Szenarien in der Reihenfolge der Aufgabenstellung.
import type { Ctx, RemoteMode } from './harness.ts';
import { s01, s02, s03, s04, s05, s06 } from './sc-lfs.ts';
import { s14, s15, s16 } from './sc-rest.ts';
import { s07, s08, s09, s10, s11, s12, s13 } from './sc-sync.ts';

export interface Scenario {
  id: string;
  title: string;
  run: (ctx: Ctx) => Promise<void>;
  /** nur in diesen Betriebsarten sinnvoll */
  modes?: RemoteMode[];
  skipReason?: string;
}

export const SCENARIOS: Scenario[] = [
  { id: '01', title: 'Anlegen mit LFS-Regeln, Push', run: s01 },
  { id: '02', title: 'Laden ohne große Dateien', run: s02 },
  { id: '03', title: 'Eine Datei bei Bedarf laden', run: s03 },
  { id: '04', title: 'Alles bereithalten', run: s04 },
  { id: '05', title: 'Freigeben', run: s05 },
  { id: '06', title: 'Alte Fassung ansehen', run: s06 },
  { id: '07', title: 'Abwechselnd arbeiten', run: s07 },
  { id: '08', title: 'Beidseitig ohne Überschneidung', run: s08 },
  { id: '09', title: 'Echter Modellkonflikt', run: s09 },
  { id: '10', title: 'Konflikt an großer Datei', run: s10 },
  { id: '11', title: 'Notausgang (ganzes Projekt)', run: s11 },
  { id: '12', title: 'Zurücksetzen ohne Löschen', run: s12 },
  { id: '13', title: 'Offline', run: s13 },
  { id: '14', title: 'LFS-Umzug', run: s14 },
  { id: '15', title: 'Plattformfallen', run: s15 },
  { id: '16', title: 'Anmeldung (Token an Git und LFS)', run: s16 },
];
