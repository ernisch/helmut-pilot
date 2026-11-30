# Ausgesonderte Knowledge Objects (30.11.2026)

**Anlass:** Zwei Stellenanzeigen aus einem Diakonie-Feed wurden am 29.11.2026 als
Knowledge Object verstanden (Titel u. a. „Kita-Begleitung (m/w/d) …"). Helmut ist
ein politischer Stabschef; solche Anzeigen gehören in **keine** Ausgabe.

## 1 · Mechanik

Neuer Zustand `status = "ausgeschlossen"` (`lib/helmut/ko-sichtbarkeit.js`) und
`istAusgeschlossen(ko)`. Geprüft wird an allen Stellen, die KOs sichtbar machen:

| Datei | Wirkung |
|---|---|
| `radar.js`, `radarState.js` | kein Radar-Signal |
| `decisions.js`, `matching.js`, `scheduler.js` | keine Entscheidung / kein Match |
| `briefingContract.js`, `briefing-bereichsvertrag.js`, `briefing-orientierung.js` | kein Tagesanlass, kein Briefing-Punkt |
| `lage.js` | keine Lage-Karte |

Das Objekt wird **nicht gelöscht**; der Nachweis bleibt vollständig erhalten.
Rückweg: `status` wieder auf `neu` setzen und die betroffenen Laufpfade erneut
ausführen. Kein neuer DB-Status, keine Migration, keine Änderung an
`understanding_status`.

## 2 · Abgrenzung

`ausgeschlossen` ist **kein** `pending` („noch nicht verstanden") und kein Fehler.
Neue Stellenanzeigen werden seit #1411 schon **vor** dem bezahlten Lauf beendet
(`nicht-mehr-relevant: stellenanzeige`); sie erzeugen damit gar kein KO mehr.

## 3 · Abnahme

`scripts/radar-test.js` 42/42, inkl. „Ausgeschlossene Vorgänge erscheinen nicht im
Radar". Zusätzlich grün: `decisions-test` 52/52, `briefing-orientierung-test` 36/36,
`briefing-bereichsvertrag-test` 55/55.

**Vorbestehender Befund (inzwischen behoben):** `scripts/current-helmut-state-test.js`
war auf `origin/main` rot, weil er einen gefuellten Tageskopf ohne belegten
Tagesanlass erwartete. Der Vertrag verlangt seit September `istTagesauftrag`.
Am 30.11.2026 auf den geltenden Vertrag ausgerichtet (15/15).

## 4 · Production-Anwendung (nach Deployment)

Betreiber-GO vom 30.11.2026. Zwei Zeilen, kein Löschen, exakt gebunden:

| KO | Titel |
|---|---|
| `ko-vg-begleithelden-20261129-66b729` | Kita-Begleitung (m/w/d) … |
| `ko-vg-berufspraktikum-20261129-d8fa4a` | Stellenangebot Berufspraktikum … |

PATCH auf `status = 'ausgeschlossen'` mit Bedingung `status = 'neu'` und vollem
Readback. Rückweg: `status = 'neu'` bei denselben Kennungen. Kein Feld wird sonst
verändert.
