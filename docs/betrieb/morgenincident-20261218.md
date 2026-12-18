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

## Architektur und Maßstab für die Abnahme

| Fähigkeit | Vorhandener Mechanismus | Grenze am belegten Morgen |
|---|---|---|
| Fehlerverfolgung | Abrufbeleg je Fassung, Auftrag mit Fehlercode und weitergetragenem Erstgrund, Verstehensreservierung, Paketversion und exakt gebundene Quittung. Die Zuordnung läuft über Dokument- und Vorgangsbelege. | Die Laufquittungen lassen sich bis zur ausgelieferten Paketfassung verfolgen. Originalfassungen, Modellantworten und Einzelentscheidungen verworfener Kandidaten fehlen. Eine lückenlose Artikelspur ist damit nicht rekonstruierbar. |
| Sichere Nachholung | Reguläre Quellenfenster, reservierte Aufträge und bedingtes Speichern mit Rücklesen. Fortschritt und Blockade sind getrennt. Ungeklärte Modellaufrufe bleiben gesperrt. | Um 07:48 war die kleinere Informationslücke sichtbar. Priorität und Radar hatten weiterhin keinen neueren bestätigten Stand. Ein Fehler beim Paketlesen bleibt für ein Folgefenster offen und bekommt einen eigenen Zählergrund. |
| Frühe Erkennung | Der Quellenlauf schreibt fällige offene Abrufbelege schon vor Redaktionsschluss in die relationale Abdeckung. Der technische Monitor prüft Queue, CAS-Sperren und Laufalter. | Um 04:30:28 lief die Abdeckung mit 10 offenen fälligen Abrufbelegen. Der um 06:30:37 beendete Beleg hatte 15 und zugleich null fehlende Abrufwege. Der konfigurierte Kundenmonitor um 07:36 und 08:36 ist eine Nachkontrolle. Eine proaktive Alarmzustellung vor der Ausgabefrist ist für diesen Morgen nicht belegt. Der parallel vorbereitete Morgenmonitor ist ein eigener PR. [Morgenmonitor-Entwurf #1684](https://github.com/ernisch/helmut-pilot/pull/1684) |
| Laufende redaktionelle Prüfung | Lage prüft Quellenbindung, Thema, Profilbezug und Textart je Absatz. Die Briefingausgabe prüft Tagesaufträge gegen die gespeicherten Belege. Radar bindet sichtbare Signale an Quellen und trennt Quellenzeit von Erstellungszeit. Der Morgenmonitor liest die gespeicherte Kundenprojektion. | Das sind laufende Schutz- und Frischeprüfungen. Kein durchgehender redaktioneller Abnahmebeleg für alle drei tatsächlichen Tagesansichten und keine belegte laufende fachliche Bestehensquote. |

Der Bewertungsmaßstab ist das sichtbare Ergebnis. Im Briefing muss die belegte Priorität erscheinen oder eine bestätigte Ruhelage beziehungsweise ein Teilstand erkennbar sein. In der Lage müssen geprüfte Sachverhalte mit öffnenden Originalquellen sichtbar und zeitlich korrekt eingeordnet sein. Das Radar muss belegte Hinweise mit ihrem tatsächlichen Quellenstand zeigen. Ein alter Stand und ungeprüfte Leere bleiben als solche erkennbar.

Der bestehende Regressionstest prüft jetzt auch die frühe Abdeckungsquittung und die Ausgabe aller drei Ansichten im tatsächlichen Renderer. Die Texte und Links bleiben synthetisch. Geprüfte Lageabsätze bleiben im Teilbriefing sichtbar, und das Radar erhält keine Frische durch den bloßen Nachzug des Pakets. Die bestehenden Browserfälle prüfen die gespeicherte Ruhelage und den geprüften Teilstand am Desktop und auf Mobilgeräten. Der geschützte Nachweisabruf an der öffentlichen App-Adresse lieferte HTTP 404. Die Nachkontrolle verwendete die angemeldete Kundenausgabe und die jeweils gebundene Paketfassung in Supabase.
