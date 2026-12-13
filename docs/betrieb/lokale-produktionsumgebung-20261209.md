# Lokale produktionsnahe Testumgebung (macOS)

Stand 09.12.2026. Ziel: Produktionsfehler lokal reproduzieren, beheben und sofort erneut prüfen, ohne den
nächsten Produktionslauf abzuwarten. **Es gibt keine Parallelversion von HELMUT.** Die Umgebung ersetzt nur,
was in Production von Cloud-Diensten geliefert wird (Datenbank, Uhr, Netz, KI-Antworten); jede Zeile
Anwendungs-, Worker-, Queue- und Migrationslogik ist die des geprüften Commits.

## Bedienung

```sh
node scripts/helmut-lokal.js werkzeuge      # einmalig: PostgreSQL 17.6, PostgREST 12.2.3, pgvector, libfaketime bauen (~10 min)
node scripts/helmut-lokal.js doctor         # Zustand: Werkzeuge, Datenbank, Netzsperre, Git-Stand
node scripts/lokal.js -- node scripts/helmut-lokal.js lauf           # simulierter Morgen (sauberer-morgen), Bericht + Diagnose
node scripts/helmut-lokal.js bericht        # letzten Befund erneut anzeigen
node scripts/helmut-lokal.js szenarien      # Katalog der Fehlerszenarien + letzter Stand
node scripts/lokal.js -- node scripts/helmut-lokal.js szenario <id>  # ein Szenario; nach der Reparatur derselbe Befehl = gezielte Wiederholung
node scripts/helmut-lokal.js sync --abrufen # Stand gegen origin/main (nur lesend, `git fetch`)
node scripts/helmut-lokal.js reset          # Cluster und Uhr löschen (Werkzeuge/Berichte bleiben)
node scripts/lokal.js -- node scripts/helmut-lokal-test.js  # Offline-Vertragstest der Umgebung
```

Läufe: `lauf [sauberer-morgen|pilot-morgen|pilot-dreitage|pilot-volltag|pilot-nachrichtentag|pilottag|wiederanlauf|zwei-tage] [--ref origin/main | --nur-commit] [--ki …] [--ki-fehler …]
[--ki-tageslimit USD] [--stoerung …] [--speicher MB]`. Standard ist **HEAD plus lokale Änderungen an Git-bekannten Dateien (einschließlich neuer, bereits gestagter Dateien)** (Kreislauf „Fehler beheben, neu prüfen“). `--ref origin/main` prüft den exakten GitHub-Stand.
Berichte: `.helmut-lokal/berichte/<zeit>-<variante>/` (`ergebnis.md` verständlicher Befund, `bericht.json/md`
Prüfstandbericht, `konsole.log`, `diagnose.json`, `stand.json` mit Commit und überlagerten Dateien).

`pilot-morgen` verwendet einen leeren lokalen Bestand und simuliert den 11.12.2026 bis zum Kundenlesepunkt um 07:30 Uhr Berlin. Die 41 amtlichen Pflichtwege folgen dem Code-Katalog und dem für die Abnahme bestätigten Pilotplan. Die Variante prüft jeden Abrufbeleg, zwei fertige Analysen, beide Lage-Quellenreferenzen, ein sichtbares Radar-Signal und das gespeicherte Morgenbriefing. Optionale Wege und Antworten sind synthetisch. Zur Live-Versorgung und zu externen Modellantworten braucht es eigene Betriebsbelege.

### Dreitagesabnahme

```bash
node scripts/lokal.js -- node scripts/helmut-lokal.js lauf pilot-dreitage --nur-commit --ki simuliert
```

Die drei virtuellen Budget- und Verarbeitungstage vom 14. bis 16.12.2026
teilen sich eine isolierte Datenbank. Jeder umfasst 24 Stunden ab 01:00 Uhr
Berliner Zeit. Der Kundenleser prüft täglich um 07:30, 13:05 und 23:59 Uhr
Lage, Radar und das gespeicherte Morgenbriefing.

Der Lauf bindet 186 öffentliche Katalogwege an die Abrufdefinitionen des
Pilotplans vom 10.12.2026 (Manifest `06c09fafd100b795`). Sechs
mandatsabhängige Suchen sowie die aktuelle und archivierte Personensuche
haben synthetische Suchbegriffe. Die Quellenantworten und das Mandat sind
simuliert. Der Archivauftrag behält sein Wochenfenster. Ein alter
Quellenauftrag wird nachgeholt, ein abgelaufener
Artikelauftrag endet ohne Modellaufruf. Am zweiten Tag lösen das BMAS und
die Sportsuche einmalig HTTP 503 bzw. 429 aus. Der Lauf prüft die
bestätigten Abschlüsse beider Quellen, die Anbietergrenzen, die
Versionsbindung der DIP-Originale und die Kostenbuchung je Tag.

Der lokale Modellvertrag rechnet simuliert mit 1 USD pro Tag und 30 USD
insgesamt. Die Quellenanbietergrenzen liegen bei 30 Google-Reservierungen
pro Minute und 16 Originalreservierungen pro Tag.

**Bestanden am 10.12.2026.** Der geschützte Lauf `8998feb4-8fd9-4c0b-84a5-d6fa9dda2652`
prüfte den Produktstand `fee8b72b` mit Prüfstand `3ffd81a3` in 309,3 Sekunden.

| Virtueller Tag | Quellenwege bestätigt | Pflichtabrufe bestätigt | Artikelanalysen erledigt | Fällige Aufträge offen | Reale Tageslaufzeit |
| --- | ---: | ---: | ---: | ---: | ---: |
| 14.12. | 194/194 | 41/41 | 2/2 | 0 | 75,6 s |
| 15.12. | 194/194 | 41/41 | 2/2 | 0 | 100,2 s |
| 16.12. | 194/194 | 41/41 | 2/2 | 0 | 124,0 s |

Alle drei Tage lieferten rechtzeitig Lage mit zwei Absätzen am jeweiligen
DIP-Tagesoriginal, sichtbare Radar-Signale und ein vollständig quittiertes
Morgenbriefing. Beide simulierten Störungen wurden am selben Tag aufgeholt.
12 simulierte Modellaufrufe deckten sechs Analysen und je drei Lageentwürfe
und Quellenprüfungen ab. Tagsüber wurden höchstens sechs Google-Reservierungen
pro Minute und fünf Originalreservierungen pro Tag erreicht. Echte Modellkosten
und Produktiv-Zusatzläufe lagen bei null.

