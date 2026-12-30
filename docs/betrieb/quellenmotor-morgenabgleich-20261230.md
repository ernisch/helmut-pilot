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
`tagesplan.quellenstand` (Version 2, über `manifestHash` geprüft) ausschließlich
globale aktive Wege mit ihrer kanonischen Abrufidentität. Der frühere
mandatsbezogene Profileintrag (`Mandats-ID` plus Such-Fingerabdrücke) wurde
nach dem Datenschutzbefund vollständig entfernt: der Stand enthält keine
Profile, keine Mandats-IDs, keine Mandats- oder Personensuch-Hashes und keine
personenbezogenen Katalogpfade. Personenbezogene Pfade werden über
Person-/Profilkennzeichen, persönliche Paketbindungen und bekannte Profil-IDs
ausgeschlossen. Alte v1-Stände mit Profileintrag gelten als ungültig und fallen
auf fail closed zurück. Personenbezogene fehlende Suchpositionen bleiben ohne
Planbeleg immer sichtbar (kein `profilkonfig_nach_tagesplan` mehr).

Der Fingerabdruck nutzt dieselbe kanonische Abrufidentität wie die
Manifestzuordnung (Pfad-/Quellkennung, Methode und kanonische URL). Eine reine
Umsortierung der Google-News-Parameter
`hl`/`gl`/`ceid`/`q` ändert die Identität nicht und verdeckt deshalb keine
fehlende Planposition; eine echte Ziel- oder Methodenänderung bleibt ein
belegter Übergang. Planung und Abgleich bilden den Fingerabdruck aus derselben
relationalen Katalogzeile (Kennung, Quellkennung, Methode, kanonische URL);
die nur im Planer vorhandene Legacy-Quelle wird nicht in den Fingerabdruck
übernommen. Sonst würde etwa beim unveränderten `rp-bundestag` (Legacy-Quelle
`bundestag` mit drei Feeds gegenüber relationaler Zeile `media` mit HIB-Feed)
eine echte Planlücke ohne Katalogänderung als `katalogwechsel_nach_tagesplan`
ausgeblendet. Fehlt die relationale Katalogzeile beim Einfrieren, wird für
diese Position `null` vermerkt; der Abgleich lässt die Lücke dann sichtbar,
statt eine unklare Herkunft als neuen oder geänderten Weg zu werten.
Erfassung (`planstand.erstelle`) und Abgleich
(`faelligkeitsabgleich`) nutzen außerdem dieselbe exportierte Definition
globaler Wege (`istGlobalerWeg`): bewusst ausgeschlossene persönliche oder
profil-/mandatsbezogene Wege werden in beiden Schritten verworfen und können
nicht später als angeblich neue globale Wege erscheinen. Profilkennungen
werden dabei nur exakt verglichen (kein Teiltreffer: `bund` darf
`rp-bundestag` nicht ausschließen); der Ausschluss begrenzt ausschließlich die
Übergangsausnahme, während der bisherige Bedarf für die Lückenprüfung erhalten
bleibt. Der optionale Planstand wird im Manifest-Adapter
(`quellen-planungsrest.js`) vor Hash und Persistieren weggelassen, wenn das
bestehende 1-MiB-Limit mit Cursorreserve sonst risse; die Einreihung des
Tagesplans läuft ohne ihn weiter, und der Abgleich meldet die Lücken sichtbar.
`lib/helmut/scalable-pipeline.js` schreibt diesen Stand beim
Planen; `lib/helmut/quellenarchitektur/faelligkeitsabgleich.js` behandelt eine
fehlende Sollposition nur dann als belegten Übergang
(`katalogwechsel_nach_tagesplan`), wenn der globale Weg im Planstand fehlt oder
sich seine kanonische Abrufidentität geändert hat. `cron-abdeckung.js` nimmt
diesen Übergangscode in die Quittungscodes auf. Ein bloßes `updated_at` beweist
keine relevante Änderung und unterdrückt keine Sollposition. Ohne gültigen
Planstand bleiben alle fehlenden Sollpositionen sichtbar (fail closed); das
gilt auch für das bestehende Manifest vom 30.12., das vor dieser Bindung
erstellt wurde.

