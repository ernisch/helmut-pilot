# Vercel-Reste in Code und Konfiguration: Inventur und Aufräumplan (15.12.2026)

Stand: 15.12.2026, Basis `origin/main` 6ec76fef. **Nur Planung.** Es wurde kein Code, keine
Konfiguration und keine Production-Einstellung geändert. Nicht Teil dieses Plans:
Stilllegung der Vercel-Projekte, des Tokens und des Pro-Vertrags (eigene Betreiberfreigabe
nach der Morgenabnahme vom 15.12.). Ergänzt [vercel-inventar-20261214.md](vercel-inventar-20261214.md);
Hetzner ist der Betrieb, kein Rückweg zu Vercel ([deploy-rollback.md](deploy-rollback.md)).

Methode: `git grep -I -i vercel` auf getrackten Dateien (ohne `docs/archive`, Worktrees),
dazu gezielte Leser-Suche nach `vercel.json`, `VERCEL*`, `@vercel/*`. GitHub-Workflow-Status
lesend über `gh workflow list`. Lokal gelaufen (über `scripts/lokal.js`): `zeitplan-konfig-test`
PASS, `cron-ueberschneidung-test` 17 PASS / 0 FAIL. Sonst wurden keine Tests ausgeführt.

## 1. Kurzfazit

- Rund **297 getrackte Dateien außerhalb von `docs/`** nennen Vercel; die meisten sind
  Kommentare oder Tests. Echte Funktionsstellen sind wenige.
- **Das gefährlichste Rest-Risiko ist nicht Code, sondern Konfiguration:**
  `server.js` nutzt als Standard-Host `helmut-pilot.vercel.app`, falls `HELMUT_CANONICAL_HOST`
  nicht gesetzt ist (Zeile 129). Ob die Hetzner-Umgebung den Wert setzt, ist aus dem Repo
  nicht belegbar. **Offen, nur lesend über die Betriebsumgebung prüfbar.**
- `vercel.json` ist **kein toter Ballast**: rund 44 Dateien in `scripts/`, `lib/` und `server.js`
  lesen oder erwähnen sie, und `hetzner-app-direkt-test.js` kopiert sie in den Prüfbaum und
  erwartet die zwei Cron-Routen darin. Der Zeitplan liegt seit 14.12. zusätzlich wortgleich in
  `lib/helmut/zeitplan.json`; `server.js` liest bereits diese Datei.
- **Kein aktiver Zeitplan gegen die alte Vercel-Adresse.** Siehe Abschnitt 3.
- Das Inventar vom 14.12. nennt noch `ignoreCommand`, `scripts/vercel-ignore-build.js` und
  `scripts/vercel-deploy.sh`; diese existieren im Repo nicht mehr bzw. nicht in `vercel.json`.
  Das Inventar ist insoweit veraltet; es ist ein datierter Beleg und wird nicht geändert.

Kategorien: **(a)** tot, sicher entfernbar · **(b)** Kompatibilitätspfad/Laufzeitabfrage,
steuert Verhalten · **(c)** wird von CI, Tests oder Release-Automatik gelesen · **(d)** Text/Kommentar.

## 2. Fundstellen

