# Kontrollierte Quellenwiederaufnahme nach Datenbankausfall

Der Quellenlauf vom 28.11. um 09:00 Berlin endete nach einer belegten
Datenbankunterbrechung ohne vollständige Auftragsbilanz. Der Worker bleibt aktiv;
seine bestehende Automatik stoppt bei failed/UNKNOWN. PR1364 ist auf beiden
Plattformen als0b685583 belegt. Ein Containerneustart hebt den gespeicherten
Fehlerzustand nicht auf. Das Morgenbriefing war bereits vorher unvollständig.

## Kleinste technische Korrektur

Der bestehende ausdrückliche Adminauftrag kann jetzt auch den nativen
Hetzner-Worker ansprechen. Im24h-Modus gilt das bereits regulär verwendete
Tagesmaximum96Fenster/28800Sekunden einschließlich aller bisherigen Buchungen;
der alte Adminpfad war hier noch auf8/2400begrenzt. Originale bleiben16,
Modellaufrufe100mitReserve0, Geld1USD/UTC-Tag und30USDgesamt.

Vor dem Start bindet eine reine GET-Vorschau den konkreten Adminauftrag, UTC-Tag,
Commit, Codehashes, den abgelaufenen einzelnen source_fetch1/3, die vollständigen
Tagesläufe, Quellenkonten, den hundertfach abgerechneten Aufrufbestand und das
vollständige Kostenbuch als Hash. Nur ein fehlgeschlagener Hetzner-Transportlauf
mit genau einem unbestätigten Claim ist zulässig; fremde laufende Aufträge,
Leaseverluste, offene Prozessquittungen und unklare Zähler stoppen.

Die Vorschau gilt fünf Minuten. Der vollständige Vergleich erfolgt erneut
unter derselben nativen globalen Arbeitssperre vor jeder Mengenbuchung.
Normale Quellenslots, Startkulanz und Redaktionspause gelten auch für diesen
Adminweg. Ablehnung vor der Reservierung verbraucht keinen neuen Fensterslot.

Danach läuft genau ein normaler nativer Queue-Drain bis270Sekunden mit
bestehender Abschlussfrist bis290Sekunden. Er bearbeitet die normale Queue,
nicht ausschließlich den einen Quellenauftrag. Die vorhandene Quellenclaim-RPC
kann dessen abgelaufene Lease regulär neu übernehmen. Dokumentanalysen können
ihre normalen CAS-Vorprüfungen ausführen; vorhandene UNKNOWN-CAS und ungeklärte
Geldbindungen erhalten dadurch kein neues Recht. Der bereits voll belegte
100erAufrufzähler verhindert neue bezahlte Modellaufrufe. Kein Sonderreaper,
kein PATCH, keine Versuchs-/Zählerresets und keine Erfolgsumschreibung alter Läufe.

Der neue Lauf erhält einen eigenen Admin-Einmalschlüssel und eine native
Prozessquittung. Erst eine entsprechend der unveränderten Automatik ausreichend
bestätigte neue Bilanz erlaubt die späteren regulären Fenster. Bei unbekanntem
Ausgang, fehlender Quittung, Leaseverlust oder Teilreservierung kein weiterer
Versuch und keine Rückerstattung. Der Operator meldet jeden Teilstand mit
Exit2; ausschließlich ok=true mit Start-/Endquittung und success hat Exit0.
Das ist kein Nachweis vollständiger Morgenversorgung.

## Nachweise

Vorhandene Arbeitsfenster-Suite35/35, Worker einschließlich43gezielter
Bindungs-/Störfälle und unveränderte Automatik-Suite15/15 bestanden.
Ein lokaler reiner Prüfer-Replay des frischen gespeicherten Produktionsbestands
bestätigt30Läufe/33Quellenkonten und den konkreten Fehlerzustand. Nur die
Auftrags-UUID und lokalen Codehashes sind deklarierte Prüffixierung; der Replay
ist keine ausführbare Hostvorschau und kein KI-Erfolg. Neue native GET-Pfade
lieferten HTTP200 mit30Läufen und33Konten. Keine Anbieter-/Modellaufrufe,
keine neue Testinfrastruktur und keine Monats-/Gesamtsimulation.

