# Ergebnis – Versuch 2: Synchronisation mit Git + Git LFS über `dugite`

Stand: 20.12.2026 · Code und Rohdaten liegen in diesem Ordner (`sync/`).

## 1. Kurzfassung

**Die Annahme hält.** Mit dem Git und Git LFS, die `dugite` mitliefert, gehen alle vier geforderten Dinge auf Linux,
macOS und Windows – gegen ein lokales `file://`-Remote und gegen GitHub:

- Alle 16 Szenarien bestehen auf allen drei Betriebssystemen (Szenario 16 „Anmeldung“ ist nur gegen GitHub prüfbar
  und besteht dort überall).
- In keiner der Prüfungen weicht ein SHA-256 ab.
- Es wurde nie ein LFS-Objekt geladen, das nicht angefordert war (nach dem Laden, nach jedem Einzelabruf, nach dem
  Holen und nach dem Zusammenführen wird der Inhalt von `.git/lfs/objects` mit der erwarteten Menge verglichen).
- Kein Push wurde je erzwungen; die Historie wird nie umgeschrieben.
- `merge3` braucht für 5.000 Objekte + 15.000 Verknüpfungen im Median 61–78 ms, im 95-%-Wert 71–118 ms (Ziel: unter 200 ms).

Drei Dinge muss die App dafür anders machen, als man zuerst annehmen würde:

1. **Zusammenführen über Plumbing statt über `git merge`** (`merge-tree` + `commit-tree`): gleiche Ergebnisse, aber
   die Arbeitskopie bleibt unberührt, bis das Ergebnis feststeht (Abschnitt 6).
2. **Große Dateien über `git checkout` mit wörtlichem Pfad laden, nicht über `git lfs pull --include`**: Letzteres
   versagt stumm bei Dateinamen mit Komma oder eckigen Klammern (Abschnitt 5 und 8).
3. **Eine eigene Git-Konfiguration für die App** (`GIT_CONFIG_GLOBAL`, unter Linux/macOS `GIT_CONFIG_NOSYSTEM`):
   `dugite` reicht sonst die Umgebung und die Konfiguration des Rechners an Git durch (Abschnitt 9).

## 2. Messgröße, Zielwert, Begründung

| Messgröße | Zielwert | Warum |
|---|---|---|
| bestandene Szenarien je Betriebssystem | 16 von 16 auf Linux, macOS, Windows | Der Nutzer wechselt zwischen Mac und Windows-PC; ein Weg, der nur auf einem System geht, ist kein Weg. |
| abweichende SHA-256-Werte | 0 | Datenverlust oder stille Veränderung von Konstruktionsdateien ist das eine, was die App nie tun darf. |
| LFS-Objekte, die ungefragt geladen wurden | 0 | „Erst bei Bedarf“ ist der Grund für LFS; ein versehentliches Vollladen wäre bei großen Projekten ein Ausfall. |
| erzwungene Pushes | 0 | Die Historie ist das Sicherheitsnetz für alle Konfliktfälle. |
| Laufzeit `merge3` (5.000 Objekte + 15.000 Verknüpfungen, ganzer Weg: lesen, zusammenführen, prüfen, schreiben) | unter 200 ms (95-%-Wert) | Das Zusammenführen soll beim Abgleich nicht spürbar sein. |
| zur Einordnung: Zeiten und Platzbedarf für Laden ohne große Dateien, Einzeldatei, alles | – | Grundlage für die Bedienoberfläche (was geht sofort, was braucht eine Fortschrittsanzeige). |

Ein Szenario gilt nur als bestanden, wenn **jede** seiner Einzelprüfungen stimmt (321 Prüfungen je Lauf gegen
`file://`, 278 gegen GitHub). Was bewusst nur beobachtet wird, weil es vom Betriebssystem abhängt, steht getrennt als
„Beobachtung“ in den Rohdaten und in Abschnitt 4.

## 3. Aufbau

```
sync/
├── src/model.ts          Modelldateien lesen und deterministisch schreiben
├── src/merge3.ts         merge3, mergeProject, checkIntegrity, mergeModel – reine Funktionen
├── src/portable.ts       Prüfung von Dateinamen auf Plattformfallen – reine Funktion
├── src/gitx.ts           Hülle um dugite: kontrollierte Umgebung, Anmeldung, Protokoll aller Aufrufe
├── src/engine.ts         die Sync-Schicht: laden, bei Bedarf laden, freigeben, sichern, abgleichen,
│                         zusammenführen (zwei Wege), Notausgang, zurücksetzen
├── src/sc-*.ts           die 16 Szenarien
├── src/run.ts            führt alles aus, schreibt JSON, druckt die Kurztabelle
├── src/report.ts         baut aus results/*.json die Tabellen dieses Berichts
├── src/bench-merge3.ts   Laufzeitmessung
├── src/merge-driver.ts   Probe für den Weg „eigener Merge-Treiber“
├── test/                 14 Beispieltests, 13 Eigenschaftstests (fast-check), 4 Tests der Namensprüfung
└── results/              Rohdaten: linux-local.json, ubuntu.json, macos.json, windows.json, TABELLEN.md
```

Ausführen (Node ≥ 22.18, TypeScript läuft direkt):

```
cd sync
npm ci                                                    # lädt über dugite Git + Git LFS für das Betriebssystem
npm test                                                  # merge3: Beispiele + Eigenschaften
node src/run.ts --remote file --out results/x.json        # alle Szenarien gegen ein lokales bare-Repository
SPIKE_GH_TOKEN=… node src/run.ts --remote file,github --out results/x.json   # zusätzlich gegen GitHub
node src/run.ts --remote file --only 08,09                # einzelne Szenarien
```

- **Zwei Arbeitskopien A und B** desselben Remotes spielen „Mac“ und „Windows-PC“. A legt an und hat alles geladen,
  B lädt ohne große Dateien.
- **Remote als Parameter:** `file` legt je Projekt ein bare-Repository im Temp-Ordner an; `github` nimmt je Projekt
  einen verwaisten Zweig `synctest/<lauf>-<os>/<szenario>` im Wegwerf-Repository. Derselbe Testcode läuft in beiden
  Betriebsarten. Die Zweige werden am Ende gelöscht (im Lauf selbst und noch einmal durch einen Aufräum-Job).
- **Testdaten sind deterministisch** (feste Startwerte, auf jedem System bytegleich): 16,05 MB verschiedene
  LFS-Inhalte über alle Szenarien zusammen (Einzeldateien 0,2–5 MB), dazu je Lauf und Betriebssystem eine
  50-KB-Zufallsdatei als Beweis, dass wirklich hoch- und heruntergeladen wird.
- **Jeder Git-Aufruf wird protokolliert.** Die Befehlsfolgen in Abschnitt 5 stammen aus diesem Protokoll, nicht aus
  der Erinnerung.
- **Actions:** `.github/workflows/spike-sync.yml`, Matrix `ubuntu-latest`, `macos-latest`, `windows-latest`; je
  Betriebssystem ein JSON-Artefakt und die Kurztabelle im Log.

## 4. Ergebnis

Die Tabellen dieses Abschnitts erzeugt `src/report.ts` aus den Rohdaten. `linux-local` ist die Entwicklungs-Sitzung
(nur `file://`), die anderen drei Spalten stammen aus dem Actions-Lauf 50569925448 (siehe Abschnitt 12).

<!-- TABELLEN-ANFANG -->

### Szenario × Umgebung

