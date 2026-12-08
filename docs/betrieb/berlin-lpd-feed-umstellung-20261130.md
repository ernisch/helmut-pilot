# Berlin Stufe 2: Umstellung von Google News auf den amtlichen LPD-Feed (Vorlage, 30.11.2026)

**Status 08.12.2026: Paket (Seed, source-mode-Zuordnung, Aktivierungsset, SQL-Dateien, Abnahmetests) im PR umgesetzt (Betreiberfreigabe B erteilt). Production-DB-Umstellung (2 Zeilen) und Aktivierung stehen AUS und sind getrennt freigabepflichtig.** Ursprünglicher Stand: VORLAGE, nichts geändert. Code liegt fertig und getestet auf
`codex/berlin-lpd-feed-20261130`; die Katalogdatei wurde bewusst **zurückgesetzt**, weil eine
Seed-Änderung allein 13 bestehende Abnahmeprüfungen rot macht. Diese Vorlage beschreibt den
vollständigen, abgestimmten Schnitt.

## 1 · Was heute gilt (belegt)

| | heute |
|---|---|
| Berliner Wege im Seed | **9** |
| `rp-be-landesregierung` | `googlenews_search`, covers `landesregierung,ministerien` |
| `rp-be-staatskanzlei` | `googlenews_search`, covers `staatskanzlei` |
| Stufe 2 der Aktivierung | genau diese zwei Google-Wege |
| amtlicher LPD-Feed | HTTP 200, 10 Items/Seite, Teaser 340–450 Z., 60 Items = 2 Werktage |

## 2 · Zielbild

Ein amtlicher Weg statt zwei Google-Suchen:

- **`rp-be-landesregierung`**: `method = rss`, `url = https://www.berlin.de/presse/pressemitteilungen/index/feed?page=1`,
  `covers = landesregierung, ministerien, staatskanzlei` (drei Klassen aus **einer** Rohquelle).
- **`rp-be-staatskanzlei`**: entfällt als eigener Weg; die Zeile wird auf `needs_review/manual`
  gesetzt (kein Auto-Abruf) und im Katalog als „in `rp-be-landesregierung` enthalten" markiert.
- Berliner Wege danach: **8** (9 − 1).

**Warum das Zusammenlegen zwingend ist:** Der Seed dedupliziert global über `method|url`
(`landesmodule-quellen.js`, `pathByKey`). Drei Kandidaten mit derselben Feedadresse erzeugen
automatisch **einen** Weg mit drei `covers` — nicht drei Wege. Genau deshalb brachen die
Zähltests: `ministerien` hing schon heute an der Landesregierungs-Suche.

## 3 · Exakte Änderungen (5 Stellen)

| # | Datei/Objekt | Änderung |
|---|---|---|
| 1 | `seeds/landesmodule-kandidaten.js` | drei Einträge (`landesregierung`, `staatskanzlei`, `ministerien`): **`method: "rss"`** (nicht der Dispatch-Name!), `url: …/index/feed?page=1`, `stabileAdresse: true` |
| 2 | `quellenarchitektur/source-mode.js` | Zuordnung Pfad-Id → `crawlMethod: "berlin_lpd_feed"` (Muster: `BERLIN_SENATSQUELLEN`) |
| 3 | DB `retrieval_paths` `rp-be-landesregierung` | `url` (Methode bleibt `rss`); `covers` um `staatskanzlei` erweitern |
| 4 | DB `retrieval_paths` `rp-be-staatskanzlei` | `status = needs_review`, `activation_mode = manual` (kein Löschen) |
| 5 | `seeds/berlin-aktivierung.js` + Generator | `AKTIVIERUNGSSET`, Stufe 2, `LAST_ANNAHMEN`-Folgen; SQL über `scripts/generate-berlin-aktivierung-sql.js` neu erzeugen |

**Harter Blocker, am 30.11.2026 gefunden:** Die Datenbank erlaubt nur
`method in ('rss','api','html','googlenews_search','structured_download')`
(`supabase/migrations/20260713_source_architecture.sql:94`). Der Name `berlin_lpd_feed`
darf deshalb **nicht** in `method` stehen — er ist ein **Dispatch-Name** aus `source-mode.js`.
Ein Seed mit `method: "berlin_lpd_feed"` hätte die Katalogprüfung und jede spätere
DB-Einfügung gebrochen. Genau deshalb wurde die Änderung zurückgenommen.

## 4 · Die roten Prüfungen und ihr neuer Beleg

Nach dem Testlauf am 30.11.2026 sind es **6 Dateien mit rund 30 Prüfungen** — deutlich mehr
als die zuerst gemessenen 13:

| Datei | Prüfungen | Was sie heute festschreiben | Neuer Beleg |
|---|---|---|---|
| `berlin-neutralitaet-test` | 8 | Stufe 2 = Google; 4 eigenständige Klassen; 7 Basiswege im Rollback | Stufe 2 = amtlicher Feed; 3 eigenständig + 2 mitabgedeckt; 6 Basiswege |
| `berlin-aktivierung-test` | 16 | 10 Berliner Wege, Set = 4, „2 Google + 2 Direktfeeds", Google-Gate über 2 Wege | 9 Wege, Set = 3, 0 Google-Wege, Gate ohne Berliner Google-Weg |
| `landesmodul-seed-test` | 6 | 19 Wege, 20 Paketzuordnungen, 12 Google-Kandidaten, 2 Open-Data-Wege | 18 Wege, 19 Zuordnungen, 11 Google-Kandidaten |
| `landesmodule-kandidaten-test` | 4 | erwartet `googlenews_search` für Staatskanzlei | erwartet `rss` + Dispatch `berlin_lpd_feed` |
| `landesmodul-mandatsgate-test` | 1 | Gate-Probe über `rp-be-staatskanzlei` | Probe über `rp-be-landesregierung` |
| `berlin-staffelung-test` | 3 | Stufe 2 = 2 Wege, Riegel erlaubt 2 | Stufe 2 = 1 Weg, Riegel erlaubt 1 |

