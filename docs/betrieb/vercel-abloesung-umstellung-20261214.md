# Vercel-Ablösung: sicherer Umschaltplan und Rückweg

14.12.2026 · Lokal vorbereitet, **nicht umgesetzt**. Dieses Dokument beschreibt
nur die spätere, ausdrücklich freizugebende produktive Umschaltung durch Codex.
Es enthält keine Zustandsänderung an Production, DNS, Vercel oder Services.

Grundlage: [App-Direktplan](hetzner-app-direkt-20261212.md) ·
[Vercel-Inventar](vercel-inventar-20261214.md) ·
[Ressourcenplan](hetzner-ressourcenplan-20261214.md) ·
[Lokaler Abnahmebericht](vercel-abloesung-lokal-20261214.md) ·
[OP 02](../recht/op02-datenumfang-vercel-entscheidung-20261212.md)

## Zielbild

- `www.mithelmut.de` (und Apex → www): statische Website über Apache, getrennte
  VHost-Konfiguration [hetzner-website-apache.conf](hetzner-website-apache.conf).
- `app.mithelmut.de`: bestehende App (`server.js`) als Node-Prozess auf Hetzner,
  TLS-Proxy [hetzner-app-direkt-apache.conf](hetzner-app-direkt-apache.conf).
- Quellenworker: unverändert einziger Quellenverbraucher (Docker-Container).
- Automatische Lage-/Morgenbriefing-Erstellung: privater Loopback-Listener
  (`helmut-briefing-listener.service`) + Timer (`helmut-briefing-lage.timer`,
  `helmut-briefing-morgen.timer`) + Einmal-Trigger (`helmut-briefing-*.service`,
  `flock`, `Conflicts=`).
- Supabase, Azure OpenAI, Mail: unverändert.

## Voraussetzungen vor jeder Aktion

Rein lesend prüfen und schriftlich belegen:

1. Repository-Stand, freigegebener Commit, grüne Pflichtchecks am exakten Kopf.
2. Vorflug-Messliste aus [Ressourcenplan](hetzner-ressourcenplan-20261214.md);
   Reserve bestätigt, keine Swap-/CPU-/Platten-Warnung.
3. Node 22, Apache 2.4 mit Proxy-/SSL-/Header-/Rewrite-Modulen, `flock`,
   freie Ports, TLS-Zertifikate (oder Ausstellung freigegeben).
4. DNS-Ist-Zustand (Apex/www/App, Mail MX/SPF/DKIM/DMARC, Wildcards) und
   Vercel-Projekte/Domains/Env in der Oberfläche dokumentiert.
5. Ausdrückliche Betreiberfreigaben für die unten gelisteten offenen Punkte.
6. Keine parallele Arbeit an denselben Dateien/Diensten.

## Offene Freigaben und Nachweise (ausdrücklich NICHT erteilt)

Diese Punkte sind **offen** und müssen vor der produktiven Umschaltung
ausdrücklich freigegeben bzw. belegt sein:

- **Datenschutzrecht:** Freigabe der vorbereiteten Website-Datenschutzfassung
  (`website/datenschutz.html`, Hosting-Absatz Hetzner) und der App-Datenschutzseite
  (`server.js` `sendPrivacyPage`, Hetzner-Zweig). Beide Texte sind **nur
  vorbereitet, nicht rechtsfreigegeben**; Stand-Datum unverändert.
- **Hetzner-AVV/Art.-9/DSFA/TOM:** Vertrag zur Auftragsverarbeitung mit Hetzner
  Online GmbH, Einordnung besonderer Kategorien (Art. 9), DSFA-Bezug, TOM.
  Bezug: `datenfluss-dienstleister-avv.md`, `datenschutz-folgenabschaetzung-vorpruefung.md`,
  `toms-loeschkonzept-vvt-entwurf.md`, [OP 02](../recht/op02-datenumfang-vercel-entscheidung-20261212.md).
