# Qualitätsplan: vom Info-Werkzeug zum Stabschef (01.12.2026)

Ausgangslage: Betreiber-Auswertung + eigene Datenprüfung am 01.12.2026. HELMUTs
Engpass ist nicht die Quellenmenge, sondern die Zuverlässigkeit der Kernleistung.

## Drei Punkte (in Reihenfolge)

1. **Vorgangsbildung** — keine falsch verschmolzenen Vorgänge. Belegt am
   01.12.: `vg-kleineanfrage-20261201-771e99` fasst drei unverwandte Kleine
   Anfragen (Arbeit/Soziales, Umwelt/Klima, Verteidigung) zusammen, weil als
   einziges „Themenwort" die Dokumentenart „Kleine Anfrage" übrig bleibt.
   → **behoben:** Dokumentenart, Ressort und Fraktion/Partei (Akteur) zählen
   nicht mehr als Sachbeleg; die Vorgangskennung nutzt nur noch Identitätsanker.
   Beleg: `scripts/vorgang-verfahrensgattungen-test.js` (neuer Gegenfall „Drei
   Kleine Anfragen derselben Fraktion"), Regression 499/499.
2. **Ausschuss-Datum** — 48 von 48 Ausschuss-Quellen tragen kein
   Veröffentlichungsdatum (`publishedAt = null`). Aktualität ist dort nicht
   bewertbar.
   → **behoben (Briefing):** Fund-Datum (`retrieved_at`) wird ehrlich als
   „Erfasst am …" angezeigt, strikt getrennt vom Veröffentlichungsdatum; keine
   neue Quelle, keine Wirkung auf Frische/Sortierung. Beleg:
   `scripts/briefing-funddatum-anzeige-test.js` (7/7) + PR #1451.
3. **Priorisierung** — 72 von 74 Karten „Ignorieren", 2 „Beobachten", 0
   „Reagieren". Die Ausgabe nennt keinen belegten Hauptvorgang.
   → **behoben (erste Ursache):** Titelabgleich liest jetzt auch die
   Sach-Zusammenfassung (`was_ist_passiert`) — 35 % der Vorgänge hatten keinen
   Titel. Nur ganze Wörter, nur Profil-Merkmale, keine KI, keine Vektorwirkung.
   Beleg: `matching-titelabgleich-test.js` (23/23) + PR #1452. Wirkung wird beim
   nächsten Briefinglauf gemessen.

## Messung nach den Fixes (nächster Morgenlauf)

Rein lesend, nur Zählungen: Verteilung der Entscheidungen
(`Ignorieren`/`Beobachten`/`Reagieren`), Anteil Vorgänge mit `matched_features`
und die zwei verbleibenden Bremsen.

### Vorher-Messung (01.12.2026, 22:50 Berliner Zeit — Lauf VOR den Fixes)

Alle Zahlen sind Aggregate aus Production (`knowledge_objects`/`decisions`,
`created_at >= 2026-12-01 00:00 UTC`); keine Titel, Texte oder Personen.
Bezugsgröße der Feldabdeckung sind die **148** Vorgänge mit
`understanding_status = 'complete'`.

`parteien`/`ausschuesse` (strukturiert, aus der Quelle belegt) und
`mentioned_parties`/`mentioned_committees` (vom Modell genannte Akteure) sind
bewusst getrennte Felder — eine Nennung ist kein Beteiligungsbeleg. Deshalb
stehen beide hier getrennt; nur die strukturierten Felder tragen den
Quellenbeleg aus `bt-fach-*` bzw. den Partei-Direktfeeds.

| Kennzahl | Wert |
|---|---|
| KOs heute | 157 (148 `complete`, 9 `failed`) |
| Entscheidungen | 46: 44 „Ignorieren“ (Ø 17, max 38), 2 „Beobachten“ (Ø 54, max 55), 0 „Sofort reagieren“ |
| `matched_features` in `decisions` | 38 ohne (83 %), 7 mit einem, 1 mit zwei |
| `parteien` (quellenbelegt) | 33 (22 %) |
| `mentioned_parties` (Modellnennung) | 38 (26 %) |
| `ausschuesse` (quellenbelegt) | 10 (7 %) |
| `mentioned_committees` (Modellnennung) | 22 (15 %) |
| `policy_field` | 0 (0 % — bekannte Lücke, wird read-time aus dem Ausschuss abgeleitet) |
| `mentioned_ministries` | 11 (7 %) |
| `mentioned_locations` | 49 (33 %) |
| `deadline` gesetzt | 0 (0 %) |
| `zeitdruck` gesetzt | 147 (111 niedrig, 29 mittel, 7 hoch) |
| `headline` leer | 69 (47 %) |
| `display_title` leer | 102 (69 %) |
| `decision_level` | 89 `bund`, 49 `unknown`, 9 `null`, 5 `international`, 3 `land`, 2 `eu` |
| Rohdokumente heute | 714 |

**Abgrenzung zu den älteren Zahlen derselben Datei:** der Befund „35 % ohne Titel“
oben stammt aus der Analyse zu #1452 und einem anderen Messfenster; die 47 %/69 %
hier sind der Tagesstand 22:50. „72 von 74 Karten“ zählt Briefingkarten, die 46
Entscheidungen zählen Zeilen der `decisions`-Tabelle — zwei verschiedene Einheiten,
kein Widerspruch.

Wiederholbare Abfrage (rein lesend, deckt jede Zeile der Tabelle ab):

```sql
-- 1) Feldabdeckung je Verarbeitungsstatus
select understanding_status, count(*) as kos,
       count(*) filter (where coalesce(cardinality(parteien),0) > 0) as ko_parteien,
       count(*) filter (where coalesce(cardinality(mentioned_parties),0) > 0) as mentioned_parties,
       count(*) filter (where coalesce(cardinality(ausschuesse),0) > 0) as ko_ausschuesse,
       count(*) filter (where coalesce(cardinality(mentioned_committees),0) > 0) as mentioned_committees,
       count(*) filter (where coalesce(cardinality(policy_field),0) > 0) as policy_field,
       count(*) filter (where coalesce(cardinality(mentioned_ministries),0) > 0) as mentioned_ministries,
       count(*) filter (where coalesce(cardinality(mentioned_locations),0) > 0) as mentioned_locations,
       count(*) filter (where deadline is not null) as mit_deadline,
       count(*) filter (where coalesce(zeitdruck,'') in ('hoch','mittel','niedrig')) as mit_zeitdruck,
       count(*) filter (where coalesce(btrim(headline),'') = '') as ohne_headline,
       count(*) filter (where coalesce(btrim(display_title),'') = '') as ohne_display_title
from public.knowledge_objects
where created_at >= '2026-12-01 00:00:00+00'
group by understanding_status;

-- 2) Entscheidungen inkl. Merkmalsverteilung
select decision, count(*) as n, round(avg(score)) as schnitt, max(score) as max_score,
       count(*) filter (where jsonb_array_length(coalesce(matched_features,'[]'::jsonb)) = 0) as merkmale_0,
       count(*) filter (where jsonb_array_length(coalesce(matched_features,'[]'::jsonb)) = 1) as merkmale_1,
       count(*) filter (where jsonb_array_length(coalesce(matched_features,'[]'::jsonb)) = 2) as merkmale_2
from public.decisions
where created_at >= '2026-12-01 00:00:00+00'
group by decision order by n desc;

-- 3) Ebene
select decision_level, count(*) as kos
from public.knowledge_objects
where created_at >= '2026-12-01 00:00:00+00'
group by decision_level order by kos desc;

-- 4) Rohdokumente des Tages
select count(*) as dokumente from public.raw_documents
where created_at >= '2026-12-01 00:00:00+00';

-- 5) Zeitdruck-Verteilung
select zeitdruck, count(*) as kos
from public.knowledge_objects
where created_at >= '2026-12-01 00:00:00+00' and understanding_status = 'complete'
group by zeitdruck order by kos desc;
```

**Einordnung (keine Vermutung als Fakt):** 83 % ohne Merkmal ist der Engpass, und er
ist datenseitig erklärbar — ein Profil mit einem Ausschuss, einer Partei und einer
Region kann nur Vorgänge treffen, die genau diese Merkmale tragen. Nur 10 der 148
Vorgänge tragen überhaupt ein **quellenbelegtes** Ausschussfeld. Die heute gemergten
Belege (`bt-fach-*` → Ausschuss/Ebene, Partei-Direktfeed → Partei) waren in diesem
Lauf noch nicht wirksam — das Production-Deployment lief erst 22:47 Berliner Zeit,
nach dem Morgenlauf. Ob sie ausreichen, entscheidet die Nachher-Messung.

### Nachher-Messung (02.12.2026) — offen

Offen bis zum Morgenlauf 05:15 UTC. Zu melden mit exakt den fünf Abfragen oben;
zusätzlich die Zahl der Rohdokumente der drei Partei-Direktfeeds
(`partei-cdu/spd/fdp-direkt-rss`) und der Vergleich derselben Abfragen mit
`created_at >= '2026-11-30'` als Vortag.

## Drei Beweise für den Wert (Zielbild)

- **Korrektheit:** 7-Tage-Stichprobe mit 0 falsch verschmolzenen Vorgängen.
- **Relevanz:** jede Ausgabe hat 1–3 belegte Kernpunkte mit Begründung.
- **Nutzen:** ein erfahrener parlamentarischer Referent bewertet 7 Tage:
  „würde ich vermissen".

Erst wenn alle drei stehen, ist ein Preis um 200 €/Mandat verteidigbar. Fehlt der
Nutzen-Beleg, wird das klar benannt.

## Modellregel (Betreiberentscheidung 01.12.2026)

- **Pro / high:** Wahrheitsschutz, Vorgangsbildung/Dedup, Priorisierung,
  Architektur, alles mit stillem Fehlerrisiko.
- **Flash / high:** UI-Texte, kleine isolierte Änderungen, Doku, Tests,
  Datenabfragen.
- Der Agent nennt vor jedem Auftrag das passende Modell.

## Grenzen

Keine Verlagslizenzen, keine neuen Anbieter, keine Preis-/Vertriebsentscheidung.
Keine Änderung am Wahrheitsschutz ohne ausdrückliche Betreiberfreigabe.
