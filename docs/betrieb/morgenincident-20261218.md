# Produktionsmorgen am 18.12.2026

Alle Zeitangaben sind Berliner Zeit. Die Befunde stammen aus gezielten Nur-Lese-Abfragen in Supabase zu Laufquittungen, Paketversionen, Aufträgen, Quelldokumenten, Vorgangsbindungen und Reservierungen. Die kurzen Kennungen sind Korrelationen der Datenbank-IDs. Produktionszeilen wurden nicht verändert.

## Lauf und Auslieferung

| Zeit | Primärbeleg | Befund |
|---|---|---|
| 06:45:00–06:45:37 | `process_runs` und Lagezeile | Lage `partial`. |
| 06:55:00–06:55:11 | `process_runs` | Zweiter Lagelauf `partial`. |
| 07:10:00–07:10:20 | `process_runs`, Paket und dessen Quittung | Lauf `partial`. Das Paket um 07:10:18 hatte keinen Tagesanlass, 13 Informationslücken und 20 Artikellücken. Seine exakt gebundene Quittung um 07:10:19 hieß trotzdem `erfolg`. |
| 07:20:00–07:20:18 | `process_runs`, Paket- und Quittungskette | Lauf `partial`, ohne weitere sichtbare Paketfassung. |
| 07:48:55–07:48:56 | Paket und Quittung `ausloeser=nachlauf` | Die gebundene Fassung hatte 12 Informationslücken und 20 Artikellücken. Die Quittung hieß erneut `erfolg`. Gegenüber 07:10 änderte sich am Briefing ausschließlich die Versorgungsangabe. Der übrige priorisierte Briefingstand, Radar und Lageansicht blieben identisch. |

Die beiden Paketfassungen enthielten je 66 Einträge im Briefingbestand und 11 Lagekarten. In der sichtbaren Tagespriorität gab es keinen Hauptvorgang und keine weiteren Vorgänge. Das Radar war `stale`. Die Prüfung im gespeicherten Paket führte `quellenversorgung-unvollstaendig` und `briefing-ohne-tagesanlass`. Quelle und Aussage bleiben auf die geprüften Zeilen begrenzt. Ein Live-Browserbild des damaligen Moments liegt nicht vor.

## Warum der Tagesanlass fehlt

Beide Fassungen tragen `empty/gap` mit der Meldung „Abdeckung des Morgenbriefings offen“. Diese Meldung entsteht in `buildCurrentHelmutState`, wenn nach Quellen-, Auswahl- und Tagesauftragsprüfung keine Kandidaten übrig sind und Informationslücken vorliegen. Bereits die erste abrufbare gespeicherte Fassung hatte eine leere Tagespriorität. Der Paketnachzug hat nur die Versorgung aktualisiert. Der konkrete Fehler liegt in den beiden Veröffentlichungspfaden. Der Morgenlauf nahm eine bestätigte Speicherung als Erfolg, der Nachzug schrieb auch für seinen eigenen Teilstandzweig `erfolg`. Der bestehende CAS prüfte die Paketbindung und ließ den inhaltlichen Widerspruch passieren.

Die Belege zeigen, dass der gespeicherte Tagesanlass weder beim Nachzug noch durch die Oberfläche entfernt wurde. Welche Kandidaten ohne Modell- oder Artikelprüfungsfehler zugelassen worden wären, ist ohne die damaligen Eingaben und verworfenen Antworten offen. Die Crawl-Läufe sind mit `c181000d0184` belegt, die Lage- und Morgenläufe mit `abdeab012ef2`. Der Datenbankbefund geht der Kundenansicht voraus.

## Auftrags- und Artikelspur

