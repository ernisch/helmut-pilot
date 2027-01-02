# Zweitägige Pilotabnahme für das Pilotmandat

Stand 10.12.2026. Betriebszeiten in Europe/Berlin. Die Produktionsabfragen
waren lesend. Der lokale Nachweis verwendet synthetische Quellen, ein
synthetisches Bundestagsmandat, die vorhandene lokale Datenbank und
Fixture-Modellantworten. Er beginnt ohne Altaufträge. Die zweite Tagesprüfung
verwendet denselben Datenbankbestand wie die erste.

72 Befundgruppen einschließlich der Betriebsprüfungen sind unten erfasst.
Davon 11 bereits behoben, 2 in diesem Auftrag behoben, 24 erwartete
Schutzfälle, 8 regulär ausstehend und 27 ungeklärt. Zeilen aus verschiedenen
Abschnitten können dieselbe zugrunde liegende Ursache betreffen.

## Lokaler Nachweis

```bash
/usr/bin/time -p node scripts/lokal.js -- node scripts/helmut-lokal.js szenario pilottage --nur-commit
```

Der Prüfstand simuliert die Werktage 23. und 24.11.2026. Ein Quellen- und
Budgettag beginnt in der Winterzeit um 01:00 Uhr. Jedes reguläre Quellenfenster
und jeder konfigurierte Ausgabetermin wird aufgerufen. Die Wintertermine um
06:45, 06:55, 07:10 und 07:20 Uhr sind aktiv. Je Tag werden Lage, Radar und
Briefing um 07:30, 13:05 und 23:59 Uhr über den Kundenleser geprüft. Die
Abendmeldung erscheint am jeweiligen Tag mit gebundener Quelle in der Lage.
Der Morgenstand bleibt innerhalb des Tages gebunden. Der zweite Morgen erhält
ein neues Paket. Das jeweilige DIP-Original, die abgeschlossene Analyse und
der konkrete Anzeigeinhalt sind gebunden. Die Abrechnung aller Fixture-Aufrufe
wird je Budgettag geprüft. Der zweite Tag lässt die Buchungen des ersten Tags
unverändert. Kein echter Modellverbrauch.

Der Code-Commit `99b8131b` bestand 11/11 Prüfungen in **133,34 Sekunden**
realer Befehlsdauer inklusive isoliertem Checkout und Datenbank. Die
Prüfschleife dauerte 130,0 Sekunden. Ein lokaler Loopback-Versuch traf auf
die sporadische macOS-Netzsperre und wurde im bestehenden engen Rahmen
wiederholt. Kein virtueller Worker-Leerlauf. Pro Tag liefen 93
Quellenfenster und acht Ausgabe-Cron-Aufrufe, davon vier vorgesehene
Wintertermine für Kundenpakete. Je 161 aktuelle Planpositionen,
keine Planlücken und keine offenen Quellenaufträge am jeweiligen Tagesende.
Die Queue zählte 162 Quellabschlüsse am ersten, 161 am zweiten Tag.
Je Tag zwei Artikelanalysen, eine Mandatsprojektion und eine
Briefingmaterialisierung. Je Budgettag wurden vier simulierte Aufrufe
mit 832 Fixture-Mikrodollar abgerechnet. Alle sechs Kundenlesungen waren
vollständig. Der Sandbox-Prüfbeleg liegt lokal im Laufverzeichnis
`2026-12-10T00-52-11-126Z-pilottage`.

Abdeckungsquittungen weisen künftig zusätzlich aktuell fällige, erst künftig
fällige und historische Aufträge mit offenem Abrufbeleg aus. Der bisherige
Gesamtzähler, Teilstatus und alle Verwendungsregeln bleiben erhalten. Die
gezielte Reproduktion erwartete je einen fälligen, künftigen und historischen
offenen Abrufbeleg. Die Persistenzgegenprobe prüft den Wert nach Lesen der
Prozessquittung. Ein bestätigter Abruf mit fehlender Analyse bleibt als eigene
Fälligkeitslücke sichtbar. `cron-abdeckung-test.js` bestand 21/21.

Der Narrativ-Slottest blieb vor der Queue an der Klassenwache stehen.
Die Testfixture stellt nun den erwarteten lokalen Adapter bereit und prüft
den tatsächlichen Claim und den genauen Fehlergrund. Die erreichbare leere
Queue ist die Gegenprobe. 66 PASS, 0 FAIL. Die Produktionswache bleibt aktiv.

