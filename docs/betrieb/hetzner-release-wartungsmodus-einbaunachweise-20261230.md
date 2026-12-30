# Einbaunachweise für den Wartungsmodus (30.12.2026)

**Stand:** 30.12.2026, Stufe A abgeschlossen. Bezug: PR #1887, Code-/Produktstand
`455189e07c53eb6977a40c3555f27b48ddeea62b` auf `main` `3998a6a69ad67b2d8d525574cd2fd72d5c09f049`.
Keine Produktionsänderung, kein Merge, kein Deploy und kein Eingriff in laufende Dienste.
Rohbelege liegen auf der externen SSD; die Hashes stehen unten.

| Einbaunachweis | Ampel | Kern |
| --- | --- | --- |
| (a) Isoliertes x64-Zielsystem mit effektiven Units und Drop-ins | **grün** | Systemd, Docker, Cgroup, Mount/UID, Apache-TLS-Proxy und Wechsel/Rückweg bestanden; Einzelheiten und Grenzen unten. |
| (b) Lesender Serverabgleich Hetzner | **grün** | Aktive Releases, Worker, Dienste, Timer/Wake, Drop-ins, UID-/Verzeichnisstand und offene Arbeit rein lesend erfasst. |
| (c) Letzter Schreib-/Transportabschluss / Ruhebeleg | **gelb – Gate vor Stufe C** | Aktueller Lesesnapshot zeigt keine aktive Altarbeit; die geforderte Altrequest-Bindung fehlt baulich. Vor dem ersten Dienstwechsel in Stufe C muss der konkrete Ruhebeleg unter kontrollierter Zugangssperre erbracht werden, sonst gilt „hier anhalten“. |

## (a) Isoliertes x64-Linux-Zielsystem

### Herkunft und Isolation

- Eigener flüchtiger Lima-2.3.2-Prüfstand mit QEMU 11.2.0 (`x86_64`) auf dem Mac mini,
  offizielles Ubuntu-24.04-Cloudimage `ubuntu-24.04-server-cloudimg-amd64.img` mit
  SHA-256 `ce8aacfc51dca2628edf87901336f21d0443bb9961d8523e727f33d76c2c77e2`,
  offizieller Lima-Zusatz-Guest-Agent `lima-additional-guestagents-2.3.2-Darwin-arm64.tar.gz`
  mit SHA-256 `442be8974dfefc48907b484e7ff315837946ef5a9d9377f9f89ee723c46a1add`.
- Gast: `x86_64`, Kernel `6.8.0-155-generic`, systemd `255.4-1ubuntu8.19`,
  Docker `29.1.3`, Compose `2.40.3+ds1-0ubuntu1~24.04.1`, Node `v22.24.0`,
  Apache `2.4.58`. Node-Basisimage `linux amd64` mit OCI-Digest/Image-ID
  `sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e`.
- Keine Host-Mounts, kein SSH-Agent und keine Portweiterleitung. Egress-Sperre per
  nftables im Gast (`output` +25, `forward` +2 Drop-Pakete in der Gegenprobe);
  negative Egress-Probe aus Gast und Bridge-Container. Fixture-Worker lief mit
  `network_mode: none`. Keine Produktionsgeheimnisse, keine Modell-, SMTP-, GitHub-
  oder Supabase-Zugänge.
- Das Produktarchiv wurde aus dem exakten Commit `455189e07c53eb6977a40c3555f27b48ddeea62b`
  gebaut, Tar-SHA-256 `4bb65d7adfb416c98eb87f25430e94bb765432b6b6be8a87073fb25875c57ede`;
  jede Datei wurde im Gast gegen das Git-Blob-Manifest geprüft. Die drei synthetischen
  Git-/Image-Paare A, B, C sind getrennte Fixture-Releases; nur Kandidatenbereitstellung,
  Dienstpfade, Proxy-Ziel und Testfreigaben zeigen auf die Fixture.

### Effektive Ziel-Units und Drop-ins

