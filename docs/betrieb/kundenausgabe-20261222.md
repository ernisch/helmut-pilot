# Leere Kundenausgabe vom 22.12.2026

Stand: 22.12.2026. Produktion nur lesend geprüft (`80d34736`), kein Modellaufruf, keine Datenänderung.

## Befund

Das Morgenpaket (07:10, letzte Fassung 07:20 Uhr) enthielt 62 Einträge, das Briefing war `empty`/`gap`, die Lage hatte
11 Vorgänge ohne Absätze. In allen acht Paketen vom 15. bis 22.12. war das Briefing `empty`/`gap`.
„Ihr Umfeld“ im Radar war in allen 18 Paketen vom 05. bis 22.12. leer, obwohl täglich 1 bis 11 Zuordnungen vorlagen.

## Ursachen und Korrekturen

| Bereich | Ursache | Korrektur |
| --- | --- | --- |
| Lage | Einer von drei Absätzen war im Quellenabgleich unbelegt; dadurch entfielen auch zwei voll belegte. 06:55 las nur dieselbe Ablehnung. | Genau ein unbelegter Absatz bleibt zurück, mindestens zwei geprüfte erscheinen als gekennzeichneter Teilstand. Jeder weitere Mangel an den übrigen Absätzen sperrt alles. |
| Lage (21.12.) | Drei Absätze, ein unbelegtes Sachdetail schon im Entwurf. Der Schutz aus #1798 galt nur für Kalenderdaten. | Dieselbe Regel gilt für jedes unbelegte Sachdetail genau eines Absatzes. |
| Briefing, Fenster | Ohne Abschluss der zwei Vortage begann „neu“ erst um 16:00 Uhr des Vortags. Meldungen zwischen 06:45 und 16:00 Uhr waren in keiner Morgenausgabe neu (rund die Hälfte der Dokumente). | Das Fenster beginnt am Redaktionsschluss des Vortags, 06:45 Uhr. Ein belegter Abschluss behält Vorrang. |
| Briefing, Auswahl | Die Vorauswahl bewertet nur die Überschrift; „Ignorieren“ wurde nie am Original geprüft. | Eine neue Originalquelle mit direktem Fachbezug wird Information, wenn die Originalstelle selbst Politik oder Gesetzgebung nennt; Orts- und Stellvertretungsbezug genügen nicht. Offene Einordnungen anderer Quellen bleiben offen. Bewertung, Schwellen und Tagespriorität bleiben unverändert; redaktionelle Auslassungen bleiben ausgelassen. |
| Briefing, Satzwahl | Bei Verfahrenssätzen wurde nur „Der Bundesrat hat das Vorhaben gebilligt“ übernommen, der Gegenstand fehlte. | Kürzester lückenloser Originalabschnitt (höchstens drei Sätze) mit Gegenstand und Verfahrensschritt. |
| Radar | Umfeldtreffer brauchten eine zweite Quelle oder Frist; eigene Fraktionsmeldungen fielen immer weg. | Veröffentlichungen der eigenen Partei oder Fraktion bis sieben Tage erscheinen mit Urheber und Tag, ohne Trendaussage. Beim Paketlesen teilen sie sich mit den Entwicklungen höchstens acht nachgelesene Originale. |

Mit den Quellentexten vom 22.12. nachgestellt: „Vermittlung in Arbeit wird gestärkt“ (Bundesregierung, 21.12.) wird mit den
Korrekturen zur Information mit belegtem Mandatsbezug; vorher nicht. Rüstungsanfrage und RKI-Aktionstag bleiben draußen.

## Ergänzung: Korrekturen wirken am selben Tag

Der Paketnachzug läuft nach jedem Quellenfenster (alle 15 Minuten, ohne Modellaufruf). Er brach ohne Lagetext immer mit
`nachzug-fachinhalt-nicht-bestaetigt` ab und verlangte für neue Meldungen einen unveränderten Lückenstand. Ein leerer Morgen
blieb deshalb bis zum Folgetag leer, auch nach behobener Ursache.

- Neu verarbeitete, belegte Meldungen erreichen ein lückenhaftes Tagespaket auch ohne Lagetext. Die Fassung nennt den
  Lückenstand zum Zeitpunkt ihrer Veröffentlichung, bleibt `unvollständig` und erfindet keinen Lagetext.
- Der Redaktionsschluss 06:45 Uhr gilt weiter: Später veröffentlichte Artikel gehören zur nächsten Morgenausgabe.
- Fehlt der Lagetext, wertet der Nachzug die heute bereits bestätigten Phasen (Entwurf und Prüfung) mit den aktuellen Regeln
  neu aus (`nurBestaetigtePhasen`). Ohne beide Belege für genau diese Eingabe endet der Weg vor Budget und Modell. Ein
  zurückgehaltener Absatz bleibt gekennzeichnet. Hat sich die Quellenauswahl seit dem Morgen geändert, bleibt die Lage leer.
