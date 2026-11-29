# CURRENT STATE — Helmut

**29.11. Relevanzfenster.** Auswertung endet für Tagesnachrichten nach 72 Stunden, für amtliche/Termin-Arbeit nach 14 Tagen; ältere Aufträge werden ohne Modellaufruf und ohne Reservierung als „nicht-mehr-relevant“ beendet (begrenzte kostenlose Wiederholungen bis Versuchslimit/Wiedervorlage möglich). Unbestätigte Publikationsdaten schließen nichts; bestätigte Artikelstände aus Bundestag/Landtagen werden bewusst nicht per Fenster geschlossen, weil derselbe Tag-Check auch den laufenden Tag verneint. [PR #1394](https://github.com/ernisch/helmut-pilot/pull/1394)

**29.11. Tagesarbeit vor dem Rückstand.** Frisch abgerufene Artikel erhalten Priorität 60 statt 80; amtliche/Termin-Quellen und die Morgen-Pflichtphase (35–50) bleiben strikt davor, der Rückstand (80) dahinter. Aufgeteilte Sammelaufträge erben die Priorität. [PR #1393](https://github.com/ernisch/helmut-pilot/pull/1393)

**29.11. Produktionsaudit.** [Zwei reproduzierte Softwarefehler und Betriebsbelege](betrieb/produktionsfehler-audit-20261129.md). [28.11. Morgensimulation 6/6, Small 2GB/120](betrieb/pilot-restluecken-20261128.md) · [27.11.](betrieb/morgenreparatur-20261127.md) · [26.11.](betrieb/quellenreparatur-20261126.md).

**28.11. Mac:** [Lokaler Arbeitsablauf](betrieb/mac-arbeitsablauf-20261128.md). [Hybrid aktiviert, Standardauftrag abgenommen](betrieb/hybride-entwicklung-20261128.md#nachweisstand). **25.11. Offline.** [Erhaltene Einzel-, Last- und Monatsnachweise](betrieb/pilot-restluecken-20261128.md#erhaltene-vergleichsnachweise).

**25.11. Live.** 50/61 bis 06:45 Berlin, 07:20 ohne Tagesanlass. HTTP 521 stoppte um 08:47. Hetzner `5c28a53c` bereit, Mandatszuordnung an. Morgen offen. [521](https://github.com/ernisch/helmut-pilot/pull/1343) · [Lage](https://github.com/ernisch/helmut-pilot/pull/1348) · [503](https://github.com/ernisch/helmut-pilot/pull/1350) · [Beleg](betrieb/quellen-status-20261124.md) · [Hetzner-Updateautomatik aktiv](betrieb/hetzner-quellenworker.md#automatische-worker-updates)

**23.11.** Appstart #1322 live (`54564ccf`). Androidabnahme offen.

**Sol Pilot 21.11.** [Vorschau bereit, Liveabnahme offen](betrieb/briefing-sol-20261121.md).

**23.11. Hetzner, 20:20 Berlin.** `c6444d54` lief um 20:15 Uhr. Drei Quellenbelege, ein neues Rohdokument, Abdeckung nach 10,843 s eingeschränkt. 0 KI-Abschlüsse, 79 endgültige Fehler an der Profilbindung. Nur der relationale Bestand passt zur Zulassung. [Betriebsbeleg](betrieb/hetzner-live-20261123.md).

**20.11.2026 · 24 Stunden Betrieb aktiv.** 1 aktives Pilotmandat. [Start, erste Abrufbilanz und Rückweg](https://github.com/ernisch/helmut-pilot/blob/fefd4d34/docs/CURRENT_STATE.md).

**25.11. Radar.** Lokaler Replay: 3 Fraktionskarten, je 1 belegte Wahlkreis- und Ausschusskarte. Originale ergänzen auch gefüllte Reiter, nach Publikationsdatum und ohne Duplikate. [Radar-Beleg](betrieb/radar-eigene-veroeffentlichungen-20261125.md)

**Betrieb und Kosten.** Quellen alle 15 Minuten. Lage 06:45/06:55, Paket 07:10/07:20 Uhr Berlin. Grenzen 16 Originale und 1 USD Modellkosten pro UTC-Tag, 30 USD insgesamt. Einmalig 2 USD am 20.11. UTC live via [PR #1293](https://github.com/ernisch/helmut-pilot/pull/1293). Um 12:50 UTC 4 zusätzliche Analysen, 0,819931 USD Tageskosten, 0 offen. Vor Umstellung 4,282173 USD abgerechnet und 6,190173 USD gebunden.

**Verwaltungskosten 20.11.** [PR #1291](https://github.com/ernisch/helmut-pilot/pull/1291) auf `217a6142` live. Anzeige und Betriebsbuch beim lesenden Abgleich um 12:07 UTC bestätigt. 102 Tagesbuchungen über 0,790428 USD, 0 offen. Zuvor zeigte die Altstatistik 0 USD und 102 unbepreiste Aufrufe.

**Verwaltung 20.11.** [Prüfbelege](betrieb/verwaltungsbelege-20261120.md). Direktlöschung live.

Folgefenster 01:00–01:04 UTC erfolgreich. Fällig 683, Altbestand 754 → 753, 0,138698 USD heute. Dauerhafter Abbau und kompletter Pilotmorgen offen.

**Isolierter Vergleich.** Rückstand 754 → 377 → 3. Beide Pakete um 07:30 Berlin abrufbar, erster Tag mit belegter DIP-Priorität. 0/2 vollständige Morgen, je Tag 16 Originale, mindestens ein Pflichtweg an der Quote vertagt. 100er-Kapazität offen. [Zweitagesbericht](https://github.com/ernisch/helmut-pilot/actions/runs/44630786421) · [Erstlauf](https://github.com/ernisch/helmut-pilot/actions/runs/44629355853)

**Originalprobe 20.11.** Elf Adressen für fünf Pflichtwege. Der mit #1284 eingeführte Konfliktbeleg kennzeichnet den widersprüchlichen Stand bei Arbeit/Soziales. [Einzelbilanz](betrieb/quellen-originalbedarf-20261120.md)

**Erhaltene Betriebsbelege vom 17.–19.11.** [Damaliger Status mit Einzelwerten](https://github.com/ernisch/helmut-pilot/blob/bbd15da9/docs/CURRENT_STATE.md) · [Quellenbilanz](betrieb/quellen-abnahme-20261117.md) · [Briefingqualität](betrieb/briefing-qualitaet-20261117.md)

**Paketübergabe.** #1287 auf `c4fe5294`. Der Produktleser liefert wieder die quittierte Teilfassung von 07:20:23 Berlin. Vollständige Kundenausgabe offen. [Betriebsbeleg](betrieb/quellenbetrieb-24h-vorbereitung-20261120.md#morgenbriefing-am-20112026)

**Erhaltene Reparaturen 15.11.:** PR #1231 / dc9bd6ea erhält den validierten 240-Zeichen-Legalbeleg am nativen Speicherleser; PR #1229 / d3bbb9e9 bindet den amtlichen FORMEX-Originalabsatz mit Version, Datum, Hash und Lizenz bis Briefing.
Amtlicher Beleg CELEX 32026D2505 / DEU / COM / OJ-L 2026/2505, Publikation 13.11., 142 Zeichen. Rechtsdokument-Reuse primär belegt; CC0 nur Metadaten, keine Fremdwerke, Bilder, Anhänge oder Volltexte.
Höchstens ein neues Original je Quellenauftrag innerhalb der 16er-Tagesquote, bestätigter CAS-/Fassungscache; quittierter temporärer HTTP-Fehler genau ein späterer Retry nach mindestens 15 Minuten/Retry-After. UNKNOWN/Altnegative geschützt.
PR #1227 heilt BMG /presse/reden im strengen Reader/Revision 2 aus gespeichertem Original; PR #1225 heilt Queue-Ledger-Früherfolg, RSS/HTML-Leere und Parserfehlerklassifikation. Geprüfter Linke-feed.rss bleibt.
15.11.-Adminabschluss 19:14–19:18: 12 erledigt / 53 vertagt / 0 Endfehler; zwei DIP/ZDF/BMAS verstanden. Lage 19:37: sechs Vorgänge aus gültigem Cache / partial / 0 Modellkosten. Alte Einmalrechte bleiben verbraucht.
Privater Zwölf-Felder-Profilabgleich geschlossen. Ungeklärte Medienrechte bleiben offen; kein Gesamtversorgungs-/Verkaufs-PASS aus Offline-, Job- oder Metadatenzahlen.
[Reparaturen und Originalrechte](betrieb/quellen-dauerbetrieb-20261115.md) · [Vorheriger Quellenabschluss](betrieb/quellen-abschlussfenster-20261115.md) · [Altstände](betrieb/quellen-altstaende-korrektur-20261115.md) · [DIP](betrieb/dip-fundstellen-korrektur-20261115.md).

[Vollstaendiger unveraenderter vorheriger Status](archive/project_state/2026_11_15_CURRENT_STATE_vor_nachtkorrektur.md).
Archiv-SHA256: `63d05cfc9da1469a423f3d32741e875952ccfba0b2db3f60731f1457aef24c2a`.
Die folgenden datierten Abschnitte sind erhaltener frueherer Betriebsstand;
daraus entstehen keine neuen Laufrechte. Aktuelle Primaerbelege haben Vorrang.

## Quellen: aktueller Stand und fruehere Belege

**11.11., Einreihung live / Kontingentvorflug vorbereitet:** PR1124 erhält Planmanifest, Hash, Inhaltsschlüssel und Artikeldatum; Runtime bestätigt `4dee3255`. Der Vorflug prüft nach exklusiver Lease die Workerbereitschaft und dieselbe 60s-/Slotgrenze vor der ersten Quotenreservierung; Teilreservierung und unklarer Schreibausgang bleiben konservativ verbraucht, kein historischer Reset. Keine neuen Termine, Limits, Migration oder Productionänderung; Diagnosebelege bleiben privat.

**Historie 07.11.:** [PR1098](https://github.com/ernisch/helmut-pilot/pull/1098) nach GO inaktiv auf `778c289b` ausgerollt. Separat freigegebene Quellenkorrektur: vier Originalauszuege, eine Bundestagsquelle, fuenf Kurzfassungen; zwei Altfaelle geparkt, RP Online ohne Original offen, kein 6/6-Nachweis. [Beleg mit Vor-/Nachwerten und Rueckweg](betrieb/quellenkorrektur-20261107.md) · [damaliger Detailstand](https://github.com/ernisch/helmut-pilot/blob/feadca2829b6b54c010c2fcfef16d208ab6e0c05/docs/CURRENT_STATE.md#quellenkorrektur-07112026-gemergt-und-inaktiv).

**Historie 06.11.:** PR1084 (`14c558b2`) ausgerollt; EUR-Lex/Bundespuls aktiviert, Arbeit-/Soziales-Ausschuss, DGB und Die Linke repariert. Damals 55 Pakete/254 Wege/98 Anbieter, 89 Zugaenge pausiert, kein allgemeiner Gesundheitsnachweis. [Aktivierung](quellenarchitektur/48-dip-eurlex-bundespuls.md) · [Stoerungsquellen](quellenarchitektur/49-stoerungsquellen-20261106.md) · [Quellenluecken](quellenarchitektur/47-neutrale-quellenversorgung.md).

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
wurde am 28.11. durch den Hybridauftrag abgeloest.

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
Helmut einheitlich betreiben. Fuer Entwicklungsdelegation gilt der Hybridauftrag vom 28.11.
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
„merge wenn grün“ auf `7d115a41fb84598fcc3849ed556ad0ede31d65b5` gemergt.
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

[PR #1073](https://github.com/ernisch/helmut-pilot/pull/1073) nach ausdrücklichem GO gemergt (`68af1f1f`); Pflichtchecks grün (CI-Lauf 42193764133); Production-Deployment `dpl_6oNUBTr2i7hsWHmtUPTK5Y6fTbF4` READY, Alias `helmut-pilot.vercel.app`. Kein authentifizierter Production-Klicktest (Umgebung erreicht die Seite nicht); Sichtprüfung lokal. Ohne bestätigten Profilbestand (Schutz aus PR #1070) zeigt die Verwaltung auch keine Ergebniszahlen. Neu: das rein lesende Modul `lib/helmut/admin-ergebnisstand.js`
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
1 Erfolgsquittung mit `ausgabeBeleg`; 1 Lage mit Text. Seit PR „ruhiger Tag“ gilt: Ist ein ruhiger Tag ausdrücklich markiert (`currentHelmutState.emptyState.kind = "quiet"`) und der fehlende Tagesanlass der einzige Befund, zeigt die Verwaltung „Vollständig · Ruhiger Tag“. Die gemeinsame Prüfung `pruefeInhalt` bleibt unverändert. Tests: 8/8 Modul, 6/6 Route (Rollen, Paging 20/500/2000), 5/5 Verwaltungsansichten.
Auftrag abgeschlossen. Nächster Schritt: Betreiber sieht sich die Verwaltung mit eigenem Login an.

## Oberstes Ziel: Mock100 PASS, dann Helmut sicher live

1. **Mock100 PASS**: exakt **100 gleichzeitig aktive synthetische
   Mandatsprofile** wurden vollstaendig und nachvollziehbar verarbeitet,
   ohne kostenpflichtige Helmut KI Modellaufrufe. Beleg: Run 42053461090.
2. **Danach Helmut sicher live bringen**: die vorbereitete UI und
   Backend Integration fertigstellen, notwendige Sicherheits-,
   Datenschutz-, Mandantentrennungs-, Funktions- und
   Kostenkontrollanforderungen fuer den ersten kleinen
   Kundenkreis erfuellen; geeigneten Produktstand auf `main`
   zusammenfuehren und Vercel Production ausrollen.
3. **Kein Production100 oder Production500 Lasttest.** Der
   Betreiber hat diese kostenpflichtigen Vollnachweise
   ausdruecklich verworfen. Kein Mock500 mehr und keine
   neuen mehrstuendigen Blindtests.

Push/Merge/regulaeres Deployment: [Dauerfreigabe11.11.](../AGENTS.md).
Datenmutation/bezahlter Aufruf: separates GO.

## Nachweisstand

| Meilenstein | Aktueller Stand |
| --- | --- |
| End500, historisch | **PASS**: [GitHub Run 41325430429](https://github.com/ernisch/helmut-pilot/actions/runs/41325430429), Commit f157d97f. Bereits bestandene Backup-, Restore- und Authnachweise nicht unnoetig wiederholen. |
| Mock500, historisch | **ABGEBROCHEN ALS PROJEKTZIEL, KEIN PASS**. [Run 41939166457](https://github.com/ernisch/helmut-pilot/actions/runs/41939166457) cancelled/UNKNOWN; [Run 41996804804](https://github.com/ernisch/helmut-pilot/actions/runs/41996804804) nach 176min02s FAIL im Controller. Innere Ursache und Profilfortschritt UNKNOWN, nicht null. Acht aeussere Bereinigungen PASS, native Datenbanknullaktivitaet nicht belegt. [Beleg PR1049](https://github.com/ernisch/helmut-pilot/pull/1049). |
| Mock100, neues Ziel | **PASS**: [Run 42053461090](https://github.com/ernisch/helmut-pilot/actions/runs/42053461090), exakt Commit `be0c6d1630f5987e755eb4030cc23a4f7d7247d7` nach [Pflicht-CI 42047654519](https://github.com/ernisch/helmut-pilot/actions/runs/42047654519). 100/100 Profile und 300/300 Ergebnisse nativ geprueft, 400 Tenant-/Quellenschutzkontrollen, alle fuenf Fehlerkategorien null; 296 simulierte Modellaufrufe, keine bezahlten Anbieteraufrufe. Nach 242,633 s einschliesslich Abschluss null aktive Profile, Bereinigung PASS. [Quittung und Fortschritt in PR #1052](https://github.com/ernisch/helmut-pilot/pull/1052) und [vollstaendiger Laufbericht](betrieb/mock100-20261105.md). Historischer erster [FAIL 42042488458](https://github.com/ernisch/helmut-pilot/actions/runs/42042488458) bleibt unveraendert. |
| Production100 / Production500 | **ABBESTELLT.** Keine neue Vollastpruefung mit echten KI Aufrufen, keine Kostenfreigabe. |
| Produktintegration und Livegang, historisch05.11. | **DAMALS RELEASE-PR #1053 IN PFLICHT-CI.** Privater Kandidat814c8b63 einschliesslich UI, Backend und main76b75e37 uebernommen; Vercel-Git-Sperre fuer den Releasebranch ergaenzt. Alte Browser-Testselektoren und verlorene Lage-Quellenfrische/Fallback korrigiert; Assetversion erneuert. Browser78+19 und Standard-Offlinesuite auf9feb9969 PASS; Bereich330/332. Zwei alte Profil-/Splash-Testannahmen gezielt korrigiert (5/5 HTTP,33/33 VM), ohne weiteren Produktfix. Pflicht-CI wird auf dem neuesten PR-Kopf abgenommen; main-Merge und Production bleiben gesperrt. [Uebernahme](betrieb/release-ci-20261105.md), [lokale Abnahme](betrieb/release-prep-20261105.md). |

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
  Runtimecommit `be0c6d1630f5987e755eb4030cc23a4f7d7247d7` belegt.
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
- Vorhandenes Vercel Production Deployment war
  bei letzter lesender Pruefung READY, aber das
  beweist keinen aktuellen Stand der neuen
  Produktintegration. Es wurde nichts neu deployed.

## Private Produktintegration (05.11.2026, lokal geprueft)

PR #1052 auf `76b75e371c7db69d7c9381071e23443182fc3607` gemergt. Der bestandene Mock100-Meilenstein bleibt abgeschlossen und wird nicht wiederholt. Branch `integration/release-prep-20261105` verbindet diesen Stand mit Backend/UI `3c5765c577b35641ba107a4d6b863ab1e5ab7456`; Kontosicherheit, beide Designs und historische Belege bleiben erhalten. Vier gezielte Gruppen mit 202 echten lokalen HTTP-Antworten bestanden, drei lesende Reviews positiv, Kandidaten-Pflicht-CI damals offen. [Abnahme und Mergevoraussetzungen](betrieb/release-prep-20261105.md) · [vorige Integration](betrieb/backend-ui-integration-20261105.md) · [UI-Abnahme](ui-backend.md). Keine Productionfreigabe.

## Mobile Kundenansichten (20.11.2026)

[PR #1289](https://github.com/ernisch/helmut-pilot/pull/1289) auf `d329389c` produktiv. Briefing, Lage und Radar mobil neu geordnet. Beide Pflichtchecks grün, Browser 188/0. Hauptdomain liefert Client und CSS bytegleich. Öffentlicher Quellenstatus wie im Vorgänger: Speicher aktiv, Bereitschaft false. [Deployment](https://vercel.com/nohut/helmut-pilot/BTMofYkbEgoTkfYdfCJk5M8TH4wj) · [CI](https://github.com/ernisch/helmut-pilot/actions/runs/44706514662) · [Designnachweise vom 06.11.](https://github.com/ernisch/helmut-pilot/blob/4b023e9/docs/CURRENT_STATE.md#designangleich-und-ui-aufraeumen-06112026-erfolgreich-abgeschlossen)

## Genau ein naechster Schritt

**App-Start (06.11.2026):** PR1078/1081/1085 nach GO/Pflicht-CI live; PR1085`2a5e0774`, Vercel`dpl_45AMnvEB1XmP3jh5Xa7QGRb3nSgc`READY. HTTP-Median4,836→4,234s; HTTP200, Briefing/10Lagekarten, kein Androidwert.
Installierte Brave-App haengt im nativen Android-Bild, Hauptadresse funktioniert; Geraeteursache offen. Folgefix vorbereitet: Icon-/Manifestfarbe angleichen,8s Workerfrist mit Wiederholungsansicht. Briefing vor App-Oeffnung, keine private Cacheansicht.
Worker7/7, Icons70/70, echter Worker-Wiederholungsfall und Browser82/82 bestanden. [Vollstaendige Messungen, Rollout und Befunde](betrieb/app-start-performance-20261106.md).
**Mobiler Start (11.11.):** [Befund](betrieb/mobiler-start-20261111.md): Brave schwarz, anderer Browser geht; Neuinstallation offen.
Keine weiteren synthetischen Vollversuche oder bezahlten Lasttests.

Historische alte Anweisungen, darunter [`ROADMAP_BIS_500.md`](ROADMAP_BIS_500.md), sind keine aktuellen Testauftraege. Alle alten Laufbelege,
STOPs, UNKNOWNs, Grants und Journale bleiben erhalten.
Vor konkreten Production Aktionen Wirkung, Risiko,
Kosten, Nachkontrolle und Rueckweg benennen.
