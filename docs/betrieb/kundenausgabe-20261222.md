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

## Offen

- Die Ausgabe vom 22.12. wird nicht nachträglich ersetzt: Die Lage entsteht nur im Morgenlauf, und der Nachzug verlangt einen
  vorhandenen Lagetext. Wirkungsnachweis mit der Ausgabe vom 23.12. (06:45 bis 07:20 Uhr).
- Entwürfe mit nur zwei Absätzen, von denen einer unbelegt ist (16.12.), bleiben gesperrt.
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
