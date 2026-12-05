# 17 Quellenfehler vom 05.12.2026 (Lauf 08:15 Berlin / 07:15 UTC)

Produktionslauf `cron-crawl-20261205071500-x1o63` (`warteschlange-crawl`,
`location=hetzner-de`, `commit_ref=88ba5c88`): `status=partial`,
`target_count=94`, `processed_count=4`, `failed_count=17`, `deferred_count=66`,
`error_class=auftraege-endgueltig-fehlgeschlagen`, Dauer 07:15:00–07:17:14 UTC.
Zweiter Datensatz `quellen-abdeckung`: `status=partial`, `reason=eingeschraenkt`
(07:17:14–07:17:26 UTC).

Alle 17 `document_understanding`-Fehlschläge im Fenster 07:14–07:18 UTC
nachgezaehlt und zugeordnet:

| Anzahl | `last_error` |
|---|---|
| 11 | `artikel-eingangsfehler: quellenstand-nicht-bestaetigt` |
| 5 | `quellenstand-metadatenabweichung` |
| 1 | `artikel-pruefung-fehlgeschlagen: skipped-failed` |

## Ursachen

**11× Eingangsfehler.** Der Fehler wurde beim Einreihen gesetzt
(`scalable-pipeline.js`, Enqueue-Pfad), als der kanonische
`raw_documents.summary` noch fehlte; der amtliche HIB-Text bzw. die
Ausschuss-/DIP-Bindung kam erst danach. Der Diagnosejob traegt den Feed-Stand
selbst als Hash. Produktions-SQL belegt fuer 10 der 11 Dokumente einen bereits
`erledigt` abgeschlossenen Kanon-Job auf denselben Beleg:
`rd-5a4e9ff6`, `rd-6d8c7ceb`, `rd-3a9c008c`, `rd-9ca251ed`, `rd-f3cb20c2`,
`rd-4ff078c7`, `rd-057eceef`, `rd-885f25f0`, `rd-b335501a`, `rd-b14e0205`.
HIB-Indexzeilen belegen dieselbe Meldung ueber den amtlichen HIB-Stand
(Suffix `" - Deutscher Bundestag"`, `summary` kann null sein ↔ Ausschuss-RSS mit
Rumpftitel und `published_at=null`).

**5× Metadatenabweichung.** Zwei Faelle sind Verlag-/Herausgeberalias derselben
Meldung: `rd-4fa001db` (SZ: `news-sueddeutsche`/`Süddeutsche Zeitung`/`media`
gegen `fraction-cdu-csu`/`SZ.de`/`party`, Titel-md5 gleich) und `rd-4616be88`
(ntv: `news-ntv`/`ntv`/`media` gegen `committee-finanzen`/`n-tv.de`/`committee`,
beide `url=null`, `canonical_url=null`, `link_type=publisher`, Titel-md5 gleich,
`summary=null`, gleiches `published_at`). Drei Faelle sind eine belegte NEUERE
Fassung derselben Quelle und Adresse: `rd-bbeb9e19` (Kanon 2026-12-04 06:29:50
→ Archiv 2026-12-04 17:18:11), `rd-ac06f140` (2026-11-26 11:26:12 →
2026-12-03 07:33:49) und `rd-3e1749c9` (2026-12-01 16:40:00 →
2026-12-03 16:40:35).

**1× `skipped-failed` (`rd-daddbd0777…`).** Echter Modellfehlschlag, kein
Codefehler. Kein Fix; der bestehende `erneut`-Pfad genuegt.

## Fix (Wurzel)

- `lib/helmut/quellenstand-bindung.js`
  - SZ-Ver­lags­paar in `VERLAGSNAMEN`.
  - `gleicherStandMitVerlagsalias`: textloser Verlagslink (`link_type=publisher`,
    `url`/`canonical_url` beide null) bindet nur bei exakt gleicher ID, Titel,
    `summary` und `published_at` plus passendem Katalog/Alias-Paar.
  - `amtlicherAusschussFeedstand`/`amtlicherDipAusschussFeedstand` wieder strikt
    (`summary` Pflicht).
  - Neu `amtlicherHibAusschussFeedstand` (HIB-Suffix ↔ Ausschuss-Rumpftitel,
    gleiche ID/URL, `summary` des Feeds darf null sein).
- `lib/helmut/storage.js`: `hibAusschussMetadaten` in `aussDublette`; Konfliktbeleg
  traegt `kanonischSourceId`/`kanonischUrl`.
- `lib/helmut/scalable-pipeline.js`: `loeseEingangsfehlerAuf` loest einen
  Eingangsfehler nur bei belegter Dublette und `erledigtem` Kanon-Job auf
  (`kanonischer-stand-bestaetigt`); offener Kanon-Job wird non-terminal vertagt;
  ohne Beleg bleibt der Fehler. Lesepfad akzeptiert bei
  `quellenstand-metadatenabweichung` die gebundene neuere Fassung nur bei strikt
  spaeterem `published_at`, gleicher `source_id` und gleicher `url`.
