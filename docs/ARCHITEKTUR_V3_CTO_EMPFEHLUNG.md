# Helmut Datenmotor V3 — Finale CTO-Empfehlung

**Datum:** 2026-07-01
**Modus:** Nur Architektur. Kein Produktionscode geändert.
**Basis:** Unabhängige Tiefenanalyse des gesamten Datenmotors (11 KI-Agenten: 6 Subsystem-Analysen, 3 Kern-Designs, 2 adversarielle Kritiken) — jede Aussage am Code verifiziert, nicht aus dem alten Audit übernommen.

---

## 0. Die eine Entscheidung (30 Sekunden)

> **Wir bauen den Datenmotor um ein „Knowledge Object = politischer VORGANG" herum, nicht um „ein Dokument".**
> Jeder Vorgang wird **einmal, mandantenlos, per KI verstanden** und dauerhaft gespeichert. Danach bewertet der Motor ihn **pro Nutzer rein deterministisch** (ohne KI, erklärbar, testbar) und gibt eine **Entscheidung** aus. Das Frontend bleibt unangetastet — ein Adapter erfüllt exakt den bestehenden Vertrag.

Das ist dein Grundprinzip „einmal verstehen, mehrfach bewerten" — mit **einer wichtigen Korrektur** an deiner Zielarchitektur, die ich unten begründe.

---

## 1. Wichtigste Korrektur an deiner Zielarchitektur

Deine Pipeline: `… → Document Understanding → Knowledge Objects → …` mit der Annahme **„1 Dokument = 1 Knowledge Object"**.

**Das ist der zentrale Konstruktionsfehler — und ich widerspreche dir hier bewusst.**

