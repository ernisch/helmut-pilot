# Berlin Paket B: Production-Umstellung (Runbook, 08.12.2026)

**Status: VORBEREITET, NICHT AUSGEFÜHRT.** Ausführung nur nach ausdrücklicher Betreiberfreigabe dieses Schritts.
Voraussetzung: PR [#1583](https://github.com/ernisch/helmut-pilot/pull/1583) gemergt und deployt (Hetzner-Worker mit
`berlin_lpd_feed`-Dispatch). Sonst fällt die Zeile auf einen unbekannten Pfad.

## 1 · Lesend belegter Production-Ist (08.12.2026)

| Objekt | Ist |
|---|---|
| `rp-be-landesregierung` | `html`, `https://www.berlin.de/presse/`, Parser `berlin-senatsquellen-kette-v1`, **healthy/auto**, `max_items` 16, `last_success_at` **NULL**, zuletzt geändert 02.10.2026 |
| `rp-be-staatskanzlei` | `googlenews_search`, `needs_review/manual` (läuft nicht) |
| `rp-be-regionale_leitmedien`, `rp-rbb24-politik` | `needs_review/manual` |
| Paket `berlin-basis` | `active`; `die-linke-berlin` `prepared` |
| Telemetrie Berlin-Wege, 14 Tage | **keine Zeile** |

**Abweichung zur Freigabevorlage:** Die Vorlage nahm `rp-be-landesregierung` als Google-Weg mit `needs_review/manual` an.
Real läuft er seit 02.10. als Portal-Senatskette (`html`) und ist bereits `healthy/auto`, hat aber nie Erfolg gemeldet.
Folge: Die generierten Aktivierungs-SQL-Dateien `20260726_berlin_aktivierung_b2_stufe*.sql` (Voraussetzung `needs_review→healthy`,
Stufe 1) sind für diesen Weg **nicht anzuwenden**. Nötig ist allein die Umstellung unten.

## 2 · Der Schritt (eine Zeile, eine Transaktion)

`supabase/seeds/20261208_berlin_lpd_feed_umstellung.sql`: `rp-be-landesregierung` → `method rss`,
`url …/presse/pressemitteilungen/index/feed?page=1`, Parser-Metadatum `berlin-lpd-feed-v1`. Status/Modus bleiben.
Vorbedingung bricht ab, wenn der Ist-Stand nicht exakt dem belegten entspricht; Nachbedingung prüft das Ergebnis.
Rollback: `20261208_berlin_lpd_feed_umstellung_rollback.sql` (stellt den belegten Vorzustand her, nichts gelöscht).
Test: `scripts/berlin-lpd-feed-umstellung-sql-test.js`.

## 3 · Vorab zu klären (warum bisher keine Telemetrie?)

Berliner Wege laufen nur mit Landesmodul-Gate: Flag `HELMUT_LANDESMODULE=berlin` **und** ein Profil mit berechtigtem
Berliner Landesmandat (`landesmodul-mandatsgate`). Ohne beides erzeugt auch die Umstellung **keine** Dokumente.
Lesend zu prüfen vor/nach dem Schritt: Worker-Umgebung (nur Variablenname/Wert des Flags, keine Secrets) und mindestens ein
berechtigtes Berliner Profil. Fehlt es, ist das eine eigene Freigabe (Feature-Flag, `CLAUDE.md` §5).

## 4 · Lesende Abnahme danach

1. Nach dem nächsten Quellenlauf: `source_crawl_telemetry` für den Weg (`status`, `created_at`), `error_streak = 0`,
   `last_success_at` gesetzt.
2. Rohdokumente der letzten 24 h mit Host `www.berlin.de` und Pfad `/sen/` oder `/rbmskzl/` (gezählt, LIMIT, keine Volltexte).
3. An 3 aufeinanderfolgenden Tagen mindestens ein Dokument je Werktag; Alter des jüngsten Dokuments < 2 Tage.
4. Kein Treffer außerhalb `/sen/` und `/rbmskzl/` (Pfadfilter greift).

## 5 · Rückweg

Rollback-SQL ausführen. Keine Datenlöschung nötig; bereits gelesene Rohdokumente bleiben als Belege bestehen.
