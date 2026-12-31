# Quellenrechte, Stand 31.12.2026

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
- **Offen:** Zustimmung für Meldungen und Texte von bundestag.de; Bedingungen der offenen Daten des Landtags Brandenburg
  (Seite am 30.12. nicht erreichbar); Rechtsprüfung zur Anzeige fremder Überschriften.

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
Keine andere Stelle im Programm ruft Text von diesen Seiten ab.

- **EU-Kommission, Vertretung in Deutschland (`frei`):** Der [Rechtliche Hinweis](https://commission.europa.eu/legal-notice_en)
  stellt Inhalte der EU unter CC BY 4.0, soweit nicht anders angegeben: „reuse is allowed, provided appropriate credit is given and
  changes are indicated“. Bilder und Inhalte Dritter sind ausgenommen. Frei sind nur der
  [Feed](https://germany.representation.ec.europa.eu/node/2/rss_de) und die Pressemitteilungen darin. Der übrige Host ist gesperrt,
  vorher galt dort die allgemeine Regel für `ec.europa.eu`. Die Regeln anderer EU-Adressen sind unverändert.
- **Bundesgesetzblatt Teil I (`titel`):** Die [Seite zum Webservice](https://www.recht.bund.de/de/service/webservice/webservice_node.html)
  erlaubt den Abruf durch Programme („Ein automatisierter Abruf der Daten“) und empfiehlt die Feeds, nennt aber kein Textrecht. Die Nutzungshinweise liegen in einem Bereich,
  den `robots.txt` sperrt, und wurden nicht gelesen. Übernommen werden Titel, Fundstelle, Datum, Ressort, Sachgebiet und Link aus dem
  [Feed](https://www.recht.bund.de/rss/feeds/rss_bgbl-1.xml). Einzelseiten und PDF ruft das Programm nie ab. `robots.txt` verlangt 30
  Sekunden Abstand; geplant ist ein Abruf am Tag.
- **Bundesgesetzblatt, Menge:** Der Feed nennt 500 Einträge bis zurück zum 19.12.2025. Je Lauf kommen nur Einträge der letzten sieben Tage,
  höchstens 20. Der stärkste Tag im Feed hatte 17. Sechs von 500 Titeln waren länger als 300 Zeichen; solche Titel werden sichtbar gekürzt.
- **Amt für Statistik Berlin-Brandenburg (`frei`):** Das [Impressum](https://www.statistik-berlin-brandenburg.de/impressum/) sagt:
  „Sofern nicht anders angegeben, stehen die Inhalte dieser Seite unter der Creative Commons“ Namensnennung 3.0 Deutschland. Inhalte mit
  eigenem Vermerk, fremde Bilder und Grafiken sind ausgenommen. `robots.txt` sperrt nur `/scrivito/`. Frei sind nur die
  [Presseseite](https://www.statistik-berlin-brandenburg.de/presse/) und einzelne Pressemitteilungen. Berichte, Datenbanken und Downloads
  bleiben gesperrt. Ein Feed wurde nicht gefunden. Die Presseseite nennt Datum, Art und Überschrift der sechs neuesten Einträge;
  die Sitemap wurde nicht abgerufen.
- **Zuordnung der Statistik:** Der Weg hängt nur an `regional-berlin` und `regional-brandenburg`. Abgerufen wird er, wenn eines dieser Pakete
  aktiv ist und ein passendes Mandat besteht. Danach liegt die Meldung wie jede andere im gemeinsamen Bestand. Ein Mandat aus einem anderen
  Land kann sie über ein gemeinsames Fachthema sehen; diesen Teil der Auswahl ändert der Stand nicht.
- **Einschalten, nur mit Freigabe:** Erst den Programmstand ausrollen und die Sperre `20261230210000` anwenden, dann
  `20261231200000_amtliche_quellen.sql`. EU und Bundesgesetzblatt laufen danach über `bund-basis`. Die beiden Regionalpakete gab es am
  31.12.2026 in Production nicht (nur gelesen). Sie anzulegen und einzuschalten ist eine eigene Entscheidung. Danach dasselbe SQL noch einmal
  ausführen, es ergänzt dann nur die Zuordnung.
