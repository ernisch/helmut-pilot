# Health-Watch-Befunde: Ursachen, Klassifikation und Freigabebedarf (24.12.2026)

Stand: 24.12.2026, 23:50 Uhr Berlin. Rein lesend geprüft (Supabase-Aggregate,
Supabase-Metrik-API, Hetzner-Journal/Releases, `betriebsstatus` mit Production-Env);
keine Produktionsschreibvorgänge, keine Läufe, Trigger, Migrationen, Flag- oder Budgetänderungen.

## Live-Stand vor dem Fix

- Aktiv: App/Worker `78f7c126` seit 24.12. 22:40 Uhr, Website `6ec76fef`; `main` `9aa72d09`.
- Health Watch 23:12/23:42 Uhr: `analyse-ausgang-ungeklaert`, `auftraege-terminal-offen`,
  `warteschlange-kritisch`; Supabase-Watch seit dem ersten Messpunkt 17.12. durchgehend
  `speicherzusage-nahe-grenze` (vereinzelt kurz ohne Befund).
- Queue: 12 wartend (davon 12 `artikelkontext-offen: herausgeber-nicht-freigegeben`,
  2 `titel-only: mandatsthema-nicht-erkannt`), 0 laufend; 2.575 endgültige Fehler,
  665 dauerhaft blockiert (490 `source_fetch`, 175 `document_understanding`).
- Analyse: 339 Reservierungen `unbekannt` (296 `validierung-fehlgeschlagen`,
  28 `modellfehler`, 6 `speicherfehler`, 9 `absturz-nach-modellstart`); keine hat ein KO.

## Bestätigte Ursachen und Fixes

### 1 · Health-Watch zählte Altbestand und belegte Fehlversuche als aktive Fehler

Alle 2.575 endgültigen Fehler und 665 dauerhaft blockierten Aufträge endeten vor dem
Release von #1841 (24.12. 22:40 Uhr = 21:40 UTC); seither kein neuer Fehler der Klasse
`fehler`. Die 296 `validierung-fehlgeschlagen` sind belegt empfangene und verworfene
Modellantworten, keine ungeklärten Ausgänge. Die 12 wartenden Rechte-Fälle und zwei
Themenfälle sind keine handlungsbedürftige Warteschlangenarbeit.

Codeänderung: `lib/helmut/befundklassen.js` klassifiziert historische (Stichtag 24.12.
21:40 UTC), verworfene, modell-/speicher-/absturzbezogene, extern blockierte und gesperrte
Fälle. Queue, Betriebsmonitor, Motor-Health und Server zeigen aktive Zahlen weiter
alarmierend und Altbestand/externe/gesperrte Fälle getrennt sichtbar; Schwellen
(18 h/24 h) und echte neue Fehler bleiben unverändert. Regressionstests in
`health-watch-test.js` (u. a. historisch gruen, neuer Fehler rot, Fail-closed bei
unlesbarer Ausgangsliste) und `warteschlangenwache-vertrag-test.js` (Altbestand sichtbar,
neuer Fehler kritisch, Rechte-/Themenfälle sichtbar ohne Rückstand).

### 2 · Wiederkehrende `schema-leer:warum_wichtig`

`understandOneCluster` verwirft Pflichtprosa über 800 Zeichen bewusst (nie kürzen);
`cleanEntry` leerte sie aber zuvor, sodass der Validator anschließend `schema-leer`
meldete. Weder Prompt noch Antwort-Schema nannten die 800-Zeichen-Grenze, obwohl andere
Felder dort bereits `maxLength` tragen. Fix: `maxLength: 800` für die Pflichtprosa und
`headline` im Schema (wirkt im Structured-Output-Vertrag), expliziter Prompt-Hinweis und
wertfreie Diagnose `schema-zu-lang:<feld>` statt `schema-leer`. Die strenge Ablehnung
bleibt unverändert (`understanding-textgrenzen-test.js`).

### 3 · Ein hib-Mehrfachfall (Dokument an altem und neuem Vorgang)

