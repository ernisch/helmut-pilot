# Morgenbriefing 08.12.2026 — Ursachen der Teilversorgung

Stand: 08.12.2026. Rein lesende Production-Belege (Supabase, `helmut_jobs`,
`helmut_store`, `process_runs`, `raw_documents`, `ko_document_links`) und
Codeänderungen. Keine Production-Schreibzugriffe, kein bezahlter Modellaufruf.

## Kopfstand des Briefings

`briefings.payload` (`bf-pilotmandat-mandatsbriefing-2026-12-08`, erzeugt 11:47 Berlin):
`abrufabdeckung 75/80 geliefert, 74/80 bestaetigt`; `pflichtAbrufabdeckung
36/41 geliefert, 35/41 bestaetigt`; `versorgung.zustand = offen`.
Morgenlauf `briefing-morning-20261208062008-n4lsw`: `partial`,
`morgenversorgung-unvollstaendig`.

## 1. Belegt: 54 wartende Verstehensjobs (`originalinhalt-fehlt`)

Kette: `understanding.understandUpdate` übergibt bei einem `complete`-Vorgang
alle Bestandsdokumente (`ctx.alleDocs`). Das Beleg-Gate in
`quellen-inhaltsversorgung-anschluss.js` verlangte für **jedes** Dokument mit
Inhaltsbedarf einen Beschaffungsbeleg — auch für Altverknüpfungen, die nie im
Versorgungsumfang des Jobs lagen. Ergebnis: `artikelkontext-offen:
originalinhalt-fehlt`, Auftrag `verstehen-uebersprungen`.

Beleg 08.12.: 54 `document_understanding`-Jobs wartend, jüngste
`zurueckgestellt`-Aktualisierung 13:03 Berlin; `attempts`-Summe 0 (Warten zählt
nicht als Fehlversuch, `helmut_defer_job` nimmt `attempts` zurück).

Behoben: `understandUpdate` übergibt die Altverknüpfung als
`bestandDokumentIds`; das Gate nimmt sie aus der Lückenmenge. Frische Dokumente
bleiben vollständig geprüft. Regressionstest:
`scripts/quellen-inhaltsversorgung-anschluss-test.js`.

## 2. Belegt: verspäteter Bundestagsabruf

Job `c424841c-e1dc-42e5-9aa4-93654dfbdca9` (`quelle.id = bundestag`):
`created_at` 01:00 Berlin, erste Übernahme 01:01, **`due_at` 09:45**, Abschluss
09:45, `attempts = 1`, `last_error = null`. Das ist kein Sperr-/429-Pfad: der
Auftrag wurde im Stundentakt zurückgestellt, weil der Artikelabschluss offen
blieb (Grund 1). Die Wartezeit war auf `BUDGET_WARTE_MS` (1 h) festgelegt und
schob jeden Versuch über den Redaktionsschluss (05:45 UTC) hinaus.

Behoben (08.12., zweite Runde): `quellenAbschlussWarteMs` bindet auch
`artikelkontext-offen…` an die Quellenfrist — vor der Frist höchstens die halbe
Restzeit. **Nach** der Frist griff weiterhin die volle Stunde, deshalb blieb der
Abruf bis 08:45 UTC liegen. Mit Abschnitt 6 endet die Vertagung an der Frist.
Test: `scripts/artikel-versionskonflikt-test.js`.

Ehrlich: der konkrete Vertagungsgrund je Runde wird nach dem Abschluss nicht
mehr gespeichert (`last_error` ist dann leer). Belegt sind `created_at` 00:00 UTC,
`attempts = 1` und `due_at`/Abschluss 08:45 UTC — also acht Stunden nach
Faelligkeit; im Code ist dafuer nur das stuendliche `BUDGET_WARTE_MS`-Vertagen
vorgesehen.

## 3. Zeitabbruch der Abdeckungsprüfung

`process_runs` `briefing-morning-20261208061008-7ylbr` und `…062008-gwwg7`:
`status = blocked`, `duration_ms = 6500/6501`, Telemetrie
`pruefung_zeitbudget: 1`. Ursache: Der Morgenpfad übergab nur `deadlineAt`
(t0 + 250 s); die Prüfung startete mit den Standardwerten `maxReadMs = 6500`,
`maxWriteMs = 2500` nach bis zu 240 s Briefingbau und hatte kein Budget mehr.

Behoben: `server.js` übergibt `deadlineAt: t0 + 290000`, `maxReadMs: 25000`,
`maxWriteMs: 5000` (wie im Hetzner-Worker). Test:
`scripts/cron-abdeckung-test.js`.

