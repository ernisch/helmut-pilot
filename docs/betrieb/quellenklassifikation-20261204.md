# Quellenklassifikation 04.12.2026

## Ergebnis

Die bisher als **141 Inhaltslücken** berichteten Fehlerstände sind rein lesend
vollständig rekonstruiert: **138 Ausschuss-Vertragsstände + 3 DIP-Sonderfälle**
(335 Fehlerstände / 171 Artikel gesamt). Es sind keine 141 fehlenden
Kundenkarten; die gespeicherte Kundenausgabe (58 Karten, 0 ohne Quelle) bleibt
vollständig. Die Lücken sind Quellenstände ohne passenden Analysebeleg.

Von den 130 voraussichtlich auflösbaren Ständen löst #1511 bereits 18
über den neuen Hash; 112 Stände/52 Artikel tragen ausschließlich den belegten
Altform-Hash vor F9. Der Altform-Hash bindet das volle `raw` der kanonischen
`raw_documents`-Zeile; der partielle Bestandsleser liefert es nicht. Der Fix
liest das volle `raw` gezielt nur im Ausschuss-Konfliktpfad nach und bindet die
Altform exakt an einen erledigten Artikeljob. Fail closed, kein Feedtext.

Nach regulärem Rollout im nächsten Lauf (05.12., 01:00 Berlin / 00:00Z) sind
damit voraussichtlich **130/141 Stände** (18 neu + 112 alt) auflösbar. Drei
wartende Artikel können später folgen; 8 Stände aus 2 terminal fehlgeschlagenen
Artikeln und 3 DIP-Stände bleiben als dokumentierte Grenze. Die Versorgung
bleibt bis zum Wirkungsbeleg `offen`; keine Vollversorgungsbehauptung.

## Methode (rein lesend)

1. **Bezugsanker:** `source_fetch`-Jobs vom 04.12. mit
   `payload.quelle.id like 'bt-fach-%'`; Quittungen
   `main-quellenfaelligkeit-<job-id>`; `data.ergebnis.rohIds` → **331 distinct
   Feed-Artikel**.
2. **Fehlerstände:** `document_understanding`, `status='fehlgeschlagen'`,
   `last_error like '%nicht-bestaetigt%'`, begrenzt auf die Feed-Artikel;
   distinct `(Artikel, Stand)` → **335 Stände / 171 Artikel**. Die früher
   genannten 343 fehlgeschlagenen Jobs sind der ungefilterte 48-h-Bestand; die
   Differenz ist der Scope- und Fehlerfilter.
3. **Vertragsprüfung:** `amtlicherAusschussFeedstand` in SQL gegen den aktuellen
   `raw_documents`-Stand und den archivierten Store-Stand
   (`main-rohstand-<id ohne rd->-<hash>`) nachgebaut. Ergebnis: **138 Stände/74
   Artikel erfüllt**, 197 nicht erfüllt (darunter die zuvor als nicht prüfbar
   gezählten 40), **3 DIP-Sonderstände/2 Artikel** separat über
   `raw ? 'helmutDipQuellfelder'`. 138 + 3 = **141**.
4. **Hashform:** erledigte Artikeljobs gegen neuen Standhash bzw. belegten
   Altform-Hash geprüft. Die Kategorien überlappen auf Artikel-, nicht auf
   Standebene.

Grenze der Reproduktion: Die SQL-Nachbildung des JS-Vertrags trifft die 138
Stände exakt; die 3 DIP-Fälle werden über das belegte DIP-Raw-Feld getrennt.
Keine Produktionszeile wurde geschrieben.

## Klassifikation

### Fehlerursache (141 Stände)

