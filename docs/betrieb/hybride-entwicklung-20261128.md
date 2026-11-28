# Hybride HELMUT-Entwicklung

Stand: 28.11.2026, Vorbereitung in eigenem lokalen Worktree. **Noch nicht aktiviert.**
Der Auftrag ersetzt die zeitliche DeepSeek-Pause; der sichere Sprintabschluss,
die Integration und das technische Aktivierungstor bleiben verbindlich.

## Rollen und Grenzen

GPT-6.2 Sol orchestriert. Medium ist der Startwert fuer Routinekoordination;
High fuer schwierige Entscheidungen, Architektur, Sicherheit und finale Freigabe.
Der Betreiber waehlt die tatsaechliche Denkstufe. Kein stiller Modellwechsel.
Medium/High sind Qualitaetsparameter, keine Zusage fehlerfreier Entscheidungen.
Tests, Originalbelege und unabhaengige Abnahme bleiben erforderlich.

Flash High implementiert Standardaufgaben. Pro High bearbeitet komplexe Aufgaben
und uebernimmt in einer neuen zustandslosen Responses-Anfrage die unabhaengige
technische Abnahme. Auch bei Pro-Implementierung ist die Abnahme ein neuer Kontext,
ohne vorherige Antwort-ID oder Ausfuehrungsgespraech. Der Orchestrator entscheidet
abschliessend anhand kompakter Belege. Ein Agent nimmt nicht seine eigene Arbeit ab.

Der Dateirouter ist absichtlich kein freier Shell-Agent. Helfer erzeugen Code,
Analysen, Testvorschlaege und strukturierte Berichte; der Host fuehrt ausschliesslich
vom Orchestrator festgelegte Testdateien aus. Neue Modell-Tests muessen vor ihrer
Ausfuehrung lokal geprueft und in einem neuen hashgebundenen Auftrag zugelassen
werden. Echte Hostquittungen werden dem Ausfuehrer und separaten Pruefer uebergeben.

Keine Aenderung an Hetzner, Vercel, Supabase, Azure OpenAI, Produktionsdaten,
Produktionsmodellen, Cron, Secrets, Kostenreserven oder Ressourcen. Das System
betrifft ausschliesslich lokale Entwicklung. Kein DeepSeek-Zugang zu privaten
Originalen, Mandantendaten, personenbezogenen Produktionsdaten oder Zugangsdaten.

## Bestehende Infrastruktur und Modellbelege

- `scripts/deepseek-cloud-router.js`: weiterverwendete Responses-Schemata,
  kompakte Zusammenfassung und hashgebundene exakte Textersetzungen. Die alte
  direkte CLI bleibt gesperrt. Alte Kontextauswahl wird nicht als aktueller
  Projektkontext verwendet.
- `scripts/helmut-hybrid.js`: Auftraege, Reparaturgrenzen, neues Pruefgespraech,
  Aktivierungstor, Modus und persistente Quittungen.
- `scripts/hybrid/provider.py`: kleiner Transportadapter fuer dasselbe bestehende
  lokale `~/.codex-deepseek/budget-runtime.py` und `budget.sqlite3`. Kein zweites
  Kostenbuch, keine neuen Budgets, kein verschachteltes `codex exec`. Runtime und
  Budgetkonfiguration sind per SHA256 gebunden; Drift sperrt statt still zu wechseln.
- Bestehender macOS-Schluesselbunddienst `helmut-deepseek-api-key`, alternativ
  ausschliesslich `DEEPSEEK_API_KEY`. Keine Env-Datei wird eingelesen. Keine Secrets
  in Argumenten, Aufgabenakten oder Antworten.
- `~/bin/helmut-router` enthaelt alte Terra-Regeln; `~/bin/helmut-deepseek` startet
  einen alten interaktiven Codex-Helfer. Beide bleiben erhalten und werden fuer
  diesen Entwicklungsweg nicht verwendet oder gemeinsam umkonfiguriert.