## 4. `bt-fach-inneres-heimat-rss`: ehrlich `teilweise`

Quittung `main-quellenfaelligkeit-e7f25ddf…`: `art = teilweise`, 15 Rohbelege,
14 Analysen. Der eine fehlende Artikel ist `rd-5182b9d7…` (Drucksache 21/9569,
`dserver.bundestag.de/btd/21/095/2109569.pdf`).

Belegte Ursache: Der Artikel ist **bereits verstanden**
(`vg-ermittlungszusammenarbei-20261204-e28c20`, `understanding_status =
complete`, `ko_version 1`, 05.12.). Der 08.12.-Abruf lieferte eine neue Fassung
(2914 Zeichen statt 16 Zeichen Stub vom 05.12.), also einen **Update**-Lauf:
- `c8881af2…` endete nach 3 Versuchen `modellausgang-unbekannt: artikel bleibt
  durch CAS gesperrt` (Modellstart ohne bestätigten Ausgang).
- Der RSS-Abruf um 01:03 Berlin archivierte zusätzlich eine **textlose** Fassung
  (`summary_len 0`); daraus entstand `a3ce3568…` mit
  `artikel-eingangsfehler: quellenstand-nicht-bestaetigt`, nach einem Versuch
  terminal.

Damit ist die Teilversorgung ehrlich quittiert. Eine Heilung verlangt einen
bezahlten, bestätigten Modellaufruf für einen UNKNOWN-Ausgang — das ist eine
gesonderte Freigabe und wurde nicht ausgelöst. Die Datums-/PDF-Fixes in
`artikelkontext*.js` (amtlicher Berliner Standtag ohne `published_at`,
PDF-Folgeschlüssel ohne HTML-Basiszeile) sind Korrektheitsverbesserungen für
amtliche Seiten; **sie beheben diesen Fall nicht**.

## 5. Offene, nicht eigenständig lösbare Punkte

- Dingfest gemachte Restfälle in `helmut_jobs` seit 06.12.: 4 ×
  `modellausgang-unbekannt: artikel bleibt durch CAS gesperrt` und 3 ×
  `artikel-eingangsfehler: quellenstand-nicht-bestaetigt` (terminal, je 1
  Versuch). Beide Klassen brauchen einen entschiedenen Umgang mit
  UNKNOWN-Ausgängen (bezahlter Wiederholungslauf), keine stille Wiederholung.
- 5 `bt-termine-*`-Quellen quittieren `art=terminstand` statt `rohfassungen`;
  ob sie in `pflichtAbrufabdeckung` als geliefert zählen, ist eine
  Zählregelfrage und wurde nicht geändert.

## 6. Vier `bt-fach-*-rss` ohne Quittung: offener Artikel blockierte den Feed

Belegt 08.12.: `bt-fach-finanzen-rss`, `bt-fach-gesundheit-rss`,
`bt-fach-tourismus-rss`, `bt-fach-wirtschaft-energie-rss` standen mit
`attempts = 0` bei `due_at` 14:00–14:03 UTC, also hinter jeder Frist des Tages
(`frist` 05:45, `lageFrist` 06:10, `morgenbriefingFrist` 06:30 UTC), und hatten
keine `main-quellenfaelligkeit-*`-Quittung. Zusätzlich lagen für dieselben Feeds
Altjobs vom 06.12./07.12. mit derselben Vertagung vor.

Kette: Zehn `document_understanding`-Jobs sind seit 01.12. offen mit
`zurueckgestellt: verstehen-uebersprungen: artikelkontext-offen:
originalinhalt-fehlt` (z. B. `rd-20d35d7f…`, „Nachweispflicht über ausreichenden
Masernschutz“, `bt-fach-gesundheit-rss`). Amtliche Artikel haben ein 14-Tage-
Fenster, das Warten ist also legitim. `quellen-abschluss.js` klassifiziert diesen
Text aber als `fehler`; `leseOffenenArtikelAuftrag` meldet damit „offen“ und der
Feed vertagt sich mit `artikelabschluss-noch-offen`. Nach der Frist lieferte
`quellenAbschlussWarteMs` `null` → volle Stunde → jede Runde erneut → **kein
Quittungsbeleg am Morgen**.

Behoben: Die Vertagung wegen eines offenen kanonischen Auftrags gilt nur noch,
**solange die Quellenfrist aussteht**. Danach läuft der Abruf wie ohne offenen
Auftrag: belegter Archivstand wird verifiziert eingereiht, sonst bleibt der
Artikel ehrlich `teilweise` / `quellenstand-nicht-bestaetigt`. Kein neuer
Schalter, keine neue Grenze, keine zusätzliche Modellarbeit. Test:
`scripts/artikel-versionskonflikt-test.js` (24/24).

