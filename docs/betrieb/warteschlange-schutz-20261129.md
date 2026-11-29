# Kein Stau: Schutzmechanismen der Warteschlange — 29.11.2026

Alle Zeiten in Berliner Zeit. Umsetzung in `main` (PR #1393 bis #1399).
Keine Production-Daten von Hand geändert; die Aufräum- und Kappungsläufe macht der
Worker selbst, ohne Modellaufruf und ohne Budgetreservierung.

## Ausgangslage

- 2.085 wartende Auswertungen, davon 881 älter als 3 Tage.
- Der Claim las `priority asc, due_at asc`: frische Artikel und Rückstand hatten beide
  Priorität 80, also wurde der **älteste** Stapel zuerst gelesen.
- Artikel waren dadurch 1–3 Tage alt; Verlage hatten Überschriften/Inhalte geändert;
  die Auswertung endete terminal (`artikel-eingangsfehler: quellenstand-nicht-bestaetigt`).
- Zulauf ~280–330/Tag (Spitze 1.277 am 27.11.), Auswertung ~250–350/Tag bei 1 USD.

## Fünf Mechanismen

1. **Neueste zuerst** (#1393): frisch abgerufene Artikel erhalten Priorität 60,
   amtliche/Termin-Quellen bleiben 35–50, der Rückstand (80) wartet dahinter.
   Aufgeteilte Sammelaufträge erben die Priorität.
2. **Relevanzfenster** (#1394): Tagesnachrichten 72 h, amtliche/Termin-Arbeit 14 Tage;
   bestätigt zu alte Aufträge enden als `nicht-mehr-relevant` ohne Modellaufruf.
3. **Aufräumlauf** (#1397): vor jedem Quellenfenster werden bis zu 200 abgelaufene
   wartende Aufträge geschlossen. Medienfrist nur bei positiv bekannter nicht-amtlicher
   Quelle; unbekannte Quelle oder fehlende Rohzeile schließen nichts.
4. **Harte Obergrenze** (#1398): über 1.200 wartende Aufträge (`HELMUT_WARTESCHLANGE_MAX`)
   werden die unwichtigsten zuerst geschlossen (höchste Prioritätszahl, dann ältester)
   als `nicht-aufgenommen: warteschlangen-obergrenze`. Läuft immer, auch ohne Ablauf.
   Nur `status=eq.wartend` wird angefasst.
5. **Doppelungsfilter** (#1399): fast gleiche Medienmeldungen werden einmal ausgewertet.
   Titel ohne „ - Verlag"-Zusatz, symmetrisches Jaccard: Titel ≥ 0,9 und Text ≥ 0,5 am
   selben Tag; ohne Text ≥ 0,95; ohne Datum keine Zusammenfassung. Amtliche Quellen sind
   ausgenommen. Ergebniszähler `zusammengefasst`, kein Fehlerzähler.

## Gemessene Wirkung (29.11., nach Aufräumlauf, vor Obergrenze)

| Kennzahl | vorher | nachher |
| --- | ---: | ---: |
| Wartend | 2.085 | 1.864 |
| Älter als 3 Tage | 881 | 698 |
| Älter als 14 Tage | 0 | 0 |
| Als nicht-mehr-relevant geschlossen | – | 220 |
| Auswertungen heute | – | 274 (bei 355 neuen Artikeln) |
| Kosten je Artikel | – | 0,29 Cent |

## Grenzen (bewusst, ehrlich)

- Die Obergrenze verhindert Wachstum, aber keine Verluste: liegt der Zulauf dauerhaft über
  der Kapazität, werden die unwichtigsten Artikel ehrlich als „nicht aufgenommen"
  geschlossen. Bündelung ist der nächste Hebel, um die Kapazität ohne mehr Geld zu erhöhen.
- Wiedervorlage kann verdrängte Aufträge begrenzt (max. 2×) erneut öffnen; der nächste Lauf
  schließt sie wieder. Deshalb wird der Wiedervorlage-Zähler nicht manipuliert (die Spalte
  ist per Constraint auf ≤ 100 begrenzt).
- Amtliche Quellen werden nie nach 3 Tagen geschlossen und nie zusammengefasst.
- `systemErrors` bleibt in `lib/helmut/retention.js` bei 90 Tagen; die Angleichung an die
  7-Tage-Zielregel braucht Gründer- und Rechtsfreigabe.

## Nachweise

- `scripts/artikel-tagesrelevanz-test.js`: 15/15 (und 12/12 `--nur-offene`), inklusive
  Integrationstest „doppelte Meldung ⇒ ok:true, zusammengefasst 1, ein Auftrag".
- `scripts/dip-einzelartikel-isolation-test.js`: 9/9.
- `scripts/env-inventar-test.js`: 38/0.
- Gesamtlauf `scripts/run-offline-tests.js`: 117/117 (CI).
- Unabhängige Prüfung je PR; gefundene Blocker wurden vor dem Merge behoben
  (Prioritätsstufe, Fehlerzähler, fehlendes Datum, amtliche Quellen, DB-Constraint).
