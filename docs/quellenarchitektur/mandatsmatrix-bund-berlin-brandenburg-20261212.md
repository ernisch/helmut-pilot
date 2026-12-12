# Quellen- und Mandatsmatrix für den Dezember · 12.12.2026

Die Matrix belegt Partei, Landesverband und parlamentarische Fraktion für die Arbeit an [Issue 1635](https://github.com/ernisch/helmut-pilot/issues/1635). Sie enthält keine Profile. Die verlinkten amtlichen Wahl- und Parlamentsangaben belegen die Konstellation. Herausgeberlinks sind Ausgangspunkte für die Prüfung von Abrufweg, Aktualität und Nutzungsrechten.

| Partei | Bundestag · 21. Wahlperiode | Berlin · 20. Wahlperiode | Brandenburg · 8. Wahlperiode |
| --- | --- | --- | --- |
| CDU | Bundespartei CDU, Bundestagsfraktion CDU/CSU | CDU-Landesverband Berlin, Fraktion der CDU | CDU-Landesverband Brandenburg, CDU-Fraktion |
| SPD | Bundespartei SPD, SPD-Bundestagsfraktion | SPD-Landesverband Berlin, Fraktion der SPD | SPD-Landesverband Brandenburg, SPD-Fraktion |
| Bündnis 90/Die Grünen | Bundespartei, Fraktion Bündnis 90/Die Grünen | Landesverband Berlin, Fraktion Bündnis 90/Die Grünen | Landesverband Brandenburg. Landesmandat und Landtagsfraktion für die Abnahme nicht anwendbar |
| Die Linke | Bundespartei, Fraktion Die Linke | Landesverband Berlin, Fraktion Die Linke | Landesverband Brandenburg. Landesmandat und Landtagsfraktion für die Abnahme nicht anwendbar |

- **Bundestag.** Endergebnis vom 14.03.2025 und amtliche Fraktionsübersicht. Partei- und Fraktionszugehörigkeit werden auch bei der gemeinsamen CDU/CSU-Fraktion getrennt belegt. [Wahlergebnis](https://www.bundestag.de/dokumente/textarchiv/2025/kw11-bundeswahlausschuss-1056272) · [Fraktionen](https://www.bundestag.de/parlament/fraktionen)
- **Berlin.** Wahl vom 20.09.2026. Die aktuelle Fraktionsübersicht weist Die Linke (43), CDU (33), Grüne (25) und SPD (21) aus und führt zu deren Fraktionsseiten. Wahl- und aktuelle Fraktionsstärke sind unterschiedliche Angaben. Die Hauptausschussliste vom 18.11.2026 enthält Mitglieder und Stellvertretungen. [Amtliches Wahlergebnis](https://www.wahlen-berlin.de/wahlen/BE2026/AFSPRAES/agh/ergebnisse.html) · [Fraktionen](https://www.parlament-berlin.de/das-parlament/fraktionen) · [Hauptausschuss](https://www.parlament-berlin.de/media/download/11533)
- **Brandenburg.** Wahl vom 22.09.2024. Die Landtagsübersicht vom 07.10.2026 führt SPD (34) und CDU (12) mit ihren Fraktionsseiten. Die Grünen und Die Linke haben aus der Wahl weder Direkt- noch Listenmandate erhalten. Ihre Landesparteien bleiben als mögliche Quellen für sachlichen Kontext prüfbar. [Amtliches Wahlergebnis](https://wahlergebnisse.brandenburg.de/12/500/20240922/landtagswahl_land/ergebnisse.html) · [Landtagsübersicht](https://www.landtag.brandenburg.de/fm/6/2026-10-07_Flyer_im_Plenum_deutsch_2026_final.pdf) · [Wahlperiode](https://www.landtag.brandenburg.de/de/landtag_kennenlernen/kurz_erklaert/brandenburger_landtagsgeschichte/26949)
- **Landesparteien.** Offizielle Verbandsseiten und Verzeichnisse belegen die Herausgeber. Die CDU Brandenburg nennt privaten persönlichen Gebrauch bei der Textübernahme in Datenbestände. Die kommerzielle Textübernahme bleibt ohne zusätzlichen Nachweis gesperrt. [CDU Berlin](https://www.cdu.berlin/) · [CDU Brandenburg Impressum](https://www.cdu-brandenburg.de/impressum) · [CDU Brandenburg Nutzungshinweis](https://www.cdu-brandenburg.de/datenschutz) · [SPD](https://www.spd.de/unterstuetzen/spd-in-der-naehe/) · [Grüne](https://www.gruene.de/gruene-vor-ort) · [Die Linke](https://www.die-linke.de/partei/parteidemokratie/gliederungen-landesverbaende/)

## Zuordnung im Code am Stand `cd554f58`

- Der [Paketresolver](../../lib/helmut/quellenarchitektur/profile-packages.js) ordnet auf Basis des Profils `bund-basis`, Fachpakete sowie das Paket der Bundespartei zu. Landesmandate erhalten zusätzlich ihre Landesbasis. Lokale Parteipakete existieren in der Zuordnung nur für Die Linke Berlin und Brandenburg. Das Brandenburger Paket behandelt die Landespartei. Die bestehenden Ausnahmen für Landesfraktion und Mandatsperson gelten für die 8. Wahlperiode. Der Quellenbefund verwendet die Paketzuordnungen des genannten Vergleichsstands.
- **Nachtrag zur Sollmenge vom 12.12.2026.** Der Parlamentsdatensatz enthält die Berliner 20. Wahlperiode mit 153 Sitzen in fünf Fraktionen und zwei fraktionslosen Sitzen. Für Brandenburg hält er ausdrücklich fest, dass die Grünen in der 8. Wahlperiode kein Mandat und keine Fraktion haben. Die Ergänzung hinterlegt die amtlichen Fakten für die Prüfung. [Parlamentsdatensatz](../../lib/helmut/quellenarchitektur/seeds/parlamentszusammensetzung.js) · [Fraktionsübersicht Berlin](https://www.parlament-berlin.de/das-parlament/fraktionen) · [Amtliches Endergebnis Brandenburg](https://wahlen.brandenburg.de/wahlen/de/pressemitteilungen/detail/~07-10-2024-endgueltiges-ergebnis-ltw-24)
- Der [Scheduler](../../lib/helmut/scheduler.js) baut die individuelle Namenssuche aus dem Profil und die Regionalsuche aus vorhandenen Regionen, Wahlkreis und Themen. Die Suchen liefern Discovery-Kandidaten. Bei einem Listenmandat bleibt der Wahlkreis leer, eine belegte Region kann getrennt erfasst werden. Das einzige explizit abgeleitete Regionalpaket ist Niedersachsen. Die vorhandenen [Landesmodule](../../lib/helmut/quellenarchitektur/seeds/landesmodule-deutschland.js) für Berlin und Brandenburg enthalten amtliche Parlaments- und Regierungswege, während die landesspezifische Fraktionsklasse als unbesetzt geführt wird. Der [relationale Plan](../../lib/helmut/quellenarchitektur/source-mode.js) hält Landesmodule hinter Freigabe und berechtigtem Landesmandat. Für regionale Bundestagsversorgung braucht es eigene belegte Quellenzuordnungen. Die öffentlichen Bundeswege bleiben gemeinsam nutzbar.
- `profileSupplyStatus` prüft den Paketstatus und mindestens einen Weg der Pflichtbasen. Die [Abdeckungsprüfung](../../lib/helmut/quellenarchitektur/abdeckungspruefung.js) erfasst fehlende Zuordnungen sowie Rollen, Rechte und Belege. Beide sind für die technische und fachliche Vorprüfung auseinanderzuhalten. Die lokale Simulation mit Katalog ergibt `fullyActivated: true` für alle vier Bundesszenarien in Berlin und zugleich `regionalpaket:berlin` als Lücke. Die Provisionierung ohne Katalogpfade liefert konservativ `quellenVersorgt: false`.

## Bundespartei und Bundestagsfraktion · Nachweis vom 12.12.2026

| Paket | Bundespartei | Bundestagsfraktion |
| --- | --- | --- |
| `partei-cdu-bund` | CDU-Direktfeed `partei-cdu-direkt-rss` mit interner Bestandsfreigabe für Auszüge. Die kommerzielle Kundenausgabe braucht einen konkreten Rechte- und Attributionsbeleg. Der CSU-Feed gehört zum separaten CSU-Paket und bleibt vorbereitet. [CDU-Feed](https://www.cdu.de/feed/) · [CDU-Impressum](https://www.cdu.de/impressum/) | Die CDU/CSU-Fraktion veröffentlicht datierte Originale in ihrer Presseliste. Das Presse-Abo ist ein E-Mail-Dienst. `fraction-cdu-csu` ist eine Google-News-Suche. Für einen direkten Serienabruf fehlt ein passender belegter Weg zu den einzelnen Originalartikeln und der Rechtebeleg. [Presseliste](https://www.cducsu.de/presse) · [Presse-Abo](https://www.cducsu.de/presse/presse-abo) |
| `partei-spd-bund` | SPD-Direktfeed `partei-spd-direkt-rss` mit interner Bestandsfreigabe für Auszüge. Das Impressum verlangt für geschützte Inhalte schriftliche Zustimmung und nennt eine eigene Regel für regionale SPD-Gliederungen. Für die kommerzielle Kundenausgabe fehlt der konkrete Rechte- und Attributionsbeleg. [SPD-Feed](https://www.spd.de/service/pressemitteilungen/feed.rss) · [SPD-Impressum](https://www.spd.de/site/impressum) | `fraction-spd-direkt-rss` vorbereitet. Einmaliger HTTP-200-Abruf mit 10 von 10 datierten Einträgen und Originalverweisen auf der Fraktionsdomain. Datierte Stichprobe vom 11.12.2026. Kommerzielle Verwendung und Attribution vor Aktivierung belegen. [RSS-Verzeichnis](https://www.spdfraktion.de/service/rss-feeds) · [Feed](https://www.spdfraktion.de/presse/pressemitteilungen/feed) |
| `partei-gruene-bund` | Die Pressestelle belegt die Bundespartei. `partei-gruene-originalsuche` ist ein vorbereiteter Suchweg. Ein direkter Serienabruf und eine kommerzielle Lizenz sind offen. [Bundespressestelle](https://www.gruene.de/service/pressestelle) | `fraction-gruene-direkt-rss` vorbereitet. Einmaliger HTTP-200-Abruf mit 6 von 6 datierten Einträgen und Originalverweisen auf der Fraktionsdomain. Datierte Stichprobe vom 23.11.2026. Laufende Aktualität, kommerzielle Verwendung und Attribution vor Aktivierung belegen. [RSS-Verzeichnis](https://www.gruene-bundestag.de/rss-feed/) · [Feed](https://www.gruene-bundestag.de/pressemitteilungen-rss-feed.xml) |
| `die-linke-bund` | Die Bundespartei veröffentlicht eigene datierte Presseerklärungen. `die-linke` bleibt die Domain-Suche. Der frühere Direktversuch endete mit HTTP 429. Die Herausgeberbedingungen sehen Downloads und Kopien für privaten, nicht kommerziellen Gebrauch vor. Ein nutzbarer direkter Serienabruf und der Rechtebeleg fehlen. [Presseerklärungen](https://www.die-linke.de/start/presse/presseerklaerungen/) · [Haftungsausschluss](https://www.die-linke.de/seitenfuss/impressum/haftungsausschluss/) · [Historischer Abrufbefund](../../lib/helmut/quellenarchitektur/seeds/bundeswege-reparaturen.js) | Der laufende Bestandsfeed `linksfraktion` liefert Originale der Bundestagsfraktion. Das Impressum begrenzt die Weiterverwendung auf den dort beschriebenen privaten oder journalistischen Zweck im gesetzlichen Rahmen. Die kommerzielle Kundenausgabe braucht einen eigenen Rechte- und Attributionsbeleg. [Fraktionsfeed](https://www.dielinkebt.de/presse/pressemitteilungen/feed.rss) · [Fraktionsimpressum](https://www.dielinkebt.de/service/impressum/) |

Die zwei öffentlichen RSS-Proben prüften Format, Datum und Originaldomain. Der Erstversuch mit dem lokalen Python-Zertifikatsspeicher scheiterte vor HTTP. Die Systemprüfung von macOS bestätigte anschließend beide Antworten. Die RSS-Verzeichnisse beschreiben die Nutzung im Reader oder als Web-Ticker. Für die konkrete kommerzielle Textausgabe bleibt die Rechteprüfung offen. Beide Katalogwege sind `paused`, `manual` und nur an ihr jeweiliges bestehendes Paket gebunden. Die Grundversorgung mit den allgemeinen Fraktionssuchen bleibt bestehen. [Quellenkatalog](../../lib/helmut/quellenarchitektur/seeds/fach-parteiquellen.js) · [Bestandsbeleg vom 01.12.2026](../betrieb/parteifeeds-aktivierung-20261201.md)

Der geschützte lokale Fachparteientest belegt vier synthetische Bundestagsfälle mit erwarteten Partei- und Fachpaketen, getrennten Herausgeberkennungen und dem bisherigen ausführbaren Quellenplan. Im Katalogvergleich kamen zwei pausierte Wege, zwei Bindungen und ein Herausgeber hinzu. Die öffentlichen RSS-Proben liefen außerhalb des Produktparsers. Die Abnahme einer Morgenausgabe mit Originalen und die Rechteentscheidung sind noch offen. [Fachparteientest](../../scripts/fach-parteiquellen-test.js)

Bei Bundesparteien mit zugehöriger Bundestagsfraktion prüft die Abdeckung die beiden
Quellenklassen getrennt. Für die CDU/CSU fehlt der direkte Fraktionsweg. Bei SPD und Grünen sind
die direkten Wege vorbereitet. Bei der Linken ist der vorhandene Fraktionsweg im Abdeckungsbericht
über seine Bundestagsentität erkennbar. Für keinen der vier synthetischen Fälle gilt die
Fraktionsversorgung ohne Abruf- und Originalbelege als nachgewiesen.

### Amtliche Fraktionsaktivität im Bundestag

Der gemeinsame DIP-Pfad belegt parlamentarische Aktivitäten anhand einzelner amtlicher Originale der 21. Wahlperiode. Das antragstellende Organ und der Herausgeber des Dokuments sind getrennte Angaben. Zustimmung, Beratung und Einbringung sind unterschiedliche Sachverhalte. Die folgenden Originale betreffen Fraktionen. Positionen der Bundesparteien brauchen eigene Belege. [Bundestag: Parlamentsdokumentation](https://www.bundestag.de/dokumente/parlamentsdokumentation/) · [DIP-API](https://search.dip.bundestag.de/api/v1/swagger-ui/)

| Fraktion | Amtliches Original und Verfahrensbeleg |
| --- | --- |
| CDU/CSU, SPD | Gemeinsamer Antrag 21/8913. Am 06.11.2026 angenommen. Ein Original mit zwei einbringenden Fraktionen. [BT-Drs. 21/8913](https://dserver.bundestag.de/btd/21/089/2108913.pdf) · [BT-PlPr. 21/106](https://dserver.bundestag.de/btp/21/21106.pdf#page=44) |
| Bündnis 90/Die Grünen | Antrag 21/8580. Am 06.11.2026 federführend an den Umweltausschuss überwiesen. Die im selben Protokoll belegte Zustimmung zu 21/8913 ist keine Miteinbringung. [BT-Drs. 21/8580](https://dserver.bundestag.de/btd/21/085/2108580.pdf) · [Amtliches Protokoll der 106. Sitzung](https://www.bundestag.de/resource/blob/1232632/amtpr21106.pdf#page=2) |
| Die Linke | Antrag 21/7906. Im Plenum am 10.12.2026 mit der Beschlussempfehlung 21/9679 beraten. [BT-Drs. 21/7906](https://dserver.bundestag.de/btd/21/079/2107906.pdf) · [Sitzung 115, Beratung](https://www.bundestag.de/mediathek/video?videoid=7669328) |

Der lokale Auslesepfad verwendet den vorhandenen DIP-Beleg aus `/drucksache`. Im OpenAPI-Schema ist `urheber[]` körperschaftlich. Die Projektion setzt `einbringer: true`, einen eindeutigen strukturierten Fraktionstitel und eine gebundene Fundstelle einer Bundestagsdrucksache der 21. Wahlperiode voraus. Sie gibt Fraktionskennung, Drucksachennummer, Datum, Original und Attribution aus. Die vier synthetischen Fälle prüfen diese Trennung über den vorhandenen Adapter. Die Projektion liest ausschließlich bereits gebundene Dokumente. Die genannten realen Originale und Protokolle dienen als externe Sachbelege. Der bisherige DIP-Abruf liest Drucksachen; ein kompletter separater Plenarprotokollabruf ist damit nicht abgenommen. [Amtliches OpenAPI-Schema](https://search.dip.bundestag.de/api/v1/openapi.yaml) · [Lokaler Test](../../scripts/fach-parteiquellen-test.js)

Die veröffentlichten DIP-Bedingungen erlauben die Weiterverarbeitung maschinenlesbarer Daten unter Quellenangabe und Kennzeichnung von Änderungen. Bei Wiedergabe amtlicher Werke gehören Dokumentart und Nummer dazu. Kommerzielle Nutzung erfordert zusätzlich den verlinkten Hinweis auf die kostenfreie Verfügbarkeit in DIP. Amtliche PDF-Originale unterliegen dem Änderungsverbot. Rechte Dritter sind gesondert zu prüfen. Am 12.12.2026 kam die OpenAPI-Datei auf `search.dip.bundestag.de` mit HTTP 200. Seine `robots.txt` und die auf `dserver.bundestag.de` antworteten mit 404; `dip.bundestag.de` lieferte HTML ohne auswertbare Robots-Regeln. Die Hauptdomain sperrt unter anderem `/xml/` für allgemeine Crawler. Der bestehende dokumentierte API-Weg benötigt keine Erschließung dieses Pfads. [DIP-Bedingungen, Ziffern 3–6](https://dip.bundestag.de/documents/nutzungsbedingungen_dip.pdf) · [Bundestag-Impressum](https://www.bundestag.de/services/impressum) · [Open Data](https://www.bundestag.de/services/opendata/) · [Robots: Hauptdomain](https://www.bundestag.de/robots.txt) · [DIP](https://dip.bundestag.de/robots.txt) · [API](https://search.dip.bundestag.de/robots.txt) · [Dokumentserver](https://dserver.bundestag.de/robots.txt)

### Bundesparteien und direkte Fraktionsseiten

Öffentliche Parteipräsenz ist belegt über die CDU-Bundespresse, die SPD-Pressemitteilungsliste mit Eintrag vom 11.12.2026, den Terminkalender der grünen Bundespartei mit der Bundesdelegiertenkonferenz vom 04.–06.12.2026 und die Linke-Presseerklärungsliste mit Eintrag vom 09.12.2026. Diese Belege werden als Herausgeber- und Originalverweise geführt, ohne Texte aus diesen Seiten zu übernehmen. Die Rechte für kommerzielle Textausgabe bleiben je Weg offen wie oben dokumentiert. [CDU](https://www.cdu.de/presse/) · [SPD](https://www.spd.de/service/pressemitteilungen/) · [Grüne](https://www.gruene.de/service/termine) · [Die Linke](https://www.die-linke.de/start/presse/presseerklaerungen/)

Die öffentlichen `robots.txt` der acht aufgeführten Partei- und Fraktionsdomains lieferten am 12.12.2026 HTTP 200. Die SPD-Bundespartei unterscheidet Such- und Nutzerabrufe von KI-Bots mit vollständiger Sperre. Die Linke-Bundestagsfraktion veröffentlicht `Crawl-delay: 10`. Vor einem neuen Direktabruf sind die jeweils aktuellen Regeln für Pfad und Agent sowie tatsächliche HTTP-Sperren verbindlich. Diese Belege erteilen keine Textfreigabe. [CDU](https://www.cdu.de/robots.txt) · [SPD](https://www.spd.de/robots.txt) · [Grüne](https://www.gruene.de/robots.txt) · [Die Linke](https://www.die-linke.de/robots.txt) · [CDU/CSU-Fraktion](https://www.cducsu.de/robots.txt) · [SPD-Fraktion](https://www.spdfraktion.de/robots.txt) · [Grünen-Fraktion](https://www.gruene-bundestag.de/robots.txt) · [Linke-Fraktion](https://www.dielinkebt.de/robots.txt)

## Landesverband und Landesfraktion · Lokale Zuordnung vom 12.12.2026

| Parlament | Partei und zugehörige Fraktion | Paketstatus |
| --- | --- | --- |
| Abgeordnetenhaus Berlin, 20. WP | CDU, SPD, Bündnis 90/Die Grünen, Die Linke | Je ein vorbereitetes Landesparteipaket. Die Linke Berlin nutzt das vorhandene Paket. |
| Landtag Brandenburg, 8. WP | SPD, CDU | Je ein vorbereitetes Landesparteipaket. Grüne und Linke sind in dieser Wahlperiode im Landtag nicht vertreten. |

Der Resolver verlangt eine passende Partei und Fraktion für die hinterlegte Wahlperiode. Bei
fehlender, abweichender oder mehrdeutiger Fraktionsangabe weist die Abdeckungsprüfung die offene
Zuordnung aus. Der Bedarf an belegten regionalen Quellen bleibt für beide Länder sichtbar. Ein
Listenmandat erhält dabei weiterhin keinen erfundenen Wahlkreis.
[Landeszuordnung mit Herausgeberseiten](../../lib/helmut/quellenarchitektur/seeds/landesmodule-deutschland.js) ·
[Fraktionsübersicht Berlin](https://www.parlament-berlin.de/das-parlament/fraktionen) ·
[Fraktionsübersicht Brandenburg, Stand 07.10.2026](https://www.landtag.brandenburg.de/fm/6/2026-10-07_Flyer_im_Plenum_deutsch_2026_final.pdf)

Für die fünf zusätzlichen Pakete sind die Herausgeberseiten als Recherche-Einstiege hinterlegt.
Für die Seriennutzung fehlen der belegte Abrufweg und die konkreten Nutzungsrechte. Die neuen
Pakete planen noch keine Abrufe. Das vorhandene Brandenburger Kontextpaket der Linken bleibt
als Katalogeintrag erhalten. Es wird in der aktuellen Wahlperiode keinem Linke-Landesmandat
zugeordnet.

## Profilwechsel im Produktpfad · Lokaler Stand `decea80d`

Der neue Offline-Test prüft drei synthetische Vorher-/Nachherstände desselben
Mandats. Er verwendet den vorhandenen Katalog, den Resolver, die Suchdefinitionen
des Schedulers, den Quellenbedarfscompiler und den Briefing-Leser.

| Ebene | Geprüfter Wechsel |
| --- | --- |
| Bundestag | CDU mit CDU/CSU-Fraktion zu SPD. Finanz- zu Gesundheitsausschuss und anderer Wahlkreis. |
| Berlin | Grüne zu Die Linke. Geänderter Ausschuss und Übergang vom Wahlkreis- zum Listenprofil. Die Regionalsuche nutzt danach Berlin. |
| Brandenburg | SPD zu CDU. Geänderter Ausschuss und anderer Wahlkreis. |

[Paket- und Briefingtest](../../scripts/mandatswechsel-produktpfad-test.js)

Der Lauf über `scripts/lokal.js` bestand acht Prüfgruppen. Neu kompilierte
Discovery-Aufträge enthalten Partei oder Fraktion, Ausschuss und Region aus
dem bestätigten Profil und erhalten bei geändertem Suchbegriff einen neuen
Schlüssel. Die Paketnachfrage wechselt mit dem Profil. Bei fehlender Berliner
Fraktionszuordnung bleibt die Landesbindung als Lücke sichtbar. Eine
Deaktivierung entfernt die Nachfrage dieses Mandats und erhält die Nachfrage
des zweiten Mandats. Das gespeicherte Briefing wird nach einer einzelnen Änderung
an Fraktion, Ausschuss oder Wahlkreis als aktueller Beleg abgewiesen. Die
ursprüngliche Zeile bleibt erhalten. Die zwei vorbereiteten Fraktionsfeeds
bleiben im Abrufplan pausiert.

**Ausgangsbefund zum Tagesnachlauf.** In allen drei Fällen behielten bereits geplante
Projektion und Briefingmaterialisierung nach einem Profilwechsel im selben
Zeitfenster ihre Auftragsschlüssel. Die Arbeitswarteschlange behält vorhandene
Aufträge bei gleichem Schlüssel. Im Arbeitsfensterpfad hat außerdem das bereits
gesicherte Tagesmanifest Vorrang vor einem frisch berechneten Plan. Ein schon
erledigter Auftrag für den alten Profilstand löst damit keinen nachgewiesenen
automatischen Nachlauf für den neuen Stand aus. Für die Abnahme fehlt der
gebundene Nachfolgepfad für das aktuelle Tagespaket unter Erhalt der bisherigen
Quittung. [Planer](../../lib/helmut/source-demand.js) ·
[Tagesmanifest](../../lib/helmut/scalable-pipeline.js) ·
[Warteschlangenschlüssel](../../supabase/migrations/20260808_scalable_job_queue.sql)

WT1 hat den Folgeauftrag am geprüften Kopf von PR #1648 nachgewiesen.
Der PR ist in main enthalten. Die Übergabegrenze bleibt der bestätigte neue
Profilstand. Nach Übernahme bestanden die acht Produktpfadprüfungen erneut.
[Abnahme des Profilnachlaufs](https://github.com/ernisch/helmut-pilot/issues/1635#issuecomment-7642762147)

### Amtliche Landesbelege im Briefing

Der reguläre Briefing-Lesepfad bindet amtliche Fakten an die gespeicherten
Originale sichtbarer Vorgänge. In Berlin weist der WP20-Ausschnitt für
V-460244 die Drucksachen vom 26. und 28.10.2026 sowie die Behandlung im Plenum
am 29.10.2026 aus. Beide amtlichen Berliner Kalenderdateien lieferten im
einmaligen lesenden Originalabruf HTTP 200. Der vorhandene strukturierte
XML-Pfad bestätigte im Offline-Lauf vier Plenar- und 19 Ausschusstermine der
WP20. Für das Mandat werden Plenum und zugeordnete Ausschüsse getrennt geprüft.
Neuere Fassung, Absage und Widerspruch bestimmen, ob eine Uhrzeit angezeigt
werden kann. Der Kalender liefert Sitzungsbeginn und -ende. Für fallbezogene
Berliner WP20-Fristen fehlt darin ein Feld.
[Amtskalender Berlin](https://www.parlament-berlin.de/dokumente/open-data)

Die Brandenburger Wochenmeldung 50253 belegt den angekündigten Beginn des
Hauptausschusses am 07.10.2026 um 11:00 Uhr Berliner Zeit mit eigener
Terminseite. Der amtliche Tagesordnungsentwurf 45272 belegt für TOP 3 und
Drucksache 8/2624 die Fristbitte für Änderungsanträge zum 05.06.2026.
Die Zeile enthält keine nachgewiesene Fristuhrzeit. Die abgegrenzte Sitzungszeit
wird als solche behandelt. Drucksache und Terminseite müssen im selben
sichtbaren Vorgang bestätigt sein. Eine neuere bestätigte Leere hebt die alte
Fristbitte auf. [Original 45272](https://www.landtag.brandenburg.de/de/termine/sitzung_des_ausschusses_fuer_wissenschaft_forschung_und_kultur/45272)

Für denselben Vorgang belegt Zeile 30 des amtlichen Verzeichnisses den
Gesetzesbeschluss vom 17.06.2026 und bindet ihn an die amtlichen Links zur
Vorlage 8/2624 und Beschlussempfehlung 8/2983. Die Ausgabe verwendet nur
die im eigenen Vorgang belegten Dokumente. Die Fristbitte im Entwurf, der
Sitzungstermin und der tatsächliche Beschluss erscheinen getrennt.
Der native Rücklesetest bestätigt die neuere Fassung auch bei Wechsel zwischen
amtlichen URL-Varianten derselben Verzeichnisseite. Wenn die vollständige
Belegmenge den Lesegrenzwert überschreitet, bleibt die Ausgabe dieses Vorgangs
gesperrt. Andere Vorgänge behalten ihre Belege.
[Amtliches Beschlussverzeichnis](https://www.landtag.brandenburg.de/de/parlament/plenum_und_gesetze/beschlossene_gesetze/beschlossene_gesetze_der_8._wahlperiode/39257?skip=12)

Der [lokale Fakteneingang](../../lib/helmut/landesfakten-abruf.js) nutzt den
vorhandenen Crawler im geschützten OP-03-Prüfstand. Er verarbeitet ausdrücklich
gebundene, bereits erfasste Originalantworten ohne eigenen Netztransport.
Die native Abnahme führt die Faktenzeilen über Dedup und den regulären
Rohdokumentspeicher bis zur mandatsgebundenen Kundenausgabe. Ein freigegebener
Serienabruf der betroffenen Landeswege bleibt ein eigener Betriebsnachweis.

Die Artikel- und PDF-Texte werden über diese Faktenwege nicht übernommen.
WT3 bestätigte den zulässigen Rahmen getrennt vom jeweiligen Abruf.
Die Verknüpfung des konkreten PARDOK-WP20-XML mit den Lizenzbedingungen
bleibt für eine weitergehende Textnutzung gesondert nachzuweisen. Der
Brandenburger WP8-Export bleibt für automatischen Abruf gesperrt. Die
amtlichen HTML-/RSS-Fakten und Originale sind getrennt zu behandeln.
[Berliner Abrufregeln](https://www.parlament-berlin.de/robots.txt) sperren
`/opendata/`; die beiden Kalender-XML liegen außerhalb dieses Pfads.
[Rechtebelege WT3](https://github.com/ernisch/helmut-pilot/issues/1635#issuecomment-7641731162)
[Ausgabepfad](../../lib/helmut/parlamentsbelege-produkt.js) ·
[Offline- und Browsertest](../../scripts/parlamentsbelege-produkt-test.js)

## Regulärer Abruf und Kundenausgabe

Die gemeinsame lokale Abnahme führt vier Bundestags-, vier Berliner und zwei
Brandenburger Konstellationen durch Resolver, Auftragsplanung, Morgenpaket
und Kundenausgabe. Alle zehn liefern eine Teilfassung mit den jeweils belegten
Fundstellen. In keiner Konstellation ist die fachliche Versorgung vollständig.
Eine bloße Fundstelle erzeugt weder einen Radareintrag noch einen Büroentwurf.
[Abnahmesuite](../../scripts/quellen-mandatskonstellationen-test.js)

Zwei Berliner Kalender-XML und die erste Seite des Brandenburger
Beschlussverzeichnisses sind als pausierte Katalogwege angelegt. Im lokalen
Worker-Test teilen sich mehrere Berliner Mandate je Kalender einen Abruf.
Bestätigte Faktenstände werden datensparsam abgelegt und quittiert. Der
Brandenburger Kundenpfad kann die neueste Verzeichnisfassung auf eine im eigenen
Vorgang belegte Drucksache beziehen. Die Verzeichnisdaten bestehen aus amtlichen
öffentlichen Fakten und Originalverweisen. Änderungen der Fassung können einen
bisher angezeigten Beschlussstand zurücknehmen.
[Berliner Plenarkalender](https://www.parlament-berlin.de/appointments_plen_utf8.xml) ·
[Berliner Ausschusskalender](https://www.parlament-berlin.de/appointments_com_utf8.xml) ·
[Brandenburger Verzeichnis](https://www.landtag.brandenburg.de/de/parlament/plenum_und_gesetze/beschlossene_gesetze/beschlossene_gesetze_der_8._wahlperiode/39257)

Beim Brandenburger Landtag antworteten die geprüften amtlichen RSS-Wege. Der
Abruf von `/robots.txt` auf demselben Host lieferte eine HTML-Fehlerseite. Der
reguläre Faktenabruf hält daher vor dem Original an. Der amtliche WP8-Export
liegt auf einem anderen Host mit ausdrücklicher Abrufsperre. Berlin hat weiter
eine Lücke bei regelmäßig abrufbaren Vorgängen, Beratungsständen und Fristen.
Die Parteipakete bleiben bei offenen Nutzungsrechten auf die belegten amtlichen
Fakten und Originalverweise begrenzt. [Brandenburger RSS-Übersicht](https://www.landtag.brandenburg.de/de/rss-infodienste/12411) ·
[Rechtebelege WT3](https://github.com/ernisch/helmut-pilot/issues/1635#issuecomment-7641731162)

`regional-berlin` und `regional-brandenburg` verwenden denselben Resolver wie die
bisherigen Regionalpakete. Direktmandate erhalten die bestätigte amtliche
Gebietszuordnung. Listenmandate verwenden die ausdrücklich gewählte Region.
Widersprüche bleiben sichtbar. Die Automatik der Regionalpakete bleibt blockiert.
Die geprüften BVV-Sitzungsdienste sperren automatischen Abruf. Zwei offene
Datensätze zu Berliner Bezirksamtsbeschlüssen belegen einen Archivpfad. Die
geprüften Stände vom 17.09.2026 und 16.11.2026 decken keine laufende
BVV-Versorgung ab. [Abrufregeln BVV Mitte](https://www.sitzungsdienst-mitte.de/robots.txt) ·
[Treptow-Köpenick](https://daten.berlin.de/datensaetze/simple_search_wwwberlindebatreptowkoepenickpolitikundverwaltungbezirksamtbeschluessesimplesearch) ·
[Steglitz-Zehlendorf](https://daten.berlin.de/datensaetze/simple_search_wwwberlindebasteglitzzehle_fad5eadf6ae893ce539a41e9a8a585d5_rsichtderbeschluesse)

## Ergänzende amtliche Originale und Zugangsvoraussetzungen

- **Bund.** Die Kundenausgabe zeigt je eindeutig gebundener DIP-Drucksache die
  amtlich genannten einbringenden Fraktionen, die Drucksachennummer und den
  DIP-Hinweis. Das gilt auch bei gemeinsam eingebrachten Drucksachen. Der
  OP-03-Leser prüft die tatsächliche Entscheidung des aktiven Mandats und die
  verknüpfte Originalfassung. Er zeigt zu einer solchen Drucksache den
  gespeicherten amtlichen Beratungsstand und gebundene Verfahrensschritte
  mit amtlichen Protokollfundstellen. Das gilt auch bei Dokumenten ohne
  Fraktionseinbringer. Ein unbestätigter jüngerer Stand unterdrückt die
  ältere Verfahrensanzeige. Der Abruf bleibt beim bestehenden DIP-Worker.
  Ein eigenständiges Plenarprotokollarchiv ist damit noch nicht abgenommen.
  Eigene Parteistellungnahmen brauchen weiter den
  je Herausgeber belegten Abruf- und Nutzungsweg.
  [DIP-Schnittstelle](https://search.dip.bundestag.de/api/v1/swagger-ui/)
- **Berlin.** Der vorhandene PARDOK-Dispatch fragt im lokalen Prüfpfad die 20.
  Wahlperiode und belegte Metadaten ab. Der Herausgeber hat den individuellen
  Schlüssel am 02.12.2026 erteilt. Die lokale Ablage im macOS-Schlüsselbund
  wurde am 12.12.2026 bestätigt. Der begrenzte authentifizierte Abruf lieferte
  bis zur Zeitgrenze keine bestätigte Antwort. Für die Abnahme fehlen
  weiter ein echter Metadatenstand und die mandatsgebundene Projektion samt
  Attribution für genau diesen Datenweg.
  [Antragsnachweis](../betrieb/berlin-pardok-apikey-anfrage-20261130.md) ·
  [API-Vertrag](https://pardok.parlament-berlin.de/api/v1/openapi.json)
- **Brandenburg.** Für eine verknüpfte Drucksache kann die Kundenausgabe zusätzlich
  eine aus derselben amtlichen Verzeichniszeile bestätigte Verkündung mit Datum
  und Fundstellennummer zeigen. Fristbitte, Beschluss und Verkündung sind getrennt.
  Ein Inkrafttreten erfordert einen eigenen Originalbeleg.
  [Amtliches Beschlussverzeichnis](https://www.landtag.brandenburg.de/de/parlament/plenum_und_gesetze/beschlossene_gesetze/beschlossene_gesetze_der_8._wahlperiode/39257?skip=12)
- **Region Berlin.** Die amtliche JSON-Jahresliste Treptow-Köpenick belegt lokal
  20 von 99 Einträgen mit Beschlussnummer, Sitzungstag und Einzeloriginal. Der
  Katalogstand 17.09.2026 begrenzt den Nachweis auf Bezirksamtsbeschlüsse im
  Archiv. Laufende BVV-Beratungen und Fristen bleiben offen.
  [Amtlicher Datensatz mit Lizenz](https://daten.berlin.de/datensaetze/simple_search_wwwberlindebatreptowkoepenickpolitikundverwaltungbezirksamtbeschluessesimplesearch)

### Endgültiges Ergebnis der namentlichen Bundestagsabstimmung

Für die EEG-Abstimmung in der 115. Sitzung am 10.12.2026 liefert das
endgültige Original 578 abgegebene Stimmen, davon 307 Ja, 194 Nein und
77 Enthaltungen. Der Beleg gehört zu 21/7867, 21/8298 und 21/9691 Buchstabe a.
Die redaktionelle Einleitung nennt abweichend 308 Ja-Stimmen und
78 Enthaltungen. Für die
Zahlen gilt das gesonderte amtliche Ergebnis. [Ergebnis-PDF](https://www.bundestag.de/resource/blob/1244202/20261210_1.pdf) ·
[Bundestagsbericht](https://www.bundestag.de/dokumente/textarchiv/2026/kw50-de-energiepolitik-1243970)

Der [lokale Originalprüfer](../../scripts/bundestag-abstimmungsnachweis.js)
liest nur die Ergebnisseite über den bestehenden PDF-Adapter. Er
bestätigt Originalhash, Datum, Nummer, Drucksachenbezug und Stimmensummen
und gibt ausschließlich strukturierte Angaben mit Originalverweis aus.
Er wird mit `node scripts/lokal.js -- node scripts/bundestag-abstimmungsnachweis.js`
und den Argumenten PDF-Datei, Originaladresse und erwartetem SHA-256 aufgerufen.
Der bestätigte SHA-256 dieses Originals lautet
`5893a3fe054c79209b5d2e6196c33abee994487be7f8e13808b0550d5b66cb1d`.
Die automatische Aufnahme in die Kundenausgabe braucht noch einen belegten
Serienweg und die Bindung an den jeweils sichtbaren Mandatsvorgang.

## Lokale Prüfung am Stand `cd554f58`

Alle Befehle liefen über `scripts/lokal.js`. Die Simulation hat keine Netzanfrage, Zustellung oder fachliche Morgenausgabe ausgeführt.

| Prüfung | Beobachtung |
| --- | --- |
| `fach-parteiquellen-test.js` | PASS. Zuordnungen und Schutzgrenzen des vorhandenen Quellcodes. |
| `parlamentszusammensetzung-test.js` | 65 PASS, 0 FAIL. Bestehende Sollmengen und Ausnahmen. |
| `abdeckungspruefung-test.js` | 33 PASS, 0 FAIL. Unter anderem Rechte- und Originalnachweis. |
| `profilpaket-berlin-brandenburg-test.js` | 59 PASS, 0 FAIL. Formale Prüfung des vorhandenen deaktivierten Importpakets. |
| `paketzuweisung-nachweis-test.js` | 139 PASS, 8 FAIL. Sechs Erwartungen zu fehlenden Modulen für Sachsen/Bayern sowie die Beschränkung auf acht Paketkeys und zwei Landesmodule passen nicht mehr zum Katalog. Der Altfall eines Linke-Landesmandats in Brandenburg ist für die Dezemberabnahme ungeeignet. |
| Kleine Resolver-Simulation | Vier Bundesszenarien mit zutreffendem Parteipaket, aber ohne Berliner Regionalpaket. Vier Berliner und zwei Brandenburger Landesfälle mit erwarteter Basiszuordnung und im Seed ohne vollständige Basispaketversorgung. Nur der Berliner Linke-Fall hat ein lokales Parteipaket. Jede lokal erzeugte Namenssuche verwendet den vollständigen Namen ihres Profils. Bei leeren Wahlkreisfeldern nur die eingetragene Region in der Regionalsuche. |

Der gezielte aktuelle Paketzuweisungsnachweis bestand 151/151. Er prüft die
vorbereiteten Landesmodule, unbekannte Länder, die Berliner Fraktionsbindung
und den Brandenburger Sollbestand. Der vorausgehende Befund bleibt oben
dokumentiert. Die parlamentarische Produktsuite bestand 31/31, die Berliner und
Brandenburger Kundenansichten zusätzlich in Chromium bei 390 und 1280 Pixeln.

## Erweitern und abnehmen

1. **Sollmenge und Katalog pflegen.** Im bestehenden Parlamentsdatensatz Wahlperiode, Partei, Fraktion oder Gruppe und amtliche Gültigkeit ergänzen. Profile mit bestätigter Ebene, Ausschuss und Stellvertretung, Ressort sowie getrennten Angaben zu Wahlkreis, Listenmandat und regionalem Bezug konfigurieren. Ein lokales Paket aus vorhandenen Paket- und Abrufdefinitionen ableiten. Quellen für Landesverband und Fraktion über eigene Herausgeber- und Wegkennungen zuordnen. Weitere Adapter sind nur für Formate erforderlich, die vorhandene Reader nicht verarbeiten.
2. **Jeden konkreten Weg vorbelegen und prüfen.** Originaladresse, Herausgeberrolle, Datum, Format, Freigabe für den konkreten Nutzungsumfang und Attribution nachweisen. Bis dahin den Weg vorbereitet oder pausiert halten. Für Berlin vorhandene PARDOK-/LPD- und für Brandenburg amtliche RSS-Wege nutzen, soweit ihr bestimmter Dokumenttyp und die Freigabe belegt sind. Dieselbe öffentliche Quelle im gemeinsamen Katalog einmal erfassen und mandatsbezogen auswerten. Geeignete lokale/regionaljournalistische Quellen mit ausdrücklicher Gebietszuordnung ergänzen.
3. **Im bestehenden Produktweg abnehmen.** Je vier synthetische Bund- und Berlin-Fälle sowie für Brandenburg SPD und CDU im isolierten Prüfstand konfigurieren. Mindestens einen Direkt- und einen Listenfall abdecken. Normale Anlage, Quellenplan und Ausgaben für Lage, Radar, Briefing und Büro durchlaufen. Pflichtbelege, passende Originale, pünktliche Ausgabe und Zuordnungsänderung nach bestätigtem Profilwechsel nachweisen. Die bestehende Profilbindung und die Abdeckungsprüfung wiederverwenden. Einen Dreitageslauf nur für zeitliche Wiederherstellung oder geteilte Ressourcen verwenden. Bei relevanten Lücken zeigt die Verwaltung den fehlenden Nachweis und das neue Mandat bleibt inaktiv. Eine geteilte Quelle und getrennte Ergebnisse für zwei Mandate mit unverändertem Bestandslauf nachweisen.
4. **Freigabe und Rückweg vorbereiten.** Vor Integration exakten Diff, beide Pflichtchecks, unabhängige Prüfung und Pilotregression belegen. Echte Aktivierung erst mit OP 03, Fach- und Rechtebelegen sowie konkreten Freigaben. Vorwerte der betroffenen vorhandenen Paket-, Weg- und Modulbindungen sichern und die Umkehr im isolierten Prüfstand verifizieren. Bei einer Störung nur die zusätzlich freigegebene Bindung über ihren geprüften Rückweg zurücknehmen, den Bestandsplan erneut lesen und den ursprünglichen Fehlerbeleg erhalten.
