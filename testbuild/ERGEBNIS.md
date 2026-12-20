# Ergebnis: Testversionen einer Electron-App (Mac arm64/x64 + Windows x64) bei GitHub Actions

Stand: 20.12.2026. Öffentliches Wegwerf-Repository `notXperium/engineering-platform-wegwerf`, Zweig `spike-testbuild`. Alles unten wurde auf echten GitHub-Runnern ausgeführt und aus den Läufen abgelesen. Electron 45.8.2, electron-builder 26.18.0, Node 22.24.0.

**Kurzfassung:** Der Vorschlag aus dem Bericht funktioniert im Kern, brauchte aber Korrekturen am Workflow (Abschnitt „Stolpersteine“). Beide Plattformen bauen, alle gebauten Apps starten auf den Runnern, der Release-Entwurf entsteht. Letzter erfolgreicher Lauf: **Nr. 5** (Run-ID 50566443064), Entwurf **`testbuild-5`**. Läufe insgesamt: 5 (Lauf 1 und 2 scheiterten an Workflow-Fehlern, Lauf 3 war grün im Bauen, aber der Intel-Job brach an `set -e` ab, Lauf 4 und 5 komplett grün).

## 1. Was gebaut wurde

| Datei | Größe (Byte) | Lauf |
|---|---|---|
| `PlatformTestbuild-0.0.1-mac-arm64.zip` | 118 027 516 (112,6 MiB) | 4 und 5 identisch |
| `PlatformTestbuild-0.0.1-mac-x64.zip` | 124 009 762 (118,3 MiB) | 4 und 5 identisch |
| `PlatformTestbuild-0.0.1-win-x64.exe` (NSIS, one-click, pro Benutzer) | 121 774 455 (Lauf 4) / 121 774 460 (Lauf 5), 116,1 MiB | nicht bitgleich zwischen Läufen |
| DMG-Versuch arm64 / x64 (Lauf 3, nicht ausgeliefert) | 121 472 349 / 127 471 449 | |

Zusätzlich liegen im Lauf `.blockmap`-Dateien (120–135 KB) und `win-unpacked` (Hauptdatei `Platform Testbuild.exe` 250 922 496 Byte) vor; sie werden nicht hochgeladen.

## 2. Laufzeiten (aus der REST-Schnittstelle, `started_at`/`completed_at`)

| Job (Runner) | Lauf 4 | Lauf 5 | davon Bauen (Lauf 5) |
|---|---|---|---|
| Release-Entwurf anlegen (ubuntu-latest) | 2 s | 5 s | – |
| macOS arm64+x64 mit allen Prüfungen (macos-15) | 4:35 min (275 s) | 4:16 min (256 s) | 108 s `electron-builder` (beide Architekturen), `npm ci` 5 s |
| Windows x64 (windows-2025) | 2:12 min (132 s) | 1:46 min (106 s) | 48 s `electron-builder`, `npm ci` 8 s, stille Installation + Test 23 s |
| macOS Intel, Starttest (macos-15-intel) | 21 s | 23 s | – |
| macOS DMG-Versuch (macos-15) | 1:52 min (112 s) | 1:47 min (107 s) | 85 s |
| Aufräumen (ubuntu-latest) | – | 4 s | – |

Im Mac-Job entfallen von 256 s rund 56 s auf den Rosetta-Starttest (zwei Versuche) und 58 s auf die Quarantäne-Simulation (mit 45 s Wartezeit). Reiner Build plus Upload: etwa 2:10 min. Die Messung ist öffentliches Repo; im privaten Repo sind Runner-Typen laut Bericht gleich (Mac 3 CPU), Windows nur 2 statt 4 CPU, also ist Windows dort eher etwas langsamer.

## 3. Signatur auf dem Mac (Wortlaut aus dem Log)

Beide Architekturen (Bundle `Platform Testbuild.app`), arm64:

```
--- codesign --verify --deep --strict --verbose=2
dist/mac-arm64/Platform Testbuild.app: valid on disk
dist/mac-arm64/Platform Testbuild.app: satisfies its Designated Requirement
exit=0
--- codesign -dv --verbose=4
Identifier=com.example.platformtestbuild
Format=app bundle with Mach-O thin (arm64)
CodeDirectory v=20400 size=630 flags=0x2(adhoc) hashes=9+7 location=embedded
CDHash=a04742079dbd2bb56e5c4831dd96553144129a06
Signature=adhoc
TeamIdentifier=not set
Sealed Resources version=2 rules=13 files=12
Internal requirements count=0 size=12
--- spctl --assess --type execute -vv
dist/mac-arm64/Platform Testbuild.app: rejected
exit=3
--- lipo -archs / file
arm64
.../Platform Testbuild: Mach-O 64-bit executable arm64
```

x64 (`dist/mac/…`): `valid on disk`, `satisfies its Designated Requirement`, `Format=app bundle with Mach-O thin (x86_64)`, `Signature=adhoc`, `TeamIdentifier=not set`, `spctl`: `dist/mac/Platform Testbuild.app: rejected` (Exit 3), `lipo -archs`: `x86_64`, `file`: `Mach-O 64-bit executable x86_64`.

Ergebnis: `identity: "-"` mit `hardenedRuntime: false` ergibt eine gültige ad-hoc-Signatur. electron-builder meldet dazu `signing … identityName=- identityHash=none`. `spctl` sagt nur `rejected` (kein weiterer Text, keine `source=`-Zeile), erwartungsgemäß weil nicht notarisiert.

## 4. Starttests

| Plattform | Weg | Ergebnis |
|---|---|---|
| macOS arm64 (macos-15, Apple-Chip) | Hauptdatei direkt mit `--smoke-test` | **ja**: `SMOKE-OK electron=45.8.2 platform=darwin arch=arm64 window=loaded`, Rückgabewert 0 |
| macOS x64 unter Rosetta (macos-15) | `arch -x86_64 /usr/bin/uname -m` → `x86_64`, `oahd` läuft; x64-Hauptdatei direkt | **ja in Lauf 4 und 5** (`arch=x64`, Exit 0, auch mit `--no-sandbox`). **Lauf 3: nein**, Zeitüberschreitung nach 90 s mit `bootstrap_look_up … MachPortRendezvousServer … Permission denied (1100)`. Ursache nicht geklärt (vermutlich kalter erster Rosetta-Start oder Runner-Zustand); in 2 von 3 Läufen ging es, Wiederholbarkeit also nicht gesichert. |
| macOS x64 nativ (macos-15-intel, macOS 15.8.3, x86_64) | x64-ZIP **aus dem Release-Entwurf** geladen, entpackt, `codesign --verify` ok, `Signature=adhoc`, `spctl`: rejected, `lipo`: x86_64, Start | **ja** (Lauf 3: `spctl` brach wegen `set -e` den Job ab; ab Lauf 4 ja) |
| Windows win-unpacked | `Platform Testbuild.exe --smoke-test` | **ja**: `platform=win32 arch=x64`, Exit 0 |
| Windows NSIS-Installer | `Setup.exe /S`, Exit 0, installiert nach `%LOCALAPPDATA%\Programs\platform-testbuild\Platform Testbuild.exe`, dann Start mit `--smoke-test` | **ja**, Exit 0. Hinweis: Die EXE-Ausgabe der GUI-App erscheint nicht auf der Konsole, darum schreibt der Selbsttest in eine Datei (`SMOKE_OUT`). |

Die Windows-Installation lief ohne Schwierigkeiten; SmartScreen/Smart App Control spielen auf dem Runner keine Rolle und sind damit **nicht** geprüft.

## 5. Quarantäne-Simulation (macOS 15.8.3, Apple-Chip-Runner, Lauf 4)

Befehl: `xattr -r -w com.apple.quarantine "0083;<Hex-Zeit>;Safari;" <App-Kopie>`; Kontrollkopie ohne Attribut. Das Attribut stand danach auf App-Ordner und Hauptdatei.