## Produktionsbestand am 10.12. um 01:41 Uhr

| Befund | Einstufung | Nachweis oder Grenze |
| --- | --- | --- |
| 46 Artikel ohne vollständigen Text | Erwartetes Schutzverhalten | Titel und Originalverweis erhalten. Die Nachabfrage fand 47 entsprechend vertagte Aufträge, davon 2 zu diesem Stichtag fällig. Die Zahl ist eine bewegliche Queue-Sicht. |
| 19 gescheiterte Artikelprüfungen, 1 heute terminal | Ungeklärter Befund | Fehlerzahl und Tagesanteil im Jobbestand bestätigt. Eingangsfehler, Modellantwort und bereits reparierte Ursachen lassen sich aus diesen Statuswerten allein nicht vollständig trennen. #1590 macht fällige Pflichtausfälle im Paket sichtbar. |
| 4 ungeklärte KI-Ausgänge | Erwartetes Schutzverhalten | Vier historische Endstände im heute aktualisierten Bestand. Kein neuer Abschluss am 10.12. und keine Wiederholung bei unklarem Versand. |
| 3 ungültige Artikelgewinnungen | Ungeklärter Befund | Vortagsbestand, nächster Termin frühestens 01:45 Uhr. Der Status allein belegt weder einen Parserdefekt noch eine verwertbare Originalfassung. |
| 2 kurze DIP-Volltextauszüge | Erwartetes Schutzverhalten | Vortagsbestand, nächster Termin frühestens 01:45 Uhr. #1581 reparierte konkrete PDF-Pfade. Ein tatsächlich zu kurzer Auszug bleibt ungültig. |
| 1 ungültiger Artikelzwischenkontext | Ungeklärter Befund | Vortagsbestand, nächste Fälligkeit 01:45 Uhr. Kein gesicherter Ausgang, aus dem sich eine Lockerung der Quellenbindung ableiten ließe. |
| 1 Bestandslesefehler | Ungeklärter Befund | Vortagsbestand, nächste Fälligkeit 01:45 Uhr. #1581 löst nur vollständig belegte Artikelbindungen, echte oder unklare Lesefehler bleiben offen. |
| 1 Quellenauftrag in Quarantäne wegen abweichendem Tagesplan | Erwartetes Schutzverhalten | Vortagsauftrag nach drei Versuchen, um 01:18:48 Uhr quarantänisiert. Seine Bindung gehört nicht zum aktuellen Manifest. Keine Wiederaufnahme oder Umetikettierung. |
| `bt-fach-petitionen-rss` zuerst gescheitert | Bereits behoben | Ein `error/unknown` und anschließend ein `ok` im Quelljournal. Der technische Grund des ersten Abrufs wurde nicht erfasst. |
| 7 anbieterbedingt vertagte Abrufe | Erwartetes Schutzverhalten | Sieben `provider-deferred/provider-limit` im Journal. Die Quellenwache begrenzt Aufrufe, der Folgezustand muss einen Abruf separat belegen. |
| 144 wartende Quellenaufträge ohne Fehler | Noch ausstehende reguläre Verarbeitung | Keiner war um 01:41 Uhr fällig. 50 weitere aktuelle Aufträge waren schon erledigt. |
| 101 wartende Artikelanalysen ohne Fehler | Noch ausstehende reguläre Verarbeitung | Spätere Momentaufnahme 97 wartend und 1 laufend. 184 erledigte Analysen im aktualisierten Bestand, 22 davon heute abgeschlossen. Die Wartenden waren fällig. Bis zum Morgenfenster weiter zu bewerten. |
| 2 aufgrund der Anbieterminutenbegrenzung wartende Abrufe | Erwartetes Schutzverhalten | Der gemeldete Bestand ist flüchtig. Das Quelljournal bestätigt Anbietervertagungen, die spätere Momentaufnahme enthält für den aktuellen Tag keinen offenen Auftrag mit diesem Fehlercode. |
| 7 als nicht mehr relevant abgeschlossene Artikel | Erwartetes Schutzverhalten | Sieben entsprechende terminale Queue-Zustände bestätigt. Das Auftragsende beweist keinen gelesenen Artikel. |
| 2 wegen überschrittenem Relevanzfenster abgeschlossene Artikel | Erwartetes Schutzverhalten | Gemeldete Untergruppe der bewussten Schließungen. Die Aggregate allein belegen keine zweite separate Gruppe. |
| 1 wartende Mandatsprojektion | Noch ausstehende reguläre Verarbeitung | Um 01:41 Uhr noch nicht fällig. |
| 1 wartende Briefingmaterialisierung | Noch ausstehende reguläre Verarbeitung | Um 01:41 Uhr noch nicht fällig. |
| Eingeschränkte Abdeckung nach erfolgreichem Hetzner-Lauf | Erwartetes Schutzverhalten | Technischer Worker-Erfolg um 01:30 Uhr mit separater Abdeckungsquittung `eingeschraenkt` um 01:33:50 Uhr. Ein abgeschlossener Lauf garantiert keine fachliche Vollversorgung. |

