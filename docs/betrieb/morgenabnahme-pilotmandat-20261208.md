# Morgenabnahme 09.12.2026 — Pilotmandat (Simulation)

Stand: 08.12.2026. Isolierter Worktree `codex/morgenabnahme-20261208` auf
`origin/main` (`54f184b0`). Ziel: belastbare Produktabnahme des automatischen
Morgenbetriebs unter den Bedingungen des 09.12.2026 für das einzige aktive
Mandat `pilotmandat`.

## Grenzen dieser Abnahme

- **Rein lesend** auf Production: Supabase nur über die Nur-Lese-Verbindung
  (`supabase_read_only_user`). Kein Cron, kein Deployment, kein Schreibzugriff,
  kein bezahlter Modellaufruf.
- Keine Änderung der Systemzeit. Berliner Zeit 09.12. nur über **injizierte
  Uhr** im Produktionscode (`quellen-tagesbetrieb.js`, `quellen-faelligkeit.js`)
  und über bestehende Zeitfenster-Tests.
- Keine künstlichen Quelleninhalte, keine manipulierten Erfolgsquittungen, keine
  Überschreibung von Kundendaten. Es wurden **keine** neuen Daten erzeugt.
- `scripts/quellenabnahme-pilotmandat-replay.js` (PR #1539, 3 Quellen, synthetische
  Inhalte) ist **kein** Nachweis für 41 Pflichtquellen und wird hier nicht verwendet.

## Beweismittel

| Ebene | Quelle |
|---|---|
| Echter Bestand 08.12. | `helmut_store` Tagesplan `main-quellenplan-2026-12-08`, `helmut_jobs`, `source_crawl_telemetry`, `process_runs`, `pipeline_locks`, `llm_budget_counters`, `briefings.payload` |
| Softwareweg | 32 isolierte Suiten über `node scripts/lokal.js` (Tabelle unten) |
| Zeitplan 09.12. | Produktionscode mit injizierter Uhr, Cron aus `vercel.json` |
| Vorbelege | [Quellen-Originalinhalt 08.12.](quellen-originalinhalt-20261208.md) · [Briefing-Teilstand 08.12.](briefing-teilstand-20261208.md) |

## A. Durch Simulation bewiesen

### A1. Zeitplan und Fälligkeit am 09.12. (injizierte Uhr, Produktionscode)

| Größe | Wert (Europe/Berlin) |
|---|---|
| Pflichtstart Quellen | 04:30 |
| letzter regulärer Quellenslot | 06:30 |
| Redaktionsschluss | 06:45 |
| Lage-Frist / Paketstart | 06:45 / 07:10 |
| Briefing-Frist | 07:30 |
| `ausgabeFaellig("lage", 06:45)` / `("briefing", 07:10)` / `("briefing", 07:20)` | `true` / `true` / `true` |

Zusätzlich in UTC belegt: `fristen(P50/DIP35, 2026-12-09T00Z)` →
`frist 05:45Z` (= 06:45 Berlin), `lageFrist 06:10Z`, `morgenbriefingFrist 06:30Z`.
Priorität 30 (Medien) ergibt `frist 2026-12-10T00Z`, also **kein** Morgenfenster —
Medienjobs können den Pflichtpfad nicht blockieren. 04:20/06:44/06:46 Berlin
liegen außerhalb des 0–4-Minuten-Rasters (`quellenslot = null`).

Cron in `vercel.json` (UTC, 24h-Betrieb):
`morning-briefing` @ `10,20 5,6 * * *` → 07:10 und 07:20 Berlin;
`lage-briefing` @ `45,55 4,5 * * *` → 06:45 und 06:55 Berlin. Die beiden
geforderten Läufe (07:10 Briefing, 07:20 Kontrolllauf) sind damit terminlich
und im Code abgedeckt.

### A2. Isolierte Suiten (Softwareweg, ohne Production-Schreibzugriff)

