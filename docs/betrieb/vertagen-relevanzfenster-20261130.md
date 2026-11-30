# Warten statt aufgeben: die Aufgabe folgt dem Relevanzfenster (30.11.2026)

## Befund

Am 30.11.2026 endeten **92 Verstehensauftraege** als
`verstehen-uebersprungen-dauerhaft: budget-nicht-verfuegbar seit 48/49/52 h`.
Das war falsch: Medienartikel sind **72 Stunden** relevant
(`lib/helmut/artikel-tagesrelevanz.js`, `TAGE_TAGESNACHRICHT`), amtliche Arbeit
**14 Tage** (`TAGE_AMTLICH`). Die feste Warteobergrenze
`BUDGET_MAX_WARTE_MS` (48 h, `lib/helmut/scalable-pipeline.js`) stufte Arbeit
als „dauerhaft aufgegeben“ ein, die noch voll im Relevanzfenster lag — und
belastete damit Fehlerquote und Anzeige, obwohl sie rechtzeitig war.

## Korrektur

Die Aufgabe leitet ihre Frist aus der **Dokumentklasse** ab; es gibt zwei
Schwellen (`artikelFristen` in `lib/helmut/scalable-pipeline.js`):

| Schwelle | Wert | Bedeutung |
| --- | --- | --- |
| `fensterMs` | Medien 72 h, amtlich 14 Tage | Artikel bestaetigt ausserhalb des Relevanzfensters |
| `aufgabeMs` | `fensterMs` + 48 h | feste Obergrenze, wenn das Fenster **nicht** belegt abgelaufen ist |

Daraus folgt (`verstehensFristAusgang`):

1. **Innerhalb des Fensters** wird nie aufgegeben — der Auftrag bleibt
   zurueckgestellt (unveraenderte kurze/lange Wartelogik).
2. Ist das Fenster **belegt abgelaufen**, endet der Auftrag in der bestehenden
   ehrlichen Klasse `nicht-mehr-relevant: verstehen-uebersprungen (…) ausserhalb-relevanzfensters`
   — kein neuer Status, keine Migration. Diese Klasse ist bewusst geschlossen
   und zaehlt nicht als Fehler (`lib/helmut/quellen-abschluss.js`).
3. Erst nach `fensterMs + 48 h` **ohne** Beleg endet er als `dauerhaft` —
   weiterhin begrenzt, kein Retry-Sturm.

**Fail closed:** unklare Klasse (keine Prioritaet 35–50, keine positiv bekannte
Quelle) gilt als **amtlich (14 Tage)** — laenger, nie kuerzer.

## Unveraendert

- Kurze und lange Zurueckstellung, Versuchsgrenze, Wiedervorlage (O5) und die
  Warteschlangen-Obergrenze.
- Gelddeckel **2 USD je UTC-Tag / 60 USD gesamt / 300 Aufrufe**; keine
  Env-Aenderung, keine Migration, kein Modellaufruf.
- `handleMandateProjection` behaelt die feste Budgetfrist 48 h (eine Projektion
  betrifft eine Mandatslage, nicht den einzelnen Artikel).

## Nachweis

- `scripts/artikel-tagesrelevanz-test.js`: neue Gruppe „Warteobergrenze folgt
  dem Relevanzfenster“ — Medienauftrag 50 h → zurueckgestellt, Medienauftrag
  73 h → `nicht-mehr-relevant`, amtlicher Auftrag 50 h → zurueckgestellt,
  Fail-closed-Ableitung und unveraenderte Projektionsfrist.
- Angepasste, weiterhin gruene Suiten: `scripts/jobqueue-vertrag-test.js`
  (§12.16 prueft jetzt eine wirklich abgelaufene Frist),
  `scripts/artikelkontext-anschluss-test.js` (alte Artikel enden in der
  ehrlichen Klasse), `scripts/op30-aktivierungsreife-test.js` (§4.2 erwartet den
  Abbruch erst nach Fenster + Warteobergrenze),
  `scripts/op30-aktivierungsreife-mutationsprobe.js` (O4-Anker auf die neue
  Durchsetzung gezogen; O4 wird weiterhin rot).
- `scripts/verstehen-restzeit-test.js`, `scripts/artikel-abseits-test.js`,
  `scripts/quellen-gewollt-geschlossen-test.js` bleiben unveraendert gruen.

## Randbefund (nicht aus dieser Aenderung)

`scripts/env-inventar-test.js` war bereits vor dieser Aenderung rot: der mit
PR #1416 eingefuehrte Schalter `HELMUT_TERMINNACHLADUNG` fehlte in
`docs/betrieb/env-inventar.md`. Die Zeile wurde dort nachgetragen, damit der
Pflichtcheck wieder gruen ist; am Verhalten aendert das nichts.
