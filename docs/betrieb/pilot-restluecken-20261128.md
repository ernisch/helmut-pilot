# Pflichtversorgung: verbliebene Ursachen und begrenzte Korrekturen

## Tatsächlicher Ausgangsstand am28.11.

Die gespeicherte07:20-Ausgabe war vor07:30 über den normalen Kundenleser
verfügbar, aber ausdrücklich teilweise: Pflichtversorgung9/12, Abrufabdeckung43/52,
fehlender belegter Tagesanlass. Die heutige Morgenabnahme bleibt gescheitert.
Das49erModellaufkommen bei der Morgenkontrolle erklärt diese Pflichtlücken
nicht durch Tagesbudgeterschöpfung; der Zähler erreichte erst später100/100.

Nach der freigegebenen einmaligen Wiederaufnahme um14:00Berlin ist der
blockierte Quellenauftrag erledigt. Reguläre Hetzner-Folgeläufe um14:15,14:30
und14:45 sind auf02a74e69 gespeichert und vollständig bilanziert, ohne
Leaseverlust. Das ist ein Wiederanlaufnachweis, keine vollständige Kundenabnahme.

## Erneuter Datenbankausfall beim Wiederaufnahmelauf

PR1366 ist auf `4c25df17` ausgerollt. Der einmal freigegebene Politico-Lauf
vom28Nov16:45Berlin hat den Zielauftrag im zweiten Versuch leasefrei erledigt.
Die hashgeprüfte Hostantwort belegt80reservierte Aufträge:9erledigt,
38zur Wiederholung vorgesehen,30zurückgestellt und3endgültig fehlgeschlagen;
kein Leaseverlust. Die30Vertagungen betreffen11Anbietergrenzen vor Abruf
und19übersprungene Analysen. Das ist keine vollständige Versorgung.

Der Laufabschluss scheiterte mitHTTP521; auch der Lesespiegel mit94gesammelten
Einträgen wurde nicht bestätigt. Die kanonische Ablage blieb laut nativer
Fehlermeldung unberührt. Daraus folgt weder ein Verlust kanonischer Inhalte
noch ein erfolgreicher Spiegel. Relational bleibt die Laufzeile `running`
mit unbekannter Endzeit und unbekannten Zählern. Kein Quellenfreigabe-Replay.

PostgreSQL begann um16:49:18Berlin erneut, nach einem weiteren Start um15:46:37Berlin.
Zwei Prozessquittungs-POSTs um16:49:17 und16:49:32Berlin erhielten521;
57P03/PGRST002/08006 bestätigen die Verbindungsunterbrechung. Der Auslöser
bleibt ohne Compute-/Kernel-/Restart-Audit offen; kein OOM- oder Lastbeleg.
Die sieben aktualisierten terminalen Zeilen sind nicht sieben neue Fehlschläge:
vier wurden nur erneut beobachtet. Neu abgeschlossen wurden eine alte
Budgetwartefrist und zwei Diagnosejobs zu Versionskonflikten. Zwei historische
Table-Aufträge mit Profilbindungsfehler bzw. Budgetwartefrist haben allerdings
heute erneut belegten Abrufbedarf; passende fertige Analysen fehlen. Sie sind
keine irrelevanten Altlasten und brauchen einen frisch abgesicherten Reparaturweg.
Für die zwei Versionskonflikte fehlt eine heutige positive Zielbindung.

Das konkrete GO für Politico, zwei Regierungsfassungen und den bedingten
EU29-Fall liegt vor. Nach dem technischen UNKNOWN wurden Folgeaktionen
gestoppt; bereits verbrauchte Einmalrechte und Reserven bleiben erhalten.
100Hetzner-Aufrufe sind ausgeschöpft. Die28Nov-Morgenabnahme bleibt FAILED.
Der lokale Folgefix erhält die genaue Abschlusszeile bei Speicherfehlern und
bestätigt unklare Schreibantworten nur bei exakt passendem persistiertem Beleg.
Er führt keinen zweiten Schreib- oder Quellenaufruf aus und ersetzt weder
den fehlenden aktuellen Laufabschluss noch eine Produktionsabnahme.

## Lokale Fortsetzung am28.11.

