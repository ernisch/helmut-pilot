# Motor-Wächter: Skript prüft, KI repariert

**Stand:** 30.12.2026. Gebaut und mit nachgestellten Fällen getestet. **Noch nicht in Betrieb.**
Auftrag des Betreibers vom 30.12.2026: Probleme des Quellenmotors automatisch an der Ursache beheben, KI-Kosten sparen, Qualität zuerst.

| Aufgabe | Wer | Wann |
| --- | --- | --- |
| Prüfen und per Telegram melden | [Health Watch](health-watch-freigabe-20261212.md) auf Hetzner, ohne KI | halbstündlich, unverändert |
| Neue Befunde erkennen | [`motor-waechter.js`](../../infra/mac/motor-waechter.js) auf dem Mac mini, ohne KI | Minute 17 und 47 |
| Ursache finden und beheben | Claude nach [Auftrag](../../infra/mac/motor-waechter-auftrag.md) | nur bei neuem Befund |
| Gründliche Gesamtprüfung | geplante Aufgabe `helmut-quellenmotor-tagespruefung` in der Claude-App | einmal täglich |

Geplante Aufgaben der App starten immer eine KI. Deshalb läuft die Reparatur über ein eigenes Skript.

## Regeln

- **Daten:** [`waechter-stand.js`](../../infra/hetzner/waechter-stand.js) ist der einzige Befehl des Wächter-Schlüssels. Er gibt nur Befundcodes und Zeitpunkte aus.
- **Versuche:** Je Befund ein Versuch. Meldet er „gelöst“ und der Befund kommt binnen sieben Tagen wieder, folgt ein zweiter. Danach nur noch eine Meldung. Höchstens drei Reparaturen je Berliner Tag.
- **Kein falsches Grün:** Ein unlesbarer, unvollständiger oder über 75 Minuten alter Stand wird beim zweiten Mal gemeldet. Ein KI-Lauf ohne klares Ergebnis gilt als nicht gelöst.
- **Rechte:** Es gelten AGENTS.md und CLAUDE.md. SSH ist im KI-Lauf gesperrt.
- **Grenze:** Mac an und online. Meldungen des Wächters erscheinen nur auf dem Mac.

## Einrichtung

Erledigt am 30.12.2026:

- **Hetzner-Vollzugang:** `ssh -i ~/.ssh/helmut_hetzner root@188.245.70.6`. Der Schlüssel hat ein Passwort im macOS-Schlüsselbund, nach einem Neustart zuerst `ssh-add --apple-load-keychain`. Die erste Ablehnung lag am Schlüsselpasswort auf dem Mac, der Eintrag steht deshalb mehrfach in `authorized_keys`. `helmut-codex` bleibt abgelehnt.
- **Lesezugang:** `/usr/local/lib/helmut-waechter/waechter-stand.js` (root, 0644, SHA256 `b07ba04a…`), Schlüssel `~/.ssh/helmut_waechter` mit `restrict,command=…`. Gegenprobe: Andere Befehle liefern nur den Stand. Vorherige Datei: `/root/.ssh/authorized_keys.vor-waechter`.
- **Claude im Terminal:** 2.1.358 unter `~/.local`, angemeldet mit dem Max-Abo des Betreibers, ohne API-Schlüssel. Supabase-Connector verfügbar.
- **Dateien:** `motor-waechter.js` und `motor-waechter-auftrag.md` liegen in `~/Library/Application Support/Helmut-Waechter/`. Nach Änderungen im Repository neu kopieren.
- **Probe aus launchd:** `--probe` las den echten Stand und erkannte sieben Befunde vom 30.12. Ein kleiner KI-Start im Auto-Modus lief ohne Rückfrage.

Offen, erst nach Zustimmung des Betreibers:

1. Erster echter Reparaturlauf unter Beobachtung.
2. Plist nach `~/Library/LaunchAgents/` und `launchctl bootstrap gui/$(id -u) <plist>`. Tagesprüfung täglich nach 09:00 Uhr planen.

## Rückweg

`launchctl bootout gui/$(id -u)/de.helmut.motor-waechter`, Plist entfernen, Tagesprüfung in der App pausieren, Zeile des Wächter-Schlüssels auf Hetzner entfernen. Der Health Watch bleibt unberührt.

## Prüfung

`node scripts/lokal.js -- node --test scripts/motor-waechter-test.js`: 12/12. Der Ablauf ist mit nachgestelltem Server, GitHub und Claude geprüft. Ein launchd-Probelauf am 30.12.2026 las und schrieb über Node auf der externen SSD. Ein echter Reparaturlauf fehlt noch.
