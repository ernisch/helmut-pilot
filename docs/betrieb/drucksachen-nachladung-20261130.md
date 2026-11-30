# Drucksachen gezielt nachladen (30.11.2026)

**Betreiberentscheidung 30.11.2026 („ja").** Ziel: ein belegter Tageskopf. Der
Terminkalender nennt TOP, Drucksache und Frist — aber `terminAnlaesse` bindet nur,
wenn die genannte Drucksache als Dokument vorliegt.

## 1 · Befund (gemessen)

| Größe | Wert |
|---|---|
| Referenzen in den aktuellen Tagesordnungen | 7 (u. a. 21/3025, 21/3248, 21/6653) |
| davon im Bestand | **0** |
| DIP-Fenster des normalen Abrufs | 21 Tage |

Die Drucksachen sind älter als das Fenster. Deshalb blieb der Tageskopf leer.

## 2 · Machbarkeit (belegt, lesend)

`GET /drucksache?f.dokumentnummer=21/3025` liefert **genau einen** Treffer mit
`fundstelle.pdf_url` und **genau einem** `vorgangsbezug` (geprüft für 21/3025,
21/3248, 21/6653). `f.drucksachennummer`, `f.drucksache` und `f.nummer` werden
ignoriert — nur `f.dokumentnummer` filtert.

## 3 · Änderung

* Neu `lib/helmut/dip-terminnachladung.js` (rein, ohne Netz/DB):
  Nummern aus den Terminständen, Abgleich mit dem Bestand über die amtlichen
  `/btd/`-Adressen, harte Obergrenze **8 je Lauf**, strikter Antwortvertrag
  (genau ein Dokument, passende Nummer, genau ein Vorgang, nur `dserver.bundestag.de`).
* `lib/helmut/dip.js` (`getQueueDocuments`): ergänzt die fehlenden Nummern nach dem
  normalen Abruf — **im selben** Anbieter-/Zeit-/Lease-Rahmen. Jeder Fehler wird
  geloggt und bricht den regulären Abruf **nicht**. Abschaltbar mit
  `HELMUT_TERMINNACHLADUNG=off`. Läuft nicht im Cache-Fall (keine Doppelabrufe).

Die Dokumente durchlaufen die **bestehende** Speicherung, Vorgangsanreicherung und
Artikel-Auswertung — kein neuer Pfad, keine Migration, keine neue Tabelle.

## 4 · Abnahme

* neu `scripts/dip-terminnachladung-test.js` (5 Gruppen): Nummer aus URL (nur
  dserver), Nummern aus Ständen, Bestandsabgleich, Obergrenze, Antwortvertrag
  (mehrdeutig/ohne/mehrere Vorgänge abgelehnt)
* `dip-beratungsstand-test` grün (inkl. strikter „keine unbewachten
  Metadatenabrufe"-Vertrag)
* `dip-quellfelder-test` 26/26, `dip-vorgangsbezug-test` 11/11,
  `dip-einzelartikel-isolation-test` 9/9

## 5 · Wirkung und Grenze

Beim nächsten regulären DIP-Lauf werden bis zu 8 fehlende Drucksachen geholt,
gespeichert und ausgewertet (~0,7 Cent je Dokument, im bestehenden Deckel).
Danach kann `terminAnlaesse` für die betroffenen TOPs binden — Voraussetzung für
einen belegten Tageskopf.

Kein Volltext, keine Bilder, kein Training; es gelten die bestehenden DIP-Rechte.
