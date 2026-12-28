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

Die öffentlichen Dienst-RPCs antworten weiterhin mit
`deckung-unbestaetigt`. App/Listener und Worker können getrennt gewechselt
oder zurückgerollt werden. Der bisherige Updater prüft deren jeweilige
Revision, stellt aber im gemeinsamen Datenbanktor keine verbindliche
Laufzeitbindung her. Ein alter oder separat gestarteter Legacy-Prozess
könnte ohne Marker beginnen. Vor Freigabe muss der geschützte Wechselpfad
für alle beteiligten Dienste eine verbindliche Bindung an die Registrierung
herstellen, die bei Start einer alten Version, Rückweg und unklarem
Dienstestand im selben Tor den Zugriff entzieht. Ein Flag oder eine bloße
Momentaufnahme leerer Marker genügt dafür nicht.
Für die Reichweitenprüfung zählen auch separat ausführbare Alt- oder
Ereignisverbraucher. Ein eventuell erreichbarer Lambda-Einstieg muss
ebenfalls gebunden oder technisch nachweisbar unerreichbar sein.

Up stellt zuerst die Aufnahme-RPCs bereit. Danach können die neuen
Laufzeitpfade auf sie zugreifen. Vor einem Merge mit regulärer Auslieferung
sind der separat freigegebene, hashgebundene SQL-Einzelschritt mit
atomarem Historieneintrag, die tatsächliche Bereitstellung beider RPCs
in PostgREST und die unveränderte Altstandfunktion zu prüfen.
Fehlt die Aufnahme-RPC, weist die neue Laufzeit reguläre Starts ab.
Vor SQL-Down müssen alle Aufrufer wieder auf dem vorherigen Stand sein.
Down entfernt die neuen RPCs und behält Tagesquittungen sowie ungeklärte
Arbeitsmarker. Ein erneutes Up eröffnet am selben Tag kein neues Kontingent.
Eine Datenwiederherstellung bleibt ein separater Vorgang aus verifizierter
Sicherung.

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
  KO-Vorschau 13/13 und
  acht Hetzner-Einheiten mit synthetischen HTTP-Antworten für Listener
  und Ausweichslot.
