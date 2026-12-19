# Spike: Umbenennen/Verschieben von Dateien wiedererkennen

Ergebnis und Bericht: [ERGEBNIS.md](ERGEBNIS.md) · Protokoll: [NOTES.md](NOTES.md) · Rohdaten: `results/*.json`

## Ausführen

```sh
cd rename
npm ci
node bench/run-all.ts --name linux-local      # alles (~3 min, legt ~1,3 GB temporär an)
node bench/run-all.ts --name test --quick     # ohne 1-GB-Bestand
```
Node ≥ 22.18 (TypeScript per Type-Stripping, keine Übersetzung). Testdaten entstehen zur Laufzeit in `os.tmpdir()`
(`SPIKE_BASE` überschreibt das; `SPIKE_OTHER_VOLUME` = zweites Dateisystem für Szenario 14; `SPIKE_HFS_VOLUME` = HFS+-Volume für Szenarien 9/10).

## Aufbau
- `src/reconcile.ts` – Abgleich als reine Funktion: `planHashing(bekannt, platte)`, `reconcile(bekannt, platte)` → umbenannt / Rückfragen / neu / fehlt / geändert.
- `src/bundles.ts` – KiCad-Bündel erkennen (reine Funktion).
- `src/disk.ts` – Hülle Platte: durchlaufen, normalisieren (NFC, `/`), Hilfsdateien auslassen, stabil hashen, Start-Abgleich.
- `src/live.ts` – Hülle Beobachter: `@parcel/watcher` → entprellen → betroffene Ordner lesen → `reconcile()`.
- `src/hasher.ts`, `src/hash-worker.ts` – Worker-Pool, gestreamtes Hashen (SHA-256; zum Vergleich BLAKE3, xxHash).
- `bench/` – Szenarien, Zufallstest, Messungen; `run-all.ts` schreibt `results/<name>.json`.

## Testdaten
Alle Dateien werden erzeugt. Die KiCad-Dateien (`bench/fixtures.ts`) sind selbst erzeugte, strukturell realistische
KiCad-8-Dateien (kein fremdes Projekt, daher keine Fremdlizenz).
