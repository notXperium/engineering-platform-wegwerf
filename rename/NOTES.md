# Fortschrittsprotokoll Spike „Umbenennen erkennen“

- 19.12. Gerüst: reine Funktion `src/reconcile.ts`, Hüllen `src/disk.ts` (Start-Abgleich) und `src/live.ts` (@parcel/watcher), Hash-Worker-Pool `src/hasher.ts`.
- Szenarien 1–15 als Tests in `bench/scenarios.ts`, Zufallstest `bench/random.ts`, Zeiten `bench/perf.ts`, Watcher/Latenz/Datei-ID/Laufwerke `bench/watcher.ts`.
- Linux lokal: alle festen Szenarien grün (start + live).
- Zufallstest live zeigte 2 FALSCHE Zuordnungen: Live-Stapel sah nur einen Teil der Platte (Ordner umbenannt, neues Ziel noch ohne Ereignis; eine inhaltsgleiche Kopie war einziger sichtbarer Kandidat). Abhilfe: (1) Stapel verwerfen und neu rechnen, wenn während der Verarbeitung neue Ereignisse kamen; (2) unbekannte Unterordner gelesener Ordner mitlesen. Danach 0.
- Prüfer verschärft: Artefakt bleibt am alten Pfad „geändert“, obwohl es woanders liegt (umbenannt + am alten Pfad neu angelegt) = FALSCH (Pfad-Kontinuität). Abhilfe: alte Datei-ID taucht bei neuer Datei auf -> Rückfrage „geändert oder ersetzt?“.
- Rest-Fall (Seed 4, Start): umbenannt + am alten Pfad neu angelegt + umbenannte Datei danach „sicher gespeichert“ (neue Datei-ID) -> ohne Hash- und ID-Spur nicht erkennbar. Bleibt als bekannte Grenze.
- Zeitvergleich auf < 1 ms Toleranz: `fs.cp(preserveTimestamps)` erhält mtime nur auf ms genau -> sonst würde nach Laufwerkswechsel alles neu gehasht.
- Lokal: SHA-256 ~1,1 GB/s (SHA-NI), Start-Abgleich unverändert ~45 ms, 20 umbenannt (2×200 MB) ~0,25 s.