- Zwei Absätze, einer davon laut Prüfung unbelegt (16.12.): Der belegte erscheint im Morgenlauf
  als gekennzeichneter Teilstand; tagsüber zieht der Nachzug diesen Einzelabsatz nicht nach. Der
  bestehende einmalige Ergänzungsversuch im nächsten Morgenslot gilt damit auch hier, innerhalb der vorhandenen Budgetgrenzen.
- Der Politikfilter erkennt weitere amtliche Bezeichnungen (Bundesministerien, Kabinettsbeschlüsse, Parteifraktionen, Bundesgerichte,
  Mindestlohnkommission, Fachgesetze).

Prüfweg ohne Warten auf den nächsten Morgen: vor dem Merge der produktionsnahe Morgen in der CI, nach dem Release das
nächste Quellenfenster am selben Tag. Handlungsprioritäten ändert der Nachzug weiterhin nicht.

## Offen

- Wirkungsnachweis: Die Lage steht seit 22.12., 14:45 Uhr, mit zwei belegten Absätzen im Tagespaket; Karten mit Text sind seit 15:10 Uhr live. Offen ist die Ausgabe vom 23.12.
- Entwürfe mit nur zwei Absätzen bleiben gesperrt, wenn der Mangel schon im Entwurf feststeht oder mehr als ein Mangel vorliegt.
- Die BMAS-Übersicht „Das ändert sich im neuen Jahr“ bleibt ohne Bezug: Der Auszug nennt nur das Ministerium, keine Inhalte.
- Die 15 Informationslücken bleiben ausgewiesen; Rechte- und Abrufgrenzen siehe [Quellenabgleich](quellenoptimierung-20261221.md).
  Das Paket bleibt deshalb ehrlich `unvollständig`. `stale` im Radar folgt aus dem Alter der sichtbaren Quellen.
- Bestand vor dieser Änderung: Eine Informationskarte mit Entscheidung „Beobachten“ schließt den Zustand „Fachliche
  Einordnung noch offen“ auch dann ab, wenn andere Quellen offen sind. Wirkt nur bei bestätigter Vollversorgung; nicht geändert.