34 Pflichtfeeds je Tag lieferten bestätigte leere Antworten. Je ein
analysierter synthetischer Regierungsartikel blieb ohne einzelnen
Ausgabebeleg. Die abgelaufene Frist des absichtlich alten Abrufauftrags
blieb im Bericht erhalten. Die gezielten lokalen Gegenproben deckten den
HIB-Zeitstempelkonflikt, die Behandlung von Medienformaten, Bezahlschranken
und die historische Ausgabebindung ab. Echte Quellenverfügbarkeit,
Nutzungsrechte und Modellantworten brauchen weiterhin Betriebsbelege.

Der lokale Rohbericht liegt unter
`.helmut-lokal/berichte/2026-12-10T17-44-11-551Z-pilot-dreitage/bericht.json`.
SHA-256 `9f3c2ce6e2c8b04d17827ae643a4073c0868b44cdb3d901af967d8886b598905`.
Die strengeren Assertions zu Sucharten und HTTP-Störungen wurden zusätzlich
gegen denselben Bericht und gegen absichtlich doppelte Einträge geprüft.

### Volltag mit gemessenen Antwortzeiten

```sh
node scripts/lokal.js -- node scripts/helmut-lokal.js lauf pilot-volltag --ki simuliert
```

Der lokale Lauf simuliert den 14.12.2026 für ein synthetisches Pilotmandat.
Er übernimmt die 186 öffentlichen Abrufdefinitionen des abgeglichenen
Pilotplans und acht synthetische mandatsbezogene Suchwege. Es gelten
die aktuellen Pilotgrenzen von 300 Sekunden je Fenster, 30 Google-Reservierungen
je Minute, 16 Originalreservierungen je Tag und 2 USD je Abrechnungstag,
60 USD insgesamt sowie 300 Modellaufrufen je Abrechnungstag.

Google, RSS, übrige Abrufe, Artikelanalysen und Lagebriefing verwenden
aggregierte Messwerte. Pro Klasse nutzt jede fünfte Antwort das gemessene
90. Perzentil, sonst den Median. Für DIP, ICS und PDF dient der gemessene
übrige Quellenmix als Näherung. Das Kostenbuch verarbeitet die simulierten
Mediantoken über den Anwendungspfad. Der Vorbestand bildet Mengen und
Fälligkeiten synthetisch ab. Für 819 erst nach dem Prüftag fällige Aufträge
enthält der Stand ausschließlich Queue-Einträge.

Die Auswertung trennt Abruf, Artikelanalyse und Ausgabe. Eine bestätigte
leere Antwort belegt den Abruf. Für fachliche Inhalte braucht die Ausgabe
einen eigenen Beleg. Für Live-Erreichbarkeit, Tagesvariabilität,
Modellqualität und Mehrmandantenlast sind eigene Nachweise erforderlich.

**Lokal bestanden am 13.12.2026.** Lauf
`244cc74e-1182-4c86-8978-dcb49745c791` auf Produktbasis `19264cef`,
28 von 28 Prüfungen in 87,6 Sekunden.

| Messpunkt | Ergebnis des simulierten Tags |
| --- | --- |
| Quellen | 194/194 fristgerecht belegt, darunter 41/41 Pflichtwege. 186 bestätigte Leerantworten, fünf Termin- oder Beratungsstände, drei Abrufe mit Rohfassungen. Der vorgemerkte Altquellenauftrag wurde nachgeholt. |
| Durchsatz | 73 von 93 geplanten Fenstern genutzt. Längster simulierter Worker-Lauf 124,801 von 300 Sekunden. Spitzenwerte fünf von 30 Google-Reservierungen je Minute und fünf von 16 Originalreservierungen am Tag. |
| Analysen | Zu Beginn 833 offen, davon 13 fällig. Zwölf alte und zwei neue Analysen erfolgreich. Ein abgelaufener Altauftrag endete nach der bestehenden Gültigkeitsregel. Zum Ende 820 offen, davon null fällig. Der Rechtefall blieb in der Warteschlange. |
| Kundenausgabe | Lage um 06:45:14 Uhr und Morgenbriefing um 07:10 Uhr Berliner Zeit gespeichert. Die Kundenansicht lieferte um 07:30, 13:05 und 23:59 Uhr dasselbe vollständige Paket. |
| Kosten | 16 von 300 simulierten Modellaufrufen abgerechnet, entsprechend 0,131502 USD von 2 USD Tagesrahmen. Reale Modellaufrufe und Kosten jeweils null. |

Der Digest des Rohberichts `bericht.json` unter
`.helmut-lokal/berichte/2026-12-13T13-20-29-397Z-pilot-volltag/` ist
`65044a0740bf5903a6b9b8e856984a0480b97174898c642b435e14e778dbe0d9`
(SHA-256). Der Bericht hält die Produktbasis, die überlagerten Prüfstanddateien
und jeden Abrufbeleg fest. Der Prüfstand verwendet hier eine gemeinsame
Sekundenauflösung für Anwendungs- und Datenbankuhr, bei gemessener
Transportdauer in Millisekunden. Der separate Prüfstandvertrag bestand 23
gezielte Prüfungen einschließlich Tokenwechsel. Das historische
Zwei-Tages-Szenario wurde für diesen Auftrag nicht erneut ausgeführt.

### Nachrichtenreicher Tag mit drei Mandaten

```sh
node scripts/lokal.js -- node scripts/helmut-lokal.js lauf pilot-nachrichtentag --ki simuliert
```

Drei fiktive Bundestagsmandate verwenden den gemeinsamen Quellenplan, die
eigenen Suchwege und dasselbe Kostenbuch. Die lokale Mehrmandatszulassung
ist an den Vertragsfingerabdruck und genau diese drei Profile gebunden.
Sechs Fachfeeds liefern bis zu 36 fiktive Meldungen mit gestaffelten
Veröffentlichungszeiten. Die Prüfuhr übernimmt das gemessene Antwortzeitprofil
des Volltags.

Die 820 vorgemerkten Aufträge werden in einem unabhängigen synthetischen
Tagesbestand nachgebildet. 96 ältere, vollständig belegte Dokumente werden
in drei regulären Wellen fällig. 723 Aufträge behalten spätere Fälligkeiten,
darunter 330 Einträge mit ausstehendem Artikeltext. Ein durch Quellenrechte
zurückgestellter Auftrag behält seine bestehende Nachschau. Der Prüfstand
vergleicht jeden zurückgehaltenen Auftrag mit seiner vollständigen Vorwertzeile.
Der Tageslauf prüft getrennt die gemeinsamen Abrufquittungen, die neuen
Rohfassungen, die einmalige mandatslose Analyse und den gebundenen
Kundenabruf je Mandat. 07:30 Uhr ist die Berliner Briefingfrist.

