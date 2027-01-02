# Teilbriefing ohne Tagesquittung sichtbar — 07.12.2026

## Befund (Kundenansicht)

Am 07.12. lagen fuer `pilotmandat` **36 gespeicherte Briefinginhalte** im Tagespaket
`bf-pilotmandat-mandatsbriefing-2026-12-07` (`available=true`). Die Kundenansicht
zeigte trotzdem **kein Teilbriefing**. Grund war kein fehlender Inhalt, sondern
die Auslieferungssperre.

## Ursache

- Fuer den 07.12. existierte **keine `morgenlage`-Erfolgsquittung** (letzter
  Erfolg 05.12.). Der Leser setzte damit `mitBindung=false` → `bound=false`.
- `vorlaeufigerBriefingstand(..., {bound:false})` gab bislang `null` zurueck.
  Der Zweig `teil.abschluss === "offen"` war toter Code, weil der Erzeuger das
  Feld nie setzte.
- Zusaetzlich setzte `decorateBriefingFreshness` fuer den Teilstand
  `staleState=true`. Der Client verwarf dadurch den Block.

## Fix (fail-closed)

- Ein **vollstaendig geprueftes** Tagespaket bleibt ohne Quittung sichtbar, aber
  ausdruecklich als **ungebunden** markiert: Marker-Feld `quittungGebunden:false`,
  Paketstatus ebenfalls `false`.
- Alle bisherigen Gates bleiben: gueltiger Lagetext je Absatz, genau ein
  Vorgang, mindestens eine Originalquelle je Absatz, passender Profil-/Mandanten-
  und Tagesbezug, `fromCache=true`, kein Teilstand, keine Sperre, Versorgung
  `offen`, kein vorhandener Primary.
- Fehlende, manipulierte, unlesbare oder fremde Quittung, fehlerhafte Quellen-/
  Textbindung, `errorState`, unbekannte Versorgung und `staleState` liefern
  weiterhin **nichts**.
- Kopf und Hinweis unterscheiden ehrlich: gebundener Morgenlauf („Abschlussquittung
  fehlt noch") vs. ungebunden („noch keine Quittung belegt"). Kein `staleState`
  fuer den geprueften Teilstand.

## Belege

- Unit/Client (echtes `client.js` im vm): `scripts/briefing-gepruefter-teilstand-test.js` **11/11 PASS**.
- Browser Desktop + Mobil (echte Kundenansicht, `--briefing-teilstand`):
  **7 PASS, 0 FAIL**, inkl. neuem Fall „Geprüfter Teilstand bleibt ohne
  Tagesquittung sichtbar und ausdrücklich ungebunden".
- Angrenzend gruen: `briefing-frische-e2e` 70, `tagespaket-auslieferung` 27,
  `morgen-paketnachweis` 24, `radar-einzelartikel-titelbindung` 14.

## Offen

- Wirkung erst nach regulaerem Deployment: naechster Morgenlauf rein lesend
  pruefen (Teilbriefing + „keine Quittung vor", Kopf nicht „Aktuell"). Kein
  zusaetzlicher Modell-/Testlauf ausgeloest.
