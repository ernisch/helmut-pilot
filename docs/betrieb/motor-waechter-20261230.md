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

## Einrichtung (offen)

1. Vollzugang zu Hetzner: `helmut-codex` und root mit `helmut_hetzner` wurden am 30.12.2026 abgelehnt. Der Betreiber trägt den öffentlichen Schlüssel ein.
2. `waechter-stand.js` nach `/usr/local/lib/helmut-waechter/` legen (root, 0644). Eigenes Schlüsselpaar `~/.ssh/helmut_waechter` erzeugen, in `/root/.ssh/authorized_keys` mit
   `restrict,command="/usr/bin/node /usr/local/lib/helmut-waechter/waechter-stand.js"` eintragen.
3. Claude im Terminal anmelden (Betreiber): `claude auth login`. Version 2.1.358 ist unter `~/.local` installiert. Abrechnung und Datenbankzugang im Terminallauf danach prüfen.
4. `motor-waechter.js` und `motor-waechter-auftrag.md` nach `~/Library/Application Support/Helmut-Waechter/` kopieren, mit `node motor-waechter.js --probe` prüfen (startet keine KI, speichert nichts).
5. Nach Zustimmung des Betreibers zum Probelauf: Plist nach `~/Library/LaunchAgents/` und `launchctl bootstrap gui/$(id -u) <plist>`. Tagesprüfung täglich nach 09:00 Uhr planen.

## Rückweg

`launchctl bootout gui/$(id -u)/de.helmut.motor-waechter`, Plist entfernen, Tagesprüfung in der App pausieren, Zeile des Wächter-Schlüssels auf Hetzner entfernen. Der Health Watch bleibt unberührt.

## Prüfung

`node scripts/lokal.js -- node --test scripts/motor-waechter-test.js`: 12/12. Der Ablauf ist mit nachgestelltem Server, GitHub und Claude geprüft. Ein launchd-Probelauf am 30.12.2026 las und schrieb über Node auf der externen SSD. Ein echter KI-Lauf fehlt noch.
