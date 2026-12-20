// Probe für den Weg „eigener Merge-Treiber“: Git ruft dieses Skript je beidseitig geänderter Datei auf.
//   merge.platform.driver = node merge-driver.ts %O %A %B %P
// %O = Basis, %A = unsere Fassung (hierhin gehört das Ergebnis), %B = deren Fassung, %P = Pfad.
// Rückgabe 0 = sauber zusammengeführt, 1 = Konflikt. Der Treiber sieht immer nur EINE Datei.
import * as fs from 'node:fs';
import { merge3 } from './merge3.ts';
import { parseJsonl, serializeJsonl } from './model.ts';

const [basePath, oursPath, theirsPath, name] = process.argv.slice(2) as [string, string, string, string];
const read = (p: string): ReturnType<typeof parseJsonl> => parseJsonl(fs.readFileSync(p, 'utf8'), name);
const result = merge3(read(basePath), read(oursPath), read(theirsPath), name);
fs.writeFileSync(oursPath, serializeJsonl(result.objects));
process.exit(result.conflicts.length > 0 ? 1 : 0);
