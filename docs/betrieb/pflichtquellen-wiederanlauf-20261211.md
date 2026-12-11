# Wiederanlauf amtlicher Pflichtquellen · 11.12.2026

Die drei Morgenaufträge des 11.12. waren technisch erledigt und hatten jeweils eine Teilquittung. Das bestätigte die Lesung der gebundenen Aufträge und Quittungen. Bundesregierung schloss um 01:01:30 Uhr, DIP um 01:01:37 Uhr und HIB Landwirtschaft um 01:15:52 Uhr Berliner Zeit. Die Meldungen der Vollständigkeit brauchen erheblich mehr als diesen technischen Abschluss. [Kundenausgabe und frühere Ursachen](wiedervorlage-paketnachzug-20261205.md#nachtrag-11122026--lieferung-und-kundenansicht)

| Pflichtbereich | Amtlich belegbare Teilabdeckung | Grenze |
| --- | --- | --- |
| Bundesregierung | Der amtlich verlinkte RSS-Gesamtfeed liefert die Meldung mit Original-URL und Zeit. Damit kann eine exakt gebundene amtliche Fassung einen früheren textlosen Suchfund derselben Adresse ablösen. | Ressortmeldungen decken den Zuständigkeitsbereich des Ressorts ab. Startseite, Suchtreffer und Ressortfeeds belegen den Gesamtfeed nicht. [Gesamtfeed](bundesregierung-direktfeed-20260926.md) |
| HIB Landwirtschaft | Der Haupt-HIB-Feed kann dieselbe amtliche Kurzmeldung belegen. Die Fassungsgleichheit muss für die einzelne Originaladresse nachgewiesen sein. | Der Hauptfeed hat ein begrenztes Meldungsfenster. Pressemitteilungen sind ein eigener Feed. Eine gemeinsame vollständige Themenliste ist nicht belegt. [Amtliche HIB-Wege](bundestag-hib-feed-20260926.md) · [Fassungsgleichheit](quellenkorrektur-ausschuss-dubletten-20261204.md) |
| DIP | Eine Abfrage nach Drucksachennummer kann das konkrete Dokument mit passender amtlicher PDF-Nummer und genau einem Vorgangsbezug nachladen. Vorgangsabfrage und Original-PDF belegen Angaben zu bereits identifizierten Dokumenten. | Einzelabrufe und Titel-/Link-Dienste kennen unbekannte neue Dokumente der amtlichen Liste nicht vollständig. [DIP-Katalogvertrag](dip-beratungsstand-20261117.md) · [Original-PDF](dip-volltext-20261130.md) |

## Reproduzierte Softwarefehler

Der allgemeine HTML-Rückfall konnte nach einem ungültigen HIB-RSS-Ergebnis eine datierte Einzelmeldung unter der Feed-Adresse akzeptieren. Beim Regierungsfeed verursachte er einen zusätzlichen Abruf der Startseite. Beide amtlichen Wege bleiben bei Fehlern beim gebundenen RSS-Auftrag. Ein gültiger leerer Feed wird quittiert. Fehler und Anbieterpausen laufen über die vorhandene Wiederaufnahme.

Ein vorübergehender Fehler beim Einreihen der nachweislich identischen kanonischen HIB-Fassung erzeugte fälschlich einen dauerhaften Artikelfehler. Der Quellenauftrag nutzt jetzt den bestehenden Warteschlangen-Retry mit demselben Artikelstand und Schlüssel. Ohne bestätigte Originalfassung bleibt die Teilquittung bestehen.

DIP beendete die Seitenfolge, wenn alle Datensätze einer Seite abgewiesen wurden, obwohl der amtliche Cursor eine Folgeseite zeigte. Zudem hielt der Cache fehlerhafte Listen fest und ließ beim Wiederanlauf bereits gefundene, noch ungespeicherte Drucksachen aus der Termin-Nachladung weg. Die Seitenfolge bleibt begrenzt und Abweisungen bleiben sichtbar. Nur die bestätigte Basisliste für dieselbe Wahlperiode und dasselbe amtliche Datumsfenster darf aus dem Cache kommen. Die Termin-Nachladung prüft erneut den vorhandenen Bestand. Der gemeinsame Morgenauftrag berücksichtigt die bereits zugelassene globale Nachladegrenze zusätzlich zum vorhandenen Profillimit.

Historische Quittungen und ungeklärte Modellausgänge bleiben bestehen. Die Korrekturen nutzen dieselben Mandats-, Rechte-, Auftrags- und Kostengrenzen. Der Rückweg ist ein Code-Revert über die reguläre Auslieferung.
