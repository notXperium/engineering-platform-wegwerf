# Ergebnis Spike: umbenannte/verschobene Dateien wiedererkennen

Stand 20.12.2026. Daten: `results/linux-local.json` (lokale VM) und Actions-Lauf **50556461412** (Lauf #1, Commit `01fc4ed`):
`results/linux.json` (ubuntu-latest), `results/macos-arm64.json` (macos-latest, M1 virtuell, APFS),
`results/macos-x64.json` (macos-15-intel, i7-8700B, APFS), `results/windows.json` (windows-latest, EPYC, NTFS).
Ausführen: `cd rename && npm ci && node bench/run-all.ts --name <name>` (Details README.md).

## Kurzfassung

| Zielwert | Linux | macOS arm64 | macOS Intel | Windows |
|---|---|---|---|---|
| Szenarien 1–15 richtig (30 Fälle × start/live) | 60/60 | 60/60 | 60/60 | 60/60 |
| Falsche automatische Umbenennungs-Zuordnungen | 0 | 0 | 0 | 0 |
| Zufallstest: Bindung an falsche Datei (Pfad-Kontinuität, s. Fallen) | 1 von 10 Läufen | 3 | 3 | 3 |
| SHA-256 ≥ 300 MB/s (1 Datei gestreamt / 4 Worker) | 1212 / 2166 ✔ | 1764 / 3193 ✔ | **483** / 1347 ✔ | 1495 / 2074 ✔ |
| Start, nichts geändert ≤ 1 s (warm / kalt) | 36 ms / 50 ms ✔ | 39 / 232 ms ✔ | 57 / 107 ms ✔ | 57 ms / – ✔ |
| Start, 20 umbenannt inkl. 2×200 MB ≤ 5 s (warm / kalt) | 0,80 / 0,94 s ✔ | 0,50 / 0,41 s ✔ | 0,62 / 1,13 s ✔ | 0,19 s / – ✔ |
| Erstlauf 2.000 Dateien / 1 GB (warm / kalt) | 0,8 s (1395 MB/s) / 2,5 s (417 MB/s) | 2,2 s (499) / 2,0 s (543) | 2,2 s (503) / 3,0 s (353) | 1,1 s (1051) / – |
| Live: Umbenennen → Zuordnung ≤ 2 s (klein, Median/Max, Entprellung 150 ms) | 206 / 206 ms ✔ | 238 / 329 ms ✔ | 281 / 332 ms ✔ | 221 / 237 ms ✔ |
| Live: 200-MB-Datei umbenannt | ≤ 372 ms ✔ | ≤ 349 ms ✔ | ≤ 647 ms ✔ | ≤ 343 ms ✔ |
| Live: 1.000 Umbenennungen auf einmal: Ereignisse verloren / richtig zugeordnet / fertig nach | 0 / 1000 / 0,41 s | 0 / 1000 / 0,55 s | 0 / 1000 / 0,85 s | 0 / 1000 / 0,56 s |

„Kalt“ = Seiten-Cache geleert (Linux `drop_caches`, macOS `purge`); unter Windows nicht möglich, dort nur warm.
**Grenze der Messung:** Runner-Platten sind schnell, fast leer, Daten frisch geschrieben (meist im Cache), Virenscanner der
Runner unbekannt konfiguriert. Auf echten Rechnern (volle Platte, Defender/Endpoint-Schutz, Netzlaufwerke, HDD) sind die Zeiten
für das Hashen schlechter; die stat-basierten Zeiten (nichts geändert) sind robust. macOS Intel kalt zeigt, wie es auf
langsamer Platte aussieht: 61 MB/s parallel kalt im Hash-Test, Schreiben des 1-GB-Bestands 65 s.

**Bewertung:** Alle Zielwerte auf allen vier Systemen erreicht, mit einer Ausnahme beim Gütekriterium „0 falsche Zuordnungen“:
Im Zufallstest bleibt eine seltene Kombination (umbenannt + am alten Pfad neue Datei + umbenannte Datei danach neu geschrieben)
fälschlich am alten Pfad gebunden. Keine einzige falsche *automatische Umbenennung*.

## Messgrößen, Zielwerte, Begründung
Mengengerüst: wenige tausend Dateien, einige GB je Projekt; der Abgleich läuft bei jedem Projektstart und darf ihn nicht spürbar
verzögern (≤ 1 s ohne Änderung, ≤ 5 s bei typischen Änderungen). Live ≤ 2 s, damit der Nutzer nach einem Umbenennen im Explorer/Finder
keine gebrochene Verknüpfung sieht. Güte: 100 % eindeutige Fälle automatisch, 100 % mehrdeutige als Rückfrage, 0 falsche Zuordnungen
(eine falsche Zuordnung verknüpft still die falsche Datei – schlimmer als eine Rückfrage).

## Aufbau
- `src/reconcile.ts` – **reine Funktion** `reconcile(bekannt, platte)`; `planHashing()` sagt, was gehasht werden muss.
- `src/bundles.ts` – KiCad-Bündel (reine Funktion). `src/paths.ts` – Normalisierung (NFC, `/`), Ignorierliste.
- `src/disk.ts` – Hülle Platte (durchlaufen, stat mit `bigint`, stabil hashen im Worker-Pool, Start-Abgleich).
- `src/live.ts` – Hülle Beobachter (`@parcel/watcher` → Entprellung → betroffene Ordner lesen → `reconcile()` auf dem Ausschnitt + Pools „fehlt“/„neu“).
- `bench/` – Szenarien (`scenarios.ts`), Bewertung (`check.ts`), Zufallstest (`random.ts`), Messungen (`perf.ts`, `watcher.ts`).

## Szenarien × Betriebssystem × Betriebsart
Alle Fälle auf Linux (lokal + CI), macOS arm64, macOS Intel, Windows jeweils **start** und **live**: richtig. Szenarien 9/10 zusätzlich
auf einem HFS+-Abbild (macOS beide): richtig. Ergebnisart je Fall:

| # | Fall | Ergebnis (alle OS, start + live) |
|---|---|---|
| 1 | Umbenennen gleicher Ordner | auto richtig |
| 2 | Verschieben | auto richtig |
| 3 | Umbenennen + Verschieben | auto richtig |
| 4 | Ordner mit 60 Dateien umbenannt (2 inhaltsgleich) | auto richtig (inhaltsgleiche über eindeutige Namens-Paarung) |
| 5a | umbenannt + geändert (in-place, Datei-ID bleibt) | Rückfrage, richtiger Kandidat auf Platz 1 |
| 5b | umbenannt + per sicherem Speichern geändert, anderer Name, gleicher Ordner | Rückfrage, Kandidat Platz 1 |
| 5c | stark geändert, anderer Ordner/Name, neue ID | „fehlt“ + „neu“ (kein Hinweis vorhanden – Grenze, nicht falsch) |
| 6a | zwei inhaltsgleiche, eine umbenannt | auto richtig |
| 6b | zwei inhaltsgleiche, beide umbenannt | Rückfrage (beide), Kandidaten vorhanden |
| 6c | zwei inhaltsgleiche, mit gleichem Namen verschoben | auto richtig (Namens-Paarung) |
| 7 | Kopie | Original unverändert, Kopie „neu“ |
| 8a/8b | Löschen / Neu | „fehlt“ / „neu“ |
| 9 | nur Groß-/Kleinschreibung | auto richtig (auch APFS/NTFS/HFS+) |
| 10a–e | NFC/NFD | Schlüssel immer NFC; 10d (NFC+NFD nebeneinander): ext4 und **NTFS** legen zwei Dateien an → Rückfrage „Namenskonflikt“; APFS/HFS+ treffen dieselbe Datei → „geändert“ |
| 11a–d | sicheres Speichern, mit .bak, Office-Muster, Hilfsdateien | „geändert“, Hilfsdateien ignoriert |
| 12 | Datei wird während des Abgleichs geschrieben | erst nach Stabilität gehasht; Hash = Endinhalt |
| 13a | KiCad-Ordner verschoben | auto richtig (alle Hashes gleich) |
| 13b1 | „Speichern unter“, Unterblätter ohne Projektnamen (4/7 Kern-Mitglieder gleich) | auto richtig (Mehrheit) |
| 13b2 | „Speichern unter“, KiCad-8-realistisch (Projektname in allen Blättern, nur .kicad_pcb gleich) | Rückfrage mit Kandidat |
| 13b3 | „Speichern unter“, altes Projekt bleibt | alt unverändert, neues Bündel „neu“ |
| 13c | ein Blatt geändert | Bündel „geändert“ |
| 14 | Laufwerkswechsel (Linux `/dev/shm`, macOS RAM-Disk APFS, Windows C:→D:) | Projekt verschoben: alles unverändert; Einzeldatei raus und unter neuem Namen zurück (kopieren+löschen): auto richtig, start und live |
| 15 | umbenannt UND am alten Pfad neue Datei | Rückfrage „geändert oder ersetzt?“ (über Datei-ID) |

Zufallstest (2.000 Dateien, 200 Aktionen aus 14 Arten inkl. Duplikate, Kopie+Löschen, Ersetzen; Startwerte 20261219, 1, 2, 3, 4;
je start und live): unverändert verschobene Dateien zu 94–97 % automatisch, Rest Rückfrage (mehrdeutig), **0 verfehlt**, 0 falsche
automatische Umbenennungen. Falsche Bindungen „Pfad-Kontinuität“: Seed 4 start 1 (Linux) bzw. 2 (macOS, Windows), Seed 1 live 1
(lokal, macOS, Windows; zeitabhängig – nicht im Linux-CI-Lauf). Ursache siehe Fallen 1.

## Zeiten und Durchsätze (MB/s)
| | Linux CI | macOS arm64 | macOS Intel | Windows |
|---|---|---|---|---|
| SHA-256 im Speicher | 1364 | 2234 | 489 | 1654 |
| SHA-256 gestreamt, 1 Datei | 1212 | 1764 | 483 | 1495 |
| SHA-256, 8×64 MB, 4 Worker (macOS arm 3) | 2166 | 3193 | 1347 | 2074 |
| BLAKE3 nativ (@napi-rs/blake-hash), 1 Datei / 4 Worker | 3900 / 6051 | 1357 / 2698 | 2136 / 3062 | 1622 / 3349 |
| BLAKE3 WASM (hash-wasm) | 642 | 529 | 563 | 638 |
| xxh3/xxh128 WASM | 2414–2907 | 3511–5455 | 2305–2352 | 2250–2432 |
| SHA-256 kalt, 4 Worker | 464 | 877 | 61 | – |
| stat-Lauf über 2.000 Dateien | 43 ms | 41 ms | 54 ms | 55 ms |

**Entscheidung Hash:** SHA-256 bleibt. Es ist auf allen Systemen schneller als die Platte (kalt 61–877 MB/s), auf Apple-Silicon sogar
schneller als BLAKE3 nativ; nur auf alten Intel-CPUs ohne SHA-Erweiterung (i7-8700B) ist es mit 483 MB/s/Kern langsamer – mit
Worker-Pool trotzdem 1,3 GB/s. Der Engpass ist I/O, nicht der Hash. Gewinn durch BLAKE3 nur bei warmem Cache und alter CPU;
dafür entfiele die Gleichheit mit der Git-LFS-OID. BLAKE3 als WASM ist langsamer als SHA-256.

## Verhalten von `@parcel/watcher` (2.6.0)
- **Linux (inotify):** Umbenennen = `delete alt` + `create neu` im selben Rückruf, < 1 ms. Sicheres Speichern: `create x.tmp`, ~50 ms
  später `create x` (!) + `delete x.tmp` – das Überschreiben kommt als *create*, nicht *update*.
- **macOS (FSEvents):** Ereignisse kommen gebündelt mit 15–210 ms Verzögerung; 1.000 Umbenennungen in **einem** Rückruf nach 370 ms.
  Ein Anhängen an eine Datei wurde als `create` gemeldet → Ereignistyp ist nicht verlässlich.
- **Windows (ReadDirectoryChangesW):** `delete` und `create` eines Verschiebens/Groß-klein-Umbenennens kommen in **getrennten**
  Rückrufen ~50 ms auseinander; Kopie/Neu liefern `create` + `update` (50 ms später).
- **Alle:** Ordner umbenennen liefert nur `delete altOrdner` + `create neuOrdner`, keine Ereignisse für die Dateien darin
  → Ordner selbst rekursiv lesen. Bei 1.000 Umbenennungen ging auf keinem System ein Ereignis verloren, keine Fehler/Überläufe.
- **Entprellung:** 150 ms Ruhe (höchstens 1 s Sammelzeit) reicht auf allen Systemen; 50 ms ist unter Linux/Windows schneller
  (106–132 ms Median), riskiert aber unter Windows getrennte Hälften eines Verschiebens (wird von den Pools aufgefangen, erzeugt
  aber unnötige Zwischenzustände). Empfehlung 150 ms.
- **Pfad-Falle:** `os.tmpdir()` ist unter macOS ein Symlink (`/var` → `/private/var`), unter Windows ggf. 8.3-Kurzname;
  Wurzel mit `fs.realpathSync.native` auflösen, sonst passen Ereignispfade nicht.

## Datei-ID (`fs.stat().ino`) als Hinweis
Überlebt auf ext4, APFS und NTFS: Umbenennen, Verschieben, Groß/klein, Ändern an Ort, Ordner-Umbenennen. Ändert sich bei sicherem
Speichern und bei Kopie+Löschen (auch Laufwerkswechsel). **Wiederverwendung:** ext4 vergab in 20 von 20 Fällen die ID einer gerade
gelöschten Datei sofort neu; APFS/NTFS 0 von 20. **NTFS-IDs sind > 2^53** (Beispiel 21392098230170630) → nur mit
`stat(…, { bigint: true })` als Zeichenkette speichern. Fazit: brauchbarer *Hinweis* (Kandidaten-Rang, „ersetzt?“), nie Beweis.

## Empfohlener Algorithmus
In Worten: Zuerst Pfadgleichheit (Größe + Änderungszeit gleich → unverändert ohne Hash; sonst hashen: gleicher Hash → nur
berührt, anderer → geändert). Bündel am alten Ort (Ordner+Stamm) werden mitgliedweise verglichen. Für alles, was fehlt, wird nur
gegen *neue* Dateien gesucht: genau ein Fehlender und genau ein Neuer mit gleichem Hash → automatisch; mehrere gleich → nur bei
eindeutiger Paarung über den Dateinamen automatisch, sonst Rückfrage. Tritt der alte Inhalt einer „geänderten“ Datei als neue Datei auf
(Hash oder Datei-ID), wird gefragt („geändert oder ersetzt?“). Ohne Hash-Treffer: Kandidaten aus Endung + (Namensähnlichkeit ≥ 0,5
oder gleicher Ordner und Größe ±20 %) oder gleicher Datei-ID → Rückfrage, sonst „fehlt“. Bündel: alle Mitglieder gleich (Rolle+Hash)
oder Mehrheit der Kern-Mitglieder (ohne `sym-lib-table`/`fp-lib-table`) gleich unter genau einem neuen Bündel → automatisch, sonst
Rückfrage bei Überlappung. Live dieselbe Funktion auf dem betroffenen Ausschnitt; Stapel verwerfen und neu rechnen, wenn während der
Verarbeitung neue Ereignisse eintrafen.

```
start(bekannt):
  platte  = durchlaufe(wurzel)            # NFC, "/", Hilfsdateien aus, Konflikte NFC/NFD melden
  hashe(stabil) alle e mit: pfad unbekannt ODER größe≠ ODER |mtime−alt| ≥ 1 ms
  return reconcile(bekannt, platte)

reconcile:
  für jedes bekannte a:  wenn platte[a.pfad]: unverändert | berührt | geändert*   sonst: fehlend += a
  bündel am alten ort vergleichen; fehlende bündel gegen neue bündel (alle gleich | mehrheit, eindeutig)
  für jeden hash h:  F = fehlend(h), G = geändert*(alter hash h), N = neu(h)
     |F|=1, G=∅, |N|=1          → umbenannt
     |F|=|N|, G=∅, namen 1:1    → umbenannt
     sonst                       → rückfrage(F ∪ G, kandidaten N)
  geändert* mit alter datei-id bei neuer datei → rückfrage "ersetzt?"
  restliche fehlende: kandidaten(endung, name, ordner, größe, datei-id) → rückfrage | fehlt
live: ereignis → 150 ms ruhe → ordner der ereignisse (+ unbekannte unterordner, + umbenannte ordner rekursiv) lesen
      → reconcile(betroffene ∪ pool_fehlt, gelesen ∪ pool_neu) → nur übernehmen, wenn währenddessen kein neues ereignis
```

## Was das Artefakt speichern muss
Je Datei (bzw. je Bündel-Mitglied): `path` (projekt-relativ, NFC, `/`), `size`, `mtimeNs` (als Zeichenkette), `hash` (SHA-256 hex),
`ino` (Zeichenkette, nur Hinweis). Bündel zusätzlich: `dir`, `stem`, Art (`kicad`), Mitgliederliste; Bündel-Hash bei Bedarf aus
sortierter Liste (relativer Pfad, Hash) ableiten. Nicht zugeordnete neue Dateien und fehlende Artefakte als Zustand („neu“, „fehlt seit“,
offene Rückfrage mit Kandidaten) halten, nicht sofort verwerfen.

## Fallen
1. **Pfad-Kontinuität kann falsch binden:** „datei → neuer Name“, danach neue andere Datei unter altem Namen, danach die umbenannte
   Datei neu gespeichert (neue Datei-ID). Beim Start ist das von „sicher gespeichert + neue Datei“ nicht unterscheidbar → Artefakt bleibt
   am alten Pfad „geändert“. Live tritt es nur auf, wenn alles innerhalb eines Entprell-Fensters passiert. Kommt im Zufallstest 1–3-mal
   in 10 × 200 Aktionen vor (Aktionen dort sehr dicht).
2. Ereignistypen sind nicht verlässlich (macOS meldet Änderung als `create`, Linux Überschreiben als `create`) → immer Platte lesen.
3. Live-Teilansichten: Ohne Neuberechnung bei nachlaufenden Ereignissen gab es 2 falsche automatische Zuordnungen (inhaltsgleiche Kopie
   war einziger sichtbarer Kandidat, der echte Zielordner noch ohne Ereignis). Behoben durch Verwerfen/Neurechnen + Mitlesen unbekannter Unterordner.
4. Ordner-Umbenennen liefert keine Datei-Ereignisse.
5. `fs.cp(…, { preserveTimestamps })` erhält mtime nur auf ms → exakter ns-Vergleich hätte nach Laufwerkswechsel alles neu gehasht. Toleranz < 1 ms.
   Kopie ohne Zeiterhalt (Linux/macOS) → alles wird neu gehasht (Ergebnis trotzdem „unverändert“).
6. NTFS ist bei Groß/klein unempfindlich, bei Unicode-Normalisierung aber **empfindlich** (NFC und NFD als zwei Dateien möglich) – wie ext4.
   APFS ist normalisierungs-unempfindlich, HFS+ speichert NFD. Schlüssel NFC + Konfliktmeldung nötig, Datei über den echten Namen öffnen.
7. Auf Groß/klein-unempfindlichen Systemen existiert der alte Pfad nach `Teil.STEP → teil.step` scheinbar weiter (`stat` gelingt)
   → nie per `stat(alterPfad)` prüfen, sondern Verzeichnis lesen.
8. Datei-ID unter Windows > 2^53, unter ext4 sofort wiederverwendet.
9. macOS-Temp-Pfade über Symlink, Windows-Kurznamen: Wurzel per `realpath` auflösen.
10. KiCad 7/8 schreibt den Projektnamen in jedes Blatt (Symbol-Instanzen) → „Speichern unter“ ändert fast alle Dateien; Mehrheitsregel
    greift dann nicht, Rückfrage. `sym-lib-table`/`fp-lib-table` sind oft projektübergreifend gleich und dürfen nicht mitzählen.

## Empfehlungen für die Architektur
1. SHA-256 (Git-LFS-OID) beibehalten; Hashen in 2–4 Worker-Threads, große Dateien zuerst.
2. Start-Abgleich wie oben: stat-Vergleich (mtime-Toleranz 1 ms), nur Abweichendes hashen; Stabilitätsprüfung (mtime ≥ 0,5 s alt, vor/nach dem Hash gleich).
3. Live: `@parcel/watcher` nur als Auslöser, Platte lesen; Entprellung 150 ms / max. 1 s; Neuberechnung bei nachlaufenden Ereignissen;
   bei Watcher-Fehler oder Ruhephase gelegentlich voller Start-Abgleich (stat über 2.000 Dateien ≈ 50 ms – „voll“ ist als Live-Strategie
   ebenso schnell und robuster gegen Teilansichten; bei sehr großen Projekten die Ausschnitt-Variante).
4. Automatisch nur bei eindeutigem Hash; alles andere als Rückfrage mit Kandidaten (Rangfolge Hash > Datei-ID > Name > Ordner > Größe).
5. Datei-ID speichern (bigint-Zeichenkette), nur als Hinweis. Pfade NFC/`/`, Konflikte melden.
6. Gegen Falle 1: Bei „geändert“ mit neuer Datei-ID und neuer Datei gleicher Endung im selben Ordner optional nachfragen (nicht gemessen);
   Live-Betrieb reduziert das Risiko stark.

## Offen
- Falle 1 ist nicht gelöst (siehe Empfehlung 6, nicht gemessen).
- Echte Programme (KiCad, FreeCAD, Office, Finder/Explorer, macOS-Safe-Save mit `renamex_np`/Austausch) nicht getestet; nur nachgestellte Muster.
- Kalter Cache unter Windows nicht messbar; Defender/Endpoint-Schutz-Einfluss unbekannt; Netzlaufwerke, FAT/exFAT (2-s-Zeitauflösung, keine stabilen IDs), Cloud-Sync-Ordner nicht getestet.
- Mehrere `.kicad_pro` in einem Ordner: Unterblätter werden dann keinem Bündel zugeordnet (vereinfachte Regel).
- `@parcel/watcher` `getEventsSince` (Snapshot) als Alternative zum eigenen Start-Scan nicht untersucht.
- Symlinks werden übergangen.
