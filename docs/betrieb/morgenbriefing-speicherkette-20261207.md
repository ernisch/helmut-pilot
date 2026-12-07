# Morgenbriefing: Speicherlast der Fensterkette (07.12.2026)

Datum: 07.12.2026, Zeiten Berlin (`Europe/Berlin`).

## Belegter Absturz

- PostgreSQL 17.6 startete um 07:10:40 neu, ohne sauberes Shutdown (harter Kill).
  Keine `error_severity != LOG` zwischen 04:30 und 06:11 UTC.
- Lauf `briefing-morning` begann 07:10:08, `finished_at=null`.
- Letzter erfolgreicher DB-Aufruf 07:10:09: `getBriefingFenstergrundlage`
  (`select=id,user_id,slot,generated_at,briefing:payload->briefing`, ~754 kB).
  Danach 30 s Stille, dann 521 Fehler beim Neustart.
- Der **folgende** Schritt `getBriefingFensterKette` navigierte je Kette-Tiefe mit
  einem weiteren jsonb-`->` durch `payload->vorherigerStand`. Jede Stufe kopierte
  einen kompletten Teilbaum: `vorherigerStand` ca. 18,07 MB unkomprimiert, Stufen
  17,2/16,3/15,5 MB. Kumulativ über 100 MB je Abfrage. Das war der hängende
  Aufruf, der die Instanz in den Speicherdruck trieb. OOM ist Inferenz, kein
  gemessener Fakt.
- Temp ist **nicht** die Ursache: alle Top-Queries mit `temp_w=0`
  (Metrik-Fix `20261206213500_metrics_ein_pass` wirkt).

## Korrektur

- `getBriefingFensterKette` und `getBriefingFensterVorgaenger` lesen die eigene
  Zeile (`id`, `user_id`, `slot`, `payload`) **einmal** begrenzt und laufen den
  eingebetteten Kettenstand (`payload.vorherigerStand`) im Speicher ab. Keine
  wiederholte DB-Tiefennavigation, die pro Tiefe einen Teilbaum kopiert.
- Mandantentrennung bleibt: `id=eq`, `user_id=eq`, `slot=eq`, `assertTenantRows`.
- Aufrufervertrag unverändert (`{ tiefe, erzeugtAm, generatedAt }` bzw. die
  gebundenen Felder). Keine `lage`/`pruefung`-Freigabeänderung: das gelesene
  Payload ist mandanteneigen und gebunden.

## Nachweis

- `briefing-fenster-checkpoint-test.js`: 14/14, inklusive Tiefe-20-Kette mit
  je einem Zeilenlesevorgang (2 Lesevorgänge insgesamt), keine
  `->vorherigerStand`/`stufeN`-URL mehr.
- `morgen-paketnachweis-test.js`: 24/24, `tagespaket-auslieferung-test.js`: 27/27.
- Reale Last nach Merge rein lesend: nächster Morgenlauf ohne 521-Kaskade,
  `finished_at` gesetzt, `temp_written` konstant.
