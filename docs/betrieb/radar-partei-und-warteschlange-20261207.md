# Radar-Partei und Warteschlange — Nachprüfung zur Abnahme 07.12.2026

**Zweck:** Fehlerhafte Bewertung der Abnahme vom 07.12. korrigieren. Zwei Fragen
prüfen: (1) Nutzt der Radar für `pilotmandat` die richtige Partei und zeigt er eigene
Veröffentlichungen? (2) Warum stehen 12.888 offene Wissensobjekte, aber nur rund
950 wartende Aufträge? Alles rein lesend, keine Schreibzugriffe, kein Altbestand
neu verarbeitet. Zeiten Berlin.

## 1 · Parteizugehörigkeit ist korrekt

- `mandate_profiles` `pilotmandat`: `partei = Die Linke`, `fraktion = Die Linke`,
  `politische_ebene = bundestag`, `bundesland = Niedersachsen`, `aktiv = true`.
- `decisions` (700) für `pilotmandat`: `matched_features` mit `type: partei` enthält
  ausschließlich `Die Linke` (65 Einträge); 0 SPD/CDU/AfD. Das Matching nutzt die
  richtige Partei.

## 2 · Eigene Veröffentlichungen erscheinen im Live-Pfad

- Die Kundenoberfläche liest `/api/briefing/latest`. Dieser frische Pfad ruft
  `radar-veroeffentlichungen.ergaenze(...)` auf und ergänzt bis zu 3 eigene
  Originalmeldungen je Reiter (Fraktion/Partei) im 7-Tage-Fenster.
- Production-Beleg: 8 `raw_documents` der Quelle `linksfraktion` (dielinkebt.de),
  `link_type = direct`, publiziert 30.11.–02.12., alle mit bestätigtem
  `document_findings` (direct). 7 sind mit einem Wissensobjekt samt `vorgang_id`
  verknüpft, 1 ohne Link. Damit liefert der Live-Pfad eigenen Fraktionsinhalt.
- Gezielter Test `scripts/radar-einzelartikel-titelbindung-test.js`: 14/14 PASS,
  darunter „App-Leser ergänzt Originalmeldungen …" mit genau diesem
  `linksfraktion`/dielinkebt.de-Fall.

## 3 · Warum die Abnahme „0" sah (Korrektur)

- Die Abnahme las `GET /api/cron/briefing-nachweis?mandat=pilotmandat&tag=2026-12-07`.
  Mit `tag` nutzt der Server den **gespeicherten** Nachweispfad
  (`aktuellGespeichert`) — bewusst ohne Live-Ergänzung.
- Im gespeicherten Stand `bf-pilotmandat-mandatsbriefing-2026-12-07` gilt:
  `anzeige.environment.party = 0`, aber Rohbestand `environment.party = 1`. Der
  eine Roh-Treffer ist die Fraktionsmeldung vom 29.11. 20:45Z; sie ist heute älter
  als 7 Tage. Der strenge Anzeigefilter (`radarAnzeige`) und das 7-Tage-Fenster
  blenden sie aus. Die neueren Eigen-Meldungen (30.11.–02.12.) erscheinen nur im
  Live-Pfad, nicht im gespeicherten Nachweis.
- **Korrektur der Bewertung:** „Radar by design, kein Bug" war für den
  gespeicherten Nachweis richtig, aber als Aussage über die **Kundenansicht**
  falsch. Richtig ist: Partei korrekt; eigene Veröffentlichungen erreichen die
  Live-Anzeige; der gespeicherte Nachweis zeigt sie nicht.

## 4 · Warteschlange vs. offene Wissensobjekte

Momentaufnahme 07.12. (Werte zeitabhängig; zwischen zwei Messungen regulär
verschoben: 967→949 wartend, 35→0 fällig):

- `helmut_jobs`: `wartend` 949 (854 `document_understanding`, 95 `source_fetch`),
  **0 aktuell fällig**; `fehlgeschlagen` 6.581 (5.693 fällig); `erledigt` 29.401.
- `knowledge_objects` (19.745): `pending` 12.888, `neu` 6.853, `ausgeschlossen` 2,
  `update` 2. Von den `pending`: Understanding `pending` 12.648, `failed` 234,
  `complete` 0.
- Altersverteilung der 12.888 `pending`: nur **2** in den letzten 72 h aktualisiert,
  311 in 3–14 Tagen, **12.575 älter als 14 Tage**; **12.879 ohne `best_source_url`**
  (99,9 %).

**Erklärung:** Die 12.888 „offenen" Objekte sind kein Rückstand an bearbeitbaren
Aufträgen, sondern kumulierter Altbestand ohne gebundene Primärquelle. Der aktive,
relevanzgefilterte Zulauf ist die Warteschlange (949 Jobs). Die Fehlgründe der
6.581 fehlgeschlagenen Jobs sind überwiegend bewusste Abschlüsse: 1.955 außerhalb
des Relevanzfensters, 987 kein bestätigtes Artikelziel, **706 Altbestand vor
Tagesbetrieb-202611** (deckungsgleich mit der Gelddeckel-Schließung vom 29.11.),
562 Profilbindung abweichend, 524 Quellenstand nicht bestätigt, 469 Quellenbedarf
entfallen, 337 Warteschlangen-Obergrenze. Kein erneutes Verarbeiten dieser
Altbestände; das wäre Kostenrisiko ohne Produktnutzen.

## 5 · Ergebnis

- Kein nachgewiesener Softwarefehler. Keine Codeänderung, keine neuen Funktionen,
  keine Wiederholung bestandener Tests, kein neuer Morgenlauf, kein
  Production-Schreibzugriff.
- Korrigiert wird ausschließlich die Bewertung in
  [morgenbriefing-manual-20261207.md](morgenbriefing-manual-20261207.md) §5/§8 und
  [CURRENT_STATE.md](../CURRENT_STATE.md) Zeile 2.

## 6 · Offene CEO-Punkte

1. **Nachweis vs. Kundenansicht:** Der gespeicherte `tag`-Nachweis zeigt den Radar
   ohne Live-Ergänzung. Für Abnahmen künftig `/api/briefing/latest` (Kundenpfad)
   messen oder den Unterschied im Nachweis ausweisen.
2. **Kommunikationsriegel** bleibt aktiv (`kommunikationGesperrt:true`); Aufhebung
   ist GO-pflichtig.
3. **Radar-Transparenz:** optional ein Hinweis „Anzeige nur belegtes Material".
