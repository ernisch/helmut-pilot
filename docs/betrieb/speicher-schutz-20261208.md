# Speicherschutz im Morgenlauf (08.12.2026)

Datum: 08.12.2026, Zeiten Berlin (`Europe/Berlin`).
Ziel: **minimal notwendige Absturzpraevention mit vorhandenen Mechanismen** — keine neue
Infrastruktur, keine Migration, keine Budget- oder Sicherheitsaenderung.

## 1 · Ausgangslage (belegt) und Korrekturen

- Der Morgenlauf starb am 07.12.2026 waehrend der Briefing-Erzeugung; der letzte DB-Aufruf
  war `getBriefingFenstergrundlage`. Die damals kumulativ >100 MB grosse Kettenabfrage ist
  mit `e89d987c` behoben. [Beleg](morgenbriefing-speicherkette-20261207.md)
- `OOM` als Ursache ist eine **Inferenz**, kein Messwert. Der zweite Neustart am 07.12.
  um 17:12 geschah **ohne laufenden Anwendungslauf**; RAM-/Swap-/Host-Protokolle sind
  nicht belegt. Diese Schicht schuetzt deshalb bewusst nur den eigenen Prozess.
- Einzelne `briefings`-Zeilen bleiben sehr gross (bis 18,6 MB Text, 7,3 MB gespeichert).
  Der Speicherbedarf des Prozesses ist damit nicht auf null. [Speicherlast DB](speicherlast-20261206.md)
- **Timeout korrigiert:** `authenticator` hat `statement_timeout=8s`; `service_role` hat
  keinen eigenen Override und erbt diese 8 s. Es wird **nicht** auf 15 s erhoeht.
  [Ablauf und Grundlage](starttor-full-packet-optin-20261013.md)
- **Groesse unveraendert:** `main-auth` bleibt bei 7.865.676 B (`text_bytes`, 7,87 MB) und
  1.777.813 B (`stored_bytes`, 1,78 MB). Dieser Branch reduziert den Blob **nicht**; es wird
  keine Groessenreduzierung behauptet.

## 2 · Was gebaut ist (drei Teile, ein Pfad)

### 2.1 Messbare Schutzschaltung — `lib/helmut/speicher-schutz.js`

Reine Mess-/Entscheidungsschicht, offline und injizierbar (`process.memoryUsage()`,
`v8.getHeapStatistics().heap_size_limit`), kein Netz, keine DB, keine Uhr, keine KI.

| Schalter | Bedeutung | Standard |
| --- | --- | --- |
| `HELMUT_SPEICHER_SCHUTZ` | `off`/`false`/`0` schaltet die Schaltung ab | **AN** |
| `HELMUT_SPEICHER_HEAP_ANTEIL` | Vertagung ab diesem Anteil der V8-Heapgrenze (nur `0 < x < 1`) | `0.85` |
| `HELMUT_SPEICHER_RSS_MB` | zusaetzliche Vertagung ab dieser RSS-Groesse | `0` (aus) |

- **Fail open:** ist keine Messung moeglich, wird **nicht** gebremst (`grund: "nicht-messbar"`).
  Eine kaputte Messung darf den Betrieb niemals anhalten.
- **Ehrlich:** jede Entscheidung liefert Messwert und Schwelle mit (`beschreibe()` = eine
  Logzeile, kein JSON-Dump).
- Die Schwelle `0.85` ist bewusst hoch: sie soll den Notfall bremsen, nicht den Normalbetrieb.
  Die optionalen RSS-Grenze existiert, weil `heap_size_limit` im Prozess konfiguriert ist und
  nicht zwingend dem Container-Deckel entspricht — sie ist **nicht** gesetzt und nicht geraten.

### 2.2 Kontrollierte Vertagung — `lib/helmut/cron-fairness.js`

Neuer Ausgang `AUSGANG_SPEICHERDRUCK = "speicherdruck"` (Rang 2, endgueltig, nie `begonnen`):