## Abdeckungsprüfung um 01:33:50 Uhr

Der exakte Produktionsstand war `c2d2eb00`. Ein aktives Pilotmandat, neun
nachgefragte Pakete bei 55 installierten, keine fehlende Zuordnung, kein
fehlendes Bedarfspaket und keine fehlende Planposition. Der Beleg enthält
Zahlen und Befundcodes. Er enthält keine vollständige Einzelauflistung.
Die Defizite können sich überlappen. Sie ergeben keine Summe fehlender Quellen.

| Befund | Einstufung | Einordnung |
| --- | --- | --- |
| 337 Befunde | Ungeklärter Befund | Katalog- und Stichprobenbefunde zusammen, davon 0 als Fehler und 142 als Warnungen bewertet. |
| 142 Warnungen | Ungeklärter Befund | Warnungen enthalten fehlende Belege und Abhängigkeiten, eine Warnung ergibt noch keine einzeln belegte Ursache. |
| 55 unbekannte Quellenwege | Ungeklärter Befund | Unbekannter Ist-Zustand auf angeforderten Wegen. Bedarf und aktuelle Einplanung allein belegen keine Lieferung. |
| 13 Konfigurationsabweichungen | Ungeklärter Befund | Verglichen werden URL, Methode, Parser und Legacy-ID. Prüfbelege abweichender Quellendefinitionen gelten nicht automatisch als bestätigt. |
| 146 offene Abrufbelege | Tatsächlicher Softwarefehler | Der alte Laufzähler vermischt fällige und geplante künftige Arbeit. Die Stichtagsabfrage weist 144 noch nicht fällige sowie zwei aktuelle abgeschlossene Queue-Einträge ohne passenden Abrufbeleg aus. Die Aufschlüsselung ist repariert, der Gesamtzähler bleibt erhalten. |
| 1.861 Fälligkeitslücken | Ungeklärter Befund | 2.027 betrachtete Zeilen. Sicht umfasst aktuelle Arbeit, mindestens sieben Tage Abrufhistorie und ältere offene oder gescheiterte Aufträge. Unter den historischen Zeilen waren 473 gescheiterte Abrufe, darunter 3 mit Pflichtkennzeichnung. |
| 503 verspätete Fälligkeiten | Ungeklärter Befund | Historien- und Tagesfristen im selben Zähler. Die Zahl `503` bezeichnet hier Fälligkeiten. |
| 237 nicht einzeln ausgewiesen | Erwartetes Schutzverhalten | Die Ausgabe begrenzt die Liste auf 100 und belegt die Zahl darüber hinaus. Historische Details der ausgelassenen Zeilen sind aus der Laufquittung nicht rekonstruierbar. |
| Gestörte Abrufe | Ungeklärter Befund | `abruf_gestoert`. Mindestens der heutige Petitionsabruf ist nachgeholt. Übrige historische Einzelfälle bleiben im begrenzten Quelljournal. |
| Vertagte Quellen | Erwartetes Schutzverhalten | `quelle_vertagt`. Aktuelle Anbieterlimit-Zeilen sind bestätigt. |
| Endgültige Abruffehler | Erwartetes Schutzverhalten | `abruf_endfehler`. Die Zahl umfasst historische Endlagen. Aktueller Manifestabgleich ergibt keinen fehlenden Sollweg. |
| Lückenhafte Belege | Ungeklärter Befund | `beleg_lueckenhaft`. Herkunft oder Aktualität bleibt offen, bis die konkrete Originalbindung vorliegt. |
| Fehlende Ergebnisbelege | Ungeklärter Befund | `ergebnisbeleg_fehlt`. Die Stichtagsabfrage fand zwei erledigte aktuelle Abrufe ohne bestätigten Ergebnisbeleg. Beide ohne Pflichtkennzeichen. Ihre genaue Ursache bleibt offen. |
| Nicht belegte Analysen | Ungeklärter Befund | `analyse_nicht_belegt`. Der Abruf belegt keine Analyse der gebundenen Fassung. Heute fällige Artikel werden regulär verarbeitet. |
| Nicht belegte Lagefrist | Noch ausstehende reguläre Verarbeitung | `lagefrist_nicht_belegt`. Aktueller Morgenslot erst um 06:45 Uhr. Historische fehlende Lagebelege bleiben ausgewiesen. |
| Verspätete Morgenpakete | Ungeklärter Befund | `morgenpaket_verspaetet`. Historische Ausgabeabweichung im Begutachtungsfenster. Der aktuelle Morgen war noch nicht fällig. |
| Nicht belegte Zuordnungen | Ungeklärter Befund | `zuordnung_nicht_belegt`. Das gespeicherte Paket muss die genaue Fassung enthalten. Die lokale Abendlage belegt einen separaten Lesepfad. |
| Ungeklärte Zugriffsrechte | Erwartetes Schutzverhalten | `zugriffsrechte_ungeklaert`. Keine Rechteannahme aus technischem Zugriff oder RSS allein. |
| Unvollständige Abrufinhalte | Erwartetes Schutzverhalten | `abruf_inhalt_unvollstaendig`. Teilabrufe bleiben als Teilstand ausgewiesen. |
| Quellenkonflikte beim Terminstand | Erwartetes Schutzverhalten | `terminstand_quellenkonflikt`. Abweichende Quellenaussagen werden als Konflikt quittiert. Die Tagesprobe nutzt übereinstimmende Originale. |

