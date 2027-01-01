# Ursachenabnahme für das Pilotmandat

Stand 10.12.2026, Berliner Zeit. Ausgangspunkt `af76a003`, vorheriger
[Abnahmebericht mit allen 72 Befundgruppen](pilotabnahme-zwei-tage-20261210.md).
Production ausschließlich anhand vorhandener Quittungen, Kataloge, Queue- und
Kostenbelege geprüft. Die 27 offenen Gruppen sind unten in derselben Reihenfolge
nachverfolgt. Mehrere Gruppen können dieselbe Ursache beschreiben.

## Reproduzierte Reparaturen

1. **KI-Validierungsgrund beim Erstversuch.** Fünf neue Pflichtanalysen
   wurden ab 01:15 Uhr angelegt, standen bei der Nachprüfung auf unbekanntem
   CAS-Ausgang und sind anhand ihrer Rohdokumente einem `unbekannt`-Vorgang
   mit `validierung-fehlgeschlagen` zugeordnet. Zwei dieser Jobs haben einen
   direkt zugeordneten abgerechneten Aufruf im Kostenbuch. Für drei fehlt
   diese direkte monetäre Jobbindung. Die bestehende Schnittstelle hatte die
   sicheren Detailcodes auf ausdrücklich freigegebene Wiederaufnahmen
   beschränkt und beim regulären ersten Auftrag verworfen. Die fest
   erlaubten Codes bleiben jetzt am Queue-Auftrag erhalten und überdauern
   einen späteren CAS-Sperrbefund. Die Reproduktion prüft zusätzlich, dass
   beliebiger Modelltext ausgeschlossen bleibt. Die Modellsperre bleibt wirksam.
2. **Amtlicher PDF-Folgeabruf.** Ein Negativstand mit fehlendem bestätigten
   Abschluss konnte sowohl an der Einstiegskante als auch bei der zweiten
   PDF-Revision als Berechtigung für einen weiteren Abruf dienen. Beide
   Pfade verwenden jetzt die volle bestehende Belegprüfung mit ihrem jeweiligen
   Schlüssel. Synthetische Gegenprobe über den echten Beschaffungseinstieg
   mit null Netzaufrufen und null neuen Cachezeilen. Die bestätigten
   Altfehler von #1581 können weiterhin genau einmal im vorgesehenen Pfad
   repariert werden. Produktionsstichprobe belegt Altfehler dieser Klassen,
   keinen aktuell beschädigten Negativabschluss.
3. **Amtliche Direktabrufe in der Abdeckung.** DIP und fünf
   Bundestagsterminwege haben aktuelle native Abrufquittungen, ihre Adapter
   erzeugen keine generischen Crawl-Messungen. Der Abgleich berücksichtigt
   diese bereits bestätigten Quittungen jetzt bei unbekanntem technischem
   Abrufstatus. Anerkannt wird die jüngste fällige, an den aktuellen Plan
   und die derzeit berechtigte Quelle gebundene Quittung, wenn Auftrag und
   Beleg bis zum Stichtag abgeschlossen sind. Ein späterer fälliger Ausfall
   bleibt sichtbar. Ein fehlender Inhalts- oder Ausgabebeleg lässt den
   Gesamtstatus eingeschränkt. Gezielte Gegenproben umfassen einen unzulässigen
   Abrufweg, einen erst nach dem Stichtag abgeschlossenen Job und ein fehlendes
   Paket bei bereits vorhandenem Quelleninhalt.
4. **PDF-Altfehler im Einstieg.** Bei fünf aktuell fälligen Pflichtartikeln
   meldete die reguläre Verarbeitung um 03:01 Uhr erneut denselben
   PDF-Fehler. Der gezielte Cacheabgleich ergab drei `gewinnung-ungueltig`
   und zwei `dip-volltext-auszug-zu-kurz` im Einstiegsschlüssel. Beide
   PDF-Folgeschlüssel waren in allen fünf Fällen unbelegt. Der alte
   Revisionspfad betrachtete nur PDF-v1. Der Einstieg darf nun bei einem
   bestätigten Altfehler und fehlendem PDF-v1 direkt die bestehende einmalige
   Revision 2 verwenden. Ein vorhandener offener, positiver oder anders
   begründet negativer PDF-v1-Stand hat Vorrang. Ein ausgeschalteter
   PDF-Parser verbraucht die Revision nicht. Die Gegenproben bewahren Altstand,
   Originalabrufgrenze und alle Berechtigungen.