- **OP-01-Restore**, **OP-02** und **OP-03/WT2** (Hosted-Transport bleibt aus,
  keine Aktivierung in diesem Umzug).
- **TLS/Empfänger:** Zertifikatsausstellung und -erneuerung, Empfänger für
  Ablauf-/Betriebsmeldungen.
- **DNS und Firewall:** Änderungsfreigabe für Apex/www/App, Erhalt aller
  Mail-Einträge, Firewall nur 22/80/443.
- **Serverlog-Aufbewahrung:** Error-Logs und providerseitige Logs (keine
  Zugangsdaten/Cookies/Token; Aufbewahrungsdauer festlegen).
- **Hostkapazität:** belegte Messwerte unter Last, Reserve bestätigt.
- **Vercel-Kündigung/Abrechnung:** Kündigung erst nach bestätigter Umschaltung
  und Abrechnung; vorher nur stilllegen.
- **Betriebsnachweise:** ein echter Briefinglauf am Zielcommit, ein
  Workerlauf, ein Login/Logout, eine Rechtanfrage am Zielhost (nach Freigabe).

## Einrichtung der App- und Briefing-Units (später, nur nach Freigabe)

Dateien im Repo:

- `infra/hetzner/helmut-app.service`
- `infra/hetzner/helmut-briefing-listener.service`
- `infra/hetzner/helmut-briefing-lage.service` / `.timer`
- `infra/hetzner/helmut-briefing-morgen.service` / `.timer`
- `infra/hetzner/install-app-briefing.sh` (installiert 6 Units, startet nichts)

Pfade und Werte:

| Element | Vorgabe |
| --- | --- |
| App-Checkout | `/home/deploy/helmut-app` (mit `server.js`, `scripts/hetzner-app-direkt.js`, `node_modules`, `assets`, `verwaltung`; **keine** `.env*`) |
| `app.env` | 0400/0600, `deploy`. `NODE_ENV=production`, `HELMUT_AUTH_MODE=accounts`, `HELMUT_CRAWL_EXECUTOR=hetzner`, `HELMUT_EXEC_LOCATION=hetzner-de`, `HELMUT_PUBLIC_URL=https://app.mithelmut.de`, `HELMUT_CANONICAL_HOST=app.mithelmut.de`, `HELMUT_ASSET_VERSION`, `PORT` privat. **Verboten:** `CRON_SECRET`, `OPENAI_API_KEY`, `VERCEL*`, `HELMUT_OP03_LOCAL`. |
| `briefing.env` | 0400/0600. wie `app.env` plus `CRON_SECRET`; anderer `PORT`. **Verboten:** `OPENAI_API_KEY`, `VERCEL*`, `HELMUT_OP03_LOCAL`. |
| `briefing-trigger.env` | 0400/0600. nur `PORT` (= Briefing-Port) + `CRON_SECRET` (= Briefing-`.env`). |
| Zusätzliche Pflicht | `HELMUT_COMMIT_SHA`, `HELMUT_PRODUCTION_COMMIT` setzen (Ersatz für `VERCEL_GIT_COMMIT_SHA`). Storage/Auth/Azure/SMTP aus bestehendem Inventar übernehmen. |

Installation: `sudo infra/hetzner/install-app-briefing.sh` prüft root, Node 22,
`flock`, Checkout, Env-Dateirechte, Pflicht-/Verbotswerte und Ports, kopiert die
Units nach `/etc/systemd/system` und ruft `systemctl daemon-reload`. Es startet
und aktiviert **nichts**. Aktivierung der Dienste/Timer und Apache-Includes
erfolgen erst im freigegebenen Umschaltfenster.

Website: `website/` in ein Root-Verzeichnis (vom Betreiber/Codex festzulegen,
z. B. `/var/www/helmut-website`, nur lesbar für Apache) kopieren, die Variablen
in [hetzner-website-apache.conf](hetzner-website-apache.conf) setzen
(`HELMUT_WEBSITE_LISTEN/HTTP_LISTEN/HOST/APEX/CERT/KEY/ROOT/ERROR_LOG/ACCESS_LOG`),
inklusive der Listen-Einträge außerhalb des Bausteins.

