# HELMUT — Finaler Fertigstellungssprint, Übergabe 05.12.2026

**Zeitpunkt:** 05.12.2026, ~03:25 Europe/Berlin (02:25 UTC). **Basis:** `origin/main` = `0df16ad2`
(Merge PR #1515). **Art:** rein lesende Produktionsprüfung plus ein Code-/Doku-Merge; **keine**
Production-Schreibaktion, keine Modell- oder kostenpflichtigen Testaufrufe, keine Budget- oder
Infrastrukturänderung.

## In diesem Sprint behoben (Code + CI-Baseline)

1. **PR #1515 (gemergt):** `scripts/artikel-abseits-test.js` an die F3-Abschlussklassen
   (`abseits-geschlossen` statt `endgueltig-fehlgeschlagen`) angepasst, zwei Test-Isolationsfehler
   korrigiert und `artikel-abseits` in `scripts/bereichsauswahl.js` (Bereich `quellen`)
   registriert. Der Test war zuvor in **keiner** Bereichsauswahl registriert und blieb dadurch
   unbemerkt rot. Beide Pflichtchecks grün, konfliktfrei gemergt.
2. **CI-Baseline wiederhergestellt:** `docs/CURRENT_STATE.md` lag mit 30.036 Zeichen **über** der
   harten 30.000-Grenze und ließ `current-state-groesse-test.js` (Teil der Offline-Pflichtsuiten)
   auf `main` fehlschlagen. Redundante Inline-PR-Verlinkung entfernt (Beleg nennt PR #1514);
   Datei jetzt 29.972 Zeichen. Test 4/4 grün.

## Belegter Betriebszustand (rein lesend, Supabase Production)

- **Heute echte Fehler: 0.** Die 16 `document_understanding`-Fehlschläge seit 00:00 UTC sind
  ausschließlich `nicht-mehr-relevant` (Klasse `gewollt`, kein Betriebsfehler).
- **Abruf:** `source_fetch` heute erledigt 51 / wartend 142, davon nur 7 aktuell fällig.
- **Analyse:** `document_understanding` heute erledigt 34 / wartend 1088. Davon **933
  zukunftsfällig** (598 am 10.12., 335 am 11.12.) und 147 aktuell fällig — geplante Staffelung,
  kein Stau. Die fällige Pflichtanalyse läuft designgemäß im Tagesbetrieb (ab ~05:10 UTC).
- **Automatik:** `warteschlange-crawl` und `quellen-abdeckung` laufen im 15-Minuten-Takt
  (letzter Lauf 02:00/02:01 UTC).
- **Abdeckung (01:45 UTC):** `errors=0`, `fehlendePlanpositionen=0`, `fehlendeAbrufwege=0`;
  `status=partial` wegen ehrlicher Rolling-Signale (`offeneAbrufbelege=164`,
  `verspaeteteFaelligkeiten=476`, `faelligkeitsluecken=1753`).

## Alt-Fehler ohne aktuelle Wirkung

- **3 echte Alt-Fehler** (`fach-rki-rss` https 02.12., `bt-termine-plenum` 28.11., `dip` 25.11.)
  sind heute **erfolgreich nachgeholt** (erledigt 00:01–00:15 UTC).
- **469 `quellenbedarf-entfallen`** (29.11. 00:30–00:48) sind überholt: alle betroffenen Quellen
  wurden später erfolgreich abgerufen.

## Kundenausgabe 04.12.2026 15:41 UTC (letzte Ausgabe vor dem Sprint)

- **Lage:** 2 Absätze, 8 Quellen, **19 Quellenbelege, 0 ohne URL**; inhaltlich Rente und Pflege —
  mandatsrelevant für das Pilotmandat, quellengebunden (Deutschlandfunk, T-Online), `versorgung: offen`.
- **Mandatsbriefing:** **58 Karten, 0 ohne Quelle, 0 ohne Link, 0 ohne Primärquelle**;
  `available=true`.
- **Morgenlage:** `status=erfolg` für 2026-12-04.

## Code-Parität Hetzner/Vercel

- Laufender Production-Code beider Ziele: `5bf9f372`. Diff `5bf9f372 → a8657739` = **nur eine
  Doku-Datei**. PR #1515 ändert **nur** Test- und Doku-Dateien → kein Runtime-Deployment nötig.

## Bewusst nicht geändert (kein Softwarefehler, belegt)

- `lib/helmut/quellenarchitektur/faelligkeitsabgleich.js` lädt fehlgeschlagene `source_fetch`-Jobs
  **ohne Zeitfenster**. Dadurch halten die 469 überholten Jobs den Monitoring-Status dauerhaft auf
  `partial`. Der Status hängt **nicht** an der Kundenversorgung: `quellen-versorgungsstand.js`
  prüft nur `fehlendePlanpositionen` und `offeneAbrufbelege`. Eine Fenster-/Aging-Ausnahme wäre
  KERN mit Test- und Review-Pflicht und wurde **nicht** spekulativ eingebaut.
- `versorgung: offen` ist ehrlich (164 offene heutige Abrufbelege), nicht künstlich.

## Nächster Schritt

Nach 05:10 UTC die **Morgenausgabe 05.12.** rein lesend prüfen (Lage/Radar/Briefing,
Quellenbelege, `versorgung`) und die dann aktuellen Abrufbelege/Verzögerungen belegen.
