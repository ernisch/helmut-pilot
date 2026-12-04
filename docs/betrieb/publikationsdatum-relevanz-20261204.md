# Publikationsdatum und fachliche Zuordnung, 04.12.2026

Status: lokal umgesetzt und mit echten Produktionsdaten rein lesend abgenommen;
kein Production-Write, kein Modellaufruf, keine KI-Kosten.

## Anlass

Im Morgenbriefing vom 04.12.2026 fehlte bei 14 der 45 Karten ein
Veroeffentlichungsdatum. Zugleich verdeckten Modell-Tags teilweise das im
Ausschuss belegte Politikfeld; dadurch konnten fachlich einschlaegige Vorgaenge
unter der Schwelle bleiben.

## Aenderung

### Amtliches Publikationsdatum aus dem gespeicherten Original

`lib/helmut/quellen-auszug.js` liest das Datum ausschliesslich aus dem bereits
gespeicherten, hashgebundenen Drucksachen-Kopf eines amtlichen PDFs
(`bundestag-drucksache-pdf-v1`). Voraussetzungen:

- exakter Kopf `Deutscher Bundestag Drucksache <WP>/<Nr> <WP>. Wahlperiode <TT.MM.JJJJ>`,
- dieselbe Wahlperiode und Drucksachennummer wie in der gespeicherten
  `dserver.bundestag.de`-PDF-Adresse,
- Datum nicht nach dem Lesezeitpunkt,
- vorhandenes Quellendatum wird nicht ueberschrieben.

Kein Netz, kein Modell, keine Schaetzung. Der Beleg bleibt an Quellen- und
Texthash gebunden. Der Lesepfad `mitGespeichertemArtikelkontext` setzt
`published_at` NICHT: Dieser Wert geht in den Quellenstand-Hash des Belegs ein.
Das Datum steht additiv in `artikelkontextPubliziertAm`; die Ausgabe- und
Sortierpfade (Briefing, Lage, Radar, Quellenreihenfolge, Aussagenbindung)
lesen es ueber `publikationszeit`. In der Lage geht der belegte Berliner
Kalendertag ein, nicht der UTC-Zeitstempel. Der gespeicherte Quellenstand
bleibt bytegleich.

**Verworfener Weg:** Ein erster Entwurf setzte `published_at` direkt. Die
unabhaengige Pruefung zeigte, dass dieser Wert in den Quellenstand-Hash des
Belegs eingeht; der gespeicherte Beleg waere dadurch entwertet worden. Deshalb
bleibt der Quellenstand unveraendert und das Datum reist nur als additive
Leseanreicherung bis zur Ausgabegrenze.

### Belegte Ausschuss-Politikfelder neben Modell-Tags

`lib/helmut/matching.js`:

- `knowledgeObjectFeatures.topics` vereinigt Modell-Tags und aus belegten
  Ausschuessen abgeleitete Politikfelder, statt die belegten Felder bei
  vorhandenen Tags zu verdraengen.
- Ein Politikfeld, das bereits als `ausschuss`-Feature zaehlt, wird nicht
  zusaetzlich als `thema` gewichtet. Das gilt auch fuer einen nur im
  Originaltext belegten Ausschuss (Produktionsfall BAG-Urteil).

Die Aenderung ist deterministisch, ohne KI und ohne neue Abhaengigkeit.

## Rein lesende Abnahme an Production-Daten (04.12.2026)

### Publikationsdatum

- 36 gespeicherte Belege mit Verfahren `bundestag-drucksache-pdf-v1`;
  alle 36 Rohdokumente hatten `published_at = null`.
- 33 der 36 Koepfe liefern ein gueltiges Datum. Drei werden bewusst
  abgewiesen (u. a. Kopf `20/9348 20. Wahlperiode` unter einer
  `21/093/...`-PDF-Adresse).
- Im Morgenbriefing erhalten 5 der 14 undatierten Karten ein belegtes Datum:
  - `vg-diskriminierung-20261201-45a8ae` -> 25.11.2026
  - `vg-menschlichkeit-20261204-4749e5` -> 01.12.2026
  - `vg-visavergabe-20261204-691473` -> 01.12.2026
  - `vg-selbstzahlerangebote-20261204-23edbc` -> 02.12.2026
  - `vg-benachteiligungen-20261201-572e68` -> 09.11.2026
- 9 Karten bleiben ohne Datum, weil fuer sie kein gespeicherter Originalbeleg
  vorliegt (HIB-HTML, Mediathek oder Textarchiv). Es wird nichts erfunden.

### Fachliche Zuordnung

Realer Produktions-Vorgang `ko-vg-bedarfsgerechte-20261202-8391f1`
(Endometriose/Adenomyose, Fraktion Die Linke, Ausschuss fuer Gesundheit):

| Stand | Merkmale | Score | Entscheidung |
| --- | --- | --- | --- |
| vorher | `partei:Die Linke` | 37 | Ignorieren |
| nachher | `partei:Die Linke`, `thema:Gesundheit` | 56 | Beobachten |

Der reale BAG-Vorgang (`ko-vg-bundesarbeitsgerichts-20261125-182f1e`) behaelt
Score 74/Sofort reagieren; das doppelte Merkmal `thema:Arbeit und Soziales`
entfaellt, `ausschuss:Arbeit und Soziales` sowie `thema:Arbeit`/`thema:Soziales`
bleiben.

Kontrollen ohne Aenderung: Bezahlschranke 31, Lipödem 57, Ganztagsausbau 13,
Benachteiligungen 36, Masern-Impfpflicht 19.

## Grenzen

- 41 von 45 Karten bleiben im Briefing vom 04.12. als Ignorieren eingestuft.
  Die Ursache ist nicht mehr die Tag-Verdraengung, sondern u. a. fehlende
  strukturierte Ausschussfelder im KO und die hohe Schwelle 40.
- Die Tagesprioritaet bleibt offen; der Status `Keine aktuellen Vorgaenge`
  trotz 45 Karten ist ein getrenntes Briefing-/Statusproblem.
- Alle 45 Karten haben weiterhin keinen redaktionellen `display_title`.
- Kein Production-Lauf, keine Datenbankmigration, keine Aktivierung.

## Tests

Alle Laeufe ueber `scripts/lokal.js`:

- `ko-anreicherung-test.js`: 24/24
- `artikelkontext-publikationsdatum-test.js`: 16/16
- `matching-ausschuss-zustaendigkeit-test.js`: 89/89
- `quellen-native-datum-test.js`: 3/3
- `artikelkontext-pruefquellen-test.js`: 14/14
- `briefing-quellenpflicht-test.js`: 51/51
- `briefing-textbeleg-test.js`: 7/7
- `briefing-bereichsvertrag-test.js`: 59/59
- `briefing-orientierung-test.js`: 36/36
- `radar-state-test.js`: 117/117
- `lage-cacheonly-test.js`: 9/9
- `contract-snapshot-test.js`: 19/19 (8 additive Vertragswarnungen)
- `briefing-aussagenbindung-test.js`: 15/15
- `briefing-sol-vorschau-test.js`: 4/4
- `lage-quellenbeleg-test.js`: 21/21

## Rueckweg

Commit zuruecknehmen; keine Datenmigration. Das Datum wird nur beim Lesen
angezeigt und ist an den gespeicherten Beleg gebunden.

## Naechster Schritt

Die 9 undatierten Karten ohne gespeicherten Originalbeleg getrennt behandeln
(HIB/Mediathek/Textarchiv) und danach die Tagesprioritaet sowie den
Anzeigetitel deterministisch aus den bereits vorhandenen Belegen besetzen.