Dokument `rd-c72062654822452a0f16389860e621ebbfe19cccb4de77f3d2cec627a2ddef31`
(`bt-fach-verteidigung-rss`, 24.12. 01:15 Uhr) hing an
`ko-vg-verteidigungsminister-20261214-38737a` (falscher Alt-Link) und
`ko-vg-öffentliche-20261224-4fda06` (richtiger neuer Vorgang). Ursache: Wurde ein
Cluster vor dem Modellaufruf zurückgestellt (`skipped-artikelkontext`), vormerkte
`runUnderstandingShadow` ihn blind mit `deriveVorgangId(cluster)` statt mit dem bereits
aufgelösten `result.vorgangId`. Fix: Vormerkung und Dokumentverknüpfung nutzen die
aufgelöste Kennung; offene Restmengen ohne Ergebnis behalten die Ableitung. Regressionstest
`understanding-rueckstellung-vorgang-test.js`. Der bereits vorhandene falsche Alt-Link
bleibt als Produktionsdatum stehen; Entfernen ist eine Datenänderung und braucht Freigabe
(siehe unten).

## `speicherzusage-nahe-grenze` und Datenträger (Betreiberfreigabe nötig)

**Messung (Supabase-Metrik 24.12. 23:38 Uhr Berlin):** RAM 1.835 MiB, verfügbar 793 MiB,
Swap 1 GiB (belegt ~391 MiB), OOM 0; `Committed_AS` 2.376 MiB bei `CommitLimit` 2.036 MiB
(116,7 %), Verbindungen 8/90. Datenbank 958 MiB, WAL 528 MiB; `/data` 1.981 MiB mit nur
325 MiB frei (16 %), Root-Dateisystem 20 % belegt. Der Speicherbefund besteht seit dem
ersten Messpunkt 17.12. (Ausnahme kurze Phasen 21.12.) und ist kein neuer Code-Leak:
512 MiB `shared_buffers` plus Betreiber-/PostgREST-Dienste auf Small/2 GB; ein Codefehler
ist nicht belegt.

**Nachtrag 02.01.2027:** Die Überwachung meldet die Speicherzusage nur noch zusammen mit knappem RAM
oder knappem Swap ([Regel](supabase-health-watch.md)). Wirksam erst nach Übernahme auf den Server.

**Tabellen/Zähler (rein lesend, ohne Inhalte):** `gate_shadow_events` 151.281 Zeilen
(126.796 älter als 90 Tage), `source_crawl_telemetry` 99.667 (57.190 >90 d),
`raw_documents` 50.146 (0 >180 d), `document_findings` 47.493, `helmut_jobs` 45.783,
`helmut_job_outbox` 43.894, `helmut_store` 35.318 (27.201 `main-rohstand`,
6.689 `main-quellenfaelligkeit`, 1 `main-auth`), `knowledge_objects` 20.827 (0 >365 d),
`briefings` 333. Retention ist laut Matrix empfohlen (90/180/365 Tage), aber
`HELMUT_RETENTION_EXECUTE` ist aus; Es wird nichts gelöscht.

**Freigabevorschlag (keine Ausführung):**
1. **Daten-/Retention-Freigabe:** vorher verschlüsselte Sicherung außerhalb Git, dann
   genau die 90-Tage-Telemetrie per bestehendem `scripts/retention-dryrun.js` (nach
   Trockenlauf und Betreiber-GO) sowie eine separate, begrenzte Prüfung alter
   `helmut_store`-Snapshots/jobbezogener Quellenquittungen. Umfang transparent aus
   Trockenlauf; Wirkung: entlastet `/data`/WAL, entlastet nicht garantiert `Committed_AS`.
   Kosten: keine zusätzlichen Anbieterkosten; Rückweg: Sicherung vor Löschung, sonst
   keine Umkehr; Nachkontrolle: `/data`-frei, DB-/WAL-Größe, Metrik, OOM/Swap.