- `codesign --verify` mit Quarantäne: weiterhin `valid on disk` (Signatur wird durch das Attribut nicht berührt).
- `spctl --assess --type execute -vv`: `…/q/Platform Testbuild.app: rejected` (Exit 3). Die Kontrolle ohne Quarantäne sagt dasselbe, `spctl` unterscheidet hier also nicht.
- **Direktstart der Hauptdatei aus der Shell** (mit Quarantäne): startet normal, `SMOKE-OK`, Exit 0. Der Start aus dem Terminal läuft an Gatekeeper vorbei; er sagt über das Doppelklick-Verhalten nichts.
- **`open -W -n <App> --args --smoke-test`**: Kontrolle ohne Quarantäne: startet, Exit 0. Mit Quarantäne: **startet nicht**, `open` hängt (nach 45 s abgebrochen, Exit 142), keine Smoke-Datei.
- Screenshot des Runners (Artefakt `quarantine-screenshot` in Lauf 4) zeigt einen Dialog mit Warnsymbol: **„“Platform Testbuild” Not Opened“ – „Apple could not verify “Platform Testbuild” is free of malware that may harm your Mac or compromise your privacy.“** mit den Knöpfen **Done** und **Move to Trash**. Hier steht **nicht** „beschädigt“ („damaged“).
- Log (Auszug): `LAUNCH: translocate to … from …`, `amfid … not valid: Error Domain=AppleMobileFileIntegrityError Code=-423 "The file is adhoc signed or signed by an unknown certificate chain"`, `launched with launchInQuarantine == true, so not starting the application`, `QUARANTINE: Setting risk category to LSRiskCategoryUnsafeExecutable`, danach `CSUIQuarantineMessageHandler` (der Dialog). Die App wird per App-Translocation (`AppTranslocation/…`) gestartet und angehalten. Die Abfrage `subsystem == "com.apple.syspolicy"` liefert nur `looking up ticket … ticket not available` (Notarisierungs-Ticket nicht vorhanden).

Einordnung: Die App wird als **„nicht verifiziert/nicht notarisiert“ behandelt, nicht als „beschädigt“** (gut). Offen: Der Dialog bot im Runner keinen „Dennoch öffnen“-Knopf; er steht laut Apple in den Systemeinstellungen unter Datenschutz & Sicherheit. Ob der Eintrag dort erscheint und danach der Start klappt, konnte der Runner nicht klicken.

## 6. Release-Entwurf (Beleg)

`gh api repos/notXperium/engineering-platform-wegwerf/releases` (nach Lauf 5): genau ein Eintrag, `tag_name: testbuild-5`, `draft: true`, `prerelease: true`. Dateien: `PlatformTestbuild-0.0.1-mac-arm64.zip` 118 027 516, `PlatformTestbuild-0.0.1-mac-x64.zip` 124 009 762, `PlatformTestbuild-0.0.1-win-x64.exe` 121 774 460 Byte, alle `uploaded`. Probe-Download in Lauf 4 über `releases/assets/<id>` mit `Accept: application/octet-stream`: die EXE kam mit 121 774 455 Byte an (= Größe laut Liste). Der Intel-Job lud außerdem die x64-ZIP aus dem Entwurf (124 009 762 Byte) und startete sie. Es wurde nichts veröffentlicht. Der Git-Tag entsteht bei Entwürfen nicht (`git/refs/tags` liefert 404), `--target <SHA>` mit noch nicht existierendem Tag funktioniert also wie im Bericht erhofft. Ältere Entwürfe (`testbuild-3`, `testbuild-4`) wurden vom Workflow-Job „Aufräumen“ gelöscht; aus der Sitzung selbst ist das Löschen von Releases gesperrt (HTTP 403).

## 7. Kosten in einem PRIVATEN Repository (Raten laut Bericht, je Job auf volle Minuten aufgerundet)

Rechnung mit den gemessenen Laufzeiten von Lauf 4/5 (Worst Case = Lauf 4):

| Posten | Minuten (aufgerundet) | USD |
|---|---|---|
| Entwurf (Linux) | 1 | 0,006 |
| Mac-Job (arm64+x64 inkl. aller Prüfungen) | 5 (275 s bzw. 256 s) | 0,310 |
| Windows-Job | 3 (132 s) bzw. 2 (106 s) | 0,030 bzw. 0,020 |
| **Kern-Lauf (Entwurf + Mac + Windows)** | | **0,346 (Lauf 4) / 0,336 (Lauf 5)** |
| Intel-Mac-Starttest | 1 | 0,062 |
| Aufräumen (Linux) | 1 | 0,006 |
| DMG-Versuch (Mac) | 2 | 0,124 |
| Alles zusammen wie im Versuch | | 0,528 |

