# Amtliche Bundesfeeds aktiviert — 30.11.2026

**Status:** umgesetzt und zurückgelesen (29/29 aktiv im Quellenplan).

## Ausgangslage

24 amtliche Bundestags-Ausschuss-RSS und 5 Behörden-Feeds lagen in
`retrieval_paths` als `paused`/`manual`. Die Plan-Logik
(`lib/helmut/quellenarchitektur/source-mode.js`) schließt solche Wege aus; sie
wurden nie abgerufen.

## Prüfung (rein lesend, 30.11.2026, 18:09–18:10 Berlin)

Jeder Kandidat wurde im Produktionscontainer (`helmut-quellenworker-worker-1`)
per HTTP-GET geprüft: Status 200 und mindestens ein `<item` im Body.

| Gruppe | Feeds | Ergebnis |
|---|---|---|
| Bundestags-Ausschüsse (`rp-bt-fach-*`) | 24 | 24/24 HTTP 200, je 15 Items |
| Behörden (`rp-fach-dji/g-ba/rki/swp/uba-rss`) | 5 | 5/5 HTTP 200, 10–133 Items |

Beispiele: `arbeitsoziales.rss` (15), `gesundheit.rss` (15), `finanzen.rss` (15),
`dji.de/news-rss.xml` (30), `rki.de … RSS-neue-Dokumente.xml` (133),
`swp-berlin.org/SWPPublications.xml` (100), `umweltbundesamt.de/rss/presse` (10).

## Änderung (Produktion, Supabase `retrieval_paths`)

Für genau diese 29 IDs, nur wenn vorher `status='paused'` **und**
`activation_mode='manual'`:

- `status = healthy`
- `activation_mode = always_on`
- `updated_at = 2026-11-30T17:11:14Z`

Ergebnis: PATCH 29 Zeilen, Readback 29/29 mit `healthy` + `always_on`.
`always_on` aktiviert nach `model.isPathActive` ohne Paketbindung; ein
zusätzliches Paket war nicht nötig und wurde nicht angelegt.

Verifikation mit der echten Plan-Logik im Container
(`buildRelationalCrawlPlan`, `HELMUT_SOURCE_MODE=on`): 29 von 29 Soll-Wegen
aktiv, 0 ausgeschlossen, Plan gesamt 34 aktive Wege.

## Betroffene IDs

`rp-bt-fach-arbeit-soziales-rss`, `rp-bt-fach-bildung-familie-senioren-frauen-jugend-rss`,
`rp-bt-fach-europaeische-union-rss`, `rp-bt-fach-digitales-staatsmodernisierung-rss`,
`rp-bt-fach-forschung-technologie-raumfahrt-rss`, `rp-bt-fach-gesundheit-rss`,
`rp-bt-fach-kultur-medien-rss`, `rp-bt-fach-landwirtschaft-ernaehrung-heimat-rss`,
`rp-bt-fach-menschenrechte-humanitaere-hilfe-rss`, `rp-bt-fach-recht-verbraucherschutz-rss`,
`rp-bt-fach-sport-ehrenamt-rss`, `rp-bt-fach-tourismus-rss`,
`rp-bt-fach-umwelt-klimaschutz-naturschutz-nukleare-sicherheit-rss`,
`rp-bt-fach-wahlpruefung-immunitaet-geschaeftsordnung-rss`, `rp-bt-fach-wirtschaft-energie-rss`,
`rp-bt-fach-wirtschaftliche-zusammenarbeit-entwicklung-rss`,
`rp-bt-fach-wohnen-stadtentwicklung-bauwesen-kommunen-rss`, `rp-bt-fach-auswaertiges-rss`,
`rp-bt-fach-finanzen-rss`, `rp-bt-fach-haushalt-rss`, `rp-bt-fach-inneres-heimat-rss`,
`rp-bt-fach-petitionen-rss`, `rp-bt-fach-verkehr-rss`, `rp-bt-fach-verteidigung-rss`,
`rp-fach-dji-rss`, `rp-fach-g-ba-rss`, `rp-fach-rki-rss`, `rp-fach-swp-rss`, `rp-fach-uba-rss`.

## Rückweg

Dieselben 29 IDs zurück auf `status='paused'`, `activation_mode='manual'`
(Filter auf die ID-Liste). Kein anderer Weg, kein Paket, keine URL ändern.
Diese Zeilen stammen aus dem vorhandenen Seed
`supabase/seeds/20260713_source_architecture_seed.sql`; der Rückweg stellt den
dortigen Zustand wieder her.

## Grenzen

Keine neue Quelle, kein neues Paket, keine neue Infrastruktur, kein Secret, keine
Änderung an Budgets oder Sicherheitsschwellen. Die Ausgabe bleibt Titel/Auszug
mit Original-URL und Attribution über die bestehenden Leser. An der
Anzeigeregel der Lage (keine Karte ohne Artikeltext) ändert das nichts.
