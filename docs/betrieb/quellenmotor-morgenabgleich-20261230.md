# Quellenmotor: Morgenversorgung und Abgleich 30.12.2026

Stand: 30.12.2026. Bereinigte Production-Aggregate (vom Orchestrator) und
synthetische lokale Gegenproben. Keine Production-Schreibzugriffe, keine
Rohdaten, Profilfelder, Modellaufrufe oder Secrets verwendet.

## Belegter Morgenverlauf (30.12.)

- Das Tagesmanifest wurde um 00:01 Uhr Berlin abgeschlossen (Cursor 198/198).
  Alle 80 vor 06:45 vorgesehenen Aufträge wurden angelegt: 79 `source_fetch`
  (davon 78 fristgerecht) und 1 `mandate_projection`. Alle 41 Aufträge der
  Priorität 35–50 wurden fristgerecht beendet, keiner fehlgeschlagen oder offen.
- Die 58 `provider-limit`-Vertagungen betreffen 45 öffentliche Quellen mit
  ausschließlich Priorität 100 (überwiegend Google News); kein Treffer in
  Priorität 35–50. Die vier isolierten `source_crawl_telemetry`-Fehler
  (`error/unknown`) liegen ebenfalls auf Priorität-100-Bestand ohne belegte
  Morgenpflichtwirkung.
- Zwei Pflichtquellen endeten mit Teilbeleg: `rp-bt-fach-auswaertiges-rss`
  (fertig 01:15:15) und `rp-bt-fach-verteidigung-rss` (fertig 01:17:57), beide
  Priorität 50. Die Teilbelege tragen die bekannten
  `quellenstand-nicht-bestaetigt`-Verweise aus dem HIB-Dokumentart-Fall
  (Verteidigung 29.12., Auswärtiges 30.12.). Der Fix #1890 ist auf `53042d977`
  enthalten und wurde nicht wiederholt; die zwei heutigen Altbelege bleiben
  sichtbar, ein neuer Verteidigungs-Terminalfehler entstand heute nicht.
- Katalogstand: 55 Pakete im Live-Katalog gegenüber `buildFullModel()` auf
  `53042d977`. Sieben erwartete Sollpakete fehlen (`regional-berlin`,
  `regional-brandenburg`, `partei-cdu-berlin`, `partei-spd-berlin`,
  `partei-gruene-berlin`, `partei-cdu-brandenburg`, `partei-spd-brandenburg`);
  der einzige verknüpfte Sollpfad `rp-bb-havel-amtsblatt` fehlt ebenfalls in
  Production. Das ist ein Katalog-/Seed-Stand vor der Einplanung, keine sieben
  fehlgeschlagenen Abrufe und keine Code-Aktivierung; eine Production-Änderung
  ist nicht Teil dieses Auftrags. Die zwei aktiven Bedarfszuordnungs-Lücken
  liegen in denselben fehlenden Sollpaketen; ohne Profilfelder wurde keine
  Paketzuordnung geraten.

## Bestätigter Softwarefehler im Abgleich

`lib/helmut/quellenarchitektur/faelligkeitsabgleich.js` verglich den aktuellen
Katalog und die aktuellen Profile mit dem unveränderlichen, bereits
abgeschlossenen Tagesmanifest, ohne dessen Abschlusszeitpunkt zu binden. Dadurch
wurden planmäßige Übergänge nach dem Planabschluss als fehlende Planpositionen
gemeldet:

- `rp-bb-plenum` (gesund/auto, Paket `brandenburg-basis`): Katalogänderung
  01:29 Uhr Berlin, Manifest bereits 00:01 Uhr abgeschlossen, null
  Manifestaufträge; erster regulärer Plan ist der 31.12. Der Abgleich meldete
  `abrufweg_nicht_eingeplant`.
- Ein aktives Profil wurde 01:48 Uhr Berlin nach Planabschluss aktualisiert;
  daraus ergaben sich die zwei `mandatssuche_nicht_geplant`-Meldungen. Das
  andere Profil blieb unverändert (06.11.).

`lib/helmut/quellen-planungsrest.js` bindet für abgeschlossene Manifeste den
Zeitpunkt der letzten Manifeständerung (`helmut_store.updated_at`) als
nicht-enumerierbares `standAm`. Der Abgleich überspringt nur dann fehlende
Planpositionen für Katalogeinträge oder Profile, deren `updated_at`/`updatedAt`
danach liegt. Offene Manifeste, fehlende oder unklare Zeitangaben behalten das
bisherige fail-closed-Verhalten; echte fehlende Planpositionen vor
Planabschluss bleiben sichtbar.

## Lokale Prüfung

- `scripts/quellen-faelligkeiten-test.js`: neue Gruppe „Katalog- und
  Profilwechsel nach abgeschlossenem Tagesplan …“; 30/30 grün nach Fix, auf
  `53042d977` rot (`AssertionError`).
- `scripts/quellen-planungsrest-test.js`: neue Gruppe „Abgeschlossenes Manifest
  bindet seinen Abschlusszeitpunkt …“; 9/9 grün nach Fix, auf `53042d977` rot.
- Zusätzlich grün über `node scripts/lokal.js`: `quellen-versorgungsstand-test`
  21/21, `morgen-abdeckung-test` 29/29, `cron-abdeckung-test` 30/30,
  `betriebsabdeckung-test` 19/19, `artikel-versionskonflikt-test` 40/40,
  `quellen-inhaltsversorgung-queue-test` 52/52, `quellen-automatik-test` 42/42.
- Kein Merge, keine Production-Schreibung, keine bezahlten Aufrufe.

## Offene externe Punkte

- Katalog-/Seed-Stand in Production: sieben fehlende Sollpakete, fehlender Pfad
  `rp-bb-havel-amtsblatt` und zwei aktive Bedarfszuordnungen; Behebung braucht
  eine freigegebene additive Katalogänderung (kein Produktionswrite in diesem
  Auftrag).
- Die zwei Teilbelege vom 30.12. und der alte Verteidigungsfehler vom 23.12.
  bleiben als historische Belege stehen; eine guardgesicherte Wiederaufnahme
  der Altfehlerzeilen wäre eine eigene Betreiberfreigabe (#1890).
- Der dritte Abdeckungsfehler (neben den zwei `bedarfszuordnung_fehlt`) ist
  einer der Codes `paket_ohne_wege`, `pflichtrolle_fehlt`,
  `pflichtklasse_fehlt`; die gespeicherte Quittung enthält keine
  Schwere-Zuordnung je Finding. Inhaltsrechte und fehlende Klassen bleiben
  getrennt zu klären.
