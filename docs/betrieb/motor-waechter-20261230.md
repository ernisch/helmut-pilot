# Motor-Wächter: Skript prüft, KI repariert

**Stand:** 30.12.2026, nach den Befunden W1 bis W9 der [Komplettabnahme](https://github.com/ernisch/helmut-pilot/pull/1903) und der abgelehnten Abnahme von `e0b05cf78` überarbeitet. Kopf `833c79b28` für den Merge abgenommen, die beiden Auflagen vor dem Einschalten sind danach umgesetzt. **Nicht in Betrieb.**
Auftrag des Betreibers vom 30.12.2026: Probleme des Quellenmotors automatisch an der Ursache beheben, KI-Kosten sparen, Qualität zuerst.

| Aufgabe | Wer | Wann |
| --- | --- | --- |
| Prüfen und per Telegram melden | [Health Watch](health-watch-freigabe-20261212.md) auf Hetzner, ohne KI | halbstündlich, unverändert |
| Neue Befunde erkennen | [`motor-waechter.js`](../../infra/mac/motor-waechter.js) auf dem Mac mini, ohne KI | Minute 17 und 47 |
| Ursache finden und beheben | Claude nach [Auftrag](../../infra/mac/motor-waechter-auftrag.md) | nur bei neuem, noch offenem Technikbefund |
| Gründliche Gesamtprüfung, auch der Morgenbefunde | derselbe eingesperrte Lauf | einmal täglich ab 09:00 Uhr |
| Korrektur abnehmen | zweiter KI-Lauf nach [Abnahmeauftrag](../../infra/mac/motor-waechter-abnahme.md) | vor jedem Pull Request |
| Merge | Betreiber | nach grüner Pflicht-CI |

## Regeln

- **Technische Sperre:** [`motor-waechter-sperre.js`](../../infra/mac/motor-waechter-sperre.js). Die KI arbeitet in einer eigenen Kopie: kein Netz, kein Server, kein GitHub, kein Schlüsselbund, kein Zugriff auf andere Ordner. Jeder Lauf hat einen eigenen Temp-Ordner, der gemeinsame aller Claude-Sitzungen ist gesperrt. Persönliche Claude-Einstellungen gelten nicht. Connectoren sind gesperrt, erlaubt sind nur vier wortgleiche Leseabfragen mit Anzahlen. Lässt sich die Sperre nicht starten, startet auch die KI nicht.
- **Kein Merge:** Das Skript prüft die geänderten Dateien, lässt abnehmen, pusht und öffnet den Pull Request. Änderbar sind nur Fachcode, Tests und Dokumentation. Überwachung, Fehlerklassen, Kosten, Anmeldung, Mandantentrennung, Quellenrechte, Versand, Löschung, Zeitplan und Schalter bleiben auch darin gesperrt. `scheduler.js` ist bewusst änderbar: Dort steht die Quellenauswahl, nicht der Zeitplan.
- **Keine liegende Kopie:** Die Kopie der KI wird nach jedem Lauf gelöscht, Reste eines Absturzes beim nächsten Start. Versteckte Git-Einstellungen darin könnten sonst beim Ansehen Befehle ausführen. Committetes bleibt unter `refs/waechter/<lauf>` erhalten, nicht Committetes geht verloren. **Einen gescheiterten Versuch nur mit `git show refs/waechter/<lauf>` ansehen, nie auschecken:** Er ist ungeprüft.
- **Versuche:** Je Befund ein Versuch. Ein zweiter folgt nur, wenn der Befund zwischendurch weg war. Höchstens zwei in sieben Tagen und drei Reparaturen je Berliner Tag.
- **Altes und Vergangenes:** Der erste Start vermerkt den Altbestand ohne Reparatur. Ein Befund, der schon wieder weg ist, startet keine KI.
- **Kein falsches Grün:** Auf einem unlesbaren, unvollständigen oder über 75 Minuten alten Stand startet keine KI. Beim zweiten Mal kommt eine Meldung. Ein Lauf ohne klares Ergebnis gilt als nicht gelöst. Meldet die KI „nichts gefunden“ oder bricht der Lauf ab und der Befund besteht bei der nächsten Prüfung weiter, geht das aufs Handy. Ein Zustellfehler im Journal gilt nicht als Erholung.
- **Daten:** [`waechter-stand.js`](../../infra/hetzner/waechter-stand.js) ist der einzige Befehl des Wächter-Schlüssels: Befundcodes und Zeitpunkte lesen oder eine von vier festen Meldungen anstoßen.
- **Handy:** [`waechter-meldung.js`](../../scripts/waechter-meldung.js) sendet feste Texte über den Alarmkanal des Health Watch. Nicht Zugestelltes wird bei jedem Lauf erneut versucht.
- **Grenzen:** Mac an und online. Tests mit lokalem Server laufen erst in der CI. Ist der Server selbst nicht erreichbar, erscheint die Meldung zunächst nur auf dem Mac. Mehrere Befunde eines Laufs teilen sich ein Ergebnis.

## Einrichtung

Erledigt am 30.12.2026:

- **Hetzner-Vollzugang:** `ssh -i ~/.ssh/helmut_hetzner root@188.245.70.6`. Der Schlüssel hat ein Passwort im macOS-Schlüsselbund, nach einem Neustart zuerst `ssh-add --apple-load-keychain`. Die erste Ablehnung lag am Schlüsselpasswort auf dem Mac, der Eintrag steht deshalb mehrfach in `authorized_keys`. `helmut-codex` bleibt abgelehnt.
- **Lesezugang:** `/usr/local/lib/helmut-waechter/waechter-stand.js` (root, 0644, SHA256 `b07ba04a…`), Schlüssel `~/.ssh/helmut_waechter` mit `restrict,command=…`. Gegenprobe: Andere Befehle liefern nur den Stand. Vorherige Datei: `/root/.ssh/authorized_keys.vor-waechter`.
- **Claude im Terminal:** 2.1.358 unter `~/.local`, angemeldet mit dem Max-Abo des Betreibers, ohne API-Schlüssel. Der Supabase-Connector ist im KI-Lauf bis auf die Leseabfragen gesperrt.
- **Dateien:** Alle `infra/mac/motor-waechter*` gehören nach `~/Library/Application Support/Helmut-Waechter/`. Nach Änderungen im Repository neu kopieren.
- **Probe aus launchd:** `--probe` las den echten Stand und erkannte sieben Befunde vom 30.12. Ein kleiner KI-Start im Auto-Modus lief ohne Rückfrage.

Offen, jeweils erst nach Zustimmung des Betreibers:

1. Merge und Release von #1901, damit `scripts/waechter-meldung.js` auf dem Server liegt.
2. Hetzner: `helmut-waechter-meldung@.service` nach `/etc/systemd/system/`, `daemon-reload`, neue Fassung von `waechter-stand.js` ablegen, eine Testmeldung senden. Bis dahin liefert der Server auf `melde` nur den Stand, die Meldung bleibt auf dem Mac stehen.
3. Erster echter Lauf unter Beobachtung.
4. Plist nach `~/Library/LaunchAgents/` und `launchctl bootstrap gui/$(id -u) <plist>`. Die ungeplante App-Aufgabe `helmut-quellenmotor-tagespruefung` entfällt dann: Sie lässt sich nicht einsperren.

## Rückweg

`launchctl bootout gui/$(id -u)/de.helmut.motor-waechter`, Plist entfernen, Meldungsdienst und Zeile des Wächter-Schlüssels auf Hetzner entfernen. Der Health Watch bleibt unberührt.

## Prüfung

`node scripts/lokal.js -- node --test scripts/motor-waechter-test.js`: 33/33, mit echtem Git und nachgestelltem Server, GitHub und Claude. Sperre am 30.12.2026 mit echter KI und echter Projektkopie geprüft: Leseabfrage, Projekttests und Commit gingen. Freies SQL, Gmail, Netz, `gh`, Push, SSH-Agent, Schlüsselbund, Git-Einstellungen und fremde Ordner waren gesperrt. Nach der Überarbeitung erneut geprüft: gemeinsamer Temp-Ordner weder lesbar noch beschreibbar, Schlüsselbund mit vorhandenem Testeintrag, Netz und Hauptordner zu, Projekttest 25/25 und Commit möglich. Ein echter Reparaturlauf und eine echte Handy-Meldung fehlen noch.