| Szenario | linux-local · file:// | ubuntu · file:// | ubuntu · GitHub | macos · file:// | macos · GitHub | windows · file:// | windows · GitHub |
|---|---|---|---|---|---|---|---|
| 01 Anlegen mit LFS-Regeln, Push | ✔ 640 ms | ✔ 689 ms | ✔ 4.7 s | ✔ 2.6 s | ✔ 6.9 s | ✔ 3.9 s | ✔ 8.2 s |
| 02 Laden ohne große Dateien | ✔ 339 ms | ✔ 328 ms | ✔ 330 ms | ✔ 1.4 s | ✔ 651 ms | ✔ 2.9 s | ✔ 1.2 s |
| 03 Eine Datei bei Bedarf laden | ✔ 372 ms | ✔ 355 ms | ✔ 730 ms | ✔ 1.2 s | ✔ 1.1 s | ✔ 2.5 s | ✔ 1.7 s |
| 04 Alles bereithalten | ✔ 229 ms | ✔ 217 ms | ✔ 823 ms | ✔ 453 ms | ✔ 1.3 s | ✔ 1.1 s | ✔ 1.6 s |
| 05 Freigeben | ✔ 1.1 s | ✔ 1.0 s | ✔ 3.4 s | ✔ 2.6 s | ✔ 5.9 s | ✔ 5.6 s | ✔ 8.8 s |
| 06 Alte Fassung ansehen | ✔ 243 ms | ✔ 243 ms | ✔ 654 ms | ✔ 554 ms | ✔ 1.1 s | ✔ 1.4 s | ✔ 1.8 s |
| 07 Abwechselnd arbeiten | ✔ 1.9 s | ✔ 2.2 s | ✔ 14.1 s | ✔ 6.6 s | ✔ 22.0 s | ✔ 16.9 s | ✔ 30.0 s |
| 08 Beidseitig ohne Überschneidung | ✔ 3.0 s | ✔ 3.1 s | ✔ 14.7 s | ✔ 13.7 s | ✔ 21.9 s | ✔ 22.2 s | ✔ 29.8 s |
| 09 Echter Modellkonflikt | ✔ 1.9 s | ✔ 2.0 s | ✔ 6.1 s | ✔ 5.7 s | ✔ 10.6 s | ✔ 14.2 s | ✔ 13.0 s |
| 10 Konflikt an großer Datei | ✔ 6.6 s | ✔ 6.9 s | ✔ 19.9 s | ✔ 22.2 s | ✔ 36.0 s | ✔ 52.0 s | ✔ 43.3 s |
| 11 Notausgang (ganzes Projekt) | ✔ 1.6 s | ✔ 1.7 s | ✔ 12.7 s | ✔ 6.1 s | ✔ 21.1 s | ✔ 13.8 s | ✔ 26.5 s |
| 12 Zurücksetzen ohne Löschen | ✔ 1.5 s | ✔ 1.6 s | ✔ 10.1 s | ✔ 5.8 s | ✔ 16.5 s | ✔ 12.9 s | ✔ 22.4 s |
| 13 Offline | ✔ 1.8 s | ✔ 1.9 s | ✔ 12.2 s | ✔ 5.3 s | ✔ 19.5 s | ✔ 13.8 s | ✔ 25.6 s |
| 14 LFS-Umzug | ✔ 2.2 s | ✔ 2.2 s | ✔ 6.5 s | ✔ 8.1 s | ✔ 13.6 s | ✔ 17.1 s | ✔ 21.9 s |
| 15 Plattformfallen | ✔ 2.1 s | ✔ 2.1 s | ✔ 15.1 s | ✔ 8.6 s | ✔ 23.5 s | ✔ 14.8 s | ✔ 31.6 s |
| 16 Anmeldung (Token an Git und LFS) | entfällt | entfällt | ✔ 13.8 s | entfällt | ✔ 23.1 s | entfällt | ✔ 31.3 s |
| **bestanden / nicht bestanden / entfällt** | 15 / 0 / 1 | 15 / 0 / 1 | 16 / 0 / 0 | 15 / 0 / 1 | 16 / 0 / 0 | 15 / 0 / 1 | 16 / 0 / 0 |
| Einzelprüfungen (bestanden / gesamt) | 321 / 321 | 321 / 321 | 278 / 278 | 321 / 321 | 278 / 278 | 321 / 321 | 278 / 278 |
| Git-Aufrufe · Dauer gesamt | 632 · 26.1 s | 632 · 27.0 s | 532 · 137.7 s | 632 · 91.9 s | 532 · 226.9 s | 632 · 196.0 s | 532 · 301.4 s |
| erzwungene Pushes | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

### Zeiten (Millisekunden)

| Vorgang | linux-local · file:// | ubuntu · file:// | ubuntu · GitHub | macos · file:// | macos · GitHub | windows · file:// | windows · GitHub |
|---|---:|---:|---:|---:|---:|---:|---:|
| Erster Commit (8,5 MB durch den LFS-Filter) | 150 | 141 | 144 | 580 | 439 | 871 | 625 |
| Erster Push (8,5 MB LFS) | 97 | 92 | 2308 | 511 | 3502 | 827 | 3342 |
| Klon ohne große Dateien | 85 | 75 | 274 | 351 | 535 | 650 | 901 |
| Eine Datei bei Bedarf (2,1 MB) | 92 | 90 | 673 | 410 | 959 | 772 | 1407 |
| Alles laden (6,6 MB, 4 Dateien) | 136 | 122 | 736 | 328 | 1174 | 788 | 1250 |
| Freigeben (1 Datei) | 144 | 85 | 84 | 337 | 367 | 669 | 873 |
| Alte Fassung laden (2 MB) | 66 | 72 | 507 | 230 | 765 | 541 | 1033 |
| Zusammenführen samt Holen und Push (Plumbing) | 246 | 285 | 2344 | 1250 | 3018 | 2034 | 4122 |
| Zusammenführen samt Holen und Push (Index) | 316 | 346 | 2382 | 1378 | 3610 | 2167 | 4221 |
| Push ohne Netz bis zur Fehlermeldung | 8 | 8 | 14 | 18 | 28 | 70 | 60 |
| Umzug: alle Fassungen holen (6 Objekte, 1,5 MB) | 63 | 62 | 499 | 253 | 794 | 525 | 929 |
| Umzug: alle Fassungen übertragen | 67 | 65 | 68 | 250 | 273 | 588 | 579 |

### Größe der Arbeitskopie in drei Zuständen (MB: Dateien des Nutzers + .git ohne LFS + .git/lfs)

| Zustand | linux-local · file:// | ubuntu · file:// | ubuntu · GitHub | macos · file:// | macos · GitHub | windows · file:// | windows · GitHub |
|---|---:|---:|---:|---:|---:|---:|---:|
| nur Zeiger (nach dem Laden ohne große Dateien) | 0,05 (0,01 + 0,04 + 0,00) | 0,05 (0,01 + 0,04 + 0,00) | 0,05 (0,01 + 0,04 + 0,00) | 0,05 (0,01 + 0,04 + 0,00) | 0,05 (0,01 + 0,04 + 0,00) | 0,05 (0,01 + 0,04 + 0,00) | 0,05 (0,01 + 0,04 + 0,00) |
| eine Datei geladen (2,1 MB) | 4,25 (2,11 + 0,04 + 2,10) | 4,25 (2,11 + 0,04 + 2,10) | 4,25 (2,11 + 0,04 + 2,10) | 4,25 (2,11 + 0,04 + 2,10) | 4,25 (2,11 + 0,04 + 2,10) | 4,25 (2,11 + 0,04 + 2,10) | 4,25 (2,11 + 0,04 + 2,10) |
| alles geladen (5 große Dateien, 8,7 MB) | 17,45 (8,71 + 0,04 + 8,70) | 17,45 (8,71 + 0,04 + 8,70) | 17,45 (8,71 + 0,04 + 8,70) | 17,45 (8,71 + 0,04 + 8,70) | 17,45 (8,71 + 0,04 + 8,70) | 17,45 (8,71 + 0,04 + 8,70) | 17,45 (8,71 + 0,04 + 8,70) |
| Platz, den „nur die zweite Kopie entfernen“ bei einer 0,5-MB-Datei zurückgibt | 0,50 | 0,50 | 0,50 | 0,50 | 0,50 | 0,50 | 0,50 |
| Platz, den das Freigeben einer 1-MB-Datei zurückgibt | 2,10 | 2,10 | 2,10 | 2,10 | 2,10 | 2,10 | 2,10 |

