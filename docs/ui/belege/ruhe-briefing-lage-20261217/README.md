# Beruhigung Briefing und Lage (Handy zuerst) — Belege

Stand: 17.12.2026. Nur Darstellung (`styles.css`). Kein Text, keine Zahl, kein Status und kein Beleg wird entfernt oder ausgeblendet.
Alle Bilder: **links vorher** (Stand Commit `46357756`), **rechts nachher**. Alle Daten sind synthetische Fixture-Daten (`scripts/fixtures/ui-preview.js`), keine Produktion.

## Was geändert wurde

Neue Schicht „Beruhigung 17.12.2026“ am Ende von `styles.css` (Regeln 13 bis 20). Sie liegt hinter Regel 12 aus Commit `412ea82b` („Lage-Kopf enger, Hinweiszeilen leiser“, anderer Commit auf demselben Branch, beim Push zusammengeführt). Beide betreffen teils dieselben Hinweiszeilen; die Bilder zeigen den zusammengeführten Stand. „Vorher“ bleibt `46357756` und enthält damit beide Änderungen als Unterschied.

| Bereich | Vorher | Nachher |
| --- | --- | --- |
| Hilfszeilen (Quellenstand, Hinweise, Zusatzzeilen) | uneinheitlich (u. a. 13 px), teils heller | 12,5 px, gedämpft (`--hl-dim`) |
| Briefing, aufgeklappter Bereich | unterschiedliche Abstände | einheitlich 14 px Abstand |
| Briefing, Karten | großer Innenabstand, mehrzeilige Überschriften | 18 px Innenabstand, kleine Überschrift einzeilig und gedämpft |
| Lage, Abstand unter der Mandatszeile | groß | kleiner (`.ui-lage-page-heading`) |
| Radar, Kopf (Mandat, neueste Quelle, Prüfzeitraum) | drei Zeilen mit unterschiedlicher Größe und Farbe, große Lücken | ein ruhiger Block, alle 13 px, enger Takt; auf dem Handy laufen Quellenstand und Prüfzeitraum als ein Absatz (Regeln 17 und 17b, Wortlaut, Klassen und Attribute unverändert) |
| Radar, Karten und Überschriften | Abschnittsüberschriften 22 px, Quelle/Datum/Pille/Beleg-Zeile (blau) gleich laut | Überschriften 20 px / 600, Quelle und Datum gedämpft, kleinere Pille, Beleg-Zeile gedämpft statt blau (Regel 18, nur Radar) |
| Briefing-Leerzustand (Normalfall in Production), Hauptknopf | „Vorhandene Vorgänge in der Lage öffnen“ bricht auf zwei Zeilen um | einzeilig (14 px, weniger Seitenabstand, Kartenrand 24 px) (Regel 19) |
| Lage, Zeilenrhythmus (12 Vorgänge in Production) | Zusammenfassung gleich laut wie der Titel-Zusatz, Zeile 16 px Innenabstand | 18 px Innenabstand, Kategorie 4 px über dem Titel, Zusammenfassung 13,5 px gedämpft (bleibt auf 2 Zeilen begrenzt wie zuvor) (Regel 20) |
| Lage, Vorgangszeile | Zusammenfassung und Quelle gleich laut | Zusammenfassung 14 px / 1,45; Quelle und Meta 13 px gedämpft |

Briefing mit 3 Vorgängen, Handy, aufgeklappt: Inhalt etwa 90 px kürzer (aus dem Bild abgelesen, nicht per Skript gemessen).

## Bilder (Handy 390 px, falls nicht anders genannt)

- **Pflicht-Bild:** `handy-briefing-3-aufgeklappt-dunkel.png` (Briefing, 3 Vorgänge, dunkel)
- `handy-briefing-3-aufgeklappt-hell.png`, `handy-briefing-3-zu-dunkel.png`, `handy-briefing-3-zu-hell.png`
- `handy-briefing-teilstand-dunkel.png` (Briefing mit nur einem Vorgang)
- `handy-lage-dunkel.png`, `handy-lage-hell.png`
- `handy-radar-dunkel.png`, `handy-radar-hell.png`, `handy-buero-dunkel.png`
- Breiten: `handy360-briefing-3-aufgeklappt-dunkel.png`, `handy360-lage-hell.png` (360 px), `handy430-briefing-3-aufgeklappt-hell.png` (430 px)

## Prüfungen (echte Ergebnisse)

