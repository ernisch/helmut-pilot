# Quellenkatalog: lokale Vorbereitung der fehlenden Berlin/Brandenburg-Einträge

Stand: 30.12.2026. Rein lokale Vorbereitung anhand des committeten Modells,
der Seeds und der bereinigten Aggregate aus dem Morgenabgleich. Keine
Production-Abfrage, keine Production-Schreibung, keine Aktivierung, keine
Rohdaten und keine Profilfelder. Die konkrete Änderung bleibt bis zur
Betreiberfreigabe liegen.

## 1 · Wirklich aktiver Pflichtbedarf

- Die bereinigten Aggregate nennen sieben im lokalen Sollbestand vorhandene,
  in Production fehlende Pakete sowie den fehlenden Pfad
  `rp-bb-havel-amtsblatt`; zugleich sind zwei aktive Profile vollständig und
  nicht synthetisch. Die exakten Schlüssel der zwei aktiven
  `bedarfszuordnung_fehlt`-Meldungen sind ohne authentisierten Resolver nicht
  belegt und werden hier nicht geraten.
- Keines der sieben fehlenden Pakete ist `is_base` oder `active`; alle stehen
  lokal auf `prepared`. Sechs Pakete haben null Abrufwege.
  `regional-brandenburg` hat genau einen Weg (`rp-bb-havel-amtsblatt`), und
  dieser steht auf `status='paused'`, `activation_mode='manual'`,
  `rights_review_required=true`. Keiner dieser Einträge erzeugt im Plan einen
  Abrufauftrag.
- Ein fehlendes aktives Pflicht-Basispaket oder ein fehlender aktiver
  Pflichtweg ist damit nicht belegt. Die Lücken sind zunächst
  Katalogvollständigkeit für vorbereitete, optionale Pakete, nicht ein
  nachgewiesener aktiver Pflichtbedarf. Die vorhandenen Pflichtbasen und die
  bereits aktiven Wege bleiben unberührt.
- Die sieben vorbereiteten Pakete liefern noch keine Abrufe. Aus dieser
  Vorbereitung folgt weder eine Aktivierungsentscheidung noch ein behobener
  Morgenengpass; beides bleibt eine eigene, ausdrückliche Entscheidung auf
  Grundlage der dann aktuellen Bedarfs- und Rechtebelege.

## 2 · Fehlende Katalogeinträge (konkrete Liste)

Quelle: `supabase/seeds/20260713_source_architecture_seed.sql` (generiert aus
`buildFullModel()`; Generator `scripts/generate-source-architecture-seed.js`).
Die Zeilen sind im kommitteten Seed bereits vorhanden und müssen nicht neu
erzeugt werden.

### A · Sieben Paketzeilen (`source_packages`)

Alle mit `status='prepared'`, `is_base=false`, `political_level='land'`:

| id | key | geography_id | required_classes |
| --- | --- | --- | --- |
| `pkg-regional-berlin` | `regional-berlin` | `geo-land-berlin` | `landesparlament, landesregierung, regionale_leitmedien, oer_landesberichterstattung, wahlkreismedien, regionalquellen` |
| `pkg-regional-brandenburg` | `regional-brandenburg` | `geo-land-brandenburg` | wie `pkg-regional-berlin` |
| `pkg-partei-cdu-berlin` | `partei-cdu-berlin` | `geo-land-berlin` | `partei_pilot, fraktion_pilot` |
| `pkg-partei-spd-berlin` | `partei-spd-berlin` | `geo-land-berlin` | `partei_pilot, fraktion_pilot` |
| `pkg-partei-gruene-berlin` | `partei-gruene-berlin` | `geo-land-berlin` | `partei_pilot, fraktion_pilot` |
| `pkg-partei-cdu-brandenburg` | `partei-cdu-brandenburg` | `geo-land-brandenburg` | `partei_pilot, fraktion_pilot` |
| `pkg-partei-spd-brandenburg` | `partei-spd-brandenburg` | `geo-land-brandenburg` | `partei_pilot, fraktion_pilot` |

Die vollständigen Namen und `purpose`-Texte entsprechen exakt den Seed-Zeilen
`pkg-regional-*` und `pkg-partei-*` (Seed-Datei, Abschnitt Quellenpakete).
Keine Statusänderung an bestehenden Paketen.

### B · Nur bedingt: Havel-Pfad, Herausgeber und Paketbindung

Getrennt von A, nur bei nachgewiesenem aktivem Bedarf und geklärten
Nutzungsrechten:

- `publishers`: `publisher-stadt-brandenburg.de` — Name
  `Stadt Brandenburg an der Havel – Amtsblatt`, Domain
  `stadt-brandenburg.de`, Typ `parliament`, Rolle `official_primary`,
  Vertrauen `unbekannt`, Lebenszyklus `active`, `entity_id=null` (Seed-Zeile
  im Abschnitt Herausgeber). Falls die Zeile bereits identisch existiert, nur
  verwenden; bei Abweichung abbrechen.
- `retrieval_paths`: `rp-bb-havel-amtsblatt`, `publisher_id` wie oben,
  `legacy_source_id='bb-havel-amtsblatt'`, Name
  `Stadt Brandenburg an der Havel – Amtsblatt`, `method='html'`,
  `url='https://www.stadt-brandenburg.de/rathaus/amtsblatt'`, `query=null`,
  `parser='landesfakten'`, `priority=65`, `status='paused'`,
  `activation_mode='manual'`, `is_critical=false`, `max_items=1`,
  `represents_type=null`.
- `package_paths`: `pkg-regional-brandenburg` ↔ `rp-bb-havel-amtsblatt`.
- Keine weiteren erwarteten Ebenen/Geografien oder Topic-/Entity-Zeilen sind
  für diesen Pfad im Seed hinterlegt. Die Geografien `geo-land-berlin` und
  `geo-land-brandenburg` müssen vorhanden sein (Vorprüfung).

## 3 · Nutzungsrechte (getrennt je Eintrag)

- **Sechs leere Pakete** (`regional-berlin` sowie die fünf Landespartei-Pakete):
  Das Anlegen der Paketzeilen ohne Wege löst keine Abrufe aus und braucht keine
  Inhaltsrechte. Für spätere Wege fehlen jeweils belegter Serienabruf und
  konkrete Nutzungsrechte; die Pakete planen weiterhin keine Abrufe.
- **Landespartei-Pakete:** Die lokale Mandatsmatrix führt Herausgeberseiten nur
  als Recherche-Einstiege. Für die Seriennutzung fehlen belegte Abrufwege und
  konkrete Rechte- und Attributionsbelege. Keine Partei- oder
  Fraktionsdirektwege anlegen oder aktivieren.
- **`regional-berlin`:** Amtliche WP20-Wahlkreisoriginale und zehn
  OParl-Systemverweise sind als Nachweise gebunden; CC BY 3.0 DE ist am
  jeweiligen Systemkopf belegt. Einzelobjekte, Texte und Anhänge haben eine
  eigene Prüfgrenze. Automatisierte Bezirkswege, flächendeckend belegte
  Wahlkreismedien und regionaler Volltext sind nicht freigegeben; das Paket
  bleibt ohne Abrufweg.
- **`rp-bb-havel-amtsblatt`:** Der amtliche Jahresindex und die PDF-Bindung an
  Ausgabe, Datum und Sitzungstag sind lokal belegt; die `robots.txt` sperrt
  Index und PDF-Pfad nicht. Robots ist keine Nutzungslizenz. Verwertbar
  belegt sind öffentliche Beschlussnummern und Sitzungstage aus ausdrücklich
  öffentlichen Abschnitten; Amtsblatttexte und Personenangaben gehören nicht
  zum festgehaltenen Umfang. Lokal trägt der Weg `rights_review_required=true`
  und `usage_policy=null`. Für regelmäßige regionale Verarbeitung fehlen
  Rechtefreigabe und Serienabrufnachweis. Der Weg bleibt `paused/manual` und
  wird nicht aktiviert.

## 4 · Vorwerte und Prüfschranken vor jeder Anwendung

Die Anwendung ist nicht Teil dieses Auftrags. Vor einer späteren Freigabe
muss eine rein lesende Vorprüfung die exakten Vorwerte erfassen und bei
Abweichung abbrechen:

1. Je der sieben Paket-IDs und -Keys existiert **0** Zeile in
   `source_packages`; `pkg-regional-brandenburg` und die Partei-Pakete sind
   weder vorhanden noch umbenannt.
2. `rp-bb-havel-amtsblatt` existiert **0**-mal in `retrieval_paths`;
   `bb-havel-amtsblatt` ist nicht unter anderer ID vorhanden.
3. Der Herausgeber `publisher-stadt-brandenburg.de` existiert **0**-mal oder
   exakt mit den obigen Werten; bei Abweichung abbrechen.
4. Die Paketbindung `(pkg-regional-brandenburg, rp-bb-havel-amtsblatt)`
   existiert **0**-mal in `package_paths`.