### dugite je Betriebssystem

| | linux-local | ubuntu | macos | windows |
|---|---|---|---|---|
| Plattform | linux/x64 | linux/x64 | darwin/arm64 | win32/x64 |
| Runner-Abbild | Sitzung | ubuntu26 20261214.36.1 | macos26 20261215.0569.1 | win25-vs2026 20261213.340.1 |
| Node | v22.23.5 | v22.24.0 | v22.24.0 | v22.24.0 |
| dugite | 3.3.4 | 3.3.4 | 3.3.4 | 3.3.4 |
| Git | 2.56.1 | 2.56.1 | 2.56.1 | 2.56.1.windows.1 |
| Git LFS | git-lfs/3.8.1 | git-lfs/3.8.1 | git-lfs/3.8.1 | git-lfs/3.8.1 |
| Installationsgröße node_modules/dugite | 158 MB (309 Dateien) | 158 MB (309 Dateien) | 157 MB (499 Dateien) | 110 MB (411 Dateien) |
| davon Git Credential Manager (ungefähr) | 95 MB | 95 MB | 114 MB | 26 MB |
| größte Einzeldateien | git-credential-manager 83 MB, git-lfs 14 MB, libSkiaSharp.so 9 MB | git-credential-manager 83 MB, git-lfs 14 MB, libSkiaSharp.so 9 MB | System.Private.CoreLib.dll 17 MB, libSkiaSharp.dylib 15 MB, git-lfs 13 MB | git-lfs.exe 14 MB, libSkiaSharp.dll 9 MB, libcrypto-3-x64.dll 5 MB |
| git.exe / git | `git/bin/git` | `git/bin/git` | `git/bin/git` | `git/cmd/git.exe` |
| Systemkonfiguration, die dugite mitbringt | 3 Einträge | 3 Einträge | 3 Einträge | 18 Einträge |

### merge3 (5.000 Objekte + 15.000 Verknüpfungen; lesen + zusammenführen + prüfen + schreiben)

| | linux-local | ubuntu | macos | windows |
|---|---:|---:|---:|---:|
| Median (ms) | 60,9 | 76,5 | 77,9 | 67,1 |
| 95 %-Wert (ms) | 70,7 | 102,4 | 117,9 | 81,6 |
| davon lesen / zusammenführen + prüfen / schreiben (ms, Median) | 26 / 26 / 9 | 38 / 26 / 12 | 36 / 30 / 10 | 33 / 23 / 11 |
| Zielwert < 200 ms eingehalten | ja | ja | ja | ja |
| Tests bestanden (Beispiele + Eigenschaften) | 31 von 31 | 31 von 31 | 31 von 31 | 31 von 31 |

### Verhalten je Betriebssystem (Beobachtungen, in beiden Betriebsarten gleich)

| Beobachtung | Linux | macOS | Windows |
|---|---|---|---|
| Dateisystem unterscheidet Groß- und Kleinschreibung | ja | nein (`core.ignorecase=true`) | nein (`core.ignorecase=true`) |
| zerlegt angelegter Umlaut (NFD) steht im Commit als | NFD | **NFC** | NFD |
| Stand mit `Notiz.txt` und `notiz.txt`: Dateien auf der Platte | 2 | **1** | **1** |
| … Git warnt beim Klonen vor der Kollision | nein | ja | ja |
| … `git status` direkt nach dem Klonen | sauber | ` M …/Notiz.txt`, `?? …/Zähler.txt` | ` M …/Notiz.txt` |
| Umbenennen nur auf der Platte (nur Groß-/Kleinschreibung): Git bemerkt es | ja | **nein** | **nein** |
| Umbenennen über `git mv`: kommt beim anderen Rechner an, Name auf der Platte stimmt | ja | ja | ja |
| Klon ohne `core.longpaths` bei einem Pfad über 260 Zeichen | geht | geht | **scheitert** (Rückgabe 128) |
| Name mit Doppelpunkt: `git update-index` | nimmt ihn an | nimmt ihn an | **lässt ihn weg** („Ignoring path“, Rückgabe 0) |
| CRLF-Textdatei unter `* text=auto eol=lf` bei A und B bytegleich | nein | nein | nein |
| dieselbe Datei unter `files/** -text` bytegleich | ja | ja | ja |
| `git lfs pull --include` bei Komma und Klammern im Namen | lädt nichts, kein Fehler | lädt nichts, kein Fehler | lädt nichts, kein Fehler |
| nur Zeigertext in die Datei schreiben: `git status` | ` M` | ` M` | ` M` |
| nach dem Holen: zuvor geladene, von der anderen Seite geänderte Datei | wieder Zeiger | wieder Zeiger | wieder Zeiger |
| Weg über `git merge`: beidseitig geänderte geladene Datei | wird Zeiger | wird Zeiger | wird Zeiger |
| Probe „eigener Merge-Treiber“ (eine Datei, ohne Konflikt) | läuft | läuft | läuft |
| Anmeldung über `extraheader` / Hilfsprogramm / `GIT_ASKPASS` (Git und LFS) | ok / ok / ok | ok / ok / ok | ok / ok / ok |
| Push ohne Token: Fehlermeldung nach | 49 ms | 142 ms | 212 ms |

Alle Beobachtungen im Wortlaut je Umgebung: `results/TABELLEN.md` und die JSON-Dateien.

<!-- TABELLEN-ENDE -->

**Mit Nacharbeit bestanden (gekennzeichnet):** Szenario 10 prüft im `file://`-Lauf zusätzlich den Weg über
`git merge --no-commit`. Dieser Weg besteht nur, weil der Versuch die dabei zum Zeiger gewordene große Datei danach
aus dem lokalen LFS-Speicher wiederherstellt (Abschnitt 6). Der gewählte Plumbing-Weg braucht das nicht. Alle anderen
Szenarien bestehen ohne Sonderbehandlung.

**Zu den Zeiten:** Die Werte gegen `file://` zeigen den reinen Aufwand von Git und LFS auf dem jeweiligen System.
Derselbe Durchlauf dauert auf dem Windows-Runner 196 s, auf dem macOS-Runner 92 s, unter Linux 27 s – jeder
Git-Aufruf ist ein neuer Prozess, und das Starten eines Prozesses ist unter Windows am teuersten. Gegen GitHub kommt
je Netzvorgang etwa 0,2–1 s dazu. Die Dateien sind mit höchstens 5 MB klein; für Dateien im Gigabyte-Bereich sagen die
Zeiten nichts aus (Abschnitt 11).

