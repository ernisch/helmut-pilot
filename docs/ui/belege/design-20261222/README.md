# Tagesausgabe: Briefing, Lage und Radar (Designvorschlag)

Stand: 22.12.2026. Status: **teilweise abgeschlossen**. Vom Betreiber abgenommen, mit [#1808](https://github.com/ernisch/helmut-pilot/pull/1808) als `8b73b935` gemergt
und seit 22.12.2026, 14:10 Uhr Berlin, live auf Hetzner (Release `595f7f81`, zusammen mit #1807). Offen: Sichtprüfung nach der Anmeldung.
Geändert sind nur `client.js` (Darstellung) und `styles.css` (eine neue Schicht am Dateiende).
Motor, Datenbank, Luna und Konfiguration sind unverändert. Sechzehn Testdateien erwarten die neuen Texte (siehe unten).

## Bilder
Die Bilder liegen nicht im Repository, weil dessen Gesamtgröße sonst die Grenze der CI (128 MiB) übersteigt. Sie sind im
Commit [76991d3117fcae0b661fe8cb4eda1319550fdd11](https://github.com/ernisch/helmut-pilot/tree/76991d3117fcae0b661fe8cb4eda1319550fdd11/docs/ui/belege/design-20261222) des Pull Requests einsehbar.

Links vorher (`main`, 80d34736), rechts nachher; Desktop 1440 px, Smartphone 390 px. **Alle Inhalte sind erfunden.**
- `briefing-…`: vollständig, vorläufig, leer, ruhiger Tag, vollständig hell
- `lage-…`: vollständig, leer, vollständig hell
- `lage-detail-…`: aufgeklappter Vorgang
- `buero-leer-smartphone`: Büro ohne Thema; `buero-themen-…`, `buero-auswahl-…`, `buero-entwurf-…`: Themenliste, Formatwahl, Entwurf
- `radar-…`: vollständig, leer

## Was sich ändert
- Briefing (nach Rückmeldung des Betreibers vom 22.12.2026 überarbeitet): eine Karte mit gleichwertigen Zeilen statt
  eines großen Aufmachers. Kurzfassung, Begründung und Quelle erscheinen erst nach dem Antippen; Kennzahlen,
  Kommunikation und Mandatsprofil liegen dort unter „Weitere Angaben“. Gleicher Aufbau auf Desktop und Smartphone.
- Lage und Radar, zweite Runde (Betreiberauftrag vom 22.12.2026): dieselbe Karte, Zeilen und Statuszeile wie im Briefing.
  Lage: volle Titel (erst ab 140 Zeichen gekürzt, voll im Detail), Mandatsbezug als einfacher Satz, Fachgebiet nur im
  Detail, „Details“ unter der Liste. „Aktuell“ steht nie über einer leeren, gestörten, Teil- oder Vortagslage.
  Lage-Detail (Rückmeldung vom 22.12.2026): Fakten, direkt darunter die Quelle, dann Bezug und KI-Einordnung. Genau ein
  Aufklapper „Weitere Angaben“ statt drei. Entfallen: „Politischer Vorgang“, der Status „Neu“ (Zeitpunkt nie belegt), der
  doppelte Quellentitel und ein Verlauf mit nur einem Eintrag. Gleiches gilt für das Blatt aus dem Briefing.
  Bei Bundestagsquellen steht nur „Beratungsstand … Spätere Änderungen sind nicht bestätigt.“ offen, die vollständigen
  DIP-Angaben liegen unter „Weitere Angaben“.
  Angleichung aller vier Seiten (22.12.2026): Lage nennt offen nur das Alter der neuesten Quelle, die Auswertungszeit steht
  unter „Details“. Radar: gleicher Hintergrund, „Neueste Quelle vom …“, „Hinweise“ statt „Signale“. Büro: keine Uhr im Kopf,
  keine Nullzählung, „Noch nicht aktuell“ als Text statt nur als Punkt.
  Büro mit Themen (22.12.2026): ganze Zeile statt großer Knöpfe, Begründung und Quelle direkt sichtbar, Entwurf als Karte
  mit KI-Hinweis und „Teilen“ bzw. „Text kopieren“ direkt darunter. Quellen- und Lizenzhinweise stehen in Formatwahl und
  Entwurf. Formatwahl heißt „Was möchten Sie erstellen?“, Fehlermeldungen in Alltagssprache mit gleicher Bedeutung.
  Geprüft mit erfundenen Themen in fünf Breiten, auch Fehler und Teilen-Ausfall; echte Themen lagen nicht vor.
  Orientierung (22.12.2026, ebenfalls vom Betreiber abgenommen): Die aktive Seite ist in der Navigation blau und
  hat ein gefülltes Zeichen. Verschwindet der Seitentitel beim Scrollen, nennt die Kopfleiste die Seite und bleibt am Handy
  stehen. Bild: `orientierung-smartphone.png`.
  Leere und gestörte Zustände (22.12.2026): auf allen vier Seiten dieselbe Karte, Schrift, Breite und derselbe Hintergrund.
  Lage und Radar nennen „Noch nicht erstellt“ bzw. „Stand nicht verfügbar“. Das Büro nennt eine Störung, statt nur leer zu
  wirken. Der Störungstext ist in Alltagssprache und sagt weiter, dass es kein ruhiger Tag ist.
  Radar: Antippen klappt den Hinweis auf („Warum Sie das sehen“, Quellenhinweis, Verweis auf die Lage, „Originalquelle
  öffnen“). Zeilen ohne weitere Angaben führen direkt zur Quelle (Zeichen ↗).
- Technische Angaben liegen in Aufklappern. Offen sichtbar bleiben „Vorläufiger Stand“, die Zahl der Bereiche ohne
  geprüften Stand, „Das ist keine Entwarnung.“, Störungen und im Radar ein
  kurzer Satz zum Quellenstand. Zuordnungsbeleg und Prüfzeitraum liegen im Radar jetzt auch am Desktop im Aufklapper.
- Briefing, zweite Runde (Betreiberauftrag „Alle umsetzen“ vom 22.12.2026): nur noch eine Statusanzeige (die obere
  bleibt bei Störungen), Alltagssprache („Bisher bekannt“, „Was noch fehlt“, „Warum das wichtig ist“, „Wenn Sie nichts
  tun“), volle Titel, ein KI-Satz, eine Zeitangabe. „Im Büro öffnen“ erscheint nur mit zugeordnetem Entwurf.
  Quellenstand, Einstufungen und der ausführliche KI-Hinweis stehen unter „Weitere Angaben“.
- Vorläufige Ausgabe: Karte zuerst, darunter der geprüfte Absatz als Anriss (drei Zeilen) mit „Weiterlesen“.
- Der Begründungssatz zu einem nicht aktuellen Briefing steht jetzt auch am Desktop unter „Was noch fehlt“ bzw. „Details“.

## Geprüft
- 6 Zustände, 3 Ansichten, 2 Gerätegrößen, dunkel und hell: keine Seitenfehler, kein seitliches Überlaufen.
  Zusätzlich Stichproben bei 320, 820, 1000 und 1130 px.
- Browserprüfung, Standardfall: 193 bestanden, 0 fehlgeschlagen (die früher hier genannte Zahl 220 war falsch). Vier weitere Fälle ebenfalls grün.
- Rot, aber auf unverändertem `main` ebenso: `--briefing-teilstand` und `--briefing-qualitaet` (je 2 Fehler, erwarten einen
  älteren Hinweissatz) sowie `--tagespaket-teilstand` (bricht vor dem Start der Oberfläche ab, prüft hier also nichts).
- Echte Datenbankkopie (Image schreibgeschützt geöffnet, Kundenausgabe vom 20.12.2026, nur Lesen): Briefing, Lage und
  Radar auf Desktop und Smartphone, dunkel und hell, auch aufgeklappt; ohne Seitenfehler und ohne Überlaufen. Es ist ein
  veralteter Stand ohne Tagesanlass. Die Aufnahmen enthalten echte Mandatsdaten und liegen bewusst nicht im Repository.
- Offline-Suiten: gegenüber `main` nichts neu rot.

- Echte Klicks auf jede Zeile in Lage und Radar bei 320, 390, 767, 800, 1000 und 1440 px: ohne Fehler.
- Angepasste Erwartungen: `matching-erklaerung-test`, `briefing-vollstaendigkeit-test`, `helmut-tab-ui-test`, `radar-ui-test`,
  `radar-ohne-doppelung-test`, `scoring-ui-test`, `lage-frische-live-flow-test`, `morgenincident-20261218-test`,
  `briefing-parlamentarischer-kontext-test`, `browser-smoke-test`, `ui-integration-contract-browser-cases`, `ui-preview-browser-check`,
  `ui-office-binding-browser-cases`. Quellenstand und Erstellzeit werden weiter getrennt geprüft.

## Livegang
- Ausgelieferte `client.js` und `styles.css` sind bytegleich mit Release `595f7f81`. `styles.css` entspricht dem Stand aus #1808;
  in `client.js` weicht nur die Begründungszeile zur unvollständigen Lage aus #1807 ab. Hetzner hat die Auslieferung bestätigt.
- Die Anmeldeseite lädt bei 390 und 1440 px ohne Fehler.

## Offen
- Briefing, Lage, Radar und Büro sind live nach der Anmeldung nicht gesichtet. Das native Teilen-Menü auf einem echten Handy
  und das Büro mit echten Themen sind ungeprüft.
- Die drei letztgenannten Dateien liefen weder lokal noch in der CI von #1808; sie brauchen einen isolierten Linux-Netzraum.
- Eine vollständige und eine leere echte Ausgabe liegen in der Kopie nicht aufbereitet vor; dafür gelten die Beispieldaten.
- Zwischen 768 und 920 px fehlt die Navigation; das ist auf `main` genauso und hier nicht geändert.
