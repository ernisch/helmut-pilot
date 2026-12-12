# Produktionsaufträge vom 12.12.2026 um 02:15 Uhr

Alle Zeitangaben sind Berliner Ortszeit. Der reguläre Hetzner-Lauf `cron-crawl-20261212011500-dg4r8` auf `785e55b9` endete um 02:17:46 Uhr mit `partial`. Seine Quittung zählt 13 verarbeitete, 9 vertagte und 4 endgültig fehlgeschlagene Aufträge. Die dauerhaft gespeicherten Jobzeilen im selben Laufintervall zeigen vier CAS-Sperren und zusätzlich einen separaten Artikel-Abseits-Abschluss. Der bestehende Worker zählt Letzteren getrennt. [Abgleich mit Worktree 2](https://github.com/ernisch/helmut-pilot/issues/1635#issuecomment-7641084546)

| Auftrag | Quelle | Gesicherter Erstbefund vor dem Wechsel |
| --- | --- | --- |
| `4f15e116` | HIB Digitales und Staatsmodernisierung | CAS-Validierungsfehler vom 12.12. um 01:46:48 Uhr. Ein älterer gültiger Wissensstand ist vorhanden. |
| `48216325` | Bundestag | CAS-Validierungsfehler vom 11.12. um 02:17:03 Uhr. Ein älterer gültiger Wissensstand ist vorhanden. |
| `ebec0d7e` | HIB Gesundheit | CAS-Validierungsfehler vom 08.12. um 16:01:57 Uhr. Ein älterer gültiger Wissensstand ist vorhanden. |
| `4b09408b` | HIB Inneres und Heimat | Ablehnung mit `quellenbeleg-ausschuesse`. CAS-Validierungsfehler vom 12.12. um 01:47:25 Uhr. |

Alle vier geteilten Verstehen-Aufträge waren vor dem Workerwechsel angelegt. Ihre CAS-Zustände waren vor dem Wechsel `unbekannt`. Für keinen der vier Aufträge liegt die exakte angeforderte Artikelfassung im zugeordneten Wissensstand vor. Ältere vollständige Wissensstände dürfen daher die offenen Fassungen nicht abdecken. Der separate Auftrag `ad8759c0` wurde wegen mehrdeutiger oder fehlender Artikelmetadaten um 02:17:32 Uhr als `artikel-abseits` abgeschlossen.

## Abgleich mit den SaaS-Änderungen

Worktree 2 verantwortet Mandantensicherheit, Aufnahme und Versorgungsmatrix in Issue #1635. Der Vorläufer `f3b143b0` lief regulär um 01:45 und 02:00 Uhr. Zwischen diesem Stand und `785e55b9` liegen die gesperrte Verwaltungsaufnahme, der synthetische Mandatsprüfstand und der Parlamentsstand für Berlin und Brandenburg. Der Worker, seine Verstehen- und CAS-Pfade, der Kostenschutz und der reguläre Morgenausgabepfad sind im Vergleich unverändert. Die vier abgelehnten Fassungen gingen auf vor dem Wechsel belegte Validierungsfehler zurück. Für diese Aufträge ist keine Regression durch die SaaS-Änderungen nachgewiesen. Ein Produktfehler blieb unbelegt. [Produktionsdeployment](https://vercel.com/nohut/helmut-pilot/DeQAN1jYg3Va7KoQUw3uTU9WKBtU)

## Morgenausgabe

Die lesende Datenbankprüfung ergab 41 gespeicherte Pflichtabrufquittungen. Zwei Quittungen waren teilweise (Bundesregierung und DIP). Die vier gesperrten Aufträge sind über konkrete Analysekennungen an sieben weitere Pflichtquittungen gebunden. Die beiden Arten offener Versorgung überlappen sich in dieser Momentaufnahme nicht. Die vorhandenen Freigabegrenzen verlangen deshalb weiterhin einen ehrlichen Teilstand, solange passende Fassungsbelege fehlen. Ein aktives Mandat war vorhanden. Im bestehenden Kostenbuch standen für den damaligen UTC-Tag 0,518815 USD und keine offene Reservierung. Die lesende Kontrolle erzeugte keine Modellaufrufe und startete keinen Produktionsjob.

Der nächste reguläre Lauf `cron-crawl-20261212013000-0kvcb` auf `785e55b9` endete um 02:30:14 Uhr mit `partial`. Er verarbeitete zwei Aufträge, vertagte zwei und schloss einen weiteren Verstehen-Auftrag endgültig ab. Dessen CAS-Sperre geht auf einen Validierungsfehler vom 03.12. um 02:17:53 Uhr zurück. Die Quellenabdeckung blieb um 02:30:32 Uhr teilweise.

Auf dem exakten Stand `785e55b9` bestand der lokal isolierte Morgen mit einer gebundenen Artikellücke 5 von 5 Prüfungen. Die Kundenroute lieferte eine quittierte Teilfassung mit sichtbarer Artikellücke und belegter Priorität. Chromium bestand 7 von 7 Prüfungen für den sichtbaren Teilstand auf Desktop und Mobil. Die Verstehen-Queue (45/45), Ebenenkonsistenz (8/8), Versorgung (18/18) und Tagespaketauslieferung (39/39) bestanden lokal. Die ältere separate Ausschussprobe meldete in einem positiven Speichergegenfall sowohl auf `785e55b9` als auch auf dem Vor-SaaS-Stand `34fb6e27` `skipped-store`. Die negative Gegenprobe zur unbelegten Ausschussbeteiligung bestand auf beiden Ständen. Dieser Altbefund begründet keine Änderung an den vier Produktionsfällen.

Rohbericht `.helmut-lokal/berichte/2026-12-12T01-24-57-233Z-morgen-artikelluecke/bericht.json`, SHA-256 `918462ad33ec75e7bb4a6e499f176caa481ad18adf5a0168e217612116be532e`. Die reguläre Kundenausgabe um 07:30 Uhr ist eine eigene Produktionsquittung.
