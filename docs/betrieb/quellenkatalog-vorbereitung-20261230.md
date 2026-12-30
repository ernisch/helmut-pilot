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
