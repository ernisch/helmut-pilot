# Vercel-Abhängigkeiten: Inventar für die Ablösung

**Einordnung seit 14.12.2026:** Diese datierte Unterlage ist ein historischer Plan beziehungsweise Nachweis. Sie ist kein aktueller Auftrag zur Umschaltung. Maßgeblich sind [CURRENT_STATE](../CURRENT_STATE.md), [ARCHITECTURE](../ARCHITECTURE.md) und der aktuelle [Hetzner-Rückweg](deploy-rollback.md). Der frühere Anbieter ist außer Betrieb; kein regulärer Rückweg dorthin.

14.12.2026 · Lokal erstellt, rein lesend aus dem Repository. Keine Vercel-API,
keine Production-Abfrage, keine DNS-Abfrage. Wo ein Wert nur beim Betreiber
oder in der Vercel-Oberfläche sichtbar ist, steht das ausdrücklich dabei.

Grundlage: [App-Direktplan](hetzner-app-direkt-20261212.md) ·
[Quellenworker](hetzner-quellenworker.md) · [#1635](https://github.com/ernisch/helmut-pilot/issues/1635)

## 1. Vercel-Projekte

| Projekt | Domain(s) | Quelle im Repo | Rolle nach Umstellung |
| --- | --- | --- | --- |
| `helmut-pilot` | `helmut-pilot.vercel.app` (Produktiv-Alias), Vorschauhosts `*-git-*vercel.app` | dieses Repo (`api/index.js` → `server.js`, `vercel.json`) | Altpfad. Bleibt bis zur bestätigten Umschaltung erreichbar, danach stilllegen, erst nach Abnahme kündigen. |
| `helmut-website` | `www.mithelmut.de`, `mithelmut.de` (308 → www) | `website/` in diesem Repo (Original-Quelle: Repo `ernisch/helmut-website`, ohne lokale Git-Historie) | Statische Website auf Hetzner-Apache. |

Region laut `vercel.json`: `fra1`. Ob im Vercel-Projekt weitere Domains,
Preview-Branches oder Umgebungsvariablen hängen, ist lokal nicht sichtbar
und vor der Umschaltung in der Vercel-Oberfläche zu prüfen.

## 2. `vercel.json`

- `regions: ["fra1"]`
- `functions["api/index.js"]`: `maxDuration: 300`, `includeFiles`
  (`.github/workflows/briefing-watchdog.yml`, `.github/workflows/health-watch.yml`,
  `verwaltung/**`, `scripts/original-verwaltung-paket.js`,
  `node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs`).
- `crons` (bleiben bis zur bestätigten Umschaltung unverändert, weil
  `scripts/hetzner-app-direkt-test.js` genau diese zwei Routen erwartet):
  - `/api/cron/lage-briefing?betrieb=24h` → `45,55 4,5 * * *`
  - `/api/cron/morning-briefing?betrieb=24h` → `10,20 5,6 * * *`
- `routes`/`headers`: `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`,
  `Permissions-Policy` (Kamera, Mikrofon, Ort), HSTS `max-age=63072000`,
  `immutable`-Cache für `/assets/*`, `/styles.css`, `/client.js`,
  Weiterleitungen `/site.webmanifest`, `/sw.js`, `/favicon.ico` → `/assets/favicon.ico`,
  Fallback `/(.*)` → `/api/index.js`.
- `git.deploymentEnabled`: lange Branch-Liste `false`.
- `ignoreCommand: node scripts/vercel-ignore-build.js`.

Die Header- und Cachelogik der App muss nach der Umschaltung am Apache-/Node-Pfad
weiter gelten; der Direkt-App-Test prüft die vorhandenen Proxy-/Cacheheader
bereits auf dem Hetzner-Pfad.

## 3. Code-Abhängigkeiten von Vercel

### 3.1 Ausführungs- und Umgebungsvariablen

| Variable | Gelesen in | Verhalten auf Hetzner |
| --- | --- | --- |
| `VERCEL` / `VERCEL_ENV` | `server.js` (`isHttpsDeployment`), `worker.js` (lehnt beide ab), `job-dispatch.js`, `mail-transport.js` (Mailpit sperrt bei Vercel), `kommunikationsriegel.js`, `op03-runtime.js`, `op03-supabase-auth.js` | nicht gesetzt. `NODE_ENV=production` deckt Secure-Cookies ab. Selbstweck-Anker fehlt → Selbstweck fail closed (`weckziel-kein-vertrauensanker`). |
| `VERCEL_REGION` | `quellen-warteschlangenlauf.js`, `scheduler.js`, `scalable-pipeline.js` (Ausführungsort-Etikett) | nicht gesetzt; `HELMUT_EXEC_LOCATION=hetzner-de` überschreibt. |
| `VERCEL_GIT_COMMIT_SHA` | `server.js` (`ASSET_VERSION`), `ai.js` (`productionCommit`), `storage.js` (Commit-Kennung) | nicht gesetzt. Ersatz: `HELMUT_ASSET_VERSION`, `HELMUT_PRODUCTION_COMMIT`, `HELMUT_COMMIT_SHA` setzen. |
| `VERCEL_GIT_COMMIT_REF`, `VERCEL_URL`, `VERCEL_PROJECT_PRODUCTION_URL`, `VERCEL_BRANCH_URL`, `VERCEL_DEPLOYMENT_ID` | `server.js` (Metadaten), `provider-runtime-attestation.js`, Weckziel-Riegel | nicht gesetzt → `null`, keine Authententscheidung. |
| `VERCEL_ENV==="production"` in `server.js` `/api/cron/quellen-operator` | `server.js` | Route bleibt auf dem App-Prozess gesperrt. Auf dem privaten Briefing-Listener nur die zwei freigegebenen Routen. |
| `VERCEL_ENV` in `lib/helmut/betriebskosten-budget.js` Z. 195 | Tagesgrenze: `VERCEL_ENV==="production" ? tagesgrenzeMicroUsd : basisMicroUsd` | `basisMicroUsd = dailyLimitUsd × 1e6`. Unterschied besteht nur am historischen Einmal-Freigabetag `2026-11-20` (vorbei). Keine stille Änderung; auf Hetzner gilt der normale Vertragstag. Vor Umschaltung im Hosted-Pfad bestätigen. |
| `VERCEL_ENV` in `lib/helmut/quellen-automatik.js` Z. 108 | verlangt `HELMUT_EXEC_LOCATION==="hetzner-de"` und `!VERCEL_REGION` | auf Hetzner korrekt. |
| `VERCEL_REGION` in `quellen-warteschlangenlauf.js`, `scheduler.js`, `scalable-pipeline.js` | Ausführungsort | `HELMUT_EXEC_LOCATION=hetzner-de`. |

### 3.2 Sprach-/Paketabhängigkeit

- `@vercel/functions` 3.11.2 in `package.json`; verwendet in `lib/helmut/reset-timing.js`
  Z. 57 (`waitUntil` nur bei `VERCEL==="1"`). Kein aktiver Aufruf ohne Vercel.
  Paket bleibt bis zur endgültigen Kündigung unverändert.
- `@aws-sdk/client-lambda|sqs|ssm` 3.1110.0 sind AWS, nicht Vercel; bleiben.
- Kein `@vercel/queue` im Projekt (`vercel-queues`-Adapter fail closed ohne SDK).

### 3.3 Skripte und Dateien mit Vercel-Bezug

| Datei | Bezug | Einordnung |
| --- | --- | --- |
| `api/index.js` | `module.exports = require("../server")` | Vercel-Einstieg; bleibt unverändert liegen. Kein Hetzner-Pfad. |
| `scripts/vercel-ignore-build.js` | `VERCEL_GIT_PREVIOUS_SHA` | nur Vercel-Build-Entscheidung; historisch, nicht Löschauftrag. |
| `scripts/vercel-deploy.sh` | Vercel CLI | nur manueller Rückweg. |
| `scripts/lokaler-netzschutz.js` | führt `VERCEL_TOKEN`, `BLOB_READ_WRITE_TOKEN`, `VAPID_PRIVATE_KEY` als sensible Namen | Schutzliste, kein Zugriff. |
| `client.js` Z. 323–336 | erkennt nur `-git-...vercel.app`-Vorschauhosts | auf `app.mithelmut.de` ohne Wirkung. |
| `lib/helmut/motor-health.js` Z. 43–89 | liest `vercel.json`-Cronzeiten | liest auch auf Hetzner `vercel.json`; Datei bleibt unverändert. |
| Tests/Fixtures mit festen `helmut-pilot.vercel.app`-URLs und `VERCEL_ENV=production` | synthetische/historische Prüfstände | nicht ändern, nur Inventar. |

### 3.4 Selbstweck und Queue

`lib/helmut/job-dispatch.js` Z. 393 und `lib/helmut/kommunikationsriegel.js`
Z. 230–274 binden den Selbstweck an von Vercel gesetzte Hostvariablen. Auf dem
Hetzner-Host ist der Selbstweck damit geschlossen (fail closed). Die vorhandene
Queue-/Transportwahl bleibt unverändert; eine Hetzner-Weckvariante ist **keine**
Aufgabe dieses Umzugs und wird nicht eingeführt.

## 4. GitHub-Workflows und CI

- `.github/workflows/briefing-watchdog.yml` Z. 59:
  `BASE_URL: ${{ vars.HELMUT_PROD_URL || 'https://helmut-pilot.vercel.app' }}`,
  `CRON_SECRET` aus `secrets.HELMUT_CRON_SECRET`. Termin ist bereits pausiert.
  Der manuelle Dispatch bleibt ein schreibender Ersatzpfad. Vor der Umschaltung
  sperren und zurücklesen. Eine URL-Änderung kann die Cron-Routen des privaten
  Listeners nicht über die öffentliche App erreichbar machen.
- `.github/workflows/health-watch.yml` Z. 48: `BASE_URL: https://helmut-pilot.vercel.app`
  fest im Workflow. Der planmäßige Workflow ist pausiert. Sein Betriebsmonitor
  verwendet `/api/cron/betriebsmonitor`, der im neuen öffentlichen VHost
  gesperrt ist. Eine freigegebene Beobachtung am Ziel getrennt nachweisen.
- Weitere Workflows setzen `VERCEL_ENV: production` für historische/einmalige
  Prüfläufe (u. a. `bereichspaket-*`, `lage-vorstart`, `staff-backfill-one`,
  `verstehen-*`). Sie sind keine laufende Produktabhängigkeit, werden aber
  inventarisiert und nicht in diesem Auftrag geändert.

## 5. Domains und DNS

Am 14.12.2026 öffentlich beim autoritativen Cloudpit-Nameserver abgefragt.
Der spätere Vorflug bindet zusätzlich die verwalteten Einzelrecords einschließlich
Mail und Wildcard sowie alle gebundenen Vercel-Aliasse im Betreiberkonto.

| Eintrag | Beobachteter Stand | Ziel nach Umschaltung | Erhalt |
| --- | --- | --- | --- |
| `mithelmut.de` (Apex) | `A 216.150.1.1`, TTL 600 s | Hetzner-IP, Apache-Apex→www 301 | Website-VHost |
| `www.mithelmut.de` | `CNAME ac620fde258b19e3.vercel-dns-016.com.`, TTL 600 s | Hetzner-IP, TLS-Zertifikat für www+apex | Website-VHost |
| `app.mithelmut.de` | `A 31.47.241.104`, TTL 600 s | bestätigte Hetzner-IP, TLS-Zertifikat | App-VHost |
| Mail (MX, SPF, DKIM, DMARC) | bestehender Postfach-/Versandanbieter | unverändert | Muss erhalten bleiben |
| Wildcard/weitere Subdomains | unbekannt, beim Betreiber prüfen | unverändert, sofern nicht Website/App | Nicht anfassen |
| `*.vercel.app`-Aliasse/Vorschauen | automatisch durch Vercel | außer Betrieb | Rückweg/Sicherheit |

Für Apex und App gab es in der Abfrage keine AAAA-Antwort. Die Auflösung
bestätigt weder die App-Erreichbarkeit noch die Zuordnung zum Zielserver.

## 6. Umgebungsvariablen und Secrets: Ersatz auf Hetzner

Quelle: `docs/betrieb/env-inventar.md` und [App-Direktplan](hetzner-app-direkt-20261212.md).

| Bereich | Vercel heute | Hetzner-Ziel | Hinweis |
| --- | --- | --- | --- |
| App-Laufzeit | Vercel-Production-Env | `/etc/helmut/app.env` (0600, root-eigen) | kein `CRON_SECRET`, kein `OPENAI_API_KEY`, kein `VERCEL*` |
| Briefing-Listener | Vercel-Cron-Aufruf | `/etc/helmut/briefing.env` (0600) | enthält `CRON_SECRET`; getrennter Port |
| Briefing-Trigger | Vercel-Cron | `/etc/helmut/briefing-trigger.env` (0600) | nur `PORT` + `CRON_SECRET` |
| Herkunft | `helmut-pilot.vercel.app` | `HELMUT_PUBLIC_URL=https://app.mithelmut.de`, `HELMUT_CANONICAL_HOST=app.mithelmut.de` | fest, ohne Pfad |
| Ausführung | Vercel-Region | `HELMUT_EXEC_LOCATION=hetzner-de`, `HELMUT_CRAWL_EXECUTOR=hetzner` | Bedingung für Hetzner-Datenschutztext |
| Revision | `VERCEL_GIT_COMMIT_SHA` | `HELMUT_ASSET_VERSION`, `HELMUT_COMMIT_SHA`, `HELMUT_PRODUCTION_COMMIT` | sonst veraltete Asset-/Telemetriekennung |
| Supabase, Azure OpenAI, SMTP/Resend, Storage | Vercel-Env | unverändert übernehmen | keine Wertänderung |
| `VERCEL_TOKEN`, `BLOB_READ_WRITE_TOKEN` | Vercel/CI | nicht auf Hetzner | erst nach Kündigung widerrufen |

## 7. Was unverändert bleibt

- Supabase (Datenbank/Auth/Storage), Azure OpenAI, Mailversand und Empfänger.
- Quellenworker als einziger regulärer Quellenverbraucher.
- `vercel.json` und die zwei Vercel-Crons bis zur bestätigten Umschaltung.
- Alle Sicherheitsriegel: Cron-Bearer, Zeitfenster, Budget, Rollen-/Mandatsgrenzen,
  Selbstweck-Sperre, OP-03-Standard aus.

## Nachtrag 27.12.2026: Routeninventar ohne vercel.json-Pflicht

`vercel.json` ist im aktuellen `main` nicht mehr vorhanden. Der lokale Routeninventar-Reader
(`scripts/synthetik-500-provider-routen.js`, `lib/helmut/synthetik-500-provider-routen.js`) verlangt
sie daher nicht mehr als Pflichtdatei; ein in historischen Ständen vorhandenes `vercel.json` wird
weiterhin optional gelesen und mit Bytes/SHA-256 in `sourceRefs` und `sourceGraphHash` gebunden.
Netzlos am echten Baum: vorher `ENOENT .../vercel.json` beim Lesen, jetzt erfolgreicher Lauf über
1.635 Dateien ohne `vercel.json`. `synthetik-500-provider-routen-test.js`: 10/10 grün (vorher 9/9),
einschließlich gültiger und kaputter historischer `vercel.json`-Fixtures sowie unveränderter
Deklarations-/Hash-Bindung. `dip-resolver-runtime-witness-test.js`: 4/4 unverändert;
`publication-eligibility-test.js`: 16/16 unverändert.

Bewusst beibehalten: `/api/release/dip-resolver` bleibt auf Hetzner unverändert fail-closed (keine
Hetzner-Erweiterung); die `server.js`-Vercel-Rückfälle für Datenschutztext, Pilot-/Cookie-Schutz und
historische `/api/cron/*`-Diagnosepfade, `api/index.js` sowie `scripts/synthetik-500-direct-vercel.js`
samt Test bleiben als historische Diagnosekompatibilität erhalten. Keine Produktionsmutation, kein
Diagnose-/500er-Lauf und keine Kostenänderung.
