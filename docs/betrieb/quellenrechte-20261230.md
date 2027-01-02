# Quellenrechte, Stand 01.01.2027

Zentrale Entscheidung im Code: `lib/helmut/quellenrechte.js`. Abrufe und Weiterleitungen des Crawlers laufen durch
`pruefeAbruf`. Anbieter ohne Eintrag werden nicht abgerufen. Keine Rechtsberatung.

| Stufe | Bedeutung |
| --- | --- |
| `frei` | Text geschäftlich nutzbar, Quelle nennen |
| `titel` | nur Überschrift, Datum und Link. Kein Feedtext, kein Bild, kein Autor, kein Abruf der Artikelseite |
| `nein` | kein Abruf, bis eine Zustimmung oder ein Beleg vorliegt |

- **Katalog:** `sources.js` leitet die Pause aus der Rechteliste ab. Gesperrte Quellen bleiben sichtbar, werden nicht
  geplant und auch aus alten Aufträgen nicht abgerufen.
- **Plan:** Ein Datenbankweg ohne passende Rechte wird nicht eingeplant, auch wenn er dort noch aktiv ist. Er steht mit
  Grund im Plan und als `quellenrechte_gesperrt` in der Abdeckungsprüfung.
- **Datenbank:** Migration `20261230210000_quellenrechte_sperre.sql` lässt 14 geprüfte Wege aktiv, stellt die
  Personensuche auf GDELT um und pausiert alle übrigen. Sie bricht ab, wenn eine Personensuche nicht umgestellt werden
  kann. Vorwerte bleiben für den Rückweg `rollback_20261230210000_quellenrechte_sperre.sql` gespeichert. Anwendung nur mit
  Freigabe des Betreibers, **direkt nach dem Ausrollen des Codes** und vor der nächsten Tagesplanung.
- **Prüfung je Weg:** `scripts/quellenrechte-wege-test.js` führt jeden bleibenden Weg durch den echten Crawler bis zur
  Rechteschranke. Pausiert sind deshalb auch Landespressedienst Berlin, Landtagspresse Brandenburg und die
  BIBB-Einzelpublikation: Ihr Abruf liest Originalseiten, für die keine Textfreigabe belegt ist.
- **SQL-Prüfung:** `scripts/quellenrechte-sperre-datenbank-test.js` führt Migration, Abbruch und Rückweg im Pflichtcheck
  auf einer isolierten PostgreSQL aus. Auf dem Mac gibt es keine PostgreSQL, dort meldet der Test OFFEN.
- **GDELT:** Ausdrücklich gesperrte Anbieter erscheinen auch dort nicht. Nennung mit Link steht im Impressum der App.
- **DIP:** Quelle, Dokumentart und Nummer sowie der Hinweis auf die kostenfreien Originaldaten stehen am Beleg.
- **Neue Quelle:** erst Bedingungen im Original lesen, dann Eintrag mit Grund, dann Katalog.
- **Termine von bundestag.de:** Sitzungstermine und Tagesordnungspunkte sind seit dem 18.11.2026
  [belegt](bundestag-faktenbetrieb-20261118.md) und seit dem 31.12.2026 im Code wieder erlaubt. Die Freigabe hängt am Weg:
  Nur die fünf Quellen `bt-termine-*` dürfen ihre Einstiegsseite, ihre amtliche Liste und ihre PDF- oder ICS-Originale lesen.
  Gespeichert werden Tatsachen und Link, kein Text. Für jeden anderen Abruf bleiben dieselben Adressen `nein`.
  Migration `20261231160000_bundestag_termine_freigabe.sql` stellt die fünf Wege auf den Stand vor der Sperre zurück.
  Sie ist **nicht angewendet** (Stand 31.12.2026). Anwendung nur mit Freigabe des Betreibers und **nach dem Ausrollen des Codes**.
- **rbb24 gesperrt (31.12.2026):** Der Feed erlaubt nur nicht kommerzielle Angebote und verbietet das Archivieren. Der Hinweis
  stand schon in der [Berliner Prüfung](berlin-quellenpruefung-20261130.md) (Punkt 5). `rbb24.de` steht deshalb auf `nein`,
  `rbb-online.de` und `inforadio.de` ebenso, weil dort nichts belegt ist. Überschriften des rbb kommen damit auch nicht mehr
  über GDELT. Migration `20261231170000_rbb24_sperre.sql` pausiert `rp-rbb24-politik`. Sie ist seit dem 31.12.2026 mit
  Freigabe des Betreibers in Production angewendet und bleibt unverändert. Von den 14 Wegen der ersten Sperre bleiben 13. Anfrage an den rbb folgt.
- **Verweise auf gesperrte Anbieter:** Verlinkt ein freier Feed dorthin, bleibt wie bei `titel` nur die Überschrift.
  Beispiel: Ein Eintrag im Feed von iRights, der auf `spd.de` zeigt. Eigene Beiträge einer Quelle, DIP-Dokumente, Reden,
  IAB-Forum und öffentliche Aufträge trifft das nicht. In den 60 Tagen bis zum 31.12.2026 gab es in Production bei den
  aktiven Katalogwegen keinen solchen Fall.
- **IAB-Forum:** Migration `20261231150000_iab_forum_quelle.sql` erst nach der Sperre anwenden, sonst pausiert die Sperre den Weg.
  Der Rückweg löscht nur den Weg mit genau den Werten dieser Migration; der Status zählt nicht mit. Bei einem gleichnamigen Weg
  mit anderen Werten bricht er ab und ändert nichts.
