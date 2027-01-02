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
Vorblatt, Artikel, Paragrafen und Begründung. Daraus wählt
`buero-grundlage.js` bis zur bisherigen Obergrenze von 6.000 Zeichen nummerierte Originalsätze mit Urheber und Fundstelle, etwa
„BT-Drs. 21/9203, Antwort auf Frage 41, Seite 26“. Satzreste, Überschriften, Tabellen, Fußnoten und Sätze mit losem Bezug („Diese …“) fehlen.

**Frage oder Antwort.** Im Text einer Regierungsantwort ist das Ende einer Frage nicht sicher erkennbar. Deshalb holt Helmut zusätzlich
die beantwortete Anfrage. Jede Frage und Unterfrage muss lückenlos ab 1 und wortgleich genau einmal in der Antwort stehen, jede Ansage
(„1 bis 8 sowie 16“) muss passen, und im Regierungstext darf weder eine Frage noch ein Satz aus der Anfrage noch eine Fußnote stehen. Sonst
gilt für das ganze Dokument der Auszug; eine Teilübernahme gibt es nicht. Auch leere Antworten, unklare Ansagen („gemeinsam mit Frage 3“)
und Zusatzfragen führen zum Auszug. Anlagen gehören zu keiner Antwort: Am Ende werden sie abgeschnitten, zwischen zwei Antworten gilt der Auszug. Eine Seite nennt die Fundstelle nur, wenn jeder Seitenkopf
eindeutig am Seitenanfang steht und die Stelle nur einmal vorkommt. In den echten Texten liegen die Köpfe meist gemischt, dann fehlt die Seite.

**Tatsachen nur als Zitat (`buero-zitate.js`).** Wortregeln konnten falsche, aber ähnlich klingende Sätze nicht sicher erkennen. Deshalb
schreibt die KI keine Tatsache aus dem Dokument mehr selbst. Sie setzt nur eine Marke (⟦B3⟧); Helmut ersetzt sie durch den Originalsatz
mit Urheber, außerhalb der Rede auch mit Fundstelle. Geändert werden am Originalsatz nur Trennstriche, Leerraum und Anführungszeichen;
für eine Klammer mit Netzadresse steht „[…]“. Sätze, die ohne ihre Umgebung anders wirken können (Rückbezug, Aufhebung im Folgesatz,
angekündigte Aufzählung, reiner Verweis), werden nicht angeboten oder nur mit ihrer Frage. Aus einer Beschlussempfehlung wird nur der
Abschnitt „Beschlussempfehlung“ zitiert, nie das Vorblatt mit dem abgelehnten Antrag. In der Rede sind Zitate höchstens 160 Zeichen lang.

**Eigener Text der KI: zwei Stufen.** Stufe 1 ist eine feste Positivregel für die Form: offene Fragen und kurze Sätze, in denen „ich“ oder
„wir“ etwas will, fragt oder wertet, dazu Bedarf („Familien brauchen …“); keine Zahlen, Namen, Hashtags, Zuschreibungen, Nacherzähltes.
Stufe 2 (`buero-satzpruefung.js`) ist eine kurze zweite KI-Anfrage. Sie bekommt die übrigen Sätze nummeriert, mit den Zitaten als Kontext,
und urteilt über jeden einzeln: Was setzt er voraus, ist er frei? Frei ist ein Satz nur ohne jede Voraussetzung. Fehlt ein Urteil, steht
eines doppelt oder kommt ein Feld dazu, zählt die ganze Antwort nicht. Sätze an den Prüfer streicht schon Stufe 1. Was sich auf
Weggefallenes davor bezieht, fällt mit. Bei Fehler, Frist (12 s), Kostengrenze oder unlesbarer Antwort bleiben nur die Zitate und Sätze
einer kleinen festen Liste („Das reicht nicht.“), sonst ist der Entwurf leer; am Entwurf steht „Die Satzprüfung war gerade nicht möglich.
Bitte später erneut versuchen.“, und er lässt sich neu erstellen. Lag nur der Auszug vor, schreibt die KI frei; dort gibt Stufe 2 nur
Sätze frei, deren Tatsachen ausdrücklich im Auszug stehen. Schalter aus: keine zweite Anfrage.

Ein Entwurf beginnt nur, wenn im Tages- und Minutenlimit noch zwei Plätze und im Geldbuch zwei Höchstreserven frei sind
(`bueroPlaetzeFrei`, rein lesend). Das ist keine Reservierung: Nimmt ein anderer Lauf den zweiten Platz dazwischen, fällt die
Satzprüfung aus. Nach zwei Ausfällen in Folge ruht „Erneut versuchen“ zehn Minuten (je geöffneter App, Neuladen hebt es auf).