Abgrenzung ist `document_understanding` mit `freshness_window=2026-12-18T00Z` und einer der beiden gemeldeten Fehlerfamilien. In dieser Abgrenzung stehen sieben Modellkennungen und zehn Artikelprüfungen, davon neun vor der Nachholung terminal. Der Einzelbeleg für die gemeldete Auswahl von sieben Artikelprüfungen fehlt. Die Tabelle enthält alle auffindbaren Fälle dieser Abgrenzung. Sie ist nach Fehlerfamilie und erstem Auftragsbeginn geordnet. Jeder Auftragsdatensatz referenziert ein Dokument und verzeichnet drei Auftragsversuche. Das bedeutet keine drei Modellaufrufe.

| Auftrag · Artikel | Quellentyp | Publiziert · abgerufen | Auftragsbeginn – Ende | Belegte Fehlerklasse und Prüfspur |
|---|---|---|---|---|
| `d231f11dd3` · `2d8c1dca2a` | Ausschuss | offen · 18.12. 01:17:21 | 02:01:14–02:45:17 | Control. CAS-Sperre. Verbundener Vorgang mit älterem Validierungsfehler vom 16.12. |
| `fdbd2bc095` · `e34e63cb4b` | amtlich | 17.12. 01:00:00 · 18.12. 01:17:53 | 02:02:05–02:45:12 | Control. CAS-Sperre. Gemeinsamer Vorgang mit älterem Validierungsfehler vom 17.12. |
| `fba9ff5bb3` · `499f688054` | amtlich | 17.12. 01:00:00 · 18.12. 01:17:53 | 02:02:40–02:45:14 | Control. Dieselbe Vorgangssperre wie `fdbd2bc095`. |
| `936276aa94` · `98f044700b` | amtlich | 17.12. 01:00:00 · 18.12. 01:17:53 | 02:15:35–02:45:20 | Control. Dieselbe Vorgangssperre wie `fdbd2bc095`. |
| `e09f64d355` · `aec324514f` | amtlich | 17.12. 01:00:00 · 18.12. 01:17:53 | 02:16:07–02:45:23 | Control. Dieselbe Vorgangssperre wie `fdbd2bc095`. |
| `b42a608f03` · `aeec9277a3` | Medien | 18.12. 01:13:19 · 18.12. 01:18:32 | 06:00:17–08:15:33 | Control. CAS-Sperre. Verbundener Vorgang mit Validierungsfehler vom 03.12. Früherer Auftragsgrund `analyse-wartet-auf-tagesbetrieb`. |
| `8ffb4e1362` · `b4d9de0882` | Medien | 17.12. 15:40:59 · 18.12. 01:18:37 | 07:31:46–08:15:31 | Control. Dieselbe Vorgangssperre wie `b42a608f03`. |
| `8f2d0c1b17` · `39c323fdc6` | Bundestag | 17.12. 12:40:24 · 17.12. 17:30:16 | 01:30:21–02:32:55 | Control. `skipped-failed`, verbundener Vorgang geparkt. Validierungsfehler vom Vorabend, Einzelcode fehlt. |
| `af575c277e` · `a6e1286adb` | Bundestag | 17.12. 16:45:24 · 17.12. 17:30:16 | 01:30:22–02:32:54 | Control. `skipped-failed`, verbundener Vorgang geparkt. Validierungsfehler vom Vorabend, Einzelcode fehlt. |
| `2fb69c50d6` · `ccd5714ba5` | Bundestag | 17.12. 12:40:24 · 17.12. 17:30:16 | 01:30:23–02:32:49 | Control. `skipped-failed`, verbundener Vorgang geparkt. Validierungsfehler vom Vorabend, Einzelcode fehlt. |
| `cd4bb03242` · `36530b4b2a` | Ausschuss | offen · 18.12. 01:03:37 | 01:46:12–02:32:50 | Sonstiges, Inhaltsprüfung. Modellantwort verworfen, `quellenbeleg-ausschuesse`. |
| `ab28424c8e` · `dbfe1f0215` | Ausschuss | offen · 18.12. 01:15:35 | 01:47:44–02:32:51 | Sonstiges, Validierung. Modellantwort verworfen. Einzelcode fehlt. |
| `c91a5a8f13` · `daf1a116b3` | Ausschuss | offen · 18.12. 01:15:35 | 01:48:17–02:45:18 | Sonstiges, Inhaltsprüfung. Modellantwort verworfen, `quellenbeleg-ausschuesse`. Früherer Auftragsgrund `artikelkontext-offen`. |
| `72d99206f7` · `d1e01cb55d` | Ausschuss | offen · 18.12. 01:15:35 | 01:48:18–02:45:24 | Sonstiges, Validierung. Modellantwort verworfen. Einzelcode fehlt. Früherer Auftragsgrund `artikelkontext-offen`. |
| `f389eba578` · `07736310e4` | Ausschuss | offen · 18.12. 01:17:21 | 02:00:56–02:45:21 | Sonstiges, Validierung. Modellantwort verworfen. Einzelcode fehlt. |
| `61410a201a` · `39fb6c7d47` | amtlich | 16.12. 15:38:36 · 18.12. 01:18:13 | 02:30:56–02:45:16 | Sonstiges, Validierung. Modellantwort verworfen. Einzelcode fehlt. |
| `be201ec8a1` · `e253405e81` | Partei | 17.12. 13:46:15 · 18.12. 07:30:43 | 08:02:38–08:30:29 | Control. `skipped-failed`, CAS-Grund `validierung-fehlgeschlagen` um 08:02:52. Früherer Grund `analyse-slotrest-erschoepft`. Terminal nach der Nachholung. |

