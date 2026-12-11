# Stabilisierung von Quellenversorgung und Kundenausgabe · 11.12.2026

Das Betriebsziel bleibt eine fachlich vollständige reguläre Morgenausgabe bis 07:30 Uhr Berliner Zeit an mindestens 99 Prozent der Tage. Grundlage für die Beurteilung sind reguläre, quittierte Kundenausgaben über einen längeren Zeitraum. Der Produktvertrag unterscheidet den Redaktionsschluss um 06:45 Uhr von der Kundenausgabe. [Produktvertrag](../produktvertrag-20261115.md#i-morgenbriefing-verbindliche-redaktionelle-zielzeit-vom-20112026)

| Betriebstag | Nachgewiesene Ursache | Bestehende Korrektur oder offene Grenze |
| --- | --- | --- |
| 04.12. | 41 Pflichtabrufe lieferten, 20 waren vollständig bestätigt. Neben echten DIP-Inhaltslücken blockierten Dubletten aus Ausschussfeeds. | Exakte kanonische Artikelstände mit erledigter Analyse können wiederverwendet werden. Abweichende Artikel bleiben offen. [Beleg](quellenkorrektur-ausschuss-dubletten-20261204.md) |
| 07.12. | Geparkte Nur-Titel-Aufträge blockierten andere Quellen. Geprüfte Inhalte waren in der Briefingansicht verdeckt. | Statusgründe und nutzbare Teilstände werden gemeinsam sichtbar. [Beleg](briefing-teilstand-quellen-parked-20261207.md) |
| 08.12. | Erfolgreiche HTTP-Abrufe ergaben bis 06:45 Uhr nur 35 von 41 bestätigten Pflichtbelegen. Fünf warteten auf fremde Artikelaufträge. Daneben blockierten PDF-, Listen- und Bestandsfehler 19 Pflichtaufträge. | Abrufquittung und fremder Analyseauftrag wurden entkoppelt. Belegte technische Ursachen wurden korrigiert. [Abrufe](quellenquittung-ohne-fremdauftrag-20261209.md) · [Analysen](artikelauftraege-ursachen-20261208.md) |
| 09.12. | 41 von 41 Pflichtabrufen waren um 02:15 Uhr quittiert. Die Ausgabe blieb um 07:10 und 07:20 Uhr teilweise. | Abrufquittungen belegen weder erfolgreiche Analysen noch eine geprüfte Lage oder veröffentlichte Ausgabe. Der ursprüngliche Grund des zweiten Lageslots ist ungesichert. [Beleg](pilottag-abnahme-20261210.md) |
| 10.12. | Die Abdeckungsdiagnose meldete 146 offene Belege, darunter 144 noch nicht fällige Aufträge. | Die Diagnose trennt künftige Aufträge von fälligen Lücken. [Beleg](pilotabnahme-zwei-tage-20261210.md) |
| 11.12. | Vier Lieferungen kamen nach 07:30 Uhr. Eine neuere gespeicherte Fassung war zunächst unquittiert. | Der geregelte Nachzug veröffentlichte eine neue Teilfassung. Bei Bundesregierung, HIB Landwirtschaft und DIP blieben Teile offen. [Beleg](wiedervorlage-paketnachzug-20261205.md#nachtrag-11122026--lieferung-und-kundenansicht) |

## Fachliche Absicherung

Die Priorisierung amtlicher Morgenquellen und die Wiederaufnahme fehlender Arbeit nutzen den vorhandenen Tagesplan, die Warteschlange und den quittierten Paketnachzug. Eine formal ungültige Quittung eines eindeutig gebundenen Zusatzauftrags bleibt technisch unbestätigt. Sie blockiert eine belegte Pflichtversorgung nicht mehr. Fehler an der Quellen- oder Mandatsbindung sowie ungültige Pflichtquittungen sperren die Vollständigkeit weiterhin. Die Kundenansicht zeigt die fälligen Pflichtabrufe, der technische Gesamtstand bleibt im Betriebsnachweis verfügbar. Ein nachgewiesen gescheiterter gebundener Artikel bleibt auch dann sichtbar, wenn zugleich ein Pflichtabruf offen ist. Geprüfte Prioritäten und Originalverweise bleiben nutzbar.

Der HIB-Ersatzbeleg bindet einen einzelnen identischen amtlichen Artikel an seine geprüfte kanonische Analyse. Die übrigen Teile desselben Feeds bleiben gesondert prüfpflichtig. DIP, Plenartagesordnung und Sitzungskalender belegen verschiedene Gegenstände. Für die drei offenen Pflichtwege fehlt ein nachweislich gleichwertiger Ersatz für den vollständigen fälligen Bereich. Deshalb bleiben die offenen Pflichtbelege im Freigabepfad wirksam. [Originalbindung](quellenkorrektur-ausschuss-dubletten-20261204.md) · [Amtlicher Faktenbetrieb](bundestag-faktenbetrieb-20261118.md)

### Amtlicher Ersatz bei Ausfall eines Ausschusseinstiegs

Für Arbeit und Soziales, Wirtschaft und Energie sowie Digitales und Staatsmodernisierung ist die vom Bundestag selbst eingebundene AJAX-Liste der reguläre Datenabruf. Die Einstiegsseite liefert den Verweis auf diese Liste. Bei HTTP 503 der Einstiegsseite darf der bestehende Auftrag die bereits geprüfte amtliche Liste direkt abrufen. Dafür muss ein vorheriger bestätigter Stand die exakt passende Listenadresse und dieselben Listenbytes belegen. Die ursprüngliche Bindung gilt höchstens 36 Stunden. Eine Ersatzquittung verlängert sie nicht. Die Liste muss eine aktuelle oder kommende Sitzung enthalten und dieselbe vollständige Originalauswahl belegen. Sämtliche benötigten PDFs durchlaufen den regulären Leser mit Rechteprüfung, Fassungserkennung und Rücklesung. [Dokumentierte amtliche Endpunkte](bundestag-faktenbetrieb-20261118.md#quellenentscheidung-vom-18112026)

Zugriffssperren, `Retry-After`, Anbieterpausen, geänderte Listen und fehlende oder widersprüchliche PDFs sperren den Ersatz. Die bestehende Terminzeile behält ihr V2-Format. Eine separate unveränderliche Quittung im vorhandenen Speicher bindet die genaue Liste, den Terminbeleg und bei Ersatz den ursprünglichen HTTP-Fehler und Beleg. Die Admin-Fälligkeitsauskunft weist einen bestätigten Ersatz gesondert aus. Der Kundenleser verwendet den normalen geprüften Terminbeleg. Der Rückweg über einen Code-Revert bleibt mit den geschriebenen Terminzeilen kompatibel.

## Lokale Abnahme

Der geschützte Lauf auf `74a0c0b9` bestand 61 von 61 Prüfungen. PostgreSQL und PostgREST teilten einen fortlaufenden isolierten Bestand. Zwölf simulierte Modellaufrufe und Fixture-Quellen erzeugten keine externen Abrufe oder Modellkosten. Der Baseline-Lauf auf `4b84ef20` belegte zusätzlich eine veraltete Testannahme zur synthetischen DIP-Terminnachladung. Das Fixture hatte eine amtliche Drucksache referenziert, für die keine synthetische Antwort existierte.

| Virtueller Tag | Kundenstand |
| --- | --- |
| 14.12. | Vollständig seit 07:10 Uhr, 41 von 41 Pflichtabrufen bestätigt. |
| 15.12. | Quittierte Teilfassung um 07:30 Uhr mit 40 von 41 Pflichtabrufen, belegter Tagespriorität und sichtbarem terminalem Artikelfehler. Die unbestätigten DIP-Dokumente blieben ausgeschlossen. |
| 16.12. | DIP lief regulär wieder. Um 07:30 Uhr fehlte der Plenarbeleg. Ab 07:30:07 Uhr war das vollständige Paket automatisch gespeichert und quittiert. Mittags und abends lieferte der Kundenstart dieselbe Fassung. |

Chromium bestand auf Desktop und Mobil 29 Prüfungen für das quittierte Tagespaket, 17 für JSONB-Auslieferung und geprüfte Ruhelage sowie 7 für die Kundenansichten einschließlich Büro-Leerzustand. Die alte Lageprobe hatte die erste sortierte Karte mit dem ersten Absatz gleichgesetzt. Sie prüft nun den zugehörigen Vorgang und Originalverweis. Ergänzend bestanden 18 Versorgungsprüfungen, 39 Paketprüfungen, 32 Artikel-Versionsprüfungen, 83 Büro-Fachprüfungen und 12 kombinierte Störfälle.

Rohbericht dieses Zwischenstands `.helmut-lokal/berichte/2026-12-11T19-59-18-567Z-pilot-dreitage/bericht.json`, SHA-256 `ffdaca800e77967cbce28b2dfb3c11d741f954ade1c78060556165fde32a4fa0`. Dieser Lauf prüfte eine echte Pflichtlücke, verspätete Lieferung, automatische Erholung und den Ausfall eines Zusatzabrufs. Für Bundesregierung, HIB Landwirtschaft und DIP blieb der fehlende gleichwertige Beleg sichtbar.

Die Wiederholung nach Einbau des amtlichen Listenersatzes auf `f6c36cda` bestand 64 von 64 Prüfungen. Im dritten virtuellen Tag war die Einstiegsseite Wirtschaft und Energie mit HTTP 503 ausgefallen. Um 01:00:14 Uhr war dieselbe amtliche Liste mit denselben geprüften Originalen vollständig quittiert und ihr Beleg im ausgelieferten Mandatspaket gebunden. Um 07:30 Uhr war die Ausgabe wegen der unabhängig fehlenden Plenartagesordnung teilweise. Nach deren Eingang war sie ab 07:30:07 Uhr vollständig. Die weiterhin gestörte Ausschuss-Einstiegsseite war dabei kein offener Pflichtbereich. Alle Uhrzeiten sind Berliner Zeit.

Die gezielten Gegenproben bestanden für abweichende Listenwege und -inhalte, fehlende PDFs, Anbieterpausen, Nutzungswiderspruch und konkurrierende Quittungsschreiber. Auf dem Produktcommit bestanden 29 Quellengruppen für Bundestagstermine, 22 parlamentarische Produktgruppen, 24 Fälligkeitsgruppen sowie 53 Chromium-Prüfungen auf Desktop und Mobil. Der geschützte Dreitageslauf nutzte zwölf simulierte Modellaufrufe und Fixture-Quellen. Rohbericht `.helmut-lokal/berichte/2026-12-11T20-33-47-306Z-pilot-dreitage/bericht.json`, SHA-256 `a7f13f64d23e310cf010d3030012461eab0383de38bc3e710b2cd592d1063531`.

## Produktion, rein lesend

Vercel meldete `94343e5a` als produktiv `READY`. Der Build des reinen Dokumentationsmerges `4b84ef20` wurde übersprungen. Die relationale Workerquittung des regulären 20:45-Uhr-Laufs auf `94343e5a` meldete zwei verarbeitete Aufträge und keinen Workerfehler. Die separate Quellenabdeckung blieb `partial`. Die Kundenpaketzeile von 19:45:56 Uhr mit Nachlaufquittung von 19:46:05 Uhr blieb bei 38 von 41 bestätigten Pflichtabrufen und 74 von 77 insgesamt. Der geschützte Produktionsleser bestätigte die gebundene Teilfassung, zwei Lageabsätze und keinen belegten Tagesanlass. Der direkte Hetzner-SSH-Zugang verweigerte die Anmeldung. Laufdaten und Paketwerte wurden über rein lesende Supabase-Abfragen bestätigt. [Vercel](https://vercel.com/nohut/helmut-pilot/5CafUPaimqL4inhn7NTP284G6kne) · [Build-Skip](https://vercel.com/nohut/helmut-pilot/4aNNiDWr3UAnwziC4ZhQbAhS8TXk)

### Nach dem Merge von #1631

Nach unabhängiger fachlicher, technischer und sicherheitsbezogener Abnahme bestanden beide Pflichtchecks auf `f9840b2b` einschließlich des tatsächlich ausgeführten Chromiums. Der Merge `0d42d519` ging um 21:49:39 Uhr Berliner Zeit durch den regulären Auslieferungsweg. Vercel meldete `READY`. Der geschützte Produktionsleser bestätigte mit HTTP 200 die gebundene Teilfassung von 19:45:56 Uhr, 38 von 41 Pflichtabrufen, zwei Lageabsätze und keinen Tagesanlass. Die erste Leseanfrage blieb ohne HTTP-Antwort. Die begrenzte Wiederholung war erfolgreich. [PR](https://github.com/ernisch/helmut-pilot/pull/1631) · [Pflicht-CI](https://github.com/ernisch/helmut-pilot/actions/runs/48871110957) · [Vercel](https://vercel.com/nohut/helmut-pilot/DuPEuryzgaBveYAus8nDFKuZzhoV)

Beide Pflichtchecks des regulären `main`-Laufs bestanden auf `0d42d519`. [Main-CI](https://github.com/ernisch/helmut-pilot/actions/runs/48872864655)

Der reguläre Hetzner-Lauf um 22:15 Uhr Berliner Zeit lief auf exakt `0d42d519`. Supabase bestätigte für `cron-crawl-20261211211500-pwh9a` um 22:15:00 Uhr zwei verarbeitete Aufträge, null Workerfehler und `success`. Die Quellenabdeckung blieb um 22:15:19 Uhr `partial`. Für die drei Ausschüsse lag zum Prüfzeitpunkt keine live bestätigte Ersatzquittung nach dem Merge vor.

Die Stabilisierung ist für den bestehenden Pilotbetrieb mit quittierter Teilversorgung technisch übergabereif. Die drei offenen Pflichtbereiche bleiben echte Versorgungslücken. Das 99-Prozent-Ziel bis 07:30 Uhr ist erst anhand regulärer Kundenausgaben über einen längeren Zeitraum bewertbar.
