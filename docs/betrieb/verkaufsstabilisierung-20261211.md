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

## Lokale Abnahme

Der geschützte Lauf auf `74a0c0b9` bestand 61 von 61 Prüfungen. PostgreSQL und PostgREST teilten einen fortlaufenden isolierten Bestand. Zwölf simulierte Modellaufrufe und Fixture-Quellen erzeugten keine externen Abrufe oder Modellkosten. Der Baseline-Lauf auf `4b84ef20` belegte zusätzlich eine veraltete Testannahme zur synthetischen DIP-Terminnachladung. Das Fixture hatte eine amtliche Drucksache referenziert, für die keine synthetische Antwort existierte.

| Virtueller Tag | Kundenstand |
| --- | --- |
| 14.12. | Vollständig seit 07:10 Uhr, 41 von 41 Pflichtabrufen bestätigt. |
| 15.12. | Quittierte Teilfassung um 07:30 Uhr mit 40 von 41 Pflichtabrufen, belegter Tagespriorität und sichtbarem terminalem Artikelfehler. Die unbestätigten DIP-Dokumente blieben ausgeschlossen. |
| 16.12. | DIP lief regulär wieder. Um 07:30 Uhr fehlte der Plenarbeleg. Ab 07:30:07 Uhr war das vollständige Paket automatisch gespeichert und quittiert. Mittags und abends lieferte der Kundenstart dieselbe Fassung. |

Chromium bestand auf Desktop und Mobil 29 Prüfungen für das quittierte Tagespaket, 17 für JSONB-Auslieferung und geprüfte Ruhelage sowie 7 für die Kundenansichten einschließlich Büro-Leerzustand. Die alte Lageprobe hatte die erste sortierte Karte mit dem ersten Absatz gleichgesetzt. Sie prüft nun den zugehörigen Vorgang und Originalverweis. Ergänzend bestanden 18 Versorgungsprüfungen, 39 Paketprüfungen, 32 Artikel-Versionsprüfungen, 83 Büro-Fachprüfungen und 12 kombinierte Störfälle.

Rohbericht `.helmut-lokal/berichte/2026-12-11T19-59-18-567Z-pilot-dreitage/bericht.json`, SHA-256 `ffdaca800e77967cbce28b2dfb3c11d741f954ade1c78060556165fde32a4fa0`. Die Simulation prüft eine echte Pflichtlücke, verspätete Lieferung, automatische Erholung und den Ausfall eines Zusatzabrufs. Die vollständige fachliche Substitution eines der drei offenen Produktionswege bleibt ein offenes Abnahmekriterium.

## Produktion, rein lesend

Vercel meldete `94343e5a` als produktiv `READY`. Der Build des reinen Dokumentationsmerges `4b84ef20` wurde übersprungen. Die relationale Workerquittung des regulären 20:45-Uhr-Laufs auf `94343e5a` meldete zwei verarbeitete Aufträge und keinen Workerfehler. Die separate Quellenabdeckung blieb `partial`. Die Kundenpaketzeile von 19:45:56 Uhr mit Nachlaufquittung von 19:46:05 Uhr blieb bei 38 von 41 bestätigten Pflichtabrufen und 74 von 77 insgesamt. Der geschützte Produktionsleser bestätigte die gebundene Teilfassung, zwei Lageabsätze und keinen belegten Tagesanlass. Der direkte Hetzner-SSH-Zugang verweigerte die Anmeldung. Laufdaten und Paketwerte wurden über rein lesende Supabase-Abfragen bestätigt. [Vercel](https://vercel.com/nohut/helmut-pilot/5CafUPaimqL4inhn7NTP284G6kne) · [Build-Skip](https://vercel.com/nohut/helmut-pilot/4aNNiDWr3UAnwziC4ZhQbAhS8TXk)
