# Berlin: Freigabevorlage für drei Quellenwechsel (30.11.2026)

**Status: VORLAGE. Nichts umgesetzt.** Keine Katalogzeile geändert, keine Migration, kein
Deployment, keine Aktivierung, kein Modellaufruf. Grundlage: `berlin-quellenpruefung-20261130.md`
(Abrufe 30.11.2026). Paket `pkg-berlin-basis` bleibt unverändert `active`.

## 1 · Warum überhaupt

Drei der heute aktiven bzw. vorbereiteten Berliner Wege zeigen auf Quellen, die **nicht** das
liefern, was der Katalog annimmt:

- `rp-be-plenum` (und die Klassen Drucksachen/Anfragen/Gesetzgebung) → PARDOK-**XML** unter
  `www.parlament-berlin.de/opendata/` – robots `Disallow: /opendata/`, Datei ist die **19. WP**,
  der Dispatch hält `items: []`. Netto: **0 Dokumente**.
- `rp-be-landesregierung` / `rp-be-staatskanzlei` / `rp-be-ministerien` → heute **Google-News-Suche**,
  weil der LPD-Feed beim Test leer war. Das erzeugt Google-Last und liefert Suchtreffer statt
  amtlicher Vollständigkeit.
- `rp-be-landesparlament` / `rp-be-ausschuesse` → ebenfalls Google News (letztes Item 156 Tage alt).

## 2 · Vorgeschlagene Wechsel (drei Blöcke)

| # | Pfade (Klassen) | Heute | Vorschlag | Beleg |
|---|---|---|---|---|
| **A** | `rp-be-plenum`, `rp-be-drucksachen`, `rp-be-schriftliche_anfragen`, `rp-be-gesetzgebung`, `rp-be-ausschuesse` | PARDOK-XML wp19 (robots-gesperrt, inert) | **PARDOK-API** `https://pardok.parlament-berlin.de/api/v1/…` (`drucksache`, `plenarprotokoll`, `ausschussprotokolle`, `vorgang`, `aktivitaet`), `f.wahlperiode`, `f.aktualisiert.start`, `f.volltext_anzeigen` | 200, Volltext, WP 20, `numFound` 113/59/20; Lizenz `dl-de/by-2-0` |
| **B** | `rp-be-landesregierung`, `rp-be-staatskanzlei`, `rp-be-ministerien` | Google-News-Suche | **LPD-Gesamtfeed** `…/presse/pressemitteilungen/index/feed?page=1…6` + **Pfadfilter** `/sen/…` und `/rbmskzl/…` | 200, 10 Items/Seite, Teaser ~340–450 Z., 60 Items = 27.–30.11.2026 |
| **C** | `rp-be-ausschuesse` (Termine), `rp-be-landesparlament` (Meldungen) | Google News | **AGH-RSS** `/rss/committee/<nr>-<ausschuss>` und `/rss/meldungen` | 200, 99 Items im Beispielausschuss, Sitzungsdatum im Text |

**Nicht vorgeschlagen:** rbb24 (nur Titel, Lizenz „nicht-kommerziell“), Tagesspiegel/Morgenpost
(nur Teaser, Rechte offen), Landtagsfraktionen (kein zentraler Feed), `berlin.de`-Einzelfeeds der
Häuser und der `institutions[]`-Parameter (beide seit 2021 eingefroren).

## 3 · Was dafür am Code nötig wäre (nicht umgesetzt)

1. Neuer Crawl-Typ `pardok_api` (JSON, API-Key aus Env, kein Key im Repo) mit Fehlerpfad bei 401/429.
2. `berlin_lpd_feed`: Seiten 1–6 je Lauf, Pfadfilter als **Pflicht** (sonst 70 % Polizei/Bezirke im Rohstrom).
3. `agh_rss`: Ausschussliste aus dem Feed-Hub, je Ausschuss ein Weg – Katalogzeilen dürfen nicht
   je Sitzung neu entstehen.
4. Attribution `dl-de/by-2-0` im Ausgabepfad (Bereitsteller, Lizenzkürzel + Link, Datensatz-URI, Änderungshinweis).

## 4 · Rechte und Grenzen (belegt)

- **API-Daten:** Datenlizenz Deutschland – Namensnennung 2.0, Stand 07.09.2026. Kommerzielle Nutzung
  ausdrücklich erlaubt; Quellenvermerk Pflicht; Änderungen sind zu kennzeichnen.