Die Units aus dem PR-Branch wurden bytegleich nach `/etc/systemd/system` installiert;
die App-/Listener-Units wurden wie produktiv über `multi-user.target.wants` referenziert:
`helmut-app.service` (`2365954e...`), `helmut-app-probe.service` (`8b7d3b68...`),
`helmut-briefing-listener.service` (`d26f43e9...`), `helmut-briefing-lage.service`
(`6082adf0...`), `helmut-briefing-morgen.service` (`24a0d898...`),
`helmut-health-watch@.service` (`781deac9...`), `helmut-worker-deploy.service`
(`e43c1d71...`), `helmut-worker-deploy.timer` (`c0badd8c...`); die Timer der
Briefingläufe wurden als unveränderte Ziel-Units mit ihren Drop-ins installiert.
Die vier produktiven Drop-ins `helmut-briefing-{lage,morgen}.{service,timer}.d/10-cutover-sperre.conf`
wurden mit exakt dem Host-Hash `1f34b1f3d92cbf255fc4cdb437e92df967867673d8d522a26f7def855a94a06f`
übernommen: `ConditionPathExists=/etc/helmut/briefing-cutover.approved`.

- `systemd-analyze verify` über alle installierten Units: bestanden.
- Effektive `systemctl show`-Werte: `HELMUT_RELEASE_WARTUNG=/var/lib/helmut-release` in
  App, Probe, Listener, Lage, Morgen und Health Watch; `ReadWritePaths=/var/lib/helmut-release/arbeit`
  in allen außer der Probe (dort wie im Unit-File nicht gesetzt); `Type=simple` für App,
  Probe und Listener; `Restart=on-failure` mit `RestartSec=3s` für App und Listener;
  `TimeoutStopSec=60s` für App und `15s` für den Listener; `Type=oneshot` mit
  `User=deploy` bzw. `helmut-briefing` für die Oneshot-Units.
- Drop-in-Verhalten: Bei vorhandener Freigabedatei starteten die Fixture-Trigger für
  Lage und Morgen (`event=briefing-trigger`, jeweils Slot passend). Ohne Freigabedatei
  blieb `helmut-briefing-morgen.service` `inactive/dead` mit `ConditionResult=no`, ohne
  Triggerereignis; der Lage-Timer wurde nicht aktiv. Nach Rückgabe der Datei wurde der
  Lage-Timer `active/waiting` mit nächstem Termin `06:45 CET`; er wurde danach gestoppt.
- `helmut-health-watch@betrieb.service`: mit offenem Tor lief die Fixture-Prüfung
  erfolgreich (`Result=success`, `ExecMainStatus=0`) und schrieb den Arbeitsmarker
  über den gebundenen `ReadWritePaths`-Pfad. Bei geschlossenem Tor meldete dieselbe
  Unit „Release-Wartung · Prüfung vertagt.“ und hinterließ keinen Marker.
- `helmut-app-probe.service`: über `Release.probe()` mit `--release-probe` gegen den
  Kandidaten B gestartet, lieferte Shell und versionsgleiche Assets und endete
  anschließend sauber (`Result=success`, `ExecMainStatus=0`, `inactive/dead`).
- `helmut-worker-deploy.service`/`.timer` sind als Ziel-Units mit korrekter ExecStart-
  Bindung vorhanden und wurden von `systemd-analyze verify` geprüft. Der reguläre
  CLI-/Timer-/Wake-Einstieg wurde im isolierten Lauf nicht gegen GitHub ausgelöst;
  die Wechselmechanik wurde über den unveränderten `MaintenanceRelease.run()`-Pfad
  mit denselben Units und Bindungen gefahren (siehe Grenzen).

### Docker, Mount, UID und Verzeichnisschutz

