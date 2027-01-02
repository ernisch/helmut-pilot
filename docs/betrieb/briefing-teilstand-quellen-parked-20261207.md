# Briefing-Teilstand redaktionell + Quellenursache — 07.12.2026

## Ausgangslage (menschliche Produktabnahme gescheitert)

Für `pilotmandat` waren 36 Inhalte im Tagespaket
`bf-pilotmandat-mandatsbriefing-2026-12-07` gespeichert (`payload.briefing.items`),
das Briefing zeigte aber nur Statusmeldungen und einen Verweis auf die Lage.

## Ursache 1 — Anzeige (Inhalt versteckt)

Die geprüften Einordnungen lagen im Client hinter einem aufklappbaren
`<details>` („Geprüfte Einordnungen aus der Lage ansehen"). Zusätzlich nannte
der Lückenzustand belegte Vorgänge nur als Zahl. Damit war im sichtbaren
Erststand kein redaktioneller Inhalt vorhanden.

## Ursache 2 — Quellenversorgung `pflichtAbrufabdeckung 27/41`

- 744 `document_understanding`-Jobs standen `wartend` mit
  `zurueckgestellt: titel-only: …` (bewusst geparkter, textloser Artikel;
  Nachschau 09.–14.12.). Dazu 61 `verstehen-uebersprungen` und 20
  `artikelkontext-offen` (echte Vertagungen).
- `leseOffenenArtikelauftrag` behandelte JEDEN `wartend`-Job als offen. Ein
  einzelner geparkter Nur-Titel-Artikel blockierte damit den ganzen Feed
  (`source_fetch` → `artikelabschluss-noch-offen`), bevor der nächste Artikel
  verarbeitet wurde.
- Folge: `pflichtAbrufabdeckung` blieb bei 27/41 → `versorgung: offen` →
  Lückenzustand (kind `gap`) statt Vollstand.

Die zentrale Klassifikation (`quellen-abschluss.js`) stuft `titel-only` / gewollt
/ abseits ausdrücklich als „keine offene Analysearbeit" ein. Die Pipeline und
der Versorgungsstand folgten dieser Regel für `wartend` noch nicht.

## Fix (kleinste Wurzelkorrektur)

1. `client.js`: `<details>` entfernt — geprüfte Absätze stehen offen in
   `.ui-briefing-teilstand-inhalt`. Neue Stand-Karten im Lückenzustand
   (`renderHstandStandKarten`, max. 3): Titel, Entscheidungs-Chip, Kurzfassung,
   „Warum das wichtig ist", „Quelle öffnen · Herausgeber", Datum
   („Veröffentlicht" nur bei echtem Publikationsdatum, sonst „Abgerufen"),
   Quellenhinweis. Auswahl unverändert streng: nur `decision != "Ignorieren"`
   **und** belegte, direkt öffnende https-Quelle. Keine Tagespriorität erfunden;
   Kicker „Belegter Stand — keine heutige Tagespriorität".
2. `lib/helmut/scalable-pipeline.js` (`leseOffenenArtikelauftrag`): `wartend`
   mit Abschlussklasse ≠ `fehler` ist nicht offen (geparkter Nur-Titel-Abschluss
   sperrt den Feed nicht mehr). `laeuft` und unklassifiziertes `wartend` bleiben
   offen.
3. `lib/helmut/quellen-versorgungsstand.js` (`lesePflichtAnalysen`): `wartend`
   zählt nur bei Klasse `fehler` als offen; `titel-only`/gewollt/abseits nicht.
   `verstehen-uebersprungen`/`artikelkontext-offen` bleiben Klasse `fehler` und
   damit offen — konservativ unverändert.
4. `scripts/browser-smoke-test.js`: zwei Stellen prüfen nun offene Absätze statt
   Klick auf das entfernte Klapp-Element.

## Prüfbelege

- Echte Kundenansicht mit den real gespeicherten Werten des Pakets
  `bf-pilotmandat-mandatsbriefing-2026-12-07` durch die echte
  `renderHelmutStandView()` gerendert: 3 Stand-Karten (FDP 60 „Sofort
  reagieren", 03.12.2026 12:00 Berlin; Lipödem 56, 25.11.2026; Endometriose
  54, 26.11.2026), je mit Direktquelle, Herausgeber und Datumszeile; die
  Zeile darüber nennt „5 belegte relevante Vorgänge mit Quellennachweis";
  der als `Ignorieren` markierte Vorgang erscheint nicht; kein `<details>` im
  Stand-Block; ehrliche „keine heutige Tagespriorität".
- Kompakter Produktionspfad (Herausgeber als `sourceName`) separat gerendert:
  Attribution erscheint im Quellenlink.
- Gezielte Suiten: `quellen-versorgungsstand` 16/16, `helmut-tab-ui` 138/138,
  `briefing-gepruefter-teilstand` 11/11, `briefing-versorgung` 10/10,
  `artikel-versionskonflikt` 22/22, `quellen-inhaltsversorgung-queue` 39/39,
  `quellen-pflichtanalyse` 20/20, `quellen-gewollt-geschlossen` grün;
  `node --check` aller geänderten JS-Dateien grün.

## Offen / ehrlich

- `pruefung.bestanden: false` bleibt: es gibt keinen belegten Tagesanlass; die
  Stand-Karten sind ausdrücklich keine Tagespriorität.
- Die Abdeckung erholt sich erst mit dem nächsten regulären Quellenlauf, der die
  zuvor blockierten Feeds abruft. Keine geparkten Nur-Titel-Jobs wurden
  reaktiviert; keine Qualitätsprüfung abgeschwächt.
