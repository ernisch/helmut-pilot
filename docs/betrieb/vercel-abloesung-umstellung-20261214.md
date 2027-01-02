# Vercel auf Hetzner umstellen

**Einordnung seit 14.12.2026:** Diese datierte Unterlage ist ein historischer Plan beziehungsweise Nachweis. Sie ist kein aktueller Auftrag zur Umschaltung. Maßgeblich sind [CURRENT_STATE](../CURRENT_STATE.md), [ARCHITECTURE](../ARCHITECTURE.md) und der aktuelle [Hetzner-Rückweg](deploy-rollback.md). Der frühere Anbieter ist außer Betrieb; kein regulärer Rückweg dorthin.

14.12.2026 · Lokal vorbereitet. HELMUT ist unveröffentlicht und hat laut
Betreiber keine aktiven Nutzer. Ein kurzes Wartungsfenster reicht. Der
bestehende 4-GB-Host bleibt das einzige Ziel. Supabase, Azure, Mail und der
bestehende Quellenworker laufen weiter.

[Abnahme](vercel-abloesung-lokal-20261214.md) · [Hostmessung](hetzner-ressourcenplan-20261214.md) · [DNS und Vercel-Inventar](vercel-inventar-20261214.md)

## Gebündelte Betreiberfreigabe

Das GO soll den **geprüften Release-Commit und ein Berliner Wartungsfenster**
binden. Mit einer Entscheidung können folgende Schritte gemeinsam freigegeben
werden, unter Vorbehalt der daneben genannten Nachweise:

1. **Integration und Hosteinrichtung.** PR/Merge mit zwei grünen Pflichtchecks
   am exakten Kopf. Vor PR oder Merge prüfen, dass Git-Integration, Deploy-Hooks
   und Previews keinen unerwünschten Vercel-Ausrollvorgang auslösen. Einrichtung
   von Node 22, Apache und ACME-Client auf dem vorhandenen Host, lokale
   Dienstidentität `helmut-briefing`, Release, Units und root-eigene Env-Dateien.
   Freigabe zur Übernahme der nötigen bestehenden Secretwerte in die
   getrennten Host-Umgebungen. Keine neuen Anbieter oder Tarife.
2. **Datenschutz und Restore.** Geltenden Hetzner-AVV mit ausgefüllter Anlage 1,
   TOMs und Zielserverbezug privat belegen. OP‑02, Art.-9-/DSFA-Entscheidung,
   Datenschutztexte, Logumfang und Löschfrist freigeben. Vorhandenen OP‑01-
   Restore-Nachweis auf Eignung prüfen und sichere Wiederherstellung sowie
   Vorwerte des Umschaltfensters belegen. OP‑03 Hosted bleibt ausgeschaltet.
3. **Umschaltung und minimale Abnahme.** Alte App-Endpunkte und alle Trigger
   sperren, gegebenenfalls vorhandene Test-/Altzugänge widerrufen, Apache/TLS,
   Firewall und exakt App/Apex/www nach gebundenen Vorwerten umstellen. Den
   Betriebsempfänger für TLS/Ablaufmeldungen festlegen. Probe mit genehmigtem
   Betreiber-Testkonto und vorhandenen Testdaten freigeben. Eine echte Mail,
   Push-Nachricht oder bezahlte Modellprobe erfordert eigene Freigabe und ist
   für den Umzug nicht vorgesehen. Die erste reguläre private Ausführung
   sowie den Quellenworker über gespeicherte Quittungen beobachten.
4. **Stilllegung.** Beide Vercel-Projekte, Alt-Aliasse, manuelle Ersatzpfade
   und überholte Zugangsdaten erst nach erfolgreicher Abnahme endgültig
   stilllegen. Vercel Pro erst nach Abrechnungsprüfung durch gesonderte
   Betreiberentscheidung kündigen. Ein Rückweg mit Verarbeitung auf Vercel
   braucht ebenfalls eine eigene Freigabe.

## Ein Wartungsfenster, drei Schritte

1. **Vorbereiten.** Zielrelease und Vorwerte sichern. Aus geprüftem root-eigenem
   Staging unter `/opt/helmut/staging` die Units mit
   `install-app-briefing.sh <Release-Commit>` installieren. Release unter
   `/opt/helmut/app`, Website als rein statischer, root-eigener DocumentRoot.
   App und privater Listener auf verschiedenen IPv4-Loopback-Ports starten,
   Timer ausgeschaltet lassen. Apache-Gesamtkonfiguration und VHost-Reihenfolge
   mit `apache2ctl configtest` und `apache2ctl -S` prüfen. HTTPS via SNI und
   `curl --resolve` vorprüfen. Der gemeinsame HTTP-VHost erlaubt den
   HTTP-01-Tokenpfad für App/Apex/www und leitet sonst auf deren HTTPS-Ziel
   weiter. Zertifikate vorziehen, sofern die freigegebene Validierung das
   zulässt. Wenn HTTP-01 erst nach DNS möglich ist, für das Wartungsfenster
   zunächst nur den HTTP-VHost aktivieren und die HTTPS-VHosts erst nach
   erfolgreicher Zertifikatsausstellung und `configtest` einbinden.