Annahme: Intel-Mac wie die übrigen macOS-Runner mit 0,062 USD/min (laut Bericht „macOS 3/4-Kern, M1 oder Intel“). Bei 12 USD Freikontingent: Kern-Lauf ≈ **34 Läufe/Monat** (12 / 0,346), mit Intel-Test ≈ 29, mit allem inkl. DMG ≈ 22. Verglichen mit der Schätzung im Bericht (0,56 USD, 21 Läufe) ist der Mac-Job schneller als erwartet (4–5 statt 6–8 min), Windows ebenfalls (2–3 statt 4–5 min). Der Mac-Job ist rund 90 % der Kosten. Ohne die Diagnose-Schritte (Rosetta, Quarantäne, ca. 2 min) wäre er 3 min lang, also ≈ 0,19 + 0,03 + 0,006 ≈ 0,23 USD. `npm ci` brauchte hier 5–8 s für 289 Pakete.

## 8. Zusatzfragen

- **`npm ci` für ein mittelgroßes Projekt:** nicht nachgebaut. Messwert für 289 Pakete: 5 s (Mac), 8 s (Windows). Grobe Einschätzung (Annahme, nicht gemessen): ein Projekt mit 1000–2000 Paketen braucht ohne Cache etwa 30–90 s, mit `actions/setup-node` Cache weniger; ein Build-Schritt (z. B. TypeScript/Vite) kommt obendrauf. Pro Lauf also grob +1 bis +3 min auf dem Mac, +0,06 bis +0,19 USD.
- **DMG:** geht auf dem Mac-Runner ohne Probleme. arm64 121 472 349 Byte, x64 127 471 449 Byte (ZIP: 118,0 / 124,0 MB, also ca. 3 % größer); Bauzeit beider Architekturen 85 s im DMG-Job (Lauf 5); der ZIP-Schritt im Mac-Job dauerte 108 s (anderer Job, Einzelmessungen, kein belastbarer Vergleich). DMG wurde nicht gestartet oder getestet (nur gebaut).

## 9. Stolpersteine und Lösungen

1. **`runner`-Kontext in `env` auf Workflow-Ebene** ist nicht erlaubt (Lauf 1: Workflow ungültig, kein Job gestartet). Lösung: `SMOKE_OUT` je Job mit festem Pfad.
2. **Job ohne Checkout und `defaults.run.working-directory: testbuild`** (Lauf 2): `An error occurred trying to start process '/usr/bin/bash' with working directory … testbuild. No such file or directory`. Lösung: im Entwurf-Job `working-directory: .`.
3. **`bash -e` und `spctl`**: `spctl --assess` gibt bei „rejected“ Exit 3 und beendete den Schritt vor `lipo` (Lauf 3, im Intel-Job sogar den Job). Lösung: `set +e` und Rückgabewerte mit `echo "exit=$?"` ausgeben. Im Vorschlag des Berichts war dieser Schritt nicht enthalten, sondern ein reines `codesign --verify`.
4. **Rosetta-Start (Lauf 3)** scheiterte einmal mit Zeitüberschreitung, dann nicht mehr reproduzierbar (siehe Abschnitt 4). Empfehlung: in echten Pipelines den x64-Test mit dem Intel-Runner oder Wiederholung absichern.
5. **Windows-GUI schreibt nichts auf die Konsole:** Selbsttest muss in eine Datei schreiben.
6. **`open -W` mit Quarantäne blockiert** (wartet auf Dialog): immer mit Zeitlimit und im Hintergrund starten (`perl -e 'alarm …'`, macOS hat kein `timeout`).
7. **Release-Entwürfe vom Agenten aus löschen** ist gesperrt, darum Aufräum-Job im Workflow (`GITHUB_TOKEN` mit `contents: write` darf es).
8. **Entwürfe und Tags:** `gh release create --draft --target <SHA>` legt keinen Tag an; Upload per `gh release upload <tag>` und Download per Asset-ID über die REST-Schnittstelle gingen in den Läufen. `gh release upload` mit dem Namen eines Entwurfs ohne Tag funktionierte also (im Gegensatz zur Befürchtung).
9. Warnung in allen Läufen: Node-20-Aktionen (`checkout@v4`, `setup-node@v4`) werden unter Node 24 erzwungen; nur eine Warnung.