5. `geo-land-berlin` und `geo-land-brandenburg` existieren je **1**-mal in
   `geographies`.
6. Die bestehenden Paketzeilen (insbesondere `brandenburg-basis`,
   `berlin-basis`, `die-linke-berlin`, `die-linke-brandenburg`) werden nicht
   verändert; ihre Status-, Klassen- und Pfadwerte werden vorher schriftlich
   gesichert.

Der allgemeine Seed-Generator verwendet `ON CONFLICT ... DO UPDATE` und würde
bestehende Zeilen überschreiben. Für diese Änderung daher **nicht** den
gesamten Seed anwenden, sondern nur die obigen, exakt begrenzten Zeilen
additiv mit `ON CONFLICT DO NOTHING` und Zeilenzahlkontrolle einfügen
(Transaktion, Abbruch bei jeder Vorwertabweichung). Block A und Block B bleiben
getrennte Transaktionen. Keine Status- oder Aktivierungsänderung.

## 5 · Kanonische lokale Tests

Alle über `node scripts/lokal.js`, rein lokal und ohne Production-Zugriff:

- `scripts/seed-drift-test.js`: grün (kommitteter Bund- und Landesmodul-Seed
  bytegleich zum Generator).
- `scripts/paketvollstaendigkeit-test.js`: 101 PASS, 0 FAIL; bestätigt die
  erwarteten 61 Pakete, `regional-berlin` mit 0 Wegen, `regional-brandenburg`
  mit genau dem pausierten/manuellen Havel-Weg und alle vorbereiteten Pakete
  als nicht aktiv.
- `scripts/paketzuweisung-nachweis-test.js`: 151 PASS, 0 FAIL;
  `source-architecture-test.js`: 101 PASS, 0 FAIL;
  `abdeckungspruefung-test.js`: 35/35; `landesmodul-seed-test.js`: 21 Wege,
  grün; `brandenburg-havel-amtsblatt-test.js`: grün;
  `berlin-neutralitaet-test.js`: grün.
- `scripts/landesfakten-abruf-test.js`: lokal nicht vollständig lauffähig,
  weil das Umgebungspaket `pdfjs-dist` fehlt (bekannter lokaler
  Umgebungsfehler, kein Katalogbefund).

## 6 · Rückweg

- Block A: Die sieben neu eingefügten `source_packages`-Zeilen exakt per ID
  löschen (vorher Zeilenzahl 7 bestätigen); keine anderen Pakete, Wege oder
  Bindungen ändern.
- Block B (falls je angewendet): in Abhängigkeitsreihenfolge zuerst die
  `package_paths`-Zeile, dann `retrieval_paths` (`rp-bb-havel-amtsblatt`),
  danach den nur dafür neu angelegten Herausgeber löschen. Voraussetzung ist
  die Vorprüfung „0 vorhanden“ und die Bestätigung, dass keine abhängigen
  Einträge (z. B. erwartete Dimensionen) angelegt wurden.
- Da alle Wege `paused/manual` sind und keine Aktivierung erfolgt, entstehen
  durch die Änderung keine Abrufaufträge. Nach dem Rückweg erneut lesend
  prüfen: Vorwerte wiederhergestellt, keine neuen Paket-/Weg-Referenzen.

## 7 · Ungeklärte Punkte (nicht durch diesen Auftrag entschieden)

- Exakte Schlüssel der zwei aktiven `bedarfszuordnung_fehlt`-Lücken; sie
  werden nicht mit den sieben Paketen gleichgesetzt.
- Ob die zwei aktiven Profile tatsächlich eines der vorbereiteten Pakete
  anfordern und ob daraus ein aktiver Pflichtbedarf folgt.
- Aktiver Havel-Mandatsbezug (Wahlkreise 16/17 in WP8 oder ausdrücklich
  eingetragene Stadtregion), Rechtefreigabe und Serienabrufnachweis.
- Nutzungsrechte und belegte Abrufwege für die späteren Partei-/Fraktions- und
  Regionalwege.
- Vorhandensein/Abweichung des Herausgebers und der Geografien in Production
  (nur lesende Vorprüfung vor Freigabe).
- Betreiberfreigabe für Block A und getrennt für Block B; keine Aktivierung
  ohne eigene Freigabe.

## 8 · Lesebeleg für die aktiven Zuordnungslücken und den dritten Abdeckungsfehler

