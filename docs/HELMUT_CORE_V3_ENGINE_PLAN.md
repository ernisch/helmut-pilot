# Helmut Core V3 — Engine-Plan & Migrationsstrategie

**Datum:** 2026-07-02
**Modus:** Nur Analyse & Plan. Kein Produktionscode geändert.
**Basis:** Direkt am Code verifiziert (server.js, lib/helmut/*, supabase/schema.sql, vercel.json, .helmut-data/store.json). Baut auf `ARCHITEKTUR_V3_CTO_EMPFEHLUNG.md` und `DATENANALYSE_VOLUMEN_2026-07.md` auf, gemappt auf das 9-Engine-Modell.

---

## Leitsatz

> Helmut ist ein digitaler politischer Referent. Das Produkt ist die **Handlungsempfehlung**, nicht der Artikel.
> Kern von V3: **Vorgang** = Knowledge Object. **Einmal verstehen (global, KI). Mehrfach bewerten (pro Nutzer, ohne KI).**
> Frontend-Look bleibt unangetastet. Nur der Datenmotor wird neu gebaut.

---

## 1. Aktueller Zustand (verifiziert)

**Deployment:** Vercel, EINE Serverless-Function `api/index.js` (→ lädt `server.js`, 2.709 Zeilen), Region `fra1`, maxDuration 300s. 6 Cron-Jobs in `vercel.json` (crawl 04:00 & 20:00 UTC, morning-briefing 05:00, lage-check 10:00, health-report 06:00, pipeline 16:00). Synchron, keine Queue.

**Frontend:** Vanilla-JS-PWA — `client.js` (7.529 Z.), `styles.css` (9.078 Z.), `index.html`, `sw.js`, `site.webmanifest`. Spricht nur über REST mit dem Server, v. a. das Aggregat `/api/app/start`. **Bleibt unverändert.**

**Storage:** `storage.js` (~130 Funktionen) = die einzige Datenschicht. Zwei Backends über `HELMUT_STORAGE_BACKEND`: lokal (`.helmut-data/store.json`, 2,2 MB) oder Supabase. Supabase = **EINE Zeile** `helmut_store(id, data jsonb)` — der „eine Blob". Read-modify-write, last-write-wins, Retention-Caps.

**Doppel-Schema in Supabase:** `schema.sql` definiert **zusätzlich** ein volles relationales Schema (`profiles`, `mandate_profiles`, `political_items`, `personalized_recommendations`, `daily_tasks`, `communication_drafts`, `user_notes`, `priority_changes`) mit RLS — **aber `storage.js` nutzt es nicht.** Alle Reads/Writes gehen gegen den Blob. Das relationale Schema ist **schlafend** (bereits angelegt, nie verdrahtet). Das ist ein Vorteil für V3.

**KI-/Kosten-Schicht existiert bereits:** `recordLlmUsage`, `estimateLlmCost`, `canSpendLlm`, `getLlmUsageToday`, `llmDailyCallLimit`, `maxCandidatesPerBriefing` — plus `acquirePipelineLock`/`releasePipelineLock` (das **Lock-Skelett für den globalen Understanding-Lock ist schon da**). KI läuft über `ai.js` gegen Azure OpenAI EU (DSGVO), Provider-Naht `requestOpenAI`.

### Mapping der 9 Engines auf den heutigen Code

| # | V3-Engine | Heute umgesetzt in | KI? | Zustand |
|---|---|---|---|---|
| 1 | **Source Engine** | `crawler.js`, `sources.js` (133 Quellen, 124× Google-News), `dip.js`, `scheduler.runSourceCrawl` | Nein | Da, aber Google-News-Monokultur, keine Retries, Quellen hartkodiert |
| 2 | **Dedup Engine** | `storage.saveRawItems` → Hash `sha256(titel\|url\|datum)` | Nein | Da, aber nur exakte Treffer (1,1 % im Voll-Lauf), URL-Dedup unmöglich (75 % URLs leer) |
| 3 | **Knowledge Engine (Vorgänge)** | `runtime.clusterRawItems`/`topicClusterKey` | Nein | **Implizit & flüchtig** — clustert pro Mandat zur Laufzeit, wird NICHT persistiert |
| 4 | **Update Engine** | `storage.updateTopicMemoryFromBriefing` (`topicMemory`), `priorityChanges`, `changedSinceLastVisit` | Nein | Da, aber an Themen-Strings gehängt, kein stabiler Vorgangs-Anker |
| 5 | **Intelligence & Decision Engine** | `ai.enrichBriefingWithAI`/`V2`, `refineBriefingItem`, `aiScoreAndPrioritize`, `runtime`-Scoring | **Ja** | **Läuft PRO MANDAT & PRO BRIEFING** — verletzt „einmal verstehen" |
| 6 | **Matching Engine** | `personalization.scoreAgainstMandate`/`finalRelevanceScore` **+** `runtime`-Scoring | Nein | **Doppelt** — zwei divergierende Scoring-Pfade; Hardcodes (Cem Ince, Ausschuss 92) |
| 7 | **Briefing Engine** | `scheduler.runMorningBriefing`, `runtime.generateBriefing`, `ai.enrichBriefing*` | **Ja** | Da, funktioniert; KI-Enrich pro Item (V1) bzw. gebündelt (V2-Flag) |
| 8 | **Büro Engine** | `ai.generateCommunicationDraft` + Kanal-Katalog, `assessParliamentaryItem`, `generateHelmutAssessment` | **Ja** | Fundament da, Kanäle vorhanden |
| 9 | **Helmut Store** | `storage.js` (Blob) | — | Da, aber Blob skaliert nicht über ~20–30 Mandate |

**Kernbefund:** Die Engines 1, 2, 6, 7, 8, 9 existieren funktional. Die **Knowledge Engine (3)** existiert nur flüchtig und **mandantengebunden** — genau der Punkt, den V3 zum persistenten, mandantenlosen Kern macht. Die **Intelligence Engine (5)** läuft heute pro Nutzer statt einmal global — der teuerste Konstruktionsfehler.

---

## 2. Risiken

**Frontend-Vertrags-Fallen (brechen STILL, kein Crash — nur kaputtes Styling / verschwindende Items):**
- `client.js` filtert jede Quelle mit `linkType ≠ 'direct'` lautlos raus (`hasPreciseSource`). Ein DIP-Item würde verschwinden → Adapter muss auflösbare Deeplinks auf `linkType='direct'` setzen.
- Der Client **rechnet die Entscheidung selbst nach** (`score ≥ 60` → „Sofort reagieren", `≥ 40` → „Beobachten"). Server-Decision und Client-Schwelle müssen exakt übereinstimmen.
- Exakte Enums Pflicht: `decision ∈ {Sofort reagieren, Beobachten, Ignorieren}`, `priorityType ∈ {action, watch, chance, risk, ignore}`.

**Skalierung:**
- Der EINE Blob (read-modify-write, last-write-wins, Retention-Caps) bricht bei ~20–30 Mandaten und **wirft dabei genau das Verständnis weg, das V3 dauerhaft speichern soll**.
- KI läuft heute pro Nutzer × Briefing → Kosten skalieren mit `Nutzer × Dokumente` statt mit `Dokumente`.
- `canSpendLlm` ist **fail-open** (bei Fehler wird KI erlaubt) → Kostenleck bei Störung.
- Cron-Überlappung ohne globalen Understanding-Lock würde KI-Kosten verdoppeln.

**Quellen/Daten:**
- Google-News-`batchexecute`-Trick fällt bei Formatänderung **still** auf `""` — der teuerste Schritt könnte unbemerkt ausfallen oder sich verdoppeln (Titel-Drift).
- Hash-Dedup lässt Beinah-Dubletten durch (7 % im Retained Pool).

**Korrektheit der geteilten KI:**
- Geteiltes Verstehen = geteilter Fehler. „JSON-Schema erzwingen" garantiert Form, nicht Korrektheit → **Understanding-Goldset (20–30 handgeprüfte Vorgänge)** als Regressionsnetz nötig.

**Migrationsrisiko:**
- `server.js` ist ein 2.709-Zeilen-Monolith mit vielen Routen. Ein „kompletter Austausch" (Option C) riskiert alle o. g. stillen Vertragsbrüche gleichzeitig.

---

## 3. Wiederverwendbare Teile (behalten)

| Baustein | Warum behalten |
|---|---|
| **Frontend + `/api/app/start`-Contract** | Unverändert. Ein Adapter erfüllt den bestehenden Vertrag. |
| **Storage-Interface (Signaturen)** | `server.js` kennt nur `saveBriefing`, `getTasks`, … — nie SQL. Wir tauschen den **Rumpf** (Blob → Postgres), nicht die Signaturen. |
| **Kosten-/Budget-Schicht** | `recordLlmUsage`/`estimateLlmCost`/`canSpendLlm` — übernehmen, fail-closed machen, in Tabelle. |
| **`acquirePipelineLock`/`releasePipelineLock`** | Skelett des globalen Understanding-Locks ist schon da. |
| **`dip.js`** | Sauberes Modul für die einzige offizielle, strukturierte Quelle → **Primärquelle**. |
| **`normalizeRawItem()`-Feldset** | Wird der eingefrorene `raw_documents`-Vertrag. |
| **Sub-Score-Taxonomie + `reasons[]`** | committee/party/topic/region/risk/chance/urgency + Begründungen = geforderte Erklärbarkeit. |
| **`learning.js`** | Zeit-Decay-Lernmathematik — behalten. |
| **V2-Schema + `applyV2Upgrade`-Gate** | Deterministische „Ignorieren→Beobachten"-Logik = Blaupause fürs Decision-Gate. |
| **`pipelineDebugReport`-Trichter** | Pro-Stufe-Zählung = Kalibrier-Instrument. |
| **`generateCommunicationDraft` + Kanal-Katalog** | Fundament der Büro Engine. |
| **Schlafendes relationales Schema** | `mandate_profiles` etc. in `schema.sql` sind schon da — nur aktivieren. |
| **`HELMUT_ENGINE`-Flag-Naht** | Erlaubt rücknehmbare Migration (V2 läuft bereits so). |

---

## 4. V3-Zielarchitektur

```
┌──────────────  GLOBAL · einmal für alle · dauerhaft · mandantenlos  ──────────────┐
│  [1] Source Engine      DIP + Direktfeeds + Google-News (deterministisch)          │
│         ↓                                                                           │
│  [2] Dedup Engine       kanonische URL-Normalisierung + Cross-Source-Dedup         │
│         ↓                                                                           │
│  [3] Knowledge Engine   Vorgangs-Clustering → raw_documents ↔ knowledge_objects    │
│         ↓                                                                           │
│  [4] Update Engine      neuer Vorgang? oder Update? → ko_version, ko_relations      │
│         ↓  ★ KI (der EINZIGE teure Call, 1× pro NEUEM/geändertem Vorgang)           │
│  [5] Intelligence &      knowledge_objects: Was/Warum/Wer/Parteien/Ausschüsse/      │
│      Decision Engine     Ministerien/Risiken/Chancen/Zeitdruck/Empfehlung          │
│                          → mandantenlos gespeichert, für ALLE Nutzer wiederverwendet│
└────────────────────────────────────────────────────────────────────────────────────┘
                    ↓  dasselbe Wissen, viele persönliche Bewertungen
┌──────────────  PRO NUTZER · deterministisch · 0 KI  ──────────────────────────────┐
│  [6] Matching Engine    matchAndDecide(ko, profil) → matchedFeatures[], score,      │
│                         decision  (EINE Funktion, erklärbar, profil-datengetrieben) │
│         ↓                                                                           │
│  [7] Briefing Engine    Contract-Adapter → Frontend UNVERÄNDERT                     │
│         ↓  ☆ KI (on-demand, optional, budget-gedeckelt)                             │
│  [8] Büro Engine        Statement / LinkedIn / PM / Rede / Talking Points / …       │
└────────────────────────────────────────────────────────────────────────────────────┘
  [9] Helmut Store: Postgres, zeilenbasiert, echte RLS — alle obigen Artefakte
```

**Wo KI läuft:** ★ Understanding (global, 1× pro Vorgang) und ☆ Büro/Statement (on-demand, pro Nutzer). **Bewusst KEINE KI:** Ingestion, Dedup, Clustering, Matching, Decision, Adapter. **Keine Vektor-DB** (widerspricht Erklärbarkeit; optional später eine `pgvector`-Spalte).

**Kosten:** KI nur für neue Vorgänge (~14–15 mandatsrelevant/Tag, ~40–80 gesamt). Der teure Call ist **geteilt** → Grenzkosten pro zusätzlichem Nutzer = deterministisches Matching (Cent-Bereich). Bei Azure-GPT-5-mini-Preisen (In 0,25 $ / Cached 0,03 $ / Out 2,00 $ pro 1 Mio Token) bleibt Understanding budget-gedeckelt bei wenigen $/Tag.

---

## 5. Datenbank-Tabellen-Vorschlag (Supabase / Postgres)

**Global (mandantenlos):**

- **`sources`** — Quellenkonfiguration als Daten (Typ, URL, Query, Themenfilter strukturiert, Trust, Rhythmus, Circuit-Breaker-Status). *Neues Mandat = Datenzeile, kein Deploy.*
- **`raw_documents`** — eingefrorenes `normalizeRawItem`-Feldset + `canonical_url`, `content_hash`, `cluster_id`. Dedupliziert per kanonischem URL-Hash.
- **`knowledge_objects`** (der Kern, mandantenlos, KEINE Anzahl-Caps) — `vorgang_id` (stabil), `ko_version`, `headline`, `gist`, `policy_field[]`, `political_level` (bund/land/eu/kommunal), `actors[]` (Parteien/Ministerien/Ausschüsse/Personen), `instrument` (gesetzentwurf/antrag/anfrage/…), `stage` (referentenentwurf/kabinett/1. Lesung/…), `regions[]`, `tags[]` (kanonisch), `time_signal` + `deadline` (Zeitdruck), `inherent_conflict`/`inherent_opportunity`/`citizen_reach` (je 0–100, nutzerunabhängig → Krisen-/Chancen-Radar ab Tag 1), `recommended_action` (Basis-Empfehlung), `best_source_url`, `best_link_type`, `source_trust`, `understanding_model`/`understanding_tokens`.
- **`ko_document_links`** — KO ↔ raw_document (N:M). Multi-Doc-Tauglichkeit („70 Artikel → 1 Vorgang").
- **`ko_relations`** — KO ↔ KO (related / supersedes / part_of). Update Engine & spätere Event Engine.
- **`llm_usage`** — Token/Kosten/Calls pro Tag (aus JSON-Blob in Tabelle, fail-closed).
- **`pipeline_locks`** — globaler Understanding-Lock (aus `acquirePipelineLock`).

**Pro Nutzer (RLS-geschützt):**

- **`profiles`** + **`mandate_profiles`** — schon in `schema.sql`, nur aktivieren; + `matching_weights` jsonb (Gewichte aus Code raus).
- **`decisions`** — pro Nutzer × KO: `score`, `matchedFeatures[]`, `decision`, `chance`/`risk`, `status_change`, `deadline`. Ersetzt `personalized_recommendations`.
- **`topic_memory`** — pro Nutzer × Vorgang (stabiler Anker statt Themen-String).
- **`interactions`** — Lern-Events (füttert `learning.js`).
- **`office_outputs`** — Büro-Engine-Ergebnisse (ersetzt `communication_drafts`, alle Kanäle).
- **`briefings`** — gerenderte Briefings pro Nutzer/Slot (morgens/mittags/abends).
- **`user_notes`**, **`daily_tasks`** — aus `schema.sql` übernehmen.

Die schlafenden Tabellen in `schema.sql` (`profiles`, `mandate_profiles`, `political_items`, `daily_tasks`, `communication_drafts`, `user_notes`, `priority_changes`) werden als Basis genommen; `political_items`/`personalized_recommendations`/`priority_changes` gehen im neuen `knowledge_objects` + `decisions`-Modell auf.

---

## 6. Reihenfolge der Umsetzung (kleine, testbare, per Flag rücknehmbare Commits)

**Phase 0 — Sicherheitsnetz (kein Verhaltenswechsel)**
- **C1** `canSpendLlm` → fail-closed + globaler Understanding-Lock aktivieren (Skelett existiert, hinter Flag, inaktiv).
- **C2** Contract-Snapshot-Test des heutigen `/api/app/start` (inkl. „Server-Decision == Client-nachgerechnete Decision"). **Netz vor jeder Änderung.**
- **C3** DIP als Primärquelle aktivieren (`DIP_API_KEY` setzen, in Crawl verdrahten — Modul existiert).

**Phase 1 — Datenmodell (additiv, noch ungenutzt)**
- **C4** Tabellen `raw_documents`, `knowledge_objects`, `ko_document_links`, `ko_relations`, `sources`, `llm_usage`, `pipeline_locks` + RLS.
- **C5** Storage-Funktionen `saveRawDocument`/`saveKnowledgeObject`/`getKnowledgeObjectByVorgang` (hinter Flag, Blob unangetastet).

**Phase 2 — Ingestion → Understanding (global, Shadow-Run)**
- **C6** Kanonische URL-Normalisierung + Cross-Source-Dedup-Stufe → `raw_documents`.
- **C7** Deterministisches Vorgangs-Clustering + `understandDocument()` (JSON-Schema, globaler Lock) → `knowledge_objects`. **Läuft parallel/im Schatten, bedient das Frontend noch nicht.**
- **C7b** Understanding-Goldset (20–30 handgeprüfte KOs) als Regressionsnetz.

**Phase 3 — Matching / Decision / Adapter (pro Nutzer)**
- **C8** `matchAndDecide(ko, profil)` deterministisch, profil-datengetrieben, `matchedFeatures[]` — ersetzt Doppel-Scoring hinter `HELMUT_ENGINE=v3`.
- **C9** `toBriefingContractV3`-Adapter (bestehende Item-Felder + DIP-`linkType='direct'`) hinter Flag.

**Phase 4 — Umschalten & Aufräumen**
- **C10** Flag für den 1 Testnutzer umlegen, `pipelineDebugReport` beobachten, dann toten Code + Hardcodes löschen (`scoring.ts`, `briefingEngine.ts`, `mockData.ts`, `types.ts`, `prompts.ts`, Cem-Ince-Hardcodes, Doppel-Scoring).

**Phase 5 — Büro & Radar (auf demselben KO-Strom)**
- **C11** Büro Engine auf alle Kanäle (LinkedIn/PM/Rede/…) gegen `knowledge_objects` + `decisions`.
- **C12** Krisen-/Chancen-Radar aus `inherent_conflict`/`inherent_opportunity`/`citizen_reach` (ab Tag 1 im Modell vorhanden).

---

## 7. Erster sicherer Coding-Schritt

**C2 zuerst, nicht C1.** Bevor irgendetwas angefasst wird, braucht es das Netz.

> **Contract-Snapshot-Test gegen `/api/app/start`:** Ein Test, der die heutige Antwort für den Testnutzer als Golden-Snapshot einfriert — inklusive der Feldnamen, der exakten `decision`-/`priorityType`-Enums und der Prüfung, dass die **Server-Decision mit der vom Client nachgerechneten Schwelle** (`≥60`/`≥40`) übereinstimmt.

Warum zuerst: Er ändert **kein** Verhalten, ist reines Sicherheitsnetz, und macht jeden späteren Motor-Umbau sofort verifizierbar — bricht der Vertrag still, schlägt der Test an, statt dass Items im Frontend lautlos verschwinden. Danach C1 (fail-closed + Lock), dann C3 (DIP).

---

## 8. Empfehlung: A / B / C

| Option | Bedeutung | Urteil |
|---|---|---|
| **A** V3 parallel bauen | Komplettes Zweitsystem, dann Cutover | Teilweise. Doppelte Wartung + Drift-Gefahr am fragilen Frontend-Vertrag. |
| **B** Datenmotor schrittweise ersetzen | Strangler-Fig, Flag-gated, additive Tabellen, Adapter | **✅ Empfohlen.** |
| **C** Kompletter Backend-Austausch | Rewrite von server.js + Storage | Nein. Höchstes Risiko, wirft funktionierende Substanz weg, alle stillen Vertragsbrüche auf einmal. |

**Empfehlung: B — mit einem A-Element für den KI-Kern.**

Schrittweiser Ersatz (Strangler-Fig): Jede Engine wird hinter dem `HELMUT_ENGINE`-Flag einzeln getauscht, additive Tabellen neben dem Blob, ein Adapter hält den Frontend-Vertrag. **Das eine A-Element:** Die neue Knowledge- + Intelligence-Schicht (C6/C7) läuft zuerst **im Schatten** (parallel, schreibt in `knowledge_objects`, bedient das Frontend noch nicht), bis Contract-Snapshot-Test + Understanding-Goldset sie beweisen. Dann Flag umlegen.

**Begründung:** Der Motor ist ein durchdachter Single-Tenant-Prototyp mit echtem Produktdenken (Trichter-Transparenz, Kosten-Tracking, sauberes Storage-Interface, Flag-Naht). Wir ändern **nicht alles** — wir setzen **einen neuen Kern** (`knowledge_objects` = Vorgang + ein globaler Understanding-Call) auf die vorhandene, wiederverwendbare Substanz und trennen sauber „einmal verstehen (global, KI)" von „mehrfach bewerten (pro Nutzer, deterministisch)". Das trägt bis Version 10 (Radar, Statement-Generator, Landtage) — ohne Kern-Neubau. Das Frontend bleibt unangetastet.
