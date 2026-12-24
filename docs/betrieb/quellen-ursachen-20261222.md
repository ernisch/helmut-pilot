# Quellenlücken: Ursachen statt Einzelfälle (22.12.2026)

Stand: 22.12.2026, abends. **Live** nach Freigabe des Betreibers. Wirkung bis 20:15 Uhr Berlin: 30 von 32 vorher blockierten Artikeln erledigt.

## Livegang

| Schritt | Beleg |
| --- | --- |
| Migration | 16:56 UTC, Datei `20261222170500`, in Production als Version `20261222165630` verbucht. Funktion `helmut_quellenfassung_dokument` enthält `stand_app` |
| Code | [#1815](https://github.com/ernisch/helmut-pilot/pull/1815) als `3e709c9f` gemergt, App-Release `bc53faae` enthält ihn |
| Hängende Aufträge vorher | 32, davon 12 DIP und 16 EU-Amtsblatt. Stand 20:15 Uhr Berlin: 30 erledigt (12 DIP, 15 EU-Amtsblatt, 2 Destatis, 1 RKI), 2 fehlgeschlagen |

Offen:

- Ein EU-Amtsblatt (Beschluss (EU) 2026/2645) hängt an dem seit 17.12. gesperrten Altvorgang `vg-europäischen-20261126-fdc228` (letzter Grund `validierung-fehlgeschlagen`) und wird mit `vorgang-gesperrt [validierung-fehlgeschlagen]` abgewiesen.
- Ein iRights-Artikel ("Leise rieseln die GEMA-Lizenzen") wurde mit `modellantwort-verworfen [schema-leer:warum_wichtig]` abgelehnt; der Vorgang `vg-lizenzen-20261221-160ba3` blieb unbekannt.
- Die 7 DIP-Vorgänge mit `artikelkontext-offen: befund-ohne-grund` (Sammelübersichten 407–412 zu Petitionen und "Zeit zu bleiben") warten weiter wie bisher. Die neue Themenregel dafür ist noch nicht live.

## Ursachen

1. **Prüfnummer doppelt berechnet.** App und Datenbank bildeten den Stand-Hash verschachtelter
   Herkunftsfelder in verschiedener Schlüsselreihenfolge. Seit #1782 (19.12.) prüft die Datenbank
   ihn beim Analysestart. Betroffen waren alle DIP-Vorgänge und das EU-Amtsblatt.
2. **Eine unbrauchbare KI-Antwort sperrte den Artikel dauerhaft.** In der Kopie vom 20.12. lagen
   289 so gesperrte Vorgänge.
3. **Ein gesperrter Artikel machte einen ganzen Pflichtbereich zur Lücke.**
4. **Hängende Analysen fielen erst nach 24 Stunden auf**, der Datenbankgrund fehlte im Auftrag.

## Änderung

| Bereich | Verhalten jetzt |
| --- | --- |
| Migration `20261222170500` | Datenbank akzeptiert zusätzlich die Reihenfolge der App. Volldigest, Kennung und alle alten Formen bleiben Pflicht |
| `understanding.js` | Genau ein zweiter Versuch bei belegt verworfener Antwort im Regelbetrieb. Unklarer Ausgang wird nie wiederholt |
| `quellen-versorgungsstand.js` | Einzeln gesperrte Artikel zählen als Artikellücke. Hängt etwas oder überwiegen Ausfälle, bleibt der Bereich offen. Nennt der Auftrag nur einen unklaren Ausgang, muss der Sperreintrag die verworfene Antwort belegen; sonst bleibt der Bereich offen. Gesamtzustand bleibt „offen“ |
| `radar-veroeffentlichungen.js` | Amtliche Bundestagsoriginale der eigenen Fachbereiche, deren Auswertung gescheitert ist, erscheinen mit Titel, Link und Hinweis |
| `betriebsmonitor.js` | Drei Analysen mit demselben Hindernis nach drei Stunden sind ein Befund |

## Prüfung mit echten Artikeln

Grundlage ist die SSD-Kopie vom 20.12., 53 echte Aufträge aus 21 Quellen. Die KI-Antworten sind
nachgestellt, es gab keinen bezahlten Aufruf und keinen Netzabruf.

| Lauf | Ergebnis |
| --- | --- |
| Alte Datenbankfassung | 20 abgewiesen, darunter 18 von 18 DIP-Vorgängen |
| Neue Datenbankfassung | 52 von 53 ausgewertet, 18 von 18 DIP. Einer wartet auf seinen Originalabruf |
| 34 unbrauchbare Antworten, eine Zeitüberschreitung | 16 Artikel durch den zweiten Versuch gerettet, 9 gesperrt, 1 unklar und nicht wiederholt |
| Folgetag derselben Aufträge | 0 weitere KI-Aufrufe |
| Früherkennung | Alte Fassung: nach 1 h still, nach 4 h Befund. Neue Fassung: kein Befund |
| Lückenregel, ein Mandat am 20.12. | 13 Bereichslücken vorher, 6 nachher, unverändert 17 Artikellücken |

Alle 25.426 Archivfassungen mit der neuen Funktion geprüft: 25.422 gültig. Die übrigen vier lehnt auch die App ab.

## Nachtrag 24.12.2026: Sammelvorgänge durch Amtsformeln

**Befund (Production, lesend):** Vom 20. bis 24.12. scheiterten 14 Artikel mit `vorgang-gesperrt` oder
`modellausgang-unbekannt`. Neun davon waren EU-Rechtsakte (7) und Antworten auf Kleine Anfragen (2), die an fremden,
gesperrten Vorgängen hingen. `vg-europäischen-20261126-fdc228` enthielt 58 Quellen mit 48 verschiedenen Rechtsakten
und war seit 17.12. gesperrt, `vg-drucksache-20261212-047c1e` sieben verschiedene Anfragen.

**Ursache:** „Europäischen Union“, „Drucksache“ und „PDF“ zählten als gemeinsamer Sachbeleg.

**Änderung:** Verschiedene CELEX-Nummern und Antworten auf verschiedene Anfragen sind ein amtlicher Widerspruch,
wie bisher schon Sitzungen und Statistikreihen (`amtlicheNummer` in `vorgang-identity.js`). Neue Artikel bekommen
einen eigenen Vorgang und je eine reguläre Auswertung im bestehenden Tagesbudget.

**Bleibt offen:** Bereits falsch zugeordnete Artikel behalten ihre Bindung und werden nicht nachgeholt. Nicht erklärt
sind die übrigen fünf Artikel. Zwei Vorgänge melden `breg-quellenfassung-original-nicht-bestaetigt` beim Speichern,
einer `betriebskosten-abschluss-unbestaetigt`. `quellenstand-nicht-bestaetigt` (zwei bis fünf je Tag) ist eine eigene Ursache.

## Nachtrag 24.12.2026 (2): übrige Artikelfehler

Belegt aus Production (lesend) und lokal nachgestellt: `scripts/artikelfehler-dreitage-test.js` spielt drei Tage mit
15 Fällen dieser Art (8 Abrufe je Tag, echte Speicherung und Auftragslogik, erfundene Texte). Stand `53b439a4`: 1 von 15 ohne Fehler, danach 15 von 15.

| Fehler | Ursache | Änderung |
|---|---|---|
| `quellenstand-nicht-bestaetigt` | Suchtreffer ohne Text nennen Verlag, Überschrift, Uhrzeit oder Anführungszeichen anders. | Gleiche Überschrift: gebunden an den gespeicherten Artikel. Andere Überschrift: eigener Auftrag, nie als gelesen gewertet (`textloserFund`). |
| Text nie gelesen (ohne Fehlermeldung) | Kam der Suchtreffer zuerst, blieb er maßgeblich, auch wenn das Original mit Text folgte. | Original mit Text ersetzt den Treffer ohne Text, beide bleiben im Archiv (`originalNachTextlosemFund`). |
| `breg-quellenfassung-original-nicht-bestaetigt` | Die Datenbankfunktion kennt nur einen Suchweg. | Durch die Ersetzung vor dem Speichern nicht mehr nötig. Keine Migration. |
| `modellausgang-unbekannt` | Feste 20 Sekunden für die KI-Antwort. Alle 15 Fälle seit November brachen genau dort ab, obwohl eine erlaubte Antwort (3000 Token) rund 31 Sekunden braucht. | Bis 35 Sekunden, wenn der Auftrag die Zeit hat. Reserven unverändert (`kiAntwortfristMs`). |
| `quellenkontext-hostwechsel` (BIBB) | Vergleich mit statt ohne `www.`. | Gleiche Regel wie der Abruf. |
| `themenpruefung-wartet-auf-text` | Petitionsübersichten warteten auf einen Text, den niemand abholte. | `originaltexte.nachlesen` holt ihn, Karten zuerst. |
| Alte Meldung am Folgetag wieder neu | Eine vollständige Informationsausgabe schloss das Tagesfenster nicht. | Aus [#1804](https://github.com/ernisch/helmut-pilot/pull/1804) übernommen. |

**Bleibt offen:** Vor der Korrektur gesperrte Vorgänge (4 Regierung, 11 Kosten) bleiben gesperrt; Entsperren wäre eine
Datenänderung und braucht die Freigabe des Betreibers. Artikel ohne Rechte des Herausgebers bleiben ungelesen.
Einzelne verworfene KI-Antworten (zwei in drei Tagen) sind gewollt: Die Prüfung lehnt Unbelegtes ab.

## Grenzen

- Ausfälle fremder Webseiten und die Antworten der echten KI auf neue Artikel sind lokal nicht belegbar.
- Medien, Wahlkreis Niedersachsen sowie Fachberichte Bildung und Gesundheit bleiben offen. Dort
  fehlen erlaubte Quellen.
- Der Befund wird erst mit [#1805](https://github.com/ernisch/helmut-pilot/pull/1805) zugestellt.
- Der zweite Versuch ist ein zweiter bezahlter Aufruf. Er läuft durch dieselbe Kostensperre und
  steht im Kostenbuch. `ki_aufrufe` am Sperreintrag zählt weiterhin nur 1.
- Scheitert nur die Aktualisierung eines schon ausgewerteten Vorgangs, erscheint das neue Original nicht im Radar.
- Wird ein gesperrter Artikel neu eingereiht, sinkt die Zahl der Artikellücken schon vor der Auswertung.
  Das Tagespaket kann dadurch einmal zusätzlich aktualisiert werden.
- Altbestand gesperrter Artikel wird nicht neu ausgewertet. Das wäre ein bezahlter Sonderlauf.

## Reihenfolge und Rückweg

1. Migration nach Freigabe anwenden. Sie ist mit dem alten Code verträglich.
2. Code über den regulären Hetzner-Release.
3. Danach lesend prüfen: keine neuen `ko-quellenfassung-standhash-abweichend`, DIP-Aufträge erledigt.

Rückweg: Revert des Codes, `rollback_20261222170500_ko_quellenfassung_eine_formel.sql`. Kein Datenumbau.
