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

| Kennzahl | Wert |
|---|---|
| KOs heute | 157 (148 `complete`, 9 `failed`) |
| Entscheidungen | 46: 44 „Ignorieren“ (Ø 17, max 38), 2 „Beobachten“ (Ø 54, max 55), 0 „Sofort reagieren“ |
| `matched_features` | 38 ohne (83 %), 7 mit einem, 1 mit zwei |
| `parteien` gesetzt | 38 von 148 (26 %) |
| `ausschuesse` gesetzt | 22 von 148 (15 %) |
| `policy_field` gesetzt | 0 von 148 (0 % — bekannte Lücke, wird read-time aus dem Ausschuss abgeleitet) |
| `mentioned_ministries` | 11 (7 %) |
| `mentioned_locations` | 49 (33 %) |
| `deadline` gesetzt | 0 (0 %) |
| `zeitdruck` gesetzt | 147 (111 niedrig, 29 mittel, 7 hoch) |
| `headline` leer | 69 (47 %) |
| `display_title` leer | 102 (69 %) |
| `decision_level` | 89 `bund`, 49 `unknown`, 9 `null`, 5 `international`, 3 `land`, 2 `eu` |
| Rohdokumente heute | 714 |

Wiederholbare Abfrage (rein lesend):

```sql
select understanding_status, count(*) as kos,
       count(*) filter (where coalesce(cardinality(mentioned_parties),0) > 0) as mit_parteien,
       count(*) filter (where coalesce(cardinality(mentioned_committees),0) > 0) as mit_ausschuessen,
       count(*) filter (where coalesce(cardinality(mentioned_ministries),0) > 0) as mit_ministerien,
       count(*) filter (where coalesce(btrim(headline),'') = '') as ohne_titel,
       count(*) filter (where coalesce(btrim(display_title),'') = '') as ohne_display_title
from public.knowledge_objects
where created_at >= '2026-12-01 00:00:00+00'
group by understanding_status;

select decision, count(*) as n, round(avg(score)) as schnitt, max(score) as max_score
from public.decisions
where created_at >= '2026-12-01 00:00:00+00'
group by decision order by n desc;
```

**Einordnung (keine Vermutung als Fakt):** 83 % ohne Merkmal ist der Engpass, und er
ist datenseitig erklärbar — ein Profil mit einem Ausschuss, einer Partei und einer
Region kann nur Vorgänge treffen, die genau diese Merkmale tragen. Die heute
gemergten Quellenbelege (`bt-fach-*` → Ausschuss/Ebene, Partei-Direktfeed → Partei)
wirken erst im Morgenlauf vom 02.12.2026; sie sind in dieser Zahl noch nicht
enthalten. Ob sie ausreichen, entscheidet die Nachher-Messung mit derselben Abfrage.

### Nachher-Messung (02.12.2026) — offen

Offen bis zum Morgenlauf 05:15 UTC. Zu melden mit exakt der Abfrage oben; zusätzlich
Zahl der Rohdokumente der drei Partei-Direktfeeds (`partei-cdu/spd/fdp-direkt-rss`),
die heute noch bei 0 stehen.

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