**Abnahme teilweise am 13.12.2026.** Lauf
`7fe3abc3-51e8-4bd2-b3ca-c654a5ede32e` auf Produktbasis `19264cef`
mit lokalen Prüfstandänderungen. Der virtuelle Betriebstag lief in 413,5
Sekunden vollständig durch. 11 von 14 Prüfungen bestanden.

| Messpunkt | Nachweis |
| --- | --- |
| Quellen | 210/210 fristgerecht belegt. Darunter 186 öffentliche Wege und 24 aus den Profilen abgeleitete Suchaufträge. Je Mandat 41/41 Pflichtabrufe. Der gemeinsame DIP-Abruf schloss einmal ohne Mandatsbindung ab. |
| Durchsatz | 77 von 93 geplanten Fenstern belegt. Längster simulierter Worker-Lauf 214,603 von 300 Sekunden. Spitzenwerte fünf von 30 Google-Reservierungen je Minute und fünf von 16 Originalreservierungen am Tag. |
| Neue Meldungen | 36 Rohfassungen aus sechs Feeds. 22 Meldungen mit jeweils einem abgeschlossenen Analyseauftrag, 14 ohne erfolgreichen Abschluss. |
| 820 vorgemerkte Analysen | Alle Aufträge im Bestand nachgewiesen. Von 96 tagsüber fälligen Altaufträgen wurden 35 abgeschlossen, 61 endeten ohne bestätigten Modellausgang. Die 723 später fälligen Aufträge und der Rechtefall blieben zeilengleich zum Startbestand erhalten. |
| Kundenausgabe | Drei getrennte, quittungsgebundene Teilfassungen wurden um 07:20 Uhr Berliner Zeit gespeichert und waren um 07:30 Uhr abrufbar. Die Quellenhinweise markierten die lückenhafte Versorgung. Die ausgewertete Pilotfassung blieb auch um 23:59 Uhr eine Teilfassung. |
| Kosten | 74 von 300 Modellaufrufen simuliert und abgerechnet. 0,609188 USD im lokalen Kostenbuch bei 2 USD Tagesrahmen und 60 USD Gesamtgrenze. Reale Modellaufrufe und Kosten jeweils null. |

75 Analyseaufträge endeten mit durch CAS gesperrtem unbekanntem
Modellausgang. Die erste Auswertung hielt nur diesen Sammelstatus fest.
Schutz und Teilzustand blieben wirksam. Die nachfolgende Ursachenprüfung
ergänzt den Erstfehler.

Der Bericht
`.helmut-lokal/berichte/2026-12-13T13-32-40-569Z-pilot-nachrichtentag/bericht.json`
hat den SHA-256-Digest
`a4072d4c0874e8d3c1bd15d421e759500c8af06346dab28dd20a5eb1577fdb47`.

#### Ursache und erneute Abnahme am 13.12.2026

Der befristete Diagnose-Replay `1622b504b4df4` zeigte um 07:30 Uhr
Berliner Zeit fünf gesperrte Vorgänge mit dem gespeicherten Erstgrund
`validierung-fehlgeschlagen`. Diese fünf Vorgänge hatten jeweils einen
abgeschlossenen ersten Modellaufruf und einen weiteren Aufruf zur
Aktualisierung. Zu diesem Zeitpunkt trugen bereits 17 Analyseaufträge
die Sperre. Ein gesperrter Vorgang kann mehrere Aufträge betreffen.

Die frühere Testantwort verlangte genau ein Dokument. Bei Aktualisierungen
mit mehreren Dokumenten verwendete der Prüfstand deshalb seine generische
Schemaantwort. Der Produktvalidator wies deren unbelegte Partei- und
Ausschusszuordnungen zurück. Die CAS-Sperre blockierte weitere Versuche
für betroffene Vorgänge. Die Regression verwendet zwei echte Eingaben aus
dem lokalen Fixture und prüft sowohl die abgelehnte Schemaantwort als auch
die belegte Antwort. Abweichende URLs und Auszüge erhalten weiterhin
keine fachliche Testantwort. Der Zuordnungs- und Speicherpfad blieb in
seiner geprüften Produktversion.

**Lokal bestanden** mit demselben Quellenplan, Analysebestand, Zeitprofil
und denselben Limits. Lauf `d95a681e-7c88-4a87-ade0-e7eeccc51957`,
16 von 16 Prüfungen in 154,3 Sekunden. Der gezielte Prüfstandvertrag
bestand 24 von 24 Prüfungen.

| Messpunkt | Korrigierter Lauf |
| --- | --- |
| Kundenausgabe | 3/3 vollständige, getrennte Morgenbriefings um 07:10 Uhr Berliner Zeit gespeichert und um 07:30 Uhr über die Kundenansicht quittungsgebunden rückgelesen. Je Mandat 41/41 Pflichtabrufe. |
| Analyse | 36/36 neue Meldungen einmalig abgeschlossen. 96/96 fällige Altaufträge abgeschlossen. 724 spätere oder gesperrte Vormerkungen zeilengleich erhalten. Keine unbekannten Modellausgänge zur Briefingfrist oder zum Tagesende. |
| Quellen und Kosten | 210/210 fristgerechte Abrufe. Längstes simuliertes Worker-Fenster 214,603 von 300 Sekunden. 140 simulierte Modellaufrufe und 1,154150 USD bei 2 USD Tagesrahmen. Reale Modellaufrufe und reale Zusatzkosten jeweils null. |

Der Diagnosebericht liegt unter
`.helmut-lokal/berichte/2026-12-13T13-44-39-267Z-pilot-nachrichtentag/bericht.json`
(SHA-256 `1622b504b4df4f15a7c8511032488d5edac8271844486fe0e7811cc70ebbb235`).
Der vollständige korrigierte Bericht liegt unter
`.helmut-lokal/berichte/2026-12-13T13-53-28-999Z-pilot-nachrichtentag/bericht.json`
(SHA-256 `62772e136b9b618a7c1502b95c04897b68c2e3619562ce80f093bc7dcb78daff`).
Die Abnahme gilt für die synthetischen Inhalte und simulierten Antworten;
reale Artikel- und Modellqualität brauchen getrennte Belege.

### Gestufter Zwei-Mandats-Morgen

```sh
node scripts/lokal.js -- node scripts/helmut-lokal.js lauf zwei-mandate-morgen --nur-commit --ki simuliert
```

