# Begrenzter Betriebszugang `codex` (08.12.2026) — vorbereitet, nicht eingerichtet

Zweck: Worker-Betrieb (Status, Logs, Neustart, Zulassungsliste) ohne Passwort-Hin-und-Her, **ohne** Root,
Docker-Gruppe oder freie Shell. Ergänzt [codex-hetzner-zugang-20261128.md](codex-hetzner-zugang-20261128.md):
`codex` bleibt ohne Passwort, ohne Docker-Rechte, ohne Worker-Env-Lesezugriff.

## Was erlaubt wird (nur diese vier Aufrufe, per `sudo -n`)
`helmut-betrieb.py status | logs | restart-worker | set-zulassung '<json>'` — Quelle: `infra/hetzner/helmut-betrieb.py`,
Regeln: `helmut-betrieb.sudoers`. `set-zulassung` ändert **nur** `HELMUT_BETRIEBSZULASSUNG_JSON`, verlangt exakt
Version 1, sortierte eindeutige Kennungen und den **unveränderten** bestehenden Vertragshash; legt vorher
`worker.env.bak-<Zeitstempel>` an. Alles andere (Secrets, Kosten, Vertrag, Cron, Flags, Migrationen) bleibt freigabepflichtig.
Test: `python3 -I -B infra/hetzner/helmut-betrieb-test.py` (offline, 5 Fälle grün; nicht in der CI eingehängt).

## Einrichtung (einmalig, als root auf dem Server; Freigabe des Betreibers)
Dateien vom Mac übertragen (Passwort/Schlüssel des Betreibers), dann auf dem Server:
```
install -d -m 0755 /usr/local/lib/helmut-betrieb
install -m 0755 -o root -g root helmut-betrieb.py /usr/local/lib/helmut-betrieb/
install -m 0440 -o root -g root helmut-betrieb.sudoers /etc/sudoers.d/helmut-betrieb
visudo -cf /etc/sudoers.d/helmut-betrieb
sudo -u codex sudo -n /usr/local/lib/helmut-betrieb/helmut-betrieb.py status
```
## Rückweg
`rm /etc/sudoers.d/helmut-betrieb /usr/local/lib/helmut-betrieb/helmut-betrieb.py`

## Grenzen
Der Aufruf `set-zulassung *` nimmt ein Argument; `sudo` erlaubt dadurch kein weiteres Skript. Der Worker-Neustart
nutzt `--force-recreate` im Verzeichnis `/root/helmut-pilot`. Die vorhandene `deploy.lock` wird nicht verwendet.
