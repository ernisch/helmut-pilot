# Handy-Korrektur 17.12.2026 — Prüfbelege (nur Darstellung)

Anlass: Nach dem Merge von #1762 sah die App auf dem Handy uneinheitlich aus (Screenshots des Betreibers vom 16.12.2026, 23:57 Uhr).
Änderung: ausschließlich eine weitere CSS-Schicht am Ende von `styles.css` (+85 Zeilen, 0 gelöscht).
Kein Markup, kein JS, keine Daten, keine Tests geändert. Motor, API, Datenhaltung, Zeitpläne: unberührt.

## Gemeldete Fehler und Korrektur
| Fehler am Handy | Korrektur |
| --- | --- |
| Kopfzeile uneinheitlich: mal „Helmut“ groß, mal „Briefing“ oder „Radar“ klein, zwei Köpfe beim Scrollen | Eine Kopfleiste: Wortmarke, Zeit-Pille, Profil, Glocke bleiben auf jeder Seite und beim Scrollen gleich. Der kleine Seitenname in der Leiste wird nicht mehr gezeigt (der Seitentitel steht unverändert auf der Seite). Wortmarke bündig mit dem Seitenrand. |
| Zeit-Pille fehlt im Briefing oder ist im Büro verkürzt | Pille in allen Ansichten sichtbar, im Büro mit „· Berlin“ wie in Briefing, Lage und Radar |
| „BELEGTER STAND — KEINE HEUTIGE TAGESPRIORITÄT“ in Großbuchstaben, zweizeilig | ganzer Satz, einzeilig, ohne Sperrung |
| „Beleg zur Zuordnung“, „Beleg zum Signal“, „Sachstand in der Lage öffnen“, „Quellenhinweis“ kleben am Kartenrand | gleicher Innenabstand (18 px) in allen Zeilen der gruppierten Flächen |
| Karten-Unterkanten wirken abgeschnitten oder doppelt | gruppierte Flächen schneiden ihre Ecken sauber ab, keine zweite Linie unter der Fläche |
| Quellentext im Radar steht ohne Innenabstand | aufgeklappter Belegtext mit Innenabstand innerhalb der Fläche |
| Radar-Reiter: heller, schwerer Knopf | schmale ruhige Leiste, aktiver Reiter nur leicht abgesetzt |
| „ORIGINALQUELLE“ in Großbuchstaben, Zeilenabstand der Lage gequetscht | Kategorie in normaler Schreibweise; „Politische Vorgänge“ und Stand untereinander mit Abstand |
| Erste Lage-Zeile wirkt auf dem Handy dauerhaft markiert | Markierung der Vorauswahl nur noch am Desktop, am Handy nur beim Antippen |
| Zusammenfassung im Radar mit Punkt am Rand | ruhige Fläche mit Innenabstand |
| Quellenzeile bricht mit alleinstehendem „·“ um | Name und Datum mit Abstand, kein alleinstehender Trenner |
| „Format wählen“ im Büro wirkt wie Fließtext | als Aktion in Akzentfarbe |
| Radar-Kopf: großer Leerraum zwischen Mandatszeile und Quellenstand | doppelten Abstand entfernt, Kopf bei 390 px von 222 auf 180 px Höhe (gemessen, synthetische Daten) |
| Lage-Kopf: großer Leerraum zwischen Mandatszeile und „Politische Vorgänge“; Hinweiszeilen (Mandat, Quellenstand, Prüfzeitraum, Briefing-Zeitangaben) wirken zu laut | Abstand im Lage-Kopf verkleinert; dieselben Hinweiszeilen mit identischem Text, aber kleiner (12,5 bis 13 px) und gedämpfter. Nichts entfernt oder versteckt (Regel 12). |