- `runTenantsFairly({ vorpruefung })` ruft die Vorpruefung **vor** Scheibenpruefung,
  Versuchsvermerk und Facharbeit auf. Vertagung liefert
  `{ skipped: true, vertagt: true, reason, vertagungsdetail?, speicher? }` und **keinen**
  Versuchsvermerk; sync und async Pruefungen sind erlaubt, ein Fehler der Pruefung gilt als
  erlaubt.
- `laufAbschlussPatch` fuehrt `speicherdruck` als eigene Liste; der Lauf wird `teilweise`
  statt `abgeschlossen`. `rekonstruiereLauf` zaehlt vertagte Mandate zu `nichtBegonnen`.

### 2.3 Automatische Wiederaufnahme — `server.js`

Der Morgenlauf uebergibt `vorpruefung: () => speicherSchutz.pruefe()`. Weil vertagte Mandate
nicht als versucht gelten, stehen sie nach der bestehenden Fairness-Rotation im **naechsten
Lauf wieder vorn** — kein neuer Cron, keine neue Tabelle, keine Queue.

Sichtbarkeit ohne zusaetzlichen Schreibvorgang: die Fairness-Protokollzeile traegt
`vertagt=<liste>`; zusaetzlich eine `console.error`-Zeile je Lauf. Bewusst **kein** DB-Write
in diesem Moment — der Prozess steht unter Druck.

## 3 · Was diese Schicht NICHT leistet

- **Kein** Schutz vor Plattform-/Host-Neustarts (17:12-Fall ohne laufenden Anwendungslauf).
  Eine prozesslokale Messung kann einen Host-Neustart nicht verhindern.
- **Keine** Speicherfreigabe, kein erzwungenes GC, keine Reparatur — sie bremst nur.
- **Keine** Aussage ueber den Container-Deckel; die RSS-Schwelle muesste aus echten
  Messwerten gesetzt werden, nicht geschaetzt.

## 4 · Ein doppelter Voll-Payload-Leseweg geschlossen (belegt)

`quittierteFenstergrundlage` las die Briefingzeile zweimal voll: einmal als Kette-Abtastung,
einmal als gebundene Stufe. `getBriefingFensterKette` legt die bereits gelesene Zeile jetzt
nicht-aufzaehlbar als `kette.zeile` ab (Iteration/JSON unveraendert); `getBriefingFensterVorgaenger`
akzeptiert sie als `deps.zeile` und prueft sie **strikt** gegen `id`/`user_id`/`slot`
(`briefing-fenster-bindung`) — eine falsche Zeile ist ein Fehler, keine stille Ausweichlesung.
Ohne `deps.zeile` bleibt der alte Weg. Einsparung: ein Volltransfer je Mandat.

## 5 · Verbleibende grosse JSON-Abrufe (geprueft, unveraendert)

Alle Zeilenangaben zum Stand dieses Branches. **Nichts davon wurde umgebaut** — jeder Punkt
braucht eine eigene Entscheidung, teils eine Freigabe.