Diese Prüfungen sind **Sicherheitsprüfungen** (kein Google-Rückfall, keine stillen Zusatzabrufe,
Dedup bleibt, Riegel greifen). Sie müssen nach der Umstellung **dieselbe Schutzwirkung** belegen —
nur gegen die neue Quelle. Ein reines „Zahl anpassen" wäre ein Regelverstoß.

## 5 · Reihenfolge (ein Paket, ein PR)

1. Code ist fertig (`berlin-lpd-feed.js`, Kette, Dispatch, `BERLIN_LPD_FEED`).
2. Seed + Aktivierungsset + die 3 Testdateien + Doku **gemeinsam** ändern.
3. Lokal: `node scripts/lokal.js` für die 3 Testdateien, die zwei neuen Tests und
   `berlin-senat-crawl-dispatch-test`.
4. PR, beide Pflichtchecks am Kopf.
5. **Danach** die DB-Umstellung (2 Zeilen) als eigener, freigegebener Vorgang — nicht im PR.

## 6 · Risiken und Rückweg

- **Risiko:** Feed ändert Struktur → neuer Leser bricht fail closed (0 Items, sichtbarer Fehler),
  es entstehen keine falschen Dokumente.
- **Risiko:** Ein einziger Feedweg für drei Klassen → bei Feedausfall fehlen alle drei gleichzeitig.
  Gegenmittel: Fehler wird als Quellenfehler sichtbar, kein stiller Leerzustand.
- **Rückweg:** Seed zurück auf Google-Kandidaten, DB-Zeile `rp-be-staatskanzlei` wieder `healthy`,
  `rp-be-landesregierung` auf alte Methode — ohne Datenlöschung, da nur Lesewege betroffen sind.

## 7 · Was ich dafür von dir brauche

1. **Freigabe für das Paket** (Seed + Aktivierungsset + 3 Testdateien + Doku in einem PR).
2. **Getrennte Freigabe** für die zwei DB-Zeilen (geschützte Production-Aktion).
3. Entscheidung: `rp-be-staatskanzlei` **behalten (inaktiv)** oder endgültig zusammenführen?

## 8 · Umsetzung 08.12.2026 (PR, offline geprüft)

- Entscheidung zu Punkt 7.3: `rp-be-staatskanzlei` geht im Seed endgültig im LPD-Feedweg `rp-be-landesregierung` auf
  (Dedup über `method|url`); die DB-Zeile bleibt unangetastet bis zum freigegebenen DB-Schritt.
- Seed: Berlin 21 Wege (vorher 22), Google-Kandidaten 10, Aktivierungsset 3, Stufe 2 = 1 Weg.
- Last je Lauf: 8–16 Abrufe (6 Feedseiten + max. 8 Originalabrufe, 0 Google), max. 48 Dokumente, 240/Tag.
- `source-mode.toCrawlerSource`: exakte Bindung (ID, `rss`, Feedadresse) → `crawlMethod berlin_lpd_feed`, Typ `government`.
- Angepasst (Sicherheitswirkung erhalten, neue Quelle): `berlin-neutralitaet`, `berlin-aktivierung`, `berlin-staffelung`,
  `landesmodul-seed`, `landesmodule-kandidaten`, `landesmodule-verifikation`, `landesmodul-mandatsgate`.
- Geprüft über `scripts/lokal.js`: Bereichslauf `--aendert` 121/121 Suiten grün, dazu Feed-, Ketten-, Dispatch-Tests.
- **Offen:** (1) DB: `rp-be-landesregierung` url auf Feed, `covers` + staatskanzlei; `rp-be-staatskanzlei` `needs_review/manual`;
  Aktivierung Stufe 2 (SQL erzeugt, nicht ausgeführt). (2) Lesende Abnahme: tägliche Berliner Dokumente.
  (3) Paket C (AGH-RSS) und A (PARDOK-API: Key, Attribution dl-de/by-2-0 im Ausgabepfad) folgen.

## 9 · Paket C, erster Schnitt (08.12.2026, Betreiberfreigabe B und C)

- `rp-be-landesparlament`: Katalogkandidat von Google-News auf `https://www.parlament-berlin.de/rss/meldungen` (`rss`).
  Lesend belegt 08.12.2026: HTTP 200, robots erlaubt `/rss/`, 7 Items mit `pubDate`, juengstes 03.12.2026.
  **Nur Titel (= Beschreibung), kein Body -> Radar**, keine Tagesaussage. Aktivierung bleibt gesperrt (separate Freigabe).
- Generischer RSS-Leser dekodiert jetzt deutsche benannte Entitaeten (`&uuml;` usw.); vorher blieben sie im Titel.
- **Ausschuss-Termine (`/rss/committee/<nr>-<name>`) NICHT umgesetzt:** der Feed-Hub `/rss` liefert HTTP 500, die
  Ausschussliste ist nicht belegt, und die Committee-Items tragen kein `pubDate` (Datum nur im Beschreibungstext,
  z. B. "Sitzung am 29.10.2026", Link `http://` auf PDF). Erfunden wird keine URL. Naechster Schritt: Ausschussliste
  aus einer belegten Quelle ableiten, dann ein strenger Leser mit Textdatum (fail closed ohne Datum).
- A (PARDOK-API) ist weiter NICHT freigegeben (Key offen).