| Bereich | Suite | Ergebnis |
|---|---|---|
| Quellenversorgung | `quellen-versorgungsstand-test.js` | 16/16 |
| Quellenversorgung | `morgen-paketnachweis-test.js` | 25/25 |
| Quellenversorgung | `morgenslot-idempotenz-test.js` | 12 PASS, 0 FAIL, 2 OFFEN |
| Quellenversorgung | `quellen-gesamtweg-test.js` | strukturell vollständig `true`, Produktionsnachweis `false` (erwartet) |
| Quellenversorgung | `quellen-stoerfall-morgen-test.js` | 12/12 |
| Quellenplanung | `ci-quellenmorgen-plan-test.js` | 17/17 |
| Quellenplanung | `abdeckungspruefung-test.js` | 33/33 |
| Quellenplanung | `cron-abdeckung-test.js` | 20/20 |
| Artikelkonflikt | `artikel-versionskonflikt-test.js` | 25/25 |
| Auslieferung | `tagespaket-auslieferung-test.js` | 31/31 |
| Briefing | `briefing-quellenpflicht-test.js` | 51/51 |
| Briefing | `briefing-fenster-checkpoint-test.js` | 14/14 |
| Briefing | `briefing-frische-e2e-test.js` | 70/70 |
| Briefing | `briefing-vollstaendigkeit-test.js` | 24/24 |
| Briefing | `briefing-aussagenbindung-test.js` | 15/15 |
| Briefing | `briefing-bereichspruefung-test.js` | 10/10 |
| Lage | `lage-versorgung-test.js` | 5/5 |
| Lage | `lage-frische-live-flow-test.js` | 39/39 |
| Lage | `lage-radar-zusatznutzen-test.js` | 11/11 |
| Lage | `lage-visible-vorgaenge-test.js` | 6/6 |
| Lage | `lage-teilstand-test.js` | 9/9 |
| Lage | `lage-ergaenzung-test.js` | 10/10 |
| Radar | `radar-test.js` | 42/42 |
| Radar | `radar-state-test.js` | 117/117 |
| Radar | `radar-party-normalization-test.js` | 38/38 |
| Radar | `radar-ohne-doppelung-test.js` | 16/16 |
| Kosten/Last | `kosten-limits-test.js` | 20/20 |
| Kosten/Last | `morgenkapazitaet-test.js` | 62 PASS, 0 FAIL, 4 OFFEN |
| Kosten/Last | `cron-ueberschneidung-test.js` | 17/17 |
| Reparatur | `morgen-reparatur-replay-test.js` | bestanden (7 Gruppen) |
| Vertriebsfähigkeit | `sales-blockers-test.js` | 30/30 |

Damit ist der **Codeweg** für Versorgung → Lage → Briefing → Kontrolllauf →
Radar, die Fristen, die Idempotenz, die Kosten- und Parallelitätswächter belegt.
Das ist **kein** Beweis, dass am 09.12. alle 41 Pflichtquellen real liefern.

### A3. Echter 08.12.-Bestand (belegt den aktuellen Endzustand, nicht den 09.12.)

- Tagesplan: 196 Aufträge, 194 `source_fetch`, davon **41 mit priority 35–50**;
  1 `person-archiv`; `zustand=fertig`.
- Von den 41 Pflichtquellen: **36 bis 00:30 UTC erledigt**, 5 zu spät
  (`bundestag` 08:45, vier `bt-fach-*` 14:15 wegen Quittungsvertagung).
- **Ursache der vier `bt-fach-*` repariert, nicht wiederholt:** offener
  Artikelabschluss vertagt nicht mehr hinter die Quellenfrist;
  `scalable-pipeline.js` L1305–1330, Commit `3ecb6948` (08.12. 12:41). Der
  08.12.-Lauf fand **vor** diesem Fix statt. Keine weitere Änderung nötig.
- Die vier Feeds wurden laut `source_crawl_telemetry` stündlich (00:02–06:30,
  `status=ok`) erfolgreich abgerufen — kein Abruffehler, reine Quittungsvertagung.
- Kundenansicht `bf-pilotmandat-mandatsbriefing-2026-12-08`: gespeichert,
  `pruefung.bestanden=false` mit `quellenversorgung-unvollstaendig` und
  `briefing-ohne-tagesanlass`; Lage 124 Wörter, 10 Vorgänge,
  `pendingNarrative=false` (08.12.-Fix wirkt). Das ist der **Teilstand** des
  08.12., kein 09.12.-Ergebnis.
- Betrieb: `pipeline_locks` **0 aktiv** (kein konkurrierender Schreiber),
  `helmut_jobs` **0 `laeuft`**, `llm_budget_counters` 118 von 300 Aufrufen
  (08.12.), DB 820 MB, `briefings` 33 MB.

### A4. Radar

