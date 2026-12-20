# Fortschrittsprotokoll Spike „Umbenennen erkennen“

- 19.12. Gerüst: reine Funktion `src/reconcile.ts`, Hüllen `src/disk.ts` (Start-Abgleich) und `src/live.ts` (@parcel/watcher), Hash-Worker-Pool `src/hasher.ts`.
- Szenarien 1–15 als Tests in `bench/scenarios.ts`, Zufallstest `bench/random.ts`, Zeiten `bench/perf.ts`, Watcher/Latenz/Datei-ID/Laufwerke `bench/watcher.ts`.
- Linux lokal: alle festen Szenarien grün (start + live).
- Zufallstest live zeigte 2 FALSCHE Zuordnungen: Live-Stapel sah nur einen Teil der Platte (Ordner umbenannt, neues Ziel noch ohne Ereignis; eine inhaltsgleiche Kopie war einziger sichtbarer Kandidat). Abhilfe: (1) Stapel verwerfen und neu rechnen, wenn während der Verarbeitung neue Ereignisse kamen; (2) unbekannte Unterordner gelesener Ordner mitlesen. Danach 0.
- Prüfer verschärft: Artefakt bleibt am alten Pfad „geändert“, obwohl es woanders liegt (umbenannt + am alten Pfad neu angelegt) = FALSCH (Pfad-Kontinuität). Abhilfe: alte Datei-ID taucht bei neuer Datei auf -> Rückfrage „geändert oder ersetzt?“.
- Rest-Fall (Seed 4, Start): umbenannt + am alten Pfad neu angelegt + umbenannte Datei danach „sicher gespeichert“ (neue Datei-ID) -> ohne Hash- und ID-Spur nicht erkennbar. Bleibt als bekannte Grenze.
- Zeitvergleich auf < 1 ms Toleranz: `fs.cp(preserveTimestamps)` erhält mtime nur auf ms genau -> sonst würde nach Laufwerkswechsel alles neu gehasht.
- Lokal: SHA-256 ~1,1 GB/s (SHA-NI), Start-Abgleich unverändert ~45 ms, 20 umbenannt (2×200 MB) ~0,25 s.
- 20.12. Actions-Lauf 50556461412 (#1, Commit 01fc4ed): linux, macos-arm64, macos-x64 (macos-15-intel), windows – alle grün; JSONs nach `results/` übernommen. `linux-local.json` neu erzeugt.
- Alle Szenarien 60/60 auf allen OS; HFS+-Abbild (macOS) für 9/10 ebenfalls grün. Zufallstest: 0 falsche automatische Umbenennungen; Falle „Pfad-Kontinuität“ 1–3× je OS in 10 Läufen (Seed 4 start, Seed 1 live) – offen.
- Beobachtungen: macOS meldet Anhängen als `create`; Windows trennt delete/create eines Verschiebens um ~50 ms; NTFS-IDs > 2^53; ext4 vergibt IDs sofort neu.
- ERGEBNIS.md geschrieben.
