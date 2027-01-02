# Bundestag im Faktenmodus

## Quellenentscheidung vom 18.11.2026

Die in [#1211 dokumentierte Antwort des Bundestagsreferats IK 6](https://github.com/ernisch/helmut-pilot/issues/1211#issuecomment-6989446432)
bestätigt die Abgrenzung reiner Sitzungstermine und Tagesordnungspunkte von
geschützter Formulierung. Die Veröffentlichung der Sitzungsdaten gehört zur
amtlichen Aufgabe (vgl. [§§ 20, 61 GO-BT](https://www.bundestag.de/parlament/aufgaben/rechtsgrundlagen/go_btg)
und [Ältestenrat](https://www.bundestag.de/parlament/aeltestenrat)).
[§ 2 DNG](https://www.gesetze-im-internet.de/dng/__2.html) erfasst öffentlich
bereitgestellte Daten im Anwendungsbereich und lässt Dritt- und Zugangsbeschränkungen
unberührt. [§ 4 DNG](https://www.gesetze-im-internet.de/dng/__4.html) gestattet dort
kommerzielle Datennutzung. [§ 44a](https://www.gesetze-im-internet.de/urhg/__44a.html)
und [§ 44b UrhG](https://www.gesetze-im-internet.de/urhg/__44b.html) betreffen
unter ihren jeweiligen Voraussetzungen die vorübergehende Verarbeitung
rechtmäßig zugänglicher Inhalte. Die allgemeine
[Impressumsregel](https://www.bundestag.de/services/impressum) schränkt die
Übernahme geschützter Inhalte ein. DIP-Daten werden weiterhin nach der
[eigenen API-Regel](https://dip.bundestag.de/documents/nutzungsbedingungen_dip.pdf)
verarbeitet.

Die unabhängige punktuelle Prüfung mit HelmutBot bestätigte direkten HTTP 200
auf den fünf Einstiegen, den drei verlinkten Listen und den folgenden
Originalen. Keiner der geprüften Wege ist in
[robots.txt](https://www.bundestag.de/robots.txt) gesperrt. Die geprüften Antworten
hatten keinen TDM- oder Robots-Header und die HTML-Antworten keine einschlägigen
Metadaten. `/.well-known/tdmrep.json` ergab HTTP 404. Damit besteht für den
begrenzt automatisierten Faktenweg ein belegter Zugang ohne festgestellten
Nutzungsvorbehalt. Die Probe belegt Zugangsbedingungen zum Prüfzeitpunkt.

| Weg | Öffentlicher Einstieg | Dokumentierter Folgeabruf |
| --- | --- | --- |
| Arbeit und Soziales | [Tagesordnungen](https://www.bundestag.de/ausschuesse/a11_arbeit_soziales/tagesordnungen) | [Amtliche Liste](https://www.bundestag.de/ajax/filterlist/de/ausschuesse/a11_arbeit_soziales/tagesordnungen/1065836-1065836) und [PDF](https://www.bundestag.de/resource/blob/1231704/TO-45-Sitzung.pdf) |
| Wirtschaft und Energie | [Tagesordnungen](https://www.bundestag.de/ausschuesse/a09_wirtschaft/wp21_a09_Tagesordnung) | [Amtliche Liste](https://www.bundestag.de/ajax/filterlist/de/ausschuesse/a09_wirtschaft/wp21_a09_Tagesordnung/1057676-1057676) und [PDF](https://www.bundestag.de/resource/blob/1232506/to_59_11-11-2026_4-ergaenzung.pdf) |
| Digitales und Staatsmodernisierung | [Tagesordnungen](https://www.bundestag.de/ausschuesse/a23_digitales_staatsmodernisierung/tagesordnungen) | [Amtliche Liste](https://www.bundestag.de/ajax/filterlist/de/ausschuesse/a23_digitales_staatsmodernisierung/tagesordnungen/1073956-1073956) und [PDF](https://www.bundestag.de/resource/blob/1230840/TO-38-Sitzung.pdf) |
| Plenum | [Tagesordnungen](https://www.bundestag.de/parlament/plenum/tagesordnungen) | [PDF](https://www.bundestag.de/resource/blob/473452/Tagesordnung-komplett.pdf) mit gemeinsamem Programm |
| Sitzungskalender | [Amtlicher Kalender](https://www.bundestag.de/parlament/plenum/sitzungskalender) | [ICS 2026](https://www.bundestag.de/resource/blob/1103938/Parlamentstermine_2026_ics.ics) und [ICS 2027](https://www.bundestag.de/resource/blob/1193892/Parlamentstermine_2026_ics-1-.ics), Jahr aus den Terminfeldern |

### Nachtrag 02.01.2027: weitere Ausschüsse

Geprüft am 02.01.2027: `robots.txt` sperrt keine der Adressen, alle Seiten, Listen und PDF antworteten mit HTTP 200 und ohne Vorbehalt in den
Antwortköpfen. Einstieg ist jeweils `https://www.bundestag.de/ausschuesse/` mit dem Pfad unten, die Liste steht auf dieser Seite. Gespeichert
werden dieselben Tatsachen wie bei den ersten drei Ausschüssen. Die Kennungen stehen in `lib/helmut/quellen-bundestag-termine.js`.

| Ausschuss | Pfad | Ausschuss | Pfad |
| --- | --- | --- | --- |
| Finanzen | `a07_finanzen/wp21_a07_Tagesordnung` | Haushalt | `a08_haushalt/tagesordnungen` |
| Gesundheit | `gesundheit/tagesordnungen` | Inneres | `inneres/tagesordnungen` |
| Auswärtiges | `a03_auswaertiges/tagesordnungen` | Verteidigung | `verteidigung/tagesordnungen` |
| Recht, Verbraucherschutz | `recht-verbraucherschutz/tagesordnungen` | Verkehr | `verkehr/tagesordnungen` |
| Bildung, Familie | `a13_Bildung-Familie-Senioren-Frauen-und-Jugend/tagesordnungen` | Umwelt | `umwelt/tagesordnungen` |
| Landwirtschaft | `Landwirtschaft/wp21_a10_Tagesordnungen` | Wohnen, Kommunen | `a24_wohnen/Tagesordnungen` |
| Forschung | `forschung/tagesordnungen` | Entwicklung | `entwicklung/tagesordnungen` |
| Europäische Union | `europa/tagesordnungen` | Kultur, Medien | `a22_kultur/tagesordnungen` |
| Menschenrechte | `a17_menschenrechte/tagesordnungen` | Tourismus | `a20_tourismus/tagesordnungen` |
| Sport, Ehrenamt | `sport_und_ehrenamt/tagesordnungen` | Wahlprüfung, Immunität | `geschaeftsordnung/tagesordnungen` |

Nicht dabei ist der Petitionsausschuss: Seine Seite listet nur Berichte über öffentliche Sitzungen, keine Tagesordnungen.
Migration: `20270102210000_bundestag_ausschuss_tagesordnungen.sql`, noch nicht angewendet.

HTML, PDF und ICS bleiben zur Faktenerkennung kurzzeitig im Arbeitsspeicher.
Der vorhandene Quellenjob prüft der Reihe nach Katalog und Rechte,
`robots.txt`, Abrufziel und Antwortsignale. Weiterleitungen werden vor einem
Folgeabruf gestoppt. Eine erkannte Zugriffssperre wird im bestehenden Auftrag
vertagt. Bei HTTP 429 gilt mindestens der spätere Zeitpunkt aus `Retry-After`
und dem bestehenden Backoff. Neue Aufträge desselben Wegs berücksichtigen die
noch laufende Sperre. Es gelten dieselben Abruffenster, Anbieter- und Originalgrenzen.
Je Original wird die bestehende Tagesquote reserviert. Das Speicherschema v2
lässt Original-URL, Herausgeber, Abrufzeit, Hashes, Termin- und Drucksachennummern,
Fristen und Fassungsmerkmale zu. Betrefftexte und rohe ICS-IDs entfallen.
Der bestehende Hash-Readback bestätigt den Quellenstand. Dieser Zweig erzeugt
keine Rohtextzeilen, Bilder, Modellarbeit, persönlichen Termine oder Trainingsdaten.

Der Quellenhinweis in Lage und Briefing nennt den Deutschen Bundestag, die
bearbeitete Faktenauswahl und den Originalverweis. Listenveröffentlichung und
PDF-Stand werden getrennt geführt. Arbeit und Soziales bleibt beim belegten
Nummernkonflikt 45/44 ungeklärt. Das gemeinsame Plenarprogramm lässt eine
Verbindung zum gesamten Dokument über eine Drucksachennummer zu. Ein einzelner
Sitzungstag oder TOP folgt daraus nicht. Der Wochenkalender belegt Wochen,
keinen konkreten Vorgang. Die seit PR #1261 bestehende Briefingauswahl verlangt
für eine Priorität einen gültigen Tagesanlass, einen eindeutigen DIP-Vorgang,
einen aktuellen Ausschussbeleg und passenden Mandatsbezug. Eine nicht eindeutig
einer Drucksache zugeordnete Frist bei mehreren Drucksachen bleibt beim TOP
und begründet keine vorgangsbezogene Frist.

Nachtrag 02.01.2027: Jede Briefingkarte zeigt höchstens einen nächsten amtlichen Termin
(`lib/helmut/briefing-amtlicher-termin.js`). Er entsteht nur aus der wörtlichen Drucksachennummer
der Tagesordnung, wird bei jedem Lesen gegen den aktuellen Terminstand neu bestimmt und entfällt
bei Absage, ungeklärter Änderung, Mehrdeutigkeit oder einem Stand älter als 24 Stunden.
Eine „Änderungs-/Ergänzungsmitteilung“ gilt nur als Ergänzung, wenn ihr ganzer Text aus bekannten
Mustern besteht (`lib/helmut/quellen-bundestag-mitteilung.js`, abgeleitet aus drei aufgezeichneten
Mitteilungen zweier Ausschüsse). Bleibt Text unerklärt, hat die Sitzung keinen Termin und keinen
Tagesauftrag. Ausnahme sind Titel und Namen einer neuen Vorlage: Sie sind frei formuliert und werden nur
gegen eine Wortliste geprüft. Ein Hinweis ohne diese Wörter fiele dort nicht auf.
Eine andere Uhrzeit gilt nur mit dem Satz „Der Sitzungsbeginn wird von … Uhr auf … Uhr geändert“, der an
die vorige Fassung anschließt, auch bei einer Neufassung. Weicht die Uhrzeit im Listeneintrag ab, entfällt
der Termin, bis eine Mitteilung genau diese Uhrzeit erklärt. In Tagesordnungen selbst erkennt der Leser
abgesetzte Punkte an einer Wortliste. Aus dem PDF einer Tagesordnung hält er den Termin zurück, wenn vor dem
ersten TOP eindeutig die Sitzung oder ihr Beginn abgesagt oder geändert wird (bekannte Sätze, „Sitzung
entfällt/abgesagt“ in eigener Zeile, neuer Beginn oder Termin). Andere Formulierungen erkennt er nicht,
auch nicht „ENTFÄLLT“ oder „Anhörung entfällt“ ohne das Wort Sitzung. Einen anderen Raum im Kopf einer
Mitteilung erkennt er nicht.

## Gebundene Katalogaktivierung

Vorwert in Helmut-Production `ddckuvvpcytqbyfmbvie` am 18.11.2026 rein lesend
bestätigt. Null Terminwege, null gleichlautende URLs, null Terminstandzeilen,
vorhandener aktiver Bundestagsherausgeber und vier bereits aktive Pakete.
Die Transaktion ist ausschließlich nach positivem unabhängigen Review, beiden
Pflichtchecks am selben Kopf, regulärem Merge und READY auf dem Production-Alias
auszuführen. Kostenfreiraum und fehlende parallele Änderungen vorab erneut prüfen.
Sie fügt fünf Wege und fünf Paketlinks atomar ein. Startstatus `needs_review`
bildet die noch fehlende Produktionshistorie ab. Aktivierung `auto` bindet jeden
Weg an sein bereits aktives Paket. Eine Wiederholung erkennt ausschließlich
vollständig identische Zeilen. Drift oder unbekannter Ausgang erfordern lesenden
Abgleich. Die Transaktion installiert keine Migration und ändert keine Pakete,
Profile, Tagespläne, Quoten oder Crontermine.

```sql
BEGIN;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '2s';
DO $activation$
DECLARE
  weg record;
  bestand public.retrieval_paths%ROWTYPE;
  paketanzahl integer;
  linkanzahl integer;
BEGIN
  PERFORM id FROM public.publishers
    WHERE id = 'publisher-bundestag.de' AND canonical_domain = 'bundestag.de'
      AND publisher_type = 'parliament' AND evidence_role = 'official_primary'
      AND lifecycle_status = 'active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'bundestag-fakten:herausgeber'; END IF;

  PERFORM id FROM public.source_packages
    WHERE id IN ('pkg-arbeit-und-soziales', 'pkg-fach-wirtschaft-energie',
      'pkg-fach-digitales-staatsmodernisierung', 'pkg-bund-basis')
      AND status = 'active' AND political_level = 'bund' AND geography_id = 'geo-bund'
    ORDER BY id FOR SHARE;
  GET DIAGNOSTICS paketanzahl = ROW_COUNT;
  IF paketanzahl <> 4 THEN RAISE EXCEPTION 'bundestag-fakten:pakete'; END IF;

  FOR weg IN SELECT * FROM (VALUES
    ('bt-termine-arbeit-soziales', 'Arbeit und Soziales: Tagesordnungen',
      'https://www.bundestag.de/ausschuesse/a11_arbeit_soziales/tagesordnungen', 'pkg-arbeit-und-soziales'),
    ('bt-termine-digitales', 'Digitales und Staatsmodernisierung: Tagesordnungen',
      'https://www.bundestag.de/ausschuesse/a23_digitales_staatsmodernisierung/tagesordnungen', 'pkg-fach-digitales-staatsmodernisierung'),
    ('bt-termine-plenum', 'Deutscher Bundestag: Plenartagesordnungen',
      'https://www.bundestag.de/parlament/plenum/tagesordnungen', 'pkg-bund-basis'),
    ('bt-termine-sitzungswochen', 'Deutscher Bundestag: Sitzungskalender',
      'https://www.bundestag.de/parlament/plenum/sitzungskalender', 'pkg-bund-basis'),
    ('bt-termine-wirtschaft-energie', 'Wirtschaft und Energie: Tagesordnungen',
      'https://www.bundestag.de/ausschuesse/a09_wirtschaft/wp21_a09_Tagesordnung', 'pkg-fach-wirtschaft-energie')
    ) AS v(source_id, name, url, package_id)
  LOOP
    IF EXISTS (SELECT 1 FROM public.retrieval_paths WHERE id <> 'rp-' || weg.source_id
      AND (url = weg.url OR legacy_source_id = weg.source_id)) THEN
      RAISE EXCEPTION 'bundestag-fakten:duplikat %', weg.source_id;
    END IF;

    SELECT * INTO bestand FROM public.retrieval_paths
      WHERE id = 'rp-' || weg.source_id FOR UPDATE;
    IF NOT FOUND THEN
      INSERT INTO public.retrieval_paths
        (id, legacy_source_id, publisher_id, name, method, url, parser, status, activation_mode, represents_type)
      VALUES ('rp-' || weg.source_id, weg.source_id, 'publisher-bundestag.de', weg.name,
        'structured_download', weg.url, 'bundestag-termine-v2', 'needs_review', 'auto', 'parliament');
      INSERT INTO public.package_paths(package_id, retrieval_path_id)
      VALUES (weg.package_id, 'rp-' || weg.source_id);
    ELSE
      PERFORM package_id FROM public.package_paths WHERE retrieval_path_id = bestand.id FOR SHARE;
      GET DIAGNOSTICS linkanzahl = ROW_COUNT;
      IF ROW(bestand.legacy_source_id, bestand.publisher_id, bestand.name, bestand.method, bestand.url,
          bestand.parser, bestand.status, bestand.activation_mode, bestand.represents_type, bestand.priority,
          bestand.is_critical, bestand.error_streak)
        IS DISTINCT FROM ROW(weg.source_id, 'publisher-bundestag.de', weg.name, 'structured_download', weg.url,
          'bundestag-termine-v2', 'needs_review', 'auto', 'parliament', 60, false, 0)
        OR bestand.last_success_at IS NOT NULL OR bestand.last_error IS NOT NULL
        OR bestand.expected_frequency IS NOT NULL OR bestand.max_items IS NOT NULL OR bestand.query IS NOT NULL
        OR linkanzahl <> 1 OR NOT EXISTS (SELECT 1 FROM public.package_paths
          WHERE retrieval_path_id = bestand.id AND package_id = weg.package_id) THEN
        RAISE EXCEPTION 'bundestag-fakten:vorwert %', weg.source_id;
      END IF;
    END IF;
  END LOOP;
END;
$activation$;
COMMIT;
```

Rückweg ist die atomare Pausierung der fünf eigenen Wege auf `paused/manual`
unter exakter Bindung an die lesend bestätigten Identitäten und Vorwerte.
Pakete, übrige Wege, gespeicherte Faktenbelege und Kostenquittungen bleiben
erhalten. Bei abweichendem Vorwert sofort anhalten und den betroffenen Weg
neu abgleichen.

## Nachweis im Regelbetrieb

Nach dem Katalog-Readback am nächsten regulären Quellenfenster je Weg
Jobausgang und zugehörige v2-Standzeile prüfen. Merkmale sind die echte Original-URL,
Bytehash, Listennachweis, Abrufzeit, Fassungsdatum bzw. Datum der Sitzung und die
sichere Faktenprojektion. Danach vorhandene DIP-Zuordnung und das reguläre Lage-
oder Briefingpaket lesen. Unklare Fassungen, fehlende Relevanz und fehlender
Tagesanlass bleiben sichtbar offen. Eine HTTP-Stichprobe oder eine CI-Fixture
ersetzt keinen Produktbeleg. Keine Zusatzfenster oder Modelltests.

Auftrag und laufende Nachweise in [#1218](https://github.com/ernisch/helmut-pilot/issues/1218#issuecomment-6989452610).
