# Amtlicher Termin im leeren Tageskopf (30.11.2026)

**Betreiberentscheidung 30.11.2026 („A machen").** Ein kommender, amtlich belegter
Termin darf den ansonsten leeren Tageskopf tragen — **ohne** dass ein zusätzliches
Drucksachen-Dokument im Bestand liegen muss.

## 1 · Warum das nötig war (gemessen)

Der Terminkalender läuft seit 20.11. täglich und liefert echte Daten. Für das Profil
`pilotmandat` am 30.11.2026, 09:00 Berlin:

| Quelle | Befund |
|---|---|
| Ausschuss Arbeit und Soziales | Sitzung 45 am 26.11. (vorbei) |
| Wirtschaft / Digitales | 25.11. / 11.11. (vorbei) |
| **Plenum** | **9., 10., 11.12.2026 — kommend** |
| **Sitzungswochen** | **7.–12.12. und 14.–19.12.2026 — kommend** |

Die Lage blieb trotzdem leer, weil der bisherige Tagesanlass an ein
Drucksachen-Dokument aus DIP gebunden ist. Von den 7 in den Tagesordnungen
genannten Drucksachen liegt **keine** im Bestand (DIP deckt nur die letzten Tage ab).

## 2 · Änderung

`lib/helmut/lage.js`:

* `terminHinweis(kontext, jetzt)` wählt den frühesten kommenden, amtlich belegten
  Termin aus dem gespeicherten Terminstand (Plenum, Ausschuss, Sitzungswoche).
  Nur `stand = geplant`, ohne Konflikte, innerhalb von 14 Tagen, nur eigene Rollen.
* `tageskopfMitTermin(result, kontext, jetzt)` ersetzt den Tageskopf **nur** bei
  einem ruhigen Leerzustand. Ein gemeldeter Quellen-Gap (`kind = gap`) bleibt
  sichtbar; der Termin steht dann weiter im Parlamentsblock.

Es entsteht **kein** Vorgang, **keine** Karte und **keine** Empfehlung. Der Text
nennt Quelle und Prüfzeitpunkt und sagt ausdrücklich: Planungsangabe, Durchführung
und Beschlüsse nicht bestätigt. Kein Modellaufruf, keine Datenänderung.

## 3 · Abnahme

`scripts/termin-tageskopf-test.js` (neu, 6 Fälle): kommender Plenartag wird zum
Tageskopf („Der Bundestag, 116. Sitzung am Mittwoch, 9. Dezember 2026, 14:00 Uhr.");
vergangene und ungeklärte Sitzungen erzeugen nichts; Sitzungswoche und Ausschuss
funktionieren; ein `gap`-Leerzustand wird nicht überdeckt.

Zusätzlich grün: `lage-datumsbindung-test`, `lage-pruefquellen-test`,
`lage-aktive-fortsetzung-test` (14/14).

## 4 · Grenze

Der Tageskopf zeigt **einen** Termin. Die vollständige Liste (TOP, Drucksache,
Fristen, Original-PDF) steht unverändert im Abschnitt „Amtliche parlamentarische
Grundlagen" der Lage. Ein Ausschuss-Tagesanlass mit Frist entsteht weiterhin nur,
wenn die Sitzung eine offene Frist nennt.
