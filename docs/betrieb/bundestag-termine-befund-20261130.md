# Bundestags-Termine: Code gebaut, Katalog leer (Befund 30.11.2026)

**Kurz:** Der Pfad für Ausschuss-Tagesordnungen und Plenartermine existiert vollständig
und ist getestet. In der Produktionsdatenbank fehlen jedoch **alle** Terminquellen.
Deshalb wurde nie ein Termin abgerufen – und ohne Termin gibt es keinen Tagesanlass,
keine Lage und keinen Büro-Anlass.

## 1 · Belege (rein lesend, 30.11.2026)

| Prüfung | Ergebnis |
|---|---|
| `retrieval_paths` mit `id = bt-termine*` | **0 Zeilen** |
| Telemetrie `source_id like *termin*` (7 Tage) | **0 Läufe** |
| Originalkontingent 29.11. | **0 von 16** genutzt |
| Bundestag-Quelle (Drucksachen) | läuft täglich, 30 gefunden, 12–13 neu |
| KOs mit `deadline`/`stage` | 0 von 265 |

Die fünf Terminquellen stehen nur im Code (`lib/helmut/quellen-bundestag-termine.js`):

* `bt-termine-arbeit-soziales`
* `bt-termine-wirtschaft-energie`
* `bt-termine-digitales`
* `bt-termine-plenum`
* `bt-termine-sitzungswochen`

## 2 · Warum das unsichtbar blieb

Alle Tests prüfen den **Handler** (Parser, Rechte, PDF-Leser, Wiederaufnahme). Kein Test
prüft, ob die Quelle im **Produktionskatalog** eingeplant ist. Fehlt die Katalogzeile,
entsteht kein Auftrag – und es schlägt nichts fehl.

## 3 · Was für die Aktivierung nötig ist (Tag 2, Pro)

Je Quelle:

1. `retrieval_paths`-Zeile mit exakt `url`, `method`, `publisher_id =
   "publisher-bundestag.de"`, `activation_mode = "auto"`, `legacy_source_id = <quelle.id>`.
2. Paket (`source_packages`) im Status `active` und Verknüpfung in `package_paths`.
3. Rechtebeleg: `quellen-bundestag-termine.codeNutzungsbeleg(id)` muss
   `commercialUseApproved = true`, `rightsReviewRequired = false`,
   `scope = structured_parliamentary_facts`, `fullTextAllowed = false` liefern.
4. Danach: ein echter Abruf, ein belegter Terminstand (TOP, Drucksache, Frist), dann
   Briefing-Prüfung.

Rückweg: Katalogzeilen entfernen bzw. Paket deaktivieren; es entstehen keine
Fachdatenänderungen.

## 4 · Werkzeug

`scripts/generate-source-architecture-seed.js` erzeugt den Seed aus dem Code. Für die
Aktivierung wird **nur der Termin-Teil** (5 Pfade + Paket + Links) angewendet, nicht der
gesamte Seed.