## Umschaltreihenfolge

Die Reihenfolge gilt nach Behebung der Befunde in der [unabhängigen
Abnahme](vercel-abloesung-lokal-20261214.md#unabhängige-übernahme). Jeden
Schritt zurücklesen und bei FAIL/UNKNOWN vor der nächsten Aktion stoppen.

**A. Vorflug und Schattenbetrieb (keine öffentliche Änderung)**

1. Nach Vorflugfreigabe den Git-Stand, beide Pflichtchecks, Restore und AVV
   binden. Apache-Dateien, Units, Env, Zertifikate, DNS, Timer und Vercel-Sperren
   mit Vorwerten und Rückweg inventarisieren. Einen geprüften Release und die
   vorige freigegebene Fassung getrennt ablegen. Root führt nur aus einem
   root-eigenen, hashgeprüften Staging-Verzeichnis aus.
2. Nach Einrichtungsfreigabe App und Briefing-Listener getrennt auf Loopback
   starten. Timer deaktiviert lassen. Release-Version, Ports, Laufzeit-Env,
   Rollen, Rechte und geschützte Health-Pfade lokal prüfen.
3. Beide Apache-VHosts gleichzeitig mit `apache2ctl configtest` und
   `apache2ctl -S` prüfen. Für Apex, www und App die echte TLS-Kette über
   SNI und vorab aufgelöste Ziele testen. App-Routen, Cookie-Grenzen,
   Zugangssperren, HTTPS, Video-Range und ACME-Erneuerung prüfen. Website-Root
   auf die versionierten statischen Dateien begrenzen. Öffentliche Freigabe
   und Änderung der autoritativen DNS-Zone folgen im Umschaltfenster.
4. RAM-Reserve (`MemAvailable`), Swap, OOM, CPU und Plattenreserve mit dem
   bestehenden Worker und den neuen Diensten erfassen. Vor den Timern den
   gemeinsamen Regelbetrieb belegen. Die kombinierte Spitze beim ersten
   regulären Ausgabefenster beobachten. Bei fehlender Reserve abbrechen.

**B. Alten App-Zugang und alte Ausgabetrigger schließen**

5. Außerhalb der Berliner Ausgabefenster und eines Worker-Updates schalten.
   Vercel-Crons für Lage und Morgen deaktivieren und zurücklesen. Manuelle
   Ersatzpfade einschließlich GitHub-Watchdog und Quellen-Rückweg sperren.
   Letzte Laufquittungen, Paketstand und Ende aller alten Ausführungen belegen.
6. Alte App-Runtime projektweit sperren. Produktionsalias, Deployment-URLs,
   Vorschauen, Teamsitzungen, Bypässe und Freigabelinks prüfen. Sitzungen und
   Einmallinks gemäß eigener Freigabe auslaufen lassen oder widerrufen.

**C. App, private Ausgabe und Website in dieser Reihenfolge freigeben**

7. App-VHost freigeben und den exakten App-Record separat umstellen. TLS,
   `no-store`, Login und öffentlich gesperrte Cron-Routen prüfen. Mit dem
   freigegebenen Konto Zugriffstrennung, Lage, Radar, Briefing und Büro
   bestätigen. Vor Testmail, Reset oder Push Ziel und Umfang separat freigeben.
8. Erst nach Rücklesen der alten Sperren die zwei privaten Hetzner-Timer
   aktivieren. Nächste Termine in Berlin prüfen: Lage 06:45/06:55 und
   Morgenbriefing 07:10/07:20. Die nächsten regulären Läufe am gebundenen
   Commit über `briefing-lage`/`briefing-morning`, Paketstand und gemeinsame
   Ressourcenmessung abnehmen. Einen übersprungenen oder unklaren Lauf nicht
   als Ausgabe zählen. Den einzigen Quellenworker separat bestätigen.
9. Website-VHost und DNS für www und Apex separat umstellen. Mail- und
   Wildcard-Records erhalten. HTTPS, 301 Apex→www, Range, Impressum,
   Datenschutz und beide Anmeldelinks auf die bereits bestätigte App prüfen.
   Kontaktentwurf ohne realen Versand abnehmen.
10. Betriebsbeobachtung auf nachweislich erreichbare Ziele umstellen. Eine
    URL-Änderung allein reicht für den Watchdog und einen Cron-Healthpfad
    nicht aus: Der öffentliche Direktbetrieb sperrt `/api/cron/*`. Alte
    schreibende Workflows bis zur separat freigegebenen Ablösung gesperrt halten.

**D. Nachlauf**

11. Beide Vercel-Projekte erst nach Betriebsabnahme und geklärter Abrechnung
    endgültig stilllegen. Vercel-Pro kündigt der Betreiber separat.
    Unbenutzte Vercel-Zugänge und Secrets einzeln zuordnen und nach Freigabe
    widerrufen. `vercel.json` und `api/index.js` erst in einer getrennten
    Codeintegration bereinigen. Betriebsstand nach Abschluss aktualisieren.

## Rückweg

### Vor Freischaltung

- Sind die alten Wege noch im Vorzustand, die neuen Timer deaktivieren und
  App/Listener stoppen. Gebundene Apache-Vorwerte wiederherstellen und prüfen.

### Sobald alte Wege gesperrt oder neue Timer aktiviert sind

- Hetzner-Timer deaktivieren. Aktive Trigger und Handler kontrolliert
  auslaufen lassen und letzte Quittungen zurücklesen. Bei UNKNOWN beide
  Ausgabepfade gesperrt lassen. Eine Wiederfreigabe von Vercel-App, Crons oder
  manuellen Ersatzpfaden ist nur im Rahmen einer neuen ausdrücklichen
  Betreiberfreigabe zulässig, auch vor der DNS-Umstellung.

### Nach Website-/App-Freischaltung

- Vorzug: nur die betroffene App-/Website-Konfiguration auf derselben
  rechtlich freigegebenen Herkunft zurücknehmen (vorherige geprüfte Version).
- DNS-Rückkehr zu Vercel nur mit ausdrücklicher Betreiberfreigabe, weil damit
  private Requests wieder Vercel erreichen. Keine automatische Rückleitung
  privater Requests, Entwürfe, Einmallinks oder Token zu Vercel.
- Andernfalls Route sperren und einen datensparsamen Wartungszustand ausgeben.
- Quellenworker, Reservierungsbuch, Supabase und Mail bleiben getrennt und
  werden nicht mit umgestellt.
- Datenrückwege folgen [OP 01](backup-restore-runbook.md) und den aktuellen
  Widerrufsständen. Verbrauchte Laufrechte nicht wiederverwenden; unbekannten
  Schreibausgang erst lesend klären.

## Sicherheitsmechanismen, die erhalten bleiben

- Cron-Bearer (`CRON_SECRET`) nur in `briefing.env`/`briefing-trigger.env`,
  nie in URLs, Argumenten, Unit-Dateien oder der App.
- Berliner Zeitfensterprüfung, Budget-/Zentralen-Riegel, Rollen-/Mandatsgrenzen,
  Einmalverbrauch von Links, Sitzungsentwertung.
- Öffentlicher App-Prozess: kein `CRON_SECRET`, kein `OPENAI_API_KEY`, kein
  `VERCEL*`, kein `/api/cron/*`; privater Listener nur Loopback, nur GET der
  zwei freigegebenen Routen.
- Selbstweck auf Hetzner weiter fail closed; OP-03-Hosted-Transport bleibt aus.
- Worker bleibt einziger regulärer Quellenverbraucher.
- Kein neuer Anbieter, keine neue Infrastruktur, kein Tarif-Upgrade.
