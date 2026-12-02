# Landtag: was ein Bundesland braucht (Playbook, Stand 30.11.2026)

Ziel: Landtagsabgeordnete bedienen, ohne den Bundestag umzubauen. Die Engine kann es
bereits: Profile mit `politische_ebene = Landtag` und `bundesland` erzeugen Landtags-,
Regional- und Ausschussrecherchen (`scheduler.mandateNewsSources`). Was fehlt, sind zwei
Bausteine **je Bundesland** – additiv, nicht als Umbau.

## 1 · Zwei Bausteine je Land

| Baustein | Zweck | Warum |
|---|---|---|
| **Amtliche Quellen** (Landtag, Landesregierung, Ministerien) | belegte Aussagen und Papiere | Nachrichten allein belegen keine parlamentarische Lage |
| **Landtagsparlamentsdaten** (Drucksachen, Ausschüsse, Tagesordnungen, Termine) | Tagesanlass, Fristen, „Sofort reagieren" | derselbe Mechanismus wie `bt-termine-*` beim Bundestag |

Der zweite Baustein ist der entscheidende: Ohne Landtags-Termine bleibt die Lage dort
genauso leer wie derzeit beim Bundestag.

## 2 · Erste Marktetappe: Berlin und Brandenburg

Am 30.11.2026 rein lesend geprüft (HTTP-Status, Titel):

| Quelle | URL | Status |
|---|---|---|
| Landtag Brandenburg | https://www.landtag.brandenburg.de | **200**, 11 RSS-Hinweise |
| Landesregierung Brandenburg | https://www.brandenburg.de | **200** |
| MASGF Brandenburg | https://masgf.brandenburg.de | **200** (leitet auf masgz.brandenburg.de) |
| Abgeordnetenhaus Berlin | https://www.parlament-berlin.de | **200** |
| Berliner Senat / Senatsverwaltungen | https://www.berlin.de/… | **403** (blockt den Server-Agenten) |
| Landtag NRW (Vergleich) | https://www.landtag.nrw.de | 200 |
| Landtag BW (Vergleich) | https://www.landtag-bw.de | 200 |

**Konsequenz Berlin:** `berlin.de` liefert 403. Die Berliner Quellen brauchen entweder
einen freigegebenen Zugangsweg (robots/Nutzungsbedingungen, eigener Agent) oder einen
Ersatzpfad (Pressemitteilungen über RSS, sofern vorhanden). Brandenburg ist offen und
hat bereits RSS-Hinweise.

## 3 · Reihenfolge für den Start

1. **Brandenburg zuerst** (offen, RSS vorhanden): Landtag, Landesregierung, MASGF.
2. **Berlin danach**: Zugangsweg klären (403), dann Parlament + Senatsverwaltungen.
3. Je Land: ein fiktives oder echtes Profil, Zulassung, Budgetfreigabe.
4. Landtags-Terminquellen analog `bt-termine-*` prüfen (Tagesordnungen der Ausschüsse).

## 4 · Was **nicht** nötig ist

Kein Umbau von Warteschlange, Gelddeckel, Doppelungsfilter, Briefingvertrag oder Radar.
Landtag nutzt dieselbe Pipeline; nur Quellen, Parlamentsdaten und Profile kommen hinzu.

## 4a · Stand 30.11.2026 — geprüft, nichts aktiviert

Vier Belege liegen in `docs/betrieb/`; **keine Quelle ist aktiviert, kein Katalog geändert**:

| Dokument | Inhalt |
|---|---|
| `brandenburg-quellenpruefung-20261130.md` | Brandenburg: parldok per robots gesperrt; nur Titel-Feeds; rbb24 nur nicht-kommerziell |
| `berlin-quellenpruefung-20261130.md` | Berlin: PARDOK-**API** nutzbar (Volltext), Lizenz `dl-de/by-2-0` (gewerblich erlaubt); `berlin.de`-RSS mit `?page=1…6` + Pfadfilter `sen/`/`rbmskzl/` |
| `berlin-pardok-api-vorbereitung-20261130.md` | Teil A (Parlamentsdaten über die API) — **Code vorbereitet, nicht aktiviert**; vier Wege im Seed, alle `needs_review`/`manual` |
| `berlin-lpd-feed-umstellung-20261130.md` | Teil B (Regierungspresse) — Vorlage, **geparkt** |

**Offen:** Antrag auf eigenen API-Schlüssel bei `opendata@parlament-berlin.de` ist verschickt
(Testschlüssel endet 31.12.2026). Getesteter, aber **inaktiver** Code liegt auf `main`
(Teil A: `berlin-pardok-api.js`, Dispatch, inkrementeller Abruf) und auf dem Branch
`codex/berlin-lpd-feed-20261130` (Teil B). Ohne Schlüssel startet kein Abruf.

**Gesperrt bleiben:** `berlin.de` liefert heute 200 (das Playbook nennt 403 – nicht reproduzierbar),
`parlamentsdokumentation.brandenburg.de` verbietet den Abruf per robots, `maz-online.de` antwortet 403.
Diese Sperren werden nicht umgangen.

## 5 · Offene Entscheidungen

* Start mit Brandenburg (empfohlen) oder Berlin zuerst?
* Zugangsweg für `berlin.de` (403) – freigegebener Agent oder RSS-Ersatz?
* Budget/Zulassung für die ersten Landtagsprofile.