## Rückprüfung der Befunde vom 09.12.

Die genauen archivierten Ausgabebefunde und die früheren Reproduktionen
stehen im [Störungsabgleich](pilottag-abnahme-20261210.md).

| Befund | Einstufung | Nachweis oder Grenze |
| --- | --- | --- |
| Lage 06:45 Uhr, Budget | Ungeklärter Befund | Beide damaligen Profile meldeten `budget` vor bestätigtem Modellversand. Die vor dem Slot angelegten Buchungen binden einschließlich einer offenen Reservierung 0,599045 USD bei 2 USD Tageslimit. #1596 repariert die nachgewiesene Blockierkette. Welche Budgetwache historisch ablehnte, bleibt offen. |
| Lage 06:55 Uhr, unbekannter Fehlergrund | Ungeklärter Befund | Beide damaligen Profile meldeten `unbekannter-grund`. Die lokal reproduzierte Kette erklärt, wie der alte Code diesen Ausgang erzeugte. Der konkrete Legacy-Grund ist nicht gespeichert. |
| Morgenbriefing 07:10 und 07:20 Uhr | Bereits behoben | Alte Teilstände bestätigt. #1595 erhält die Lesbarkeit bei fehlender Lage. #1590 meldet endgültige Pflichtartikelausfälle sichtbar. Der nächste Live-Morgen bleibt als Wirkungskontrolle fällig. |
| Fünf teilweise erfolgreiche Hetzner-Läufe | Ungeklärter Befund | Fünf `partial`, 79 `success`. Der Sammelstatus enthält verschiedene Auftragsursachen. |
| Acht gescheiterte Aufträge in den fünf Läufen | Ungeklärter Befund | Acht in den Laufzählern belegt. Die Aggregation erklärt keine acht unterschiedlichen Softwarefehler. |
| 92 Anbietervertagungen | Erwartetes Schutzverhalten | 92 passende Journalzeilen vom 09.12. |
| Drei fehlerhafte Abrufe der Berliner Landesregierung | Bereits behoben | #1591 korrigiert den nachgewiesenen `hostwechsel` für die gebundene Berliner URL. Der bestätigte Nachweis ist lokal. Kein weiterer geeigneter Live-Abruf im geprüften Zeitraum. |
| Ein fehlerhafter Abruf `radar-arbeitszeit` | Bereits behoben | `unknown` um 08:01 Uhr, danach vier Anbietervertagungen und Erfolg um 08:30 Uhr. Nachholung belegt, Einzelgrund unbekannt. |
| 23 oder 20 Artikelprüfungen und 8 oder 7 ungeklärte KI-Ausgänge | Ungeklärter Befund | 23/8 ist die gemeldete ältere Sicht, 20/7 die später abgefragte Tagesfenstersicht. Kein pauschales Zurücksetzen unklarer KI-Ausgänge. |
| 430 vertagte Artikelanalysen ohne Artikeltext | Erwartetes Schutzverhalten | Gemeldeter damaliger Bestand. Die spätere Abfrage nach dem 09.12.-Fenster ergab 386 noch entsprechend wartende Zeilen. Kein Auftrag daraus war um 01:41 Uhr erneut fällig. |
| Fehlerhafte Artikelmetadaten | Ungeklärter Befund | #1581 korrigiert nachgewiesene PDF- und Bestandsfälle. Ein übrig gebliebener Metadatenstand ohne konkrete gültige Ursprungsfassung belegt keine weitere korrigierbare Ursache. |
| Abweichende Artikeldaten | Erwartetes Schutzverhalten | Abweichende Artikelversionen werden nicht als identischer Beleg angenommen und nicht automatisch gebunden. |
| Fehlende bestätigte Artikelziele | Erwartetes Schutzverhalten | Aus ungeklärtem Ziel entsteht keine bestätigte Analyse. Die Ausnahme für einen bereits vollständig gebundenen Artikel ist seit #1581 eng belegt. |
| Quellenkonflikte und Hostwechsel | Bereits behoben | Der konkrete Berliner Normalisierungsfehler ist mit #1591 repariert. Abweichende Hostbindungen und echte Terminstandkonflikte bleiben Schutzfälle. |
| Doppelte Analysebindungen in Abrufquittungen | Bereits behoben | #1596 entfernt doppelte identische Bindungen je Quittung. Bei 965 Referenzen auf 879 Jobs wurden zwei redundante Zeilen innerhalb einer Quittung belegt. Verweise aus mehreren Quittungen auf denselben Job sind zulässig. Keine zweite Analyse derselben Fassung belegt. |
| Blockierende Quellenquittungen | Bereits behoben | #1589 löst den nachgewiesenen Einfluss fremder hängender kanonischer Analysen auf die Quittung. Der frühere gezielte Abgleich erreichte 41/41. |
| Blockierung nach abgelehnter Kostenreservierung | Bereits behoben | #1596 lässt den Folgetermin nach nachgewiesenem Nichtversand wieder zu. Die Sicherung eines möglicherweise versendeten Aufrufs bleibt gebunden. |
| Fehlende oder nicht abrufbare Teilfassungen | Bereits behoben | #1595 korrigiert den Pakethash bei fehlender Lage, Leserouten lokal geprüft. |
| Fehlende Anzeige gescheiterter Pflichtanalysen | Bereits behoben | #1590 weist die ausgefallenen Analysen quellengenau aus. Die 25-Prozent-Schwelle wurde verworfen. |
| KI-Ausfälle und HTTP 503 | Bereits behoben | #1595 fängt den nachweislich vorübergehenden HTTP-503-Fall begrenzt ab. Weitere Providerstörungen bleiben möglich, Ausgänge ohne Versandbeleg bleiben gesichert. |
| Bekannter Narrativ-Slottest | Tatsächlicher Softwarefehler | Testfixture repariert. Alter Stand 65 PASS/1 FAIL. Nachweis jetzt 66 PASS/0 FAIL. |
| Gespeicherter Nachweis für Tagesmeldung in der Abendlage fehlt | Ungeklärter Befund | Zweimal lokal sichtbar. Der Abgleich verlangt ein gespeichertes, an die Originalfassung gebundenes Paket. Das unveränderte Morgenpaket kann den späteren Inhalt nicht attestieren. Die persistente Nachweislücke bleibt sichtbar. |

