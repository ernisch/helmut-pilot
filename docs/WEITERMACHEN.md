# Hier weitermachen

**Stand:** 26.12.2026. Erste Seite und zentrale Übergabequelle für jede Person und jede KI, unabhängig vom verwendeten KI-Werkzeug.

**Arbeitsbeginn:** Zuerst diese Datei lesen und den tatsächlichen Git-Status prüfen (Branch/HEAD, Index, Arbeitsbaum, unversionierte und ignorierte Dateien, Worktrees, relevante offene PRs, laufende Arbeit). Danach [AGENTS.md](../AGENTS.md) und [CLAUDE.md](../CLAUDE.md) sowie passend zur Aufgabe [Stand](CURRENT_STATE.md), [Architektur](ARCHITECTURE.md) oder [Produkt](START_HERE.md) lesen. `docs/betrieb/` und `docs/archive/` sind Belege: nur gezielt suchen, nicht komplett lesen. Befehle und Übergabeschritte: [Mac-Arbeitsablauf](betrieb/mac-arbeitsablauf-20261128.md).

## Aktueller Arbeitsstand / Übergabe

- **Büro: laufender Entwurf bei Tab-Rückkehr (27.12.):** Branch `orchestrator/release-audit/ausgaben-pruefstand-buero-tab-rueckkehr` ab `dba52e3e`. Die vorhandene [Büro-Antwortzeitprüfung](../scripts/office-antwortzeit-ui-test.js) reproduziert den alten Zustandsverlust am echten Vordergrund-Handler mit verzögerter synthetischer Antwort (Exit 1: „Noch kein Entwurf“ statt „Wird vorbereitet“). Der stille Abruf wartet auf die nächste Tab-Rückkehr, wenn ein ausdrücklich angeforderter Entwurf noch läuft. Lokal grün: Antwortzeit 16/16 einschließlich eines POSTs, Sitzungs-/Mandats-/Quellenwechsel und Abbruch mit bewusstem Neuversuch, Büro-Ehrlichkeit 88/88, Lage/Live-Flow 41/41, Tab-UI 143/143, Radar 85/85 und Refresh 10/10. Start-Cache separat. Nächster Schritt ist die unabhängige Abnahme des PR-Kopfs.
- **Health Watch im selben [#1868](https://github.com/ernisch/helmut-pilot/pull/1868):** Original `d4280c40`, konfliktfrei als `a8f04362` übernommen. Bei 1.000 gelieferten Fehlerzeilen bleibt der Queue-Stand ohne Vollständigkeitsnachweis unbekannt. Die zusätzliche leere Quarantäne-Folgeabfrage entfällt, wenn alle angeforderten IDs bestätigt sind. Beide Fälle auf der alten Basis rot, [Health-Watch-Suite](../scripts/health-watch-test.js) kombiniert 31/31 grün, Büro-Antwortzeit erneut 16/16. Primärbeleg 27.12. 01:40 Berlin: 232 fehlgeschlagene Zeilen seit der bestehenden historischen Grenze, einschließlich fachlicher Aussteuerungen. Die 1.000er-Grenze greift in diesem Bestand nicht.
- **Historischer Vercel-500er-Pfad zurückgestellt:** Der [lokale Routenleser](../scripts/synthetik-500-provider-routen.js) setzt die entfernte `vercel.json` voraus. Die öffentliche Diagnose auf Hetzner liefert ohne gebundene Vercel-Identität HTTP 503. Der reguläre Betrieb ist davon unabhängig. Keine Reaktivierung.

- **Live (26.12.2026):** Zuletzt bestätigter App-/Worker-Stand: `b4f0050b453cce0422862d6a8c847b5e8050f746`; Hetzner seit 26.12.2026, 17:55:42 Uhr Berlin; App öffentlich bereit, Speicher bereit. Der reine Doku-Merge bewegt `main` weiter, ändert diesen App-/Worker-Stand aber nicht. [#1863](https://github.com/ernisch/helmut-pilot/pull/1863) (Offene Fraktionszuordnung beim Mandatsstart erhalten) ist live enthalten; [#1864](https://github.com/ernisch/helmut-pilot/pull/1864), [#1865](https://github.com/ernisch/helmut-pilot/pull/1865) und [#1866](https://github.com/ernisch/helmut-pilot/pull/1866) sind gemergt. Künftige Betriebskontrolle am 27.12.: 00:49 und 07:38 Uhr Berlin sowie bestehender 09:00-Bericht; keine reale Ausgabe nach dem Fix bestätigt.
- **Ausgang 26.12.2026:** Lage morgens abgewiesen; Radar-Inhalt 23.12.; Teilbriefing ohne Versandbeleg; Quellenlauf 20:45 Uhr Berlin grün.
- **Bereinigung:** 205.779 alte technische Zeilen einmalig entfernt; keine dauerhafte Aktivierung. [Retention-Beleg](betrieb/speicher-retention-20261225.md) und [Aufbewahrung](betrieb/aufbewahrung-loeschung.md) bleiben die Belege; keine Retention-Automatik aktiviert. [#1859](https://github.com/ernisch/helmut-pilot/pull/1859) ist unabhängig grün und im Wortlaut technisch geprüft, aber nicht gemergt; Produktionsaktivierung bleibt separat.
- **Lokal belegt:** SSD-Ausgabekette inklusive Ausfall, Erholung und simuliert genau einem Versand grün. Die lokalen Aufnahme- und Paket-3-Nachweise (synthetische Bundestagsmandate, Fraktionszuordnung, Mandantentrennung, OP-03-Plan) bleiben synthetisch und keine Produktionsfreigabe: [Paket 3](betrieb/mandatsstart-paket-3-20261226.md), [OP-03-Plan](betrieb/op03-rls-umsetzungsplan-20261212.md), [Regressionsabdeckung](betrieb/regressionsabdeckung-20261226.md). Die grüne lokale Simulation ist keine reale Freigabe für „Sieben Tage lang gute Ausgaben“.
- **Erste Kundenübergabe – offen:** Kein realer Kundenfall und kein zahlender Vertragspartner belegt; die Existenzprüfung in [#1635](https://github.com/ernisch/helmut-pilot/issues/1635) fand keine Supabase-Auth-Nutzer oder Storage-Objekte, vorhandene Konten liegen im App-Auth-Bestand. Reale Aufnahme, Testadresse, Zustellung/Login/Reset/Widerruf und reale Kundenausgabe stehen aus.
  - **Technisch:** Produktive OP-03-Auth-/RLS-Migration und Bestandskonten-/Sitzungswechsel sind nicht umgesetzt; `service_role` umgeht RLS, App-Guards und explizite Mandantenfilter bleiben durchsetzend. Bei realen Profilen Partei **und** Fraktion amtlich belegen; [#1863](https://github.com/ernisch/helmut-pilot/pull/1863) verhindert Ersatzwerte, historische gleichlautende Angaben sind vor Freigabe amtlich zu prüfen. Offene Quellenlücken 1a–1h unten und in [Quellenursachen](betrieb/quellen-ursachen-20261222.md).
  - **Nichttechnisch:** Vertragspartei/Käuferrolle, Preis/Steuer/Rechnung, Rechtsgrundlagen/Art. 9, DSFA/DSB, AVVs und Anbieterdatenflüsse, Quellenrechte, Löschvollzug und dokumentierte Betreiberabnahme fehlen. Entwürfe vom 12.12.2026: [Vertragsakte](recht/verkaufsabnahme-vertrag-20261212.md), [Datenschutzakte](recht/verkaufsabnahme-datenschutz-20261212.md), [Betreiberakte](recht/verkaufsabnahme-betrieb-20261212.md), [Rechtsregister #1211](https://github.com/ernisch/helmut-pilot/issues/1211). Keine rechtliche Freigabe behauptet.
- **Verkaufsvoraussetzungen (Betriebsakte):** sieben echte gute Ausgabetage, erster konkret freigegebener Testkunde inklusive isolierter Zugriffe und rechtliche Entscheidung. Lokale Simulationen, SSD-Ausgabekette und synthetische Aufnahme-/OP-03-Nachweise sind davon getrennt und erfüllen sie nicht ([Betreiberakte](recht/verkaufsabnahme-betrieb-20261212.md)).
- **Datensicherung / Datenbank:** Supabase sichert täglich (Pro, PITR aus); letzter bestätigter nativer Backup 26.12. 09:09 Uhr Berlin (vor der Bereinigung 20:00–20:07), jüngerer noch nicht bestätigt; nur synthetischer Restore geprüft, Produktionsrestore ungeprüft; Supportvorgang SU-614858 offen ([Backup-Runbook](betrieb/backup-restore-runbook.md)). Lesend 26.12. 21:07 Uhr Berlin: 7/90 Clientverbindungen, 0 Storage-Objekte; 21:13:47 Uhr: DB/WAL 952,81/528,00 MiB; beide Migrationen `20261225120000` und `20261225235500` fehlen; keine aktuelle RAM-/Plattenfreimessung bestätigt; vorhandener eingeschränkter Hetzner-SSH weist den Login ab; aus DB-Dateigröße allein kein Upgrade ableiten. Vor DB-Änderung authentischen Wiederherstellungsweg klären; danach getrennt Migration, lesende Vorschau, kleine kontrollierte Schreibprobe je Klasse und erst danach die jeweilige Automatik. Reine Zählung 26.12. 21:20 Uhr Berlin (kein vollständiger Trockenlauf): drei bereits bereinigte Protokollklassen 0; 31.030 erledigte Aufträge (30.795 Folgeeinträge) und 13.795 Rohdokumente (11.500 Folgeanalysen) wären nach den separat geprüften Filtern Kandidaten, keine Freigabe; vollständigen Umfang nach freigebener Migration im Trockenlauf bestätigen ([Aufbewahrung und Löschung](betrieb/aufbewahrung-loeschung.md)).
- **Kosten:** Aktueller KI-Kostenvertrag ([Gelddeckel 29.11.2026](betrieb/gelddeckel-20261129.md)): 2,00 USD je UTC-Tag, 60,00 USD gesamt, 300 Aufrufe/Tag; Supabase-Spend-Cap ist aktiv, ca. 50 EUR brutto im Monat ist Betreiberziel, kein automatisches Limit genau in dieser Höhe; keine bezahlten Sonderläufe aus Entwicklung oder Merge ([Kostenregeln](../CLAUDE.md)).
- **Nicht Pilot-Sperren / zurückgestellt:** [#1774](https://github.com/ernisch/helmut-pilot/pull/1774) (OP 01 SSD-Restore) und [#1678](https://github.com/ernisch/helmut-pilot/pull/1678) (OP 02 Serverprotokolle) sind keine akuten Pilot-Sperren; beide bleiben offen, da ein Merge reguläre Hetzner-Wechsel auslösen kann und der OP-01-Produktivrestore separat freigabepflichtig ist. [#1829](https://github.com/ernisch/helmut-pilot/pull/1829) (Node 26) und unnötige Modernisierung sind ausdrücklich zurückgestellt. Fremde Worktrees und offene PRs nicht ändern.
- **Offene Betreiberentscheidungen (kleinste Liste):** (1) Erste Vertragspartei/Käuferrolle, Preis/Steuer und Vertragsfreigabe; (2) Rechtsgrundlagen/Art. 9, DSFA/DSB, Anbieter-/AVV-Abgleich und Löschzusagen; (3) Freigabe von OP 01/OP 03 (produktiver Restore, Migration/Aktivierung, echter Testzugang) und eines konkreten ersten Mandats mit amtlichen Partei-/Fraktionsbelegen; (4) Umgang mit [#1859](https://github.com/ernisch/helmut-pilot/pull/1859) und dauerhafter Retention-Automatik (bleibt bis Freigabe aus). [#1774](https://github.com/ernisch/helmut-pilot/pull/1774), [#1678](https://github.com/ernisch/helmut-pilot/pull/1678) und [#1829](https://github.com/ernisch/helmut-pilot/pull/1829) sind keine Pilot-Blocker und werden nicht im Rahmen dieser Übergabe gemergt.
- **Nächste reale Nachkontrollen:** künftige Betriebskontrolle am 27.12. um 00:49 und 07:38 Uhr Berlin sowie bestehender 09:00-Bericht; sichtbare Pflichtlücken des konkreten Pilotmandats mit den bestehenden Prüfungen abgleichen. Entscheidungspunkte: siehe offene Betreiberentscheidungen; Quellenlücken 1a–1h unten (Stand 24.12.2026).
- **Historisch:** Frühere Zwischenstände, Paket-2-Details und Release-Branches stehen in der Git-Historie und in den verlinkten Belegen; Vercel ist außer Betrieb. Keine alten Belege umgeschrieben.

## Ziel

HELMUT fertig bekommen: eine verlässliche tägliche Ausgabe (Lage, Radar, Briefing) und danach der
erste zahlende Kunde. Ein Zieldatum hat der Betreiber noch nicht genannt.
**Höchste Priorität (Betreiber, 23.12.2026), so schnell wie möglich:** Quellen fehlerfrei auslesen und
jeden Tag ein Briefing mit Inhalt ausgeben. Messbar heißt das: jede erlaubte Quelle wird gelesen oder
ihr Ausfall benannt, und jede Ausgabe hat belegten Inhalt, wenn es Passendes gibt. Erfunden wird nichts.

Mock100 ist bestanden. Vercel ist außer Betrieb, alles läuft auf Hetzner.

## Nächste Schritte, in dieser Reihenfolge

### 1. Erste Kundenübergabe vorbereiten (jetzt)

Die kleinste Entscheidungsliste oben abarbeiten und die offenen technischen sowie nichttechnischen Nachweise aus den verlinkten Belegen schließen. Erst danach reale Aufnahme; keine Produktionsprobe, keine externen Nachrichten und keine Kundenaktivierung ohne gesonderte Freigabe.

### 2. Quellenprobleme lösen

Ursachen beheben statt Einzelfälle nachtragen. Zuerst lesend prüfen, was davon noch gilt. Stand der folgenden Punkte: 24.12.2026; sichtbare Pflichtlücken des konkreten Pilotmandats mit den bestehenden Prüfungen abgleichen.

| Nr. | Offen | Beleg |
|---|---|---|
| 1a | Briefing am 23.12. erstmals seit Tagen mit neuen Informationen (3 neue, 13 weitere relevante, ohne Handlungsbedarf; lesend geprüft, Anzeige in der App nicht gesehen). Offen: 8 benannte Informationslücken und 16 Artikellücken im Paket. Sieben gute Tage ab hier zählen. | [Kundenausgabe](betrieb/kundenausgabe-20261222.md) |
| 1b | Alte Aufträge überschrieben Ergebnisse von Bundestagssitzungen. Korrektur live seit 23.12. 03:12 Uhr; kein neuer Fehlerfall, positiver Einzelbeleg fehlt. | [#1819](https://github.com/ernisch/helmut-pilot/pull/1819) · [Befund](betrieb/health-watch-erste-meldung-20261224.md) |
| 1c | Zwei gescheiterte Artikel und sieben wartende DIP-Vorgänge. Themenregel ([#1820](https://github.com/ernisch/helmut-pilot/pull/1820)) live seit 22.12. 21:10 Uhr; `befund-ohne-grund` seither nicht neu. | [Ursachen](betrieb/quellen-ursachen-20261222.md) · [Befund](betrieb/health-watch-erste-meldung-20261224.md) |
| 1d | Größte Ursache für fehlende Artikel im Stand 20.12.: keine Freigabe des Herausgebers (90 von 108 geprüften Fällen). Das braucht Rechte oder Ersatzquellen, keinen Code. | [Quellenabgleich](betrieb/quellenoptimierung-20261221.md) |
| 1d2 | Tagesschau und Deutschlandfunk stehen aktuell bereits auf `paused/manual`; kein Abschaltauftrag mehr nötig. Beide Wege sind weiterhin in je einem aktiven Paket als kritisch referenziert. Es gibt keinen gleichwertigen freigegebenen Medienersatz; offene Rechte/Ersatzversorgung bleiben, bei zugesagter Pflichtversorgung Umfang begrenzen oder warten. | [Medienrechte](betrieb/medienquellen-rechte-20261223.md) |
| 1e | Konkret gleichwertige Abdeckung oder Genehmigung fehlt für Medien, Wahlkreis Niedersachsen, Fachberichte Bildung und Gesundheit; amtliche Fachquellen sind bereits nutzbar. Niedersachsen steht auf `paused/manual` ohne aktives Paket. Destatis-Pflegebeleg PD26_444_224 (17.12.) liegt im Produktionsrohbestand, ist Hintergrund und belegt keine vollständige Gesundheitsversorgung; GENESIS-Tabellenzugang offen. Betreiberentscheidung nötig. | [Ursachen, Grenzen](betrieb/quellen-ursachen-20261222.md#grenzen) · [Medienrechte](betrieb/medienquellen-rechte-20261223.md) |
| 1f | Berliner PARDOK-Testschlüssel läuft laut Antragsentwurf Ende Dezember 2026 aus. Prüfen, ob er noch gebraucht wird. Antrag nicht versendet. | [Entwurf](betrieb/berlin-pardok-apikey-anfrage-20261130.md) |
| 1g | Kurzmeldungen des Bundestags (hib) bekamen nachts einen zweiten, schwächeren Eintrag aus dem Feedauszug (8 von 578 Quellen in sieben Tagen doppelt, sechs davon hib). Korrektur live seit 23.12. 08:10 Uhr; 48 von 49 neuen hib-Dokumenten mit einem Vorgang, ein Mehrfachfall offen. Vorhandene Doppelte bleiben. | [#1825](https://github.com/ernisch/helmut-pilot/pull/1825) · [Befund](betrieb/health-watch-erste-meldung-20261224.md) |
| 1h | Artikelfehler: Sammelvorgänge ([#1835](https://github.com/ernisch/helmut-pilot/pull/1835)) und die übrigen Ursachen sind korrigiert, drei Tage lokal nachgestellt (15 von 15 Fällen, vorher 1). Live seit 24.12. 19:25/19:42/19:55 Uhr; `quellenstand-nicht-bestaetigt` seither nicht neu. Die zwei Text-Wartefälle sind versorgt (`originaltexte.nachlesen`), die drei abgelehnten DIP-Sammelübersichten endeten 20:46/21:01/22:00 Uhr in `schema-leer:warum_wichtig` (Metadatenkopf ohne PDF-Text im Prompt, Fix [#1841](https://github.com/ernisch/helmut-pilot/pull/1841) live seit 22:40 Uhr, Wirkung im ersten regulären DIP-Lauf noch offen). 15 vorher gesperrte Vorgänge bleiben gesperrt, Entsperren braucht den Betreiber. | [Nachtrag 24.12. (2)](betrieb/quellen-ursachen-20261222.md#nachtrag-24122026-2-übrige-artikelfehler) · [Befund](betrieb/health-watch-erste-meldung-20261224.md) |

**Katalog- und Quellenstand 26.12.2026 (nur lesend):** Tagesschau und Deutschlandfunk stehen auf `paused/manual`, bleiben aber in je einem aktiven Paket als kritisch referenziert; Niedersachsen steht auf `paused/manual` ohne aktives Paket. Bundespuls ist `needs_review` (ergänzend, `is_critical=false`), DIP `healthy/always_on`. Der amtliche DIP-Abruf vom 26.12. um 01:01 Uhr Berlin ist mit 12 archivierten Fassungen und 12 versionsgleichen Analyseabschlüssen vor 06:45 Uhr belegt; das konkrete Kundenpaket ist separat offen, Bundespuls damit kein eigener Pilot-Blocker. Der amtliche Destatis-Pflegebeleg PD26_444_224 vom 17.12. liegt im Produktionsrohbestand, unabhängig vom offenen GENESIS-Tabellenzugang; er ist Hintergrund, kein neuer Abruf und kein Nachweis der vollständigen Gesundheitsversorgung. Kein neuer Quellen-Fix wurde benötigt; sichtbare Pflichtlücken beim konkreten Pilotmandat morgen mit den bestehenden Prüfungen abgleichen.

**Betreiberentscheidung 24.12.** (ersetzt die Aufteilung vom 23.12.): Kunden sehen nur noch den Stand, also wann das
Briefing erstellt wurde. Fehlt das heutige, bleibt das von gestern mit „Stand: gestern“ sichtbar, dazu der Satz, dass
das heutige noch erstellt wird. Gestörte Quellen und fehlende Themen je Kunde stehen in der Verwaltung unter
„Quellen & Versorgung“, beides kurz auch auf der Startseite. Seit 24.12. live (#1831 um 17:10 Uhr, #1832 um 17:55 Uhr); Wirkung weiter lesend prüfen.

**Schickt der Betreiber einen Screenshot einer Telegram-Störungsmeldung:** nach
[dieser Anleitung](betrieb/health-watch-freigabe-20261212.md#wenn-der-betreiber-einen-screenshot-der-meldung-schickt) lösen. Seit 24.12. meldet der Server Störungen per Telegram.
Die erste Meldung nannte vier Befunde (`analyse-ausgang-ungeklaert`, `auftraege-terminal-offen`, `quellenlauf-abschluss-offen`,
`warteschlange-kritisch`); Ursachen und Wirkung der Korrekturen stehen im [Befund](betrieb/health-watch-erste-meldung-20261224.md).

### 3. Sieben Tage lang gute Ausgaben

Bis dahin keine neuen Funktionen. Es zählen sieben echte gute Ausgabetage; lokale Simulationen und synthetische Läufe sind kein Ersatz.

### 4. Erster Pilotkunde

Nur nach Betreiberfreigabe.

## Aufräumen, nebenbei

- Vercel-Reste aus Code, Tests, Workflows und aktuellen Unterlagen entfernen. Nicht blind löschen:
  Code fragt `VERCEL_ENV` noch ab (u. a. `lib/helmut/auth.js`, `lib/helmut/betriebskosten-budget.js`,
  `lib/helmut/dip-resolver-runtime-witness.js`), auf Hetzner ist die Variable gesperrt. Je Stelle prüfen,
  was dort heute gelten soll. Alte Belege bleiben unverändert.
- `hetzner-ci.yml` und `hetzner-native-automation.yml` (zuletzt 27.10. gelaufen) prüfen. Skripte und
  Composite Actions der entfernten Einmal-Workflows können als zweiter Schritt folgen.
- [Liste der technischen Punkte](roadmap/aktuell.md): Zeilen ohne Datum 12.12. oder 23.12. nachprüfen.

## Am Ende jeder Aufgabe

Diese Seite im selben PR wie die Arbeit (bei Unterbrechung sofort) aktualisieren: Erledigtes streichen, Arbeitsstand, betroffenen Branch/Commit, offene Änderungen, Prüfergebnisse, Blocker und nächsten konkreten Schritt eintragen. So formulieren, dass eine andere KI die Arbeit ohne Kenntnis vorheriger Chatverläufe übernehmen kann. Keine langen Berichte oder doppelten Statuslisten; Details in verlinkte Belege auslagern, Seite kompakt halten. Dieselben Dateien nicht parallel bearbeiten.