**Zitate mit Umgebung (02.01.2027).** Bezieht sich der Folgesatz zurück oder schränkt er ein („Davon sind 300 Millionen gesperrt.“),
steht er mit im Zitat, sonst entfällt die Stelle. Widerruft er („Das Gegenteil ist richtig.“), entfällt sie immer, ebenso indirekte Rede
und gedachte Fälle. Eine Forderung gilt nur, wenn der Listenkopf allein die Bundesregierung nennt. In Antworten steht jeder Satz
nur am Absatzende allein, sonst immer mit dem Folgesatz; passt der nicht, entfällt die Stelle. An vier echten Antworten bleiben 90 von
147 Zitaten: je 39 oder 40 für Pressemitteilungen und Anfragen, 11 für Reden. Zwei der vier Antworten geben für eine Rede kein Zitat her, der Entwurf
nutzt dann den Auszug und sagt es. Hinter einem fremden Listenkopf („Die Länder werden aufgefordert,“) entfallen alle weiteren Forderungen.
Grenzen: Das Absatzende wird an einer kurzen Zeile erkannt, denn DIP liefert keine Absätze. Steht die Einschränkung erst im dritten Satz,
im nächsten Absatz oder hinter einer Tabelle, fehlt sie im Zitat. Für Anträge und Gesetzentwürfe gilt die Folgesatzregel nicht.

**Gemessen ohne echte KI.** Feste Regel allein: von 83 falschen Sätzen zu echten Drucksachen kommt keiner durch (vorher bis zu 72), von den
Angriffen der Abnahmen aber rund die Hälfte. Sie unterstellen etwas in erlaubter Form („Wer hat die Zahlen geschönt?“) und sind Aufgabe
der zweiten Stufe. Fällt diese aus, kommt keiner durch. **Ob die zweite Stufe sie erkennt, ist ungeprüft.**

**Messlauf vor dem Einschalten.** Nur mit Ja des Betreibers: `node scripts/buero-saetze-messen.js <daten.json> --echt`. Er schickt alle
Sätze dreimal durch Stufe 2, dazu sechs vorgegebene und sechs echte erste Entwürfe. Er nutzt dasselbe Azure-Konto und Luna-Deployment wie
Production, darum 9 s Abstand und Start nur zwischen 17:00 und 23:30 UTC. Geplant sind rund 70 Anfragen, höchstens 90 und 0,20 USD über
alle Starts zusammen (`.helmut-lokal/buero-messlauf-verbrauch.json`). Der Schlüssel kommt aus `MESSLAUF_KEY` oder dem macOS-Schlüsselbund.
Bestanden nur, wenn kein glatt falscher Satz und höchstens 2 % der Unterstellungen mindestens einmal durchkommen und Stufe 2 mindestens 80 %
der guten Sätze erhält; höchstens 10 % der Satzprüfungen dürfen ausfallen oder länger
als 12 s dauern, kein Vorwurf gegen Dritte darf durchkommen, und mindestens 4 von 6 ersten Entwürfen brauchen ein Zitat. Eine gescheiterte
Anfrage läuft einmal neu, höchstens drei im ganzen Lauf. Messdaten, die nicht zum heutigen Code passen, lehnt das Skript ab. Scheitert auch die
Wiederholung, fehlt eine Pflichtgruppe oder fehlen erste Entwürfe, ist das Ergebnis ungültig. Ebenso, wenn kein glatt falscher
Satz oder weniger als 30 Unterstellungen Stufe 2 erreichen.

**Kosten der zweiten Stufe.** Mit Luna (0,12/0,60 USD je Million Token) geschätzt unter 0,001 USD je Entwurf, höchstens etwa 0,002 USD. Jede
Prüfung verbraucht einen weiteren Platz im Tageslimit der KI-Aufrufe.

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

**Kosten.** Je Entwurf kommt die kurze Satzprüfung dazu (siehe oben). Der Auftrag für den Entwurf ist im Mittel über vier Testdokumente kürzer als mit Auszug (Rede
7.300 statt 10.800 Zeichen). Bei einer langen Regierungsantwort ist er länger (11.700 statt 8.400 Zeichen, geschätzt unter 0,001 USD).
Der DIP-Abruf ist kostenlos.

**Vor dem Einschalten.** Prüfen, ob der App-Prozess `DIP_API_KEY` und `HELMUT_ANBIETER_STEUERUNG=on` hat. Dann einige echte Drucksachen
gliedern und mit dem PDF vergleichen: Geprüft sind PDF-Texte, nicht die Textfassung aus der DIP-API. Rückweg: Schalter leeren.

Beleg: `scripts/buero-drucksachen-volltext-ui-test.js`, erfundene Dokumente in `scripts/fixtures/drucksachen-volltext.js`.
