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

## Ergebnis 01.12.2026 (erste Messung aller drei Zahlen)

Briefing `bf-pilotmandat-mandatsbriefing-2026-12-01` (Lauf 07:10 Berlin), rein
lesend aus `public.briefings` gelesen:

| Gate | Soll | Ist | Ergebnis |
|---|---|---|---|
| Karten mit echtem Text | ≥ 50 % | 74 von 74 (100 %) | erfüllt |
| Karten ohne Quelle | 0 | 0 | erfüllt |
| `quellenstand-nicht-bestaetigt` | steigt nicht | 0 (29.11., 30.11., 01.12. je 0) | erfüllt |

Auslieferungsobjekt: `{aktiv:true, angewendet:true, fallback:false, karten:74, mitText:74}`.

Einordnung, ehrlich: Weil der Filter greift und **kein** Fallback nötig war, sind
die beiden Textzahlen zwangsläufig gleich — die Quote allein ist deshalb kein
Beweis. Der nicht-tautologische Fortschritt steht in der Kartenzahl: **74 Karten
statt 57**, jede mit echtem Text, statt 45 reiner Titelkarten am 30.11. Der
Filter hat das Briefing also nicht verkleinert, sondern Titelkarten durch
belegte Karten ersetzt.

DIP trug am 01.12. noch **nichts** bei: der Lauf um 00:00 UTC lag vor dem Merge
von #1444 (Grenze 40 MB). Die DIP-Nachmessung ist der Lauf am 02.12. 00:00 UTC.

## Warum am 01.12. trotzdem kein Briefing erschien (Befund 11:00 Berlin)

Das Paket `bf-pilotmandat-mandatsbriefing-2026-12-01` existierte, aber
`currentHelmutState` war **schon bei der Erzeugung leer**. Rein lesend belegt:

| Befund | Zahl |
|---|---|
| faellige Quellen bis Redaktionsschluss 06:45 | 70 |
| davon mit gueltiger Quittung | 70 |
| davon vollstaendig bestaetigt | 45 |
| davon nur "teilweise" (mind. ein Artikel-Fehler) | 25 |
| darunter neue Ausschuss-Feeds (`bt-fach-*`) | 21 |
| blockierte Artikel (`quellenstand-nicht-bestaetigt`) | 199 |
| bestaetigte Vorgaenge am Tag | 129 |

Zwei Bewertungsfehler, beide behoben:

1. **Geliefert war nicht bestaetigt.** Eine Quelle mit einzelnen Artikel-Fehlern
galt als "nicht bestaetigt". 21 der 24 neuen Ausschuss-Feeds reichten damit,
um den ganzen Tag zu blockieren.
2. **Belegt war nicht ausgewertet.** Obwohl 129 Vorgaenge vorlagen, meldete der
Leerzustand "Quellenlage noch nicht ausreichend ausgewertet" — die
Versorgungspruefung brach vor der fachlichen Pruefung ab.

Aenderung:

* `quellen-versorgungsstand`: `abrufabdeckung` und `pflichtAbrufabdeckung`
tragen zusaetzlich `geliefert` (Quelle hat einen gueltigen Beleg mit Inhalt oder
einen bestaetigten Leerfund). Die harte Tagessperre bleibt bewusst an
`bestaetigt` gebunden: sonst wuerde ein Tag mit offenen Artikeln als
`kein-bekannter-rueckstand` — also als Ruhelage — versiegelt.
* `briefingContract`: liegen belegte Vorgaenge vor und ist die Versorgung
belegt-offen (`zustand: "offen"`), lautet der Gap-Zustand "Kein neuer
Tagesanlass — Stand in der Lage". Der Zustand bleibt `gap`, eine Ruhelage wird
weiterhin nicht behauptet. Bei `zustand: "unbekannt"` bleiben die alten,
ehrlichen Saetze.
* `client.js`: die Abdeckungszeile nennt geliefert und vollstaendig getrennt
("70 von 70 fälligen Quellen haben geliefert; 25 mit Lücken."). Zusaetzlich
nennt der Lueckenzustand den vorhandenen Stand: "In der Lage stehen N Themen,
u. a. …" mit Verweis in die Lage. Nur belegte Vorgaenge mit Quelle, klar als
Stand formuliert (nicht als "neu heute").
* `client.js` (Beschriftung): "Kein aktueller Stand" las sich wie "keine Daten".
Jetzt stehen zwei klare Worte: **"Stand unvollständig"** (Daten vorhanden,
Quellen lueckenhaft) und **"Kein belegter Stand"** (gar nichts belegt).
"Aktuell" bleibt dem bewiesenen ruhigen Tag vorbehalten.

Bewusst **nicht** geaendert: die Regel vom 24.11., dass eine inhaltlich
abweichende neue Fassung die belegte Fassung nicht still ersetzt. Die 199
Artikel bleiben deshalb unversorgt. Der naechste Schritt waere ein eigenes GO:
die neueste Verlagsfassung analysieren und die alte Fassung unveraendert im
Archiv behalten.

## Punkt 3: neueste Fassung gewinnt (Betreiberentscheidung 01.12.2026)

Die 199 blockierten Artikel entstanden, weil eine neuere Verlagsfassung
inhaltlich abwich und die alte Regel (24.11.) sie unversorgt liess. Neu:

* Eine abweichende **neuere** Verlagsfassung wird analysiert; die zuerst
  belegte Fassung bleibt unveraendert im Archiv (kein stilles Ueberschreiben).
* Eine **aeltere** Nebenvariante bleibt ehrlich terminal gemeldet.
* Ohne beidseitig parsebares Veroeffentlichungsdatum wird **nicht** analysiert
  (fail-closed); bei gleichem Datum gilt "neueste" (analysieren).
* Bei mehreren abweichenden Versionen derselben ID wird nur die juengste
  eingereiht.

Belege: `scripts/artikel-versionskonflikt-test.js` 15/15 (neuere Fassung, aeltere
Nebenvariante, Dedup), konservative Offline-Regression 499/499. Unabhaengige
Pruefung: PASS (Fail-closed-Fix und Testluecken eingebaut).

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