- **Regulärer Verwaltungsweg:** `GET /api/admin/sources-status` liefert das
  vollständige `abdeckung`-Objekt. In `abdeckung.findings` stehen je Befund
  `code`, `level` (`fehler`/`warnung`/`hinweis`) und bei Paket-/Bedarfsbefunden
  `packageKey`. Die vier in Frage kommenden Codes sind laut
  `BEFUNDSTUFEN` Fehler: `bedarfszuordnung_fehlt`, `paket_ohne_wege`,
  `pflichtrolle_fehlt`, `pflichtklasse_fehlt`; bei fehlendem aktivem Bedarf
  wird `level` auf `hinweis` herabgestuft. `bedarfszuordnung_fehlt` trägt
  zusätzlich `profileId` — die darf in der Ausgabe nicht enthalten sein.
- **Bestehende Berechtigung:** Die Route verlangt die Rolle `admin` über
  `requireRoleOr403(response, authUser, "admin")`; anonyme oder ungültige
  Sitzung ergibt 401, Abgeordneter/Referent 403, Admin ohne Mandat 200
  (`scripts/sprint-a-admin-leserouten-test.js`,
  `docs/backend-isolated/sprint-a-pruefbeleg-20261104.json`). Keine neue
  Route, Rolle oder Umgehung nötig.
- **Vorhandene bereinigte Betriebsquittung:** Nein. Der Prozesslauf
  `quellen-abdeckung` speichert über `summarizeBetriebsabdeckung` nur
  `summary`-Zähler (u. a. `missingAssignments`, `errors`, `warnings`) und in
  `findingCodes`/`telemetrie.aufloesungen` eindeutige Codes (höchstens 20),
  Warnungen nur als `warnungenNachGrund`-Zähler. `packageKey` und der
  `level`/`activeDemand` je Befund fehlen dort. Die bestehende Quittung kann
  daher weder die zwei Paketschlüssel noch den dritten Fehlercode sicher
  liefern.
- **Kleinster Beleg:** Ein authentifizierter Admin-Aufruf an
  `GET /api/admin/sources-status` (erweiterte Verwaltung „Quellen &
  Watchdog“, Karte „Gleiche Regeln für die Quellenversorgung“; die neue
  einfache Ansicht „Betrieb → Quellen“ rendert die Befundtabelle nicht),
  ausgewertet ausschließlich als:

  ```js
  abdeckung.findings
    .filter(f => f.level === "fehler")
    .map(({ code, packageKey }) => ({ code, packageKey }))
  ```

  Erwartete öffentliche Ergebnisform: zweimal
  `{ code: "bedarfszuordnung_fehlt", packageKey: <Schlüssel> }` plus einmal
  `{ code: <paket_ohne_wege|pflichtrolle_fehlt|pflichtklasse_fehlt>, packageKey: <Schlüssel> }`.
  `profileId`, `message`, `profiles` und `paths` werden nicht übernommen.
  Die konkreten Schlüssel und der dritte Code bleiben bis zu diesem
  geschützten Lesebeleg offen und werden nicht geraten.

## 9 · Befunde aus dem geschützten Lesebeleg (30.12.2026)

Bereinigtes Ergebnis des Admin-Lesewegs, ohne Profilfelder: genau drei
`level: "fehler"`-Befunde — `pflichtklasse_fehlt` auf `brandenburg-basis`
(`drucksachen`, `schriftliche_anfragen`), danach zweimal
`bedarfszuordnung_fehlt` für `regional-brandenburg` und
`regionalpaket:brandenburg`. Daraus folgt keine Freigabe für Aktivierung.

### 9.1 `pflichtklasse_fehlt` auf `brandenburg-basis` (drucksachen, schriftliche_anfragen)

Lokal reproduzierbare Ursache (Modell-/Methoden-Drift, nicht fehlender Weg):

- Der vorbereitete amtliche Pfad `rp-bb-plenum` stammt aus
  `seeds/landesmodule-quellen.js` und trägt dort die In-Memory-Methode
  `opendata_xml` mit `covers = [plenum, drucksachen, schriftliche_anfragen,
  gesetzgebung]`. Der Seed-Generator `generate-landesmodul-seed.js` bildet
  `opendata_xml`/`api_xml` auf die DB-Methode `structured_download` ab; die
  DB-Spalte erlaubt nur `rss`, `api`, `html`, `googlenews_search`,
  `structured_download`.