Der kurze Lauf verwendet für beide Morgen denselben isolierten Datenbestand.
Am ersten Morgen muss das Bestandsmandat bis 07:30 Uhr Berlin eine vollständige
quittierte Ausgabe erhalten. Das gesperrte zweite Konto hat ein inaktives Profil,
für das bis 07:30 Uhr keine eigenen Aufträge oder Pakete entstehen. Die regulären
Quellenfenster des ersten Tages stellen den fortlaufenden Abendbestand her.

Für den zweiten Morgen wird ausschließlich das synthetische Profil im
Prüfstand aktiviert. Der Prüfstand weist zuerst die Sperre mit der alten
Einprofilzulassung nach und setzt dann die explizite Zwei-Profil-Zulassung
für denselben unveränderten Geldvertrag. Er prüft erneut die vollständige
Bestandsausgabe, genau einen gemeinsamen DIP-Quellenauftrag je Tag, getrennte
Paketbindungen und die unveränderten Quittungen des Vortags. Der atomare
Aufrufdeckel des zweiten Mandats weist den nächsten Aufruf vor einer
Buchung im gemeinsamen Aufrufzähler ab. Sein Paketstatus wird separat erfasst.

Der Lauf verwendet simulierte Quellen und Modellantworten. Das zweite Konto
bleibt gesperrt. Echte Einladung, Kundenzugang, Büroausgaben und
Produktionskapazität brauchen eigene Nachweise.

**Lokaler Nachweis am 12.12.2026.** Auf `9f4d1a6b` mit der
Prüfstandsänderung bestätigte der Lauf 10/10 Prüfungen und beide vollständigen
Bestandsmorgen mit jeweils 6/6 bestätigten Pflichtabrufen. Das Zweitmandat
erhielt eine quittierte Teilfassung. Sieben simulierte Modellaufrufe und
0 USD. Der erste Zwei-Profil-Lauf und eine Ein-Profil-Gegenprobe zeigten
dieselbe DIP-Teilquittung am zweiten Morgen. Die synthetische Terminabfrage
hatte die angeforderte Drucksachennummer mit der Tagesantwort verwechselt.
Die gezielte Fixture-Korrektur bindet Nachladungen an die angeforderte Nummer.

## Was wiederverwendet wird (und was neu ist)

| Baustein | Quelle |
| --- | --- |
| Szenario, Tageskalender, 93 Worker-Slots, Lage-/Morgen-Crons, Produktleser, Berichte | vorhandener `scripts/quellen-pruefstand.js` + `quellen-pruefstand-bericht.js` (bisher nur GitHub/Linux) |
| Worker, API, Queue-RPCs, Kostenwachen, Matching, PDF-/DIP-/ICS-/RSS-Pfade | unverändert `worker.js`, `api/index.js`, `lib/helmut/*` |
| Schema | `supabase/schema.sql` + Migrationen (siehe Abweichung 3) |
| Schutz | `scripts/lokal.js`, `lokaler-netzschutz.js` (unverändert) |
| **neu** | `scripts/helmut-lokal.js` (Zentralbefehl), `scripts/lokal-umgebung/*` (Werkzeugbau, DB-Uhr, OS-Netzsperre, KI-Fixtures, Störungen, Katalog, Diagnose) |
| **geändert (klein)** | `quellen-pruefstand-datenbank.js` (macOS-Isolationsnachweis, neuere Migrationen, PostgREST-Neustart-Hebel), `quellen-pruefstand.js` (Störungshaken, Neustart, Tageslimit-Hebel), Fixture (DIP-PDF, KI-Fixtures) |

## Isolation und Schutz von Production

* PostgreSQL, PostgREST und der Produktprozess laufen im macOS-Netzprofil. Es erlaubt TCP/UDP auf Loopback. Der Start
  prüft je Prozesskette einen per Kernel abgewiesenen Verbindungsversuch gegen die reservierte Testadresse 192.0.2.1.
  `scripts/lokal.js` installiert zusätzlich den JS-Netzschutz und setzt den Offline-Quellenmodus.
* Der Prüfstand startet aus einem frischen lokalen Git-Klon in `.helmut-lokal/checkout-*`, mit eigenem `HOME` und einer
  kleinen Umgebungs-Allowlist. Der Starter übernimmt Änderungen an Git-bekannten regulären Projektdateien. Ignorierte
  und unversionierte Dateien sowie Änderungen an üblichen Geheimdateinamen werden ausgelassen. Node-Abhängigkeiten
  stammen aus dem lokalen Checkout (`npm ci` einmalig mit dem bestehenden Lockfile).
* Das PostgreSQL-Cluster `.helmut-lokal/run-scram` hört auf einem dynamischen Loopback-Port, verwendet ein zufälliges
  lokales SCRAM-Passwort und prüft beim Wiederverwenden und Stoppen sein Datenverzeichnis. Pro Checkout kann nur ein
  Lauf oder Verwaltungsbefehl gleichzeitig schreiben. Nach hartem Prozessabbruch zuerst verbliebene Prozesse und die
  Sperre `.helmut-lokal/aktiv` prüfen. Frühere Cluster und Berichte bleiben erhalten.
* Das lokale Profil und der Quellkatalog sind synthetisch. Der Prüfstand hat Dateizugriff des ausführenden Benutzers und
  ist für vertrauenswürdige Projektstände und Abhängigkeiten gedacht.

## KI-Verarbeitung

Der Prüfstand nutzt denselben Produktpfad für Prompts, Modellparameter, Antwortprüfung,
Fehlerbehandlung und Kostenvertrag. Modellantworten stammen standardmäßig aus dem lokalen
Fixture. Dieser Modus verursacht 0 USD.

### Optionaler Azure-Morgen

Für einen freigegebenen Lauf auf einem sauberen Git-Commit:

```sh
node scripts/lokal.js -- node scripts/helmut-lokal.js lauf sauberer-morgen \
  --nur-commit --ki azure --azure-freigabe /absoluter/privater/pfad/freigabe.json
```

Der Lauf verwendet einen synchron zum geprüften Commit gestarteten Worker, eine lokale
API und eine neu angelegte Testdatenbank mit synthetischem Mandat und Fixture-Quellen.
Die macOS-Netzsperre bleibt für Anwendung und Datenbank aktiv. Ein separater
Loopback-Vermittler sendet ausschließlich den Responses-POST an den gebundenen
Testendpunkt. Bei abweichendem Azure-Deploymentnamen übersetzt er nur diesen
Routingwert. Prompts, Antwortschema und Modellparameter stammen aus dem Produktcode.
Der Azure-Schlüssel bleibt in diesem Prozess. Die lokalen
Lage- und Briefing-Leser prüfen Quellenreferenzen, Ausgabe und gespeicherte Paketbindung.
Die beiden lokalen Übergaben werden getrennt authentifiziert.
Eine fehlende Artikelanalyse, ein abgelehnter Lageabsatz oder ein unvollständiges
Morgenbriefing wird als Befund ausgewiesen.

