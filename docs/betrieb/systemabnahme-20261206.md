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

## 6 · Fortsetzung 06./07.12. (ab 23:20 Berlin): zwei Softwarefehler belegt und behoben

Rein lesende Fortsetzung nach §1–5. Die Bewertung aus §4 (**UNKNOWN**) bleibt
als historischer Stand bestehen; dieser Abschnitt traegt einen eigenen,
spaeteren Belegstand. Keine Migration, kein Secret, keine Budget-, Compute-
oder Konfigurationsaenderung, kein Schreibzugriff auf Produktionsdaten.

### 6.1 Belegte Softwarefehler (behoben, isoliert geprueft)

| # | Fehler | Ursache | Fix | Beleg |
| --- | --- | --- | --- | --- |
| S1 | `/api/release/public` meldete dauerhaft `ready:false` | Der Endpunkt las `crawlRuns[0]` aus dem main-Blob. Dieser Ring friert seit dem Warteschlangenmotor ein (letzter Eintrag 11.11.), obwohl der Motor nachweislich arbeitet. | `storage.getLatestCrawlActivityAt`: liest `process_runs?process=eq.warteschlange-crawl&order=created_at.desc&limit=1`, faellt nur bei Fehlen/Fehler auf den Blob-Pfad zurueck. | `scripts/release-bereitschaft-test.js` **8/8** |
| S2 | Quellenarbeit stand ab 20:00 UTC fuer den gesamten Resttag | Der DB-Ausfall liess die `process_runs`-Zeile `warteschlange-crawl` (`cron-crawl-20261206200003-65atg`) als `running` ohne `finished_at` zurueck. `quellen-automatik.pruefe` stufte das als `automatik-unbekannt` ein und brach **vor** jeder Arbeit ab — dauerhaft, weil die Zeile nie geschlossen wird. | Eine `running`-Zeile ohne Abschluss, die laenger als **10 Minuten** laeuft (Grenze und Begruendung wie die bestehende Waisen-Erkennung in `b055-einzelabschluss.js` und `briefing-pruefaufnahme-500.js`), gilt als belegbar abgebrochen; die unveraenderte Plan-/Queue-Pruefung entscheidet danach fail-closed weiter. Frische `running`-Zeilen, fehlende Tagesplaene und jede widerspruechliche Quittung bleiben `automatik-unbekannt`. | `scripts/quellen-automatik-test.js` **21/21** (3 neue Gruppen), `quellen-automatik-route-test` **7/7**, `-tagesfortsetzung-test` **9/9** |

Beide Korrekturen sind klein und additiv: keine Migration, kein neuer Cron, kein
neuer Anbieter, keine Aenderung an Abschlussklassifikation, Budget, Limits oder
Schutzwachen.

### 6.2 Produktionsdaten im Replay (virtuelle Uhr, isoliert)

Der bestehende Replay laeuft unveraendert weiter (5 synthetische Fassungen,
3 ausgewaehlte Pflichtquellen, 0 Modell-/Netzaufrufe). Ergaenzt wurde eine
**siebte Gruppe** mit dem echten, rein lesend aggregierten Quellenstand des Tages
(`scripts/fixtures/produktionsstand-20261206.js`): 75 verbrauchte Fenster,
75 Slotmarker, 75 Tageslaeufe (64 `success`, 10 `partial`, 1 `running`) und der
Tagesplan `fertig 196/196`. Nur Zaehler, Status und zwei echte Zeitstempel-Kanten —
keine Inhalte, URLs, Personen- oder Mandantendaten.

Ergebnis `scripts/morgen-reparatur-replay-test.js`: **7/7** (auch
`--zeitformat=offset`). Mit den echten Quittungen liefert S2 jetzt
`automatik-erledigt` ohne Restarbeit bzw. `automatik-restarbeit` bei faelliger
Arbeit; derselbe Lauf mit frischem Start bleibt `automatik-unbekannt`. Die
verbrauchte Reservierung bleibt bestehen und wird nicht erstattet.

### 6.3 Datenbank und reale Schnittstellen

