# Fortschrittsprotokoll – Versuch „Synchronisation mit Git + Git LFS über dugite“

Kurze Notizen in der Reihenfolge, in der sie entstanden sind. Der Bericht steht in `ERGEBNIS.md`.

## 19.12.2026

- `dugite` 3.3.4 installiert. Liefert Git 2.56.1 und Git LFS 3.8.1 mit, dazu den Git Credential Manager
  (allein rund 90 MB von 158 MB unter Linux).
- dugite legt `process.env` unter jeden Aufruf. Eine Variable wird man nur los, indem man sie mit dem Wert
  `undefined` übergibt. Unter Linux/macOS setzt dugite `GIT_CONFIG_SYSTEM` auf eine eigene Datei, die
  `/etc/gitconfig` einbindet → die Konfiguration des Rechners wirkt mit. Der Versuch setzt deshalb
  `GIT_CONFIG_NOSYSTEM=1` (nicht unter Windows, dort bringt dugite eine eigene Systemkonfiguration mit) und
  `GIT_CONFIG_GLOBAL=<Datei der App>`.
- Erste Handversuche mit dem mitgelieferten Git:
  - `GIT_LFS_SKIP_SMUDGE=1` beim Klonen: nur Zeiger, kein Objekt lokal. Die LFS-Hooks (pre-push usw.) legt der
    Filter von selbst an.
  - `git lfs pull --include=<pfad>` lädt eine Datei – scheitert aber **stumm** bei Namen mit Komma oder eckigen
    Klammern (Komma trennt Muster, Klammern sind Muster).
  - Zuverlässig: Zeigerdatei löschen, dann `GIT_LFS_SKIP_SMUDGE=0 GIT_LITERAL_PATHSPECS=1 git checkout -- <pfad>`.
  - Mit `GIT_LFS_SKIP_SMUDGE=1` schreibt `git checkout` immer den Zeiger, auch wenn das Objekt lokal liegt.
  - `-merge` in `.gitattributes`: `git merge --no-commit` und `git merge-tree --write-tree` lassen bei beidseitig
    geänderten Dateien die drei Stände stehen (`:1:`, `:2:`, `:3:`), die Arbeitskopie behält „unsere“ Fassung.
  - dugite-Git erreicht GitHub über den Proxy dieser Sitzung (`ls-remote` geht).
- `merge3`/`mergeModel` als reine Funktionen gebaut, 14 Beispieltests, 12 Eigenschaftstests (fast-check 5).
  - fast-check 5: `fc.assert` liefert ein Promise – ohne `await` laufen Fehlschläge am Test vorbei (so zuerst passiert).
  - Eigenschaftstest fand: `mergeModel(b, a, b) = a` gilt nicht, wenn `a` einen Zähler gesenkt hat (Zähler = Maximum,
    Absicht). Und: Meldungen der Integritätsprüfung sind erst ohne offene Konflikte symmetrisch (vorher steht
    vorläufig „unser“ Wert im Ergebnis).
  - Laufzeit 5.000 Objekte + 15.000 Verknüpfungen lokal: Median rund 85 ms, p95 rund 115 ms.
    Schreiben ging von 36 ms auf 8 ms, weil Objekte in Normalreihenfolge direkt mit `JSON.stringify` geschrieben
    werden. Zeilen der drei Stände gemeinsam zu lesen (Zwischenspeicher je Zeile) brachte nichts → wieder entfernt.

## 20.12.2026

- Szenarien 1–13 laufen lokal gegen ein `file://`-Remote.
- Falle (Szenario 5): Nur den Zeigertext in die Datei schreiben reicht nicht. `git status` meldet die Datei als
  geändert (` M`), weil Git zuerst die Dateigröße mit der im Index gemerkten vergleicht und den LFS-Filter gar nicht
  fragt. Abhilfe: Datei löschen + `git checkout -- <pfad>` (Git schreibt selbst und merkt sich die Größe) oder nach
  dem Schreiben `git add -- <pfad>`.
- Falle (Szenario 10, Index-Weg): `git merge --no-commit` schreibt beidseitig geänderte Dateien neu in die
  Arbeitskopie; mit abgeschaltetem LFS-Laden wird eine geladene große Datei dabei zum Zeiger – auch bei „eigene
  Fassung“ und nach `git merge --abort`. Kein Datenverlust (das Objekt liegt im lokalen LFS-Speicher), aber die App
  muss nacharbeiten. Der Plumbing-Weg (`merge-tree` + `commit-tree`) fasst die Arbeitskopie bis zum Schluss nicht an.
- Szenarien 14–16 geschrieben; lokal (Linux, `file://`) bestehen 1–15, Szenario 16 entfällt dort (keine Anmeldung).
- GitHub von dieser Linux-Sitzung aus, einmal kurz versucht (Szenarien 1–3, ohne Token, der Proxy meldet an):
  Klonen, Push samt LFS-Upload und Laden einer Einzeldatei gehen mit dem dugite-Git durch den Proxy.
  **Aber:** der Proxy lässt das Löschen von Zweigen nicht zu (HTTP 403, auch nicht über die REST-Schnittstelle).
  Ein Testzweig (`synctest/localmxv7191v-linux-local/s01-projekt`) blieb deshalb stehen; der Aufräum-Job des
  Workflows löscht alle `synctest/*`-Zweige. Folge: der GitHub-Teil läuft nur in Actions, nicht aus dieser Sitzung.
