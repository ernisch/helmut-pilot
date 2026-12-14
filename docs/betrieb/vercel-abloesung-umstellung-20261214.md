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

Prinzip: erst interne Vorbereitung und Probebetrieb, dann Briefing-Trigger
umstellen, dann Website und App getrennt freischalten. Jeder Schritt wird
zurückgelesen; bei FAIL/UNKNOWN stoppen.

**A. Vorflug und Schattenbetrieb (keine öffentliche Änderung)**

1. Freigegebenen App-Commit auf Hetzner ausrollen, `install-app-briefing.sh`
   ausführen (kopiert nur Units).
2. `helmut-app.service` und `helmut-briefing-listener.service` aktivieren.
   Sie binden nur Loopback; keine DNS-Änderung. Lokal per `curl` über Loopback
   Start, Health, Rechte- und Datenschutzseite prüfen.
3. Apache-Konfigurationen gegen bestehenden Webserver prüfen (`apache2ctl configtest`),
   TLS-Kette für www/apex/App lokal vom Host testen, noch ohne DNS-Umstellung.
4. Vorflug-Messwerte mit laufenden Loopback-Diensten erfassen und ablegen.

**B. Briefing-Erstellung umstellen (Vercel-Crons aus, dann Hetzner-Timer an)**

5. Vercel-Crons `/api/cron/lage-briefing` und `/api/cron/morning-briefing`
   außer Betrieb nehmen und zurücklesen (Vercel-Oberfläche/Vercel-API).
6. Bestätigten Laufzustand notieren (letzte Quittungen, letzter Paketstand,
   laufende Vercel-Ausführungen = keine).
7. `helmut-briefing-lage.timer` und `helmut-briefing-morgen.timer` aktivieren.
   Prüfen: nächster Termin in Berliner Zeit, kein `Persistent`, nur private
   Loopback-Adresse.
8. Nächsten regulären Lauf am exakten Commit kontrollieren: Quittungen
   `briefing-lage`/`briefing-morning`, Paketstand, kein Doppellauf
   (`flock`/`Conflicts`), Zeitfenster eingehalten.
9. Kein Vercel-Rückweg für diese mandatsbezogene Ausgabe ohne eigene Freigabe.

**C. Website umstellen**

10. Website-VHost aktivieren (Apache reload), Variable `HELMUT_WEBSITE_ROOT`
    gesetzt, Zugriff über Host/`curl` mit korrektem `Host`-Header prüfen.
11. DNS für `www.mithelmut.de` und `mithelmut.de` auf Hetzner umstellen
    (Apex/www getrennt; Mail-Einträge unangetastet). TTL vorher ggf. senken
    ist eine Betreiberentscheidung.
12. Rein lesend prüfen: HTTPS, 301 Apex→www, 405 für Nicht-GET/HEAD, 403 für
    versteckte Dateien, Cache-Header, Datenschutz-/Impressum-Inhalte,
    TLS-Kette. Alte Vercel-Website-Domain stilllegen, Projekt erst nach Abnahme
    und Abrechnung kündigen.

**D. App umstellen**

13. App-VHost aktivieren (Apache reload) und über Host/`curl` mit `Host`-Header
    prüfen: TLS, Header, `/api/health`, Login weiterleitung, kein `/api/cron/*`
    öffentlich (404).
14. DNS für `app.mithelmut.de` auf Hetzner umstellen.
15. Anmeldelinks/Resetlinks/Einladungslinks auf `app.mithelmut.de` prüfen
    (Vorbereitung: `HELMUT_PUBLIC_URL`, `HELMUT_CANONICAL_HOST`,
    `IMPRESSUM_URL` → `https://www.mithelmut.de/impressum.html`,
    `BOT_USER_AGENT` mit www-Impressum).
16. Alte Vercel-Aliasse, unveränderliche Deployments und Vorschauen
    (`*-git-*vercel.app`) so stilllegen, dass sie keine Kundensitzungen,
    Einmallinks oder Token mehr annehmen. Alt-Sessions/Alt-Einmallinks
    kontrolliert auslaufen lassen/widerrufen. Kein automatischer Transfer von
    Browser-Cache/Push zur neuen Herkunft.
17. GitHub-Workflows/Variablen nachziehen: `vars.HELMUT_PROD_URL` auf die neue
    App-Herkunft; `health-watch.yml` feste URL anpassen (eigener kleiner Commit).
18. Betriebsnachweise am Zielhost erheben (Login/Logout, vier Kernbereiche,
    Rechtanfrage, Büro-Schutz, Quellenblockade App, Briefinglauf, Workerlauf).

**E. Nachlauf**

19. Vercel-Projekte `helmut-pilot` und `helmut-website` erst nach bestätigter
    Abnahme und geklärter Abrechnung kündigen (eigene Freigabe). `VERCEL_TOKEN`
    und nicht mehr benötigte Vercel-Secrets danach widerrufen.
20. `vercel.json`-Crons und `api/index.js` erst entfernen, wenn keine
    Vercel-Abhängigkeit mehr belegt ist (nicht Teil dieses Umzugs).
21. `CURRENT_STATE.md` und die betroffenen Dokumente nach Abschluss aktualisieren.

## Rückweg

### Vor Freischaltung (Schritte A–B getestet, öffentlich nichts geändert)

- Vorbereitete App-/Briefing-Dienste stoppen (`systemctl stop`), Timer
  deaktivieren. Vercel bleibt unverändert erreichbar. Keine Datenbewegung.

### Nach Briefing-Umschaltung, vor DNS-Umstellung

- Hetzner-Timer deaktivieren, Vercel-Crons wieder aktivieren und zurücklesen.
  Keine zwei Ausgabe-Executor: erst Hetzner-Timer aus, dann Vercel-Crons an.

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
