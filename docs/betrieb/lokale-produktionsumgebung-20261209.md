# Lokale produktionsnahe Testumgebung (macOS)

Stand 09.12.2026. Ziel: Produktionsfehler lokal reproduzieren, beheben und sofort erneut prüfen, ohne den
nächsten Produktionslauf abzuwarten. **Es gibt keine Parallelversion von HELMUT.** Die Umgebung ersetzt nur,
was in Production von Cloud-Diensten geliefert wird (Datenbank, Uhr, Netz, KI-Antworten); jede Zeile
Anwendungs-, Worker-, Queue- und Migrationslogik ist die des geprüften Commits.

## Bedienung

```sh
node scripts/helmut-lokal.js werkzeuge      # einmalig: PostgreSQL 17.6, PostgREST 12.2.3, pgvector, libfaketime bauen (~10 min)
node scripts/helmut-lokal.js doctor         # Zustand: Werkzeuge, Datenbank, Netzsperre, Git-Stand
node scripts/helmut-lokal.js lauf           # simulierter Morgen (sauberer-morgen), Bericht + Diagnose
node scripts/helmut-lokal.js bericht        # letzten Befund erneut anzeigen
node scripts/helmut-lokal.js szenarien      # Katalog der Fehlerszenarien + letzter Stand
node scripts/helmut-lokal.js szenario <id>  # ein Szenario; nach der Reparatur derselbe Befehl = gezielte Wiederholung
node scripts/helmut-lokal.js sync --abrufen # Stand gegen origin/main (nur lesend, `git fetch`)
node scripts/helmut-lokal.js reset          # Cluster und Uhr löschen (Werkzeuge/Berichte bleiben)
npm run test:helmut-lokal                   # Offline-Vertragstest der Umgebung selbst (kein Netz, keine DB)
```

Läufe: `lauf [sauberer-morgen|wiederanlauf|zwei-tage] [--ref origin/main | --nur-commit] [--ki …] [--ki-fehler …]
[--ki-tageslimit USD] [--stoerung …] [--speicher MB]`. Standard ist **HEAD plus lokale, noch nicht committete
Änderungen** (Kreislauf „Fehler beheben, neu prüfen“). `--ref origin/main` prüft den exakten GitHub-Stand.
Berichte: `.helmut-lokal/berichte/<zeit>-<variante>/` (`ergebnis.md` verständlicher Befund, `bericht.json/md`
Prüfstandbericht, `konsole.log`, `diagnose.json`, `stand.json` mit Commit und überlagerten Dateien).

## Was wiederverwendet wird (und was neu ist)

| Baustein | Quelle |
| --- | --- |
| Szenario, Tageskalender, 93 Worker-Slots, Lage-/Morgen-Crons, Produktleser, Berichte | vorhandener `scripts/quellen-pruefstand.js` + `quellen-pruefstand-bericht.js` (bisher nur GitHub/Linux) |
| Worker, API, Queue-RPCs, Kostenwachen, Matching, PDF-/DIP-/ICS-/RSS-Pfade | unverändert `worker.js`, `api/index.js`, `lib/helmut/*` |
| Schema | `supabase/schema.sql` + Migrationen (siehe Abweichung 3) |
| Schutz | `scripts/lokal.js`, `lokaler-netzschutz.js` (unverändert) |
| **neu** | `scripts/helmut-lokal.js` (Zentralbefehl), `scripts/lokal-umgebung/*` (Werkzeugbau, DB-Uhr, OS-Netzsperre, KI-Modi, Gateway, Störungen, Katalog, Diagnose) |
| **geändert (klein)** | `quellen-pruefstand-datenbank.js` (macOS-Isolationsnachweis, neuere Migrationen, PostgREST-Neustart-Hebel), `quellen-pruefstand.js` (Störungshaken, Neustart, Tageslimit-Hebel), Fixture (DIP-PDF, KI-Modus) |

## Isolation und Schutz von Production

* **Leere Umgebung:** der Lauf erhält nur `PATH`, `HOME`, `TZ` und die lokalen Test-Schalter. Keine Supabase-,
  Vercel-, Azure- oder GitHub-Kennung gelangt hinein (Test `helmut-lokal-test.js`). Zusätzlich entfernt `scripts/lokal.js`
  alle Produktionskennungen und erzwingt `HELMUT_SOURCE_MODE=off`.
* **Betriebssystem-Netzsperre** (`sandbox-exec`, `scripts/lokal-umgebung/netzsperre.sb`): nur Loopback, kein DNS.
  Der Pruefstand beweist sie **pro Lauf durch einen echten Verbindungsversuch** (EPERM nach 192.0.2.1), nicht
  durch Selbstauskunft. Darüber liegt weiterhin der JS-Netzschutz von `lokaler-netzschutz.js`.
