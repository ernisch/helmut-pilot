# Quellen- und Verarbeitungsdiagnose (02.12.2026, rein lesend)

**Zweck.** Festhalten des belegten Iststands, bevor die Fehler einzeln behoben werden.
Alle Zahlen stammen aus rein lesenden Abfragen gegen Production (`knowledge_objects`,
`decisions`, `helmut_jobs`, `raw_documents`, `retrieval_paths`, `llm_budget_counters`,
`helmut_verstehen_reservierungen`, `helmut_store`, `briefings`). Keine Titel, Texte,
Personen oder Mandatsinhalte.

**Messungen.** A: 02.12.2026 05:15 Berlin (vor dem Morgenlauf). B: 02.12.2026 11:00
Berlin (nach dem Morgenlauf, Tag noch nicht beendet). C: 02.12.2026 12:15 Berlin
(Nachprüfung der Partei-Aufträge).

**Arbeitsweise (Betreiberentscheidung 02.12.2026).** Nicht zwanzig Einzelfehler
nacheinander, sondern vollständige Diagnose und dann jeder Fehler einzeln mit eigenem
Beleg. Diese Datei ist die Arbeitsvorlage.

**Arbeitsstand 02.12.2026.** F1 ist **kein Fehler** (Aufträge existieren, nur später
fällig). F9, F12, F13 und F15 sind **behoben**, F4 ebenfalls. F3 wartet auf das Worker-Update.
F10, F6 und F7 sind offen; F11 ist widerlegt, F14 war wirkungslos.

## Heutiger Lauf (02.12., Stand 11:00 Berlin)

Positiv: Der Verarbeitungsdienst läuft, Briefing und Morgenlage wurden erzeugt
(07:20 Berlin), der Linke-Feed liefert wieder (4 Dokumente, letzter Eingang 07:30).
Es gab die **erste** Entscheidung „Sofort reagieren" (Score 70, zwei belegte Merkmale).

Aber: 230 Analysen scheiterten, davon **196 aus echten Gründen** (nicht gefiltert).

| Grund | Anzahl | Bewertung |
|---|---|---|
| `artikel-eingangsfehler: quellenstand-nicht-bestaetigt` | 171 | **echter Fehler (F9)** |
| `artikel-abseits: kein-bestaetigtes-artikelziel` | 21 | Prüfentscheidung (F10) |
| `artikel-pruefung-fehlgeschlagen: skipped-failed` | 16 | **echter Fehler (F10)** |
| `quellenstand-metadatenabweichung` | 9 | **echter Fehler (F10)** |
| `nicht-mehr-relevant` | 13 | gewollt |
| RKI-RSS (URL als Fehlertext) | 1 | extern, abgefangen |

## Lauf 02.12. (13:15 Berlin) — belastbare Verteilung aus der Warteschlange

Erste echte Zahl nach der F3-Migration. Zeitraum: seit 00:00 UTC, aus `helmut_jobs`
(ohne Rollenrechte auf die Kennzahlenfunktion; Klassifikation nach derselben Regel).

| Klasse | Anzahl | Bedeutung |
|---|---|---|
| `artikel-eingangsfehler: quellenstand-nicht-bestaetigt` | 172 | **echter Fehler — Rückstand aus der Stunde vor dem F9-Deploy (02:00 Berlin)** |
| `artikel-abseits: kein-bestaetigtes-artikelziel` | 45 | belegt abgeschlossen, Qualitätssignal (F10) |
| `artikel-pruefung-fehlgeschlagen: skipped-failed` | 16 | **echter Fehler (F10)** |
| `quellenstand-metadatenabweichung` | 11 | **echter Fehler (F10)** |
| RKI-RSS + Quellenbindung | 2 | extern, abgefangen |

Gesamtbestand (alle Tage): 5 185 `fehlgeschlagen` = 143 gewollt + 1 017 abseits
+ 2 321 echt. Die 869 `betriebskosten-profilbindung-abweichend` und 469
`quellenbedarf-entfallen` stammen **allein aus dem 29.11.** (Tagesplan-Umstellung) und
seitdem nicht wieder aufgetreten.

**Wichtig zur Stundenverteilung:** In den Stunden 08–13 Berlin kam **kein**
`quellenstand-nicht-bestaetigt` mehr. Der F9-Fix wirkt.

