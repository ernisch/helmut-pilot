# Begrenzte automatische Quellen-Telemetrie

Lokaler Kandidat auf Basis von `477338a6`. Der bestehende manuelle
Retention-Pfad, seine Vorschau und der KO-Abschluss bleiben getrennt.

Der Worker erreicht mit beiden bestehenden Retention-Schaltern nur die zwei
neuen RPCs. Die Datenbank bestimmt den Berliner Tag und das Intervall
`[10:00, 12:00)` aus ihrer eigenen Uhr. Die erste RPC quittiert den Tageslauf
dauerhaft, die zweite bindet sich an diese Quittung. Ein verlorener
Reservierungsbescheid, Neustart oder unklarer Schreibausgang startet keinen
zweiten Lauf. Die zweite Transaktion löscht höchstens eine nachweislich
technische Zeile, nachdem sie Zeit, Klasse, Auftragsbezug und Sperren erneut
geprüft hat. Die Altersgrenze beträgt strikt mehr als 720 Stunden.

Die Kandidatensuche prüft pro Lauf höchstens 64 alte Zeilen im Zeitbereich
des vorhandenen Altersindex. Der zuletzt abgeschlossene Lauf speichert
Zeitstempel und ID zum Fortsetzen hinter einer vollen geschützten Seite
oder einer gelöschten Zeile. Am Ende beginnt die Suche wieder von vorn.
Ein abgebrochener Lauf verschiebt den Suchstand nicht. Eine Zeile qualifiziert nur bei belegtem
abgeschlossenem globalem amtlichem Quellenauftrag und passender Quellen-ID.
Alte Zeilen ohne zuordenbaren Auftrag, Profilbezug, unbekannte Zustände und
abweichende Schemata bleiben erhalten. Die Automatik nimmt keine
Kaskaden oder Löschtrigger in Kauf.

## Ausschluss laufender Verarbeitung

Der private Morgen- und Lage-Listener einschließlich der jeweiligen
Ausweichslots, Legacy-Cron (auch bei deaktivierter Fairness-Persistenz),
Quellenworker und ausdrücklich ausgelöste Fach- und Büroverarbeitung
registrieren sich vor dem Arbeitsbeginn. Ein gemeinsames Advisory Lock
schützt die Registrierung. Anschließend bleibt der Marker in
`pipeline_locks` bis zur bestätigten, tokengebundenen Freigabe erhalten.
Ein Prozessabbruch, Timeout oder verlorener Abschlussbeleg lässt ihn
bestehen. Das gilt auch bei fehlender Endquittung im regulären und im
Legacy-Warteschlangenlauf. Abgelaufene Zeit genügt bei diesen Markern
nicht zur Freigabe.
Wenn die Aufnahme fehlt, liefern die neuen Routen HTTP 503. Nur die
ausdrückliche Nichtstart-Quittung erlaubt dem Listenerschreiber, seine
Host-Sperre für den nächsten regulären Ausweichslot abzulegen.

Reservierung und Löschung halten das gemeinsame Lock exklusiv. Zusätzlich
sichern sie Prozess- und Pipeline-Leases, Queue, Outbox, Analyse-, Kosten-
und Legacy-Sperrstände sowie manuelle Retention und KO-Abschluss ab.
Damit blockiert bestätigte Arbeit die Löschung. Eine laufende Löschtransaktion
verhindert neue Arbeitsaufnahme. Ausfälle des Sperrkatalogs führen zur
Ablehnung. Bei HTTP- oder Worker-Timeouts kann die unterlegene Operation noch
laufen und der Marker bleibt deshalb bestehen.

## Aktuelle Freigabegrenze und Rückweg

Die bisherige Dienstrolle erhält stets `deckung-unbestaetigt`. Die drei
neuen Root-Funktionen erlauben ausschließlich Sperre, Tagesreservierung
und Ausführung mit gültigem Ticket. `helmut_telemetrie_deploy` kann sich
selbst nicht anmelden und hat keinen Zugriff auf die Daten- oder
Quittungstabellen.

