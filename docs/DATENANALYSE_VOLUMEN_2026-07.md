# Helmut — Datenanalyse: Volumen, Deduplizierung, Vorgänge

**Datum:** 2026-07-02
**Modus:** Nur Analyse des bestehenden Datenmotors + der vorhandenen Daten. Kein Code geändert.
**Datengrundlage:** `.helmut-data/store.json` (2,2 MB, lokaler Dev-Store, 1 Profil „Cem Ince"), inkl. 20 `crawlRuns`, 471 `rawItems`, 2 `pipelineDebugReports`. Zahlen aus dem **repräsentativen Voll-Lauf 2026-06-30** (138 Quellen). *Hinweis: KI-Läufe (`llmUsage`) sind lokal leer — sie fanden in Prod/Supabase statt; KI-Latenzen daher strukturell geschätzt, nicht lokal gemessen.*

---

## 1. Rohdokumente pro Tag — nach Quelle

**Abrufrhythmus:** 2 Crawls/Tag (Vercel Cron 04:00 + 20:00 UTC).

**Theoretischer Brutto-Abruf pro Crawl** (Σ `maxItems` über 133 Quellen), aufgeschlüsselt nach Quellentyp:

| Quellentyp | Quellen | Σ maxItems / Crawl |
|---|---:|---:|
| committee (Ausschüsse) | 49 | 563 |
| media | 31 | 412 |
| association (Verbände) | 17 | 175 |
| official | 13 | 124 |
| ministry | 9 | 114 |
| bundestag | 7 | 88 |
| local | 4 | 32 |
| party | 2 | 32 |
| person | 1 | 40 |
| **Summe** | **133** | **1.580** |

- **Gedeckelt:** Der Kandidatenpool wird pro Lauf auf **1.000** gekappt (`HELMUT_CRAWL_MAX_CANDIDATES`). Voll-Lauf 06-30: 138 Quellen → **1.000 Kandidaten** → **989 gespeichert**.
- **Pro Tag** (2 Läufe): nominal ~2.000 Abrufe, netto viel weniger wegen Überlappung.
- **124 von 133 Quellen sind Google-News-Suchen** — „pro Quelle" heißt faktisch „pro Google-News-Query"; dieselbe Meldung kommt über viele Queries mehrfach.

**Retained Pool (471 gespeicherte Items), nach Typ:** media 215 · committee 110 · association 43 · bundestag 35 · person 31 · ministry 26 · official 6 · local 5.

**Pro Einzelquelle im 24h-Fenster** (aus `sourceBreakdown`, 06-30; total → akzeptiert): Deutschlandfunk 16→2 · Tagesschau 16→1 · FAZ 7→3 · WELT 7→0 · SZ 6→1 · WirtschaftsWoche 5→2 · Bundestag 5→0 · Spiegel 4→1 · ZEIT 4→1 · Handelsblatt 4→0 · **BMAS 3→3** · Table.Briefings 3→1 · Merkur 3→0.

---

## 2. Nach Deduplizierung

Aktueller Dedup = Hash `sha256(titel|url|datum)`, nur exakte Treffer.

| Lauf | Kandidaten | gespeichert | entfernt |
|---|---:|---:|---:|
| 06-30 (frisch, voll) | 1.000 | 989 | **11 (1,1 %)** |
| 06-22 | 543 | 479 | 64 (11,8 %) |
| 06-23 (Re-Crawl) | 539 | 200 | 339 (62,9 %) |

- **Schwäche sichtbar:** Beim frischen Voll-Lauf werden nur **1,1 %** entfernt — innerhalb eines Laufs rutschen Beinah-Dubletten durch. Bei Re-Crawls in einen gefüllten Pool entfernt der Cross-Run-Hash 43–63 % (exakte Wiederholungen).
- **Retained Pool 471:** alle hash-eindeutig, aber **titel-normalisiert nur 437 eindeutig → 34 Beinah-Dubletten (7 %)**, die der Hash übersieht (z. B. „Bürgergeld wird Grundsicherung" 5×+4× Varianten).
- **75 % der URLs sind leer** (`""`, weil Nicht-Direktlinks geleert werden) → nur **120 eindeutige URLs**. URL-basierter Dedup ist heute unmöglich.
- **Realistisch eindeutige Dokumente/Tag:** ~989 gespeichert → nach *sauberer* kanonischer Normalisierung **~850–900 wirklich distinkte Dokumente**.

---

## 3. Eindeutige politische Vorgänge

Es gibt noch keine explizite Vorgangsebene — aber das System erzeugt sie implizit, und sie lässt sich aus den Daten ableiten. **Vier unabhängige Schätzer konvergieren:**

| Quelle der Schätzung | Distinkte Vorgänge |
|---|---:|
| `liveTopicsGenerated` (System, Voll-Lauf 06-30) | **14** |
| `topicMemory` (System, kumuliert) | **15** |
| Eigene Keyword-Themen-Cluster (≥3 Dok, mandatsrelevant) | **13** (18 inkl. Einzelfälle) |
| `politicalItems` (System) | 6 |

Beispiel-Vorgänge (aus `topicMemory`): Bürgergeld-Sanktionen · Rentenpaket der Bundesregierung · Bundestariftreuegesetz · Mindestlohn · Reform des Arbeitszeitgesetzes · Arbeitsbedingungen in der Pflege.

- **Mandatsrelevant: ~14 Vorgänge/Tag** — das ist die operativ entscheidende Zahl.
- **Mandats-agnostisch** (alle Themen inkl. international): geschätzt **~40–80 Vorgänge/Tag**, davon nur ~14 mandatsrelevant. 49 % des Rohpools sind Off-Topic-Rauschen (Ukraine, US-Politik, Fußball-WM …) — genau das, was die Pipeline verwirft.

**Belegender Einzelfall (warum Vorgang ≠ Dokument):** Der Vorgang „Rente/Rentenpaket" erscheint in **70 Dokumenten**, „Bürgergeld/Grundsicherung" in **40**, „Arbeitsmarkt" in **26**. Ein Vorgang bündelt also Dutzende Dokumente.

---

## 4. Reduktionsfaktor (die Kaskade, Voll-Lauf 06-30)

```
 Brutto-Abruf (Σ maxItems)      ~1.580
 Kandidaten (gedeckelt)          1.000
 gespeichert (Hash-Dedup)          989
 eindeutig (saubere Dedup, geschätzt) ~890
 im 24h-Relevanzfenster            143
 akzeptiert (mandatsrelevant)       22
 Vorgänge (liveTopics)              14
 finale Briefing-Items               4
```

| Von → Nach | Faktor |
|---|---:|
| Kandidaten (1.000) → Vorgänge (14) | **≈ 71×** |
| eindeutige Dok/Tag (~890) → Vorgänge (14) | **≈ 64×** |
| 24h-Relevanzfenster (143) → Vorgänge (14) | ≈ 10× |
| Dokumente (143) → akzeptiert (22) | ≈ 6,5× |
| Brutto-Abruf (1.580) → finale Items (4) | ≈ 395× |

**Kernzahl: ~1.000 Rohkandidaten/Lauf → ~14 Vorgänge/Tag ≈ 70× Reduktion.**

---

## 5. Aktuelle Pipeline

```
133 Quellen (124× Google-News)
   → Crawl 2×/Tag (Concurrency 20, Timeout 7s, KEINE Retries)
   → per-Lauf Hash-Dedup + Deckel 1.000 Kandidaten
   → Speichern in EINEN JSON-Blob (Cross-Run-Hash-Dedup, Retention-Cap ~600)
   → PRO MANDAT:  Relevanzfilter (24h) → regelbasiertes Scoring
                  → Cluster zu ~14 Themen → KI-Veredelung → Briefing-Bau
                  → Helmut-Einschätzung (KI) → Speichern
   → Frontend (/api/app/start)
```

---

## 6. Wo die meiste Rechenzeit verbraucht wird

*(strukturell hergeleitet aus Code-Konstanten + Volumina; lokal keine Ende-zu-Ende-Zeiten geloggt)*

1. **Crawl-Netzwerk-I/O — größter Wall-Clock-Anteil.** 138 Quellen bei Concurrency 20 → ~7 Wellen; je Quelle bis 7 s Timeout; Google-News-Auflösung zusätzlich ein `batchexecute`-POST **pro Artikel**. I/O-gebunden, dominiert den Crawl-Endpunkt (zig Sekunden).
2. **KI-Calls — größte Kosten, zweitgrößter Wall-Clock.** Lokal aktiv ist **V1** (Flag `HELMUT_ENGINE_V2` nicht gesetzt): **ein Refine-Call PRO akzeptiertem Item, seriell**, 20 s Timeout je Call → bis ~22 Calls nacheinander = der Latenz-Fresser im Briefing-Bau. +1 Helmut-Einschätzung. V2 (falls aktiv) kollabiert das auf **1 gebündelten Call**.
3. **Storage-Blob-I/O — wächst mit den Daten.** Der komplette 2,2-MB-Blob wird bei **jedem** Schreibvorgang gelesen + geschrieben (read-modify-write, last-write-wins).
4. **Scoring/Personalisierung — vernachlässigbar.** Deterministische Regel-Arithmetik, Millisekunden.

**Fazit:** Wall-Clock = Crawl-I/O + (bei V1) serielle KI. Kosten = KI. CPU-Scoring irrelevant. Der Blob-I/O wird bei Skalierung zum Engpass.

---

## 7. Optimale Verarbeitungseinheit für V3: **der politische Vorgang**

Nicht Dokument, nicht Artikel (die sind hier ohnehin dieselbe Granularität) — sondern der **Vorgang**. Begründung rein aus den Zahlen:

- **~64–70× weniger teure KI-Aufrufe:** Understanding pro Vorgang (~14–15/Tag mandatsrelevant; ~40–80/Tag gesamt) statt pro Dokument (~890–1.000/Tag).
- **Ohne Mehrfach-Verstehen:** „Rentenpaket" = 70 Dokumente → **1** Understanding statt 70. „Bürgergeld" = 40 → 1. Das ist der gesamte ökonomische Hebel.
- **Geteiltes Verstehen skaliert nur auf Vorgangsebene:** Ein Dokument gehört zu einem Crawl; ein Vorgang ist universell und bedient alle Nutzer.
- **Das System will es ohnehin:** `topicMemory`/`liveTopics`/`politicalItems` clustern bereits zu Vorgängen; `priorityChanges`/„changedSinceLastVisit" hängen an Themen, nicht an Artikeln — nur ist die Ebene heute flüchtig statt persistiert.

**→ Bestätigt die V3-Kernentscheidung:** Knowledge Object = **Vorgang**, einmal verstehen (KI, ~14–15×/Tag), mehrfach deterministisch bewerten.
