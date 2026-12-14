# Gemeinsamer Ressourcenbedarf auf dem vorhandenen Hetzner-Host (4 GB RAM)

14.12.2026 · Lokal erstellt. **Keine Werte gemessen**, kein Production-Zugriff.
Alle Zahlen zu Prozessen und Speicher sind Schätzrahmen zur Vorbereitung und
werden vor der Umschaltung am Host rein lesend gemessen und im Umschaltprotokoll
festgehalten.

Grundlage: [App-Direktplan](hetzner-app-direkt-20261212.md) ·
[Vercel-Inventar](vercel-inventar-20261214.md) ·
[Quellenworker](hetzner-quellenworker.md)

## Komponenten, die sich 4 GB teilen

| Komponente | Prozess | Laufzeit | Schätzrahmen RAM (nicht gemessen) |
| --- | --- | --- | --- |
| System | Ubuntu, systemd, SSH | dauerhaft | 250–500 MB |
| Quellenworker | Docker-Container `node:22`, `worker.js` | dauerhaft | 200–600 MB, Spitzen beim Verarbeiten unbekannt |
| App-Prozess | `node scripts/hetzner-app-direkt.js` | dauerhaft, Loopback | 100–250 MB |
| Briefing-Listener | `node scripts/hetzner-app-direkt.js --briefing-betrieb` | dauerhaft, Loopback | 100–250 MB |
| Briefing-Lauf | `node scripts/hetzner-app-direkt.js --briefing-lauf lage\|morgen` | einmalig je Timer, max. 310 s | 100–400 MB, pdfjs-Peak unbekannt |
| Apache 2.4 + TLS | `apache2` | dauerhaft | 50–120 MB |
| **Summe** | | | **ca. 0,8–2,1 GB**, plus Sicherheitsreserve |

Rechnerisch passt die Summe in 4 GB. Belastbar ist das erst nach Messung am
Host, insbesondere während eines echten Briefingfensters und eines
Worker-Laufs. **Ohne belegte Reserve keine Aktivierung, kein Upgrade und kein
zusätzlicher Tarif.**

## Gleichzeitigkeit

- Briefing-Timer (Berlin): Lage 06:45 und 06:55, Morgen 07:10 und 07:20.
- Bestehender Worker-Deploy-Timer: stündlich `:10, :25, :40, :55`.
  Überschneidung mit Lage um `:55` und Morgen um `:10` (leichte Python-Einmalaufgabe).
- Doppelte Briefing-Läufe sind technisch ausgeschlossen:
  - `flock --nonblock` auf `/run/helmut-briefing/trigger.lock` (Exit 75 bei Kollision),
  - `Conflicts=helmut-briefing-lage.service` / `helmut-briefing-morgen.service`,
  - `Persistent=false`, kein automatischer Retry,
  - fachliche Zeitfensterprüfung im Handler (06:45–06:50/06:55–07:00 bzw.
    07:10–07:15/07:20–07:25) und Vercel-Crons während der Umstellung aus.
- App und Briefing-Listener teilen sich keinen Port und keinen Prozess.
- **Keine zwei Ausgabe-Executor gleichzeitig:** Hetzner-Timer erst aktivieren,
  nachdem die zwei Vercel-Crons außer Betrieb sind und zurückgelesen wurden.

## Ports und Bindung

- App: freier Port 1024–65535, nur `127.0.0.1`, Apache-Proxy davor.
- Briefing-Listener: anderer freier Port, nur `127.0.0.1`, kein Proxy/DNS/Firewall.
- Briefing-Trigger: nutzt denselben Briefing-Port wie der Listener (Wert in
  `briefing-trigger.env` = Wert in `briefing.env`; das Installationsskript prüft das).
- Öffentlich nur TCP 22 (SSH), 80/443 (Kern-Website/App nach Freigabe). Keine
  neuen öffentlichen Ports.

## Plattenbedarf (lokal belegt)

- Website `website/`: **8,6 MB** (4 HTML, `support.js`, Vendor ~3,2 MB Babel,
  Fonts, OG-Bilder, 2 Videos ~3,9 MB).
- App-Checkout derzeit nicht lokal im Worktree gemessen (eigener Checkout auf
  dem Host mit `node_modules` nötig; Größe am Host messen).
- Zusätzlich: Docker-Images, Worker-Daten, Logs (Aufbewahrung abstimmen),
  TLS-Zertifikate, `node_modules`.
- Vor Umschaltung `df -h` und erwartete Log-/Backup-Menge prüfen; kein
  automatisches Löschen.

## Vorflug-Messliste (rein lesend, nur nach Freigabe)

Am Host auszuführen und mit Datum/Zeit (Berlin) zu protokollieren:

1. `free -m`, `swapon --show`, `nproc`, `uptime`
2. `ps -eo pid,comm,rss,pcpu --sort=-rss` (Top-Werte), `docker stats --no-stream`
3. `df -h`, `du -sh` für App-Checkout, Website, Docker, Logs
4. `ss -ltnp` (belegte Loopback- und öffentliche Ports)
5. `systemctl list-timers`, `systemctl status` der Worker-/Deploy-Einheiten
6. `node --version` (erwartet v22), `apache2 -v`, `apache2ctl -M`
   (Proxy-, SSL-, Header-, Rewrite-Module), `ufw status`
7. Zertifikatskette/Verfall für www/apex, spätere App-Domain
8. Messung unter Last: während eines regulären Workerlaufs und (nach
   Freigabe) während eines Briefinglaufs RAM-Spitze, CPU, Startdauer,
   Dateideskriptoren, offene Verbindungen.

## Abbruchkriterien

- Freier RAM im Dauerbetrieb unter ca. 512 MB oder nennenswerte Auslagerung
  (Swap) → keine Aktivierung, vorhandene Pilotgröße schützen.
- App-Startzeit oder Briefinglauf sprengt die Zeitfenster (310 s) → stoppen
  und prüfen, keine Timer-Parallelisierung.
- Keine freie Platte für Logs/Checkout → stoppen, Betreiber entscheidet.
- Abweichungen bei Node-Version, Apache-Modulen, Ports oder Zertifikat →
  vor Umschaltung klären, nichts improvisieren.