* **Eigener Worktree** (`.helmut-lokal/checkout`): nur versionierte Dateien. Der Prüfstand startet bewusst nicht in einem
  Verzeichnis mit `.env*`; diese Schutzregel wird nicht umgangen, sondern durch den Worktree eingehalten. Geheimnamen
  (`.env*`, `*.key`, `*.pem`, `*secret*`) werden auch bei der Überlagerung lokaler Änderungen nie kopiert.
* **Daten:** ausschließlich synthetisches Mandat und synthetischer Katalog des Prüfstands. Kein Produktionsdatensatz,
  kein Pilotmandat, kein Mandant ist hartkodiert (CLAUDE.md §4.2). „Pilotmandat“ heißt hier: ein synthetisches
  Bundestagsmandat mit demselben Profiltyp wie der Pilot.
* **Werkzeuge** liegen unter `.helmut-lokal/` (git-ignoriert); Homebrew und System bleiben unverändert.

## KI-Modi

Beide Modi laufen durch denselben Produktcode (`lib/helmut/ai.js`, Prompts, Schemas, Modellparameter,
Antwortprüfung, Fehlerbehandlung, Kostenvertrag/-buch). Der Unterschied liegt ausschließlich hinter dem HTTP-Aufruf.

| Modus | Aufruf | Verhalten |
| --- | --- | --- |
| **simuliert** (Standard) | `--ki simuliert` | Fixture liefert vertragskonforme Antworten, 0 USD, kein Netz |
| **azure** (nur ausdrücklich) | `--ki azure --ki-ja` | lokales Gateway (`ki-gateway.js`, außerhalb der Netzsperre) leitet **nur** `POST /openai/v1/responses` an eine **getrennte Azure-Testressource**; Schlüssel nur im Gateway; Obergrenze `HELMUT_LOKAL_KI_MAX_AUFRUFE` (40); Kostenvertrag des Produktcodes gilt zusätzlich (Tagesgrenze) |

Aktivierung echter KI: `HELMUT_LOKAL_AZURE_TEST_ENDPOINT` (https, `*.openai.azure.com`) und `HELMUT_LOKAL_AZURE_TEST_KEY`
müssen in der Shell gesetzt sein, **dazu `--ki-ja`**. Abbruch, wenn Endpunkt oder Schlüssel mit `AZURE_OPENAI_*` der Sitzung
übereinstimmen (kein getrennter Zugang). Die Testressource braucht ein Deployment mit dem Namen `gpt-5-mini`. Der
Azure-Modus wurde **nicht gegen eine echte Ressource ausgeführt** (kein Testzugang vorhanden); das Gateway ist gegen einen
lokalen Ersatz-Upstream getestet (Pfadbindung, Schlüssel, Obergrenze). Die Szenario-Erwartungen sind an die simulierten
Antworten gebunden; mit echter KI sind Abweichungen dort ein Befund über Modellantworten, keine Umgebungsstörung.

**Fehlerinjektion** (beide Modi, `--ki-fehler art[:anzahl[:ab]],…`): `timeout` (Anbieter schweigt, der Produktcode bricht nach
seinem echten 20-s-Timeout ab), `fehlformat` (200, abgeschnittenes JSON), `leer`, `limit-429` (mit `Retry-After`),
`serverfehler` (503). **Ausgeschöpftes Kostenlimit:** `--ki-tageslimit 0.0001` setzt die Tagesgrenze des echten
Kostenvertrags; der Produktcode entscheidet selbst über die Ablehnung (nicht nachgespielt). Das Kostenlimit kann nur
herabgesetzt werden (0 < Limit ≤ 1 USD), nie über die produktive Grenze.

## Fehlerszenarien und Wiederholung

`szenarien` listet 16 Szenarien. **Vorfall** = in Production belegt (Beleg in `docs/betrieb/`), **Probe** = Störungsprobe zu einer
Cloud-Bedingung. Sie verweisen auf vorhandene Suiten bzw. Prüfstand-Varianten; es wurde keine Testlogik dupliziert. `szenario <id>`
führt aus, hält den Verlauf (`berichte/szenarien.json`) und meldet bei Wiederholung den Zustandswechsel
(„fehlgeschlagen → bestanden: Reparatur bestätigt“ bzw. „REGRESSION“).

