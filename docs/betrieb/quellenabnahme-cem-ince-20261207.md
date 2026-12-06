# Vollständige Quellenabnahme Cem Ince (isolierter Replay) — 07.12.2026

Stand: 07.12.2026, Berlin. Reproduzierbarer, rein lokaler Replay ohne Netz-,
Datenbank- oder Modellzugriff. **Kein Produktionsnachweis.** Ergänzt
[Pflichtquellen-Abnahme 06.12.](pflichtquellen-abnahme-20261206.md)
(18 `teilweise`-Quellen) und die [Pilotabnahme 04.12.](pilotabnahme-20261204.md)
(21 Quellenlücken).

## Zweck

Der frühere Replay belegte nur **3 Pflichtquellen / 5 synthetische Dokumente**
und lief nicht durch alle Zeitfenster bis zur Kundenausgabe. Dieser Lauf
erweitert die Abnahme auf **alle Planquellen des Tages** und den **vollen
Softwareweg bis zur ausgelieferten Kundenausgabe** — mit virtueller Uhr,
echten Handlern/Pfaden und ehrlicher PASS/FAIL/UNKNOWN-Klassifikation je
Pflichtquelle.

## Warum „3 Pflichtquellen" korrekt ist

Maßgeblich ist der Codevertrag, nicht eine geratene Zahl: Der Morgenpflicht-
Abgleich (`lib/helmut/quellen-versorgungsstand.js`) zählt genau die Abrufe mit
`morgenbriefingFrist`. Für Cem Ince ergibt das **geplant 3 / bestätigt 3 /
geliefert 3**. Das sind:

| Pflichtquelle | Rolle |
| --- | --- |
| `bundestag` | amtlicher HIB-Feed (Arbeit/Soziales) |
| `bmas` | Bundesministerium für Arbeit und Soziales |
| `bundesregierung` | Bundesregierung |

Diese 3 sind **nicht** gleichzusetzen mit den 18 `teilweise`-Quellen vom 06.12.
oder den 21 Quellenlücken der Pilotabnahme vom 04.12. Der Replay bewertet
zusätzlich **alle 147 Planquellen** des Tages (148 `source_fetch`-Aufträge),
damit jede Versorgungslücke sichtbar wird.

## Methodik (reproduzierbar, isoliert)

- **Virtuelle Uhr über alle Zeitfenster:** Plan (ganztags) → `source_fetch` →
  `document_understanding` → `mandate_projection` bis 23:59 UTC; Versorgung am
  Redaktionsschluss (05:45 UTC); Lage + Cache; Kundenausgabe um 06:32 UTC.
- **Echte Handler/Pfade:** `scheduler`, `planeArbeit`, `crawlAllSources`,
  `persistRohdokumente`, `eagerUnderstanding`, `buildLageBriefing`,
  `tagespaket-auslieferung`. Queue/Speicher/Modell sind vorhandene **Doubles**
  der bestehenden Testinfrastruktur (`scripts/fixtures/morgen-reparatur-replay`).
- **Zulässige echte Originale nur aus Repo-Fixtures:** `bundestag` nutzt das
  echte HIB-Original (`scripts/fixtures/quelleninhalt-20261107/hib.xml`,
  `kurzmeldungen-1231790`), `dgb` das echte DGB-Original. Kein Live-Abruf.
- **Kein Netz, kein DB, kein Modell:** `fetch`/`http.request`/`supabaseRequest`/
  `requestStructuredJson` sind auf `fail` gesetzt; nachgewiesen
  `echteModellaufrufe:0`, `externesNetz:0`, `datenbank:"Doubles, kein PostgreSQL-PASS"`.

## Abnahme je Pflichtquelle

| Pflichtquelle | Ergebnis | Herkunft | Begründung |
| --- | --- | --- | --- |
| `bundestag` | **PASS** | echt-hib | Echtes Original; voller Softwareweg bis Kundenausgabe (nur Replay) |
| `bmas` | **UNKNOWN** | synthetisch | Kein reales RSS-Original im Repo; Inhalt deklariert synthetisch, nur Softwareweg belegt |
| `bundesregierung` | **UNKNOWN** | synthetisch | Kein reales RSS-Original im Repo; Inhalt deklariert synthetisch, nur Softwareweg belegt |

