# Radar- und Lage-Quellenkern (04.12.2026)

## Anlass

Der Radar zeigte im Rentenvorgang `vg-koalitionsstreit-20261126-fa47a6` den
Spanien-Wahlartikel (ZDFheute, 29.11.2026) als neueste Primaerquelle und zaehlte
ihn mit. Die Lage-Karte desselben Vorgangs trug denselben Fremdtitel. Ursache:
Das Formwort „Koalition“ wirkte als Identitaetsanker; die gespeicherte
Dokumentverknuepfung verband den Auslandsartikel mit den Rentenartikeln.

## Umsetzung

- **#1506 / `02111626` — Radar.** „Koalition/Koalitionen/Koalitions“ ist
  Formwort, kein Identitaetsanker. `quellenkern` (Union-Find ueber
  `docsShareEvent` in beiden Richtungen, nur eine eindeutig groesste Gruppe,
  3–60 Quellen, sonst unveraendert) filtert Anzeige und Zaehlung. Die
  Hold-Pruefung sieht weiterhin die ungefilterten Quellen.
- **#1507 / `11770d6b` — Lage.** `quellenkern` liegt jetzt zentral in
  `lib/helmut/vorgang-identity.js`; `radarState.verbundeneQuellen` bleibt
  Alias. Der Lage-Producer baut Karten aus dem Kern der **rohen** Quellen
  (mit Kurzfassung). Narrativ-Eingang und `quellenHash`/`koSetHash` bleiben
  unveraendert, damit ein vorhandener gepruefter Lage-Text seine Bindung
  behaelt. Eine allgemeine Abgabe-Korrektur aus oeffentlichen DTOs wurde
  verworfen, weil dort die Kurzfassung fehlt und legitime Quellen verloren
  gehen koennten.
- **#1508 / `b363ac89` — Altbestand.** Eng begrenzte Bruecke im Abgabepfad
  fuer die vor #1507 gespeicherte Lage-Karte: nur der belegte Vorgang und die
  belegte ZDFheute-URL werden entfernt; Titel, Quellen, `sourceCount` und
  Chronologie folgen deterministisch den verbleibenden Quellen. Keine
  allgemeine Quellenfilterung, keine Ablage- oder Narrativ-Aenderung.

## Tests

- `scripts/radar-einzelartikel-titelbindung-test.js` 14/14
- `scripts/vorgang-verfahrensgattungen-test.js` 9/9
- `scripts/publication-eligibility-test.js` 12/12
- `scripts/briefing-volltext-erhalt-test.js` 6/6
- `scripts/briefing-altstand-nachzug-test.js` 7/7
- `scripts/briefing-gepruefter-teilstand-test.js` 10/10
- `scripts/lage-cacheonly-test.js` 9/9

## Production-Belege (Berliner Zeit)

- Runtime `b363ac89` (Asset-Version der Startseite), 15:11.
- App-Kundenansicht 15:12: 45 Karten (1 Sofort, 3 Beobachten, 41 Ignorieren),
  0 leere Titel, max. 78 Zeichen, Kopf „Kein neuer Tagesanlass — Stand in der
  Lage“, 2 Lage-Absaetze mit 2 Quellen, 4 Radar-Dynamiken, Koalitions-Dynamik 0.
- Lage-Karte Koalitionsstreit: 9 Quellen, Titel n-tv, kein Spanien-Artikel.
  „Spanien“ erscheint nur noch im legitimen Linke-Pressemitteilungs-Item.
- Gespeicherter Tag: 58 Karten (2/4/52), 6 Dynamiken, 0 leere Titel, max. 80,
  Koalitions-Dynamik 0.
- Versorgung: 75/75 faellige Quellen geliefert, 54 vollstaendig; 41
  Pflichtquellen, 41 geliefert, 20 vollstaendig (21 mit Luecken). Zustand
  `offen`; die App zeigt „Stand unvollstaendig“ und die konkrete Abdeckung.
- Vorher/Nachher: vor #1506 Spanien-Dynamik mit 8 Quellen; nach #1508 keine
  Quellenvermixung im Koalitions-/Rentenvorgang.

## Kontrollierte Neuberechnung (0 KI)

- 14:31 UTC: GET `/api/cron/morning-briefing`; HTTP 200, `ok:false`,
  `reason:morgenversorgung-unvollstaendig`; `paketBeleg.gespeichert:false`,
  `verifiziert:false`, `vollstaendig:false`,
  `fehler:morgenpaket-nicht-bestaetigt`; Push uebersprungen;
  `frischeBeleg.status:fehler`, gespeichert und verifiziert.
- Datenbank unveraendert: `bf-pilotmandat-mandatsbriefing-2026-12-04`,
  06:20:31Z, 45 Items, InhaltHash `07dd62e8…`. Die App zeigt weiter den
  Morgen-Erfolg (`aktuell:true`).
- Ursache nach Code- und Cache-Stand: Die cacheOnly-Lage liefert
  `pendingNarrative`; der bestehende Volltextschutz verhindert das
  Ueberschreiben des gespeicherten 2-Absatz-Textes. Kein KI-Aufruf, kein
  Schreibverlust, kein Retry.
- Folge: Der 57-Karten-Live-Stand ist nicht persistiert; die App bleibt der
  45-Karten-Morgenstand. Fuer eine Persistenz ist der naechste Morgenlauf oder
  eine ausdrueckliche Freigabe einer Lage-Neuerzeugung (KI) innerhalb des
  bestehenden 2-USD-Tagesbudgets erforderlich.

## Verbleibende Punkte

- Teilversorgung: 21 Pflichtquellen mit Luecken; die App zeigt den Teilstand
  ehrlich. Das ist kein Vollversorgungsnachweis.
- Der gespeicherte Altstand enthaelt den Spanien-Beleg noch in der Ablage; die
  Abgabe korrigiert die sichtbare Karte, der Producer baut ab dem naechsten
  Paket sauber.
