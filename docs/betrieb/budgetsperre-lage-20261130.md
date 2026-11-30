# Budgetsperre der Lage: Ursache und Fix (30.11.2026)

**Status:** Ursache belegt, Fix im Code, Tests grün. Kein Budget erhöht.

## 1 · Befund (Production, 30.11.2026)

Beide Lage-Läufe (06:45 und 06:55 Berlin) wurden übersprungen. Der echte
Skip-Grund steht im Kostenlog (`llmUsage`, Blob):

```
skipped-lageBriefing | fail | daily-llm-budget-reserved-for-understanding   (2×)
```

Verbrauch zur selben Zeit: **106 von 300** Calls, **0,78 von 2,00 USD**. Das
Budget war also **nicht** erschöpft.

## 2 · Ursache

`reserveLlmCall` (Choke-Point vor jedem Modellaufruf) rechnet für **nicht
priorisierte** Aufrufe:

```
rohMax        = Tagesdeckel − Verstehens-Reserve
effectiveMax  = max(0, rohMax − Vorrangabzug)
```

Der Tagesdeckel wurde am 29.11. von **2416 auf 300** gesenkt. Die Verstehens-Reserve
`HELMUT_LLM_RESERVE_UNDERSTANDING` blieb jedoch auf dem alten Wert **702** stehen
(belegt im Env-Inventar: „2416; Understandingreserve 702").

Damit: `300 − 702 = −402` → `effectiveMax = 0`. Jeder nicht priorisierte Aufruf
(Lage, Büro, Kommunikation) wird ab dem ersten Call abgelehnt — unabhängig vom
echten Verbrauch. Nur `understanding` (priorisiert) läuft weiter.

Der Fehler textet die Reserve als Grund, weil `used (106) < limit (300)` gilt.

## 3 · Änderung

`lib/helmut/storage.js`, `llmUnderstandingReserve(limit)`:

* Eine Reserve, die den **halben Tagesdeckel** übersteigt, wird auf diesen Wert
  begrenzt (bei 300 also 150). Sie wird **nie erhöht**, der Deckel bleibt 300.
* Einmalige Warnung im Log, damit eine Fehlkonfiguration nicht still bleibt.
* Die bestehende Semantik (Reserve schützt Understanding vor Verdrängung) bleibt:
  bei Limit 10 und Reserve 4 reserviert sie weiterhin 4 (Test 4 unverändert).
* Alle Aufrufer übergeben jetzt den Deckel mit (`reserveLlmCall`,
  Untergrenzen-Rechnung, Warnung, Admin-Auswertung).

Kein neuer Env-Wert nötig, keine Migration, keine Budgeterhöhung. Wirkung nach
Deployment: Bei 106/300 und Reserve 702 (jetzt wirksam 150) bleiben 44 Calls für
Lage und Büro.

## 4 · Abnahme

* `scripts/llm-reservation-test.js` — neuer Fall 4b: Deckel 300 + alte Reserve 702
  → `p_max = 150`, Lage bei Stand 106 **erlaubt**; 40/40 grün.
* `scripts/verdraengungsschutz-test.js` 42/42
* `scripts/llm-usage-breakdown-test.js` 26/26
* `scripts/kostenmessung-test.js` 129/129 — der fruehere Fehlschlag
  („scheduler.js: jeder Aufruf reicht runId durch") war ein Testfehler: die
  Pruef-Regex endete am ersten verschachtelten `})` und schnitt das `runId` ab.
  Ersetzt durch eine Klammerbilanz mit Kommentarbereinigung (30.11.2026).

## 5 · Offen

* Empfehlung: `HELMUT_LLM_RESERVE_UNDERSTANDING` in Vercel auf einen Wert passend
  zum Deckel setzen (z. B. 90 = 30 %). Der Code-Fix macht das nicht mehr zwingend,
  aber die Konfiguration bleibt sonst irreführend.
* Die Lage-Neuerzeugung läuft erst wieder im morgigen Cron (06:45 Berlin) bzw.
  durch einen manuellen Admin-Lauf.
