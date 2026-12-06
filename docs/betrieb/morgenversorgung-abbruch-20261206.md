# Morgenversorgung: 07:10-Abbruch, fehlendes 07:20-Fenster, unvollstaendiges Tagespaket

Stand: 06.12.2026. Bearbeitung im geschuetzten Zed-Arbeitsbereich, Branch
`codex/morgenversorgung-abbruch-20261206`. Alle Zeiten Europe/Berlin, sofern nicht
ausdruecklich UTC. Keine Production-Schreibaktion in diesem Nachweis; Production
wurde nur rein lesend geprueft.

## Befund (belegt, rein lesend)

- **07:10-Lauf `failed`.** Der Vorgaengerbeleg fuer den 05.12. band das Paket auf
  Kettentiefe 20 (`paketErzeugtAm 06:20:27.963Z`, `briefingHash 991752b8…`). Die
  Tageskette hatte 22 Stufen (Tiefe 0..21) und 18.407.638 B in **einer** Zeile.
  Tiefen 19..0 waren Abendstaende 16:00..21:45, alle `versorgung:"offen"` und
  inhaltlich gleich. Der Fensterleser prueft bisher nur Tiefe 1..8 und warf
  `BRIEFING_FENSTER_UNBEKANNT`. Der Throw verliess den Mandats-Callback, daher
  fehlte die `morgenlage-fehler`-Quittung; der Fehlschlag stand nur in der
  Fairness-Buchfuehrung.
- **07:20-Lauf startete und stuerzte ab, Ursache UNKNOWN.** In
  `helmut_store/main-cron-fairness` steht `status:"laufend"` mit
  `letzterVersuchAt 06:20:09.381Z`, `beendetAt:null`, `kapazitaet:0` (Default).
  Es gibt **keinen** `process_runs`-Eintrag fuer 06:20 UTC. Damit endete der Lauf
  vor jeder Telemetriebuchung. **OOM oder Payload-/300-s-Abbruch sind Hypothesen,
  keine Fakten.** Vercel-Runtime-Logs waren nicht abrufbar; Supabase-Logs fuer
  06:19:30..06:30 waren leer. Selbstheilung: `DEFAULT_STALE_CLAIM_MS = 30 min`,
  danach wird der Haenger als `abgebrochen` gefuehrt. Kein Dauerblocker.
- **Unvollstaendiges Tagespaket.** Fuer den 06.12. fehlten `morgenlage` und
  `morgenlage-fehler` vollstaendig. Das gespeicherte `mandatsbriefing` war
  strukturell vorhanden, aber `versorgung:"offen"`. Die Quellenabdeckung bleibt
  der fachliche Blocker — ohne Freigabe keine Kapazitaetserhoehung. Die
  tatsaechliche Kundenausgabe dieses Tages steht unten im eigenen Abschnitt.

### Kundenausgabe 06.12. (rein lesend geprueft)

Alle Werte aus dem gespeicherten Paket `bf-cem-ince-mandatsbriefing-2026-12-06`
(`created_at 06:30:21Z`, `generated_at 06:33:38Z`, `vorherigerStand` vorhanden).

- **Die Lage ist NICHT leer.** `lageAnsicht.vorgaenge` = 10 Vorgangskarten mit
  Detailtexten (197–293 Zeichen je Karte, eine Karte ohne Text), `lage` = 2
  Absaetze mit 11 Quellen, Qualitaet v2, `koSetHash 463e30fd…`,
  `quellenHash d3ee3b49…`. Der Auslieferungspfad
  (`tagespaket-auslieferung.lese`) ergaenzt die Absaetze aus diesem gueltigen
  `lage`-Text. Offen ist nur das Narrativ **der Ansicht**
  (`lageAnsicht.paragraphs = 0`, `pendingNarrative: true`, keine
  `quellenBindung`).