## 27 zuvor ungeklärte Befundgruppen

| Nr. | Gruppe | Ergebnis der Vertiefung |
| --- | --- | --- |
| 1 | 19 Artikelprüfungen, 1 am 10.12. terminal | Alle 19 tragen `skipped-failed`, der ursprüngliche Validatorcode fehlt in diesen Altständen. Eine automatische Wiederholung ist gesperrt. Die heutige Diagnosekorrektur erhält künftig den Erstgrund. |
| 2 | Drei ungültige Artikelgewinne | Alle drei amtliche Bundestags-Blob-PDFs, ursprüngliche Claims 04.–05.12., vor #1581. Die Fälle sind in aktuellen Pflichtquittungen gebunden. Um 03:01 Uhr nochmals aufgegriffen. Der Fehler liegt im Einstieg, beide vorhandenen PDF-Revisionen waren unbenutzt. Der fehlende Übergang aus dem Einstieg ist lokal repariert. |
| 3 | Artikelzwischenkontext | Pflichtquittung des Tages, Erstclaim 03.12., alte Fehlerspur. Kein gültiger Kontextnachweis. Ein verborgener oder ungültiger Auszug bleibt ausgeschlossen. |
| 4 | Bestandslesefehler | Pflichtquittung des Tages, Erstclaim 03.12. Genau ein gebundener Vorgang mit Zustand `failed`. Der durch #1581 behobene Konfliktpfad setzt einen als `complete` bestätigten Vorgang voraus. Diese Ausnahme greift für den vorliegenden Bestand nicht. |
| 5 | 337 beziehungsweise 338 Befunde | 338 am 10.12. um 02:33:42 Uhr auf `af76a003`. 338 = 143 Warnungen und 195 Hinweise. Die Auswertung begrenzt die Detailliste auf 100 und meldet 238 ausgelassene Befunde. Die Laufquittung speichert Zähler und ausgewählte Befundcodes. Die historischen Einzelzeilen sind daraus nicht rekonstruierbar. |
| 6 | 142 beziehungsweise 143 Warnungen | Weitere Warnung zwischen zwei Stichproben verifiziert. Alte und neue Warnungen bleiben im jeweiligen Lauf erhalten. Abgerufene Katalog- und Inhaltsdaten ändern sich zwischen den Messzeitpunkten. |
| 7 | 55 beziehungsweise 53 unbekannte Wege | Für die 02:33-Probe 186 Katalog- und 8 dynamische Quellidentitäten im Tagesplan. Sechs Katalogwege haben auch in 14 Tagen keinerlei generische Crawl-Zeile, aber eine exakt gebundene aktuelle Direktquittung. Null weitere geplante Identitäten mit einem Erfolg außerhalb der jüngsten 1.000 Zeilen und ganz ohne Zeile in der Probe. Ein dynamischer Weg ohne belegte Beobachtung bleibt offen. |
| 8 | 13 Konfigurationsabweichungen | Acht eingeplante Bundes-Ausschusssuchen ändern den Suchausdruck bei gleichem Endpunkt und gleicher Domainbindung. Die übrigen fünf Wege gehören zu Berlin oder Brandenburg und stehen außerhalb des heutigen Pilotplans. Abweichungen betreffen URL, Methode oder Parser. Alle Legacy-IDs stimmen überein. Für die geänderten Definitionen gilt der alte Prüfbeleg nicht automatisch. |
| 9 | 1.861 beziehungsweise 1.865 Fälligkeitslücken | 2.027 betrachtete Zeilen in der 02:33-Probe. 140 aktuell noch nicht fällige offene Abrufe, null aktuell fällige offene Abrufe, 573 historische offene Abrufbelege. Die 1.865 enthalten außerdem Analyse-, Ausgabebindungs- und historische Fristlücken. |
| 10 | 503 verspätete Fälligkeiten | Zahl im Verlauf unverändert. Historische und aktuelle Fristen teilen sich den Zähler. Der gespeicherte Gesamtzähler enthält keine vollständige Einzelauflistung. |
| 11 | Gestörte Abrufe | Aktuelle Quelltelemetrie enthält einen Fehler ohne tieferen Code beim Petitionsweg. Ein späterer Erfolg belegt die Nachholung. Sieben Providervertagungen für sechs Quellen haben den Grund `provider-limit`. |
| 12 | Lückenhafte Belege | Unvollständige Quellenfelder bleiben Eintragslücken. Der Nachweis eines HTTP-Erfolgs und die neue Bestätigung von Direktabrufen ersetzen keine gültige Originalfassung. |
| 13 | Fehlende Ergebnisbelege | Zwei optionale aktuelle Altbefunde um 01:41 Uhr. Um 02:33:42 Uhr lag kein aktuell fälliger offener Abrufbeleg vor. Die gespeicherten Summen erklären den Einzelgrund der alten beiden Einträge nicht. |
| 14 | Nicht belegte Analysen | Sieben historisch vorbelastete Aufträge sowie neun offene oder terminale KI-Sperrfälle sind an aktuelle Pflichtquittungen gebunden. Darunter sind fünf neue Validatorfälle. Vier ältere KI-Sperren stammen aus 08./09.12. Der Beleg eines Abrufs bleibt vom Beleg einer Analyse getrennt. |
| 15 | Verspätete Morgenpakete | Der 09.12. lieferte `partial` um 07:10 und 07:20 Uhr. Der Live-Folgetest ist erst im heutigen Morgenfenster fällig. Alte Zeitbelege bleiben unverändert. |
| 16 | Nicht belegte Zuordnungen | Der Abgleich prüft Fassung, Mandat und quittiertes Paket. Der Reproduktionstest trennt eine technisch und inhaltlich erfolgreiche Direktquelle von ihrer fehlenden Produktausgabe. Die Einschränkung bleibt in Admin und Cron erhalten. |
| 17 | Lage um 06:45 Uhr meldete Budget | 47 vor dem Slot angelegte Buchungen binden einschließlich einer offenen Reservierung 0,599045 USD bei 2 USD Tageslimit. Die ablehnende konkrete Wache ist im damaligen Lauf nicht ausgewiesen. #1596 sichert die folgende Freigabe nur bei belegtem Nichtversand ab. |
| 18 | Lage um 06:55 Uhr mit unbekanntem Grund | Der damalige Lauf führt nur `unbekannter-grund`. Die durch #1596 korrigierte Kette vom unbenutzten Startbeleg bis zum blockierten Folgeslot wurde lokal reproduziert. Welcher alte Zweig tatsächlich eintrat, ist historisch nicht gespeichert. |
| 19 | Fünf teilweise erfolgreiche Hetzner-Läufe | Am 09.12. um 02:45, 03:00, 07:45, 08:15 und 08:30 Uhr auf `e482e5cc`. Der Laufgrund lautet jeweils endgültig gescheiterte Aufträge. |
| 20 | Acht gescheiterte Jobs in diesen Läufen | In den fünf Laufzeilen 2, 1, 1, 3 und 1. Ihre Sammelquittung enthält keinen vollständigen jobbezogenen Ursachenabgleich. |
| 21 | 23/8 gegenüber 20/7 | Historischer Meldestand und späterer Tagesfenster-Ausschnitt bleiben erhalten. Im heutigen aktualisierten Bestand getrennt 19 alte Prüfungen, vier historisch unbekannte und fünf neue auf Validierung eingegrenzte Ausgänge. |
| 22 | Fehlerhafte Metadaten | Der alte #1581-Fix und die exakte Herkunftsbindung gelten. Quellmetadaten ohne gesicherte Originalfassung belegen kein zusätzliches Parserproblem. |
| 23 | Späte Tagesmeldung ohne gespeicherten Ausgabenachweis | Die lokale Abendansicht zeigt die am Tag neu belegte Meldung. Das Morgenpaket bleibt die quittierte Morgenfassung. Der dynamische Tagesleser liefert für diese spätere Ausgabe keinen gespeicherten Beleg. Die Einschränkung bleibt offen. |
| 24 | Supabase-Speicher und Datenbank | Die geprüften Postgres-Logs enthalten weder OOM noch Statement-Timeout. 31 bekannte Warp-Logzeilen und 6.861 erfolgreiche REST-Zeilen bis 01:41 Uhr. Der Zeitraum am 09.12. zeigt 372 solche Warp-Zeilen bei 67.300 erfolgreichen REST-Zeilen. Die historischen Logs enthalten keine vollständige Speicher-Messreihe. [Supabase-Einordnung](https://supabase.com/kb/troubleshooting/postgrest-error-warp-server-error-thread-killed-by-timeout-manager-e6e9b1) |
| 25 | Hetzner Worker und Neustarts | Reguläre Läufe 02:30 und 02:45 Uhr auf `af76a003` mit 13 beziehungsweise 12 verarbeiteten Jobs und je null Fehlern. Die Container-Neustarthistorie ist mit dem vorhandenen Lesekonto nicht verfügbar. |
| 26 | Vercel-Funktionsfehler und Timeouts | Die Runtime-Fehlerübersicht für die Production-Nacht war leer. Retentionsgrenze und aggregierte Laufquittungen begrenzen die Aussage über Einzelanfragen. |
| 27 | Unvollständige Quellenversorgung | Ein aktives Mandat, neun angeforderte Pakete, null fehlende Planpositionen. Die Versorgung bleibt fachlich eingeschränkt. Technisch bestätigte Pflichtabrufe belegen keine vollständige Analyse und keine auslieferbare Morgenfassung. |

## Weitere Betriebs- und Schutzbefunde

- Azure-Kostenbuch am 10.12. bei der frühen Folgeabfrage mit 80 abgerechneten
  Aufrufen und 0,687730 USD. Für 09.12. 90 abgerechnete Aufrufe mit 0,769205 USD
  und eine offene Reservierung über 0,212000 USD. Buchungen und Limits erhalten.
- Zwei bisherige DIP-Auszugfehler sind ebenfalls Bundestags-Blob-PDFs aus
  dem vor #1581 beanspruchten Bestand, an aktuelle Pflichtquittungen
  gebunden und durch den fehlenden Revisionsübergang betroffen. Der
  vorgesehene Revisionsweg bewahrt die alten Negativstände.
- Alter Vortagsauftrag nach drei Versuchen in Quarantäne, ohne Bindung im
  aktuellen Manifest. Rechteprüfungen und externe Anbietergrenzen bleiben wirksam.
- Relevanztest im Altvertrag 90/97, aktueller Mandatsbezugstest 28/28,
  Mandatsneutralität 39/39 und Rohartikel-Dublettenabgleich 11/11 aus der
  vorherigen gezielten Abnahme. Keine Anpassung der alten Qualitätswerte.
- #1539 betrifft einen separaten, offenen Livequellen-Replay. Kein Replay,
  kein zusätzlicher Modelllauf und keine neue Production-Konfiguration.
- Der geschützte Nachweis lieferte mit der dokumentierten Publikationsbindung
  HTTP 200. Der reguläre Leser meldete um 03:00 Uhr `tagespaket-fehlt`, die
  gespeicherte Abfrage für den 10.12. `briefing-nicht-gespeichert`. Beides liegt
  vor dem regulären Morgenfenster. Der Versuch ohne Publikationsbindung wurde
  wie vorgesehen mit HTTP 503 abgewiesen. Die Datumsabfrage für den 09.12.
  liefert bei aktiver Publikationssperre den aktuell neu gelesenen Zustand,
  daher stützt sich die historische Ausgabebilanz auf die Prozessquittungen.

## Abnahme auf dem Mac

- 33/33 PDF-Beschaffung, 41/41 Queue-Inhaltsversorgung, 18/18
  Betriebsabdeckung, 24/24 Fälligkeit, 21/21 Cron-Abdeckung und 33/33 Basisabdeckung.
- Unabhängige Freigabe der Abdeckung am Code-Commit `2a5eeceb`. Sieben zusätzliche
  integrierte Gegenproben umfassen Stichtag, Freigabe, Terminkonflikt, Manifest,
  fremde Queue-Bindung und fehlende Ausgabe. Artikel-Wiedergewinnung 10/10 und
  Artikel-Abseits 8/8 unabhängig bestanden. Der vollständige PDF-Diff auf
  `c773a7ed` ist unabhängig freigegeben. Die Gegenproben betreffen offene,
  fertige und nicht revidierbare PDF-v1-Stände sowie PDF-Verarbeitung aus/an.
- Zwei reguläre Pilottage auf einer leeren Startdatenbank am Code-Commit
  `c773a7ed`, 11/11 belegt, **122,15 Sekunden reale Befehlsdauer**. 93
  Quellenfenster und drei Kundenlesungen je Tag, frisches DIP-PDF und
  vollständige Lage, Radar und Briefing. Acht simulierte KI-Aufrufe, 0 USD,
  eigener Budgettag je Tag, kein virtueller Leerlauf. Lokaler Bericht unter
  `.helmut-lokal/berichte/2026-12-10T02-08-25-688Z-pilottage`. Die erste
  Ausführung desselben Kopfs stoppte vor Beginn der Tagesprüfung mit
  `Isoliertes PostgREST nicht bereit (1)`. Der Neustart des isolierten
  Prüfclusters ermöglichte die erfolgreiche Wiederholung.

## Lage-Quellenreferenzen am 10.12.2026

Die Produktionsquittungen auf `66433fb7` melden um 06:45:44 und 06:55:44 Uhr
`ai-text-source-reference`. Im Zeitfenster lag ein gespeicherter Entwurf von
06:45:47 Uhr mit zwei Absätzen vor. Eine der beiden angegebenen
Vorgangskennungen existierte beim lesenden Abgleich im Wissensbestand.
Es gab im selben Fenster keinen zweiten Entwurf und keinen Prüfstart.
Die Quittungen um 07:10 und 07:20 Uhr melden jeweils
`morgenversorgung-unvollstaendig`. Die exakte historische Liste der dem Modell
angebotenen Dokumente ist in diesen Belegen nicht enthalten.

Der Betriebsentwurf verlangte zwei voneinander unabhängige Freitextkennungen
für dasselbe Dokument. Im lokalen Azure-Transport reproduzierte eine
nicht angebotene Vorgangskennung den gespeicherten Fehlercode. Der gezielte
Gegentest war vor der Korrektur rot. Der Generator gibt jetzt für die Lage
und ihre einmalige Ergänzung nur die angebotenen Dokumentkennungen als Auswahl
vor. HELMUT ordnet der gewählten Quelle den gebundenen Vorgang zu. Fremde
Kennungen sowie widersprüchliche Paare bleiben gesperrt. Die unabhängige
Prüfstufe für belegte Aussagen und Mandatsbezug entscheidet weiterhin
über die Ausgabe. Die reservierten Kosten und die einmaligen Phasen gelten
auch für verworfene Entwürfe. Bei einer mehrdeutigen Eingabe vor Versand
erlaubt der interne Nichtversandbeleg, den unbenutzten Start zu lösen.
Der gespeicherte Entwurf vom 10.12. bleibt
erhalten. Die Korrektur wirkt beim nächsten neuen Entwurf.

Lokal über `scripts/lokal.js` bestanden: 10/10 Betriebsgruppen, 10/10
Ergänzungsgruppen, 2/2 Azure-Kostenvertragsfälle für die Ergänzung und
12/12 kombinierte Morgen-Störfälle und 17/17 Verarbeitungsbelegprüfungen.
Die Dokumentbindungsprüfung ist grün.
Der lokale Nachweis verwendet synthetische Quellen und Modellantworten.
Es fallen 0 USD an. Der reguläre Folgelauf bleibt der gesonderte
Live-Nachweis für echte Modellantworten, Quellenversorgung und Kundenausgabe.
Azure dokumentiert die Unterstützung für Enum im strikten Schema.
[Azure OpenAI Structured Outputs](https://learn.microsoft.com/en-us/azure/ai-services/openai/how-to/structured-outputs)

## Lesender Folgeabgleich am 10.12.2026 nach dem Azure-Nachweis

- Die Produktionsquittung um 12:15:25 Uhr auf `2d3fd366` führt 338 Befunde,
  darunter 143 Warnungen und 238 ausgelassene Einzelzeilen, 34 unbekannte Wege
  und 13 Konfigurationsabweichungen. Der Tagesplan ist für das aktive Mandat
  vollständig. Zum Stichtag waren null fällige Abrufbelege offen, 86 zukünftige
  und 573 historische. 1.919 Fälligkeitslücken und 504 verspätete Fälligkeiten
  enthalten auch Analyse-, Ausgabe- und historische Fristbefunde. Die
  Einzelhistorie der ausgelassenen Befunde ist aus der Quittung nicht ableitbar.
- Die produktive Lage scheiterte um 06:45 und 06:55 Uhr auf `66433fb7`, das
  Morgenbriefing blieb um 07:10 und 07:20 Uhr `partial`. Der danach integrierte
  Quellenreferenz-Fix und der [bestandene synthetische Azure-Morgen](lokale-produktionsumgebung-20261209.md#optionaler-azure-morgen)
  belegen die Korrektur lokal. Der vollständige reguläre Produktionsmorgen
  mit dem neuen Code bleibt ein eigener Betriebsnachweis.
- Unter den heute aktualisierten Artikeljobs lagen 24 terminale
  Artikelprüfungen und 11 durch CAS gesperrte Modellausgänge vor. Zwei der
  terminalen Prüfungen bewahren den neuen Detailcode `quellenbeleg-parteien`.
  Die unbelegte Parteibeteiligung bleibt gesperrt. Die genaue Rohantwort ist
  aus den erhaltenen Quittungen nicht rekonstruierbar. Der Wartestand hatte
  877 Titel-ohne-Artikeltext-Fälle, drei gebundene hib-Datumsfehler, eine
  Pressemitteilung mit Layoutfehler und einen bestandsgesperrten Vorgang.
  Bei letzterem ist ein alter `pending`-Vorgang belegt. Ein belastbarer
  abgeschlossener Bestand oder eine genauere heutige Fehlerursache fehlt.
- Drei heutige hib-Wartestände lesen exakt die Negativbelege vom 03.12.
  (`artikeldatum-abweichend`). Der aktuelle Parser gewinnt aus den drei
  identischen öffentlichen Artikeladressen den amtlichen Kalendertag auch bei
  fehlendem `published_at`. Ein früherer Antwortkörper fehlt im Cache. Ein
  gleichfalls am 03.12. gespeicherter Negativbeleg einer Pressemitteilung ist
  mit dem aktuellen Original als Parserfehler reproduziert. [#1606](https://github.com/ernisch/helmut-pilot/pull/1606)
  erhält die sichtbare amtliche Liste und bewahrt Titel-, Datums-, Rechte-
  und Herkunftsprüfung. Beide Altbefundarten haben keinen Originalzeiger.
  Die Korrektur setzt diese bestätigten Altbelege nicht zurück.
- 108 heutige Abrufquittungen mit 763 Artikelreferenzen enthielten keine
  doppelten Bindungen in einer Quittung und keine widersprüchlichen Rohfassungen
  oder Doppeljobs. Aktuelle Abrufstörungen sind Anbietervertagungen und ein
  um 01:18 Uhr nachgeholter Petitionsabruf. `radar-arbeitszeit` wurde am 09.12.
  um 08:30 Uhr erfolgreich nachgeholt. Für den korrigierten Berliner Hostweg
  fehlt ein erneuter gebundener Produktionsabruf. Der zuletzt belegte
  Terminkonflikt betrifft den Ausschuss Arbeit und Soziales am 05.12.
  Rechtevorbehalte und Konflikte bleiben sichtbare Einschränkungen.
- Vercels Fehlerübersicht meldete im gelesenen Tagesfenster keine
  Runtime-Fehler. Supabase wies 222 PostgREST-Warp-Timeoutmeldungen aus.
  Im gleichen Fenster ergaben 6.343 Postgres-Logzeilen keinen OOM-Befund
  und keinen Statement-Timeout. Die aggregierten Daten erlauben keine
  sichere Zuordnung zum offenen Bestandslesefehler.