## Befunde

| Nr. | Befund | Beleg | Art |
|---|---|---|---|
| F1 | **Kein Fehler — korrigiert am 02.12., 12:15.** Die drei Partei-Direktfeeds erzeugen sehr wohl Aufträge (`source_fetch`, erstellt 02.12. 01:00 Berlin). Sie sind nur gestaffelt fällig: CDU 12:01, SPD 15:58, FDP 21:15 Berlin. Die frühere Aussage „0 Aufträge" beruhte auf einem falschen Suchfeld (`payload.sourceId` statt `payload.quelle.id`). `linksfraktion` läuft (83 erledigte Aufträge, Neuzugang 07:30). | 3 wartende Aufträge, `attempts=0` | **widerlegt** |
| F2 | Quellengesundheit: `retrieval_paths.last_success_at` ist bei allen 262 Wegen leer — **bewusst** (Architekturentscheidung in `source-failure.js`: `source_crawl_telemetry` ist die führende Wahrheit, kein Rückschreiben je Crawl). Der echte Mangel: `quality-watchdog.js` setzt `pathTelemetry: false` fest und nutzt die vorhandene Telemetrie nicht (84.482 Zeilen, aktuell). | 84.482 Telemetriezeilen ungenutzt | **echter Anzeigefehler** |
| F3 | **Code und Migration vorbereitet am 02.12.; Wirkung erst nach Migrationseinsatz belegbar.** Ursache: `helmut_job_metrics` (die zentrale Kennzahlenfunktion für Betriebsstatus, Motor-Gesundheit, WhatsApp-Bot und Admin) zählte JEDE `fehlgeschlagen`-Zeile als Betriebsfehler — auch bewusst geschlossene (`nicht-mehr-relevant`, `nicht-aufgenommen: warteschlangen-obergrenze`) und belegt abgeschlossene Aufträge (`artikel-abseits`). Neu: `public.helmut_abschluss_klasse(text)` mit den Klassen `gewollt`/`abseits`/`fehler`; `endgueltig_fehler` zählt nur echte Fehler, die neuen Spalten `gewollt_geschlossen` und `abseits_geschlossen` weisen die übrigen getrennt aus. `fehlgeschlagen_gesamt` bleibt die rohe Bestandsgröße. Dieselben Regeln in `lib/helmut/quellen-abschluss.js`; Musterabgleich und DB-Nachweis sichern beide Fassungen gegeneinander ab. | 268 gemeldet, davon nur ein Teil echt | **vorbereitet** |
| F4 | **Behoben — belegt am 02.12.** 0 neue `budget-nicht-verfuegbar` seit dem 30.11.; der letzte Fall ist `2026-11-30 14:00 UTC`. Die 165 Altlasten sind terminal und stammen vollständig aus der Zeit des 1-USD-Deckels. Die Umstellung auf 2 USD/UTC-Tag hat die Ursache beseitigt. | 0 heute / 165 Altlast | **behoben** |
| F5 | Durchsatz gegen Zufluss: 471 Analysen wartend, 470 davon nie versucht; heute 203 erledigt und 230 gescheitert bei ~190 neuen Rohdokumenten. | 471 / 203 / 230 | **Grenze, zu klären** |
| F6 | Verstehen-Reservierungen mit `validierung-fehlgeschlagen`: 02.12. vier (01.12.: zwei). | 4 | **offen** |
| F7 | 1 Vercel-Laufzeitfehler in 24 h (Fremdmeldung). Nicht belegt, weil ohne Vercel-Zugriff nicht prüfbar. | 1 | **ungeprüft** |
| F8 | Ausgabequalität: 21 Entscheidungen, davon 16 ohne belegtes Merkmal (76 %), 1 „Sofort reagieren". Feldabdeckung siehe Nachher-Messung. | siehe unten | **Produktengpass** |
| F9 | **Behoben am 02.12.** Ursache: `standHash` nahm `source_name` und die vollen `raw`-Metadaten auf. `retrievalPathId` wechselte bei 74 % der Mehrfachversionen, `sourcePriority` bei 42 %, `originalUrl` bei 21 % — derselbe Artikel galt als neue Fassung und landete im fail-closed Konflikt. Der Hash bildet jetzt nur Inhalt ab (id, url, canonical_url, title, summary, normalisiertes Datum, inhaltliche Belege). Fundweg und Priorität ändern den Stand nicht mehr. | 171 Analysen/Tag, 1.098 Mehrfachversionen | **behoben** |
| F10 | Zwei weitere echte Verarbeitungsfehler: 16× `artikel-pruefung-fehlgeschlagen: skipped-failed`, 9× `quellenstand-metadatenabweichung`; dazu 21× `artikel-abseits: kein-bestaetigtes-artikelziel`. Ursachen nicht eingegrenzt. | 46 | **echter Fehler, offen** |
| F11 | **Kein Fehler — korrigiert am 02.12.** `mentioned_committees` ist heute 0 von 45, **`ausschuesse` aber 4 von 45**. Die Regel trennt „strukturell beteiligt" von „nur erwähnt"; wird ein Ausschuss wörtlich genannt, ist er meist beteiligt und landet in `ausschuesse`. Die reine Nennungsliste bleibt dann korrekt leer. Die frühere Einordnung als Verdacht war zu streng. | 4 Beteiligungen / 0 Nennungen | **widerlegt** |
| F12 | **Behoben am 02.12.** Die Attrappe lieferte Artikel ohne Publikationsdatum. Seit der Tagesrelevanz-Regel (29.11.) gelten sie als `publikationsdatum-nicht-bestaetigt` und wurden nie zur Verstehensarbeit eingereiht — der Test prüfte damit die falsche Frage. Die Attrappe trägt jetzt das belegte Datum ihres eigenen Zeitpunkts, und der Test ist in der Bereichsauswahl `quellen` registriert, damit er nicht wieder unbemerkt rot wird. | 17/17 | **behoben** |
| F13 | **Behoben am 02.12.** `scripts/bereichsauswahl-test.js` war rot (A3, G1): `ERWARTETE_STANDARDANZAHL = 114`, tatsächlich 117. Belegt sind vier bewusste Zuwächse seit `465d27bb`: `ko-quellenfassungen-datenbank-test`, `helmut-hybrid-test`, `hetzner-quellenworker-test`, `worker-queue-quittung-test`. Statt die Zahl blind nachzuziehen prüft der Wächter jetzt eine **Mindestmenge** (117): die Standardmenge darf nie schrumpfen, ein belegter Zuwachs ist kein CI-Fehler. | 117 statt 114 | **behoben** |
| F14 | **Wirkungslos — ehrlich so benannt.** Die erste F9-Migration serialisierte eine leere inhaltliche Auswahl als JSONB-`null` statt SQL-NULL. Die Korrektur ist harmlos und bleibt, hat den Fehler aber nicht behoben: der Vergleich findet in JS statt, nicht in SQL. Die echte Ursache steht in F15. | — | **wirkungslos, ersetzt** |
| F15 | **Behoben am 02.12.** Die echte Ursache der 486 `quellenstand-bindung`: `standHash` rechnete nach F9 nur noch mit Inhaltsfeldern, bestehende Archivzeilen tragen aber den alten Schlüssel (volles `raw`). `pruefe()` akzeptierte nur die neue Form und verweigerte jeden solchen Artikel. Jetzt gilt beim **Lesen** Alt- und Neuform, **geschrieben** wird nur die neue; ein echter Widerspruch bleibt gesperrt. Neuer Test ohne DB (5 Fälle), Bereichsregression 386/386. | 486 in 18 min | **behoben (Code); wirkt mit dem nächsten Worker-Update** |

