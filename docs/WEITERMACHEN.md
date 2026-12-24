# Hier weitermachen

**Stand:** 24.12.2026, 23:08 Uhr Berlin. Erste Seite und zentrale Übergabequelle für jede Person und jede KI, unabhängig vom verwendeten KI-Werkzeug.

**Arbeitsbeginn:** Zuerst diese Datei lesen und den tatsächlichen Git-Status prüfen (Branch/HEAD, Index, Arbeitsbaum, unversionierte und ignorierte Dateien, Worktrees, relevante offene PRs, laufende Arbeit). Danach [AGENTS.md](../AGENTS.md) und [CLAUDE.md](../CLAUDE.md) sowie passend zur Aufgabe [Stand](CURRENT_STATE.md), [Architektur](ARCHITECTURE.md) oder [Produkt](START_HERE.md) lesen. `docs/betrieb/` und `docs/archive/` sind Belege: nur gezielt suchen, nicht komplett lesen. Befehle und Übergabeschritte: [Mac-Arbeitsablauf](betrieb/mac-arbeitsablauf-20261128.md).

## Aktueller Arbeitsstand / Übergabe

- **Letzter bekannter Stand:** 24.12.2026, 23:08 Uhr Berlin. `main` auf `944bf136`; zuletzt gemergt: [#1837](https://github.com/ernisch/helmut-pilot/pull/1837) (Tests, 21:31), [#1838](https://github.com/ernisch/helmut-pilot/pull/1838) (Regeln werkzeugneutral, 21:37), [#1839](https://github.com/ernisch/helmut-pilot/pull/1839) (Health-Watch-Befunde, 21:51), [#1840](https://github.com/ernisch/helmut-pilot/pull/1840) (Übergabe-Doku), [#1841](https://github.com/ernisch/helmut-pilot/pull/1841) (DIP-PDF-Text im Analyse-Prompt, 22:25), [#1842](https://github.com/ernisch/helmut-pilot/pull/1842) (Übergabe-Doku), [#1804](https://github.com/ernisch/helmut-pilot/pull/1804) (Doku-Übernahme, 23:03; reine Doku: `docs/WEITERMACHEN.md` und `docs/betrieb/gesamtabnahme-20261222.md`; Kernkorrektur bereits über [#1833](https://github.com/ernisch/helmut-pilot/pull/1833)/[#1836](https://github.com/ernisch/helmut-pilot/pull/1836) in `main`). Live: [#1831](https://github.com/ernisch/helmut-pilot/pull/1831)–[#1836](https://github.com/ernisch/helmut-pilot/pull/1836) (Kundenansicht nur Stand, Telegram-Störungsmeldungen, Artikelfehler); App und Worker `78f7c126` seit 24.12. 22:40 Uhr, Website unverändert `6ec76fef`. Reine Doku-PRs ändern nur Doku; ihr Merge-Commit steht in der Git-Historie, kein rekursiver Folge-PR.
- **Branches / offene PRs:** offene Draft-PRs [#1829](https://github.com/ernisch/helmut-pilot/pull/1829) (Node 26, conflicting), [#1774](https://github.com/ernisch/helmut-pilot/pull/1774) (OP 01 SSD-Restore, laut PR auf Betreiberwunsch offen), [#1678](https://github.com/ernisch/helmut-pilot/pull/1678) (OP 02 Serverprotokolle, laut PR auf Betreiberwunsch offen). Dieser Doku-PR synchronisiert nur den Übergabestand. Fremde Branches/PRs nur auf Auftrag ändern.
- **Lokale Reste:** Hauptcheckout `/Volumes/External/Helmut` ohne versionierte Änderungen; untracked `.claude/` und `telegram-texte/`. `telegram-texte/` ist ein Worktree des gemergten PR #1837 (Branch `claude/testreparaturen-mac-20261224`, Remote-Branch entfernt); nicht ändern oder löschen. Weitere vorhandene Worktrees siehe `git worktree list`.
- **Letzte Prüfbelege:** Quellenkorrekturen [#1835](https://github.com/ernisch/helmut-pilot/pull/1835)/[#1836](https://github.com/ernisch/helmut-pilot/pull/1836) lokal an 15 von 15 Fällen nachgestellt, live seit 24.12. 19:25/19:42/19:55 Uhr ([Nachtrag 24.12. (2)](betrieb/quellen-ursachen-20261222.md#nachtrag-24122026-2-übrige-artikelfehler)). Die zwei wartenden DIP-Textfälle sind versorgt (`originaltexte.nachlesen`, PDF-Belege 20:15/20:31 Uhr Berlin, 1.026–2.878 Zeichen); die drei Aufträge endeten 20:46/21:01/22:00 Uhr in `modellantwort-verworfen [schema-leer:warum_wichtig]`, keiner wartet mehr auf `themenpruefung-wartet-auf-text`. Ursache: `brauchtInhalt` hielt DIP-Metadaten für Inhalt, der gespeicherte PDF-Text erreichte den Prompt nicht; Fix PR [#1841](https://github.com/ernisch/helmut-pilot/pull/1841), lokal 32/32 Anschluss- und 50/50 Queue-Tests grün. Übernahme 24.12. 22:40 Uhr Berlin bestätigt; regulärer Quellenlauf 22:45 Uhr `success` (3 verarbeitet, 0 Fehler, 3 vertagt), aber nur `source_fetch` und kein `document_understanding`. Seit Übernahme 0 neue `schema-leer:warum_wichtig`-Endfehler (letzter 22:00 Uhr) und 0 neue `unbekannt`-Reservierungen (letzte 21:30 Uhr, u. a. `vg-sammelübersicht-20261216-3a0dcd-3`); positiver Prompt-Nachweis für DIP-PDF-Text steht noch aus. Health-Watch 22:42 Uhr: `analyse-ausgang-ungeklaert`, `auftraege-terminal-offen`, `warteschlange-kritisch` aktiv, `quellenlauf-abschluss-offen` nicht mehr; Telegram letzte Zustellung 22:12 Uhr (vier Befunde), 22:42 Uhr keine neue Zustellung; Supabase-Watch meldet 22:48 Uhr weiter `speicherzusage-nahe-grenze`. Kundenansicht #1831/#1832 live, am Morgen des 25.12. prüfen. Doku-Prüfung PR #1842: `git diff --check` sauber, Prüfplan `mode=docs`, `node scripts/lokal.js -- node scripts/ci-pruefplan-test.js` 130/130 grün. PR #1804: Rebase auf `80c2f86d`, lokal `health-watch-test.js` 26/26, `briefing-fenster-checkpoint-test.js` 16/16, `current-state-groesse-test.js` 4/4, `ci-pruefplan-test.js` 130/130 grün, `git diff --check` sauber; Pflichtchecks am Kopf `2dc701de` grün; Merge `944bf136` am 24.12. 23:03 Uhr Berlin. Doku-Prüfung dieses PRs: `git diff --check` sauber, Prüfplan `mode=docs`, `ci-pruefplan-test.js` 130/130 grün.
- **Blocker / Betreiberentscheidungen:** Quellenprobleme und fehlende Rechte siehe Tabelle 1a–1h (u. a. Medienrechte 1d2, fehlende Quellen 1e, Berliner PARDOK-Schlüssel 1f, 15 gesperrte Vorgänge 1h). Die drei gesperrten Fälle (drei `unbekannt`-Reservierungen und gescheiterte Aufträge) sowie Rechte- und Vertragsentscheidungen brauchen den Betreiber. Offen außerdem: Vertrag/Datenschutz (Entwürfe in [recht/](recht/), Prüfung und Unterschrift fehlen), erster Pilotkunde nur nach Betreiberfreigabe, Entscheidung zu den offenen Draft-PRs [#1829](https://github.com/ernisch/helmut-pilot/pull/1829), [#1774](https://github.com/ernisch/helmut-pilot/pull/1774), [#1678](https://github.com/ernisch/helmut-pilot/pull/1678).
- **Nächster konkreter Schritt:** Beim nächsten regulären Quellenlauf mit passender DIP-Drucksache lesend prüfen, ob die DIP-Drucksache mit gespeichertem PDF-Beleg verarbeitet wird und den Text im Analyse-Prompt erhält (kein neuer `schema-leer:warum_wichtig`-Fall, keine neue `unbekannt`-Reservierung zu `vg-sammelübersicht-20261216-3a0dcd`); die positive Wirkungsprüfung steht aus. Am Morgen des 25.12. die Kundenansicht „Stand“ und die Telegram-Störungsmeldungen lesend prüfen; danach Quellenlücken 1a–1h nach Tabelle bearbeiten. Die drei gesperrten Fälle und Rechte-/Vertragsentscheidungen brauchen den Betreiber. Vor jeder Übernahme zuerst diese Datei lesen und den Git-Status prüfen.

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