| Pruefung | Beleg | Ergebnis |
| --- | --- | --- |
| Postgres-Neustart | `pg_postmaster_start_time` 21:05:04 UTC | kein weiterer Neustart waehrend der Fortsetzung |
| Fehlerlage ab 21:15 UTC | `postgres_logs`, aggregiert | **keine** App-Fehler; alle `ERROR` stammen aus `mgmt-api` (Plattform: 42703/42P01/42501/42803/42804/42601/42883) |
| Die 4× `42703` um 20:05–20:35 | `parsed.application_name` | ausschliesslich `mgmt-api`, Nachricht/Detail leer — **kein** HELMUT-Softwarefehler |
| Schutzwachen | `/api/cron/lage-briefing` 403, `/api/cron/morning-briefing` 403, `/api/briefing/latest` 401, `/api/lage/check` 401, `/api/debug/public/status` 404 | korrekt fail-closed |
| `/api/release/public` | vor dem Fix `{"ok":true,"ready":false,"storage":true}` | bestaetigt S1; Live-Wirkung erst nach Merge + Deployment |

### 6.4 Kundenkette

| Stueck | Beleg | Ergebnis |
| --- | --- | --- |
| Lage | `lage-test` 141 Assertions; `briefing-lagebindung-test` 8/8 | gruen |
| Radar | `radar-test` 42/42 | gruen |
| Morgenbriefing | `tagespaket-auslieferung-test` 27/27, Replay 7/7 | gruen in Isolation |
| Quellen-Gesamtweg | `quellen-gesamtweg-test` 30/30 | gruen in Isolation |
| **Heutige reale Ausgabe** | `process_runs` 06.12.: `briefing-morning` 5× `failed` (`fortsetzung-nicht-bestaetigt`, 21:04–21:05 UTC), 3× `partial` und 3× `running` (`morgenversorgung-unvollstaendig`) | **nicht vollstaendig** — Folge des DB-Ausfalls |

Die drei haengenden `briefing-morning`-Zeilen sind veraltete `running`-Reste
(letzter Start 20:32:59 UTC). Der Fairness-Code stuft einen `laufend`-Eintrag
nach `staleMs` (30 min) als veraltet und nicht blockierend ein; sie sperren den
naechsten Morgenlauf also nicht. Der heutige Morgenbriefing bleibt dennoch
unvollstaendig — das ist eine Betriebsluecke, kein offener Softwarefehler.

### 6.5 Ergebnis der Fortsetzung

**UNKNOWN (Software gruen, Live-Wirkung offen).** Beide nachgewiesenen
Softwarefehler sind behoben und isoliert belegt; die gesamte Kette
Quellenabruf → Artikelanalyse → Datenbank → Lage/Radar/Morgenbriefing ist im
Replay mit Produktionsstand und virtueller Uhr gruen, und die realen
Schnittstellen verhalten sich korrekt fail-closed. Nicht belegt sind zum
Redaktionsschluss dieses Abschnitts: (a) Uptime ≥ 2 h (erreicht ab
23:05 UTC), (b) die Live-Wirkung von S1/S2 nach dem automatischen
Worker-Update (Timer, Minute 10–12 je Viertelstunde, nur bei gruener CI auf
`main`), (c) ein vollstaendiges Morgenpaket aus echten Quellen.

Ein PASS wird erst nach diesen drei Nachweisen vergeben; ein FAIL liegt nicht
vor, weil kein belegter Defekt offen ist.

### 6.6 Naechster Schritt

Nach Merge und gruener CI rein lesend pruefen: `ready` in
`/api/release/public`, neue `warteschlange-crawl`-Quittung mit
`finished_at` (S2-Wirkung), Uptime ≥ 2 h. Keine Handschreibung an der
Waisen-Zeile, kein Budget, kein Compute.

## 7 · Live-Abschluss 07.12. (00:45-01:20 Berlin / 23:45-00:20 UTC)

Rein lesende Fortsetzung auf `main` = `d5599992`. Keine Migration, kein Secret,
keine Budget-, Compute- oder Konfigurationsaenderung, kein Schreibzugriff auf
Produktionsdaten. §4 und §6.5 bleiben als historische Staende stehen.

### 7.1 Live-Wirkung der beiden Fixes