- Sichtbarer Text (`innerText`, alle Aufklapper offen) vorher gegen nachher, Handy 390 px, Ansichten Briefing (3 Vorgänge dunkel, 1 Vorgang hell), Lage dunkel, Radar dunkel und hell, Büro dunkel: **identisch**, nachdem die Uhrzeiten durch `HH:MM` ersetzt wurden. Die Fixture-Uhrzeiten unterscheiden sich nur, weil „vorher“ und „nachher“ zu verschiedenen Zeitpunkten gebaut wurden (z. B. 00:47 gegen 00:50); keine Zeile fehlt. Gemessen am Stand nach dem Zusammenführen mit `412ea82b`.
- Sichtprüfung Handy 390 px dunkel und hell, 360 px und 430 px sowie Desktop 1440 px (Briefing): keine Verschlechterung erkennbar. Das Pfeilsymbol bei „Weniger anzeigen“ wechselt zwischen den Aufnahmen, weil es animiert ist; keine Regel dieser Schicht berührt es.
- Textvergleich nach der letzten CSS-Korrektur (Regeln 16 und 19 grenzen die Karte „Belegter Stand“ und den Leerzustand „gap“ aus): Briefing Echtform dunkel und hell, Briefing 3 Vorgänge dunkel aufgeklappt, Briefing 1 Vorgang hell, Lage Echtform dunkel, Radar Echtform dunkel (alle Aufklapper offen): **identisch**, nichts fehlt.
- Nummerierung im Briefing: Die nummerierte Liste (01, 02, 03) gibt es nur bei „Belegter Stand“; sie ist vorher wie nachher vorhanden. Eine Regel dieser Schicht hatte der Karte kurz zusätzlichen Innenabstand gegeben, das ist behoben. Das normale Briefing (Hauptvorgang plus Verweis auf die Lage) hatte seit Commit `f7067567` vom 30.11.2026 („Briefing briefet als Text, die Lage führt die Vorgänge“, Betreiberentscheidung, kein Vorgang doppelt) keine Kartenliste mehr. Betreiber 17.12.2026: so lassen.
- `node scripts/lokal.js -- node scripts/run-offline-tests.js --bereich ui`: **136/136 Suiten grün** (364 s), mit dem endgültigen Stand von `styles.css`.
- Diff des Branches gegen seine Basis (`git merge-base HEAD origin/main`): nur `styles.css` und `docs/ui/belege/**`.

## Echte Datenform (Production, nur lesend, keine Inhalte übernommen)

Aus der Production-Datenbank wurden ausschließlich Kennzahlen gelesen (Anzahl, Textlängen, Zustandswerte; je Abfrage höchstens 20 Zeilen, keine Texte, keine Kennungen), für die jeweils neueste Briefing-Zeile von 2 Mandaten:

- Briefing: beide im **Leerzustand** („Keine aktuellen Vorgänge“, Qualität `empty`).
- Lage: 11 bzw. 12 Vorgänge, Titel bis 226 Zeichen (Ø 98 bzw. 69), bis 12 Quellen je Vorgang, Status `neu`, keine Priorität, viele verschiedene Kategorien.
- Radar: beide **veraltet** (`stale`, 2 bzw. 9 Tage alt), 48 Artikel, 8 Dynamiken, 0 bis 1 Erwähnung, Umfeld Partei 0 bis 7, Ausschüsse 0 bis 4.

Die Vorschau wurde mit **synthetischen** Texten in genau diesen Mengen, Längen und Zuständen nachgebaut (nur im lokalen Vorschau-Harness, nicht im Repo): `handy-echtform-briefing-leer-dunkel.png`, `handy-echtform-briefing-leer-hell.png`, `handy-echtform-lage-dunkel.png`, `handy-echtform-lage-hell.png`, `handy-echtform-radar-veraltet-dunkel.png` (links vorher, rechts nachher). Ergebnis: Lage hält 12 Vorgänge mit langen Titeln aus (Titel brechen nach drei Zeilen ab, 5 Vorgänge sichtbar, „Alle Vorgänge anzeigen (12)“); veraltetes Radar zeigt den Kopf als ruhigen Block; Briefing-Leerzustand unverändert lesbar.

## Nicht geprüft

- **Browser-Smoke** (`scripts/browser-smoke-test.js`): lokal **nicht lauffähig** (Playwright nicht installiert, Test meldet SKIP). Läuft in der Pflicht-CI (Chromium).
- Desktop 1440 px: nur Briefing (aufgeklappt, dunkel) angesehen; Lage, Radar, Büro und der helle Desktop nicht einzeln.
- Echte Geräte (iPhone/Android), Safari und Firefox. Bilder stammen aus Chrome headless.
- Echte Produktionstexte: nicht gesehen. Gesehen wurden nur synthetische Texte in der echten Mengen-, Längen- und Zustandsform (siehe oben). Fehler- und Versorgungshinweise sind nur teilweise nachgebaut. Die Textgleichheit gilt für die Fixture.
- Branch liegt 4 Commits hinter `main` (kein Rebase, kein Force-Push).

## Offen (bewusst nicht umgesetzt)

- Radar-Kopf auf **eine** gekürzte Zeile („Stand … · Mandat nicht hinterlegt · Prüfzeitraum nicht ausgewiesen“): braucht eine Änderung in `client.js` (`renderRadarHeader`) und in den Tests, die den genauen Wortlaut prüfen (`scripts/radar-ui-test.js`, `scripts/ui-preview-browser-check.js`, `scripts/browser-smoke-test.js`). Außerdem fiele „Quellenabdeckung“ aus dem Wortlaut weg. Entscheidung des Betreibers, Vorschlag für den Folgetag.

## Motor-Anforderungen

Keine.

## Rückweg

Commit zurücknehmen (`git revert`); die Schicht „Beruhigung 17.12.2026“ am Ende von `styles.css` ist in sich abgeschlossen.