- Worker-Container mit UID `1000`; `/proc/<pid>/uid_map` zeigte
  `0 0 4294967295` (keine User-Namespace-Umabbildung), Docker-Sicherheitsoptionen
  ohne `userns`; Bind-Mount exakt `Source=/var/lib/helmut-release`,
  `Destination=/var/lib/helmut-release`, `RW=true`, `Propagation=rprivate`.
  Der Container schrieb einen Marker in `/var/lib/helmut-release/arbeit/1000`
  (UID 1000, Modus 0600); Host und Container lasen dieselbe Inode. Der Marker
  verschwand nach Abschluss der Arbeit.
- `/var/lib/helmut-release` und `arbeit` gehörten `root:root` (0755); die
  Arbeitsverzeichnisse für UID 0, `deploy` (999), `helmut-briefing` (997) und 1000
  gehörten jeweils ihrem Nutzer (0700). `deploy` konnte das Wurzelverzeichnis des
  Tors nicht schreiben, `helmut-briefing` nicht das `deploy`-Arbeitsverzeichnis;
  `deploy` konnte sein eigenes Arbeitsverzeichnis schreiben. `/etc/helmut` war
  `root:root` 0700, alle Env-Dateien `root:root` 0600, `protokoll` `root:root` 0644.
  Die abweichende Briefing-UID im Gast (997 statt 996 am Host) betrifft nur die
  synthetische Nutzeranlage; ausschlaggebend sind die Namensbindung der Units und
  die getrennten 0700-Verzeichnisse.

### Apache-Proxy und Wechselmechanik

- Zwei Apache-TLS-vHosts auf `127.0.0.1:18443` und `127.0.0.1:18444` mit
  `ProxyPass ... connectiontimeout=5 timeout=2 retry=0` (Produktion wurde rein lesend
  mit `timeout=65` erfasst; für die zeitlich begrenzte Timeout-Probe im Fixture auf
  2 s verkürzt) und Fixture-Zertifikat für `127.0.0.1`.
- Geschlossenes Tor: Shell und versionsgebundene Assets blieben auf beiden TLS-Wegen
  erreichbar; `POST /__fixture/admission` lieferte 503 über beide Proxys und direkt
  an App/Listener. Ein gehaltener Schreibversuch lief nach dem 502 des Proxys weiter,
  hielt den Arbeitsmarker, vertagte den Wechsel und schloss nach Freigabe genau
  einmal mit `effect-closed`. Die Briefingsperre `/var/lib/helmut-briefing/ausgabe-offen`
  hielt den Wechsel ebenfalls an, ohne das Tor zu schließen oder die Identität zu ändern.
- A→B: Journalphasen `drain → wechsel → bestaetigt → offen`, Grund `uebernommen`;
  Tor zu bis Öffnung 18,617 s, erster Stopp bis Toröffnung 17,278 s, beide Proxys
  18,619/18,616 s bis 204; abschließende Paarprüfung 12,785 s. App/Listener endeten
  mit `Result=success`, `ExecMainCode=1`, `ExecMainStatus=0`, `MainPID=0`, beide
  alten Cgroups `removed`; Worker endete mit Exit 0 und gebundenem `StartedAt`.
  Wiederholung startete B nicht erneut.
- C→B: C-App endete unter der **unveränderten** effektiven Unit mit
  `Restart=on-failure` wiederholt mit Exit 41 (`ExecMainStatus=41` bis
  `NRestarts=28`); der Wechsel blieb gebunden. Journalphasen
  `drain → wechsel → rueckweg → bestaetigt → offen`, Grund `rueckkehr-bestaetigt`;
  Tor zu bis Öffnung 119,362 s, erster Stopp bis Toröffnung 118,020 s, Proxys
  119,371/119,380 s bis 204; terminaler C-Exit bis Toröffnung 113,333 s; Rückweg bis
  Toröffnung 16,889 s; abschließende Paarprüfung 12,711 s. Wiederhergestellt wurde
  das gebundene B mit derselben Commit-/Image-Kombination und neuen Instanzen; die
  Wiederholung startete C nicht erneut. B war danach über beide TLS-Wege und den
  Listener gesund.
