# Reale Quellenabnahme in Production, rein lesend — 07.12.2026

Stand: 07.12.2026, ca. 01:10 Berlin (00:10 UTC). **Rein lesend**, ohne Schreib-,
DDL-, RPC- oder Modellaufruf. Ergänzt den [isolierten Replay vom 07.12.](quellenabnahme-pilotmandat-20261207.md)
und die [Pflichtquellen-Abnahme 06.12.](pflichtquellen-abnahme-20261206.md).

## Zweck und Grenze

Der Replay belegt den Softwareweg isoliert, aber **keinen** Produktionsabruf.
Dieser Schritt prüft den **echten** Quellenbetrieb in Production nur lesend:
Kommt die Versorgung wirklich durch, und liegen für die drei Pflichtquellen
reale Originale vor? Es wird nichts verändert, nichts deployt und kein Modell
aufgerufen. **Kein Produktions-Deployment während der laufenden Quellen-
verarbeitung.**

## Nachweis der Nur-Lesen-Verbindung

- Verbundene Supabase-Tools, Projekt `ddckuvvpcytqbyfmbvie`, `ACTIVE_HEALTHY`.
- `select current_database(), current_setting('transaction_read_only');`
  lieferte `postgres` und `on` (Nur-Lesen aktiv).
- Alle Abfragen gezielt, aggregiert und mit `LIMIT`; keine `jsonb_pretty`,
  kein `SELECT *` auf grossen Tabellen, keine vollständigen JSON-Blobs.

## Warteschlange und Betrieb (Snapshot 00:10 UTC)

| Kennzahl | Wert |
| --- | --- |
| `helmut_jobs` `erledigt` | 29.309 |
| `helmut_jobs` `fehlgeschlagen` | 6.407 |
| `helmut_jobs` `wartend` | 1.123 |
| davon `laeuft` / aktive Lease | 0 / 0 |
| fällig (`due_at <= now`) | 102 |

Letzte `process_runs` (6 h): `warteschlange-crawl` auf `hetzner-de` jeweils
`success` (00:00 UTC: 28 verarbeitet, 0 Fehler; 23:45/23:30/23:15/23:00:
3/3/2/5 verarbeitet, 0 Fehler). `quellen-abdeckung` jeweils `partial`
(bekannter Teilversorgungszustand, **kein** neuer Fehler).

## Heute (UTC 07.12.) bis 00:10

| Auftragstyp | Status | Anzahl |
| --- | --- | --- |
| `source_fetch` | `erledigt` | 28 (00:00-Lauf) |
| `source_fetch` | `wartend` | 165 |
| `document_understanding` | `wartend` | 9 |
| `mandate_projection` | `wartend` | 1 |

Kein `source_fetch`-Fehlschlag heute. Neue Rohdokumente (`main-rohstand-*`):
**0** heute; letzte Neuschreibung 2026-12-06 23:45:14 UTC. In den letzten 24 h
**555** neue Rohdokumente (Bestand 17.541). Das 00:00-Uhr-Fenster brachte keine
neuen Dokumente (keine neuen Veröffentlichungen bzw. Dublettenfilter) — das ist
**kein** Fehler.

## Die drei Pflichtquellen real in Production

`source_fetch` der letzten 48 h, je Pflichtquelle `erledigt` (0 Fehlschläge):

| Pflichtquelle | Abrufe (48 h) | letzte Änderung (UTC) | reale Originale gesamt | letzte Neuschreibung |
| --- | --- | --- | --- | --- |
| `bundestag` | 2 | 2026-12-07 00:01 | 389 | 2026-12-05 00:01 |
| `bmas` | 2 | 2026-12-07 00:01 | 60 | 2026-12-03 00:01 |
| `bundesregierung` | 2 | 2026-12-07 00:03 | 160 | 2026-12-05 00:01 |

Beispielhafte reale Originale (nur Metadaten, gekürzt):

- `bundesregierung`: „Stärkung der Cybersicherheit", 2026-12-03T08:00Z,
  `https://www.bundesregierung.de/breg-de/aktuelles/staerkung-cybersicherheit-24325`
- `bmas`: „Bewerbungsstart für den Bundesteilhabepreis 2027", 2026-11-30T09:00Z,
  `https://www.bmas.de/DE/Service/Presse/Pressemitteilungen/2026/bewerbungsstart-bu…`

## Einordnung (ehrlich)

- **Produktionsversorgung funktioniert:** Für alle drei Pflichtquellen liegen
  reale Originale in Production (389 / 60 / 160).
- **Replay-UNKNOWN ist eine Fixture-Lücke, keine Versorgungslücke:** `bmas` und
  `bundesregierung` sind im Replay nur deshalb `UNKNOWN`, weil im Repo kein
  reales RSS-Original liegt. In Production sind sie real vorhanden.
- **Keine neuen Originale in 48 h:** In den letzten 48 h kamen für die drei
  Quellen keine neuen Rohdokumente hinzu (die Abrufe liefen `erledigt`). Das ist
  bei fehlenden Neuveröffentlichungen erwartbar und kein Fehler.
- **Morgenpaket noch offen:** Redaktionsschluss/Lage/Paket liegen bei
  05:45/06:45/07:10–07:20 Berlin (04:45/05:45/06:10–06:20 UTC) und waren zum
  Messzeitpunkt **nicht fällig**. Der reale Auslieferungsnachweis der
  Kundenausgabe bleibt offen.

## Offene Punkte

- Reale Kundenausgabe (Morgenpaket) nach 07:20 Berlin separat rein lesend prüfen.
- `bmas`/`bundesregierung` im Replay auf `PASS` heben nur mit zulässigem realen
  Original (Repo-Fixture) — Production-Originale werden **nicht** ungeprüft ins
  Repo übernommen.
- Der Abnahme-PR #1539 wird **nicht** während der laufenden Quellenverarbeitung
  gemergt, weil sein Skript einen Production-Build auslösen würde. Diese
  read-only Abnahme ist der sichere Zwischenschritt.