## Betriebsprüfung und Übergabestatus

| Prüfung | Einstufung | Nachweis oder Grenze |
| --- | --- | --- |
| Supabase-Speicher und Datenbankfehler | Ungeklärter Befund | In 887 Postgres- und PostgREST-Zeilen am 10.12. bis 01:41 Uhr und 12.455 am 09.12. keine Treffer für Speichermangel, zu viele Verbindungen, Verbindungsabbruch durch Postgres oder Statement-Timeout. 31 beziehungsweise 372 PostgREST-Zeilen meldeten den bekannten Warp-Timeout-Logtyp. Im abgefragten REST-Edge-Log waren alle 6.861 beziehungsweise 67.300 Antworten erfolgreich. Die Logstichprobe ist keine Messreihe des Speichers. [Supabase-Einordnung](https://supabase.com/kb/troubleshooting/postgrest-error-warp-server-error-thread-killed-by-timeout-manager-e6e9b1) |
| Hetzner Worker und Neustarts | Ungeklärter Befund | Bis 01:41 Uhr drei erfolgreiche und ein partieller Lauf mit Ende belegt. Der Folgelauf um 01:45 Uhr endete ebenfalls erfolgreich. Auto-Deployment-Timer aktiv, letzter Dienstabschluss erfolgreich. Die Container-Neustarthistorie ist mit dem vorhandenen Lesekonto nicht zugänglich. |
| Vercel-Funktionsfehler und Timeouts | Ungeklärter Befund | Runtime-Fehlerübersicht für das angefragte Fenster leer. Vollständigkeit historischer Logs hängt von der Aufbewahrung ab. |
| Azure und Kostenreservierungen | Erwartetes Schutzverhalten | Bis 01:41 Uhr 20 abgerechnete Analysen mit 0,184050 USD im Tagesbuch des 10.12. Am 09.12. 90 abgerechnete Aufrufe mit 0,769205 USD und eine ungeklärte Reservierung über 0,212000 USD. Das Geldbuch ist ungefroren, die Limits bleiben 2 USD je Budgettag und 60 USD gesamt. Finanziell unklare Aufrufe bleiben reserviert. |
| Warteschlangenstau oder blockierte Arbeit | Noch ausstehende reguläre Verarbeitung | 144 Zukunftsaufträge und fälliger Artikelrückstand getrennt belegt. Der Rückstand sank zwischen den lesenden Abfragen. Kein aktuelles fehlendes Manifest-Soll. |
| Fehlerquarantäne | Erwartetes Schutzverhalten | Der Vortagsfall gehört nicht zum aktuellen Manifest. Quarantäne und Originalbefund erhalten. |
| Fehlende oder verspätete Crons | Noch ausstehende reguläre Verarbeitung | Quellenintervalle 01:00, 01:15 und 01:30 belegt. Um 01:41 Uhr lagen 01:45 und die Ausgabe-Crons noch in der Zukunft. |
| Mandatszuordnungen | Erwartetes Schutzverhalten | Ein aktives Mandat, neun Bedarfspakete, null fehlende Zuordnungen laut Produktionsprüfung. |
| Unvollständige Quellenversorgung | Ungeklärter Befund | Live weiterhin eingeschränkt. Zwei aktuell nicht bestätigte Abrufe und historische Beleglücken. Eine vollständige aktuelle Versorgung lässt sich vor dem Morgenfenster nicht attestieren. |
| Fehlende oder fehlerhafte Kundenausgaben | Noch ausstehende reguläre Verarbeitung | Letzter ausgeführter Produktionsmorgen war teilweise. Zwei vollständige lokale Kundentage belegt, Live-Nachweis noch fällig. |
| Sicherheit und Mandantentrennung | Erwartetes Schutzverhalten | Queue und Quarantäne mit erzwungenem RLS und ohne Leserecht für `anon` oder `authenticated`. Im Mandatsspeicher bindet die RLS-Leseregel an die Mandats-ID. Geteilte Rohdokumente liegen getrennt. Der gezielte Mandatsneutralitätstest bestand 39/39. Das ist eine begrenzte Richtlinienprüfung. |
| Offene PRs und ältere Tests | Erwartetes Schutzverhalten | Vor Beginn war #1539 zum Production-Quellen-Replay offen und unabhängig. Gezielter Narrativ-Test korrigiert, der historische Kapazitätstest bleibt außerhalb dieses Prüfauftrags. |

Für die Übergabe fehlt der lesende Ende-zu-Ende-Beleg des nächsten regulären
Produktionsmorgens für Lage, Radar und Morgenbriefing. Zusätzlich bleiben
Quellenversorgung und Herkunftsbelege begrenzt, historische Einzelfälle sind
teilweise nicht mehr identifizierbar. Für das Berliner Hostproblem fehlt die
nächste geeignete Live-Wiederholung. In der lokalen Abendlage ist die Meldung
sichtbar, der gespeicherte Zuordnungsnachweis fehlt weiterhin.