| Nr | Fundstelle | Kat. | Risiko | Empfohlene Maßnahme | Nötige Tests |
| --- | --- | --- | --- | --- | --- |
| 1 | `server.js:129` Standard-Host `helmut-pilot.vercel.app` (`HELMUT_CANONICAL_HOST`), `.env.example:283` | b | **mittel**: steuert Redirects, Host-Prüfung (3738), absolute Links (6888) | Erst lesend klären, ob die Hetzner-Umgebung den Wert setzt. Dann Standard auf `app.mithelmut.de` ändern oder bei fehlendem Wert fail closed. **Betreiberentscheidung** (richtiger Host). | Host-/Redirect-Tests, neuer Test „ohne Variable kein Vercel-Host“ |
| 2 | `vercel.json` (Header, Routen, Branch-Liste, `crons`, `functions`) | c | mittel: ~44 Leser (Nr. 3) | Zuletzt entfernen, erst nach Nr. 3. Header-/Cache-Regeln müssen vorher am Hetzner-Pfad belegt sein (Direkt-App-Test prüft sie bereits). | Gruppe aus Nr. 3 |
| 3 | Leser von `vercel.json`: u. a. `cron-*-test`, `minimal-cron-test`, `morgenkapazitaet-test`, `warteschlangen-abfluss-test`, `admin-betriebsmetadaten-test`, `admin-neue-routen-test`, `hetzner-app-direkt-test`, `pwa-icon-test`, `sales-blockers-test` (immutable-Header), `quellen-pruefstand.js`, `watchdog-pipeline-check.js`, `*-mutationsprobe.js`; Pfadlisten in `ci-pruefplan.js`, `bereichsauswahl.js`, `synthetik-500-provider-routen.js` | c | mittel (viele, aber mechanisch) | Auf `lib/helmut/zeitplan.json` bzw. eine neue Header-Quelle umstellen, **ohne Zeiten zu ändern**. Header/Cache-Regeln brauchen einen neuen Ort (z. B. `infra/hetzner`), sonst verlieren Tests ihren Beleg. Eine `ci-pruefplan`-Änderung erzwingt die konservative Vollprüfung. | Jeweils betroffene Suite; `zeitplan-konfig-test`; CI-Prüfplan-Tests |
| 4 | `lib/helmut/zeitplan.json` | c | niedrig | Bleibt (kanonisch). | `zeitplan-konfig-test` |
| 5 | `api/index.js` (`require("../server")`) | b/c | niedrig–mittel: `synthetik-500-provider-routen` listet es als Pflichtdatei | Nach Entfernung von `vercel.json` löschen, im selben PR den Verweis in `synthetik-500-provider-routen.js` und dessen Test anpassen. Ob Hetzner `api/index.js` lädt, ist aus `infra/` nicht ersichtlich (kein Treffer): **offen, vorher prüfen**. | `synthetik-500-provider-routen-test`, `hetzner-app-direkt-test` |
| 6 | `VERCEL_ENV === "production"` als Freigabe-Gate: `server.js:213` (`quellen-operator`), `synthetik-500-direct-entry.js:42`, `provider-runtime-attestation.js:204/211`, `op03-supabase-auth.js:50`, `betriebskosten-budget.js:195` | b | **hoch** (Sicherheits-/Kostenpfade; auf Hetzner ist `VERCEL_ENV` nicht gesetzt, `install-app-briefing.sh` lehnt `VERCEL*` sogar ab) | Nicht ohne Einzelanalyse ändern. Je Stelle entscheiden: auf Hetzner dauerhaft gesperrt belassen (dann Code entfernen, Verhalten bleibt „gesperrt“) oder durch `HELMUT_EXEC_LOCATION`-Prüfung ersetzen. **Betreiberentscheidung**, jeweils eigener PR. | Je Modul Suite plus Mutationsprobe; Sicherheits-/Mandanten-Kernsuite |
| 7 | `VERCEL`/`VERCEL_ENV` als „ist Deployment“-Erkennung: `server.js:4478, 6887`, `auth.js:41` (Secure-Cookie/HTTPS), `mail-transport.js` (Mailpit-Sperre), `op03-runtime.js:13` | b | mittel: sicherheitsrelevant, aber `NODE_ENV=production` deckt Hetzner ab | Auf `NODE_ENV=production` vereinfachen oder Vercel-Variablen als „nur sperren, nie freigeben“ behalten. Mailpit-Sperre eher belassen. | `auth`-, `mail-transport`-, Cookie-Tests |
| 8 | `VERCEL_GIT_COMMIT_SHA`/`_REF`, `VERCEL_URL`, `VERCEL_DEPLOYMENT_ID` als Metadaten: `server.js:110, 255–366, 7521–7523`, `ai.js`, `storage.js:3725/4169` | b | niedrig (liefern auf Hetzner `null`, Ersatz `HELMUT_*` existiert) | Fallback auf `HELMUT_*` belassen, Vercel-Namen entfernen. Prüfen, ob `HELMUT_ASSET_VERSION` auf Hetzner gesetzt ist (sonst konstante Asset-URL bei immutable-Cache). **Offen.** | `/api/health`-, Asset-Versions-Tests |
| 9 | `VERCEL_REGION` (`scheduler.js:62` u. a.) | b | niedrig | `HELMUT_EXEC_LOCATION` genügt; Vercel-Zweig entfernen. | Scheduler-Tests |
| 10 | Selbstweck: `kommunikationsriegel.js:230–274`, `job-dispatch.js` (`vercelQueuesTransport`, `require("@vercel/queue")`) | b | mittel: auf Hetzner bereits fail closed | `vercel-queues`-Adapter ist tot (kein `@vercel/queue` im Projekt), entfernbar mit Test. Weckziel-Riegel erst mit Betreiberentscheidung zum Selbstweck. | `jobdispatch-vertrag-test`, `kommunikationsriegel-test` |
| 11 | `reset-timing.js:56` `@vercel/functions` `waitUntil` (nur bei `VERCEL==="1"`); `package.json:146` | b | niedrig | Zweig und Abhängigkeit entfernen. `package-lock.json` (12 Treffer) nur per `npm` mitführen. | `reset-timing`-Tests, `npm ci`, Offline-Suite |
| 12 | `scripts/synthetik-500-direct-vercel.js` (+ `-test`), Aufruf `synthetik-500-direct.js:61`, Eintrag `run-offline-tests.js:271` | a/c | niedrig | Mit der Synthetik-500-Linie entfernen, Testlisten-Eintrag mitnehmen. Hängt an Entscheidung, ob die 500er-Linie noch gebraucht wird. | `synthetik-500-direct-test`, Testlisten-Prüfung |
| 13 | Workflows mit `VERCEL_ENV: production` (`bereichspaket-*`, `lage-vorstart`, `staff-backfill-one` ×6, `verstehen-*` ×9) | c | mittel: Freigabeschalter für Skripte aus Nr. 6 | Erst nach Nr. 6 anfassen; Läufe sind einmalig/manuell. Kandidaten zum Archivieren (Betreiber). | Workflow-Syntax, zugehörige Skripttests |
| 14 | `briefing-watchdog.yml:59` (`vars.HELMUT_PROD_URL \|\| 'https://helmut-pilot.vercel.app'`), `health-watch.yml:48` (fest) | c/b | mittel (Abschnitt 3) | Standardziel auf den Hetzner-Host. Die zugehörigen Cron-Routen liegen am privaten Listener und sind über die öffentliche App nicht erreichbar; **Betreiber entscheidet, ob diese Workflows weiterleben**. | Workflow-Syntax, Vertragstests |
| 15 | `.env.example` (Zeilen 11, 126–128, 146, 283) | d (283 = b) | niedrig | Texte auf Hetzner umschreiben; 283 zusammen mit Nr. 1. | `env-inventar-test` |
| 16 | `.gitignore:6` `.vercel` | d | keins | Darf bleiben; optional zuletzt entfernen. | keine |
| 17 | `helmut-flags.json` (`_hinweis`, `_freigabe`) | d | niedrig | Nur Hinweistext; Flag-Datei ist freigabepflichtig, daher nicht mitändern. | `flags`-Tests |
| 18 | `client.js:323–336` Vorschauhost `-git-…vercel.app` → Dark-Standard | b | niedrig (auf `app.mithelmut.de` ohne Wirkung) | Entfernen. | `helmut-tab-ui-test`, Browser-Smoke |
| 19 | `server.js` Hinweistexte „in Vercel prüfen“ (≈25 Zeilen, z. B. 1185, 5574, 5621, 9468, 9587, 9847, 10139–10148); Datenschutzseite 4917–4927 | d (4917 b) | niedrig; Admin-/Nutzertexte | Texte auf Hetzner umstellen. Datenschutztext ist rechtlich relevant: nur mit Betreiberfreigabe. | Admin-/Datenschutz-Tests, `hetzner-datenschutz-test` |
| 20 | Kommentare in `lib/helmut/*.js` (~58 Dateien), `scripts/*` (~150), `supabase/migrations/*` (10), `infra/aws/helmut-auftrags-queue.yaml`, `audit/*.md` | d | niedrig | Nicht ändern. Migrationen sind angewendete Historie; `infra/aws` nur mit Rollback-Betrachtung. | – |
| 21 | `scripts/lokaler-netzschutz.js:90` (`VERCEL_TOKEN` in Schutzliste), `infra/hetzner/install-app-briefing.sh:79,83` (lehnt `VERCEL*` ab) | c | niedrig | **Bleiben**: schützen vor Rückfall und Token-Abfluss. | `lokaler-netzschutz`-Test |
| 22 | Fixtures/Tests mit `helmut-pilot.vercel.app`, `VERCEL_ENV=production` | c/d | niedrig | Nur zusammen mit der jeweiligen Produktivstelle anpassen. | – |