- Die Zeiten sind Messungen einer emulierten QEMU-x64-VM mit synthetischem Inhalt,
  keine Verfügbarkeitszusage für den Zielhost. Die regulären Budgets bleiben 20 s
  Drain, 100 s Wechsel und weitere 100 s Rückweg (120 s bzw. 220 s Zeitbudget).

### Grenzen des Nachweises (a)

Der Test nutzt minimale synthetische Node-Fixtures anstelle der vollständigen
HELMUT-App/des Workers; die `helmut-worker-deploy`-CLI, der GitHub-Freigabepfad,
Wake-Pfad und echte Produktionsdaten wurden im Gast nicht ausgeführt. Das Fixture
ergänzt im synthetischen `compose.yaml` `network_mode: none` und verkürzt den
Proxy-Timeout auf 2 s; die echten Host-Units werden erst in Stufe C installiert.
Der Lauf belegt die Linux-/Systemd-/Docker-/Proxy-/Unit-/Drop-in-Mechanik unter
x86_64, nicht die kalibrierte Unterbrechungsdauer oder UID-/Verzeichniswerte des
Produktionshosts.

## (b) Lesender Serverabgleich auf Hetzner

Snapshot `2026-12-30T01:24:23Z` (02:24 Uhr Berlin), ausschließlich lesende Befehle.
Rohbeleg `/Volumes/External/h40-einbau-20261230/hetzner-readonly.txt`, SHA-256
`7f2cc4f2687d1d9da2efa0f3eda94aaa2805d242ba3e32d4dd0712b03eb490fd`.

- **System:** `helmut-worker`, `x86_64`, Ubuntu 24.04.4 LTS, Kernel
  `6.8.0-151-generic`, systemd `255.4-1ubuntu8.18`, Docker `29.10.0`, Node
  `v22.24.0`, Apache `2.4.58`, Python `3.12.3`; Boot seit 08.12.2026, kein Neustart.
- **Aktive Releases:** `/opt/helmut/app → /opt/helmut/releases/3998a6a69ad67b2d8d525574cd2fd72d5c09f049`
  (`release.env` Commit/Production/Asset jeweils `3998a6a6…`);
  `/opt/helmut/website → /opt/helmut/website-releases/6ec76fef6fcb6e993e47f02467d90ca671e937b9`.
  Beide Verweise und Release-Verzeichnisse sind root-eigen; die Release-Bäume sind
  nicht gruppen-/welt-schreibbar.
- **Worker:** Container `461165d6f107ef036f5aab3c64dadedcf3ba2b71d099957f69a2d0e563223d2d`,
  Image `sha256:3baa689a3a435d3027e3857c01187689a759737b7e2f68c3817fbeea2a50e53c`,
  `HELMUT_COMMIT_SHA=3998a6a69ad67b2d8d525574cd2fd72d5c09f049`, gestartet
  `2026-12-30T00:48:48.437659135Z`, Status `running`, Neustarts 0, User `node`
  (UID 1000 per `id -u`), Mounts `[]` (Altstand ohne Wartungs-Bind-Mount).
- **Dienste:** `helmut-app.service` und `helmut-briefing-listener.service` aktiv
  laufend (gestartet 00:48:55 UTC); `helmut-briefing-lage/-morgen.service` inaktiv
  tot; `helmut-deploy-wake.service`/`.path` aktiv; `helmut-worker-deploy.service`
  inaktiv tot. Die drei Health-Watch-Units (`supabase`, `@betrieb`, `@morgen`) waren
  bereits vor diesem Auftrag mit ihren Alarmbefunden fehlgeschlagen; das ist ein
  bestehender Betriebsstand und keine Folge dieser Änderung.
- **Timer/Wake:** `helmut-worker-deploy.timer` aktiv, `OnCalendar=*:10,25,40,55`
  (nächster Lauf 01:25 UTC im Snapshot); `helmut-deploy-wake.path` beobachtet
  `/var/lib/helmut-deploy-wake/latest-run.json` und startet den Worker-Deploy-Dienst;
  Briefing-Timer `06:45`/`06:55` bzw. `07:10`/`07:20` Europe/Berlin.
