# Lokale Mac-Entwicklung und bestehende Zugänge

Stand: 14.12.2026. Entwicklung lokal auf dem Mac in Codex oder geschütztem Zed.
Regeln und Freigaben stehen in
[AGENTS.md](../../AGENTS.md), technische Grenzen in [CLAUDE.md](../../CLAUDE.md).
Diese Anleitung ist die kanonische Stelle für Befehle und Zugangsnachweise.

## Zuständigkeit und Zugänge

Codex führt die Schritte selbst aus; regelmäßige Terminalbefehle des Betreibers
sind nicht vorgesehen. Vorhandene verbundene Tools bevorzugen. Für lokalen Git-
Transport und SSH die vorhandenen Mac-Werkzeuge verwenden. Keine Installation,
neue Zugangsdaten, Secretkopie oder pauschale Rechteerweiterung erforderlich.
Netz-/Schlüsselbund-/Prozesszugriffe können außerhalb der Codex-Sandbox nötig
sein: nur den konkreten erlaubten Befehl mit dem vorhandenen Freigabeverfahren
ausführen, niemals Sandbox oder Produktionsschutz global abschalten.

| Dienst | Vorhandener Weg und rein lesender Nachweis am 28.11. | Grenze |
| --- | --- | --- |
| GitHub | `gh` und Git-HTTPS, Anmeldung `ernisch` über `osxkeychain`; Repository `ernisch/helmut-pilot`, Standardbranch `main`, bestehendes Recht `ADMIN`; Remote-SHA, PRs und Fetch erfolgreich gelesen. | Keine Tokens ausgeben/übertragen. ADMIN erlaubt keine Schutzumgehung. |
| Hetzner | `ssh helmut-codex`, Benutzer `codex`, Host `helmut-worker`; Anmeldung ohne Dialog, strikte Prüfung des bekannten Hostschlüssels, kein Agent-/X11-/Portforwarding. | `sudo -n -l` verweigert; Worker-Env nicht lesbar und Docker-Socket nicht schreibbar. Kein Entwicklungsauftrag auf dem Server. |
| Hetzner-Betrieb | Bestehender Mac-Root-SSH-Zugang am28.11.um20:03Berlin bestaetigt; fuer die ausdruecklich freigegebene Worker-ENV-Aenderung verwendet. Rootgeschuetzte ENV-Sicherung verschluesselt und zurueckgelesen, vorhandene `deploy.lock` verwendet. | Getrennt vom Codex-Entwicklungsbenutzer; keine Rechteerweiterung, kein Server-Entwicklungs- oder Testlauf. Zugang allein erteilt keine Betriebsfreigabe. |
| Supabase | Verbundene Supabase-Tools: Projekt `ddckuvvpcytqbyfmbvie`, `ACTIVE_HEALTHY`; `BEGIN READ ONLY; SELECT current_database(), current_setting('transaction_read_only'), 1; ROLLBACK;` lieferte `postgres`, `on`, `1`. | Keine Kundentabellen, RPCs, Migrationen oder Schreibabfragen für diesen Nachweis. `service_role` ist keine Mandantenfreigabe. |
| Ehemaliges Hosting (historisch) | Der Wechsel auf Hetzner ist am 14.12. erfolgt. Alte Anbieterzugänge sind kein aktiver Betriebsweg. | Keine Anbieter-CLI, Env-Abfrage, Reaktivierung oder Deploymentaktion. |
| Lesender Briefingvertrag | Vorhandener Cronschluessel am28.11.um18:57Berlin verdeckt eingegeben, ausschliesslich mit bestehendem GET `/api/cron/briefing-nachweis` validiert:200. Dauerhaft im macOS-Schluesselbund unter `helmut-pilot-cron-secret`, bytegleich zurueckgelesen. | Kein Secretwert in Chat, Git, Logs oder Argumenten; keine Rotation, Env-Aenderung oder Schreibroute.200 ist keine vollstaendige Morgenabnahme. |

Die vorherigen lokalen `.env`-Eintraege enthielten nur den Beispielwert; der
vorhandene andere Operator-Schluesselbundeintrag wurde mit403 abgewiesen und
nicht ersetzt. Nur der bestaetigte Cronschluessel wurde neu lokal hinterlegt.
Der private Nur-Lesen-Reader uebergibt ihn vom Schluesselbund ausschliesslich
im Speicher an System-curl ueber stdin. `-q` unterbindet Standard-curlrc;
TLS-Pruefung bleibt aktiv. Der erste Python-SSL-Versuch scheiterte am lokalen
CA-Pfad, nicht an Supabase. Keine pauschale Secretdateiuebernahme in Worktrees.