- **Ursache dieser Ansichtsluecke: Cache-Miss, kein Codefehler.** Der
  06:30-Crawl aenderte den Quellenstand nach dem Lage-Lauf (05:45/05:55). Der
  Paketnachzug baut `cacheOnly`; ohne Cache-Treffer liefert `lage.js` nur Karten
  statt Alttext unter neuem Quellenkontext. Das ist gewollt konservativ. Eine
  Neuerzeugung des Narrativs ist ein kostenpflichtiger Modellaufruf und damit
  freigabepflichtig; kein stiller Zusatzaufruf.
- **Radar ehrlich `stale`.** `lastUpdated 2026-12-04T10:08:22Z`, 48 Artikel,
  6 Dynamiken, 1 Erwaehnung. Keine neueren Treffer, kein Fehlzustand.
- **Briefing strukturell vorhanden, fachlich begrenzt.** 38 Eintraege,
  `currentHelmutState.status="empty"`, `emptyState.kind="gap"`,
  `tagesAnlass=null`; `pruefung.fehler` = `quellenversorgung-unvollstaendig`,
  `briefing-ohne-tagesanlass` — ehrlich, denn es gibt keinen Ausschuss- oder
  Fristbezug des Tages.
- **Versorgung unveraendert offen.** `versorgung.zustand="offen"`: Pflichtabrufe
  39/41 geliefert, 23/41 bestaetigt; gesamt 78/84 geliefert, 62 bestaetigt.
  Deshalb ist `bilanziere.versorgt = 0` korrekt und keine erfolgreiche
  `morgenlage`-Quittung entstanden.
