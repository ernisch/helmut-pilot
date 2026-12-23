# Umstellung von Node 22 auf Node 26

Stand 23.12.2026. **Vorbereitet, nicht live.** Merge und Hostwechsel brauchen die Freigabe des Betreibers.
Node 22 erhält Updates bis 30.04.2027, Node 26 bis 30.04.2029.

## Geändert auf dem Vorbereitungszweig

- CI und die laufenden Prüf-/Überwachungs-Workflows nutzen Node 26.
- Worker-Image: `node:26-bookworm-slim`.
- Die Hetzner-Installationsskripte akzeptieren Node 22 und 26, damit der Rückweg offen bleibt.

## Geprüft (Linux x64, Node 26.15.1, ohne Production)

- Browser-Smoke: 193 PASS, 0 FAIL.
- Erweiterte Offline-Suiten: 647/687. Unter Node 22.24.0 fallen in derselben Umgebung exakt dieselben
  40 Suiten durch. Ihre Ursache ist nicht untersucht.
- Mac (Apple Silicon): Standardlauf 125/125 mit Node 26.15.1 auf dem Stand `bfee426a`.
- Nicht geprüft: Bau und Lauf des Worker-Images, Datenbanknachweise, der Hetzner-Host.

## Reihenfolge beim Scharfschalten

Der Merge allein hebt **nur** CI und Worker-Image an. App und Briefingdienste laufen mit `/usr/bin/node`
des Hosts und bleiben bis zum Hostwechsel auf 22. Beides deshalb im selben Wartungsfenster erledigen,
außerhalb 06:30–07:35 Berlin, ohne Ausgabesperre und ohne laufende Aktualisierung.

1. Lesend vorprüfen: `node --version`, Paketquelle von Node und root-eigenes `npm` auf dem Host.
2. PR mergen, beide Pflichtchecks grün. Worker-Aktualisierung und Quittung abwarten.
3. Node auf dem Host aus der signierten Distribution auf 26 heben.
4. App und Briefing-Listener neu starten, Erreichbarkeit, Anmeldung und nächste Ausgabe prüfen.

**Rückweg:** Node 22 auf dem Host wieder installieren und Dienste neu starten. Für den Worker den Merge
per Revert zurücknehmen.

## Bewusst unverändert

- Einmal-Workflows mit Zugriff auf Produktion (laut [Hier weitermachen](../WEITERMACHEN.md) abzuschalten).
- `manuelle-quellenpruefung.yml` (eigene feste Versionen).
- AWS-Vorlage `infra/aws/helmut-auftrags-queue.yaml` (`nodejs22.x`).
- `scripts/hetzner-development-environment.py` (festes Archiv 22.23.4 mit Prüfsumme).