- Datenmenge bei GitHub klein halten: Szenario 5 gibt den Deckel (1 MB) frei statt der Baugruppe (5 MB), damit je
  Lauf weniger erneut geladen wird.
- **Actions-Lauf 1 (50567701212, Commit f9806d1):** Ubuntu, macOS und Windows bestehen alle Szenarien in beiden
  Betriebsarten (file:// 15 von 15, GitHub 16 von 16). Einziger roter Punkt: die Laufzeit von `merge3` lag auf dem
  macOS-Runner mit dem 95-%-Wert bei 203 ms (Median 149 ms; Ziel < 200 ms). Die Runner sind etwa 1,7-mal langsamer als
  die lokale Sitzung; die meiste Zeit ging ins Lesen der drei Stände.
- Abhilfe (echte Verbesserung, kein weicheres Kriterium): die drei Stände werden gemeinsam gelesen. Zeilen, die mit der
  Basis textgleich sind, werden nicht noch einmal gelesen; weil die Dateien nach id sortiert sind, genügt ein
  mitlaufender Zeiger und ein Zeichenkettenvergleich (kein Wörterbuch – das war der Fehler beim ersten Versuch mit
  einem Zwischenspeicher). Lokal: Median 85 → 58 ms. Ein Eigenschaftstest sichert ab, dass das gemeinsame Lesen
  dasselbe liefert wie einzelnes Lesen, auch bei unsortierten Zeilen.
- Der Aufräum-Job hat auch den aus der lokalen Sitzung übrig gebliebenen Testzweig gelöscht (0 Zweige `synctest/*`).
- Beobachtungen aus Lauf 1: alle drei Anmeldewege (extraheader, Hilfsprogramm, GIT_ASKPASS) gehen auf allen drei
  Systemen für Git und LFS. Ohne `core.longpaths` scheitert der Klon unter Windows. macOS speichert einen zerlegt
  angelegten Umlaut als NFC, Linux/Windows als NFD. Namenskollision: macOS/Windows nur eine Datei, `git status` meldet
  eine Änderung. Unter Windows nimmt `update-index` einen Namen mit Doppelpunkt nicht an („Ignoring path“).
- **Actions-Lauf 2 (50568807188, Commit 59b39b4):** alles grün auf Ubuntu, macOS, Windows – file:// 15 von 15
  (Szenario 16 entfällt dort), GitHub 16 von 16. `merge3`: Median 59–82 ms, 95-%-Wert 73–128 ms.
- Für den Abschlusslauf ergänzt: Größe im Zustand „eine Datei geladen“ (Szenario 3), die Variante „nur die zweite Kopie
  in .git/lfs/objects entfernen“ (Szenario 5) und eine Probe des dritten Wegs „eigener Merge-Treiber“ (Szenario 8, nur
  als Beobachtung).
- **Actions-Lauf 3 (50569925448, Commit 667a4a4), Abschlusslauf:** alles grün. Je Betriebssystem 321 Einzelprüfungen
  gegen file:// und 278 gegen GitHub, keine davon fehlgeschlagen; kein erzwungener Push; danach keine Testzweige
  mehr im Repository. `merge3`: Median 61–78 ms, 95-%-Wert 71–118 ms. Die Rohdaten dieses Laufs liegen in
  `results/ubuntu.json`, `results/macos.json`, `results/windows.json`.
- Die Probe „eigener Merge-Treiber“ läuft auf allen drei Systemen (eine Datei, ohne Konflikt). Gewählt bleibt der
  Plumbing-Weg, Begründung in `ERGEBNIS.md`, Abschnitt 6.
- Bericht geschrieben: `ERGEBNIS.md`; Tabellen kommen aus `src/report.ts` (`results/TABELLEN.md`).
- Insgesamt 3 Actions-Läufe (erlaubt waren etwa 15). Verschiedene LFS-Inhalte über alle Läufe: 16,05 MB feste
  Inhalte plus je Lauf und Betriebssystem 50 KB Zufallsdaten.

## Verworfene oder gescheiterte Wege (Sammlung)

| Weg | Was geschah | Stattdessen |
|---|---|---|
| `git lfs pull --include=<pfad>` als einziger Weg zum Einzelladen | lädt bei Komma/Klammern im Namen nichts, ohne Fehler | Zeiger löschen + `git checkout -- <pfad>` mit wörtlichem Pfad |
| `lfs.fetchexclude=*` als Dauereinstellung | blockiert auch gezieltes Laden | `GIT_LFS_SKIP_SMUDGE=1` |
| Freigeben durch Schreiben des Zeigertexts | `git status` meldet ` M` | löschen + `git checkout`, oder danach `git add` |
| `git merge --no-commit` als Hauptweg | macht geladene, beidseitig geänderte Dateien zu Zeigern, auch nach Abbruch | `merge-tree` + `commit-tree` |
| ganze JSONL-Datei als ein JSON-Feld lesen | nicht schneller | Zeile für Zeile |
| Wörterbuch je Zeile, um gleiche Zeilen nur einmal zu lesen | nicht schneller (Schlüssel zu lang) | mitlaufender Zeiger gegen die Basis |
| `fc.assert` ohne `await` (fast-check 5) | Fehlschläge liefen am Test vorbei | `await fc.assert(…)` |
| Testzweige aus der Sitzung löschen | Proxy antwortet 403 | Aufräum-Job im Workflow |