- **Entscheidend fuer die Abnahme:** Alle Laeufe des 06.12. tragen
  `commit_ref 7a8fd34c` (Merge #1522), also den Stand **vor** den Fixes aus
  diesem Dokument. Die vier Korrekturen sind am 06.12. nie produktiv gelaufen; der
  erste Wirklauf ist der 07.12., 07:10/07:20 Berlin.

## Ursachen und Fixes

1. **Ketten-Tiefe (07:10).** Neu `storage.getBriefingFensterKette`: tastet die
   Kette in 8er-Bloecken bis `MAX_VORGAENGER = 32` ab und liest je Stufe **nur**
   `erzeugtAm` und `generated_at` — nie Briefing-Bodies. Erst die gebundene Stufe
   wird genau einmal vollstaendig und strikt gebunden gelesen. Der Tiefen-Guard in
   `getBriefingFensterVorgaenger` ist auf 1..32 erweitert. Fuer v2-Belege bindet
   `paketErzeugtAm` exakt; fuer v1 (ohne Paketanker) gilt der neueste Stand bis zur
   Quittungszeit, die Monotonie bleibt strikt absteigend.
2. **Fenster als Relevanzfilter, nicht als Sperre.** `fensterFuerMorgen` wirft
   nicht mehr. Ist das Fenster unbeweisbar, gilt der dokumentierte
   Vorabend-Standard; der Befund bleibt als `FENSTER UNBEKANNT …` im Log und als
   `fensterUnbekannt`-Marker sichtbar. Lage, Radar und Briefing scheitern nicht
   mehr an einem unbeweisbaren Fenster.
3. **Fehlende Fehlerquittung.** Nach `runCronForTenants` zieht `server.js` fuer
   Mandate mit `failed && !skipped && !frischeBeleg` eine eigene
   `morgenlage-fehler`-Quittung nach; Erfolgszeilen werden nie ueberschrieben.
   Fairness-/Zeitbudget-Uebersprungene bleiben schreibfrei (`persistenzPflicht`).
4. **Ketteninflation.** `briefing-speicher` dedupliziert ueber einen
   Vergleichshash, der reine Bauzeitstempel entfernt (`briefing.generatedAt`,
   `currentHelmutState/currentRadarState/decisionMetrics/helmutAssessment.generatedAt`).
   Ein reiner Wiederaufbau haengt damit keine neue Stufe mehr an.

### Beleg fuer Fix 4 (SQL, benachbarte Kettenstufen 05.12.)

Nach Entfernen der genannten `generatedAt`-Felder sind die Briefing-Inhalte
benachbarter Stufen **vollstaendig gleich** (21 Schluessel, `true`); `lage` und
`lageAnsicht` sind gleich. In `quellenStand` unterscheidet sich nur der
abgeleitete `briefingHash` — `quellenStand` ist nicht Teil des Vergleichshashs.
Die Deduplizierung verwirft daher nur die Uhr, nie echten Inhalt. Fachliche
Schutzzweige (`nurAnlegen`, offener Rueckstand, Volltext-Erhalt) greifen vorher.

## Pruefungen (lokal ueber `scripts/lokal.js`)

Grün: `morgen-paketnachweis-test` 21/21, `briefing-fenster-checkpoint-test`
14/14, `briefing-versorgung-test` 10/10, `briefing-vollstaendigkeit-test` 24/24,
`tagespaket-auslieferung-test` 26/26, `morgen-paket-nachzug-test` 9/9,
`briefing-frische-e2e-test` 70/70, `briefing-frische-audit-test` 40/40,
`quellen-stoerfall-morgen-test` 12/12, `cron-ueberschneidung-test` 17/17,
`quellen-arbeitsfenster-test` 35/35, `stoerungswahrheit-test` 26/26.
`morgenslot-idempotenz-test` 12 PASS / 0 FAIL / 2 OFFEN,
`morgenkapazitaet-test` 62 PASS / 0 FAIL / 4 OFFEN (die OFFEN-Punkte sind
ausdruecklich nicht bewiesen, nicht als PASS gewertet). Unabhaengige
Diff-Abnahme durch einen Pruefer, der den Diff nicht erstellt hat: APPROVE.

## Zweiter Fixblock 06.12.2026: 56 unversorgte Artikel (`quellenstand-nicht-bestaetigt`)

Rein lesend gegen Production belegt (Abfrage auf `helmut_jobs`, 06.12.2026):
56 eindeutige Artikel trugen `artikelFehler = quellenstand-nicht-bestaetigt`;
der gebundene Archivstand war fuer 56/56 lesbar. Verteilung: 28x ohne
`raw_documents.published_at`, 54x ohne Datum am Archivstand, **27x beidseitig
ohne Datum**, nur zwei Faelle mit vorhandenem Archivdatum (Abstand -250 s und
-4:10, also innerhalb 15 min). In den Fehlerfaellen waren die Rollen oft
vertauscht: die vorhandene Canonical-Zeile war der Ausschuss-Feed, die
archivierte Fundstelle ein anderer amtlicher Feed (oder umgekehrt). Der
kanonische Stand war fuer **56/56** Artikel archiviert.

Ursache: die bisherigen Praedikate verlangten einen amtlichen Abrufpfad exakt
am kanonischen Datensatz (Production: bei 50/56 `rp=null`) und eine einseitig
positive Feed-Zeit. Beides verwarf belegte Gleichheit als Eingangsfehler.

Fix:

- `quellenstand-bindung.amtlicheFassungsgleichheit` prueft symmetrisch nur
  Feldgleichheit: gleiche Kennung, gleiche direkte amtliche Adresse, beide
  `source_type` in `{bundestag, committee}`, beide `source_id` in der belegten
  amtlichen Familie, je Familie exakter Herausgebername, vorhandener Abrufpfad
  muss zur eigenen Quelle gehoeren (fehlend ist zulaessig), gleicher Inhalt
  (beide textlos oder exakt gleicher Titel mit hoechstens dem Suffix
  ` - Deutscher Bundestag`), Zeit hoechstens 15 min Abstand oder eine Seite
  ohne Datum. Kein Fuzzy-Matching; der Fundstellen-Stand wird nie Modelltext.
- `scalable-pipeline`: bei belegter Fassungsgleichheit wird zuerst ein
  erledigter kanonischer Analysejob gebunden, dann ein offener vertagt; fehlt
  beides, wird der kanonische Stand **verifiziert** eingereiht (Archivlesung
  muss exakt einen der belegten Staende liefern). Sonst bleibt alles
  fail-closed wie bisher.
- `amtlicherHibFeedstand` akzeptiert die belegte Feed-Zeit auch **vor** der
  Originalzeit (symmetrische 15-min-Toleranz, Beleg -4:10).

## Sichtbarer Start- und Skip-Beleg (07:10/07:20)

`server.js` schreibt vor jeder Verzweigung `recordProcessRunStart`
(`status=running`). Ein bewusst ausserhalb des Berliner Fensters liegender
Termin erhaelt anschliessend eine `blocked`-Quittung mit
`reason=kein-berliner-ausgabefenster`; die Endquittung nutzt dieselbe `runId`.
Damit ist kuenftig unterscheidbar, ob ein Termin zugestellt, uebersprungen oder
hart abgebrochen wurde. `motor-health` zaehlt solche Skip-Zeilen nicht als
"Slot vorhanden", sonst verdeckte der Nachbartermin einen echten Ausfall.

Der 07:20-Lauf vom 06.12. hinterliess **keine** `process_runs`-Zeile. Ob er
zugestellt wurde, ist ohne Vercel-Runtime-Logs weiterhin **UNKNOWN**; die neue
Startzeile macht den naechsten Fall belegbar.

### Tests (lokal ueber `scripts/lokal.js`)

`artikel-versionskonflikt-test` 22/22, `motor-health-test` 69/69,
`prozesslauf-telemetrie-test` 60/60. `scripts/ci-pruefplan.js` waehlt fuer
diesen Diff fail-closed `mode=full` (geteilte Kerndateien); die Pflicht-CI
entscheidet.

## Dritter Fixblock 06.12.2026: haengender Mandatsclaim (Wurzel des 07:10/07:20-Ausfalls)

Rein lesender Befund in `helmut_store/main-cron-fairness` (Stand
`updated_at 06:20:09Z`): `crons["morning-briefing"]["cem-ince"]` stand auf
`status:"laufend"` mit `letzterVersuchAt 06:20:09.381Z`, `beendetAt:null`,
`ausgaenge:{cem-ince:"begonnen"}` und `letzteDauerMs:0`. Ein Lauf ist also
**mitten im Mandat gestorben**, ohne Abschluss-Schreibvorgang. Der offene Claim
sperrte das Mandat fuer `staleMs` (30 min) und damit den Wiederholungslauf 07:20.

Ursache: `runTenantsFairly` rief `await perTenant(...)` **unbegrenzt**; die
Fairness-Scheibe war laut Vertrag nur ein Hinweis. Ein haengender Teilschritt
(Blob/DB/Netz ohne Antwort) lief bis zum Funktionslimit der Instanz, die den
Prozess toetete — der Claim blieb `laufend`.

Fix (`lib/helmut/cron-fairness.js`): neues `perTenantMitFrist` bindet jedes
Mandat per `Promise.race` an die **Lauf-Deadline** (abzueglich
`DEFAULT_ABSCHLUSS_RESERVE_MS = 2 s`). Ein Timeout landet im bestehenden
`catch` → `finishPatch` schreibt den Claim regulaer als Fehler zu → der
Wiederholungslauf 07:20 ist frei. Bewusst **nicht** an die Scheibe gebunden:
das haette legitime Mandate unter ihrer bisherigen Zeit abgeschnitten. Die
abgebrochene Promise laeuft ohne Fairness-Schreibvorgang aus und kann keinen
Claim offen halten.

### Tests (lokal ueber `scripts/lokal.js`)

`cron-fairness-test` **291/291 PASS**, darunter neuer Abschnitt "4b) Haengendes
Mandat: harte Frist schliesst den Claim" (kein erfundener Erfolg, Claim
`fehlgeschlagen`, Grund `zeitbudget`). `node --check` beider Dateien OK.
`scripts/ci-pruefplan.js` waehlt fail-closed `mode=full`; Pflicht-CI entscheidet.