- **Effektive Units/Drop-ins:** Die aktuell installierten Unit-Dateien entsprechen
  bytegleich `main` (`3998a6a6`), nicht dem PR-Zielstand: App `80bc7b17…`,
  Probe `1dbe8319…`, Listener `a9535025…`, Lage `7bfd1065…`, Morgen `401f1be8…`,
  Health Watch `e133e740…`; `helmut-worker-deploy.service/timer` sind unverändert
  (`e43c1d71…`/`c0badd8c…`). Die PR-Ziel-Hashes der sechs geänderten Units stehen
  in (a). Die vier vorhandenen Drop-ins `10-cutover-sperre.conf` haben Hash
  `1f34b1f3…` und binden `ConditionPathExists=/etc/helmut/briefing-cutover.approved`
  (Datei vorhanden, `root:root` 0600). Die installierten Alt-Bibliotheken
  `/usr/local/lib/helmut-worker-deploy/{release,worker}-deploy.py` haben die Hashes
  `8f4035ee…` bzw. `ca78b1e8…` und werden erst in Stufe C auf den PR-Stand gebracht.
- **UID-Mapping/Verzeichnisschutz:** `deploy` UID 999/GID 987, `helmut-briefing`
  UID 996/GID 986; `/etc/subuid` enthält nur `codex:100000:65536` (keine
  User-Namespace-Umabbildung für die Dienste); `/etc/docker/daemon.json` fehlt;
  Docker-Sicherheitsoptionen: AppArmor, seccomp, cgroupns, ohne `userns`;
  `UIDMapping` leer. `/opt` und `/opt/helmut` sind `root:root` 0755, `/etc/helmut`
  `root:root` 0700, alle App-/Briefing-/Worker-/Probe-Env-Dateien `root:root` 0600,
  `/var/lib/helmut-worker-deploy` `root:root` 0700, `/var/lib/helmut-briefing`
  `helmut-briefing` 0700, `/var/lib/docker` `root:root` 0710.
- **Offene Arbeit/Marker:** `/var/lib/helmut-release` fehlt, ebenso
  `/etc/helmut/release-wartung.enabled` und ein Wartungsjournal. Im
  Worker-Deploy-Zustand liegen nur Altbestände und `github-release-status.json`,
  kein `wartung*.json`. Die Queue war rein lesend um 01:18 UTC und 01:44 UTC ohne
  `laeuft`-Zeilen (35399 erledigt, 12238 fehlgeschlagen, 149 wartend; letzte
  Aktualisierung 01:30/01:32 UTC). Der letzte reguläre Worker-Lauf
  `cron-crawl-20261230013003-ia0h0` schloss `warteschlange-crawl` erfolgreich
  (01:30:03–01:30:14 UTC) und `quellen-abdeckung` als `partial`
  (01:30:14–01:30:25 UTC) ab. `process_runs` enthält zehn alte `running`-Zeilen
  aus dem Altstand 06./07.12. (`fra1`), keine aktuelle. Die Quellen-Telemetrie der
  letzten drei Stunden enthielt nur `source_fetch`; die jüngsten gespeicherten
  `lageChecks` stammen aus dem Testkohorten-Bestand (16.09.2026).

## (c) Letzter Schreib-/Transportabschluss bzw. Ruhebeleg

