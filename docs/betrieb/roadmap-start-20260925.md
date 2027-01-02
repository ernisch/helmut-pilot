# Roadmapstart 25.09.2026

Teilfortschritt, kein erfolgreicher 500er Production Nachweis. Alle Zeiten UTC.

## Gemeinsame Texte

PR [559](https://github.com/ernisch/helmut-pilot/pull/559), Kopf `9ad3fc5f`,
Pflicht-CI [36115438281](https://github.com/ernisch/helmut-pilot/actions/runs/36115438281)
gruen. Nach konkretem Betreiber-GO Merge `97b7def7ff70e3836eaf773122805051326c2d13`.
Vercel `dpl_AbPEzt2bkVjj2Fr62hBtV4ix6SmR`, Production READY mit diesem Commit.
Fehler-/Fatal-Protokolle im Fenster09:09:00–09:09:40 ohne Treffer; das kurze
Fenster ist kein Last- oder Inhaltsnachweis.

Die lokale gemeinsame Aufnahme bindet die drei echten Renderer und ein
separates fachliches Urteil. 10/10 Offline-Fallgruppen; ein historisches
Production-Paket wurde wegen leerer Lage/Radar korrekt nicht freigezeichnet.
**Noch keine automatische semantische Gesamtabsicherung und kein positives
Urteil ueber aktuelle vollstaendige Ausgaben.**
[Bedienung und historische Belege](lage-radar-briefing-abnahme-20260924.md#roadmap-schritt-1--gemeinsame-renderaufnahme-25092026).

## Radar

PR [560](https://github.com/ernisch/helmut-pilot/pull/560), Kopf `e6cb14cf`:
Name, Titel, Datum, Medium und Link an den wirklichen Personenartikel binden.
11/11 gezielte Fallgruppen und115/115 Radar-Assertions. Auch eine ausgelassene
KO-Namensextraktion darf einen Artikel mit Originalnennung nicht verstecken.
Browserfixture korrigiert: Nennung auch im Originalauszug erforderlich.
Konkretes Merge-/Deployment-GO vorhanden; finale Pflicht-CI/Deployment offen.

Folgebranch `codex/radar-umfeld-ursprung-20260925`: Ein synthetischer Fall belegt,
dass eine CDU-Quelle bisher als eigener SPD-Akteur genuegte; eine Fraktionsquelle
trug „Betrifft deine Partei“. Reparatur: bestehendes Herausgeberregister mit
typisierter politischer Entitaet und Profilbezug verwenden, passende
Originalquelle verlinken, Ursprung samt Dokument/URL binden und Partei/Fraktion
am Eintrag getrennt benennen. Der bestehende Umfeldreiter heisst entsprechend
„Partei / Fraktion“; keine neue Hauptansicht.

Gezielt7/7 Ursprungsfaelle,115/115 Radar-Assertions und11/11 Artikelbindungsfaelle
bestanden. Fremde/gefälschte Absender, neuerer Fremdartikel, Entdopplung und echte
Renderausgabe eingeschlossen. Der positive Alt-Test hat jetzt eine belegte
Fraktionsdomain statt nur eines frei gesetzten Quellentyps.

Grenzen: unbekannte Herausgeber bleiben ohne Quellen-Akteursbeleg. Der bisherige
KO-Titelbeleg fuer Medienberichte bleibt bestehen; dessen Bedeutung und die
vollstaendige aktuelle Wahlkreis-/Ausschusszuordnung sind damit nicht neu
Production-verifiziert. Der Gesamtpunkt der Roadmap bleibt offen.

## Frische Nurlesebelege

- 09:05:02:0 verstandene Quellen im Standardfenster seit24.09.,14:00.
 Juengste verknuepfte nichtzukuenftige Quelle22.09.,12:29:07.
- 09:12:34 nach Deployment:504 Mandate,0 aktiv,0 offene Jobs,0 lebende Sperren.
 Mandatshash `c32b7d4f76b4ad70ace0cac91c3e94c3`, Identitaetshash
 `3c5b0b5a6314f31c395b8758b166c5c3`; gegen vorher unveraendert.
- 09:02:39: heutiges Kostenbuch35008 Mikro-USD konservativ abgerechnet,
 0 offene Reservierungen, Tageslimit4000000 Mikro-USD. Historische offene
 Tickets bleiben unveraendert; keine Schaetzung oder Freigabe alter Reserven.
 Ein spaeterer Start braucht erneut den aktuellen Tagescheck.
- 09:07:54:495 synthetische Zielprofile sowie die fuenf Bestandsziele
 `annika-klose`, `pilotmandat`, `helmut-kleebank`, `ottilie-paola-klein-2`,
 `ruppert-st-we` vorhanden/inaktiv. Ausserhalb liegen `angela-merkel`,
 `helmut-abnahme-berlin`, `james-brown`, `max-mustermann`, ebenfalls inaktiv.
 **Keine Loeschung vorbereitet/freigegeben:** der bisherige Null500-Vertrag
 erwartet noch504 Mandate/505 Identitaeten/vier Aussenprofile. Vor Bereinigung
 muss der exakte500-Vertrag samt Endweg angepasst und bewiesen werden.

## Konkrete Grundlage fuer frische Versorgung

Der bestehende isolierte Nurleser hat09:03:56–09:03:57 die zwei bekannten
Katalogfeeds `deutschlandfunk-politik` und `tagesschau-politik` einmal gelesen:
je16 Eintraege,30 geeignete Kandidaten, zwei ohne ganzen Auszug verworfen.
Publikationszeiten24.09.,17:20:41 bis25.09.,09:00:51; nichts umdatiert.
Kandidatenhash `6358a17967e2c3184c85411ba2ef22a46941b2f1fce6ee99476401c7553ee231`.
09:07:08 waren diese30 Dokumentkennungen nicht in `raw_documents` vorhanden.
Das ist eine Vorplanung, keine vollstaendige Abdeckung aller500 Profile.

0 Importe,0 Modellaufrufe,0 Aktivierungen. Kein Wiederholen der geschlossenen
169er Stufe. Vor einem Import fehlen noch der gepruefte gebundene Schreibweg,
vollstaendige Kollisionspruefung einschliesslich Artikeladressen/Fingerprints,
Rueckweg und das konkrete Production-Daten-GO. Understanding und anschliessende
vollstaendige Ausgabenpruefung muessen danach innerhalb des4-USD-Riegels und
eines vorher begrenzten Laufs geplant werden.

### Ergaenzung Quellenregister und Pflicht-CI

Die Normalisierungsregression verwendet nun echte registrierte Artikelhosts statt
unbelegter example.org-Parteiquellen. Fehlende Bundesparteidomains FDP, AfD, BSW
und CSU wurden anhand ihrer offiziellen Impressen ergaenzt (25.09.2026):
[FDP](https://www.fdp.de/seite/impressum),
[AfD](https://www.afd.de/impressum/),
[BSW](https://bsw-vg.de/impressum/),
[CSU](https://www.csu.de/partei/parteiarbeit/arbeitsgemeinschaften/fu-bayern/verbaende/kv/freyung-grafenau/impressum/).
Die CDU/CSU-Bundestagsfraktion wird auch fuer die zentrale Profilbezeichnung
Union erkannt; die Parteiquellen bleiben getrennte Absender. UI-Pruefungen
erwarten die neue gemeinsame Segmentbeschriftung mit getrennten Signalsorten.
