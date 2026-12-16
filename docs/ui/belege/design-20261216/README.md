# Design 2026-12 — Prüfbelege (nur Darstellung)

Stand: 16.12.2026 (Nachbesserung nach erster Abnahme). Änderung: ausschließlich eine neue CSS-Schicht am Ende von
`styles.css`. Kein Markup, kein JS, keine Daten, keine Tests geändert.

## Bilder
- `voll|lagenteil|teilbriefing|luecke-…`: Dunkel/Hell, 390 und 1440 px; oben vorher (main), unten nachher.
- `zusatz-…`: Vorgangsdetail, Radar-Reiter, Einstellungen, Anmeldung (nachher).
- `buero-mit-entwurf-…`: Büro mit drei Themen, Formatwahl und ausgefülltem Entwurf (nachher).
- `admin-…`: Admin-Bereiche mit lokalen Testdaten (Skript `admin-screenshots.js`-Ablauf), vorher links, nachher rechts.
Alle Daten sind synthetisch (Fixtures der Browser-Smoke-Suite bzw. im Browser eingesetzte Testthemen, Büro-Entwurf
nur im Browserzustand der Prüfung). Keine Produktion, keine Modellaufrufe.

## Nichts geht verloren (Nachweis)
- Kategorie („Vorgang“), Zählnummern und Datumszeile der Seiten sind in den Listen wieder sichtbar (erste Fassung hatte sie
  ausgeblendet; Abnahmeregel: nur ruhiger gestalten, nichts entfernen).
- Textvergleich: sichtbarer Text (`innerText`) aller geprüften Ansichten (Briefing, Lage, Detail, Radar mit Reiter,
  Büro Themen/Entwurf; Teilbriefing- und Lage-Teilstand-Fixture; Dunkel; 390 und 1440 px) auf main und auf diesem Branch
  verglichen, groß/klein ignoriert: 0 fehlende Zeilen. Einziger Unterschied ist die Uhrzeit in der Zeit-Pille (Laufzeit).
- Prioritäten, Statusanzeigen, Quellenlinks und -daten, Teilstand-/Versorgungshinweise: unverändert im DOM und sichtbar.

## Dabei gefundene und behobene Darstellungsfehler
- Vorgangszeilen mobil zu schmal (Spaltenzuordnung): feste Zuordnung Nummer | Inhalt | Pfeil.
- Admin schmal/zu groß: volle Breite und 32-px-Titel wie bisher (Betriebsinstrument, Dichte bleibt).
- Büro: Themen als gruppierte Fläche, Titel nicht mehr mit „…“ gekürzt, Quellenlinks in Akzentfarbe; Silbentrennung
  „ei-nes“ vermieden (hyphens manual).
- Einblend-Animation stört Liste+Detail am Desktop nicht mehr (Smoke-Fälle Detail-Scroll).

## Nicht umgesetzt (im Produkt nicht vorhanden)
„Kann warten“, Positionen, Wertungs-Farbwörter, „Kopieren“, feste Wahlkreis-Zeile, „Nichts Wichtiges übersehen“.

## Motor-Anforderungen
Keine. Hinweis: Der Admin wird inzwischen über `?admin-tools=1` geöffnet (Skript `scripts/admin-screenshots.js` erwartet
noch einen Admin-Menüpunkt und läuft nicht mehr durch; nicht Teil dieses PR, nur dokumentiert).