Infrastrukturstörungen (`--stoerung`): `db-ausfall@03:00+4` (PostgREST/Supabase-API fällt für 4 Slots aus, Daten bleiben),
`neustart@03:15` (Worker-/App-Prozess verliert Arbeitsspeicher: alle Anwendungsmodule werden verworfen und neu geladen).
Slotzeiten sind die produktiven UTC-Zeiten. Speicherdruck: `--speicher <MB>` (V8-Heap); der Prüfstand `zwei-tage` enthält
zusätzlich die vorhandene 16-MiB-Worker-Heapprobe und die Pool-Engpassprobe (ein Verbindungs-Slot).

## Produktionslimits (nur lesend ermittelt) und lokale Nachbildung

| Dienst | Limit / Bedingung | Quelle | Lokal |
| --- | --- | --- | --- |
| Supabase | PostgreSQL 17.6.1.127, Region eu-west-1, `ACTIVE_HEALTHY` | Supabase-Connector `list_projects`, 09.12.2026 | PostgreSQL **17.6** (aus dem Quelltext gebaut), pgvector 0.8.1 |
| Supabase | `max_connections` 60, 3 reserviert | `quellenpruefstand-infrastruktur-20261119.md` (lesende SQL-Abfrage) | identisch konfiguriert, beim Start geprüft |
| Supabase | PostgREST/Pooler, Compute-Größe, IOPS | nicht lesbar (dokumentiert 19.11.) | PostgREST 12.2.3, Pool = Standard; **nicht nachgebildet** |
| Vercel | Node 24.x, Region fra1, `maxDuration` 300 s, 4,5 MB Request/Response | Vercel-Connector `get_project`, `vercel.json` | 300 s im Szenario geprüft; **Node lokal 22.x** (siehe Abweichungen) |
| Vercel | Speicher/vCPU je Funktion (Pro-Standard 2 GB/1 vCPU, bis 4 GB/2 vCPU laut Anbieterdoku) | Anbieterdoku, nicht kontoseitig lesbar | nur `--speicher` (Heap), **keine CPU-Begrenzung** |
| Hetzner | Worker-Container `node:22-bookworm-slim`, `restart: unless-stopped`, SIGTERM + 5 min Grace, `cap_drop ALL` | `Dockerfile`, `compose.yaml` | Worker-Code identisch; Container-Isolation **nicht** nachgebildet; Servergröße (CX22 laut Anleitung) nicht live belegt |
| Azure OpenAI | KI-Timeout 20 s (hart), 2 USD/UTC-Tag, 60 USD gesamt, 300 Aufrufe/Tag | `lib/helmut/verstehen-restzeit.js`, `AGENTS.md` | Timeout echt (Injektion), Kostenvertrag echt, Prüfstand nutzt dessen 1 USD/30 USD-Fixture |
| Quellen | 8 Fenster/Tag, 2.400 s, 16 Originalreservierungen, Google 30/min | `quellen-pruefstand.js` Konfiguration | echt (Produktionscode) |

## Verbleibende Unterschiede zu Production

1. **Cloud-Hardware:** keine CPU-Drosselung (macOS hat keine cgroups), Speicher nur als V8-Heap-Grenze; kein
   Vercel-Cold-Start, keine Instanzgrenzen, keine Cron-Zustellungsstreuung/-Verluste, kein Hetzner-OOM-Killer, kein Dockerlimit.
2. **Netz:** keine echten Latenzen, DNS-/TLS-Fehler, Paketverlust, keine echten Quellenseiten (nur Fixtures:
   RSS, DIP, PDF, ICS, Bundestag-HTML). Verbindungsabbrüche/503 werden nur als Fixtureantworten gespielt.
3. **Datenbank:** PostgreSQL ist **dieselbe Hauptversion/Nebenversion (17.6)**, aber lokal gebaut (ohne ICU/readline/zlib),
   nicht der Supabase-Stack: kein Supabase-Auth, Pooler (Supavisor), pg_cron, Storage, Realtime, keine Supabase-Erweiterungen
   außer pgvector (0.8.1, Production-Stand nicht belegt). Das Schema ist `schema.sql` plus die **geprüfte Migrationsliste des
   Prüfstands** und (neu) **alle neueren Vorwärtsmigrationen** mit 14-stelligem Zeitstempel. Bewusst nicht angewendet werden
   ältere Supabase-/Einmal-/Betriebsmigrationen (Pre-Sale-Härtung, Security-Advisor, Testfenster-/500er-Migrationen). Der
   Datenbestand ist leer plus Fixture; Production-typische Mengen, Bloat, Autovacuum, Statistik fehlen. `fsync=off` für Tempo.
4. **Uhr:** die Datenbankuhr folgt der Testuhr über libfaketime (dyld-Interposing); Prozessuhr durch einen `Date`-Proxy.
   Echte Zeitgeber (Timeouts, `setTimeout`) laufen in Echtzeit – so wie in Production, aber ein simulierter Tag dauert Minuten.