- [#1804](https://github.com/ernisch/helmut-pilot/pull/1804) (Betriebsmonitor für Informationsausgaben) ist unabhängig und offen.

## Prüfung und Rückweg

Neue Regressionen in `briefing-fenster-checkpoint-test.js`, `briefing-bereichsvertrag-test.js`, `lage-pruefquellen-test.js`
und `tagespaket-auslieferung-test.js` scheitern am alten Stand und bestehen am neuen. Die erste unabhängige Abnahme (`87b88cec`) lehnte
ab: offener Fachstand galt als vollständig, Ortsbezug als Fachbezug. Beides ist korrigiert und testgesichert. Automatische Bereichsregression lokal 125/125 grün; der Browser-Smoke läuft
nur in der Pflicht-CI. Rückweg: Commit zurücknehmen. Ältere Fassungen lesen einen Teilstand mit `absatzZurueckgehalten` ohne
Teilstandhinweis; danach die Lage des betroffenen Tages prüfen. Keine Migration.

## Ergänzung: Karten im Briefing haben Inhalt

Befund vom 22.12., 14:20 Uhr: „Bisher bekannt“ zeigte Einträge, die aufgeklappt nur aus Titel und Link bestanden.
Im Tagespaket hatten 20 von 62 Einträgen keinen Text, obwohl die Quelle Text trug. 17 davon stammen nur aus Quellen
ohne Datum: Die Ausschuss-Feeds des Bundestags liefern keines ([Vortest](amtliche-feeds-wirkung-20261130.md)), und die
Regel gegen widersprüchliche Zeiten verwarf damit auch den Originaltext.

- Eine Karte ohne Text zeigt bei der Auslieferung den Originaltext einer amtlichen Quelle ohne Datum. Titel, Text und
  Link stammen aus derselben Quelle; die Anzeige nennt „abgerufen“ statt eines Veröffentlichungsdatums. Das gilt auch
  für bereits gespeicherte Pakete. Frische, Priorität und Verfahrensstand verlangen weiterhin ein Datum. Karten mit
  belegtem Verfahrensstand und Texte mit relativer Tagesangabe („heute“, „am Mittwoch“) sind ausgenommen.
- Einträge ohne Text und Mandatsbezug erscheinen im Briefing nicht mehr.
- Eine im selben Nachzuglauf ausgewertete Lage galt wegen der zu Beginn gemerkten Uhrzeit als zukünftig und wurde erst im
  nächsten Lauf übernommen. Die Uhrzeit wird jetzt nach der Auswertung neu bestimmt.
- Offen: Lange Originale (über 1.400 Zeichen) und PDF-Protokolle ohne Datum bleiben ohne Lesebeleg weiter ohne Text.

## Ergänzung: Karten lesen die Drucksache selbst

Befund vom 22.12.: Die Karte zur Kleinen Anfrage 21/9767 zeigte einen Satz, obwohl die Drucksache Zahlen, Fragen und die
Namen der Fragesteller enthält. Lesend geprüft am 22.12., 116 Drucksachen (`/btd/`) der letzten elf Tage:

| Stand | Anzahl | davon mit DIP-Aktendaten |
| --- | --- | --- |
| Text schon beim nächtlichen Einlesen vollständig | 17 | 17 |
| Vom Originalleser geholt | 47 | 0 |
| Nie gelesen | 52 | 51 |

- `brauchtInhalt` in `quellen-auszug.js` hält jede Drucksache mit DIP-Aktendaten für versorgt, auch ohne Text. Der Originalleser
  überging deshalb 51 Dokumente, darunter 21/9767. Das 52. hat weder Aktendaten noch Text, der Grund ist offen.
- Der nächtliche Abruf versucht es nur einmal. DIP erfasst Drucksachen oft vor der Veröffentlichung des PDF (Messung vom 01.12.:
  5 von 8 mit HTTP 404; 21/9767 war erst am 15.12. abrufbar). Er speichert Fehlversuche nicht, der Anteil heute ist also unbekannt.

Korrektur:

- `originaltexte.nachlesen` holt nach dem Paketnachzug höchstens drei Drucksachen je Quellenfenster, zuerst die der heutigen
  Karten. Es gelten die bestehende Hostfreigabe, Anbietersteuerung und Tagesgrenze; vor Redaktionsschluss läuft es nicht.
- HTTP 404 bei amtlichen PDFs ist ein eigener Ausgang und darf nach sechs Stunden erneut versucht werden. Andere Fehlversuche bleiben
  gesperrt. Eine vor dem Abruf vertagte Anfrage zählt nicht mehr als Fehlversuch.
- `originaltexte.ergaenze` legt beim Öffnen der App den gespeicherten Text an die Karte: Kopfdaten, zugeschriebener Auszug, erste
  Frage, Forderung oder Ausschussempfehlung. Nummer, Titel und Aktendaten-Hash müssen passen, sonst bleibt die Karte unverändert.
- DIP setzt `einbringer` bei allen 207 gespeicherten Urheberangaben auf `false`. Die Karte nennt den Urheber deshalb unabhängig davon.
- Steht das Mandat namentlich im Dokumentkopf, nennt die Karte die Mitzeichnung. Zitierte Anfragen zählen nicht.
- Fragesteller und Regierung trennt nur die gesperrt gesetzte Überschrift; ab der ersten Frage endet der Auszug. Eine Forderung
  erscheint nur aus dem förmlichen Beschlussteil und nur vollständig, nicht aus der Begründung oder
  einem mit „ geöffneten Zitat. Anlass: Ablehnung von `55d8ee35` in der unabhängigen Abnahme.

Belegt am 22.12.: Release `a17de43c` um 17:10 Uhr live; das Quellenfenster um 17:15 Uhr las 21/9767, 21/9727 und 21/9843. Die Prüfsummen
der gespeicherten Texte stimmen mit einem lokalen Lauf überein, der daraus alle drei Kartentexte und die Mitzeichnung zu 21/9767
bildet. Die angemeldete App wurde nicht selbst eingesehen.

Grenzen: Der Text ergänzt nur die Karte. Bewertung, Vorgang und Lage nutzen weiter den Kurztext, weil dessen Hash die
Quellenbindung trägt. Gespeichert werden höchstens 3.000 Zeichen; bei Regierungsantworten reicht das oft nur bis zur Vorbemerkung,
die Karte verweist dann auf das Dokument. Der Kartentext braucht DIP-Aktendaten: 48 der 116 Drucksachen kamen nur über
Ausschuss-RSS ohne solche Daten und erhalten ihn noch nicht. Kurzmeldungen („hib“) sind ausgenommen, ihre kommerziellen Textrechte sind
[ungeklärt](quellen-abnahme-20261116.md). Rückweg: Commit zurücknehmen; gespeicherte Belege bleiben lesbar. Keine Migration.

## Ergänzung: Karten beginnen am Anfang des Quellentextes

Befund vom 22.12. an der echten App: Zwei der drei sichtbaren Karten zeigten Pressezitate ohne Absender, eine davon begann mitten im
Zitat. In 14 Tagen begannen 3 von 29 Karten mit Text klein, 2 trugen ein halbes Zitat und 4 endeten auf einer Abkürzung.

Ursache: `original` wählt einzelne Sätze und verwirft Sätze über 240 Zeichen. Bei Pressemitteilungen fällt dadurch der Kopf „zu …:“
oder der ganze Anfang weg. Der Feed kürzt den Kopf zusätzlich und lässt den Namen aus.

- `quellentext-karte.js` erkennt die Form „zu …: „Zitat““ und zeigt Anlass und Zitat vom ersten Satz an, höchstens rund 600 Zeichen.
  Der Text bleibt wörtlich.
- Zugeschrieben wird nur, was Parteien, Fraktionen und Behörden auf der eigenen Adresse veröffentlichen. Die eigene Adresse
  belegt das Herausgeberregister. Absender und Tag stehen immer vor dem Zitat, auch wenn der Text selbst einen Sprecher nennt. Endet das Zitat mitten im
  Text oder sind Anführungszeichen mehrdeutig, bleibt die bisherige Karte: Ein fremdes Zitat darf nie beim Absender landen.
- Kurze amtliche Meldungen beginnen ebenfalls am Textanfang. Ausgenommen sind Dokumentköpfe, Karten mit belegtem Verfahrensstand oder
  gelesener Drucksache und hib-Texte, deren Rechte ungeklärt sind.
- Die ausgewählten Sätze bleiben immer enthalten, weil sich „Warum das wichtig ist“ auf sie bezieht.
- Ein auf einer Abkürzung abgebrochener letzter Satz entfällt. Bleibt nichts Lesbares übrig, entfällt auch die Begründung, und die App
  zeigt die Karte nicht.
- `maengel` benennt unlesbare Karten; `briefing-quellentext-karte-test.js` sichert die Fälle dauerhaft.

Die Korrektur wirkt bei der Auslieferung und damit auch auf gespeicherte Pakete. Bewertung und Lage bleiben unverändert.
Offen: Der Feed liefert Sprecher und Funktion nur im längeren Feld, das noch nicht gelesen wird. Rückweg: Commit zurücknehmen. Keine Migration.

## Ergänzung: Das Ergebnis einer Bundestagssitzung löst die Ankündigung ab

Befund vom 22.12.: Die Ausgabe kannte zur Rentenabstimmung vom 18.12. nur die Ankündigung. Das Ergebnis lag seit dem 19.12. im Archiv,
wurde aber nicht ausgewertet. Von den 15 neuesten Plenarmeldungen des Bundestags fehlten 14.

Ursachen: Der Bundestag tauscht Überschrift und Text unter derselben Adresse aus. Über die Ausschussfeeds kommt die Seite ohne Datum,
deshalb galt die neue Fassung als unbestätigt. Der Plenarfeed `aktuellethemen.rss` mit Datum und vollem Text war nicht angebunden.

- `sources.js`: Der Plenarfeed ist der dritte Feed der Quelle `bundestag`. Zeitplan und Abrufzahl der übrigen Quellen bleiben gleich.
- `quellenstand-bindung.neuereBundestagsseite`: Nur dieser datierte, später gelesene Feed ersetzt die gespeicherte Fassung derselben
  Plenarseite. Bei gleichem Datum zählt geänderter Inhalt. Ein gespeichertes Datum nach dem Abruf ist nur der angekündigte Termin.
- `storage.js`: Beide Fassungen liegen vor dem Schreiben im Archiv. Der Schreibvorgang ist an den gelesenen Stand gebunden; hat ein
  anderer Lauf die Zeile geändert, bleibt sie stehen und der Artikel wird als Fehler gemeldet.
- `understanding.js`: Der schon verknüpfte Eintrag kommt zuerst in die Prüfung, sonst entstünde wegen der neuen Überschrift ein zweiter.
  Dieselbe Seite bleibt derselbe Vorgang, auch bei anderer Wortwahl oder nach mehr als 14 Tagen. Ein amtlicher Widerspruch trennt weiter.
- `storage.ladeRohdokumentStaende`: Ein liegen gebliebener Auftrag zur Ankündigung endet als `nicht-mehr-relevant: neuere-bundestagsseite`,
  sobald das Ergebnis gespeichert ist. Vorher konnte er es bei gleicher Überschrift wieder mit der Ankündigung überschreiben. Das
  Ergebnis hat beim Abruf einen eigenen Auftrag erhalten.
- `briefing-sachbelege.js`: Karten zu Plenarseiten beginnen am Seitenanfang. Dort stehen Gegenstand, Ergebnis und Stimmen.

Lokal mit dem echten Feed vom 22.12. geprüft: 15 von 15 Meldungen werden mit Datum gelesen und nennen Gegenstand und Stand.
Gegenprobe mit 18 öffentlich archivierten Fassungen des Feeds (Februar bis August 2026): In der ersten Umsetzung (#1817) blieb
auf vier Seiten die alte Fassung stehen, vor allem bei neuer Überschrift mit unverändertem Datum. Auf sechs Seiten scheiterte die
Zuordnung, falls der Eintrag an seine archivierte Fassung gebunden ist; eine Seite traf beides. Jetzt werden 25 von 26 Änderungen
gespeichert und alle zugeordnet. Die letzte trug beim Abruf ein Datum in der Zukunft und wird erst danach übernommen. Ausgewertet
wird wie bisher nur, was höchstens 14 Tage alt ist.
`quellen-bundestagsergebnis-test.js` spielt den Fall nach. Folge: Jede neue oder geänderte Plenarseite braucht eine reguläre
Auswertung innerhalb der bestehenden Kostensperre. Grenze: Ist eine Seite mit weiteren Dokumenten in einem Eintrag gebündelt, findet
ihn weiterhin nur die bisherige Themensuche. Der Bundestag wird nachts gegen 01:00 Uhr gelesen. Rückweg: Commit zurücknehmen. Keine Migration.

## Ergänzung: Lange Texte behalten ihren Kern

Befund vom 23.12. nach dem Nachtabruf: Bei 15 Plenarseiten waren die gespeicherten Quellentexte richtig, einzelne Auswertungen aber nicht.
Karten nehmen Überschrift und Text aus der Quelle. Lage, Radar und Relevanz nutzen die Auswertung und waren betroffen.

Ursache 1, Rentenabstimmung: Texte ab 8.000 Zeichen werden in Abschnitten gelesen. Jeder Abschnitt schrieb den ganzen Eintrag neu, der
letzte gewann. Teil 2 behandelte nur noch einen Nebenantrag. Überschrift, Kurzfassung, Beteiligte und Fachgebiet aus Teil 1 gingen verloren.

- `understanding-folgeabschnitt.js`: Kommt außer einem späteren Abschnitt nichts Neues hinzu, bleiben Kernaussagen, belegte Themen und
  Fachgebiet aus dem gelesenen Anfang stehen, auch wenn dieser kein Thema belegt. Der Folgeabschnitt ergänzt Parteien, Ausschüsse,
  Ministerien, Personen und Orte. Der Kern kommt immer aus dem vollständig geladenen, unveränderten Eintrag; sonst wird vertagt.
- Geänderter Text oder eine weitere ungelesene Quelle führen wie bisher zu einer vollen Neufassung.
- Ein Abschnitt gilt weiter erst nach eigener geprüfter Antwort als gelesen. Fehlen Pflichtfelder oder sind Beteiligte unbelegt, ist
  er nicht gelesen. Nur ein leerer Text ist erlaubt, weil nicht jeder Abschnitt ein eigenes Ereignis enthält.

Ursache 2, vier weitere Seiten (Reserve, IP-Adressen, Menschenhandel, Opferbeauftragte): Die neue Auswertung wurde mit
`quellenbeleg-ausschuesse` verworfen, die alte Fassung blieb stehen. Alle vier Seiten nennen einen Ausschuss nur im Genitiv („des
Rechtsausschusses“), die Prüfung verlangte die Grundform wörtlich. Die verworfenen Antworten sind nicht gespeichert, der Zusammenhang
ist deshalb aus den Quelltexten erschlossen.

- `akteurslisten-quellenbindung.js`: In den beiden Ausschusslisten belegt „-ausschusses“ auch „-ausschuss“. Kurz- und Langformen,
  Zuständigkeiten und andere Listen bleiben unverändert streng.

Grenzen: In sieben Tagen wurden 24 Aufträge wegen eines Ausschusses verworfen. Bei 16 nennt der gespeicherte Kurztext keinen Ausschuss,
sie bleiben gesperrt. Schon verworfene Auswertungen und der Renteneintrag ändern sich nicht von selbst, solange der Quelltext gleich bleibt.
Prüfung: `understanding-folgeabschnitt-test.js`, `ausschuesse-quellenbindung-test.js`. Keine zusätzlichen Modellaufrufe, keine Migration.
Rückweg: Commit zurücknehmen.