**Aktueller Lesesnapshot (01:24–01:44 UTC):** Die Alt-App und der Alt-Listener
wurden um 00:48:55 UTC neu gestartet; ihr Journal enthält seitdem nur fünf
Systemstartzeilen (Stopp/Start/„lauscht ausschließlich auf IPv4-Loopback“), keine
Fehler- oder Anfrageprotokolle. Es gab keine etablierten Verbindungen zu 4381/4382;
`/proc/<app-pid>/fd` zeigte nur Standard-/Journal-Sockets und den lauschenden Socket,
keine angenommenen oder ausgehenden Arbeits-Sockets. Apache-vHosts leiten die
App-Zugriffe nicht in eine Access-Logdatei (`/dev/null`), die Apache-Fehlermeldung
enthält nur Startwarnungen; halb geschlossene Apache-Sockets (`CLOSE-WAIT`/
`FIN-WAIT-2`) hatten keine Gegenseite in den App-FDs. Kein Marker, kein Journal,
kein offener `laeuft`-Job und keine offene Arbeits- oder Ausgabesperre waren
vorhanden. Der letzte belegte reguläre Worker-Abschluss ist der Lauf
`cron-crawl-20261230013003-ia0h0` mit gespeicherter Quellenquittung und
abgeschlossenem `quellen-abdeckung`-Lauf.

**Grenze:** Für die laufenden Altprozesse fehlt das Wartungsprotokoll vollständig
(Alt-Unit ohne `HELMUT_RELEASE_WARTUNG`, Alt-Worker ohne Bind-Mount, kein
`/var/lib/helmut-release`). Der alte App-Einstieg führt den manuellen
`/api/lage/check` ohne Request→`runId`→terminalen Schreib-/Transportabschluss-Bindung
weiter; ein Proxy-Timeout oder Socketende beendet ihn nicht. Wegen der
`/dev/null`-Access-Logs und der fehlenden Request-Protokollierung lässt sich aus dem
lesenden Zustand daher **nicht** rückwirkend belegen, dass im fraglichen Zeitraum
kein Altrequest zugelassen wurde und alle Schreib-/Transportwirkungen abgeschlossen
sind. Ein leerer `laeuft`-Stand, Exit 0 oder ein leeres CGroup genügen dafür nicht.
Der Alt-Worker und die bestehenden Timer sind außerdem weiterhin aktiv; ein
dauerhafter Ruhezustand besteht vor der kontrollierten Sperre nicht.

**Konsequenz für die einmalige Einführung:** Vor dem ersten Dienstwechsel in Stufe C
muss der konkrete Ruhebeleg unter kontrollierter Zugangssperre erbracht werden:
beide App-vHosts und die direkten lokalen Zugänge wie im Runbook schließen und die
Sperre belegen; zugelassene Altrequests bis zur letzten bestätigten Schreib-/
Transportwirkung nachweisen oder primär belegen, dass im Fenster kein solcher
Request zugelassen wurde; Altprozesse gebunden stoppen und normalen Exit sowie leere
CGroup rücklesen; den letzten regulären Worker-Abschluss und seine Quittung sichern;
offene Arbeitsmarker, Ausgabesperren, Queue-Leases und Journale ausschließen. Fehlt
dieser Beleg, gilt gemäß Einführungsschritt 4 „hier anhalten“. Der aktuelle
Lesesnapshot allein ist dafür nicht ausreichend.

## Rohbelege und Hashes

- x64-Matrixprotokoll: `/Volumes/External/h40-x64-einbau-20261230/vm-matrix.log`,
  SHA-256 `2daad64709e14337b9e31f8a5d7d0cfe3221266caa3ff1239dbe1aadf09364e7`.
- x64-Gastbelegarchiv: `/Volumes/External/h40-x64-einbau-20261230/guest-evidence.tar`,
  SHA-256 `3fbe42d4e6d0ffa51361c97f442a9140cc4ebfbae095d418a593d32dcb1396d5`.
- Hetzner-Lesesnapshot: `/Volumes/External/h40-einbau-20261230/hetzner-readonly.txt`,
  SHA-256 `7f2cc4f2687d1d9da2efa0f3eda94aaa2805d242ba3e32d4dd0712b03eb490fd`.
- Queue-/Abschluss-Snapshot: `/Volumes/External/h40-einbau-20261230/hetzner-queue-und-abschluss.txt`,
  SHA-256 `20884736f6c8fadd2082e81c8a8ce24bbb5571426896bcf7786565d4a33a60bf`.
