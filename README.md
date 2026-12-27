# HELMUT

HELMUT ist ein politischer KI Stabschef für Abgeordnete. Er bereitet belegte politische Quellen für **Lage**, **Radar**, **Briefing** und **Büro** auf. Ziel ist ein brauchbares Morgenbriefing, zunächst für 1 Pilotmandat und später für bis zu 100 Mandate.

**Weiterarbeiten? Start: [Hier weitermachen](docs/WEITERMACHEN.md).**

## Kurze Einarbeitung

1. [AGENTS.md](AGENTS.md) und [CLAUDE.md](CLAUDE.md) — Arbeitsweise, Schutzregeln, Tests und Freigaben.
2. [START_HERE.md](docs/START_HERE.md) — Produkt und Zielgruppe in fünf Minuten.
3. [ARCHITECTURE.md](docs/ARCHITECTURE.md) — Systemkarte, Quellen-/Kundenaufnahme, Pakettypen, Ersatzwege und [Code→Test](docs/ARCHITECTURE.md#code-und-kanonische-tests).
4. [CURRENT_STATE.md](docs/CURRENT_STATE.md) — belegter Live-, Sicherungs- und Datenbankstand.

## Betrieb und Entwicklung

- **Hetzner:** Website (`www.mithelmut.de`), App/API (`app.mithelmut.de`),
  Quellenworker und getrennte private Lage- und Morgenbriefingdienste.
- **Supabase:** Datenbank, Anmeldung und Sicherung. **Azure OpenAI:** KI-Verarbeitung.
  **Dogado:** Domains. **GitHub:** Code und Pflichtprüfungen.

Entwicklung läuft lokal. Der freigegebene `main`-Commit wird im nächsten
freien Hetzner-Updatefenster für die betroffenen Laufzeitkomponenten übernommen.

## Dokumentation

| Thema | Quelle |
| --- | --- |
| Nachweis der Hetzner Umschaltung am 23.11. | [Produktionsbeleg](docs/betrieb/hetzner-live-20261123.md) |
| Release, Betrieb und Rückweg auf Hetzner | [Hetzner Rückweg](docs/betrieb/deploy-rollback.md), [Release Automatik](docs/betrieb/hetzner-release-automatik-20261214.md) |
| Quellenworker, Bereitschaft und Updates | [Hetzner Quellenworker](docs/betrieb/hetzner-quellenworker.md) |
| Sicherung, belegter Offline-Restore und offener produktiver Wiederanlauf | [Backup-/Restore-Runbook](docs/betrieb/backup-restore-runbook.md) |
| Fehlerquarantäne, Heartbeat und Teilfassungen | [Fehlertoleranz](docs/betrieb/helmut-fehlertoleranz-abnahme.md) |
