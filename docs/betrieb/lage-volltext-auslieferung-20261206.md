# Lage: gueltiger Volltext nicht durch veralteten cacheOnly-Anzeigestatus verdecken

Stand: 06.12.2026, Europe/Berlin. Art: ein Codepfad (Kundenleser) plus zwei
Baseline-Abnahmen und dieser Beleg. Keine Production-Schreibaktion, kein
bezahlter Modellaufruf, keine Migration, keine Budget- oder
Infrastrukturaenderung.

## Befund (rein lesend, Supabase Production)

Gespeichertes Tagespaket `bf-pilotmandat-mandatsbriefing-2026-12-06`
(`generated_at 2026-12-06 06:33:38Z`):

- `payload.lageAnsicht`: 10 Vorgangskarten, aber `paragraphs` = 0,
  `pendingNarrative = true`, `fromCache = false`, `qualitaet = null`,
  `wordCount = 0`.
- `payload.lage` (der gebundene Text): 2 Absaetze (`wordCount` 44),
  `quellenVersion` 4, `qualitaet.version` 2, `koSetHash 463e30fd…`,
  `quellenHash d3ee3b49…`, 11 Quellen.

Der gespeicherte Lage-Text ist also gueltig und quellengebunden; nur die
Anzeige stammt aus dem `cacheOnly`-Paketnachzug und traegt deshalb den
leeren, „pending“ markierten Zustand.

## Ursache

`lib/helmut/tagespaket-auslieferung.js` (`lese`) uebernahm aus dem gueltigen
`lage`-Text nur `paragraphs`, liess aber `available`, `fromCache`,
`pendingNarrative`, `qualitaet` und `wordCount` der veralteten Ansicht stehen.
Die Kundenansicht zeigte damit „Narrativ ausstehend“, obwohl der belegte
Volltext vorlag.

## Fix

Im gueltigen Zweig (`textGueltig || teilstand`) liefert `B.lageAusgabe(p.lage,
kontext)` die geprueften Werte; diese fuenf Felder folgen jetzt dem geprueften
Text. Die vorhandenen Vorgangskarten bleiben unveraendert, der Teilstand-Zweig
bleibt unberuehrt. Kein neuer Text, keine Neuberechnung, kein Modellaufruf —
der Kundenleser gibt den bereits gebundenen Stand aus.

## Pruefungen (lokal ueber `scripts/lokal.js`)

- `tagespaket-auslieferung-test` **27/27 PASS**, darunter der neue Fall
  „Veralteter cacheOnly-Anzeigestatus verdeckt gueltigen Lage-Volltext nicht“:
  `available=true`, `fromCache=true`, `pendingNarrative=false`,
  `qualitaet.version=2`, `wordCount>0`, 2 Absaetze, Zeilen unveraendert.
- Baseline-Nachzug nach #1526: `berlin-abnahmeprofil-test` **80/80 PASS** und
  `stoerungswahrheit-test` **26/26 PASS**. Beide Quelltext-Abnahmen pruefen
  weiterhin sequenzielle Schleife, `try/catch`-Isolation und Zeitbudget, jetzt
  gegen `perTenantMitFrist(perTenant, tenantId, …, budgetMs)`. Ohne diesen
  Nachzug war die Offline-Pflichtsuite auf `origin/main` rot.

## Wirkung und naechster Schritt

Der Fix wirkt im Lesepfad; ein regulaeres Deployment genuegt, kein neuer Lauf
und kein Modellaufruf. Nach dem Deployment ist rein lesend nachzukontrollieren,
dass der Kundenleser fuer den 06.12. 2 Absaetze, `pendingNarrative=false` und
`qualitaet.version=2` liefert, waehrend `paketStatus.zustand` wegen der offenen
Quellenversorgung ehrlich `teilweise` bleibt.

Der fachliche Blocker bleibt die Quellenabdeckung; ohne ausdrueckliche Freigabe
keine Kapazitaets- oder Kostenerhoehung.

## Abnahme 06.12. (Fortsetzung nach Merge)

- **Merge** `bbcdd042` (PR #1527), lokaler `main` = `origin/main`, Arbeitsbaum
  ausser historischen, nicht versionierten Dateien sauber.
- **Pflicht-CI am Merge-Kopf gruen:** `Syntax + Offline-Suiten` success,
  `Browser-/Mobile-Smoke (Chromium)` success, `Mock100` bewusst skipped.
- **Vercel Production** auf `bbcdd042` deployt, Status `success`
  („Deployment has completed“, 14:52:48Z). Der Lesepfad-Fix ist damit live.
- **Rein lesende Nachkontrolle des gespeicherten Pakets:** `payload.lage`
  gueltig (2 Absaetze, `qualitaet.version=2`), `pruefung` ehrlich
  `bestanden=false` mit `quellenversorgung-unvollstaendig` und
  `briefing-ohne-tagesanlass`. Briefing inhaltlich vorhanden: 38 Eintraege,
  38 Empfehlungen, 49 Tagespaket-Grundlagen, 50 Quellenstand-Vorgaenge,
  4 Situationsabschnitte, 4 amtliche Quellenbelege.
- **Betrieb heute gesund:** 139 `source_fetch` erledigt, 3
  `document_understanding` erledigt, **0 neue `quellenstand-nicht-bestaetigt`**
  (Fixes #1525/#1526 wirken); nur 2 Rand-Fehlschlaege
  (`quellenstand-metadatenabweichung`: ein September-Artikel, ein Medienartikel).
  Warteschlange 1.047, davon nur 1 aktuell faellig (geplante Staffelung, kein Stau).
- **Ehrliche Grenze:** Die gespeicherte Zeile bleibt bei `lageAnsicht.paragraphs=0`;
  der Fix sitzt im Laufzeit-Lesepfad. Die End-to-End-Livebestaetigung mit
  `pendingNarrative=false` erfolgt am Wirklauf **07.12., 07:10/07:20 Berlin**.
  Bis dahin lautet der Abnahmestatus fuer die Live-Anzeige **UNKNOWN**.
