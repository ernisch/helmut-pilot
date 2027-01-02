# Übergabe: Morgenabnahme pilotmandat → Claude Code Sonnet

Stand: 08.12.2026. Technische Übergabe, keine offenen Änderungen im Arbeitsbaum.
Schreibbereich dieses Auftrags: nur diese Datei (`docs/betrieb/`).

## 1. Ausgangspunkt

| Punkt | Wert |
|---|---|
| Repository | `ernisch/helmut-pilot`, Basis `origin/main` = **`0c65ad48`** (Merge #1577) |
| Arbeitsbranch der Übergabe | `codex/uebergabe-claude-morgenabnahme-20261208` |
| Vorheriger Abnahmebranch | `codex/morgenabnahme-20261208`, Commit `e574a68c`, gemergt als `5ed3a770` (#1578) |
| Abnahmebeleg | [`morgenabnahme-pilotmandat-20261208.md`](morgenabnahme-pilotmandat-20261208.md) |
| Zugriff auf Production | **nur rein lesend** über Supabase (Rolle `supabase_read_only_user`) |
| Nicht verfügbar | `.env.local` ohne `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY`/`CRON_SECRET`; Vercel-Statusendpunkt HTTP 403; lokal kein PostgreSQL/PostgREST (`psql`, `postgrest`, `pg_ctl`, `HELMUT_TEST_PG_*` fehlen) |
| Konsequenz | Kein lokaler Cron-, Deploy- oder Produktionsschreibpfad. `scripts/quellen-pruefstand.js` ist hier **nicht** lauffähig (Umgebungsgrenze, kein Produktfehler). |

Ziel des Gesamtauftrags: Produktabnahme des automatischen Morgenbetriebs für das
einzige aktive Mandat `pilotmandat` unter den Bedingungen des 09.12.2026.

## 2. Bereits erledigte Reparaturen (nicht wiederholen)

| Commit / PR | Inhalt | Wirkung |
|---|---|---|
| **`3ecb6948`** (08.12. 12:41) | `lib/helmut/scalable-pipeline.js` L1305–1330: offener Artikelabschluss vertagt einen Feed **nicht mehr hinter die Quellenfrist**. | Behebt die 08.12.-Stundenschleife der vier `bt-fach-*-rss` bis 14:00 UTC. Ein Deferral endet jetzt spätestens an `faelligkeit.frist` (= Redaktionsschluss bei Priorität 35–50). |
| #1547/#1548 | Teilstand: 1 Absatz + „Mehr", Stand als Titelliste | Teilbriefing bleibt sichtbar |
| #1549 | Verarbeitungsdiagnose überlebt Retries | Fehlergrund bleibt belegbar |
| #1554/#1556 | Lage-Vortagsrückfall nur für Lage, Briefing ohne Rückfall | Frischevertrag |
| #1565 | `SUPABASE_REQUEST_PARALLEL`-Ladezeit | `/api/app/start` 3,5–5,7 s |
| #1566–#1575 | nur UI | keine Daten-/Kostenwirkung |
| #1578 | Abnahmebeleg Morgenabnahme | Dokumentation |

Die 08.12.-Teilversorgung (`versorgung.zustand = offen`, 35/41) ist damit
**nicht** vollständig erklärt; siehe Abschnitt 4.

## 3. Der eigentliche Blocker: 19 Artikelaufträge

### 3.1 Mechanik (belegt im Code, aktuelle `main`)

1. `lib/helmut/quellen-versorgungsstand.js` L107–113: Der Tagesstand übernimmt
   `analyse[]` **aus den Quittungen des laufenden Tages**.
2. Ebd. L153–156: Ein Auftrag mit `status = "wartend"` und
   `abschlussKlasse(last_error) === "fehler"` zählt als **offen**.
3. Ebd. L224: `pflichtAnalyseStand.offen > 0` ⇒ Tageszustand **`offen`**.
4. `lib/helmut/briefing-speicher.js` L118–119: Zustand `offen`/`unbekannt` ⇒
   Paketfehler **`quellenversorgung-unvollstaendig`** ⇒ `pruefung.bestanden = false`.

Der Zustand ist **kein** Laufhindernis: Lage, Briefing und Radar entstehen
weiterhin. Blockiert wird nur das Urteil „vollständig".

Die Bindung ist formal gültig: `idempotencyKey` und `payload` der 19 Jobs
stimmen exakt mit `einzelArtikelAuftrag({id, stand})` überein (mit der echten
Funktion nachgerechnet), daher zählt der Stand `offen` und nicht `unbekannt`.

### 3.2 Die 19 Aufträge (08.12., je Quelle gemergt; 3 Tage identisch)

Alle: `job_type = document_understanding`, `tenant_id = null`,
`status = wartend`, `attempts = 0`, keine Lease. Quellen mit Priorität 50
(Pflicht), Quittungsart `rohfassungen` (bestätigt).

| Job-ID | Quelle | angelegt | Grund |
|---|---|---|---|
| `5d7665b6-cf34-4532-8173-ea1cee8a4d52` | bt-fach-arbeit-soziales-rss | 03.12. | bestandslesefehler |
| `46d5aabe-8458-45c4-9b9c-3c5e1c9fff0a` | bt-fach-digitales-staatsmodernisierung-rss | 04.12. | gewinnung-ungueltig |
| `66107927-65d5-4286-8a62-686cf3f2caff` | bt-fach-digitales-staatsmodernisierung-rss | 05.12. | gewinnung-ungueltig |
| `ad1a88e2-00cd-4a15-8bda-eb0670517ed1` | bt-fach-forschung-technologie-raumfahrt-rss | 03.12. | bestandslesefehler |
| `5d5859b5-0221-4085-9c0e-c2f2ccc01354` | bt-fach-kultur-medien-rss | 03.12. | bestandslesefehler |
| `e0d2eb73-41af-4192-9dd8-97394bd52855` | bt-fach-recht-verbraucherschutz-rss | 03.12. | dip-volltext-auszug-zu-kurz |
| `44a8d2be-68b4-4825-94a6-5af1db843cfb` | bt-fach-umwelt-klimaschutz-naturschutz-nukleare-sicherheit-rss | 03.12. | bestandslesefehler |
| `98f208b4-7610-4091-8b1f-aef4bdd06eb7` | bt-fach-verteidigung-rss | 03.12. | bestandslesefehler |
| `7225cedb-6fc5-49f6-a5bb-e2035a67e9f2` | bt-fach-wahlpruefung-immunitaet-geschaeftsordnung-rss | 03.12. | bestandslesefehler |
| `48ad166d-95d0-43fd-856c-9d7a24e33c7a` | bt-fach-wirtschaftliche-zusammenarbeit-entwicklung-rss | 03.12. | dip-volltext-auszug-zu-kurz |
| `33721d1f-ca4b-40f1-9291-533a222a4bba` | bt-fach-wohnen-stadtentwicklung-bauwesen-kommunen-rss | 08.12. | dip-volltext-auszug-zu-kurz |
| `5def4d5b-ea1a-407c-be64-6b01d88dbe17` | bt-fach-wohnen-stadtentwicklung-bauwesen-kommunen-rss | 03.12. | gewinnung-ungueltig |
| `618b944f-1cb3-47c3-a77d-d1affef4d635` | bt-fach-wohnen-stadtentwicklung-bauwesen-kommunen-rss | 03.12. | dip-volltext-auszug-zu-kurz |
| `8e4f020d-8c8d-432a-b49f-3cb58ee876a5` | bt-fach-wohnen-stadtentwicklung-bauwesen-kommunen-rss | 05.12. | gewinnung-ungueltig |
| `9ed2936f-dcc4-4702-a60e-85a270f61bc4` | bt-fach-wohnen-stadtentwicklung-bauwesen-kommunen-rss | 03.12. | gewinnung-ungueltig |
| `b58ca7ff-5811-4a71-b82a-6dddb1cc255b` | bt-fach-wohnen-stadtentwicklung-bauwesen-kommunen-rss | 03.12. | bestandslesefehler |
| `1b58c7e4-a806-4874-af24-bdcbac6593b7` | bundesregierung | 08.12. | bestandslesefehler |
| `7d75f791-0d6d-4ab0-9a05-4d4c4439ca03` | bundesregierung | 08.12. | bestandslesefehler |
| `5eb36f33-2342-4eb9-889b-df34f0dd2966` | bundestag | 03.12. | zwischenkontext-ungueltig |

Vollständiger Fehlertext der „bestandslesefehler"-Fälle:
`zurueckgestellt: verstehen-uebersprungen: artikel-verarbeitung-offen: bestandslesefehler`.

**Nachweis der täglichen Neubindung:** dieselben 19 Job-IDs stehen in den
bestätigten Quittungen der 12 Pflichtquellen an **06., 07. und 08.12.**
(je 19 Treffer). Deshalb bleibt der Tag „offen", obwohl alle Quellen liefern.

### 3.3 Gesamtmenge 33

33 wartende Verstehensjobs mit echter Fehlerklasse insgesamt; die 14 nicht
oben gelisteten verteilen sich auf dieselben fünf Ursachen und werden derzeit
nicht in Pflichtquittungen gebunden.

| Ursache | Anzahl |
|---|---|
| `artikel-verarbeitung-offen: bestandslesefehler` | 13 |
| `artikelkontext-offen: gewinnung-ungueltig` | 9 |
| `artikelkontext-offen: dip-volltext-auszug-zu-kurz` | 7 |
| `artikelkontext-offen: artikeldatum-abweichend` | 3 |
| `artikelkontext-offen: zwischenkontext-ungueltig` | 1 |

Abgrenzung: **678** `titel-only`-Jobs sind ebenfalls `wartend`, aber
`abschlussKlasse = "titel"` und blockieren nicht (getestete Regel).

## 4. Belegte Ursachen und ihre Grenzen

- **bestandslesefehler (13):** `lib/helmut/understanding.js` L1056/L1145 →
  Status `erneut`; `scalable-pipeline.js` L2280 setzt daraus
  `artikel-verarbeitung-offen`. Der konkrete Lesefehler-Code steht nur im
  internen Ergebnis, nicht in `last_error`. Reproduktion im Testbetrieb nicht
  möglich (keine DB-Instanz). **Nicht als Softwarefehler belegt.**
- **gewinnung-ungueltig (9):** `lib/helmut/artikelkontext.js` L109–125 —
  Layout-/URL-Prüfungen des Bundestags-Artikels scheitern (Einstieg, Absatz,
  URL-Muster). Inhaltsbedingt, kein sicherer Codefix.
- **dip-volltext-auszug-zu-kurz (7):** `lib/helmut/dip-volltext.js` L119,
  Mindesttextlänge. Inhaltlich.
- **artikeldatum-abweichend (3):** Datumsbindung Artikel/KO. Inhaltlich.
- **zwischenkontext-ungueltig (1):** Kontextvertrag. Inhaltlich.

Die 13 „bestandslesefehler" werden stündlich erneut versucht
(`attempts` wird beim Zurückstellen auf 0 gesetzt, `due_at` rückt ~1 h vor);
das Ergebnis ist unverändert.

## 5. Relevante Codepfade (aktuelle `main`)

| Datei / Stelle | Bedeutung |
|---|---|
| `lib/helmut/quellen-versorgungsstand.js` L107–113 | `analyse[]` aus Tagesquittungen wird gebunden |
| ebd. L125–169 | `lesePflichtAnalysen`: Zählregel; L155 `wartend`+`fehler` ⇒ offen |
| ebd. L203 | harte Tagessperre an `bestaetigt < geplant` |
| ebd. L224 / L228 | `offen` bei offener Analyse bzw. terminalem Fehler |
| `lib/helmut/briefing-speicher.js` L115–119 | `quellenversorgung-unvollstaendig` |
| `lib/helmut/quellen-abschluss.js` L57–63 | Klassen `gewollt`/`titel`/`abseits`/`fehler` |
| `lib/helmut/quellen-faelligkeit.js` L23–26 | Pflichtquellen (35–50): `frist = redaktionsschluss` |
| `lib/helmut/scalable-pipeline.js` L1320–1330 | Deferral bei offenem Artikel, begrenzt durch `frist` |
| ebd. L1498 | neuer Verstehensjob wird in `analyse[]` der Quittung eingetragen |
| ebd. L1556 | Quittungsart `teilweise` / `rohfassungen` |
| ebd. L1749–1751 | Alter eines Jobs aus `created_at` |
| ebd. L2476–2506 | `artikelFristen` / `verstehensFristAusgang`; Endzustand `nicht-mehr-relevant` |
| `vercel.json` L177–186 | `lage-briefing` 04:45/04:55/05:45/05:55 UTC; `morning-briefing` 05:10/05:20/06:10/06:20 UTC |

Zeitplan (Europe/Berlin, mit injizierter Uhr belegt): Pflichtstart 04:30,
letzter Quellenslot 06:30, Redaktionsschluss 06:45, Briefing 07:10,
Kontrolllauf 07:20, Frist 07:30.

## 6. Bereits erfolgte Tests

Alle über `node scripts/lokal.js <datei>`; keine Production-Schreibzugriffe.

Gruen (Auszug, 32 Suiten im Belegdokument): `quellen-versorgungsstand-test`
16/16, `morgen-paketnachweis-test` 25/25, `morgenslot-idempotenz-test`
12 PASS/2 OFFEN, `tagespaket-auslieferung-test` 31/31,
`briefing-quellenpflicht-test` 51/51, `briefing-frische-e2e-test` 70/70,
`briefing-vollstaendigkeit-test` 24/24, `lage-frische-live-flow-test` 39/39,
`radar-test` 42/42, `radar-state-test` 117/117, `kosten-limits-test` 20/20,
`cron-ueberschneidung-test` 17/17, `sales-blockers-test` 30/30,
`morgenkapazitaet-test` 62 PASS/4 OFFEN, `morgen-reparatur-replay-test`
bestanden, `quellen-stoerfall-morgen-test` 12/12.

Zusätzlich in dieser Runde: `kosten-limits-test` 20/20,
`quellen-versorgungsstand-test` 16/16, `artikel-tagesrelevanz-test` 21/21
(deckt den Endzustand `nicht-mehr-relevant` ab).

Bewusst unverändert: `scripts/pilot-e2e-vertrag-test.js` 90/7 fehlgeschlagen —
gepinnte Beobachtung **B25-1** (`docs/roadmap/punkt-25-e2e-nachweis.md`),
nicht in der Pflicht-CI. **Nicht umbauen.**

## 7. Offene Aufgaben

1. **Entscheidung des Betreibers** (blockiert alles Weitere): Sollen die 19
   Altartikel als ehrlicher Teilstand bleiben, oder wird die
   Artikelverarbeitung genau dieser Dokumente in einem eigenen, kostenfreigegebenen
   Auftrag untersucht?
2. **Falls Untersuchung:** zuerst `bestandslesefehler` (13 Jobs) isolieren —
   dazu braucht es eine echte Datenbankkopie oder gezielte Production-Logs je
   Job-ID. Kein Blind-Retry, keine Massenverarbeitung.
3. **Realer 09.12.-Lauf:** nach 06:45/07:20 rein lesend prüfen —
   `pflichtAbrufabdeckung`, `versorgung.zustand`, `pruefung.bestanden`,
   `bestanden`-Fehlerliste, Radar-Status, Kosten.
4. **Nicht zulässig ohne neue Freigabe:** Zählregel in
   `quellen-versorgungsstand.js` ändern (würde echte Lücken verbergen),
   historische Nachverarbeitung, bezahlte Modellaufrufe, Cron-/Deploy-Eingriffe.

## 8. Reproduktion der 19 Bindungen (rein lesend)

```sql
with stuck as (
  select id from helmut_jobs
  where job_type='document_understanding' and tenant_id is null and status='wartend'
    and coalesce(last_error,'') !~* '^(zurueckgestellt:\s*)?(titel-only|nicht-mehr-relevant|nicht-aufgenommen|artikel-abseits)'
), rec as (
  select s.id, s.data, substring(s.id from '^main-quellenfaelligkeit-(.*)$') as fetch_job
  from helmut_store s
  where s.id like 'main-quellenfaelligkeit-%'
    and jsonb_typeof(s.data->'ergebnis'->'analyse') = 'array'
)
select j.created_at::date as abruftag, count(*) as treffer
from rec
join jsonb_array_elements(rec.data->'ergebnis'->'analyse') a on true
join stuck on stuck.id = (a->>'jobId')::uuid
join helmut_jobs j on j.id = rec.fetch_job::uuid
group by 1 order by 1;
```

Erwartung (Stand 08.12.): 06.12. 19, 07.12. 19, 08.12. 19 Treffer.
Kein `SELECT *`, keine Payload-Dumps, maximal 20 Zeilen je Ausgabe.

## 9. Kurzurteil

- Der Morgenlauf **kann** technisch abschließen; Briefing und Lage werden geliefert.
- Eine **vollständige** Abnahme (`bestanden = true`) ist mit diesen 19 Bindungen
  nicht erreichbar, auch bei 41/41 bestätigten Quellen.
- Selbstheilung: nach Ablauf des amtlichen 14-Tage-Fensters schließen die Jobs
  als `nicht-mehr-relevant` (`scalable-pipeline.js` L2503–2504), also
  spätestens ca. 15.–19.12.2026. Bis dahin bleibt der Tag „offen".
