# Supabase-Supportantrag: wiederholte ungeordnete DB-Abstuerze

Stand: 07.12.2026, 21:55 Berlin (`Europe/Berlin`). **Entwurf, nicht versandt.**
Keine Production-Aenderung, kein Neustart, keine Ressourcenanderung, keine Lasttests.

## Kurzbefund (rein lesend belegt)

| Zeit UTC | Zeit Berlin | Protokollzeile |
| --- | --- | --- |
| 06:10:40.893 | 07:10:40 | `database system was interrupted; last known up at 06:10:14 UTC` |
| 06:10:40.948 | 07:10:40 | `database system was not properly shut down; automatic recovery in progress` |
| 06:10:41.016 | 07:10:41 | `database system is ready to accept connections` |
| 16:12:50.336 | 17:12:50 | `database system was interrupted; last known up at 16:12:12 UTC` |
| 16:12:50.395 | 17:12:50 | `database system was not properly shut down; automatic recovery in progress` |
| 16:12:50.470 | 17:12:50 | `database system is ready to accept connections` |

- Kein vorausgehendes PostgreSQL `ERROR`, `PANIC` oder `FATAL` (ausser
  `the database system is not accepting connections` waehrend der Recovery),
  kein `out of memory`, kein `server process ... terminated by signal`.
- **07:10 Berlin:** Lauf `briefing-morning` startete 06:10:08 UTC, letzter
  DB-Aufruf 06:10:09 UTC, Checkpoint startete 06:10:12 UTC, Restart 06:10:40 UTC.
- **17:12 Berlin:** Kein Anwendungslauf in `process_runs`; der letzte Lauf endete
  16:03:42 UTC. Aktiv waren nur pg_cron-Ticks und Checkpoints.
- **Weitere ungeordnete Restarts am 06.12. (UTC):** 06:20:44, 17:21:50,
  17:52:14, 18:22:33, 18:53:43, 19:24:13, 19:29:47, 19:59:55, 20:02:30,
  20:33:34, 21:05:04. Auffaellig: etwa im 30-Minuten-Takt zwischen 17:21 und
  21:05 UTC.
- **Instanz:** PostgreSQL 17.6, eu-west-1, Small/2 GB (laut Betriebsdoku),
  `shared_buffers=512MB`, `work_mem=5MB`, `maintenance_work_mem=128MB`,
  `max_connections=90`, `effective_cache_size=1536MB`; DB 810 MB,
  rund 16 Verbindungen.
- Seit 16:12:50 UTC stabil; 9 Temp-Dateien/rund 60 MB in 4,5 h, keine
  Deadlocks. Der Quellenlauf 20:45 UTC (21:45 Berlin) war erfolgreich.

## Einordnung (keine Ursachenbehauptung)

- Der 07:10-Absturz passt zum bekannten schweren JSONB-Kettenlesen
  (rund 18 MB Payload, kumulativ ueber 100 MB pro Abfrage). Dieses wurde mit
  #1542 am 07.12. um 10:29 UTC behoben und ausgerollt.
- Der 17:12-Absturz trat **nach** diesem Fix und **ohne laufenden
  Anwendungslauf** auf. Die bekannte Abfrage erklaert ihn daher nicht.
- #1549 ist ein Diagnose-Fix (Validierungsfehler ueber Wiederholungen
  erhalten), kein Speicher-Fix. Er aendert die Einordnung der Abstuerze nicht.
- Der 30-Minuten-Takt am 06.12. spricht fuer einen wiederkehrenden
  Plattform-/Ressourcenmechanismus, nicht nur fuer einzelne
  Anwendungsabfragen. Das ist eine Beobachtung, kein Beweis.
- RAM, Swap, cgroup-OOM und Host-Protokolle sind nicht ueber
  PostgreSQL-Logs lesbar. Genau diese Daten soll der Support liefern.

## English support ticket (draft)

**Summary**
PostgreSQL 17.6 on project `ddckuvvpcytqbyfmbvie` (eu-west-1, Small/2 GB)
restarted uncleanly at 2026-12-07 06:10:40 UTC (07:10 Berlin) and 16:12:50 UTC
(17:12 Berlin). Both logs show "database system was interrupted" and "not
properly shut down". Eleven further unclean restarts occurred on 2026-12-06,
mostly every ~30 minutes between 17:21 and 21:05 UTC.