Ehrlich offen: Für die zehn Artikel fehlt weiterhin der Originalinhalt
(`originalinhalt-fehlt`); sie bleiben bis zum Ende ihres Fensters unversorgt.
Das ist eine Quellenlücke, kein Ablauffehler.

## 7. Abschlussprüfung 16:20 Berlin: fünf Pflichtquellen zu spät

Die Pflichtmenge des Tages umfasst 41 Abrufe: 33 `rohfassungen`, 5 `terminstand`,
3 `teilweise`; alle `erledigt`, je `attempts 1`. Die Abdeckungszahl `41 geplant /
36 geliefert / 35 bestaetigt` (Stand 15:03 UTC) erklärt sich vollständig aus fünf
Quittungen **nach** dem Redaktionsschluss 05:45 UTC:

| Quelle | `first_due_at` | `due_at` | Quittung | Art |
| --- | --- | --- | --- | --- |
| `bundestag` | 00:00 | 08:45 | 08:45:23 | `rohfassungen` |
| `bt-fach-finanzen-rss` | 00:00 | 14:00 | 14:15:16 | `rohfassungen` |
| `bt-fach-gesundheit-rss` | 00:00 | 14:00 | 14:15:24 | `teilweise` |
| `bt-fach-tourismus-rss` | 00:00 | 14:00 | 14:15:33 | `teilweise` |
| `bt-fach-wirtschaft-energie-rss` | 00:00 | 14:00 | 14:15:40 | `rohfassungen` |

`bestaetigt` und `geliefert` verlangen eine Quittung vor 05:45 UTC
(`quellen-versorgungsstand.js`); deshalb zählen genau diese fünf heute als offen.
Ursache ist die Vertagung wegen offenen Artikelabschlusses (Abschnitt 6) sowie
die Stundenvertagung des Bundestagsabrufs (Abschnitt 2), nicht ein Abruffehler.

Deploy-Zeitlinie laut Deployer-Journal: 13:25 UTC `877c38b7`, 14:10 UTC
`713b9fed` (enthält `aec525bd`), 15:10 UTC `ff3e3e48` (alle vier Korrekturen).
Die vier `bt-fach`-Quellen quittierten 14:15 UTC, also unmittelbar nach dem
Ausrollen von `aec525bd`: Die Korrektur wirkt, aber erst nach der Morgenfrist.

Erster regulärer Lauf des neuen Workers: `cron-crawl-20261208151501-82v6b`,
15:15 UTC. Ergebnis: eine neue Quittung `rohfassungen`, ein Verstehen erledigt,
fünf terminal `modellausgang-unbekannt: artikel bleibt durch CAS gesperrt`, zwei
`ausserhalb-des-relevanzfensters`.

Kundenansicht `bf-pilotmandat-mandatsbriefing-2026-12-08` (neu gebaut 15:03 UTC):
50 Karten, alle mit Textbeleg; `pruefung.bestanden = false`
(`quellenversorgung-unvollstaendig`, `briefing-ohne-tagesanlass`); `themeOfDay`
leer. Lage: 2 Absätze, 124 Wörter, `vollstaendigeFaktenpruefung: false`,
Versorgung `offen`. Radar: `status fresh`, `anzeige.status stale`. Der gespeicherte
Kopfstatus `Keine aktuellen Vorgänge` wird beim Ausliefern von
`decorateBriefingFreshness` überschrieben; die Oberfläche zeigt damit keinen
Widerspruch zu den 50 Karten.

Kosten: `llm_budget_counters` 118 von 300 Aufrufen (15:03 UTC). `llm_usage` hat
0 Zeilen; der Speicherfix `3e20dbd5` steckt in `ff3e3e48`, ist aber noch nicht
durch einen bezahlten Aufruf belegt. Ein USD-Betrag ist damit nicht belegbar.

Strukturell: Ein Morgenlauf kann die Pflichtabdeckung nur im Morgenfenster
binden (`quellenBis === redaktionsschluss`). Der manuelle Lauf 14:34 UTC konnte
daher unabhängig von den Korrekturen nur `morgenversorgung-unvollstaendig` bzw.
`unbekannt` liefern. Der Wirkungsnachweis der vier Korrekturen steht aus und ist
frühestens im automatischen Morgenlauf 09.12. (06:10/06:20 UTC) zu erbringen.
