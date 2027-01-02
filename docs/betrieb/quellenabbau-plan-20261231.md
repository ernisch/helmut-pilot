# Abbauplan: Quellen ohne Erlaubnis entfernen

Stand: 31.12.2026. Planungsdokument, noch nichts umgesetzt. Basis der Auswertung: `origin/main` `6327dc1df`.
Nur gelesen und Katalogmodule lokal ausgewertet; keine Tests, keine Datenbankabfragen. Zeilenzahlen sind Schätzungen.

## Entscheidung des Betreibers (31.12.2026)

Alles, wofür keine Erlaubnis zur geschäftlichen Nutzung vorliegt oder worauf noch gewartet wird, wird aus HELMUT
entfernt, nicht nur ausgeschaltet. Kommt später eine Zusage, wird die Quelle frisch eingebaut. Maßstab ist die
[Rechteliste](quellenrechte-20261230.md) (`lib/helmut/quellenrechte.js`). Quellen der Stufe `titel` bleiben.

Bestätigte Reihenfolge:

1. Morgenausgabe vom 01.01.2027 prüfen.
2. Google-News-Code entfernen.
3. Alle anderen Quellen ohne Erlaubnis samt ihrer Pflichtbereiche entfernen.
4. Zuletzt Einträge in der Production-Datenbank und alte gespeicherte Texte. **Nur mit eigener Freigabe.**

Es bleiben: laufende erlaubte Quellen, fertig gebaute erlaubte Quellen (DIW Wochenbericht, EU-Vertretung, Amt für
Statistik Berlin-Brandenburg, IAB-Forum, Bundestagstermine als Fakten) und die allgemeinen Bausteine (Feed-Abruf,
Rechteliste, GDELT-Pressesuche, DIP). HELMUT verlangt danach nur Pflichtbereiche, für die es eine erlaubte Quelle
gibt. Ein Zustand „wartet auf Erlaubnis“ wird nicht gebaut.

## 1. Inventar

Code-Katalog: 275 Wege, dazu 5 `bt-termine-*`.

| Gruppe | Anzahl | Dateien |
|---|---|---|
| Google News, weg | 164 | `sources.js` (155), `seeds/landesmodule-kandidaten.js` |
| Andere, weg | 75 | `sources.js`, `seeds/fach-parteiquellen.js`, `seeds/landesmodule-deutschland.js`, `seeds/parlamentsdaten-quellen.js`, `seeds/landesmodule-kandidaten.js`, `landesfakten-abruf.js`, `quellen-fachpublikationen.js` |
| Bleibt | 36 + 5 | u. a. DIP, Bundespuls, Destatis, EUR-Lex, iRights, Wirtschaftsdienst, IAB, DIW, EU-Vertretung, Statistik, Abstimmungslisten, Titelquellen Bund, BB, BY, HE, SH |

Nicht alle 247 in Production ausgeschalteten Wege sind verboten. Rund 18 sind laut Rechteliste erlaubt (BB 5, BY 4,
HE 3, SH 1, PARDOK 4, Bundesregierung-GovData 1). Die Zahl stammt aus dem Code und ist in Production zu prüfen.

Unklare Einordnung, vor Schritt E zu klären:

- PARDOK-API Berlin (4 Wege): schriftliche Erlaubnis des Abgeordnetenhauses liegt vor; laut Code fehlt nur der
  API-Schlüssel. Einordnung: bleibt.
- `be-landesregierung`, `rp-bb-landesparlament`, `bb-landtag-beschlossene-gesetze`, `sn-regierung-medienservice`:
  Stufe `titel`, der Lesecode braucht aber die Originalseite. Entfernen oder auf reinen Titel-Feed umbauen.
- `fach-bibb-qube-21168`: Text frei, Datumsbeleg gesperrt.
- `rp-bb-plenum`: Bedingungen am 31.12. nicht erreichbar (HTTP 502); nach der Regel „im Zweifel sperren“ weg,
  bis die Bedingungen im Original gelesen sind.
- `amt-bgbl-1-rss`: `titel`, Nutzungshinweise ungelesen.