Erstfehler GitHub: innerhalb der Sandbox erschien die gespeicherte Anmeldung
ungültig; derselbe vorhandene Schlüsselbundzugang funktionierte außerhalb der
Sandbox. Kein Logout, Tokenwechsel oder neuer Login wurde ausgeführt.
Die klassische Protection-API meldete HTTP 404; die zusätzliche Ruleset-Abfrage
bestätigte das aktive `helmut-main-protection` mit PR-, Pflichtcheck-, Lösch- und
Non-Fast-Forward-Schutz. Schutzkonfiguration unverändert.

Die Zugänge wurden jetzt geprüft, ihre künftige Gültigkeit ist keine Garantie.
Bei Ablauf gezielt den betroffenen Zugang erneuern lassen; keine Routinebefehle
an den Betreiber delegieren und keinen Server-/Rootzugang als Ersatz erzwingen.
Der [frühere Hetzner-Codex-Aufbau](codex-hetzner-zugang-20261128.md) bleibt als
historischer Beleg erhalten; seine Anleitung zur Serverentwicklung ist durch
die lokale Betreiberentscheidung überholt. Bestehende Serverdateien und
Sitzungen wurden weder gelöscht noch beendet. Administrativer Betriebszugriff
ist gesondert zu prüfen und bleibt an die konkrete Aktionsfreigabe gebunden.

## Vor jedem neuen Entwicklungsauftrag

1. Im Hauptrepository `/Users/lueynohut/Documents/Helmut` zunächst lokale Regeln,
   Branch/HEAD, Index, Arbeitsbaum, unversionierte **und ignorierte** Dateien,
   Worktrees, laufende Arbeit und relevante offene PRs prüfen. Keine `.env*`,
   Schlüssel oder vertraulichen Originale ausgeben. Metadaten und Hashes genügen.
2. Betroffene offene Änderungen vor dem Update sichern: Index-/Arbeitsbaum-Patch,
   ursprünglichen Commit, Dateimanifest und Dateiinhalte einschließlich relevanter
   ignorierter Dateien erhalten. Private Inhalte verschlüsselt außerhalb von Git
   sichern; Verzeichnis 0700, Dateien und lokal verwahrtes Entschlüsselungsmaterial
   0600. Archiv entschlüsselt streamend gegen SHA256-Manifest prüfen, danach
   Originale erneut auf Drift prüfen. Eindeutig unveränderte vorhandene Sicherungen
   wiederverwenden; keine pauschale tägliche Kopie aller privaten Originale.
3. Remoteidentität prüfen, dann GitHub abrufen. Beispiel für Codex:

   ```bash
   git remote get-url origin
   git status --short --branch
   git diff --stat
   git diff --cached --stat
   git worktree list
   gh pr list --repo ernisch/helmut-pilot --state open
   git -c maintenance.auto=false -c gc.auto=0 fetch --no-auto-maintenance origin
   git rev-list --left-right --count main...origin/main
   ```

   Erwartetes Remote: `https://github.com/ernisch/helmut-pilot.git` oder dessen
   bereits autorisierte SSH-Identität. Keine automatische Remoteumschreibung.
   Keine Bereinigung alter Refs/Worktrees im Rahmen des Abrufs.
4. Nach Prüfung der eingehenden Dateipfade auf Kollisionen mit lokalen Dateien:
   nur `main` mit sauberem Index/Arbeitsbaum per `git merge --ff-only origin/main`
   aktualisieren. Zusatzdateien dürfen bestehen bleiben, wenn sie nicht kollidieren.
   Bei Divergenz/offener Arbeit den Bestand erhalten und einen isolierten lokalen
   `codex/`-Worktree von `origin/main` verwenden. Niemals `reset --hard`, `clean`,
   erzwungenen Checkout oder automatisches Stash/Pop zur Aktualisierung verwenden.
   Ein verwaister Worktree ist offene Arbeit, keine Erlaubnis zum Löschen.
5. Erst jetzt aktuellen Statuskopf und auftragsrelevante Dokumentationen lesen;
   neue Entwicklung von diesem aktuellen Stand beginnen. Bereits beauftragte
   Arbeit gezielt fortsetzen und aktuellen `main` kontrolliert integrieren.
   Alte Branches, lokale Architekturentwürfe oder Archive sind keine neue Basis.
   Scheitert der Abruf, keinen alten Stand als aktuellen GitHub-Stand ausgeben.