| Klasse | Stände | Artikel | Ursache | Beschaffbarkeit |
| --- | ---: | ---: | --- | --- |
| Neuer Hash | 18 | 17 | #1511, erledigter Job vorhanden | nächster Lauf |
| Altform vor F9 | 112 | 52 | volles `raw` fehlte im Leser | dieser Fix, nächster Lauf |
| Kein passender Job | 8 | 5 | 3 Artikel warten, 2 terminal fehlgeschlagen | 3 ggf. später, 2 nicht |
| DIP-Sonderfall | 3 | 2 | kanonisches `raw` trägt DIP-Feld, Inhalt abweichend | dokumentierte Grenze |

Die 5 Artikel ohne passenden Job: wartend `rd-a116e61c…`, `rd-a08f5b77…`,
`rd-20d35d7f…`; terminal `rd-0a686c1b…`, `rd-fc39aef1…`.

### Aktualität (04.12., Stände/Artikel)

| Alter | Vertragsstände | DIP | Gesamt |
| --- | ---: | ---: | ---: |
| ab 01.12. | 30/24 | 0 | 30/24 |
| 25.–30.11. | 84/38 | 3/2 | 87/40 |
| älter als 25.11. | 24/12 | 0 | 24/12 |
| **Summe** | **138/74** | **3/2** | **141/76** |

76 Artikel, weil ein Artikel mehrere Stände haben kann. 30 der 141 Stände sind
aktuell (ab 01.12.); 87 stammen aus dem relevanten 25.–30.11.-Fenster; 24 sind
älter. Die 24 alten Stände liegen vor allem in Auswärtiges (6), Verkehr (8),
Bildung/Familie (4), Arbeit/Soziales (4) und Wirtschaftliche Zusammenarbeit (2).
Keine Wiederaufarbeitung alter Bestände: Der Fix löst nur dann auf, wenn ein
belegter erledigter Job existiert; er erzeugt keine neue Analyse und keinen
Modelltext.

### Mandatsrelevanz (141 Stände nach Quelle)

| Stufe | Feeds | Stände | Artikel* |
| --- | --- | ---: | ---: |
| Kernmandat (Ausschuss + Stellvertretung) | Arbeit/Soziales 8, Wirtschaft/Energie 14, Digitales 6 | 28 | 19 |
| Vorbereitete Fachpakete | Finanzen 8, Verkehr 12, Umwelt 11, Wohnen 6 | 37 | 19 |
| Politisches Umfeld | Auswärtiges 14, Gesundheit 13+1 DIP, Inneres 12, Bildung/Familie 10, Recht/Verbraucherschutz 9+2 DIP, Wirtschaftliche Zusammenarbeit 6, Verteidigung 4, Tourismus 2, Haushalt 1, Kultur/Medien 1, Landwirtschaft 1 | 76 | 43 |

\* Artikelzahlen je Stufe überlappen; global sind es 76 Artikel (74 Vertrag + 2 DIP).

Einordnung: Pilotmandat führt den Ausschuss Arbeit und Soziales; Stellvertretung
Wirtschaft und Energie sowie Digitales. Finanzen, Verkehr, Umwelt und Wohnen
sind als Fachpakete vorbereitet, aber nicht aktiv. Die übrigen Ausschüsse sind
Teil der 24 amtlichen Pflichtfeeds und damit politisches Umfeld, nicht
Kernmandat. **Keine Lücke betrifft eine mandatsfremde Quelle.** Neun der 16
frischen Eingangsfehler berichten über AfD-Anfragen; das ist zulässig, weil
keine AfD-Profile angelegt oder versorgt werden.

## Ursache und Fix

Die Altform vor F9 bildet `sha256([id, url, canonical_url, title, summary,
published_at, source_name, volles raw])`. Der neue Hash lässt `raw` bis auf vier
inhaltliche Felder weg. Empirisch belegt:

- Job-Stand `d29aeb56…` von `rd-00a2b35e…` = `standHashMitRaw({...kanonische
  Zeile, raw})`; die Feedstände `0491468d…`/`386edea0…` sind es nicht.
