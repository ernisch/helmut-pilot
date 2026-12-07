# Verarbeitungsdiagnose und PostgreSQL-Absturz 07.12.2026

Stand: 07.12.2026, Zeiten `Europe/Berlin`. Rein lesende Production-Belege; kein
zusätzlicher bezahlter Modellaufruf, keine Lasttests.

## Anlass

Gemeldet wurden „8 Verarbeitungsfehler seit 15:15" und ein erneuter PostgreSQL-Absturz
gegen 17:12. Die vorherigen Datenbankoptimierungen und Speicherfix #1542 waren bereits
produktiv.

## Befund 1 — die „Fehler" sind fast vollständig gewollt

Live-Zählung `helmut_jobs`, `job_type=document_understanding`, `status=fehlgeschlagen`
ab 07.12. 14:15 UTC:

- **94 `nicht-mehr-relevant`** — gewollter Abschluss, kein Softwarefehler.
- **2 echte Fälle `skipped-failed`** (die gemeldete Zahl „8" war eine ältere, zu breite Zählung):
  - Job `1b08049a-…-cc7e1e7ca0a4` → Doc `rd-bb602c…` → `ko-vg-energiesperren-20261207-579bbf`
  - Job `cebd4bc1-…-fdfa0c2ccf38` → Doc `rd-45e454…` → `ko-vg-schienenneubaustrecke-20261207-5b236e`
- Beide: `attempts=3/3`, `last_error="artikel-pruefung-fehlgeschlagen: skipped-failed"`,
  KO `understanding_status='failed'`, `helmut_verstehen_reservierungen.zustand='unbekannt'`,
  `versuche=1`, `ki_aufrufe=1`, `letzter_grund='validierung-fehlgeschlagen'`.

## Befund 2 — Ursache: Diagnose ging über die Wiederholungen verloren

1. Versuch 1 (`lib/helmut/understanding.js`): ungültige Modellantwort → Vorgang geparkt
   (`understanding_status='failed'`), Diagnose `skipped-invalid [<codes>]` mit sicheren
   Fehlercodes.
2. Versuch 2/3: Da der Vorgang geparkt ist, liefert der Motor nur noch `skipped-failed`
   **ohne Codes** (CAS-/Kostenschutz verhindert einen zweiten bezahlten Aufruf).
3. Die Pipeline (`lib/helmut/scalable-pipeline.js`) warf für Versuch 2/3 generisch
   `artikel-pruefung-fehlgeschlagen: skipped-failed` und **überschrieb damit die konkrete
   Diagnose aus Versuch 1**. Nach drei Versuchen war der echte Grund nicht mehr belegbar.

## Fix (PR #1549, gemerged)

- `lib/helmut/scalable-pipeline.js`: `last_error` aus dem Claim durchreichen
  (`normalisiereAuftrag`); im `skipped-failed`-Fehlerzweig die bereits belegte
  `artikel-pruefung-fehlgeschlagen`-Diagnose unverändert weitertragen statt sie zu ersetzen.
- `scripts/verarbeitungskern-artikel-test.js`: Abnahmetest für den Erhalt der Diagnose und
  für den ehrlichen generischen Fall ohne Vorlauf.
- Gezielter Lauf `scripts/verarbeitungskern-artikel-test.js`: **24/24 grün**.
- Beide Pflichtchecks am PR-Kopf `582aac19` grün („Syntax + Offline-Suiten" 9m45s,
  „Browser-/Mobile-Smoke (Chromium)" 23s, konfliktfrei). Merge `c4fde192`.

## Bewusst NICHT geändert (Design, kein Bug)

- `zustand='unbekannt'` blockiert automatische Neureservierung
  (`20260814180000_verstehen_cas.sql`, at-most-once/Kostenschutz). Ein zweiter bezahlter
  Aufruf ist nur über `helmut_verstehen_ausgang_aufloesen(…,'erneut')` möglich.
- Ein sofortiges Terminal-Setzen statt 3 Retries spart 2 Aufrufe, benötigt aber eine
  DB-Migration/-Freigabe. Offene Betreiberentscheidung, **nicht** in diesem Fix umgesetzt.

## Befund 3 — PostgreSQL-Absturz 17:12

- PG-Neustart 16:12:50 UTC, kein sauberes Shutdown, **kein PG-Fehler-/OOM-Log**;
  Edge/Gateway 16:04–16:15 UTC leer (Abbruch in Ruhephase).
- **Bloat-These verworfen:** die früheren „93,9 % Dead Tuples / autovacuum_count=0" waren
  veraltete `pg_stat`-Statistik. Real: `helmut_jobs` 37.052 Zeilen / 44 MB,
  `autovacuum=on` (Default), `autovacuum_naptime=60s`. Kein Bloat-Problem.
- OOM / Plattform-Kill bleibt **Inferenz, nicht gemessen** → Supabase-/Plattformthema,
  kein ableitbarer Codefix. #1542 ist nicht die Ursache (lief deployt).

## Offene Punkte (Betreiberentscheidung, nicht selbst getroffen)

- `validierung-fehlgeschlagen` statt `unbekannt` in einen bekannten, freigebbaren
  Endzustand überführen (spart 2 sinnlose Retries) — braucht Migration/Freigabe.
- Supabase-Support-Ticketentwurf für den Plattform-Kill (OOM unbestätigt) — nur auf Wunsch,
  nicht automatisch gesendet.
