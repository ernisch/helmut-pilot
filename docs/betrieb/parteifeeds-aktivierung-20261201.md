# Parteifeeds mit echtem Text: Aktivierungsvorlage (01.12.2026)

**Status:** vorbereitet, **nicht angewendet**. Die hier verfügbare Datenbankverbindung
ist nur lesend (`cannot execute UPDATE in a read-only transaction`). Der Schreibweg
muss über den autorisierten Produktionszugang laufen.

## Warum diese drei

Gemessen am 30.11.2026 (`quellen-text-matrix-20261130.md`), Median der Textlänge im Feed:

| Feed | Median | Max | Klasse |
|---|---|---|---|
| `partei-cdu-direkt-rss` | 3.587 | 5.006 | Volltext |
| `partei-fdp-direkt-rss` | 641 | 15.093 | Teaser (lang) |
| `partei-spd-direkt-rss` | 259 | 1.071 | Teaser |
| `partei-csu-direkt-rss` | 0 | 0 | **nur Titel – nicht aktivieren** |

Alle drei sind offizielle Parteipressemitteilungen zur öffentlichen Verbreitung.
Für HELMUT gilt dasselbe Muster wie für den bereits laufenden Weg
`linksfraktion` (Die Linke, Median 1.563 Zeichen): Auszug mit Quellenangabe,
kein Volltext, kein Bild, kein Training.

## Ausgangszustand (belegt, 30.11.2026)

Alle drei Wege standen auf `status='paused'` und `activation_mode='manual'`,
zuletzt geändert 2026-11-06 13:18:32 UTC. Solche Wege schließt
`buildRelationalCrawlPlan` in Regel 4 aus – sie werden nie abgerufen.

## Änderung (atomar, vorwertgebunden, umkehrbar)

```sql
update public.retrieval_paths
set status = 'healthy',
    activation_mode = 'always_on',
    updated_at = now()
where id in ('rp-partei-cdu-direkt-rss',
             'rp-partei-spd-direkt-rss',
             'rp-partei-fdp-direkt-rss')
  and status = 'paused'
  and activation_mode = 'manual';
```

Erwartung: `UPDATE 3`. Danach lesend prüfen:

```sql
select legacy_source_id, status, activation_mode, updated_at
from public.retrieval_paths
where id like 'rp-partei-%-direkt-rss'
order by id;
```

Erwartung: `healthy` + `always_on` für genau diese drei; `partei-csu-direkt-rss`
bleibt `paused`/`manual`.

## Rückweg

```sql
update public.retrieval_paths
set status = 'paused',
    activation_mode = 'manual',
    updated_at = now()
where id in ('rp-partei-cdu-direkt-rss',
             'rp-partei-spd-direkt-rss',
             'rp-partei-fdp-direkt-rss');
```

## Wirkung

Der Abrufplan wird **einmal täglich um 00:00 UTC** gebaut. Eine Aktivierung nach
diesem Zeitpunkt wirkt erst im Plan des Folgetags. Erwartete Wirkung: bis zu drei
zusätzliche Quellen mit echtem Text je Partei-Tagesmeldung im Briefing, sofern das
Profil die Partei/den Ausschuss trägt.

## Bekannte Lücke

Die Code-Seeds (`lib/helmut/quellenarchitektur/seeds/fach-parteiquellen.js`) setzen
diese Wege weiterhin auf `active:false` / `preparedOnly:true`. Ein erneuter Seed-Lauf
würde die Aktivierung daher zurücknehmen. Das gilt genauso für die 29 amtlichen
Feeds aus `amtliche-feeds-20261130.md`. Eine dauerhafte Lösung muss die Seeds
mitziehen (eigener Auftrag, weil dort eine bewusste Testzusage auf
`preparedOnly === true` steht).