Die unabhängige Prüfung fand vor Integration Fehler: Ein quittierter
UNKNOWN-Teilstand durfte zunächst Exit0 liefern; außerdem konnte ein langsamer
Adminvorflug die fünfte Slotminute überschreiten. Beide sind gezielt korrigiert
und mit Negativfällen belegt. Der Macadapter bewahrt auch bei einem Timeout die
Originalausgaben und stoppt bei einer mit Fehlergrund gespeicherten success-Zeile.
Endreview und exakte Pflicht-CI bleiben separate
Freigabetore.

## Aktivierung und Rückweg

Code-Merge und regulärer Rollout starten keine Wiederaufnahme. Der separate
Produktionsschritt benötigt ein konkretes GO für Job/Lauf, Tag, Einmalauftrag,
Merge und den beschriebenen Queue-Drain. Eine vorbereitete Mac-Datei nutzt den
bestehenden Betreiber-SSH-Zugang; Schlüssel bleiben auf dem Mac. Sie speichert
die vollständige Vorschau vor der einmaligen Aktion privat, gleicht den
Container erneut ab und liest danach Job, neue Laufquittung, Kostenbuch und
Aufrufzähler rein lesend zurück. Bei jeder Abweichung STOP, Originale erhalten,
keine zweite Freigabe. Fehlender oder falscher Build stoppt vor der Aktion.

Vor der Mengenbuchung ist Abbruch ohne neue fachliche Verarbeitung möglich.
Nach Beginn bleiben bestätigte Arbeit und konservativ verbrauchte Reserven
erhalten. Keine pauschale Datenrücknahme; ein Coderevert ist getrennt von einem
Datenrückweg. Alte Laufquittungen bleiben unverändert. Die Mac-Datei prüft neben
der vollständigen neuen Bilanz auch, dass der Zielauftrag keine unbestätigte
Lease mehr trägt; eine weiter wartende oder terminale Quelle bleibt fachlich
separat auszuweisen.

## Weiter geschützte Fehlerfälle

Die erneute Prüfung der20übrigen terminalen Fälle hat keine weiteren belegten
Codefehler ergeben:9echte/ungeklärte Metadatenkonflikte,4abgelaufene historische
Wiederaufnahmebindungen,5alte Budgetwartefristen und2alte KO-/CAS-Ausgänge.
Fehlende historische Modellantworten/Validatorcodes lassen sich nicht
nachträglich herstellen. Die EU-Einmalfreigabe mit unbekanntem Ausgang wird
nicht wiederholt; alle sieben ungeklärten Geldbindungen bleiben erhalten.

Für die vollständige historische Abgrenzung des fehlenden Tagesanlasses fehlen
die Auswahlentscheidungen und zugehörigen KO-/Quellenstände vom damaligen
Paketbau. Die Pflichtversorgung war im gespeicherten Morgenpaket9/12; der
spätere09:01-Ausfall erklärt diese frühere Lücke nicht. Der28Nov-Morgen bleibt
FAILED. Auch nach einer Wiederaufnahme sind ein echter regulärer Folgelauf,
die Quellenabdeckung und die vollständige fristgerechte Kundenausgabe
nachzuweisen. Keine Pilotfreigabe aus grünen Tests ableiten.


## Lokale Erweiterung vom 13.12.2026

Ein belegter Transportfehler beim lesenden Zugriff auf das Archivmanifest erhält
höchstens einen regulären Folgeversuch am selben Abrechnungstag. Die Quittung
muss den Fehler ausdrücklich ausweisen, die Auftragsbilanz muss vollständig sein
und der Lauf darf keine verlorene Lease, unbestätigte Vertagung oder einen
Spiegelfehler oder einen unbekannten Ausgang bei Wiedervorlage oder Outbox enthalten. Ein zweiter solcher Fehler hintereinander hält an.
Authentifizierungsfehler, ungültige Manifeste und unbestätigte Schreibausgänge
bleiben gesperrt. Unter mehreren gleichzeitigen Lesefehlern hat ein harter
Fehler Vorrang. Die bestehenden Regeln für bestätigte Abbrüche der
Warteschlange wirken weiter.