**Zum Platzbedarf:** Eine geladene große Datei liegt zweimal auf der Platte – in der Arbeitskopie und in
`.git/lfs/objects`. „Alles geladen“ kostet deshalb das Doppelte der Dateigröße (8,7 MB Dateien → 17,45 MB). Die
zweite Kopie darf entfernt werden, ohne dass Git etwas merkt (in Szenario 5 geprüft); dann kostet eine geladene Datei
nur ihre eigene Größe.

## 5. Bewährte Befehlsfolgen

Alle Aufrufe laufen über `dugite` mit dieser **Grundumgebung** (Abschnitt 9 begründet sie):

```
GIT_CONFIG_GLOBAL=<App-Ordner>/gitconfig     # eigene Konfiguration der App, siehe unten
GIT_CONFIG_NOSYSTEM=1                        # nur Linux/macOS
GIT_TERMINAL_PROMPT=0
GCM_INTERACTIVE=never
GIT_LFS_SKIP_SMUDGE=1                        # LFS lädt nie nebenbei
# alle GIT_*-Variablen aus der Umgebung des Nutzers entfernt (außer GIT_SSL_CAINFO für Firmen-Proxys)
```

Die Konfiguration der App (`<App-Ordner>/gitconfig`, enthält nie ein Geheimnis):

```
[user]       name, email
[core]       autocrlf = false, longpaths = true, quotepath = false, precomposeunicode = true, fsmonitor = false
[filter "lfs"] clean = git-lfs clean -- %f, smudge = git-lfs smudge -- %f, process = git-lfs filter-process, required = true
[credential] helper =            # leert die Liste (unter Windows bringt dugite „manager“ mit)
[commit] gpgsign = false   [tag] gpgsign = false   [gc] auto = 0   [maintenance] auto = false
[merge] renames = false    [diff] renames = false  [pull] ff = only
```

Die `.gitattributes` des Projekts im Versuch:

```
* text=auto eol=lf
.platform/** text eol=lf -merge
files/** -merge
*.step filter=lfs diff=lfs -merge -text      # ebenso *.stp, *.stl, *.pdf, *.bin
```

### 5.1 Anlegen

```
git init -q -b <zweig>
git remote add -t <zweig> origin <url>          # nur dieser eine Zweig wird je geholt
git config remote.origin.tagOpt --no-tags
# .gitattributes, .gitignore, Modell und Dateien schreiben
git add -A
git commit -q -m "Projekt angelegt"
git push --porcelain -u origin <zweig>          # der pre-push-Hook von LFS lädt die Inhalte hoch
```

Die LFS-Hooks legt der LFS-Filter beim ersten `git add` von selbst an. Geprüft: im Remote liegen alle Binärdateien als
Zeiger (Objekt-id = SHA-256 des Inhalts), die Textdatei als normaler Git-Inhalt mit LF.

### 5.2 Laden ohne große Dateien

```
git clone -q --single-branch --branch <zweig> --no-tags <url> <ordner>
```

Mit `GIT_LFS_SKIP_SMUDGE=1` aus der Grundumgebung: alle großen Dateien sind Zeiger, `.git/lfs/objects` ist leer,
`git status` ist sauber. Die Alternative `lfs.fetchexclude=*` leistet dasselbe, blockiert aber später auch das gezielte
Laden (Abschnitt 8, Nr. 2).

### 5.3 Eine große Datei bei Bedarf laden

```
# Zeigerdatei löschen, dann:
GIT_LFS_SKIP_SMUDGE=0 GIT_LITERAL_PATHSPECS=1 GIT_LFS_PROGRESS=<datei> git checkout -- <pfad> [<pfad> …]
```

Der LFS-Filter lädt genau die Objekte dieser Pfade; Git schreibt die Dateien selbst und merkt sich ihren Zustand, also
ist `git status` danach sauber. Der Fortschritt steht zeilenweise in der `GIT_LFS_PROGRESS`-Datei
(`download 1/1 <bytes>/<gesamt> <pfad>`). `git lfs pull --include=/<pfad>` geht für gewöhnliche Namen genauso, aber
nicht für alle (Abschnitt 8, Nr. 1).

### 5.4 Alles bereithalten

```
git lfs pull origin
```

Lädt die aktuelle Fassung aller großen Dateien und keine alten: danach liegen genau so viele Objekte lokal, wie es
große Dateien gibt.

### 5.5 Freigeben

```
git cat-file --batch            # Eingabe „:<pfad>“ → ist es ein LFS-Zeiger? Objekt-id merken
git status --porcelain=v1 -- <pfad>                      # muss leer sein (Datei unverändert)
git rev-parse :<pfad>   und   git rev-parse origin/<zweig>:<pfad>   # müssen gleich sein (Fassung liegt im Remote)
# Datei löschen, dann:
GIT_LITERAL_PATHSPECS=1 git checkout -- <pfad>           # schreibt wegen GIT_LFS_SKIP_SMUDGE=1 den Zeiger
# zuletzt .git/lfs/objects/<oid[0..1]>/<oid[2..3]>/<oid> löschen (unter Windows vorher Schreibschutz aufheben)
```

Geprüft: `git status` bleibt sauber, der nächste Commit enthält nur die tatsächliche Änderung, die Datei steht
unverändert als derselbe Zeiger im Commit, die andere Seite bekommt nichts davon mit, erneutes Laden liefert denselben
Inhalt. Eine lokal geänderte Datei wird nicht freigegeben. **Nicht** so: nur den Zeigertext in die Datei schreiben
(Abschnitt 8, Nr. 4). Wer nur Platz sparen will, löscht allein die Datei unter `.git/lfs/objects` und lässt den Inhalt
in der Arbeitskopie stehen.

### 5.6 Alte Fassung ansehen

```
git cat-file blob <commit>:<pfad>                                  # der Zeiger dieser Fassung
GIT_LFS_SKIP_SMUDGE=0 git lfs smudge -- <pfad>  < zeiger  > zieldatei   # lädt genau dieses eine Objekt
# später aufräumen:
git -c lfs.fetchrecentrefsdays=0 -c lfs.fetchrecentcommitsdays=0 -c lfs.pruneoffsetdays=0 lfs prune
```

HEAD, Index und Arbeitskopie bleiben unberührt; lokal kommt genau ein Objekt dazu. `git lfs prune` entfernt die alte
Fassung wieder und lässt die aktuell geladenen Objekte liegen. Die Ausgabe von `smudge` wird als Strom in die
Zieldatei geleitet (`dugite.spawn`), nicht im Speicher gehalten.

### 5.7 Sichern und Abgleichen

```
git add -A
git diff --cached --quiet            # Rückgabe 1 = es gibt etwas zu sichern
git commit -q -m "…"
git fetch -q --no-tags origin
git rev-list --left-right --count HEAD...origin/<zweig>      # voraus / zurück
#   nur zurück  → git merge -q --ff-only origin/<zweig>        (Vorspulen, lädt nichts Großes)
#   nur voraus  → git push --porcelain origin <zweig>
#   beides      → zusammenführen (5.8), dann pushen
#   Push abgewiesen (die andere Seite war schneller) → Runde von vorn
```

`git push --porcelain` unterscheidet sauber: Rückgabe 0 = angekommen; `[rejected]` in der Ausgabe = abgewiesen;
alles andere = Netzfehler (offline). Ohne Netz kommt die Fehlermeldung nach 8–70 ms, die lokalen Commits bleiben.

### 5.8 Zusammenführen mit eigener Logik (gewählter Weg: Plumbing)