Der installierte Root-Updater hält den vorhandenen `deploy.lock`. Er
prüft an App, Listener und Worker dieselbe freigegebene Version, das
passende Projekt und die abgeschalteten alten Retention-Schalter.
Ungeklärte Wechseljournale oder laufende Ausgabeeinheiten sperren.
Die Betriebsaufnahme-relevanten Dateien müssen zum geprüften Stand
passen. Die Beobachtung bindet systemd-Startidentitäten, Worker-Container,
Image und Startzeit. Nach der Reservierung liest der Updater die
Freigabe und die Beobachtung erneut. PostgreSQL akzeptiert das Ticket
unter Advisory Lock `7420261228` nur für dieselbe Revision und denselben
Instanzbeleg, innerhalb einer Minute und im selben Berliner Zeitfenster.
Eine erfolgreiche Reservierung bleibt auch nach Abbruch am Tag belegt.
Vor Probe, Start, Symlink-Wechsel, Docker-Recreate und Rückweg verlangt
der Updater am selben DB-Lock eine bestätigte Sperre. Eine offene
Löschtransaktion oder unbekannte Quittung hält den Wechsel an.
Fehlt die Quittung vor einer Dienständerung, wird im nächsten regulären
Fenster dieselbe Revision erneut geprüft. Ein bereits begonnener
fehlgeschlagener Wechsel behält sein Journal, bis der gesperrte Rückweg
bestätigt ist.

### Auslieferung und Betreiberfreigabe

1. **Schema vor regulärem Codewechsel.** Den separat freizugebenden
   SQL-Einzelschritt bei geschlossenem Tor hashgebunden und mit
   atomarem Historieneintrag unter dem Altstand einspielen. Anschließend
   beide Arbeitsaufnahme-RPCs in PostgREST und die unveränderte
   Altstandfunktion bestätigen. Ohne Aufnahme-RPC weist der neue Code
   reguläre Starts mit HTTP 503 ab. Bis zum Nachweis bleibt der Merge
   gesperrt.
2. **Geschützten Root-Zugang provisionieren.** Das zusammengehörige
   Updater-Paar nach dem vorhandenen Installationsverfahren bei
   gesperrten Timer- und Wake-Starts installieren. Der reguläre
   App-/Worker-Wechsel ersetzt es unter `/usr/local` nicht. Der
   Datenbankeigentümer muss den tatsächlichen TLS-Direktzugang vom
   Hetzner-Host und die isolierten Rechte bestätigen. Eine nur für den
   Host eingerichtete Anmeldung erbt ausschließlich die nötige
   Funktionsrolle, hat keine Tabellen-Schreibrechte und keine anderen
   privilegierten Mitgliedschaften. Unter
   `/etc/helmut/retention-deploy/` gehören der Projektbezug nach
   `project`, der Clientdienst `helmut_retention_deploy` nach
   `pg_service.conf` und die geschützte libpq-Passdatei nach `pgpass`.
   Der Ordner ist root-eigen mit Modus 0700, die Dateien sind root-eigen
   mit Modus 0600. Der Aufruf bindet das Direktziel an das Projekt und
   verlangt `sslmode=verify-full` und einen verifizierten Trust-Pfad.
   Den Sperraufruf ohne Freigabedatei bestätigen. Eine fehlende
   Sperrquittung hält Dienstwechsel an.
3. **Reichweite und aktive Dienste vor Öffnung belegen.** Der lokale
   Legacy-Einstieg registriert sich. Die separate Lambda-Funktion
   beansprucht Aufträge über `queue-verbraucher.js`. Die deaktivierte
   Relay-Zeitsteuerung sperrt weder SQS-Zustellung noch direkte Aufrufe.
   Alte Alias-, Cron- und direkte Aufrufwege bei Lambda und Vercel
   müssen über den vorhandenen Anbieterzugang technisch als gesperrt
   und ausgelaufen belegt oder an denselben Startvertrag angeschlossen
   werden. Manuelle Starts und automatische Neustarts im Hostbetrieb
   müssen den Updater verwenden oder ausschließlich das unveränderte
   registrierende Artefakt starten. Erst nach dieser unabhängigen
   Prüfung darf Root eine private `release.json` mit der exakten
   `revision`, dem freigeprüften `workerImage` und dem SHA-256 des
   Reichweitenbelegs als `scopeProof` installieren. Der Hash bindet
   die Freigabe an den Betreiberbeleg. Der Updater prüft keine externen
   Einstellungen selbst. Bis zum belastbaren Geltungsbereich bleibt
   die Datei abwesend.