Für die erste belegte Softwarefehlerklasse `planung-archivursprung-abweichend`
unterstützt der vorhandene geschützte Worker-Befehl eine Betreiberbindung
`version: 2`. `--vorschau` akzeptiert den Tagesauftrag und das genaue Ziel
`{ runId, fehlerCommit, fixCommit, manifestHash, cursor }`. Die aktuelle
Workerstand muss dem geprüften Fix entsprechen. Die exakte letzte Fehlquittung
muss ihre tatsächlich blockierte Planposition per Hash belegen. Die Prüfung
bestätigt, dass der vorhandene Planer den historischen Archivursprung an dieser
Position wieder akzeptiert. Ältere Quittungen ohne gebundenen Planfehlerbeleg
bleiben für diesen Wiederanlauf gesperrt.

`--freigeben` benötigt die unveränderte Vorschau im selben Abrechnungstag
innerhalb von fünf Minuten und einen konkreten Betreiberauftrag. Der Vergleich
läuft unter der vorhandenen globalen Worker-Lease. Er bindet das Kostenbuch,
die beteiligten Programmdateien sowie das exakte Manifest und verwirft
vorhandene Laufkennungen, noch laufende Aufträge und unvollständige Slotbuchungen.
Die tatsächliche Arbeit nutzt ein freies reguläres Viertelstundenfenster und
die vorhandenen atomaren Tageszähler. Die ursprüngliche Fälligkeit, das
unveränderte Manifest und die vorhandene CAS- und Idempotenzlogik bleiben
maßgeblich. Ergebnisse und Budgets werden bei einem Fehler weder umgebucht
noch wieder freigegeben. Ohne bestätigte Startquittung startet keine Planung,
Queue-Verarbeitung oder Kundenausgabe. Ein eindeutiger neuer Laufbeleg bleibt
neben der ursprünglichen Fehlquittung bestehen.

Diese Erweiterung ist für den lokalen Prüfstand vorgesehen. Ein späterer
Rollout der Logik und eine konkrete Nutzung im Produktionsbetrieb bleiben
getrennte Freigabeschritte. Der Tagesstopp des laufenden Produktionsvorfalls
vom 13.12.2026 bleibt wirksam.

## Integrationsvorbereitung vom 14.12.2026

Der reguläre Hetzner-Wiederanlauf um 01:00 Uhr und der Folgetakt um 01:15 Uhr
Berliner Zeit sind auf dem unveränderten Worker-Code der Korrektur aus #1677
quittiert. Der ursprüngliche Plan wurde fertig eingereiht. Manifest,
Fehlquittung und Buchungen sind erhalten. Spätere einzelne Artikel-Teilquittungen
sind unabhängig vom behobenen Planungsstopp sichtbar.
[Betriebsnachweis in #1635](https://github.com/ernisch/helmut-pilot/issues/1635#issuecomment-7697946121)

Die Wiederanlauflogik ist auf `e4370097` abgeglichen. Ihr zur unabhängigen
Abnahme gehörender Fachdiff bleibt bytegleich. Die gezielte lokale
Verbundprüfung belegt 64/64 Worker-/Queue-Quittungsprüfungen und
28/28 Automatikprüfungen einschließlich des einmaligen automatischen
Folgetakts, der gebundenen Betreiberfreigabe und der weiter wirksamen Sperren.

Vorgesehener Rollout ist ein eigener, exakt kopfgebundener PR mit beiden
Pflichtchecks. Voraussetzung für den Merge samt regulärem Workerwechsel
ist die konkrete Freigabe für diese Logik. Weitere GOs betreffen ausschließlich
einen später tatsächlich nötigen Einsatz des manuellen Operators.
Nach einem freigegebenen Merge zuerst Vercel und den regulären Hetzner-Takt
auf derselben Revision beobachten. Für die Funktionskontrolle keinen
Produktionsfehler injizieren und keinen zusätzlichen Worker starten.
Ein bereits gespeicherter UNKNOWN- oder Altfehler ohne Planbindung kann
darüber nicht geöffnet werden. Bei einem Rolloutfehler bleibt der jeweilige
Fehlerbeleg erhalten. Der vorbereitete Code-Rückweg ist der eng begrenzte
Revert des Wiederanlauf-PRs mit regulärem Workerwechsel. Kein Rücksetzen
von Job-, Quittungs-, Manifest- oder Kostenständen.