| Pruefung | Beleg | Ergebnis |
| --- | --- | --- |
| Worker-Update | `helmut-worker-deploy.service` 22:55:00 UTC; Prozess 421980 ab 22:55:09; `HELMUT_COMMIT_SHA` = `d5599992...` | automatisch, ohne Eingriff |
| S2 live | `warteschlange-crawl` 23:00:01 → `success`, `finished_at` 23:01:42, `hetzner-de`; 23:15:00 → `success` 23:15:18 | alte Waise sperrt nicht mehr |
| S1 live | `/api/release/public` = `{"ok":true,"ready":true,"storage":true}` (23:06 UTC) | `ready:true` |
| Uptime | `pg_postmaster_start_time` 21:05:04 UTC; 23:06 UTC = **121 min** | ≥ 2 h ohne Neustart |
| Fehlerlage | `postgres_logs` 22:50-23:18 UTC: 0 `ERROR`/`FATAL`/`PANIC` | sauber |

### 7.2 Reale Kette mit frischen Produktionsdaten

| Stueck | Beleg 23:00/23:15 UTC | Ergebnis |
| --- | --- | --- |
| Quellenabruf | `source_crawl_telemetry`: 7 `ok`, 105 gefunden, 4 neu, 0 Duplikate, 22 `provider-deferred` (Anbieterlimit) | Abruf laeuft |
| Ablage | `raw_documents` Stunde 23: +4 (Stunden 20-22: 0 wegen Ausfall) | neue Rohdokumente |
| Artikelanalyse | `document_understanding` 1-2 neue Auftraege `wartend`; Analyse laeuft planmaessig im Tagesbetrieb (heute 33 erledigt, 24 Wissensobjekte bis 18:46 UTC) | eingereiht, kein Fehler |
| Lage | `briefings.slot='lage'` 18:54 UTC, 2 Absaetze/41 Woerter, `qualitaet` v2, `versorgung` offen | vorhanden, als Teilstand markiert |
| Radar | `radar-test` 42/42; `/api/radar` 401 fail-closed | Software belegt |
| Schutzwachen | `/api/cron/crawl` 403, `/api/briefing/latest` 401, `/api/lage/check` 401, `/api/radar` 401, `/api/debug/` 404 | korrekt fail-closed |
| Replay (virtuelle Uhr) | `morgen-reparatur-replay-test.js` **7/7** auf `d5599992`, 0 Modell-/Netzaufrufe | gruen |

Die wartenden Analyseauftraege sind ehrlich vertagt (`titel-only: artikeltext-fehlt`,
`artikelkontext-offen`), nicht blockiert; der Worker bewertet sie in jedem Fenster
neu (letzte Aktualisierung 23:15).

### 7.3 Einziger offener Produktbeleg

Heute existiert **kein vollstaendiges Morgenpaket aus echten Quellen**: der
06:45-Lauf brach vor der Reparatur ab (`morgenlage-fehler`: `build-error`,
`morgenpaket-nicht-bestaetigt`), und ein Nachholen am Abend waere ein
zusaetzlicher bezahlter Produktionslauf, der nicht freigegeben ist. Der
naechste regulaere Nachweis ist der Morgenlauf **07.12. 06:45 Berlin** auf
`d5599992`.

### 7.4 Ergebnis

**UNKNOWN (Software und Live-Kette gruen, ein Produktbeleg offen).** Beide
Softwarefehler sind behoben, automatisch ausgeliefert und live wirksam;
Datenbank, Schnittstellen, Quellenabruf, Ablage und Replay mit Produktionsstand
sind belegt. Es fehlt ausschliesslich das echte vollstaendige Morgenpaket.
Kein belegter Defekt offen, daher kein FAIL.

### 7.5 Naechster Schritt

Morgenlauf 07.12. 06:45 Berlin rein lesend pruefen: `warteschlange-crawl`-
Quittung, `briefings`-Paketstatus und `morgenlage-fehler` leer. Danach PASS
setzen. Kein Budget, kein Compute, kein Eingriff.

Sicherheitshinweis (nicht Teil der Abnahme): Der Hostschluessel von
`2.28.77.245` (alter Testserver) hat sich geaendert; die Pruefung brach ab und
wurde **nicht** umgangen. Der Produktionsworker laeuft auf `188.245.70.6`
(`helmut-worker`) und war davon nicht betroffen.
