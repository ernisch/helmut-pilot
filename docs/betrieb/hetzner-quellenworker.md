# HELMUT Quellenworker auf Hetzner

**Betriebsstand 14.12.2026:** Der Quellenworker läuft weiterhin auf Hetzner; auch Website, App/API und private Ausgabetimer sind dorthin umgezogen ([#1685](https://github.com/ernisch/helmut-pilot/pull/1685)). Der ursprüngliche Nachweis vom 23.11. bleibt [historisch](hetzner-live-20261123.md). Setup und Diagnose nur bei tatsächlichem Bedarf. Aktueller Rückweg ausschließlich [Hetzner](deploy-rollback.md). Keine Neuinstallation oder Zusatzlauf aus dieser Anleitung ableiten.

Der Worker verarbeitet die vorhandene Supabase Warteschlange `helmut_jobs` direkt auf dem Server. Alle 15 Minuten prüft er, ob ein Quellenfenster ansteht. Die gemeinsame Reservierung in Supabase verhindert eine doppelte Verarbeitung desselben Zeitfensters. Abrufe, PDF Verarbeitung und die zugehörigen Modellaufrufe laufen im Worker. Die App sowie die getrennten privaten Lage- und Morgenbriefingdienste laufen seit 14.12. ebenfalls auf Hetzner.

Die Basis ist [PR #1324](https://github.com/ernisch/helmut-pilot/pull/1324). Die genehmigte DLQ Migration muss in der gewählten Datenbank vorhanden sein. Das Umziehen entfernt das Laufzeitlimit der Vercel Function für die Quellenarbeit. Bestehende Arbeitsfenster, Fristen für einzelne Aufträge, Quellenkontingente und Modellkostenregeln gelten weiter.

## 1. Hetzner Server und Firewall vorbereiten

In der Hetzner Cloud Console einen Server mit Ubuntu 24.04 LTS in Nürnberg oder Falkenstein wählen. Einen vorhandenen CX22 kannst du verwenden. Bei einer Neubestellung wählst du den verfügbaren x86 Tarif der entsprechenden Größe. Bei der Erstellung deinen öffentlichen SSH Schlüssel hinterlegen.

Unter **Firewalls** eine Regel für eingehende Verbindungen anlegen und dem Server zuordnen. Erlaube nur **TCP 22** von deiner öffentlichen IPv4 als `DEINE_IPV4/32`. Falls du dich per IPv6 verbindest, ergänze deine IPv6 als `DEINE_IPV6/128`. Ausgehende Regeln leer lassen, damit der Server DNS, Paketquellen, öffentliche Quellen, Supabase und Azure erreichen kann. Docker veröffentlicht keinen Port. Die Statusprüfung läuft über SSH.

[Hetzner Firewall Anleitung](https://docs.hetzner.com/de/cloud/firewalls/getting-started/creating-a-firewall/) · [Hetzner Standorte und Tarife](https://www.hetzner.com/cloud/)

Melde dich zuerst per SSH als `root` an. Richte einen eigenen Benutzer ein. Das Passwort wird für `sudo` auf dem Server gebraucht.

```bash
ssh root@SERVER_IP
adduser deploy
usermod -aG sudo deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
install -m 600 -o deploy -g deploy /root/.ssh/authorized_keys /home/deploy/.ssh/authorized_keys
```

**Test:** Öffne ein 2. Terminal und prüfe `ssh deploy@SERVER_IP` und anschließend `sudo -v`. Lass die erste Verbindung offen. Deaktiviere erst nach einem erfolgreichen Test die SSH Anmeldung mit Passwort und als Root:

```bash
sudo tee /etc/ssh/sshd_config.d/00-helmut.conf >/dev/null <<'CONFIG'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
CONFIG
sudo sshd -t && sudo systemctl reload ssh
```

Öffne danach erneut eine Verbindung als `deploy`. Wenn deine öffentliche IP wechselt, aktualisiere die erlaubte Adresse in der Cloud Console.

## 2. Docker und Node.js installieren

Führe diese Befehle auf dem Hetzner Server aus. Docker installiert die Laufzeit. Node.js 22 steckt bereits im Docker Image und wird beim Bau geladen.

```bash
sudo apt update
sudo apt install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<CONFIG
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
CONFIG

sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
```

**Test:** `sudo docker compose version` zeigt die Compose Version. `sudo docker run --rm node:22-bookworm-slim node --version` meldet Node.js 22.

[Docker Installation für Ubuntu](https://docs.docker.com/engine/install/ubuntu/) · [Docker Compose Dienstoptionen](https://docs.docker.com/reference/compose-file/services/)

## 3. Den Worker übertragen und im Standby starten

Der folgende Befehl holt den freigegebenen aktuellen main Stand. Bei einem privaten Repository verwende einen lesenden GitHub Deploy Key oder den unten gezeigten Transfer von deinem Rechner. Für den Betrieb verwenden Worker und App die jeweiligen freigegebenen Hetzner-Revisionen; diese getrennt belegen.

```bash
git clone --branch main https://github.com/ernisch/helmut-pilot.git ~/helmut-quellenworker
cd ~/helmut-quellenworker
```

Wenn dein Rechner bereits Zugriff auf GitHub hat, kannst du alternativ von dort übertragen. Im **lokalen HELMUT Repo** auf dem freigegebenen main Stand ausführen:

```bash
git archive --format=tar.gz --output=helmut-worker.tar.gz HEAD
scp helmut-worker.tar.gz deploy@SERVER_IP:~/
```

Auf dem **Server**:

```bash
mkdir -p ~/helmut-quellenworker
tar -xzf ~/helmut-worker.tar.gz -C ~/helmut-quellenworker
cd ~/helmut-quellenworker
gzip -dc ~/helmut-worker.tar.gz | git get-tar-commit-id > .worker-commit
```

Lege die Datei für die Einstellungen außerhalb des Repositorys an. Für einen reinen Standby Start darf sie leer sein. Der Startbefehl funktioniert für beide Übertragungswege.

```bash
sudo install -d -m 0700 /etc/helmut
sudo touch /etc/helmut/worker.env
sudo chmod 0600 /etc/helmut/worker.env
WORKER_SHA=$(git rev-parse HEAD 2>/dev/null || cat .worker-commit)
sudo env HELMUT_COMMIT_SHA="$WORKER_SHA" docker compose up -d --build
sudo docker compose ps
sudo docker compose logs --tail=30 worker
```

**Test:** Der Container steht auf `Up`. Im Log steht `standby`. Unter `PORTS` gibt es keine veröffentlichte Portweiterleitung. Der Standby Start führt keine Quellenabrufe aus.

## 4. Einstellungen und Startbereitschaft prüfen

Öffne die Datei mit `sudoedit /etc/helmut/worker.env`. Pro Zeile steht `NAME=WERT`. JSON und Kennwörter ohne zusätzliche Anführungszeichen um den gesamten Wert eintragen. Verwende für die Abnahme die Werte des vorgesehenen Supabase Projekts. Schlüssel gehören ausschließlich in diese Datei oder in den dafür vorgesehenen Passwortspeicher.

| Einstellungen | Wert |
|---|---|
| `HELMUT_STORAGE_BACKEND` | `supabase` |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | URL und vorhandener Dienstschlüssel des Zielprojekts |
| `HELMUT_WORKER_SUPABASE_HOST` | Derselbe Supabase Hostname ohne `https://` |
| `HELMUT_SUPABASE_STORE_ID`, `HELMUT_SUPABASE_AUTH_STORE_ID` | Identisch zur gewählten bestehenden Umgebung. Falls dort nicht gesetzt, gelten `main` und `main-auth`. |
| `HELMUT_V3_STORE`, `HELMUT_SCALABLE_PIPELINE`, `HELMUT_KLASSEN_GRENZEN`, `HELMUT_SOURCE_MODE` | Für die Probe `on`. Für Produktion mit den wirksamen freigegebenen Worker-Werten abgleichen. |
| `HELMUT_QUELLEN_ARBEITSFENSTER`, `HELMUT_QUELLEN_FENSTER_TAG`, `HELMUT_QUELLEN_SEKUNDEN_TAG`, `HELMUT_ORIGINALABRUFE_TAG`, `HELMUT_JOB_DISPATCH_MODE` | Arbeitsfenster `on`, die 3 Zahlen aus der bestehenden Zielumgebung übernehmen. Versandmodus `off` oder `shadow`. |
| `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_KEY`, `AZURE_OPENAI_DEPLOYMENT` | Azure Basisadresse, Schlüssel und exakter Deploymentname. Endpoint und Deployment müssen zum Geldvertrag passen. |
| `DIP_API_KEY` | Erforderlich für Bundestagsabrufe über DIP. Für einen Probelauf eines anderen Abrufwegs optional. |
| `HELMUT_ANBIETER_STEUERUNG` | Für reguläre DIP-Abrufe auf `on` setzen. Den wirksamen Wert in der geschützten Worker-Konfiguration lesend abgleichen. Ohne Anbietersteuerung wird der DIP-Auftrag um eine Stunde vertagt. |
| `HELMUT_BETRIEBSKOSTENVERTRAG_JSON`, optional `HELMUT_BETRIEBSZULASSUNG_JSON` | Für Produktion unverändert übernehmen. Die Testumgebung verwendet einen eigenen Vertrag für das zugelassene Testprofil und ihren eigenen Azure Zugang. Optionale Zeile weglassen, wenn sie in der Zielumgebung fehlt. |
| `HELMUT_VERSTEHEN_CAS`, `HELMUT_SOURCE_TELEMETRY` | In der produktiven Worker-Env beide auf `on` setzen. Die Artikelanalyse benötigt die atomare Reservierung mit Besitzprüfung. Der Telemetrieschalter aktiviert den Einzelbeleg für gemessene Abrufe. Für die entsprechende Probe im Testprojekt gelten dieselben Werte. |
| `HELMUT_PROFILE_DB_MODE`, `HELMUT_PROFILE_DB_EXCLUSIVE` | Für den produktiven Worker beide auf `1` setzen. Nur der relationale Mandatsbestand entspricht der bestehenden Zulassung. [Produktionsprüfung vom 23.11.](hetzner-live-20261123.md) |
| `HELMUT_LLM_BUDGET_FAIL_CLOSED`, `HELMUT_MAX_LLM_CALLS_PER_DAY`, `HELMUT_AUTH_PATCH_V1`, `HELMUT_UNDERSTANDING_GATE`, `HELMUT_PROCESS_RUNS_RELATIONAL` | Soweit gesetzt, die wirksamen Werte der Zielumgebung übernehmen. Weitere aktuell wirksame Quellenfreigaben und Limits über das [Inventar](env-inventar.md) abgleichen. |
| `HELMUT_EXEC_LOCATION` | `hetzner-de` |
| `HELMUT_CRAWL_EXECUTOR` | Für Probe und Bereitschaftsprüfung weglassen. Erst bei der Umschaltung `hetzner` setzen. |

`sudo docker compose run --rm --no-deps worker node worker.js --check` liest Bereitschaft, DLQ und Kostenbuch. In Produktion prüft der Befehl zusätzlich die gelesenen Mandate gegen die Profilbindung des laufenden Kostenvertrags. `bereit` bestätigt diese Prüfungen. Der nachfolgende reguläre Lauf liefert die Belege für Quellenabruf und KI.

Der Betreiber verwendet auf dem produktiven Host `~/helmut-pilot`. Wer den Klon aus Abschnitt 3 verwendet, setzt in der ersten Zeile `~/helmut-quellenworker` ein. Bei einem Update zuerst den freigegebenen Merge holen. Bei abweichender Kennung bricht die Befehlsfolge vor dem Austausch des laufenden Workers ab.

```bash
cd ~/helmut-pilot &&
read -r -p "Freigegebene 40-stellige Merge-Kennung: " WORKER_SHA &&
test "$(git branch --show-current)" = main &&
test -z "$(git status --porcelain -- Dockerfile .dockerignore compose.yaml package.json package-lock.json worker.js server.js helmut-flags.json lib scripts/bb-nachweis-importpaket-generator.js)" &&
git pull --ff-only origin main &&
test "$(git rev-parse --verify HEAD)" = "$WORKER_SHA" &&
sudo env HELMUT_COMMIT_SHA="$WORKER_SHA" docker compose build worker &&
sudo docker compose run --rm --no-deps worker node worker.js --check &&
sudo docker compose up -d --no-deps --no-build --force-recreate worker &&
sudo docker compose exec -T worker printenv HELMUT_COMMIT_SHA
```

Vergleiche die ausgegebene Kennung mit dem freigegebenen Merge. Der Produktionscheck prüft beide Schalter und die vollständige Build-Kennung vor dem Austausch. Ein regulärer Lauf mit passendem `process_runs.commit_ref` belegt anschließend den tatsächlich ausführenden Stand.

### Automatische Worker-Updates

Der Timer prüft alle 15 Minuten das öffentliche GitHub-Repository. Er wechselt bei Worker-Änderungen auf einen gemergten Stand von `main`, dessen Push-Lauf in der regulären CI beide Pflichtchecks erfolgreich abgeschlossen hat. Er baut ein separates Image und führt `worker.js --check` vor dem Wechsel aus. Wechsel sind ab Minute 10 jeder Viertelstunde bis Ende Minute 12 vorgesehen und pausieren zwischen 06:30 und 07:35 Uhr Berlin. Eine geänderte `compose.yaml` benötigt einen manuellen Betriebswechsel.

Der Dienst erwartet im neuen Container die Meldung `bereit` zur exakten Build-Kennung. Bei einem Startfehler oder einem abgebrochenen Wechsel stellt er das gesicherte Image wieder her. Ein neuer Versuch setzt geänderten Worker-Inhalt voraus. Das Journal zeigt die aktive Kennung und später die gespeicherte Quittung des ersten regulären Quellenlaufs. Der Status `partial` oder `failed` bleibt im Laufbeleg sichtbar. Der Timer nutzt ein eigenes Git-Repository unter `/var/lib/helmut-worker-deploy`.

Der Dienst startet seit dem vorbereiteten Stand vom 14.12.2026 `release-deploy.py`. Dieses führt die Worker-Aktualisierung unverändert aus und aktualisiert App und Website nur nach gesonderter Freischaltung ([Release-Automatik](hetzner-release-automatik-20261214.md)).

Einmalig im Hetzner-Terminal aus dem geprüften Merge installieren. Die bestehende Checkout-Kennung bleibt beim Installieren erhalten.

```bash
cd ~/helmut-pilot &&
read -r -p "Geprüfte Merge-Kennung der Einrichtung: " HELMUT_SETUP_SHA &&
git fetch origin main &&
git merge-base --is-ancestor "$HELMUT_SETUP_SHA" origin/main &&
helmut_setup_tmp=$(mktemp -d) &&
git archive "$HELMUT_SETUP_SHA" infra/hetzner | tar -x -C "$helmut_setup_tmp" &&
sudo bash "$helmut_setup_tmp/infra/hetzner/install-worker-deploy.sh"
```

```bash
sudo systemctl list-timers helmut-worker-deploy.timer --no-pager
sudo journalctl -u helmut-worker-deploy.service -n 20 --no-pager
```

Vor manuellen Docker-Updates `sudo systemctl stop helmut-worker-deploy.timer` ausführen und das Ende eines gegebenenfalls bereits laufenden Dienstes abwarten. Danach mit `sudo systemctl start helmut-worker-deploy.timer` wieder aktivieren. Dauerhaft abschalten lässt sich der Timer mit `sudo systemctl disable --now helmut-worker-deploy.timer`.

## 5. Einen Quellenlauf einmalig prüfen

Verwende ein separates Supabase Testprojekt mit den HELMUT Migrationen einschließlich der DLQ, einem zulässigen Testprofil und einem kleinen Quellenkatalog. Für die Probe genügen 1 oder 2 freigegebene Testquellen, darunter eine frisch veröffentlichte Meldung und bei Bedarf ein PDF. Der Geldvertrag muss zum Testprofil und zur Azure Verbindung passen. Auf einem frischen Testprojekt kann die erste regulär erlaubte Modellreservierung das Kostenbuch anlegen. Produktionszugänge und produktive Profilbestände bleiben außerhalb der Testdatenbank.

Im bereits geklonten Repo auf dem Server:

```bash
cd ~/helmut-quellenworker
git pull --ff-only
sudo env HELMUT_COMMIT_SHA="$(git rev-parse HEAD)" docker compose build worker
sudo docker compose run --rm --no-deps worker node worker.js --check
```

Starte die Probe in den ersten 5 Minuten einer Viertelstunde, etwa zwischen 14:00 und 14:04 Uhr Berliner Zeit. Zwischen 06:45 und 07:30 Uhr Berliner Zeit pausiert der Quellenlauf.

```bash
sudo docker compose run --rm --no-deps worker node worker.js --once
sudo docker compose ps
```

Der separate Container nimmt höchstens ein reguläres Arbeitsfenster an und wird beim Ende entfernt. Das laufende Standby bleibt stehen. Der Einmalmodus sperrt die bekannte Produktionsdatenbank und eine bereits aktivierte Worker Konfiguration. Bei `ausserhalb-quellenarbeitsfenster` war der Termin ungeeignet. Bei Status `partial`, fehlender Quittung, leerer Warteschlange oder 0 erledigten Aufträgen ist die Probe offen. Ein aktives Zeitfenster kann bis zu etwa 5 Minuten beanspruchen und bei einer leeren oder vertagten Warteschlange früher enden.

Die Laufkennung aus `laufId` im Supabase SQL Editor des **Testprojekts** einsetzen. Diese Abfrage liest nur:

```sql
select status, location, processed_count, failed_count, deferred_count,
       started_at at time zone 'Europe/Berlin' as start_berlin,
       finished_at at time zone 'Europe/Berlin' as ende_berlin
from public.process_runs
where process = 'warteschlange-crawl' and run_id = 'LAUFKENNUNG';
```

Für den Fachbeleg müssen ein echter Abruf und eine Ablage zusammenpassen. Im gleichen Zeitfenster sollten in `source_crawl_telemetry` Abrufe mit `execution_location = 'hetzner-de'` sichtbar sein, für eine frische Quelle mit `new_documents > 0`. Prüfe das zugehörige Dokument in `raw_documents` und die erledigten Jobs in `helmut_jobs` für `source_fetch` und `document_understanding`. Wenn auch Azure belegt werden soll, prüfe in der Kostenübersicht die abgerechnete Modellbuchung und das Verstehensergebnis des Testdokuments in `knowledge_objects`. Eine leere Quelle oder ein Treffer, der bereits gespeichert war, belegt den Abruf, aber keine neue Ablage oder Analyse.

## 6. Historischer Erststart und Umschaltung vom November (nicht ausführen)

Die damalige Umschaltung ist abgeschlossen. Die folgenden Originalschritte einschließlich des früheren Anbieter-Rückwegs sind nur historische Dokumentation. Aktuell: bestehende Worker-Updateautomatik, vorheriges freigegebenes Hetzner-Image und [Rückweg](deploy-rollback.md). Kein Neustart, keine Provider-Umschaltung und kein manueller Cron-Aufruf aus dem historischen Abschnitt.

Docker ist durch Schritt 2 beim Systemstart aktiviert. Compose setzt `restart: unless-stopped`. Nach einem Serverneustart kommt ein laufender Container wieder hoch. Ein absichtlich gestoppter Container bleibt aus. Zum kontrollierten Beenden bekommt der Prozess bei Compose bis zu 5 Minuten, um das aktive Arbeitsfenster abzuschließen.

**Test im Standby:** Starte den neuen Server mit `sudo reboot` neu. Verbinde dich wieder und prüfe `sudo docker compose ps` und `sudo docker compose logs --tail=30 worker` im Projektordner. Erwartet sind `Up` und `standby`. Lokal kannst du außerdem `node scripts/lokal.js -- node scripts/hetzner-quellenworker-test.js` ausführen.

Nach bestätigter Probe den Standby auf die Production Einstellungen umstellen und `--check` erneut ausführen. Beide Änderungen aus PR #1324 und #1325 müssen abgenommen und im vorgesehenen Release enthalten sein. Die DLQ Migration muss in Supabase Production angewendet und lesbar sein. Vercel stellt die geschützte Crawl-Route für den manuellen Rückweg bereit.

Die Umschaltung im laufenden Betrieb erfolgt in dieser Reihenfolge:

1. Prüfe den freigegebenen Vercel Stand mit dem Umschaltcode und die Startbereitschaft unter Schritt 4 mit den Production Werten. Vergewissere dich, dass gerade kein Quellenlauf aktiv ist.
2. Setze in Vercel für **Production** `HELMUT_CRAWL_EXECUTOR=hetzner` und veröffentliche den abgenommenen Stand erneut. Der geschützte Aufruf von `/api/cron/crawl` antwortet jetzt nur mit `quellenlauf-auf-hetzner`. Auf Vercel sind nur Lage und Morgenbriefing automatisch geplant.
3. Ergänze `HELMUT_CRAWL_EXECUTOR=hetzner` in `/etc/helmut/worker.env`. Führe `sudo docker compose up -d --force-recreate` aus. Der Worker übernimmt den nächsten zulässigen Termin selbst.
4. Prüfe im Log `bereit` und ein `quellenfenster` mit Laufkennung. In Supabase bestätigt eine abgeschlossene Zeile für `warteschlange-crawl` mit `location = 'hetzner-de'` die Ausführung. Prüfe zusätzlich, wie viele Quellen vor dem redaktionellen Stichtag ankamen. `Up` allein bestätigt kein fertiges Briefing.

Für den Rückweg zuerst `sudo docker compose stop worker` ausführen und den Abschluss oder Ablauf der letzten Besitzsperre prüfen. Danach `HELMUT_CRAWL_EXECUTOR` in Vercel Production entfernen und den freigegebenen Stand neu bereitstellen. Den Quellenlauf in den ersten fünf Minuten einer zulässigen Viertelstunde außerhalb der Redaktionspause von 06:45 bis 07:30 Uhr Berliner Zeit manuell starten. `CRON_SECRET` muss dafür in der lokalen Umgebung gesetzt sein.

```bash
curl --fail-with-body --silent --show-error \
  --header "Authorization: Bearer ${CRON_SECRET:?CRON_SECRET fehlt}" \
  'https://helmut-pilot.vercel.app/api/cron/crawl?arbeitsfenster=1&betrieb=24h'
```

Prüfe im Ergebnis die Laufkennung und den Abschluss in `process_runs`. Bei einem unklaren Ausgang zuerst die Quittung lesen.

Der Hetzner Standort deckt den Worker ab. Supabase und Azure bleiben eigene Verarbeitungsschritte mit ihren bestehenden Verträgen und Regionen.
