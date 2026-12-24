# Hier weitermachen

**Stand:** 24.12.2026, 23:55 Uhr Berlin. Erste Seite und zentrale Übergabequelle für jede Person und jede KI, unabhängig vom verwendeten KI-Werkzeug.

**Arbeitsbeginn:** Zuerst diese Datei lesen und den tatsächlichen Git-Status prüfen (Branch/HEAD, Index, Arbeitsbaum, unversionierte und ignorierte Dateien, Worktrees, relevante offene PRs, laufende Arbeit). Danach [AGENTS.md](../AGENTS.md) und [CLAUDE.md](../CLAUDE.md) sowie passend zur Aufgabe [Stand](CURRENT_STATE.md), [Architektur](ARCHITECTURE.md) oder [Produkt](START_HERE.md) lesen. `docs/betrieb/` und `docs/archive/` sind Belege: nur gezielt suchen, nicht komplett lesen. Befehle und Übergabeschritte: [Mac-Arbeitsablauf](betrieb/mac-arbeitsablauf-20261128.md).

## Aktueller Arbeitsstand / Übergabe

- **Letzter bekannter Stand:** 24.12.2026, 23:55 Uhr Berlin. `main` auf `9aa72d09`; zuletzt gemergt: [#1837](https://github.com/ernisch/helmut-pilot/pull/1837), [#1838](https://github.com/ernisch/helmut-pilot/pull/1838), [#1839](https://github.com/ernisch/helmut-pilot/pull/1839), [#1840](https://github.com/ernisch/helmut-pilot/pull/1840), [#1841](https://github.com/ernisch/helmut-pilot/pull/1841), [#1842](https://github.com/ernisch/helmut-pilot/pull/1842), [#1804](https://github.com/ernisch/helmut-pilot/pull/1804). Live: App/Worker `78f7c126` seit 24.12. 22:40 Uhr, Website `6ec76fef`. Arbeitsbranch `orchestrator/helmut-fixes/health-watch-ursachen-20261224` (von `9aa72d09`); Fixes und Belege: [Health-Watch-Ursachen](betrieb/health-watch-ursachen-20261224.md).
- **Branches / offene PRs:** offene Draft-PRs [#1829](https://github.com/ernisch/helmut-pilot/pull/1829) (Node 26, conflicting), [#1774](https://github.com/ernisch/helmut-pilot/pull/1774) und [#1678](https://github.com/ernisch/helmut-pilot/pull/1678) (laut PR auf Betreiberwunsch offen). Fremde Branches/PRs nur auf Auftrag ändern.
- **Lokale Reste:** Hauptcheckout `/Volumes/External/Helmut` ohne versionierte Änderungen; untracked `.claude/` und `telegram-texte/` (Worktree des gemergten PR #1837, Branch `claude/testreparaturen-mac-20261224`; nicht ändern oder löschen). Weitere Worktrees siehe `git worktree list`.
- **Letzte Prüfbelege:** Kundenansicht #1831/#1832 live; am Morgen des 25.12. prüfen. DIP-PDF-Text-Fix #1841 wirkt seit 22:40 Uhr: seitdem kein neuer `schema-leer:warum_wichtig`-Endfehler und keine neue `unbekannt`-Reservierung; positiver Prompt-Nachweis für DIP-Drucksache steht aus. 23:12/23:42 Uhr Health Watch weiter mit `analyse-ausgang-ungeklaert`, `auftraege-terminal-offen`, `warteschlange-kritisch`; Supabase-Watch seit 17.12. `speicherzusage-nahe-grenze`. Aktueller PR behebt die Klassifikation (Altbestand/extern/gesperrt/verworfen getrennt sichtbar, echte neue Fehler weiter kritisch), die 800-Zeichen-Ursache der Schema-Ablehnungen und den hib-Doppelbindungsfall; Details, Zahlen und Rückweg im [Beleg](betrieb/health-watch-ursachen-20261224.md). Lokal gezielt grün: `health-watch-test.js`, `warteschlangenwache-vertrag-test.js`, `understanding-textgrenzen-test.js`, `understanding-schema-diagnose-test.js`, `understanding-rueckstellung-vorgang-test.js`, `motor-health-test.js`, `health-report-route-test.js`, `understanding-einzelvorgang-test.js`; `health-watch-alarm-test.js` scheitert lokal unter Node 26 vorbestehend im Terminal-Test (CI nutzt Node 22).
- **Blocker / Betreiberentscheidungen:** `speicherzusage-nahe-grenze` (Committed_AS 2,376/2,036 GiB, `/data` nur 325 MiB frei) braucht Freigabe für Retention-Bereinigung und/oder Compute-Wechsel Small→Medium (Vorschlag mit Umfang/Wirkung/Kosten/Nachkontrolle/Rückweg im [Beleg](betrieb/health-watch-ursachen-20261224.md)). Drei gesperrte `unbekannt`-Fälle, 15 gesperrte Vorgänge und der falsche hib-Alt-Link brauchen Betreiberfreigabe; Quellenlücken 1a–1h (Rechte/Quellen, 1d/1d2/1e/1f/1h) ebenfalls. Offen außerdem: Vertrag/Datenschutz ([recht/](recht/)), erster Pilotkunde nur nach Freigabe, Draft-PRs #1829/#1774/#1678.
- **Nächster konkreter Schritt:** Nach Merge und regulärer Hetzner-Übernahme Health-Watch, Queue-Status und Supabase-Watch rein lesend prüfen und den positiven DIP-Prompt-Nachweis beim nächsten regulären DIP-Lauf führen. Danach Betreiberentscheidungen zu Speicher/Disk, gesperrten Fällen und Quellenlücken einholen; am Morgen des 25.12. Kundenansicht und Telegram-Störungsmeldungen prüfen. Vor jeder Übernahme zuerst diese Datei lesen und den Git-Status prüfen.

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
