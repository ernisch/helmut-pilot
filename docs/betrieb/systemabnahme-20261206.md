# Systemabnahme 06.12.2026 (Datenbank, Quellen, Kundenausgabe)

Rein lesende Abnahme nach Anwendung der Migration
`20261206213500_metrics_ein_pass` (Production-Version `20261206215450`,
angewendet **22:54:50 Berlin**). Pruefzeitraum **22:56-23:00 Berlin**
(21:56-22:00 UTC). Keine Schreibvorgaenge, keine Budget-, Compute- oder
Konfigurationsaenderung.

## 1 · Datenbankstabilität

| Pruefung | Beleg | Ergebnis |
| --- | --- | --- |
| Neustart / Uptime | `pg_postmaster_start_time` 22:05:04 Berlin, Uptime 0,93 h | kein weiterer Neustart; **< 2 h** |
| Index | `helmut_store_id_prefix_idx`, `indisvalid`+`indisready` = true | aktiv |
| Funktion | `helmut_job_metrics`: 3 Bezuege auf `helmut_jobs`, kein `basis as`, `jsonb_object_agg` vorhanden | neue Fassung aktiv |
| Rechte | `proacl`: nur `postgres` und `service_role`; `anon`/`authenticated` = false | korrekt |
| Abfrageplan | echtes Lesemuster (`id like 'main-bt-terminstand-%'`, Sortierung, Limit 2) waehlt `helmut_store_id_prefix_idx` (Index Cond `~>=~`/`~<~`) | Index greift |
| Verbindungen | 6-12 von 90, 0 aktive Fremdabfragen | unauffaellig |
| Fehlerlage | seit 21:15 UTC nur HTTP 200; letzter 5xx 21:05:16 UTC | kein neuer Ausfall |
| Postgres-Fehler | nur `57P03` (23x, waehrend Ausfall/Neustart) und Diagnoseabfragen; keine App-Fehler | kein Softwarefehler |
| Deadlocks / Checksummen | 0 / 0 | sauber |
| Health-Advisors | keine kritischen Befunde | sauber |

**Noch nicht belegt (kein Live-Verkehr seit der Migration):**

- `helmut_job_metrics`: Die RPC wurde zwischen zwei Proben (21:56 und
  22:00 UTC) von 5 auf 6 Aufrufe erhoeht; `temp_blks_written` blieb dabei
  konstant bei **138 MB** (Akkumulation der Vorfassung), der neue Aufruf
  erzeugte also **0 Temp** (Mittel 577 ms). Der Gesamt-Temp-Wert blieb
  197 MB. Das ist der erste Live-Beleg der neuen Fassung.
- `helmut_store_id_prefix_idx`: `idx_scan = 0`. Die Quellenarbeit pausiert
  (siehe §2), es gab seit 21:54 UTC keine Store-Lesungen.
- Die 2-h-Uptime-Grenze wird erst **00:05 Berlin** erreicht.

Hinweis: Die `helmut_store.seq_scan`-Zahl stieg von 66 auf 68. Das sind die
zwei rein lesenden Diagnoseabfragen dieser Abnahme, nicht Anwendungsleser.

## 2 · Quellenversorgung

| Pruefung | Wert | Bewertung |
| --- | --- | --- |
| Letzte Abruftelemetrie | 19:45 UTC (20:45 Berlin), 24 ok / 3 nicht ok in 4 h | seit dem Ausfall keine Abrufe |
| Warteschlange | 958 wartend, 1 `laeuft` (Lease 20:05 UTC abgelaufen), 1 haengender `source_fetch` | erwartet, dokumentiert |
| Fehlschluesse 6 h | 81, davon 78 gewollt (`nicht-mehr-relevant`), 3 `quellenstand-metadatenabweichung` (F10, vor der Pause) | kein neuer Fehler |
| HTTP | ab 21:15 UTC ausschliesslich 200 | erholt |

Die Pause ist das getestete Fail-closed-Verhalten: die Endquittung des
20:00-UTC-Laufs ging im 5xx-Fenster verloren. Der dokumentierte Rueckweg ist
der UTC-Tageswechsel um **01:00 Berlin** (kein Reset, kein Umgehen der
Pruefung). Ein Bedienfenster ist heute nicht freigegeben.

## 3 · Kundenausgabe

| Pruefung | Wert |
| --- | --- |
| Briefing 06.12. | nur `morgenlage-fehler` mit `build-error` (19:59 UTC); kein vollstaendiges Tagespaket |
| Lage | `lage` 18:54 UTC, `lage-verarbeitung` 18:54 UTC |
| Wissensobjekte | 19.732 gesamt; 77 `complete` in 48 h, 1 `failed`; neuestes 18:46 UTC |
| Store-Bestand | `main-rohstand` 17.498 (zuletzt 19:45 UTC), `main-quellenfaelligkeit` 3.192 |

Der direkte Routenaufruf (`/api/cron/briefing-nachweis`) ist aus dieser
Sitzung nicht moeglich: das benoetigte `CRON_SECRET` liegt hier nicht vor
(HTTP 403 `Forbidden: ungueltiges oder fehlendes Cron-Secret`). Das ist
**kein** Systemfehler. Die Ausgabe selbst wurde 21:08 UTC belegt gelesen
(HTTP 200, 2 Absaetze, 41 Woerter).

## 4 · Ergebnis

**UNKNOWN (teilweise gruen).** Kein neuer Softwarefehler nachgewiesen; die
angewendete Migration ist objektseitig korrekt, die Datenbank stabil und der
erste Live-Aufruf der Metriken temp-frei. Nicht abschliessbar sind die
2-h-Stabilitaet, der Index unter echter Store-Last, die Quellenversorgung und
die vollstaendige Kundenausgabe, weil der Betrieb bis 01:00 Berlin planmaessig
pausiert.

## 5 · Naechster Schritt (reine Lesepruefung ab 01:10 Berlin)

1. Uptime > 2 h, kein Neustart.
2. Erste Store-Lesungen: `helmut_store_id_prefix_idx.idx_scan > 0`,
   `seq_scan` praktisch unveraendert.
3. `helmut_job_metrics` weiter beobachten: `temp_blks_written` im
   `pg_stat_statements`-Eintrag bleibt konstant, RPC 2xx.
4. Erstes Quellenfenster nach Tageswechsel: neue Telemetrie, kein neuer
   `quellenstand-nicht-bestaetigt`-Fall.
5. Morgenlauf 07:10/07:20 Berlin auf dem aktuellen `main`; Quittung und
   `versorgt` pruefen.

Keine Kapazitaets- oder Budgeterhoehung; Compute bleibt Small/2 GB.
