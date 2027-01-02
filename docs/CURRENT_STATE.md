# CURRENT STATE — Helmut

## Aktueller Stand · 02.01.2027

**Live-Stand / Git-Basis.** App und Worker laufen seit 2.1.2027, 11:55 UTC mit `2f46713d2` ([#1995](https://github.com/ernisch/helmut-pilot/pull/1995)); App und Briefing seit 12:22 UTC auf Node 26.15.1, Worker folgt mit #1958. Löschen von Mandaten (`HELMUT_MANDATSLOESCHUNG_V1`) und Reden (`HELMUT_DIP_REDEN`) sind eingeschaltet. [#1879](https://github.com/ernisch/helmut-pilot/pull/1879) ist auf `main`, der produktive Einbau der Migration ist unbestätigt; [#1880](https://github.com/ernisch/helmut-pilot/pull/1880) ist geprüft, aber nicht live. Git-Stand und belegte Dienstversion getrennt halten.

**[Quellenrechte](betrieb/quellenrechte-20261230.md) (1.1.2027).** Angewendet: `20261230210000`, `20261231150000` bis `…170000` (IAB, Termine, rbb24 aus), `20270101120000` (BReg), `…190000` (DIW), `…200000` (Ämter, Bundesgesetzblatt pausiert), `20270101130000` (BE/BB). `20270102041700` (165 Google-Wege entfernt). Stand 2.1.: 96 Migrationen, 107 Wege, 125 Zuordnungen, 24 aktive Wege. `20261212144000` (Löschschutz) ist angewendet, steht absichtlich nicht in der Migrationsliste. Offene Migrationen: keine freigegeben.

**Gezielte Codebereinigung · live.** [#1868](https://github.com/ernisch/helmut-pilot/pull/1868): Büro einmalige Erzeugung und Radar-Fokus lokal/offline unabhängig belegt, in Produktion keine Testentwürfe; Health Watch bei 1.000 Ergebniszeilen unbekannt statt fälschlich grün, zusätzliche leere Folgeabfrage im Vollfall entfernt. [#1869](https://github.com/ernisch/helmut-pilot/pull/1869): synthetisches Grünen-Listenmandat WK063 mit Umwelt/Klima/Verkehr über ein Formular und fünf Pakete; drei Bestandsprofile, 68 Aufträge und zwei Briefings unverändert; förmlicher Wahlkreis korrekt leer plus Regionalbezug; Wiederholung liest nur. 13/13 Admin und 31 Gruppen gezielte Browserprobe; vollständiger älterer Verwaltungsbrowserlauf mit Budget-Mock-Timeout auf Basis und Fix gescheitert; keine produktive Admin-Funktionsprobe, geschützte Assets 401, dokumentierter SSH-Zugang nicht verfügbar; keine Quellenaktivierung, Lücken im [Paket-3-Beleg](betrieb/mandatsstart-paket-3-20261226.md). [#1871](https://github.com/ernisch/helmut-pilot/pull/1871): Pipeline 4→2 Prüfsummenberechnungen pro versionsgebundenem Einzelauftrag bei identischem Schlüssel, Daten und Quittung, Altbündel/Schutz erhalten; lokal 3/3 BReg, 39/39 Artikel, 51/51 Inhaltsversorgung, 67/67 Quittung, 7/7 Wiedervorlage, kein vollständiger Siebentages-Neulauf. [#1870](https://github.com/ernisch/helmut-pilot/pull/1870): `vercel.json` nicht länger Pflicht im lokalen Diagnose-Inventar (vorher ENOENT, nachher 1.635 Dateien gelesen); historische Datei weiter hashgebunden, bisheriger Produktions-Diagnoseweg bleibt abgeschaltet, Schutz/Rückwege bleiben ([Vercel-Inventar](betrieb/vercel-inventar-20261214.md#nachtrag-27122026-routeninventar-ohne-verceljson-pflicht)). [#1872](https://github.com/ernisch/helmut-pilot/pull/1872): toter Startcache Loader/Saver/Render/Fehlerpfad entfernt, 0 Reads/Saves, normale Altschlüssellöschung 2→1, abweichende Schlüssel und Privatsphärenschutz bleiben; Start 16/16, Ausfall 26/26, keine produktiven Kundentests.

**Weitere Live-Übernahmen in `eae46f32`.** Health-Watch-Meldetext [#1875](https://github.com/ernisch/helmut-pilot/pull/1875) und Storage-Modularisierung [#1876](https://github.com/ernisch/helmut-pilot/pull/1876)/[#1877](https://github.com/ernisch/helmut-pilot/pull/1877) sind in `eae46f32` auf `main`, App und Worker live; frühere lokale Storage-Stufen und der offene Review-Hinweis sind Historie ([Architektur](ARCHITECTURE.md#6--datenbank)).

**Bereinigung / DB-Schema (28.12.2026).** 205.779 alte technische Zeilen einmalig entfernt; keine dauerhafte Löschung/Automatik aktiviert. Die drei SQL-Stufen OP-03 (`20261212103000`), Retention (`20261225120000`) und KO-Abschluss (`20261225235500`) sind seit 27./28.12. produktiv angewendet und abgeglichen ([Produktionsstand](betrieb/speicher-retention-20261225.md)); Schalter aus, 0 fachliche DML. [#1859](https://github.com/ernisch/helmut-pilot/pull/1859) ist mit `477338a6` gemergt; keine neue Betreiberfreigabe für Konto-, Bereinigungs- oder KO-Aktivierung. [Aufbewahrung](betrieb/aufbewahrung-loeschung.md).

**Lokal belegt.** SSD-Ausgabekette inklusive Ausfall, Erholung und simuliert genau einem Versand grün. Lokale Aufnahme-, Fraktions- und OP-03-Nachweise sind synthetisch und keine Produktionsfreigabe ([Paket 3](betrieb/mandatsstart-paket-3-20261226.md), [OP-03-Plan](betrieb/op03-rls-umsetzungsplan-20261212.md), [Regressionsabdeckung](betrieb/regressionsabdeckung-20261226.md)). Die grüne lokale Simulation ist keine reale Freigabe für „Sieben Tage lang gute Ausgaben“. Gezielte lokale Belege der Quellen-/Kundenaufnahme: `scripts/admin-einfach-test.js` 30/30 API (#1869 13/13 Admin, 31 Browser), `scripts/profile-exclusive-store-test.js` 46/46, `scripts/quellen-mandatskonstellationen-test.js` 14/14, `scripts/paketzuweisung-nachweis-test.js` 151/151, `scripts/fach-parteiquellen-test.js` PASS, `scripts/abdeckungspruefung-test.js` 35/35, `scripts/source-failure-test.js` 174/174, `scripts/source-mode-test.js` 48/48, `scripts/profil-import-test.js` 77/77. Formularprofile bleiben gültig; sechs wählbare Parteien (BVB / FREIE WÄHLER, Bündnis Deutschland, Die PARTEI, ÖDP, Piratenpartei, Volt) haben kein Parteipaket (u. a. `partei:volt`, `optionalMissing`, `bedarfszuordnung_fehlt`) – nicht durch ein leeres Paket kaschieren, keine Optionen entfernen, keine rechteungeklärten Quellen aktivieren. Details: [Architektur §3](ARCHITECTURE.md#3--quellenarchitektur).

**Erste Kundenübergabe offen.** Kein realer Kundenfall und kein zahlender Vertragspartner belegt; [Issue #1635](https://github.com/ernisch/helmut-pilot/issues/1635) und [Rechtsregister #1211](https://github.com/ernisch/helmut-pilot/issues/1211) sind geschlossen, offene Punkte: [Arbeitsliste 21–24](WEITERMACHEN.md). Im autorisierten Lesebereich ist GoTrue leer; Legacy-App-Konten liegen getrennt im App-Auth-Bestand. Kein realer Auth-, Sitzungs-, Widerrufs- oder Versandtest; Storage-Metadaten 0/0; keine Vault-/Secret-/Dateinachweise. Technisch: die OP-03-Auth-/RLS-Migration ist seit 27.12. produktiv angewendet; Kontoaktivierung, Hosted-Schalter (`HELMUT_OP03_HOSTED`), Bestandskonten-/Sitzungswechsel sowie echter Zustell-, Anmelde-, Reset- und Widerrufstest stehen aus; bei realen Profilen Partei **und** Fraktion amtlich belegen, historische gleichlautende Angaben vorher prüfen. Nichttechnisch: Vertragspartei/Käuferrolle, Preis/Steuer/Rechnung, Rechtsgrundlagen/Art. 9, DSFA/DSB, AVV und Anbieterdatenflüsse, Quellenrechte, Löschvollzug und dokumentierte Betreiberabnahme fehlen ([Vertragsakte](recht/verkaufsabnahme-vertrag-20261212.md), [Datenschutzakte](recht/verkaufsabnahme-datenschutz-20261212.md), [Betreiberakte](recht/verkaufsabnahme-betrieb-20261212.md)). Verkaufsvoraussetzungen der Betriebsakte: sieben echte gute Ausgabetage, erster konkret freigegebener Testkunde inklusive isolierter Zugriffe und rechtliche Entscheidung; lokale Nachweise sind davon getrennt. Keine rechtliche Freigabe behauptet.

**Datensicherung / Datenbank.** Supabase täglich (Pro, PITR aus); seit 27.12. ist der verschlüsselte Offline-Restore der App-Daten mit beiden Originalschutztriggern aus demselben Nur-Lese-Snapshot belegt ([Backup-Runbook](betrieb/backup-restore-runbook.md#offline-nachweis-vom-27122026)). Der verschlüsselte Snapshot vom 28.12. um 13:36:33 Uhr Berlin wurde um 13:39:41 kalt gestartet; 62/62 Tabellen-/Sequenzvergleiche stimmten. Eine historische Ausgabe-/Quittungsbindung ist daraus nicht belegt; externe Dateien und Anbieterkonfiguration sowie Legacy-Login, Nachlauf und produktiver Wiederanlauf bleiben offen. [#1774](https://github.com/ernisch/helmut-pilot/pull/1774) bleibt separat; SQL-Stufen und Schalter siehe „Bereinigung / DB-Schema“; Supportvorgang offen (Details außerhalb von Git). Lesend 26.12. (historisch): 21:07 Berlin: 7/90 Clientverbindungen, 0 Storage-Objekte; 21:13:47 Uhr: DB/WAL 952,81/528,00 MiB; keine aktuelle RAM-/Plattenfreimessung bestätigt; eingeschränkter SSH-Zugang nicht verfügbar; kein Upgrade allein aus DB-Dateigröße. Für die Automationen bleiben lesende Vorschau, kleine Schreibprobe je Klasse und erst danach die jeweilige Freigabe getrennt. Reine Zählung 26.12. 21:20 Berlin (kein vollständiger Trockenlauf): 31.030 erledigte Aufträge (30.795 Folgeeinträge) und 13.795 Rohdokumente (11.500 Folgeanalysen) sind nach geprüften Filtern Kandidaten, keine Freigabe; drei bereinigte Protokollklassen 0; Umfang im Trockenlauf bestätigen ([Aufbewahrung](betrieb/aufbewahrung-loeschung.md)).

**Kosten.** Aktueller KI-Kostenvertrag ([Gelddeckel 29.11.2026](betrieb/gelddeckel-20261129.md)): 2,00 USD je UTC-Tag, 60,00 USD gesamt, 300 Aufrufe/Tag; Supabase-Spend-Cap ist aktiv, ca. 50 EUR brutto im Monat ist Betreiberziel, kein automatisches Limit genau in dieser Höhe; keine Freigabe für bezahlte Sonderläufe.

**Offen / zurückgestellt.** [#1774](https://github.com/ernisch/helmut-pilot/pull/1774) (OP 01 SSD-Restore, neu in #2011), [#1678](https://github.com/ernisch/helmut-pilot/pull/1678) (OP 02 Serverprotokolle, neu in #2008) sind keine akuten Pilot-Sperren, bleiben aber offen; ihre Merges können reguläre Hetzner-Wechsel auslösen. [#1829](https://github.com/ernisch/helmut-pilot/pull/1829) ist durch #1957/#1958 überholt. [#1863](https://github.com/ernisch/helmut-pilot/pull/1863) ist live; Bundespuls ist kein eigener Pilot-Blocker. Offene Betriebsgrenzen: kein grüner vollständiger Verwaltungsbrowserlauf, keine produktive Admin-Funktionsprobe, geschützte Assets 401, dokumentierter SSH-Zugang nicht verfügbar. Morgenbefund 28.12.: 93/94 Belege, 87/87 RSS; Lage teilweise, Radar-Inhaltsstand 23.12. 15:44 Uhr Berlin. Teilpaketsperre erklärt fehlende Push-Annahme; SMTP, Empfang und genaue Lage-/Radar-Auswahlkette bleiben unbelegt. Die nächste reguläre echte Ausgabe- und Versandprüfung steht aus. Entscheidungspunkte und Quellenlücken: [WEITERMACHEN.md](WEITERMACHEN.md).

**Historisch.** Frühere Statuszeilen bis 26.12.2026 stehen in der Git-Historie; die verlinkten Primärbelege bleiben unverändert. Vercel ist seit 14.12.2026 außer Betrieb.

[Vollstaendiger unveraenderter vorheriger Status](archive/project_state/2026_11_15_CURRENT_STATE_vor_nachtkorrektur.md).
Archiv-SHA256: `63d05cfc9da1469a423f3d32741e875952ccfba0b2db3f60731f1457aef24c2a`.
Die folgenden datierten Abschnitte sind erhaltener frueherer Betriebsstand;
daraus entstehen keine neuen Laufrechte. Aktuelle Primaerbelege haben Vorrang.

## Quellen: aktueller Stand und fruehere Belege

**11.11.** Planmanifest, Hash, Artikeldatum und Vorflugprüfung live in PR1124 (`4dee3255`). [Beleg](archive/project_state/2026_11_15_CURRENT_STATE_vor_nachtkorrektur.md)

**07.11. Quellenkorrektur.** Freigegeben und inaktiv auf `778c289b`. [Einzelbelege](betrieb/quellenkorrektur-20261107.md)

**06.11.** PR1084 (`14c558b2`) ausgerollt. [Aktivierte Quellen](quellenarchitektur/48-dip-eurlex-bundespuls.md) · [Korrekturen](quellenarchitektur/49-stoerungsquellen-20261106.md)

## Verwaltungszahlen: Korrektur ausgerollt (06.11.2026)

Rein lesend bestaetigt:501 relationale Mandatsprofile, davon nur `cem-ince`
aktiv;500 synthetische Testprofile inaktiv. Production nutzt
den exklusiven relationalen Leser. Die alte Vorschau von PR1065 (`91903c00`)
erreicht dieselbe Datenbank, hat aber die nur fuer Production gesetzten
Profilflags nicht. Sie liest deshalb25 alte Profilkopien aus `helmut_store/main`
und zeigt25/25; diese Zahlen beschreiben nicht den aktuellen Betrieb.

Nach ausdruecklichem Betreiber-GO ist [PR1067](https://github.com/ernisch/helmut-pilot/pull/1067)
auf `6663c7a2` gemergt und auf Production ausgerollt. Die Verwaltung
nutzt die vorhandene Konfigurationsdiagnose und zeigt bei unbestaetigter
Profilquelle einen Hinweis statt alter Zahlen, leerer Profilbestandsbehauptung
oder einer daraus abgeleiteten Tagesbilanz. Bestaetigter Bestand wird unveraendert
gezaehlt. Kein Profil-, Konfigurations-, Motor- oder Budgeteingriff.
Gezielte Storage/HTTP/Anzeige-Regression einschliesslich Originalbrowser10/10,
Verwaltungsnavigation8/8 und isolierte Verwaltungs-/Browserpruefungen30/30
bestanden; unabhaengiges Review ohne verbleibenden Befund. Auf `main`13c4c1e5
einschliesslich des inzwischen gemergten Design-PR1065 integriert und geprueft.
Beide Pflichtchecks auf PR-Kopf `5ef616a0` gruen
([CI42186106722](https://github.com/ernisch/helmut-pilot/actions/runs/42186106722)).
Vercel-Deployment `dpl_BgRfSUKMaW2X1KZNNS8qqTWgd8MU` READY, regulaerer Alias
`helmut-pilot.vercel.app`. Lesende Nachkontrolle06.11.,12:11 Istanbul:
Runtime bestaetigt Mergecommit `6663c7a2`, Production und exklusiven relationalen
Profilzugriff; Release/Storage bereit. Datenbank exakt501 Mandate,1 aktiv
(`cem-ince`),500 inaktiv. Verwaltung ohne Sitzung HTTP401. Kein authentifizierter
Production-Klicktest; die Originalanzeige501/1 wurde lokal im Browser geprueft.
Auftrag abgeschlossen; keine weitere Profil- oder Konfigurationsaenderung noetig.

## Aktueller Auftrag: taegliche Versorgung nur fuer Cem Ince

Der Betreiber hat die Wiederaufnahme ausschliesslich fuer Cem Ince und die
Deaktivierung aller anderen Profile beauftragt. Zusaetzlich ausdruecklich
freigegeben: **1 USD je Tag, maximal 30 USD insgesamt** fuer diesen neuen Betrieb.
Damals galt GPT-6.1 Sol/Astra fuer Entwicklung und Review. Diese Modellregel
wurde am 28.11. durch den Hybridauftrag abgeloest. Dieser endete am 30.11.

**Betrieb aktiv und live gegengelesen (06.11.2026, 01:00 UTC).**
Production `8b01e1ff` nach PR1061 und Pflicht-CI42136772045:
181/181 Standardsuiten,332/332 Bereichssuiten und native Datenbanknachweise
gruen. Nur `cem-ince` aktiv;500 andere Mandatsprofile unveraendert inaktiv.
Vercel bestaetigt drei Tagesjobs:04:00 Quellen,05:00 Lage,05:15 Morgenpaket
UTC (Abschluss06:15 Berlin im Winter,07:15 im Sommer).

Quellenlauf 147/147, 6 neue vollstaendige Wissensobjekte. App-Start liefert die
erzeugte Lage aus dem Cache (2 quellengebundene Absaetze, 5 Vorgangskarten).
Morgenpaket und aktuelle Frischequittung gespeichert und verifiziert.
Paket `partial` allein wegen `briefing-ohne-tagesanlass` bei intakter
Lage und Speicherung. Der Morgenlauf setzt `fachlichGeprueft:false`.

Kosten nativ:12 heutige Aufrufe abgerechnet mit0,080449 USD.
Vier Reserven aus dem behobenen JSONB-Abschlussfehler bleiben mit0,848 USD
konservativ gebunden; insgesamt0,928449 USD gegen den30-USD-Deckel.
Keine neue offene Reserve, keine eingefrorene Buchung. Kommunikation
bleibt gesperrt. Fremde Profile und historische Kostenvertraege
hashgleich. Keine weiteren Modellversuche oder Lasttests erforderlich.
Die nachfolgenden offenen Release1053-Aussagen sind historisch.
[Umsetzung, Nachweise und Rueckweg](betrieb/cem-einprofilbetrieb-20261105.md).

## Briefing-Anzeige nach Nutzerbefund (06.11.2026)

Der erneute Handy-Befund zeigt eine Luecke im bisherigen Betriebsnachweis:
Die heutigen Daten und der Lage-Text waren gespeichert, die Briefing-Startseite
zeigte ohne Tagesprioritaet aber ausschliesslich eine Leerkarte. Production
`86490251` und sein ausgeliefertes `client.js` sind bytegleich mit `main`;
kein alter Client-Cache als Ursache. Morgenlauf05:15 und Lage05:00 UTC
haben stattgefunden. Die Auswahl belegt derzeit keine Tagesprioritaet;
Vorgangsanlagezeit ist kein neues Quellen-Publikationsdatum.

PR1063 ist nach Pflicht-CI42181867677 auf `13c4c1e5` produktiv
(`dpl_6PcDh9jZHJt2CmBYhMRJErQaBXYp`, READY). Client und CSS bytegleich.
Der Fix zeigt vorhandenen, quellengebundenen Text ohne erfundene Prioritaet
und verwendet die gespeicherte Morgenlaufzeit. Die Nachkontrolle08:09 UTC
zeigte jedoch einen weiteren echten Leerfall: Lage verfuegbar, aber
`pendingNarrative:true`, null Absaetze und neun statt zehn Karten.
Der erste Browser-Nachlauf schlug deshalb ehrlich fehl; kein Abschluss-PASS.

Die Wien-Quelle vom23.10.,07:00 UTC liegt seit06.11.,07:00 UTC ausserhalb
des rollenden14-Tage-Fensters. Eine solche Aenderung der Quellen-/Vorgangsmenge
entwertet den gesamten Narrativ-Cache. Der Code und die fehlende Karte erklaeren
diesen Verlauf; ein nativer Vergleich der gespeicherten Cachehashes liegt nicht vor.
Der ergaenzende UI-Fix zeigt bei diesem ausdruecklichen Cache-Leerfall bis zu
vier vorhandene Lage-Zusammenfassungen mit Originalquellen, Quelldaten und
Verweisen. Reine Titel-Platzhalter bleiben ausgeschlossen. Keine neue
Generierung, keine gelockerte Cache-/Quellenpruefung, keine HTTP-Lesezeit als
Erstellungsdatum. Fehler und fehlende aktuelle Frischequittung bleiben gesperrt.
Astra-Review mit der echten Antwort bestaetigt vier substanzielle Zusammenfassungen.
Cache-Leerfall ausPR1069 nach Pflicht-CI42186838886 gemergt
(`5a01c311`). Abschliessend auf Production `4e53576e` mit
bereinigtem Client erneut nativ und im isolierten Browser geprueft:21/21 bei
1280/390/360 Pixeln. Vier vorhandene Zusammenfassungen samt Originalquellen,
Quelldaten und Lage-Verweisen sichtbar; keine reine Leerkarte, kein Ueberlauf,
keine JS-Fehler oder Generierungsaufrufe. Alte Cachetexte bleiben ausgeschlossen.
[Diagnose und Abnahme](betrieb/cem-einprofilbetrieb-20261105.md#briefing-anzeige-am-06112026).

## Einheitlicher Helmut: Altpfade und alte Deployment-Adressen (06.11.2026)

Neuer ausdruecklicher Betreiberauftrag: alte Systemteile pruefen und entfernen,
Helmut einheitlich betreiben. Die Entwicklungsregeln stehen in `AGENTS.md`.
Sechs getrennte Audits bestaetigen einen normalen App-Einstieg und denselben
V3-Motor fuer App-Start/Briefing. Kein zweites Cem-V1-System und kein automatischer
V2-Rueckfall nachgewiesen. Marketingprojekt und historische Daten bleiben erforderlich.

Produktiv entfernt:58 unerreichbare Frontendfunktionen (darunter zwei alte
Briefingrenderer), zwei ungenutzte Blob-Briefing-APIs und ein toter automatischer
Refreshhelfer. Die alte branchabhaengige Testdatenaktivierung entfaellt; Production
weist den Testdatenschalter jetzt auch bei gesetztem Flag ab. Aktuelle
Mandantentrennung, Login, Profil-/Aufgaben-/Themenspeicher und drei Tagesjobs
bleiben erhalten. Unabhaengiger Astra- und Pipeline-Review ohne Blocker;
260 gezielte UI-,41 Cross-Tenant- und20 Mandantentrennungs-Assertions bestanden.
171/171 integrierte Chromium-Assertions bestanden. PR1070 nach beiden
Pflichtchecks auf `6377e473` (CI42189099678) gemergt. Production
`4e53576e` / `dpl_2SPTqnpJW5wCCWBevL91WKEpwipp` READY; ausgelieferte Client-/CSS-Bytes
identisch zum geprueften Stand. Abschliessender Replay mit echten gelesenen
Daten und diesen Bytes:21/21 auf Desktop/Mobil. Testdatenschalter in Production
gesperrt, aktueller Einstieg unveraendert; keine Daten-/Profil-/Budgetaenderung.

Alte eindeutige Production-URLs waren weiterhin direkt erreichbar, aber ohne
Verweis aus der aktuellen App. Deshalb Vercel Authentication fuer helmut-pilot
von `preview` auf `all_except_custom_domains` gestellt: bestehende/künftige
Deployment-Adressen schuetzen, regulaere Produktionsdomain ausnehmen. Kostenloser
Standard-Schutz, kein Abo/Deployment/Datenloeschen. Nativ08:37 UTC geprueft:
Hauptdomain und Release-Status HTTP200; alte und aktuelle eindeutige URLs samt
Alt-Clientdateien HTTP302 zur Vercel-Anmeldung. Projektfeld erneut bestaetigt.
Rueckweg ist dasselbe Projektfeld mit `preview`. Historische Builds bleiben
fuer berechtigte Betreiber/Rueckwege erhalten; keine vollstaendige Loeschung behauptet.
Die alte lokale Verwaltungsvorschau ist kein produktiver Einstieg und wird wegen
paralleler Verwaltungsarbeit inPR1067/1068 hier nicht abgebaut.

## Navigation und Verwaltung live (06.11.2026)

[PR #1057](https://github.com/ernisch/helmut-pilot/pull/1057) nach ausdrücklichem
„merge wenn grün“ auf `7d115a41fb84` gemergt.
Tagesinput ist in der UI pausiert, einschließlich gespeicherter Ansicht und Formular.
Der doppelte Admin-Eintrag entfällt; Profil & Einstellungen führt für Admins zur
Verwaltung, dort erhält **Erweiterte Werkzeuge** alle bisherigen Admin-Bereiche
mit Rücklink. Funktionen und Daten bleiben erhalten.
Die verbindliche Wiedervorlage und schrittweise Zielzuordnung stehen in
[OP-32 und OP-33](datenmotor-restliste.md#op-32--tagesinput-bewusst-pausiert-06112026-p3).
Gezielt geprüft: Syntax, Schnellkern 14/14, Verwaltungsnavigation 8/8,
Browser-Smoke 78/78. Übergangsweg im echten Browser bei 1280 und 390 Pixeln
bestanden, alle sieben Werkzeugbereiche erhalten; Referenten und Abgeordnete
erhalten keinen Verwaltungszugang (HTTP403, kein Link/URL-Einstieg).
Beide Pflichtchecks auf Kopf `abeecebb` erfolgreich:
[CI 42119327817](https://github.com/ernisch/helmut-pilot/actions/runs/42119327817),
176/176 Standard- und 332/332 Bereichssuiten, Browsercheck und isolierte
Datenbankprüfungen grün. Production-Deployment
`dpl_CJoBeMTV6V7MHeH86MuhM3iA1Qbj` READY auf Merge `7d115a41`, Alias
`helmut-pilot.vercel.app`. Lesende Nachkontrolle: Startseite HTTP200,
`client.js?v=7d115a41` bytegleich zur geprüften Datei, Tagesinput aus,
Verwaltung ohne Sitzung HTTP401. Kein authentifizierter Production-Klicktest;
dieser Übergangsweg wurde lokal mit echten Sessions geprüft.
Der umfassendere historische Verwaltungstest
stoppt im unveränderten Kontoclient an einer alten Null-IO-Erwartung beim Freigeben
eines Kontos; die gezielte Navigationsauswahl führt keine Schreibaktion aus.
**13.11.:** [Verwaltung](ui/verwaltung-marke-kundenstatus-20261113/README.md): PR1177 live. [SMTP](betrieb/mailversand-tophoster.md); PR1171 Passwortaugen.

## Verwaltung: Darstellungskorrekturen gegen Design v3 (06.11.2026)

[PR #1065](https://github.com/ernisch/helmut-pilot/pull/1065) nach ausdrücklichem GO gemergt (`67f96fca`); Production-Deployment `dpl_4urqDjr2Kicxjr61SuBn7EjvneYQ` READY, Alias `helmut-pilot.vercel.app`. Pflichtchecks grün (CI-Lauf 42182474226). Kein authentifizierter Production-Klicktest; Sichtprüfung lokal. Schritt 0: die
Übergabe-Vorlage ist bytegleich mit `verwaltung/claude-original/`. `/verwaltung/`
liefert bereits dieses Original. `verwaltung/styles.css`/`index.html` sind nur die alte
helle Vorschau und werden nicht ausgeliefert, deshalb sind sie unverändert.
Korrigiert sind nur sichtbare Abweichungen im Echtbetrieb, und zwar ausschließlich über
`original-adapter.mjs` und den Paketbauer (Original und Prüfsummen unverändert):
Aktualisieren-Knopf ohne Gold, neutraler Statusring statt Lücke am Seitenkopf,
einzeilige Navigation, Filterzähler „–“ statt „Nicht geprüft“, Kostenspalte ohne
Umbruch, Leerzustände für Kunden und Läufe. „Kunde anlegen“ und alle Funktionen
bleiben. `original-verwaltung-test.js` stoppt wie auf `main` an der bekannten alten
Null-IO-Erwartung. Auftrag abgeschlossen.

## Verwaltung: Briefing · Zustellung · Lage (06.11.2026, live)

[PR #1073](https://github.com/ernisch/helmut-pilot/pull/1073) nach GO gemergt (`68af1f1f`), Pflichtchecks grün (42193764133), Production READY (`helmut-pilot.vercel.app`); kein authentifizierter Klicktest, Sichtprüfung lokal; ohne Profilbestand (PR #1070) keine Ergebniszahlen. Neu: rein lesendes `lib/helmut/admin-ergebnisstand.js`
und die Route `GET /api/admin/ergebnisse?tag=&seite=&proSeite=` (nur Admin, ohne KI, ohne Schreiben).
Sie nutzt unverändert `pruefeZeile`/`pruefeInhalt` (frisch berechnet), `gespeicherterTextGueltig`
und die Quittungsbindung aus dem Ergebnisnachweis, aber ohne Testfenster. Gelesen wird in Stapeln
von 25 Profilen über `listRenderedBriefingsV3ForTenants` (mit `user_id`-Filter). Die Bilanz zählt
alle aktiven Profile. **Aktiv** ist `profileActive` aus `listFullProfiles`, also dieselbe Quelle wie
die Profilzahlen der Verwaltung. Stufe 4 „brauchbar“ wird nie abgeleitet, weil es kein gebundenes
Fachurteil gibt. Die Verwaltung zeigt Briefing · Zustellung · Lage, Radar nur im Profildetail
unter „Radar im Briefing“, „Wiederholung zwischen Ansichten“ statt „Doppelt“, ohne die Spalten
Brauchbar/Unbrauchbar. Ohne V3-Speicher bleibt alles „Nicht geprüft“.
Production-Lesebeleg 06.11. (nur Strukturfelder): 1 Paket mit `currentRadarState.anzeige`,
alle vier Radar-Abschnitte leer, `pruefung.fehler = [briefing-ohne-tagesanlass]`, `bestanden=false`;
1 Erfolgsquittung mit `ausgabeBeleg`; 1 Lage mit Text. Seit PR „ruhiger Tag“ gilt: Ist ein ruhiger Tag ausdrücklich markiert (`currentHelmutState.emptyState.kind = "quiet"`) und der fehlende Tagesanlass der einzige Befund, zeigt die Verwaltung „Vollständig · Ruhiger Tag“. Tests: 8/8 Modul, 6/6 Route, 5/5 Verwaltungsansichten.
Auftrag abgeschlossen. Nächster Schritt: Betreiber sieht sich die Verwaltung mit eigenem Login an.

## Ziel und naechste Schritte

Mock100 ist bestanden. Ziel und Reihenfolge stehen in [WEITERMACHEN.md](WEITERMACHEN.md).
Kein Production100 oder Production500 Lasttest, kein Mock500.

Push/Merge/regulaeres Deployment: [Dauerfreigabe](../AGENTS.md).
Datenmutation/bezahlter Aufruf: separates GO.
## Nachweisstand

| Meilenstein | Aktueller Stand |
| --- | --- |
| End500, historisch | **PASS**: [GitHub Run 41325430429](https://github.com/ernisch/helmut-pilot/actions/runs/41325430429), Commit f157d97f. Bereits bestandene Backup-, Restore- und Authnachweise nicht unnoetig wiederholen. |
| Mock500, historisch | **ABGEBROCHEN ALS PROJEKTZIEL, KEIN PASS**: [Run 41939166457](https://github.com/ernisch/helmut-pilot/actions/runs/41939166457) UNKNOWN, [Run 41996804804](https://github.com/ernisch/helmut-pilot/actions/runs/41996804804) FAIL nach 176min02s im Controller; innere Ursache und Profilfortschritt UNKNOWN, nicht null. [Beleg PR1049](https://github.com/ernisch/helmut-pilot/pull/1049) · [Archiv](archive/project_state/2026_11_15_CURRENT_STATE_vor_nachtkorrektur.md). |
| Mock100, neues Ziel | **PASS**: [Run 42053461090](https://github.com/ernisch/helmut-pilot/actions/runs/42053461090), auf Commit `be0c6d16` nach [Pflicht-CI 42047654519](https://github.com/ernisch/helmut-pilot/actions/runs/42047654519); 100/100 Profile, 300/300 Ergebnisse, 400 Schutzkontrollen, alle fuenf Fehlerkategorien null, 296 simulierte Aufrufe, keine bezahlten; Bereinigung PASS. [Laufbericht](betrieb/mock100-20261105.md) · [PR #1052](https://github.com/ernisch/helmut-pilot/pull/1052). Historischer [FAIL 42042488458](https://github.com/ernisch/helmut-pilot/actions/runs/42042488458) bleibt unveraendert. |
| Production100 / Production500 | **ABBESTELLT.** Keine neue Vollastpruefung mit echten KI Aufrufen, keine Kostenfreigabe. |
| Produktintegration/Livegang 05.11., historisch | **DAMALS RELEASE-PR #1053 IN PFLICHT-CI** (`814c8b63`, `main 76b75e37`, Vercel-Git-Sperre; Suite 330/332 PASS), Merge/Production gesperrt. [Uebernahme](betrieb/release-ci-20261105.md) · [Abnahme](betrieb/release-prep-20261105.md). |

## Neuer Testumfang und Arbeitsweise

Verbindlich ist **Mock100** mit genau 100 gleichzeitig
aktiven, vollstaendig fiktiven Profilen aus Bundestag,
Berlin und Brandenburg. Die fruehere 330/120/50
Verteilung ergibt 66/24/10; diese konkrete synthetische Auswahl
ist im neuen Diagnosepfad reproduzierbar hashgebunden.
Keine realen personenbezogenen Testprofile.

Der bestandene Vollversuch umfasst 100 Profile, 200 simulierte
Entwurfs-/Pruefphasen und 96 separat ausgewiesene Understanding-
Simulationen (insgesamt 296). Alle 300 Ergebnispositionen wurden
nativ geprueft.
Weitere vorbestehende Schutz- und Kontrollanforderungen
sind technisch korrekt auf 100 abzubilden, nicht
blind aus alten 500er Artefakten als PASS uebernehmen.
Bestehende gueltige Sicherungs- und Restorebelege
wiederverwenden, soweit sachlich zulaessig.
Ein wirklicher Mock100 PASS erfordert einen
tatsaechlichen vollstaendigen 100er Lauf und
belastbare Profil-, Ergebnis- und Abschlussbelege.

**Neue Effizienzregel:** Erstfehler und letzten bestaetigten
Fortschritt aus dem schon bestehenden Controllerkanal
zuverlaessig erhalten, danach zielgerichtete Unit und
Integrationstests, dann genau der noetige synthetische
Mock100 Gesamtversuch. Keine weiteren Blindtests,
zusaetzlichen Teststufen, neuen Runner oder
Infrastrukturprojekte ohne konkrete Notwendigkeit.

## Noch relevant

- Der letzte 500er Controllerfehler ist **nicht aufgeklart**.
  Der Verlust seiner ersten inneren Fehler- und
  Fortschrittsdetails ist nachgewiesen. [PR1049](https://github.com/ernisch/helmut-pilot/pull/1049)
  ist nur Dokumentation; keine Runtimekorrektur oder
  Mock100 Freigabe.
- Mock100 PASS wurde auf dem unveraenderten, vollstaendig geprueften
  Runtimecommit `be0c6d1630f5` belegt.
  Der originale freie Diagnosepfad aus PR1050 wurde auf main 8901385d
  angepasst. Die native Drei-Profil-Probe, Pflicht-CI und unabhaengige
  Abschlusspruefung waren erfolgreich. Historische W15-Originale,
  Runtimepins, Claims und STOP-/UNKNOWN-Belege bleiben unveraendert.
  Aeltere FAIL-/GO-offen-Aussagen in ueberlieferten Commits sind
  ausdruecklich historische Zwischenstaende, keine aktuellen Blocker.
- UI und Backend Integration sowie die fuer den
  ersten zahlenden Kunden erforderliche Produktsicherheit
  sind getrennt nachzuweisen. Ein simulierter
  Mock100 PASS ist kein Production Funktionsnachweis.
- Historisch (05.11., Vercel, seit 14.12. ausser
  Betrieb): Das damalige Production Deployment war
  READY, belegte aber keinen Stand der neuen
  Produktintegration. Nichts neu deployed.

## Private Produktintegration (05.11.2026, lokal geprueft)
PR #1052 auf `76b75e37` gemergt; Mock100 bleibt abgeschlossen. [Abnahme](betrieb/release-prep-20261105.md) · [vorige Integration](betrieb/backend-ui-integration-20261105.md) · [UI](ui-backend.md). Keine Productionfreigabe.

## Genau ein naechster Schritt

Erste Kundenübergabe vorbereiten und die kleinste Betreiberentscheidungs-Liste aus
[WEITERMACHEN.md](WEITERMACHEN.md) klären. [`ROADMAP_BIS_500.md`](ROADMAP_BIS_500.md) und alte Anweisungen
sind keine Aufträge. Alte Belege, STOPs, UNKNOWNs, Grants und Journale bleiben erhalten.
Vor konkreten Production Aktionen Wirkung, Risiko, Kosten, Nachkontrolle und Rueckweg benennen.
