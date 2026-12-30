# Hier weitermachen

**Stand:** 30.12.2026. Erste Seite und zentrale Übergabequelle für jede Person und jede KI, unabhängig vom verwendeten KI-Werkzeug.

**Arbeitsbeginn:** Zuerst diese Datei lesen und den tatsächlichen Git-Status prüfen (Branch/HEAD, Index, Arbeitsbaum, unversionierte und ignorierte Dateien, Worktrees, relevante offene PRs, laufende Arbeit). Danach [AGENTS.md](../AGENTS.md) und [CLAUDE.md](../CLAUDE.md) sowie passend zur Aufgabe [Stand](CURRENT_STATE.md), [Architektur](ARCHITECTURE.md) oder [Produkt](START_HERE.md) lesen. `docs/betrieb/` und `docs/archive/` sind Belege: nur gezielt suchen, nicht komplett lesen. Befehle und Übergabeschritte: [Mac-Arbeitsablauf](betrieb/mac-arbeitsablauf-20261128.md).

## Aktueller Arbeitsstand / Übergabe

- **Warteschlange: Altfenster mit heutigem Prioritätstag (Health Watch 30.12.):** 5 wartende `document_understanding`-Aufträge mit `freshness_window 2026-12-28T16Z`, `last_seen_window 2026-12-29T16Z`, `quellen_prioritaet_tag`/`payload.morgenplanTag 2026-12-30` und `priority 50` wurden im Pflichtanalysefenster wiederholt beansprucht und mit `analyse-wartet-auf-tagesbetrieb` um 2 Minuten zurückgestellt. Ursache: `aktiviere`/`beruhigeAltbestand` setzten `quellen_prioritaet_tag` auf den heutigen Tag statt auf den Beobachtungstag; der Planfenster-Claim prüfte weder diesen Prioritätstag noch die Morgenpriorität und lieferte den Auftrag an den Handler, der ihn wegen `prioritaetTag !== fenster.slice(0,10)` abwies. Fix auf Branch `orchestrator/helmut-queue-fix/root`, Commit `980be8f3`, [PR #1889](https://github.com/ernisch/helmut-pilot/pull/1889): Claim filtert wie der Handler auf Beobachtungstag, Prioritätstag und Morgenpriorität; `aktiviere`/`beruhigeAltbestand` binden den Prioritätstag an `last_seen_window ?? freshness_window`. Regressionen in `scripts/quellen-claimplanfenster-test.js` und `scripts/quellen-inhaltsversorgung-queue-test.js` (rot gegen Ausgangsstand, grün danach). Lokal grün: `worker-mandatsphase-test` 22/22, `quellen-claimplanfenster-test` 9 Gruppen, `quellen-inhaltsversorgung-queue-test` 52/52, `quellen-pflichtanalyse-20261126-test` 20/20 (SQL-Teil ohne Container übersprungen), `health-watch-alarm-test` 25/25, `health-watch-test` 33/33, `quellen-automatik-test` 42/42. `artikel-warteschlange-datenbank-test` lokal nicht gelaufen (isolierter PostgreSQL/PostgREST-Prüfstand braucht `sandbox-exec`, von der Sitzungssperre verweigert). Offen und nicht ausgeführt: separat freizugebende, guardgesicherte Bereinigung der 5 Produktionszeilen (Vorwerte/Rückweg, kein Merge). Keine Änderung an WP8 (#1888) oder Wartungsmodus (#1887).

- **Brandenburg WP8 (lokaler Schritt, kein Push/PR):** Branch `orchestrator/brandenburg-wp8/root`, Commits `3d19a775` (Titel), `7680d47f`, `4e0afbba83f632252f0bc933e6d744250e5bce77` (Nachweise), `25f73195de27a25adb85afe9097ca8884b158bc7` (Migrationskorrektur/Altzeilen), `6929549bd266d624cb52e1c84bdf551ecb08774b` (reiner SQL-Vertrag/SQL-Fix), `8180231c8b17a922bc0c26ee59f04a69ab243c68` (Titelparser nur direktes Dokumentkind; Lage-/Radar-/Briefing-Grenze), `b3f05e9aa073c289e0eea95b3d9fc5abd36eb3d1` (Default-Namensraum und Titel-Markup ausgeschlossen); Übergabe-Kopf ist der nachfolgende Dokumentations-Commit. Titel optional im WP8-Rohstand/Ausgabe (max. 500 Zeichen) und im Client; `20261212190000` bytegleich zu `main`, Titel als Vorwärtsmigration `20261230120000_brandenburg_wp8_titel.sql` mit Rückweg `rollback_20261230120000_brandenburg_wp8_titel.sql` vorbereitet, nicht angewendet; Signatur, Mandanten-/Hashbindung und Altzeilen ohne `titel` bleiben in JS/SQL erhalten. Die Folgemigration nutzt keinen `jsonb ?`-Operator mehr, sondern unterscheidet fehlendes Feld und JSON-`null`; alte Zeilen werden ohne `titel`-Schlüssel rekonstruiert, neue mit `titel` (Text 1–500 oder `null`). **Reiner SQL-Vertragstest** `scripts/brandenburg-wp8-migration-datenbank-test.js` (vorhandene PG-17.6-Binärdateien aus `.helmut-lokal/prefix/bin`, ephemerer Unix-Socket-Cluster, synthetische `helmut_authz.can_access`-Identität, kein GoTrue/PostgREST/Netz/Modell) **10/10**: Erstinstallation, alter Stand ohne Titel allein, neuer Stand mit Titel allein, beide zusammen als voller gültiger Rückgabesatz mit Originalform/Hash je Zeile, `titel=null`-Neuform, Upgrade, Rückweg, gemischter Bestand fail closed, erneute Folgemigration, Signatur/Rechte und Mandanten-/WP7-/Berlin-Grenze. Einmalabrufnachweis aus `0b21fdb4` wiederverwendet (Client/Ausgabepfad unverändert); Browserlauf der parlamentarischen Produktgruppe auf sauberer lokaler Instanz (Chromium 390/1280) erneut mit WP8-Titel in der Lageansicht. Titelparser wertet nur ein direktes, unqualifiziertes `<Titel>`-Kind des `<Dokument>`-Blocks aus; verschachtelte Urheber-/Dritt-Titel und fremde Namensräume werden ignoriert, leeres plus weiteres Titelfeld sperrt als Dublette. `pruefeExport` weist nicht leeren Default-Namensraum (`xmlns="…"`, auch auf Export/Vorgang/Dokument geerbt) und Kind-Markup/Kommentare in `<Titel>` als Strukturfehler ab; maskierte XML-Zeichen und Direkttext bleiben erhalten, DTD nur lexikalisch. WP8 trägt nur zur Lage bei (`lageBriefing.parlamentsKontext`); Radar und Briefing haben keinen WP8-Beitrag, keine zusätzliche Karte und keinen eigenen Abruf, die Grenze ist dokumentiert; ein vorhandener Lage-Verweis wäre später der kleinste duplikatfreie Anschluss. SQL-Delta `b0d62e6b` unverändert (Blobs `20261212190000`, `20261230120000`, `rollback_20261230120000` identisch). Freigabe-/Rückweg: vor SQL-Rückweg auf den alten Leser Quelle bzw. WP8-Quellenauftrag geordnet deaktivieren; ein Mischbestand aus Alt-/Titelzeilen sperrt danach mit dem Altleser fail closed bis zum erneuten Upgrade (vorübergehende Einschränkung, keine Zeilenmanipulation). Tagesatomarität über Tagesmanifest-PK `main-quellenplan-<Berliner Tag>`, `helmut_quellenplan_cursor_cas` und `helmut_jobs_idem_uidx` statt UTC-Quotenfenster. Nachweise: `brandenburg-wp8-migration-datenbank-test` 10/10, `brandenburg-wp8-serienstand-test` 20/20, `landesfakten-abruf-test` 2/2 Gruppen, `parlamentsbelege-produkt-test` 37/37, `migrations-organisation-test` 170/170, `offline-suite-auswahl-test` 24/24, `bereichsauswahl-test` 42/42, `source-demand` 72/72, `quellen-planungsrest` 8/8, `quellen-automatik` 42/42, `quellen-arbeitsfenster` 36/36 (nur Quotenfenster, kein WP8-Tagesbeleg), `jobqueue-vertrag` 119/119. Lösch-Nachweisgrenze und Details: [offene Originalwege](betrieb/offene-originalwege-20261212.md). Produktionsbefund 29.12. 23:42 Berlin: Katalog `needs_review`/`manual`, `20261212190000` nicht im Journal, öffentlicher/interner Leser fehlen. Offen: Rechte-/Katalogfreigabe, Produktionsanwendung der Migrationsfolge (`20261212190000`, dann `20261230120000`) und unabhängige Sol-Abnahme; keine Produktionsmutation/Katalogaktivierung/Kundenfreischaltung/Modellaufrufe.
- **Lokale Nachprüfung #1885:** Draft bleibt auf `bbaeba29662e1aa8968d971746e74c1ba553bfb4`; der getrennte Branch `orchestrator/neuer-autonomer-betreibe/lokal-nachpruefung` behebt den irreführenden Bereitschaftstext bei unlesbarem Paket und verwendet im Worker dieselbe plattformabhängige Netzisolationsprüfung wie der Prüfstand. UI 145/145, Chromium 29/29, Paket 54/54, Lokalprüfung 23/23, Worker-Abbruch und Wiederanlauf auf macOS je 6/6; Linux-Loopback und Fehlzustände synthetisch geprüft, echter isolierter Linux-Lauf mangels verfügbarem Prüfstand offen. Unabhängige Abnahme des neuen lokalen Kopfs und neue Betreiberfreigabe stehen aus; kein Push oder PR-Update.
- **Architektur-Gegenproben:** Der synthetische reale Crawler lud unverändert und geändert je einmal per HTTP 200 neu und extrahierte je einen Artikel; keine If-None-Match-/If-Modified-Since-Header, ein unangefordertes 304 führte zuvor bei identischer Feed-/HTML-URL nach zwei Anfragen zu Fehler und null Artikeln; der lokale Kandidat unterbindet nur diesen redundanten Fallback (1 Anfrage, weiter Fehler und null Artikel; Crawler-Härtung 34/34). Wiederholungsfristen bleiben im vorhandenen Lauf; kein zusätzlicher Cache. Der Quellenhandler reihte bei zwei gleichen Fassungen einen und nach Inhaltsänderung zwei versionsgebundene Artikelaufträge ein (28/28 Artikelrelevanz); Modellverarbeitung wurde nicht aufgerufen. Berlin-Zeit, alte Quellen, echter Fortschritt und gebundene Ausgabe sind durch bestehende Radar-, Nachzug- und Siebentagebelege getrennt abgedeckt; die historische 28.12.-Ursache bleibt offen. #36 maß für direkte Abfrage/View je einen Request, fehlende View zwei, verweigerten oder fremden Zugriff je einen mit Fehler; Bündelung bleibt nur explizit aktiviert, ältere Fassung benötigt einen zusätzlichen Vollabruf. Kein belegter Anlass für zusätzliche Bündelung oder Schreibwege.

- **Lokaler Betreiberauftrag:** Unabhängige Sol-Schlussabnahme #37 für Software-SHA `18b0361cc9ed2393f6783b2fd4361931236c051d` bestanden; keine kritische Restlücke im lokalen Scope. Bestätigt: Morgenhandler und Push-Stub 0/0/1/1 mit lesbaren gebundenen Paketen, Gegenproben 32/32, Paket 54/54, Teilbriefing 12/12, Nachzug 10/10, Chromium Lage-/Briefing-Teilstand je 7/7, Artikellücke 5/5 und echter Worker-Abbruch mit Wiederaufnahme 6/6. Zwei-Mandate 10/10 und Siebentage 148/148 gelten für den identischen Produktcode `6a521d75`. Prüfbelege liegen lokal in den Berichten der Worktrees `helmut-35` und `helmut-37`. Die Ursache des historischen Falls vom 28.12. bleibt offen; Produktivwirkung, SMTP und Empfang wurden nicht geprüft. Eine Übernahme erfordert einen gesonderten Auftrag.

- **Gezielte KO-Wiederöffnung:** [#1879](https://github.com/ernisch/helmut-pilot/pull/1879) ist mit `a6c1a230` auf `main`. Der produktive Einbau der Migration ist mangels Schemaabgleich unbestätigt; Datenbank-Bereitschaft um 19:22 Uhr Berlin grün. Die Migration und jeder konkrete Aufruf benötigen eigene Freigaben. [#1880](https://github.com/ernisch/helmut-pilot/pull/1880) ist geprüft, aber nicht live.
- **Live / Git-Stand:** [#1859](https://github.com/ernisch/helmut-pilot/pull/1859) ist mit `477338a6` auf Hetzner; der erste reguläre Quellenlauf quittierte 1 verarbeitet, 0 vertagt, 0 Fehler. [#1879](https://github.com/ernisch/helmut-pilot/pull/1879) ist mit `a6c1a230` auf `main`, der produktive Einbau der Migration ist mangels Schemaabgleich unbestätigt; Datenbank-Bereitschaft um 19:22 Uhr Berlin grün. [#1880](https://github.com/ernisch/helmut-pilot/pull/1880) ist geprüft, aber nicht live. Git-Stand und tatsächlich belegte Dienstversion getrennt halten.
- **Codebereinigung 27.12.2026 (live):** [#1868](https://github.com/ernisch/helmut-pilot/pull/1868) Büro einmalige Erzeugung/Radar-Fokus lokal und in Produktion keine Testentwürfe; Health Watch bei 1.000 Ergebniszeilen unbekannt statt fälschlich grün, leere Folgeabfrage entfernt. [#1869](https://github.com/ernisch/helmut-pilot/pull/1869) Listenmandat WK063 über ein Formular/fünf Pakete, Bestand unverändert, 13/13 Admin und 31 Browser-Gruppen; Vollbrowser-Timeout auf Basis und Fix, keine produktive Admin-Probe, Assets 401, SSH nicht verfügbar, keine Quellenaktivierung ([Paket-3-Beleg](betrieb/mandatsstart-paket-3-20261226.md)). [#1871](https://github.com/ernisch/helmut-pilot/pull/1871) Pipeline 4→2 Prüfsummen mit identischem Schlüssel/Daten/Quittung, 3/3 BReg, 39/39 Artikel, 51/51 Inhaltsversorgung, 67/67 Quittung, 7/7 Wiedervorlage, kein Siebentages-Neulauf. [#1870](https://github.com/ernisch/helmut-pilot/pull/1870) `vercel.json` nicht mehr Pflicht im lokalen Diagnose-Inventar, historische Bindung/Schutz/abgeschalteter Diagnoseweg ([Vercel-Inventar](betrieb/vercel-inventar-20261214.md#nachtrag-27122026-routeninventar-ohne-verceljson-pflicht)). [#1872](https://github.com/ernisch/helmut-pilot/pull/1872) toter Startcache entfernt, 0 Reads/Saves, Altschlüssellöschung 2→1, Schutz erhalten; Start 16/16, Ausfall 26/26, keine produktiven Kundentests. Offene Betriebsgrenzen und Details: [CURRENT_STATE.md](CURRENT_STATE.md).
- **Ausgang 26.12.2026:** Lage morgens abgewiesen; Radar-Inhalt 23.12.; Teilbriefing ohne Versandbeleg; Quellenlauf 20:45 Uhr Berlin grün.
- **Bereinigung / DB-Schema (28.12.2026):** 205.779 alte technische Zeilen einmalig entfernt; keine dauerhafte Löschung oder Automatik aktiviert. Die drei SQL-Stufen OP-03 (`20261212103000`), Retention (`20261225120000`) und KO-Abschluss (`20261225235500`) sind seit 27./28.12. produktiv angewendet und rein lesend abgeglichen ([Produktionsstand](betrieb/speicher-retention-20261225.md)); Schalter aus, 0 fachliche DML. [#1859](https://github.com/ernisch/helmut-pilot/pull/1859) ist mit `477338a6` gemergt; keine neue Betreiberfreigabe für Konto-, Bereinigungs- oder KO-Aktivierung. [Retention-Beleg](betrieb/speicher-retention-20261225.md) und [Aufbewahrung](betrieb/aufbewahrung-loeschung.md) bleiben die Belege.
- **Automatischer KO-Abschluss / Zielmigrationen (#1859):** `20261225235500_ko_automatischer_abschluss.sql` (+ Rollback, setzt `20261225120000_speicher_retention.sql` voraus) ergänzt `abschluss_automatik`, hashgebundenen DIP-Endbeleg und Retention-Schutz referenzierter DIP-Belege; `HELMUT_KO_ABSCHLUSS_AUTO` bleibt aus, die Migration ist seit 28.12. produktiv angewendet (Abschnitt 11 des [Belegs](betrieb/speicher-retention-20261225.md)), die Abschlussfunktion wurde nicht ausgeführt. Lesende Vorschau, kleine Schreibprobe je Klasse und Aktivierung bleiben getrennte Entscheidungen. [Migrations-/Aktivierungsbeleg](betrieb/speicher-retention-20261225.md) · lokal KO 24/24, DB 28/0, Retention 69/0.
- **Lokal belegt:** SSD-Ausgabekette inklusive Ausfall, Erholung und simuliert genau einem Versand grün. Die lokalen Aufnahme- und Paket-3-Nachweise (synthetische Bundestagsmandate, Fraktionszuordnung, Mandantentrennung, OP-03-Plan) bleiben synthetisch und keine Produktionsfreigabe: [Paket 3](betrieb/mandatsstart-paket-3-20261226.md), [OP-03-Plan](betrieb/op03-rls-umsetzungsplan-20261212.md), [Regressionsabdeckung](betrieb/regressionsabdeckung-20261226.md). Die grüne lokale Simulation ist keine reale Freigabe für „Sieben Tage lang gute Ausgaben“.
- **Quellen-/Kundenaufnahme (synthetisch belegt):** Das Formular „Kunde anlegen“ legt Konto gesperrt und Profil inaktiv an, ohne Einladung; Aktivierung, Zugangsfreigabe und Einmalzugangslink folgen getrennt. Belegt über [Paket 3](betrieb/mandatsstart-paket-3-20261226.md) und `scripts/admin-einfach-test.js` 30/30 API (#1869 13/13 Admin, 31 Browser), `scripts/profile-exclusive-store-test.js` 46/46, `scripts/quellen-mandatskonstellationen-test.js` 14/14, `scripts/paketzuweisung-nachweis-test.js` 151/151. Pakettypen und freigegebene Ersatzwege: [ARCHITECTURE §3](ARCHITECTURE.md#3--quellenarchitektur); Code→Test: [§12](ARCHITECTURE.md#code-und-kanonische-tests). Gültige Formularprofile bleiben erhalten; sechs wählbare Parteien (BVB / FREIE WÄHLER, Bündnis Deutschland, Die PARTEI, ÖDP, Piratenpartei, Volt) haben kein Parteipaket (u. a. `partei:volt`, `optionalMissing`, `bedarfszuordnung_fehlt`) – nicht durch leeres Paket kaschieren, keine Optionen entfernen, keine rechteungeklärten Quellen aktivieren. Offene Regionengrenzen: [ARCHITECTURE §3](ARCHITECTURE.md#3--quellenarchitektur).
- **Erste Kundenübergabe – offen:** Kein realer Kundenfall und kein zahlender Vertragspartner belegt; im autorisierten Lesebereich ist GoTrue leer, Legacy-App-Konten liegen getrennt im App-Auth-Bestand. Kein realer Auth-, Sitzungs-, Widerrufs- oder Versandtest; Storage-Metadaten 0/0; keine Vault-/Secret-/Dateinachweise. Reale Aufnahme, Testadresse, Zustellung/Login/Reset/Widerruf und reale Kundenausgabe stehen aus.
  - **Technisch:** Die OP-03-Auth-/RLS-Migration ist seit 27.12. produktiv angewendet; Kontoaktivierung, Hosted-Schalter (`HELMUT_OP03_HOSTED`), Bestandskonten-/Sitzungswechsel und echter Zustell-/Anmelde-/Reset-/Widerrufstest stehen aus; `service_role` umgeht RLS, App-Guards und explizite Mandantenfilter bleiben durchsetzend. Bei realen Profilen Partei **und** Fraktion amtlich belegen; [#1863](https://github.com/ernisch/helmut-pilot/pull/1863) verhindert Ersatzwerte, historische gleichlautende Angaben sind vor Freigabe amtlich zu prüfen. Offene Quellenlücken 1a–1h unten und in [Quellenursachen](betrieb/quellen-ursachen-20261222.md).
  - **Nichttechnisch:** Vertragspartei/Käuferrolle, Preis/Steuer/Rechnung, Rechtsgrundlagen/Art. 9, DSFA/DSB, AVVs und Anbieterdatenflüsse, Quellenrechte, Löschvollzug und dokumentierte Betreiberabnahme fehlen. Entwürfe vom 12.12.2026: [Vertragsakte](recht/verkaufsabnahme-vertrag-20261212.md), [Datenschutzakte](recht/verkaufsabnahme-datenschutz-20261212.md), [Betreiberakte](recht/verkaufsabnahme-betrieb-20261212.md), [Rechtsregister #1211](https://github.com/ernisch/helmut-pilot/issues/1211). Keine rechtliche Freigabe behauptet.
- **Verkaufsvoraussetzungen (Betriebsakte):** sieben echte gute Ausgabetage, erster konkret freigegebener Testkunde inklusive isolierter Zugriffe und rechtliche Entscheidung. Lokale Simulationen, SSD-Ausgabekette und synthetische Aufnahme-/OP-03-Nachweise sind davon getrennt und erfüllen sie nicht ([Betreiberakte](recht/verkaufsabnahme-betrieb-20261212.md)).
- **Datensicherung / Datenbank:** Supabase sichert täglich (Pro, PITR aus). Seit 27.12. ist der verschlüsselte Offline-Restore der App-Daten mit beiden Originalschutztriggern aus demselben Nur-Lese-Snapshot belegt ([Backup-Runbook](betrieb/backup-restore-runbook.md#offline-nachweis-vom-27122026)). Der verschlüsselte Snapshot vom 28.12. um 13:36:33 Uhr Berlin wurde um 13:39:41 kalt gestartet; 62/62 Tabellen-/Sequenzvergleiche stimmten. Eine historische Ausgabe-/Quittungsbindung ist daraus nicht belegt; externe Dateien und Anbieterkonfiguration sowie Legacy-Login, Nachlauf und produktiver Wiederanlauf bleiben offen. [#1774](https://github.com/ernisch/helmut-pilot/pull/1774) bleibt separat; [#1859](https://github.com/ernisch/helmut-pilot/pull/1859) ist mit `477338a6` gemergt; die drei SQL-Stufen OP-03, Retention und KO-Abschluss sind seit 27./28.12. produktiv angewendet ([Produktionsstand](betrieb/speicher-retention-20261225.md)), Schalter aus; Supportvorgang offen (Details außerhalb von Git). Lesend 26.12. (historische Momentaufnahme): 21:07 Uhr Berlin: 7/90 Clientverbindungen, 0 Storage-Objekte; 21:13:47 Uhr: DB/WAL 952,81/528,00 MiB; keine aktuelle RAM-/Plattenfreimessung bestätigt; vorhandener eingeschränkter SSH-Zugang nicht verfügbar; aus DB-Dateigröße allein kein Upgrade ableiten. Für die Automationen bleiben lesende Vorschau, kleine kontrollierte Schreibprobe je Klasse und erst danach die jeweilige Freigabe getrennt. Reine Zählung 26.12. 21:20 Uhr Berlin (kein vollständiger Trockenlauf): drei bereits bereinigte Protokollklassen 0; 31.030 erledigte Aufträge (30.795 Folgeeinträge) und 13.795 Rohdokumente (11.500 Folgeanalysen) wären nach den separat geprüften Filtern Kandidaten, keine Freigabe; vollständigen Umfang im Trockenlauf bestätigen ([Aufbewahrung und Löschung](betrieb/aufbewahrung-loeschung.md)).
- **Kosten:** Aktueller KI-Kostenvertrag ([Gelddeckel 29.11.2026](betrieb/gelddeckel-20261129.md)): 2,00 USD je UTC-Tag, 60,00 USD gesamt, 300 Aufrufe/Tag; Supabase-Spend-Cap ist aktiv, ca. 50 EUR brutto im Monat ist Betreiberziel, kein automatisches Limit genau in dieser Höhe; keine bezahlten Sonderläufe aus Entwicklung oder Merge ([Kostenregeln](../CLAUDE.md)).
- **Nicht Pilot-Sperren / zurückgestellt:** [#1774](https://github.com/ernisch/helmut-pilot/pull/1774) (OP 01 SSD-Restore) und [#1678](https://github.com/ernisch/helmut-pilot/pull/1678) (OP 02 Serverprotokolle) sind keine akuten Pilot-Sperren; beide bleiben offen, da ein Merge reguläre Hetzner-Wechsel auslösen kann und der OP-01-Produktivrestore separat freigabepflichtig ist. [#1829](https://github.com/ernisch/helmut-pilot/pull/1829) (Node 26) und unnötige Modernisierung sind ausdrücklich zurückgestellt. Fremde Worktrees und offene PRs nicht ändern.
- **Offene Betreiberentscheidungen (kleinste Liste):** (1) Erste Vertragspartei/Käuferrolle, Preis/Steuer und Vertragsfreigabe; (2) Rechtsgrundlagen/Art. 9, DSFA/DSB, Anbieter-/AVV-Abgleich und Löschzusagen; (3) Freigabe von OP 01 (produktiver Restore/Wiederanlauf) sowie OP 03 (Kontoaktivierung, Hosted-Schalter, echter Testzugang; SQL-Stufen bereits produktiv) und eines konkreten ersten Mandats mit amtlichen Partei-/Fraktionsbelegen; (4) Freigabe der Retention-/KO-Automatik (bleibt bis Freigabe aus). [#1774](https://github.com/ernisch/helmut-pilot/pull/1774), [#1678](https://github.com/ernisch/helmut-pilot/pull/1678) und [#1829](https://github.com/ernisch/helmut-pilot/pull/1829) sind keine Pilot-Blocker und werden nicht im Rahmen dieser Übergabe gemergt.
- **Morgenbefund / Nachkontrolle:** 28.12.2026: 93/94 Belege, darunter 87/87 RSS; Lage teilweise, Radar-Inhaltsstand 23.12. 15:44 Uhr Berlin. Die Teilpaketsperre erklärt die fehlende Push-Annahme; SMTP und Empfang sowie die genaue Lage-/Radar-Auswahlkette bleiben unbelegt. Die nächste reguläre echte Ausgabe- und Versandprüfung bleibt offen.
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

**Hetzner-Quellenplan (lokaler Korrekturkandidat).** Auf `dd82f02f` erzeugten
leere, unlesbare oder vollständig gesperrte relationale Pläne im
`SOURCE_MODE=on` ein bestätigtes Ersatzmanifest aus dem Altkatalog. In der
synthetischen Probe wurde auch der relational pausierte Bundestag-Weg
eingereiht. Der [Quellenmodus-Test](../scripts/source-mode-test.js) belegt
lokal den Abbruch vor Manifest und Queue sowie die erneute Planung mit
gültigem Katalog. Die [reguläre Worker-Probe](../scripts/quellen-automatik-route-test.js)
belegt den Folgeslot nach einer bestätigten HTTP-503-Fehlquittung des
Abrufwege-Lesers vor Manifest, Queue und Folgearbeit. Nur der erste reguläre
Lauf eines Berliner Tages kann so eine Folgechance auslösen. Erneute 503,
unklarer Abschluss, unbrauchbarer Katalog und Fristfehler halten an.
Nach UTC-Mitternacht belegt der Slotbestand desselben Berliner Tages,
ob die Folgechance schon gebucht wurde, auch ohne Startquittung.
Vorhandene Manifeste und der allgemeine Tagesstopp bleiben erhalten.
`off`/`shadow` und der lokale Übergangspfad behalten den Altkatalog.
Produktiver Eintritt des Fehlers und Wirkung der Korrektur sind offen.

**Technik-Warnung 27.12., 23:42 Uhr Berlin (`eae46f32`).** Letzte zu diesem
Vorfall belegte reguläre Quellenquittung endete um 22:00:19 erfolgreich.
Der bereinigte Hostbeleg bestätigt 22:15 bis 23:45 sieben reguläre Entscheidungen
`automatik-erledigt`. Dabei entstehen keine neuen Prozessquittungen. Der
bisherige Alarmtext verwechselte die alte Startquittung mit ausgebliebenen
Abrufen. Die belegte Leerlauffolge begann vor der OP-03-Umstellung um 23:37 Uhr.
Der lokale Fix speichert pro Store eine überschreibbare Zeile in `helmut_store`
mit Version, Ort, Worker-Release und Instanz, UTC-Viertelstunde, Entscheidungszeit und Status.
Ein regulärer Tick versucht höchstens ein bedingtes PATCH und bei Nichttreffer
einen konfliktfreien Insert. Pro UTC-Slot ist höchstens eine Bestätigung plus
eine Entkräftung speicherbar, bei einer durchlaufenden Worker-Instanz normalerweise
eine Aktualisierung je zulässigem Slot (93 an einem regulären Berliner Tag).
Ein reines App-Release (etwa `client.js`) lässt den Worker auf seinem Release.
Der Watch bindet den Nachweis an den separat beobachteten aktiven Container.
Der vorbereitete Nachtrag zum Root-Updater veröffentlicht nur Release, kurze Instanzkennung,
Start- und Beobachtungszeit nach Docker-Inspect nach
`/run/helmut-quellenworker-aktiv.json` und entwertet den Beleg vor dem Wechsel.
Der Watch liest die root-eigene Datei zweimal, auch nach der Bedarfsprüfung.
Der Beleg gilt höchstens 16 Minuten. Store-Status, Instanz und Startzeit
müssen zum aktuellen Slot passen. Fehlender Beleg, fällige oder laufende
Aufträge und unklarer Zustand erhalten den Alarm. Der
[Nachtrag zum Root-Updater](betrieb/hetzner-release-automatik-20261214.md#root-updater-nachtrag-für-den-quellenleerlaufbeleg)
braucht eine eigene Betreiberfreigabe. Queue- und Endfehler behalten ihre
eigene Prüfung.

**Regulärer Positivbeleg nach Tageswechsel:** Am 28.12. von 00:00:04 bis
00:01:14 Uhr Berlin quittierte der Quellenworker auf `eae46f32` erfolgreich
2 verarbeitete Aufträge, 0 Vertagungen und 0 Fehler. Alle drei produktiven
Schema-Stufen waren abgeschlossen, die Schalter aus. Diese Laufquittung
belegt tatsächliche Arbeit. Die sieben Leerticks vom Vorabend belegen getrennt
die regulären Entscheide ohne Arbeit. Der Watch prüft den Leerlaufnachweis
nur bei einer alten Erfolgsquittung.

Die lokale Gegenprobe 7/7 gegenüber 0/7 ist rot/grün. Nach der Wiederfreigabe
des isolierten Mac-Prüfplatzes am 28.12. reproduzierte echtes PostgREST 12.2.3
den ersten PATCH aus `f21fb778` mit SQLSTATE `42703`: Die Rückgabe hatte nur
`id`, der erneut angewandte logische Filter brauchte `data`. Beide
PATCH-Varianten geben die Filterspalte zurück. Der strikte Zeitvergleich
schützt den jüngeren Stand.
Auf `dcff0efc` waren zwei weitere Fälle am echten PostgreSQL-/PostgREST-Pfad
rot: Der Worker konnte nach einem Neustart im selben Slot mit gleicher
Docker-ID seinen positiven Leerlaufbeleg nicht erneuern. Der Watch verwarf
einen zwischen beiden Lesungen regulär erneuerten Istbeleg. Der atomare PATCH
erlaubt den Ersatz eines positiven Belegs nur, wenn der neue Prozess nach der
bisherigen Beobachtung gestartet ist. Eine Entkräftung bleibt im Slot bindend.
Der Watch misst Alter und Zukunftsgrenze des Hostbelegs zu jeder Lesung neu.
Slot, Queue-Stichtag und die Bindung an Commit, Container und Startzeit
bleiben bestehen. [Native Regression](../scripts/fixtures/quellen-leerlauf-datenbank.js)
rot/grün, einschließlich Rollen, Konkurrenz und Transportdeadline. Die
integrierte Siebentagesprobe 148/148 von `dcff0efc` bleibt für ihre bytegleichen
Produktpfade gültig. Pflicht-CI und unabhängige Abnahme des neuen Kopfs stehen aus.

Ursachen beheben statt Einzelfälle nachtragen. Zuerst lesend prüfen, was davon noch gilt. Stand der folgenden Punkte: 24.12.2026; sichtbare Pflichtlücken des konkreten Pilotmandats mit den bestehenden Prüfungen abgleichen.

**Morgenabrufe 27.12.:** Um 06:30 Uhr lokal reproduziert, dass ein früher fälliger optionaler HTML-Auftrag trotz Restzeit den folgenden RSS-Abruf blockierte. Nach der Korrektur läuft der Morgenanteil erst nach bestätigter HTML-Vertagung mit späterer Fälligkeit weiter. [Worker-Regression](../scripts/worker-mandatsphase-test.js) 22/22. [#1874](https://github.com/ernisch/helmut-pilot/pull/1874) ist inzwischen in `eae46f32` enthalten; regulärer Worker 19:15:03–19:16:11 Uhr Berlin mit 3 verarbeitet, 2 vertagt und 0 Fehlern. Die Morgenfolge am 28.12. ist noch zu belegen. Die Zuordnung zu den fünf späten RSS-Abrufen bleibt ohne passende Claim- und Vertagungsbelege offen.

**Interner Health Watch 27.12.:** Auf Basis `2f80eb16` lokal reproduziert, dass der Meldetext einen gemischten Endfehlerbestand als „insgesamt offen“ ausgab. Die Korrektur trennt historische, jüngere zu prüfende, gesperrte und extern blockierte Endfehler. Der historische Bestand wird am Stichtag direkt gelesen, damit eine laufende Wiedervorlage keinen jüngeren Fehler dem Altbestand zuschlägt. An der Seitengrenze bleibt die historische Zahl unbestätigt, bestätigte jüngere Zahlen werden weiter angezeigt. „Neu“ nennt den gezählten Zeitraum in Berliner Zeit. Eine unbestätigte Messung erhält einen Prüfhinweis. [Alarmregression](../scripts/health-watch-alarm-test.js) rot vor der Korrektur, danach Watch 31/31, Alarm 24/24, Supabase-Monitor 8/8. Die Korrektur ist in [#1875](https://github.com/ernisch/helmut-pilot/pull/1875) gemergt und mit `eae46f32` auf `main`, App und Worker live; der frühere Review-Hinweis ist erledigt. Die berichteten Telegram-Zahlen belegen weder den Originalwortlaut noch einen gemeinsamen Abfrageumfang.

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

**Storage-Modularisierung (#1876/#1877, live in `eae46f32`).** Die frühere Storage-Bereinigung und die Modularisierung der Quellen-, Ausgabe- und Transportmodule sind in [#1876](https://github.com/ernisch/helmut-pilot/pull/1876)/[#1877](https://github.com/ernisch/helmut-pilot/pull/1877) auf `main`, App und Worker übernommen. Zuständigkeiten und Module stehen in [ARCHITECTURE §6](ARCHITECTURE.md#6--datenbank); die lokalen Stufenbelege bleiben in der Git-Historie. Kein Stufen-Review offen.

**Lokale Wartbarkeits-Zusammenführung.** Der Branch
`orchestrator/helmut-regressionen/root-9-wartbarkeit-gesamt` enthält auf
`b7977c91` die Backend-, Quellen- und UI-Beiträge sowie die geprüfte OP-03-Fixture.
[Matrix und Einzelbelege](ARCHITECTURE.md#lokaler-kandidat-der-wartbarkeits-zusammenführung).
Früherer Lauf auf `69c21a06`: 148/148 mit drei Schema-Markern. Im damaligen
Vollaufruf 548/551, alle drei offenen Suiten in gezielten Nachtests grün.
Desktop und Mobil sind separat belegt. Der
[spätere SSD-Lauf auf `dcff0efc`](ARCHITECTURE.md#lokaler-kandidat-der-wartbarkeits-zusammenführung)
bestand 148/148 mit 28 synthetischen Kundenlesungen, drei geladenen
Schema-Stufen und 0 externen oder bezahlten Aufrufen. Die gezielten
Worker-/Watch-Nachtests auf `b70fb5ca` ergänzen diesen Beleg. #1859 ist mit `477338a6` gemergt und auf Hetzner; die lokale Simulation
bleibt ein versionsgebundener synthetischer Beleg. DB-Schreibwege, produktive Flags und Kundenübergabe bleiben separat.

## Am Ende jeder Aufgabe

Diese Seite im selben PR wie die Arbeit (bei Unterbrechung sofort) aktualisieren: Erledigtes streichen, Arbeitsstand, betroffenen Branch/Commit, offene Änderungen, Prüfergebnisse, Blocker und nächsten konkreten Schritt eintragen. So formulieren, dass eine andere KI die Arbeit ohne Kenntnis vorheriger Chatverläufe übernehmen kann. Keine langen Berichte oder doppelten Statuslisten; Details in verlinkte Belege auslagern, Seite kompakt halten. Dieselben Dateien nicht parallel bearbeiten.