Keiner der verknüpften Vorgänge stand um 07:48 in den 66 gespeicherten Briefing-Einträgen oder den 11 Lagekarten. Welche fachliche Auswahlregel pro Fall gegriffen hätte, ist nicht dokumentiert. Bei den sieben Modellkennungen belegen die Auftragszeilen die Sperre und die zugeordneten Vorgänge deren ältere Validierungsstände. Der Einzelbeleg, welche Antwort die jeweilige Vorgangssperre ursprünglich erzeugte, fehlt.

## Replay und verbleibende Nachweise

Die Dokumentzeilen enthalten Metadaten. Das Feld `raw` enthält bei diesen Fällen Abrufherkunft, bei vier Dokumenten zusätzlich Parlamentsdatenherkunft. Das ist kein gespeicherter Original- oder Prompttext. Die tatsächliche Eingabefassung, die Reihenfolge innerhalb der Modellaufrufe, Promptparameter, Providerantworten und Einzelversionen sind damit nicht exakt wiederherstellbar. Aus Rollen und Quellencodes lässt sich weder ein Prompt- noch ein Modellfehler ableiten. Die Anbieterroute im Betriebsvertrag ist kein Beleg für einen einzelnen Aufruf. Es wurden keine Artikeltexte, Antworten oder personenbezogenen Inhalte ins Repository übernommen. Hetzner-SSH über den vorgesehenen Lesezugang wurde mit `Permission denied` abgewiesen.

Der Offline-Test [morgenincident-20261218-test.js](../../scripts/morgenincident-20261218-test.js) verwendet die belegten Zeit- und Zustandsübergänge mit synthetischen Inhalten. Er prüft alte falsche Erfolgsbelege beim Lesen, die atomare Ablehnung einer neuen Erfolgsquittung, die automatische Nachholung als `incomplete` und die Sichtbarkeit geprüfter Absätze. Ein zweiter Fall prüft bestätigte Ruhelage sowie das Gate bei fehlendem sichtbaren Vorgang. Der Test ist im Schnellkern und im konservativen Standardlauf. Für einen Replay der tatsächlichen Artikel fehlen die damaligen Originalfassungen und Antworten.