```
git rev-parse HEAD                 →  <unser>
git rev-parse origin/<zweig>       →  <deren>
git merge-base --all <unser> <deren>     # genau eine Basis erwartet → <basis>
git ls-tree -r -z --name-only <rev> -- .platform     # je für <basis>, <unser>, <deren>
git cat-file --batch                                 # alle Modelldateien der drei Stände in einem Aufruf
#   → mergeModel(basis, unser, deren, entscheidungen) in der App, über das GANZE Modell
git merge-tree --write-tree -z --no-messages -X no-renames <unser> <deren>
#   → Baum-id + Liste der beidseitig geänderten Dateien mit ihren drei Ständen; Rückgabe 1 bei Konflikten
#   Sind Modellkonflikte oder Dateikonflikte offen: hier aufhören. Bis jetzt ist nichts verändert.
GIT_INDEX_FILE=.git/app-merge-index git read-tree <baum>
git hash-object -w --stdin                           # je Modelldatei das Ergebnis der App
GIT_INDEX_FILE=.git/app-merge-index git update-index --add --index-info
#   Eingabe je Zeile „<modus> <blob>\t<pfad>“: Modelldateien; je Dateikonflikt die gewählte Fassung;
#   bei „beide behalten“ zusätzlich die andere Fassung unter „<name> (Konflikt <kurz-id>).<endung>“
GIT_INDEX_FILE=.git/app-merge-index git write-tree   →  <ergebnisbaum>
git commit-tree <ergebnisbaum> -p <unser> -p <deren> -m "Zusammengeführt …"   →  <commit>
git merge -q --ff-only <commit>                      # Arbeitskopie vorspulen
git push --porcelain origin <zweig>
```

Für große Dateien braucht es dabei keinen einzigen Inhalt: „eigene Fassung“, „andere Fassung“ und „beide behalten“
werden allein mit den Zeigern (Blob-ids) gebaut. Die überstimmte Fassung bleibt über den jeweiligen Eltern-Commit
abrufbar (5.6) – auch die eigene, denn der Push lädt alle LFS-Objekte der gepushten Commits hoch (geprüft).

### 5.9 Notausgang und Zurücksetzen

```
# Notausgang „Stand dieses Rechners“:        Baum = HEAD^{tree}
# Notausgang „Stand des anderen Rechners“:   Baum = origin/<zweig>^{tree}
git fetch -q --no-tags origin
git commit-tree <baum> -p HEAD -p origin/<zweig> -m "Notausgang: …"   →  <commit>
git merge -q --ff-only <commit>
git push --porcelain origin <zweig>

# Zurücksetzen auf einen früheren Stand ohne Löschen:
git commit-tree <alter-commit>^{tree} -p HEAD -m "Zurückgesetzt auf den Stand …"   →  <commit>
git merge -q --ff-only <commit>
git push --porcelain origin <zweig>
```

Beide Male ist der neue Commit ein Nachfahre des bisherigen Remote-Stands; der Push ist ein gewöhnlicher Push. Die
verworfene Seite bleibt als Eltern-Commit erhalten, samt ihren großen Dateien. Nach dem Zurücksetzen sind geänderte
große Dateien Zeiger auf die alte Fassung und werden bei Bedarf geladen (5.3); „wieder vorwärts“ ist dasselbe mit dem
späteren Commit.

### 5.10 LFS-Umzug

```
git clone -q --single-branch --branch <zweig> --no-tags <alt> umzug   # frische Arbeitskopie
git lfs fetch --all origin                 # alle Objekte aller Fassungen
git remote add ziel <neu>
git lfs push --all ziel
git push ziel <zweig>
```

Ein frischer Klon vom neuen Remote hat dieselben Commit-IDs; alle Fassungen aller großen Dateien sind von dort
abrufbar (9 Abrufe über 3 Commits, alle SHA-256 stimmen). Zieht nur der LFS-Speicher um und Git bleibt, genügt
`git config lfs.url <neuer-speicher>` in der Arbeitskopie oder – für alle Rechner auf einmal – eine Datei `.lfsconfig`
im Projekt (`[lfs] url = …`; ein zusätzlicher Commit, die bisherigen Commit-IDs bleiben). Beides geprüft; gepusht wird
in diesem Fall mit `GIT_LFS_SKIP_PUSH=1`, wenn der alte Ort keine Objekte mehr bekommen soll. Im Versuch war das Ziel
des Umzugs immer ein lokales Remote, die Quelle `file://` bzw. GitHub.

### 5.11 Anmeldung

Empfohlen – das Token steht nur in der Umgebung des Git-Kindprozesses:

```
GIT_CONFIG_COUNT=1
GIT_CONFIG_KEY_0=http.https://github.com/.extraheader
GIT_CONFIG_VALUE_0=AUTHORIZATION: basic <base64("x-access-token:" + token)>
```

Git und Git LFS lesen beide diese Einstellung; sie gilt nur für `https://github.com/`, wird also nicht an den
Dateispeicher geschickt, zu dem LFS weiterleitet. Geprüft auf allen drei Systemen: Push mit geänderter großer Datei
gelingt; die Datei kommt in einem frischen Klon bytegleich zurück; weder `.git/config` noch irgendeine andere Datei
der Arbeitskopie oder der App-Konfiguration enthält das Token (Volltextsuche nach Token und Base64-Form). Ohne Token
scheitern Push und LFS-Upload sofort mit `could not read Username … terminal prompts disabled` – keine Rückfrage, kein
Hängen.

Zwei weitere Wege funktionieren ebenfalls auf allen drei Systemen für Git und LFS:

- ein Hilfsprogramm als Einzeiler in der Umgebung:
  `credential.https://github.com.helper = !f() { test "$1" = get && printf 'username=%s\npassword=%s\n' "$U" "$P"; }; f`
- `GIT_ASKPASS=<skript>`, das Benutzername und Passwort aus der Umgebung ausgibt (auch unter Windows als
  `sh`-Skript, weil dugite eine `sh.exe` mitbringt).

## 6. Zusammenführen: drei Wege, eine Wahl

| | A · Index (`git merge --no-commit`, dann `:1:` `:2:` `:3:`) | B · eigener Merge-Treiber | **C · Plumbing (`merge-tree` + `commit-tree`)** |
|---|---|---|---|
| im Versuch | vollständig gebaut, Szenarien 8–10 | Probe in Szenario 8 | vollständig gebaut, Szenarien 8–13 |
| Ergebnis | derselbe Baum wie C (geprüft) | führt eine Datei zusammen, auf allen drei Systemen | derselbe Baum wie A (geprüft) |
| Arbeitskopie während des Zusammenführens | wird verändert; Zustand „Merge läuft“ | wird verändert | **unberührt bis zum Schluss** |
| offene Konflikte | `git merge --abort` nötig | Treiber muss Konflikte über einen Nebenweg melden | nichts zu tun – es wurde nichts verändert |
| Abbruch der App mittendrin | angefangener Merge bleibt liegen | wie A | höchstens ein unbenutzter Commit in der Objektdatenbank |
| geladene große Dateien | **werden zu Zeigern** (auch bei „eigene Fassung“, auch nach Abbruch) → Nacharbeit | wie A | bleiben, wie sie sind |
| Sicht auf das ganze Modell | ja (Modell wird ohnehin aus den Commits gelesen) | **nein**, je Aufruf eine Datei | ja |
| Voraussetzungen | – | Befehl in der Git-Konfiguration, `sh` und ein `node` für Git erreichbar | ein aktuelles Git (`merge-tree --write-tree` mit `-X`; dugite liefert 2.56) |