2. **Sperren, dann umstellen.** Außerhalb der Briefingfenster und einer laufenden
   Worker-Aktualisierung beide Vercel-Crons deaktivieren, GitHub-Watchdog und
   manuelle Ersatzpfade sperren. Alte App-Runtime projektweit schließen,
   einschließlich direkter Deployment-URLs, Vorschauen, Teamsitzungen und
   Bypässen. Ende aller alten Ausführungen und letzte Quittungen zurücklesen.
   Bei UNKNOWN stoppen. Apache und DNS im selben Wartungsfenster für App
   zuerst, danach www und Apex umstellen. MX, SPF, DKIM, DMARC, Wildcard und
   übrige Records erhalten. Nur die beiden privaten Timer aktivieren, wenn die
   alten Wege, die lokalen Zielpfade und die verfügbaren Ressourcen geprüft
   sind. Dazu gehören die echte Zertifikatskette und ein Erneuerungsnachweis.
   Termine in Berlin: Lage 06:45/06:55, Morgenbriefing 07:10/07:20.
3. **Bestätigen und stilllegen.** TLS, Apex-Weiterleitung, App-Herkunft,
   Anmeldung, Zugriffstrennung, Cookie-/Cache-Grenzen, öffentlich gesperrte
   Cron-Routen, Datenschutz, Website-Video-Range und Alt-Aliasse prüfen.
   Betrieb bis zu den nächsten regulären Briefing- und Worker-Quittungen
   beobachten. Ohne aktive Profile ist eine bestätigte Leerausführung ein
   Betriebsbeleg für den Trigger, kein Nachweis einer Kundenausgabe. RAM,
   CPU, OOM und Platte während des gemeinsamen Betriebs zurücklesen. Bestehende
   Hostjournal- und Speicherquittungen verwenden. Alte GitHub-Cron-Monitore
   pausiert lassen, ihre Cron-Endpunkte sind öffentlich nicht erreichbar.
   Anschließend freigegebene Vercel-Restpfade abstellen und Abhängigkeiten prüfen.

## Sperre und Rückweg

Die beiden Hetzner-Ausgabe-Units verwenden dieselbe persistente Sperre unter
`/var/lib/helmut-briefing/ausgabe-offen`. Der Trigger setzt sie vor dem Abruf und
entfernt sie nur nach bestätigtem Abschluss oder einem gültigen Zeitfenster-Skip.
Eine inhaltliche Teilversorgung mit gespeicherten Mandatsausgaben und bestätigter
Laufquittung gibt die Sperre für den nächsten regulären Slot frei. Für die Lage
kann die Quittung auch einen bestätigten fachlich leeren Ausgang belegen. Bei
Zeitüberschreitung, fehlendem Abschlussbeleg oder nicht bestätigter Speicherung
bleibt sie auch nach Neustart bestehen.

Seit 02.01.2027 klärt der nächste reguläre Termin eine solche Sperre selbst (`lib/helmut/ausgabe-klaerung.js`).
Ist sie älter als sieben Minuten und arbeitet im privaten Ausgabedienst keine Ausgabe mehr, liest er den
gespeicherten Stand aller aktiven Mandate nach, schließt den alten Vorgang mit einer Quittung ab
(`ausgabe-nachgelesen-gespeichert` oder `ausgabe-nachgelesen-unvollstaendig`) und beginnt die neue Ausgabe.
Ist der Stand nicht lesbar, bleibt die Sperre bis zum folgenden Termin. Eine übernommene Sperre enthält
nummerierte leere Dateien, je Übernahme eine.

Von Hand ist die Sperre nur nach belegter Klärung zu entfernen: beide Timer deaktivieren, laufende Handler
kontrolliert beenden lassen und Quittungen zurücklesen, niemals blind wiederholen.

Bei einem Fehler im Zielpfad die betroffenen Routen in Wartung setzen oder auf
die letzte geprüfte Fassung derselben zulässigen Herkunft zurückgehen. Apache- und
DNS-Vorwerte gesondert bereithalten. Keine Rückleitung privater Anfragen oder
Reaktivierung von Vercel-Triggern ohne eigene Freigabe. Quellensystem,
Reservierungen und Supabase-Daten bleiben vom Hosting-Rückweg getrennt. Daten nur
über den freigegebenen OP‑01-Restore-Pfad wiederherstellen.
