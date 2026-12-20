# Versuch 2: Synchronisation mit Git + Git LFS über dugite

Bericht: [`ERGEBNIS.md`](ERGEBNIS.md) · Protokoll: [`NOTES.md`](NOTES.md) · Rohdaten: [`results/`](results/)

```
npm ci                                                 # lädt über dugite Git + Git LFS für das Betriebssystem
npm test                                               # merge3: Beispiele und Eigenschaftstests
npm run scenarios -- --remote file --out results/x.json            # alle Szenarien gegen ein lokales Remote
SPIKE_GH_TOKEN=… npm run scenarios -- --remote file,github --out results/x.json   # zusätzlich gegen GitHub
npm run bench:merge                                    # Laufzeit von merge3
node src/report.ts > results/TABELLEN.md               # Tabellen aus den Rohdaten
```

Braucht Node ≥ 22.18 (TypeScript läuft direkt). Die Arbeitskopien des Versuchs entstehen in einem Temp-Ordner
(`SPIKE_TMP`, sonst `RUNNER_TEMP`, sonst der Temp-Ordner des Systems) und werden am Ende gelöscht.
Gegen GitHub legt der Versuch Zweige `synctest/<lauf>-<os>/…` im Repository `SPIKE_GH_REPO` an und löscht sie wieder.
