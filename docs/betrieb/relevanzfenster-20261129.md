# Tagesarbeit vor Rückstand und Relevanzfenster — 29.11.2026

Alle Zeiten in Berliner Zeit. Rein lesende Bestandsaufnahme; die Umsetzung liegt in den
PRs #1393 und #1394 (nach dem Merge in `main`). Es wurden keine Produktionsdaten und
keine Secrets verändert; keine Modellaufrufe ausgelöst.

## Befund

Am 29.11. standen 2.119 Auswertungsaufträge für 2.061 verschiedene Artikel offen
(58 Doppelaufträge, maximal 8 je Artikel). Alter: 240 unter 1 Tag, 876 zwischen 1 und
3 Tagen, 618 zwischen 3 und 7 Tagen, 385 über 7 Tagen. Der Claim sortierte
`priority asc, due_at asc`; frische Artikel und Rückstand hatten beide die Priorität
80. Damit wurde der **älteste** Stapel zuerst gelesen. Folgen:

- Artikel waren bei der Auswertung 1–3 Tage alt; Verlage hatten Überschriften oder
  Inhalte geändert. Der gebundene Quellenstand ließ sich nicht mehr bestätigen.
- Am 29.11. endeten 17 Auswertungen als `artikel-eingangsfehler:
  quellenstand-nicht-bestaetigt` (bei 2 der 3 geprüften Beispiele war die
  Überschrift nach dem Abruf geändert, bei einem der Inhalt).
- 385 Aufträge betrafen Artikel, die für ein Tagesbriefing keine Rolle mehr spielen.

## Entscheidung des Betreibers

1. Neueste Tagesarbeit vor dem Rückstand.
2. Tagesnachrichten enden nach 72 Stunden, amtliche/Termin-Arbeit nach 14 Tagen,
   Termine richten sich nach ihrem Datum.

## Umsetzung

**PR #1393 — Priorität.** Frisch abgerufene Artikel erhalten beim Einreihen von
`document_understanding` die Priorität 60 statt 80. Amtliche/Termin-Quellen behalten
ihre 35–50; die Morgen-Pflichtphase (`worker-betrieb`, Bereich 35–50) bleibt
unberührt. Aufgeteilte Sammelaufträge erben die Elternpriorität. Damit gilt
35–40 (Termine) < 50 (amtliche Primärquelle) < 60 (Tagesnachricht) < 80 (Rückstand)
< 200 (Projektion) < 250 (Briefing).

**PR #1394 — Relevanzfenster.** Das Fenster entscheidet an zwei Stellen:

- Einreihung: Quellenklasse über `amtlicheMorgenPrioritaet` (14 Tage) bzw. 72 Stunden.
  DIP gilt auch im mandatsbezogenen Einzelabruf (`crawlMethod`/`id` `dip`) als amtlich
  (14 Tage); sonst würden belegte Nachbardrucksachen als Tagesnachricht gefiltert.
- Auswertung: `relevanzAbschluss` prüft vor jeder Budgetreservierung. Bestätigt zu
  alte Aufträge enden als `nicht-mehr-relevant` ohne Modellaufruf und ohne
  Reservierung. Unbestätigte Publikationsdaten schließen nichts. Legacy-Bündel ohne
  Klassenpriorität werden über die belegte `source_id` eingeordnet.

## Grenzen (bewusst)

- Bestätigte Artikelstände (`artikelstand-tagesfenster`) schließen nicht, weil
  derselbe Tages-Check auch den laufenden Tag verneint. Für Bundestag/Berlin/
  Brandenburg bleibt es deshalb beim regulären Weg; die Einreihung filtert diese
  Quelle bereits nach 14 Tagen.
- `nicht-mehr-relevant` ist über `istEndgueltig` endgültig, aber Versuchslimit und
  Wiedervorlage erlauben begrenzte, kostenlose Wiederholungen.
- Offene Testlücken: Der 50er-Fall ist über `bmas` gebunden; die Vererbung beim
  Aufteilen von Sammelaufträgen ist nicht separat getestet.

## Prüfungen

- `scripts/artikel-tagesrelevanz-test.js`: 11/11 (und 8/8 `--nur-offene`).
- `scripts/quellen-inhaltsversorgung-queue-test.js`: 34/34.
- `scripts/worker-mandatsphase-test.js`: 14/14.
- `scripts/quellen-pflichtanalyse-20261126-test.js`: 20/20.
- `scripts/dip-einzelartikel-isolation-test.js`: 9/9.
- `scripts/verarbeitungskern-artikel-test.js`: 22/22, `artikel-abseits-test.js`: 8/8,
  `quellen-stoerfall-morgen-test.js`: 12/12.
- Unabhängige Prüfung beider PRs: erst Änderung nötig (45 lag im Pflichtbereich,
  amtlich 50 wäre überholt, Handlerpfad ungetestet, Doku zu pauschal), danach
  abgenommen.

## Nächster Schritt

Wirkung messen: Verlustquote `quellenstand-nicht-bestaetigt`, Alter der ausgewerteten
Artikel und Länge der Warteschlange über 24 Stunden. Danach die Geldgrenze mit
gemessenen Zahlen entscheiden.
