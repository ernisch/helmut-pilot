# Stellenanzeigen kosten keinen Modellaufruf (30.11.2026)

**Status:** verdrahtet und getestet. Kein neuer DB-Status, keine Migration.

## 1 · Anlass

Ein Diakonie-Feed lieferte „Pflegefachkraft (m/w/d)" als Nachricht. Solche Treffer
kosteten einen bezahlten Verstehenslauf und lieferten keinen politischen Inhalt.
Der Filter lag seit #1409 fertig vor, war aber bewusst **nicht** verdrahtet.

## 2 · Änderung

`lib/helmut/scalable-pipeline.js` prüft in `handleDocumentUnderstanding` **vor** dem
bezahlten Pfad:

> Sind alle Dokumente des Auftrags laut `lib/helmut/nicht-politisch.js` eindeutige
> Stellenanzeigen, endet der Auftrag mit `nicht-mehr-relevant: stellenanzeige`.

Damit gilt der Auftrag als **bewusster Abschluss** (bestehende Klasse
`nicht-mehr-relevant`, siehe `quellen-abschluss.js`): kein neuer Status, keine
Migration, keine Sperre der Automatik, keine Modellkosten.

Der Filter bleibt eng: nur eindeutige Anzeigen-Signale **im Titel**; politische
Begriffe (Mindestlohn, Tarif, Ausschuss, Fraktion …) haben Vorrang. Das
Rohdokument bleibt vollständig erhalten — Radar und Nachweis funktionieren
unverändert.

## 3 · Abnahme

* `scripts/nicht-politisch-verdrahtung-test.js` (neu): Anzeige endet vor dem
  Modellaufruf und ist ein bewusster Abschluss; „Mindestlohn: Wir suchen neue
  Regeln" wird nicht gefiltert.
* `scripts/nicht-politisch-test.js` 4/4
* `scripts/quellen-gewollt-geschlossen-test.js` 5 Fälle / 16 Klassifikationen
* `scripts/artikel-abseits-test.js` 8/8
* `scripts/quellen-inhaltsversorgung-queue-test.js` 34/34
* `scripts/verstehen-restzeit-test.js` 56/56

## 4 · Grenze

Der Filter erkennt nur Anzeigen. Der größere Gratis-Vorfilter („nur auswerten,
wenn der Titel Partei, Fraktion, Ausschuss, Thema, Wahlkreis oder Ministerium
nennt") ist **nicht** Teil dieser Änderung; er braucht eine eigene Messung, damit
kein relevanter Titel verloren geht.