Die Teilquittung bindet weiterhin die gespeicherte Version. Sie nutzt ein eigenes Bindungsfeld, damit der vorige Release beim Rückrollen geprüfte Inhalte als ungebundenen Teilstand lesen kann. Die bestehende Betriebsübersicht und die Laufprotokolle weisen Teilversorgung aus. Die planmäßige, beschränkte Nachholung bleibt zuständig. Für unklare Modellaufrufe bleiben die vorhandenen Reservierungen und Sperren bindend.

## Nachkontrolle um 11:15 Uhr

Der erste reguläre Quellenlauf auf `a101676f` schloss seine Queue ab. Die gesonderte Abdeckung meldete weiterhin Teilversorgung mit 14 fälligen offenen Abrufbelegen. In Supabase waren das Paket um 07:48:55 und seine alte `erfolg`-Quittung um 07:48:56 noch unverändert. Ohne neuere Fassung korrigierte der Nachzug die bestehende Erfolgsquittung nicht. Der Regressionstest enthält jetzt auch die bedingte Berichtigung dieser exakt gebundenen Quittung. Sie bewahrt Paket und Vorgängerquittung. Eine nachweislich verbesserte Fassung hat Vorrang.

In der angemeldeten App war das Briefing vorläufig. Die Lage zeigte elf Karten. Ein geprüfter Detailvorgang führte zu einem erreichbaren Original des Bundestags. Das Radar zeigte eine Quelle vom 18. Dezember und kennzeichnete die Abdeckung als teilweise.

## Ursachenabgleich zum Quellenfenster um 12:00 Uhr

Die Quellenabdeckung quittierte um 12:00:41 Uhr 15 fällige offene Abrufbelege. Der Abgleich verbindet Tagesmanifest, Fälligkeit, Abrufquittung und Fehlerauftrag. Alle zehn Teilquittungen belegen Rohfassungen. Der DIP-Auftrag und die neun RSS-Aufträge wurden abgeschlossen. Jeder der neun RSS-Aufträge hatte genau eine Feed-Adresse. Der Code setzt in diesem Fall `teilweise`, wenn mindestens eine Artikelfassung den Eingangsvertrag nicht bestanden hat. Die Teilquittungen enthielten bis dahin keinen Verweis auf die abgewiesenen Fassungsschlüssel und Jobs.

| Auftrag | Quellenweg | Befund des gespeicherten Zustands |
|---|---|---|
| `2a2fb32f` | Bundestag, Wahlprüfung und Geschäftsordnung | 15 Rohfassungen, zwei gebundene Fehleraufträge zur Quellenfassung. |
| `9e0b3416` | DIP | Elf Rohfassungen. Im selben Auftragsabschluss entstand ein Fehlerauftrag für eine abweichende archivierte DIP-Fassung. |
| `be52d0ec` | Bundestag, Menschenrechte und humanitäre Hilfe | 15 Rohfassungen. Eine davon verweist über die Dokumentkennung auf einen heute wiederbeobachteten Altfehler vom 3. Dezember. |
| `e346b7a6` | RKI | 16 Rohfassungen, ein gebundener Fehlerauftrag zur Quellenfassung. |
| `cb4ed7a8` | Spiegel | Zwölf Rohfassungen über Google News. Zwei Dokumentkennungen sind mit heute wiederbeobachteten Altfehlern verknüpft. |
| `116cd1a3` | Ausschuss, Arbeit und Soziales | 14 Rohfassungen über Google News. Eine Dokumentkennung ist mit einem heute wiederbeobachteten Altfehler verknüpft. |
| `ffa6e41a` | Eckpunkte Arbeit und Soziales | Zehn Rohfassungen über Google News. Eine Dokumentkennung führt zu einem auch auf einem anderen Quellenweg erfassten Altfehler. |
| `8e1c36e7` | Ausschuss, Gesundheit | 16 Rohfassungen über Google News, ein gebundener Fehlerauftrag. Die abweichende Feed-Fassung hatte nur einen Titel. |
| `4101a644` | Fraktion Grüne | 16 Rohfassungen über Google News. Eine Dokumentkennung ist mit einem heute wiederbeobachteten Altfehler verknüpft. |
| `971767c7` | Signal Pflegekrise | Zehn Rohfassungen über Google News. Eine Dokumentkennung führt zu einem auch auf einem anderen Quellenweg erfassten Altfehler. |
| `09fa4f94` | Radar Arbeitszeit | Google-News-Minutengrenze. Fällig 11:33 Uhr, erneute Freigabe um 12:01 Uhr. |
| `779c6d2e` | Petitionsausschuss | Google-News-Minutengrenze. Fällig 11:38 Uhr, erneute Freigabe um 12:01 Uhr. |
| `86e88286` | BDA | Google-News-Minutengrenze. Fällig 11:40 Uhr, erneute Freigabe um 12:01 Uhr. |
| `ced5850e` | Diakonie | Google-News-Minutengrenze. Fällig 11:42 Uhr, erneute Freigabe um 12:01 Uhr. |
| `4d104111` | Ausschuss, Menschenrechte | Google-News-Minutengrenze. Fällig 11:50 Uhr, erneute Freigabe um 12:01 Uhr. |

