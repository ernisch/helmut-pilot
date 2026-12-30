# WP8-Methodenabbildung im Abdeckungsleser

Stand: 30.12.2026. Getrennter Fix zum synthetisch bestätigten Befund;
keine Produktionsänderung, keine Inhalts-, Rechte- oder Aktivierungsänderung.

## Ursache

Der vorbereitete Landesmodul-Pfad `rp-bb-plenum` trägt im Seed und im
Completeness-Modell die In-Memory-Methode `opendata_xml`; der DB-Seed-Generator
bildet `opendata_xml`/`api_xml` gemäß DB-CHECK auf `structured_download` ab.
`buildBetriebsabdeckung()` verglich die reale DB-Zeile direkt mit der
erwarteten In-Memory-Methode und stufte `rp-bb-plenum` deshalb als
`configurationDrift` ein. Die erwartete Policy mit den Klassen `plenum`,
`drucksachen`, `schriftliche_anfragen`, `gesetzgebung` wurde verworfen; in
`brandenburg-basis` fehlten dadurch `drucksachen` und `schriftliche_anfragen`.

## Fix

- Die DB-Methodenabbildung `dbMethod` liegt jetzt zentral in
  `lib/helmut/quellenarchitektur/seeds/landesmodule-quellen.js` und wird vom
  Seed-Generator `scripts/generate-landesmodul-seed.js` sowie vom normalen
  Abdeckungsleser `lib/helmut/quellenarchitektur/betriebsabdeckung.js` genutzt.
- Der Abdeckungsleser vergleicht die reale Methode mit `dbMethod(erwartete
  Methode)`; echte URL-, Parser- oder Methodenabweichungen bleiben
  `configurationDrift` und die betroffenen Pflichtklassen bleiben sichtbar.
- Der generierte Landesmodul-Seed bleibt bytegleich (`seed-drift-test`); es
  werden keine Inhalte, Rechte, Status- oder Aktivierungswerte geändert.

## Nachweis

- `scripts/betriebsabdeckung-test.js` **20/20** mit neuem Test durch
  `buildBetriebsabdeckung`: `rp-bb-plenum` mit DB-Methode
  `structured_download` wird ohne Drift anerkannt; `brandenburg-basis` meldet
  `drucksachen` und `schriftliche_anfragen` nicht mehr. Die Negativfälle
  echte URL-, Parser- und Methodenabweichung erzeugen weiter
  `configurationDrift = ["rp-bb-plenum"]`, fehlende Klassen und
  `pflichtklasse_fehlt`.
- Rot auf Basis `origin/main dce727b8`: `configurationDrift=["rp-bb-plenum"]`,
  `brandenburg-basis.missingClasses=["drucksachen","schriftliche_anfragen"]`.
- Ferner grün: `seed-drift-test`, `landesmodul-seed-test`,
  `paketvollstaendigkeit-test` 101 PASS, `abdeckungspruefung-test` 35/35.

## Regionale Versorgung Brandenburg (Prüfung unter bestehenden Grenzen)

Ein belegter aktiver Regionalweg für den Brandenburger Pflichtbereich liegt
nicht vor: `regional-brandenburg` ist lokal `prepared` und hat nur den
`paused/manual`-Weg `rp-bb-havel-amtsblatt` (`rights_review_required=true`,
nur Havel-Wahlkreise 16/17 der WP8 bzw. ausdrücklich eingetragene Stadtregion,
nicht allgemein Brandenburg/Potsdam), der zudem keine der sechs geforderten
Regionalklassen deckt. In Production fehlt die Paketzeile. Die amtlichen
Wahlkreis- und Ergebnisoriginale in `regionalerProfilbezug` sind Herkunfts-/
Originalverweise, keine freigegebenen automatischen Abrufwege; die
Landtagspfade gehören zu `brandenburg-basis`, die RSS-Wege auf
`landtag.brandenburg.de` bleiben ohne kommerzielle Textrechte/außerhalb der
robots-Ausnahme. Es ist kein passender freigegebener Weg belegbar; ein
Leereintrag wäre keine Reparatur. Die Schutzregel für
`regionalpaket:brandenburg` bleibt unverändert, solange keine wirksame
Regionalversorgung belegt ist.

**Genau fehlende Voraussetzung:** ein mit offiziellen Metadaten belegter,
laufend abrufbarer amtlicher Regionalweg für den geforderten Bereich (URL,
Methode, Parser, Serienfähigkeit), mit geklärter Nutzungsrechte-/Attributions-
basis und ausdrücklicher Paket-/Aktivierungsfreigabe. Für den Havel-Pfad
zusätzlich: belegter aktiver Havel-Mandatsbezug und Rechteklärung; für
`regional-brandenburg` insgesamt die Entscheidung, welche offiziellen
Regionalquellen die sechs Pflichtklassen belegt abdecken.