4. **Rückweg.** Vor einem manuellen Rückweg oder dem Austausch des
   Root-Paars den installierten
   `/usr/local/lib/helmut-worker-deploy/release-deploy.py --retention-sperren`
   als Root ausführen. Exit 0 bestätigt den Sperraufruf und nimmt eine
   vorhandene Freigabedatei unter `deploy.lock` aus Betrieb. Bei
   gesperrtem Lock oder unklarer DB-Quittung wartet der Rückweg.
   Anschließend zuerst Code zurücknehmen. SQL-Down erst nach bestätigtem
   Wegfall der neuen Aufrufer. Tages- und Suchquittungen sowie ungeklärte
   Arbeitsmarker bleiben erhalten. Die beiden alten Retention-Schalter
   bleiben auch beim Rückweg aus.

## Lokale Nachweise

- Der begrenzte Retention-Pfad wurde auf der Basis rot und anschließend
  grün geprüft. Die ergänzte Laufsuite besteht 47/47, einschließlich
  belegtem Teilstand, fehlendem Abschluss, Timeout und gesperrter Aufnahme.
- `retention-telemetrie-datenbank-test.js` besteht 15/15 auf PostgreSQL 17.6.
  Der bestehende SSD-Direktstart setzt die kontrollierte Prüfuhr innerhalb
  der nachgewiesenen IPv4-/IPv6-Kernelsperre. Der Test bindet nur an
  IPv4-Loopback mit synthetischem SCRAM. Er prüft die gesperrte Dienst-RPC
  und den rollenbeschränkten Root-Pfad getrennt. Der verzögerte
  Zeitfenster-Trigger läuft mit Eigentümerrechten zum Commit. Die
  Aufrufrolle behält keinen Zugriff auf das private Schema.
  Genau eine Testzeile wird
  authentifiziert verschlüsselt, über diesen Pfad gelöscht und in einer
  getrennten leeren Testdatenbank mit
  Identität, Zeitstempel, RLS und unveränderter Sequenz wiederhergestellt.
  Getrennte Datenbankverbindungen prüfen beide Sperrrichtungen und einen
  künstlich fehlenden Sperrkatalog. Ein unbeendeter Marker sperrt auch im
  nächsten Berliner Tag. Die Prüfung umfasst Rollback eines offenen
  Löschvorgangs und Down/Up bei erhaltenem Tagesbeleg. Der echte bisherige
  Pipeline-RPC bleibt über additives Up, mit alter und neuer Reservierung
  gleichzeitig sowie nach Code- und SQL-Rückweg nutzbar. Die öffentliche
  Retention-RPC bleibt im Mischstand und danach geschlossen. Der Test
  belegt diese Schnittstellen in PostgreSQL. Die aktive Dienstrevision
  und PostgREST-Registrierung sind gesonderte Auslieferungsgates. Die Suche
  findet einen Kandidaten hinter 64 geschützten Zeilen mit identischem
  Zeitstempel auch über einen abgebrochenen Folgelauf hinweg. Ein falsches
  Ticket, eine falsche Revision oder Instanz und ein widerrufenes Ticket
  scheitern. Ein offener Lauf sperrt den Rückweg bis zum Verbindungsabbruch.
- Bei Pull Requests und Push auf main verlangt der vorhandene Pflichtmorgen
  die abgeschlossene 15/15-Quittung. Die Suite nutzt dessen isolierten
  PG17-Container mit kontrollierter Uhr. Die allgemeine Offline-Auswahl
  lässt die native Suite aus.
- Bestehende Quellenautomatik 42/42 und Migrationsorganisation am
  integrierten Stand 170/170.
- Fokussierte Prüfungen am ergänzten Stand: Fairness 291/291,
  Morgenpaket 28/28, Quellenabdeckung 30/30, Worker-Weckroute 21/21,
  Worker-Queue 73/73, Quellenautomatik-Route 18/18, Admin-Quellenstart 21/21,
  KO-Vorschau 13/13 und acht Hetzner-Einheiten mit synthetischen
  HTTP-Antworten für Listener und Ausweichslot.
- Synthetische Wechseltests 42/42 für App/Listener, 21/21 für den Worker
  und wiederverwendeter SQS-/Lambda-Vertrag 47/47. Auf dem Altstand
  starteten App-Rückweg und Worker-Probe trotz fehlender Sperrung.
  Die Gegenproben halten beide Pfade an. Ein vorübergehend fehlender
  Sperrbeleg hinterlässt vor Probestart und Dienstwechsel keinen
  Fehler- oder Rückwegmarker. Ein tatsächlich begonnener Fehlstart
  behält den Rückweg bis zur bestätigten Sperre. Für Python 3.9 wurde
  `TestCase.enterContext` im Testprozess über `contextlib.ExitStack`
  ergänzt. Der Anbieter-Reichweitenbeleg steht separat aus.