**Wahl: C.** Begründung aus den Messungen:

- A und C liefern für dieselben Eingaben denselben Baum (Szenario 8 und 9 vergleichen die Baum-ids). Es gibt also
  keinen inhaltlichen Grund für A.
- A hat eine Nebenwirkung, die erst der Test gezeigt hat: Git schreibt beidseitig geänderte Dateien neu in die
  Arbeitskopie. Weil der LFS-Filter dabei nichts lädt, wird die gerade bearbeitete große Datei zum Zeiger – auch wenn
  die eigene Fassung gewinnt und auch nach `git merge --abort`. Daten gehen nicht verloren (das Objekt liegt im lokalen
  LFS-Speicher), aber die App muss sie wiederherstellen. Der Versuch tut das, damit Szenario 10 auch auf Weg A besteht;
  das ist als Nacharbeit gekennzeichnet (`indexWeg_nachAbbruch_ausLokalemSpeicherWiederhergestellt`).
- C kann Konflikte **anzeigen, ohne irgendetwas anzufassen**: Der Nutzer arbeitet weiter, bis er entschieden hat.
- B ist der schwächste Weg: Der Treiber sieht nur eine Datei, die Regeln (Verknüpfung ins Leere, doppeltes Kürzel, zwei
  Eltern, Zyklus) brauchen aber das ganze Modell. Dateien, die nur eine Seite geändert hat, bekommt er nie zu sehen.

Zwei Dinge gelten für jeden Weg:

- `-merge` in `.gitattributes` für `.platform/**` und `files/**`. Damit lässt Git bei beidseitiger Änderung die drei
  Stände stehen und versucht nichts selbst. Dateien, die nur eine Seite geändert hat, übernimmt Git allein – deshalb
  liest die App das Modell immer vollständig aus den drei Commits und prüft das ganze Ergebnis.
- Umbenennungs-Erkennung aus (`-X no-renames`, `merge.renames=false`): Jede Datei wird nach ihrem Pfad behandelt. LFS-
  Zeiger sind sich untereinander so ähnlich, dass eine Ähnlichkeitssuche bei ihnen nichts Sinnvolles finden kann.

## 7. `merge3`

Reine Funktionen in `src/merge3.ts`, ohne Dateisystem, Git, Uhr oder Zufall:

- `merge3(basis, unsere, deren)` je Datei, auf Objekten nach `id`, feldweise; verschachtelte Objekte (`props`) je
  Schlüssel. Nur eine Seite geändert → übernehmen; beide gleich → übernehmen; beide verschieden → Konflikt mit Objekt,
  Feld, Basis-, Unser- und Deren-Wert. Gelöscht gegen unverändert → gelöscht; gelöscht gegen geändert → Konflikt
  („hier gelöscht, dort geändert“); neue Objekte beider Seiten bleiben beide.
- `mergeProject`: Felder wie oben; Zähler sind das Maximum beider Seiten und nie ein Konflikt.
- `checkIntegrity` über das ganze Modell: Verknüpfungen ins Leere werden entfernt und gemeldet; doppelte Verknüpfungen
  (gleicher Typ, gleiche Quelle, gleiches Ziel – beide Rechner haben dieselbe Verknüpfung angelegt) werden auf eine
  reduziert und gemeldet; bei doppeltem Kürzel bekommt das Objekt mit der größeren `id` das nächste freie Kürzel,
  der Zähler zählt hoch, das wird gemeldet; zwei Eltern und Zyklen in `contains` sind Konflikte.
- Jeder Konflikt hat einen stabilen Schlüssel (`requirements/<id>/title`, `links/<id>/two-parents` …). Die Entscheidung
  des Nutzers (`ours`/`theirs`) wird unter diesem Schlüssel übergeben; `mergeModel` rechnet dann neu. Solange Konflikte
  offen sind, steht vorläufig „unser“ Wert im Ergebnis bzw. das geänderte Objekt bleibt erhalten – nichts geht verloren.
- Geschrieben wird deterministisch: sortiert nach `id`, feste Feldreihenfolge (`id, type, key, title, status, source,
  target, props, description`, danach alphabetisch), LF, ein abschließender Zeilenumbruch.

**Tests:** 14 Beispieltests (jede Regel einmal konkret) und 13 Eigenschaftstests mit `fast-check`, je 300 Fälle (lokal
zusätzlich mit 3.000): `merge3(b,a,b)=a`, `merge3(b,b,t)=t`, `merge3(b,a,a)=a`; Symmetrie (gleiche Konflikte mit
vertauschten Rollen; ohne Konflikte gleiches Ergebnis; mit vertauschten Entscheidungen gleiches Ergebnis);
nicht überlappende Änderungen gehen nie verloren und ergeben keinen Konflikt; das Ergebnis hängt nicht von der
Zeilenreihenfolge ab; Schreiben ist stabil; nach `mergeModel` gelten die Integritätsregeln. Die Erzeuger treffen die
schwierigen Fälle oft (in einer Stichprobe mit einem gleich gebauten Erzeuger hatten 82 von 100 Fällen Konflikte,
darunter Feld-, Lösch- und verschachtelte Konflikte).

**Was die Eigenschaftstests gefunden haben** (jeweils Absicht, aber vorher nicht aufgeschrieben):

- `mergeModel(b, a, b) = a` gilt mit einer Ausnahme: Zähler laufen nie rückwärts. Hat `a` einen Zähler gegenüber `b`
  gesenkt, bleibt der höhere stehen.
- Meldungen der Integritätsprüfung (z. B. ein neu vergebenes Kürzel) sind erst vergleichbar, wenn kein Konflikt mehr
  offen ist – vorher hängt der vorläufige Stand davon ab, welche Seite „unsere“ ist.
- `fast-check` 5: `fc.assert` liefert ein Promise. Ohne `await` meldet der Testläufer „bestanden“, obwohl die
  Eigenschaft verletzt ist. So war es im ersten Anlauf.

**Laufzeit:** siehe Tabelle „merge3“ in Abschnitt 4. Im ersten Actions-Lauf lag der macOS-Runner mit dem 95-%-Wert bei
203 ms (Median 149 ms) – knapp über dem Ziel. Die meiste Zeit ging ins Lesen der drei Stände. Seitdem werden die drei
Stände gemeinsam gelesen: Zeilen, die mit der Basis textgleich sind, werden nicht noch einmal gelesen (die Dateien sind
nach `id` sortiert, ein mitlaufender Zeiger genügt). Ein Eigenschaftstest sichert ab, dass das dasselbe liefert wie
einzelnes Lesen, auch bei unsortierten Zeilen. Zwei Dinge haben **nicht** geholfen und sind wieder entfernt: die ganze
Datei als ein JSON-Feld lesen, und ein Wörterbuch je Zeile.

## 8. Fallen und wie man sie umgeht

