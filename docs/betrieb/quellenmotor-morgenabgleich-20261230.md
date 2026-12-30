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
  ist nicht Teil dieses Auftrags. Die exakten Schlüssel der zwei aktiven
  Bedarfszuordnungs-Lücken sind ohne Profilfelder nicht belegt; sie werden von
  den sieben fehlenden Sollpaketen getrennt geführt und nicht geraten. Der
  Havel-Pfad wird nicht als Katalogmaßnahme vorbereitet, solange kein aktiver
  Bedarf dafür belegt und seine Bedingungen nicht geklärt sind.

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

Ein erster Fix verglich nur `updated_at`/`updatedAt` mit dem Manifestabschluss;
das war zu breit, weil auch sachfremde Änderungen (Anzeigefeld,
Betriebsmetadaten) eine echte fehlende Sollposition verdeckt hätten. Nach der
Review-Gegenprobe ist der Planungsstand selbst die einzige zeitgebundene
Probe:

`lib/helmut/quellenarchitektur/planstand.js` bindet beim Manifestabschluss in
`tagesplan.quellenstand` (über `manifestHash` geprüft) die aktiven Wege mit
ihrem relevanten Wegfingerabdruck sowie je Profil die Hashwerte der erwarteten
Mandats- und Personensuchen. `lib/helmut/scalable-pipeline.js` schreibt diesen
Stand beim Planen; `lib/helmut/quellenarchitektur/faelligkeitsabgleich.js`
behandelt eine fehlende Sollposition nur dann als belegten Übergang
(`katalogwechsel_nach_tagesplan` bzw. `profilkonfig_nach_tagesplan`), wenn der
Weg im Planstand fehlt oder sich sein relevanter Fingerabdruck geändert hat
bzw. die Suchdefinition dort nicht enthalten ist. `cron-abdeckung.js` nimmt
diese Übergangscodes in die Quittungscodes auf. Ein bloßes `updated_at` beweist
keine relevante Änderung und unterdrückt keine Sollposition. Ohne gültigen
Planstand bleiben alle fehlenden Sollpositionen sichtbar (fail closed); das
gilt auch für das bestehende Manifest vom 30.12., da es vor dieser Bindung
erstellt wurde.

Der Planstand wird mit der festen Auftragsliste vor dem Enqueue eingefroren und
liegt im bestehenden Manifest-JSONB; dafür ist weder eine Migration noch eine
Änderung an der Mandatslöschung nötig. Die Mandatslöschung bereinigt lediglich
`auftraege` und `tagesplan.zuteilung`/`reihenfolge`; `tagesplan.quellenstand`
bleibt erhalten, während ein geänderter `helmut_store.updated_at` den Abgleich
nicht mehr beeinflusst. Auch eine während einer unterbrochenen Einreihung
aktivierte Konfiguration bleibt deshalb ein Übergang; alte Manifeste ohne
`quellenstand` werden weiter gelesen und melden ihre Lücken sichtbar. Die
Ausnahme gilt je Suchdefinition, nicht für das ganze Profil: eine reine
Kommunikationsstil-Änderung setzt zwar `updated_at`, lässt die erwarteten
Suchfeeds aber unverändert und verdeckt keine fehlende Mandats- oder
Personensuche. Ein fehlender DIP-Zugang wird vor der Übergangsausnahme als
`dip_zugang_fehlt` gemeldet.

## Lokale Prüfung

- `scripts/quellen-faelligkeiten-test.js`: 32/32 mit den Gruppen „Nur ein
  belegter Planungsstand unterscheidet Konfigwechsel von fehlender
  Sollposition“ (sachfremdes `updated_at`, relevanter Wechsel, Altmanifest ohne
  Planstand fail closed), „Planbeleg bleibt bei Einreihungsfortsetzung und
  geändertem Speicherzeitstempel wirksam“ (Einfrieren vor Enqueue, unterbrochene
  Einreihung, Mandatslöschungs-Bereinigung mit verschobenem `updated_at`) sowie
  „Sachfremde Profiländerung und DIP-Zugang lösen keine falsche Ausblendung
  aus“ (Kommunikationsstil, gemischte Suchdefinitionen, `dip_zugang_fehlt` vor
  Übergang). Auf `53042d977` und auf dem zu breiten Zwischenstand `e17610c9`
  rot: dort wird der neue Weg nach der Bereinigung wieder als Lücke gemeldet,
  die Personensuche nach Stiländerung verschluckt und `dip_zugang_fehlt`
  übersprungen.
- `scripts/quellen-planungsrest-test.js`: 8/8 grün (keine Manifeständerung).
- Zusätzlich grün über `node scripts/lokal.js`: `quellen-versorgungsstand-test`
  21/21, `morgen-abdeckung-test` 29/29, `cron-abdeckung-test` 30/30,
  `betriebsabdeckung-test` 19/19, `artikel-versionskonflikt-test` 40/40,
  `quellen-inhaltsversorgung-queue-test` 52/52, `quellen-automatik-test` 42/42.
- Kein Merge, keine Production-Schreibung, keine bezahlten Aufrufe.

## Offene externe Punkte

- **Offene Betreiberentscheidung 1:** additive Katalog-/Seed-Änderung in
  Production für die sieben fehlenden Sollpakete und den fehlenden Pfad
  `rp-bb-havel-amtsblatt` freigeben oder ablehnen (kein Produktionswrite in
  diesem Auftrag; Havel nur bei belegtem aktivem Bedarf und geklärten
  Bedingungen).
- **Offene Betreiberentscheidung 2:** die exakten Schlüssel der zwei aktiven
  Bedarfszuordnungs-Lücken über den authentisierten Resolver bestätigen
  lassen; ohne Profilfelder bleibt die Zuordnung unbelegt.
- Die zwei Teilbelege vom 30.12. und der alte Verteidigungsfehler vom 23.12.
  bleiben als historische Belege stehen; eine guardgesicherte Wiederaufnahme
  der Altfehlerzeilen wäre eine eigene Betreiberfreigabe (#1890).
- Der dritte Abdeckungsfehler (neben den zwei `bedarfszuordnung_fehlt`) ist
  einer der Codes `paket_ohne_wege`, `pflichtrolle_fehlt`,
  `pflichtklasse_fehlt`; die gespeicherte Quittung enthält keine
  Schwere-Zuordnung je Finding. Inhaltsrechte und fehlende Klassen bleiben
  getrennt zu klären.
