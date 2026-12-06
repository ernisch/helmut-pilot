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
**erste** Lauf auf dem korrigierten Code. Danach rein lesend pruefen:
`process_runs.commit_ref` groesser/gleich `c54c051b`; `morgenlage`- oder
`morgenlage-fehler`-Quittung fuer den Tag vorhanden (bisher kam keine stille
Luecke mehr vor); `bilanziere.versorgt`; `lageAnsicht` ohne
`pendingNarrative`-Shell; Kettenlaenge stabil. Der fachliche Blocker bleibt die
Quellenabdeckung (Pflicht 23/41) — ohne ausdrueckliche Freigabe keine
Kapazitaets- oder Kostenerhoehung.
