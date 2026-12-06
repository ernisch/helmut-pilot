# Speicherlast der Datenbank, 06.12.2026

Read-only Analyse der Supabase-Datenbank nach dem PostgreSQL-Neustart am
**06.12.2026 um 22:05:04 Berlin** (21:05:04 UTC) und nach dem Hinweis des
Supabase-Supports, Speichererschoepfung sei die wahrscheinliche Ursache der
Neustarts. Alle Zahlen sind Primaerbelege aus der Production-Datenbank
(`pg_postmaster_start_time`, `extensions.pg_stat_statements`,
`pg_stat_user_tables`, `pg_class`). Es wurden keine Daten geschrieben.

## 1 · Iststand

| Groesse | Wert |
| --- | --- |
| Neustart | `2026-12-06 21:05:04.275465 UTC` = 22:05:04 Berlin |
| shared_buffers | 512 MB |
| work_mem | 5 MB |
| max_connections | 90 |
| `helmut_jobs` | ~35.700 Zeilen, 30 MB Heap, 12 Indizes |
| `helmut_store` | ~20.200 Zeilen, 31 MB Heap (56 MB inkl. TOAST), **nur** PK-Index |

## 2 · Ursache A — `helmut_job_metrics` erzeugt Temp-Dateien

Gemessen 26 Minuten nach dem Neustart (also ohne Altlast):

| Aufrufe | Mittel | Temp geschrieben | Temp gelesen |
| --- | --- | --- | --- |
| 4 | 576 ms | 110 MB | 1.655 MB |

Ursache war die SQL-Funktion selbst: `basis as (select * from public.helmut_jobs)`
wurde rund 20-mal referenziert. PostgreSQL materialisiert einen solchen CTE je
Referenz; daraus entstanden Sortier- und Hash-Tempdateien. Bei 5 MB `work_mem`
und 512 MB `shared_buffers` auf einer 2-GB-Instanz ist das der groesste
Speichertreiber unter den Abfragen.

## 3 · Ursache B — Vollscans auf `helmut_store`

Ebenfalls in 26 Minuten: **66 Seq-Scans mit 1.420.254 gelesenen Zeilen** bei
6.368 Index-Scans. Die Produktleser filtern mit `id=like.<praefix>*`
(PostgREST), unter anderem:

- `lib/helmut/parlamentsbelege-produkt.js:55`
- `lib/helmut/dip-beratungsstand.js:23`
- `lib/helmut/quellen-bundestag-termine.js:392, 407`
- `lib/helmut/quellen-planungsrest.js:74`

Die Tabelle hat nur den Primaerschluessel. Ein Umbau auf `id >= / <` ist **kein**
zulaessiger Ersatz: die Datenbank laeuft unter ICU (`en_US.UTF-8`,
`locprovider='i'`), dort ist die Bereichsreihenfolge nicht praefixgleich zu
`LIKE`. Ein solcher Umbau wuerde still nichts liefern.

## 4 · Fix (Migration `20261206213500_metrics_ein_pass.sql`)

1. `create index if not exists helmut_store_id_prefix_idx
   on public.helmut_store (id text_pattern_ops);`
   Rund 5 MB, rein additiv. `LIKE` bleibt im Code unveraendert.
2. `helmut_job_metrics` als **ein** Tabellendurchlauf mit FILTER-Aggregaten plus
   zwei `jsonb_object_agg` (Ausnutzung des bestehenden Status-Index).
   Spalten, Typen, Rechte und Kommentar unveraendert.

Ergebnisgleichheit wurde auf Echtdaten vor der Migration geprueft: alt und neu
liefern in allen 20 Spalten exakt dieselben Werte (`alle_20_gleich = true`).
Sonderfall bewusst erhalten: `durchsatz_pro_stunde` bleibt bei leerem Zeitfenster
`NULL` (die Vorfassung lieferte dort wegen `GROUP BY` ebenfalls `NULL`, nicht 0).

Rollback: `rollback_20261206213500_metrics_ein_pass.sql` (Index entfernen,
Vorfassung der Funktion aus `20261203120000_titel_only.sql` wiederherstellen).

## 5 · Pruefungen (lokal, `scripts/lokal.js`)

| Pruefung | Ergebnis |
| --- | --- |
| `migrations-organisation-test` | PASS 104 / FAIL 0 |
| `op30-migrationskette-test` | PASS |
| `dip-beratungsstand-test` | PASS 17/17 |
| `quellen-bundestag-termine-test` | PASS 28/28 |
| `quellen-planungsrest-test` | PASS 8/8 |
| Offline-Standard + Bereich `datenbank-migration` | 135/135 gruen |
| unabhaengige SQL-Abnahme (zweiter Pruefer) | FREIGABE, keine Blocker |

Hinweis: `parlamentsbelege-produkt-test` scheitert lokal vorbestehend an
`fassungsnummer-widerspruch` (unabhaengig von dieser Aenderung, nicht im
Pflichtlauf). Drei Auth-Suiten scheiterten lokal nur an einem Alt-Ordner in
`.helmut-data` (`EISDIR`); ohne diesen Ordner PASS.

## 6 · Blocker und naechster Schritt

Die Migration ist gemergt, aber in Production **noch nicht angewendet**: der
MCP-SQL-Zugang dieser Sitzung laeuft als `supabase_read_only_user` (kein
`CREATE` in Datenbank/Schema, kein `service_role`), `psql`/Supabase-CLI und
DB-Zugangsdaten sind nicht vorhanden. `execute_sql` kann daher kein DDL
ausfuehren.

Naechster Schritt: Datei unveraendert ueber den dokumentierten Weg anwenden
(MCP `apply_migration` oder SQL-Editor) und danach rein lesend abnehmen:

- kein neuer Neustart, Uptime > 2 h,
- `helmut_job_metrics` ohne Temp-Zuwachs (`temp_blks_written` konstant),
- `helmut_store.seq_scan` deutlich niedriger, `idx_scan` steigt,
- PostgREST/RPC 2xx, Latenzen im kleinen Bereich.

Keine Kapazitaetserhoehung: Compute bleibt Small/2 GB; der Bedarf ist durch die
Temp- und Scan-Zahlen belegt und wird durch den Fix gesenkt, nicht durch mehr RAM
gedeckt.
