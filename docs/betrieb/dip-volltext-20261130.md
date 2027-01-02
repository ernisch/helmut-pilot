# DIP-Volltext und Quellen-Textmatrix (30.11.2026)

Belegter Befund, umgesetzter Code und die naechsten Schritte. Alles rein lesend
gemessen bzw. lokal geprueft; keine Production-Aenderung ausser dem Code selbst.

## 1. Befund: wo der Text verloren geht

Fertiges Briefing `bf-pilotmandat-mandatsbriefing-2026-11-30`, 57 Karten:

| Kriterium | Karten | Anteil |
|---|---|---|
| mindestens eine Quelle mit echtem Text | 12 | 21 % |
| Text als Hauptquelle | 9 | 16 % |
| nur Titel | 45 | 79 % |

Text zaehlt nur, wenn der Quellenauszug mindestens 40 Zeichen laenger ist als der
Titel. Groesste einzelne Luecke: **DIP-Drucksachen** (7 Karten, 0 Text). Danach
Verlage (WELT, Spiegel, SZ, FAZ, Zeit, n-tv, T-Online: ~21 Karten, rechtlich kein
Volltext) und Google-News-Spiegel amtlicher Stellen (DGB, IG Metall, Landtage).

7-Tage-Messung Rohbestand: 3.187 neue Dokumente, 238 mit mehr als 120 Zeichen
Text (7,5 %).

## 2. Was jetzt gebaut ist: DIP-Volltext

DIP liefert ueber die API nur Titel und Metadaten. Der Text steht im amtlichen PDF
(`fundstelle.pdf_url`, Host `dserver.bundestag.de`). Fuer 365 von 365 gespeicherten
DIP-Dokumenten liegt dieser Link bereits vor.

Neu: `lib/helmut/dip-volltext.js`

* holt genau dieses PDF ueber den bestehenden gehaerteten Quellenweg
  (`crawler.fetchUrl`, Hostbindung `dserver.bundestag.de`, `binary`, Byte-Limit),
* liest es mit dem vorhandenen, gehaerteten PDF-Leser
  (`lib/helmut/quellen-bundestag-termine-pdf.js`),
* speichert **nur einen Auszug** (max. 3.000 Zeichen, ganze Saetze) im Feld
  `summary`; die amtlichen Angaben (Urheber/Ressort) bleiben davor erhalten,
* ist **fail-open**: jeder Fehler laesst das Dokument unveraendert beim Titel.

Recht: amtliche Werke sind nach § 5 Abs. 1 UrhG gemeinfrei. Es wird nichts
umgedeutet; der Auszug stammt aus der amtlichen Originalfassung.

Grenzen (bewusst eng, alles im Code):

| Grenze | Wert |
|---|---|
| erlaubte URL | `https://dserver.bundestag.de/btd/...pdf`, kein Redirect |
| Dateigroesse | 40 MB (enge Ausnahme, siehe 3a) |
| gelesene Seiten | 20 |
| Rohtext | 400.000 Zeichen |
| gespeicherter Auszug | 3.000 Zeichen |
| Dokumente je Auftrag | 12 |
| Gesamtzeit | 20 s |

Schalter: `HELMUT_DIP_VOLLTEXT`. Leer/ungesetzt = **an**. `off` = aus.
Dokumentiert in [.env.example](../../.env.example) und
[env-inventar.md](env-inventar.md).

## 3. Belege

Lokale Pruefung mit `scripts/dip-volltext-test.js` (7/7):

* nur amtliche Drucksachen-PDFs werden abgerufen (fremder Host, `http`, Query,
  anderer Pfad werden abgelehnt),
* echte PDF-Textextraktion an einer selbst erzeugten Text-PDF,
* Anreicherung erhaelt die amtlichen Angaben,
* Schalter `off` haelt den Weg geschlossen,
* fehlender Text, falscher Host und Fehlerstatus lassen das Dokument unveraendert,
* nicht gebundene Ziele werden gar nicht erst abgerufen,
* ein 12-MB-PDF wird angenommen, ein Antwortkoerper ueber der Grenze nicht.

## 3a. Nachmessung 01.12.2026 und Grenzkorrektur

Erster Produktionslauf nach dem Merge (01.12., 00:03 UTC, `hetzner-de`): 9 neue
DIP-Dokumente, **0 mit Text**. Ursache rein lesend belegt, nicht vermutet:

