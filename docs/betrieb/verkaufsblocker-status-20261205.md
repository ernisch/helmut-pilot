# Verkaufsblocker-Status 05.12.2026

Stand: 05.12.2026, 02:10 Berlin. Grundlage: rein lesende Auswertung der
Production-Daten und Codepruefung. Keine bezahlten Modellaufrufe, keine
Budget-, Infrastruktur- oder Statusmigration. Codefix: [PR #1514](https://github.com/ernisch/helmut-pilot/pull/1514).

## Ausgangslage (belegt)

- Commit `6e4a3ce5` auf Hetzner; 4 erfolgreiche Quellenlaeufe, 77 erledigte Auftraege.
- 21 von 24 Ausschussquellen `teilweise`; 13 alte fehlgeschlagene Analyseauftraege in 8 dieser Quellen.
- 55 wartende Analyseauftraege, nur 4 zum Abrufzeitpunkt faellig.
- 32 von 300 Tagesaufrufen verbraucht; Deckel unveraendert 2 USD/UTC-Tag, 300 Aufrufe, 60 USD.

## Wurzelursache: bewusste Abschluesse wurden als Sperre gezaehlt

`lesePflichtAnalysen` in `lib/helmut/quellen-versorgungsstand.js` zaehlte **jeden**
Analyseauftrag mit `status='fehlgeschlagen'` als offene Luecke. Die zentrale
Klassifikation `lib/helmut/quellen-abschluss.js` (`gewollt` / `titel` / `abseits` /
`fehler`) wurde hier ignoriert, obwohl `quellen-automatik.js` und
`scalable-pipeline.js` sie bereits respektieren.

Folge: Ein aufgeraeumter Altbestand (erstellt 03./04.12.) aus bewusst belegten
Abschluessen sperrte die Tagesversorgung dauerhaft. Die Quellen blieben
`teilweise`, ohne dass ein aktueller Betriebsfehler vorlag. Dieselbe Klasse von
Fehlalarm war am 02.12. als Befund F3 dokumentiert
([Quellen-Diagnose](quellen-diagnose-20261202.md)).

## Reparatur

Kleinste konsistente Aenderung, nur eine Datei Logik:

- `select` liest zusaetzlich `last_error`.
- `fehlgeschlagen++` nur noch bei `abschlussKlasse(last_error) === "fehler"`.
- Bewusste Abschluesse mieden den Zaehler; `skipped-failed` und andere echte
  Fehler bleiben offen.

Test: `scripts/quellen-versorgungsstand-test.js` um vier Klassenfaelle erweitert
(`abseits`, `gewollt`, `titel` → kein Rueckstand; `skipped-failed` → offen).
Ergebnis: **PASS 16/16**. `node --check` beider Dateien OK.

Keine kuenstliche Vollstaendigkeit: echte Fehler werden weiter als Luecke
gezaehlt. Keine erneute bezahlte Analyse, kein Ruecksetzen alter Fehler.

## Antworten auf die vier Fragen

### 1. Warum senken #1511–#1513 die unvollstaendigen Quellen nicht?

Die Reparaturen behandeln Artikel-Dubletten, Kanonik und Schreibquittungen.
Die verbleibenden `teilweise`-Quellen haben andere Ursachen:

- **11 heutige Eingangsfehler** sind reiner Statuskonflikt: alle 11 betroffenen
  Dokumente stehen auf `understanding_status='complete'`, es fehlt nur der
  passende erledigte Job zur exakt gleichen Version (0/11). Das ist eine
  **fehlerhafte Statusmeldung, keine Inhaltsluecke**. Eine Aufloesung wuerde
  einen neuen bezahlten Modellaufruf erzwingen und ist daher nicht beauftragt.
- **14 alte `artikel-pruefung-fehlgeschlagen: skipped-failed`** sind echt
  unverstandener Inhalt (KO `complete = 0`), aber datumslos (14/14 ohne
  `published_at`) und ueberwiegend Drucksachen/Kleine Anfragen.
- Einzelne CAS-/Metadatenfaelle (`quellenstand-metadatenabweichung`,
  `artikel-abseits`, `modellausgang-unbekannt`).

### 2. Warum beeintraechtigen alte Fehlanalysen die heutige Versorgung?

Die Quittungen binden die Jobliste zum Abrufzeitpunkt; der Versorgungsstand las
diese Jobs erneut und zaehlte **Alt-Fehlschlage ohne Abschlussklasse** als
aktuelle Blockade. Alle 20 in heutigen Quittungen referenzierten Fehljobs sind
alt (03./04.12., **0 von heute**): 14 `skipped-failed`, 2 `artikel-abseits:
artikeldatum-abweichend`, 2 `quellenstand-metadatenabweichung`, 1
`artikel-abseits: kein-bestaetigtes-artikel`, 1 `modellausgang-unbekannt`.
Die Reparatur beendet genau diese Fehlblockade.

### 3. Werden erledigte Analysen korrekt gezaehlt?

Ja. In heutigen Quittungen referenzierte Analyse-Jobs: **339 distinct — 216
erledigt, 103 wartend, 20 fehlgeschlagen**. Heute selbst: 34 Auftraege erledigt,
23 wartend (davon 11 Eingangsfehler mit KO `complete`). Kein Zaehlfehler bei
erledigten Analysen gefunden.

### 4. Reichen die verbleibenden Auftraege bis zum Morgenbriefing?

Ehrlich nein, nicht vollstaendig. 103 referenzierte Jobs warten, davon nur 5
zum Stand faellig; die uebrigen verteilen sich bis spaetestens 12.12.
Redaktionsschluss 06:45, Frist 07:30 Berlin. 32/300 Aufrufe verbraucht.
Das Morgenbriefing wird **partial** sein; das ist der belegte Zustand, keine
künstliche Vollstaendigkeit. Die 14 alten `skipped-failed` loesen sich nicht
von selbst; sie liegen aber ueberwiegend ausserhalb des Kernmandats und ohne
Briefing-Grundlage.

## Mandatsbezug Pilotmandat

Kernmandate: Arbeit/Soziales, Wirtschaft/Energie, Digitales.
Die 20 referenzierten Fehljobs liegen **ausserhalb** dieser Kerne: Forschung
(4), Verteidigung (3), Auswaertiges (2), je 1 Tourismus, Umwelt, wirtschaftl.
Zusammenarbeit, Inneres, Menschenrechte.

Einzige Kernmandat-Beruehrung: datumslose Haushalts-TOP-Zeilen (Epl 11
Arbeit/Soziales, Epl 09 Wirtschaft/Energie) ohne Briefing-Grundlage. Eine
bezahlte Analyse dafuer ist untersagt und ohne Nachrichtenbasis nicht sinnvoll.

Damit ist der konkrete Mandatsbezug belegt: **keine aktuelle inhaltliche
Verkaufsblockade im Kernmandat**, die nicht auf einen Statuskonflikt oder einen
bewussten Abschluss zurueckgeht.

## Offene Punkte (nicht in diesem Auftrag)

- `scripts/artikel-abseits-test.js` ist auf `origin/main` bereits rot
  (`abseits-geschlossen` vs `endgueltig-fehlgeschlagen`, Zeile 178); in
  sauberem Worktree reproduziert, nicht durch diesen PR verursacht.
  **Erledigt 05.12.:** Test an die F3-Klassen angepasst, `artikel-abseits` im
  Bereich `quellen` registriert; PR #1515 gemergt, beide Pflichtchecks gruen
  ([Sprint](sprint-finalstatus-20261205.md)).
- Die SQL-Zaehler `helmut_jobs_tagesstand` / `helmut_jobs_offen` nutzen
  `helmut_abschluss_klasse` nicht. Bewusst nicht geaendert (Datenbank/ Migration
  ausserhalb des Auftrags, keine Infrastrukturaenderung).
