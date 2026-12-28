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

Die begrenzte Kandidatensuche betrachtet höchstens 64 alte Zeilen über den
vorhandenen Altersindex. Eine Zeile qualifiziert nur bei belegtem
abgeschlossenem globalem amtlichem Quellenauftrag und passender Quellen-ID.
Alte Zeilen ohne zuordenbaren Auftrag, Profilbezug, unbekannte Zustände und
abweichende Schemata bleiben erhalten. Die Automatik nimmt keine
Kaskaden oder Löschtrigger in Kauf.

## Aktuelle Freigabegrenze

Die Dienst-RPC bleibt in diesem Kandidaten DB-seitig mit
`deckung-unbestaetigt` geschlossen. Das Datenbanktor serialisiert seine
Prüfungen mit Worker-Slots, Prozess- und Pipeline-Leases, Queue, Outbox,
Analyse-, Kosten- und Legacy-Sperrständen sowie den existierenden
Advisory Locks für manuelle Retention und KO-Abschluss. Der private
Ausgabe-Listener hat jedoch eine eigene Host-Sperre `ausgabe-offen`.
Bei fehlender Startquittung läuft er weiter. Im Legacy-Cron kann die
Fairness-Persistenz ebenfalls abgeschaltet sein. Daher sind leere
Datenbankmarker allein kein ausreichender Nachweis systemweiter Ruhe.

Vor einer Freigabe muss für diese konkurrierenden Pfade die Aufnahme und das
bestätigte Ende unter einem gemeinsamen, vom Löschpfad gehaltenen Schutz
nachweisbar sein. Ein fehlender oder unklarer Beleg muss bis zur Klärung
sperren. Dafür genügt weder ein neuer Laufzeitschalter noch eine statische
Bestätigung durch den Aufrufer. Bis zu diesem Nachweis bleiben beide
Retention-Schalter ausgeschaltet.

Der SQL-Rückweg entfernt die neue Schnittstelle und lässt die private
Tagesquittung erhalten. Ein erneutes Up eröffnet am selben Tag kein neues
Kontingent. Eine Datenwiederherstellung ist ein separater Vorgang aus
verifizierter Sicherung.

## Lokale Nachweise

- `retention-test.js` und `retention-lauf-test.js` schlagen mit den neuen
  Erwartungen auf der Basis fehl. Der Kandidat besteht 42/42 und 41/41.
- `retention-telemetrie-datenbank-test.js` besteht 8/8 auf PostgreSQL 17.6.
  Der bestehende SSD-Direktstart setzt die kontrollierte Prüfuhr innerhalb
  der nachgewiesenen IPv4-/IPv6-Kernelsperre. Der Test bindet nur an
  IPv4-Loopback mit synthetischem SCRAM. Er prüft die gesperrte Dienst-RPC
  und den privaten DB-Kern getrennt. Genau eine Testzeile wird authentifiziert
  verschlüsselt, gelöscht und in einer getrennten leeren Testdatenbank mit
  Identität, Zeitstempel, RLS und unveränderter Sequenz wiederhergestellt.
  Die Wiederholungsprobe nutzt neue Datenbankverbindungen und einen
  expliziten Rollback. Die Prüfung umfasst Down/Up bei erhaltenem Tagesbeleg.
- Bestehende Quellenautomatik 42/42 und Migrationsorganisation 167/167.