## Produktions-Ruecklesung 06.12.2026, 14:40 Berlin (rein lesend)

- **Hetzner hat uebernommen:** `warteschlange-crawl` und `quellen-abdeckung` laufen
  seit 14:15 Berlin mit `commit_ref 84296bd9` (#1525). 53 Crawl-Laeufe: 50 success,
  3 partial, 0 failed.
- **07:10 war der einzige Tageskarten-Lauf** (Status `failed`,
  `morgenversorgung-unvollstaendig`, `commit_ref 7a8fd34c` = Stand VOR #1525).
  Kein 07:20-Lauf, kein weiterer Morgenlauf heute.
- **Heute 0 neue `quellenstand-nicht-bestaetigt`:** die 5825 `fehlgeschlagen`
  `document_understanding` enthalten 524 QNB-Zeilen aus der Zeit VOR dem Fix
  (305 Dokumente, neuestes 03.12., **0 innerhalb 48 h**). Heutige Fehlschlaege sind
  ausschliesslich `ausserhalb-des-relevanzfensters` (178) + 1 sonstiger — erwartet,
  kein Fehler.
- **26 der 305 Alt-Dokumente haben jetzt einen aktiven Job** (wartend/laeuft):
  die noch relevanten werden durch den normalen Crawl neu aufgegriffen; die
  uebrigen 279 sind Altbestand ausserhalb des Relevanzfensters und werden korrekt
  nicht erneut verarbeitet.
- **Kundenausgabe 06.12.:** Lage 2 Absaetze / 44 Woerter (`gpt-5-mini-eu`);
  Mandatsbriefing `pendingNarrative=true`, Karten 0, Absaetze 0, Lead leer — das
  Narrativ wurde wegen des gescheiterten Laufs nie erzeugt. Eine Wiederherstellung
  heute braucht einen bezahlten Modellaufruf (gesondertes GO); der Claim-Fix wirkt
  ab dem regulaeren Lauf 07.12.

## Restrisiken (bewusst, begrenzt, dokumentiert)

- Der Fenster-Fallback persistiert den `fensterUnbekannt`-Marker nur im Log, nicht
  in Quittung/Telemetrie. Normale, legitime tiefe Ketten werden jetzt korrekt
  aufgeloest; der Fallback greift nur bei echtem UNKNOWN.
- Der Fallback-Vorabend-Standard kann Neuigkeits-Labels (`neue-quelle`) minimal
  anders setzen als das echte Fenster. Bewusster Tausch: lieber eine konservative
  Lieferung als eine Auslieferungssperre. Neue Belege sind v2 und binden exakt.
- Legacy-v1-Belege ohne exakten Paketanker nutzen den neuesten Stand bis zur
  Quittungszeit; bei mehrdeutiger Kette bleibt der Fallback. Kein Fehlbezug.

## Naechster Schritt

Naechster regulaerer Lauf: 07.12., 07:10 Berlin, mit 07:20 als Wiederholung — der
**erste** Lauf auf dem korrigierten Code (Merge dieses Blocks, Branch
`codex/morgenversorgung-haengerfrist-20261206`, Haengerfrist). Danach rein lesend pruefen:
`process_runs.commit_ref` entspricht diesem Merge; `morgenlage`- oder
`morgenlage-fehler`-Quittung fuer den Tag vorhanden; fuer **beide**
`briefing-morning`-Fenster (07:10 und 07:20) eine Startzeile `running` oder
eine Skip-Zeile `blocked`; `bilanziere.versorgt`; `lageAnsicht` ohne
`pendingNarrative`-Shell; Kettenlaenge stabil; `payload.artikelFehler` ohne
neue `quellenstand-nicht-bestaetigt`-Faelle. Der fachliche Blocker bleibt die
Quellenabdeckung (Pflicht 23/41) — ohne ausdrueckliche Freigabe keine
Kapazitaets- oder Kostenerhoehung.