PR1368 wurde um18:48Berlin auf `e982612f` gemergt: beide Pflichtchecks am
Integrationskopf `c1d766fb` erfolgreich, unabhaengiger Review PASS. Runtime und
53erNachweis blieben bytegleich; nur aktueller main und zwei Berliner Zeitzeilen
wurden integriert. Vercel und ab19:10Berlin auch Hetzner bestaetigen `e982612f`;
die main-CI ist gruen. Der Worker wurde regulaer aktualisiert, nicht manuell gestartet.

Alle1407Uebergabedateien sind hashgleich. Der lokale main wurde nach Abgleich
aller206unveraenderten, bereits verschluesselt gesicherten Zusatzdateien sicher
nachgezogen. Historische Originale und laufende lokale Prozesse blieben erhalten.

Der erste BReg-Vorflug von18:43Berlin lief ohne Schreibversuch ab. Nach der
ausdruecklichen Betreiberentscheidung um19:03Berlin durfte eine frische
maschinelle Bindung ausgefertigt werden; das menschliche Original-GO von16:19
bleibt unveraendert. Beide SQL-Kerne und alle Guards blieben bytegleich.
Die Mac-Pfadzuordnung des privaten Transports ist unabhaengig geprueft,3/3PASS.
Die neue native Vorschau und der JS-Pruefer bestaetigten um19:11Berlin den
110Raw/8KO/155Links-Vorbestand. Direkter Worker-GET und normaler Vercel-KundenGET
waren200; beide Codes `e982612f`, Migrationsledger und1/30USD/100/0/16 gebunden.
Die gemeinsame GIZ-Ausgabepolicy wurde am KundenGET belegt; eine lokale
Worker-Policy wurde weder behauptet noch eingerichtet.

Genau ein Freigabeversuch aktivierte um19:15:33Berlin103unveraenderliche Archive,
155Fassungsbindungen und zwei Rawpromotionen. Die Nachkontrolle um19:16:43Berlin
bestaetigt alle103/155/2exakt gegen die persistierte Einmalquittung. Die acht
historischen KO-Ansichten, Jobs/CAS, Rechte und Geldbuch blieben nativ unveraendert;
Kostenbuchhash `9bc11b14...` gleich, global100,0aktiveJobs. Kein Modell-/Quellenstart.
Der permanente lokale Einmalversuchsmarker und das Original-GO bleiben erhalten.
Der alte verwaiste Adminlauf steht weiterhin `running`/NULL: kein Altabschlussreplay.

