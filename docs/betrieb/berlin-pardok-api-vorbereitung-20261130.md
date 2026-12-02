# Berlin Teil A: PARDOK-API statt gesperrter XML-Datei (Vorbereitung, 30.11.2026)

**Status: CODE VORBEREITET, NICHTS AKTIVIERT.** Grundlage:
`berlin-quellenpruefung-20261130.md` (Abrufe 30.11.2026) und der API-Antrag
`berlin-pardok-apikey-anfrage-20261130.md`. Alle vier Wege stehen im Seed auf
`status = needs_review` und `activation_mode = manual`; es gibt **keine Katalogzeile in der
datenbank**, die die API aufruft. Ohne persönlichen Schlüssel startet kein Abruf.

## 1 · Ausgangslage (belegt)

| | heute |
|---|---|
| Weg | `rp-be-plenum`, `method = structured_download` |
| Adresse | `https://www.parlament-berlin.de/opendata/pardok-wp19.xml` |
| robots.txt dieses Hosts | **`Disallow: /opendata/`** — der Abruf ist untersagt |
| Datei | 19. Wahlperiode; Berlin ist seit 29.10.2026 in der **20.** |
| Dispatch | `pardok-dispatch.js` hält `items: []` in **jedem** Modus |
| Ergebnis | **0 Dokumente** für plenum, drucksachen, schriftliche_anfragen, gesetzgebung |

Die vier Pflichtklassen sind heute **formal vorbereitet, real ohne Lieferung**.

## 2 · Zielbild

Ein Weg, fünf Endpunkte, Volltext:

| Endpunkt | deckt |
|---|---|
| `/api/v1/drucksache` | Drucksachen (Volltext via `f.volltext_anzeigen=true`) |
| `/api/v1/plenarprotokoll` | Plenum |
| `/api/v1/ausschussprotokolle` | Ausschüsse |
| `/api/v1/vorgang` | Gesetzgebung, Vorgangsbezüge, Beratungsstand |
| `/api/v1/aktivitaet` | Aktivitäten (Reden, Anfragen) |

Belegt am 30.11.2026: HTTP 200, WP 20, `numFound` 113 Drucksachen / 59 Plenarprotokolle /
20 Ausschussprotokolle, Volltext in der Antwort enthalten.

**Der Weg bleibt `rp-be-plenum`** (er trägt bereits `covers` für die vier Klassen). Geändert
werden nur `method` und `url`.

## 3 · Technik (Leitplanken aus dem B-Projekt)

1. **`method` muss ein DB-Wert sein:** `supabase/migrations/20260713_source_architecture.sql:94`
   erlaubt nur `rss`, **`api`**, `html`, `googlenews_search`, `structured_download`. Also
   `method = 'api'`; der Dispatch-Name (`berlin_pardok_api`) lebt **nur** in `source-mode.js`
   nach dem Muster `BERLIN_SENATSQUELLEN`.
2. **Schlüssel niemals im Repo:** nur aus der Umgebung (`X-API-Key`), Vorgabe wie bei allen
   anderen Anbietern. Fehlt der Schlüssel → fail closed, kein anonymer Rückfall.
3. **Inkrementell statt Vollabzug:** `f.aktualisiert.start` + `cursor`; kein 48-MB-Abzug mehr.
4. **Wahlperiode als Filter, nicht im Pfad:** `f.wahlperiode=20` — der Pfad bleibt stabil.

## 4 · Recht (belegt)

- **Datenlizenz Deutschland – Namensnennung 2.0** (`dl-de/by-2-0`), Stand 07.09.2026;
  kommerzielle Nutzung ausdrücklich erlaubt.
- **Quellenvermerk Pflicht:** „Parlamentsdokumentation, Abgeordnetenhaus von Berlin",
  Lizenzkürzel + Link, Datensatz-URI, Änderungshinweis.
- **Amtliche PDFs** sind „amtliche Werke" und dürfen inhaltlich **nicht verändert** werden
  (§ 5 Abs. 2 i. V. m. § 62 Abs. 1 UrhG); Zusammenfassungen müssen als solche erkennbar sein.
- **Zweckbindung:** nur wahrheitsgetreue Information über das Parlamentsgeschehen.

## 5 · Auswirkung auf das Projekt (gemessen, nicht geschätzt)