- Tests: `artikel-versionskonflikt-test.js` (19→21), `verarbeitungskern-artikel-test.js`
  (Eingangsfehler erzwingt Modellfreiheit).

## Testbelege (lokal, ohne Produktion/Modell)

21/21, 23/23, 9/9, 11/11, 64/64, 21/21, 20 PASS, 33 Gruppen
`bundestag-artikelstand-test.js`, 9/9 `quellen-destatis-rss-stand-test.js`,
7/7 `quellen-inhaltsversorgung-quellenlauf-test.js`.

## Wirkung (read-only, echte Produktionsdaten)

- **Morgenbriefing 05.12.: geliefert.** `morgenlage` `status=erfolg` um
  06:20:29 UTC (07:20 Berlin); `mandatsbriefing`-Paket vorhanden (1,52 MB);
  `lage`-Versorgung `zustand=offen`. Der fehlerhafte Lauf um 08:15 Berlin liegt
  NACH dem Briefing und hat es daher nicht beeintraechtigt.
- **Pflichtquellenversorgung: ehrlich offen.** Folgelaeufe
  07:30–09:00 UTC alle `status=success`, aber `quellen-abdeckung` bleibt
  `partial`. Stand 08:15 UTC: `offeneAbrufbelege=120`,
  `faelligkeitsluecken=1787`, `verspaeteteFaelligkeiten=476`,
  `fehlendePlanpositionen=0`, `fehlendeAbrufwege=0`. Die 17 Fehler sind ein
  Beitrag, nicht die einzige offene Ursache.
- **17 Dokumente noch ungeloest.** Fuer keinen der 17 Belege existiert ein
  spaeterer Folgejob (> 07:18 UTC). Sie bleiben terminal `fehlgeschlagen`, bis
  der bestehende Reparatur-/`erneut`-Pfad sie erneut einreiht; das Loesen
  selbst ist modellfrei, der `skipped-failed`-Fall kostet einen Modellaufruf.

## Nachtrag 05.12.2026 — zweite Wiederaufnahme (15:00 Berlin)

Die automatische Wiederaufnahme um 15:00 Berlin (14:00 Z) scheiterte fuer zwei
Belege erneut. Ursachen getrennt belegt:

**`rd-4ff078c7` — echter Softwarefehler (behoben).** Die Altform-Abfrage in
`ladeRohdokumentRaw` nutzte `id=eq."<wert>"`. PostgREST wertet das in Anfuehrungs-
zeichen gesetzte Einzelargument als **Literal inklusive der Quotes** und liefert
dann `[]`. Folge: `kanonischerStandAlt` blieb immer `null`, belegte Ausschuss-/DIP-
Dubletten galten faelschlich als `kein-beleg`, der Job endete terminal mit
`artikel-eingangsfehler: quellenstand-nicht-bestaetigt` (2 Wiedervorlagen,
`finished_at 14:01:06 Z`). Fix in `lib/helmut/storage.js`: Listenform
`id=in.(<id>)` (bewaehrt aus `getRawDocumentsByIds`) und `request` bis in die
Archivlesung durchreichen. Beleg: Resolve ohne `ladeRoh`-Mock liefert
`aussDublette:true` und einen gesetzten `kanonischerStandAlt`;
`artikel-versionskonflikt-test.js` **22/22**.

**`rd-8ce6362b` — kein Softwarefehler (nicht repariert).** Das Rohdokument hat nur
95 Zeichen ohne Text (`retrievalPathId=rp-bt-fach-sport-ehrenamt-rss`,
`source_id=bt-fach-sport-ehrenamt-rss`, `retrieved_at 2026-12-05 00:02:54 Z`,
`published_at null`). Der Kanon-Job (`1158d5c7`, `wartend`, `originalinhalt-fehlt`)
liefert keinen Text. `aussDublette=false`; `kein-beleg` ist ehrlich und korrekt.
Die Jobs `57f3d7af`/`ead46620` bleiben terminal (`attempts 1/1`, `wiedervorlagen 2`).
Heilung erforderte neuen Enqueue mit echtem Inhalt — nicht ohne Beleg.

## Ehrlich offen

- `rd-8ce6362b`: Kanon ist selbst fremder Ausschuss-Feed ohne erledigten
  Kanon-Job (offener Job `d65f0727…`). Bleibt offen, kein Fix.
- Keine Schreib-SQL, keine Job-Resets, keine Modellaufrufe, keine Budgetaenderung.

## Widerspruch 16 vs. 17 — aufgeloest (05.12.2026)

Kein Widerspruch, zwei getrennte Mengen:

- **17** = alle `document_understanding`-Fehlschlaege des Laufs (11 Eingang,
  5 Metadaten, 1 Modell).
- **16** = belegbar reparierbar/verarbeitbar: 10 der 11 Eingangsfehler
  (erledigter Kanon-Job, siehe Liste oben) + 5 Metadatenabweichung +
  1 `skipped-failed` (echter Modellfehlschlag, per bestehendem `erneut`-Pfad,
  kostet genau einen Modellaufruf).
