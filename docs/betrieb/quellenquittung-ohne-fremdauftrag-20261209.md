# Quellenquittung wartet nicht mehr auf fremde Artikelauftraege (09.12.2026)

**Befund (Production, lesend, 08.12.):** 41 Pflichtquellen, alle `source_fetch` erledigt, aber nur 35 bis zum
Redaktionsschluss 05:45 UTC bestaetigt. Alle Abrufe liefen um 00:01–00:03 UTC erfolgreich.
Die sechs Luecken:

| Quelle | Quittung | Ursache |
| --- | --- | --- |
| `bundestag` | 08:45 UTC | Feed in Stundenschleife `artikelabschluss-noch-offen` |
| `bt-fach-finanzen`, `-wirtschaft-energie`, `-gesundheit`, `-tourismus` | 14:15 UTC | dieselbe Schleife (haengende Artikelkontexte `originalinhalt-fehlt` seit 01.12.) |
| `bt-fach-inneres-heimat` | 00:03 UTC, `teilweise` | Dublette ohne erreichbaren kanonischen Stand; am 08.12. nachmittags bereits behoben (Kommentar in `storage.js`) |

**Ursache:** Die Quittung eines Abrufs vertagte sich, solange ein *fremder* kanonischer Artikelauftrag offen war.
Ein haengender Auftrag wird durch Warten nicht fertig; die Quelle war damit von einem einzelnen Dokument abhaengig.
Frueherer Teilfix (Wartezeit auf halbe Restzeit, Ende der Schleife nach der Frist) liess die Quittung trotzdem
hinter dem Redaktionsschluss entstehen.

**Aenderung** (`lib/helmut/scalable-pipeline.js`, Dubletten-Zweig): ein offener kanonischer Artikelauftrag vertagt
den Abruf nie.
- aktiv (`laeuft` / wartend ohne Fehlertext): Quittung sofort, Analyse an den bestehenden Auftrag gebunden
  (`analyse`), Pflichtanalyse bleibt sichtbar offen bis zum Abschluss;
- haengend (wartend mit Fehlertext): Artikel gilt als abgelegt, bleibt in der Warteschlange sichtbar, Zaehler
  `kanonischHaengend` im Ergebnis. Er blockiert keine unabhaengige Quelle.

**Grenze / Risiko:** Haengende Artikelanalysen zaehlen im Morgenfenster nicht mehr gegen die Quelle. Sie bleiben
in Warteschlange und Tagesrueckstand sichtbar; der Morgenstand `kein-bekannter-rueckstand` sagt nichts ueber sie.
Rueckweg: Revert des PR. Keine Migration, kein Flag, keine Kosten-/Cron-Aenderung.

**Pruefung:** `artikel-versionskonflikt-test` 25/25, Bereichs-Regression 121/121. Wirkung: realer Lauf 09.12.
(41/41 bis 06:45 Berlin) siehe Nachtrag in `docs/CURRENT_STATE.md`.