**16 Testdateien** nennen heute `rp-be-plenum` oder `pardok-wp19` — darunter
`berlin-neutralitaet-test` (4), `berlin-aktivierung-test` (4), `berlin-e2e-vertrag-test` (3),
`shadow-ingest-test` (3), `source-mode-test` (3), `landesparser-klassen-test` (3).

Erwartete Folgen:
- Die Aussage „2 direkte Primärquellen (Open-Data)" wird zu **1** (Berlin-API) + Brandenburg.
- `rp-be-plenum` liefert künftig **Inhalte** statt 0 — Zählungen „7 Klassen ohne Weg" sinken.
- `_covers` der vier Klassen bleibt unverändert (gleicher Weg).
- `pardok-dispatch.js` und `pardok-parser.js` werden **nicht gelöscht** (Brandenburg nutzt den
  Parser weiter); der Berlin-Dispatch bleibt als dokumentierter Altweg erhalten.

## 6 · Reihenfolge

1. Schlüssel vorhanden (Antrag läuft, Frist Ende Dezember).
2. `lib/helmut/berlin-pardok-api.js` (Leser, ohne Netz: Eingabe = JSON) + Offline-Tests.
3. `source-mode.js` + `crawler.js`: Dispatch `berlin_pardok_api` — **inaktiv**.
4. Katalog + Aktivierung + betroffene Tests **gemeinsam** umstellen (ein PR).
5. DB-Zeile `rp-be-plenum` (`method`, `url`) — **eigener, freigegebener Schritt**.
6. Erst danach Attribution im Ausgabepfad scharf schalten.

## 7 · Rückweg

`rp-be-plenum` zurück auf `structured_download` + alte Adresse, `status = needs_review`,
`activation_mode = manual`. Kein Datenverlust: der alte Weg lieferte 0 Dokumente, es gibt
nichts zu bereinigen.

## 8 · Umsetzungsstand Leser (30.11.2026)

**Gebaut und geprüft, nicht aktiviert:**

- `lib/helmut/berlin-pardok-api.js` — prüft die API-Antwort streng (Host/Pfad, HTTP 200,
  Hülle `numFound/cursor/documents`, Kennung, Datum `JJJJ.MM.TT`, PDF nur auf dem PARDOK-Host,
  keine doppelten Kennungen, höchstens 100 Dokumente). Enthält `quellenvermerk()` für
  `dl-de/by-2-0`. Kein Netz, kein Schlüssel im Modul.
- `scripts/berlin-pardok-api-test.js` — **13/13** offline grün.
- **Echter Probelauf** (30.11.2026, Testschlüssel, rein lesend): `numFound` 113, drei Dokumente
  gelesen — `D-460810` (24.11.), `D-460802` (24.11.), `D-460781` (23.11.); Volltexte 385.589 /
  5.222 / 6.585 Zeichen; Quellenvermerk korrekt gebildet.

**Neuer Befund aus dem Probelauf:** Volltexte sind **sehr groß** (ein Dokument 385.589 Zeichen).
Vor Aktivierung sind eine Obergrenze je Dokument und eine Speicherentscheidung nötig — sonst
sprengt ein einzelner Abruf die Annahmen aus `LAST_ANNAHMEN`.

**Einbau (30.11.2026, weiterhin inaktiv):**

- `source-mode.js`: Bindung `BERLIN_PARDOK_API` (Dispatch `berlin_pardok_api`, Methode **`api`**,
  Pfad `rp-be-plenum`).
- `crawler.js`: `crawlBerlinPardokApi` — Cursor-Lauf über höchstens 3 Seiten à 50 Dokumente,
  Schlüssel **nur** aus `HELMUT_PARDOK_API_KEY` (fehlt er, bricht der Weg vor jedem Abruf ab),
  Volltext im Rohsatz auf **8.000 Zeichen** begrenzt (die Ausgabe kürzt ohnehin auf einen Auszug).
- `crawler.js` `fetchUrlRoh`: Zusatz-Header nur für **`X-API-Key`** zugelassen; jeder andere
  Header bricht ab (kein allgemeiner Header-Durchgriff).
- `scripts/berlin-pardok-dispatch-test.js` — **9/9** offline grün (Identität, Schlüsselpflicht,
  Cursor, Fehlerseite, Dedup, Header-Übergabe, Zeitfilter, Rückblickfenster, ungültiger Wasserstand).
