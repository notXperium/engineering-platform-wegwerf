<!-- erzeugt von src/report.ts aus results/*.json – nicht von Hand ändern -->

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

### Beobachtungen je Umgebung

| Beobachtung | linux-local · file:// | ubuntu · file:// | ubuntu · GitHub | macos · file:// | macos · GitHub | windows · file:// | windows · GitHub |
|---|---|---|---|---|---|---|---|
| 02 fetchRefspec | +refs/heads/synctest/localmxv7z44c-linux-local/s01-projekt:refs/remotes/origin/synctest/localmxv7z44c-linux-local/s01-projekt | +refs/heads/synctest/50569925448-1-ubuntu/s01-projekt:refs/remotes/origin/synctest/50569925448-1-ubuntu/s01-projekt | +refs/heads/synctest/50569925448-1-ubuntu/s01-projekt:refs/remotes/origin/synctest/50569925448-1-ubuntu/s01-projekt | +refs/heads/synctest/50569925448-1-macos/s01-projekt:refs/remotes/origin/synctest/50569925448-1-macos/s01-projekt | +refs/heads/synctest/50569925448-1-macos/s01-projekt:refs/remotes/origin/synctest/50569925448-1-macos/s01-projekt | +refs/heads/synctest/50569925448-1-windows/s01-projekt:refs/remotes/origin/synctest/50569925448-1-windows/s01-projekt | +refs/heads/synctest/50569925448-1-windows/s01-projekt:refs/remotes/origin/synctest/50569925448-1-windows/s01-projekt |
| 02 variante_fetchexclude_einzeldateiMitInclude | bleibt Zeiger (exclude gewinnt) | bleibt Zeiger (exclude gewinnt) | – | bleibt Zeiger (exclude gewinnt) | – | bleibt Zeiger (exclude gewinnt) | – |
| 02 variante_fetchexclude_einzeldateiMitIncludeUndLeeremExclude | geladen | geladen | – | geladen | – | geladen | – |
| 02 variante_fetchexclude_objekte | 1 | 1 | – | 1 | – | 1 | – |
| 02 variante_fetchexclude_zeigerNachKlon | 5/5 | 5/5 | – | 5/5 | – | 5/5 | – |
| 05 falle_nurZeigertextSchreiben_nachGitAdd | sauber | sauber | sauber | sauber | sauber | sauber | sauber |
| 05 falle_nurZeigertextSchreiben_status |  M files/documentation/datenblatt.pdf |  M files/documentation/datenblatt.pdf |  M files/documentation/datenblatt.pdf |  M files/documentation/datenblatt.pdf |  M files/documentation/datenblatt.pdf |  M files/documentation/datenblatt.pdf |  M files/documentation/datenblatt.pdf |
| 07 nachVorspulen_geladeneDateiWirdZeiger | true | true | true | true | true | true | true |
| 08 mergeTreiber | {"rueckgabe":0,"ohneOffeneDateien":true,"beideFelderImErgebnis":true,"meldung":""} | {"rueckgabe":0,"ohneOffeneDateien":true,"beideFelderImErgebnis":true,"meldung":""} | – | {"rueckgabe":0,"ohneOffeneDateien":true,"beideFelderImErgebnis":true,"meldung":""} | – | {"rueckgabe":0,"ohneOffeneDateien":true,"beideFelderImErgebnis":true,"meldung":""} | – |
| 10 indexWeg_nachAbbruch_ausLokalemSpeicherWiederhergestellt | ["files/mechanical/gehaeuse.step"] | ["files/mechanical/gehaeuse.step"] | – | ["files/mechanical/gehaeuse.step"] | – | ["files/mechanical/gehaeuse.step"] | – |
| 15 crlfTextdatei_unter_textAuto_eolLf | {"bytegleichZwischenAundB":false,"bei_A_CRLF":true,"bei_B_LF":true} | {"bytegleichZwischenAundB":false,"bei_A_CRLF":true,"bei_B_LF":true} | {"bytegleichZwischenAundB":false,"bei_A_CRLF":true,"bei_B_LF":true} | {"bytegleichZwischenAundB":false,"bei_A_CRLF":true,"bei_B_LF":true} | {"bytegleichZwischenAundB":false,"bei_A_CRLF":true,"bei_B_LF":true} | {"bytegleichZwischenAundB":false,"bei_A_CRLF":true,"bei_B_LF":true} | {"bytegleichZwischenAundB":false,"bei_A_CRLF":true,"bei_B_LF":true} |
| 15 dateisystem | {"plattform":"linux","ignorecase":"","precomposeunicode":"true"} | {"plattform":"linux","ignorecase":"","precomposeunicode":"true"} | {"plattform":"linux","ignorecase":"","precomposeunicode":"true"} | {"plattform":"darwin","ignorecase":"true","precomposeunicode":"true"} | {"plattform":"darwin","ignorecase":"true","precomposeunicode":"true"} | {"plattform":"win32","ignorecase":"true","precomposeunicode":"true"} | {"plattform":"win32","ignorecase":"true","precomposeunicode":"true"} |
| 15 doppelpunktImNamen | {"rueckgabe":0,"stehtDanachImIndex":true,"meldung":""} | {"rueckgabe":0,"stehtDanachImIndex":true,"meldung":""} | {"rueckgabe":0,"stehtDanachImIndex":true,"meldung":""} | {"rueckgabe":0,"stehtDanachImIndex":true,"meldung":""} | {"rueckgabe":0,"stehtDanachImIndex":true,"meldung":""} | {"rueckgabe":0,"stehtDanachImIndex":false,"meldung":"Ignoring path files/documentation/a:b.txt"} | {"rueckgabe":0,"stehtDanachImIndex":false,"meldung":"Ignoring path files/documentation/a:b.txt"} |
| 15 namenskollision_nachKlon | {"rueckgabe":0,"gitWarntVorKollision":false,"dateienAufPlatte":["Notiz.txt","notiz.txt"],"gitStatus":"sauber","zerlegterUmlaut_nameAufPlatte":"NFD"} | {"rueckgabe":0,"gitWarntVorKollision":false,"dateienAufPlatte":["Notiz.txt","notiz.txt"],"gitStatus":"sauber","zerlegterUmlaut_nameAufPlatte":"NFD"} | {"rueckgabe":0,"gitWarntVorKollision":false,"dateienAufPlatte":["Notiz.txt","notiz.txt"],"gitStatus":"sauber","zerlegterUmlaut_nameAufPlatte":"NFD"} | {"rueckgabe":0,"gitWarntVorKollision":true,"dateienAufPlatte":["notiz.txt"],"gitStatus":[" M files/documentation/Notiz.txt","?? files/documentation/Zähler.txt"],"zerlegterUmlaut_nameAufPlatte":"NFD"} | {"rueckgabe":0,"gitWarntVorKollision":true,"dateienAufPlatte":["notiz.txt"],"gitStatus":[" M files/documentation/Notiz.txt","?? files/documentation/Zähler.txt"],"zerlegterUmlaut_nameAufPlatte":"NFD"} | {"rueckgabe":0,"gitWarntVorKollision":true,"dateienAufPlatte":["notiz.txt"],"gitStatus":[" M files/documentation/Notiz.txt"],"zerlegterUmlaut_nameAufPlatte":"NFD"} | {"rueckgabe":0,"gitWarntVorKollision":true,"dateienAufPlatte":["notiz.txt"],"gitStatus":[" M files/documentation/Notiz.txt"],"zerlegterUmlaut_nameAufPlatte":"NFD"} |
| 15 nurAufPlatteUmbenannt_gitBemerktEs | true | true | true | false | false | false | false |
| 15 ohneLongpaths | {"rueckgabe":0,"langeDateiDa":true,"meldung":""} | {"rueckgabe":0,"langeDateiDa":true,"meldung":""} | {"rueckgabe":0,"langeDateiDa":true,"meldung":""} | {"rueckgabe":0,"langeDateiDa":true,"meldung":""} | {"rueckgabe":0,"langeDateiDa":true,"meldung":""} | {"rueckgabe":128,"langeDateiDa":false,"meldung":"fatal: cannot create directory at 'files/mechanical/baugruppe-mit-einem-sehr-langen-namen-01/baugruppe-mit-einem-sehr-langen-namen-02/baugruppe-mit-einem-sehr-langen-namen-03/baugruppe-mit-einem-sehr-"} | {"rueckgabe":128,"langeDateiDa":false,"meldung":"fatal: cannot create directory at 'files/mechanical/baugruppe-mit-einem-sehr-langen-namen-01/baugruppe-mit-einem-sehr-langen-namen-02/baugruppe-mit-einem-sehr-langen-namen-03/baugruppe-mit-einem-sehr-"} |
| 15 sonderzeichen_lfsPullInclude | lädt nichts (Komma trennt Muster, Klammern sind Muster) – ohne Fehlermeldung | lädt nichts (Komma trennt Muster, Klammern sind Muster) – ohne Fehlermeldung | lädt nichts (Komma trennt Muster, Klammern sind Muster) – ohne Fehlermeldung | lädt nichts (Komma trennt Muster, Klammern sind Muster) – ohne Fehlermeldung | lädt nichts (Komma trennt Muster, Klammern sind Muster) – ohne Fehlermeldung | lädt nichts (Komma trennt Muster, Klammern sind Muster) – ohne Fehlermeldung | lädt nichts (Komma trennt Muster, Klammern sind Muster) – ohne Fehlermeldung |
| 15 umlautNFC_nameAufPlatte | NFC | NFC | NFC | NFC | NFC | NFC | NFC |
| 15 umlautNFD_aufPlatteAngelegt_imIndexAls | ["NFD"] | ["NFD"] | ["NFD"] | ["NFC"] | ["NFC"] | ["NFD"] | ["NFD"] |
| 15 umlautNFD_beiB_nameAufPlatte | ["NFD"] | ["NFD"] | ["NFD"] | ["NFC"] | ["NFC"] | ["NFD"] | ["NFD"] |
| 15 umlautNFD_namensprüfungMeldetNichtNFC | true | true | true | false | false | true | true |
| 16 ohneToken_lfsMeldung | – | – | fatal: could not read Username for 'https://github.com': terminal prompts disabled | – | fatal: could not read Username for 'https://github.com': terminal prompts disabled | – | fatal: could not read Username for 'https://github.com': terminal prompts disabled |
| 16 ohneToken_meldung | – | – | fatal: could not read Username for 'https://github.com': terminal prompts disabled | – | fatal: could not read Username for 'https://github.com': terminal prompts disabled | – | fatal: could not read Username for 'https://github.com': terminal prompts disabled |
| 16 wege | – | – | {"extraheader":{"push":"ok","lfsPush":"ok","ms":1867,"tokenInDateien":[]},"helper":{"push":"ok","lfsPush":"ok","ms":1946,"tokenInDateien":[]},"askpass":{"push":"ok","lfsPush":"ok","ms":1891,"tokenInDateien":[]}} | – | {"extraheader":{"push":"ok","lfsPush":"ok","ms":2381,"tokenInDateien":[]},"helper":{"push":"ok","lfsPush":"ok","ms":2907,"tokenInDateien":[]},"askpass":{"push":"ok","lfsPush":"ok","ms":2875,"tokenInDateien":[]}} | – | {"extraheader":{"push":"ok","lfsPush":"ok","ms":2782,"tokenInDateien":[]},"helper":{"push":"ok","lfsPush":"ok","ms":3209,"tokenInDateien":[]},"askpass":{"push":"ok","lfsPush":"ok","ms":3057,"tokenInDateien":[]}} |

