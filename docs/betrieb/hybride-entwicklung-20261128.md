# Hybride HELMUT-Entwicklung in Codex

**Historischer Betrieb.** Am 30.11.2026 für neue Aufträge deaktiviert. Die
folgenden Befehle und Nachweise dokumentieren den früheren Ablauf und dessen
Rückweg. Eine Reaktivierung setzt eine neue Betreiberentscheidung voraus.
[Aktueller Arbeitsablauf](mac-arbeitsablauf-20261128.md#direktes-deepseek-in-codex)

**Am 28.11.2026 um 23:14 Uhr Berliner Zeit aktiviert.** Grundlage ist der
integrierte Stand `40614364`. Fuer den aktuellen lokalen Modus gilt die Ausgabe
von `node scripts/helmut-hybrid.js status`. [Aktivierungs- und Delegationsnachweis](#nachweisstand)

Der [geschützte Zed-Arbeitsbereich](mac-arbeitsablauf-20261128.md#geschützter-zed-arbeitsbereich)
ist der aktuelle lokale Weg für Flash High, auch für komplexe Aufgaben und Orchestrierungsplanung.
Zed-Aufträge und Kosten erscheinen in der Zed-Auftragsakte und im Zed-Kostenbuch.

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

`status` liest den gespeicherten Modus und die Live-Quittierung der aktuellen
Modusgeneration. `orchestrator_required` gibt die Modellanforderung an. Das
tatsaechliche Modell und die Denkstufe werden fuer jede Delegation anhand des
aktiven Sitzungsevents geprueft. Der Orchestrator startet jeden konkreten Auftrag
explizit mit `run`. Ein Hauptcheckout mit lokalen Zusatzdateien kann den Status
lesen. Fuer den Auftrag ist ein sauberer `codex/`-Worktree erforderlich.

Aktivierung verlangt kumulativ:

1. Abgeschlossenen parallelen Sprint `01a22334-906a-7e42-83cc-6d4e9629d5a5`: aktuelle
   App-Quittung `wait_threads`, `idle` und `latestTurn.status:completed`, maximal
   fuenf Minuten alt, plus passender lokaler Original-Rollout mit letztem
   Lebenszyklusereignis `task_complete`, erneut vor dem Aktivierungsschreiben geprueft.
2. Sauberen integrierten Code im aktuellen `origin/main` und eine konkrete eigene
   gemergte Hybrid-PR. Mindestens eine Hybrid-Kontrolldatei muss im PR-Diff und
   in der Wirkung des Merge-Commits enthalten sein. Alle Kontrollinhalte
   muessen bytegleich zum geprueften PR-Kopf sein. Beide Pflichtchecks muessen
   am selben Kopf erfolgreich abgeschlossen sein, ohne offenen oder roten
   PR-Check.
   Massgeblich ist der neueste kanonische PR-Lauf am exakten Kopf. Ein frueherer
   fehlgeschlagener Check ist nur ersetzt, wenn GitHub seinen abgeschlossenen
   Job samt Lauf und Versuch vor dem Start des neueren Laufs belegt und der
   gleichnamige Job dort eindeutig erfolgreich ist. Offene, aktuelle rote und
   nicht eindeutig zuordenbare Checks sperren die Aktivierung.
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
- Optionales `repair:false` begrenzt den Auftrag auf einen Ausfuehrungsversuch
  und hoechstens einen separaten Review. Ohne dieses Feld gilt der uebliche
  Reparaturpfad.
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
Bei gruenem Ausfuehrerstatus, gruenen Kriterien und Hosttests sowie leeren
`errors` geht die Fassung direkt in einen neuen Pro-Abnahmekontext. Dieser
verantwortet die abschliessende technische Abnahme selbst und gibt sein Urteil
in derselben Antwort ab. Hinweise im Auftrag auf eine spaetere Pruefung
aendern diese Rolle nicht. Er prueft Ausfuehrerhinweise, Hostquittungen und
offene Befunde der vorigen Abnahme eigenstaendig. Solche Befunde bleiben auch fuer
jeden weiteren Reparatur-Ausfuehrer sichtbar. Geloeste Befunde und allgemeine
Hinweise verhindern die Abnahme nicht. Abgelehnte Abnahme verbraucht den
verbleibenden Reparaturpfad. Nach erschoepftem Pfad endet die Aufgabe mit
Test- und Fehlerursachen.
Technische Fehler, Timeouts und UNKNOWN stoppen sofort. Ein geschlossenes
`run`-Ergebnis ohne Abnahme gibt die Aufgabenquittung aus und beendet den
Prozess mit einem Fehlercode.

Globale Lease, Auftrags-ID und persistente Inhaltsbindung sperren doppelte
Auftraege und widerspruechliche Routerarbeit. Fuer neue Sperreintraege zaehlen
Ziel, Kriterien und Dateipfade. Kriterienreihenfolge und aeussere Leerzeichen
in Ziel oder Kriterien aendern die Bindung nicht. Historische Sperreintraege
bleiben mit ihrem urspruenglichen Hash erhalten. Nicht teilnehmende Sprints und
inhaltlich umformulierte Auftraege muss der Orchestrator weiterhin abgleichen.
Eine Umformulierung darf verbrauchte Reparaturfreigaben nicht erneut eroeffnen.

Einmalige Dispatchtickets binden Provideraufrufe an laufende Aufgabe, aktuellen
Orchestrator, Requesthash und Modusgeneration. Die Aufgabenakte speichert
`transport_ticket` vor dem Aufruf. Damit ist die lokale Quittung
`transport-<transport_ticket>.json` auch nach einem Prozessabbruch zuordenbar.
Fehlende Quittungen beweisen keinen auf Anbieterseite ungesendeten Auftrag.
Helfer sehen weder Tickets noch Aufgabenablage. Quelldrift, Aenderungen
ausserhalb der Schreibziele, Index-/HEAD-
Aenderungen und neue/ignorierte Dateien sperren die Abnahme. Der neue Pro-Kontext
bekommt finale Quellen, unveraenderte Tests und echte Hostquittungen. Der Host
gleicht alle Ausgangsquellen und Tests vor dem Versand bytegenau mit dem
anfaenglichen Commit ab. Pro erlaubter Aenderungsdatei liefert er den
vollstaendigen Diff sowie Vorher- und Nachher-SHA256. Die Patches haben zusammen
maximal 16 KiB. Bei zu grossem Diff oder Drift stoppt der Router vor dem Review.
Git-Diff-Helfer und Textkonverter sind deaktiviert. Erfolg
verlangt alle Kriterien, gruene Tests, keine offenen Fehler/Sicherheitsrisiken und
unveraenderten Abschlussstand. Danach sofort Schluss; kein weiterer Modellaufruf.

## Verbrauch und Rueckweg

Aufgabenakten enthalten je Aufruf Rolle, Modell, separaten Kontext, Tokenbeleg,
Kosten und ID des bestehenden Kostenbuchs. Reserviert wird vor Versand; bekannte
Kosten werden vor Inhaltsauswertung quittiert. Bei unklarem Ausgang bleibt die
Reservierung gebunden, ohne Wiederholung. Alte Tages-/Laufgrenzen, Warnungen und
Peak-Sperre bleiben erhalten. Es gibt keine automatische Budget-/Tokenverdopplung.
Eine neue Inferenz hat maximal 32.768 Ausgabetokens. Python und der wartende
Node-Prozess nutzen die gebundenen Grenzen aus `scripts/hybrid/transport-limits.json`.
Flash hat eine Gesamtfrist von 300 Sekunden und die bisherige Fortschrittsfrist
von 120 Sekunden. Pro hat eine Gesamtfrist von 1.200 Sekunden und darf innerhalb
dieser Frist auch laenger auf die Anbieterantwort warten. Node raeumt jeweils
50 Sekunden fuer Start, Schluesselbund und Quittierung ein.

Der direkte Responses-Transport verwendet ausschliesslich HTTPS zu
`api.deepseek.com`, ohne Weiterleitungen, Proxy oder automatische Wiederholung.
Die private Quittung unterscheidet Wartezeit vor Bestaetigung, Wartezeit danach
und tatsaechliche Text- oder Reasoning-Deltas durch Zeitpunkte und Zaehler.
Verbindungszeichen verlaengern keine Frist und zaehlen nicht als Fortschritt.
Lokale Fristen, I/O-Timeout und Streamabbruch vor dem Endereignis sind getrennt
gekennzeichnet. Nur ein Endereignis mit bestaetigten Nutzungsdaten wird
abgerechnet. Vor der Endquittung bleibt die zuletzt bestaetigte Antwort-ID
erhalten, sofern sie vorliegt.

Das [offizielle DeepSeek-Beispiel](https://api-docs.deepseek.com/guides/responses_api/)
belegt SDK-Kompatibilitaet fuer Responses. Das
[OpenAI Python SDK](https://github.com/openai/openai-python#timeouts) bietet
HTTP-Timeouts und abschaltbare Wiederholungen, ersetzt aber die lokale
Gesamtfrist, Fortschrittsmessung und Quittungsbindung nicht. Der bestehende,
bereits direkt verifizierte Transport bleibt daher im Einsatz.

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

[PR #1377](https://github.com/ernisch/helmut-pilot/pull/1377) integrierte den
Hybridrouter am 28.11.2026 als `dcb28229`. Der unabhaengige Vorabreview und beide
[Pflichtchecks](https://github.com/ernisch/helmut-pilot/actions/runs/46190731706)
waren am geprueften Kopf gruen. Lokal bestanden 18 Hybridgruppen einschliesslich
nativer Sandboxprobe, sieben synthetische Transporttests und 31 Dateiroutertests.

Der erste echte synthetische Auftrag umfasste drei Flash-Aufrufe, eine
Pro-Ausfuehrung und eine separate Pro-Abnahme. Flash aenderte den Export sofort
korrekt, der unveraenderte Sandbox-Hosttest war gruen. Allgemeine Hinweise zur
Hostausfuehrung, zum bereits korrekten Stand und zu hypothetischem SHA-Drift
loesten dennoch drei weitere Ausfuehreraufrufe aus. Die Abnahme war gueltig,
das Ziel des sofortigen Abschlusses blieb offen. Das Kostenbuch bestaetigte
0,008153 USD ohne offene oder unbekannte Reservierungen. Die originale
Aufgabenquittung bleibt ausserhalb von Git erhalten.

Der anschliessende OpenAI-Rueckweg sperrte den Versand vor jeder Inferenz.
Nach erneuter Aktivierung beginnt jede Modusgeneration mit
`live_delegation_verified:false`. Die fruehere angenommene Quittung bleibt
gueltig fuer ihre Generation.

[PR #1378](https://github.com/ernisch/helmut-pilot/pull/1378) integrierte die
direkte Review-Uebergabe als `ec9a599f`. Im zweiten synthetischen Auftrag
kam Pro direkt nach der ersten Flash-Aenderung und dem gruenen Hosttest
zum Zug. Der exakte Inhalt der Aenderung war fuer Pro anhand der Endfassung
und Dateiliste allein nicht beweisbar. Der Auftrag endete am Reparaturlimit
mit zehn quittierten Aufrufen und 0,040966 USD. Der damalige CLI-Exitcode
war trotz fehlender Abnahme 0. Beide Live-Akten und ihre zusammen
0,049119 USD bleiben in der Entwicklungskostenbuchung erhalten.

[PR #1379](https://github.com/ernisch/helmut-pilot/pull/1379) band die unabhaengige
Abnahme an den vollstaendigen Host-Diff. Nach beiden gruenen Pflichtchecks und
der Aktivierung auf `40614364` erreichte der dritte synthetische Standardauftrag
am 28.11.2026 um 23:15 Uhr Berliner Zeit `accepted`. Die lokale Originalquittung
enthaelt eine Flash-Ausfuehrung, einen gruenen Sandbox-Hosttest und eine Pro-Abnahme
in separatem Kontext. Beide Aufrufe sind ueber insgesamt 0,004865 USD quittiert.
Der Router meldete daraufhin `live_delegation_verified:true` fuer diese
Modusgeneration. Die Originalquittung liegt ausserhalb von Git.

Am 29.11.2026 endete ein spaeterer Pro-Auftrag mit bestaetigter Antwort-ID nach
dem damaligen lokalen 300-Sekunden-Limit (`stream-total-timeout`). Die Quittung
belegt keinen Verbindungsabbruch und keinen endgueltigen Anbieterstatus. Der
fruehere Timeout ohne Antwort-ID erlaubt keine entsprechende Ursachenbindung.
Beide Originalquittungen und die ungeklärten Reservierungen von 0,263504 USD
und 0,233633 USD bleiben im bestehenden Kostenbuch erhalten.