## 2. Fallen

1. **`google-news-hardening.js` nicht löschen.** Das Gate trägt den Abrufabstand für DIW und recht.bund.de
   (`crawler.js:2120`), das Abrufgedächtnis gilt auch für GDELT (Z. 131–136). Umbenennen, Google-Teile entfernen.
2. **`nein`-Einträge in `quellenrechte.js` behalten.** `ausdruecklichGesperrt` braucht einen Eintrag, sonst
   erscheinen gesperrte Medien wieder über GDELT.
3. **Alte Aufträge:** `scalable-pipeline.js:903` erkennt Sperren über die Katalogkennung. Fehlt sie, kann ein
   Auftrag an der Rechteschranke scheitern statt sauber zu enden. Vorher auf `quelleGesperrt(quelle)` umstellen
   (Z. 1129 tut das nur für Google).
4. **Fristen:** Unbekannte Kennungen gelten 14 statt 3 Tage (`relevanz-aufraeumen.js:59`,
   `scalable-pipeline.js:3029`). Ohne Anpassung wächst die Warteschlange.

   **Zu 3 und 4, Schritt A (01.01.2027):** Auch Google war betroffen: Ein Auftrag vom Vortag scheiterte ohne Katalogeintrag
   schon am Tagesplan (`quellenbedarf-entfallen`), vor der Google-Prüfung. Jetzt entscheidet die Rechteliste vor dem
   Tagesplan. Die Frist hält `lib/helmut/quellen-medienfrist.js` mit den Kennungen der heute gesperrten Medienquellen.
   Diese Datei beim Entfernen der Katalogeinträge **nicht** kürzen; sie entfällt erst nach Schritt H.
5. **Gespeicherte Dokumente:** Standleser (`artikelstand.js`, `berlin-artikelstand.js`, `brandenburg-*stand.js`,
   `berlin-sitzungskalender.js`) erst nach dem Datenbankschritt entfernen. `brandenburg-landtag-presseartikel*.js`
   liefert Hilfsfunktionen für bleibende Module.
6. **`fach-parteiquellen.js`** enthält auch Fachpakete, Parteizuordnung und die Nutzungsbelege der
   Bundestagstermine. Nur Quellenzeilen entfernen.
7. **Seeds:** `seed-drift-test.js` vergleicht bytegenau, Seeds neu erzeugen. Katalog-PRs laufen deshalb nie
   parallel. Eingefrorene Fixtures und angewendete Migrationen bleiben unverändert.
8. **Katalogabgleich:** bleibt stabil. Der Planer überspringt `paused` und `manual`, die Rechteliste sperrt
   zusätzlich (`source-mode.js:526`), Drift vergleicht nur Code-Wege. `googlenews_search` bleibt bis zum
   Datenbankschritt in `model.js:44` (CHECK-Constraint).
9. **Verwaltung:** `admin-report.js:99` liest `required_classes` aus der Datenbank und zeigt sonst weiter die
   alten Pflichten.
10. **Tests:** 62 Suiten nennen Google News, 42 nutzen den Katalog. Feste Zahlen stehen u. a. in
    `paketvollstaendigkeit-test.js` und `source-architecture-test.js`. Den Prüfstand
    `fixtures/quellen-pruefstand.js` anpassen. Bei Umbenennung `bereichsauswahl.js:97` nachziehen (löst die
    Vollprüfung aus).

## 3. Reihenfolge

Start nach Prüfung der Morgenausgabe vom 01.01. und nach Merge der beiden laufenden Korrekturen (hängende
Aufträge, falsch gezählte Pflichtbereiche). Jeder PR mit unabhängiger Abnahme; Rückweg jeweils: Revert.