Die offiziellen [DeepSeek-Modell- und Preisangaben](https://api-docs.deepseek.com/quick_start/pricing/)
benennen `deepseek-flash` und `deepseek-v4-pro` sowie Responses-Unterstuetzung.
[GET /models](https://api-docs.deepseek.com/api/list-models/) liefert die fuer den
vorhandenen Zugang angebotenen Modelle und Faehigkeiten. `models` ist ein expliziter
rein lesender Metadatenabruf, keine Inferenz, Delegation oder Aktivierung.
Der Adapter versendet ausschliesslich Text ohne Tools, Vorgespraech oder Dateien.
Angeforderte und zurueckgemeldete Modellkennung muessen uebereinstimmen.

Die [Codex-Konfigurationsreferenz](https://learn.chatgpt.com/docs/config-file/config-reference)
beschreibt Modell und modellabhaengige Denkstufen. Ein gesetzter Startparameter
beweist keine tatsaechlich laufende Sitzung. Vor Delegation wird der aktive lokale
Sitzungslog an `CODEX_THREAD_ID`, Repository, Modell und Denkstufe gebunden.

## Start, Umschaltung und Aktivierung

In einem normalen lokalen Terminal startet der neue, repositorygebundene Launcher:

```bash
node scripts/helmut-dev.js openai medium
node scripts/helmut-dev.js hybrid medium
# Fuer eine schwierige Freigabeentscheidung explizit: hybrid high
```

Er verwendet GPT-6.2 Sol und vorhandene ChatGPT-Anmeldung. API-Schluessel werden
nicht an Codex weitergereicht. Keine globale Codex-Konfiguration wird veraendert;
ein Start innerhalb einer bestehenden Codex-Sitzung ist gesperrt. Ein Modellwechsel
im Desktop erfolgt durch den Betreiber. Die Tokenmetadaten einer alten Sitzung
werden dadurch nicht rueckwirkend zu einem GPT-6.2-Beleg. Fuer den nativen Testlauf
ist gegebenenfalls eine eng begrenzte Codex-Befehlsfreigabe noetig: macOS
verweigert das Setzen einer weiteren Sandbox innerhalb der aeusseren Sandbox.
Dabei bleibt der Helfertest selbst in der strengeren Betriebssystem-Sandbox.

```bash
node scripts/helmut-hybrid.js status
node scripts/helmut-hybrid.js models
node scripts/helmut-hybrid.js budget
node scripts/helmut-hybrid.js usage auftrag-id /private/path/current-session.jsonl
node scripts/helmut-hybrid.js activate /private/path/activation.json
node scripts/helmut-hybrid.js run /private/path/task.json
node scripts/helmut-hybrid.js openai
```

`openai` sperrt neue DeepSeek-Auftraege und startet keinen OpenAI-API-Aufruf. Eine
laufende Aufgabenlease verhindert eine konkurrierende Modusumschreibung. Erst den
laufenden Aufruf sauber abschliessen/lesend klaeren, dann umschalten; niemals
Lease oder UNKNOWN-Reservierungen blind loeschen. Keine automatische kostenpflichtige
Rueckleitung zu OpenAI, kein automatisches Wiederanlaufen oder Modellausweichen.

Aktivierung verlangt kumulativ:

1. Abgeschlossenen parallelen Sprint `01a22334-906a-7e42-83cc-6d4e9629d5a5`: aktuelle
   App-Quittung `wait_threads`, `idle` und `latestTurn.status:completed`, maximal
   fuenf Minuten alt, plus passender lokaler Original-Rollout mit letztem
   Lebenszyklusereignis `task_complete`, erneut vor dem Aktivierungsschreiben geprueft.
2. Sauberen integrierten Code im aktuellen `origin/main`; konkrete eigene gemergte
   Hybrid-PR mit allen Kontrolldateien, unveraenderten Inhalten vom geprueften
   PR-Kopf und beiden abgeschlossenen erfolgreichen Pflichtchecks. Kein anderer
   offener/roter PR-Check. Kein beliebiger historischer Merge als Ersatz.
3. Gebundenen unabhaengigen Reviewbeleg am exakten PR-Kopf und Kontrollcode-Hash,
   anderer Kontext als der aktive Orchestrator. Die initiale Einrichtung erfolgt
   vor Aktivierung mit OpenAI-Vorabreview; das ist kein behaupteter DeepSeek-Review.
4. Aktiven GPT-6.2-Sol-Orchestrator mit Medium/High im richtigen Repository und
   aktuelle Modellmetadaten vom bestehenden DeepSeek-Zugang.

Die private Aktivierungsdatei enthaelt `observed_at` (ISO-Zeitstempel), den echten
`wait_threads`-Rueckgabewert unter `sprint`, `sprint_log`, `session_log`, `pr`,
`executor_context` und `independent_review` mit `head`, `status:accepted`, `context`
und `control_sha256`. Der Orchestrator uebernimmt diese Werte aus Originalbelegen;
er erfindet keine Freigabe. Die lokale Vertrauensgrenze ist der autorisierte
Orchestrator auf diesem Mac, kein Schutz gegen einen boeswilligen Mac-Betreiber.

Modus und Akten liegen ausschliesslich unter `~/.codex-deepseek/helmut-hybrid/`
(Verzeichnis 0700, Dateien 0600). Es gibt eine gemeinsame atomare Dispatchlease fuer
Auftraege und Moduswechsel. Ein Absturz laesst die Lease stehen; kein Stale-Takeover.
Vor der naechsten echten Delegation muss der Kontrollcode noch dem aktivierten Hash
entsprechen und die aktivierte Integration Vorfahr des Arbeitskopfs sein.

## Aufgabenbindung und Abnahme

Eine private Aufgaben-JSON enthaelt diese Felder:

- `id`: stabiler Auftragsbezeichner; `agent_role:orchestrator`, kein `parent_task`.
- `goal`, `acceptance`: kleines Ziel und konkrete pruefbare Kriterien.
- `complexity:standard|complex`.
- `classification:reviewed-development-code-no-personal-data`: ausdrueckliche
  Datenklassifikation nach Pruefung durch den Orchestrator.
- `session_log`: Original-Rollout der aktuellen Orchestratorsitzung.
- `files`: explizite versionierte Dateipfade, `editable` und jeweiliger `sha256`.
- `tests`: unveraenderte versionierte `scripts/*-test.js` mit `id`, `path`, `sha256`.

Nur saubere eigene `codex/`-Arbeitszweige ohne ignorierte Zusatzdateien werden
akzeptiert. Pfade sind begrenzt auf Textcode/-dokumentation innerhalb des Worktrees;
Symlinks, private/Production-Verzeichnisse, Secrets, Binaerdaten, Migrationen und
Router-/Schutzcode als Helferschreibziel sind gesperrt. Maximal zwoelf Quelldateien
und acht Tests, 50 KB je Datei, 100.000 Zeichen Kontext; keine Repositoryvollanalyse.
Ein heuristischer Inhaltsfilter ist Zusatzschutz, **keine Datenschutzgarantie**.

Hosttests laufen ueber `scripts/lokal.js` zusaetzlich in einer macOS-Sandbox mit
synthetischem HOME: kein Netzwerk, kein Zugriff auf den echten Home-/Git-/Secret-
Bestand, kein fremdes ausfuehrbares Programm, Schreibzugriff nur im eigenen Temp-Verzeichnis; der Worktree bleibt fuer
Tests schreibgeschuetzt. Fehlt diese Betriebssystemgrenze, wird
nicht auf einen ungeschuetzten Testlauf zurueckgefallen. Der Test muss unter diesen
Grenzen funktionieren; Netz-/DB-/Browsergesamttests werden nicht so delegiert.

Erstimplementierung plus maximal zwei Flash-Reparaturen, danach maximal zwei
Pro-Reparaturen; bei komplexem Pro-Start Erstimplementierung plus zwei Reparaturen.
Jede fachlich gruene Fassung erhaelt einen neuen Pro-Abnahmekontext. Abgelehnte
Abnahme verbraucht den verbleibenden Reparaturpfad. Nach erschoepftem Pfad endet die
Aufgabe mit Test-/Fehlerursachen; kein weiterer Helfer wird automatisch gestartet.
Technische Fehler/Timeout/UNKNOWN stoppen sofort ohne Providerretry.

Globale Lease und persistente ID-/Inhaltsbindung sperren doppelte Auftraege und
widerspruechliche Routerarbeit. Nicht teilnehmende Sprints muss der Orchestrator
weiterhin pruefen. Ein semantisch neu formulierter Auftrag ist keine technische
Moeglichkeit, eine verbrauchte Reparaturfreigabe wiederzuverwenden.

Einmalige Dispatchtickets binden Provideraufrufe an laufende Aufgabe, aktuellen
Orchestrator, Requesthash und Modusgeneration. Helfer sehen weder Tickets noch
Aufgabenablage. Quelldrift, Aenderungen ausserhalb der Schreibziele, Index-/HEAD-
Aenderungen und neue/ignorierte Dateien sperren die Abnahme. Der neue Pro-Kontext
bekommt finale Quellen, unveraenderte Tests und echte Hostquittungen. Erfolg
verlangt alle Kriterien, gruene Tests, keine offenen Fehler/Sicherheitsrisiken und
unveraenderten Abschlussstand. Danach sofort Schluss; kein weiterer Modellaufruf.

## Verbrauch und Rueckweg

Aufgabenakten enthalten je Aufruf Rolle, Modell, separaten Kontext, Tokenbeleg,
Kosten und ID des bestehenden Kostenbuchs. Reserviert wird vor Versand; bekannte
Kosten werden vor Inhaltsauswertung quittiert. Bei unklarem Ausgang bleibt die
Reservierung gebunden, ohne Wiederholung. Alte Tages-/Laufgrenzen, Warnungen und
Peak-Sperre bleiben erhalten. Es gibt keine automatische Budget-/Tokenverdopplung.
Eine neue Inferenz hat maximal 32.768 Ausgabetokens und einen festen Timeout.

Der `usage`-Checkpoint ordnet beobachtete Tokenzaehler-Inkremente der angegebenen
Aufgabe und dem tatsaechlichen Modell zu; wiederholte Zaehler werden nicht doppelt
gebucht. Der Orchestrator setzt Checkpoints an Auftragsgrenzen. Ein erster oder neuer
Aufgaben-Checkpoint setzt nur eine Baseline und bucht keine historischen Tokens.
Die CLI bindet ihn an die aktuelle aktive Sitzung und dasselbe Repository. Es ist keine
Creditabrechnung. Der Aufgabenbeleg beim Dispatch enthaelt zusaetzlich den
kumulativen Sitzungsstand; dieser ist nicht als Aufgabenverbrauch zu addieren. OpenAI-Credits und
DeepSeek-USD werden niemals zusammengerechnet. Gemeldeter Restbestand: 3.770 OpenAI-
Credits; ohne abrechnungsfaehige Quelle bleibt er unbestaetigt. Unbekannte Kosten
oder Credits werden nicht als null ausgewiesen.

Rueckweg ist der explizite OpenAI-Modus; Code, Belege und bestehende Infrastruktur
bleiben erhalten. Bei Routerfehlern keine Helferkette, kein neuer Dienst und kein
Production-Umbau. Die Produktfertigstellung hat Vorrang vor Ausbau des Routers.

## Nachweisstand

Isolierter Branch `codex/hybride-entwicklung-20261128`, Ausgang `cac061bf`.
Initiale 13 Offlinegruppen gruen; unabhaengiger GPT-6.2-Sol-High-Vorabreview fand
Luecken im Aktivierungstor, Testzugriff, Moduswechsel und Kostenjournal. Diese
Erstbefunde bleiben erhalten und werden gezielt nachgeprueft. Der erweiterte
Pruefstand und Integration werden erst nach echtem Nachweis hier ergaenzt.

Vor Aktivierung: **keine echte Flash-/Pro-Delegation, keine DeepSeek-Kosten fuer
Inferenz, kein erfolgreicher Live-/Eskalationsnachweis behauptet**. Rein lesende
Modellmetadaten sind getrennt auszuweisen. `live_delegation_verified:false` bleibt
bis zu einem echten abgenommenen Auftrag korrekt.

Rein lesender Live-Modellkatalog am 28.11.2026 bestaetigt beide Kennungen und
Denkstufe `high`; keine Inferenz dabei. Bestehendes DeepSeek-Tageskostenbuch:
0 USD bestaetigt, 0 reserviert, 0 UNKNOWN; alter Tagesdeckel 10 USD unveraendert.
Das ist keine zusaetzliche Kostenfreigabe oder neue Production-Grenze.

Gezielter Endstand vor PR: 18/18 Hybridgruppen einschliesslich nativer
Datei-/Shellschutzprobe und OpenAI-Baseline, 7/7 synthetische Transporttests,
31/31 unveraenderte Dateiroutertests. Alle ueber `scripts/lokal.js`; keine Inferenz.
Die grosse Pflichtabnahme folgt ausschliesslich ueber bestehende GitHub-CI.
