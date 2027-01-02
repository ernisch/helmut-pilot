# Umstellung von Node 22 auf Node 26

Stand 01.01.2027. **Vorbereitet, nicht live.** Node 22 erhält Updates bis 30.04.2027, Node 26 bis
30.04.2029 ([Zeitplan](https://github.com/nodejs/Release#release-schedule)).
Die Vorarbeit stammt aus [#1829](https://github.com/ernisch/helmut-pilot/pull/1829) (23.12.2026).

## Zwei Teile

| Teil | Inhalt | Wirkung eines Merges |
| --- | --- | --- |
| Vorbereitung | Code läuft mit 22 und 26, zusätzlicher Prüflauf „Node 26 Vorschau“, Installationsskripte nehmen 22 und 26 an | Gewöhnlicher Release von App und Worker, **weiter mit Node 22** |
| Umstellung (Entwurf) | `Dockerfile` auf `node:26-bookworm-slim`, Pflicht-CI und Überwachung auf 26 | Der Updater baut den Worker **automatisch** im nächsten Fenster mit Node 26. App und Briefing bleiben auf dem Node des Hosts |

Der zweite PR wird erst im Wartungsfenster gemergt. Der Host (App, Briefing, Health Watch) nutzt
`/usr/bin/node`. Kein Merge ändert diese Version, sie wird von Hand gewechselt.

## Was nur der Betreiber darf

Ein Ja zu genau diesen vier Punkten: Updater anhalten und wieder starten, Node auf dem Host wechseln,
App und Briefing-Listener neu starten, Umstellungs-PR mergen. Keine Datenänderung, keine Kosten, keine Secrets.

## Ablauf

Zeitfenster: 08:00 bis 17:00 Uhr Berlin, nie zwischen 06:30 und 07:35 Uhr. Gesamtdauer rund 90 Minuten,
davon rund 10 Minuten Handarbeit, der Rest ist Warten auf CI und Updatefenster.

**0 · Vorflug, nur lesen (Tage vorher möglich).**
`node --version`, `readlink -f /usr/bin/node "$(command -v npm)"`, `dpkg -S /usr/bin/node`, `apt-cache policy nodejs`,
`df -h /`, `docker system df`. Ergebnis: Paket oder entpackte Distribution. Mindestens 3 GB frei.
„Node 26 Vorschau“ ist auf dem aktuellen `main` grün.

**1 · Updater anhalten (1 Minute, keine Ausfallzeit).**
`sudo systemctl stop helmut-worker-deploy.timer helmut-deploy-wake.path`; `helmut-worker-deploy.service` muss
`inactive` sein, `/var/lib/helmut-release/gesperrt` und `/var/lib/helmut-briefing/ausgabe-offen` fehlen.
*Rückweg:* beide Einheiten starten.

**2 · Node auf dem Host wechseln (5 Minuten, keine Ausfallzeit).**
Laufende Dienste behalten bis zum Neustart ihr altes Node. Startet währenddessen ein Zeitgeber-Lauf, nutzt er schon 26.

- *Paket:* Zuerst die installierte Fassung sichern (`apt-get download nodejs=<Version>` in ein root-eigenes
  Verzeichnis). Dann die vorhandene signierte Paketquelle auf 26 stellen und nur `nodejs` aktualisieren.
- *Entpackte Distribution:* Archiv und `SHASUMS256.txt` von nodejs.org prüfen, neben der alten Fassung
  root-eigen entpacken, Verweise umstellen. Die alte Fassung bleibt liegen.

Prüfpunkt: `/usr/bin/node --version` meldet `v26.`, `npm --version` meldet `11.`, beide root-eigen.
*Rückweg:* gesichertes Paket mit `--allow-downgrades` installieren oder Verweise zurückstellen.

**3 · App und Listener neu starten (Ausfall: wenige Sekunden).**
Vorher: kein Lage- oder Morgenlauf aktiv.
`sudo systemctl restart helmut-app helmut-briefing-listener`.
Prüfpunkte: beide `active` ohne Neustartzähler nach 30 Sekunden, `https://app.mithelmut.de/` lädt, Anmeldung klappt,
Lage und Briefing öffnen, `sudo systemctl start helmut-health-watch@betrieb.service` endet ohne neuen Befund,
im Journal keine Zeile mit `fetch failed` oder `DeprecationWarning`.
*Rückweg:* Schritt 2 zurück, erneut neu starten. Danach Schritt 5 (Updater wieder starten), der Umstellungs-PR bleibt Entwurf.

**4 · Umstellungs-PR mergen (rund 30 Minuten CI).**
Die Basis des PR muss `main` sein (nach dem Merge der Vorbereitung umstellen) und der Branch aktuell.
Beide Pflichtchecks am exakten Kopf grün, dann mergen und den grünen Push-Lauf auf `main` abwarten.
*Rückweg:* Solange der Updater steht, hat der Merge keine Wirkung. Revert-PR genügt.

**5 · Updater starten (bis 20 Minuten).**
`sudo systemctl start helmut-worker-deploy.timer helmut-deploy-wake.path`. Er baut das Image, prüft es mit
`worker.js --check` gegen die echte Datenbank und wechselt nur bei Erfolg, in Minute 10–12 jeder Viertelstunde.
Der erste Bau lädt das Basisimage; schafft er das Fenster nicht, wechselt er eine Viertelstunde später.
Prüfpunkte: Journal meldet den neuen Stand, `docker exec <Container> node --version` meldet `v26.`, der nächste
Quellenlauf endet mit gespeicherter Quittung und unveränderter Zahl geplanter Abrufe.
*Rückweg:* Startet der Worker nicht, stellt der Updater selbst das alte Image wieder her. Bei einem späteren
Befund Revert-PR mergen; der Updater baut wieder mit Node 22.

**6 · Nachkontrolle.** Morgenausgabe am Folgetag und zwei Tage Health Watch. Danach „Node 26 Vorschau“ und diese
Anleitung in einem kleinen PR aufräumen.

## Ausfallzeit

Für Kunden nur Schritt 3: Der Port ist vom Stopp bis zum Start geschlossen, Apache antwortet so lange mit 503.
Die Startzeit misst der Vorschaulauf. Laufende Anfragen dürfen noch bis zu 60 Sekunden fertig werden
(`TimeoutStopSec=60`), das ist die Obergrenze für das Warten auf den Stopp. Der Worker-Wechsel betrifft die App nicht;
im Wartungsmodus sind Anfragen an die App während seines Wechsels kurz gesperrt (Budget 120 Sekunden,
[Wartungsmodus](hetzner-release-wartungsmodus.md)).

## Was sich zwischen 22 und 26 ändert

Geprüft gegen die Änderungslisten von [23](https://github.com/nodejs/node/blob/main/doc/changelogs/CHANGELOG_V23.md#23.0.0),
[24](https://github.com/nodejs/node/blob/main/doc/changelogs/CHANGELOG_V24.md#24.0.0),
[25](https://github.com/nodejs/node/blob/main/doc/changelogs/CHANGELOG_V25.md#25.0.0) und
[26](https://github.com/nodejs/node/blob/main/doc/changelogs/CHANGELOG_V26.md#26.0.0).

| Bereich | Änderung | Bei uns |
| --- | --- | --- |
| `fetch` (undici 6 → 8) | **HTTP/2 ist voreingestellt** ([undici #4828](https://github.com/nodejs/undici/pull/4828)) | **Betroffen, behoben.** Supabase, DIP, Push und Mail laufen über `fetch`. Eine abgerissene Antwort trägt unter HTTP/2 andere Fehlerkennungen. Helmut hätte eine gespeicherte Laufquittung nicht nachgelesen und einen vorübergehenden Lesefehler als endgültig gewertet. Nachweis: `scripts/supabase-http2-abbruch-test.js` |
| `fetch` über HTTP/2 | `statusText` ist leer | Nur in Fehlertexten (`storage-transport.js`, `push.js`), der Statuscode entscheidet |
| Crawler und Azure | eigenes `https`, weiter HTTP/1.1 | Unverändert |
| TLS | OpenSSL 3.5 | Node 22.24.0 bringt dieselbe Fassung 3.5.10 mit |
| Entfernt | `url.parse` warnt, `SlowBuffer`, `fs.F_OK`, `dirent.path`, `util.is…`, `_stream_…`, `writeHeader` fehlen | In `lib`, `api`, `server.js`, `worker.js`, `lambda` nicht verwendet |
| GCM | kurze Prüfsummen ohne `authTagLength` abgewiesen (DEP0182) | Alle Stellen nutzen volle 16 Byte |
| Native Module | neue Modulversion 127 → 147 | Nur `@napi-rs/canvas` (über `pdfjs-dist`), Node-API ist versionsunabhängig |
| Playwright 1.56.1 (nur CI) | Die Installation von Chromium bleibt ab Node 26.1 nach dem Herunterladen hängen ([Playwright #41133](https://github.com/microsoft/playwright/issues/41133), [Node #63487](https://github.com/nodejs/node/issues/63487)) | **Betroffen, behoben.** Mit Node 26 wird Playwright 1.60.0 verwendet. Der Pflichtcheck wechselt erst mit dem Umstellungs-PR |
| Datum, Zeitzone, Zahlen | ICU 78.3, CLDR 48.0 und Zeitzonen 2026e in beiden Fassungen | Keine Abweichung in den Vergleichsproben |

## Messung in der CI am 01.01.2027

[Vorschaulauf 53183515116](https://github.com/ernisch/helmut-pilot/actions/runs/53183515116), Node 22.24.0 gegen 26.15.1, derselbe Commit:

- 697 Offline-Suiten je Version: 686 grün, 11 rot, **dieselben 11**. Kein Unterschied zwischen 22 und 26.
  Keine davon steht im Schnellkern oder in der Standardmenge der Pflicht-CI; ihre Ursachen gehören nicht zu dieser Umstellung.
- Spätere Läufe zeigten `verwaltung-isoliert-test.js` mal unter 22, mal unter 26 rot. Ursache war der Test selbst:
  15 Sekunden Startfrist für Chromium waren zu knapp, und er löschte das Profil, während Chromium noch schrieb. Beides
  ist behoben.
- Worker-Image mit Node 26 gebaut und gestartet, Selbsttests grün, sauberes Ende nach SIGTERM.
- Produktionsnaher Morgen samt `live-plan` mit 26.15.1 bestanden.
- Erste Antwort der App nach 230 ms (22) und 233 ms (26).

## Bewusst unverändert

Einmal-Workflows mit Zugriff auf Produktion, AWS-Vorlage `infra/aws/helmut-auftrags-queue.yaml` (`nodejs22.x`, nicht
ausgerollt), `scripts/hetzner-development-environment.py` (festes Archiv mit Prüfsumme), die Werkzeug-Aktion
`w15-existing-tools` (eigenes festes Node 24).
