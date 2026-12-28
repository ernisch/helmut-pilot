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

Die öffentlichen Dienst-RPCs antworten mit `deckung-unbestaetigt`.
Der vorhandene geschützte Wechsel reicht für eine Öffnung aus folgenden
Gründen nicht aus.

- `release-deploy.py` führt Worker-Wechsel und App-/Listener-Wechsel unter
  demselben lokalen `deploy.lock` nacheinander aus. Ein App-Wechsel kann
  wegen Ausgabefenster oder Probe vertagt werden, während der Worker bereits
  gewechselt hat. `restart_app`, `rollback_app` und der Docker-Rückweg ändern
  Prozesse oder Verweise ohne bestätigte Sperre in PostgreSQL.
- Der App-Nachweis bindet Prozessverzeichnisse und Assets, beim Listener
  zusätzlich die Loopback-404. `worker-deploy.py` entfernt den lokalen
  Worker-Istbeleg vor dem Wechsel und erneuert ihn nach Bereitschaft.
  Diese Datei und die Pending-Journale erreichen das Lösch-RPC nicht.
  Auch die Bereitschaftsproben belegen die beiden neuen PostgREST-RPCs
  nicht. Eine alte Ausgabeinstanz kann nach fehlendem
  `recordProcessRunStart` weitergehen.
- Die aktuelle Hetzner-App registriert ihren Legacy-Einstieg. Ein separat
  erreichbarer alter Prozess bleibt davon unberührt. `lambda/index.js`
  nutzt unabhängig vom Hetzner-Updater `queue-verbraucher.js` und den
  direkten Einzelauftrag-Claim. Die AWS-Vorlage enthält eine eigene
  SQS-Event-Source-Mapping-Ressource. Der deaktivierte Relay-Zeitgeber
  belegt keine gesperrte SQS-Zustellung oder direkten Invokes. Die
  Betriebsdoku stuft Vercel als außer Betrieb ein. Für die Aktivierung
  muss die Sperre alter Alias-, Cron- und direkter Aufrufwege belegt sein.

### Kleinster noch erforderlicher Eingriff

1. **Ein einzelner geschützter DB-Vollzug.** Der vorhandene Root-Updater
   braucht einen separat autorisierten, auf die enge Protokollbereinigung
   begrenzten DB-Zugang. Der heutige Updater besitzt dafür keinen
   nachgewiesenen Zugang. Die geteilte Dienstrolle von App, Worker und
   möglichen Altverbrauchern darf weder die Freigabe setzen noch den neuen
   Vollzug am Tor vorbei aufrufen. Beide bisherigen Retention-Schalter
   bleiben aus. Ein zurückgerollter Worker könnte mit ihnen sonst seine
   frühere breite Automatik starten.
2. **Freigabe nur für den einen Lauf.** Im vorhandenen Timerlauf unter
   `deploy.lock` prüft der Root-Updater die exakt freigegebene Kombination
   von App und Listener samt Prozesspfaden sowie Worker-Image und
   Startidentität. Mischstand, Pending-Journal, unlesbarer Zustand oder
   ein unerfasster Verbraucher schließen den Vollzug aus. Reservierung
   und Ausführung müssen die nur für diesen Lauf bestätigte Freigabe im
   DB-Tor unter dem bestehenden Advisory Lock `7420261228` mitprüfen.
   Die Tagesquittung bleibt auch bei verlorenem Ergebnis maßgeblich.
3. **Sperre vor Prozesswechsel und Rückweg.** Vor einem Symlink-Wechsel,
   App-/Listener-Neustart oder Docker-Recreate muss der Aufrufer am selben
   DB-Tor den Entzug der Freigabe und das Ende einer laufenden
   Löschtransaktion bestätigen. Bei fehlender Bestätigung wartet der
   Wechsel. Die Pflicht gilt auch bei Wiederaufnahme eines Pending-Journals,
   beim Rückweg nach Fehlstart und im manuellen Rückweg. Automatische
   Neustarts dürfen nur das unveränderte registrierende Artefakt laden.
   Weitere erreichbare Legacy- oder Lambda-Instanzen müssen denselben
   Start- und Wechselvertrag erfüllen oder technisch an Zustellung und
   direktem Aufruf gehindert sowie vollständig ausgelaufen sein.
