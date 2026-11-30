# Motor-Status: Fehlalarm beseitigt (30.11.2026)

## Befund

Der Motor-Status (`lib/helmut/motor-health.js`, `pruefeSlotQuittungen`) meldete
taeglich fehlende Pflichtslots fuer Prozesse, die im Normalbetrieb nicht laufen:

- `warteschlange-pipeline@16:00Z`
- `understanding-cron@05:30Z` und `@21:30Z`

Seit der Quellenarchitektur vom 23.11.2026 arbeitet der Motor als Hetzner-Worker
im 15-Minuten-Takt (`worker.js` -> `runCronUeberWarteschlange("crawl")`) und
erledigt Planung, Quellenabruf und Verstehen in einem Lauf; quittiert wird als
`warteschlange-crawl`. `vercel.json` fuehrt nur Lage- und Morgenbriefing
(`/api/cron/lage-briefing`, `/api/cron/morning-briefing`).

## Belege (Production, rein lesend, 30.11.2026)

- 7 Tage `process_runs`: nur `warteschlange-crawl`, `briefing-morning`,
  `briefing-lage` und `quellen-abdeckung` haben Quittungen.
  `warteschlange-pipeline` und `understanding-cron`: **0 Quittungen**.
- Trotzdem wurden `document_understanding`-Auftraege am 30.11. **71x** erledigt —
  der Motor arbeitet, nur unter dem Namen `warteschlange-crawl`.
- 48 h Quittungen durch `pruefeSlotQuittungen`: vorher
  `fehlendeSlots = [warteschlange-pipeline@16:00Z, understanding-cron@05:30Z, understanding-cron@21:30Z]`,
  nach der Aenderung `fehlendeSlots = []`.

## Aenderung

Neue Plan-Eigenschaft `nurManuell` fuer die beiden genannten Prozesse:

- Fehlt ein Lauf im Slotfenster, ist das keine Stoerung mehr.
- Liegt eine Quittung im Slotfenster (manueller Lauf), wird ihr Ergebnis
  unveraendert ausgewertet (Erfolg, Leerlauf, Stoerung).
- Die Rueckschau ausserhalb des Rasters bleibt aktiv, ein fehlgeschlagener
  Handlauf bleibt also sichtbar.

Unveraendert: ein fehlender `warteschlange-crawl`-Slot bleibt Rot;
Verstehens-Frische bleibt ueber `verstandenAlterMs` geprueft;
`understanding-rueckstand` bleibt mit `selbstAnker` unveraendert.

## Abnahme

- Neue Regressionstests `M1`/`M2` in `scripts/motor-health-test.js`
  (M1 ist ohne die Aenderung nachweislich rot).
- `motor-health-test` 69/69, `minimal-cron-test` 39/39,
  `verstehen-rueckstand-test` 71/71, `cron-fairness-test` 288/288,
  `github-direkt500-test` 32/32, `pipeline-status-test` 14/14.
- `watchdog-pipeline-check-test` 8 PASS / 20 FAIL: vorbestehend auf `3c528655`,
  Fehlerbild „Regel-Kadenz aus vercel.json nicht ermittelbar", nicht Teil dieser
  Aenderung.

## Nachtrag 30.11.2026: Tagesautomatik nach Spiegel-Kopierfehler

**Befund.** Um 10:15 UTC scheiterte ein Quellenlauf an der Kopie in den Blob
(`reason: blob-spiegel-fehlgeschlagen`, `error_class: warteschlange-nicht-verfuegbar`).
Die relationale Bilanz war vollstaendig (Ziel 7 = 5 erledigt + 2 wiederholt,
0 verlorene Leases). `lib/helmut/quellen-automatik.js` wertete das als
`automatik-startfehler` und startete danach **keinen** weiteren Lauf mehr:
2,5 h Stillstand, 83 Auftraege blieben liegen.

**Aenderung.** `einzelFehlerFortsetzbar` akzeptiert jetzt zusaetzlich einen
`blob-spiegel-fehlgeschlagen`-Lauf (`partial` oder `failed`) — aber nur bei
vollstaendiger Zaehlung, `zielmenge > 0` und `leaseVerloren = 0`.
Ein Kopierfehler verliert keine Arbeit: die Warteschlange ist die Wahrheit,
der Spiegel wird beim naechsten Lauf nachgezogen.

**Weiter gesperrt:** unvollstaendige Zaehlung, verlorene Leases, Status
`running`/`timeout`, und `warteschlange-nicht-verfuegbar` ohne Spiegelbezug.

**Abnahme.** `quellen-automatik-tagesfortsetzung-test` 9/9 (neu: Productionfall
10:15 UTC setzt fort; ohne vollstaendige Bilanz oder bei Leaseverlust bleibt gesperrt),
`quellen-automatik-test` 16/16, `quellen-automatik-route-test` 7/7.

**Wirkung im Betrieb.** Der Worker versucht es alle 15 Minuten erneut; nach dem
Deployment setzt die Automatik von selbst fort — kein manueller Eingriff noetig.

Keine Aenderung an Budget, Quellen, Cron-Zeitplaenen, Produktionsdaten oder der
Lage-Erzeugung.
