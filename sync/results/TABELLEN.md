<!-- erzeugt von src/report.ts aus results/*.json – nicht von Hand ändern -->

### Szenario × Umgebung

| Szenario | linux-local · file:// | ubuntu · file:// | ubuntu · GitHub | macos · file:// | macos · GitHub | windows · file:// | windows · GitHub |
|---|---|---|---|---|---|---|---|
| 01 Anlegen mit LFS-Regeln, Push | ✔ 730 ms | ✔ 720 ms | ✔ 4.7 s | ✔ 1.8 s | ✔ 7.1 s | ✔ 4.2 s | ✔ 8.2 s |
| 02 Laden ohne große Dateien | ✔ 388 ms | ✔ 299 ms | ✔ 619 ms | ✔ 1.1 s | ✔ 686 ms | ✔ 2.4 s | ✔ 1.1 s |
| 03 Eine Datei bei Bedarf laden | ✔ 385 ms | ✔ 283 ms | ✔ 790 ms | ✔ 1.3 s | ✔ 1.2 s | ✔ 2.5 s | ✔ 1.5 s |
| 04 Alles bereithalten | ✔ 258 ms | ✔ 164 ms | ✔ 864 ms | ✔ 413 ms | ✔ 1.2 s | ✔ 870 ms | ✔ 1.8 s |
| 05 Freigeben | ✔ 1.2 s | ✔ 942 ms | ✔ 3.3 s | ✔ 2.3 s | ✔ 4.6 s | ✔ 4.9 s | ✔ 6.9 s |
| 06 Alte Fassung ansehen | ✔ 308 ms | ✔ 224 ms | ✔ 655 ms | ✔ 489 ms | ✔ 1.1 s | ✔ 1.3 s | ✔ 1.7 s |
| 07 Abwechselnd arbeiten | ✔ 2.5 s | ✔ 1.8 s | ✔ 13.7 s | ✔ 6.3 s | ✔ 20.8 s | ✔ 15.4 s | ✔ 26.0 s |
| 08 Beidseitig ohne Überschneidung | ✔ 2.7 s | ✔ 2.7 s | ✔ 14.6 s | ✔ 5.1 s | ✔ 20.3 s | ✔ 15.2 s | ✔ 26.7 s |
| 09 Echter Modellkonflikt | ✔ 2.4 s | ✔ 2.1 s | ✔ 6.1 s | ✔ 4.6 s | ✔ 9.6 s | ✔ 12.6 s | ✔ 11.8 s |
| 10 Konflikt an großer Datei | ✔ 7.8 s | ✔ 6.3 s | ✔ 19.3 s | ✔ 23.8 s | ✔ 29.8 s | ✔ 46.7 s | ✔ 37.6 s |
| 11 Notausgang (ganzes Projekt) | ✔ 2.1 s | ✔ 1.6 s | ✔ 12.4 s | ✔ 8.8 s | ✔ 19.6 s | ✔ 12.5 s | ✔ 23.7 s |
| 12 Zurücksetzen ohne Löschen | ✔ 2.0 s | ✔ 1.4 s | ✔ 10.1 s | ✔ 5.7 s | ✔ 15.7 s | ✔ 11.8 s | ✔ 20.2 s |
| 13 Offline | ✔ 2.2 s | ✔ 1.6 s | ✔ 12.9 s | ✔ 4.7 s | ✔ 18.1 s | ✔ 12.6 s | ✔ 23.8 s |
| 14 LFS-Umzug | ✔ 2.5 s | ✔ 2.0 s | ✔ 6.5 s | ✔ 7.7 s | ✔ 12.2 s | ✔ 16.0 s | ✔ 21.1 s |
| 15 Plattformfallen | ✔ 2.4 s | ✔ 1.9 s | ✔ 15.1 s | ✔ 6.4 s | ✔ 21.8 s | ✔ 14.3 s | ✔ 27.3 s |
| 16 Anmeldung (Token an Git und LFS) | entfällt | entfällt | ✔ 15.2 s | entfällt | ✔ 21.8 s | entfällt | ✔ 26.2 s |
| **bestanden / nicht bestanden / entfällt** | 15 / 0 / 1 | 15 / 0 / 1 | 16 / 0 / 0 | 15 / 0 / 1 | 16 / 0 / 0 | 15 / 0 / 1 | 16 / 0 / 0 |
| Einzelprüfungen (bestanden / gesamt) | 318 / 318 | 318 / 318 | 275 / 275 | 318 / 318 | 275 / 275 | 318 / 318 | 275 / 275 |
| Git-Aufrufe · Dauer gesamt | 604 · 30.2 s | 604 · 24.2 s | 530 · 138.7 s | 604 · 81.4 s | 530 · 207.5 s | 604 · 174.0 s | 530 · 267.6 s |
| erzwungene Pushes | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

### Zeiten (Millisekunden)

| Vorgang | linux-local · file:// | ubuntu · file:// | ubuntu · GitHub | macos · file:// | macos · GitHub | windows · file:// | windows · GitHub |
|---|---:|---:|---:|---:|---:|---:|---:|
| Erster Commit (8,5 MB durch den LFS-Filter) | 185 | 118 | 132 | 433 | 259 | 865 | 776 |
| Erster Push (8,5 MB LFS) | 118 | 79 | 2342 | 352 | 3495 | 885 | 3319 |
| Klon ohne große Dateien | 92 | 80 | 569 | 259 | 556 | 560 | 769 |
| Eine Datei bei Bedarf (2,1 MB) | 130 | 76 | 734 | 451 | 1037 | 706 | 1260 |
| Alles laden (6,6 MB, 4 Dateien) | 162 | 93 | 742 | 308 | 1119 | 747 | 1479 |
| Freigeben (1 Datei) | 177 | 124 | 243 | 246 | 303 | 653 | 801 |
| Alte Fassung laden (2 MB) | 72 | 58 | 529 | 269 | 780 | 517 | 952 |
| Zusammenführen samt Holen und Push (Plumbing) | 286 | 426 | 2214 | 612 | 2934 | 1849 | 3628 |
| Zusammenführen samt Holen und Push (Index) | 389 | 286 | 2361 | 765 | 2930 | 2183 | 3896 |
| Push ohne Netz bis zur Fehlermeldung | 8 | 7 | 11 | 16 | 26 | 66 | 57 |
| Umzug: alle Fassungen holen (6 Objekte, 1,5 MB) | 76 | 54 | 505 | 231 | 780 | 485 | 1007 |
| Umzug: alle Fassungen übertragen | 69 | 54 | 55 | 228 | 223 | 538 | 584 |

### Größe der Arbeitskopie in drei Zuständen (MB: Dateien des Nutzers + .git ohne LFS + .git/lfs)

| Zustand | linux-local · file:// | ubuntu · file:// | ubuntu · GitHub | macos · file:// | macos · GitHub | windows · file:// | windows · GitHub |
|---|---:|---:|---:|---:|---:|---:|---:|
| nur Zeiger (nach dem Laden ohne große Dateien) | 0,05 (0,01 + 0,04 + 0,00) | 0,05 (0,01 + 0,04 + 0,00) | 0,05 (0,01 + 0,04 + 0,00) | 0,05 (0,01 + 0,04 + 0,00) | 0,05 (0,01 + 0,04 + 0,00) | 0,05 (0,01 + 0,04 + 0,00) | 0,05 (0,01 + 0,04 + 0,00) |
| alles geladen (5 große Dateien, 8,7 MB) | 17,45 (8,71 + 0,04 + 8,70) | 17,45 (8,71 + 0,04 + 8,70) | 17,45 (8,71 + 0,04 + 8,70) | 17,45 (8,71 + 0,04 + 8,70) | 17,45 (8,71 + 0,04 + 8,70) | 17,45 (8,71 + 0,04 + 8,70) | 17,45 (8,71 + 0,04 + 8,70) |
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
| Median (ms) | 68,6 | 59,1 | 81,6 | 74,3 |
| 95 %-Wert (ms) | 85,6 | 72,6 | 127,9 | 90,4 |
| davon lesen / zusammenführen + prüfen / schreiben (ms, Median) | 29 / 29 / 11 | 30 / 21 / 9 | 39 / 30 / 11 | 37 / 21 / 13 |
| Zielwert < 200 ms eingehalten | ja | ja | ja | ja |
| Tests bestanden (Beispiele + Eigenschaften) | 31 von 31 | 31 von 31 | 31 von 31 | 31 von 31 |

### Beobachtungen je Umgebung

| Beobachtung | linux-local · file:// | ubuntu · file:// | ubuntu · GitHub | macos · file:// | macos · GitHub | windows · file:// | windows · GitHub |
|---|---|---|---|---|---|---|---|
| 05 falle_nurZeigertextSchreiben_nachGitAdd | sauber | sauber | sauber | sauber | sauber | sauber | sauber |
| 05 falle_nurZeigertextSchreiben_status |  M files/documentation/datenblatt.pdf |  M files/documentation/datenblatt.pdf |  M files/documentation/datenblatt.pdf |  M files/documentation/datenblatt.pdf |  M files/documentation/datenblatt.pdf |  M files/documentation/datenblatt.pdf |  M files/documentation/datenblatt.pdf |
| 07 nachVorspulen_geladeneDateiWirdZeiger | true | true | true | true | true | true | true |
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
| 16 wege | – | – | {"extraheader":{"push":"ok","lfsPush":"ok","ms":1818,"tokenInDateien":[]},"helper":{"push":"ok","lfsPush":"ok","ms":2432,"tokenInDateien":[]},"askpass":{"push":"ok","lfsPush":"ok","ms":2074,"tokenInDateien":[]}} | – | {"extraheader":{"push":"ok","lfsPush":"ok","ms":2331,"tokenInDateien":[]},"helper":{"push":"ok","lfsPush":"ok","ms":2650,"tokenInDateien":[]},"askpass":{"push":"ok","lfsPush":"ok","ms":2605,"tokenInDateien":[]}} | – | {"extraheader":{"push":"ok","lfsPush":"ok","ms":2381,"tokenInDateien":[]},"helper":{"push":"ok","lfsPush":"ok","ms":2601,"tokenInDateien":[]},"askpass":{"push":"ok","lfsPush":"ok","ms":2579,"tokenInDateien":[]}} |

