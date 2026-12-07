# Manueller Morgenbriefinglauf und Produktabnahme — 07.12.2026

**Zweck:** Freigegebener einzelner manueller Morgenbriefinglauf für `cem-ince`
außerhalb des regulären Zeitfensters auf dem reparierten Code (#1542 Datenbank-
reparatur, #1543 Teilbriefingreparatur), danach echte Kundenausgabe (Lage, Radar,
Briefing, Teilbriefing) prüfen. Ergebnis zuerst: **alle vier Ausgaben belegt
vorhanden und plausibel; kein verkaufsrelevanter Softwarefehler gefunden.**
Alle Zeiten Berlin (`Europe/Berlin`).

## 1 · Ausgangslage

- `HEAD` = `main` = `origin/main` = `48c3a3f3` (enthält #1542 und #1543).
- Production-Status (`GET /api/cron/testnachweis-status`): `commit 48c3a3f3…`,
  `production:true`, `sourceModeOn:true`, Berlin+Brandenburg, `v3Bereit:true`,
  `retentionGueltig:36`, `tagesdeckel:300`, `kommunikationGesperrt:true`,
  Testkosten aktiv.
- Lokaler PostgreSQL-Belastungstest vorher bestanden: 0/12 Zeitüberschreitungen,
  42 MB statt 2.247 MB Zusatzspeicher (nicht wiederholt).

## 2 · Lauf (genau ein Lauf, keine Wiederholung)

- `process_runs` `briefing-morning-202…` (Morgenbriefing): Start 12:26, Dauer
  24.430 ms, `status=partial`, `reason=morgenversorgung-unvollstaendig`,
  `ziel=1`, `verarbeitet=0`, `fehler=0`, `commit_ref=48c3a3f3`.
- Begleitzeile `quellen-abdeckung` (12:26, `blocked`/`unbekannt`) ist **kein
  Fehler**: das ist der Deckungsbeleg aus `cron-abdeckung.js` bei `readBudget<100`
  (dokumentiertes Verhalten).
- Der Lauf ist gefahrlos beendet; die regulären Cron-Crawl-Läufe (12:00, 12:15,
  12:30) liefen normal weiter (`success`, 0 Fehler). Keine parallele Testlast.
- **Keine bezahlten Modellaufrufe:** `llm_budget_counters` (07.12. `global
  used=19`) hat `updated_at 11:03Z` — also **vor** dem 11:26Z-Lauf; der Lauf hat
  den Zähler nicht erhöht. Tagesbudget 2 USD unangetastet.

## 3 · Datenbankgesundheit und Ressourcen (rein lesend, nach dem Lauf)

- PostgreSQL 17.6, Start 06:10:40 UTC, **kein Neustart**.
- 17/90 Verbindungen, 0 Langläufer, 0 Lock-Wartende, 0 Deadlocks, 0 idle-in-tx,
  809 MB Datenbankgröße.
- Keine `ERROR`/`FATAL`-Einträge im PG-Log 11:20–11:40 UTC.
- Fazit: stabil, keine Auffälligkeit, kein Abbruchgrund.

## 4 · Kundenausgaben (belegt geprüft)

Lesepfad: `GET /api/cron/briefing-nachweis?mandat=cem-ince&tag=2026-12-07` mit
Policy-Header `x-helmut-publication-eligibility-hash: 23e4bb85…` → HTTP 200,
`available:true`, `engine:v3`, `textbeleg {aktiv, angewendet, fallback:false,
karten:42, mitText:42}`.

| Ausgabe | Ergebnis |
|---|---|
| **Briefing** | 42 Karten, **0 ohne Titel**, **0 ohne Primärquelle**. |
| **Teilbriefing** (`situationalBriefing`) | 4 Einträge, alle mit Titel, URL und Quelle. |
| **Lage** | 2 Absätze, 12 Quellen, `versorgung.zustand:"offen"`, `vollstaendigeFaktenpruefung:false`. |
| **Radar (angezeigt)** | `currentRadarState.anzeige` = `stale`, 0 Artikel, 0 Erwähnungen, 3 Dynamiken, Stand 04.12. 07:54Z. |

`homeSections`: topTasks 3, needsAttention 1, opportunities 3, risks 2,
situational 3, partyFaction 3, `governmentPlans 0`, `changedSinceLastVisit 0`.
`governmentPlans 0` ist **datenbedingt korrekt**: `matchedFeatures` enthält die
Typen thema 18, partei 7, wahlkreis 1 — **kein** `ausschuss`.

Kopf `currentHelmutState`: `status:"empty"`, `emptyState.kind:"gap"`, „Kein
neuer Tagesanlass — Stand in der Lage". `pruefung.fehler =
["quellenversorgung-unvollstaendig","briefing-ohne-tagesanlass"]` ist der
**erwartete** Teilstand (`expectedErrors` in `scripts/browser-smoke-test.js`).

## 5 · Radar — bewusst strenge Anzeige (kein Bug)

- Rohbestand: `fresh`, 48 Artikel, 1 Erwähnung, 5 Dynamiken, `lastUpdated`
  07.12. 09:57Z.
- Angezeigt (was der Client rendert): `stale`, 0 Artikel, 0 Erwähnungen,
  3 Dynamiken, Stand 04.12. 07:54Z.
- Ursache: `radarAnzeige` in `lib/helmut/briefing-bereichsvertrag.js` filtert
  streng — nur artikelgebundene Treffer, Partei-/Ausschussbezug, belegte
  Beobachtung (≥2 datierte Quellen), Erwähnung nur bei vollem Profilnamen im
  verlinkten Artikel. Der Rohbestand dient der Nachvollziehbarkeit, nicht der
  Kundenanzeige.
- **Bewertung:** by design, kein Softwarefehler. Bewusste Produktgrenze: der
  Kunde sieht bewusst weniger, aber nur belegtes Material.
- **Offener CEO-Punkt:** Anzeige ggf. transparenter machen (z. B. Hinweis
  „Rohbestand höher, Anzeige nur belegt"). Das wäre eine Produktentscheidung,
  kein Bugfix.

## 6 · Quellenversorgung (letzte ~6 h)

- 115 `ok`, 14 `provider-deferred` (`provider-limit`, regulär).
- 3 `error` mit `error_code:"unknown"`, alle eingeordnet:
  1. `bt-fach-wohnen-stadtentwicklung-bauwesen-kommunen-rss` (10:46) —
     gehört zu den dokumentierten 21 `bt-fach-*-rss`-Lücken
     (`pilotabnahme-20261204.md`), `found_documents:15`, `new:0`.
  2. `committee-wirtschaft` (09:46) — **transient**: 8 `ok` / 1 `error` in 7
     Tagen, danach 10:00 wieder `ok`.
  3. `committee-bildung` (07:31) — **transient**: 8 `ok` / 1 `error` in 7
     Tagen, danach 07:45 wieder `ok`.
- **Bewertung:** Die zwei `committee-*`-Fehler sind einmalige, selbstheilende
  Netz-/Suchweg-Aussetzer (Google-News-Suchpfad), kein neuer systematischer
  Defekt. Die `bt-fach-*-rss`-Lücke ist bekannt und dokumentiert. Kein Codefix
  erforderlich.

## 7 · Zähler-Klarstellung `llm_usage` vs. `llm_budget_counters`

- `llm_usage` ist 48 h leer. Das ist **erwartetes Verhalten**: laut
  `lib/helmut/funktionstest-nachweise.js` bleibt `public.llm_usage` garantiert
  leer, solange Migration `20260902121500` nicht angewendet **und**
  `HELMUT_LLM_USAGE_RELATIONAL` nicht gesetzt ist — beides ist aktuell der Fall.
- Der echte Kostenzähler ist `llm_budget_counters.used` (Aufruf-Einheiten, kein
  USD; Tagesdeckel 300). Kein Widerspruch, keine offene Diskrepanz.

## 8 · Ergebnis

- Ein Lauf wie freigegeben ausgeführt und beendet; keine Wiederholung.
- Alle vier Kundenausgaben vorhanden, sauber, quellenbelegt.
- DB stabil, Ressourcen unauffällig, keine bezahlten Aufrufe.
- **Kein bekannter verkaufsrelevanter Softwarefehler** aus diesem Lauf.

## 9 · Offene CEO-Entscheidungen

1. **Kommunikationsriegel produktiv aktiv** (`kommunikationGesperrt:true`) →
   Kunde erhält keinen Push/Benachrichtigung. Aufhebung ist GO-pflichtig
   (geschützte Production-Aktion).
2. **Radar-Anzeige bewusst streng**: Rohbestand höher als Anzeige. Ob das
   sichtbar erklärt werden soll, ist eine Produktentscheidung.