| Pruefung | Ergebnis |
|---|---|
| erlaubte URLs (`/btd/`) | 8 von 9 |
| davon HTTP 404 | 5 |
| davon HTTP 200, aber ueber 8 MB | 3 (11 / 16,5 / 33,7 MB) |
| Text in den grossen PDFs | ja: 34.001 und 83.013 Zeichen im ersten 20 Seiten |

Die 5 mal 404 sind Sache des Herausgebers (PDF am Pfad noch nicht
veroeffentlicht); daran aendert der Code nichts, es bleibt beim Titel. Die drei
grossen PDFs dagegen waren zulaessig, textreich und wurden nur an der alten
Groessengrenze verworfen. Deshalb:

* `dip-volltext`: Grenze 8 MB -> **40 MB**.
* `crawler`: **eng begrenzte** Ausnahme fuer genau diesen Weg. Sie gilt nur bei
  `amtsPdf: true`, gebundenem Host `dserver.bundestag.de`, `binary: true` und
  Pfad `/btd/`; sonst bleibt die allgemeine Grenze 10 MB unveraendert.

Belege: `scripts/dip-volltext-test.js` 7/7,
`scripts/crawler-amts-pdf-grenze-test.js` 7/7 (ohne Flag, anderer Pfad, fremder
Host, nicht-binaerer Abruf, fehlendes `maxBytes` und verletzte Hostbindung
bleiben gesperrt), Bereichsregression 224/224.

Echter Lauf gegen eine amtliche Drucksache (21/7376, 42 Seiten):

| Kennzahl | Wert |
|---|---|
| Antwort | HTTP 200, 1.054.612 Byte, `application/pdf` |
| gelesene Seiten | 12 |
| Rohtext | 28.343 Zeichen |
| Auszug | 1.078 Zeichen |

Fachregression `quellen` + `warteschlange-pipeline`: 259/260 gruen; der eine
Fehlschlag (`env-inventar-test`) war die fehlende Env-Dokumentation und ist
behoben (38/38).

## 4. Quellen-Textmatrix: die Quellenliste, einzeln gemessen

`scripts/quellen-text-matrix.js` prueft jeden Direktfeed des Katalogs auf echten
Text. Ergebnis vom 30.11.2026 (81 Feeds): **9 Volltext, 39 Teaser, 30 nur Titel,
3 Fehler.** Vollstaendige Tabelle:
[quellen-text-matrix-20261130.md](quellen-text-matrix-20261130.md).

Volltext (Median >= 800 Zeichen):

| Quelle | Betrieb | Median | Max |
|---|---|---|---|
| bw-landtag-509988 (Landtag BW, PM) | vorbereitet | 4.140 | 5.690 |
| fach-irights-rss | vorbereitet | 7.625 | 13.070 |
| fach-dji-rss | vorbereitet | 2.903 | 8.983 |
| partei-cdu-direkt-rss | vorbereitet | 3.587 | 5.006 |
| linksfraktion | aktiv | 1.563 | 2.185 |
| he-regierung-* (3 Feeds) | vorbereitet | ~1.160 | 1.230 |
| fach-swp-rss | vorbereitet | 909 | 4.938 |

Teaser (120-799 Zeichen), relevant fuer die Tiefe: alle 24 Bundestags-Ausschuesse
(Median 158-567, teils bis 9.939), `bmg-meldungen-rss` (691 Meldungen),
`bb-landtag-meldungen`, `ni-landtag-drucksachen`, `nw-landtag-parlament`,
`bmas`, `bundesregierung`, `bundestag`, `tagesschau-politik`.

Nur Titel: Berlin (Pressemitteilungen und Anfragen), Brandenburg (Presse,
Plenum, Ausschuesse), Baden-Wuerttemberg (Drucksachen/Plenarprotokolle),
Niedersachsen (Presse, Stenoberichte, Tagesordnungen), Schleswig-Holstein,
Bayern (Anfragen/Antraege/Gesetzentwuerfe).

Wichtig: `fach-irights-rss` liefert den laengsten Text (Median 7.625 Zeichen), ist laut
Katalog aber **CC BY 4.0 mit gebundener Namensnennung** und im Themenzuschnitt
Bildung/Netzpolitik schmal. Die Aktivierung ist laut `usagePolicy` noch offen; sie
ist hier nur als Messwert genannt, nicht als Empfehlung.