| Nr. | Falle | gemessen in | Ausweg |
|---|---|---|---|
| 1 | `git lfs pull --include=<pfad>` lädt bei Namen mit Komma oder eckigen Klammern **nichts und meldet keinen Fehler** (Komma trennt Muster, Klammern sind Muster). | Szenario 15, alle Systeme | Zeigerdatei löschen und `git checkout -- <pfad>` mit `GIT_LITERAL_PATHSPECS=1` und eingeschaltetem LFS-Filter (5.3). |
| 2 | `lfs.fetchexclude=*` als Dauereinstellung: `git lfs pull --include=<pfad>` lädt dann nichts, weil der Ausschluss gewinnt; erst mit zusätzlichem `--exclude=` geht es. | Szenario 2 (lokal) | `GIT_LFS_SKIP_SMUDGE=1` in der Umgebung statt `fetchexclude`. |
| 3 | Mit `GIT_LFS_SKIP_SMUDGE=1` schreibt Git **immer** den Zeiger – auch wenn das Objekt lokal liegt. Nach dem Holen ist eine geladene Datei, die die andere Seite geändert hat, wieder nur ein Zeiger. | Szenario 7, alle Systeme | Die App führt je Datei „soll geladen sein“ und lädt nach dem Holen nach. |
| 4 | Beim Freigeben nur den Zeigertext in die Datei schreiben: `git status` meldet ` M`. Git vergleicht zuerst die Dateigröße mit der im Index gemerkten und fragt den LFS-Filter gar nicht. | Szenario 5, alle Systeme | Datei löschen + `git checkout -- <pfad>`; oder nach dem Schreiben `git add -- <pfad>`. Dasselbe gilt umgekehrt, wenn man Inhalte an Git vorbei in die Datei schreibt. |
| 5 | Weg über `git merge --no-commit`: beidseitig geänderte, geladene große Dateien werden zu Zeigern, auch nach `--abort`. | Szenario 10, alle Systeme | Plumbing-Weg (5.8). |
| 6 | `dugite` legt die Umgebung des Nutzers unter jeden Aufruf und bindet unter Linux/macOS `/etc/gitconfig` ein. In der Entwicklungs-Sitzung hätten so die Commit-Signierung des Rechners und ein fremder LFS-Filter mitgewirkt. | Entwicklung | Grundumgebung aus Abschnitt 5; Variablen entfernt man bei dugite, indem man sie mit dem Wert `undefined` übergibt. |
| 7 | Unter Linux/macOS bringt dugite **keine** LFS-Filter-Einstellungen mit (unter Windows schon). Ohne sie wirkt `filter=lfs` nicht, große Dateien würden als normale Git-Inhalte gesichert (folgt aus der Arbeitsweise von Git, nicht eigens gemessen). | Rohdaten „Systemkonfiguration“ | `[filter "lfs"]` in die Konfiguration der App schreiben. |
| 8 | Windows: ohne `core.longpaths=true` scheitert schon der Klon, sobald ein Pfad über 260 Zeichen kommt (`cannot create directory … Filename too long`, Rückgabe 128). | Szenario 15, Windows | `core.longpaths = true` in der App-Konfiguration. Die Namensprüfung warnt zusätzlich ab 180 Zeichen relativer Länge, weil viele Windows-Programme solche Dateien nicht öffnen können. |
| 9 | Umlaute: macOS speichert einen zerlegt angelegten Namen (NFD) als NFC im Commit, Linux und Windows speichern ihn zerlegt. Kommt ein Stand mit zerlegtem Namen auf einen Mac, zeigt `git status` dort eine unbekannte Datei. | Szenario 15 | Die App normalisiert Namen beim Anlegen auf NFC und prüft vor dem Sichern (`src/portable.ts`). |
| 10 | Zwei Namen, die sich nur in Groß-/Kleinschreibung unterscheiden: auf macOS und Windows landet nur eine Datei auf der Platte, Git warnt nur beim Klonen, und `git status` meldet eine Änderung, die niemand gemacht hat. Ein blindes „alles sichern“ würde den einen Inhalt über den anderen schreiben. | Szenario 15, macOS und Windows | Namen prüfen, bevor ein Stand gesichert **oder übernommen** wird; im Kollisionsfall nicht automatisch sichern. Beide Inhalte bleiben aus Git lesbar. |
| 11 | Eine Datei nur auf der Platte in anderer Schreibweise umbenennen: Git bemerkt es auf macOS und Windows nicht, unter Linux schon. | Szenario 15 | Umbenennen immer über `git mv -f <alt> <neu>`; das kommt auf allen Systemen richtig an. |
| 12 | `* text=auto eol=lf`: eine Textdatei mit CRLF liegt beim Verfasser weiter mit CRLF, beim anderen Rechner mit LF – die Hashes weichen ab. Modelldateien betrifft das nicht (die App schreibt LF, auch mit `core.autocrlf=true` bleiben sie LF). | Szenario 15, alle Systeme | Für Dateien des Nutzers nichts umwandeln: `files/** -text`. Damit bleibt die CRLF-Datei bytegleich (geprüft). |
| 13 | Unter Windows verbotene Zeichen (z. B. `:`): Linux und macOS nehmen den Namen an, Windows-Git lässt ihn stillschweigend weg (`Ignoring path`). | Szenario 15 | Namensprüfung beim Anlegen (Zeichen, Gerätenamen wie `CON`, Punkt oder Leerzeichen am Ende). |
| 14 | LFS-Objekte sind schreibgeschützt; unter Windows scheitert das Löschen ohne vorheriges Aufheben. `git lfs fsck` meldet fehlende Objekte als Fehler und taugt deshalb nicht als Prüfung für teilweise geladene Projekte. | Entwicklung, Szenario 5 | `chmod` vor dem Löschen; eigener Abgleich von Zeigern und Objekten. |
| 15 | Ein öffentliches Repository lässt sich ohne Token lesen. „Das Token kommt an“ beweist nur ein Push. | Szenario 16 | Gegenprobe ohne Token gehört in den Test. |
| 16 | Der Proxy der Entwicklungs-Sitzung erlaubt Pushes, aber kein Löschen von Zweigen (HTTP 403). | Entwicklung | Der GitHub-Teil läuft in Actions; ein Aufräum-Job löscht übrig gebliebene Testzweige. Betrifft nur diese Umgebung, nicht die App. |

## 9. Befunde zu `dugite`

- **Versionen:** dugite 3.3.4 liefert auf allen drei Systemen Git 2.56.1 und Git LFS 3.8.1.
- **Größe** (`node_modules/dugite`): Linux 158 MB, macOS (arm64) 157 MB, Windows 110 MB. Der größte Teil ist der
  mitgelieferte **Git Credential Manager** samt eigener Laufzeit und Oberfläche (grob 95 MB unter Linux, 114 MB unter
  macOS, 26 MB unter Windows – am Dateinamen geschätzt). Die App braucht ihn nicht, wenn sie das Token selbst
  übergibt; ihn beim Verpacken wegzulassen, würde die Installation unter Linux und macOS mehr als halbieren (nicht
  ausprobiert).
- **Aufbau je System:** Linux/macOS `git/bin/git`, Hilfsprogramme in `git/libexec/git-core` (dort liegt auch `git-lfs`);
  Windows `git/cmd/git.exe`, Hilfsprogramme in `git/ucrt64/libexec/git-core`, dazu eine kleine Unix-Umgebung in
  `git/usr` mit `sh.exe`. Hooks, Hilfsprogramm-Einzeiler und `GIT_ASKPASS`-Skripte laufen deshalb auch unter Windows.
- **Konfiguration:** Unter Windows bringt dugite eine Systemkonfiguration mit 18 Einträgen mit, darunter
  `core.autocrlf=true`, `credential.helper=manager`, `http.sslbackend=schannel` und die LFS-Filter. Unter Linux/macOS
  sind es 3 Einträge, einer davon bindet `/etc/gitconfig` des Rechners ein; LFS-Filter fehlen dort.
