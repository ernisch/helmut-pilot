# Direkte HELMUT-App auf dem vorhandenen Hetzner-Host

**Einordnung seit 14.12.2026:** Diese datierte Unterlage ist ein historischer Plan beziehungsweise Nachweis. Sie ist kein aktueller Auftrag zur Umschaltung. Maßgeblich sind [CURRENT_STATE](../CURRENT_STATE.md), [ARCHITECTURE](../ARCHITECTURE.md) und der aktuelle [Hetzner-Rückweg](deploy-rollback.md). Der frühere Anbieter ist außer Betrieb; kein regulärer Rückweg dorthin.

12.12.2026 · Lokal geprüft, für die Betreiberfreigabe vorbereitet.
[OP 02](../recht/op02-datenumfang-vercel-entscheidung-20261212.md) ·
[Quellenworker](hetzner-quellenworker.md) ·
[#1635](https://github.com/ernisch/helmut-pilot/issues/1635)

## App-Pfad und Freigabegrenze

Der Browser spricht mit einer einzigen HTTPS-App-Herkunft auf dem vorhandenen
Hetzner-Host. Der TLS-Proxy reicht Requests ausschließlich an die lokale
Node-App auf `127.0.0.1` weiter. Die App verwendet denselben Handler
[`server.js`](../../server.js), denselben Browser-Client, dieselbe Verwaltung
und dieselben geprüften Supabase-, Azure- und SMTP-Pfade. Vercel liegt
außerhalb dieser Herkunft. Ein etwa verbleibender neutraler Vercel-Auftritt
verlinkt ohne Mandats-, Konto- oder Tokenparameter zur App. Authentifizierte
Requests, Einmallinks, App-Antworten und Vorschauen gehen direkt zur
Hetzner-Herkunft. Keine CORS-Brücke und kein Vercel-Rewrite vor der App.

Der Quellenworker bleibt der einzige reguläre Quellenverbraucher. Der
öffentliche App-Prozess hat `HELMUT_CRAWL_EXECUTOR=hetzner`, kein
`CRON_SECRET` und stellt keine Cronrouten bereit. Die beiden bisherigen
Vercel-Ausgabetrigger für vorbereitete Lage und Morgenbriefing brauchen
ihren eigenen privaten Betriebsweg. Andernfalls würde Vercel trotz neuer
Browser-Herkunft weiterhin mandatsbezogene Ausgaben verarbeiten.

## Konkreter Aufbau nach gesonderter Freigabe

1. **Vorflug.** Freigegebenen App-Commit und bisherigen funktionierenden Stand
   sichern. Für beide die Abhängigkeiten über dieselbe Lockdatei binden.
   Geeigneten Node-22-Laufzeitpfad, aktuell unterstützten Apache-2.4-Stand mit
   Proxy-/TLS-/Header-Modulen, freien Loopback-Port, öffentlichen
   VHost/TLS-Zertifikat und Reserven für Worker und App am vorhandenen Host
   bestätigen. Die Kapazitätsgrenze anhand gleichzeitig vorgesehenen
   Workerfensters, freiem RAM, CPU, offenen Verbindungen und App-Startzeit
   beurteilen. Bei fehlender Reserve zuerst die vorhandene Pilotgröße
   schützen. Kein Upgrade und kein zusätzlicher Tarif aus dieser Vorlage.
2. **Eigene App-Einheit.** Einen getrennten, sauberen versionsgebundenen
   App-Checkout mit `assets`, `verwaltung` und normalem Servercode verwenden.
   Der vorhandene Worker-Container ist kein App-Image. Ohne Root ausführen,
   nur Loopback binden und niemals den App-Port am Firewall-Eingang oder
   an einer öffentlichen Container-Portfreigabe öffnen. Einen vorhandenen
   Node-22-Pfad wählen und als Startbefehl
   `node scripts/hetzner-app-direkt.js` verwenden. Der Prozess kann an einem
   vorhandenen Dienstmanager betrieben werden. Separate Betreiber-Env aus
   geschützter Ablage verwenden. Der Start bricht bei lokaler `.env`,
   unbestätigter App-Herkunft, Cron-Secret, direktem `OPENAI_API_KEY` oder
   Vercel-Laufzeitkennungen ab. Derselbe Ausschluss für den direkten
   OpenAI-Zugang gilt für den privaten Listener.
3. **TLS-Proxy.** Den geprüften [Apache-VHost-Baustein](hetzner-app-direkt-apache.conf)
   mit der freigegebenen App-Domain, Listenadresse und lokalen App-Port
   einbinden. Apache verwaltet die TLS-Schlüssel getrennt von Node. Die
   Browser-Zertifikatskette muss zum kanonischen HTTPS-Host passen. Der Proxy
   ersetzt clientseitige Forwarded-Angaben, hat keine Forward-Proxy-Funktion,
   keinen App-Antwortcache, keinen Access-Log für diesen VHost und setzt
   `no-store` sowie `no-referrer`. Error-Logs und existierende providerseitige
   Logs separat auf URL-Parameter, Cookies, Token und Aufbewahrung prüfen.
   Konfiguration gegen den bestehenden Webserver prüfen. Erst nach
   bestätigtem TLS-Vorflug über den vorhandenen Host und passender
   Betriebsfreigabe produktive Route oder DNS öffnen.
4. **Vor Freischaltung.** Lokale Abnahme unten und den vorhandenen WT2-Nachweis
   heranziehen. Auth, beide Verwaltungen, vier Kernfunktionen und
   Rechteanfragen auf dem endgültigen Stand prüfen. App-Herkunft,
   Vertragshinweise, Links und Empfänger müssen zur tatsächlichen
   Infrastruktur passen. Im Browser lediglich öffentliche statische
   Dateien über den bestehenden Service Worker zwischenspeichern lassen.
   Die gewählte Domain mit ihrer tatsächlichen Alt- und Neustandshistorie
   testen. Alte Vercel-Aliasse, unveränderliche Deployments und Vorschauen
   dürfen keine Kundensitzungen oder Token mehr annehmen, bevor die
   abweichende Datenwegentscheidung als umgesetzt gilt. Für öffentliche
   Kundenseiten ohne Verarbeitung auf Vercel ist ein ohne sensitive
   Parameter verlinkter Auftritt ausreichend.
5. **Session- und Endgeräteübergang.** Passwörter verbleiben im bestehenden
   Auth-Speicher. Nutzer melden sich an der endgültigen Herkunft neu an.
   Cookies, Browser-Speicher, Service Worker und Push sind
   herkunftsgebunden. Alte Einmallinks und Sessions kontrolliert auslaufen
   lassen oder widerrufen und nur für den neuen Host neu ausstellen.
   Vorhandene Browser-Büroentwürfe lassen sich bei Bedarf über die vorhandene
   Kopier-/Teilenfunktion in der jeweiligen geschützten Nutzerablage sichern.
   Kein automatischer Transfer des Browser-Cache zwischen Herkünften.
   Die alte PWA und ihre lokalen Daten kontrolliert außer Betrieb nehmen.
   Push auf dem neuen Host nur im freigegebenen bestehenden Umfang prüfen.
6. **Rückweg.** Bei Fehlern vor Freischaltung die vorbereitete App-Einheit
   stoppen und den bestehenden Pilotweg belassen. Nach Freischaltung
   vorzugsweise nur die App-Revision auf derselben rechtlich freigegebenen
   Herkunft zurücknehmen. Andernfalls Route sperren und einen
   datensparsamen Wartungszustand ausgeben. Keine automatische Rückleitung
   privater Requests, Entwürfe oder Einmallinks zu Vercel. Quellenworker,
   Reservierungsbuch und Supabase bleiben getrennt. Datenrückwege folgen
   [OP 01](backup-restore-runbook.md) und den aktuellen Widerrufsständen.

| Variable / Bindung | Vorgesehener Wert |
| --- | --- |
| `NODE_ENV`, `HELMUT_AUTH_MODE` | `production`, `accounts` |
| `HELMUT_PUBLIC_URL`, `HELMUT_CANONICAL_HOST` | Feste genehmigte HTTPS-Herkunft ohne Pfad und zugehöriger Hostname. Denselben Host im VHost verwenden. |
| `PORT` | Freier, privater App-Port oberhalb 1023, identisch in Node und Proxy. |
| `HELMUT_CRAWL_EXECUTOR`, `HELMUT_EXEC_LOCATION` | `hetzner`, `hetzner-de`. Kein Cron-Secret in der App. |
| Storage, Auth, Mandatsgrenzen, Azure und SMTP | Vorwerte des bestehenden freigegebenen Zielprojekts anhand des [Inventars](env-inventar.md) abgleichen. Nur tatsächlich erforderliche Zugänge in App-Einheit übernehmen. Mailbasis auf geprüfte App-Herkunft binden. |
| `HELMUT_ASSET_VERSION` | Geprüfte App-Revision. Kein fremder CDN- oder Vercel-Assetpfad. |

OP 03 trennt Local- und Hosted-Transport. Der lokale GoTrue-Pfad
sperrt Production. Der von WT2 vorbereitete Hosted-Transport bleibt ohne
seine geschützte Freigabe und explizite Betriebszuordnung ausgeschaltet.
Der Direktstart schaltet keinen Hosted-Transport ein. Die lokal geprüfte
Direkt-App nutzt den bestehenden Accountpfad. Recovery und Mailpit des
OP-03-Prüfstands sind kein Zustell- oder Hosted-Nachweis. Vor weitergehender
Aufnahme gelten OP 01, OP 02 und die WT2-Abnahme unabhängig vom Hosting.

## Privater Betriebsweg für die Ausgabefenster

Der gleiche Startbefehl mit `--briefing-betrieb` bindet eine getrennte
Dienstinstanz an einen **anderen** Loopback-Port. Kein Proxy, DNS oder
Firewall-Eingang zeigt auf diesen Listener. Er erlaubt ausschließlich GET
für `/api/cron/lage-briefing?betrieb=24h` und
`/api/cron/morning-briefing?betrieb=24h`. URL-Varianten und andere Funktionen
bleiben gesperrt. Der vorhandene Handler prüft Cron-Bearer, Berliner
Zeitfenster, Budget, Zuständigkeit und Quittungen weiter im normalen Pfad.

Der geplante Trigger ruft `node scripts/hetzner-app-direkt.js --briefing-lauf lage`
oder `--briefing-lauf morgen` mit privatem `PORT` und zugehörigem
`CRON_SECRET` aus dem geschützten Dienstkontext auf. Das Secret wird
ausschließlich von diesem Aufrufer und dem privaten Listener verwendet.
Es erscheint nicht im Kommandoargument, in URLs oder in der kompakten
Startquittung. Die HTTP-Bestätigung bedeutet Zustellung an den Handler.
Den veröffentlichten auswertbaren Ablauf belegen die gespeicherten
`briefing-lage`- und `briefing-morning`-Quittungen pro Lauf sowie der
sichtbare Paketstand. Bei Teilstand oder unklarem Ausgang vorher vorhandene
Quittung, Arbeitsschritte und Reservierungen prüfen. Keine blinde
Wiederholung, keine automatischen Nachholstarts.

| Funktion | Tatsächlich fällige Zeitfenster (Berlin) | Alter Vercel-Vertrag (Scheduler-Syntax) |
| --- | --- | --- |
| Lage-Vorbereitung | 06:45 und 06:55 | `45,55 4,5 * * *` |
| Morgenbriefing | 07:10 und 07:20 | `10,20 5,6 * * *` |

Vorschlag für später separat freizugebende lokale Timer im vorhandenen
Dienstmanager. `OnCalendar` für die beiden Zeiten je Funktion in
`Europe/Berlin`, `Persistent=false` und ohne automatischen Retry.
Ein Schalttermin außerhalb aller Fenster lässt vorher die beiden Vercel-
Trigger außer Betrieb nehmen und diesen Stand sowie den letzten Lauf
zurücklesen. Erst danach die privaten Timer übernehmen. Keine zwei
Ausgabe-Executor gleichzeitig. Den nächsten regulären Lauf am exakten
Commit kontrollieren. Bei Ausfall private Trigger stoppen und den
bestätigten Paketstand weiter ausliefern. Ein Vercel-Rückweg für diese
mandatsbezogene Ausgabe braucht eigene Vertrags- und Betriebsfreigabe.
Die Quellenworker-Slots und der geschützte manuelle Quellen-Rückweg sind
davon getrennt.

## Lokaler Nachweis

```sh
node scripts/lokal.js -- node scripts/hetzner-app-direkt-test.js
```

Der Test nutzt auf dem Mac das vorhandene Apache 2.4 und OpenSSL. Er startet
einen separaten TLS-VHost mit temporärem Zertifikat und eine isolierte
Node-Laufzeit mit synthetischen Konten und eigenem Datei-Store auf Loopback.
Die TLS-Prüfung bindet Zertifikat und Adresse an den Testaufruf. Der
Test verifiziert das versionierte App-Paket, echte Konto-/Admin- und
Datenschutzrouten, Proxy- und Cacheheader, getrennte Mandatsantworten,
einen bereits bestehenden synthetischen Lage-/Radar-/Briefing-Fixturesatz,
Büro-Schutz und einen tatsächlich regelbasierten Entwurf im vorhandenen
Kommunikationspfad. Einladungs- und Resetlinks nutzen dieselbe TLS-Herkunft.
Einmalverbrauch, Passwortwechsel, Entwertung der alten Sitzung und
Logout werden gegen den laufenden App-Prozess geprüft. SMTP und Azure
sind in diesem Lauf aus. Der beauftragte Büro-Pfad verweigert fehlende
oder unbestätigte Quellen statt einen fertigen KI-Entwurf vorzutäuschen.
Ein echter Modell-/Versandnachweis ist daraus nicht ableitbar.
Der zusätzliche private Listener wurde mit beiden echten Handlerrouten,
synthetischer Uhr außerhalb des Ausgabefensters und lokalem Secret geprüft.
Beide gaben den vorgesehenen Zeitfenster-Skip zurück. Der TLS-VHost lehnte
die gleichen zwei Aufrufe ab, der private Listener lehnte Varianten,
Methodenabweichungen, fehlenden Bearer und normalen App-Verkehr ab.

Auf dem lokalen Pfad bestanden **52 HTTPS-Anfragen mit null ausgehenden
Fetch-Versuchen**, einschließlich absichtlich falscher HTTP-Herkunft,
fremden Mandats, verweigerter Rollen, Quellenstart-Sperre und App-Ausfall
mit 503 am selben Proxy. Installiertes Playwright kann mit `--browser`
die Chromium-Prüfung ergänzen. Desktop und Mobil öffneten alle vier
Kernbereiche aus der Sitzung auf derselben TLS-Herkunft, ohne eine
weitere Browser-Herkunft anzufragen. Die weiterhin getrennten GoTrue-, Mail- und
Kundenansichtsbelege stehen in den [WT2-Abnahmen](https://github.com/ernisch/helmut-pilot/issues/1635#issuecomment-7651196601)
und beim [SMTP-Ablauf](mailversand-tophoster.md).
Aus dem lokalen Test folgt keine Messung der produktiven Host-Kapazität
und keine Freigabe für DNS, Zertifikatsausstellung, Empfänger oder Umstellung.

[Apache mod_proxy](https://httpd.apache.org/docs/2.4/mod/mod_proxy.html) ·
[Apache mod_headers](https://httpd.apache.org/docs/2.4/mod/mod_headers.html) ·
[Apache mod_cache](https://httpd.apache.org/docs/2.4/mod/mod_cache.html)