## Nachher-Messung (02.12. gegen 01.12.)

Stichprobe 02.12. ist klein (40 vollständig verstandene Vorgänge) und der Tag läuft
noch — die Zahlen sind vorläufig, nicht endgültig.

| Kennzahl | 01.12. | 02.12. |
|---|---|---|
| Vollständig verstandene Vorgänge | 148 | 40 |
| Entscheidungen | 46 | 21 |
| „Ignorieren" / „Beobachten" / „Sofort reagieren" | 44 / 2 / 0 | 20 / 0 / **1** |
| Ohne belegtes Merkmal | 83 % | 76 % |
| `parteien` quellenbelegt | 22 % | 18 % |
| `ausschuesse` quellenbelegt | 7 % | 10 % |
| `mentioned_parties` (Modell) | 26 % | 33 % |
| `mentioned_committees` (Modell) | 15 % | 0 % |
| `decision_level = bund` | 60 % | **80 %** |
| `decision_level = unknown` | 33 % | **8 %** |

Lesart: Die Ebenen-Erkennung hat sich deutlich verbessert (Wirkung des Ausschuss-Belegs
aus `bt-fach-*`). Die Merkmalsabdeckung insgesamt bleibt der Engpass, und der heutige
Durchsatz war durch 230 gescheiterte Analysen gedrückt.