2. **Compute-Plan (falls Speicherzusage bestehen bleibt):** Wechsel Small 2 GB → Medium
   4 GB (mehr RAM/CommitLimit). Kosten: höhere monatliche Compute-Stufe (laut bisherigem
   Beleg Small ~15 USD netto, Pro 25 USD + Gutschrift; Medium-Tarif vor Freigabe aktuell
   prüfen; Ziel ~50 EUR/Monat muss bestätigt bleiben). Wirkung: mehr verfügbarer RAM/
   CommitLimit; Rückweg: Compute zurück auf Small mit Projektneustart; Nachkontrolle:
   `Committed_AS`/`CommitLimit`, Swap, OOM, Supabase-Watch.

## Weitere offene Betreiberpunkte

- Drei gesperrte `unbekannt`-Fälle (DIP-Sammelübersichten) und 15 gesperrte Vorgänge
  (`vorgang-gesperrt [validierung-fehlgeschlagen]`): Entsperren/erneut verstehen ist ein
  bezahlter Lauf bzw. `aufgeben` eine Datenänderung → Betreiberentscheidung; sichtbar
  getrennt, nicht versteckt.
- Falscher hib-Alt-Link an `ko-vg-verteidigungsminister-20261214-38737a`:
  Entfernen nur des Alt-Links (Dokument `rd-c720…def31`) wäre eine reversible
  Produktionsdatenänderung (Gegenbeleg: alter Link mit `created_at`), braucht Freigabe.
- Quellenlücken 1a–1h: Rechte/Ersatzquellen (1d/1d2/1e), Berliner PARDOK-Schlüssel (1f)
  und 15 gesperrte Vorgänge (1h) brauchen Betreiberentscheidung; keine Symptomdoku.

## Rückweg

Code-Änderungen sind reine Lese-/Klassifikations- und Prompt-Fixes ohne Migration; Rückweg
ist der Revert der jeweiligen Commits und regulärer Hetzner-Release. Datenlöschung oder
Compute-Wechsel sind nicht Teil dieses Belegs und erst nach gesonderter Freigabe mit
Sicherung/Rückweg zulässig.

## Nachtrag 25.12.2026 · Quellenautomatik nach der Übernahme

Health Watch 00:42 Uhr Berlin meldet die drei alten Befunde nicht mehr; neu war
`quellenlauf-veraltet`, weil die Automatik seit 23:15 Uhr mit `automatik-startfehler`
anhielt. Blockierend war der alte `source_fetch`-Fehler `quellenkontext-hostwechsel`
(24.12. 18:16 Uhr, durch #1836 behoben). Fix in PR #1845 (Ausnahmeliste +
Regressionstest); danach nächster regulärer Quellenlauf und Health-Watch-Nachweis.

## Wirkungsnachweis nach Übernahme (25.12.2026)

- 00:26:12 Uhr Berlin App auf `6c05ad4f`; 00:40:24 Uhr Worker auf `6c05ad4f` bestätigt.
- 00:42 Uhr Health Watch: die drei alten Befunde und der folgende `quellenlauf-veraltet`-Befund
  waren bereits weg; letzterer kam vom alten `quellenkontext-hostwechsel`-Fehler, der die
  Automatik anhielt (Fix PR #1845).
- 01:10:24 Uhr Worker und 01:10:39 Uhr App auf `f7eaffae` (Rückweg `6c05ad4f` bestätigt);
  01:12 Uhr Health Watch: `betrieb in Ordnung.`; Quellenlauf
  `cron-crawl-20261225000001-il66m` `success` (29 verarbeitet, 0 Fehler, 2 vertagt).
- Live-Queue `zustand=gruen`: 0 aktuelle Endfehler, 0 aktuelle Blockierte; sichtbar bleiben
  2.575 historische Endfehler, 665 historische Blockierte, 12 externe Rechtefälle, 2 Nur-Titel.
- Offen bleibt ausschließlich der Betreiberblocker `speicherzusage-nahe-grenze` samt der oben
  genannten Daten-/Rechte-/Entsperr-Entscheidungen.