## 5. Was daraus folgt (offen, braucht Entscheidung)

1. **DIP-Volltext ist aktiv.** Der erste Lauf am 01.12. lieferte 0 Text: 5 URLs
   antworteten 404, 3 PDFs lagen ueber der alten 8-MB-Grenze. Die Grenze ist am
   01.12. eng begrenzt auf 40 MB angehoben; die Nachmessung ist der naechste
   DIP-Auftrag am 02.12. 00:00 UTC.
2. **Titel-Feeds mit Volltext** (BW-Landtag, Hessen, DJI, SWP, CDU) sind
   vorbereitet, aber inaktiv. Aktivierung ist eine Katalog-/Production-Aenderung
   und braucht ein GO.
3. **Berlin/Brandenburg** liefern im Feed keinen Text. Dort hilft nur der
   Artikelabruf; das ist eine eigene Aufgabe, kein Feed-Thema.
4. Verlage bleiben Radar (Titel), nicht Beleg.

## 6. Rueckweg

`HELMUT_DIP_VOLLTEXT=off` schaltet den neuen Weg vollstaendig ab. Es werden keine
neuen Tabellen, Secrets oder Ressourcen angelegt; gespeichert wird weiterhin nur
ein begrenzter Auszug in der bestehenden Spalte `summary`.

## 7. Ganze Drucksache für Büroentwürfe (02.01.2027)

Gebaut, Schalter `HELMUT_DRUCKSACHEN_VOLLTEXT` **aus**. Kein echter DIP-Abruf und kein echter Modellaufruf bisher.

**Was verloren ging.** `dip.js` holt den Text aus `/drucksache-text` vollständig, `dip-volltext.js` (`auszugAus`, `MAX_AUSZUG`)
behält davon die ersten 3.000 Zeichen. Dieser Auszug steht in `raw_documents.summary` und im Belegspeicher. Er geht in
das Verstehen und seit dem 02.01. über `buero-grundlage.js` in die Entwürfe. An ihm hängen Quellenstand, Belegschlüssel und
Verstehensauftrag. Deshalb bleibt er unverändert; der neue Weg steht daneben.

**Was jetzt geht.** Erst wenn jemand einen Entwurf zu einer Drucksache beauftragt, lädt `drucksache-volltext.js` genau dieses
Dokument. `drucksache-gliederung.js` trennt ohne KI Forderungen, Fragen, Antworten samt Unterfragen und gemeinsamen Antworten,
Vorblatt, Artikel, Paragrafen und Begründung. `buero-grundlage.js` wählt daraus passende Abschnitte bis zur bisherigen Obergrenze
von 6.000 Zeichen. Jeder trägt eine Fundstelle, etwa „BT-Drs. 21/9203, Antwort auf Frage 41, Seite 26“.

**Frage oder Antwort.** Im Text einer Regierungsantwort ist das Ende einer Frage nicht sicher erkennbar. Deshalb holt Helmut zusätzlich
die beantwortete Anfrage. Jede Frage und Unterfrage muss lückenlos ab 1 und wortgleich genau einmal in der Antwort stehen, jede Ansage
(„1 bis 8 sowie 16“) muss passen, und im Regierungstext darf weder eine Frage noch ein Satz aus der Anfrage noch eine Fußnote stehen. Sonst
gilt für das ganze Dokument der Auszug; eine Teilübernahme gibt es nicht. Auch leere Antworten, unklare Ansagen („gemeinsam mit Frage 3“)
und Zusatzfragen führen zum Auszug. Anlagen gehören zu keiner Antwort: Am Ende werden sie abgeschnitten, zwischen zwei Antworten gilt der Auszug. Eine Seite nennt die Fundstelle nur, wenn jeder Seitenkopf
eindeutig am Seitenanfang steht und die Stelle nur einmal vorkommt. In den echten Texten liegen die Köpfe meist gemischt, dann fehlt die Seite.