Radar wird **live** berechnet und liegt nicht im `briefings.payload`
(`radarState.js`: `anzeige.status` ∈ `fresh`/`stale`/`empty`). Die frühere Sorge
„fremder Feed im Radar" ist damit kein gespeicherter Fehler. `radar-test`,
`radar-state`, Parteinormalisierung und Doppelungsfilter sind mit 213 Prüfungen
grün.

## B. Erst durch den realen 09.12.-Lauf bestätigbar

1. **41/41 Pflichtquellen bis 06:45 Berlin.** Simuliert ist nur der Frist- und
   Zählpfad, nicht der reale Abruf am 09.12.
2. **`pruefung.bestanden=true`** und ein echter `tagesAnlass` im gespeicherten
   Paket.
3. **Briefing 07:10 und Kontrolllauf 07:20** mit `success` statt `partial`
   (`morgenversorgung-unvollstaendig` weg).
4. **Radar `fresh`** aus dem realen Tageslauf.
5. **Echte Modellkosten in USD** für den Lauf.
6. **`bundestag`-Laufzeit** im Pflichtfenster (08.12. erst 08:45; Ursache nicht
   abschließend belegt).

## C. FAIL (nicht auftragsbezogen, unverändert auf `main`)

`scripts/pilot-e2e-vertrag-test.js`: 90 bestanden, **7 fehlgeschlagen**
(E4, E4b, E5, E21, H2, H12, I6 — Relevanz-Rangfolge/Score). Gepinnte,
dokumentierte Beobachtung **B25-1** (`docs/roadmap/punkt-25-e2e-nachweis.md`),
nicht Teil der Pflicht-CI (`run-offline-tests.js` listet die Datei nicht).
Nicht umgebaut, um die Abnahme nicht mit einer Altbaustelle zu vermischen.

## D. UNKNOWN

| Punkt | Grund |
|---|---|
| USD-Kosten des 08.12.-Laufs | `llm_usage` hat **0 Zeilen**; nur Aufrufzähler (118/300) belegt |
| DB-/PostgREST-Prüfstand `scripts/quellen-pruefstand.js` | lokal kein PostgreSQL/PostgREST (`psql`, `postgrest`, `pg_ctl` fehlen), `HELMUT_TEST_PG_*` ungesetzt — Umgebungsgrenze, kein Produktfehler |
| Ursache `bundestag` 08:45 | Quittung vorhanden, Auslöser (Quote/Lease) nicht abschließend belegt |
| Echter Cron-/Deploy-Pfad | `SUPABASE_*`/`CRON_SECRET` lokal leer, Vercel-Statusendpunkt 403 — kein Lauf möglich |

## Risiko für den 09.12.: blockierende Verstehensjobs

Aktuell **33** `document_understanding`-Jobs `wartend` mit
`abschlussKlasse=fehler` (30 Altfälle 01.–05.12., 3 vom 08.12.). Gründe:
13× `artikelkontext-offen: gewinnung-ungueltig`, 13× `verstehen-uebersprungen:
artikel-verarbeitung-offen: bestandslesefehler`, 7×
`dip-volltext-auszug-zu-kurz`, 3× `artikeldatum-abweichend`, 1×
`zwischenkontext-ungueltig`. Nur **5** davon sind aktuell fällig; 28 liegen
hinter ihrer Frist. **678** `titel-only`-Jobs sind `wartend`, blockieren aber
nicht (`abschlussKlasse="titel"`).

Kein Codefix: die Ursachen sind inhalts- und layoutbedingt. Ein Eingriff ohne
Originalinhalt würde Faktenrisiko erzeugen. Entscheidung: als Betriebsrisiko
dokumentiert, im realen 09.12.-Lauf beobachten.

## Urteil

- **Softwareweg:** belastbar grün (32 Suiten, Fristen, Idempotenz, Kosten- und
  Parallelitätswächter).
- **Reale 41-Pflichtquellen-Versorgung:** nur als 36/41-Teilstand vom 08.12.
  belegt; die Vollversorgung ist **offen**.
- **Produktabnahme:** 🟡 teilweise. Verkaufsfreigabe bleibt an die Bedingung
  gebunden, dass der reale 09.12.-Lauf 41/41 und `bestanden=true` zeigt.
- **Verkaufsrelevante Softwarefehler in diesem Auftrag:** keine neuen
  nachgewiesen; der bekannte Quittungsvertagungsfehler ist bereits behoben.