Der Betreiber legt die private Freigabedatei vor dem Lauf außerhalb des
Arbeitsbaums mit Dateirechten `0600` an. Sie enthält ausschließlich folgende Felder:

| Feld | Inhalt |
| --- | --- |
| `version`, `id`, `zweck` | `1`, eine UUID und `synthetischer-morgen` |
| `commit`, `arbeitsbereich` | Exakte 40-stellige Commit-Kennung und kanonischer absoluter Worktree-Pfad |
| `von`, `bis` | Freigegebenes Zeitfenster als ISO-Zeitpunkte mit Zeitzone, höchstens zwei Stunden |
| `abgeglichenAm` | Zeitpunkt der letzten lesenden Bestandsprüfung als ISO-Zeitpunkt mit Zeitzone, beim Start höchstens 15 Minuten alt |
| `maxAufrufe`, `budgetMicroUsd` | Freigegebene ganze Werte, höchstens 12 Aufrufe und 2.000.000 Mikro-USD |
| `produktion`, `test` | Lesend bestätigte Deployment-Metadaten beider Azure-Ressourcen |

Pro Deployment gehören aus der Azure-Verwaltung die Kontodaten `resourceId`,
`endpoint` und `location` in den Beleg. Dazu kommen die Deployment-Daten
`deploymentId`, `model`, `modelVersion`, `sku`, `versionUpgradeOption`
und `provisioningState`. Das entspricht in Azure CLI der Kontoabfrage
`az cognitiveservices account show` und der Deployment-Abfrage
`az cognitiveservices account deployment show`. Der bekannte Produktionsstand ist
`helmut-resource` mit Alias `gpt-5-mini-eu`, Modell `gpt-5-mini` Version
`2025-08-07`, Sweden Central, DataZoneStandard und NoAutoUpgrade. Die
Testressource braucht eine eigene Azure-Konto-ID, einen eigenen Endpunkt und
denselben aktuellen Modellstand. Der Vermittler prüft die gemeldete Modellversion
jeder Antwort, bevor er sie an HELMUT weitergibt. Meldet Azure Responses im
Antwortkörper den gebundenen Testdeploymentnamen, ist `x-ms-served-model` mit
der exakten Modellversion aus derselben Antwort erforderlich. Eine abweichende
Version, ein fremder Deploymentname oder ein widersprüchlicher Header sperren
den Lauf. [Responses-Modellkennung und Versionsheader](https://github.com/openai/openai-python/issues/3271)
Der separate Test-API-Schlüssel wird im macOS-Schlüsselbund als generisches
Passwort mit dem Dienstnamen `helmut-lokal-azure:<Testendpunkt-Hostname>`
hinterlegt. Die Freigabedatei enthält keinen Schlüssel. [Produktionsmodell](blocker3-eu-kostenvertrag-20261011.md) · [Microsoft zu Deploymentnamen und -versionen](https://learn.microsoft.com/en-us/azure/ai-studio/ai-services/concepts/endpoints)

Der Vermittler reserviert vor jedem Versand die vertragliche Obergrenze.
Ein Aufruf mit 3.000 maximalen Ausgabetokens bindet beispielsweise 0,212 USD.
Ein endgültiger Azure-Status mit passender Modellversion und stimmigem
Tokenverbrauch löst den unverbrauchten Teil der jeweiligen Reserve. Die
Aufrufzahl bleibt gebunden.
Die Freigabe ist einmalig. Ihr Journal liegt unter
`.helmut-lokal/azure-freigaben/` und bleibt bei `reset` erhalten. Bei einem
ungeklärten Ausgang bleiben die Vollreserven gebunden und der Vermittler stoppt
weitere Aufrufe. Gezählt werden reservierte Versuche, bestätigte Antwortverbräuche,
ungesendete und ungeklärte Ausgänge. Die Kostenzahlen sind konservative Vertragswerte,
die Azure-Abrechnung wird getrennt geprüft.

Lokale Abnahme am 10.12.2026: 19/19 Prüfstandstests, 10/10 Gruppen zur
Lage-Quellenbindung, 21/21 Gruppen zur Artikel- und Akteursbindung und 12/12
Morgen-Störfälle. Der isolierte kostenlose Morgen bestand 5/5 Prüfungen mit
drei simulierten Modellaufrufen in 35,7 Sekunden.

Der separat freigegebene Azure-Morgen lief am 10.12.2026 um 10:46 Uhr Berliner
Zeit auf `ffb103f8` mit höchstens 0,50 USD und sechs Aufrufen. Azure ARM
bestätigte das getrennte Testkonto `helmut-openai-eu` und das Deployment
`helmut-briefing-test-mini5` mit der gleichen Modellversion `2025-08-07`.
Die erste Artikelanalyse erhielt HTTP 429. Der Lauf endete nach 28,9 Sekunden
mit genau einem reservierten Versuch. Für diesen Versuch blieben 0,212 USD
ungeklärt gebunden. Es gab keinen Anbieter-Folgeaufruf. Lage und Morgenbriefing
erreichten den fachlichen Live-Nachweis nicht. Die Testbereitstellung meldete
im Azure-Management 5.000 Tokens und fünf Anfragen pro Minute. Den konkreten
Azure-429-Untergrund weist der gespeicherte Antwortbeleg nicht aus.

Der Folgelauf am 10.12.2026 um 11:41 Uhr Berliner Zeit auf `815c3cdd`
bestätigte 30.000 Tokens pro Minute und endete nach 40,2 Sekunden. Azure meldete
die erste Artikelantwort als HTTP 200 und `completed`. Ein lesender Abruf der
vorhandenen Antwort bestätigte im Feld `model` den Testdeploymentnamen und
8.023 Tokens (7.248 Eingabe, 775 Ausgabe). Der Vermittler verwarf den Namen,
weil er im Feld `model` die datierte Modellkennung erwartete. Die lokale
Gegenprobe prüft jetzt die Bindung an Deployment und Modellversion sowie den
Stopp bei fehlendem oder falschem Versionsbeleg. Das alte Einmaljournal bleibt
gesperrt. Lage und Morgenbriefing warten auf den vollständigen Live-Nachweis.

Der Morgenlauf auf `7ff30687` um 11:58 Uhr Berliner Zeit bestätigte
`x-ms-served-model: gpt-5-mini-2025-08-07` in allen drei Azure-POST-Antworten.
Der Artikelauftrag wurde abgeschlossen. Der Lagegenerator hatte genau einen
einzigen DIP-Beleg. Er nutzte dessen konkreten Antrag im ersten Absatz und
zitierte die synthetische Platzhalterbegründung im zweiten. Die Quellenprüfung
lehnte den zweiten Absatz als Fülltext ab. Der unveränderte Fachvalidator
reproduzierte die Ablehnung mit den gespeicherten Eingaben und dem Quellenurteil.
Im synthetischen PDF steht an der Stelle der Platzhalterbegründung jetzt ein
eigenständiger Ausschussbeschluss zu einer Anhörung. Beide Sachverhalte sind
über den regulären DIP-PDF-Textauszug belegt und werden auch in der kostenlosen
Modellsimulation verwendet.

Die echte lokale Morgenabnahme mit korrigierten Testdaten bestand am
10.12.2026 auf `46df6608` in 58,1 Sekunden mit 7/7 Prüfungen. 51/51
geplante Abrufe, darunter 6/6 Pflichtabrufe, und der einzige Artikelauftrag
waren bestätigt. Beide eigenständigen Lageabsätze waren an je einen
DIP-Beleg gebunden. Der Produktleser bestätigte zum simulierten Abnahmetermin
07:30 Uhr Berlin ein vollständiges, verifiziert gespeichertes Morgenbriefing.
Alle drei Modellantworten meldeten `gpt-5-mini-2025-08-07` mit HTTP 200.
Konservativ verbucht wurden 0,019655 USD. Lokaler Prüfbericht unter
`.helmut-lokal/berichte/2026-12-10T11-19-07-844Z-sauberer-morgen/azure-morgen-abnahme.md`.

**Fehlerinjektion** ( `--ki-fehler art[:anzahl[:ab]],…`): `timeout` (Anbieter schweigt, der Produktcode bricht nach
seinem echten 20-s-Timeout ab), `fehlformat` (200, abgeschnittenes JSON), `leer`, `limit-429` (mit `Retry-After`),
`serverfehler` (503). **Ausgeschöpftes Kostenlimit:** `--ki-tageslimit 0.0001` setzt die Tagesgrenze des echten
Kostenvertrags; der Produktcode entscheidet selbst über die Ablehnung (nicht nachgespielt). Das Kostenlimit kann nur
herabgesetzt werden (0 < Limit ≤ 1 USD), nie über die produktive Grenze.

## Fehlerszenarien und Wiederholung

`szenarien` listet die verfügbaren Szenarien. Offline-Suiten benötigen keine Datenbank. **Vorfall** = in Production belegt (Beleg in `docs/betrieb/`), **Probe** = Störungsprobe zu einer
Cloud-Bedingung. Sie verweisen auf vorhandene Suiten bzw. Prüfstand-Varianten; es wurde keine Testlogik dupliziert. `szenario <id>`
führt aus, hält den Verlauf (`berichte/szenarien.json`) und meldet bei Wiederholung den Zustandswechsel
(„fehlgeschlagen → bestanden: Reparatur bestätigt“ bzw. „REGRESSION“).

Infrastrukturstörungen (`--stoerung`): `db-ausfall@03:00+4` (PostgREST/Supabase-API fällt für 4 Slots aus, Daten bleiben),
`neustart@03:15` (Worker-App-Module werden im selben Node-Prozess neu geladen. Prozesssignale, offener HTTP-Server und OS-Neustart sind außerhalb des Nachweises).
Slotzeiten sind die produktiven UTC-Zeiten. Speicherdruck: `--speicher <MB>` (V8-Heap); der Prüfstand `zwei-tage` enthält
zusätzlich die vorhandene 16-MiB-Worker-Heapprobe und die Pool-Engpassprobe (ein Verbindungs-Slot).

## Produktionslimits (nur lesend ermittelt) und lokale Nachbildung

| Dienst | Limit / Bedingung | Quelle | Lokal |
| --- | --- | --- | --- |
| Supabase | PostgreSQL 17.6.1.127, Region eu-west-1, `ACTIVE_HEALTHY` | Supabase-Connector `list_projects`, 09.12.2026 | PostgreSQL **17.6** (aus dem Quelltext gebaut), pgvector 0.8.1 |
| Supabase | `max_connections` 60, 3 reserviert | `quellenpruefstand-infrastruktur-20261119.md` (lesende SQL-Abfrage) | identisch konfiguriert, beim Start geprüft |
| Supabase | PostgREST/Pooler, Compute-Größe, IOPS | nicht lesbar (dokumentiert 19.11.) | PostgREST 12.2.3, Pool = Standard; **nicht nachgebildet** |
| Vercel | Node 24.x, Region fra1, `maxDuration` 300 s, 4,5 MB Request/Response | Vercel-Connector `get_project`, `vercel.json` | 300 s im Szenario geprüft; **Node lokal 22.x** (siehe Abweichungen) |
| Vercel | Speicher/vCPU je Funktion (Pro-Standard 2 GB/1 vCPU, bis 4 GB/2 vCPU laut Anbieterdoku) | Anbieterdoku, nicht kontoseitig lesbar | nur `--speicher` (Heap), **keine CPU-Begrenzung** |
| Hetzner | Worker-Container `node:22-bookworm-slim`, `restart: unless-stopped`, SIGTERM + 5 min Grace, `cap_drop ALL` | `Dockerfile`, `compose.yaml` | Worker-Code identisch; Container-Isolation **nicht** nachgebildet; Servergröße (CX22 laut Anleitung) nicht live belegt |
| Azure OpenAI | KI-Timeout 20 s (hart), 2 USD je Abrechnungstag, 60 USD gesamt, 300 Aufrufe je Abrechnungstag | `lib/helmut/verstehen-restzeit.js`, `AGENTS.md` | Timeout per Injektion und Buchung im Produktionscode. `pilot-volltag` übernimmt die genannten Geld- und Aufrufgrenzen, historische Szenarien behalten ihren Fixture-Vertrag |
| Quellen | Im Ganztagsbetrieb höchstens 96 Viertelstundenfenster je Abrechnungstag, davon 93 geplant. Je 300 s, 16 Originalreservierungen je Abrechnungstag, Google 30/min | `quellen-tagesbetrieb.js`, `quellen-arbeitsfenster.js` | Zeitplan und Quoten im Produktionscode |

## Verbleibende Unterschiede zu Production

1. **Cloud-Hardware:** keine CPU-Drosselung (macOS hat keine cgroups), Speicher nur als V8-Heap-Grenze; kein
   Vercel-Cold-Start, keine Instanzgrenzen, keine Cron-Zustellungsstreuung/-Verluste, kein Hetzner-OOM-Killer, kein Dockerlimit.
2. **Netz:** keine echten Latenzen, DNS-/TLS-Fehler, Paketverlust, keine echten Quellenseiten (nur Fixtures:
   RSS, DIP, PDF, ICS, Bundestag-HTML). Verbindungsabbrüche/503 werden nur als Fixtureantworten gespielt.
3. **Datenbank:** PostgreSQL ist **dieselbe Hauptversion/Nebenversion (17.6)**, aber lokal gebaut (ohne ICU/readline/zlib),
   nicht der Supabase-Stack: kein Supabase-Auth, Pooler (Supavisor), pg_cron, Storage, Realtime, keine Supabase-Erweiterungen
   außer pgvector (0.8.1, Production-Stand nicht belegt). Das Schema ist `schema.sql` plus die **geprüfte Migrationsliste des
   Prüfstands** und (neu) **alle neueren Vorwärtsmigrationen** mit 14-stelligem Zeitstempel. Bewusst nicht angewendet werden
   ältere Supabase-/Einmal-/Betriebsmigrationen (Pre-Sale-Härtung, Security-Advisor, Testfenster-/500er-Migrationen). Der
   Datenbestand ist leer plus Fixture; Production-typische Mengen, Bloat, Autovacuum, Statistik fehlen. `fsync=off` für Tempo.
4. **Uhr:** die Datenbankuhr folgt der Testuhr über libfaketime (dyld-Interposing); Prozessuhr durch einen `Date`-Proxy.
   Cron-Slots springen auf die geplante Uhrzeit und Fixture-Antworten verbuchen die modellierte Transportdauer.
   Unter macOS erhöht der vorhandene Schlafadapter der Queue die Prüfuhr um den geplanten Leerlauf. Parallele
   Warteintervalle werden anhand ihrer absoluten Zielzeit zusammengeführt. HTTP-Timeouts, Engpass, Prozesswächter
   und JWT-Gültigkeit laufen in Echtzeit. Der Prüfstand erneuert das lokal
   signierte Dienst-JWT nach 55 Echtzeitminuten vor dem Ablauf nach einer Stunde.
   Der frühere 24-Minuten-Abbruch des Szenarios `zwei-tage` auf dem Mac ist
   durch ein begrenztes Hostfenster von sechs Stunden adressiert. Das
   externe CI-Zeitfenster und die produktiven Zeitgrenzen gelten weiter. Der Bericht misst reale Slotdauer und virtuelle Leerlaufschritte.
5. **KI:** simulierte HTTP-Antworten prüfen den technischen Vertrag. Modellqualität, Tokenkosten und echte Latenz bleiben offen.
6. **Laufzeit:** Node lokal 22.x (wie der Hetzner-Worker `node:22`), Vercel-API und CI nutzen 24.x. macOS/x64 statt Linux.
   PostgREST-Binärdatei: Release 12.2.3 für macOS (Prüfsumme beim ersten Bezug festgehalten, kein unabhängig
   veröffentlichter Hash), mit auf PostgreSQL 17.6 umgelenktem `libpq`.
7. **Netzsperre-Eigenheit:** der Kernel lehnt Loopback-Verbindungen unter der Sperre sporadisch ab (~0,1 %, EPERM, im Kernellog
   `remote:*:<port>`; ohne Sperre 0 von 4000). Ausgleich: `eperm-wiederholung.js` (Node, nur Loopback, bis 5 Versuche) und eine
   `psql`-Hülle. Jede Wiederholung wird gezählt und im Bericht ausgewiesen. Sie öffnet nichts nach außen.
8. **Mandanten/Betrieb:** ein synthetisches Mandat; keine Mehrmandantenlast (100/500 Mandate sind nicht Gegenstand).
9. **Nicht Teil der Umgebung:** Vercel-Frontend-Auslieferung, Browser-/Mobile-Smoke (laufen weiter in der Pflicht-CI),
   Hetzner-Deploy-Mechanik (`infra/hetzner`), Mail, GitHub-Workflows.

## Sicherheitsgrenzen der Agenten

* **Codex:** Die Standard-Sandbox verweigerte Loopback und das Starten des zusätzlichen macOS-Profils. Der konkret
  freigegebene Hostbefehl lief mit der separaten Prüfstands-Netzsperre. Reine Offline-Tests ohne Ports laufen regulär
  im Codex-Sandboxmodus. Das Frontend bleibt über den separaten Browser-/Mobile-Smoke prüfbar. Die direkten
  Prüfstandsbefehle brauchen keinen npm-Alias. Damit bleibt `package.json` außerhalb des Diffs für den automatischen Hetzner-Worker-Wechsel.
* **Zed** (geschützter Arbeitsbereich ohne Git, ohne Netz, nur freigegebene Textdateien) startet die Umgebung **nicht**.
  Übergabe an Zed nur als bereinigter Auftragstext; `ergebnis.md` enthält weder Datensätze noch Geheimnisse (nur Zähler,
  Prüfungsnamen, Fehlertexte des Prüfstands). Freigabe der konkreten Inhalte bleibt beim Betreiber.
* Nichts hiervon ist eine Freigabe für Production, Migrationen, Flags, Kosten oder Deployments.

## Synchronisation mit GitHub

`sync --abrufen` zeigt Abstand zu `origin/main` und ob Migrationen abweichen (nur lesend). Der Lauf bindet sich an einen
exakten Commit (`--ref origin/main`) und nennt ihn im Bericht. Die Referenz muss den Mac-Prüfstand enthalten. Kein Checkout, Reset oder Merge des Entwicklerbaums durch
den Befehl. Der temporäre Klon wird für jeden Lauf neu angelegt. Neue Migrationen werden automatisch
mit angewendet. Die feste Migrationsliste des Prüfstands bleibt unverändert; bricht eine neue Migration lokal, nennt der
Bericht sie als Datenbankbefund.

## Befunde der Einrichtung (09.12.2026)

* Der Prüfstand `sauberer-morgen` scheiterte zunächst **aus zwei echten Gründen**, die nichts mit dem Mac zu tun haben:
  (1) die feste Migrationsliste endete am 26.11.; `ko_quellenfassungen`, `job_defer_leaseablauf`, `titel_only`,
  `wiedervorlage_belegt`, `metrics_ein_pass`, `auth_store_hot_columns` fehlten lokal (der Produktcode rief nicht vorhandene
  Funktionen auf); (2) der Fixture kannte das amtliche DIP-Drucksachen-PDF nicht, das der PDF-Belegpfad seit #1584 lädt.
  Beides ist behoben. Die Ursachen liegen im Prüfstand selbst, nicht im Mac-Weg; ein Linux-Lauf wurde nicht
  ausgeführt, die Migrationsliste ist aber auf beiden Wegen dieselbe Konstante.

## Ergebnis des Szenariokatalogs (09.12.2026, Commit 5e4523f2 + lokale Änderungen)

| Szenario | Ergebnis | Einordnung |
| --- | --- | --- |
| `pilot-morgen-sauber` (voller simulierter Morgen) | bestanden, 5/5 | 51/51 Quellen, Lage 2 Absätze, DIP-Beleg, 3 simulierte Modellaufrufe |
| `bundestag-503-nachholung`, `db-ausfall-nacht` (DB-Ausfall 03:00 + Neustart 03:15) | bestanden | Erholung bis zur Morgenausgabe belegt |
| `quellenquittung-fremdauftrag`, `berlin-lpd-hostwechsel`, `artikelauftraege-blockierend`, `morgen-teilversorgung`, `morgenabbruch-0710`, `morgenreparatur-replay` | bestanden | vorhandene Suiten |
| `auth-cas-schreiblast` | zuerst fehlgeschlagen (Umgebung: Suite verlangte `PGPASSWORD`), nach Ergänzung bestanden | Reparatur durch die Wiederholungsfunktion bestätigt |
| `ki-fehlformat`, `ki-ratenlimit-429`, `ki-timeout`, `ki-kostenlimit` | Schlussprüfung „Morgenabrufe unvollständig“ | **Beobachtung, kein Umgebungsfehler:** ein einziger fehlgeschlagener, fehlerhafter oder abgelehnter Modellaufruf lässt den Morgen ohne Lage; innerhalb des Laufs gibt es keinen erneuten Versuch. Ob das gewollt ist, entscheidet die Produktseite; die Szenarien sind als `auswirkung-sichtbar` markiert |
| `artikel-dubletten-20261205` | **Suite veraltet** (Katalogstatus `suite-veraltet`) | `verarbeitungskern-rohbestand-test.js` ist seit #1525 (06.12.) rot (per Bisect belegt, nicht in der CI). #1525 liest den erledigten Artikelauftrag bewusst zweimal; der Test erwartet eine Lesung. Zusätzlich liefert der zweite Lauf denselben kanonischen Auftrag doppelt in `analyse`. Auswirkung siehe unabhängige Abnahme unten |
| `pilot-relevanz-vertrag` | **Suite veraltet** (`suite-veraltet`) | `pilot-e2e-vertrag-test.js` (90/97) ist seit #1238 (16.11.) rot (Bisect), nicht in der CI; die Änderung der Zuständigkeits-/Quellenbewertung hat Scores verschoben. Test wurde nicht angepasst |
| `kapazitaet-zwei-tage` | **NICHT ABSCHLIESSEND AUSGEWERTET** (`nicht-abschliessend-ausgewertet`) | Fünf Mac-Läufe, **keiner mit Ergebnis zur Kapazität.** (1) 24-Minuten-Grenze des Prüfstands (`quellen-entwicklungspruefung.js`), (2) und (3) Test-JWT nach 1 h Echtzeit abgelaufen („JWT expired“, Worker-Lauf ohne bestätigten Abschluss), jeweils mit der simulierten Uhr bei ca. 12:00 Uhr Berliner Zeit an Tag 1, (4) auf Anweisung nach ca. 30 s bewusst abgebrochen. Es liegt keine Tagesmessung vor; der Bericht enthält nur die fünf Einzelprüfungen (V8-Heapgrenze, Poolengpass, leere RSS-Antwort, Katalog, Produktleser). Die 49 `quellenabruf-zeitbudget`-Meldungen des ersten Laufs sind nicht eingeordnet. Gemessenes Tempo: ca. 1 h Echtzeit bis zum genannten simulierten Zeitpunkt. Gesamtdauer unbekannt |

## Unabhängige Codex-Abnahme (09.12.2026)

* Der unveränderte Kopf `f26c7221` bestand unter Codex den synthetischen Morgen mit 51/51 fälligen Quellen,
  Lage und Morgenbriefing samt DIP-Beleg. 3 simulierte KI-Aufrufe und 2.417 lokale REST-Anfragen. Der gezielte
  Replay der blockierten Quellenquittung bestand mit beiden Suiten.
* Die historischen Kapazitätsprotokolle zeigen vor dem ersten Tagesbericht bis zu 6.319 Crawler-Meldungen und
  122.828 Logzeilen. Beim kurzen Morgen belegen 2.417 REST-Anfragen den verbleibenden Aufwand für Plan, Claims
  und Persistenz. Der Kalender ist bereits virtuell. Der neue Adapter beschleunigt ausschließlich Warteintervalle
  bei eigenen Wiedervorlagen im Morgenslot. Der saubere Morgen hatte keinen solchen Leerlauf. Die Effektgröße für
  die lange Simulation bleibt offen. Der lokale Zeitwächter bleibt bei 24 Minuten, der Test-JWT bei einer Stunde.
* Der HIB-Wiederabruf reproduziert seit #1525 zwei identische Analyse-Referenzen mit derselben Job-ID und demselben
  Stand, zwei Abschlusslesungen und null neue Aufträge. Die Queue dedupliziert über den Idempotenzschlüssel und
  der Pflichtanalyse-Leser über die Job-ID. Damit ist ein Quittungsfehler belegt. Doppelte Modellverarbeitung ist
  in diesem Fall ausgeschlossen. Die doppelten Einträge zählen gegen das Limit von 200 Referenzen je Quittung.
  Eine tatsächliche Überschreitung ist offen. Die ursprüngliche Testassertion bleibt als Reproduktion erhalten.
* Der Prüfstand prüft die fachliche Kette bis zu den Produktlesern. Live-Quellenrechte und -erreichbarkeit, mehrere
  Mandate, Cloud-Speicher/Pooler, verwaltete Zustellung, echte Modellantworten und Browser-Login mit lokalem Tagespaket
  bleiben getrennte Nachweise. Der vorhandene Mock100-Beleg bleibt gültig für seinen dokumentierten Stand.

Der kurze vollständige [Pilottag mit späterer Tagesmeldung](pilottag-abnahme-20261210.md)
ist im Katalog als `pilottag` verfügbar. Der historische HIB-Befund bleibt oben
dokumentiert. Die beiden Rohartikel- und Versionskonfliktsuiten belegen
inzwischen die Korrektur der doppelten Referenzen.