## 3. Workflows mit Zeitplänen gegen die alte Vercel-Adresse

Stand `gh workflow list --all` (lesend, 15.12.2026):

| Workflow | Zeitplan im Repo | Status | Ziel |
| --- | --- | --- | --- |
| `briefing-watchdog.yml` | **keiner** (Block entfernt, nur `workflow_dispatch`; Kommentar: pausiert) | `disabled_manually` | `vars.HELMUT_PROD_URL`, sonst `helmut-pilot.vercel.app` |
| `health-watch.yml` | **keiner** (`schedule:` auskommentiert; Job zusätzlich an `HELMUT_HEALTH_WATCH_ACTIVE == '1'` gebunden) | `active`, nur manuell auslösbar | fest `helmut-pilot.vercel.app` |
| `500-testfenster.yml` | einziger Workflow mit `schedule:` im Repo | `disabled_manually` | Supabase, kein Vercel-Ziel |

Ergebnis: Kein aktiver Cron zeigt auf die Vercel-Adresse. Restrisiko ist ein **manueller**
Dispatch (`health-watch` ist `active`) oder ein späteres Wiedereinschalten. Die Repo-Variablen
`HELMUT_PROD_URL` und `HELMUT_HEALTH_WATCH_ACTIVE` wurden nicht gelesen (`gh variable list`
lieferte keine Ausgabe, Ursache offen). Nach Abschalten der Vercel-Domain liefe ein manueller
Dispatch ins Leere.