- **Umgebung:** `exec` und `spawn` legen immer `process.env` darunter. Für eine App, die Git versteckt, heißt das:
  jede `GIT_*`-Variable des Nutzers ausdrücklich entfernen.
- **Installation:** Das Paket lädt beim Installieren ein Archiv von GitHub (mit Prüfsumme). In einer Electron-App
  müssen die Programme außerhalb des `asar`-Archivs liegen; dugite rechnet damit (`app.asar.unpacked`).
- **Besonderheiten im Betrieb:** keine. Dieselben Befehlsfolgen liefen auf allen drei Systemen ohne
  Fallunterscheidung – bis auf `GIT_CONFIG_NOSYSTEM` (nur Linux/macOS) und das Aufheben des Schreibschutzes vor dem
  Löschen von LFS-Objekten.
- **Tempo:** Jeder Aufruf ist ein Prozess. Ein `file://`-Durchlauf (632 protokollierte Aufrufe, dazu die
  Lese-Abfragen der Prüfungen) dauert 27 s unter Linux, 92 s unter macOS und 196 s unter Windows (Runner). Für die
  App: Aufrufe bündeln (`cat-file --batch`, `update-index --index-info`), wo es geht.

## 10. Empfehlungen für die Architektur

1. **dugite verwenden.** Git 2.56 und LFS 3.8 reichen für alles hier. Auf den empfohlenen Wegen ging nichts nur mit
   einem Trick; die eine Stelle mit Nacharbeit ist der nicht gewählte Index-Weg in Szenario 10 (Abschnitt 6).
2. **Eigene Git-Umgebung der App:** `GIT_CONFIG_GLOBAL` auf eine Datei der App, `GIT_CONFIG_NOSYSTEM=1` unter
   Linux/macOS, `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`, `GIT_LFS_SKIP_SMUDGE=1`, fremde `GIT_*` entfernen.
3. **Zusammenführen über Plumbing** (5.8); `git merge` nur zum Vorspulen (`--ff-only`). Das Modell immer vollständig aus
   den drei Commits lesen und das ganze Ergebnis prüfen.
4. **`.gitattributes`:** `-merge` für alles, was die App verwaltet (`.platform/**`, `files/**`); LFS-Typen mit
   `filter=lfs diff=lfs -merge -text`; für Dateien des Nutzers **`-text`** statt `text=auto` (Abweichung von der
   Annahme der Architektur, Falle 12); Modelldateien `text eol=lf`.
5. **Große Dateien:** laden über `git checkout` mit wörtlichem Pfad (5.3), freigeben nach 5.5; die App führt je Datei
   den Wunschzustand („geladen halten“) und stellt ihn nach jedem Holen wieder her. Alte Fassungen über `git lfs smudge`
   in einen Zwischenspeicher der App, nie in die Arbeitskopie.
6. **Anmeldung** über `http.https://github.com/.extraheader` in der Umgebung des Kindprozesses; das Token liegt im
   Schlüsselbund des Betriebssystems, nie in einer Datei.
7. **Namensprüfung** (`portable.ts`) beim Anlegen/Umbenennen, vor jedem Sichern und vor dem Übernehmen eines fremden
   Stands; Namen auf NFC normalisieren; umbenennen nur über `git mv`.
8. **Notausgang und Zurücksetzen** als feste Funktionen (5.9); nie `--force`. Ein Test über das Protokoll aller
   Git-Aufrufe („kein erzwungener Push“) lohnt sich dauerhaft.
9. **Zähler in `project.json`** sind nur ein Hinweis; maßgeblich ist die Regel beim Zusammenführen (Maximum, bei
   Dopplung bekommt die größere `id` das nächste freie Kürzel). Kürzel sind damit Anzeigenamen, die sich einmal ändern
   können – Verweise müssen auf `id` zeigen, wie vorgesehen.
10. **Platz:** Wer „alles bereithalten“ anbietet, sollte die zweite Kopie unter `.git/lfs/objects` entfernen dürfen.

## 11. Was offen blieb

- **Große Dateien im Gigabyte-Bereich:** Gemessen wurde mit höchstens 5 MB (Vorgabe: wenig LFS-Menge). Zeiten,
  Fortschritt und Abbruch mitten im Laden sind für große Dateien nicht belegt.
- **Echte Geräte:** macOS und Windows liefen auf Actions-Runnern (macOS arm64, Windows x64), nicht auf einem Mac und
  einem PC im Wechsel. Intel-Macs und Windows auf ARM liefen nicht. Ordner unter OneDrive/iCloud und Virenscanner
  wurden nicht geprüft.
- **GitHub aus der Entwicklungs-Sitzung:** nur die Szenarien 1–3 (bestanden), weil der Proxy der Sitzung das Löschen
  der Testzweige verweigert. Die vollständigen GitHub-Ergebnisse stammen aus Actions.
- **Anmeldung:** geprüft mit dem `GITHUB_TOKEN` des Actions-Laufs. Woher die App ihr Token bekommt (Anmeldung des
  Nutzers, Erneuerung, Schlüsselbund), war nicht Teil des Versuchs.
- **Verpackung:** Electron-Paket, Signierung der mitgelieferten Programme unter macOS/Windows und das Weglassen des
  Credential Managers wurden nicht ausprobiert.
- **Abbruchsicherheit:** dass der Plumbing-Weg bei einem Absturz nichts Halbes hinterlässt, folgt aus seinem Aufbau,
  wurde aber nicht durch absichtliches Abbrechen geprüft. Ebenso ungeprüft: zwei Instanzen der App auf derselben
  Arbeitskopie.
- **Mehrere gemeinsame Vorfahren:** Bei zwei Rechnern und einem Zweig kann es nach der Überlegung im Protokoll nur
  eine Basis geben; die Sync-Schicht bricht sonst mit einer Meldung ab. Für mehr als zwei Rechner wäre das neu zu
  betrachten.
- **Zyklus-Konflikte:** Die Entscheidung für eine Seite kann einen weiteren Zyklus sichtbar machen; dann wird erneut
  gefragt. Das ist getestet, aber nicht als Bedienablauf durchdacht.
- **Textdateien unter `files/`:** Der Versuch behandelt sie wie Binärdateien (ganze Datei: eigene, andere, beide). Ob
  das für alle Textformate gewünscht ist, ist eine fachliche Entscheidung.
- **Weg B (Merge-Treiber)** wurde nur als Probe mit einer Datei geprüft, nicht mit Konflikten.
- **Nicht eigens gemessen**, sondern als bekanntes Verhalten von Git vorausgesetzt: dass Git ohne `-merge`
  Textdateien zeilenweise zusammenführt.

## 12. Herkunft der Daten

| Lauf | Commit | Ergebnis |
|---|---|---|
| Actions 50567701212 (Lauf 1) | f9806d1 | alle Szenarien auf allen drei Systemen bestanden; `merge3` auf macOS mit dem 95-%-Wert bei 203 ms (Ziel verfehlt) → Lesen verbessert |
| Actions 50568807188 (Lauf 2) | 59b39b4 | alles bestanden, `merge3` im Ziel |
| Actions 50569925448 (Lauf 3) | 667a4a4 | Abschlusslauf mit den Ergänzungen (Größe je Zustand, zweite Kopie, Probe Merge-Treiber); **Quelle von `results/ubuntu.json`, `macos.json`, `windows.json`** |
| Entwicklungs-Sitzung (Linux) | 667a4a4 | `results/linux-local.json`, nur `file://` |

Das Fortschrittsprotokoll mit den verworfenen Wegen steht in `NOTES.md`.
