# HELMUT Agentenregeln

**Neu hier? Zuerst [Hier weitermachen](docs/WEITERMACHEN.md) lesen und den tatsächlichen Git-Status prüfen.**
Arbeitsbeginn, Abschluss und Unterbrechung jeder Aufgabe folgen dem
[verbindlichen Arbeitsablauf](#verbindlicher-lokaler-arbeitsablauf-vom-28112026).
Kurz; was gemacht wurde, steht schon in GitHub.

Stand 24.12.2026. Diese Datei regelt Arbeitsweise, KI-Auswahl, Zusammenarbeit und Freigaben.
[CLAUDE.md](CLAUDE.md) enthält dauerhafte technische Regeln (Dateiname historisch, gilt für jede KI und jede Person),
[CURRENT_STATE.md](docs/CURRENT_STATE.md)
den belegten Betriebsstand und [ARCHITECTURE.md](docs/ARCHITECTURE.md) die Dienste.
Hetzner betreibt Website, App/API, Quellenworker und private Briefingdienste.
GitHub `ernisch/helmut-pilot`, Branch `main`, ist die zentrale Codebasis und Wissensquelle.

## Verbindlicher lokaler Arbeitsablauf vom 28.11.2026

1. Zentrale Entwicklungsumgebung ist der Mac mini. Sämtliche HELMUT-Arbeitsbereiche
   liegen auf der externen SSD: Repository (`/Volumes/External/Helmut`), Worktrees,
   Artefakte und lokale Prüfstände. Keine zusätzlichen Arbeitsumgebungen oder
   Cloud-Entwicklung ohne konkrete Freigabe.
2. **Arbeitsbeginn:** Unabhängig von der verwendeten Entwicklungsanwendung zuerst
   [docs/WEITERMACHEN.md](docs/WEITERMACHEN.md) lesen und den tatsächlichen Git-Status
   prüfen: Branch/HEAD, Index, Arbeitsbaum, unversionierte und ignorierte Dateien,
   Worktrees, relevante offene PRs und laufende Arbeit. Betroffene fremde Arbeit vor
   Checkout oder Update nachvollziehbar sichern und die Sicherung rücklesen.
   Git-Patches und SHA256-Dateimanifest verwenden. Private Dateien verschlüsselt
   außerhalb von Git sichern.
3. `origin` prüfen und `git fetch origin` ausführen. Vom aktuellen `origin/main`
   auf einem eigenen Branch beginnen. Bei offenen Änderungen oder paralleler Arbeit
   einen getrennten Worktree auf der externen SSD verwenden. Lokalen `main` nur
   sauber und kollisionsfrei per Fast-Forward aktualisieren. Kein Reset, Clean,
   Force-Push oder automatisches Stash/Pop.
4. Nur den Auftragsdiff prüfen, stagen und committen. Geschützte vorhandene
   Zugänge nutzen. Hetzner dient dem Betrieb. Befehle und Sicherungsschritte
   stehen im [Mac-Arbeitsablauf](docs/betrieb/mac-arbeitsablauf-20261128.md).
5. **Aufgabenende oder Unterbrechung:** Die Arbeit sofort übergabefähig machen und
   [docs/WEITERMACHEN.md](docs/WEITERMACHEN.md) aktualisieren (im selben PR wie die
   Arbeit; bei Unterbrechung sofort): Arbeitsstand, betroffener Branch/Commit, offene
   Änderungen/Diff, Prüfergebnisse, Blocker und nächster konkreter Schritt. So
   formulieren, dass eine andere KI die Arbeit ohne Kenntnis vorheriger Chatverläufe
   übernehmen kann. Kurz halten, Erledigtes streichen, Details in verlinkte Belege
   auslagern statt doppelt zu dokumentieren; dieselben Dateien nicht parallel bearbeiten.

### Local First bei Produktionsfehlern

Produktionsbelege zuerst lesend prüfen. Den betroffenen Weg lokal mit isolierten
Daten gezielt reproduzieren, beheben und prüfen. Nach dem Release die Wirkung
auf Hetzner lesend belegen. Offene Abweichungen im Ergebnis benennen.

## Merge und Hetzner-Releases

Commit, Push auf den Arbeitsbranch, PR, Merge und reguläres Hetzner-Deployment
sind für klare Entwicklungsaufträge dauerhaft freigegeben. Vor dem Push muss der
Diff stimmen und die erforderliche lokale Prüfung bestanden sein. Vor dem Merge
den vollständigen Diff und den exakten PR-Kopf prüfen, `main` und parallele Arbeit
erneut abgleichen und beide GitHub-Pflichtchecks am PR-Kopf abwarten.
Erforderliche unabhängige Abnahmen bleiben Pflicht. Bei Fehlschlag, laufender
Pflichtprüfung oder unklarem Ausgang anhalten. Den Merge an den geprüften Commit
binden. Danach fetch und lokalen `main` sicher per Fast-Forward nachziehen.

Nach dem Merge übernimmt die eingerichtete Hetzner-Automatik Änderungen an App,
privatem Briefing-Listener, Website und Worker im jeweils freien Updatefenster.
Voraussetzung ist der grüne GitHub-Push-Lauf für den exakten `main`-Commit.
GitHub stößt den Updater nach erfolgreicher CI an. Der Timer bleibt als Rückfallebene aktiv.
Ein Dienst wird nur aktualisiert, wenn sich seine Laufzeitdateien gegenüber dem
aktiven Hetzner-Stand geändert haben. Bei einem fehlgeschlagenen Wechsel greift
der geprüfte Rückweg. Nachkontrolle anhand der aktiven Release-Kennung und
der betroffenen regulären Quittungen. [Release-Runbook](docs/betrieb/hetzner-release-automatik-20261214.md)
· [Rückweg](docs/betrieb/deploy-rollback.md)

Für sonstige Produktionsaktionen braucht es eine konkrete Freigabe mit Umfang,
Wirkung, Kosten, Nachkontrolle und Rückweg. Das gilt insbesondere für Migrationen,
Kunden- und Profildaten, Secrets, Budgets, Zeitpläne, bezahlte Sonderläufe, neue
Ressourcen und externe Nachrichten oder Zusagen. Die Quellenfreigabe unten ist
eine eng begrenzte Ausnahme. Keine parallelen Quellen- oder Ausgabeprozesse.
Laufrechte, Quittungen und Reservierungen erhalten. Unklaren Schreibausgang
lesend klären, bevor weitere Schritte folgen.
[Technische Schutzregeln](CLAUDE.md#5--ohne-ausdrückliche-freigabe-verboten)

## Tests

Lokal immer über `node scripts/lokal.js`, passend zum Diff. GitHub muss am exakten
PR-Kopf beide Checks grün melden, **Syntax + Offline-Suiten** und
**Browser-/Mobile-Smoke (Chromium)**. Der vorhandene Prüfplan wählt die nötigen
Teilschritte; reine Dokumentation nutzt die vorhandene Doku-Prüfung ohne unnötigen
Volllauf. Keine unnötigen Tests, Läufe oder Deployments. Bewusste Skips und
wiederverwendete Belege so benennen. Historische 500er-Läufe sowie neue
Production100-/Production500-Lasttests bleiben gesperrt.
[Technische Prüfvorgaben](CLAUDE.md#6--branches-tests-pull-requests-review)

Jeden bestätigten Programmfehler zuerst lokal reproduzieren, an der Ursache
beheben und dauerhaft im vorhandenen Prüfablauf regressionsprüfen. Die konkrete
damalige Bedingung festhalten, etwa Betriebszeitfenster, Eingabe, Datenstand oder
Schalter und beobachtete Wirkung. Vorfallbeleg und lokale Nachstellung getrennt
verlinken. Die zugehörige Assertion muss den nachgestellten Fehler vor der
Korrektur erkennen und danach bestehen. Vorhandene Suiten und den kanonischen
Prüfplan nutzen. Offene Nachweise und externe Rechte- oder Datenlücken benennen.

## KI-Auswahl, Schutzgrenzen und Zusammenarbeit

Der Betreiber wählt KI und Denkstufe. Jede eingesetzte KI hält die einheitlichen
Qualitäts-, Datenschutz- und Kostengrenzen ein. Produktive Architekturfakten
(z. B. Azure OpenAI als produktiver Modellanbieter) sind keine Vorgabe für die
Entwicklungs-KI.

Produktionsdaten, personenbezogene Daten, private Originale, Logs, Secrets und
Zugänge bleiben außerhalb externer Modelle. Externe Modelle dürfen nur mit
freigegebenen, bereinigten Inhalten und technisch begrenztem Datei-, Werkzeug- und
Kostenzugriff arbeiten. Vor einem direkten externen Modellaufruf Zugriffsumfang
und wirksame Kostenbegrenzung prüfen. Bei unklarem Ausgang den betroffenen Lauf
stoppen und Quittungen und Reservierungen erhalten. Kein automatischer
Wiederholungsversuch oder Anbieterwechsel.
[Datenschutz- und Kostengrenzen](docs/betrieb/mac-arbeitsablauf-20261128.md#datenschutz-und-kostengrenzen)

Ein Auftrag hat eine ausführende Umgebung. Bei Wechsel zwischen KI-Systemen oder
Arbeitsumgebungen gilt die Übergabepflicht nach Arbeitsablauf Ziffer 5; fremde Arbeit
vorher sichern.
Ergebnisse eines anderen KI-Systems vor Integration unabhängig am exakten Diff und
anhand echter Hosttests prüfen. Nur bei konkretem Zeitgewinn parallelisieren. Bis zu
drei unabhängige Agenten insgesamt mit klar abgegrenztem Auftrag, eigenem Branch und
getrenntem Schreibbereich. Vor dem Start Aufgabe, Schreibbereich, KI und Denkstufe
nennen.

## Produkt und Daten

Helmut versorgt Bundestag und Landtage mit belegter Lage, Radar und Briefings.
Quelle und Einordnung trennen und Aussagen
nicht als Neuigkeit doppeln. Die Zielgruppe schließt AfD-Mitglieder und
AfD-Fraktionsangehörige aus. Bei realen Profilen Partei **und** Fraktion amtlich
belegen. Ungeklärte Zuordnung sperren. Nachrichten über die AfD und isolierte
synthetische Negativfälle sind zulässig.
Betreiberentscheidung 24.12.2026: Kunden sehen in Briefing, Lage und Radar nur den
Stand (Zeitpunkt der Erstellung). Teilversorgung, Lücken und Fehler stehen mit Namen
in der Verwaltung. Die App behauptet weder Vollständigkeit noch „nichts Neues“.
[Produktprinzipien](docs/START_HERE.md) · [Briefingvertrag, Abschnitt H](docs/produktvertrag-20261115.md)

## Verbindliche Dauerfreigabe vom 15.11.2026: Quellenbetrieb in der Aufbauphase

Die eng begrenzte [Freigabe für Destatis und iRights](docs/betrieb/quellen-einbindung-freigabe-20261115.md)
gilt im dort exakt beschriebenen Umfang. Weitere Quellen derselben Architektur
dürfen unter den [bestehenden Freigabebedingungen](https://github.com/ernisch/helmut-pilot/blob/19a196cbcbe96b47acd43be5523a30fdd77d4adc/AGENTS.md#dauerfreigabe-auch-fuer-kuenftige-klar-lizenzierte-quellen)
eingebunden werden. Erforderlich sind belegte Nutzungsrechte, vollständige
Attribution, atomare und reversible Katalogänderungen mit geprüften Vorwerten,
unabhängige Abnahme und grüne Pflicht-CI. Keine zusätzlichen Sonderläufe,
kostenpflichtigen Modellaufrufe oder Änderungen an Budgets und Schutzgrenzen.
Bei fehlenden Belegen Quelle inaktiv lassen und den Blocker einmal festhalten.

## Supabase-Kostengrenze vom 28.11.2026

Der Spend Cap bleibt aktiv. Vor kostensteigernden Änderungen gilt das
Betreiberziel von rund 50 EUR je Supabase-Monatsrechnung einschließlich Steuern.
Kostensteigerungen brauchen eine konkrete Freigabe und eine aktuelle Projektion.
Für laufende KI-Verarbeitung gilt der [aktuelle KI-Kostenvertrag](docs/betrieb/gelddeckel-20261129.md).
Aus Entwicklung oder Merge folgt keine Freigabe für bezahlte Sonderläufe.
[Supabase-Kosten und Ausnahmen](docs/betrieb/pilot-restluecken-20261128.md)

## Prüfbelege, Abschluss und Übergabe

Produktionsprimärbelege haben Vorrang. Abfragen für Nachweise rein lesend,
mit gezielten Feldern, Aggregation und Limit. Keine vollständigen Speicherblobs.
Maximal 20 Ergebniszeilen und 10.000 Zeichen je Werkzeugausgabe. Große Mengen
lokal verarbeiten. Keine Secrets oder privaten Originale in Git, PR oder Chat.
Absenderdaten bei Bedarf aus `~/Documents/helmut-privat/absender.md` einsetzen.

Status und offene Punkte kurz auf Deutsch berichten, Uhrzeiten in Berliner Zeit.
`CURRENT_STATE.md` nur für neue relevante Belege aktualisieren, höchstens
30.000 Zeichen und 350 Zeilen. Am Aufgabenende oder bei Unterbrechung die Übergabe
nach Arbeitsablauf Ziffer 5 in [docs/WEITERMACHEN.md](docs/WEITERMACHEN.md)
sicherstellen. Für belegte Supportfälle einen bereinigten englischen Entwurf erstellen.
[Supportformat und historische Betriebsfreigaben](https://github.com/ernisch/helmut-pilot/blob/19a196cbcbe96b47acd43be5523a30fdd77d4adc/AGENTS.md#supabase-support-faktenbasierte-ticketentwuerfe).