Der Planstand wird mit der festen Auftragsliste vor dem Enqueue eingefroren und
liegt im bestehenden Manifest-JSONB; dafür ist weder eine Migration noch eine
Änderung an der Mandatslöschung nötig. Die Mandatslöschung bereinigt lediglich
`auftraege` und `tagesplan.zuteilung`/`reihenfolge`; `tagesplan.quellenstand`
bleibt erhalten, während ein geänderter `helmut_store.updated_at` den Abgleich
nicht mehr beeinflusst. Auch eine während einer unterbrochenen Einreihung
aktivierte Konfiguration bleibt deshalb ein Übergang; alte Manifeste ohne
`quellenstand` werden weiter gelesen und melden ihre Lücken sichtbar. Eine
Änderung nur am Kommunikationsstil setzt zwar `updated_at`, verdeckt aber keine
fehlende Mandats- oder Personensuche, weil dafür gar kein mandatsbezogener
Planbeleg existiert. Ein fehlender DIP-Zugang wird vor der Übergangsausnahme
als `dip_zugang_fehlt` gemeldet.

## Lokale Prüfung

- `scripts/quellen-faelligkeiten-test.js`: 32/32 mit den Gruppen „Nur ein
  belegter globaler Planungsstand unterscheidet Konfigwechsel von fehlender
  Sollposition“ (sachfremdes `updated_at`, relevanter Wechsel, kanonische
  Google-News-Parameterumsortierung, Altmanifest ohne Planstand fail closed,
  Nachweis dass weder Profil noch Mandats-ID im Stand landen), „Planbeleg
  bleibt bei Einreihungsfortsetzung und geändertem Speicherzeitstempel wirksam“
  (Einfrieren vor Enqueue, unterbrochene Einreihung, Mandatslöschungs-
  Bereinigung mit verschobenem `updated_at`) sowie „Sachfremde Profiländerung
  und DIP-Zugang lösen keine falsche Ausblendung aus“ (Kommunikationsstil,
  sichtbare personenbezogene Lücken, `dip_zugang_fehlt` vor Übergang). Rot auf
  `53042d977`, `e17610c9`, dem v1-Zwischenstand `3ae3ad6d9`, `dc731d1dd` und
  `39723ba0`: dort werden eine fehlende Planposition nach Parameterumsortierung,
  durch Legacy-Quelle im Planer bzw. nach der Bereinigung verdeckt, die
  Personensuche nach Stiländerung verschluckt, `dip_zugang_fehlt` übersprungen,
  Profil/Mandats-ID gespeichert oder ein bewusst ausgeschlossener
  Profil-Sachweg als neuer globaler Übergang gemeldet. Der Test nutzt für
  `rp-bundestag` die echte relationale Zeile und die echte Legacy-Quelle des
  Repositorys, mit und ohne Legacy-Anreicherung sowie mit unklarer Herkunft;
  zusätzlich sichert er den Erhalt des öffentlichen Bedarfs bei kurzer
  deaktivierter Profilkennung `bund` und das Weglassen des optionalen
  Planstands bei knappem Manifestbudget (rot auf `81539f620`).
- `scripts/quellen-planungsrest-test.js`: 8/8 grün (keine Manifeständerung).
- Zusätzlich grün über `node scripts/lokal.js`: `quellen-versorgungsstand-test`
  21/21, `morgen-abdeckung-test` 29/29, `cron-abdeckung-test` 30/30,
  `betriebsabdeckung-test` 19/19, `artikel-versionskonflikt-test` 40/40,
  `quellen-inhaltsversorgung-queue-test` 52/52, `quellen-automatik-test` 42/42.
- Kein Merge, keine Production-Schreibung, keine bezahlten Aufrufe.

## Offene externe Punkte

- **Offene Betreiberentscheidung 1:** additive Katalog-/Seed-Änderung in
  Production freigeben oder ablehnen; die konkrete lokale Änderungsliste,
  Vorwerte, Rechte, Tests und der Rückweg stehen getrennt in
  [Quellenkatalog-Vorbereitung](quellenkatalog-vorbereitung-20261230.md). Die
  sieben fehlenden Pakete sind sämtlich `prepared` und nicht `is_base`; sechs
  haben keine Wege, `regional-brandenburg` nur den pausierten manuellen
  Havel-Pfad. Der Havel-Pfad bleibt wegen ungeklärtem aktivem Bedarf und
  Nutzungsrechten eine eigene, nicht freigegebene Teilentscheidung. Die sieben
  vorbereiteten Pakete liefern noch keine Abrufe; daraus folgt weder eine
  Aktivierungsentscheidung noch ein behobener Morgenengpass.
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