- **Inkrementell (Empfehlung der Behörde, 30.11.):** `f.aktualisiert.start` aus dem überlieferten
  Wasserstand `deps.pardokSeit`; ohne Wasserstand ein **7-Tage-Fenster**; ungültiger Wert bricht ab.

**Weiterhin gilt:** keine Katalogzeile nutzt den Weg, also **null Abrufe in Production**.

## 9 · Offene Punkte vor Aktivierung

1. **Schlüssel** (Frist!) — ohne ihn kein Dauerbetrieb.
2. **Rate-Limit** und empfohlenes Abrufintervall (im Antrag gefragt).
3. **BETA-Status** der Schnittstelle: Änderungsankündigungen klären.
4. **Volltextgrenzen:** `f.volltext_anzeigen` liefert Text — Feldlänge je Dokument prüfen,
   bevor Speicher- und Kostenannahmen getroffen werden.
5. **Ausschussprotokolle** lieferten im Test leeren Volltext (nur Metadaten) — getrennt belegen.
   Klarstellung 30.11.2026: Das betrifft den Volltext einzelner Protokolle; der Endpunkt selbst
   antwortet mit `numFound` 20.

## 10 · Umsetzungsstand Vorbereitung (30.11.2026, weiterhin inaktiv)

Die vier Pflichtklassen liegen jetzt als **vier eigene Abrufwege** vor (vorher ein
`structured_download`-Weg mit vier `covers`):

| Weg | Endpunkt | deckt |
|---|---|---|
| `rp-be-plenum` | `/api/v1/plenarprotokoll` | plenum |
| `rp-be-drucksachen` | `/api/v1/drucksache` | drucksachen, schriftliche_anfragen |
| `rp-be-gesetzgebung` | `/api/v1/vorgang` | gesetzgebung |
| `rp-be-ausschuesse` | `/api/v1/ausschussprotokolle` | ausschuesse |

Warum vier Wege: Jeder Endpunkt ist eine eigene Adresse; ein Weg darf nur eine URL tragen.
`drucksachen` und `schriftliche_anfragen` teilen sich dieselbe Adresse und bleiben deshalb
**ein** Weg mit zwei `covers` (keine Doppelzählung).

Geändert und offline geprüft:

- `landesmodule-kandidaten.js` — die vier Berliner Klassen zeigen auf die API.
- `landesmodule-quellen.js` — `api` → Parser `pardok-api`.
- `source-mode.js` — `istBerlinerPardokApiPath` / `berlinPardokApiSource`: nur diese vier IDs,
  Methode `api` und eine Adresse aus der belegten PARDOK-Familie bekommen den Dispatch.
  Zusätzlich: die Regel „`method = api` ist der DIP-Weg" nimmt die vier PARDOK-Wege aus.
- `crawler.js` — der **Endpunkt kommt aus der Weg-Adresse**, nicht mehr fest aus `drucksache`
  (sonst hätte jeder Weg Drucksachen abgerufen).
- `berlin-aktivierung.js` — vier ehrliche `NICHT_AKTIVIERT`-Einträge (Grund:
  `pardok-api-schluessel-fehlt`) und vier benannte Einschränkungen.
- `berlin-neutralitaet.js` — Beleg vom 30.11.2026 je Weg (`numFound` 59/113/20; `/vorgang` ohne
  eigenen Zählwert). Aktualität der jüngsten Dokumente **nicht** gemessen → `juengstesItemTage: null`.
- Rollback-Seeds um die drei neuen IDs ergänzt.

**Prüfung:** Offline-Suite **117/117 grün** (`scripts/lokal.js scripts/run-offline-tests.js`),
PARDOK-Dispatch 9/9, Berlin-Neutralität 109/0, Berlin-Aktivierung 126/0, Mandatsgate 71/0,
Staffelung 71/0, Landesmodul-Seed 22 Wege.

**Was weiterhin fehlt (unverändert):** persönlicher Schlüssel, Rate-Limit-Auskunft,
Änderungsankündigungen der API (BETA), Größe der Volltexte, Ausschuss-Volltexte.
**Die DB-Zeilen** werden erst in einem eigenen, freigegebenen Schritt geändert.
