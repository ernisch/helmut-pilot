# Verbleibende Quellenrestversorgung (30.12.2026)

**Status:** Lokale Analyse und Behebung eines bestätigten technischen Defekts auf Branch
`orchestrator/helmut-quellenversorgung/root` (Basis `origin/main 6fdaa9ceb`, #1893 auf
#1895/#1892/#1890). Kein Merge, kein Release, keine Produktionsschreibzugriffe, keine
Migration, keine Potsdam-Adapteränderung, keine Quellenaktivierung, kein Astra-Review.
Produktionsangaben sind bereinigte Aggregate aus dem lesenden Bericht des Orchestrators;
es wurden keine Profile, Inhalte oder Zeilen abgefragt.

## 1 · Produktionsbelege

- `process_runs`, prozess `quellen-abdeckung`: 30.12. 13:01:19–13:01:30 und
  13:16:10–13:16:20 Berlin, mode `crawl`, Version `404876dc`, status `blocked`,
  reason `unbekannt`, `fehlendePlanpositionen` und `offeneAbrufbelege` beide `NULL`.
  Die Codes enthalten `faelligkeitsabgleich_unbekannt`; `quellenlauf_unvollstaendig`
  ist **nicht** enthalten.
- RPC-Kandidatenzahl zum Stand 30.12. 13:15 Berlin: **2049** (59 wartend, 0 laufend,
  490 fehlgeschlagen, 1500 erledigt im Siebentagefenster; davon 488 alte
  offene/Fehler). Die 5000er-Lesegrenze des Fälligkeitslesers ist damit als Ursache
  dieses beobachteten Vorfalls ausgeschlossen; eine nicht belegte lokale Änderung an
  dieser Grenze wurde vollständig zurückgenommen.
- Manifeste 29.12. und 30.12. vorhanden, beide `fertig`, jeweils 198 Planaufträge,
  beide **ohne** `quellenstand`. Kein Beleg für eine Löschung oder ein Manifest-Cleanup
  am 29./30.12.; die dokumentierte einmalige technische Bereinigung war am 28.12.

## 2 · Bestätigter technischer Defekt (behoben)

In `lib/helmut/quellenarchitektur/faelligkeitsabgleich.js` destrukturierte #1892 nur
noch `{ istProfilNamenssuche }` (Zeile 111), verwendete aber bei gesetztem `last_error`
weiterhin `istProfilSachsuche(q)` (Zeile 278). Vor #1892 waren beide importiert. Jeder
wartende oder fehlgeschlagene Quellenauftrag mit Fehlertext scheitert damit mit
`ReferenceError: istProfilSachsuche is not defined`. Das pauschale Catch in
`lib/helmut/quellenarchitektur/cron-abdeckung.js` macht daraus `zustand: "unbekannt"` →
`status: blocked` mit Code `faelligkeitsabgleich_unbekannt` und ohne Plan-/Abrufzähler.
Das entspricht exakt der Produktionssignatur 13:01/13:16 (Laufzeit rund 10 s) und
erklärt zugleich, warum `quellenlauf_unvollstaendig` fehlt.

**Fix:** Beide Profilsuch-Helfer werden wieder aus `../oeffentliche-suchbegriffe`
geladen. Dadurch läuft der Abgleich erneut und liefert die erwarteten Lücken sichtbar
(`eingeschraenkt`) statt `unbekannt`.

**Regression:** `scripts/quellen-faelligkeiten-test.js` prüft über den echten
`C.lese`-Pfad einen `fehlgeschlagen`-Auftrag mit `last_error` und erwartet
`zustand: "eingeschraenkt"`, `abruf: "fehlgeschlagen"`, `grund: "abruf_endfehler"` und
einen nichtleeren `blocker`. Vor dem Fix ist der Test rot (`ReferenceError`), danach
33/33. Lokal grün: `cron-abdeckung` 30/30, `quellen-versorgungsstand` 21/21,
`quellen-planungsrest` 9/9, `betriebsabdeckung` 20/20, `abdeckungspruefung` 35/35,
`morgen-abdeckung` 29/29, `quellen-automatik` 42/42.

**Separate Beobachtung (nicht geändert):** Das pauschale Catch in `cron-abdeckung.js`
verschleiert die konkrete Ursache (hier den Programmierfehler) zu `unbekannt`. Es ist
kein Teil dieses kleinen Fixes, sollte aber künftig zwischen Zeitbudget, Lesefehler und
unerwartetem Programmierfehler unterscheiden bzw. den bereinigten Ursachenhinweis
sichtbar halten.

## 3 · Abgleich der übrigen Restbefunde

- **7 `missingExpectedPackages`:** echte fehlende `prepared`-Katalogzeilen, kein
  Codefehler: `regional-berlin`, `regional-brandenburg`, `partei-cdu-berlin`,
  `partei-spd-berlin`, `partei-gruene-berlin`, `partei-cdu-brandenburg`,
  `partei-spd-brandenburg`. Block A ist in
  [Quellenkatalog-Vorbereitung](quellenkatalog-vorbereitung-20261230.md) vorbereitet;
  keine Produktionsschreibung und keine Aktivierung.
- **2 aktive `bedarfszuordnung_fehlt`:** `regional-brandenburg` (eine derselben
  fehlenden Paketzeilen) und `regionalpaket:brandenburg` (Resolver-Platzhalter,
  dokumentiert in §9.2 der Vorbereitung). Ohne Produktentscheidung keine Änderung.
- **2 Teilmorgenpakete:** HIB-Altbelege `rp-bt-fach-auswaertiges-rss` und
  `rp-bt-fach-verteidigung-rss`. Die Ursache ist mit #1890 behoben; #1893 (in HEAD)
  veröffentlicht die erholte Versorgung im Nachzug. Die Altbelege bleiben als
  damalige Teilbelege sichtbar.
- **Folgetagplan / Planstand:** Der Planstand aus #1892 (`tagesplan.quellenstand`,
  Version 2) wird erst beim nächsten Manifestabschluss gebunden (31.12. 00:01 Berlin).
  Das 30.12.-Manifest bleibt bis dahin ohne Planstand und fail-closed mit
  `rp-bb-plenum`- bzw. Suchlücken geschlossen.