Der Cronzugang ist im macOS-Schluesselbund gespeichert und bytegleich
zurueckgelesen; sein lesender GET liefert200. [Zugangsnachweis](mac-arbeitsablauf-20261128.md).
Der normale KundenGET nach der Korrektur um19:20Berlin liefert65Meldungen,
weiterhin teilweise und ohne verbotene GIZ-Mischfassung. Er liest die gespeicherte
07:20-Ausgabe; keine nachtraegliche Heilung der Morgenfrist und kein Voll-PASS.
Der englische Supabase-Supporttext wurde nach ausdruecklichem Betreiber-GO
ueber das offizielle Formular versandt; die Eingangsantwort bestaetigt Ticket
`SU-573198`. Kategorie Database unresponsive, Schwere Normal/System impaired,
zusaetzlicher menschlicher/AI-Projektzugriff ausgeschaltet. Keine Betriebs- oder
Kostenmassnahme beauftragt. Der Text entspricht dem verlinkten
[Supportleitfaden](https://supabase.com/docs/guides/troubleshooting/formatting-support-requests-for-faster-resolution-616717.md).
Das Dashboard zeigt fuer15:38–16:52Berlin eine SEVERE-Speichercommitmentwarnung;
mehrere Detailgrafiken laden nicht. Das beweist keinen OOM-Ausloeser.
Ursache der beiden Datenbankstarts und alter Laufabschluss bleiben UNKNOWN.

## Weitere gezielte Fehlerpruefung am28.11.

Ein bestaetigter Revisionskonflikt konnte bei `recordPipelineError` den eigenen
technischen Fehlerbeleg oder eine Dedup-Zaehlungerhoehung verlieren: der direkte
Lesen-/Schreiben-Pfad gab danach nurNULL zurueck. Bei parallelen Sammlern wurde
ausserdem der boolesche Rekursionsschutz durch den ersten fertigen Aufruf zu frueh
aufgehoben. Vier gezielte Konfliktfaelle bestaetigten am Altcode1PASS/3FAIL.

Der enge Fix verwendet fuer diese Fehlerliste den vorhandenen `mutateAuthStore`-
Pfad und haelt den Schutz mit einem Zaehler bis zum letzten aktiven Sammler.
Nur bestaetigte Revisionskonflikte lesen frisch und wiederholen die Mutation;
unklare Schreibausgaenge bleibenNULL ohne zweiten Schreibversuch. Einmal erzeugte
Ereignismetadaten, Fingerprint, Redaktion und500erRingpuffer bleiben erhalten.
Ein spaeteres Peer-Zeitpaar bleibt bei der Aufnahme eines aelteren Ereignisses
erhalten; auch dieser Gegenfall scheiterte vor der engen Zeitkorrektur.
Kein Zusammenhang mit OOM/Neustarts und keine geringere Blobleselast behauptet.

Die fuenf Regressionen liegen in der aktiven bestehenden Feldpatchsuite:
17/17PASS. Der unveraenderte Datenschutz-/Dedup-Collector besteht21/21.
Alle lokalen Laeufe ueber `scripts/lokal.js`; keine500erMengengruppen oder
pauschale lokale Pflicht-CI-Doppelpruefung. Die archivierte CAS-Testdatei ist
wieder bytegleich; Runner und Auswahl bleiben unveraendert. PR1373 wurde am28Nov
um20:48Berlin auf `20e4e846` gemergt: unabhaengiger Review am Kopf `f8fa92b8`,
beide PR-/Main-Pflichtchecks erfolgreich. Die neue aktive Suite ist auch im
CI-Log alsPASS belegt. Vercel istREADY; normaler KundenGET um20:50Berlin200,
65Meldungen aus demselben gespeicherten Teilpaket. Das regulaere Hetznerfenster
hat `20e4e846` uebernommen: um21:10:54Berlin laufend/bereit, `RestartCount=0`,
Storage-Dateihash `b0dd25e3...` exakt am geprueften Kopf. Worker-ENV-Datei,
Geldvertrag1/30USD, Aufrufdeckel120 und Originalgrenze16 sind unveraendert.
Die native Nachlese um21:11Berlin bestaetigt Kostenbuchhash `9bc11b14...`,
sieben UNKNOWN ueber1,484USD, global100 und0aktiveJobs; PostgreSQL weiterhin
seit dem beauftragten20:04:58-Neustart. Alter Adminlauf bleibt `running`/NULL.
Kein Fehlerereignis wurde in Production kuenstlich erzeugt und kein alter Lauf
wiederholt. Die vollstaendige Morgenabnahme bleibt offen.

Die rein lesende Bestandspruefung trennt Altbestand und heutige Fehler. Der alte
UNKNOWN-Stopp ist korrekt; um20:15Berlin wurde kein neuer Quellenlauf gestartet.
Der alte Beleg allein sperrt den neuen UTC-Tag ab29Nov01:00Berlin nicht.
Ein latenter101-Zeilen-Leserengpass ist aktuell nicht belegt: um20:24Berlin
haben alle1855faelligen wartenden Analyse- und24Quellenjobs freie Versuche.
Es wird daraus keine vorsorgliche Queue- oder Schutzwachen-Aenderung abgeleitet.

Der Plenumauftrag scheiterte um01:03Berlin nach3/3Versuchen mit
`bundestag-termine-dokumentliste-leer`. Die aktuelle
[amtliche Tagesordnungsseite](https://www.bundestag.de/parlament/plenum/tagesordnungen)
ist200; der vorhandene Parser liest offline genau einen zulaessigen PDF-Link.
Der damalige Fehler ist damit nicht aktuell reproduziert. Keine alte Jobzeile
oder Frist wurde zurueckgesetzt; eine lesbare heutige Liste heilt keinen alten
Lauf und ist kein vollstaendiger Kundenversorgungsnachweis.

## Kapazitaet und Supabase-Kostenschutz am28.11.

Nach dem ausdruecklichen GO fuer gezielte Kapazitaetsanpassung wurde die aktuelle
Last rein lesend geprueft. Um20:01Berlin bestanden0aktiveJobs/Locks/Slots und
nur5Clientbackends bei60moeglichen Verbindungen. Die Abfragestatistik beginnt
erst nach dem Neustart um16:49Berlin. Ihr teuerster Eintrag mit3Aufrufen,
32,56Sekunden Gesamtzeit und rund363MiB temporaeren Schreibdaten ist serverseitig
als BReg-DO/Snapshot erkannt; kein Beweis fuer einen regulaeren App-Engpass oder
die vorherige Neustartursache. Der Auth-JSON misst6.495.029Bytes, gespeichert
1.372.982Bytes; eine19MB-Behauptung ist nicht belegt. INFO-Indexhinweise fuehrten
zu keiner pauschalen Migration, Pooler- oder Abfrageparameter-Aenderung.

Genau ein bestaetigter Dashboardwechsel Micro1GB→Small2GB fuehrte zum erwarteten
Projektneustart um20:04:58Berlin. Um20:05Berlin: Small aktiv, ACTIVE_HEALTHY,
SQL lesbar und normaler KundenGET200 mit65Meldungen, weiter teilweise.
Die tierabhaengigen Standardwerte sind jetzt90Verbindungen und512MB shared_buffers.
Disk2GB/GP3, IOPS3000 und Throughput125 blieben erhalten. Kosten:0,01344→0,0206USD
je Stunde; angezeigte Monatsdifferenz5,15USD zuzueglich anwendbarer Steuern.
Unabhaengiger Sol/xhigh-Review PASS. Der beauftragte Neustart ist keine weitere
ungeklaerte Stoerung; Ursache der zwei frueheren Starts bleibt bei TicketSU-573198 offen.

Um20:10:47Berlin wurde ausschliesslich `HELMUT_MAX_LLM_CALLS_PER_DAY=100` auf120
gesetzt und der regulaere Worker mit derselben Image-ID/Commit `2e39da61` neu
erstellt. Vorher0Jobs/Locks/Slots, Datei-/Container-/Imagevorwerte gebunden,
gegen bestehende Deploysperre serialisiert; verschluesselte ENV-Sicherung
zurueckgelesen. Nativer lesender Kostenabgleich bestaetigte vorab sieben bereits
ungeklaerte Bindungen ueber1,484USD und0moegliche Abrechnungen. Alle anderen
Container-ENV-Werte sind exakt gleich; Worker meldet bereit. Um20:11Berlin:
Kostenbuchhash `9bc11b14...` unveraendert,0aktiveJobs, globaler Tageszaehler100,
sieben UNKNOWN unveraendert. Kein Zaehlerreset, `--once` oder manueller Modellstart.
Operator-Syntax und unabhaengiger Delta-Review PASS; reine ENV-Aenderung ohne
Runtimecode, deshalb keine Code-/DB-/Browser-Vollsuite wiederholt.

Die drei Grenzen bleiben getrennt: maximal120Aufrufreservierungen,16Originale
und1USD/UTC-Tag/30USDgesamt. Das Geldgate reserviert bei3000Ausgabetokens jeweils
0,212USD vorab. Mehr erlaubte Aufrufe garantieren weder20weitere Analysen noch
eine vollstaendige Ausgabe. Historische100-gebundene Einmaloperatoren bleiben
unveraendert; insbesondere EU29 hat weiterhin seine eigene `globalUsed<100`-Wache.

Der Betreiber begrenzt kuenftige Supabase-Rechnungen auf ungefaehr50EUR monatlich
einschliesslich Steuern, ausschliesslich Supabase. Die offizielle Billing-UI
bestaetigt den bereits eingeschalteten Spend Cap; er bleibt an. In dieser
Organisation ist genau ein Projekt sichtbar. Die um21:06Berlin frisch gelesene
Prognose fuer den6.Dezember lautet30,79USD inklusive4,92USD angezeigter Steuer;
Spend Cap weiterhin an. Neue Add-ons koennen dort bis zu einer Stunde fehlen.
Eine vollstaendige Small-Einzelaufstellung wurde nicht abgeleitet. Bei einem
Projekt liegen Pro25USD plus Small rund15USD
abzueglich10USD Compute-Gutschrift regulaer bei rund30USD vor Steuern.
[Compute-Abrechnung](https://supabase.com/docs/guides/platform/manage-your-usage/compute).

Der [Spend Cap](https://supabase.com/docs/guides/platform/cost-control) deckt
benannte Verbrauchsarten, aber weder Compute noch bestimmte Add-ons. Er bietet
keinen frei einstellbaren50EUR-Rechnungshardcap. Die verbindliche
[Kostenregel](../../AGENTS.md#supabase-kostengrenze-vom-28112026) sperrt deshalb
weitere kostensteigernde Aktionen bei unbekanntem oder drohend ueber50EUR
liegendem Betrag; keine groesseren Instanzen, neuen kostenpflichtigen Projekte,
Branches oder Add-ons aus allgemeinem Fortsetzungs-GO ableiten. Diese Regel und
der aktive Spend Cap sind keine garantierte Euro-Endrechnung und keine
automatische Betriebsabschaltung. Anbieterabrechnung und Wechselkurs bleiben
zu beruecksichtigen. Keine zusaetzliche Infrastruktur oder neue Kostenautomatik.

## Enger Table-Herausgebername

Das belegte Paar unterscheidet `Table.Media` und `Table.Briefings` bei gleicher
ID, direkter table.media-Adresse, Canonical, vollstaendigem Titel und
Publikationszeit. Die [Nutzungsbedingungen, Abschnitt1.1](https://table.media/allgemeine-nutzungsbedingungen)
und das [Impressum](https://table.media/impressum) belegen die Herausgeberidentitaet.
Nur diese host- und quellengebundene Namenspaarung ergaenzt den bestehenden Leser.
Beide textlosen Fassungen bleiben ohne Originalinhalt; Rechte, historische
Versionen und kanonische Zeilen bleiben unveraendert. Der gezielte Altcodefall
reproduziert den Fehler; die bestehende Fachsuite besteht14/14 inklusive beider
Aliasrichtungen und Gegenfaellen. Das ist weder ein Text-/KI-Erfolg noch eine
Reparatur terminaler Jobs. Haufe braucht weiterhin den konkreten Versionsbeleg.

PR1370 wurde um19:17Berlin auf `2e39da61` gemergt:14/14gezielte Fachgruppen,
unabhaengiger Review und beide Pflichtchecks am Kopf `1e35f857` erfolgreich.
Vercel bestaetigt `2e39da61` READY; der normale KundenGET bleibt200.
Beide main-Pflichtchecks sind erfolgreich. Das Workerjournal bestaetigt am28Nov
um19:40:17Berlin `2e39da61` bereit; lesend um19:40:21Berlin nachgeprueft.
Die bestehende Updateautomatik wurde verwendet, kein manueller Quellenstart.

Die zwei anderen positiv gebundenen Table-Altjobs bleiben terminal3/3 und ihre
Fassungen textlos. Ein neuer Tagesplan aendert die versionengebundene Idempotenz
nicht. Ohne echte zulaessige Textneufassung oder gesonderten geprueften
Wiederaufnahmeweg entsteht daraus kein neuer Analyseversuch. Fehlende KO-Links
beweisen keine CAS-Abwesenheit; kein passender Altoperator wurde umgedeutet.

## Endlicher negativer Abschluss entfallener Altaufträge

Ein frischer Originalbefund zeigt469Quellenjobs mit erster Fälligkeit11.–19Nov,
die trotz fehlender heutiger Abrufbindung immer wieder um24Stunden verschoben
wurden. Die native Vertagung gab den Versuch zurück. Damit war ihr Lebenszyklus
unbegrenzt, obwohl die vorgelagerte Rechteprüfung den Abruf korrekt verhinderte.

Nur ein vollständig gebundener, abgeschlossener heutiger UTC-Tagesplan darf
nun einen permanenten negativen Ausgang `quellenbedarf-entfallen` begründen.
Der unveränderte native Claim-/Finish-Pfad verbraucht die vorhandenen Versuche
bis zur bestehenden Obergrenze. Kein Erfolg, Abrufbeleg, Löschen oder Zählerreset.
Ein neuer Tagesbedarf erhält weiterhin einen eigenen regulären Fensterschlüssel.

Fehlende, offene, fremde, beschädigte oder widersprüchliche Pläne bleiben vertagt.
Planlesefehler behalten ihren bereinigten Erstfehler. Frist und UTC-Tag werden
vor dem negativen Abschluss erneut geprüft. Bestehende positive Identitäts- und
Google-Feed-Bindungen bleiben erhalten. Es gibt keine pauschale Mutation der469Zeilen;
die Korrektur greift bei deren regulärer Übernahme.

## Zwei weitere belegte Metadatenvarianten

Die neue Bilanz seit der Wiederaufnahme zeigt zwei weitere enge Leserfehler:
RND/RND.de sowie OSTHESSEN|NEWS/Osthessen|News mit dem jeweils zugehörigen
Titelsuffix. In den gespeicherten Originalpaaren stimmen direkte Artikeladresse,
kanonische Adresse, Titelrumpf und exakte Publikationszeit überein. Nur diese
hostgebundenen Paare werden im bestehenden Leser ergänzt. Andere Titel,
Zeitpunkte, IDs, Hosts und Zugriffsarten bleiben gesperrt; die kanonische
Persistenz erhält keine zusätzliche Schreibfreigabe. Beide Originalpaare sind
textlos. Ihre Metadatenäquivalenz erzeugt keinen Artikeltext oder KI-Erfolg.
Die betroffene bestehende Suite besteht14/14; beide Originalpaare scheitern vor
der Korrektur und sind danach ausschließlich als Metadaten lesbar.

## Zwei aktuelle amtliche Regierungsfassungen

Die14RohIDs ohne Analyseverweis in zwei Morgenquittungen sind keine14fehlenden
aktuellen Analysen. Neun sind bekannte Archivkennungen ohne belegte aktuelle
Analysepflicht. Für unbeobachtete neuere Fassungen wird daraus nichts abgeleitet.
Drei weitere sind aktuelle HIB-Fassungen; der dafür erforderliche enge Leserfix
ist bereits in02a74e69 enthalten und wird nicht erneut implementiert.

Zwei amtliche Regierungsfassungen sind tatsächlich aktuell und fachlich verändert:
„Zuckergetränkesteuer soll Gesundheitssystem entlasten“ vom27Nov14:51Berlin und
„Etat im Zeichen von Wohlstand und Sicherheit“ vom27Nov12:45Berlin. Die älteren
kanonischen Zeilen tragen andere Titel, Texte und Publikationstage. Ein Alias
oder Ausblenden anhand des alten Datums würde neue Sachstände verwerfen.

Der getrennte Bestandsoperator `scripts/ops/quellen-breg-neufassungen-20261128`
bindet ausschließlich diese zwei Fassungen. Vor deren Promotion erhält er die
vollständigen aktuellen historischen Quellenansichten von acht KO-Versionen
(einmalv5, siebenmalv1):110Rohzeilen,155Verknüpfungen, höchstens103fehlende
unveränderliche Archive. Bestehende KO-Zeilen einschließlich gemischter Zustände
und alter Zählabweichungen bleiben exakt erhalten. Bestandssnapshots sind keine
nachträglich erfundenen historischen Modelllektüren.

Vorschau und nativer Plan müssen dieselben vollständigen Vorwerte bestätigen.
Die oben belegte Aktivierung erfolgte mit konkretem GO, frischen Plattform-/Migrations-/GIZ-
und Kostenbelegen sowie Fuenfminutenbindung. Die100/0-Aufrufbindung gilt
ausdrücklich für Hetzner; Vercel belegt den Kundenleser und denselben Geldvertrag.
Erst nach Erwerb aller bisherigen
globalen Schreibsperren liest ein getrenntes Hauptstatement den aktuellen Zustand.
So bleiben zwischen Vorflug und Sperre bestätigte Claims oder Quotenwrites sichtbar.
Kein Modell-/Quellenstart, keine Job-, CAS-, Kosten-, Profil- oder Rechtemutation.
Eine dauerhafte Einmalquittung verhindert Wiederholung; der Rückweg ist nach
Claim, Konsum oder Snapshotabweichung gesperrt. Archive werden auch beim Rückweg
erhalten. Der alte bereits ausgeführte27erOperator bleibt unverändert.

## EU-UNKNOWN: neuer getrennter29Nov-Vorschlag

Der28Nov-Freigabeaufruf verlor beim Austausch der Ausführungsumgebung seine
Originalantwort. Eine dauerhafte Quittung fehlt; Job und CAS blieben im gesperrten
Vorwert. Zusätzliche PostgreSQL-Loglesungen ersetzen die fehlende Antwort nicht.
Die alte Freigabe wird nicht wiederverwendet.

Der neue Operator `scripts/ops/quellen-eu-wiederaufnahme-20261129` ist auf29Nov
und einen neuen Einmalschluessel beschraenkt. Sein eigenes konkretes GO liegt vor;
die zusaetzliche BReg-Freigabe wird darauf nicht uebertragen. Die lesende
Nachpruefung am28Nov klaert die bereits vorhandene EU29-Zeitbindung: Der lokale
Pruefer erzeugt `geprueftAm` selbst; SQL verlangt einen hoechstens fuenf Minuten
alten Pruefzeitpunkt. Ein erneutes menschliches GO-Datum wird dabei nicht erzeugt.
Jede spaeter auffindbare alte Aktivierungs-/Rückwegquittung sperrt ihn. Ein tatsächlich fertiger
neuer Tagesplan und ein regulärer positiver amtlicher Pflichtabruf müssen exakt
Artikel, Archivhash und Einzelauftrag erneut belegen. Ohne Bedarf keine Aktion.
Die historische Fehlabschlusszeit bleibt unverändert an27Nov gebunden.

Um 21:24 Uhr Berlin sind 80 der 81 in den heutigen Pflichtabrufen gebundenen Analysen
erledigt; nur dieser EU-Einzelauftrag ist fehlgeschlagen und CAS-gesperrt.
Die anschliessende Versionspruefung findet fuer die drei HIB- und zwei promovierten
Regierungsfassungen alle fuenf Archive, bisher aber nur die alten negativen
Eingangsdiagnosejobs, keine normalen Analyseauftraege. Ihre Verarbeitung bleibt
deshalb offen; die vorhandenen Archive allein sind kein Analyseerfolg.
Der Tagesplan fuer den 29. November besteht noch nicht. Das ist kein fehlgeschlagener
Vorflug: Die frischen Tages-/Abrufvorwerte koennen erst am 29. November belegt werden. Die
Operatorwachen `globalUsed<100` und `originalUsed<16` bleiben trotz Worker120 erhalten.

Zulässige Wirkung: native CAS-Entscheidung `erneut`, maximal ein zusätzlicher
Jobversuch3→4; kein Versuchsreset, kein direkter Worker-/Modell-/Quellenstart.
Die alte0,212USD-UNKNOWN-Reserve bleibt erhalten; eine volle neue Reservierung
muss zusätzlich in den bestehenden Grenzen möglich sein. Rückweg nur vor Claim,
unter exakt quittiertem Nachzustand. Bei FAIL/UNKNOWN sofort stoppen, nicht wiederholen.

## Grenzen und noch erforderlicher Produktionsnachweis

Geld-/Originalgrenzen bleiben1USD/UTC-Tag,30USDkumulativ und16Originale.
Hetzner hat seit20:10Berlin120statt100Aufrufe, weiterhin Reserve0; Belege oben.
Die vorherige Vercel-Projektpruefung zeigt
2416Aufrufe/702Reserve bei16Originalen. Die ursprünglichen Freigaben bezeichnen
die100Aufrufe ausdrücklich als Hetzner-Grenze; sie belegen keine entsprechende
Vercel-Vorgabe. Unterschiedliche Appwerte allein sind kein nachgewiesener
Produktionsfehler und keine Erlaubnis zur Änderung. Projektkonfiguration ist
auch kein neuer Runtimebeleg. Die neu vorbereitete Vorflugannahme wurde daher
auf ihren belegten Umfang berichtigt; bei dieser damaligen Vorflugberichtigung
wurde keine Produktionsvariable veraendert
und kein systemweiter100er-Deckel behauptet. Native1/30USD-Buchwachen und der
100er-Gegenwert der historischen Einmaloperatoren bleiben unveraendert.
Sieben ungeklärte Geldbindungen mit1,484USD bleiben geschützt. Die sechs aktuell
noch im Eigentümerfilter stehenden abgelaufenen CAS-Zeilen sind eine andere Menge;
sie werden exakt gebunden und nicht bereinigt. Der siebte frühere CAS steht jetzt
mit dem Grund `kein-ergebnis-vor-modellstart`, `ki_aufrufe=0` und ohne Eigentümer
wieder offen. Daraus folgt keine Geldfreigabe.

Quellenkonflikte ohne Primärbeleg und unbekannte historische Modellausgänge bleiben
gesperrt. Der GIZ-Veröffentlichungsriegel bleibt unverändert; Nachrichten über
Parteien werden nicht pauschal gefiltert. Kein Quellenrecht wird erweitert.

Neue Codeprüfungen und lokale Operatorbelege sind keine Produktionsaktivierung.
Die BReg-Bestandskorrektur ist oben nativ und lesend belegt. Der EU-Fall bleibt
an sichere Zeitbindung, tatsaechlich neuen Bedarf und freie regulaere Kapazitaet gebunden.
Kein nachträglich vervollständigter Datensatz darf die heutige verfehlte Frist
umschreiben. Die Betriebsabnahme erfordert ein späteres tatsächlich vollständiges,
fristgerecht gespeichertes und am normalen Kundenleser verfügbares Morgenpaket.
Private Originale, Erstfehler, Testprotokolle und unabhängige Reviews liegen
außerhalb von Git im vorhandenen Reparaturverzeichnis.

## Lokaler Reparaturmorgen und Quellenzeit-Bindung

Am 28. November lokal beschleunigt geprueft: ein erfundenes zulaessiges Profil,
drei ausgewaehlte Pflichtquellen und fuenf synthetische Entsprechungen der
HIB-/Regierungsfassungen. `scripts/morgen-reparatur-replay-test.js` verbindet
die echten Planungs-, Quellen-, Understanding-, Versorgungs-, Lage-, Paket- und
Kundenlesermodule mit derselben Ablage und virtueller Uhr. Die Aussendoubles
ersetzen Queue-/Speichertransport, PDF-Text und Modellantworten. Dies ist kein
nativer PostgreSQL-, Kosten-, Quellenrechts- oder redaktioneller Vollnachweis.

Der zuerst rote Replay entdeckte einen echten Leserfehler: Moderne Prompts
normalisieren auch kurze Quellenzeiten, etwa `Z` zu `.000Z`. Der spaetere
Fachthemenleser verwendete bei Quellen ohne Abschnitt die urspruengliche
Schreibweise. Dadurch verloren korrekt verstandene Quellen beim Kundenpfad
ihre Bindung. Der enge Leserfix prueft die bisherige und die normalisierte
Promptprojektion jeweils vollstaendig gegen denselben gespeicherten Beleg.
Quellen mit Abschnitt behalten ausschliesslich ihren gebundenen Index;
Originale, gespeicherte Hashes und Prompt-/Hashkern bleiben unveraendert.

Gezielte Nachweise: Fachthemen 9/9 einschliesslich altem Kurzquellenmodus,
`Z`/`.000Z`/`+00:00`, echter Zeit-/Text-/URL-Abweichung und Originalerhalt.
Der verbundene Replay besteht 6/6: alter UNKNOWN stoppt vor Reservierung,
der neue Zaehltag startet, fuenf alte Diagnosejobs bleiben erhalten,
fuenf normale Analysen werden abgeschlossen und ein quittiertes Paket ist
um 07:32 Uhr Berlin im normalen Kundenleser vollstaendig. Ohne heutige
Quellenquittung bleiben 2/3 und ein ehrlicher Teilstand; ein alter Beleg ersetzt
die fehlende Quittung nicht. Ein ruhiger Tag braucht keine erfundene Prioritaet.

Zusaetzlich bestehen fuenf gespeicherte echte Originalbindungen am aktuellen
Leser; zwei alte Regierungs-Canonicals und ein manipuliertes Archiv werden
abgewiesen. Die Regierungs-Nachstaende sind dabei durch die oben belegte
Promotion und deren unveraenderliche Archive dargestellt. Private Originale,
Rot-/Gruenprotokolle und unabhaengige Reviews bleiben ausserhalb von Git.
Keine externen Abrufe, bezahlten Modellaufrufe oder Production-Schreibaktionen.
Die echten fuenf Analysen, der EU-UNKNOWN und die regulaere Liveabnahme bleiben offen.

## Erhaltene Vergleichsnachweise

**25.11. Offline.** Lasttest 320/323, 0/2 vollständig. Einzelmorgen 51/51. [Monat 26/30 vollständig](quellen-monatssimulation-20261125.md). Teilfassung Desktop/Mobil 15/15, Budget PostgreSQL 59/59. [Lasttest](https://github.com/ernisch/helmut-pilot/actions/runs/45584784897) · [Einzelmorgen](https://github.com/ernisch/helmut-pilot/actions/runs/45590271955) · [Drei Tage](https://github.com/ernisch/helmut-pilot/actions/runs/45596100664)