5. **KI:** simulierte Antworten prüfen den technischen Vertrag, nicht Modellqualität, Tokenkosten oder Latenz. Echte KI nur
   über Gateway und Testressource; nicht live ausgeführt.
6. **Laufzeit:** Node lokal 22.x (wie der Hetzner-Worker `node:22`), Vercel-API und CI nutzen 24.x. macOS/x64 statt Linux.
   PostgREST-Binärdatei: Release 12.2.3 für macOS (Prüfsumme beim ersten Bezug festgehalten, kein unabhängig
   veröffentlichter Hash), mit auf PostgreSQL 17.6 umgelenktem `libpq`.
7. **Netzsperre-Eigenheit:** der Kernel lehnt Loopback-Verbindungen unter der Sperre sporadisch ab (~0,1 %, EPERM, im Kernellog
   `remote:*:<port>`; ohne Sperre 0 von 4000). Ausgleich: `eperm-wiederholung.js` (Node, nur Loopback, bis 5 Versuche) und eine
   `psql`-Hülle. Jede Wiederholung wird gezählt und im Bericht ausgewiesen. Sie öffnet nichts nach außen.
8. **Mandanten/Betrieb:** ein synthetisches Mandat; keine Mehrmandantenlast (100/500 Mandate sind nicht Gegenstand).
9. **Nicht Teil der Umgebung:** Vercel-Frontend-Auslieferung, Browser-/Mobile-Smoke (laufen weiter in der Pflicht-CI),
   Hetzner-Deploy-Mechanik (`infra/hetzner`), Mail, GitHub-Workflows.

## Sicherheitsgrenzen der Agenten

* **Claude Code und Codex** nutzen denselben Befehl im Repository auf dem Mac. Die Umgebung hängt von `sandbox-exec`,
  lokalen Ports und dem Schreiben unter `.helmut-lokal/` ab; ob die Sandbox eines Agenten das zulässt, wurde nur für Claude Code
  geprüft. Eine Sperre dort ist eine Agentengrenze und wird nicht umgangen: dann den Befehl im eigenen Terminal ausführen
  und `ergebnis.md` übergeben.
* **Zed** (geschützter Arbeitsbereich ohne Git, ohne Netz, nur freigegebene Textdateien) startet die Umgebung **nicht**.
  Übergabe an Zed nur als bereinigter Auftragstext; `ergebnis.md` enthält weder Datensätze noch Geheimnisse (nur Zähler,
  Prüfungsnamen, Fehlertexte des Prüfstands). Freigabe der konkreten Inhalte bleibt beim Betreiber.
* Nichts hiervon ist eine Freigabe für Production, Migrationen, Flags, Kosten oder Deployments.

## Synchronisation mit GitHub

`sync --abrufen` zeigt Abstand zu `origin/main` und ob Migrationen abweichen (nur lesend). Der Lauf bindet sich an einen
exakten Commit (`--ref origin/main`) und nennt ihn im Bericht. Kein Checkout, Reset oder Merge des Entwicklerbaums durch
den Befehl; der private Worktree wird bei jedem Lauf neu auf den Commit gesetzt. Neue Migrationen werden automatisch
mit angewendet. Die feste Migrationsliste des Prüfstands bleibt unverändert; bricht eine neue Migration lokal, nennt der
Bericht sie als Datenbankbefund.

## Befunde der Einrichtung (09.12.2026)

* Der Prüfstand `sauberer-morgen` scheiterte zunächst **aus zwei echten Gründen**, die nichts mit dem Mac zu tun haben:
  (1) die feste Migrationsliste endete am 26.11.; `ko_quellenfassungen`, `job_defer_leaseablauf`, `titel_only`,
  `wiedervorlage_belegt`, `metrics_ein_pass`, `auth_store_hot_columns` fehlten lokal (der Produktcode rief nicht vorhandene
  Funktionen auf); (2) der Fixture kannte das amtliche DIP-Drucksachen-PDF nicht, das der PDF-Belegpfad seit #1584 lädt.
  Beides ist behoben. Die Ursachen liegen im Prüfstand selbst, nicht im Mac-Weg; ein Linux-Lauf wurde nicht
  ausgeführt, die Migrationsliste ist aber auf beiden Wegen dieselbe Konstante.

## Ergebnis des Szenariokatalogs (09.12.2026, Commit 5e4523f2 + lokale Änderungen)