Die Wiederbeobachtung verbindet sämtliche neun RSS-Teilquittungen über Dokumentkennungen mit Eingangsfehlern. Erst die neue Quittungsbindung macht die jeweilige abgewiesene Version und den auslösenden Auftrag direkt nachvollziehbar. Bei den fünf Abweisungen mit genauer Auftragsspur lagen die gebundenen Rohfassungen jeweils vor dem Eingangsfehler im Archiv. Vorher beendete Analyseaufträge betrafen dieselben Dokumentkennungen mit anderen Fassungen. Die Abweisung belegte daher keine fehlende Archivdatei. Eine fremde Fassung ersetzt keinen Nachweis für die tatsächlich gefundene Fassung. Der Abrufbeleg speichert jetzt die geprüfte Bindung an den Fehlerauftrag und die sichere Fehlerklasse. Historische Quittungen behalten ihren Inhalt.

Die fünf Vertagungen ließen den Versuchsstand bei null. Der normale Worker beendete die Abrufwarteschlange um 12:00:27 Uhr vor dem nächsten zulässigen Abruf. Im Fenster um 12:15 Uhr kamen Radar Arbeitszeit und der Petitionsausschuss durch. Die übrigen drei Aufträge wurden erneut bis 12:16 Uhr vertagt. Bei bestätigter Google-News-Minutenvertagung schaut der Quellenworker jetzt innerhalb seines bereits reservierten Abrufbudgets einmal erneut nach, wenn die Queue ansonsten leer ist. Die erneute Anbieterprüfung und Quotenreservierung bleiben bindend. Die Reserve für nachfolgende Analysen gehört nicht zu diesem Abrufbudget.

### Vorgangssperren und Artikelprüfung

Die sieben als unbekannter Modellausgang geführten Artikelaufträge liefen gegen drei vorhandene Vorgangssperren. Die betroffenen CAS-Zeilen nennen `validierung-fehlgeschlagen` vom 3., 16. und 17. Dezember. Die Korrektur nutzt diesen Grund nur bei eindeutig gleicher Vorgangskennung, gleichem Fencing und weiterhin gesperrtem Zustand. Ohne passenden Lesebeleg bleibt der Ausgang offen. Das ändert die Diagnose des Folgeauftrags und gibt keine Sperre oder Modellreservierung frei.

Vier der zehn fehlgeschlagenen Artikelprüfungen trafen bereits geparkte Vorgänge mit gespeichertem Validierungsfehler. Bei den sechs verworfenen Antworten enthalten die Auftragszeilen drei Verstöße gegen die Ausschuss-Quellenbindung und vier leere oder zu kurze Sachverhaltsfelder. Ein Fall trägt beide Codes. Für alle 17 Aufträge sind die referenzierten Rohfassungen im Archiv vorhanden. Ein Teil enthält nur Titel und Metadaten. Die vollständige damalige Modelleingabe und die Rohantworten fehlen weiterhin. Deshalb lässt sich eine fehlerhafte Validierungsregel gegen die konkreten Antworten nicht belegen.

