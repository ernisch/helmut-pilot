# Automatische Hetzner-Releases für App, Website und private Briefingdienste

Der laufende Stand und die Freischaltung stehen in [CURRENT_STATE.md](../CURRENT_STATE.md).
Grundlage ist die bestehende [Worker-Updateautomatik](hetzner-quellenworker.md#automatische-worker-updates);
Rückweg allgemein: [Hetzner-Rückweg](deploy-rollback.md).

## Ablauf

Der vorhandene Timer `helmut-worker-deploy.timer` (alle 15 Minuten) startet
künftig `release-deploy.py`. Unter derselben Hostsperre läuft zuerst die
unveränderte Worker-Aktualisierung aus `worker-deploy.py`, danach die
Release-Stufe für App und Website. Worker- und App-Wechsel überschneiden sich
dadurch nie. Fehler einer Stufe blockieren die andere nicht; beide erscheinen
im Journal von `helmut-worker-deploy.service`.

Ohne die Datei `/etc/helmut/release-deploy.enabled` meldet die Release-Stufe
nur „nicht freigeschaltet“ und ändert nichts.

| Schritt | Regel |
| --- | --- |
| Freigabe | Exakter `main`-Commit, Push-Lauf mit beiden Pflichtchecks erfolgreich, gemergter PR (`worker.approved`). Vor dem Wechsel erneut `main`-Kopf und Freigabe prüfen. |
| Auslöser App | Änderung an Laufzeitdateien. `docs/`, `*.md`, CI (`.github/`, `scripts/ci-*.js`), Tests (`scripts/**/*-test.*`) und die Prüfläufer `scripts/bereichsauswahl.js`, `scripts/run-offline-tests.js` und `scripts/hetzner-native-automation-tests.py` lösen keinen Neustart von App oder Briefing-Listener aus. Das gilt auch für `infra/`, Migrationen, Worker-Image und `website/`. |
| Auslöser Website | Änderung unter `website/`. |
| Vorbereitung | Nicht 06:30–07:35 Berlin. Root-eigener Release `/opt/helmut/releases/<commit>` aus `git archive`, `npm ci --omit=dev --ignore-scripts`, `release.env`. Website: `/opt/helmut/website-releases/<commit>`. Vorbereitete Releases werden beim nächsten Lauf wiederverwendet. |
| Vorabprüfung App | `helmut-app-probe.service` startet den Kandidaten neu (eine nach Abbruch verbliebene Prüfinstanz wird ersetzt) mit der App-Env auf eigenem Loopback-Port. Die Shell unter `/` muss ausschließlich `?v=<commit>` nennen; `client.js` und `styles.css` müssen bytegleich zum Release sein. Danach wird die Prüfeinheit gestoppt. |
| Wechselfenster | Wie beim Worker: Minute 10–12 jeder Viertelstunde, nicht 06:30–07:35 Berlin. Unmittelbar vor jedem Komponentenwechsel erneut prüfen. |
| Schutz Ausgabe | App und Listener wechseln nur, wenn `/var/lib/helmut-briefing/ausgabe-offen` fehlt und weder Lage- noch Morgenlauf aktiv ist. Die Sperre bleibt unangetastet. |
| Wechsel App | Journal `app-pending`, Verweis `/opt/helmut/app` atomar umstellen, `helmut-app` und `helmut-briefing-listener` neu starten. SIGTERM schließt den Port; laufende Anfragen haben bis zu 60 s. |
| Bestätigung App | Beide Dienste aktiv mit Arbeitsverzeichnis im neuen Release, Shell und Assets am App-Port, Listener antwortet nur mit 404, 10 s ohne Neustart, Shell auch über `https://app.mithelmut.de`. |
| Wechsel Website | Verweis `/opt/helmut/website` atomar umstellen; `https://www.mithelmut.de/` muss bytegleich die neue `index.html` liefern. |
| Rückweg | Bei Fehler sofort vorherigen Release wiederherstellen und bestätigen. Kennung als zurückgestellt vermerken; gleicher Inhalt wird nicht erneut versucht. Ein unterbrochener Wechsel wird beim nächsten Lauf zurückgenommen, bei der App nie im Ausgabefenster oder während eines Laufs. |
| Aufbewahrung | Nach Erfolg bleiben aktueller und vorheriger Release, ältere werden entfernt. |

### Assetversion

Release-Kennung und Assetversion (`HELMUT_COMMIT_SHA`, `HELMUT_PRODUCTION_COMMIT`,
`HELMUT_ASSET_VERSION`) stehen in `release.env` des jeweiligen Releases und
nicht mehr in den Betreiber-Env-Dateien. App und Listener laden sie als zweite
`EnvironmentFile`. Code, Assets und Kennung wechseln dadurch gemeinsam.

**Befund (lokal reproduziert):** `server.js` lieferte für `/` die statische
Repo-Datei `index.html`, sobald sie im Checkout lag. Diese nennt fest
`?v=20261106-start1`; `HELMUT_ASSET_VERSION` wirkte dann nicht. Der Service
Worker hält Assets per stale-while-revalidate nach URL. Die erste Ladung nach
einem Release konnte damit alte `client.js`/`styles.css` gegen den neuen Server
verwenden. Auf Vercel trat das nicht auf, weil die Funktion ohne `index.html`
gebündelt war. Korrektur: `/` liefert immer das versionierte Template. Ob der
produktive Hetzner-Checkout `index.html` enthält, ist nicht lesend belegt.

## GitHub-Status

Der vorhandene Timer meldet in GitHub unter **Deployments → Hetzner** je Merge-Commit
**Wartet**, **Live**, **Zurückgerollt**, **Vorabprüfung fehlgeschlagen** oder
**kein Release nötig**. Der Status umfasst App und privaten Briefing-Listener
sowie Website. Ein späterer Sammelrelease kann mehrere Merges bestätigen.
Die erste Meldung folgt beim nächsten regulären Timerlauf. GitHub zeigt sie im
zugehörigen Pull Request unter **Deployments**. Der Status nennt dessen
`main`-Merge-Commit. Ein Sammelrelease kann mehrere Merges mit einem späteren
Stand bestätigen.
[GitHub-Anzeige](https://docs.github.com/en/repositories/viewing-activity-and-data-for-your-repository/viewing-deployment-activity-for-your-repository)

Für die Meldung liest der Updater optional `/etc/helmut/github-deployments.token`
(root, 0400 oder 0600). Dafür ist ein fein begrenzter GitHub-Token nur für
`ernisch/helmut-pilot` mit **Deployments: Read and write** nötig. Den Token
bei Ablauf ersetzen und weder im Repo noch in Protokollen ablegen. Ein Ausfall
der Statusmeldung ändert den Release nicht. Der nächste Timerlauf setzt die
Meldung fort. Zum Abschalten die Token-Datei aus dem aktiven Pfad nehmen und
bei dauerhafter Stilllegung den Token bei GitHub widerrufen.

## GitHub-Deploy-Signal

GitHub sendet ein signiertes `workflow_run`-Signal an
`https://app.mithelmut.de/__helmut/github-release-wake`. Nur eine erfolgreiche
Push-CI auf `main` von `ernisch/helmut-pilot` weckt über
`helmut-deploy-wake.path` die bestehende Einheit `helmut-worker-deploy.service`.
Der Updater prüft selbst den aktuellen Commit, beide Pflichtchecks und das
Updatefenster. Der 15-Minuten-Timer läuft unabhängig weiter. Ein Signal kann
die Vorbereitung vorziehen oder einen Wechsel im bereits offenen Fenster
anstoßen. [GitHub-Ereignis](https://docs.github.com/en/webhooks/webhook-events-and-payloads#workflow_run)

Der isolierte Empfänger lauscht auf `127.0.0.1:18083`. Beim einmaligen Einbau
die beiden Einheiten und den Empfänger aus dem geprüften `main` installieren.
Den Apache-Baustein ausschließlich im App-TLS-VHost vor der allgemeinen
Weiterleitung einbinden und `apache2ctl configtest` ausführen. GitHub und der
Host verwenden ein eigenes zufälliges Webhook-Secret. Auf Hetzner liegt es
root-geschützt unter `/etc/helmut/deploy-wake.secret` und wird nur als systemd
Credential in den Empfänger geladen. Der Pfad-Trigger verwendet lediglich eine
Datei mit GitHub-Laufnummer, Versuch und Commit.

Nach der Freischaltung GitHub-Ping (HTTP 204) und einen echten grünen Push
prüfen (Signal HTTP 202, Updater startet im Journal). Bei Störung den Webhook
deaktivieren und Empfänger samt Pfad-Trigger stoppen. Den Apache-Baustein
zurücknehmen, wenn der Eingang abgebaut wird. Der vorhandene Timer übernimmt.

## Abschalten

- Nur App/Website: `sudo rm /etc/helmut/release-deploy.enabled`. Worker-Updates laufen weiter.
- Alles: `sudo systemctl stop helmut-worker-deploy.timer` und Ende eines laufenden Dienstes abwarten.
- Manueller Rückweg App: Verweis auf den vorherigen Release setzen und beide Dienste neu starten.

## Zurückstellung aufheben

Nach einem fehlgeschlagenen Release vermerkt der Updater die Kennung in
`/var/lib/helmut-worker-deploy/app-failed.json` beziehungsweise
`website-failed.json` und versucht denselben Inhalt nicht erneut. Ein neuer
Versuch erfolgt automatisch mit der nächsten Änderung der Komponente. Für
einen Versuch mit unverändertem Inhalt, etwa nach einem geklärten
vorübergehenden Hostfehler:

1. Ursache im Journal von `helmut-worker-deploy.service` lesend klären.
2. `sudo systemctl is-active helmut-worker-deploy.service` muss `inactive` melden.
3. Nur die betroffene Datei entfernen, zum Beispiel
   `sudo rm /var/lib/helmut-worker-deploy/app-failed.json`.

`app-pending.json` und `website-pending.json` nie von Hand entfernen: Sie
sind das Journal eines unterbrochenen Wechsels, und der nächste Lauf nimmt
ihn kontrolliert zurück.

## Einrichtung (nur mit gesonderter Freigabe)

Alle Schritte außerhalb 06:30–07:35 Berlin, ohne Ausgabesperre und ohne
laufende Worker-Aktualisierung. Vorher geprüfte Merge-Kennung in das
root-eigene Staging `/opt/helmut/staging` übernehmen.

1. **Vorflug, lesend:** Node 22 oder 26 und das root-eigene `npm` aus der signierten
   Distribution der laufenden Node-Version bestätigen. Registry-Zugang für
   `npm ci`, freier Plattenplatz für drei Releases, aktueller App-Commit aus
   `app.env`, tatsächlicher Website-DocumentRoot, Apache `FollowSymLinks`
   oberhalb von `/opt/helmut`, HTTPS-Abruf von App und Website vom Host selbst.
2. **Layout:** Bei bereits eingerichtetem App-Verweis dessen tatsächlichen
   Release und `release.env` bestätigen. Die aktive Website vollständig mit
   dem Git-Baum ihres Ausgangsreleases vergleichen, nach
   `/opt/helmut/website-releases/<commit>` übernehmen und den Verweis
   `/opt/helmut/website` anlegen. Den bisherigen DocumentRoot als Rückweg
   erhalten. Bei einem älteren Layout mit echtem App-Verzeichnis dient
   `migrate-release-layout.sh` zur einmaligen Umstellung.
3. **Einheiten:** `install-app-briefing.sh <laufender-App-Commit>`, dann
   `helmut-app` und `helmut-briefing-listener` im Updatefenster neu starten
   und Erreichbarkeit lesend prüfen.
4. **Website:** Apache `HELMUT_WEBSITE_ROOT` in den betroffenen VHosts auf
   `/opt/helmut/website` setzen und Symlinks nur für den Releasepfad erlauben.
   Nach `apache2ctl configtest` und `graceful` öffentliche Seite und statische
   Assets gegen den bisherigen Stand prüfen.
5. **Prüfport:** `/etc/helmut/app-probe.env` root-eigen 0600 mit genau
   `PORT=<freier Loopback-Port>`.
6. **Updater:** `install-release-deploy.sh` installiert Updater, Prüfeinheit
   und Timer-Dienst. Danach weiterhin nur Worker-Updates.
7. **Freischaltung:** `sudo install -m 0600 /dev/null /etc/helmut/release-deploy.enabled`.
   Den nächsten Lauf im Journal und die nächste reguläre Lage-/Morgenquittung
   lesend kontrollieren.

## Root-Updater-Nachtrag für den Quellenleerlaufbeleg

Für den root-eigenen Istbeleg aus [#1859](https://github.com/ernisch/helmut-pilot/pull/1859)
braucht es eine gesondert freigegebene Host-Installation des zusammengehörigen
Paars `release-deploy.py` und `worker-deploy.py`. Der reguläre App-/Worker-Release
installiert dieses Paar nicht. Der ältere Einrichtungsinstaller ist für diesen
Nachtrag kein geprüfter Wechselweg. Der Einstieg importiert sein Nachbarmodul
vor dem Deploy-Lock. Der freizugebende Wechsel muss deshalb beide Startwege
(Timer und `helmut-deploy-wake.path`) und den inaktiven Dienst berücksichtigen
und jede gemischte Dateiversion ausschließen. Zum Wechsel gehören die Sicherung
des bisherigen vollständigen Paars samt Eigentümer und Modus, ein gemeinsamer
Rückweg, die Prüfung des Imports und eine lesende Kontrolle des nächsten
regulären Istbelegs. Bis zur passenden aktiven Bindung bleibt die Warnung wirksam.
Die bestehenden Freigabe-, CI- und Updatefenster bleiben maßgeblich.

## Lokale Nachweise

```sh
node scripts/lokal.js -- python3 -I -B infra/hetzner/release-deploy-test.py
node scripts/lokal.js -- python3 -I -B infra/hetzner/worker-deploy-test.py
node scripts/lokal.js -- node scripts/hetzner-briefing-units-test.js
node scripts/lokal.js -- node scripts/hetzner-app-direkt-test.js
```

14.12.2026 auf dem Mac: 16/16 Release-Tests, Worker-Tests, Einheitenvertrag
(8 Einheiten) und Direkt-App (52 HTTPS-Anfragen, 0 ausgehende Abrufe) bestanden.
Die Release-Tests simulieren systemd, Ports und Release-Verzeichnisse und
starten zusätzlich die echte Direkt-App aus einem Release-Baum. Gegenprobe mit
dem bisherigen `server.js`: der Echt-App-Test scheitert wie erwartet. Die
Shell-Skripte sind nur syntaktisch geprüft; sie setzen GNU-Werkzeuge und den
Hetzner-Host voraus. Kein Lauf gegen Production, kein Modell- oder Kostenaufruf.

## Offene Grenzen

- Ein App-Wechsel unterbricht neue Anfragen kurz (Port geschlossen bis zum
  Start; Apache antwortet dann 503). Kein Blue-Green-Betrieb.
- Die öffentliche Bestätigung setzt voraus, dass der Host seine eigenen
  HTTPS-Namen erreicht; sonst wird jeder Release zurückgenommen. Im Vorflug belegen.
- Erste Lage-/Morgenquittung nach einem App-Release prüft der Updater nicht
  selbst; eine unklare Ausgabe zeigt sich über die bestehende Sperre.
- Den aktiven Release und das Ergebnis jedes Wechsels anhand des Journals und
  der öffentlichen Pfade bestätigen. Der aktuelle Stand steht in [CURRENT_STATE.md](../CURRENT_STATE.md).
