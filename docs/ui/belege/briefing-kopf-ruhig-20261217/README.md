# Briefing-Kopf am Handy: „Briefing noch nicht aktuell“ ruhiger (17.12.2026)

**Anlass:** Der Kopf zeigte in diesem Zustand vier Textstücke übereinander (Gruß, einen Absatz mit zwei Sätzen zur Aktualität, Status, Erstellzeit) und die lange Überschrift „Belegter Stand — keine heutige Tagespriorität“.

**Nur Darstellung und Bedienung. Nichts entfernt:** Der Wortlaut bleibt, nur der Ort ändert sich.

| Bereich | Vorher (Handy) | Nachher (Handy) |
| --- | --- | --- |
| Kopf bei „noch nicht aktuell“ | Gruß, Absatz zur Aktualität, Status, „Teilfassung erstellt: …“ | Gruß und Status. Absatz und Erstellzeit stehen unter „Details“ |
| Überschrift der Stand-Liste | „Belegter Stand — keine heutige Tagespriorität“ | „Belegter Stand“ (die Aussage „kein Briefing vom Vortag als heutiges“ steht unter „Details“) |
| Block unter der Stand-Liste | Großer Satz, zwei „Details“ (Kopf und Karte), unterstrichener Link | Leiser Satz, **ein** „Details“ mit allen Angaben, ruhiger Link |

Desktop und der Zustand „Vorläufiger Stand“ bleiben unverändert.

## Zweiter Schliff (gleicher Tag): nichts doppelt, Raum ruhiger genutzt

Nach der ersten Fassung fiel auf: Status und Satz darunter sagten fast dasselbe, „Berliner Zeit“ stand doppelt (Datumszeile und Uhr oben), der lange Lage-Link wiederholte den Reiter „Lage“, und die Abstände waren groß und ungleich.

| Bereich | Vorher (Handy) | Nachher (Handy) |
| --- | --- | --- |
| Satz „Ihr Briefing für heute ist noch unvollständig“ | steht unter der Liste | steht nur noch unter „Details“ |
| Datumszeile | „Donnerstag, 17. Dezember 2026 · Berliner Zeit“ | „Donnerstag, 17. Dezember 2026“ (die Uhr oben zeigt „Berlin“; der Text bleibt in der Seite, nur unsichtbar) |
| Link zur Lage | „Vorhandene Vorgänge in der Lage öffnen“ | „Alle 2 Vorgänge ›“ direkt unter der Liste |
| Titel in der Liste | bis 3 Zeilen, 90 Zeichen | 2 Zeilen, an einer Wortgrenze gekürzt (voller Titel steht beim Öffnen) |
| Abstände | groß und ungleich | enger und gleichmäßig |
| Unter „Details“ | verschiedene Schriften und Symbole | eine Schrift, keine Symbole |

Desktop bleibt unverändert (dort gilt weiter der Wortlaut „Vorhandene Vorgänge in der Lage öffnen“ und „· Berliner Zeit“).

## Aufgeklappter Vorgang: Zwischenüberschriften

Im aufgeklappten Vorgang (Briefing, Stand-Liste) stehen jetzt zwei klar benannte Abschnitte: **„Warum das wichtig ist“** und **„Möglicher nächster Schritt“** (der zweite war bis 30.11.2026 im Briefing und fehlte seitdem). Die Überschrift ist klein, fett und **türkis** (`--hl-hinweis`: dunkel `#7fd3d6`, hell `#17707a`, Kontrast hell etwa 4,8:1), der Text darunter ruhig grau. Türkis ist klar vom Link-Blau getrennt und keine Signalfarbe (Rot/Gelb/Grün bleiben laut Gestaltungsvorgabe Signalen vorbehalten). Beide Abschnitte, die Quelle und der Volltitel beginnen an derselben linken Kante. Der Abschnitt erscheint nur, wenn das belegte Feld (`whyItMatters`, `recommendedAction`) vorhanden ist und nicht denselben Text wie die Zusammenfassung wiederholt. Es wird nichts erfunden.

- `handy-nachher-vorgang-dunkel.jpg` / `handy-nachher-vorgang-hell.jpg`

## Zustand „Aktuell“: aufgeklappte Hauptkarte im selben Muster

Die aufgeklappte Hauptkarte („Ausführlich lesen“) war vorher ein langer Stapel aus Karten in der Karte (Risiko und Chance nebeneinander in schmalen Spalten, Kommunikation, Aufgaben mit Linien, Quellenblock mit wiederholtem Titel und zweitem Quellenknopf). Jetzt gilt dasselbe ruhige Muster wie im aufgeklappten Vorgang oben: **eine Spalte, keine Karten in der Karte, kleine türkise Zwischenüberschriften, Text in einer Größe, Fußnoten leise ganz unten.** Reine CSS-Änderung am Handy, kein Inhalt entfernt:

- Reihenfolge nur per CSS (`order`): Mandatsbezug und Anlass, Risiko, Chance, Kommunikation, Aufgaben, Zahlen zur Quelle, Originalquelle, „Im Büro öffnen“ samt Hinweis, KI-Hinweis, Mandat. Die Reihenfolge im Quelltext ist unverändert.
- Ausgeblendet (doppelt): Überschrift „Aktueller Vorgang“, der wiederholte Titel und der zweite „Quelle öffnen“-Knopf im Quellenblock. Die Zahlen (Quellen, Quelle, Einordnung) bleiben sichtbar.
- „Möglicher nächster Schritt“ oben in der Karte ist ebenfalls türkis.
- **Weitere Angaben (zweiter Schliff, gleicher Tag):** „Empfohlene Kommunikation“ und „Was Sie jetzt tun sollten“ liegen am Handy unter einem eingeklappten „Weitere Angaben“ im Stil des „Details“-Knopfs. Nichts entfernt, nur eingeklappt. Der Doppelpunkt hinter „Mandatsbezug und Anlass“ entfällt am Handy (Desktop unverändert). „Empfohlen · Pressemitteilung“ ist eine normale Zeile.
- Bilder: `handy-nachher-hauptkarte-dunkel.jpg` / `-hell.jpg` (zugeklappt) und `handy-nachher-hauptkarte-weitere-dunkel.jpg` / `-weitere-hell.jpg` (offen). Platzhalter-Daten.

## Vier Seiten einheitlich (18.12.2026, Handy)

Briefing, Lage, Radar und Büro bekommen dieselbe Kopfzeile und dieselbe Ruhe. Nur Darstellung, nichts entfernt:

| Bereich | Vorher (Handy) | Nachher (Handy) |
| --- | --- | --- |
| Seitenkopf | Titel 32 px (Briefing, Radar) bzw. 36 px (Lage, Büro), Titel 96 bis 124 px von oben; Büro ohne Datum | Datum 13 px, Titel 32 px, überall gleicher Abstand (Titel immer 112 px von oben, gemessen); Büro zeigt das Datum wie die anderen |
| Lage, Kopf | „Mandat: …“, „Details ›“ und „Neueste Quelle …“ als drei kleine Zeilen | Die Mandatszeile liegt mit dem Hinweis unter „Details“; „Neueste Quelle …“ steht bündig darunter |
| Briefing „Aktuell“ | „Aktuell“ und „Details ›“ in zwei Zeilen; Link „Alle 2 Vorgänge in der Lage →“ groß | „● Aktuell  Details ›“ in einer Zeile; Link klein, Akzentfarbe, „›“ |
| Briefing „noch nicht aktuell“ | Link „Alle 2 Vorgänge ›“ | derselbe Link-Stil und Wortlaut wie bei „Aktuell“: „Alle 2 Vorgänge in der Lage ›“ |
| Radar, Karte „Über Sie“ | Trennlinie über „Beleg zur Zuordnung“; Quelle, Datum und Kennzeichnung in drei Zeilen | keine Trennlinie; Quelle · Datum · Kennzeichnung laufen als ein Textfluss |

- Bilder: `handy-nachher-vier-seiten-dunkel.jpg` / `handy-nachher-vier-seiten-hell.jpg` (Briefing, Lage, Radar, Büro nebeneinander, Platzhalter-Daten); die Kopf-, Vorgang- und Hauptkarten-Bilder sind mit dem Stand dieses Schliffs neu aufgenommen.
- Desktop bleibt unverändert, außer: Das Büro zeigt dort ebenfalls die Datumszeile (neue Zeile im Seitenkopf, kein Datenabruf).

## Bilder (nur Platzhalter-Daten)

- `handy-nachher-kopf-dunkel.jpg` / `handy-nachher-kopf-hell.jpg`: zugeklappt
- `handy-nachher-kopf-offen-dunkel.jpg` / `handy-nachher-kopf-offen-hell.jpg`: „Details“ offen

Ein Vorher-Bild liegt nicht bei, weil es nur aus echten Produktionsdaten stammen würde. Die Bilder sind kleine JPEGs (450 px breit): Der CI-Schritt „Mock100“ lehnt Repo-Stände über 128 MiB ab (`MAX_SOURCE_BYTES`).

## Änderungen an `client.js` — nur Darstellung und Bedienung