| Szenario | Ergebnis | Einordnung |
| --- | --- | --- |
| `pilot-morgen-sauber` (voller simulierter Morgen) | bestanden, 5/5 | 51/51 Quellen, Lage 2 Absätze, DIP-Beleg, 3 simulierte Modellaufrufe |
| `bundestag-503-nachholung`, `db-ausfall-nacht` (DB-Ausfall 03:00 + Neustart 03:15) | bestanden | Erholung bis zur Morgenausgabe belegt |
| `quellenquittung-fremdauftrag`, `berlin-lpd-hostwechsel`, `artikelauftraege-blockierend`, `morgen-teilversorgung`, `morgenabbruch-0710`, `morgenreparatur-replay` | bestanden | vorhandene Suiten |
| `auth-cas-schreiblast` | zuerst fehlgeschlagen (Umgebung: Suite verlangte `PGPASSWORD`), nach Ergänzung bestanden | Reparatur durch die Wiederholungsfunktion bestätigt |
| `ki-fehlformat`, `ki-ratenlimit-429`, `ki-timeout`, `ki-kostenlimit` | Schlussprüfung „Morgenabrufe unvollständig“ | **Beobachtung, kein Umgebungsfehler:** ein einziger fehlgeschlagener, fehlerhafter oder abgelehnter Modellaufruf lässt den Morgen ohne Lage; innerhalb des Laufs gibt es keinen erneuten Versuch. Ob das gewollt ist, entscheidet die Produktseite; die Szenarien sind als `auswirkung-sichtbar` markiert |
| `artikel-dubletten-20261205` | **Suite veraltet** (Katalogstatus `suite-veraltet`) | `verarbeitungskern-rohbestand-test.js` ist seit #1525 (06.12.) rot (per Bisect belegt, nicht in der CI). #1525 liest den erledigten Artikelauftrag bewusst zweimal; der Test erwartet eine Lesung. Zusätzlich liefert der zweite Lauf denselben kanonischen Auftrag doppelt in `analyse`. Ob das harmlos ist, ist **nicht entschieden** (Produktfrage zu #1525) |
| `pilot-relevanz-vertrag` | **Suite veraltet** (`suite-veraltet`) | `pilot-e2e-vertrag-test.js` (90/97) ist seit #1238 (16.11.) rot (Bisect), nicht in der CI; die Änderung der Zuständigkeits-/Quellenbewertung hat Scores verschoben. Test wurde nicht angepasst |
| `kapazitaet-zwei-tage` | **NICHT ABSCHLIESSEND AUSGEWERTET** (`nicht-abschliessend-ausgewertet`) | Fünf Mac-Läufe, **keiner mit Ergebnis zur Kapazität.** (1) 24-Minuten-Grenze des Prüfstands (`quellen-entwicklungspruefung.js`), (2) und (3) Test-JWT nach 1 h Echtzeit abgelaufen („JWT expired“, Worker-Lauf ohne bestätigten Abschluss), jeweils mit der simulierten Uhr bei ca. 11:00 UTC von Tag 1, (4) auf Anweisung nach ca. 30 s bewusst abgebrochen. Es liegt keine Tagesmessung vor; der Bericht enthält nur die fünf Einzelprüfungen (V8-Heapgrenze, Poolengpass, leere RSS-Antwort, Katalog, Produktleser). Die 49 `quellenabruf-zeitbudget`-Meldungen des ersten Laufs sind nicht eingeordnet. Gemessenes Tempo: ca. 1 h Echtzeit für ca. 11 simulierte Stunden; Dauer des Gesamttests unbekannt (Schätzung 4–6 h, unbelegt) |

**Reparaturen aus diesem Befund (nur Mac, CI unverändert):** Prüfstand-Zeitgrenze und Test-JWT-Gültigkeit sind bei `HELMUT_LOKAL_PLATTFORM=mac` verlängerbar (240 min, 8 h; `quellen-entwicklungspruefung.js`, `quellen-pruefstand-datenbank.js` an beiden Stellen). Ob damit der volle Lauf gelingt, ist **nicht belegt**. Wiederholung: `node scripts/helmut-lokal.js szenario kapazitaet-zwei-tage` (mehrere Stunden; vor einer Auswertung neuen Lauf abwarten, bis `bericht.json` Tagesmessungen enthält).

Die Offline-Regression der geänderten Bereiche (`run-offline-tests.js --aendert`) lief mit 121/121 Suiten grün; der
Vertragstest der Umgebung (`npm run test:helmut-lokal`) mit 12/12 Prüfungen.

**Nicht verifiziert:** Kapazität über zwei Tage (siehe oben), echter Azure-Modus (kein Testzugang), Betrieb unter Codex, Linux-Lauf desselben Prüfstands.