| PR | Ziel und Dateien | Zeilen | Tests | Risiko | Parallel |
|---|---|---|---|---|---|
| A | Sperre und Frist ohne Katalogkennung: `scalable-pipeline.js`, `relevanz-aufraeumen.js` | +80 | Altauftrag ohne Katalogeintrag, Frist | mittel | nein |
| B (erledigt 01.01.2027, #1950, 164 Wege entfernt) | Google-Katalog: `sources.js`, `landesmodule-kandidaten/-verifikation/-quellen.js`, `fach-parteiquellen.js:226`, `bundeswege-reparaturen.js`, `radar-veroeffentlichungen.js`, Seeds | −1.500 | Seed-Drift, Pakete, Radar | mittel | mit C |
| C | Google-Anzeigen: `client.js`, `server.js`, `v3_logik.js` | −120 | Admin, Browser | niedrig | mit B |
| D (gebaut 02.01.2027) | Google-Abruf: Gate umbenennen; `crawler.js:959–1230`, `storage.js:1586 ff.`, `scheduler.js`, `scalable-pipeline.js`, `worker-betrieb.js:403`, `anbieter-steuerung.js`, `oeffentliche-suchbegriffe.js`, `source-mode.js`, `source-demand.js`, `crawl-run-state.js` | −1.200 | Crawler, Abrufabstand, GDELT, Queue | **hoch** | nein |
| E (gebaut 02.01.2027, offene Fälle unten) | Andere Quellen aus Katalog und Seeds | −1.500 | Wege-Test, Seed-Drift | mittel | nein |
| F (gebaut 01.01.2027, vorgezogen) | Pflichtbereiche (Abschnitt 4) und Doku | ±400 | Morgen, Pakete, Health Watch | **hoch** | nein |
| G | Ungenutzter Lesecode: Berliner Senat, Landtagspresse BB, Sachsen; Aufrufe in `crawler.js`, `source-mode.js` | −3.000 | Import- und Dispatchtests | mittel | nein |
| H | Datenbank, eigene Freigabe | SQL | isolierte PostgreSQL | hoch | nein |
| I | Standleser und Rest-Google nach H | −2.000 | Speicher, Anzeige | mittel | nein |

D bei Bedarf teilen: Linkauflösung, dann Umbenennung.

**Stand 01.01.2027:** A (#1943) und B (#1950) sind gemergt und live. Hinweise aus der Abnahme für die nächsten Schritte:

- **B:** `scripts/quellen-abbau-altauftraege-test.js:100` wird mit B rot und ist dort anzupassen. `quellen-medienfrist.js` (189 Kennungen) nicht kürzen, sonst verlieren Altdokumente ihre kurze Frist.
- **B:** Die Liste enthält sieben Regionskennungen eines einzelnen Wahlkreises; nicht ausweiten. Mit B bewusst **nicht** entfernt, weil die Altdokumente sonst ihre kurze Frist verlieren; erst mit H.
- **E:** `fach-bibb-qube-21168` gilt ohne `bekanntgabe` als frei; beim Entfernen ausdrücklich behandeln.
- **Später:** `scalable-pipeline.js:1043` wirft bei fehlender Quelle vor der Rechteprüfung in `:1049`. Der Sperrgrund steht nicht in der Auftragszeile. `artikel-versionskonflikt-test.js:74` schaltet die Prüfung für die ganze Suite ab.
- **F/H aus der Abnahme von B:** `rp-be-staatskanzlei` ist der 165. Google-Weg, steht nur noch in der Datenbank und fehlt im eingefrorenen Altbestand und in `ALTWEGE_IN_DATENBANK`. „Regional Niedersachsen“ ist aktiv, hat aber keinen Weg mehr. `quellen-abbau-google-katalog-test.js:66` prüft den Ausschlussgrund nicht, `saas-foundation-test.js:246` läuft leer.
- **F (erledigt):** Alle lokalen Morgenvarianten prüfen wieder gegen die echte Pflichtliste. Die Pflichtabrufe liest
  `scripts/fixtures/pflichtabrufe.js` unabhängig vom Produkt aus der Testdatenbank.

**Stand 02.01.2027, Schritt C:** Die Google-News-Anzeigen sind entfernt (Anteil in der Verwaltung, Auflösungsquote im
Gesundheitsbericht). Bewusst geblieben: die Google-Link-Prüfung für alte Dokumente in `client.js`, `server.js` und
`radarState.js`, der Hinweis bei „Fehlende Links“, die Laufdaten `providerBreakdown` und `googleUrlResolution` samt
Feld in `alarm-payload.js` (mit D und I) und die eingefrorene Originalvorlage `verwaltung/claude-original/v3_logik.js`
(Beispieldaten, nicht ausgeliefert, per Prüfsumme gebunden).

**Stand 02.01.2027, Schritt G:** Der Lesecode für die Berliner Senatswege, die Landtagspresse-Kette Brandenburg und den
Abruf beim Medienservice Sachsen ist entfernt; `crawler.js` sperrt diese Wege ohne Abruf. Geblieben: die Leser
gespeicherter Dokumente samt `brandenburg-landtag-presse-rss.js` und `brandenburg-landtag-presseartikel*.js`,
`berlin-lpd-feed.js`, die Zuordnungen in `source-mode.js`, der Cutover-Operator und alle Katalogzeilen.

**Stand 02.01.2027, Schritt E:** 64 Wege sind aus Katalog und Bund-Seed entfernt. Die Rechte- und Sperreinträge, die Leser
gespeicherter Dokumente und die Fristenliste sind unverändert. Im Code stehen noch neun Wege, die die Rechteliste sperrt:
`fach-bibb-qube-21168` (Text frei, nur der Datumsbeleg gesperrt; Altaufträge werden über `bekanntgabe` abgewiesen),
`sn-regierung-medienservice`, `bb-plenum` und die sechs Berliner und Brandenburger Landeswege `be-landesparlament`,
`be-regionale_leitmedien`, `rbb24-politik`, `be-partei_pilot`, `be-fraktion_pilot`, `bb-partei_pilot`. Die sechs tragen den
vorbereiteten Berliner Aktivierungsplan; ihr Entfernen ändert dessen SQL und braucht eine eigene Entscheidung.
`be-landesregierung` und `bb-landtag-beschlossene-gesetze` sind laut Rechteliste erlaubt und bleiben.
Die Liste der Ausnahmen prüft `scripts/quellen-abbau-e-katalog-test.js`.

**Stand 02.01.2027, Schritt D:** Kein Codeweg ruft Google News mehr auf. Linkauflösung, Gate, Schutzschalter, Wiederholung,
Cooldown, Fundstellenabgleich und die Minutenpause im Worker sind entfernt. `google-news-hardening.js` heißt jetzt
`quellen-abrufgrenze.js` und trägt nur noch Abrufabstand, Gedächtnis geteilter GDELT-Suchen und Retry-After. GDELT ist erlaubt,
aktiv und unverändert. Altaufträge enden wie bisher an `quelleGesperrt` als `erledigt`, vor Tagesplan und Abruf; der Crawler
sperrt Google-Wege zusätzlich selbst. Gegenprobe: `scripts/quellen-abbau-d-google-abruf-test.js`. Wirkungslose Schalter:
[env-inventar](env-inventar.md).

Geblieben für Schritt I, nach H:

- `oeffentliche-suchbegriffe.js` (`googleSuchurl`): Die Sperre vom 30.12.2026 hat die aktiven Personenwege
  `rp-<mandat>-news` auf GDELT umgestellt. Trägt eine Zeile den Namen doch noch in einer Google-Adresse, liest ihn dieser Code.
  **H darf eine solche Zeile nicht löschen**, sonst endet die erlaubte Personensuche.
- `source-demand.js` (`archivQuelleZumVergleich`, `istArchivweg`), `quellenstand-bindung.js`, `quellen-faelligkeit.js`
  (`gespeicherteGoogleLinks`), `quellen-auszug.js` samt `HELMUT_SUCHWEGAUSZUEGE`, Hinweise `google_proxy` in `crawler.js`.
- Gespeicherte Läufe: `googleGate`, `googleUrlResolution`, `circuitOpenSources` in `storage.js`, `crawl-run-state.js`,
  `blob-relational.js`, `alarm-payload.js`.
- `googlenews_search` in `model.js`, `catalog.js`, `source-mode.js` und im CHECK-Constraint.
- Die Messwerkzeuge `scripts/quellen-pruefstand*.js` rechnen noch mit dem früheren Google-Anteil (Testdaten, kein Betrieb).

**Stand 02.01.2027, Schritt H (angewendet am 02.01.2027, 08:22 UTC, nachgelesen):** Migration `20270102041700_google_wege_entfernen.sql` mit
`rollback_…`. Sie löscht 165 ausgeschaltete Google-Wege samt 195 Zuordnungen, 10 Ebenen, 10 Gebieten und 146 Vorwerten der Sperre;
die Zeilen liegen danach in `google_wege_archiv`. Jede Abweichung bricht ab; ohne Google-Weg (leere oder neu aufgebaute
Datenbank) tut sie nichts. `rp-be-landesparlament` steht in Production noch als Google-Suche, im Code als RSS: Er wird mitgelöscht,
`rp-bb-landesparlament` bleibt. Folgen: „Regional Niedersachsen“ hat keinen Weg mehr und gilt mit Schritt E2 als
inaktiv („keine erlaubte Quelle“).
Anwendung 08:00 bis 18:00 UTC, Minute 22 bis 40, nach frischer Sicherung.

**Stand 02.01.2027, Schritt E2:** Die neun offenen Wege sind aus Katalog und Seed entfernt. Die betroffenen Klassen stehen
als `unbesetzt` mit Grund. `fach-bibb-qube-21168` ist in der Rechteliste per Kennung gesperrt, weil ein gespeicherter
Datenbankweg sonst als frei gälte; sein Eintrag in `quellen-fachpublikationen.js` bleibt nur als Leser gespeicherter Beiträge.
Entfallen sind der Berliner Aktivierungsplan samt Generator und Auswertung (ausgeführt und am 26.07.2026 zurückgerollt,
seine Stufe 1 bestand nur aus nicht erlaubten Feeds) und der BE/BB-Cutover-Operator samt Route (laut
[Starttor](quellen-starttor-berlin-brandenburg-20261002.md) nie freigegeben; sein Bestandsvertrag verlangt Wege, die
Schritt H löscht). Die SQL-Dateien unter `supabase/seeds/20260726_berlin_aktivierung*` bleiben unverändert als Beleg und
dürfen nicht mehr angewendet werden. Entfallen ist außerdem der Shadow-Pilot (Skript, Test, Workflow), der vor allem nicht
erlaubte Feeds abrief; die PARDOK-Sonden rufen den brandenburgischen Export nicht mehr ab. Ein Paket ohne Weg, für das
weder Datenbank noch Katalog einen erlaubten Weg kennen, führt die Paket-Inventur als inaktiv („keine erlaubte Quelle“). Prüfung: `scripts/quellen-abbau-e-katalog-test.js`.

**Stand 02.01.2027, Schritt I (gebaut):** Schritt H ist seit 02.01.2027, 08:22 UTC in Production angewendet (0 Google-Wege). Entfernt sind die
Leser, für die es weder einen laufenden Weg noch gespeicherte Daten gibt: der Name aus einer Google-Adresse (`googleSuchurl`), der
Google-Archivvergleich (`archivQuelleZumVergleich`), die Suchwegauszüge samt Schalter `HELMUT_SUCHWEGAUSZUEGE`, die Prüfung von
`gespeicherteGoogleLinks` (alte Quittungen bleiben gültig) und die leere Auflösungsquote im Alarm. Die Personensuche über GDELT ist unverändert.

Der Archivvergleich überbrückte zwei Schreibweisen desselben Auftrags (Wechsel am 12.12.2026, Fenster sieben Tage). Seit dem 30.12.2026 entstehen
keine Archivaufträge mehr. Betroffen wäre nur ein noch offener Tagesplan von vor dem 20.12.2026.

Bewusst geblieben:

- Sperren und Schutz: `quellenrechte.js`, `quelleGesperrt`, die Google-Sperre und `google_proxy` in `crawler.js`, die Linkprüfungen in
  `client.js`, `server.js`, `radarState.js`, `scheduler.js`, `storage.js`, die Warnungen in `abdeckungspruefung.js`, `quellen-medienfrist.js`.
- Leser gespeicherter Dokumente mit Google-Fundstelle: `quellenstand-bindung.js`, `radar-veroeffentlichungen.js`, `storage.js`, `quellen-auszug.js`.
- Gespeicherte Läufe: `googleGate`, `googleUrlResolution`, `cooldown`, `circuitOpenSources`. Jeder Schreibvorgang verdichtet auch alte
  Läufe neu; ohne diese Felder gingen ihre Werte verloren. Sie können weg, sobald kein Lauf von vor dem 02.01.2027 mehr gespeichert ist.
- `googlenews_search` in `model.js`, `catalog.js`, `source-mode.js`: erkennt einen zurückgekehrten Weg und hält den Rückweg von H offen
  (`google_wege_archiv` bis mindestens 09.01.2027). Der CHECK-Constraint bleibt.
- `person-archiv` und `istArchivweg`: Datenbankfunktion, Fristen und wartende Altaufträge kennen diese Art.
- Die Messwerkzeuge `scripts/quellen-pruefstand*.js`.

## 4. Pflichtbereiche nach dem Abbau

**Umgesetzt am 01.01.2027 (Schritt F, vorgezogen, ohne Migration).** Pflicht ist ein Bereich nur, wenn die
Rechteliste mindestens einen Weg des Pakets für ihn erlaubt (`darfLiefern` in `quellenrechte.js`, `bedarfFuerMandat`
in `morgen-abdeckung.js`). Es gibt keine zweite Namensliste. Kommt eine Erlaubnis samt Weg dazu, wird der Bereich von
selbst wieder Pflicht.

Zwei Regeln für Überschriften und für Bereiche mit mehreren nötigen Wegen:

- **Teile:** Tragen mehrere Wege einen Bereich nur gemeinsam, ist jeder Teil eine eigene Pflicht mit eigenem Namen (`TEILE` in
  `morgen-abdeckung.js`). Heute gilt das für die Mitteilungen der Bundesregierung: „Texte der Pressemitteilungen“ (GovData-Datei) und
  „übrige Meldungen, nur Überschriften“ (RSS). Fällt ein Weg aus, nennen Ergebnisstand und Quellenübersicht den fehlenden Teil.
- **Überschriften ersetzen keinen Text:** Gibt es einen erlaubten Weg mit Text, zählt nur er, auch wenn er ausfällt. Sind nur Überschriften
  erlaubt, belegt der bestätigte Abruf den Bereich. Sein Name sagt „nur Überschriften“, und die Verwaltung führt ihn in einer eigenen Liste.

| Mandat | Pflicht | Ohne Erlaubnis, keine Pflicht mehr |
|---|---|---|
| Bundestag, Basis | Mitteilungen der Bundesregierung, Drucksachen und Vorgänge (DIP), Plenartagesordnungen, Sitzungskalender | Parlamentsmeldungen, Bundespolitische Berichterstattung |
| Bundestag, Ausschuss | Ausschusstagesordnungen und Fachbezogene Parlamentsvorgänge (DIP), soweit der Ausschuss einen Weg hat; Fachberichterstattung nur bei Fächern mit freier Quelle | Zuständige Ausschüsse, Mitteilungen der zuständigen Ministerien, übrige Fachberichterstattung |
| Wahlkreis und Region | keine | Berichterstattung aus Wahlkreis und Region |
| Berlin | Ausschussunterlagen, Drucksachen, Schriftliche Anfragen, Gesetzgebung, Plenarunterlagen | Rest |
| Brandenburg | Landtagsmeldungen, Ausschussunterlagen, Gesetzgebung, Plenarunterlagen | Rest |
| Bayern | vier Bereiche | Rest |
| Hessen, Schleswig-Holstein | je zwei Bereiche | Rest |
| Übrige Länder | keine, der Stand bleibt „unbekannt“ | alles |

Brandenburg folgt derselben Regel: Alle vier Bereiche heißen „nur Überschriften“, weil der Landtag keine Texte freigibt. Ihre Wege sind
erlaubt, aber ausgeschaltet und als ungeklärt markiert. Sie bleiben deshalb eine offene Lücke, bis jemand sie prüft und einschaltet. Das ist
ein eigener Schritt und nicht Teil von F. Betroffen sind nur Landtagsmandate aus Brandenburg.

Abweichungen vom ersten Entwurf: „Ausschuss über DIP“ ist keine Pflicht, weil DIP keine Ausschussmeldungen liefert.
GDELT-Suchen sind Titelquellen und begründen keine Pflicht.

Kein falsches Grün (CLAUDE.md §4.4):

- Entfallene Bereiche stehen in der Verwaltung als eigene Liste „Nicht abgedeckt, keine Erlaubnis“, getrennt von
  Störungen.
- Erlaubt, aber ausgeschaltet, defekt oder in der Datenbank fehlend bleibt eine offene Lücke.
- Ein leerer oder unlesbarer Plan bleibt „unbekannt“. Länder ohne Quelle gelten als nicht versorgt.
- Die Kundenansicht spricht nur von den ausgewerteten Quellen.

Bewusst nicht geändert: `required_evidence_roles` in der Datenbank (der Code rechnet die Rollen selbst herunter), die
Vollzähligkeitsregeln in `paket-vollstaendigkeit.js` und `ARCHITECTURE.md` Z. 146 und 188 (erst mit Schritt D, solange
der Google-Abrufcode noch steht).

## 5. Datenbank (nur Plan, nichts ausgeführt)

- **`on delete cascade` von `retrieval_paths`:** `package_paths`, vier `path_expected_*`-Tabellen und
  **`quellenrechte_sperre_20261230`**. Löschen vernichtet dort die Vorwerte; der Rückweg der Sperre ist dann
  unvollständig.
- **`publishers` → `retrieval_paths` kaskadiert ebenfalls.** Herausgeber nur löschen, wenn kein Weg mehr daran
  hängt. Sonst können erlaubte Wege mitgehen, etwa die Abstimmungslisten.
- **Weiche Verweise ohne Fremdschlüssel:** `document_findings`, `raw_documents`, `source_crawl_telemetry`,
  `gate_shadow_events`, `llm_usage` (Liste in `ergaenzungsplan.js`, `SOFT_REFS`), dazu `helmut_jobs.payload`.
- **Vorher prüfen:** feste Kennungsliste statt „alles Pausierte“, je Kennung `paused/manual`, keine wartenden
  Aufträge, Zähler je Verweistabelle, Personenwege ausnehmen, frische Sicherung.
- **Rückweg:** Migration kopiert Wege, Paketzuordnungen, `path_expected_*` und Vorwerte in eine Archivtabelle ohne
  Fremdschlüssel; Rollback spielt sie exakt zurück.
- **Gespeicherte Texte:** eigene Migration und eigene Freigabe. Das Löschen von `raw_documents` kaskadiert in
  `document_findings` und ist nur per Sicherung umkehrbar.

## 6. Wiedereinbau einer Feed-Quelle nach einer Zusage

1. Zusage und Bedingungen in `docs/betrieb/quellenrechte-*.md` ablegen.
2. Eintrag in `quellenrechte.js` auf `frei` oder `titel` setzen, möglichst nur für den Feed-Pfad; Abrufabstand
   aus `robots.txt` übernehmen.
3. Quellenzeile in `parlamentsdaten-quellen.js` oder `fach-parteiquellen.js` mit `packageKeys` und Klassen.
4. Pflichtklasse im Paket ergänzen, falls fachlich nötig.
5. Seed neu erzeugen; Migration mit Rollback nach Muster `20261231150000_iab_forum_quelle.sql`.
6. Wege-Test, Seed-Drift und Pflichtcheck; mergen, Migration mit Freigabe anwenden, ersten Abruf lesend prüfen.

Eigener Lesecode ist nur nötig, wenn die Lizenz je Beitrag geprüft werden muss.