| Funktion | Art | Änderung |
| --- | --- | --- |
| `renderHstandHeader(state, sammler)` | Darstellung | Neuer optionaler Parameter. Am Handy bei „noch nicht aktuell“ (ohne „Vorläufiger Stand“) wandern Aktualitäts-Absatz und Erstellzeit nach „Details“. Mit `sammler` übergibt der Kopf diese Details an die Zustandskarte statt ein eigenes „Details“ zu zeigen |
| `renderHstandStateCard` | Darstellung | Am Handy mit Stand-Liste: nimmt die Kopf-Details in das eine „Details“ auf |
| `renderHstandStandKarten` | Darstellung | Am Handy kurze Überschrift „Belegter Stand“; Titel in der Liste am Handy an einer Wortgrenze auf 58 statt 90 Zeichen gekürzt |
| `renderHstandStandKarten` (aufgeklappter Vorgang) | Darstellung | Zusätzlicher Abschnitt „Möglicher nächster Schritt“ aus dem vorhandenen Feld `recommendedAction` bzw. `recommendation`, gleiche Markup-Klassen wie „Warum das wichtig ist“; ohne Feld oder bei gleichem Text wie Zusammenfassung/Begründung keine Zeile. Gilt auch am Desktop |
| `renderUiBriefingHero` (Begründung) | Darstellung | Der Doppelpunkt hinter „Mandatsbezug und Anlass“ bzw. „Warum heute relevant“ steht in `<span class="ui-label-colon">`; `styles.css` blendet ihn nur am Handy aus. Desktop unverändert |
| `renderHelmutStandView` | Darstellung | Am Handy stehen „Empfohlene Kommunikation“ und „Was Sie jetzt tun sollten“ in einem eingeklappten `<details class="ui-hero-weitere">` „Weitere Angaben“. Am Desktop unverändert; Daten, Quellen und Inhalt unverändert |
| `renderUiPageHeader` | Darstellung | „· Berliner Zeit“ steht in einem eigenen `<span class="ui-date-zone">`. Der Text bleibt in der Seite (ein Browser-Test liest ihn), `styles.css` blendet ihn am Handy aus |
| `renderHstandStateCard` (zweiter Schliff) | Darstellung | Am Handy mit Stand-Liste: Link „Alle N Vorgänge ›“ (bzw. „Zur Lage“ bei einem Vorgang) statt des langen Satzes; seit dem Schliff vom 18.12. mit dem Wortlaut „Alle N Vorgänge in der Lage ›“ bzw. „Den Vorgang in der Lage öffnen ›“, wie im Zustand „Aktuell“; der Satz steht unter „Details“. Der Link löst dieselbe Navigation aus wie zuvor (`data-view="briefing"`) |

| `renderBriefingLageHinweis` (18.12.) | Darstellung | Gleiches Zeichen „›“ (`uiIcon("chevron")`) statt Pfeil; Wortlaut, `data-view="lage"` und Navigation unverändert |
| `uiKopfDatum` (neu, 18.12.) und Büro-Kopf in `renderOfficeView` | Darstellung | Kleine Hilfsfunktion formatiert das heutige Datum (Europe/Berlin, wie die anderen Seitenköpfe); das Büro zeigt es als `<p class="ui-date">` über dem Titel. Reine Anzeige, kein Datenabruf |
| `renderLageViewInhalt` (18.12.) | Darstellung | Am Handy mit Vorgängen steht die Mandatszeile (`renderUiMandateContext()`) mit dem Hinweis unter „Details“ statt als eigene Zeile im Kopf (`renderUiPageHeader(..., ohneMandat)`). Am Desktop und ohne Vorgänge unverändert |

Kein Datenabruf, keine Aktualisierungslogik, keine Mandantentrennung und keine fachliche Verarbeitung geändert.

## Prüfung

- `node scripts/lokal.js -- node scripts/run-offline-tests.js --bereich ui`: 135 von 136 Suiten grün. Rot war `lage-pruefaufwand-transport-test.js` wegen des lokalen, von Git ignorierten Datenordners `.helmut-data` (`llm-budget-erschoepft`); in einer sauberen Kopie ist er grün (bereits beim PR 1773 belegt).
- Geänderte Teststrings (Freigabe: „Ja, bitte“): `scripts/helmut-tab-ui-test.js` und `scripts/browser-smoke-test.js` erwarten „Mandatsbezug und Anlass“ ohne Doppelpunkt. Der Schliff vom 18.12. (vier Seiten) hat keine weitere Testdatei angefasst. Browser-Tests laufen nur in der CI.
- Nicht gesehen: echte Production-Daten, echtes Handy.