| Ort | Was | Beurteilung |
| --- | --- | --- |
| `lib/helmut/storage.js:6096` `getRenderedBriefingV3` | `select=*` auf `briefings` (eine Zeile, `limit=2` zur Eindeutigkeit) | Payload **ist** das Produkt; Feldauswahl wuerde den Aufrufer brechen. Unveraendert. |
| `lib/helmut/storage.js:6245` `listRenderedBriefingsV3ForTenants` | `select=*` gestapelt (100 IDs) fuer alle Mandate eines Tages; Aufrufer u. a. Frischeabdeckung im Morgenlauf | **Groesster verbleibender Kandidat:** der Aufrufer (`briefing-lauf.js` `ladeTageslaeufe`) wertet ueber `ausZeile` aus. Eine Feldauswahl braucht eine eigene, getestete Vertragspruefung. |
| `lib/helmut/storage.js:1340` | `raw_documents?id=in.(...)&select=*` | volle Rohdokumente, fachlich noetig (Provenienz). |
| `lib/helmut/storage.js:1684–1687` | `publishers`/`retrieval_paths`/`source_packages`/`package_paths` `select=*` | Kataloglisten, gedeckelt (500–5000). |
| `lib/helmut/storage.js:975` `saveSourceModeShadowRun` | `readAuthStore()` (Vollblob) + `writeAuthStore()` | Volltransfer des 7,87-MB-Blobs fuer einen kleinen Messbericht. Feldbezogener Pfad existiert (`readAuthStore({fields})` / `writeAuthStoreScoped`). |
| `lib/helmut/storage.js:3391/3426` Pipeline-Lock (Blob-Fallback) | Vollblob lesen + schreiben je Acquire/Release | existiert nur ohne `HELMUT_ATOMIC_LOCK=on`; laut [Env-Inventar](env-inventar.md) laeuft in Production der atomare RPC-Pfad, der den Blob nicht anfasst. Damit ist dieser Punkt vor allem Rueckweg, kein Dauerlasttreiber. |
| `lib/helmut/storage.js:3513/5560/5585/8223` | `saveAdminRecoveryLastRun`, `saveUnderstandingRetries`, `saveUpdateRetries`, `saveMonitoringDeliveryState` | je Vollblob-Lesen + Vollschreiben fuer wenige Skalarfelder. `mutateAuthStore({fields})` kann feldbezogen lesen/schreiben — dort aber CAS-gebunden, nicht 1:1 ersetzbar. |
| `lib/helmut/accounts.js:436/532/546/555` | `deleteUser`, `extendSession`, `destroySession`, `destroyUserSessions` je Vollblob | Session-Pfade im Login; Feldauswahl (`sessions`) denkbar, aber CAS-/Verifikationslogik betroffen. |
| `server.js:3076/3122/3165/7804/9394/9958/9966` | `readAuthStore()` (Vollblob), teils als Lock-Probe oder Vorher/Nachher-Vergleich | teils nur lesend fuer einen Vergleich; jede Stelle einzeln bewerten. |

Bewertung: das Schreibverhalten auf `main-auth` ist Gegenstand von #1552 (Auth-Blob-Schreiblast).
Dieser Branch aendert dort nichts.

## 6 · Pruefungen (tatsaechlich gelaufen, lokal)

| Suite | Ergebnis |
| --- | --- |
| `scripts/speicher-schutz-test.js` (neu) | **31 PASS, 0 FAIL** |
| `scripts/morgen-paketnachweis-test.js` | **25 PASS, 0 FAIL** (inkl. „Speicherdruck vertagt das Mandat ehrlich und schreibt nichts") |
| `scripts/briefing-fenster-checkpoint-test.js` | **14/14** (Kette = 1 Zeilenlesevorgang, Bindungspruefungen) |
| `scripts/cron-fairness-test.js` | **292 PASS, 0 FAIL** |
| `scripts/cron-fairness-persistenz-test.js` | **54 PASS, 0 FAIL** |
| `scripts/cron-globalphase-test.js` | **194 PASS, 0 FAIL** |
| `scripts/cron-abdeckung-test.js` | **20/20** |
| `scripts/stoerungswahrheit-test.js` | **26 PASS, 0 FAIL** |
| `scripts/pipeline-zeitbudget-test.js` | **22 PASS, 0 FAIL** |
| `scripts/tenant-narrativ-test.js` | **93 PASS, 0 FAIL** |
| `scripts/vorgangskontext-test.js` | **103 PASS, 0 FAIL** |

Alle Laeufe ueber `node scripts/lokal.js scripts/<suite>.js` (kein Netz, keine DB, keine KI).
Die beiden PR-Pflichtchecks laufen unveraendert in der CI am exakten PR-Kopf.

## 7 · Grenzen und Rueckweg

- Keine Migration, keine neue Tabelle, keine neue Ressource, kein Budget, keine Timeout-Aenderung.
- Rueckweg ohne Deployment: `HELMUT_SPEICHER_SCHUTZ=off` — dann verhaelt sich der Morgenlauf
  exakt wie vorher (keine Messung, keine Vertagung).
- Wirkung im Normalbetrieb: keine. Gebremst wird nur oberhalb der Schwelle; die Vertagung ist
  ein ehrlicher Skip mit Wiederaufnahme, kein Fehler und kein stilles Gruen.
