# Ergebnis Spike „Systemgraph“: React Flow + ELK in Electron

Stand 20.12.2026. Rohdaten: `results/*.json`. Code: dieser Ordner (`pnpm install && pnpm run bench`).
Zahlen aus Actions-Lauf **#3** (Run-ID 50572928954, Commit a5b10ee) für alle vier Runner, dazu ein lokaler Linux-Lauf (`results/linux-local.json`).

## 1. Messgröße, Zielwert, Begründung

- **Messgröße:** Abstand zweier Bilder (requestAnimationFrame-Abstände) bei direkter Bedienung mit echten Eingaben: Median, 95. Perzentil (p95), längstes Bild.
  Gemessen bei (a) Pan, (b) Zoom mit dem Mausrad, (c) Ziehen eines Blattknotens, (d) Ziehen eines Subsystems mit ~20 Unterknoten.
  Außerdem: Zeit bis zur ersten vollständigen Darstellung, Dauer der ELK-Anordnung (Web Worker) und Bedienbarkeit währenddessen, Auf-/Zuklappen, Speicher.
- **Zielwerte** (Vorschlag der Architektur-Sitzung):
  - 500 sichtbare Knoten: Median ≤ 33 ms (≥ 30 Bilder/s) und p95 ≤ 50 ms bei Pan, Zoom und Ziehen; erste Darstellung ≤ 1,5 s; ELK ≤ 2 s.
  - 150 sichtbare Knoten (Alltag): Median ≤ 20 ms (≥ 50 Bilder/s).
  - „Die Grenze“: größte Stufe, bei der 30 Bilder/s in allen vier Bedienarten gehalten werden.
- **Begründung:** 30 Bilder/s ist die Schwelle, ab der direktes Ziehen noch flüssig wirkt; 500 sichtbare Knoten sind der Belastungsfall (mittleres Projekt, alles aufgeklappt), 150 der Alltag.
- **Auswertungsregel (wegen Bildtakt):** Bildabstände sind an den Bildschirmtakt gebunden (60 Hz → 16,7 / 33,3 / 50,0 ms). „≤ 33 ms“ wird als ≤ 33,4 ms, „≤ 50 ms“ als ≤ 50,5 ms gewertet (zwei bzw. drei Bildintervalle plus Zeitgeber-Unschärfe). Unter Windows sind die rAF-Zeitstempel grob gerastert (16 / 31 / 47 ms), die Wertung bleibt dieselbe.

## 2. Messaufbau