**Impact**
Production unavailable for ~30-40 s per restart; morning briefings and source
processing fail. Repeats despite an application memory fix deployed at 10:29
UTC on 2026-12-07.

**Expected behaviour**
Stable PostgreSQL, or a clear PostgreSQL/platform error naming the resource
limit before termination.

**Actual behaviour**
No preceding PostgreSQL `ERROR`, `PANIC`, `out of memory`, or `server process
... terminated by signal`; logs stop before the restart and recovery starts
26-38 s later. At 06:10 UTC a `briefing-morning` job and a checkpoint were
active. At 16:12 UTC no application job was running (last ended 16:03 UTC);
only pg_cron ticks and checkpoints were active.

**Steps to reproduce**
Not reproducible on demand; occurs under normal production load. No load test
was run.

**Environment**
PostgreSQL 17.6, eu-west-1, Small/2 GB, `shared_buffers=512MB`,
`work_mem=5MB`, `maintenance_work_mem=128MB`, `max_connections=90`, database
810 MB, ~16 connections.

**Troubleshooting completed**
- Deployed an application fix for a repeated JSONB chain read (~18 MB payload,
  >100 MB cumulative per request) at 10:29 UTC; the 16:12 UTC restart occurred
  afterwards.
- Verified the prefix index and single-pass metrics; no temp-file spike since
  restart (9 files, ~60 MB in 4.5 h).
- No production changes, restarts, or load tests for this ticket.

**Evidence**
```
2026-12-07 06:10:40.893 UTC  database system was interrupted; last known up at 06:10:14 UTC
2026-12-07 06:10:40.948 UTC  database system was not properly shut down; automatic recovery in progress
2026-12-07 06:10:41.016 UTC  database system is ready to accept connections
2026-12-07 16:12:50.336 UTC  database system was interrupted; last known up at 16:12:12 UTC
2026-12-07 16:12:50.395 UTC  database system was not properly shut down; automatic recovery in progress
2026-12-07 16:12:50.470 UTC  database system is ready to accept connections
```
Previous restarts (UTC): 2026-12-06 06:20:44, 17:21:50, 17:52:14, 18:22:33,
18:53:43, 19:24:13, 19:29:47, 19:59:55, 20:02:30, 20:33:34, 21:05:04.

**Request**
Please analyse both 2026-12-07 incidents and the 2026-12-06 cluster and
provide:
1. Host/container RAM, available memory, swap in/out, cgroup `memory.events`
   (`oom`, `oom_kill`), and kernel/OOM-killer entries.
2. Exact termination reason/signal and whether the restart was
   platform-initiated (health check, host migration, maintenance).
3. Platform/container/runtime logs for the database host around 06:10 and
   16:12 UTC.
4. Whether the 2 GB Small instance is undersized; recommended remediation and
   expected effect.

**Missing information**
- Confirm current compute size and swap configuration.
- Were platform maintenance or host events active in these windows?
- Do your metrics show an OOM kill or cgroup memory-limit hit?

## Nicht getan

- Keine Production-Aenderung, kein manueller Neustart, keine
  Ressourcen-/Tarif-aenderung, keine Migration.
- Keine Lasttests, keine bezahlten Modellaufrufe, kein Versand an Supabase.
- Keine Aenderung an `CURRENT_STATE.md` oder laufender Design-Arbeit.

## Quellen

- Supabase Unified Logs, `source=postgres_logs`, rein lesend ueber den
  vorhandenen MCP-Zugang; Fenster 05.12. 20:20 UTC bis 07.12. 21:20 UTC.
- Production-DB, rein lesend: `pg_postmaster_start_time`, `pg_settings`,
  `pg_stat_database`, `pg_stat_statements`, `public.process_runs`.
- [Morgenbriefing-Speicherkette 07.12.](morgenbriefing-speicherkette-20261207.md)
- [Speicherlast 06.12.](speicherlast-20261206.md)
- [Frueherer Supportbefund 13.11.](db-speicherspitzen-20261113.md)