4. **Schema, Code und Root-Anbindung getrennt nachweisen.** Zuerst muss
   bei geschlossenem Tor der separat freigegebene, hashgebundene
   SQL-Einzelschritt mit atomarem Historieneintrag unter dem Altstand
   erfolgen. Beide Aufnahme-RPCs müssen in PostgREST verfügbar und der
   Altstand weiterhin funktionsfähig sein. Erst danach ist der reguläre
   Codewechsel mergefähig. Ohne Schema antworten reguläre Starts auf der
   neuen Version mit HTTP 503. Das Root-Paar wird separat unter gesperrten
   Timer- und Wake-Starts installiert und geprüft. Ein App-/Worker-Release
   ersetzt es unter `/usr/local` nicht. Beim Rückweg zuerst das Tor
   schließen und danach den Code zurücknehmen. SQL-Down erst bei
   bestätigtem Wegfall der neuen Aufrufer. Tages- und Suchquittungen sowie
   ungeklärte Arbeitsmarker bleiben erhalten.

Der vorliegende Branch schließt das Tor weiterhin. Für einen späteren
Vollzug fehlen diese Root-/DB-Anbindung und der bestätigte Geltungsbereich
der Anbieter- und Altaufrufe.

## Lokale Nachweise

- Der begrenzte Retention-Pfad wurde auf der Basis rot und anschließend
  grün geprüft. Die ergänzte Laufsuite besteht 47/47, einschließlich
  belegtem Teilstand, fehlendem Abschluss, Timeout und gesperrter Aufnahme.
- `retention-telemetrie-datenbank-test.js` besteht 13/13 auf PostgreSQL 17.6.
  Der bestehende SSD-Direktstart setzt die kontrollierte Prüfuhr innerhalb
  der nachgewiesenen IPv4-/IPv6-Kernelsperre. Der Test bindet nur an
  IPv4-Loopback mit synthetischem SCRAM. Er prüft die gesperrte Dienst-RPC
  und den privaten DB-Kern getrennt. Genau eine Testzeile wird authentifiziert
  verschlüsselt, gelöscht und in einer getrennten leeren Testdatenbank mit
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
  Zeitstempel auch über einen abgebrochenen Folgelauf hinweg.
- Bei Pull Requests und Push auf main verlangt der vorhandene Pflichtmorgen
  die abgeschlossene 13/13-Quittung. Die Suite nutzt dessen isolierten
  PG17-Container mit kontrollierter Uhr. Die allgemeine Offline-Auswahl
  lässt die native Suite aus.
- Bestehende Quellenautomatik 42/42 und Migrationsorganisation 167/167.
- Fokussierte Prüfungen am ergänzten Stand: Fairness 291/291,
  Morgenpaket 28/28, Quellenabdeckung 30/30, Worker-Weckroute 21/21,
  Worker-Queue 73/73, Quellenautomatik-Route 18/18, Admin-Quellenstart 21/21,
  KO-Vorschau 13/13 und acht Hetzner-Einheiten mit synthetischen
  HTTP-Antworten für Listener und Ausweichslot.
- Bestehende synthetische Wechseltests 37/37 für den App-/Listener-Updater,
  14/14 für den Worker und 47/47 für den SQS-/Lambda-Vertrag. Geprüft sind
  getrennte Wechselpfade, der Entzug des lokalen Worker-Istbelegs, der
  Rückweg nach Fehlstart und erneute Zustellung bei unbekannter
  DB-Verbindung. Für Python 3.9 wurde einmalig `TestCase.enterContext`
  über `contextlib.ExitStack` ergänzt. Keine Aussage über die
  produktive Erreichbarkeit externer Verbraucher.