- `paket-vollstaendigkeit.buildCompletenessModel()` liefert den erwarteten
  Pfad weiterhin mit `method: "opendata_xml"`. `buildBetriebsabdeckung()`
  verwirft bei `actual.method !== expected.method` die Policy des Pfades
  (`configurationDrift`). Der reale DB-Eintrag trägt keine
  `coverage_classes` (die Tabelle hat keine solche Spalte); dadurch fallen
  die vier Klassen von `rp-bb-plenum` als Beleg aus. Andere Wege in
  `brandenburg-basis` decken `plenum` und `gesetzgebung`, aber nicht
  `drucksachen`/`schriftliche_anfragen`; genau diese zwei Klassen werden
  gemeldet.
- Lokale synthetische Nachstellung mit produktionsähnlichem Katalog (sieben
  `prepared`-Pakete und `rp-bb-havel-amtsblatt` fehlen, synthetisches
  Brandenburg-Landtagsprofil, `rp-bb-plenum` als `healthy/auto`-Zeile mit
  DB-Methode `structured_download`): `configurationDrift = ["rp-bb-plenum"]`,
  `brandenburg-basis.missingClasses = ["drucksachen","schriftliche_anfragen"]`,
  `pflichtklasse_fehlt` auf `brandenburg-basis`. Keine Profildaten, keine
  Production-Schreibung.
- Mögliche Korrektur (nicht angewendet, eigener Katalogschritt): Methode in
  Completeness-/Policy-Pfaden genauso normalisieren wie im DB-Seed oder
  beim Drift-Vergleich normalisiert vergleichen; Regression mit
  `seed-drift-test`, `paketvollstaendigkeit-test` und
  `abdeckungspruefung-test` plus rotem Nachweis.

Vorbereiteter amtlicher Weg, Rechte, Attribution, Serie und Rückweg:

- **Weg:** `rp-bb-plenum` (`legacy_source_id=bb-plenum`, Herausgeber
  `publisher-parlamentsdokumentation.brandenburg.de`, URL
  `https://www.parlamentsdokumentation.brandenburg.de/opendata/exportWP8.xml`,
  Methode `structured_download`, Parser `pardok-xml`, Priorität 60,
  `max_items=16`, `is_critical=true`, Paket `brandenburg-basis`). Eine
  Rohquelle deckt vier Klassen; sie wird nicht je Klasse doppelt abgerufen.
  Lokal steht der Seed auf `needs_review/manual`; nach bereinigtem Aggregat
  ist die Production-Zeile am 30.12. 01:29 Berlin `healthy/auto` aktiviert
  worden (nach Manifestabschluss, erster regulärer Plan 31.12.), ohne
  bisherigen Manifestauftrag.
- **Nutzungsrechte:** GovData weist den WP8-Export als amtliches Werk nach
  § 5 Abs. 1 UrhG aus; der Datensatz wird täglich aktualisiert. Die
  `robots.txt` enthält die ausdrückliche Ausnahme `Allow: /opendata/` vor
  `Disallow: /`, gebunden an den Exportpfad. Verlinkte PDF-Dokumente werden
  nur referenziert; automatischer PDF-Abruf und Textübernahme brauchen einen
  separaten Download- und Rechtenachweis. Die RSS-Familien auf
  `landtag.brandenburg.de` liegen außerhalb der Ausnahme und bleiben ohne
  belegte kommerzielle Textrechte gesperrt.
- **Attribution:** Der amtliche Datensatz ist als amtliches Werk ausgewiesen;
  im WP8-Ausgabebeleg sind lokal nur `datensatzUrl` und `begrenzt` gesetzt.
  Eine explizite Lizenz-/Herausgeber-/Bearbeitungskennzeichnung wie beim
  Berliner PARDOK-Beleg (`lizenzUrl`, `herausgeber`, `bearbeitung`) ist für
  WP8 noch nicht verdrahtet bzw. belegt und vor kommerzieller Textausgabe
  separat zu klären.
- **Serien-/Zuordnungsfähigkeit:** `brandenburg-wp8-serienstand.js` prüft
  XML-Struktur, Dokumenttitel (optional, max. 500 Zeichen), Hash und
  Originalverweise; `landesfakten-abruf.serienProfilGeeignet` bindet
  `rp-bb-plenum` an Brandenburger Landtagsmandate der WP8. Der Leser ist auf
  sieben Berliner Tage und 60 Dokumente begrenzt und erscheint nur im
  Lage-Kontext (nicht Radar/Briefing). Lokal grün:
  `brandenburg-wp8-serienstand-test`, `parlamentsbelege-produkt-test` 37/37;
  die SQL-Migrationsprüfung ist im Beleg
  [Offene Originalwege](offene-originalwege-20261212.md) mit 10/10
  dokumentiert; `landesfakten-abruf-test` ist in dieser Umgebung ohne
  `pdfjs-dist` blockiert.
