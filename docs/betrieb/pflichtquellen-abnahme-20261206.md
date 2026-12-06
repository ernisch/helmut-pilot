# Pflichtquellen-Abnahme 06.12.2026

Stand: 06.12.2026, 18:00 Berlin. Rein lesende Production-Auswertung plus lokale
Tests am HEAD `2ca97adc`. Keine bezahlten Modellaufrufe, keine
Production-Schreibzugriffe, keine Migration.

## Zweck

Reale Systemabnahme der zwei offenen Verkaufsblocker:

1. **18 teilweise Pflichtquellen** (Quellen-Abdeckung unvollstaendig).
2. **Kundenausgabe** (Lage/Briefing).

Ergebnis je Blocker: **PASS**, **FAIL** oder **UNKNOWN**.

## Befund (belegt, rein lesend)

- Heute **18 `teilweise`-Quittungen**, je eine pro Quelle, 01:01–13:00 Berlin:
  16 BT-Ausschuss-RSS + `general-hib` + `ausschuss-arbeit-soziales`. Jede Quelle
  laeuft **1×/Tag** im Tagesplan; keine lief nach ihrer Quittung erneut.
- Fehlende Analysen dieser Quittungen (dedupliziert): **56** `fehlgeschlagen`
  (alle `artikel-eingangsfehler: quellenstand-nicht-bestaetigt`), abgeschlossen
  **03.12. 07:47 – 05.12. 15:01** — also **vor** dem Fix. Plus **2** titel-only
  ohne Artikeltext (kein Job, strukturell nicht analysierbar) und **1**
  titel-only zurueckgestellt.
- `art="teilweise"` entsteht, sobald `artikelFehler.length>0`
  (`scalable-pipeline.js` L1544) — nicht durch bloßes Fehlen einer Analyse.
- Die 2 rids ohne Job (`ausschuss-arbeit-soziales`) sind titel-only: `raw` traegt
  nur `originalUrl/sourcePriority/retrievalPathId`, `summary_len=0`. Ohne
  Artikeltext kein Analyseauftrag — **kein Versorgungsverlust**.

## Fixes (deployt)

- **#1525 / `84296bd9`** (15:54): neues symmetrisches Praedikat
  `amtlicheFassungsgleichheit` + verifiziertes Einreihen des kanonischen Stands,
  wenn weder erledigter noch offener Auftrag existiert. Deckt **exakt die 56** ab
  (Commit-Text: „56 Artikel … kanonischer Stand fuer 56/56 archiviert").
  Der neue Job-Schluessel (`...|buendelHash(id:stand)`, ohne `|eingangsfehler`)
  unterscheidet sich vom alten QNB-Schluessel — `on conflict do nothing` blockiert
  die Neueinreihung **nicht**.
- **#1527 / `815c560e`** (15:52): Lage-Ausgabe uebernimmt `pendingNarrative`,
  `qualitaet`, `fromCache`, `wordCount` aus dem geprueften Volltext statt aus dem
  veralteten cacheOnly-Anzeigestatus.

## Abnahme je Blocker

### Blocker 1 — „18 teilweise Pflichtquellen": **UNKNOWN** (Code PASS)

- **Code PASS:** `scripts/artikel-versionskonflikt-test.js` **22/22 PASS** am HEAD.
  Seit dem Deploy (15:54) **0 neue `quellenstand-nicht-bestaetigt`** (Stunden
  16:00 und 17:00 je 0; nur erwartbare `nicht-mehr-relevant` und die separate
  `quellenstand-metadatenabweichung` 1/h). **0 neue `teilweise` seit 13:00**
  (4,75 h durchgehend `rohfassungen`).
- **Warum UNKNOWN, nicht PASS:** Die 18 Quittungen sind eingefroren (Quelle 1×/Tag,
  Quittung idempotent). Ein Live-Beleg „teilweise → rohfassungen" fuer dieselben
  Jobs ist heute nicht produzierbar. Der erste echte Wirkbeleg ist der
  **07.12.-`source_fetch`**: Er reisst die 56 als `aussDublette` verifiziert ein →
  Analyse laeuft → erledigt → die neue Quittung bindet sie als Analyse.
- **Kein manueller Lauf** ohne GO (Cron + Modellkosten).

### Blocker 2 — Kundenausgabe (Lage/Briefing): **UNKNOWN** (Code PASS)

- **Befund 07:33:** `payload.lage` = 2 Absaetze gueltig, aber ausgelieferte
  `lageAnsicht` = 0 Absaetze, `pendingNarrative=true`, `qualitaet=null`
  (cacheOnly-Flags), `pruefung.fehler=[quellenversorgung-unvollstaendig,
  briefing-ohne-tagesanlass]`.
- **Code PASS:** `scripts/tagespaket-auslieferung-test.js` **27/27 PASS** am HEAD
  (Regression „Veralteter cacheOnly-Anzeigestatus verdeckt gueltigen
  Lage-Volltext nicht").
- **Warum UNKNOWN:** Die 07:33-Ausgabe liegt **vor** dem Fix (15:52). Naechster
  `mandatsbriefing`-Lauf 07.12. 06:30 zeigt die Wirkung. Der
  `quellenversorgung-unvollstaendig`-Fehler haengt an Blocker 1 und entfaellt mit
  der Quellenheilung.

## Warum kein FAIL

Kein heute reproduzierbarer Codefehler; beide Fixes sind deployt und getestet,
keine neuen QNB seit dem Deploy. Aber die Live-Wirkung auf die eingefrorenen
18 Quittungen und die Tagesausgabe ist **ohne einen Lauf nach dem Deploy nicht
belegbar** → UNKNOWN, nicht PASS. FAIL waere eine unbelegte Behauptung.

## Naechster echter Beleg (07.12.2026)

- Quellen `source_fetch` 01:00/07:10 Berlin; Kundenausgabe `mandatsbriefing`
  06:30 Berlin.
- Kriterien: 0 `quellenstand-nicht-bestaetigt` in den 18 Quellen;
  `lageAnsicht.paragraphs ≥ 1` mit `pendingNarrative=false`; kein
  `quellenversorgung-unvollstaendig` aus den 18 Quellen.

## Belege

- Tests am HEAD `2ca97adc`: 22/22 (`artikel-versionskonflikt`), 27/27
  (`tagespaket-auslieferung`).
- SQL (aggregiert, ohne Dump): 18 `teilweise` heute; 56 QNB-Altfaelle
  03.–05.12.; 0 neue QNB in den Stunden 16:00/17:00.
- Deployt: `84296bd9` (#1525), `815c560e` (#1527).