## Direktes DeepSeek in Codex

[Betreiberentscheidung #1687](https://github.com/ernisch/helmut-pilot/issues/1687)
erlaubt seit 14.12.2026 ausschließlich Flash als DeepSeek-Entwicklungsmodell
für HELMUT, auch für komplexe Aufgaben und Orchestrierung. GPT und Claude
bleiben zulässig. Azure OpenAI bleibt produktiver Modellanbieter. DeepSeek Pro
ist auch als Rückfall und Unteragent ausgeschlossen. Der Hybridrouter und die
alten Direktstarter bleiben deaktiviert. Kostenbücher, Reservierungen und
Quittungen bleiben für die Nachweisführung erhalten. Auf dem Mac sperrt
`helmut-router` den Altstart. `helmut-deepseek status` zeigt das historische
Kostenbuch lesend. Der geschützte Starter prüft den Hash der lokalen
Kostenbuch-Bibliothek vor jedem Aufruf.
[Historischer Betrieb](hybride-entwicklung-20261128.md)

Aus einem Codex-Auftrag kann der geschützte lokale Starter einen genehmigten
Flash-Auftrag übergeben. Eine direkte DeepSeek-Sitzung in Codex bleibt bis
zum Nachweis einer wirksamen Kostenwache und eines beschränkten Datei- und
Werkzeugzugriffs gesperrt. Der Zed-Deckel gilt nur für den geschützten Starter.
Der ChatGPT-Fernzugriff verwendet weiterhin die bestehende Desktop-Anmeldung
und Gerätekopplung.

## Geschützter Zed-Arbeitsbereich

Der Betreiber gibt Auftrags-ID, Dateien und Kriterien frei. Flash High kann
eine kleine Änderung an einer freigegebenen Produktdatei unter `lib/helmut/`
vorbereiten. Für komplexe Aufgaben und Orchestrierung liefert Flash im
Planungsmodus mit reinen Leseeingaben einen Vorschlag für Arbeitsschritte,
Abhängigkeiten und Abnahmekriterien. Der lokale Host prüft den Plan und
vollzieht die freigegebenen Schritte. Flash startet selbst keine Agenten.

1. Im aktuellen HELMUT-Checkout offene Aufträge, PRs und Worktrees abgleichen.
   `python3 scripts/helmut-zed.py active` zeigt offene Zed-Dateibindungen.
   Beim Wechsel die bisherige Auftrags-ID dokumentieren und die Arbeit in der
   ersten Umgebung beenden, bevor die andere sie übernimmt. Für die Integration
   einen eigenen `codex/zed-…`-Branch vom aktuellen `origin/main` verwenden.
2. Im macOS-Terminal aus dem Checkout einen eigenen Zed-Auftrag vorbereiten und
   das getrennte Fenster öffnen. Der Starter ruft GitHub ab, bindet den exakten
   Stand und druckt den Kopierordner.

   ```bash
   python3 scripts/helmut-zed.py start AUFTRAGS-ID lib/helmut/DATEI.js
   python3 scripts/helmut-zed.py open AUFTRAGS-ID
   ```

   Für mehrere Dateien nach der Schreibdatei weitere freigegebene Pfade als
   Lesekontext angeben. Auftrags-IDs bestehen aus Kleinbuchstaben, Ziffern und
   Bindestrichen. In Zed `AUFTRAG.md` knapp mit Ziel und konkreten Kriterien
   füllen. Alle exportierten Dateien und den Auftrag auf Freigabe und bereinigte
   Inhalte prüfen. Der Inhaltsfilter ersetzt diese Prüfung nicht.
3. Auftrag speichern und die gestartete Zed-Instanz beenden (`⌘Q`). Sobald der
   Öffnungsbefehl zurückkehrt, im gleichen macOS-Terminal Flash einmal starten.
   Während Flash schreibt, bleibt das Fenster gesperrt. Danach erneut öffnen,
   um die Kopie zu sehen. Zeds Agentenpanel und Netzwerk bleiben gesperrt. Der
   Flash-Befehl nutzt den vorhandenen Schlüsselbunddienst und gibt den Schlüssel
   nicht an Zed weiter.

   ```bash
   python3 scripts/helmut-zed.py flash AUFTRAGS-ID --approved
   python3 scripts/helmut-zed.py receipt AUFTRAGS-ID
   python3 scripts/helmut-zed.py open AUFTRAGS-ID
   ```

   Für einen Plan den Auftrag stattdessen mit
   `python3 scripts/helmut-zed.py start-plan AUFTRAGS-ID PFAD [WEITERE-PFADE ...]`
   vorbereiten. Nach demselben freigegebenen Flash-Befehl steht die Ausgabe
   in `PLAN.md` in der geschützten Kopie. Die Quellkopien behalten ihre Hashes.
   `receipt` weist Modell, Auftragsbasis, Eingabe- und Plan-Hash sowie Kosten aus.

   Netzwerkziel ist ausschließlich `https://api.deepseek.com`. Der Starter
   sendet nur die hashgebundenen, freigegebenen Textdateien und `AUFTRAG.md`.
   Flash hat weder Tools noch Shell. Das Fenster öffnet einen Ordner ohne
   Git-Metadaten mit isoliertem Home und Zed-Profil unter
   `~/.codex-deepseek/helmut-zed/`. Die persönlichen Zed-Einstellungen werden
   nicht umgeschrieben. Zed-Fenster und Dateiablage enthalten keine privaten
   Originale, personenbezogenen Daten, Schlüssel oder Produktionszugänge.
4. Den Plan vor Ausführung prüfen. Bei einer Änderung den exakten Kopierdiff prüfen und für den Hosttest im getrennten Git-Worktree
   übernehmen, sofern Basis und Ausgangshash noch passen. Nur freigegebene
   Tests via `scripts/lokal.js` ausführen. Der unabhängige Prüfer muss Diff,
   Kriterien und echte Testergebnisse vor dem PR dokumentiert abnehmen.
   Freigabe, Modell, Dauer und Kosten gehören zum PR-Nachweis. Beide
   GitHub-Pflichtchecks und der bestehende Mergevertrag gelten weiter.
5. Nach Integration oder bewusstem Abbruch den Auftrag mit
   `python3 scripts/helmut-zed.py close AUFTRAGS-ID` freigeben. Die lokale
   Auftragsakte und Quittung bleiben erhalten. Ungeklärte Aufträge bleiben
   gesperrt. Für Codex einfach den eigenen Codex-Worktree öffnen und dort
   regulär starten.

Die lokale Zed-Kostenwache reserviert vor dem einzigen Flash-Aufruf maximal
0,05 USD je Auftrag und begrenzt den gebundenen Betrag auf 0,25 USD je UTC-Tag.
Sie bucht nach Anbieter-Tokenquittung im getrennten
`~/.codex-deepseek/helmut-zed/budget.sqlite3`. Unklare Ausgänge behalten ihre
Reservierung und werden nicht automatisch wiederholt. Vor Start und Dispatch
sperrt der Starter überschneidende lokale
Änderungen. Offene PRs, bereits vergebene Aufgaben und manuelle Arbeit ohne
sichtbare Dateidifferenz müssen die Beteiligten zusätzlich abgleichen.

## Tests, Betriebslesen und Abschluss

Lokale Tests immer über `node scripts/lokal.js -- …`; Produktionskennungen
bleiben aus Testkindprozessen entfernt. Verbindungsnachweise sind getrennte,
explizit lesende Betriebsschritte über die verbundenen Tools bzw. SSH. Kein
Testschutz wird dafür umgangen. Bestehende Secretdateien nicht pauschal laden
oder in neue Worktrees kopieren. Anwendungscode liest Secrets aus `process.env`.

Für Hetzner genügt zur erneuten Verbindungsprüfung beispielsweise:

```bash
ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10 helmut-codex 'id -un; hostname'
```

Keine `StrictHostKeyChecking=no`-Option, kein `ssh-keyscan` als Vertrauensersatz,
keine Weiterleitungen oder remote gestartete Codex-/Testprozesse. Für Supabase
zuerst Projektidentität/Zustand lesen, nur bei Bedarf eine explizite Nur-Lesen-
Transaktion. Für Hetzner die tatsächlich aktive App-/Worker-Revision und vorhandene Laufquittungen lesen; ein CI-Erfolg allein belegt keinen erfolgreichen Betriebswechsel.

Nach Änderungen auftragsbezogenen Code **und** Dokumentation gemeinsam prüfen;
nur exakt benannte Dateien stagen, kein `git add -A` im privaten Hauptrepository.
Lokale Pflichtprüfungen vor Push, anschließend eigener Branch/PR und beide
erfolgreichen Pflichtchecks am exakten Kopf. Vollständigen aktuellen Diff,
Abnahmekriterien, aktuellen `main`, offene PRs und Konfliktfreiheit vor Merge
erneut prüfen. Dauerfreigabe gemäß AGENTS.md anwenden, Merge an die geprüfte SHA
binden; keine Adminumgehung. Bei geändertem Kopf passende Nachweise neu abwarten.

Nach Merge reguläres Deployment bzw. dokumentationsbedingten Skip lesen, dann
erneut fetch und den lokalen `main` nach erneuter Zustands-/Kollisionsprüfung
per Fast-Forward nachziehen. `git rev-parse main origin/main` und bei Bedarf
`git ls-remote origin refs/heads/main` belegen den Gleichstand. Bei neuer
paralleler Arbeit auf dem Hauptcheckout den aktuellen isolierten Worktree
erhalten und die lokale Synchronisationsblockade konkret nennen.
Keine neuen Cronjobs, Hintergrund-Synchronisation oder automatischen Stashes.

## Lokale Sicherung und Übernahme am 28.11.2026

Ausgangsstand Hauptrepository: `main` auf `990724e4`, keine Änderungen an
versionierten Dateien, aber 206 lokale Zusatz-/ignorierte Dateien mit
1.897.085.529 Byte. Darunter Secretdateien, private Unterlagen und alte Entwürfe;
ihre Inhalte wurden nicht veröffentlicht oder zur aktuellen Entwicklung erklärt.
Separater bestehender Hetzner-Zugangsworktree auf `9827619d` war sauber.

Der alte Worktree `37c3dcf8-7115-4271-8de2-28430a073b7c/Helmutt` enthielt einen
verwaisten Git-Verweis auf den früheren Verzeichnisnamen `Documents/Helmutt`.
Sein Zustand wurde mit explizitem vorhandenem Git-Verzeichnis nur gelesen:
Basis `455a7e6a`, neun lokale Dateien (294.166 Byte), darunter sieben geänderte
Code-/Schema-Dateien, eine neue Profildatei und `.DS_Store`. Keine Integration,
Reparatur, Bereinigung oder Reaktivierung dieses alten Entwicklungsstands.

Beide Bestände liegen lokal außerhalb von Git unter
`~/.codex-deepseek/helmut-mac-backups/`, Sicherungen `20261128-174627` und
`orphan-20261128-174731`. Der vorhandene lokale Speicherpfad bezeichnet keine
DeepSeek-Nutzung; es gab keinen DeepSeek-Aufruf. Jeweils verschlüsseltes
Dateiarchiv (AES-256-CBC/PBKDF2, zufällige lokale Passphrase), SHA256-Manifest,
Git-Bundle und zugehörige Zustandsbelege; Entschlüsselung/Dateihashes,
unveränderte Originale und `git bundle verify` erfolgreich geprüft.
Entschlüsselungsmaterial bleibt lokal mit 0600; nicht in Chat, Git oder Drive
übertragen. Diese Sicherung liegt auf demselben Mac und ersetzt keine externe
Datensicherung. Lokale Sicherungsbranches halten zusätzlich `990724e4` und
`455a7e6a`; sie wurden nicht gepusht.

GitHub wurde abgerufen und `main` kollisionsfrei um 117 Commits auf
`9d17c1197792ff97e6add166f84801a16b193df8` vorgezogen, einschließlich der
aktuellen Betriebs-/Architekturdokumentation. Alle lokalen Originale und
Worktrees erhalten. Dokumentationsarbeit separat auf
`codex/mac-arbeitsablauf-20261128`; offene fremde PRs bleiben unberührt.
Keine Produktionsdaten-, Secret-, Cron-, Budget-, Server- oder Schutzänderung.

Lokale Abnahme: `git diff --check` erfolgreich, Dokumentationslinks vorhanden,
`CURRENT_STATE.md` innerhalb 30.000 Zeichen/350 Zeilen. Der vorhandene Prüfplan
lief über `scripts/lokal.js` und wählte `mode:docs`: keine Offline-, Datenbank-
oder Browsergesamtabnahme erforderlich. Beide Pflichtchecks bleiben für den
exakten PR-Kopf notwendig; ihr Ergebnis sowie Merge und Deployment/Skip sind
anschließend aus GitHub und den einschlägigen Hetzner-Betriebsquittungen zu belegen.