## Architektur und Maßstab für die Abnahme

| Fähigkeit | Vorhandener Mechanismus | Grenze am belegten Morgen |
|---|---|---|
| Fehlerverfolgung | Abrufbeleg je Fassung, Auftrag mit Fehlercode und weitergetragenem Erstgrund, Verstehensreservierung, Paketversion und exakt gebundene Quittung. Die Zuordnung läuft über Dokument- und Vorgangsbelege. | Die Laufquittungen lassen sich bis zur ausgelieferten Paketfassung verfolgen. Originalfassungen, Modellantworten und Einzelentscheidungen verworfener Kandidaten fehlen. Eine lückenlose Artikelspur ist damit nicht rekonstruierbar. |
| Sichere Nachholung | Reguläre Quellenfenster, reservierte Aufträge und bedingtes Speichern mit Rücklesen. Fortschritt und Blockade sind getrennt. Ungeklärte Modellaufrufe bleiben gesperrt. | Um 07:48 war die kleinere Informationslücke sichtbar. Priorität und Radar hatten weiterhin keinen neueren bestätigten Stand. Ein Fehler beim Paketlesen bleibt für ein Folgefenster offen und bekommt einen eigenen Zählergrund. |
| Frühe Erkennung | Der Quellenlauf schreibt fällige offene Abrufbelege schon vor Redaktionsschluss in die relationale Abdeckung. Der technische Monitor prüft Queue, CAS-Sperren und Laufalter. | Um 04:30:28 lief die Abdeckung mit 10 offenen fälligen Abrufbelegen. Der um 06:30:37 beendete Beleg hatte 15 und zugleich null fehlende Abrufwege. Der konfigurierte Kundenmonitor um 07:36 und 08:36 ist eine Nachkontrolle. Eine proaktive Alarmzustellung vor der Ausgabefrist ist für diesen Morgen nicht belegt. Der parallel vorbereitete Morgenmonitor ist ein eigener PR. [Morgenmonitor-Entwurf #1684](https://github.com/ernisch/helmut-pilot/pull/1684) |
| Laufende redaktionelle Prüfung | Lage prüft Quellenbindung, Thema, Profilbezug und Textart je Absatz. Die Briefingausgabe prüft Tagesaufträge gegen die gespeicherten Belege. Radar bindet sichtbare Signale an Quellen und trennt Quellenzeit von Erstellungszeit. Der Morgenmonitor liest die gespeicherte Kundenprojektion. | Das sind laufende Schutz- und Frischeprüfungen. Kein durchgehender redaktioneller Abnahmebeleg für alle drei tatsächlichen Tagesansichten und keine belegte laufende fachliche Bestehensquote. |

Der Bewertungsmaßstab ist das sichtbare Ergebnis. Im Briefing muss die belegte Priorität erscheinen oder eine bestätigte Ruhelage beziehungsweise ein Teilstand erkennbar sein. In der Lage müssen geprüfte Sachverhalte mit öffnenden Originalquellen sichtbar und zeitlich korrekt eingeordnet sein. Das Radar muss belegte Hinweise mit ihrem tatsächlichen Quellenstand zeigen. Ein alter Stand und ungeprüfte Leere bleiben als solche erkennbar.

Der bestehende Regressionstest prüft jetzt auch die frühe Abdeckungsquittung und die Ausgabe aller drei Ansichten im tatsächlichen Renderer. Die Texte und Links bleiben synthetisch. Geprüfte Lageabsätze bleiben im Teilbriefing sichtbar, und das Radar erhält keine Frische durch den bloßen Nachzug des Pakets. Die bestehenden Browserfälle prüfen die gespeicherte Ruhelage und den geprüften Teilstand am Desktop und auf Mobilgeräten. Der geschützte Nachweisabruf an der öffentlichen App-Adresse lieferte HTTP 404. Die Nachkontrolle verwendete die angemeldete Kundenausgabe und die jeweils gebundene Paketfassung in Supabase.

## Redaktionelle Radar-Abnahme nach dem Quellenfenster um 13 Uhr

Die Standzeile nannte den 18. Dezember im Segment Partei/Fraktion, dessen drei sichtbare Quellen vom 16. Dezember stammten. In dessen erweiterter Anzeige war der 17. Dezember der jüngste Stand. Erst im Segment Wahlkreis war ein Originalhinweis mit Datum 18. Dezember sichtbar. Die kommunale Originalseite bezeichnet dieses Datum als Veranstaltungstermin.

Der Radar-Kopf verwendete das Maximum des gesamten geladenen Bestands. Die Auswahl der sichtbaren Karten lief getrennt davon. Die Standzeile leitet ihr Datum jetzt aus den Quellen ab, die nach Segmentwahl, Lage-Abgleich, Vorschaugrenze und Artikelfilter tatsächlich gerendert wurden. Der Offline-Regressionstest prüft diese beobachtete Datumsfolge mit synthetischen Inhalten, den Artikelfilter sowie fehlende und nicht öffnende Quellen.

### Termin und Veröffentlichung im Wahlkreis

Bei fünf Datumsvarianten der betroffenen kommunalen Kalenderquelle stimmten der Tag der vom Nachrichtenanbieter gemeldeten Publikationszeit und der in der Originaladresse gewählte Veranstaltungstag überein. Alle fünf Zeitangaben lagen zwischen 00:01 und 00:05 Uhr Berliner Zeit. Die geöffnete Originalseite belegte Datum und Uhrzeit der Veranstaltung am 18. Dezember. Ein Veröffentlichungsdatum war dort nicht ausgewiesen.

Der Radar-Leser übernimmt den Kalenderlink und den belegten Termin weiterhin. Der Termin erhält eine eigene Datumsangabe und fließt nicht als Publikationsdatum in die Radar-Frische ein. Der bestehende Test zur Zusammenführung der Kalender-URLs und der Radar-Renderertest decken beide Ausgaben ab. Die Prüfung umfasst auch eine reguläre Meldung derselben Domain mit geliefertem Publikationsdatum.

Die unabhängige Prüfung reproduzierte den Fehler auch bei bereits sichtbaren Kalenderkarten. Die Dublettenprüfung übersprang den korrigierten Nachtrag, wenn der Artikel schon im Bestand stand. Die Leseprojektion bindet das Terminmerkmal daher direkt aus der Originaladresse jeder betroffenen Bestandskarte vor dem Dublettenabgleich. Ein zusätzlicher Gegenfall deckt Erwähnungen, Umfeld, Entwicklungen und Artikelliste mit und ohne Nachtrag ab.

Die Quellenzeit steht gebündelt in der Standzeile und am jeweiligen Original. Die Zusammenfassung zählt belegte Namensnennungen. Der Zuordnungsbeleg erklärt die Nennung und enthält keine zweite Datumsangabe. Beim Lesen eines älteren Kalenderbestands werden die daraus abgeleiteten Texte ebenfalls berichtigt.


## Ursachenbehebung auf dem SSD-Prüfstand

Der Nur-Lese-Abgleich seit dem 7. Dezember fand 84 gesperrte Vorgangszeilen mit dem gespeicherten Grund `validierung-fehlgeschlagen` und sechs mit anderen Gründen. Das ist ein Befund zu gespeicherten Abschlussklassen. Einzelne historische Originalantworten bleiben unbelegt. Auf `742b430d` blockierte dieselbe reservierende Datenbankfunktion auch einen neuen, belegbaren Quelleneingang nach einer endgültigen Ablehnung.

Der vorhandene Vorgangs-CAS prüft vor der Übernahme den Grund, den gebundenen Archivtext und den Eingabeschlüssel. Eine nachweislich neue Artikelfassung kann nach einer bestätigten Ablehnung ein neues Lease erhalten. Identische Eingaben, reine Abrufvarianten und unklare Abschlüsse bleiben gesperrt. Es gibt keinen Schreibzugriff auf Modell- oder Geldreservierungen in dieser Migration. Der lokale Test mit PostgreSQL 17.6 und PostgREST prüft konkurrierende Übernahme, altes Fencing, Wiederholung, Rollback und erneute Anwendung. Der SQL-Rückweg bewahrt die entstandenen Sperrbelege und schließt die automatische Übernahme einer Neufassung wieder. Die Produktionsmigration hat eine eigene Freigabe.

BT-Drs. 21/9887 stand um 07:48 in der Lage und blieb im Briefing ohne Priorität. Die Einzeltagesordnung der 119. Sitzung in der Fassung vom 17. Dezember belegt die geplante Befassung. Der Abruf erkannte nur die zusammengefasste Plenartagesordnung und überging das Einzeldokument. Mit demselben amtlichen PDF und der gespeicherten DIP-Fassung bestätigt der lokale Rücklesetest vor Sitzungsbeginn eine Tagespriorität für ein Bundestagsmandat mit Arbeit und Soziales. Der fachfremde Vergleich und ein Landtagsmandat erhalten daraus keinen Tagesauftrag. Eine spätere widersprechende Fassung oder der erreichte Sitzungsbeginn beendet den vorbereitenden Anlass. Die gezielte DIP-Nachladung berücksichtigt fehlende strukturierte Drucksachen aus belegten Plenartagesordnungen im bestehenden Abruflimit. Ein vorhandener Link allein gilt dafür nicht als bestätigter DIP-Bestand. [Amtliche Einzeltagesordnung](https://www.bundestag.de/resource/blob/682198/Tagesordnung-tagesaktuell-Fr-.pdf)

Die lokale Kandidatenprüfung erfasst 66 gespeicherte Briefingeinträge und elf Lagevorgänge. 53 Briefingeinträge hatten keine als textbelegt gespeicherte Quelle. Alle elf Lagevorgänge hatten eine solche Quelle. Die einzelnen historischen Ablehnungsgründe sind im Paket nur teilweise belegbar. Die abgesetzte Lesung zur Elterngeldreform ist als Gegenbeleg geprüft. Im gespeicherten Tagesstand blieb die Versorgung offen. Der lokale Browsernachweis zeigt außerdem die bestätigte Ruhelage am Desktop und auf Mobilgeräten mit kontrollierten Daten. Seit dem 7. Dezember fand die Nur-Lese-Abfrage keine gespeicherte als ruhig quittierte Tagesfassung. [Amtlicher Absetzungsvermerk](https://www.bundestag.de/dokumente/textarchiv/2026/kw51-de-elterngeld-1244648)

Der vorhandene Einmalpfad ist noch an den Auftrag vom 16. Dezember gebunden. Die alte Reserve von 0,35 USD und die offenen Buchungen bleiben erhalten. Die archivierten vier echten Modellantworten vom 16. Dezember wurden erneut gegen ihre Eingaben und Quittungen gebunden. Der aktuelle Auftrag löste bis zu diesem Beleg keine neuen Modellaufrufe und 0,00 USD neue Modellkosten aus. Der Abgleich im angemeldeten Kundenprodukt gegen 15:17 Uhr bestätigte ein vorläufiges Briefing mit Verweis auf elf Lagevorgänge. Radar zeigte den sichtbaren Quellenstand vom 17. Dezember als veraltet. Neue Modellabnahme, unabhängige Freigabe und Produktionsübernahme stehen aus.