- `main-rohstand-6b84c87c…` = `standHashMitRaw` des Store-Dokuments exakt.
- Im bt-fach-Scope haben 99 Artikel einen erledigten Altform-Job, 40 einen
  Neunform-Job; die Kategorien überlappen.

Änderung (3 Dateien, +64/−15):

- `lib/helmut/storage.js`: `ladeRohdokumentRaw(id)` liest gezielt
  `select=id,raw`; nur bei `aussDublette` wird `kanonischerStandAlt =
  standHashMitRaw({...current, raw})` in den privaten Konfliktbeleg gelegt.
  Unvollständige Antwort → `null` (fail closed).
- `lib/helmut/scalable-pipeline.js`: Die Altform wird nur bei
  `aussDublette === true` und gültigem Hex64 unter dem allowlisteten Feld
  `aussKanonischerStandAlt` freigegeben. Der Ausschuss-Zweig prüft erst den
  neuen, dann den Altform-Stand über `leseErledigtenArtikelauftrag`; bei Treffer
  wird der belegte Stand als Analysebeleg übernommen, der Feedstand weder
  analysiert noch eingereiht. Ohne Treffer bleibt der Fehler sichtbar.
- `scripts/artikel-versionskonflikt-test.js`: `ladeRoh`-Stub, Altform-
  Positivfall, unveränderte Negativfälle; 17/17 PASS.

Nicht geändert: allgemeiner Regel-A-Pfad, Feedtext-Sperre,
Analysejob-Erzeugung, Budget, Quellenkatalog, Cron, Datenbank, Infrastruktur.

## Tests und Verifikation

- `node scripts/lokal.js -- node scripts/artikel-versionskonflikt-test.js`:
  **17/17 PASS**
- `node scripts/lokal.js -- node scripts/roh-quellenstaende-altform-test.js`:
  **5/5 PASS**
- `node scripts/lokal.js -- node scripts/quellen-versorgungsstand-test.js`:
  **16/16 PASS**
- `node --check` auf den drei geänderten Dateien: OK
- Offline-Bereichslauf 04.12.: 116/119 grün; die 3 Fehlschläge
  (`invite-flow`, `login-eine-mutation`, `reset-timing-seitenkanal`) sind ein
  lokales Artefakt des Unterordners `.helmut-data/pilot-abnahme-20261204/`
  (Snapshot-`readdirSync`). Nach temporärem Verschieben 39/39, 24/0, 83/0 grün;
  Ordner unverändert zurückgelegt. CI hat den Ordner nicht.
- Pflicht-CI am exakten PR-Kopf: wird extern abgewartet.

**Wirkungsnachweis 05.12. (rein lesend, 01:00 Berlin / 00:00Z):**

- 21 `bt-fach`-Feeds: `status`, `found_documents`, `new_documents`,
  `error_code`.
- Neue `source_fetch`-Quittungen: `ergebnis.art`, `analyse` mit verwendetem
  Stand; kein Feedstand als `document_understanding` eingereiht.
- Versorgungsstand voraussichtlich weiter `offen`, solange Reste bestehen.
- Budget ≤ 2 USD/UTC-Tag, 300 Aufrufe; keine Reservierung offen.

## Sicherheit, Kosten, Rückweg

- Ein zusätzlicher gezielter Leseabruf (`id,raw`) ausschließlich im
  Ausschuss-Konfliktpfad; keine Schreibzugriffe, keine Migration, kein Cron,
  keine Secrets, keine Infrastruktur.
- Keine neuen Modellaufrufe, keine neuen Kosten. Budget unverändert 2 USD/UTC-
  Tag, 300 Aufrufe/Tag, 60 USD gesamt; Stand vor Commit: 102 Aufrufe,
  0,866622 USD, 0 offen (04.12., rein lesend).
- Rückweg: Commit reverted; der bisherige fail-closed Pfad bleibt unverändert.
  Die 3 DIP- und 2 terminalen Fälle bleiben sichtbar.