## Bilder
`<ansicht>-<dunkel|hell>-<mobil-390|desktop-1440>-vorher-links-nachher-rechts.png`: links Stand auf `main` (nach #1762), rechts mit dieser Änderung.
Ansichten: Briefing voll, Briefing Teilstand (belegter Stand), Lage, Radar (Aufklapper geöffnet), Büro mit Themen. 20 Bilder. Dazu `radar-kopf-<dunkel|hell>-mobil-390-…png` für die Abstandskorrektur im Radar-Kopf (Nachtrag 17.12.2026, Regel 11 am Dateiende von `styles.css`).
Alle Daten sind synthetisch (`scripts/fixtures/ui-preview.js` plus im Browser gesetzte Testthemen). Kein Server, keine Produktion, keine Modellaufrufe.
Die Handy-Bilder entstanden in Chrome mit 390 px Breite (zusätzlich 360 und 430 px geprüft), nicht auf einem echten Gerät.

## Nichts geht verloren (Nachweis)
Sichtbarer Text (`innerText`, Aufklapper geöffnet) von Briefing, Briefing-Teilstand, Lage, Radar, Büro (leer und mit Themen) auf `main` und auf diesem Branch verglichen,
groß/klein und Uhrzeit ignoriert: Es fehlt keine Zeile außer dem reinen Trennzeichen „·“ zwischen Quellenname und Datum im Radar (reine Zier, jetzt Abstand statt Punkt).
Neu sichtbar ist nur die Zeit-Pille im Briefing und „· Berlin“ im Büro. Prioritäten, Status, Quellenlinks und -daten, Teilstand- und Versorgungshinweise sind unverändert da.
Weiterhin ausgeblendet (nur Zierelemente, aus #1762): Symbol in der Überschrift des belegten Stands, Zierpunkt im Leerzustand, Symbole vor Radar-Überschriften, Unterstrich am aktiven Reiter.

## Prüfungen (lokal, über `scripts/lokal.js`, ohne Produktion)
- Browser-Smoke: 192 PASS, 0 FAIL.
- Bereich ui: 136 Suiten. Zwei liefen im ersten Durchgang nicht durch (`helmut-lokal-test`, `kalender-ics-test`), weil in der Prüfumgebung die npm-Abhängigkeiten noch nicht installiert waren; der Fehler trat identisch auf `main` ohne diese Änderung auf. Nach `npm ci` liefen beide einzeln grün (22 Prüfungen, 137/137). Kein Test wurde geändert oder abgeschwächt.
- Die Pflicht-CI des PR (Syntax + Offline-Suiten, Browser-/Mobile-Smoke) entscheidet am PR-Kopf.

## Nicht geprüft
Echtes Gerät, Lage-Detailblatt und Admin wurden in dieser Runde nicht neu bebildert (unverändert, nur geerbte Grundregeln).

## Motor-Anforderungen
Keine. Hinweis: Die Zeit-Pille zeigt „· Berlin“ im Büro per CSS nach (der Text „· Berlin“ wird vom Client nur für Briefing, Lage und Radar erzeugt). Soll der Zusatz im Client stehen, wäre das eine eigene kleine Änderung an `client.js`.

## Nachtrag 17.12.2026 — ruhigere Lage und Briefing mit 3 belegten Vorgängen (Regel 12, `styles.css`)
Nur CSS (+14 Zeilen am Dateiende), kein Text entfernt.
- Lage: Leerraum zwischen Mandatszeile und „Politische Vorgänge“ von ca. 50 auf ca. 20 px.
- Vorgangszeilen: Kurztext höchstens zwei Zeilen, leiser (voller Text steht im Vorgang).
- Briefing mit belegtem Stand (3 Vorgänge): Hinweise unter der Liste als leise Fußnote, „Vorhandene Vorgänge in der Lage öffnen“ als Aktion statt unterstrichenem Link.
Bilder: `lage-…-2.png` und `briefing-3-vorgaenge-…-2.png` (dunkel/hell, Handy 390 px, links vorher = Stand von PR-Kopf 46357756, rechts nachher). Alle Daten synthetisch (lokaler Stub-Server, keine Produktion, keine Modellaufrufe).
Nicht lokal gelaufen: Browser-Smoke und Bereichstests (Pflicht-CI am PR entscheidet).
- Desktop: Seitenkopf der Lage steht bündig mit der Vorgangsliste (vorher 118 px eingerückt). Bild `lage-dark-desktop-1440-vorher-links-nachher-rechts-2.png`.
- Desktop: „Mandatsbezug:“ in den Lage-Zeilen kleiner und grauer, der Satz unverändert sichtbar (Bild `lage-dark-desktop-1440-mandatsbezug-nachher.png`).