- **Abgrenzung zu #1888/Metadaten-Titelgrenze und Paketmapping:**
  `landesmodule-verifikation.js` führt `bb-plenum` mit `drucksachen` und
  `schriftliche_anfragen`; `landesmodule-kandidaten.js` bindet beide Klassen
  als Typfilter an dieselbe `exportWP8.xml` (keine zweite Rohquelle). Der
  Serienleser akzeptiert `Drs`/`Drucksache` und die Vorgangstypen inklusive
  `Anfrage`; die freigegebene Metadaten-/Titelgrenze aus #1888 erlaubt nur
  Metadaten und den optionalen direkten `<Titel>` (max. 500 Zeichen), keine
  PDF- oder Textübernahme, und schließt die beiden Klassen nicht aus. Das
  installierte Paketmapping bindet `rp-bb-plenum` an `pkg-brandenburg-basis`.
  Die WP8-Nachkontrolle nach 00:15 ist der erste reguläre Primärbeleg des
  aktivierten Wegs; falls ihr tatsächlicher Umfang die Klassen ausdrücklich
  ausschließt, besteht der kleinste Änderungsbedarf darin, die
  Typfilter-/Klassenabbildung in derselben WP8-Serie bzw. im Seed zu
  korrigieren — ohne neue Quelle und ohne Ableitung von PDF-/Textfreigaben.
- **Aktivierung/Rückweg:** Im Repo existiert für Brandenburg kein eigenes
  Aktivierungs-SQL wie die Berliner Aktivierungsskripte; Berliner
  Aktivierungsregeln verlangen ausdrücklich, dass `brandenburg-basis` und
  `rp-bb-*` unverändert vorbereitet/inaktiv bleiben. Die WP8-Lesepfad-
  Migration `20261212190000_brandenburg_wp8_lesepfad.sql` hat einen
  Rollback, der nur die Lesefunktionen entfernt; die Titel-Folgemigration
  `20261230120000_brandenburg_wp8_titel.sql` hat einen Rollback auf die alte
  Funktion. Vor einem Titel-Rückweg ist die WP8-Quelle bzw. der Auftrag
  geordnet zu deaktivieren; ein Mischbestand sperrt mit dem Altleser fail
  closed bis zur erneuten Folgemigration. Für einen Katalog-Rückweg wären
  die Vorwerte (`status`, `activation_mode`, Paketstatus) guardgesichert
  wiederherzustellen; beides ist nicht angewendet.

### 9.2 `bedarfszuordnung_fehlt`: `regional-brandenburg` und `regionalpaket:brandenburg`

- `regional-brandenburg` entsteht in `buildAbdeckungspruefung()` aus dem
  angeforderten Paketschlüssel, der im installierten Katalog fehlt
  (`keys.filter(key => !packageByKey.has(key))`); die Paketzeile gehört zu
  den sieben in Production fehlenden `prepared`-Paketen.
- `regionalpaket:brandenburg` entsteht separat in
  `profile-packages.resolveProfilePackages()`: `missingRegionalPackages` wird
  gesetzt, sobald regionaler Bedarf besteht und das angeforderte
  Regionalpaket nicht `regional-niedersachsen` ist. Die Bedingung prüft
  weder Paketexistenz noch -status noch vorhandene Wege. Sie ist damit ein
  bewusstes Signal für fehlende wirksame Regionalversorgung und in
  `regionaler-profilbezug-test.js`, `fach-parteiquellen-test.js`,
  `abdeckungspruefung-test.js` und `berlin-neutralitaet-test.js` als
  erwartetes Verhalten festgeschrieben.
- **Bewertung:** Kein versehentlicher Code-Doppler, aber im aktuellen
  Katalogzustand beschreiben beide Befunde dieselbe zugrunde liegende Lücke
  auf zwei Ebenen (fehlende konkrete Paketzeile plus generischer
  Wirksamkeitsplatzhalter). Nach Einspielung der Paketzeilen (Block A)
  entfällt `regional-brandenburg`, während `regionalpaket:brandenburg`
  wegen der starren Niedersachsen-Ausnahme bestehen bleibt; eine spätere
  echte Regionalversorgung müsste den Platzhalter ausdrücklich nachführen.
  Eine Änderung daran wäre eine eigene Produkt-/Testentscheidung und nicht
  Teil dieses Auftrags.