## 4. Ohne Funktionsänderung möglich

- Reine Texte: Nr. 15 (ohne Zeile 283), Nr. 19 (Hinweistexte, **ohne** Datenschutztext),
  Kommentare in ohnehin geänderten Dateien.
- Bewusst nichts tun: Nr. 4, 16, 20, 21.
- Tote Zweige ohne Verhaltenswirkung, aber mit Codeänderung und Test: Nr. 10 (nur Adapter), 11, 18.

## 5. Betreiberentscheidung nötig

1. **Kanonischer Host** (Nr. 1): welcher Standard, und ist `HELMUT_CANONICAL_HOST` auf Hetzner gesetzt (lesende Prüfung ohne Secret)?
2. **`VERCEL_ENV`-Gates** (Nr. 6/13): je Pfad dauerhaft gesperrt lassen oder Hetzner-Gate einführen (Quellen-Operator, Synthetik-500, Betriebskosten-Tagesgrenze, Provider-Attestierung).
3. **Watchdog/Health-Watch** (Nr. 14): weiterleben (neues Ziel) oder stilllegen.
4. **Synthetik-500-Linie** (Nr. 12): noch gebraucht?
5. **Einmal-Workflows** mit `VERCEL_ENV` (Nr. 13): behalten oder archivieren.
6. **Datenschutztext** (Nr. 19): Wortlaut nur mit Freigabe.
7. **Selbstweck auf Hetzner** (Nr. 10): bleibt fail closed oder eigener Weg.
8. **`api/index.js`** (Nr. 5): braucht Hetzner den Einstieg? Vorher belegen.

## 6. Reihenfolge in kleinen PRs

Jeder PR einzeln, mit `node scripts/lokal.js -- …`; keiner ändert Cron-Zeiten.

1. **PR A, Texte**: `.env.example` (ohne 283), Hinweistexte in `server.js` außer Datenschutz.
2. **PR B, tote Zweige**: `vercelQueuesTransport`, `waitUntil`-Zweig, `@vercel/functions` samt Lockfile (per `npm`), `client.js`-Vorschauhost.
3. **PR C, Host**: Nr. 1 nach Entscheidung, mit neuem Test.
4. **PR D, Workflows**: Standardziel oder Stilllegung (Entscheidung 3).
5. **PR E, Metadaten**: Nr. 8/9, Fallback auf `HELMUT_*`.
6. **PR F…, Gates** je Pfad (Nr. 6/7), eigener PR mit Sicherheitsprüfung und Mutationsprobe.
7. **PR G, Leser von `vercel.json`** auf `zeitplan.json`/neuen Header-Ort umstellen (Nr. 3), Prüfplan-Pfadlisten anpassen; konservative Vollprüfung ist hier erwartet.
8. **PR H, Entfernen**: `vercel.json`, `api/index.js` (falls belegt), `synthetik-500-direct-vercel*`, optional `.gitignore`-Eintrag.

## 7. Offen / nicht belegt

- Werte von `HELMUT_CANONICAL_HOST`, `HELMUT_ASSET_VERSION`, `HELMUT_PRODUCTION_COMMIT` in der Hetzner-Umgebung (nicht gelesen).
- GitHub-Repo-Variablen `HELMUT_PROD_URL`, `HELMUT_HEALTH_WATCH_ACTIVE` (Abfrage ohne Ausgabe).
- Ob Release-Automatik oder Apache-/Node-Pfad `api/index.js` oder `vercel.json` direkt lädt (im Repo nur `hetzner-app-direkt-test.js` belegt; kein Treffer in `infra/`).
- Genaue Zahl der echten Leser von `vercel.json` (44 Dateien mit Lese- oder Namensbezug; nicht jede liest wirklich).
- Nicht ausgeführt: übrige Tests der Leser-Gruppe, Offline-Suiten.
