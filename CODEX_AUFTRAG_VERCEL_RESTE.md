# Codex-Auftrag: Vercel-Reste aus Code und Konfiguration entfernen

Stand 15.12.2026. Auftraggeber: Betreiber. Nicht committet; Datei nur zur Übergabe.

## Ziel

Alle verbliebenen Vercel-Verweise in **Code und Konfiguration** von `main` entfernen
oder auf den Hetzner-Betrieb umstellen. Hetzner betreibt seit 14.12.2026 Website, App,
API, Quellenworker und private Lage-/Morgenbriefingdienste. Vercel ist abgelöst und
kein Rückweg (`docs/betrieb/deploy-rollback.md`).

## Grundlage

- Aufräumplan (Inventur, Kategorien, Reihenfolge): Branch
  `claude/vercel-reste-inventur-126164`, Datei
  `docs/betrieb/vercel-reste-aufraeumplan-20261215.md`. Lesen, nicht ungeprüft übernehmen;
  Fundstellen am aktuellen `main` neu mit `git grep -I -i vercel` prüfen.
- Aktive Dokumentation ist bereits umgestellt (PR #1693). Nicht erneut anfassen, außer wo
  eine Codeänderung sie widersprüchlich macht.
- Umschaltplan und Inventar: `docs/betrieb/vercel-abloesung-umstellung-20261214.md`,
  `docs/betrieb/vercel-inventar-20261214.md`.

## Umfang

Betroffen sind: `vercel.json`, `.env.example`, `.gitignore`, `helmut-flags.json`,
`package.json`/`package-lock.json` (`@vercel/functions`), `.github/workflows/*`
(u. a. `briefing-watchdog.yml`, `health-watch.yml` mit Standardziel
`helmut-pilot.vercel.app`), `server.js`, `client.js`, `lib/helmut/*.js`, `scripts/*.js`,
`infra/`.

Je Fundstelle einordnen: (a) toter Code/Datei, (b) Laufzeitabfrage oder
Kompatibilitätspfad (`process.env.VERCEL*`), (c) von CI, Tests oder Hetzner-Release
gelesen, (d) Text/Kommentar.

## Vorgehen

1. Von aktuellem `origin/main` einen eigenen Branch und Worktree anlegen.
2. **Kleine PRs**, Texte getrennt von Logik, Konfiguration getrennt von Code.
   Vorschlag: (1) Texte/Kommentare, (2) toter Zweig in `client.js`, (3) Workflows und
   Standardziel, (4) Laufzeitabfragen mit Tests, (5) `vercel.json` und
   `@vercel/functions`.
3. Bei Laufzeitabfragen und Standardwerten Test mitliefern oder anpassen. Bekannt:
   `invite-smtp-transport-test` und `jobdispatch-vertrag-test` setzen Vercel voraus.
4. Vorher klären (lesend, ohne Secret): ist `HELMUT_CANONICAL_HOST` auf Hetzner gesetzt
   und welcher Standard im Code gilt? Erst danach den Code-Default ändern.
5. Tests nur über `node scripts/lokal.js -- ...`; gezielt mit
   `node scripts/lokal.js -- node scripts/run-offline-tests.js --aendert`.
6. Beide Pflichtchecks am exakten Kopf müssen grün sein. Merge nur nach ausdrücklicher
   Freigabe des Betreibers.

## Verbote und Grenzen

- Keine Cron-Zeiten oder -Reihenfolge ändern.
- Keine Aussagen zu Hetzner erfinden. Beispiel für einen früheren Fehlversuch (PR #1696,
  geschlossen): „Die Cron-Routen werden von den Hetzner-Zeitgebern aufgerufen" war nicht
  belegt; Cron-Routen sind öffentlich gesperrt, Lage/Morgen laufen über private Timer,
  der Quellenworker arbeitet selbständig. Unklares als offen nennen.
- Datenschutztext in `server.js` (Hosting-Auswahl um `hetznerHosting`) nur ändern, wenn
  belegt; Rechtstexte sind freigabepflichtig. Hetzner-AVV, Standort und TOMs sind offen.
- Keine Secrets lesen, ausgeben oder committen. Keine Production-Abfragen, keine
  Deployments, keine Migrationen.
- Datierte historische Belege unter `docs/` und `docs/archive/` nicht ändern.
- Nicht Teil des Auftrags: Stilllegung beim Anbieter (Vercel-Projekte, Token,
  Pro-Vertrag). Das braucht eine eigene Betreiberfreigabe nach der Morgenabnahme vom
  15.12.
- Regeln aus `CLAUDE.md` und `AGENTS.md` gelten (eigener Branch und PR, nie direkt auf
  `main`; PR-Text mit Problem, Änderung, echten Prüfergebnissen, Risiko, Rückweg, Umfang).

## Fertig, wenn

- `git grep -I -i vercel` auf `main` trifft nur noch datierte Belege, bewusst erhaltene
  Historie oder ausdrücklich begründete Ausnahmen (Liste im letzten PR).
- Beide Pflichtchecks grün, Offene-Punkte-Liste (Host, Datenschutztext, Anbieter-Stilllegung)
  im letzten PR benannt.