- Electron 45.8.2 (Chrome 156.0.8078.159), Fenster-Inhalt **1600×1000** auf allen Runnern (auf macOS-arm64 und Windows nur mit `enableLargerThanScreen`/`setContentSize` bzw. `Set-DisplayResolution` erreichbar, Lauf #1 hatte dort nur 1024×642 bzw. 1008×681 und ist verworfen).
- **Echte Eingaben** aus dem Hauptprozess mit `webContents.sendInputEvent` (Maus 125 Hz, Mausrad alle 10 ms, Doppelklick zum Zuklappen). Kein programmatisches `setViewport` in den Messungen.
- Graph: Baum Tiefe 4 (Subsystem → Subsystem → Subsystem → Element), Kanten = 1,5 × Knoten (55 % im selben Subsystem, 25 % benachbart, 20 % quer), deterministisch erzeugt. Stufen 100, 250, 500, 1000, 2000 sichtbare Knoten (alles aufgeklappt) und „realistisch“: **5000 Elemente im Modell, Subsysteme zugeklappt, 150 sichtbar** – dabei entstehen durch Umlenken **1563 aggregierte Kanten**.
- Knoten: eigene React-Komponente (Titel, Kürzel in Festbreitenschrift, Statuspunkt, Zusatzzeile, zwei Anschlusspunkte); Subsysteme mit Kopfzeile (Ziehgriff), Zuklapp-Knopf, Anzahl.
- **Kontrollierter Betrieb:** Modell (Elemente, Enthaltensein, Beziehungen) und Ansichtsobjekt (Positionen, Größen, zugeklappt) liegen in einem eigenen Store außerhalb von React Flow; React Flow bekommt abgeleitete `nodes`/`edges`, alle Änderungen kommen als Ereignisse zurück (`onNodesChange` → `move`/`select`, eigene Ereignisse `reparent`, `toggle`, `resize`, `layout`). **Alle Messungen laufen in diesem Modus.**
- Alle Interaktionen in der Gesamtansicht (`fitView`), d. h. alle Knoten sind tatsächlich im Bild (schlimmster Fall). Vor jedem Durchgang wird die Seite neu geladen.
- Je Stufe und Einstellung **3 Durchgänge**, berichtet wird der Median der Durchgänge (Median der Mediane, Median der p95). Streuung steht in den JSON-Dateien (`summary[].*Spread`).
- Zusatz: separater Trace-Durchgang (Chrome-Tracing über CDP) zur Trennung von Skript/Layout/Paint (Hauptthread) und Raster/Compositing.

### Einstellungen

| Name | memo-Knoten | identitätserhaltende Ableitung | vereinfachte Knoten bei Zoom < 0,45 (CSS-Klasse) | `onlyRenderVisibleElements` |
|---|---|---|---|---|
| `standard` | – | – (alle Knoten/Kanten je Änderung neu) | – | – |
| `memo` (nur 500/2000 lokal) | ✓ | ✓ | – | – |
| **`lod`** (= empfohlen) | ✓ | ✓ | ✓ | – |
| `optimized` (Zusatz bei 500/1000) | ✓ | ✓ | ✓ | ✓ |

### Runner (alle ohne echte Desktop-GPU, siehe Abschnitt 7)

| Kennung | CPU | GPU-Zustand (`app.getGPUFeatureStatus`) |
|---|---|---|
| linux-x64 (ubuntu-latest, Xvfb) | AMD EPYC 9V74, 4 vCPU | `gpu_compositing: disabled_software`, `rasterization: disabled_software` |
| windows-x64 (windows-latest) | AMD EPYC 9V74, 4 vCPU | Software („Microsoft Basic Render Driver“) |
| macos-arm64 (macos-latest) | Apple M1 (Virtual), 3 Kerne | `gpu_compositing: enabled`, `rasterization: enabled` (virtualisierte GPU) |
| macos-x64 (macos-15-intel) | i7-8700B, 4 Kerne | Software; Anzeige taktet mit **~30 Hz** (schon 100 Knoten: Median 33 ms) |
| linux-local (diese Sitzung, xvfb) | 4 vCPU | Software (wie linux-x64) |

## 3. Ergebnisse (Median / p95 in ms; Einstellung `lod`, in Klammern `standard`)

| Stufe | OS | erste Darst. | Pan | Zoom | Blatt ziehen | Subsystem ziehen | Zuklappen | ELK (Worker) | Renderer-Speicher |
|---|---|---|---|---|---|---|---|---|---|
| 100 | Linux | 65 | 17/17 | 17/33 | 17/17 | 17/17 | 45 | 0,3 s | 300 MB |
| 100 | macOS arm64 | 63 | 17/18 | 17/18 | 17/18 | 17/18 | 42 | 0,3 s | 308 MB |
| 100 | macOS x64 | 113 | 34/38 | 33/35 | 34/36 | 33/35 | 64 | 0,4 s | 321 MB |
| 100 | Windows | 46 | 16/16 | 16/31 | 16/16 | 16/16 | 36 | 0,3 s | 252 MB |
| **150 realistisch** | Linux | 160 | 17/33 | **33/67** | 17/17 | 17/33 | 51 | **> 20 s (Abbruch)** | 500 MB |
| 150 realistisch | macOS arm64 | 124 | 17/19 | 17/32 | 17/19 | 17/30 | 36 | > 20 s | 529 MB |
| 150 realistisch | macOS x64 | 252 | 34/68 | 65/100 | 34/36 | 34/35 | 93 | > 20 s | 514 MB |
| 150 realistisch | Windows | 165 | 31/31 | 31/78 | 16/31 | 16/31 | 59 | > 20 s | 439 MB |
| 250 | Linux | 108 | 17/17 | 17/33 | 17/17 | 17/17 | 44 | 0,7 s | 434 MB |
| 250 | Windows | 104 | 16/31 | 16/31 | 16/16 | 16/16 | 33 | 0,7 s | 368 MB |
| **500** | Linux | 191 | 17/33 | 33/33 | 17/33 | 17/33 (33/83) | 37 (71) | 1,47 s | 588 MB |
| 500 | macOS arm64 | 138 | 17/21 | 17/20 | 17/19 | 17/31 (36/83) | 44 (52) | 1,21 s | 716 MB |
| 500 | macOS x64 | 282 | 34/68 | 34/68 | 33/38 | 33/37 (66/96) | 91 | 1,77 s | 626 MB |
| 500 | Windows | 188 | 31/31 | 31/47 | 16/31 | 31/31 (47/94) | 40 (61) | 1,34 s | 468 MB |
| 1000 | Linux | 440 | 50/83 | 50/67 | 33/67 | 33/67 | 69 | 4,1 s | 675 MB |
| 1000 | macOS arm64 | 307 | 33/51 | 32/48 | 33/50 | 33/51 | 46 | 3,4 s | 929 MB |
| 1000 | Windows | 370 | 47/63 | 63/63 | 47/47 | 47/63 | 70 | 3,9 s | 597 MB |
| 2000 | Linux | 953 | 100/150 | 100/133 | 83/117 | 100/133 (183/333) | 110 (291) | 16,2 s | 1018 MB |
| 2000 | macOS arm64 | 673 | 65/69 | 66/82 | 53/83 | 66/84 | 98 | 16,6 s | 1191 MB |
| 2000 | Windows | 925 | 125/156 | 125/141 | 94/125 | 109/156 | 138 | 16,3 s | 1130 MB |

Vollständige Tabellen je Betriebssystem (alle Einstellungen, längstes Bild, Aufklappen, Bilder während ELK) stehen im Anhang.
„Renderer-Speicher“ = Working Set des Fensterprozesses nach den Interaktionen (zusätzlich GPU-Prozess ~170 MB; JS-Heap bei 500 Knoten ~30 MB).

**ELK im Worker:** Während der Anordnung bleibt die Oberfläche bedienbar (gleichzeitiges Pan: Median 16,7 ms, Einbruch nur beim Übernehmen des Ergebnisses: längstes Bild 17–50 ms bei 500, ~300 ms bei 2000). Gegenprobe bei 500 Knoten auf dem Hauptthread: **ein einziges Bild von 1,2–1,9 s** (Linux 1566 ms, macOS arm64 1151 ms, macOS x64 1898 ms, Windows 1671 ms) – also Worker ist Pflicht.

**CPU- gegen Rasteranteil (Trace, ms je Bild, Pan bei 500, `lod`):**

| OS | Hauptthread gesamt | davon Skript | Paint/Layerize | Warten auf Commit | Raster (Summe Threads) | GPU-Prozess |
|---|---|---|---|---|---|---|
| Linux (Software) | 23,5 | 0,5 | 9,7 | 7,1 | 45,9 | 5,3 (Viz) |
| Windows (Software) | 28,5 | 0,6 | 9,8 | 9,4 | 55,7 | 3,6 (Viz) |
| macOS x64 (Software) | 32,1 | 0,5 | 9,1 | 15,5 | 63,6 | 3,3 (Viz) |
| macOS arm64 (GPU) | 15,1 | 0,7 | 7,8 | 0,3 | 2,4 | 15,8 (GPU-Hauptthread) |

Beim **Ziehen eines Blattknotens** (500) ist es umgekehrt: `standard` 20 ms Skript je Bild (React rendert alle Knoten neu), `lod` 1,0–1,3 ms.
Deutung: Beim Pan/Zoom ist auf Software-Runnern das **Rastern** der Engpass (React/Skript < 1 ms je Bild); mit GPU (macOS arm64) fällt der Raster-Anteil weg. Beim Ziehen ist ohne Memoisierung **React-Rendering** der Engpass.

## 4. Zielwerte erreicht?

| Ziel | Linux | macOS arm64 | macOS x64 | Windows |
|---|---|---|---|---|
| 500: Median ≤ 33 / p95 ≤ 50 in allen vier Bedienarten (`lod`) | **ja** (max. 33/33) | **ja** (17/31) | **nein** (Pan/Zoom p95 68) | **ja** (31/47) |
| 500: erste Darstellung ≤ 1,5 s | ja (0,19 s) | ja (0,14 s) | ja (0,28 s) | ja (0,19 s) |
| 500: ELK ≤ 2 s (Worker) | ja (1,47 s) | ja (1,21 s) | ja (1,77 s) | ja (1,34 s) |
| 500 mit `standard` | nein (Subsystem ziehen 33/83) | nein (36/83) | nein | nein (47/94) |
| 150 Alltag ≤ 20 ms Median – realistisches Szenario (150 Knoten, 1563 aggregierte Kanten) | **nein** (Zoom 33) | **ja** (alle 17) | nein | **nein** (Pan/Zoom 31) |
| 150 Alltag ≤ 20 ms – Graph mit normaler Kantendichte (Stufen 100 und 250 als Klammer) | ja (17) | ja (17) | nein (30-Hz-Anzeige) | ja (16) |

## 5. Die Grenze je Betriebssystem

Größte Stufe (alles aufgeklappt), bei der Median ≤ 33 ms und p95 ≤ 50 ms in Pan, Zoom, Blatt- und Subsystem-Ziehen gelten:

| OS | `standard` | `lod` (empfohlen) | `optimized` (+onlyRenderVisible) | Bemerkung |
|---|---|---|---|---|
| Linux (Actions und lokal) | 250 | **500** | 500 | 1000: Pan 50/83 |
| macOS arm64 (GPU) | 250 | **500** | 500 | 1000 knapp verfehlt (33/51–52) |
| Windows | 250 | **500** | < 500 (Pan p95 62) | 1000: 47–63 |
| macOS x64 | 100 | < 100 formal (Median 34 ms) | – | Runner-Anzeige taktet ~30 Hz, 30 Bilder/s ist dort die Obergrenze; mit 1 Bild Toleranz ≈ 100–250 |

Praktisch: **~500 gleichzeitig sichtbare, aufgeklappte Knoten** sind auf diesen (GPU-losen bzw. virtualisierten) Maschinen die Grenze; 1000 ergibt 20–30 Bilder/s, 2000 nur 7–15 Bilder/s.

## 6. Welche Einstellungen sind Pflicht?

1. **Memoisierte Knotenkomponenten + identitätserhaltende Ableitung** aus dem externen Store (unveränderte Knoten behalten ihr Objekt, Kanten nur bei Strukturänderung neu): halbiert Subsystem-Ziehen bei 500 (Linux p95 83 → 33 ms), Skript je Bild beim Ziehen 20 → 1 ms, Zuklappen 71 → 37 ms. **Pflicht.**
2. **Vereinfachte Knoten bei kleinem Zoom** (nur Kasten + Titel, per CSS-Klasse am Container ohne React-Neurendern): bringt zusätzlich etwas bei 1000/2000 (Linux 2000 Subsystem ziehen 183 → 100 ms). **Pflicht**, aber Anschlusspunkte nur mit `opacity:0`, nicht `display:none` ausblenden (siehe Falle unten).
3. **ELK nur im Web Worker** (Hauptthread blockiert 1,2–1,9 s bei 500). **Pflicht.**
4. **`onlyRenderVisibleElements`: nicht pauschal einschalten.** In der Gesamtansicht hilft es nicht, beim Pan verschlechtert es p95 (Linux 500: 33 → 50 ms, Windows 31 → 62 ms), weil Knoten am Rand ständig ein- und ausgehängt werden. Erst sinnvoll, wenn typischerweise stark hineingezoomt gearbeitet wird; dann erneut messen.
5. `nodeTypes` als Modul-Konstante (sonst Neu-Mounten aller Knoten).

## 7. Befunde zur Machbarkeit

Automatisch mit echten Eingaben geprüft (`results/*.json` → `feasibility.checks`), auf allen vier Runnern gleich:

| Prüfung | Ergebnis |
|---|---|
| Blatt in anderes Subsystem ziehen (Umhängen beim Loslassen) | ok – Modell-`parent` ändert sich, Knoten springt nicht (±0 px) |
| Kind liegt danach innerhalb des neuen Elternknotens / Eltern wächst mit | ok (eigene `growToFit`-Logik) |
| Blatt aus allen Subsystemen auf die freie Fläche ziehen | ok |
| Ganzes Subsystem herausziehen (Kinder bleiben relativ) | ok |
| Zuklappen: Kinder weg, Kanten auf das zugeklappte Subsystem umgelenkt, keine Kante zu verborgenem Knoten | ok (100 → 81 Knoten, 21 aggregierte Kanten) |
| Aufklappen stellt alles wieder her | ok |
| Kanten zwischen Knoten in verschiedenen Subsystemen | ok (59 von 150) |
| Kontrollierter Betrieb, Änderungen als Ereignisse nach außen | ok |
| Pan durch Ziehen auf dem Körper eines Subsystems | **nein** (siehe Fallen) |

**Eigener Code** (Größenordnung, ohne Messcode): externer Store mit Ereignissen und Ableitung ~250 Zeilen (`src/store.ts`), Umhängen beim Loslassen ~30 Zeilen (`onNodeDragStop` in `src/main.tsx`), ELK-Umsetzung ~80 Zeilen (`src/elk.ts`). React Flow liefert Verschachtelung (`parentId`), relative Koordinaten, Ziehen samt Kindern; seit v13 gibt es `changeParent()` im Instanz-API (rechnet die relative Position um), im kontrollierten Betrieb macht man das besser selbst im Store.

**Fallen:**
- Koordinaten sind **relativ zum Elternknoten**; beim Umhängen `positionAbsolute(Kind) − positionAbsolute(neuer Eltern)` rechnen (interne `nodeLookup`), sonst springt der Knoten.
- **Reihenfolge im Array:** Eltern müssen vor Kindern stehen → Knotenliste per Tiefensuche über das Modell ableiten, nach jedem Umhängen neu.
- **`extent: 'parent'`** verhindert das Herausziehen; für Umhängen weglassen und Grenzen selbst behandeln.
- **Größe des Elternknotens** wächst nicht von selbst (bei kontrolliertem Betrieb); `expandParent` greift nur beim Ziehen innerhalb; nach Umhängen/Zuklappen bleibt Leerraum → eigene Logik oder ELK neu.
- Im kontrollierten Betrieb müssen `measured`, `selected`, `dragging` aus den Änderungsereignissen **im eigenen Zustand mitgeführt** werden; fehlt `measured`, bleiben neue Knotenobjekte unsichtbar (`visibility: hidden`).
- `onNodesChange` liefert in v13 ein `NodeChangeset` (iterierbar), kein Array mehr.
- Jeder ziehbare Knoten ist „nopan“: **auf großen Subsystemen lässt sich die Ansicht nicht verschieben** (nur auf freier Fläche). Abhilfe vorsehen: Pan mit mittlerer Maustaste/Leertaste oder `panOnScroll`.
- Vereinfachte Darstellung: Anschlusspunkte mit `display:none` → nach erneutem Messen hängen Kanten am Ursprung. `opacity:0` verwenden.
- Der erste `mousemove` nach `mousedown` startet nur den Drag (Knoten hängt einen Schritt hinter dem Zeiger) – unkritisch.
- **Aggregierte Kanten explodieren:** 5000 Elemente zugeklappt auf 150 Knoten ergeben 1563 Kanten (≈ 10 je Knoten). Das kostet beim Zoomen (Linux 33/67 ms trotz nur 150 Knoten), ist optisch unlesbar und lässt **ELK nicht mehr fertig werden (lokal 280–290 s, in CI nach 20 s abgebrochen)**. Das ist der wichtigste Architekturbefund.

**ELK:** `elkjs` 0.12.2, Algorithmus `layered`, `elk.hierarchyHandling: INCLUDE_CHILDREN`, Kanten im kleinsten gemeinsamen Container. Liefert für die Baumgraphen (1,5 × Kanten) brauchbare, überlappungsfreie Anordnungen (0 Überlappungen, alle Kinder innerhalb der Eltern bei allen Stufen; Bilder in `results/screens/`), läuft problemlos im Worker (`elk-api.js` + `elk-worker.min.js`). Dauer wächst stark: 0,3 s (100) → 1,5 s (500) → 4 s (1000) → 16 s (2000); bei dichten aggregierten Kanten unbrauchbar. Größe: `elk-worker.min.js` **1,63 MB (478 kB gzip)**, wird nur im Worker geladen; der Renderer-Bundle (React, React Flow, App) ist 505 kB (167 kB gzip), davon React Flow + xyflow/system ~190 kB.

## 8. Grenzen der Messung

- **Keine echte Desktop-GPU.** Linux, Windows und macOS-x64 rendern in Software; macOS-arm64 nutzt eine virtualisierte GPU. Die Zahlen sind eine **untere Schranke** für echte Rechner. Der Trace zeigt, dass beim Pan/Zoom auf Software-Runnern das Rastern (45–64 ms Rechenzeit je Bild, auf mehrere Threads verteilt) dominiert, Skript nur ~0,5 ms; auf Rechnern mit GPU-Rasterung ist bei Pan/Zoom deutlich mehr zu erwarten (macOS arm64 als Hinweis: 1000 Knoten ≈ 30 Bilder/s statt 20). Beim Ziehen ist der Skriptanteil maßgeblich, er ist auf echter Hardware ähnlich (CPU-gebunden).
- Bildtakt 60 Hz (macOS-x64-Runner ~30 Hz); die Abstände sind daher gerastert, Mediane fallen auf 16,7 / 33,3 / 50 ms. Windows rastert die Zeitstempel zusätzlich (~15,6 ms).
- Virtualisierte Runner mit 3–4 Kernen, geteilte Hardware: Streuung zwischen Durchgängen typischerweise ±1 Bildintervall bei p95 (Werte in den JSON-Dateien); ein einzelner Lauf je OS (3 Durchgänge je Stufe).
- Gemessen wird in der Gesamtansicht (alle Knoten im Bild); bei normaler Arbeitszoomstufe ist weniger im Bild.
- Speicher = Working Set (Linux ohne „private bytes“); enthält Raster-Puffer, deshalb hoch (300–1200 MB).
- Synthetischer Graph; die Kantendichte im realistischen Szenario hängt stark vom Anteil querliegender Beziehungen (hier 20 %) ab.
- Lauf #1 (zu kleines Fenster) und Lauf #2 (macOS-x64-Artefakt-Upload gescheitert) sind nicht verwendet.

## 9. Empfehlungen für die Architektur

1. **React Flow (`@xyflow/react` 13) ist geeignet** für verschachtelte Systemgraphen bis ~500 gleichzeitig sichtbare Knoten; Zuklappen ist der Normalfall, nicht die Ausnahme (Ziel: < 300 sichtbar).
2. **Kontrollierter Betrieb mit externem Store** (Modell + Ansichtsobjekt getrennt) wie im Spike; React Flow nur als Ansicht. Identitätserhaltende Ableitung und memoisierte Knoten sind Pflicht.
3. **Aggregierte Kanten begrenzen:** bei zugeklappten Subsystemen höchstens eine gebündelte Kante je Paar *auf derselben Ebene* mit Zähler, Querverbindungen über Ebenen hinweg nur auf Anforderung (Filter/Hervorhebung). Sonst kippen Lesbarkeit, Bildrate und ELK.
4. **ELK nur im Worker, nur auf Anforderung und nur für den sichtbaren Ausschnitt** (z. B. „Subsystem anordnen“), mit Abbruch/Zeitlimit; ab ~1000 Knoten keine Gesamt-Neuanordnung beim Laden. Positionen im Ansichtsobjekt speichern.
5. **Vereinfachte Knoten bei kleinem Zoom** über CSS am Container; `onlyRenderVisibleElements` nicht standardmäßig.
6. Bedienkonzept: Subsysteme über die Kopfzeile ziehen; Pan zusätzlich über mittlere Maustaste/Leertaste/Scrollen, weil Subsystem-Körper keine Pan-Fläche sind. Eigene Logik für Elterngröße nach Umhängen/Zuklappen.
7. Auf echter Zielhardware (mit GPU) einmal nachmessen: `pnpm run bench -- --stages 500,1000,2000 --reps 3`.

## 10. Pakete und Lizenzen (aus `package.json`/`node_modules`)

| Paket | Version | Lizenz |
|---|---|---|
| @xyflow/react | 13.1.0 (mit @xyflow/system 1.0.2) | MIT |
| elkjs | 0.12.2 | **EPL-2.0 OR GPL-3.0-or-later** (EPL-2.0 ist für proprietäre Nutzung als Bibliothek üblich unkritisch, rechtlich prüfen lassen) |
| react / react-dom | 19.3.1 | MIT |
| electron | 45.8.2 | MIT |
| esbuild | 0.28.2 | MIT |
| typescript | 5.9.3 | Apache-2.0 |

## Anhang: vollständige Tabellen je Betriebssystem

Erzeugt mit `node bench/summary.cjs results/<os>.json`. Spalten „med/p95/max“ in ms, „Frames währ. ELK“ = Bildabstände während gleichzeitigem Pan.

### linux-x64 — AMD EPYC 9V74 80-Core Processor (4 Kerne), Electron 45.8.2 / Chrome 156.0.8078.159
GPU: gpu_compositing=disabled_software, rasterization=disabled_software; Fenster 1600×1000 @1x; Laufzeit 13.3 min

| Stufe | Einst. | sichtbar | Kanten | erste Darst. ms | Pan med/p95/max | Zoom med/p95/max | Blatt ziehen med/p95/max | Subsystem ziehen med/p95/max | Zuklappen ms | Aufklappen ms | ELK ms | Frames währ. ELK med/max | Renderer MB | 30 fps |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 100 | lod | 100 | 150 | 65 | 16.7/16.7/17 | 16.7/33.2/33 | 16.7/16.8/17 | 16.7/16.7/17 | 45 | 41 | 324 | 16.7/17 | 299 | ja |
| 100 | standard | 100 | 150 | 66 | 16.7/16.8/17 | 16.7/16.8/33 | 16.7/16.7/17 | 16.7/16.7/17 | 46 | 41 | – | – | 301 | ja |
| 250 | lod | 250 | 375 | 108 | 16.7/16.8/33 | 16.7/33.4/50 | 16.7/16.7/17 | 16.7/16.8/17 | 44 | 41 | 683 | 16.7/17 | 434 | ja |
| 250 | standard | 250 | 375 | 112 | 16.7/16.8/50 | 16.7/33.4/50 | 16.7/16.8/17 | 16.7/33.4/33 | 45 | 42 | – | – | 482 | ja |
| 500 | lod | 500 | 750 | 191 | 16.7/33.4/50 | 33.3/33.4/67 | 16.7/33.3/50 | 16.7/33.4/50 | 37 | 41 | 1474 | 16.7/50 | 588 | ja |
| 500 | optimized | 500 | 750 | 185 | 16.8/50.0/67 | 33.3/49.9/67 | 16.7/33.3/33 | 16.7/33.4/50 | 36 | 41 | – | – | 529 | ja |
| 500 | standard | 500 | 750 | 198 | 33.3/33.4/50 | 33.3/50.0/50 | 16.7/33.4/50 | 33.4/83.3/83 | 71 | 62 | – | – | 607 | nein |
| 1000 | lod | 1000 | 1500 | 440 | 50.0/83.3/83 | 50.0/66.7/67 | 33.4/66.7/67 | 33.4/66.6/67 | 69 | 72 | 4109 | 16.7/117 | 675 | nein |
| 1000 | optimized | 1000 | 1500 | 393 | 50.0/66.8/83 | 50.0/66.7/67 | 33.3/66.7/67 | 33.4/66.7/83 | 78 | 67 | – | – | 646 | nein |
| 1000 | standard | 1000 | 1500 | 433 | 50.0/83.3/100 | 50.0/83.3/100 | 50.0/66.7/83 | 83.3/183.3/183 | 141 | 123 | – | – | 764 | nein |
| 2000 | lod | 2000 | 3000 | 953 | 100.0/150.1/150 | 100.0/133.3/133 | 83.4/116.7/117 | 100.0/133.4/133 | 110 | 117 | 16239 | 16.7/300 | 1018 | nein |
| 2000 | standard | 2000 | 3000 | 987 | 116.7/166.7/167 | 116.6/150.0/150 | 100.0/150.1/150 | 183.4/333.4/333 | 291 | 266 | – | – | 1341 | nein |
| realistic | lod | 150 | 1563 | 160 | 16.7/33.4/34 | 33.4/66.7/67 | 16.7/16.8/33 | 16.7/33.4/33 | 51 | 42 | >20s (Abbruch) | – | 500 | nein |
| realistic | standard | 150 | 1563 | 218 | 16.7/33.4/33 | 33.4/66.7/67 | 16.7/16.8/33 | 33.4/66.6/67 | 84 | 75 | – | – | 582 | nein |

Grenze (größte Stufe mit Median ≤ 33,4 ms und p95 ≤ 50 ms (= 3 Bildintervalle, +0,5 ms Toleranz) in Pan, Zoom, Blatt- und Subsystem-Ziehen): standard=250, lod=500, optimized=500

Trace-Aufteilung je Bild (ms CPU-Zeit je erzeugtem Bild; Renderer-Hauptthread = Skript+Stil+Layout+Paint, Raster = Software-Raster-Threads, Viz = Compositor im GPU-Prozess):

| Stufe | Einst. | Bedienung | Bilder | Hauptthread | davon Skript | Stil+Layout | Paint/Layerize | Commit-Warten | Raster (Summe Threads) | Viz |
|---|---|---|---|---|---|---|---|---|---|---|
| realistic | standard | pan | 68 | 22.6 | 0.6 | 0.1 | 7.7 | 9.0 | 43.7 | 5.2 |
| realistic | standard | dragLeaf | 48 | 32.8 | 21.8 | 2.4 | 4.8 | 0.1 | 18.9 | 0.5 |
| realistic | lod | pan | 68 | 22.8 | 0.6 | 0.1 | 6.2 | 10.2 | 43.3 | 5.8 |
| realistic | lod | dragLeaf | 97 | 8.6 | 2.2 | 1.8 | 3.9 | 0.1 | 3.4 | 0.4 |
| 500 | standard | pan | 58 | 27.0 | 0.5 | 0.1 | 14.4 | 5.2 | 52.5 | 5.3 |
| 500 | standard | dragLeaf | 50 | 31.6 | 20.1 | 0.2 | 7.7 | 0.1 | 15.8 | 0.4 |
| 500 | lod | pan | 66 | 23.5 | 0.5 | 0.1 | 9.7 | 7.1 | 45.9 | 5.3 |
| 500 | lod | dragLeaf | 97 | 7.0 | 1.0 | 0.1 | 4.9 | 0.1 | 2.5 | 0.2 |
| 2000 | standard | pan | 15 | 112.4 | 0.8 | 0.1 | 73.0 | 6.2 | 200.6 | 3.9 |
| 2000 | standard | dragLeaf | 12 | 158.5 | 86.6 | 5.1 | 39.5 | 0.1 | 132.0 | 0.9 |
| 2000 | lod | pan | 17 | 99.9 | 0.9 | 0.1 | 50.3 | 18.8 | 186.0 | 4.9 |
| 2000 | lod | dragLeaf | 30 | 53.9 | 7.1 | 5.9 | 28.3 | 0.1 | 49.9 | 0.6 |

Machbarkeit: reparentIntoOtherSubsystem=ok, noJumpAfterReparent=ok, childInsideNewParent=ok, dragOutToRoot=ok, collapseReroutesEdges=ok, expandRestores=ok, crossSubsystemEdges=ok, controlledEventsEmitted=ok, panOnSubsystemBody=FEHLER, dragSubsystemOut=ok

### macos-arm64 — Apple M1 (Virtual) (3 Kerne), Electron 45.8.2 / Chrome 156.0.8078.159
GPU: gpu_compositing=enabled, rasterization=enabled; Fenster 1600×1000 @1x; Laufzeit 11.3 min

| Stufe | Einst. | sichtbar | Kanten | erste Darst. ms | Pan med/p95/max | Zoom med/p95/max | Blatt ziehen med/p95/max | Subsystem ziehen med/p95/max | Zuklappen ms | Aufklappen ms | ELK ms | Frames währ. ELK med/max | Renderer MB | 30 fps |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 100 | lod | 100 | 150 | 63 | 16.7/18.2/33 | 16.7/18.3/33 | 16.7/18.2/35 | 16.7/18.0/19 | 42 | 43 | 275 | 16.7/34 | 308 | ja |
| 100 | standard | 100 | 150 | 63 | 16.7/18.6/33 | 16.7/18.7/34 | 16.7/18.1/19 | 16.6/18.7/31 | 49 | 36 | – | – | 308 | ja |
| 250 | lod | 250 | 375 | 80 | 16.7/18.9/33 | 16.7/19.6/34 | 16.7/19.0/20 | 16.7/18.8/35 | 44 | 16 | 793 | 17.0/34 | 538 | ja |
| 250 | standard | 250 | 375 | 121 | 16.7/19.5/33 | 16.7/18.9/34 | 16.6/19.1/20 | 16.7/33.2/36 | 49 | 51 | – | – | 606 | ja |
| 500 | lod | 500 | 750 | 138 | 16.7/20.7/36 | 16.6/20.4/35 | 16.6/19.3/38 | 16.7/30.5/36 | 44 | 36 | 1207 | 16.9/36 | 716 | ja |
| 500 | optimized | 500 | 750 | 157 | 16.7/34.5/36 | 16.6/20.3/37 | 16.6/19.5/33 | 16.7/33.3/35 | 47 | 47 | – | – | 858 | ja |
| 500 | standard | 500 | 750 | 153 | 16.8/35.3/37 | 16.6/33.6/38 | 16.7/33.6/35 | 35.9/82.5/84 | 52 | 51 | – | – | 749 | nein |
| 1000 | lod | 1000 | 1500 | 307 | 33.2/50.8/52 | 31.6/48.1/52 | 32.6/50.0/52 | 33.3/51.1/67 | 46 | 59 | 3391 | 17.3/84 | 929 | nein |
| 1000 | optimized | 1000 | 1500 | 296 | 33.4/51.9/65 | 31.4/35.8/52 | 18.6/35.6/50 | 31.4/51.6/81 | 71 | 66 | – | – | 1049 | nein |
| 1000 | standard | 1000 | 1500 | 348 | 33.5/52.0/69 | 33.3/50.0/52 | 33.3/51.8/67 | 67.4/116.7/150 | 108 | 110 | – | – | 1026 | nein |
| 2000 | lod | 2000 | 3000 | 673 | 64.7/68.7/85 | 65.7/81.9/83 | 53.3/83.1/100 | 65.8/84.1/86 | 98 | 123 | 16643 | 19.0/305 | 1191 | nein |
| 2000 | standard | 2000 | 3000 | 962 | 82.0/118.0/134 | 83.4/168.1/168 | 66.6/147.3/197 | 150.3/267.3/267 | 208 | 226 | – | – | 1396 | nein |
| realistic | lod | 150 | 1563 | 124 | 16.7/18.7/35 | 16.7/32.2/36 | 16.7/18.7/34 | 16.7/29.5/37 | 36 | 72 | >20s (Abbruch) | – | 529 | ja |
| realistic | standard | 150 | 1563 | 171 | 17.3/34.0/50 | 16.7/33.1/35 | 16.7/19.2/33 | 31.4/36.5/51 | 58 | 59 | – | – | 667 | ja |

Grenze (größte Stufe mit Median ≤ 33,4 ms und p95 ≤ 50 ms (= 3 Bildintervalle, +0,5 ms Toleranz) in Pan, Zoom, Blatt- und Subsystem-Ziehen): standard=250, lod=500, optimized=500

Trace-Aufteilung je Bild (ms CPU-Zeit je erzeugtem Bild; Renderer-Hauptthread = Skript+Stil+Layout+Paint, Raster = Software-Raster-Threads, Viz = Compositor im GPU-Prozess):

| Stufe | Einst. | Bedienung | Bilder | Hauptthread | davon Skript | Stil+Layout | Paint/Layerize | Commit-Warten | Raster (Summe Threads) | Viz |
|---|---|---|---|---|---|---|---|---|---|---|
| realistic | standard | pan | 69 | 15.5 | 0.9 | 0.1 | 7.4 | 0.3 | 5.1 | 0.3 |
| realistic | standard | dragLeaf | 52 | 29.8 | 21.8 | 1.4 | 3.5 | 0.2 | 11.2 | 0.3 |
| realistic | lod | pan | 75 | 15.5 | 0.9 | 0.1 | 6.7 | 0.3 | 4.2 | 0.3 |
| realistic | lod | dragLeaf | 97 | 10.6 | 3.5 | 2.0 | 3.8 | 0.3 | 1.2 | 0.3 |
| 500 | standard | pan | 96 | 12.7 | 0.5 | 0.1 | 7.8 | 0.2 | 3.0 | 0.2 |
| 500 | standard | dragLeaf | 79 | 19.9 | 12.8 | 0.2 | 4.4 | 0.2 | 8.2 | 0.2 |
| 500 | lod | pan | 94 | 15.1 | 0.7 | 0.1 | 7.8 | 0.3 | 2.4 | 0.3 |
| 500 | lod | dragLeaf | 97 | 6.7 | 1.3 | 0.2 | 4.1 | 0.2 | 1.6 | 0.3 |
| 2000 | standard | pan | 21 | 64.7 | 0.9 | 0.1 | 39.9 | 0.3 | 13.8 | 0.5 |
| 2000 | standard | dragLeaf | 14 | 128.9 | 74.0 | 5.5 | 27.1 | 0.3 | 75.6 | 1.0 |
| 2000 | lod | pan | 21 | 64.9 | 1.3 | 0.2 | 35.0 | 0.3 | 9.0 | 0.5 |
| 2000 | lod | dragLeaf | 28 | 56.8 | 10.2 | 6.5 | 24.6 | 0.3 | 8.7 | 0.5 |

Machbarkeit: reparentIntoOtherSubsystem=ok, noJumpAfterReparent=ok, childInsideNewParent=ok, dragOutToRoot=ok, collapseReroutesEdges=ok, expandRestores=ok, crossSubsystemEdges=ok, controlledEventsEmitted=ok, panOnSubsystemBody=FEHLER, dragSubsystemOut=ok

### macos-x64 — Intel(R) Core(TM) i7-8700B CPU @ 3.20GHz (4 Kerne), Electron 45.8.2 / Chrome 156.0.8078.159
GPU: gpu_compositing=disabled_software, rasterization=disabled_software; Fenster 1600×1000 @1x; Laufzeit 16.3 min

| Stufe | Einst. | sichtbar | Kanten | erste Darst. ms | Pan med/p95/max | Zoom med/p95/max | Blatt ziehen med/p95/max | Subsystem ziehen med/p95/max | Zuklappen ms | Aufklappen ms | ELK ms | Frames währ. ELK med/max | Renderer MB | 30 fps |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 100 | lod | 100 | 150 | 113 | 33.5/37.5/67 | 33.4/35.1/36 | 33.5/35.5/36 | 33.2/35.1/36 | 64 | 146 | 434 | 33.5/66 | 321 | nein |
| 100 | standard | 100 | 150 | 131 | 33.3/35.3/49 | 33.2/44.2/262 | 33.3/36.2/37 | 33.3/36.3/37 | 88 | 80 | – | – | 313 | ja |
| 250 | lod | 250 | 375 | 165 | 33.4/36.0/54 | 33.5/67.3/68 | 33.3/35.3/36 | 33.3/35.6/36 | 83 | 119 | 1026 | 33.4/67 | 509 | nein |
| 250 | standard | 250 | 375 | 158 | 33.3/35.5/50 | 33.7/67.2/68 | 33.4/35.1/36 | 33.3/35.2/66 | 83 | 85 | – | – | 524 | nein |
| 500 | lod | 500 | 750 | 282 | 33.7/67.6/68 | 34.2/68.4/69 | 33.4/37.8/67 | 33.4/36.7/67 | 91 | 82 | 1770 | 33.6/68 | 626 | nein |
| 500 | optimized | 500 | 750 | 254 | 33.6/68.2/69 | 33.6/68.8/69 | 33.4/35.8/37 | 33.3/35.7/36 | 91 | 84 | – | – | 870 | nein |
| 500 | standard | 500 | 750 | 332 | 34.5/68.2/69 | 66.3/100.7/101 | 33.4/65.8/69 | 65.6/96.1/101 | 89 | 89 | – | – | 685 | nein |
| 1000 | lod | 1000 | 1500 | 571 | 66.8/100.4/101 | 68.9/101.3/101 | 66.0/68.7/100 | 66.7/100.8/101 | 110 | 87 | 5348 | 33.9/133 | 891 | nein |
| 1000 | optimized | 1000 | 1500 | 498 | 66.7/102.0/127 | 66.2/100.3/101 | 34.8/69.1/70 | 34.8/68.3/75 | 99 | 87 | – | – | 994 | nein |
| 1000 | standard | 1000 | 1500 | 617 | 76.2/102.4/107 | 100.4/134.1/134 | 96.3/102.3/135 | 113.7/201.6/202 | 189 | 180 | – | – | 974 | nein |
| 2000 | lod | 2000 | 3000 | 1157 | 131.0/168.3/168 | 133.6/167.2/167 | 130.2/199.1/199 | 132.6/167.0/167 | 144 | 191 | >20s (Abbruch) | – | 1153 | nein |
| 2000 | standard | 2000 | 3000 | 1205 | 133.9/222.7/223 | 162.0/202.1/202 | 131.0/164.1/164 | 199.8/327.8/328 | 295 | 288 | – | – | 1332 | nein |
| realistic | lod | 150 | 1563 | 252 | 33.6/68.0/69 | 65.2/100.0/133 | 33.5/36.0/65 | 33.5/35.1/67 | 93 | 82 | >20s (Abbruch) | – | 514 | nein |
| realistic | standard | 150 | 1563 | 275 | 33.5/67.0/68 | 35.7/100.2/102 | 33.3/67.4/68 | 64.5/73.0/98 | 91 | 118 | – | – | 596 | nein |

Grenze (größte Stufe mit Median ≤ 33,4 ms und p95 ≤ 50 ms (= 3 Bildintervalle, +0,5 ms Toleranz) in Pan, Zoom, Blatt- und Subsystem-Ziehen): standard=100, lod=<100, optimized=<100

Trace-Aufteilung je Bild (ms CPU-Zeit je erzeugtem Bild; Renderer-Hauptthread = Skript+Stil+Layout+Paint, Raster = Software-Raster-Threads, Viz = Compositor im GPU-Prozess):

| Stufe | Einst. | Bedienung | Bilder | Hauptthread | davon Skript | Stil+Layout | Paint/Layerize | Commit-Warten | Raster (Summe Threads) | Viz |
|---|---|---|---|---|---|---|---|---|---|---|
| realistic | standard | pan | 48 | 31.5 | 0.6 | 0.1 | 7.4 | 17.8 | 62.0 | 3.3 |
| realistic | standard | dragLeaf | 38 | 41.7 | 28.9 | 2.4 | 6.4 | 0.3 | 18.1 | 0.6 |
| realistic | lod | pan | 44 | 34.3 | 0.7 | 0.1 | 6.5 | 20.5 | 65.5 | 3.5 |
| realistic | lod | dragLeaf | 49 | 11.6 | 2.9 | 2.3 | 5.0 | 0.3 | 5.2 | 0.7 |
| 500 | standard | pan | 42 | 38.0 | 0.6 | 0.1 | 13.2 | 16.7 | 72.7 | 3.4 |
| 500 | standard | dragLeaf | 42 | 38.1 | 22.8 | 0.3 | 10.2 | 0.3 | 17.8 | 0.6 |
| 500 | lod | pan | 47 | 32.1 | 0.5 | 0.1 | 9.1 | 15.4 | 63.6 | 3.3 |
| 500 | lod | dragLeaf | 48 | 13.7 | 2.5 | 0.3 | 7.7 | 0.3 | 5.9 | 0.7 |
| 2000 | standard | pan | 13 | 136.6 | 0.9 | 0.1 | 65.5 | 40.1 | 248.3 | 3.7 |
| 2000 | standard | dragLeaf | 10 | 193.4 | 103.8 | 6.6 | 51.9 | 0.3 | 146.9 | 1.2 |
| 2000 | lod | pan | 14 | 124.3 | 0.8 | 0.1 | 41.8 | 54.5 | 228.3 | 3.3 |
| 2000 | lod | dragLeaf | 25 | 64.3 | 6.7 | 5.8 | 32.3 | 0.3 | 52.3 | 0.7 |

Machbarkeit: reparentIntoOtherSubsystem=ok, noJumpAfterReparent=ok, childInsideNewParent=ok, dragOutToRoot=ok, collapseReroutesEdges=ok, expandRestores=ok, crossSubsystemEdges=ok, controlledEventsEmitted=ok, panOnSubsystemBody=FEHLER, dragSubsystemOut=ok

### windows-x64 — AMD EPYC 9V74 80-Core Processor                 (4 Kerne), Electron 45.8.2 / Chrome 156.0.8078.159
GPU: gpu_compositing=disabled_software, rasterization=disabled_software; Fenster 1600×1000 @1x; Laufzeit 13.4 min

| Stufe | Einst. | sichtbar | Kanten | erste Darst. ms | Pan med/p95/max | Zoom med/p95/max | Blatt ziehen med/p95/max | Subsystem ziehen med/p95/max | Zuklappen ms | Aufklappen ms | ELK ms | Frames währ. ELK med/max | Renderer MB | 30 fps |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 100 | lod | 100 | 150 | 46 | 15.6/15.7/16 | 15.6/31.2/31 | 15.6/15.7/16 | 15.6/15.7/16 | 36 | 41 | 292 | 15.6/16 | 252 | ja |
| 100 | standard | 100 | 150 | 46 | 15.6/15.7/16 | 15.6/31.3/31 | 15.6/15.7/16 | 15.6/15.7/16 | 37 | 41 | – | – | 263 | ja |
| 250 | lod | 250 | 375 | 104 | 15.6/31.3/31 | 15.7/31.3/47 | 15.6/15.7/16 | 15.6/15.7/16 | 33 | 40 | 683 | 15.6/31 | 368 | ja |
| 250 | standard | 250 | 375 | 104 | 15.7/31.3/31 | 15.7/31.3/47 | 15.6/15.7/31 | 15.7/31.3/47 | 34 | 41 | – | – | 380 | ja |
| 500 | lod | 500 | 750 | 188 | 31.2/31.4/47 | 31.2/46.9/63 | 15.6/31.3/47 | 31.2/31.3/47 | 40 | 42 | 1338 | 15.6/47 | 468 | ja |
| 500 | optimized | 500 | 750 | 183 | 31.2/62.4/63 | 31.2/46.9/47 | 15.7/31.4/47 | 15.7/31.3/47 | 41 | 40 | – | – | 426 | nein |
| 500 | standard | 500 | 750 | 186 | 31.3/46.9/47 | 31.3/46.9/47 | 31.2/46.9/47 | 46.9/93.7/94 | 61 | 58 | – | – | 514 | nein |
| 1000 | lod | 1000 | 1500 | 370 | 47.0/62.6/78 | 62.5/62.6/78 | 46.8/47.0/63 | 46.9/62.6/78 | 70 | 56 | 3908 | 15.6/109 | 597 | nein |
| 1000 | optimized | 1000 | 1500 | 388 | 62.5/109.3/109 | 62.4/78.2/78 | 46.9/62.6/63 | 46.9/62.6/78 | 69 | 70 | – | – | 562 | nein |
| 1000 | standard | 1000 | 1500 | 416 | 62.5/78.2/78 | 62.5/78.2/78 | 46.9/62.5/63 | 78.2/156.3/156 | 135 | 133 | – | – | 693 | nein |
| 2000 | lod | 2000 | 3000 | 925 | 124.9/156.2/156 | 125.0/140.7/141 | 93.8/125.0/125 | 109.4/156.3/156 | 138 | 138 | 16308 | 15.6/328 | 1130 | nein |
| 2000 | standard | 2000 | 3000 | 902 | 140.6/171.9/172 | 156.3/171.9/172 | 109.3/140.7/141 | 187.5/359.3/359 | 265 | 242 | – | – | 979 | nein |
| realistic | lod | 150 | 1563 | 165 | 31.2/31.3/47 | 31.3/78.1/78 | 15.6/31.3/31 | 15.7/31.3/47 | 59 | 57 | >20s (Abbruch) | – | 439 | nein |
| realistic | standard | 150 | 1563 | 229 | 31.2/31.3/47 | 31.3/78.1/78 | 15.7/31.3/31 | 46.9/62.6/63 | 87 | 95 | – | – | 486 | nein |

Grenze (größte Stufe mit Median ≤ 33,4 ms und p95 ≤ 50 ms (= 3 Bildintervalle, +0,5 ms Toleranz) in Pan, Zoom, Blatt- und Subsystem-Ziehen): standard=250, lod=500, optimized=<100

Trace-Aufteilung je Bild (ms CPU-Zeit je erzeugtem Bild; Renderer-Hauptthread = Skript+Stil+Layout+Paint, Raster = Software-Raster-Threads, Viz = Compositor im GPU-Prozess):

| Stufe | Einst. | Bedienung | Bilder | Hauptthread | davon Skript | Stil+Layout | Paint/Layerize | Commit-Warten | Raster (Summe Threads) | Viz |
|---|---|---|---|---|---|---|---|---|---|---|
| realistic | standard | pan | 59 | 26.6 | 0.6 | 0.1 | 7.8 | 11.8 | 51.0 | 3.7 |
| realistic | standard | dragLeaf | 46 | 34.2 | 25.5 | 1.8 | 3.9 | 0.1 | 15.4 | 0.7 |
| realistic | lod | pan | 63 | 24.7 | 0.6 | 0.1 | 6.6 | 10.9 | 47.9 | 3.6 |
| realistic | lod | dragLeaf | 104 | 8.9 | 2.3 | 2.0 | 3.9 | 0.1 | 3.5 | 0.6 |
| 500 | standard | pan | 45 | 35.2 | 0.6 | 0.1 | 15.0 | 10.0 | 68.4 | 3.8 |
| 500 | standard | dragLeaf | 50 | 31.8 | 21.2 | 0.2 | 6.8 | 0.1 | 13.6 | 0.6 |
| 500 | lod | pan | 55 | 28.5 | 0.6 | 0.1 | 9.8 | 9.4 | 55.7 | 3.6 |
| 500 | lod | dragLeaf | 105 | 6.8 | 1.2 | 0.2 | 4.8 | 0.1 | 1.5 | 0.4 |
| 2000 | standard | pan | 15 | 113.1 | 0.8 | 0.1 | 57.4 | 25.8 | 205.8 | 3.3 |
| 2000 | standard | dragLeaf | 13 | 145.8 | 85.8 | 4.9 | 27.0 | 0.1 | 124.3 | 1.2 |
| 2000 | lod | pan | 16 | 109.7 | 0.8 | 0.1 | 39.6 | 38.3 | 204.4 | 3.5 |
| 2000 | lod | dragLeaf | 29 | 56.8 | 8.6 | 6.8 | 24.7 | 0.1 | 75.0 | 0.9 |

Machbarkeit: reparentIntoOtherSubsystem=ok, noJumpAfterReparent=ok, childInsideNewParent=ok, dragOutToRoot=ok, collapseReroutesEdges=ok, expandRestores=ok, crossSubsystemEdges=ok, controlledEventsEmitted=ok, panOnSubsystemBody=FEHLER, dragSubsystemOut=ok

### linux-local — Intel(R) Xeon(R) Processor @ 2.10GHz (4 Kerne), Electron 45.8.2 / Chrome 156.0.8078.159
GPU: gpu_compositing=disabled_software, rasterization=disabled_software; Fenster 1600×1000 @1x; Laufzeit 29.4 min

| Stufe | Einst. | sichtbar | Kanten | erste Darst. ms | Pan med/p95/max | Zoom med/p95/max | Blatt ziehen med/p95/max | Subsystem ziehen med/p95/max | Zuklappen ms | Aufklappen ms | ELK ms | Frames währ. ELK med/max | Renderer MB | 30 fps |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 100 | lod | 100 | 150 | 66 | 16.7/16.7/17 | 16.7/16.8/33 | 16.7/16.8/17 | 16.7/16.8/17 | 45 | 40 | 364 | 16.7/33 | 273 | ja |
| 100 | standard | 100 | 150 | 63 | 16.7/16.7/17 | 16.7/16.8/33 | 16.7/16.8/17 | 16.7/16.8/17 | 42 | 39 | – | – | 294 | ja |
| 250 | lod | 250 | 375 | 115 | 16.7/16.7/17 | 16.7/33.4/50 | 16.7/16.7/17 | 16.7/16.7/17 | 46 | 39 | 845 | 16.7/17 | 381 | ja |
| 250 | standard | 250 | 375 | 114 | 16.7/16.8/33 | 16.7/33.4/33 | 16.7/16.7/17 | 16.7/33.3/33 | 44 | 41 | – | – | 406 | ja |
| 500 | lod | 500 | 750 | 195 | 16.7/33.4/33 | 33.3/33.4/50 | 16.7/16.8/33 | 16.7/33.4/33 | 47 | 40 | 1498 | 16.7/33 | 508 | ja |
| 500 | memo | 500 | 750 | 204 | 16.8/33.4/33 | 33.3/33.4/33 | 16.7/33.3/33 | 16.7/33.4/33 | 50 | 39 | – | – | 502 | ja |
| 500 | optimized | 500 | 750 | 215 | 16.7/50.0/50 | 33.2/33.4/33 | 16.7/16.8/33 | 16.7/33.3/33 | 49 | 40 | – | – | 503 | ja |
| 500 | standard | 500 | 750 | 193 | 33.3/33.4/50 | 33.3/33.4/50 | 16.7/16.8/33 | 33.4/66.6/67 | 80 | 105 | – | – | 567 | nein |
| 1000 | lod | 1000 | 1500 | 481 | 50.0/66.7/67 | 50.0/66.7/67 | 33.3/50.0/50 | 49.9/66.7/100 | 81 | 88 | 4419 | 16.7/117 | 633 | nein |
| 1000 | optimized | 1000 | 1500 | 440 | 50.0/83.2/83 | 50.0/66.7/67 | 33.3/50.0/67 | 33.3/66.6/67 | 82 | 87 | – | – | 641 | nein |
| 1000 | standard | 1000 | 1500 | 492 | 50.0/66.8/83 | 50.0/66.7/67 | 33.3/66.6/67 | 66.7/150.0/167 | 160 | 140 | – | – | 755 | nein |
| 2000 | lod | 2000 | 3000 | 946 | 99.9/133.4/133 | 100.0/133.3/133 | 83.3/83.4/100 | 100.0/149.9/150 | 144 | 135 | 16790 | 16.7/300 | 949 | nein |
| 2000 | memo | 2000 | 3000 | 858 | 100.1/133.4/133 | 116.6/116.8/117 | 83.3/100.0/117 | 100.0/150.0/150 | 143 | 135 | – | – | 954 | nein |
| 2000 | optimized | 2000 | 3000 | 872 | 100.0/166.7/167 | 100.0/133.4/133 | 83.3/116.7/133 | 100.0/133.3/133 | 188 | 166 | – | – | 862 | nein |
| 2000 | standard | 2000 | 3000 | 997 | 116.6/150.0/150 | 116.6/150.0/150 | 83.3/116.7/117 | 166.7/299.9/300 | 276 | 305 | – | – | 1048 | nein |
| realistic | lod | 150 | 1563 | 204 | 16.7/33.4/33 | 33.4/66.8/83 | 16.7/16.8/17 | 16.7/33.4/33 | 64 | 65 | 280019 | 16.7/83 | 450 | nein |
| realistic | standard | 150 | 1563 | 222 | 16.7/33.4/33 | 33.4/83.3/83 | 16.7/16.8/17 | 33.4/50.1/83 | 95 | 88 | – | – | 534 | nein |

Grenze (größte Stufe mit Median ≤ 33,4 ms und p95 ≤ 50 ms (= 3 Bildintervalle, +0,5 ms Toleranz) in Pan, Zoom, Blatt- und Subsystem-Ziehen): standard=250, lod=500, optimized=500, memo=500

Trace-Aufteilung je Bild (ms CPU-Zeit je erzeugtem Bild; Renderer-Hauptthread = Skript+Stil+Layout+Paint, Raster = Software-Raster-Threads, Viz = Compositor im GPU-Prozess):

| Stufe | Einst. | Bedienung | Bilder | Hauptthread | davon Skript | Stil+Layout | Paint/Layerize | Commit-Warten | Raster (Summe Threads) | Viz |
|---|---|---|---|---|---|---|---|---|---|---|
| realistic | standard | pan | 65 | 23.9 | 0.8 | 0.1 | 6.5 | 11.9 | 44.8 | 4.4 |
| realistic | standard | dragLeaf | 49 | 32.4 | 21.8 | 1.8 | 4.8 | 0.2 | 19.1 | 0.7 |
| realistic | lod | pan | 72 | 21.6 | 0.9 | 0.1 | 5.2 | 10.9 | 40.5 | 4.0 |
| realistic | lod | dragLeaf | 98 | 8.8 | 2.2 | 1.6 | 4.0 | 0.2 | 4.0 | 0.4 |
| 500 | standard | pan | 64 | 24.3 | 0.6 | 0.1 | 10.1 | 8.7 | 46.0 | 4.2 |
| 500 | standard | dragLeaf | 56 | 28.3 | 16.8 | 0.2 | 7.8 | 0.2 | 14.8 | 0.4 |
| 500 | lod | pan | 70 | 22.1 | 0.7 | 0.1 | 7.2 | 9.6 | 42.3 | 3.9 |
| 500 | lod | dragLeaf | 98 | 7.4 | 1.4 | 0.2 | 4.8 | 0.3 | 1.9 | 0.3 |
| 2000 | standard | pan | 17 | 98.0 | 0.9 | 0.1 | 50.5 | 24.4 | 175.7 | 3.8 |
| 2000 | standard | dragLeaf | 13 | 141.5 | 77.8 | 5.3 | 37.1 | 0.3 | 91.7 | 1.2 |
| 2000 | lod | pan | 19 | 86.2 | 1.1 | 0.1 | 33.6 | 30.1 | 157.8 | 4.1 |
| 2000 | lod | dragLeaf | 35 | 45.9 | 6.3 | 5.4 | 25.4 | 0.3 | 46.0 | 0.6 |

Machbarkeit: reparentIntoOtherSubsystem=ok, noJumpAfterReparent=ok, childInsideNewParent=ok, dragOutToRoot=ok, collapseReroutesEdges=ok, expandRestores=ok, crossSubsystemEdges=ok, controlledEventsEmitted=ok, panOnSubsystemBody=FEHLER, dragSubsystemOut=ok