- **1** = echt offen: `rd-8ce6362b` (Kanon ohne erledigten Kanon-Job, offener
  Job `d65f0727`). Bleibt ehrlich unversorgt; nicht erzwingen.

**Abgrenzung zur Wiedervorlage (05.12.2026).** Die beleggebundene Wiedervorlage im
Hetzner-Fenster waehlt per `last_error`-Muster **11 Eingang + 5 Metadaten = 16**
modellfreie Faelle (inkl. `rd-8ce6362b`, der am offenen Kanon-Job erneut vertagt
wird). Der echte Modellfehlschlag `rd-daddbd0777` bleibt draussen und laeuft ueber
den bestehenden `erneut`-Pfad. Details und Belege:
[wiedervorlage-paketnachzug-20261205.md](wiedervorlage-paketnachzug-20261205.md).

## Selbstheilung — Nachweis der 6 Mechanismen (Stand 05.12.2026)

| # | Mechanismus | Vorhandener Code | Status |
|---|---|---|---|
| 1 | Wiederholung temporaerer Quellenfehler | `roh-quellenstaende.js` Transportfehler + Schreibquittung (F16); `scalable-pipeline.js` non-terminale Vertagung (Klasse C Timing-Race); `storage.js` `zurueckgestellt` | vorhanden, belegt |
| 2 | Wiederaufnahme reparierbarer Analyseauftraege | `loeseEingangsfehlerAuf` (modellfrei bei erledigtem Kanon-Job, vertagt bei offenem), `artikel-verarbeitungszustand.wiedergewinnen`; im Hetzner-Fenster jetzt `wiedervorlageBelegt` (RPC `helmut_jobs_wiedervorlage_belegt`, Muster `artikel-eingangsfehler%`/`quellenstand-metadatenabweichung%`, 1 h, max 2); Vercel-Rueckweg unveraendert `wiedervorlage` (24 h) | umgesetzt 05.12.2026; 16 reparierbare Faelle (Wiedervorlage modellfrei, Folgepfad im bestehenden Limit), Modellfehlschlag ausgeschlossen |
| 3 | Wiederverwendung analysierter Inhalte | Idempotenzschluessel `document_understanding|hash`; `runUnderstandingShadow` existing→duplicate; `leseErledigtenArtikelauftrag` | vorhanden, belegt |
| 4 | DB-/Modell-/Timeout-Behandlung | Vertagung `zurueckgestellt`/`langeWarten`; ergebnisgebundene Budgetreservierung; `zeitVertagt`; aeusseres Slot-Timeout | vorhanden |
| 5 | Isolation dauerhaft unbehebbarer Fehler | `quellen-abschluss.js` Klasse `abseits`/`gewollt`; `helmut_jobs_blockiert` (nach `wiedervorlagen`-Max); `artikel-abseits` | vorhanden |
| 6 | Paketvervollstaendigung nach Nachlieferung | `morgenversorgung.speicherePaket` nur im Morgenfenster; `ausgabeFaellig("briefing")` nur 07:10–07:15/07:20–07:25 Berlin; neu `paket-nachzug.js` im Hetzner-Fenster nach `erledigt>0` (CAS, cacheOnly, kein Push, keine KI) | umgesetzt 05.12.2026 (nur strukturell unvollstaendige Pakete) |

## Wurzel-Fix dieser Aenderung

Das Gate `pruefe` in `lib/helmut/quellen-automatik.js` nahm artikelbezogene
Einzelfehler aus dem Tages-Stopp. Belegt: die 17 Einzelartikel-Fehler sperrten
den Resttag, obwohl die Laufquittung fortsetzbar war (`status=partial`,
`fehlerklasse=auftraege-endgueltig-fehlgeschlagen`, vollstaendige Bilanz).
Genau das erzwang die manuelle Reparatur.

- **Fail-closed bleibt:** `payload-ungueltig`, `quellenbedarf-entfallen`, NULL
  sperren weiter (`automatik-startfehler`).
- **Ehrliche Luecke bleibt:** `quellen-versorgungsstand.js` zaehlt diese Fehler
  weiter als `fehlgeschlagen>0` → `offen`; das Paket bleibt `partial`.
- **Klassifikation unveraendert:** `quellen-abschluss.js` stuft weiter `fehler`
  ein; nur der Kommentar wurde praezisiert.

## Offen / Abnahme

- Abnahmeziel: **3 aufeinanderfolgende Tage** (06./07./08.12.2026)
  `pflichtAbrufabdeckung.bestaetigt==geplant`, `kein-bekannter-rueckstand`,
  Paket vollstaendig bzw. ehrlich `partial`, **keine manuellen Eingriffe**.
  Rein lesend zu pruefen; heute nicht vorab belegbar.
- Dieser Fix selbst: keine Modellaufrufe, keine DB-Schreib-SQL, keine
  Budgetaenderung.