## 4 · Regional/Potsdam zusammengeführt

`regional-brandenburg` und `regionalpaket:brandenburg` stehen für echte fehlende
journalistische Regionalversorgung. Der Potsdam-Test des Orchestrators zeigte lesbaren
Amtsblatt-Text mit der vorhandenen PDF-Funktion, aber kein zuständiges
Potsdam-/eForms-Importmodul und keine Havel-Zuordnung für Potsdam I; eForms und
Teilnahmefristen sind im normalen Pfad nicht vorhanden. Das Amtsblatt ist
`official_primary` (kommunale Beschlüsse) und deckt keine journalistische Rolle ab;
der Weg bleibt `paused/manual` mit offener Rechteprüfung. Für den bestehenden
Pilotumfang ist damit eine eng begrenzte Ergänzung nötig: ein rechtegeklärter
journalistischer Regionalweg (oder eine ausdrückliche Betreiberentscheidung zum
Umfang). Amtliche lokale Dokumente (Amtsblatt/Vergabe) brauchen zusätzlich eine eigene
geklärte Rechte-/Mappings-/Adapterentscheidung außerhalb dieses Auftrags; eine
Abdeckung wird nicht erfunden.

## 5 · Erst am nächsten regulären Plan (31.12.) belegbar

- gebundenes Planstand-Feld (`tagesplan.quellenstand`) im neuen Manifest,
- `rp-bb-plenum` als Planposition,
- Profil-Mandatsprojektion und Suchpositionen,
- neue Morgenquittungen und erholte Versorgung im Nachzug,
- tatsächlich reduzierte Planlücken.

Offene Betreiberentscheidungen: (1) additive Katalogänderung Block A für die sieben
vorbereiteten Paketzeilen, (2) Bestätigung der exakten Bedarfsschlüssel über den
authentisierten Resolver, (3) Umfang und Rechte eines journalistischen
Regionalwegs sowie eine separate Entscheidung zu amtlichen lokalen Dokumenten.
