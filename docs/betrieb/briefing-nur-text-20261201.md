# Rollentrennung: Briefing nur auf Text (01.12.2026)

Drei Maßnahmen aus der Engineering-Empfehlung vom 30.11.2026. Ziel: Das Briefing
wird nicht breiter, sondern belastbarer — und die Wirkung ist messbar.

## M1 — Briefing und Lage stehen nur auf Quellen mit echtem Text

**Neu:** `lib/helmut/briefing-textbeleg.js`

Eine Karte gilt als textbelegt, wenn mindestens eine ihrer Quellen einen Auszug
hat, der

- mindestens **120 Zeichen** lang ist **und**
- mindestens **40 Zeichen länger** ist als der Titel.

Ein Titel, der sich selbst als „Auszug" wiederholt, zählt nicht.

**Wo greift es:** `briefingContract.toBriefingContractV3` (nach den Ereignisgruppen, die
Karten erneut einsetzen können, und vor Tageskopf und Bewertung) sowie
`lage.selectLageVorgaenge` (Lage-Karten). Der Radar bleibt unberührt.

**Was bleibt:** Der **Radar** arbeitet unverändert mit Titeln. Er beantwortet „was
ist im Umlauf?" — dafür genügt die Schlagzeile. Erst Lage und Briefing behaupten
Sachverhalte, und dafür braucht es Text.

**Schutz gegen ein leeres Briefing:** Bleiben weniger als **8** textbelegte Karten,
wird **nicht** gefiltert (`fallback: true` im Ergebnis). Ein leeres Briefing wäre
schlimmer als ein dünnes; der Zustand wird ehrlich ausgewiesen, nicht versteckt.

**Schalter:** `HELMUT_BRIEFING_NUR_TEXT`. Leer/ungesetzt = **an**. `off` = aus.

## M2 — DIP-Auszug verdreifacht

Amtliche Drucksachen tragen ihre Begründung im Fließtext. Bisher wurden 1.200
Zeichen gespeichert — genau dort beginnt die Begründung.

| | vorher | jetzt |
|---|---|---|
| gelesene Seiten | 12 | 20 |
| Rohtext-Grenze | 240.000 | 400.000 |
| gespeicherter Auszug | 1.200 | **3.000** |

Gilt **nur** für DIP (`HELMUT_DIP_SUMMARY_MAX`, Default 3000). Alle anderen
Quellen behalten 1.280 Zeichen. Rechtlich unbedenklich: amtliche Werke, § 5 UrhG.

## M3 — Textquote als Betriebskennzahl

Jedes Briefing trägt jetzt im Auslieferungsobjekt:

```json
"textbeleg": { "aktiv": true, "angewendet": true, "fallback": false,
               "karten": 42, "mitText": 27 }
```

Damit ist die Quote **täglich abfragbar**, ohne Inhalte zu lesen:

```sql
select payload->'briefing'->'textbeleg' as textbeleg,
       payload->'briefing'->>'tag'    as tag
from public.briefings
where id like 'bf-%-mandatsbriefing-%'
order by created_at desc
limit 5;
```

Recherche je Karte (wie in der Messung vom 30.11.):

```sql
with b as (select payload->'briefing'->'items' as items
           from public.briefings
           where id = 'bf-<mandat>-mandatsbriefing-<datum>'),
it as (select jsonb_array_elements(items) as i from b)
select count(*) karten,
       count(*) filter (where exists (
         select 1 from jsonb_array_elements(i->'sources') s
         where length(coalesce(s->>'summary','')) > length(coalesce(s->>'title','')) + 40
           and length(coalesce(s->>'summary','')) >= 120)) mit_text
from it;
```

## Release-Gate

„Release-fähig" heißt künftig **drei Zahlen**, nicht ein Gefühl:

1. **≥ 50 %** der Briefing-Karten mit echtem Text (Ausgangswert 30.11.: 12/57 = 21 %)
2. **0** Karten ohne Quelle
3. `quellenstand-nicht-bestaetigt` steigt **nicht** (Wahrheitsschutz bleibt unangetastet)

## Rückweg

`HELMUT_BRIEFING_NUR_TEXT=off` schaltet M1 vollständig ab. M2 ist über
`HELMUT_DIP_SUMMARY_MAX=1280` wieder auf den alten Wert setzbar. Keine Tabelle,
kein Secret, keine Migration.

## Belege

- `scripts/briefing-textbeleg-test.js` 6/6 (Text-Erkennung, Filter, Schalter,
  Fallback, ungleiche Parallel-Listen).
- Fachregression `quellen` + `warteschlange-pipeline` + Briefing: 268/269 grün.
  Der eine Fehlschlag (`env-inventar-test`) war die fehlende Env-Dokumentation
  und ist behoben (38/38).