## Was ausdrücklich KEIN Fehler ist

- **RKI-Ausfall:** ein fehlgeschlagener Quellenabruf, Folgeläufe erfolgreich.
- **Geldbudget:** nicht der Engpass (02.12.: 66 von 300 Aufrufen).
- **Verarbeitungsdienst:** läuft; 203 Analysen heute erledigt.
- **Briefing/Morgenlage:** erzeugt (07:20 Berlin).
- **Abgelaufene Auftragssperren:** 0.

## Abfragen (wiederholbar, rein lesend)

```sql
-- Tageslage
select
  (select count(*) from public.knowledge_objects where created_at >= date_trunc('day', now() at time zone 'UTC')) as kos,
  (select count(*) from public.decisions where created_at >= date_trunc('day', now() at time zone 'UTC')) as entscheidungen,
  (select count(*) from public.raw_documents where created_at >= date_trunc('day', now() at time zone 'UTC')) as dokumente;

-- Entscheidungen mit Merkmalsverteilung
select decision, count(*) as n, round(avg(score)) as schnitt, max(score) as max_score,
       count(*) filter (where jsonb_array_length(coalesce(matched_features,'[]'::jsonb)) = 0) as ohne_merkmal
from public.decisions where created_at >= date_trunc('day', now() at time zone 'UTC')
group by decision order by n desc;

-- Fehlergründe heute — nach Abschlussart getrennt (F3, seit 02.12.2026).
-- Roh gezaehlt wird jede `fehlgeschlagen`-Zeile; gewollte und abseits-Abschluesse
-- sind keine Betriebsfehler. Fehlt die Funktion, ist die Migration nicht eingespielt.
select public.helmut_abschluss_klasse(last_error) as klasse,
       left(coalesce(last_error,'(leer)'), 80) as fehler, count(*) as n
from public.helmut_jobs
where status = 'fehlgeschlagen' and updated_at >= date_trunc('day', now() at time zone 'UTC')
group by 1, 2 order by klasse, n desc limit 25;

-- Betriebskennzahlen: endgueltig_fehler = nur echte Fehler, gewollt/abseits getrennt.
select * from public.helmut_job_metrics(1440);

-- Instabile Rohstände (F9)
select versionen, count(*) as dokumente from (
  select regexp_replace(id, '^.*-rohstand-([a-f0-9]{64})-[a-f0-9]{64}$', '\1') as dok, count(*) as versionen
  from public.helmut_store where id like '%-rohstand-%' group by 1
) t group by versionen order by versionen desc;

-- Quellengesundheit (F2)
select count(*) filter (where last_success_at is not null) as mit_erfolg, count(*) as gesamt
from public.retrieval_paths where status <> 'archived';

-- Partei-Feeds (F1)
select source_id, count(*) filter (where created_at >= now() - interval '24 hours') as heute, max(created_at) as letzter
from public.raw_documents
where source_id in ('partei-cdu-direkt-rss','partei-spd-direkt-rss','partei-fdp-direkt-rss','linksfraktion')
group by source_id;

-- Briefing-Erzeugung
select slot, max(generated_at) as juengstes from public.briefings
where generated_at >= now() - interval '24 hours' group by slot;
```

## Grenzen dieser Diagnose

- Kein Zugriff auf Production-Umgebungsvariablen (`HELMUT_SOURCE_MODE`); welcher
  Abrufpfad läuft, ist nicht direkt belegt.
- Keine Browserprüfung der angemeldeten Ansichten (Lage, Radar, Briefing).
- Keine Vercel-Laufzeitfehler-Details (F7).
- Ursachen von F10 (skipped-failed, Metadatenabweichung, artikel-abseits) sind offen.
- Der Tag ist nicht beendet; die Nachher-Messung kann sich noch ändern.