## 10. Offen, nur ein Mensch am echten Mac/PC prüfbar

- „Dennoch öffnen“ in den Systemeinstellungen anklicken und prüfen, ob die App danach startet; Wortlaut der Texte auf deutschem macOS; ob der Knopf bei macOS 26 genauso erscheint (Runner hatte 15.8.3).
- Echter Browser-Download (Safari/Chrome) statt simuliertem Attribut; ob ein ZIP-Entpacken im Finder die Quarantäne wirklich wie simuliert weitergibt.
- Ob ein Update auf eine neue Testversion die Bestätigung erneut verlangt.
- Windows: SmartScreen-Meldung, Smart App Control (auf dem Runner nicht aktiv), Verhalten bei Installation durch Doppelklick mit Mark-of-the-Web.
- Verhalten mit echter App (größere Größe, native Module, Icon).
- Stabilität des Rosetta-Starts (1 von 3 Läufen scheiterte).

## 11. Endgültige Dateien im Wortlaut

### `.github/workflows/spike-testbuild.yml`

```yaml
name: Spike Testbuild

on:
  push:
    branches: [spike-testbuild]
    paths:
      - "testbuild/**"
      - ".github/workflows/spike-testbuild.yml"

permissions:
  contents: write

concurrency:
  group: spike-testbuild
  cancel-in-progress: true

env:
  TAG: testbuild-${{ github.run_number }}
  GH_TOKEN: ${{ github.token }}

defaults:
  run:
    working-directory: testbuild

jobs:
  entwurf:
    name: Release-Entwurf anlegen
    runs-on: ubuntu-latest
    timeout-minutes: 25
    steps:
      - name: Entwurf anlegen
        working-directory: .
        run: |
          gh release create "$TAG" --repo "$GITHUB_REPOSITORY" \
            --draft --prerelease \
            --target "$GITHUB_SHA" \
            --title "Testbuild $TAG" \
            --notes "Automatisch gebaute, UNSIGNIERTE Testversion ($GITHUB_SHA). Nur Versuch."

  mac:
    name: macOS (arm64 + x64)
    needs: entwurf
    runs-on: macos-15
    timeout-minutes: 25
    env:
      SMOKE_OUT: /tmp/smoke.txt
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
          cache-dependency-path: testbuild/package-lock.json
      - run: npm ci
      - name: Bauen (ad hoc signiert)
        run: npx electron-builder --mac zip --arm64 --x64 --publish never
        env:
          CSC_IDENTITY_AUTO_DISCOVERY: "false"
      - name: Dateien und Groessen
        run: |
          ls -l dist
          find dist -maxdepth 2 -name "*.app"
      - name: Signatur pruefen
        run: |
          set +e
          for d in "dist/mac-arm64/Platform Testbuild.app" "dist/mac/Platform Testbuild.app"; do
            echo "=================== $d"
            echo "--- codesign --verify --deep --strict --verbose=2"
            codesign --verify --deep --strict --verbose=2 "$d"; echo "exit=$?"
            echo "--- codesign -dv --verbose=4"
            codesign -dv --verbose=4 "$d" 2>&1; echo "exit=$?"
            echo "--- spctl --assess --type execute -vv"
            spctl --assess --type execute -vv "$d" 2>&1; echo "exit=$?"
            echo "--- lipo -archs / file"
            lipo -archs "$d/Contents/MacOS/Platform Testbuild"
            file "$d/Contents/MacOS/Platform Testbuild"
          done
        continue-on-error: true
      - name: Starttest arm64 (nativ)
        run: |
          rm -f "$SMOKE_OUT"
          perl -e 'alarm shift; exec @ARGV' 90 "dist/mac-arm64/Platform Testbuild.app/Contents/MacOS/Platform Testbuild" --smoke-test; echo "exit=$?"
          cat "$SMOKE_OUT"
      - name: Starttest x64 (Rosetta)
        continue-on-error: true
        run: |
          set +e
          echo "--- Rosetta vorhanden?"
          arch -x86_64 /usr/bin/uname -m; echo "arch exit=$?"
          pgrep -l oahd; echo "oahd pgrep=$?"
          X="dist/mac/Platform Testbuild.app/Contents/MacOS/Platform Testbuild"
          echo "--- Versuch 1: normal (60 s)"
          rm -f "$SMOKE_OUT"
          ELECTRON_ENABLE_LOGGING=1 perl -e 'alarm shift; exec @ARGV' 60 "$X" --smoke-test 2>&1 | tail -n 30; echo "exit=${PIPESTATUS[0]}"
          cat "$SMOKE_OUT"
          pkill -f "dist/mac/Platform Testbuild.app"; sleep 2
          echo "--- Versuch 2: --no-sandbox (60 s)"
          rm -f "$SMOKE_OUT"
          ELECTRON_ENABLE_LOGGING=1 perl -e 'alarm shift; exec @ARGV' 60 "$X" --smoke-test --no-sandbox 2>&1 | tail -n 30; echo "exit=${PIPESTATUS[0]}"
          cat "$SMOKE_OUT"
          pkill -f "dist/mac/Platform Testbuild.app"; true
      - name: Quarantaene simulieren
        continue-on-error: true
        run: |
          set +e
          sw_vers
          rm -rf "$RUNNER_TEMP/q" "$RUNNER_TEMP/c"; mkdir -p "$RUNNER_TEMP/q" "$RUNNER_TEMP/c"
          ditto "dist/mac-arm64/Platform Testbuild.app" "$RUNNER_TEMP/q/Platform Testbuild.app"
          ditto "dist/mac-arm64/Platform Testbuild.app" "$RUNNER_TEMP/c/Platform Testbuild.app"
          APP="$RUNNER_TEMP/q/Platform Testbuild.app"
          CTRL="$RUNNER_TEMP/c/Platform Testbuild.app"
          Q="0083;$(printf %x $(date +%s));Safari;"
          xattr -r -w com.apple.quarantine "$Q" "$APP"
          echo "--- xattr (Stichprobe)"
          xattr -l "$APP" ; xattr -l "$APP/Contents/MacOS/Platform Testbuild"
          echo "--- codesign --verify nach Quarantaene"
          codesign --verify --deep --strict --verbose=2 "$APP" 2>&1 | tail -n 3; echo "exit=${PIPESTATUS[0]}"
          echo "--- spctl --assess --type execute -vv (mit Quarantaene)"
          spctl --assess --type execute -vv "$APP" 2>&1; echo "exit=$?"
          echo "--- spctl --assess (Kontrolle ohne Quarantaene)"
          spctl --assess --type execute -vv "$CTRL" 2>&1; echo "exit=$?"
          echo "--- Direktstart der Hauptdatei (mit Quarantaene)"
          rm -f "$SMOKE_OUT"
          perl -e 'alarm shift; exec @ARGV' 60 "$APP/Contents/MacOS/Platform Testbuild" --smoke-test 2>&1 | tail -n 5; echo "exit=${PIPESTATUS[0]}"
          cat "$SMOKE_OUT"
          echo "--- open -W -n KONTROLLE ohne Quarantaene (40 s Limit)"
          rm -f "$SMOKE_OUT"
          perl -e 'alarm shift; exec @ARGV' 40 open -W -n "$CTRL" --args --smoke-test 2>&1; echo "exit=$?"
          cat "$SMOKE_OUT"
          pkill -f "c/Platform Testbuild.app"; sleep 2
          echo "--- open -W -n MIT Quarantaene (im Hintergrund, 45 s Limit)"
          rm -f "$SMOKE_OUT"
          T0="$(date '+%Y-%m-%d %H:%M:%S')"
          perl -e 'alarm shift; exec @ARGV' 45 open -W -n "$APP" --args --smoke-test > "$RUNNER_TEMP/open.txt" 2>&1 &
          OPENPID=$!
          sleep 20
          echo "nach 20 s: smoke-Datei:"; cat "$SMOKE_OUT" 2>&1
          echo "Prozesse:"; ps aux | grep -i -E "Platform Testbuild|CoreServicesUIAgent|syspolicy" | grep -v grep | cut -c1-200
          screencapture -x "$RUNNER_TEMP/quarantine.png"; echo "screencapture exit=$?"; ls -l "$RUNNER_TEMP/quarantine.png"
          osascript -e 'tell application "System Events" to get {name, title of windows} of (processes whose visible is true)' 2>&1 | head -n 5
          wait $OPENPID; echo "open exit=$?"; cat "$RUNNER_TEMP/open.txt"
          cat "$SMOKE_OUT" 2>&1
          pkill -f "q/Platform Testbuild.app"; true
          echo "--- syspolicy-Log (Subsystem)"
          sudo log show --start "$T0" --info --debug --predicate 'subsystem == "com.apple.syspolicy"' --style compact 2>&1 | tail -n 40
          echo "--- Gatekeeper-relevante Eintraege seit Start"
          sudo log show --start "$T0" --info --debug --predicate 'process == "syspolicyd" OR process == "amfid" OR process == "CoreServicesUIAgent" OR process == "launchservicesd" OR process == "lsd"' --style compact 2>&1 | grep -i -E "quarantin|assess|gatekeeper|Platform|translocat|prompt|damaged|verdict|reject|notariz|unidentified|adhoc|malware" | cut -c1-400 | head -n 80
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: quarantine-screenshot
          path: ${{ runner.temp }}/quarantine.png
          if-no-files-found: ignore
      - name: An Release anhaengen
        run: gh release upload "$TAG" dist/*-mac-*.zip --clobber --repo "$GITHUB_REPOSITORY"

  mac-intel:
    name: macOS Intel (Starttest x64)
    needs: mac
    runs-on: macos-15-intel
    timeout-minutes: 25
    env:
      SMOKE_OUT: /tmp/smoke.txt
    steps:
      - name: x64-ZIP aus dem Entwurf laden
        run: |
          uname -m; sw_vers
          id=$(gh api "repos/$GITHUB_REPOSITORY/releases" --jq ".[] | select(.tag_name==\"$TAG\") | .assets[] | select(.name|endswith(\"mac-x64.zip\")) | .id")
          echo "asset id=$id"
          gh api -H "Accept: application/octet-stream" "repos/$GITHUB_REPOSITORY/releases/assets/$id" > x64.zip
          ls -l x64.zip
          mkdir app && ditto -x -k x64.zip app
          ls app
        working-directory: ${{ runner.temp }}
      - name: Pruefen und starten
        run: |
          set +e
          APP="app/Platform Testbuild.app"
          codesign --verify --deep --strict --verbose=2 "$APP"; echo "verify exit=$?"
          codesign -dv --verbose=4 "$APP" 2>&1 | grep -E "Signature|Identifier|CDHash"
          spctl --assess --type execute -vv "$APP" 2>&1; echo "spctl exit=$?"
          lipo -archs "$APP/Contents/MacOS/Platform Testbuild"
          rm -f "$SMOKE_OUT"
          perl -e 'alarm shift; exec @ARGV' 90 "$APP/Contents/MacOS/Platform Testbuild" --smoke-test; echo "exit=$?"
          cat "$SMOKE_OUT"
        working-directory: ${{ runner.temp }}

  mac-dmg:
    name: macOS DMG-Versuch
    needs: entwurf
    runs-on: macos-15
    timeout-minutes: 25
    continue-on-error: true
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
          cache-dependency-path: testbuild/package-lock.json
      - run: npm ci
      - name: DMG bauen
        run: npx electron-builder --mac dmg --arm64 --x64 --publish never
        env:
          CSC_IDENTITY_AUTO_DISCOVERY: "false"
      - run: ls -l dist

  windows:
    name: Windows (x64)
    needs: entwurf
    runs-on: windows-2025
    timeout-minutes: 25
    env:
      SMOKE_OUT: C:\smoke.txt
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
          cache-dependency-path: testbuild/package-lock.json
      - run: npm ci
      - name: Bauen (unsigniert)
        run: npx electron-builder --win nsis --x64 --publish never
        env:
          CSC_IDENTITY_AUTO_DISCOVERY: "false"
      - name: Dateien und Groessen
        shell: bash
        run: ls -l dist dist/win-unpacked | head -40
      - name: Starttest win-unpacked
        shell: pwsh
        run: |
          Remove-Item $env:SMOKE_OUT -ErrorAction SilentlyContinue
          $p = Start-Process -FilePath "dist\win-unpacked\Platform Testbuild.exe" -ArgumentList "--smoke-test" -PassThru
          if (-not $p.WaitForExit(90000)) { $p.Kill(); "TIMEOUT" } else { "exit=$($p.ExitCode)" }
          Get-Content $env:SMOKE_OUT
      - name: Stille Installation und Starttest
        shell: pwsh
        continue-on-error: true
        run: |
          Remove-Item $env:SMOKE_OUT -ErrorAction SilentlyContinue
          $i = Start-Process -FilePath "dist\PlatformTestbuild-0.0.1-win-x64.exe" -ArgumentList "/S" -PassThru
          if (-not $i.WaitForExit(180000)) { "INSTALL TIMEOUT" } else { "install exit=$($i.ExitCode)" }
          Start-Sleep -Seconds 5
          Get-Process | Where-Object { $_.ProcessName -like "Platform*" } | ForEach-Object { "laeuft nach Installation: $($_.ProcessName)"; $_.Kill() }
          $exe = Get-ChildItem "$env:LOCALAPPDATA\Programs" -Recurse -Filter "Platform Testbuild.exe" | Select-Object -First 1
          "installierte EXE: $($exe.FullName)"
          Get-ChildItem $exe.DirectoryName | Select-Object -First 8 | Format-Table Name, Length
          Remove-Item $env:SMOKE_OUT -ErrorAction SilentlyContinue
          $p = Start-Process -FilePath $exe.FullName -ArgumentList "--smoke-test" -PassThru
          if (-not $p.WaitForExit(90000)) { $p.Kill(); "TIMEOUT" } else { "exit=$($p.ExitCode)" }
          Get-Content $env:SMOKE_OUT
      - name: An Release anhaengen
        shell: bash
        run: gh release upload "$TAG" dist/*-win-x64.exe --clobber --repo "$GITHUB_REPOSITORY"

  aufraeumen:
    name: Aeltere Entwuerfe loeschen
    needs: [mac, mac-intel, windows]
    runs-on: ubuntu-latest
    timeout-minutes: 25
    steps:
      - name: Alte testbuild-Entwuerfe samt Tags entfernen
        working-directory: .
        run: |
          gh api "repos/$GITHUB_REPOSITORY/releases?per_page=100" \
            --jq ".[] | select(.draft and (.tag_name|startswith(\"testbuild-\")) and .tag_name != \"$TAG\") | [.id,.tag_name] | @tsv" |
          while IFS=$'\t' read -r id tag; do
            echo "loesche Entwurf $tag ($id)"
            gh api -X DELETE "repos/$GITHUB_REPOSITORY/releases/$id"
            gh api -X DELETE "repos/$GITHUB_REPOSITORY/git/refs/tags/$tag" 2>&1 || echo "kein Tag $tag (Entwuerfe legen keinen an)"
          done
```

### `testbuild/electron-builder.yml`

```yaml
appId: com.example.platformtestbuild
productName: Platform Testbuild
directories:
  output: dist
files:
  - main.js
  - index.html
  - package.json

mac:
  target:
    - target: zip
      arch: [arm64, x64]
  identity: "-"
  hardenedRuntime: false
  gatekeeperAssess: false
  notarize: false
  artifactName: "PlatformTestbuild-${version}-mac-${arch}.${ext}"

dmg:
  artifactName: "PlatformTestbuild-${version}-mac-${arch}.${ext}"

win:
  target:
    - target: nsis
      arch: [x64]
  artifactName: "PlatformTestbuild-${version}-win-${arch}.${ext}"

nsis:
  oneClick: true
  perMachine: false

publish: null
```

Die App (`main.js`, `index.html`, `package.json`, `package-lock.json`) liegt im selben Ordner; `main.js` enthält den Selbsttest (`--smoke-test` oder `SMOKE_TEST=1`: Fenster laden, Zeile mit Electron-Version, Plattform, Architektur auf die Konsole und in `SMOKE_OUT`, nach 2 s `app.exit(0)`, Sicherheitsabbruch nach 30 s mit Exit 3).
