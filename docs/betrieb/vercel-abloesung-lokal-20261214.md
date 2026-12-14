# Vercel-Ablösung: lokaler Abnahmebericht

14.12.2026 · Status: **🟡 Teilweise vorbereitet, lokal geprüft, nicht committet,
nicht produktiv umgesetzt.** Alle Arbeiten erfolgten lokal im eigenen Worktree
`.worktrees/1635-vercel-abloesung-20261214` (Branch
`codex/1635-vercel-abloesung-20261214`, Basis `130fbab3`). Der parallel laufende
Abnahme-Worktree `.worktrees/abnahme-20261214` und der Hauptcheckout wurden
nicht verändert; keine gemeinsamen Dateien oder Testumgebungen. Keine
Production-, DNS-, Vercel-, Push- oder Merge-Aktion.

Auftrag: [#1635](https://github.com/ernisch/helmut-pilot/issues/1635) ·
Grundlage: [App-Direktplan](hetzner-app-direkt-20261212.md)

## Ergebnis je Aufgabe

| # | Aufgabe | Stand |
| --- | --- | --- |
| 1 | Bestehenden Umzugsplan verwenden | ✅ [App-Direktplan](hetzner-app-direkt-20261212.md) unverändert als Grundlage genutzt |
| 2 | Öffentliche Website integrieren | ✅ `website/` (8,6 MB) und getrennte Apache-Konfiguration |
| 3 | Getrennte Apache-Konfigurationen Website/App | ✅ [hetzner-website-apache.conf](hetzner-website-apache.conf) neu, App-Config unverändert genutzt |
| 4 | Anmeldelinks auf künftige App-Domain | ✅ `website/index.html` → `https://app.mithelmut.de`; App-Env-Vorgaben (`HELMUT_PUBLIC_URL`/`HELMUT_CANONICAL_HOST`) im Installationsskript erzwungen |
| 5 | Datenschutzerklärung für Hostingwechsel | 🟡 vorbereitet (`website/datenschutz.html`, App-Datenschutzseite `server.js`), **ohne Rechtsfreigabe** |
| 6 | Vercel-Abhängigkeiten inventarisieren | ✅ [vercel-inventar-20261214.md](vercel-inventar-20261214.md) |
| 7 | Automatische Briefing-Erstellung auf Hetzner, keine Doppelläufe | ✅ 6 Units, `flock` + `Conflicts=` + `Persistent=false`, Zeitfenster exakt geprüft |
| 8 | Gemeinsamer Ressourcenbedarf (4 GB) | ✅ [hetzner-ressourcenplan-20261214.md](hetzner-ressourcenplan-20261214.md) mit Vorflug-Messliste; **keine Messung** |
| 9 | Sicherheitsmechanismen erhalten | ✅ Cron-Bearer, Zeitfenster, Budget, Rollen/Mandate, Selbstweck fail closed, OP-03 aus |
| 10 | Umschaltplan und Rückweg | ✅ [vercel-abloesung-umstellung-20261214.md](vercel-abloesung-umstellung-20261214.md) |
| 11 | Lokale Tests, Website-Browsertest und Abnahmebericht | ✅ dieser Bericht (Desktop und Mobil) |

## Geänderte und neue Dateien

Neu:

- `website/` – öffentliche Website (4 HTML, `support.js` unverändert generiert,
  Favicon/OG-Bilder, Fonts mit OFL-Lizenzen, 2 Videos, `vendor/` React 18.3.1,
  ReactDOM 18.3.1, Babel Standalone 7.29.0 mit Lizenzen/SRI). Vor `support.js`
  werden die drei Vendor-Pfade lokal gesetzt (`window.__resources`).
- `docs/betrieb/hetzner-website-apache.conf` – getrennte TLS-VHosts für
  www/Apex: HTTP→HTTPS 301, Apex→www 301, 405 für Nicht-GET/HEAD/OPTIONS,
  TLS ≥ 1.2, versteckte Dateien 403 (ACME frei), MIME, Sicherheitsheader,
  Cache-Regeln, eigene Logs, kein Proxy/Cookie/App-Route.
- `infra/hetzner/helmut-app.service` – App-Prozess, `deploy`, Loopback,
  `/etc/helmut/app.env`, Härtung, kein Secret in der Unit.
- `infra/hetzner/helmut-briefing-listener.service` – privater Listener,
  eigenes Env (`briefing.env`), anderer Loopback-Port.
- `infra/hetzner/helmut-briefing-lage.service` / `.timer`,
  `infra/hetzner/helmut-briefing-morgen.service` / `.timer` – Einmal-Trigger
  mit `flock --nonblock` (Exit 75), `Conflicts=`, `TimeoutStartSec=310`,
  Berliner Zeiten 06:45/06:55 und 07:10/07:20, `AccuracySec=1s`, `Persistent=false`.
- `infra/hetzner/install-app-briefing.sh` – prüft root, Node 22, `flock`,
  Checkout ohne `.env*`, Env-Rechte 0400/0600, Pflicht-/Verbotswerte, Ports;
  kopiert 6 Units nach `/etc/systemd/system`, `daemon-reload`, **startet nichts**.
- `scripts/hetzner-website-test.js` – lokale Website-/VHost-Prüfung.
- `scripts/hetzner-datenschutz-test.js` – Hetzner-/Standard-Datenschutztext.
- `scripts/hetzner-briefing-units-test.js` – Units, Timer-Zeitfenster, Sperre,
  Installationsprüfung.
- Doku: `docs/betrieb/vercel-inventar-20261214.md`,
  `docs/betrieb/hetzner-ressourcenplan-20261214.md`,
  `docs/betrieb/vercel-abloesung-umstellung-20261214.md`,
  `docs/betrieb/vercel-abloesung-lokal-20261214.md`.

Geändert:

- `server.js` – App-Datenschutzseite: Hetzner-Zweig nur bei `!VERCEL` und
  `HELMUT_EXEC_LOCATION=hetzner-de`; Standard-/Vercel-Zweig unverändert.
  Stand-Datum nicht geändert.
- `lib/helmut/invite-mail.js` – `IMPRESSUM_URL` →
  `https://www.mithelmut.de/impressum.html`.
- `lib/helmut/parlamentsdaten-herkunft.js` – `BOT_USER_AGENT` mit
  www-Impressum-Ziel.
- `scripts/mail-vorlagen-test.js`, `scripts/mail-vorlagen-mutationsprobe.js` –
  Prüfwerte an das neue Impressum-Ziel angepasst (keine Logikänderung).
- `scripts/hetzner-app-direkt-test.js` – Apache-Config wird für den Test in
  ein Temporärverzeichnis kopiert (macOS-Dateischutz); Testlogik unverändert.

`vercel.json`, `api/index.js`, die zwei Vercel-Crons und alle übrigen
Vercel-Pfade wurden **nicht** geändert. `docs/CURRENT_STATE.md` wurde nicht
angefasst.

## Lokale Testbelege (ausgeführt am 14.12.2026 im eigenen Worktree)

Alle über `node scripts/lokal.js -- ...`:

| Befehl | Ergebnis |
| --- | --- |
| `node scripts/hetzner-website-test.js` | **PASS** – 6 PASS-Zeilen, „PASS 27 lokale Anfragen, 0 ausgehende Fetch-Versuche“ |
| `NODE_PATH=/tmp/helmut-playwright/node_modules node scripts/lokal.js -- node scripts/hetzner-website-test.js --browser` | **PASS** – Desktop (1440×900) und Mobil (390×844, Touch): „PASS Chromium Desktop/Mobil: Navigation, Video, Schriften, Kontaktformular und Anmeldelinks“, „PASS 27 lokale Anfragen, 0 ausgehende Fetch-Versuche“ |
| `node scripts/hetzner-app-direkt-test.js` | **PASS** – 6 PASS-Zeilen, „PASS 52 HTTPS-Anfragen, 0 ausgehende Fetch-Versuche“ |
| `node scripts/hetzner-datenschutz-test.js` | **PASS** – 4 PASS-Zeilen (Hetzner-Text, Vercel-Text, Vercel-Kennung schaltet nicht um, 0 Fetches) |
| `node scripts/hetzner-briefing-units-test.js` | **PASS** – „PASS 6 Hetzner-Einheiten, Berliner Ausgabefenster, Sperre und Installationsprüfung“ |
| `node scripts/env-inventar-test.js` | **PASS** – 38 PASS, 0 FAIL (keine neuen Env-Namen) |
| `node scripts/mail-vorlagen-test.js` | **PASS** – 156/156 Assertions |
| `node scripts/mail-vorlagen-mutationsprobe.js` | **PASS** – 26/26 Mutationen erkannt |

Bewusst **nicht** ausgeführt / ehrlich offen:

- Optionaler Browserlauf des App-Direkt-Tests: nicht angefordert; dessen
  HTTPS-/Header-/TLS-Prüfungen liefen statisch.
- Echter systemd-Lauf der Units: auf macOS nicht verfügbar; nur statische
  Unit-/Timer-/Skriptprüfung.
- Kein Lauf gegen den echten Hetzner-Host, kein Vercel-/DNS-Aufruf, keine
  echte Supabase-/Azure-/SMTP-Verbindung, kein produktiver Briefinglauf.
- Keine Volltest-Suite (bewusst, weil nur gezielte Prüfungen beauftragt).

## Lokaler Website-Browsertest (Desktop und Mobil)

Am 14.12.2026 nachgetragen: Der zuvor fehlende Browsertest wurde mit Playwright
1.56.1 über das System-Chrome (`channel: "chrome"`, headless) gegen den lokalen
TLS-Testserver nachgeholt. Playwright war **nicht** im Repository, sondern nur
offline aus dem lokalen npm-Cache nach `/tmp/helmut-playwright` installiert
(`npm install --offline --no-save playwright@1.56.1`); Aufruf mit
`NODE_PATH=/tmp/helmut-playwright/node_modules`.

Geprüft wurde für **Desktop** (1440×900) und **Mobil** (390×844, `isMobile`,
`hasTouch`, `deviceScaleFactor` 2):

- **Navigation:** Desktop-Menü (`#vorteile`, `#produkt`, `#sicherheit`, Ziele
  vorhanden), mobiles Menü öffnen, Link sichtbar, schließt nach Navigation;
  Vorführungs-CTA `kontakt.html#vorfuehrung`.
- **Anmeldelinks:** sichtbare Links auf `https://app.mithelmut.de` mit
  `target="_blank"` und `rel` inkl. `noopener`; mobiler Anmeldelink im Menü.
- **Schriften:** Spectral, Hanken Grotesk und IBM Plex Mono nach
  `document.fonts` geladen und nutzbar, keine fehlerhafte Schriftart.
- **Video:** passende Quelle je Gerätegröße (`helmut-mobile.mp4` /
  `helmut-desktop.mp4`), Poster, Medienabfrage `(max-width: 767px)`,
  `controls`/`playsInline`/`muted`/`loop`, Videometadaten lesbar (H.264 über
  System-Chrome, 1920×1080); Datei lokal mit 200/206 ausgeliefert. Bei
  gebündeltem Chromium ohne H.264 würde der Test ehrlich `SKIP` mit
  Quellen-/Auslieferungsprüfung melden; im Lauf wurde kein SKIP benötigt.
- **Kontaktformular:** Methode `post`, **kein** `action`/Backend, Felder
  `email,name,need,organisation,privacy,role`, Pflichtfelder
  `email,name,privacy,role`, Statusbereich leer/verborgen, Datenschutz-Link,
  direkter Mailto-Kontakt; leeres Formular öffnet keinen Entwurf; gültiges
  Formular erzeugt `mailto:hallo@mithelmut.de?subject=…` mit Name, Organisation,
  E-Mail, Rolle und Anliegen im Entwurf und zeigt den Statushinweis mit
  `hallo@mithelmut.de`. Das Mailto-Ziel wurde über das Request-Ereignis von
  Playwright abgefangen (kein Website-Code geändert).
- **Sicherheit/Lokalität:** 0 Laufzeitfehler, 0 externe Abrufe (alle fremden
  Origins abgebrochen), keine fehlerhaften lokalen Antworten (≥ 400), Service
  Worker blockiert.

## Warum die Website im App-Repository liegt

Die öffentliche Website wurde bewusst in **dasselbe** Repository
(`ernisch/helmut-pilot`, `website/`) übernommen und nicht als getrenntes
Website-Repository parallel betrieben:

- **Eine Quelle und ein Versionsstand:** Website, App-Impressum, Datenschutz-
  links und Anmeldelinks (`https://app.mithelmut.de`) werden gemeinsam geprüft
  und released; kein Drift zwischen zwei Repositories.
- **Konsistente Pfade:** Impressum-/Datenschutz-URLs werden von Mail- und
  Herkunftshinweisen (`lib/helmut/invite-mail.js`,
  `lib/helmut/parlamentsdaten-herkunft.js`) auf `www.mithelmut.de` verwiesen;
  Website und App liegen auf demselben Zielhost und werden gemeinsam
  ausgeliefert.
- **Ein Prüf- und CI-Stand:** `scripts/hetzner-website-test.js` prüft Website
  und Apache-VHost zusammen mit dem App-Umzug; kein zweites
  Abhängigkeits-/CI-/Deploymentverfahren.
- **Getrennte Laufzeit bleibt erhalten:** Website und App haben weiterhin
  getrennte Apache-VHosts/Prozesse; die Zusammenführung betrifft nur den
  Quelltextbestand, nicht die Sicherheits- oder Laufzeittrennung.

## Bestätigung der Zed-Schutzgrenzen

- Es wurde ausschließlich im eigenen Worktree
  `.worktrees/1635-vercel-abloesung-20261214` gearbeitet; Hauptcheckout und
  paralleler Abnahme-Worktree `.worktrees/abnahme-20261214` sowie deren Dateien
  und Testumgebung wurden nicht verändert oder mitbenutzt.
- Keine Produktions-, Hetzner-, Supabase-, Azure-, SMTP-, DNS-, Vercel-, Push-,
  Merge- oder Kündigungsaktion; keine Netzabrufe nach außen.
- Tests ausschließlich über `node scripts/lokal.js -- ...` (lokaler Speicher,
  Netzschutz aktiv); Playwright nur unter `/tmp/helmut-playwright`, nicht im
  Repository, kein Commit.
- Keine Secrets/`.env`-Dateien geöffnet oder ausgegeben; `website/support.js`,
  `vercel.json`, `api/index.js` und `docs/CURRENT_STATE.md` unverändert.

## Offene Punkte und Risiken

1. **Datenschutztexte ohne Rechtsfreigabe:** `website/datenschutz.html`
   (Hetzner-Hosting-Absatz) und die App-Datenschutzseite im Hetzner-Zweig sind
   vorbereitet. Freigabe, Stand-Datum, Hetzner-AVV, Art.-9-Einordnung und DSFA
   fehlen ausdrücklich.
2. **Hostkapazität nicht gemessen:** 4-GB-Einschätzung ist ein Schätzrahmen.
   Vor Aktivierung Messliste aus [Ressourcenplan](hetzner-ressourcenplan-20261214.md)
   ausführen; ohne Reserve keine Aktivierung, kein Upgrade.
3. **Vercel-Crons und `api/index.js` bleiben** bis zur bestätigten Umschaltung
   unverändert. Reihenfolge (Vercel aus + zurücklesen, dann Hetzner-Timer an)
   ist Pflicht, um doppelte Ausführung zu vermeiden.
4. **Ersatzwerte für Vercel-Metadaten:** `HELMUT_ASSET_VERSION`,
   `HELMUT_COMMIT_SHA`, `HELMUT_PRODUCTION_COMMIT` müssen gesetzt werden,
   sonst veraltete Asset-Version bzw. leere Telemetrie.
5. **`HELMUT_CANONICAL_HOST`/`HELMUT_PUBLIC_URL`** müssen exakt
   `app.mithelmut.de` / `https://app.mithelmut.de` sein, sonst fallen Links
   auf Vercel-Defaults.
6. **Selbstweck bleibt auf Hetzner fail closed** (`weckziel-kein-vertrauensanker`);
   keine Hetzner-Weckvariante eingeführt, keine neue Funktion.
7. **Budget-Tagesgrenze:** `lib/helmut/betriebskosten-budget.js` verwendet ohne
   `VERCEL_ENV=production` `basisMicroUsd` (= normaler Tagesvertrag). Abweichung
   nur am historischen Einmal-Freigabetag `2026-11-20` (vorbei). Nicht still
   geändert; vor Umschaltung bestätigen.
8. **GitHub-Workflows:** `briefing-watchdog.yml` nutzt `vars.HELMUT_PROD_URL`
   (Default vercel.app), `health-watch.yml` feste vercel.app-URL. Nach
   Umschaltung separat nachziehen (nicht Teil dieser lokalen Vorbereitung).
9. **Website ohne lokale Git-Historie** (Quelle extern kopiert). `website/support.js`
   ist generiert und nicht editiert; `business-profile-verification`-Meta
   unverändert.
10. **Seed-Quelle nicht geändert:** `lib/helmut/quellenarchitektur/seeds/parlamentsdaten-quellen.js`
    enthält noch `contactUrl` mit Alt-URL; Änderung würde CI-Plan-Hashes
    berühren. Als Risiko dokumentiert, nicht im Auftrag geändert.
11. **Offene Freigaben** (siehe [Umschaltplan](vercel-abloesung-umstellung-20261214.md)):
    OP-01-Restore, OP-02, OP-03/WT2, TLS/Zertifikate/Empfänger, DNS/Firewall,
    Serverlog-Aufbewahrung, Vercel-Kündigung/Abrechnung.
12. **Doku-Zustand:** Änderungen sind lokal und **nicht committet**. Eine
    spätere Integration (Commit/PR/Merge) ist ein eigener Schritt durch Codex.

## Nächster Schritt

Codex übernimmt den lokalen Stand nach Prüfung in einen eigenen Integrationslauf,
lässt die Pflichtchecks am Commit laufen und führt danach – erst nach den
offenen Freigaben – den Umschaltplan in der dokumentierten Reihenfolge aus.
