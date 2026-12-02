# Quellen- und Verarbeitungsdiagnose (02.12.2026, rein lesend)

**Zweck.** Festhalten des belegten Iststands, bevor die Fehler einzeln behoben werden.
Alle Zahlen stammen aus rein lesenden Abfragen gegen Production (`knowledge_objects`,
`decisions`, `helmut_jobs`, `raw_documents`, `retrieval_paths`, `llm_budget_counters`,
`helmut_verstehen_reservierungen`). Keine Titel, Texte, Personen oder Mandatsinhalte.
Stand der Abfragen: 02.12.2026, 05:15 Berliner Zeit (04:15 UTC), **vor** dem Morgenlauf.

**Arbeitsweise (Betreiberentscheidung 02.12.2026).** Nicht zwanzig Einzelfehler
nacheinander, sondern eine vollständige Diagnose und dann jeder Fehler einzeln mit
eigenem Beleg. Diese Datei ist die Arbeitsvorlage dafür.

## Befunde

| Nr. | Befund | Beleg (Zahl) | Art |
|---|---|---|---|
| F1 | Partei-Direktfeeds (`partei-cdu/spd/fdp-direkt-rss`) sind in `retrieval_paths` aktiv (healthy/always_on), erzeugen aber **keine** `source_fetch`-Aufträge und liefern 0 Dokumente. Auch `linksfraktion` hat seit 30.11. 17:15 keine neuen Dokumente. | 0 Dokumente / 0 Aufträge | **echter Fehler** |
| F2 | Quellengesundheit ist nicht messbar: `retrieval_paths.last_success_at` ist bei **allen 262** nicht archivierten Wegen leer. | 262 von 262 null | **echter Fehler** |
| F3 | Die Statusanzeige zählt gewollte Abschlüsse (`nicht-mehr-relevant`, `nicht-aufgenommen: warteschlangen-obergrenze`) als „fehlgeschlagen". | 4.622 `document_understanding`-Fehlschläge gesamt, davon 706 + 661 + 337 + 112 gewollt | **Anzeige-/Zählfehler** |
| F4 | 39 Analysen tragen „verstehen-uebersprungen-dauerhaft: budget-nicht-verfuegbar seit 48/49 h", obwohl Budget frei ist (heute 61/300 Aufrufe). | 21 + 18 + … = 39 | **echter Fehler, Herkunft offen** |
| F5 | Durchsatz gegen Zufluss: 493 Analysen warten (381 fällig, alle `attempts = 0`), bei ~700 Rohdokumenten/Tag und ~68 KI-Analysen/Tag. | 493 wartend / 68 Reservierungen 24 h | **Grenze, zu klären** |
| F6 | 2 Verstehen-Reservierungen in 24 h mit Grund `validierung-fehlgeschlagen`. | 2 | **offen** |
| F7 | 1 Vercel-Laufzeitfehler in 24 h. | 1 | **nicht geprüft** |
| F8 | Ausgabequalität: von 46 Entscheidungen 44 „Ignorieren", 2 „Beobachten", 0 „Reagieren"; 83 % ohne `matched_features`; nur 10 der 148 Vorgänge mit quellenbelegtem Ausschuss, 33 mit Partei. | siehe [Qualitätsplan](qualitaetsplan-20261201.md) | **Produktengpass** |

## Was ausdrücklich KEIN Fehler ist

- **RKI-Ausfall:** ein fehlgeschlagener Quellenabruf, die folgenden Läufe waren
  erfolgreich. Externer Fehler, korrekt abgefangen.
- **Geldbudget:** nicht der Engpass. 02.12.: 61 von 300 Aufrufen; 01.12.: 193 von 300.
- **Verarbeitungsdienst läuft:** in den letzten 12 Stunden 350 Analysen erledigt,
  letzte Aktivität 05:00 Berlin.
- **Abgelaufene Auftragssperren:** 0.

## Belegt, aber noch nicht erklärt

- Der Abrufplan enthält heute 24 Ausschuss-Feeds (`bt-fach-*`), aber keinen einzigen
  Partei-Direktfeed. Die Aufträge tragen `angefordertVon` (mandatsgetrieben), also
  greift eine profil-/parteibezogene Auswahl vor der Daueraktivierung.
- `linksfraktion` war bis 30.11. 16:15 UTC aktiv (186 Dokumente) und ist seither
  ohne Neuzugang. Das spricht für eine Änderung am 30.11., nicht für ein Feed-Problem.

## Abfragen (wiederholbar, rein lesend)

```sql
-- Auftragsbestand je Typ/Status
select job_type, status, count(*) as n from public.helmut_jobs
group by job_type, status order by n desc;

-- Wartende Analysen: Alter und Versuche
select attempts, max_attempts, count(*) as n,
       count(*) filter (where due_at <= now()) as faellig,
       min(first_due_at) as erste_faelligkeit
from public.helmut_jobs
where job_type = 'document_understanding' and status = 'wartend'
group by attempts, max_attempts order by n desc;

-- Fehlergründe (gewollt vs. echt)
select left(coalesce(last_error,'(leer)'), 90) as fehler, count(*) as n
from public.helmut_jobs
where job_type = 'document_understanding' and status = 'fehlgeschlagen'
  and updated_at >= now() - interval '7 days'
group by 1 order by n desc limit 12;

-- Quellengesundheit
select count(*) filter (where last_success_at is not null) as mit_erfolg,
       count(*) as gesamt
from public.retrieval_paths where status <> 'archived';

-- Dokumenteingang je Quelle (heute)
select source_id, count(*) as dokumente, max(created_at) as letzter
from public.raw_documents
where created_at >= date_trunc('day', now() at time zone 'UTC')
group by source_id order by dokumente desc;

-- Tagesbudget
select day, scope, used from public.llm_budget_counters order by day desc limit 5;
```

## Grenzen dieser Diagnose

- Kein Zugriff auf die Production-Umgebungsvariablen (`HELMUT_SOURCE_MODE`); welcher
  Pfad (relationaler Plan oder Legacy-Fallback) läuft, ist damit **nicht** direkt belegt.
- Keine Browserprüfung der angemeldeten Ansichten (Lage, Radar, Briefing).
- Keine Vercel-Laufzeitfehler-Details.
- Der Morgenlauf vom 02.12. (05:15 UTC) war zum Messzeitpunkt noch nicht gelaufen;
  die Wirkung der Fixes vom 01.12. ist hier daher noch nicht enthalten.