- **Amtliche PDFs:** „amtliche Werke“, inhaltlich **nicht veränderbar** (§ 5 Abs. 2 i. V. m.
  § 62 Abs. 1 UrhG); auszugsweise Wiedergabe zulässig. Zusammenfassungen müssen als solche erkennbar sein.
- **Zweckbindung:** nur wahrheitsgetreue Information über das Parlamentsgeschehen (Art. 5 Abs. 1 lit. b DSGVO).
- **berlin.de:** robots erlaubt Startseite und RSS für einen eindeutig identifizierten, robots-konformen
  Client; der Feed-Selbstlink zeigt auf eine **gesperrte** Suchseite – nicht aufrufen.

## 5 · Risiken und Rückweg

- **Risiko 1:** API ist **BETA**; Endpunkte können sich ändern → wöchentliche Strukturprüfung nötig.
- **Risiko 2:** Der Testschlüssel läuft **Ende Dezember 2026** aus (Antrag ist gestellt).
- **Risiko 3:** Ohne Pfadfilter kippt der Regierungsstrom in Polizeimeldungen.
- **Risiko 4:** Wahlperioden-Drift (`wp19`/`19-` in Pfaden, Inhalt bereits WP 20).
- **Rückweg:** je Weg `status` zurück auf `needs_review` + `activation_mode: manual`; Paket bleibt
  `active`. Keine Datenlöschung nötig, da nur Lese-Wege betroffen sind.

## 6 · Was zur Aktivierung noch fehlt

1. **Ausdrückliche Betreiberfreigabe** für die Katalogänderung (geschützte Production-Aktion).
2. **Eigener API-Key** (Antrag raus, Antwort offen).
3. **Rate-Limit-Klärung** mit dem Parlament (im Antrag enthalten).
4. **Tests:** gezielte Bereichstests für die drei neuen Wege über `scripts/lokal.js`, danach die
   beiden Pflichtchecks am PR-Kopf.
5. **Attributionsbaustein** im Ausgabepfad, bevor der erste echte Lauf sichtbar wird.

## 7 · Vorschlag zur Reihenfolge

**B zuerst** (kleinster Eingriff, ersetzt eine Fremdabhängigkeit durch die amtliche Quelle),
**dann C** (Termine, reine Ergänzung), **dann A** (größter Nutzen, aber neuer Crawl-Typ und Key-Abhängigkeit).

## 8 · Umsetzungsstand Paket B (30.11.2026)

**Code fertig und getestet, Katalogwechsel NOCH NICHT vollzogen.**

- `lib/helmut/berlin-lpd-feed.js` – strenger Feedleser (Adressfamilie, Datum, Host, Dedup, Senats-Pfadfilter).
- `lib/helmut/berlin-senatsquellen-kette.js` – neue Funktion `ladeSenatsquellenKetteAusFeed`:
  gleiche Artikelbindung und Standprüfung wie die Portalkette, nur andere Entdeckung;
  Kürzung auf 8 Fundstellen wird als `gekuerzt: true` gemeldet.
- `lib/helmut/crawler.js` – Dispatch `berlin_lpd_feed` (Typ `government`, feste Adressfamilie,
  Seiten 1–6, Hostbindung). **Inaktiv**, solange keine Katalogzeile die Methode trägt.
- `lib/helmut/quellenarchitektur/source-mode.js` – Bindung `BERLIN_LPD_FEED`.

**Befund, der den Katalogwechsel blockiert:** Die Berliner Abnahmetests
(`berlin-neutralitaet-test` 3f/3i/3j/3m, `landesmodul-mandatsgate-test` 2d/5b,
`berlin-staffelung-test`) beschreiben Stufe 2 **ausdrücklich als Google-News-Wege**.
Eine reine Seed-Änderung brach 8 + 5 Prüfungen. Der Wechsel ist deshalb nur zusammen mit
Aktivierungsset, Stufenbeschreibung und den betroffenen Abnahmetests zu vollziehen —
als eigener, freigabepflichtiger Schritt. Die Änderung wurde zurückgenommen:
`landesmodule-kandidaten.js` ist unverändert.

**Geprüft (offline, über `scripts/lokal.js`):** Feedleser 10/10, Feedkette 7/7,
bestehende Portalkette 18/18, Dispatched-Kopplung 27/27, Berlin-Neutralität 109/0,
Mandatsgate 71/0, Staffelung 71/0.
