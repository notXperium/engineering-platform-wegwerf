# Fortschrittsprotokoll Spike „Systemgraph“

- 2026-12-19: Projekt angelegt (`graph/`), Pakete: electron 45.8.2, @xyflow/react 13.1.0, elkjs 0.12.2, react 19.3.1, esbuild, typescript 5.
  Hinweis: @xyflow/react 13 hat geteilte Stores (`useNodesStore`, `useViewportStore`, …) statt `useStore`, und `changeParent()` im Instanz-API.
  pnpm 10 blockiert Postinstall-Skripte -> `pnpm.onlyBuiltDependencies: [electron, esbuild]` in package.json.
- Aufbau steht: `src/` (Modell+Ansichtsobjekt, externer Store, Knoten, ELK-Worker), `bench/main.cjs` (Electron-Hauptprozess, echte Eingaben per `sendInputEvent`),
  `bench/trace.cjs` (CDP-Tracing über `webContents.debugger`, weil `contentTracing` in Electron 45 Perfetto-Protobuf liefert), `bench/summary.cjs` (Tabellen).
- Fallen gefunden: (1) LOD mit `display:none` auf Handles zerstört Kantenanker bei erneutem Messen -> `opacity:0`. (2) Erster mousemove nach mousedown startet nur den Drag.
  (3) Subsystem-Körper ist „nopan“ (jeder ziehbare Knoten) -> Pan auf großen Subsystemen nicht möglich. (4) Software-Rendering: Raster auf Renderer-ThreadPool.
- Lokaler Volllauf: `node bench/run.cjs --budget-min 60 --out results/tmp/full1.json` (Log in results/tmp/full1.log).
- 2026-12-20: Erkundung 1000/2000 (1 Durchgang): `lod` (memo + vereinfachte Knoten) am besten; `onlyRenderVisibleElements` verschlechtert Pan in der Gesamtansicht (Ein-/Aushängen von Knoten). Hauptkonfigurationen jetzt `standard` und `lod`; `optimized` (+onlyVisible) und `memo` als Zusatz bei 500/1000/2000.
  Fix: waitStable ignoriert Viewport-Änderungen während ELK (sonst Hänger, weil der Nutzer weiter verschiebt).
- 2026-12-20: Lokaler Volllauf Linux fertig -> `results/linux-local.json` (27 min, davon ~15 min ELK im realistischen Szenario: 150 Knoten, 1563 aggregierte Kanten, ELK ~280-290 s!).
  Daraufhin ELK-Abbruch nach 30 s (`--elk-timeout-ms`, Worker wird beendet) eingebaut, damit Actions-Läufe ins Zeitbudget passen.
  Linux-Kernaussage: Grenze standard=250, lod=500; 150 realistisch verfehlt ≤20 ms wegen Zoom (33 ms, viele Kanten). Raster (Software) dominiert beim Pan.
- Nächster Schritt: Push -> Actions (Linux/macOS arm64/macOS x64/Windows), Artefakte nach results/<os>.json.
- Actions-Lauf 1 (run 50569225158): alle 4 Jobs grün, aber macOS-arm64 und Windows hatten nur 1024×768-Bildschirm -> Fensterinhalt 1024×642 bzw. 1008×681 (nicht vergleichbar). macOS-arm64 hat echtes GPU-Compositing (virtualisierte M1-GPU), die anderen Software.
  Fix: `enableLargerThanScreen`, `setContentSize(1600,1000)`, Windows `Set-DisplayResolution 1920x1200`; Zusatzkonfigurationen in CI reduziert (macOS-x64 hatte 15 Läufe übersprungen).
- Actions-Lauf 2 (run 50571094731): Linux, macOS-arm64, Windows jetzt 1600×1000. macOS-x64 (i7-8700B, Software-Rendering) sehr langsam: Budget reichte nicht (realistisch nur 2 Durchgänge), Artefakt-Upload scheiterte (GitHub-Timeout).
  Lauf 3: Stufenreihenfolge 100, realistisch, 250, … (Alltag zuerst), ELK-Abbruch 20 s in CI, Upload mit Wiederholung.
- Actions-Lauf 3 (run 50572928954, Commit a5b10ee): alle 4 Jobs grün, alle 1600×1000, nichts übersprungen. Ergebnisse nach results/<os>.json, Bilder nach results/screens/<os>/.
- ERGEBNIS.md geschrieben (Zahlen aus Lauf 3 + linux-local). Insgesamt 3 Workflow-Läufe verbraucht.
