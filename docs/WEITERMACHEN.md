# Hier weitermachen

**Stand:** 25.12.2026, 14:53 Uhr Berlin. Erste Seite und zentrale Übergabequelle für jede Person und jede KI, unabhängig vom verwendeten KI-Werkzeug.

**Arbeitsbeginn:** Zuerst diese Datei lesen und den tatsächlichen Git-Status prüfen (Branch/HEAD, Index, Arbeitsbaum, unversionierte und ignorierte Dateien, Worktrees, relevante offene PRs, laufende Arbeit). Danach [AGENTS.md](../AGENTS.md) und [CLAUDE.md](../CLAUDE.md) sowie passend zur Aufgabe [Stand](CURRENT_STATE.md), [Architektur](ARCHITECTURE.md) oder [Produkt](START_HERE.md) lesen. `docs/betrieb/` und `docs/archive/` sind Belege: nur gezielt suchen, nicht komplett lesen. Befehle und Übergabeschritte: [Mac-Arbeitsablauf](betrieb/mac-arbeitsablauf-20261128.md).

## Aktueller Arbeitsstand / Übergabe

- **Letzter bekannter Stand:** 25.12.2026, 01:27 Uhr Berlin. `main` auf `91265310` ([#1846](https://github.com/ernisch/helmut-pilot/pull/1846) Übergabe-Verifikation); gemergt zuvor: [#1844](https://github.com/ernisch/helmut-pilot/pull/1844) (Health-Watch-Klassifikation, Schema-Grenze, hib-Doppelbindung; 25.12. 00:15 Uhr), [#1845](https://github.com/ernisch/helmut-pilot/pull/1845) (Quellenautomatik-Altlast; 00:56 Uhr). Live: App seit 01:10:39 Uhr und Worker seit 01:10:24 Uhr auf `f7eaffae`, Website unverändert `6ec76fef`. Belege: [Health-Watch-Ursachen](betrieb/health-watch-ursachen-20261224.md).
- **Branches / offene PRs:** offene Draft-PRs [#1829](https://github.com/ernisch/helmut-pilot/pull/1829) (Node 26, conflicting), [#1774](https://github.com/ernisch/helmut-pilot/pull/1774) und [#1678](https://github.com/ernisch/helmut-pilot/pull/1678) (laut PR auf Betreiberwunsch offen). Fremde Branches/PRs nur auf Auftrag ändern. Arbeitsbranch Terminal-Testfix: `orchestrator/health-watch-test/root` (Basis `91265310`).
- **Speicher-Retention (PR [#1848](https://github.com/ernisch/helmut-pilot/pull/1848) am 25.12.2026 an Kopf `8ce41b9f` gemergt, Merge-Commit `2aa9297a`; Basis `0abf5c00`, Code-Stand `1fb053b6`):** dauerhafte Retention nach den Betreiberzielregeln vom 25.12. (Technik/Aufträge 14 Tage, Zwischenspeicher/Fehler 7 Tage, Rohdokumente/Briefings/belegt abgeschlossene Vorgänge 30 Tage, aktive Vorgänge unbegrenzt, Quellenbelege geschützt, Kostenbelege 365 Tage). Neue additive Migration `20261225120000_speicher_retention.sql` mit Trockenlauf-Default, atomaren 500er-Batches und Schutzinvarianten; Sicherheitsabnahme eingearbeitet: globale Advisory-Sperre + kurze Tabellen-SHARE-/FK-Sperren gegen Phantom-Inserts, Kandidaten `FOR UPDATE SKIP LOCKED`, Invarianten/Zielzeilenbedingungen erneut direkt im DELETE/UPDATE, `matching_results` in Schutzliste/Metadaten/Doku, bestehende `helmut_jobs_bereinigen` mit direkter Zielzeilenbedingung. KO-Familien und -Relationskomponenten werden vor der Batchgrenze vollständig gebildet und nie zerschnitten (letzte Komponente darf die Grenze überschreiten; auch max_zeilen=1); getrennte Kandidaten-/Löschzählung verhindert stilles „0 = fertig", Lauf-Test ergänzt. `helmut_jobs_bereinigen` mit direkter Status-/Fristbedingung im DELETE und `FOR UPDATE SKIP LOCKED`; Rollback stellt die frühere Fassung wieder her. Regulärer Abschluss `helmut_vorgang_abschliessen`/`POST /api/admin/vorgang-abschliessen` nur mit aktueller Zeit, atomar gegen Reservierungen gesperrt; Rückdatierung nur über ausdrückliches `helmut_vorgang_abschluss_korrigieren`/`POST /api/admin/vorgang-abschluss-korrigieren` mit Pflicht-Begründung/Auditfeldern (vier additive Spalten; nicht angewendet). Orchestrierung/Worker-Automatik nur im Nachtfenster 01:30–04:00 Berlin mit Default AUS (`HELMUT_RETENTION_AUTO` + `HELMUT_RETENTION_EXECUTE`, Env-Inventar korrigiert), Budgetgrenze an Fenster-/Quellen-Slotgrenze samt RPC-Timeout; nur nachweisliche Timeouts am Budgetende sind Teil-Stopp, SQL-/sonstige Fehler werden geworfen/gemeldet. Frühere Review-Befunde (Artikel-Fingerabdrücke, BT-Konfliktstände) bleiben erhalten. Lokal: DB-Test 59/59, Mehrsitzungs-/Konkurrenztest auf vollständigem Schema 31/31 (inkl. paralleler Status-/Friständerung an `helmut_jobs`), Orchestrator 42/42, Retention 41/41, Metadaten 6/6, Env-Inventar 38/38, Migrationen 161/161, `pilot-paketerholung --ki simuliert` 26/26 am Stand `a2124a88` (Beleg `2026-12-25T15-16-11-441Z`), Speichermessung final (Bereinigung 14,0 s; DB 133,21 → 130,85 MiB nach VACUUM; 90 Tage stabil ±0,7 %). Beide PostgreSQL-Suiten sind jetzt fail-closed (`HELMUT_REQUIRE_PG=1`, isolierter PG-Dienst) im bestehenden Required-Check `Syntax + Offline-Suiten` eingebunden; der volle Schematest nutzt im CI ohne pgvector einen jsonb-Stub und wendet Schema/Migrationen unter Rolle `postgres` an (CI-Superuser `helmut`). Belege/Risiken/Aktivierungsplan im [Beleg](betrieb/speicher-retention-20261225.md). **Aktivierungsstand:** Betreiberfreigabe erteilt; Aktivierung nach Plan angelaufen, main-Push-Lauf `2aa9297a` extern am ECR-Registry-Rate-Limit im Morgen-Job gescheitert (Browser grün, Syntax dadurch blockiert); frischer main-Lauf über diesen Doku-Stand wird abgewartet, keine Bereinigung vorher aktiviert. CI-Hinweis: frühere Läufe am Branch scheiterten extern an PostgreSQL-Container-Start-Race bzw. ECR-/Docker-Hub-Rate-Limit (`toomanyrequests`) vor den Offline-Suiten; `Browser-/Mobile-Smoke` und `Produktionsnaher Morgen` waren an den geprüften Köpfen grün, der Offline-Vollauf zuvor 113/114 (nur `env-inventar-test` fehlend, behoben). Kein Merge/Deploy/Aktivierung. Nächster Schritt: Pflicht-CI am neuen Kopf beobachten, unabhängige Abnahme der Sicherheits-Korrekturen und Betreiberfreigabe für Migration, Sicherung, Production-Trockenlauf.
- **Lokale Reste:** Hauptcheckout `/Volumes/External/Helmut` ohne versionierte Änderungen; untracked `.claude/` und `telegram-texte/` (Worktree des gemergten PR #1837, Branch `claude/testreparaturen-mac-20261224`; nicht ändern oder löschen). Weitere Worktrees siehe `git worktree list`.
- **Letzte Prüfbelege:** Health Watch 25.12. 01:12 Uhr: `betrieb in Ordnung.` (vorherige drei Befunde und `quellenlauf-veraltet` weg). Regulärer Quellenlauf `cron-crawl-20261225000001-il66m` 04:03 Uhr UTC = 01:04 Uhr Berlin `success` (29 verarbeitet, 0 Fehler, 2 vertagt); App/Worker-Übernahme und Rückweg `6c05ad4f` im Journal bestätigt. Live-Queue über die Anwendungsklasse: `zustand=gruen`, 0 aktuelle Endfehler, 0 aktuelle Blockierte, sichtbar 2.575 historische Endfehler, 665 historische Blockierte, 12 externe Rechtefälle, 2 Nur-Titel; CAS `ausgaenge`: 339 gesamt, 0 aktuell, 43 Altbestand, 296 verworfen. Supabase-Watch 01:13 Uhr weiter `speicherzusage-nahe-grenze`. PR #1844/#1845: beide Pflichtchecks am exakten Kopf grün; PR-#1845-Neulauf wegen externem Docker-Registry-429 nötig. Lokal gezielt grün: health-watch 28/28, Warteschlangenwache 80/80, motor-health 69/69, health-report-route 53/53, understanding-textgrenzen 9/9, understanding-schema-diagnose 101/101, understanding-rueckstellung-vorgang 1/1, quellen-kurzmeldung 6/6, understanding-einzelvorgang 49/49, artikelkontext-eingabebindung 29/29, quellen-automatik 29/29. `health-watch-alarm-test.js` 25.12. 01:27 Uhr lokal 22/22 grün unter Node v26.15.1 mit `TERM=dumb` und `TERM=xterm-256color`; Ursache des vorbestehenden Fehlers war `TERM=dumb` (readline-Dumb-Modus ignoriert Strg+E/Strg+U), nicht Node 26. Fix im Arbeitsbranch `orchestrator/health-watch-test/root` (Basis `91265310`) leert den Puffer direkt, Test unverändert. DIP-PDF-Text-Fix #1841 wirkt; positiver Prompt-Nachweis für DIP-Drucksache steht aus. Kundenansicht #1831/#1832 am Morgen des 25.12. prüfen.
- **Blocker / Betreiberentscheidungen:** `speicherzusage-nahe-grenze` (Committed_AS 2,376/2,036 GiB, `/data` nur 325 MiB frei) braucht Freigabe für Retention-Bereinigung und/oder Compute-Wechsel Small→Medium (Vorschlag mit Umfang/Wirkung/Kosten/Nachkontrolle/Rückweg im [Beleg](betrieb/health-watch-ursachen-20261224.md)). Drei gesperrte `unbekannt`-Fälle (DIP-Sammelübersichten), 15 gesperrte Vorgänge und der falsche hib-Alt-Link (`ko-vg-verteidigungsminister-20261214-38737a` am Dokument `rd-c720…def31`) brauchen Betreiberfreigabe; Quellenlücken 1a–1h (Rechte/Quellen, 1d/1d2/1e/1f/1h) ebenfalls. Offen außerdem: Vertrag/Datenschutz ([recht/](recht/)), erster Pilotkunde nur nach Freigabe, Draft-PRs #1829/#1774/#1678.
- **Nächster konkreter Schritt:** Unabhängige Abnahme von Draft-PR [#1848](https://github.com/ernisch/helmut-pilot/pull/1848) und Betreiberentscheidung zum Speicher-Aktivierungsplan ([Beleg](betrieb/speicher-retention-20261225.md)) einholen; außerdem Betreiberentscheidungen zu gesperrten Fällen, hib-Alt-Link und Quellenlücken 1a–1h; am Morgen des 25.12. Kundenansicht, Telegram-Störungsmeldungen und die nächsten regulären Quellenläufe (ohne `quellenlauf-veraltet`) prüfen. Vor jeder Übernahme zuerst diese Datei lesen und den Git-Status prüfen.

## Ziel

HELMUT fertig bekommen: eine verlässliche tägliche Ausgabe (Lage, Radar, Briefing) und danach der
erste zahlende Kunde. Ein Zieldatum hat der Betreiber noch nicht genannt.
**Höchste Priorität (Betreiber, 23.12.2026), so schnell wie möglich:** Quellen fehlerfrei auslesen und
jeden Tag ein Briefing mit Inhalt ausgeben. Messbar heißt das: jede erlaubte Quelle wird gelesen oder
ihr Ausfall benannt, und jede Ausgabe hat belegten Inhalt, wenn es Passendes gibt. Erfunden wird nichts.

Mock100 ist bestanden. Vercel ist außer Betrieb, alles läuft auf Hetzner.

## Nächste Schritte, in dieser Reihenfolge

### 1. Quellenprobleme lösen (jetzt)

Ursachen beheben statt Einzelfälle nachtragen. Zuerst lesend prüfen, was davon noch gilt.

| Nr. | Offen | Beleg |
|---|---|---|
| 1a | Briefing am 23.12. erstmals seit Tagen mit neuen Informationen (3 neue, 13 weitere relevante, ohne Handlungsbedarf; lesend geprüft, Anzeige in der App nicht gesehen). Offen: 8 benannte Informationslücken und 16 Artikellücken im Paket. Sieben gute Tage ab hier zählen. | [Kundenausgabe](betrieb/kundenausgabe-20261222.md) |
| 1b | Alte Aufträge überschrieben Ergebnisse von Bundestagssitzungen. Korrektur live seit 23.12. 03:12 Uhr; kein neuer Fehlerfall, positiver Einzelbeleg fehlt. | [#1819](https://github.com/ernisch/helmut-pilot/pull/1819) · [Befund](betrieb/health-watch-erste-meldung-20261224.md) |
| 1c | Zwei gescheiterte Artikel und sieben wartende DIP-Vorgänge. Themenregel ([#1820](https://github.com/ernisch/helmut-pilot/pull/1820)) live seit 22.12. 21:10 Uhr; `befund-ohne-grund` seither nicht neu. | [Ursachen](betrieb/quellen-ursachen-20261222.md) · [Befund](betrieb/health-watch-erste-meldung-20261224.md) |
| 1d | Größte Ursache für fehlende Artikel im Stand 20.12.: keine Freigabe des Herausgebers (90 von 108 geprüften Fällen). Das braucht Rechte oder Ersatzquellen, keinen Code. | [Quellenabgleich](betrieb/quellenoptimierung-20261221.md) |
| 1d2 | Tagesschau und Deutschlandfunk speichern Auszüge, ihre Bedingungen erlauben nur private Nutzung. Betreiber entscheidet über Abschalten. | [Medienrechte](betrieb/medienquellen-rechte-20261223.md) |
| 1e | Keine erlaubten Quellen für Medien, Wahlkreis Niedersachsen, Fachberichte Bildung und Gesundheit. Betreiberentscheidung nötig. | [Ursachen, Grenzen](betrieb/quellen-ursachen-20261222.md#grenzen) |
| 1f | Berliner PARDOK-Testschlüssel läuft laut Antragsentwurf Ende Dezember 2026 aus. Prüfen, ob er noch gebraucht wird. Antrag nicht versendet. | [Entwurf](betrieb/berlin-pardok-apikey-anfrage-20261130.md) |
| 1g | Kurzmeldungen des Bundestags (hib) bekamen nachts einen zweiten, schwächeren Eintrag aus dem Feedauszug (8 von 578 Quellen in sieben Tagen doppelt, sechs davon hib). Korrektur live seit 23.12. 08:10 Uhr; 48 von 49 neuen hib-Dokumenten mit einem Vorgang, ein Mehrfachfall offen. Vorhandene Doppelte bleiben. | [#1825](https://github.com/ernisch/helmut-pilot/pull/1825) · [Befund](betrieb/health-watch-erste-meldung-20261224.md) |
| 1h | Artikelfehler: Sammelvorgänge ([#1835](https://github.com/ernisch/helmut-pilot/pull/1835)) und die übrigen Ursachen sind korrigiert, drei Tage lokal nachgestellt (15 von 15 Fällen, vorher 1). Live seit 24.12. 19:25/19:42/19:55 Uhr; `quellenstand-nicht-bestaetigt` seither nicht neu. Die zwei Text-Wartefälle sind versorgt (`originaltexte.nachlesen`), die drei abgelehnten DIP-Sammelübersichten endeten 20:46/21:01/22:00 Uhr in `schema-leer:warum_wichtig` (Metadatenkopf ohne PDF-Text im Prompt, Fix [#1841](https://github.com/ernisch/helmut-pilot/pull/1841) live seit 22:40 Uhr, Wirkung im ersten regulären DIP-Lauf noch offen). 15 vorher gesperrte Vorgänge bleiben gesperrt, Entsperren braucht den Betreiber. | [Nachtrag 24.12. (2)](betrieb/quellen-ursachen-20261222.md#nachtrag-24122026-2-übrige-artikelfehler) · [Befund](betrieb/health-watch-erste-meldung-20261224.md) |

**Betreiberentscheidung 24.12.** (ersetzt die Aufteilung vom 23.12.): Kunden sehen nur noch den Stand, also wann das
Briefing erstellt wurde. Fehlt das heutige, bleibt das von gestern mit „Stand: gestern“ sichtbar, dazu der Satz, dass
das heutige noch erstellt wird. Gestörte Quellen und fehlende Themen je Kunde stehen in der Verwaltung unter
„Quellen & Versorgung“, beides kurz auch auf der Startseite. Seit 24.12. live (#1831 um 17:10 Uhr, #1832 um 17:55 Uhr), am Morgen des 25.12. prüfen.

**Schickt der Betreiber einen Screenshot einer Telegram-Störungsmeldung:** nach
[dieser Anleitung](betrieb/health-watch-freigabe-20261212.md#wenn-der-betreiber-einen-screenshot-der-meldung-schickt) lösen. Seit 24.12. meldet der Server Störungen per Telegram.
Die erste Meldung nannte vier Befunde (`analyse-ausgang-ungeklaert`, `auftraege-terminal-offen`, `quellenlauf-abschluss-offen`,
`warteschlange-kritisch`); Ursachen und Wirkung der Korrekturen stehen im [Befund](betrieb/health-watch-erste-meldung-20261224.md).

### 2. Sieben Tage lang gute Ausgaben

Bis dahin keine neuen Funktionen.

### 3. Vertrag und Datenschutz

Entwürfe liegen in [`recht/`](recht/), Prüfung und Unterschrift fehlen.

### 4. Erster Pilotkunde

Nur nach Betreiberfreigabe.

## Aufräumen, nebenbei

- Vercel-Reste aus Code, Tests, Workflows und aktuellen Unterlagen entfernen. Nicht blind löschen:
  Code fragt `VERCEL_ENV` noch ab (u. a. `lib/helmut/auth.js`, `lib/helmut/betriebskosten-budget.js`,
  `lib/helmut/dip-resolver-runtime-witness.js`), auf Hetzner ist die Variable gesperrt. Je Stelle prüfen,
  was dort heute gelten soll. Alte Belege bleiben unverändert.
- `hetzner-ci.yml` und `hetzner-native-automation.yml` (zuletzt 27.10. gelaufen) prüfen. Skripte und
  Composite Actions der entfernten Einmal-Workflows können als zweiter Schritt folgen.
- Alte Entwürfe [#1774](https://github.com/ernisch/helmut-pilot/pull/1774), [#1678](https://github.com/ernisch/helmut-pilot/pull/1678) und [#1829](https://github.com/ernisch/helmut-pilot/pull/1829) fertigstellen oder schließen.
- [Liste der technischen Punkte](roadmap/aktuell.md): Zeilen ohne Datum 12.12. oder 23.12. nachprüfen.

## Am Ende jeder Aufgabe

Diese Seite im selben PR wie die Arbeit (bei Unterbrechung sofort) aktualisieren: Erledigtes streichen, Arbeitsstand, betroffenen Branch/Commit, offene Änderungen, Prüfergebnisse, Blocker und nächsten konkreten Schritt eintragen. So formulieren, dass eine andere KI die Arbeit ohne Kenntnis vorheriger Chatverläufe übernehmen kann. Keine langen Berichte oder doppelten Statuslisten; Details in verlinkte Belege auslagern, Seite kompakt halten. Dieselben Dateien nicht parallel bearbeiten.
