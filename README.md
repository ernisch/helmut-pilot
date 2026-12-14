# HELMUT

HELMUT ist ein politischer KI Stabschef für Abgeordnete. Er bereitet belegte politische Quellen für **Lage**, **Radar**, **Briefing** und **Büro** auf. Ziel ist ein brauchbares Morgenbriefing, zunächst für 1 Pilotmandat und später für bis zu 100 Mandate.

## Aktuelle Systemarchitektur (seit 14.12.2026)

- **Hetzner Cloud:** Öffentliche Website (`www.mithelmut.de`, statisch), Webapp und API (`app.mithelmut.de`), der Docker Quellenworker sowie getrennte private Lage- und Morgenbriefingdienste mit eigenen Timern. App und Ausgabedienste haben getrennte Laufzeitidentitäten und geschützte Umgebungen. Der Quellenworker prüft alle 15 Minuten sein Quellenfenster und übernimmt Quellenabrufe, PDF Verarbeitung, Queue Arbeit und zugehörige Azure OpenAI Aufrufe.
- **Supabase Production:** PostgreSQL und Auth mit `helmut_jobs`, `process_runs`, `helmut_store` und `helmut_quellen_dlq`; gemeinsamer Zustand für Worker, App und Briefingdienste, dazu Datensicherung.
- **Azure OpenAI:** Modellverarbeitung gemäß kontrolliertem Kosten und Zulassungsvertrag.
- **Dogado:** Domains und DNS. **GitHub:** Code und CI mit den beiden Pflichtchecks.

**Vercel ist abgelöst:** Es gibt keine aktive Vercel Infrastruktur, keinen Vercel Cron und keinen regulären Rückweg dorthin. Der Rückweg ist ausschließlich der [Hetzner Rückweg](docs/betrieb/deploy-rollback.md). Frühere Dokumente, die Vercel als Betriebsplattform beschreiben, sind historische Nachweise und keine Arbeitsanweisung.

Hostingwechsel: [#1685](https://github.com/ernisch/helmut-pilot/pull/1685), [Umschaltplan](docs/betrieb/vercel-abloesung-umstellung-20261214.md). Der erste reguläre Morgenlauf nach der Umstellung (15.12.) ist laut [Aktuellem Status](docs/CURRENT_STATE.md) noch offen. Die Quellenverarbeitung auf Hetzner ist seit 23.11.2026 durch Produktionsquittungen belegt ([Beleg](docs/betrieb/hetzner-live-20261123.md)); vollständige Quellenabdeckung und Morgenbriefing sind weiter nur mit aktuellen Quittungen zu behaupten. Bestehende Quoten, fachliche Zeitgrenzen, Quellenrechte, Mandantentrennung und Kostenkontrollen gelten unverändert.

## Dokumentation

| Thema | Quelle |
| --- | --- |
| Technische Systemkarte und aktueller Ablauf | [Architektur](docs/ARCHITECTURE.md) |
| Tatsächlicher Betrieb, Abnahmen und offene Punkte | [Aktueller Status](docs/CURRENT_STATE.md) |
| Nachweis der Hetzner Umschaltung am 23.11. | [Produktionsbeleg](docs/betrieb/hetzner-live-20261123.md) |
| Release, Betrieb und Rückweg auf Hetzner | [Hetzner Rückweg](docs/betrieb/deploy-rollback.md), [Release Automatik](docs/betrieb/hetzner-release-automatik-20261214.md) |
| Quellenworker, Bereitschaft und Updates | [Hetzner Quellenworker](docs/betrieb/hetzner-quellenworker.md) |
| Fehlerquarantäne, Heartbeat und Teilfassungen | [Fehlertoleranz](docs/betrieb/helmut-fehlertoleranz-abnahme.md) |
| Entwicklungsvorgaben und Freigaben | [AGENTS.md](AGENTS.md), [CLAUDE.md](CLAUDE.md) |
| Produkt und Zielgruppen | [START_HERE.md](docs/START_HERE.md) |

**Wichtig:** Architektur und gewünschter Sollzustand ersetzen keine aktuellen Produktionsbelege. Ältere Dokumente mit Vercel Abläufen (Env, Redeploy, Cron, Instant Rollback) sind historisch und nicht mehr der Normalweg.