- **DIW Wochenbericht:** Migration `20261231190000_diw_wochenbericht_quelle.sql` ebenfalls erst nach der Sperre anwenden. Sie ist
  wiederholbar und bricht ab, wenn unter derselben Kennung oder Domain schon etwas anderes steht. Der Rückweg löscht nur die eigenen
  Zeilen mit genau den eigenen Werten.
- **Offen:** Zustimmung für Meldungen und Texte von bundestag.de; Bedingungen der offenen Daten des Landtags Brandenburg
  (Seite am 30.12. nicht erreichbar).
- **Anzeige fremder Überschriften:** vom Betreiber am 01.01.2027 freigegeben. Gezeigt werden nur Überschrift, Medium, Datum und Link.

## Nachtrag 31.12.2026: freie Quellen, Originale gelesen am 31.12.2026

- **IAB-Forum (`iab-forum.de`, `frei`):** Das [Impressum](https://iab-forum.de/impressum/) nennt CC BY-SA 4.0. Die Seite
  [Nutzungsrechte](https://iab-forum.de/nutzungsrechte/) begrenzt das auf Beiträge, bei denen die Lizenz „jeweils
  vermerkt“ ist. Deshalb prüft `quellen-iab-forum.js` den Vermerk auf jeder Artikelseite. Mit Vermerk kommt ein Auszug bis
  1.200 Zeichen, sonst nur Überschrift, Datum und Link. Bilder, Tabellen und Kästen werden nie übernommen.
  `robots.txt` sperrt nur Verwaltung und Suche. Alle 9 Beiträge im Feed trugen den Vermerk.
- **Share-Alike:** Am Beleg stehen Autoren, Titel, Lizenz mit Link und der Satz, dass Zusammenfassungen von Helmut
  Bearbeitungen sind und ebenfalls unter CC BY-SA 4.0 stehen. Ob eine kurze eigene Aussage rechtlich schon eine Bearbeitung ist,
  ist nicht geprüft.
- **Absehbar:** Das IAB-Forum wird laut eigener Ankündigung im Februar 2027 durch das IAB-Magazin abgelöst. Dann ist
  die neue Adresse samt Lizenz neu zu prüfen.
- **IAB-Forum, robots.txt:** Am 31.12.2026 [gelesen](https://iab-forum.de/robots.txt). Gesperrt sind nur Verwaltung und Suche, einen
  Abrufabstand verlangt sie nicht. Feed und Beiträge sind erlaubt, am Abruf ändert sich nichts.
- **DIW Wochenbericht (`diw.de`, nur Feed und Wochenbericht `frei`, sonst `nein`):** Am 31.12.2026 je einmal gelesen:
  [robots.txt](https://www.diw.de/robots.txt), [Feed](https://www.diw.de/de/rss_publications.xml),
  [Bericht aus Heft 52/53](https://www.diw.de/de/diw_01.c.1029833.de/publikationen/wochenberichte/2026_52_1/keine_entspannung_am_wohnungsmarkt__mieten_steigen_weiter__wohnungspreise_auch_wieder.html)
  und [Kommentar aus Heft 51](https://www.diw.de/de/diw_01.c.1029273.de/publikationen/wochenberichte/2026_51_4/frankreichs_schulden__europas_problem__kommentar.html).
  Beide Seiten tragen den Vermerk „Die Publikation ist gemäß der Creative-Commons-Lizenz CC-BY-4.0 nachnutzbar“ mit Link zur Lizenz.
  `robots.txt` sperrt weder Feed noch Wochenbericht. Der Feed hatte 35 Einträge, davon 20 mit der Rubrik „DIW Wochenbericht“.
- **DIW, Abrufabstand:** Dieselbe `robots.txt` verlangt `Crawl-delay: 20` (erneut gelesen am 31.12.2026). Der Abstand steht als
  Eigenschaft des Hosts in `quellenrechte.js` und gilt vor jedem Abruf bei `diw.de`, ab dem Ende des vorigen und nie parallel. Je Lauf
  kommen der Feed und höchstens zwei neue Beiträge (gut 40 Sekunden). Gespeicherte Beiträge werden nicht neu abgerufen. Fehlen noch
  welche, wartet derselbe Quellenauftrag ohne Quittung auf den nächsten Lauf und merkt sich seinen Stand.
- **DIW, was gesperrt bleibt:** Pressemitteilungen, „DIW aktuell“, SOEP, Blogbeiträge, PDF-Dateien, Themenseiten und alles Übrige.
  Grundlage ist das [Impressum](https://www.diw.de/de/diw_01.c.623806.de/seiten/impressum.html), das eine Zustimmung verlangt
  (Rechercheergebnis vom 31.12.2026, beim Bau nicht erneut gelesen).
- **DIW, Prüfung je Beitrag:** `quellen-diw-wochenbericht.js` verlangt genau die eine Rubrik, das Adressmuster des Wochenberichts und den
  wörtlichen Vermerk mit Link am Ende der Beitragsseite. Nennt die Seite irgendwo eine andere Creative-Commons-Lizenz, zählt der Vermerk nicht.
  Ohne Vermerk wird der Beitrag **ausgelassen**, anders als beim IAB-Forum: Dann gilt das Impressum mit Zustimmungspflicht, also die
  Stufe `nein` und nicht `titel`. Ausgelassene Beiträge stehen mit Anzahl im Log. Wird kein einziger bestätigt, gilt der Abruf als Störung.
  Fehlt ein Beitrag der letzten drei Tage, gilt der Abruf als `teilweise` und erscheint in der Verwaltung als unvollständig (auch beim IAB-Forum).
- **DIW und IAB, andere Lesewege:** Findet eine Suche dieselbe Seite, bleibt es bei Überschrift und Link. Nur der eigene Quellenweg
  prüft den Vermerk und darf deshalb Text übernehmen. Die Nummer in der DIW-Adresse prüft die Rechteliste nicht; der Quellenweg
  verlangt, dass die Seite selbst genau diese Adresse nennt.
- **DIW, Umfang und Nennung:** die 10 neuesten Beiträge im Feed, Auszug bis 1.200 Zeichen aus der Zusammenfassung oder dem Anfang des
  Beitrags. Kästen, Abbildungen, Tabellen und hervorgehobene Zitate bleiben draußen. Am Beleg stehen Autorinnen und Autoren, Titel,
  Heft mit Seiten, DIW Berlin, Link, Lizenz mit Link und der Hinweis auf Kürzung und eigene Zusammenfassung.
- **DIW, Zuordnung:** Pakete Arbeit und Soziales, Familie, Wohnen, Finanzen, Wirtschaft. Alle fünf gibt es in Production (31.12.2026,
  nur lesend geprüft); drei davon sind dort erst vorbereitet. Abgerufen wird der Weg über die zwei aktiven.
- **Öffentliche Aufträge (`oeffentlichevergabe.de/api/notice-exports`, `frei`):** Die
  [Veröffentlichungsrichtlinie](https://oeffentlichevergabe.de/ui/de/publicationPolicy) stellt die Daten in „4. Lizenz“
  unter CC0. Eine `robots.txt` gibt es nicht (404). Abgerufen wird nur der Tagesexport der letzten drei Tage, freigegeben ist
  nur diese Adresse.
- **Keine Personen aus Bekanntmachungen:** Bieter, Gewinner, Beschreibungen und Kontakte liest
  `quellen-oeffentliche-auftraege.js` nicht aus. Übernommen werden Titel, Art, Auftraggeber, Ort und Datum. Titel mit Anrede,
  akademischem Grad, Mail oder Telefon fallen weg, ebenso Titel mit einem häufigen Vornamen direkt vor einem großgeschriebenen
  Wort („Umbau Praxis Max Mustermann“; feste Liste von rund 360 Vornamen). Nicht erkannt wird ein Nachname allein, ein
  seltener Vorname und ein kleingeschriebener Name. Das ist nicht sicher lösbar und bleibt ein Grund, die Quelle erst nach
  einer Entscheidung des Betreibers einzuschalten. In drei echten Tagesdateien fiel dadurch eine von 309 Bekanntmachungen weg.
- **Ort:** gezeigt werden nur die Postleitzahl (fünf Ziffern) und der Ortsname, wenn er genau ein amtlicher Name aus der
  Gemeindeliste ist. Jeder andere Text im Ortsfeld („c/o …“, „bei …“, Straße, Ortsteil) entfällt; ohne beides entfällt der Satz.
  In den drei Tagesdateien: 28 von 308 nur mit Postleitzahl, 2 ohne Ortsangabe.
- **Auftraggeber:** gezeigt nur, wenn (1) jedes Wort in einer festen Liste steht und (2) die Wörter in einer erlaubten
  Reihenfolge stehen. Feste Listen: Wortenden von Behörden („-amt“, „-verwaltung“), Rechtsformen, Abkürzungen öffentlicher
  Stellen („NRW“), amtliche Ortsnamen aus der Gemeindeliste, Sachgebiete („Statistik“, „Straßenwesen“), Bindewörter,
  Eigenschaftswörter („Deutsche“, „Berliner“) und wenige Namensgeber („Max-Planck“). Aus Endung oder Großbuchstaben wird
  nichts geschlossen. Die Reihenfolge steht als Tabelle `FOLGE` im Code: Ein Ort steht nur direkt hinter einer Organisation,
  „und“ verbindet nur Gleiches, Wörter wie „Kammer“, „Kreis“ oder „Stiftung“ zählen nur als Teil einer Wendung
  („Stadt Emden“, „des Bundes“). Hinter Trennzeichen, „c/o“, „i. A.“, „vertreten durch“ oder einem Amtstitel endet der
  Name. Amtliche Ortsnamen bleiben ganz („Frankfurt (Oder)“); andere Klammern und Schrägstriche machen ihn ungenannt.
  Probe mit 825 echten Auftraggebern (28. bis 30.12.2026): 479 gezeigt, 346 ungenannt, darunter Eigennamen ohne
  Behördenwort („Charité“) und Firmen mit eigener Abkürzung. Eigene Gegenprobe mit 161 Vornamen und 171 Nachnamen in 31
  Mustern (363.879 Fälle): 113 mit gezeigtem Namensteil, auf `main` vorher 62.225; mit Vor- und Nachname keiner. Die 113
  sind die bekannte Grenze: ein Nachname allein, ohne Vornamen und ohne Trennzeichen, der wie ein Ort oder eine
  Himmelsrichtung heißt, hinter einer Organisation („Bauamt Roth“, „Bauamt West“), der wie ein Land heißt, hinter einem
  Sachgebiet, oder der wie ein Sachgebiet heißt, nach „für“ („Amt für Bau“). Ebenso bleibt ein Name stehen, der mit einem
  Behördenwort zu einem Wort ohne Bindestrich verschmolzen ist („Mustermannwerke“).
- **Zuordnung zum Wahlkreis (`seeds/wahlkreis-orte.json`):**
  [Gemeindeliste und Wahlkreisgrenzen der Bundeswahlleiterin](https://www.bundeswahlleiterin.de/bundestagswahlen/2025/wahlkreiseinteilung/downloads.html)
  (Datenlizenz Deutschland Namensnennung 2.0, Vermerk steht am Beleg) und
  [Adressen Berlin](https://gdi.berlin.de/services/wfs/adressen_berlin) (Datenlizenz Deutschland Zero 2.0). Neu bauen mit
  `scripts/wahlkreis-orte-bauen.js`, nötig nach jeder neuen Wahlkreiseinteilung.
- **Größe der Tagesdatei (gemessen 31.12.2026, je Tag ein Abruf):** Mo 07.12. 0,07 MB, Di 08.12. 0,59 MB, Mi 09.12. 0,83 MB,
  Do 10.12. 0,75 MB, Fr 11.12. 0,74 MB, Di 22.12. 0,71 MB gepackt; der 22.12. war ausgepackt 2,7 MB groß. Die Grenze liegt bei
  5 MB gepackt und 60 MB ausgepackt, rund dem Sechsfachen des größten gemessenen Werktags. Eine größere Datei gilt als Störung.
- **Grenzen der Zuordnung:** 20 von 192 Berliner Postleitzahlen liegen auf einer Wahlkreisgrenze und bleiben offen. 17 weitere
  Großstädte mit mehreren Wahlkreisen sind nicht aufgeteilt. 34 der 299 Wahlkreise bestehen nur aus solchen Stadtteilen und
  bekommen keine Quelle. Maßgeblich ist der Ort, den die Vergabestelle einträgt, auch wenn dort nur ihr Büro liegt.

## Nachtrag 31.12.2026: drei amtliche Quellen, Originale gelesen am 31.12.2026

Code: `lib/helmut/quellen-amtlich.js`. Auszüge sind höchstens 1.200 Zeichen lang, ohne Bilder, Tabellen, Kästen und Kontakte.
Jede Seite muss ihren Rechtehinweis selbst tragen. Trägt sie einen abweichenden, bleiben Überschrift, Datum und Link. Fehlt er
ganz oder ist die Seite anders aufgebaut, steht das als Störung im Protokoll; betrifft es alle Seiten, scheitert der Lauf.
Fehlt so der Text einer Meldung der letzten drei Tage, gilt der Abruf als `teilweise`. Findet eine Suche eine dieser Seiten, bleibt es
bei Überschrift und Link: EU und Statistik tragen wie DIW und IAB das Merkmal `nurMitVermerk`, weil nur der eigene Weg den Hinweis prüft.

Abrufabstand laut `robots.txt`, alle drei am 31.12.2026 gelesen: [recht.bund.de](https://www.recht.bund.de/robots.txt) verlangt
`Crawl-delay: 30`. Das steht als Eigenschaft des Hosts in `quellenrechte.js` und gilt vor jedem Abruf dort, auch nach einem Fehlversuch.
[germany.representation.ec.europa.eu](https://germany.representation.ec.europa.eu/robots.txt) und
[statistik-berlin-brandenburg.de](https://www.statistik-berlin-brandenburg.de/robots.txt) nennen keinen Abstand und sperren die
genutzten Seiten nicht. Das Programm ruft dort trotzdem nur eine Seite nach der anderen ab.

- **EU-Kommission, Vertretung in Deutschland (`frei`):** Der [Rechtliche Hinweis](https://commission.europa.eu/legal-notice_en)
  stellt Inhalte der EU unter CC BY 4.0, soweit nicht anders angegeben: „reuse is allowed, provided appropriate credit is given and
  changes are indicated“. Am Auszug stehen „© Europäische Union“, Lizenz mit Link und der Hinweis auf Kürzung. Bilder und Inhalte Dritter sind ausgenommen. Frei sind nur der
  [Feed](https://germany.representation.ec.europa.eu/node/2/rss_de) und die Pressemitteilungen darin. Der übrige Host ist gesperrt,
  vorher galt dort die allgemeine Regel für `ec.europa.eu`. Die Regeln anderer EU-Adressen sind unverändert.
- **Bundesgesetzblatt Teil I (`titel`):** Die [Seite zum Webservice](https://www.recht.bund.de/de/service/webservice/webservice_node.html)
  erlaubt den Abruf durch Programme („Ein automatisierter Abruf der Daten“) und empfiehlt die Feeds, nennt aber kein Textrecht. Die Nutzungshinweise liegen in einem Bereich,
  den `robots.txt` sperrt, und wurden nicht gelesen. Übernommen werden Titel, Fundstelle, Datum, Ressort, Sachgebiet und Link aus dem
  [Feed](https://www.recht.bund.de/rss/feeds/rss_bgbl-1.xml). Einzelseiten und PDF ruft das Programm nie ab. Geplant ist ein
  Abruf am Tag.
- **Bundesgesetzblatt, bleibt aus:** Die geschäftliche Nutzung ist nicht ausdrücklich erlaubt. Die Migration legt den Weg deshalb als
  `paused` mit `activation_mode = 'manual'` an. Er wird nicht abgerufen und zählt nicht als Versorgung, auch wenn `bund-basis` aktiv ist.
  Einschalten ist eine eigene Entscheidung des Betreibers mit eigenem SQL, am besten nach einer schriftlichen Bestätigung.
- **Bundesgesetzblatt, Menge:** Der Feed nennt 500 Einträge bis zurück zum 19.12.2025. Je Lauf kommen nur Einträge der letzten sieben Tage,
  höchstens 20. Der stärkste Tag im Feed hatte 17. Sechs von 500 Titeln waren länger als 300 Zeichen; solche Titel werden sichtbar gekürzt.
- **Amt für Statistik Berlin-Brandenburg (`frei`):** Das [Impressum](https://www.statistik-berlin-brandenburg.de/impressum/) sagt:
  „Sofern nicht anders angegeben, stehen die Inhalte dieser Seite unter der Creative Commons“ Namensnennung 3.0 Deutschland. Inhalte mit
  eigenem Vermerk, fremde Bilder und Grafiken sind ausgenommen. `robots.txt` sperrt nur `/scrivito/`. Frei sind nur die
  [Presseseite](https://www.statistik-berlin-brandenburg.de/presse/) und einzelne Pressemitteilungen. Berichte, Datenbanken und Downloads
  bleiben gesperrt. Ein Feed wurde nicht gefunden. Die Presseseite nennt Datum, Art und Überschrift der sechs neuesten Einträge;
  die Sitemap wurde nicht abgerufen.
- **Artikelseiten nicht täglich neu laden (EU-Vertretung und Statistik, 01.01.2027):** Eine Meldung wird täglich gelesen, solange sie höchstens drei Tage alt ist,
  und noch einmal am siebten Tag. Dazwischen und danach gilt der gespeicherte Auszug mit seiner geprüften Herkunft. Ändern sich Überschrift oder
  Datum in der Liste, wird die Seite sofort neu geladen. Eine reine Textkorrektur nach dem siebten Tag fällt nicht mehr auf.
- **Zuordnung der Statistik:** Der Weg hängt nur an `regional-berlin` und `regional-brandenburg`. Abgerufen wird er, wenn eines dieser Pakete
  aktiv ist und ein passendes Mandat besteht. Danach liegt die Meldung wie jede andere im gemeinsamen Bestand. Ein Mandat aus einem anderen
  Land kann sie über ein gemeinsames Fachthema sehen; diesen Teil der Auswahl ändert der Stand nicht.
- **Einschalten, nur mit Freigabe:** Erst den Programmstand ausrollen und die Sperre `20261230210000` anwenden, dann
  `20261231200000_amtliche_quellen.sql`. Danach läuft die EU-Quelle über `bund-basis`, das Bundesgesetzblatt bleibt aus. Die beiden Regionalpakete gab es am
  31.12.2026 in Production nicht (nur gelesen). Sie anzulegen und einzuschalten ist eine eigene Entscheidung.
- **Regionalpakete (01.01.2027):** `20270101130000_regionalpakete_be_bb.sql` legt genau diese zwei Pakete aktiv an, nicht angewendet. Die Reihenfolge mit
  `20261231200000` ist egal, ein zweiter Lauf ist nicht nötig. Einziger verknüpfter Weg ist die Statistik. Das Amtsblatt der Stadt Brandenburg an der Havel
  bleibt außen vor, seine Rechte sind offen. Ein Paket bekommen nur Mandate mit gültigem Bezug zu Berlin oder Brandenburg, im Bundestag wie im Landtag.
  Neue Pflichtbereiche entstehen nicht. „Berichterstattung aus dem Wahlkreis“ oder „Regionale Berichterstattung“ steht dort schon heute offen und
  bleibt offen, weil Statistik keine Berichterstattung ersetzt (`quellen-regionalpakete-test.js`).

## Nachtrag 31.12.2026: Die Rechteliste gilt auch beim Anzeigen

Bis zum 31.12.2026 sperrte die Liste nur den Abruf. Vorher gespeicherte Zusammenfassungen aus gesperrten Quellen erschienen weiter.
Die Anzeigeregel steht an einer Stelle: `lib/helmut/quellenrechte-anzeige.js`.

- **Neue Ausgaben:** Der gemeinsame Eingang `publication-eligibility.js` lässt nur zeigbare Vorgänge durch. Davon leben Briefing, Lage, Radar,
  Bewertung, Entwürfe und der Morgenhinweis auf das Handy. Die Adressen kommen in derselben Abfrage mit. Fehlen sie, ist das ein Lesefehler.
- **Gespeicherte Ausgaben:** Das Paket von heute, der Vortag und der gespeicherte Nachweis werden beim Lesen bereinigt. Dafür gibt es eine Abfrage
  je Paket, nie je Vorgang. Sie läuft auch, wenn das Paket nur freie Adressen nennt: Der Text einer Karte kann trotzdem aus einer gesperrten Quelle
  stammen. Der gespeicherte Inhalt bleibt unverändert.
- **Schreibweise der Adresse:** Gespeichert ist auch eine Vergleichsadresse ohne „www.“ und ohne Schrägstrich am Ende. Beim Anzeigen gilt sie als dieselbe
  Seite. Die Muster für den Abruf bleiben eng.
- **Lizenz mit Vermerk** (IAB-Forum, DIW Wochenbericht, EU-Vertretung, Statistik Berlin-Brandenburg): Der Text erscheint nur, wenn der Beitrag über den eigenen
  Quellenweg kam. Dieser prüft den Vermerk. Kam derselbe Beitrag über einen anderen Weg, gilt er als Titelquelle.
- **Freie Daten mit Verweis auf eine andere Seite** (GovData-Pressemitteilungen, Vergabedaten, RKI-Einzeldokument, Bundesgesetzblatt): Es gilt das Recht der Daten,
  nur am eigenen Quellenweg und nur für dessen Originaladressen.
- **Gemischte Vorgänge:** Der Lektürebeleg nennt die Beiträge, aus denen der Text entstanden sein kann. Der Vorgang erscheint nur, wenn alle davon frei
  sind. Ohne gültigen Beleg zählt jeder verknüpfte Beitrag. Ungelesene gesperrte Beiträge entfallen als Quelle.
- **Titelquellen (`titel`):** Ein Vorgang, dessen Text aus ihnen stammt, erscheint nicht. Einzelne Radarmeldungen zeigen weiter Überschrift, Datum
  und Link ohne Text. Vorher erschien bei Altbestand auch der Text.
- **Bundestagstermine** über den Faktenweg `bt-termine-*` bleiben erlaubt. Seit dem 02.01.2027 kennt der Code denselben Weg für 20 weitere
  Ausschüsse ([Adressen](bundestag-faktenbetrieb-20261118.md)). Abgerufen wird er erst nach Migration `20270102210000`.
- **Kein Nachrücken:** Ausgeblendete Vorgänge ersetzt das Lesefenster nicht durch ältere. Bleibt nichts übrig, gilt der vorhandene Leerzustand.
- **Verwaltung:** Der Datenstand nennt drei Anzahlen: aus gesperrten Quellen, ohne Textfreigabe, mit unbelegter Textherkunft. Kunden sehen davon nichts.
- **Rückweg:** Die Änderung zurücknehmen. Es gibt keine Migration und keine Datenänderung. Erhält ein Herausgeber eine Freigabe in der Liste, erscheinen
  seine Vorgänge ohne weitere Änderung wieder.

## Nachtrag 01.01.2027: Pressemitteilungen der Bundesregierung, Originale gelesen am 01.01.2027

Code: `lib/helmut/quellen-bundesregierung-govdata.js`. In Production gibt es den Weg noch nicht. Die Migration
`20270101120000_bundesregierung_mitteilungen.sql` legt ihn an (angewendet am 01.01.2027 mit Ja des Betreibers).

- **Recht (`bundesregierung.de/service/opendata/`, `frei`):** Der
  [Datensatz auf GovData](https://www.govdata.de/ckan/api/3/action/package_show?id=bundesregierung--pressemitteilungen) steht unter der
  [Datenlizenz Deutschland, Namensnennung 2.0](https://www.govdata.de/dl-de/by-2-0), die Datei selbst ist als amtliches Werk markiert. Die Lizenz
  erlaubt geschäftliche Nutzung und Bearbeitung mit Quellenvermerk und Hinweis auf Änderungen. Am Beleg stehen Herausgeber, Original, Lizenz mit
  Adresse, Datensatz und der Hinweis auf Kürzung. `robots.txt` sperrt den Pfad nicht und nennt keinen Abstand.
- **Auszug:** höchstens 1.200 Zeichen bis zum letzten ganzen Satz, wie bei den anderen freien Quellen. Mit den früheren 240 Zeichen blieben 107 von
  640 Mitteilungen ohne Text, mit 1.200 sind es 3. Trägt ein Text einen eigenen Rechtevorbehalt, bleiben Überschrift, Datum und Link. In der
  gelesenen Datei kam das nicht vor.
- **Verhältnis zum RSS-Feed (`titel`):** Die Datei ergänzt ihn und ersetzt ihn nicht. Am 01.01.2027 um 13:23 UTC nannte der Feed 20 Artikel vom selben Tag, keiner
  davon stand in der Datei. Die Datei enthält nur Pressemitteilungen, der Feed auch Kabinettsthemen und Erklärseiten. Kommt dieselbe Adresse aus
  beiden, gilt die Textfassung. Es entsteht ein Auftrag mit Text und kein Eingangsfehler (`quellen-breg-text-nach-titel-test.js`).
  Ausnahme: Nennt der Feed später eine andere Überschrift, ist der Text der Datei überholt. Dann bleibt die neuere Überschrift stehen, bis die Datei nachzieht.
- **Korrekturen:** Ändert die Datei Text, Überschrift oder Datum einer Mitteilung, ersetzt die neue Fassung die gespeicherte. Auszug, Auswertung und
  Lizenzbeleg gehören damit immer zusammen.
- **Pflichtbereich „Mitteilungen der Bundesregierung“ (geändert am 01.01.2027 mit Abbau F):** Er besteht aus zwei Teilen und ist nur mit beiden
  gedeckt (`TEILE` in `morgen-abdeckung.js`). Die Datei trägt „Texte der Pressemitteilungen“, der RSS-Feed „übrige Meldungen, nur Überschriften“.
  Ein Abruf ohne neue Meldung zählt als bestätigt. Fällt ein Weg aus, ist er pausiert oder fehlt er im Plan, bleibt genau sein Teil als Lücke offen,
  und Health Watch warnt am Morgen. Ungelesene Überschriften allein halten nichts offen, denn Helmut darf diese Artikel nie lesen. Hängt ein Artikel
  der Datei, bleibt ihr Teil offen.
  **Grenze:** Kabinettsthemen und Erklärseiten stehen allein im RSS-Feed und bleiben ungelesene Überschriften. Die Verwaltung nennt das in der Liste
  „Nur Überschriften erlaubt“. Von den 45 neuesten Mitteilungen der Datei stammen viele vom Kulturstaatsminister oder betreffen Gespräche des Kanzlers.
- **Leere Datei:** Die Datei ist ein Archiv seit Mai 2025 und nie leer. Kommt sie ohne einen Eintrag (`<items></items>`), gilt der Abruf als gescheitert
  (`govdata-datei-leer`). Früher zählte er als ruhiger Tag.
- **Aktualität:** Die neueste Mitteilung war vom 28.12.2026. Ob die Datei nachhängt oder seitdem keine erschien, ist mit einem Abruf nicht zu unterscheiden.
  Pausen von mehr als vier Tagen gab es seit Mai 2025 neunzehnmal. Einen Zeitstempel für die Erstellung nennt die Datei nicht.
- **Menge:** je Abruf die 12 neuesten, im Mittel rund eine Mitteilung am Tag (640 seit dem 07.05.2025). Überschriften über 300 Zeichen fallen weg (3 von 640).
- **Reden (`reden-1584988.xml`), nicht aufgenommen:** Lizenz und amtliches Werk sind auf GovData genauso angegeben. Das Format ist anders: kein `pubDate`,
  dafür `start` und `ort`. Es bräuchte eigene Kennung, Datumsregel und Anzeige. Die neueste Rede war vom 14.12.2026 und damit älter als das
  14-Tage-Fenster. Das ist ein eigener Folgeschritt.
- **Einschalten, nur mit Freigabe:** erst den Programmstand ausrollen, die Sperre `20261230210000` muss vorher angewendet sein, dann die Migration.
  Der Rückweg löscht nur den Weg mit genau den eigenen Werten.

## Nachtrag 01.01.2027: Gespeicherte Textauszüge leeren, Werkzeug (noch nicht ausgeführt)

Datensparsamkeit: Was Abruf und Anzeige nicht mehr verwenden, soll auch nicht gespeichert bleiben. `scripts/textauszuege-leeren.js` leert Textauszüge
von Anbietern ohne dokumentierte Textfreigabe. Es entscheidet mit derselben Rechteliste wie Abruf und Anzeige und führt keine eigene Anbieterliste.

- **Was bleibt:** Zeile, Überschrift, Datum, Link, Quelle, Fundstellen, Verknüpfungen, Kennungen und Hashes. Ein Text bleibt, sobald die Adresse oder
  eine Fundstelle frei ist. Lizenzen mit Vermerk gelten auf ihrem eigenen Weg. Termine und Tagesordnungen sind Tatsachen und bleiben.
  Freie Daten bleiben auch dann, wenn der Eintrag auf eine andere Seite oder in anderer Schreibweise verweist (`freieDaten`: DIP, GovData,
  Abstimmungslisten, öffentliche Aufträge, PARDOK-Schnittstelle, die beiden Einzeldokumente von RKI und BIBB). Das gilt über die Quellenkennung, auch bei
  ausgeschalteten Quellen, aber nicht für den Artikeltext der verlinkten Seite. Aus dem Katalog entfernt wurde keine Quelle mit freien Daten.
  Beiträge in offenen Aufträgen und Beiträge ohne Adresse werden übersprungen und gezählt.
- **Sechs Bereiche, je ein eigener Lauf.** Reihenfolge: `vorgaenge` (zählt nur und braucht die Auszüge noch), dann `briefings`, `zwischenspeicher`,
  `fassungen`, `artikelkontext`, `dokumente`.
- **Beiträge und Kopien:** `dokumente` leert das Textfeld. `fassungen` und `artikelkontext` löschen Archivkopien und Artikeltexte derselben
  Beiträge als ganze Zeile, denn der Schlüssel einer Archivkopie ist der Hash ihres Inhalts. An einen Vorgang fest gebundene Kopien bleiben und werden gezählt: Sie belegen,
  welche Fassung der Vorgang gelesen hat. Die Datenbank verweigert ihr Löschen (Fremdschlüssel aus `helmut_ko_quellenfassungen`). Ohne die Bindung
  gilt das Quellenmanifest des Vorgangs als unvollständig, und seine Quellen sind nicht mehr lesbar.
- **`briefings`:** Tagespakete und Lagen samt Vorgängerkette, je Mandat mit `assertTenant` und `user_id`-Filter. Geleert wird nur der kopierte Auszug an der
  Quelle und die zitierte Belegstelle. Überschrift, Link, Helmuts eigene Texte und die Ausgabe bleiben. Prüfsummen werden neu gebildet, aber nur, wenn
  sie vorher gültig waren; die Morgenquittung bleibt über `pruefung.textauszuegeGeleert` an der ausgegebenen Fassung gebunden. Heute und die zwei Vortage,
  die die App noch zeigen kann, werden nie angefasst und als `nochAnzeigbar` gezählt; für sie nach drei Tagen erneut starten. Auf den Wortlaut gepinnte
  Ereignisprojektionen bleiben (`gebunden`). Ein `lage-teilstand` gilt ohnehin nur am selben Tag und ist nach dem Leeren nicht mehr prüfbar.
- **`zwischenspeicher`:** die jüngsten Einträge im gemeinsamen Hauptspeicher. Inhalt und Auszug werden zur Überschrift, wie beim heutigen Abruf. Ein einziger
  Schreibvorgang über das vorhandene Compare-and-Set. Hat ein Abruf inzwischen geschrieben, gewinnt dieser (Exit 4). Nicht während eines Quellenlaufs starten.
- **`vorgaenge`:** zählt Vorgänge, deren Text einen Auszug wörtlich enthält, und wie viele davon die Anzeige noch zeigt (`inAnzeige`). Leeren ist hier bewusst
  nicht gebaut: Ein Vorgang ohne Text gilt überall als unverstanden.
- **Probelauf ist der Standard:** `node scripts/textauszuege-leeren.js --bereich=dokumente`. Ausgabe nur Zahlen. Für `dokumente`, `fassungen` und
  `zwischenspeicher` zusätzlich `aufschluesselung`: Anzahl je Quellenkennung und Rechnername, höchstens 60 Zeilen, der Rest als Summe. Vor dem Schreiben durchsehen.
- **Schreiben nur mit Freigabe des Betreibers:** `HELMUT_TEXTAUSZUEGE_LEEREN=on node scripts/textauszuege-leeren.js --bereich=dokumente --schreiben --max=200`.
  Höchstens 1.000 je Lauf, in Blöcken von 25, bedingt auf den gelesenen Stand, mit Gegenprobe je Block. Exit 4 heißt: Grenze oder Konflikt, erneut starten.
  Die Bedingung umfasst alle gelesenen Felder samt Prüfsummen. Direkt vor jedem Block werden die Fundstellen noch einmal gelesen: Ist inzwischen ein freier Weg
  dazugekommen, bleibt der Text. Mit einer leeren, gekürzten oder unwirksamen Rechteliste beginnt kein Lauf (`textauszuege-rechteliste-unplausibel`).
- **Aufruf am Server** (Umgebung der App, dort noch nicht erprobt). Das Werkzeug kommt mit dem App-Release nach `/opt/helmut/app/scripts`; im
  Worker-Image liegt es nicht. Einmaliger Lauf als `deploy`, ohne neue dauerhafte Einheit. systemd liest die Umgebungsdatei, kein Schlüssel wird ausgegeben:

  ```
  sudo systemd-run --pipe --wait --collect -p User=deploy -p Group=deploy -p WorkingDirectory=/opt/helmut/app \
    -p EnvironmentFile=/etc/helmut/app.env -E HELMUT_RELEASE_WARTUNG=/var/lib/helmut-release -E HELMUT_SUPABASE_TIMEOUT_MS=20000 \
    /usr/bin/node scripts/textauszuege-leeren.js --bereich=briefings
  ```

  Für das Schreiben zusätzlich `-E HELMUT_TEXTAUSZUEGE_LEEREN=on` vor `/usr/bin/node` und am Ende `--schreiben --max=200`.
- **Kein Rückweg:** Geleerter Text ist bewusst nicht wiederherstellbar. Es entsteht keine Kopie. Datenbanksicherungen enthalten den alten Stand bis zu ihrem Ablauf.
- **Keine Folgearbeit:** Hashes und Kennungen hängen nicht am Textfeld. Es entsteht kein Auftrag und kein Modellaufruf; ein erneut gefundener Beitrag zählt
  wie ein Fund, der nur eine Überschrift hat. Geprüft auf PostgreSQL 17.6 mit PostgREST 12.2.3.
- **Gegenprobe lokal:** Ein Tagespaket mit Lage und Vorgängerkette wird vor und nach dem Leeren gleich ausgegeben, nur technische Hashes unterscheiden sich.
  Ein zweiter Lauf findet nichts. Prüfungen: `scripts/textauszuege-ausgaben-test.js`, `scripts/textauszuege-leeren-datenbank-test.js`.
- **Nicht enthalten:** kurze Zitate in internen Prüfbelegen (`briefing-aussagen`) und wörtliche Sätze in Kartentexten.
- **Neue Texte:** Der Abruf speichert ohne Freigabe schon nur die Überschrift. Eine Lücke ist geschlossen: Verlinkt ein freier Feed auf einen nicht gelisteten
  Anbieter oder auf eine Lizenz mit Vermerk, bleibt ebenfalls nur die Überschrift. Tagespakete und Lagen übernehmen Quellen seit dem 31.12.2026 nur nach der
  Rechteliste (`server.js`, `buildV3Briefing`; `lage.js`). Die interne Entwurfsgrundlage (`aussagenEingabe`) tat das noch nicht und folgt jetzt derselben Regel.
- **Presse-Überschriften:** Aus der GDELT-Suche bleiben höchstens 160 Zeichen, an der Wortgrenze mit „…“ gekürzt, beim Einlesen und bei der Anzeige
  älterer Einträge. Suchtreffer, Kennungen und gespeicherte Zeilen ändern sich nicht.
