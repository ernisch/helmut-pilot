# Automatik-Blocker: bewusste Schließung ist kein Fehler (30.11.2026)

**Status:** behoben im Code, Tests grün. Belege rein lesend am 30.11.2026, 00:05 Berlin
(Nacht vom 29.11.).

## 1 · Befund

Der Worker startete um 22:30 UTC ein Fenster und danach nicht mehr. Das Gate
`quellen-automatik.pruefe` lieferte `automatik-startfehler`. Der letzte Lauf war
selbst sauber fortsetzbar:

| Feld | Wert |
|---|---|
| Lauf | `cron-crawl-20261129223000-jzkwn` |
| Status | `partial`, `reason: null` |
| zielmenge / processed / deferred / fehlgeschlagen / wiederholt | 212 / 24 / 34 / 74 / 80 (Summe 212) |
| leaseVerloren | 0 |
| `einzelFehlerFortsetzbar` | **true** |

Der Stopp kam aus der Fehlerlesung: 74 Aufträge endeten als `fehlgeschlagen`, davon
überwiegend `nicht-mehr-relevant: altbestand-vor-tagesbetrieb-20261129`. Diese
bewusst geschlossenen Alt-Aufträge tragen `last_seen_window = 2026-11-29` und
galten damit als „terminale Fehler von heute".

Zusätzlich wurden sie in der Laufquittung als `endgueltigFehlgeschlagen` gezählt
(`failed_count = 74`), sodass jeder Lauf mit Aufräumarbeit `partial` wurde.

## 2 · Ursache

Ein und derselbe Zähler bedeutete zwei verschiedene Dinge:

* **echter Fehler** (z. B. `artikel-eingangsfehler`, `payload-ungueltig`, `quellenbedarf-entfallen`)
* **bewusster Abschluss** (Relevanzfenster, Warteschlangen-Obergrenze)

Dadurch sperrte aufgeräumter Altbestand den Tagesbetrieb.

## 3 · Änderung

| Datei | Änderung |
|---|---|
| `lib/helmut/quellen-abschluss.js` | neu: `istGewolltGeschlossen(text)` — enge Liste bewusster Abschlüsse |
| `lib/helmut/scalable-pipeline.js` | eigener Zähler `gewolltGeschlossen`; nicht in `endgueltigFehlgeschlagen` |
| `lib/helmut/worker-betrieb.js` | Phasenabschluss rechnet `gewolltGeschlossen` als vollwertigen Abschluss |
| `lib/helmut/quellen-warteschlangenlauf.js` | Quittung: `processed` umfasst bewusste Abschlüsse, `fehlgeschlagen` nur echte Fehler |
| `lib/helmut/quellen-automatik.js` | Fehlerlesung blendet bewusste Abschlüsse aus (`last_error.not.ilike.…`) |

Kein neuer Datenbankstatus, keine Migration, keine Änderung an Gelddeckel,
Kontingent, Cron oder Env. Die Aufträge bleiben für Nachvollziehbarkeit mit
Status `fehlgeschlagen` und sprechendem `last_error` gespeichert.

## 4 · Abnahme

* `scripts/quellen-gewollt-geschlossen-test.js` (neu): 5 Ausgänge, 16 Klassifikationen, Phasenidentität
* `scripts/quellen-automatik-test.js`: 16/16, inkl. „bewusste Schließung sperrt nicht, echter Fehler schon"
* zusätzlich grün: `quellen-automatik-route-test`, `quellen-automatik-tagesfortsetzung-test`,
  `artikel-abseits-test`, `artikel-tagesrelevanz-test`, `quellen-inhaltsversorgung-queue-test`,
  `jobqueue-vertrag-test`, `worker-queue-quittung-test`, `verstehen-restzeit-test`,
  `worker-mandatsphase-test`

## 5 · Unabhängige Prüfung (eingearbeitet)

| Befund | Umsetzung |
|---|---|
| Filterbedingung war als flache ODER-Liste wirkungslos | jetzt verschachtelt: `or=(last_error.is.null,and(not.ilike A,not.ilike B,not.ilike C))`; ein Test bildet die echte PostgREST-Logik nach |
| `nicht-aufgenommen*` war breiter als der Klassifikator | exakt `nicht-aufgenommen: warteschlangen-obergrenze`; `nicht-aufgenommen: andere-ursache` blockiert nachweislich |
| Queue-Verbraucher kannte den neuen Ausgang nicht | `gewollt-geschlossen` gilt als fertig (keine Zweitzustellung) |

Offen (eigenes Production-GO nötig): der DLQ-Trigger `20261123110000_quellen_dlq.sql`
verbucht jede `source_fetch`-Schließung weiterhin als Quellenfehler. Das ist eine
Migration, kein Code hier.

## 6 · Offen (kein Teil dieser Änderung)

| Befund | Menge | Bedeutung |
|---|---|---|
| `artikel-eingangsfehler: quellenstand-nicht-bestaetigt` | 4 | echter, artikelbezogener Fehler; bleibt sichtbar |
| `verstehen-uebersprungen-dauerhaft` | 9 | Altbestand ohne Budgetfreigabe; bleibt sichtbar |
| wartende Verstehensaufträge | 81 | fällig ab 23:16 UTC; normale Tagesarbeit |
| bewusst geschlossen heute | 382 | zählt ab jetzt nicht mehr als Fehler |

Nächste Schritte bleiben: Terminkatalog (Production-GO), Originalkontingent,
Produktregel „Heute relevant".