**FAIL: keiner** (`softwareFail: []`). Kein Inhalt ging durch einen
Softwarefehler verloren.

> `PASS` bei `bundestag` belegt ausschließlich den **Softwareweg** in isolierter
> Umgebung — **keinen** Produktionsabruf, keine Live-Analyse und keine echte
> Kundenauslieferung. `bmas`/`bundesregierung` sind bewusst **UNKNOWN**, weil
> kein reales Original vorliegt; sie dürfen **nie** als PASS oder
> Produktionsbeleg ausgegeben werden.

## Vollständige Quellenbilanz

- **Planquellen:** 147 · **source_fetch-Aufträge:** 148.
- **`source_fetch`-Status:** 4 `erledigt` · 144 `fehlgeschlagen`.
- **Belegarten:** `rohfassungen: 4`.
- **Gruppen über alle Quellen:** `UNKNOWN: 145` · `PASS: 2`.
- **Echte Originale:** `bundestag`, `dgb` (DGB nicht Morgenpflicht, dient als
  zweiter echter Softwareweg-Beleg).
- **Synthetisch:** `bmas`, `bundesregierung`.
- **Kundenausgabe:** `vollstaendig: true`, `quittungGebunden: true`,
  **2 Lage-Absätze**, 4 Wissensobjekte, 1 Lage-Bauaufruf, 4 Verstehens-Doubles.

## Lückenklassifikation (Software / extern / Berechtigung)

| Klasse | Anzahl | Bedeutung |
| --- | --- | --- |
| **Softwarefehler (FAIL)** | **0** | Kein belegter Softwarefehler; kein Inhalt scheiterte am Code |
| **Externe Quellenlücke** | **143** | Kein lokales Original im isolierten Replay (`kein-lokales-original`); Quelle bleibt **UNKNOWN/extern**, kein Softwarefehler |
| **Fehlendes reales Original** | **2** | `bmas`, `bundesregierung`: Inhalt synthetisch → **UNKNOWN (Inhalt)** |
| **Fehlende Berechtigung** | **0** | Keine Berechtigungssperre im Replay wirksam |

Die 143 `fehlgeschlagen`-Aufträge sind **kein** Softwarefehler: Der Crawl wirft
bei fehlendem Original (`scalable-pipeline.js` → `throw new Error(ergebnis.error)`).
Im Isolationskontext ist das erwartbar und wird korrekt als externe Lücke
gewertet.

## Ehrliche Grenzen

- **Kein PostgreSQL-PASS:** Queue/Speicher sind Doubles; echte DB-Operationen
  sind nicht abgedeckt.
- **Kein Produktions-, Netz- oder Modellnachweis**, keine Kosten (0 echte
  Modellaufrufe), keine Budgetänderung.
- **`fachlicheAbnahme: offen`:** Die fachliche Textqualität der synthetischen
  Inhalte ist nicht abgenommen.
- Eine Simulation ist **kein** Produktionsnachweis.

## Reproduktion

```
node scripts/lokal.js scripts/quellenabnahme-cem-ince-replay.js
```

Nur über `scripts/lokal.js` (setzt `HELMUT_LOKALER_SCHUTZ`, Netzschutz,
`HELMUT_SOURCE_MODE=off`). Erwartetes Ergebnis: `ergebnis=bestanden`,
`FAIL-software: []`, `bundestag=PASS`, `bmas`/`bundesregierung=UNKNOWN`.

Bestehender Replay unverändert grün:
`node scripts/lokal.js scripts/morgen-reparatur-replay-test.js` (7 Gruppen,
`synthetischeFassungen:5`, `fachlicheAbnahme:"offen"`).

## Nächster echter Beleg

`bmas`/`bundesregierung` auf **PASS** heben nur mit einem **zulässigen realen
RSS-Original** (Repo-Fixture oder belegter Produktionsabruf mit Quittung).
Bis dahin bleiben beide **UNKNOWN**. Der Produktionsweg selbst ist separat über
die reale Versorgung/Quittung zu belegen, nicht über diesen Replay.
