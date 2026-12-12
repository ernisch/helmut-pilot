# OP 03 · Lokaler Umsetzungs- und Abnahmeplan
Stand 12.12.2026 · [Issue #1635](https://github.com/ernisch/helmut-pilot/issues/1635)

Die vorhandene Anwendung verwendet PostgREST und serverseitige Mandatsfilterung.
Der frühere selbst signierte JWT-Pfad bleibt deaktiviert. Die wirksame Datenbankgrenze
für Benutzeranfragen soll auf echten Supabase-Auth-Sitzungen beruhen. Der getrennte
Dienstzugriff bleibt für Aufgaben ohne aktuelle Benutzersitzung vorgesehen.
[Bestehende Zugriffsmatrix](../auth-service-role-matrix.md) ·
[Aktuelle Policy-Migration](../../supabase/migrations/20260712_tenant_rls_policies.sql) ·
[Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security)

## 1 · Inventar und isolierter Prüfstand

- Die bestehende Service-Role-Matrix bis zu den aktiven Aufrufern vervollständigen.
  Pro Pfad Tabelle oder Blob, Leser/Schreiber, Mandatsbindung und Rolle erfassen.
  Kundenpfade für Profil, Briefing, Matching, Entscheidungen, Büroentwürfe, Export,
  Kontoeinstellungen und delegierte Zugriffe einschließen. Serverseitige Jobs,
  Kostenbuch, technische Sperren und öffentliche Quellen gesondert bewerten.
- Vor der ersten Ausgabe von `authenticated`-Tokens Grants, Views, Funktionen und
  bereits vorhandene Lesepolicies inventarisieren. Den pauschalen lesenden Zugriff
  auf Rohdokumente, Wissensobjekte, Relationen und Quellen pro Datenklasse prüfen.
  Unklassifizierte Daten bleiben geschlossen. Bibliothek und produktiver Aufrufer
  müssen dieselbe geprüfte Abfrage ausführen.
- Den vorhandenen isolierten PostgreSQL-/PostgREST-Prüfstand nutzen und lokal
  um echtes GoTrue, Test-Postfach und passende Signaturprüfung ergänzen. Zwei
  fiktive Bestandskonten, ein neues Konto und einen delegierten Referentenzugang
  anlegen. Lauf mit dem lokalen Schutzstarter und ohne Produktionskennungen.
  Für die Abnahme sind reale lokale Auth-Tokens erforderlich.
  [Nativer Datenbankprüfstand](../../scripts/auth-quellen-kern-datenbank-test.js) ·
  [Supabase lokale Entwicklung](https://supabase.com/docs/guides/local-development)

## 2 · Identität und wirksame RLS

- Serververwaltete Zuordnung zwischen stabiler HELMUT-Konto-ID, eindeutiger
  GoTrue-UUID und Mandatsmitgliedschaft einführen. Delegation erhält eine eigene
  befristete Mitgliedschaft mit expliziten Rechten. Konto-, Mitgliedschafts- und
  Sitzungsstatus gehören in den überprüfbaren Datenbankpfad. Änderungen laufen
  über die bestehenden administrativen Abläufe mit Protokollierung.
- `auth.uid()` ist die bestätigte Auth-UUID. Die Policy leitet die zulässigen
  Mandate daraus und aus dem aktuellen Datenbankstand ab. Nutzereditierbare
  Metadaten, E-Mail und gewähltes Mandat verleihen keine Rechte. Schreibregeln
  prüfen auch den neuen Zeilenzustand. Rollen und Grants pro Zugriff auf das
  erforderliche Minimum begrenzen. Betriebs- und Kundenzugriffe getrennt halten.
- Den bestehenden Storage-Einstieg für Kundenpfade mit dem echten Session-JWT
  ausführen. Fehlende, abgelaufene oder widerrufene Identität sperrt den Pfad.
  Die produktive Benutzeroperation darf bei einem abgelehnten RLS-Zugriff nicht
  mit einer Dienstrolle wiederholt werden. Serverseitige Exporte und Büroaufgaben
  an den bestätigten Konten- und Mandatskontext binden. Privilegierte Jobs bleiben
  eng definierte Betriebsvorgänge mit eigenem Nachweis.
- Die Sitzung am Server und für sensible DB-Zugriffe am jeweils aktuellen
  Widerrufsstand prüfen. Gegebenenfalls eine serverseitig kontrollierte Sperre
  anhand der `session_id` vorsehen. Abmeldung und Refresh-Token-Widerruf allein
  machen ein bereits ausgestelltes Access-Token nicht sofort ungültig.
  [Supabase-Sitzungen](https://supabase.com/docs/guides/auth/sessions)

## 3 · Bestandskonten erhalten

- Bestand lokal mit Konto-ID, bestätigtem Kontakt, Mandaten, Delegationen,
  Aktivierung, Sitzungsstand und Versionsbeleg nachbilden. Einen Importplan
  vorab rein lesend erstellen. Kollisionen, Lücken oder unklare Zuordnung sperren
  die betroffenen Einzelkonten und werden gesondert quittiert.
- Als lokale Referenz den Übergang über einen zielgebundenen Einmalzugang und
  neues selbst gesetztes Passwort prüfen. Die getrennten scrypt-Hash-/Salt-Felder
  des Altbestands bleiben erhalten. Eine Übernahme von Passwort-Hashes darf erst
  nach einem belegten kompatiblen Verfahren und gesonderter Entscheidung erfolgen.
- Die Umstellung pro Konto als wiederaufnehmbare Folge mit einem aktiven
  Schreiber pro Stufe modellieren. Erst GoTrue-Identität und eindeutige Bindung
  bestätigen, dann den Kundenpfad übernehmen und alte Sitzungen kontrolliert
  beenden. Doppelanlage, Teilfehler und unbekannten Schreibausgang per Readback
  auflösen. Alten und neuen Zugang während des Übergangs getrennt protokollieren.

## 4 · Rückweg und lokale Abnahme

- Vor Umschaltung Ausgangskopf, Schemafassung, Rechte, Zuordnungsmanifest,
  revisionsgebundene Kontenstände und Sitzungs-/Widerrufsmarken erfassen.
  Wiederherstellung lokal pro Konto proben. Der Rückweg stellt den bisherigen
  Transport kontrolliert wieder her und erhält neuere Kontoänderungen,
  Deaktivierungen und Widerrufe. Falls der Altpfad einen sicheren neuen
  Passwortstand nicht übernehmen kann, migrierten Zugang bis zu einem erneut
  verifizierten Einmalzugang geschlossen halten. Kein Zurücksetzen aktiver
  Sitzungsstände auf einen älteren Snapshot.
- In der Rückwegprobe den Schreibzugang der neuen Stufe zuerst schließen.
  Restarbeit bestätigen, betroffene Sitzungen widerrufen, Wege und Rechte
  prüfen, dann den bestätigten Altpfad freigeben. Neue Identitätsbindungen und
  Auditbelege zunächst erhalten. Schemaabbau als eigenen Schritt behandeln.
- Lokal müssen die zwei aktiven Mandate über die echten Benutzerpfade jeweils
  ihre Daten und zulässigen Änderungen erhalten. Delegation, Freigabe und
  Entzug, einmalige Aktivierung, Reset, Abmeldung, deaktiviertes Konto, Altbestand,
  Wiederaufnahme nach Teilfehler sowie Hin- und Rückweg gehören in die Abnahme.
  Für Profil, Büro, Briefings und Exporte die tatsächlich unter `authenticated`
  ausgeführte Abfrage belegen. Ohne sichere Zuordnung muss der Pfad leer oder
  geschlossen bleiben. Das A/B-Ergebnis mit unveränderter zweiter Konten- und
  Mandatsbindung festhalten. Keine realen Kundendaten in Prüfständen oder Git.

Unabhängige Sicherheitsabnahme, beide Pflichtchecks am exakten Kopf und ein
bestandener lokaler Rückweg sind Voraussetzungen zur technischen Integration.
Die Entscheidung zu Bestandskennwörtern und Sitzungsübergang sowie Freigaben
für produktive Migration, Rollenänderungen und echte Aktivierung sind getrennt
einzuholen. Dieser Plan dokumentiert den Auftrag zur lokalen Umsetzung.

## Lokaler Nachweis vom 12.12.2026

Der lokale Einstieg ist auf Loopback und den expliziten Schalter `HELMUT_OP03_LOCAL`
begrenzt. Er nutzt die vorhandene Kontoanmeldung, das sichere Sitzungscookie,
verifizierte GoTrue-Sitzungen und den PostgREST-Transport unter `authenticated`.
Die bisherige Anmeldung bleibt für nicht umgestellte Konten aktiv. Der
Bestandswechsel sperrt die alte Anmeldung spätestens vor dem bestätigten
Passwortschreibschritt. Ein unklarer Schreibausgang hält die betroffene
Bindung geschlossen.

Die Migration führt `helmut_authz.accounts`, `memberships` und `revoked_sessions`
ein. Der Sitzungskontext und die Tabellenregeln prüfen die aktuelle Mitgliedschaft
und den aktiven Mandatsstand. Benutzeranfragen erhalten weder den privilegierten
Betriebscache noch einen erneuten Abruf mit der Dienstrolle.

Der [native Prüflauf](../../scripts/op03-gotrue-datenbank-test.js) verwendet die
vorhandene PostgreSQL-17-/PostgREST-12.2.3-Testumgebung, ergänzt um echten lokal
gebauten GoTrue v2.199.0, Commit `0725a1d9`. Beim lokalen Aufruf über
`scripts/lokal.js` übergibt der isolierte Cluster `HELMUT_TEST_PG_HOST`,
`HELMUT_TEST_PG_PORT`, `HELMUT_TEST_PG_USER` und ein kurzlebiges `PGPASSWORD`.
Die Binärdateien werden über `HELMUT_TEST_GOTRUE_BIN` und
`HELMUT_TEST_POSTGREST_BIN` gebunden. Der Test erzeugt und entfernt seine eigene
synthetische Datenbank. Die Auth-, App- und RLS-Prüfungen laufen ohne externe
E-Mail-Zustellung und ohne bezahlten Modellaufruf.

Der mit WT3 bestätigte OP-01-Kopf `f6eede59` stellte einen verschlüsselten
Snapshot aus `auth`, `helmut_authz` und dem App-Auth-Store in einem getrennten
lokalen Cluster wieder her. Der getrennte Rückweg im laufenden Prüfstand
schloss die umgestellte Sitzung, erhielt die zweite Legacy-Sitzung und öffnete
den zurückgeführten Zugang erst nach einem neuen verifizierten Einmalzugang.
Der kombinierte Nachweis ist im nativen Prüflauf mit
`HELMUT_TEST_OP01_SCRIPT` und `HELMUT_TEST_OP01_COMMIT` zuschaltbar und prüft
die Werkzeugrevision vor dem Aufruf.

### Lokal bestätigte Kundenpfade

- Der reguläre Admin-Kopierlink zum Reset eines bereits umgestellten Kontos
  erreicht die vorhandene Passwortseite. Die native Prüfung bestätigt den
  echten Passwortwechsel und den Widerruf älterer Sitzungen. Ein Passwort
  oberhalb von 72 UTF-8-Bytes verbraucht den Link nicht. Bei einer von GoTrue
  eindeutig bestätigten Ablehnung des bisherigen Passworts ist ein neuer Link
  nötig. Der bestätigte Kontostand bleibt nutzbar und ältere Sitzungen bleiben
  widerrufen. Unklare Schreibergebnisse halten den Zugang geschlossen.
- Der Kundenexport umfasst die bestätigten eigenen Konto-, Audit-, Roh- und
  relationalen Datenbereiche einschließlich archivierter Büroausgaben. Die
  Auskunft wird erst mit persistent gelesener Quittung ausgeliefert. Geheimnisse,
  Auditdetails Dritter und interne Fehler- und Kostenfelder bleiben geschützt.
  Bei eindeutig konto- oder mandatsgebundenen Systemfehlern liefert er
  Erfassungszeitpunkt, grobe Herkunft und eine feste Fehlerklasse.
  Freitext, Adressen und von anderen Mandaten mitbeeinflusste
  Wiederholungsmetadaten bleiben im Betriebsspeicher.
  Dafür ist ein ausdrücklich typisierter Konto- oder Mandatsschlüssel
  erforderlich. Die untypisierte und in der Pipeline gekürzte Altkennung
  `userId` erlaubt auch nach einer Kontolöschung keine sichere Zuordnung.
- Eigene Aufgaben, Notizen und Profilpräferenzen nutzen eng begrenzte
  Datenbankoperationen. Betreiberfelder und direkter Schreibzugriff auf
  Briefings oder Büroausgaben bleiben gesperrt. Der lokale reguläre Admin-Test
  belegt inaktive Anlage, getrennte Profilpflege und unveränderten Bestand
  mit 42/42 Assertions. Die Ausschussstellvertretung bindet zudem gespeicherte
  Browserentwürfe an den Fachstand. Die fokussierte Büroprüfung bestand 85/85.
- Der native Prüfstand bestätigte die gebundene Ausgabe Berliner und
  Brandenburger Originalverweise ohne Dokumenttexte. Die [Mandatsmatrix](../quellenarchitektur/mandatsmatrix-bund-berlin-brandenburg-20261212.md)
  führt die zusätzlichen Offline- und Browsernachweise.

### Regulärer Büroweg und offene Freigaben

Der reguläre Büroendpunkt hat lokal mit einer echten OP-03-Sitzung einen
bereits im Tagespaket sichtbaren, zulässig gespeicherten Destatis-RSS-Auszug
erneut am Originalstand bestätigt und einen Entwurf über den simulierten
Modelltransport erzeugt. Die zusätzliche Originalabnahme am 12.12.2026
verwendete Pressemitteilung 433 vom 11.12.2026, 08:00 Uhr Berliner Zeit, aus
dem einmalig erfassten amtlichen RSS. Der existente Crawler verarbeitete den
Feed offline. Der HTTP-Büropfad übernahm den nach den bestehenden Rechtefiltern
zulässigen Auszug mit Originaladresse und Herkunft. Der Test lässt sich mit
`HELMUT_TEST_OP03_DESTATIS_XML` und dem erwarteten
`HELMUT_TEST_OP03_DESTATIS_SHA256` an eine erfasste Feed-Datei binden. Der
bestätigte Feed hatte SHA-256
`70f2bdbffb87bea857990ec69f7cb080cd774c0f2400ea9a06969868e0fc2cb0`.
[Destatis-Original](https://www.destatis.de/DE/Presse/Pressemitteilungen/2026/12/PD26_433_61211.html)

PostgreSQL bestätigte je eine atomare Buchung für
Mandat und Gesamtbudget. Der vorhandene Anbieterriegel buchte die
Minutenreservierung im selben lokalen Lauf. Wechselte die Profilrevision erst
nach der Reservierung, wurde kein weiterer Modelltransport ausgelöst. Die
Quellenabfrage gibt nur Typdaten, Herkunft und
einen Textdigest aus. Bei geschützten Wissensobjekten muss die aktuelle
Quellenfassung zusätzlich zum kanonischen Dokument passen. Vor Versand
werden Sitzungsrecht, Profilrevision und Beleg erneut geprüft, vor Ausgabe
wird derselbe Beleg noch einmal bestätigt. Fremde Mandate, geänderte
Originale, eine neuere Quellenfassung, nicht mehr passende Entscheidungen
und fehlende Budgetbuchungen bleiben geschlossen. [Nativer Büroprüffall](../../scripts/fixtures/op03-buero-datenbank.js)

Der geprüfte Büro-Textrahmen umfasst den artikelgebundenen Destatis-RSS-Weg.
Aktive vorgangsweite Publikationssperren halten die Einzelprüfung geschlossen.
Ungebundene Büroaltstände erscheinen in der Auskunft als gespeicherte Daten.
Die Löschung eines umgestellten Mandats setzt den kontrollierten Zugangsrückweg
voraus.

Für die produktive Abnahme stehen die Auth-/RLS-Migration, aktivierbare
Konfiguration und der kontrollierte Bestandswechsel aus. Dazu gehören die
Entscheidung über Bestandssitzungen, ein freigegebener echter Zustell- und
Anmeldetest sowie vor der ersten echten Aufnahme die fachliche und rechtliche
Vorprüfung des jeweiligen Mandats. Der lokale Nachweis umfasst keine
Produktionsumschaltung.

### Freigabevorbereitung für Supabase und den Pilotbetrieb

Der isolierte GoTrue-Betrieb bleibt an Loopback und Mailpit gebunden. Der
separate Hosted-Adapter ist standardmäßig ausgeschaltet. Die technische
Vorbereitung umfasst den Projekt- und Schlüsselvertrag, die versiegelte
Ersteinrichtung und die bestehenden Zugangs- und Rücksetzseiten. Die tatsächlichen
Dienstrollen, Zustellung und Wiederherstellung benötigen ihre eigene Abnahme.
[Lokale Abnahme in PR #1649](https://github.com/ernisch/helmut-pilot/pull/1649)

1. **Hosted-Kandidat konfigurieren und getrennt prüfen.** Supabase Auth und
   PostgREST verwenden denselben kanonischen HTTPS-Projektursprung. Der
   Anwendungstransport bindet Mandatsanfragen an das Benutzer-JWT und den
   Publishable-Key. Der Hosted-Dienstschlüssel wird im `apikey`-Header verwendet.
   Den Zielursprung, `HELMUT_OP03_HOSTED`, beide Schlüssel, den unabhängigen
   Cookie-Schlüssel und `HELMUT_PUBLIC_URL` anhand des Inventars für die konkrete
   freigegebene Umgebung prüfen. Der
   Dienstzugriff bleibt auf vorhandene Betriebsdienste, ausdrücklich
   berechtigte Verwaltungsaktionen und die begrenzten Abrechnungsoperationen
   beschränkt. Ein fester vertrauenswürdiger HTTPS-Ursprung bindet
   Rücksetzlinks und Cookies. Eine Ersteinrichtung erhält ihren eigenen
   versiegelten, befristeten Einmallink. Der lokale Schlüssel und der Hosted-Schlüssel
   gehören in getrennte Umgebungen. Der Schutzstarter entfernt ererbte Hosted-Zugangsdaten.
   [Supabase-Schlüsselvertrag](https://supabase.com/docs/guides/getting-started/api-keys)
2. **Wiederherstellung und wirksame Rechte vor der Migration nachweisen.**
   WT3 bestätigt gemeinsam den produktiven Export und dessen isolierten
   Restore. OP 01 wartet auf den serverseitig erzwungenen Sicherungszugang.
   Inventar und Prüfreihenfolge binden Commit, wirksame Rechte an Tabellen,
   Spalten, Views und Funktionen, Dienstpfade, Sitzungs-/Mandatsbindungen
   und die bestehenden Pilotaufträge. Die OP-03-Migration berührt Grants
   im exponierten Schema auch bei geschlossenem App-Schalter.
   [OP-01-Blocker](https://github.com/ernisch/helmut-pilot/issues/1635#issuecomment-7643577186)
3. **Migration und Umschaltung einzeln freigeben.** Erst nach bestätigtem
   Vorwert, Restore und eigener Migrationsfreigabe folgt die versionierte
   Transaktion bei geschlossenem App-Schalter. Anschließend die erwarteten
   Rechte und die laufende Pilotversorgung lesend prüfen. Für den Hosted-Start
   und echte Zustellung braucht es eine gesonderte Freigabe mit einem
   eindeutig benannten Testmandat und einer bestätigten Testadresse. Login,
   Logout, Einmalreset, Zugriffstrennung und Auslieferung im normalen Pfad
   abnehmen. Bestandskonten erst danach je bestätigter Kontobindung und
   eigener Freigabe umstellen.
4. **Rückweg offen halten.** Bei FAIL, unklarem Schreibausgang, fremdem
   Zugriff, ungebundener Zustellung oder Pilotregression weitere Wechsel
   anhalten und den betroffenen Zugang geschlossen bestätigen. Den
   vorgesehenen Rückweg für das Konto ausführen, Sperrzeitpunkt und Widerruf
   lesen und den neuen Legacy-Einmalzugang gebunden ausgeben. Die vorhandene
   Datenbanksperre widerruft den Mandatszugriff. Die Hosted-Abnahme muss
   zusätzlich die Abmeldung beim Auth-Anbieter bestätigen. Der globale
   SQL-Rückweg sperrt die neuen Kundenrechte und erhält Daten, ersetzt
   aber weder die Kontoabwicklung noch die Wiederherstellung. Ein Restore
   hat eine eigene Entscheidung und muss vor Wiederöffnung mit neueren
   Widerrufen, Passwortständen, Aufträgen und Budgetbuchungen abgeglichen
   werden.
