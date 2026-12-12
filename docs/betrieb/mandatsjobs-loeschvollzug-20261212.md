# Mandatslöschung und laufende Aufträge

12.12.2026 · [Verkaufsbereitschaft #1635](https://github.com/ernisch/helmut-pilot/issues/1635)

Der vorhandene Löschpfad prüft zuerst geteilte Quellenbelege und setzt dann
für die genehmigte Mandatskennung eine dauerhafte Datenbanksperre. Der private Sperrbestand enthält einen Fingerabdruck
der Kennung und den Zeitpunkt des bestätigten Vollzugs. Die Kennung kann nach
der Löschung nicht wiederverwendet werden. Eine neue berechtigte Aufnahme braucht
eine neue Kennung und den üblichen WT2-Aufnahmevertrag.

## Ablauf

1. Nur Mandatsinhaber oder Administrator mit bestätigter Zielkennung. Einen
   bestehenden OP-03-Zugang zuerst über den freigegebenen Rückweg entbinden.
   Die ursprüngliche Kontozuordnung bleibt maßgeblich.
2. Sperre setzen. Alte Pläne und Wecksignale können keine neue Arbeit für das
   Mandat starten. Bereits beanspruchte Handler und privat hergeleitete
   Artikelarbeit werden bis zum tatsächlichen Ende verfolgt. Eine abgelaufene
   Lease, Zeitgrenze oder verlorene Antwort ersetzt diese Bestätigung nicht.
3. Bei laufender Arbeit bleibt der Vorgang offen. Die Sperre bleibt bestehen.
   Den Löschvorgang für dieselbe Kennung wieder aufrufen, sobald das Ende
   vorliegt. Einen unklaren Ausführungseintrag nur nach unabhängig belegtem
   Ende des konkreten Prozesses und seiner ausstehenden Schreiboperationen
   bearbeiten. Keine automatische Freigabe durch Zeitablauf.
4. Der Tagesplan entfernt die eigenen Aufträge, privaten Quellensamples und
   die persönliche Quotenzuordnung. Er erhält Fälligkeiten, Quoten und den
   bisherigen Verarbeitungsfortschritt anderer Mandate. Der neue Digest bindet
   genau die bereinigte Fassung. Der Löschpfad entfernt eigene Queueaufträge,
   Outbox und Quarantäne sowie eindeutig zugeordnete Rohdaten und Belege.
   SQL-Schreibschutz erfasst auch verspätete Profil-, Paket- und Rohdatenwrites.
5. Die Kostensummen, Anbieterreservierungen, Zähler und historischen
   Budgetbelege bleiben erhalten. Personenbezug und Freitext verschwinden aus
   der löschbaren Nutzungsprotokollierung. Laufende und unklare Abbuchungen
   bleiben im bestehenden Abrechnungsverfahren.
6. Fremde und amtliche Quellen bleiben erhalten. Nutzt ein historischer
   Analyseauftrag zugleich private Fundwege und unabhängige öffentliche
   Originale, sperrt HELMUT die Löschzusage. Dasselbe gilt für eine
   Quellfassung, die durch einen gemeinsamen, unveränderlichen Analysebeleg
   gebunden ist. Vor der Bereinigung braucht es einen konkreten Beleg,
   welche öffentliche Herkunft und welcher unveränderte Ausgabepfad
   erhalten bleiben. Die Löschung des übrigen Bestands darf in diesem Fall
   nicht als vollständiger Vollzug quittiert werden.

Ein späterer Wiederherstellungstest übernimmt bestätigte Sperren aus dem
verschlüsselten OP-01-Nachlaufjournal. Altarchive ohne Sperrschema werden
entsprechend quittiert und bleiben in der isolierten Prüfung. Vor einer
Wiederöffnung sind das Sperrschema und der Nachlauf nachzuweisen. Das zentrale
Budgetbuch bleibt im OP-01-Prüfstand erhalten. Der ältere Nachlauf verwirft
individuelle Nutzungszeilen. Vor einer Wiederöffnung müssen daher aktuelle
Abrechnungs- und Reservierungsstände unabhängig abgeglichen sein.

## Grenze einer späteren Freigabe

Die SQL-Datei führt beim Anwenden keine Mandatslöschung aus. Die Anwendung
der Migration ist gesondert freizugeben. Vor der Migration den Eingang für
Legacy-Mandatslöschungen schließen und den belegten Abschluss aller bereits
angenommenen Löschanfragen abwarten. Die alte Prüfung und die einzelnen
Schreibzugriffe nutzen getrennte HTTP-Transaktionen. Erst nach diesem
Nachweis darf die Migration beginnen.

Vor einer produktiven Aktivierung müssen die App, der Hetzner-Worker und
jeder zugelassene alternative Queue-Verbraucher den Ausführungsnachweis
unterstützen. Altstände und laufende
Handler müssen vor der Freigabe nachweislich beendet sein. Erst danach
`HELMUT_MANDATSLOESCHUNG_V1=true` für die konkret autorisierten Prozesse
freigeben. Vor der Migration bleibt der bisherige Pfad verfügbar. Sobald die Datenbank
die neuen Funktionen kennt, sperrt eine App ohne aktivierten Ausführungsnachweis
den gehosteten Löschvollzug.

Ein Rollback der Anwendung hält Account- und Mandatslöschungen geschlossen,
solange der kompatible Schutz fehlt. Die SQL-Rückmigration verweigert den
Rückbau, wenn bereits Sperren oder Ausführungsnachweise existieren. Die
Sperren dürfen auch bei einem Code-Rückweg nicht verloren gehen.

## Lokale Abnahme

```sh
HELMUT_OP01_PG_BIN=<lokale-PostgreSQL-Binaries> \
  node scripts/lokal.js scripts/mandatsjobs-loeschvollzug-datenbank-test.js
```

Der Prüfstand nutzt eigene synthetische Mandate auf einem privaten Unix-Socket.
Die Pflicht-CI verwendet ihre vorhandene isolierte PostgreSQL-Datenbank. Geprüft
werden Ausschluss fremder Daten, durch echte konkurrierende Datenbanksitzungen
ausgelöste Sperrkonflikte, Replay nach einem Timeout, Manifest und Warteschlange
sowie die Grenzen gemeinsamer Provenienz. Der Prüfstand führt keine produktive
Datenbankmigration und keine echte Löschung aus.