Der Wissenskern der politischen Domäne ist **nicht das Dokument**, sondern der **Vorgang** (z. B. „Rentenpaket", „Bundestariftreuegesetz", „Bürgergeld-Sanktionen"). Belege:

- **Dein eigener Code beweist es:** `runtime.js` (`clusterRawItems`/`topicClusterKey`) bündelt heute schon mehrere Rohartikel zu **einem Thema**. Die Domäne kreist um Vorgänge, nicht um Artikel.
- **Dieselbe Meldung kommt aus vielen Quellen** (dpa + taz + Ministeriums-PM = 1 Vorgang). Bei Dokument-KOs siehst du denselben Vorgang 3× im Briefing.
- **Deine Vision braucht Verlauf:** „Was hat sich seit gestern verändert?" (`changedSinceLastVisit` ist eine deiner 8 Pflicht-Sektionen), `topicMemory`, `priorityChanges` und der spätere Krisen-/Chancen-Radar brauchen einen **stabilen Vorgangs-Anker über Läufe hinweg**. Ein flüchtiges Dokument-KO kann das nicht.
- **Folgekosten:** Baust du Dokument-KOs, muss beim zweiten Mandat das Vorgangs-Clustering **komplett neu gebaut** werden — genau der teure Kern-Neubau, den wir vermeiden wollen.

**Konsequenz:** Das KO trägt **stabile `vorgang_id`**, bündelt N Rohdokumente (`ko_document_links`), verlinkt verwandte Vorgänge (`ko_relations`), und ist **mandantenlos** (kein `user_id` im KO — sonst ist „einmal verstehen" schon im Datenmodell gebrochen).

### Zwei kleinere Korrekturen
1. **„Dedup vor Understanding" ist zu naiv.** Der heutige Dedup ist nur ein Byte-Hash (`sha256(titel|url|datum)`). Was du brauchst — „drei Quellen, ein Vorgang" — ist ein **minimales Vorgangs-Clustering**. Das ist der **Pflicht-Teil** dessen, was sonst eine „Event Engine" wäre. Wir bauen **nur diesen Pflicht-Teil** (Vorgangs-Identität), nicht die volle Event Engine (Trigger, Reaktionsketten). Ehrlich benannt statt wegdefiniert.
2. **„Matching → Decision" nicht als zwei Schritte, sondern als EINE deterministische Funktion.** Sonst entstehen — wie heute schon (`runtime` + `personalization` scoren doppelt) — zwei divergierende Wahrheiten. `matchAndDecide(ko, profil)` → `{ matchedFeatures[], score, decision }` in einem Schritt.

---

## 2. Zwei Fehler im alten Audit (korrigiert)

Die unabhängige Prüfung hat zwei „kritische" Audit-Risiken widerlegt — sie sind **bereits erledigt**:

| Audit-Behauptung | Realität im Code |
|---|---|
| „TLS-Verifikation global aus (`rejectUnauthorized=false`)" | **Falsch.** Nirgends im Code. `crawler.js` dokumentiert aktive TLS-Prüfung. |
| „KI-Kosten komplett unüberwacht, kein Token-Tracking" | **Falsch.** `recordLlmUsage`/`estimateLlmCost`/`canSpendLlm` existieren und tracken Token/Kosten/Calls pro Tag. |

Das ist wichtig: Die Kosten-Infrastruktur, die V3 braucht, **ist schon da** — sie muss nur von „fail-open" auf „fail-closed" und vom JSON-Blob in eine Tabelle.

---

## 3. Was wir übernehmen (Wiederverwendung)

Der Prototyp ist überraschend substanzreich. Wir behalten viel:

| Baustein | Was & warum |
|---|---|
| **Frontend + Contract** | `client.js`, PWA, `/api/app/start`-Aggregat, `briefing`-Objektform — **bleibt unverändert** (Verdict: keep). |
| **Storage-Interface** | Die ~40 typisierten Funktionen (`saveBriefing`, `getTasks`, …). `server.js` kennt nur diese, nie SQL. Wir tauschen den **Rumpf** (Blob → Postgres), nicht die Signaturen. |
| **Kosten-/Budget-Schicht** | `recordLlmUsage`/`estimateLlmCost`/`canSpendLlm` — übernehmen (fail-closed machen, in Tabelle). |
| **`dip.js`** | Sauberes Modul für die **einzige offizielle, strukturierte Quelle**. Wird **Primärquelle**. |
| **`normalizeRawItem()`-Feldset** | Wird zum eingefrorenen `raw_document`-Vertrag. |
| **Sub-Score-Taxonomie + `reasons[]`** | committee/party/topic/region/risk/chance/urgency … + Begründungssätze = genau die geforderte Erklärbarkeit. |
| **`learning.js`** | Zeit-Decay-Lernmathematik — behalten (stärkere Wirkung). |
| **V2-JSON-Schema + `applyV2Upgrade`-Gate** | Die „Ignorieren→Beobachten bei Mandatsbezug"-Logik ist bereits deterministisch — Blaupause fürs Decision-Gate. |
| **`pipelineDebugReport`-Trichter** | Transparente Pro-Stufe-Zählung — unser Kalibrier-Instrument. |
| **`generateCommunicationDraft` + Kanal-Katalog** | Fundament für den Statement-Generator. |
| **`HELMUT_ENGINE`-Flag-Naht** | Erlaubt rücknehmbare Migration (V2 läuft schon so). |

---

## 4. Was wir ersetzen / neu bauen

| Baustein | Warum weg / neu |
|---|---|
| **Der EINE JSON-Blob** | read-modify-write + last-write-wins + Anzahl-Caps werfen genau das Verständnis weg, das V3 dauerhaft speichern will. → **Postgres, zeilenbasiert, echte RLS.** Bricht heute bei ~20–30 Mandaten. |
| **`knowledge_objects` + `raw_documents`** | Existieren **nicht** (weder im Blob noch in `schema.sql`). **Kern-Neubau.** |
| **Hartkodierte Quellen (`sources.js`)** | → `sources`-Tabelle, Themenfilter strukturiert (nicht in Google-Query-Strings eingebacken). Neues Mandat = Datenzeile, kein Deploy. |
| **Google-News-Monokultur** | Inoffiziell, `batchexecute`-Trick fällt bei Formatänderung **still** auf `""`. → DIP + Direktfeeds priorisieren. |
| **Titel-Hash-Dedup** | → kanonische URL-Normalisierung + Cross-Source-Dedup als eigene Stufe. |
| **Regex-RSS-Parser, keine Retries** | → robuster XML-Parser + Retry/Backoff + Per-Quelle-Circuit-Breaker. |
| **Cem-Ince-/Arbeit-&-Soziales-Hardcodes** | committee=92-Boost, „cem ince"-Bypass, feste Keyword-Blöcke → **profil-datengetriebenes Matching**. Für Mandat #2 sonst wertlos. |
| **Doppel-Scoring** | `runtime` + `personalization` → **eine** `matchAndDecide`-Funktion. |
| **V1-Enrich (N Formulier-Calls/Briefing)** | Widerspricht „einmal verstehen". Entfällt. |
| **Kein JSON-Mode** | Manuelles Parsen → **structured output (JSON-Schema) erzwingen**. Pflicht, wenn KI Fakten liefert. |
| **`canSpendLlm` fail-open** | → **fail-closed**. |
| **Toter Code** | `scoring.ts`, `briefingEngine.ts`, `mockData.ts`, `types.ts`, `prompts.ts`, `runtime.scoreSignal`, `crawlMethod:"manual"` — löschen. |

---

## 5. Die V3-Zielarchitektur

```
  ┌─────────────────────  GLOBAL · einmal für alle · dauerhaft  ─────────────────────┐
  │                                                                                    │
  │  Quellen (DIP + Feeds)                                                             │
  │      ↓        deterministisch                                                      │
  │  Raw Documents  ── kanonisch dedupliziert                                          │
  │      ↓        deterministisch                                                      │
  │  Vorgangs-Cluster  ── exakte Anker (DIP-Referenz) hart; Rest konservativ           │
  │      ↓        ★ KI (der einzige teure Call, 1× pro NEUEM Vorgang)                  │
  │  KNOWLEDGE OBJECT = Vorgang  ── mandantenlos, stabile vorgang_id, multi-doc        │
  │                                                                                    │
  └────────────────────────────────────────────────────────────────────────────────┘
                                   ↓  dasselbe Wissen, viele persönliche Bewertungen
  ┌─────────────────────  PRO NUTZER · deterministisch · 0 KI  ─────────────────────┐
  │                                                                                   │
  │  Matching + Decision  ── eine Funktion, matchedFeatures[] = erklärbar             │
  │      ↓                                                                            │
  │  Personal Briefing  ── Contract-Adapter → Frontend UNVERÄNDERT                    │
  │      ↓        ☆ KI (on-demand, optional, budget-gedeckelt)                        │
  │  Handlungsempfehlung / Statement                                                 │
  │                                                                                   │
  └───────────────────────────────────────────────────────────────────────────────┘
```

### Datenmodell (Kern)
- **`raw_documents`** (global, dedupliziert per kanonischem URL-Hash): das eingefrorene `normalizeRawItem`-Feldset + `canonical_url`, `content_hash`, `cluster_id`.
- **`knowledge_objects`** (global, **mandantenlos**, KEINE Anzahl-Caps — dauerhaft): `vorgang_id`, `ko_version`, `headline`, `gist`, `policy_field[]`, `political_level` (bund/land/eu/kommunal), `actors[]`, `instrument` (gesetzentwurf/antrag/anfrage/…), `stage` (referentenentwurf/kabinett/1. Lesung/…), `regions[]`, `tags[]` (kanonisch, ersetzt Keyword-Regex), `time_signal` + `deadline`, **`inherent_conflict` / `inherent_opportunity` / `citizen_reach`** (je 0–100, nutzerunabhängig — speisen Krisen-/Chancen-Radar ab Tag 1), `best_source_url`, `best_link_type`, `source_trust`, `understanding_model/tokens`.
- **`ko_document_links`** (KO ↔ raw_document, N:M) + **`ko_relations`** (KO ↔ KO: related/supersedes/part_of) — echte Multi-Doc- und spätere Event-Tauglichkeit.
- **`mandate_profiles`** (flexibel, aus `schema.sql` — aktivieren) + neuer `matching_weights` jsonb (Gewichte aus Code raus).
- **`decisions`** (pro Nutzer × KO: score, `matchedFeatures[]`, decision, chance/risk, status_change) + **`topic_memory`**, **`interactions`**, **`sources`**, **`llm_usage`**.

### Wo KI läuft — und wo bewusst nicht
- **★ Document Understanding (global, 1× pro neuem Vorgang):** der **einzige strukturell unverzichtbare** KI-Call. Freitext → strukturierte, quellenunabhängige Semantik (Akteure, Vorhaben, Stadium, Chance-/Risiko-Signatur, kanonische Tags). Deterministisch nicht lösbar (Synonyme, Flexion, Kontext). **Geteilt über alle Nutzer und über die Zeit** → sublineare Kosten.
- **☆ Statement / Helmut-Einschätzung (pro Nutzer, on-demand):** natürlichsprachliche Formulierung, budget-gedeckelt, mit deterministischem Fallback. Entscheidet **nichts**.
- **Bewusst KEINE KI:** Ingestion, Dedup, Clustering, Matching, Scoring, Ranking, Decision, Adapter — alles deterministisch (dein Constraint 3) und dadurch **erklärbar** (Constraint 4) und **testbar**.
- **KEINE Vektor-DB.** Bei 1 geteiltem Dokumentenpool + KI-normalisierten Tags bringt sie nichts und widerspricht der Erklärbarkeit. Optional später **eine** `pgvector`-Spalte in `knowledge_objects` — kein Zweitsystem.

---

## 6. Kosten & Skalierung

- **1 Testnutzer:** KI-Kosten nur für **neue Vorgänge** (~einige Dutzend/Tag nach Dedup) — nicht pro Briefing, nicht pro Nutzer. Matching/Decision/Render = 0 KI. Grob **~30–80 Understanding-Calls/Tag total** (gpt-5-mini-Klasse), budget-gedeckelt.
- **1 → Tausende ohne Umbau:** Der teure Understanding-Call ist **geteilt** — dasselbe KO bedient alle passenden Nutzer. KI-Kosten skalieren mit **Anzahl Dokumente**, nicht mit **Nutzer × Dokumente**. Grenzkosten pro zusätzlichem Nutzer = deterministisches Matching (Cent-Bereich).
- **Orchestrierung:** Für den Start (1 → Dutzende Mandate) bleibt der **synchrone Cron** — kein Queue-Vorbau (Constraint 6). Aber: **globaler Understanding-Lock ab Tag 1** (nicht per-Mandat), sonst verdoppeln überlappende Cron-Läufe die KI-Kosten. Job-Signaturen bleiben stabil → späterer Fan-out (Queue/Worker) ohne Kern-Neubau, erst bei Hunderten.
- **Provider:** Azure OpenAI EU (DSGVO) bleibt Standard; die Provider-Naht (`requestOpenAI`) erlaubt später einen zweiten Anbieter, ohne den Kern zu berühren.

---

## 7. Die 6 Dinge, die ab Tag 1 mitgebaut werden MÜSSEN

Diese Punkte hat die adversarielle Kritik als „still brechend" identifiziert — sie sind nicht verhandelbar:

1. **Globaler Understanding-Lock** (nicht per-`politicianId`) + idempotenter `content_hash`-Upsert **vor** dem KI-Call. Sonst: doppelte Kosten bei Cron-Überlappung (bricht bei Mandat #5–10).
2. **`canSpendLlm` fail-closed** + kein Doppel-Enrich (heute lösen `linkStrictLive` + `linkStrictFallback` zwei Calls aus).
3. **JSON-Schema / structured output erzwingen** (heute manuelles Parsen — bei KI-getriebenen Fakten inakzeptabel).
4. **Frontend-Vertrags-Fallen:**
   - **DIP-Falle:** `hasPreciseSource()` im Client filtert **jede** Quelle mit `linkType ≠ 'direct'` **lautlos** raus. Ein DIP-Item mit `linkType:'dip'` würde verschwinden. → Adapter setzt für auflösbare Deeplinks (inkl. DIP) `linkType='direct'`.
   - **Doppelter Schwellen-Vertrag:** Der Client **rechnet die Entscheidung selbst** aus `relevance_score` nach (`≥60` → „Sofort reagieren", `≥40` → „Beobachten"). Server-Decision und Client-Schwelle müssen übereinstimmen.
   - **Exakte Enums:** `decision ∈ {'Sofort reagieren','Beobachten','Ignorieren'}`, `priorityType ∈ {action,watch,chance,risk,ignore}` — Abweichung bricht **still** (kein Crash, nur kaputtes Styling).
   - → **Contract-Snapshot-Test** gegen die heutigen Response-Objekte, inkl. Server-Decision == Client-nachgerechnete Decision.
5. **Understanding-Eval-Goldset** (20–30 handgeprüfte KOs): geteiltes Verstehen = geteilter Fehler. „JSON-Schema erzwingen" garantiert **Form**, nicht **Korrektheit**. Bei 1 Nutzer billig aufzubauen.
6. **`content_hash`/Dedup-Kalibrierung überwachen** (`dup_rate` im Debug-Report): zu grob = Vorgänge verschmelzen falsch; zu fein = Kostenleck. Google-Titel-Drift kann den teuersten Schritt unbemerkt verdoppeln.

---

## 8. Umsetzungsplan (kleine, testbare, rücknehmbare Commits)

Jeder Commit: klein · testbar · per Flag rückgängig. Nach jedem Commit: Stopp + Zusammenfassung.

**Phase 0 — Sicherheitsnetz (kein Verhaltenswechsel)**
- **C1** `canSpendLlm` fail-closed + Skelett des globalen Understanding-Locks (hinter Flag, inaktiv).
- **C2** Contract-Snapshot-Test des heutigen `/api/app/start` (Sicherheitsnetz vor jeder Änderung).
- **C3** DIP als Primärquelle aktivieren (Key setzen, in Crawl verdrahten — Modul existiert schon).

**Phase 1 — Datenmodell (additiv, noch ungenutzt)**
- **C4** Tabellen `raw_documents`, `knowledge_objects`, `ko_document_links`, `ko_relations`, `sources`, `llm_usage` + RLS-Policies.
- **C5** Storage-Funktionen `saveRawDocument` / `saveKnowledgeObject` / `getKnowledgeObjectByVorgang` (hinter Flag, Blob unangetastet).

**Phase 2 — Ingestion → Understanding (global)**
- **C6** Kanonische URL-Normalisierung + Cross-Source-Dedup-Stufe → `raw_documents`.
- **C7** Deterministisches Vorgangs-Clustering + `understandDocument()` (JSON-Schema, globaler Lock) → `knowledge_objects`.

**Phase 3 — Matching / Decision / Adapter (pro Nutzer)**
- **C8** `matchAndDecide(ko, profil)` deterministisch, profil-datengetrieben, `matchedFeatures[]` — ersetzt `scoreAgainstMandate` hinter `HELMUT_ENGINE=v3`.
- **C9** `toBriefingContractV3`-Adapter (bestehende Item-Felder + DIP-`linkType='direct'`) hinter Flag.

**Phase 4 — Umschalten & Aufräumen**
- **C10** Flag für den 1 Testnutzer umlegen, `pipelineDebugReport` beobachten, dann toten Code + Hardcodes löschen.

---

## 9. CTO-Gesamturteil

Der bestehende Motor ist ein **durchdachter Single-Tenant-Prototyp mit echtem Produktdenken** (Trichter-Transparenz, robuste Fallbacks, DSGVO-EU-KI, bereits vorhandenes Kosten-Tracking, sauberes Storage-Interface, eine Flag-Naht für risikoarme Migration). Er ist aber ein **regelbasiertes System mit KI-Lack**, verankert auf **einem** Abgeordneten, in **einer** JSON-Datei, aus **einer** Funktion.

Für V3 ändern wir **nicht alles** — wir setzen **einen neuen Kern** (`knowledge_objects` als Vorgang + ein globaler Understanding-Call) auf die vorhandene, wiederverwendbare Substanz und trennen sauber **„einmal verstehen (global, KI)"** von **„mehrfach bewerten (pro Nutzer, deterministisch)"**. Das Frontend bleibt unangetastet.

**Das trägt Version 10:** Chancen-Radar, Krisen-Radar, Statement-Generator, Delegation, Landtage, Public Affairs werden zu **Konsumenten desselben KO-Stroms** — ohne Kern-Neubau. Die spätere Event Engine dockt an `stage`/`ko_relations`/`time_signal` an, die ab Tag 1 im Modell stehen.

**Genau so bauen wir Helmut.**
