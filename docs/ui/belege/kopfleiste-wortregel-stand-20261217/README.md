# Kopfleiste, Wortregel, Briefing 01–03, Ein-Satz-Leerzustand und ruhige Lage (Handy) — Belege

Stand: 17.12.2026. Alle Bilder sind **synthetische Fixture-Daten** (`scripts/fixtures/ui-preview.js` und ein lokaler Nachbau der Stand-Liste mit der echten Funktion `renderHstandStandKarten`), keine Production, keine echten Namen oder Inhalte. Handy 390 px, Chrome headless. „Vorher“ ist der Stand `HEAD` (Merge #1766), „nachher“ die Arbeitskopie.

Branch: `claude/design-handy-feinschliff-20261217`. Nichts committet, nichts deployt.

## Was geändert wurde

| Bereich | Vorher | Nachher |
| --- | --- | --- |
| Kopfleiste (Handy) | Bis 160 px Scrollen durchsichtig: Text läuft unter „Helmut“ und überlagert es (`handy-vorher-kopfleiste-gescrollt-70px-dunkel.jpg`) | Leiste deckt von Anfang an ab und blendet unten weich aus (CSS); beim Runterscrollen gleitet sie weg, beim Hochscrollen (ab 6 px) kommt sie zurück (`client.js` Scroll-Funktion plus CSS, nur bis 767 px, Tastaturfokus hält sie sichtbar, `prefers-reduced-motion` ohne Übergang) |
| Wörter (alle Ansichten) | Silbentrennung und Abschneiden nach Zeilenzahl konnten Wörter mitten im Wort trennen („Drucksache…“) | `hyphens: manual`, `overflow-wrap: break-word`, `text-wrap: balance` bzw. `pretty`; Lage-Titel und -Zusammenfassung werden in `client.js` (`uiKurzAnWortgrenze`, 90 Zeichen) an einer Wortgrenze gekürzt; voller Titel als `title`-Attribut |
| Büro (Handy) | Karte mit Titel, grauem Begründungsabsatz in fünf Zeilen, unterstrichenem blauem Quellenlink, „Format wählen“ als schlichter Text (nicht anklickbar) und Pfeil rechts | Titel, leise graue Quelle („Deutscher Bundestag · 9. Dezember“), „Warum dieses Thema ›“ (Begründung und Quellenhinweis darunter, nichts entfernt), „Format wählen“ als klarer Knopf, der denselben Dialog öffnet wie der Titel; der Pfeil entfällt dort. Desktop unverändert |
| Radar (Handy) | Kopf mit „Mandat“-Zeile, zwei Hinweissätzen und Statuszeile; fünf offene Absätze unter der ersten Karte; je Karte Quellenhinweis offen plus „Beleg zur Zuordnung“; Zusammenfassung zugeklappt ganz unten; Titel bis zu fünf Zeilen | Kopf: eine Stand-Zeile, die sich aufklappt (darunter nur „Kein neuerer belegter Hinweis.“ und der unveränderte Satz zur Quellenabdeckung; die Mandat-Zeile entfällt am Handy im Radar, sie steht im Briefing und im Profil; eine Lesestörung bleibt sichtbar); Zusammenfassung oben als ein ruhiger Satz (zweite Zeile ausgeblendet, die Anzahl steht in „Alle Signale anzeigen (N)“); je Karte genau ein Einklapper mit Beleg, Quellenhinweis und Beratungsstand; Titel auf 90 Zeichen an einer Wortgrenze gekürzt, voller Titel im Einklapper; Kopf am Handy enger (Titel 32 px, Stand-Zeile 34 px, ca. 35 px weniger Höhe vor „Über Sie“). Karten ohne Rand (nur leise Fläche), Etiketten als leiser Text statt Pille, Beleg-Zeile klein und links ohne Trennlinie, Überschriften und Zusammenfassung bündig mit dem Seitentitel (nur CSS). Desktop unverändert |
| Lage (Handy) | Zwei Überschriften („Politische Lage“, „Politische Vorgänge“), Satz „Für diese Themen ist hier kein Mandatsbezug ausgewiesen.“ im Kopf, in jeder Zeile das Wort „Originalquelle“ als Kategorie, Zusammenfassung oft nur Wiederholung des Titels | Eine Überschrift mit „Heute N Themen.“; der Mandatsbezug-Hinweis steht unter „Details“ (nichts entfernt); „Politische Vorgänge“ nur noch für Screenreader; die allgemeine Kategorie „Originalquelle“ entfällt, echte Kategorien bleiben; die Zusammenfassung erscheint nur, wenn sie mehr sagt als der Titel; Titel und Zusammenfassung auf 80 Zeichen an einer Wortgrenze gekürzt (voller Titel als Tooltip, im Vorgang vollständig); etwas kleinerer Titel (17 px) und kompaktere Zeilen |
| Briefing, voller Zustand | Ein Hauptvorgang, Knopf „Ausführlich lesen“, Statuszeile „Quellenstand nicht belegt · Erstellungszeit … nicht belegt“, Satz „Alle N Vorgänge im Detail in Ihrer Lage.“ | Liste 01–03 in einer ruhigen Fläche: Zeile 01 ist der Hauptvorgang (Titel, „Möglicher nächster Schritt“), 02 und 03 sind die nächsten bereits bewerteten, belegten Briefing-Vorgänge (`briefingFolgeKandidaten`: Decision ≠ Ignorieren, mit öffnender Quelle, nach Score, ohne Dopplung) mit Titel, **einem** Satz aus belegten Feldern (Begründung, sonst Empfehlung; fehlt beides, entfällt die Zeile nicht, nur der Satz) und Quelle plus Tag. Tippen auf die Zeile öffnet sie. „Ausführlich lesen“ und die Überschrift der Zeile bleiben für Screenreader erhalten (nur visuell ausgeblendet). Technische Zeiten („nicht belegt“) stehen unter „Details“. Der Hinweis zur Lage ist jetzt ein Link „Alle N Vorgänge in der Lage“ |
| Briefing, Leerzustand | Titel je Zustand (z. B. „Abdeckung des Morgenbriefings offen“), mehrere Sätze darunter | **Ein Satz** („Für heute liegt nichts Neues für Sie vor.“ / „Ihr Briefing für heute ist noch unvollständig.“ / „… wird noch erstellt.“ / „… ist nicht mehr aktuell.“ / „Ihr Briefing ist gerade nicht verfügbar. Bitte später erneut öffnen.“); der bisherige Wortlaut vollständig unter „Details“ |
| Briefing, „Belegter Stand“ (Teilstand) | Nummerierung 01–03 klein, Titel ohne Quelle, Quellen-Textwand offen im Kopf, Reihenfolge: Kernaussage zuerst | Reihenfolge: Status, Belegter Stand (01–03 in Serife, Titel, Quelle und Tag in einer Zeile), dann Kernaussage, dann Hinweise. Quellen-Textwand und Erläuterungen stehen unter „Details“ bzw. „Hinweis zum vorhandenen Stand“. Überschrift unverändert „Belegter Stand — keine heutige Tagespriorität“. Der volle Titel steht aufgeklappt in der Zeile |

Es wird **kein Text entfernt**: gekürzte Titel stehen vollständig im aufgeklappten Beleg (Briefing) bzw. als `title`-Attribut (Lage). Zusammenfassungen der Lage-Liste werden auf 90 Zeichen gekürzt; die vollständige Fassung steht im Vorgang.

## Bilder

- `handy-vorher-buero-…` / `handy-nachher-buero-…` (dunkel, hell): Büro mit einem synthetischen Thema
- `handy-vorher-radar-…` / `handy-nachher-radar-…` (dunkel, hell): Radar mit langen synthetischen Titeln; Hinweise und Belege im Nachher unter dem Einklapper (geschlossen gezeigt)
- `handy-vorher-lage-…` / `handy-nachher-lage-…` (dunkel, hell): Lage mit 12 synthetischen Vorgängen; die Kategorie „Originalquelle“ und zwei Zusammenfassungen, die nur den Titel wiederholen, sind im Vorher sichtbar und im Nachher weg
- `handy-vorher-briefing-voll-…` / `handy-nachher-briefing-voll-…` (dunkel, hell) und `handy-nachher-briefing-voll-offen-…`: volles Briefing als Liste 01–03 (nur Platzhalter-Texte; Zeilen 02 und 03 mit zwei zusätzlichen synthetischen Vorgängen)
- `handy-vorher-briefing-leer-…` / `handy-nachher-briefing-leer-…` (dunkel, hell): Leerzustand „Abdeckung offen“ ohne Stand-Liste
- `handy-nachher-briefing-stand-dunkel.jpg`, `…-hell.jpg`: Stand-Liste, zugeklappt
- `handy-nachher-briefing-stand-offen-dunkel.jpg`, `…-hell.jpg`: alle Aufklapper offen (dritter Titel mit Volltitel)
- `handy-vorher-lage-dunkel.jpg` / `handy-nachher-lage-dunkel.jpg`, `…-hell.jpg`: Lage, 12 Vorgänge in Echtform
- `handy-vorher-kopfleiste-gescrollt-70px-dunkel.jpg` / `handy-nachher-…`: Seite 70 px gescrollt

Die „Vorher“-Fassung der Stand-Liste ist hier nicht nachgestellt (alter Zeilenaufbau, Quellen-Textwand im Kopf): sie steht in `docs/ui/belege/ruhe-briefing-lage-20261217/handy-briefing-teilstand-dunkel.jpg`.

## Prüfungen (echte Ergebnisse)

- `node scripts/lokal.js -- node scripts/run-offline-tests.js --bereich ui`: **136/136 Suiten grün** (569 s), Stand vor der letzten Kleinigkeit in `client.js` (Uhrzeit aus der Quellenzeile entfernt) und vor dem Verstecken der Kopfleiste.
- Danach erneut einzeln grün: `briefing-gepruefter-teilstand-test`, `briefing-orientierung-test`, `helmut-tab-ui-test` (je 1/1), jeweils nach der Kopfleisten-Änderung.
- Scroll-Verhalten in der Vorschau gemessen (Handy 390 px, Lage): Anfang sichtbar (Leiste bei 0 px, Deckkraft 1) → bei 480 px Scrollen versteckt (Leiste bei −71 px, Deckkraft 0) → 40 px zurück: sichtbar → oben: sichtbar.
- Tests geändert (auf ausdrückliche Freigabe, nur `scripts/helmut-tab-ui-test.js`, 10 Zeilen): „fehlender Tagesanlass wird einmal erklaert“ erwartet den Ein-Satz-Titel und den bisherigen Wortlaut einmal unter „Details“; „Briefing verweist auf die Lage“ erwartet den Link „Alle 2 Vorgänge in der Lage“. Danach `helmut-tab-ui-test` grün.
- `--bereich ui` mit dem Stand nach dem Briefing-Umbau: **136/136 Suiten grün** (617 s). Seitdem nur CSS-Feinschliff (Pfeil, Titelgröße im Leerzustand).
- Nach dem Lage-Umbau (`client.js`, `styles.css`; keine Testdatei geändert) `--bereich ui` erneut: **136/136 Suiten grün** (410 s).
- Nach dem Büro-Umbau (`client.js`, `styles.css`; keine Testdatei geändert) `--bereich ui` erneut: **136/136 Suiten grün** (386 s). Die Browser-Fälle zum Büro (`[data-office-open]`-Anzahl, Quelle und Begründung per `textContent`) sind gegen den neuen Aufbau gelesen, aber lokal nicht ausführbar; sie laufen in der CI.
- Nach dem Radar-Umbau (`client.js`, `styles.css`, `scripts/browser-smoke-test.js`) `--bereich ui` erneut: **136/136 Suiten grün** (464 s). Die Radar-Anpassung im Browser-Test (Zusammenfassung sichtbar, Stand-Zeile aufklappen, Hinweis per `textContent`, kurzer Stand-Satz am Handy) ist lokal nicht ausführbar und läuft erst in der CI.
- Briefing-Tests einzeln grün: `briefing-gepruefter-teilstand-test`, `briefing-orientierung-test`, `briefing-frische-e2e-test`, `quellenpflicht-vertrag-test`, `dip-beratungsstand-test`.

## Nicht geprüft

- **Browser-Smoke** (`scripts/browser-smoke-test.js`): lokal nicht lauffähig (Playwright fehlt); läuft in der Pflicht-CI. Er liest u. a. `.hstand-state-sub` und könnte den alten Aufbau erwarten.
- Echte Geräte, Safari, Firefox; Wisch-Gefühl (Schwelle 6 px, Dauer 0,28 s) nur im Browser-Fenster beurteilt.
- Die Zeilen 02 und 03 des vollen Briefings sind nur mit zwei synthetischen Zusatzvorgängen gesehen; in Production hängt es davon ab, wie viele bewertete, belegte Briefing-Vorgänge das Tagespaket enthält (ohne weitere Vorgänge bleibt es bei Zeile 01).
- Im Leerzustand stehen zwei „Details“ (Kopf und Karte); zusammenführen wäre ein weiterer Schritt.
- Die Stand-Liste ist nur mit Platzhalter-Texten nachgebaut; mit echten Production-Daten erst nach dem Deployment sichtbar.
- Das versteckte Aussehen der Kopfleiste ist nur gemessen, nicht als Bild belegt (Übergang in headless nicht abgewartet).
- Recherche zur Ansprache von Abgeordneten: Es fanden sich nur Rahmenbefunde (hohe Arbeitsbelastung laut Bertelsmann-Kurzstudie 2025, ausgeschiedene Abgeordnete der 20. Wahlperiode), keine belastbaren Vorgaben zu Briefing-Formaten. Die Gestaltung folgt deshalb nur dem Grundsatz „kurz, ein Satz je Thema, Technik hinter Details“.
- Desktop: unverändert gedacht (Regeln nur bis 767 px), nicht neu angesehen.

## Offen

- Lage, Radar, Büro im Detail (nächste Runden).
- Kurztitel für amtliche Langtitel („zu der dritten Beratung … Drucksachen …“) wären besser aus dem Motor; hier nur gekürzt.

## Motor-Anforderungen

Keine.

## Rückweg

Commit zurücknehmen (`git revert`). Änderungen: `renderHelmutStandView`/`briefingFolgeKandidaten`/`renderBriefingLageHinweis`, `renderHstandHeader` (Zeitangaben), `renderHstandStateCard` (Ein-Satz), Scroll-Funktion, `uiKurzAnWortgrenze` und zwei Zeilen in `renderHstandStandKarten`/Lage-Liste in `client.js`; drei abgeschlossene Schichten am Ende von `styles.css` („Belegter Stand“, „Kopfleiste Handy“, „Kopfleiste verstecken“).

## Änderungen an `client.js` — nur Darstellung und Bedienung (Stand 17.12.2026)

Vorgabe des Betreibers: `client.js` wird ausschließlich für Darstellung und Bedienung geändert. Datenabrufe, Aktualisierungslogik, Mandantentrennung und fachliche Verarbeitung bleiben unverändert. Im Diff kommen keine Netzwerkaufrufe, Timer, Mandanten- oder Speicherzugriffe vor (geprüft per Suche im Diff: 0 Treffer für `fetch`, `apiFetch`, `assertTenant`, `user_id`, `setInterval`, `setTimeout`). Es ändern sich nur Funktionen, die HTML erzeugen, und die Scroll-Bedienung.

| Funktion | Art | Änderung |
| --- | --- | --- |
| `uiKurzAnWortgrenze` (neu) | Darstellung | Kürzt Anzeigetext an einer Wortgrenze mit „…“; Daten bleiben unverändert, der volle Text steht im Tooltip oder unter „Details“ |
| `render` (Scroll-Handler) | Bedienung | Kopfleiste auf dem Handy beim Runterscrollen ausblenden, beim Hochscrollen einblenden (Klasse `ui-topbar-hidden`); keine Datenwirkung |
| `renderHstandHeader` | Darstellung | Technische Zeitangaben („nicht belegt“) und Quellenhinweis unter „Details“; sichtbar nur belegte Zeiten |
| `renderHstandStateCard` | Darstellung | Leerzustand: ein Satz, bisheriger Wortlaut vollständig unter „Details“ |
| `renderHstandStandKarten` | Darstellung | Quelle und Tag in einer Zeile, Titel gekürzt (voller Titel erhalten), optional „Das heißt für Sie“-Satz aus vorhandenen Feldern |
| `renderHelmutStandView`, `renderBriefingLageHinweis` | Darstellung | Briefing als Liste 01–03; Hinweis zur Lage als Link „Alle N Vorgänge in der Lage“ |
| `briefingFolgeKandidaten` (neu) | Anzeigeauswahl | Wählt aus den **bereits geladenen** `briefing.items` die Zeilen 02 und 03 (nur bewertete, belegte Vorgänge, nach vorhandenem Score sortiert, ohne Dopplung). Kein Score-, Bewertungs- oder Datenabruf-Code geändert. Wer das für fachlich hält, kann die Funktion entfernen; dann bleibt es bei Zeile 01 |
| `renderLageViewInhalt` | Darstellung | Eine Überschrift, Mandatsbezug-Hinweis unter „Details“, Kategorie „Originalquelle“ und titelgleiche Zusammenfassung nicht mehr angezeigt, Titel gekürzt (Tooltip) |
| `renderUiPageHeader` | Darstellung | neuer optionaler Parameter `ohneMandat`: Radar auf dem Handy lässt die Mandat-Zeile weg |
| `renderRadarHeader`, `renderRadarInner` | Darstellung | Handy: Stand-Zeile, Rest unter „Details“; Zusammenfassung oben statt zugeklappt unten. Eine Lesestörung bleibt sichtbar |
| `renderOfficeTopicEvidence`, `renderOfficeDraftCard` | Darstellung | Handy: Quelle zuerst, Begründung und Quellenhinweis unter „Warum dieses Thema“; „Format wählen“ als Knopf (`data-office-open-action`) |
| Ereignisbindung `data-office-open-action` (neu) | Bedienung | Der Knopf löst den bestehenden Klick-Handler des Titels aus (`querySelector("[data-office-open]").click()`); keine neue Datenwirkung |
| `radarTitelAnzeige`, `radarKarteMitBeleg` (neu) | Darstellung | Handy: ein Einklapper je Karte mit Quellenhinweis, Beratungsstand und Beleg; Titel gekürzt, voller Titel darin. Desktop unverändert |
| `renderRadarMentionCard`, `renderRadarEnvRow`, `renderRadarDynamicCard`, `renderRadarArticleRow` | Darstellung | nutzen die neuen Hilfsfunktionen |

Tests: `scripts/helmut-tab-ui-test.js` (Briefing, 10 Zeilen) und `scripts/browser-smoke-test.js` (Radar, 2 Stellen) wurden mit ausdrücklicher Freigabe an die neue Darstellung angepasst. Der Browser-Test läuft nur in der CI und ist lokal nicht geprüft.

## Hinweis zu den Bildern

Die Bilder sind kleine JPEGs (450 px breit). Das CI-Skript `scripts/w15-github/synthetic_resource_diagnostic.py` (Schritt „Mock100 native Anschlussprobe“) lehnt Repo-Stände über 128 MiB ab (`MAX_SOURCE_BYTES`). `main` lag am 17.12.2026 bei 124,9 MiB; größere Belegbilder hätten diesen Schritt rot gemacht.