| Erfundenes Dokument | Zeichen | wichtige Angaben hinter Zeichen 3.000, gefunden bisher | jetzt (Rede) |
|---|---|---|---|
| Kurzer Antrag, 2 Seiten | 4.450 | 0 von 5 | 5 von 5 |
| Antwort, 39 Seiten, 60 Fragen | 110.866 | 0 von 5 | 4 von 5 |
| Gesetzentwurf, 6 Seiten | 14.738 | 0 von 5 | 5 von 5 |
| Kleine Anfrage, 2 Seiten | 3.407 | 0 von 2 | 2 von 2 |

**Prüfung.** Die Belegprüfung läuft gegen Auszug und alle gelieferten Abschnitte. Nennt der Entwurf eine Fundstelle, müssen Zahlen und
Daten des Satzes genau dort stehen. Seiten- und Fragennummern belegen keine Mengen. Schreibt ein Satz etwas der Bundesregierung oder den
Fragestellern zu, muss es in deren Text stehen. Kabinett, Ministerien, Ministerinnen und Kanzleramt zählen als Bundesregierung. Gibt die
Regierung nur die Fragesteller wieder, belegt dieser Satz keine eigene Angabe. Verneinungen dürfen sich nicht umkehren. Das ist eine Wortregel, keine Sinnprüfung.

**Nachweis an echten Texten (02.01.2027, lokal vorliegende PDF-Texte, kein Abruf).** 14 von 17 Dokumenten gegliedert, 3 Auszug (zwei Listen
Schriftlicher Fragen, eine Beschlussempfehlung). Bei vier Antworten stimmen alle 73 Zuordnungen mit dem von Hand gelesenen Text überein. Für
21/9778 fehlte die Anfrage 21/9358; sie wurde aus der Antwort nachgebildet, 16 der 73 Zuordnungen belegen deshalb nur die Trennung.

**Rechte.** [DIP-Nutzungsbedingungen](https://dip.bundestag.de/documents/nutzungsbedingungen_dip.pdf) vom 27.02.2023, gelesen am 02.01.2027,
Nr. 4 b: Daten aus der API dürfen „umfassend in jeglicher Form genutzt und weiterverarbeitet werden“. Bei Weitergabe sind Quelle und
Drucksachennummer zu nennen. Die Grenze von 3.000 Zeichen war eine eigene Entscheidung, keine Auflage.

**Grenzen.** 40 Abrufe je Tag für alle Mandate zusammen (vorhandene atomare Zählung); eine Antwort braucht zwei, es reicht also für 20
Antworten am Tag. 8 Sekunden für alles einschließlich Reservierung, 8 MB, 1,5 Millionen Zeichen.
Der Text bleibt höchstens 24 Stunden im Arbeitsspeicher, höchstens 12 Dokumente je Prozess
und rund 40 MB (gemessen 44 MB). Die Datenbank wächst nicht, eine Migration entfällt.
Bei Störung, fremdem, leerem, gescanntem, beschädigtem oder zu großem Dokument gilt der bisherige Auszug, und am Entwurf steht
„Grundlage war nur ein Auszug der Drucksache, nicht das ganze Dokument.“ Tabellen entfallen ganz, weil Zahlen ohne Spalte falsche
Belege wären; auch das steht am Entwurf. Nicht gegliedert werden Unterrichtungen, Berichte der Ausschüsse, Anlagen und Beschlussempfehlungen
zu mehreren Vorlagen. Reden und Bundesratsdrucksachen bleiben beim bisherigen Weg.

**Kosten.** Kein zusätzlicher Modellaufruf. Ein Entwurf mit vollen 6.000 Zeichen braucht geschätzt 5.000 bis 6.000 Eingabetoken statt
rund 3.000 ohne Absätze. Zum Buchungstarif (0,50 und 4,00 USD je Million) sind das unter 0,01 USD je Entwurf, davon höchstens 0,002 USD für die
zusätzlichen Abschnitte. Der DIP-Abruf ist kostenlos.

**Vor dem Einschalten.** Prüfen, ob der App-Prozess `DIP_API_KEY` und `HELMUT_ANBIETER_STEUERUNG=on` hat. Dann einige echte Drucksachen
gliedern und mit dem PDF vergleichen: Geprüft sind PDF-Texte, nicht die Textfassung aus der DIP-API. Rückweg: Schalter leeren.

Beleg: `scripts/buero-drucksachen-volltext-ui-test.js`, erfundene Dokumente in `scripts/fixtures/drucksachen-volltext.js`.
