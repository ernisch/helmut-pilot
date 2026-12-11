# Wiederanlauf amtlicher Pflichtquellen · 11.12.2026

Die drei Morgenaufträge des 11.12. waren technisch erledigt und hatten jeweils eine Teilquittung. Die gebundenen Aufträge schlossen um 01:01:30 Uhr (Bundesregierung), 01:01:37 Uhr (DIP) und 01:15:52 Uhr (HIB Landwirtschaft) Berliner Zeit. Die Kundenfassung wies 38 von 41 bestätigten Pflichtabrufen aus. [Kundenausgabe und frühere Ursachen](wiedervorlage-paketnachzug-20261205.md#nachtrag-11122026--lieferung-und-kundenansicht)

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

## Lokale Abnahme

Der geschützte Lauf `pilot-pflichtquellen --nur-commit --ki simuliert` bestand 109 von 109 Prüfungen auf `196e4085`. PostgreSQL und PostgREST teilten einen fortlaufenden isolierten Bestand mit virtueller Uhr. Die 20 simulierten Modellaufrufe und Fixture-Quellen verursachten 0 USD und keine externen Abrufe.

| Virtueller Tag | Störung und gebundene Wiederaufnahme | Kundenfassung um 07:30 Uhr Berliner Zeit |
| --- | --- | --- |
| 14.12. | Regierungsfeed HTTP 503. Amtlicher RSS-Abruf im zweiten Versuch um 01:15:01 Uhr bestätigt. | Vollständig seit 07:10 Uhr, 41 von 41. |
| 15.12. | HIB lieferte HTTP 200 mit fremder HTML-Struktur. Gültige leere Themenliste im zweiten Versuch um 01:01:08 Uhr bestätigt. | Vollständig seit 07:10 Uhr, 41 von 41. |
| 16.12. | DIP-Liste HTTP 503. Amtliche Fassung im zweiten Versuch um 01:00:28 Uhr bestätigt. | Vollständig seit 07:10 Uhr, 41 von 41. |
| 17.12. | Alle drei Störungen gleichzeitig. Bundesregierung und HIB erholten sich automatisch. DIP lieferte erneut, aber drei Dokumente blieben unbelegt. Eine separate terminale Artikelanalyse wurde sichtbar. | Quittierte Teilfassung seit 07:20 Uhr, 40 von 41. Quellen- und Artikellücke blieben bis zum Abend sichtbar. |
| 18.12. | Reguläre amtliche Lieferungen ohne manuellen Eingriff. | Vollständig seit 07:10 Uhr, 41 von 41. |

Der geschützte Nachweisleser und der authentifizierte Kundenstart lieferten jeweils dieselbe gebundene Paketfassung. Chromium bestand 53 Prüfungen für Lage, Radar, Briefing und Büro auf Desktop und Mobil. Dazu bestanden 25 Fälligkeitsgruppen, 32 Artikel-Versionsgruppen und 17 DIP-Isolationsfälle. Der erste integrierte Lauf zeigte einen Fehler der Prüfauswertung. Das feldabhängige Admin-Datum war für einzelne Quellen nicht ausgegeben. Die abschließende Prüfung vergleicht den exakten Quittungshash und den relationalen Bestätigungszeitpunkt unmittelbar mit der injizierten Störung.

Rohbericht `.helmut-lokal/berichte/2026-12-11T22-30-25-009Z-pilot-pflichtquellen/bericht.json`, SHA-256 `4826cecdc4cec4e5a10bcbd7b9fe70e48859eb5ff35c5bd6db21d743b92c6570`. Das 99-Prozent-Betriebsziel bleibt anhand regulärer Produktionsausgaben über einen längeren Zeitraum zu belegen.

## GitHub-Abnahme

Der erste Pflichtlauf auf `203fee60` fand zwei veraltete Testannahmen. Die Beratungsstand- und Profilproben trennen ihre Assertions jetzt von der Termin-Nachladung. Der Cache-Positivfall liefert ausschließlich belegbare Eingänge, der abgewiesene Titel wird weiter gesondert geprüft. Lokal bestanden danach Beratungsstand 18/18, Profilfilter und Aufnahme 11/11 sowie die DIP-Isolation 17/17. Der Produktcode und das Fünftages-Fixture blieben unverändert. [Erstfehler](https://github.com/ernisch/helmut-pilot/actions/runs/48891519378)

## Reguläre Auslieferung am 12.12.2026

Nach unabhängiger Abnahme und beiden erfolgreichen Pflichtchecks auf `a2e9a6aa` wurde #1633 um 00:04:16 Uhr Berliner Zeit gemergt. Vercel meldete `7b3738a2` als produktiv bereit. Die `main`-CI für den automatischen Hetzner-Wechsel scheiterte bei zwei Versuchen an HTTP 404 für das gepinnte pgvector-Paket. [Produkt-PR](https://github.com/ernisch/helmut-pilot/pull/1633) · [Grüne Pflicht-CI](https://github.com/ernisch/helmut-pilot/actions/runs/48893247287) · [Vercel](https://vercel.com/nohut/helmut-pilot/BybkpAAZDvYkET7TGEtGQhWsNicT) · [Main-Erstfehler](https://github.com/ernisch/helmut-pilot/actions/runs/48894657447)

#1634 bezieht exakt dieselben Paketbytes aus dem offiziellen PostgreSQL-Archiv. Die bestehende Prüfsumme stimmt mit der Archivdatei überein. Änderungen an lokalen GitHub-Aktionen durchlaufen jetzt die vorhandenen konservativen CI-Prüfungen. Nach unabhängiger Abnahme bestanden auf `46cac9ff` beide Pflichtchecks einschließlich der tatsächlich ausgeführten nativen Anschlussprobe mit drei synthetischen Profilen. Merge `34fb6e27` folgte um 00:23:09 Uhr Berliner Zeit. [Korrektur-PR](https://github.com/ernisch/helmut-pilot/pull/1634) · [Pflicht-CI](https://github.com/ernisch/helmut-pilot/actions/runs/48896142534) · [Offizielles PostgreSQL-Paketarchiv](https://apt-archive.postgresql.org/)

Die reguläre `main`-CI bestand beide Pflichtchecks und die native Anschlussprobe auf `34fb6e27`. Vercel meldete denselben Stand als produktiv bereit. [Main-CI](https://github.com/ernisch/helmut-pilot/actions/runs/48897383331) · [Vercel](https://vercel.com/nohut/helmut-pilot/4tX2BJdrrJuFkBTSbVNwmYbvxC2c)

Der erste reguläre Hetzner-Lauf auf `34fb6e27` ist für 00:45:01 Uhr Berliner Zeit rein lesend in Supabase belegt. `cron-crawl-20261211234501-442nh` meldete `success`, 0 verarbeitete Aufträge und 0 Workerfehler. Die gesonderte Quellenabdeckung blieb um 00:45:04 Uhr `partial`. Der Lauf belegt die aktive Version. Die drei lokalen Fehlerfälle und die Wiederherstellung sind im Fünftagesbericht belegt. Für einen entsprechenden Störfall in Produktion liegt aus dem Lauf kein Funktionsnachweis vor.
