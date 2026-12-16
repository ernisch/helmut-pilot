# Design 2026-12 — Prüfbelege (nur Darstellung)

Stand: 16.12.2026. Änderung: ausschließlich eine neue CSS-Schicht am Ende von `styles.css`
(Tokens, Flächen, Typografie, Abstände, untere Leiste, Reiter, Bewegung). Kein Markup, kein JS, keine Daten.

Bilder: je Fall (Vollstand `voll`, Teilstand Lage `lagenteil`, Teilbriefing `teilbriefing`, Quellenlücke `luecke`),
Dunkel/Hell, 390 px und 1440 px: oben vorher (main), unten nachher. `zusatz-*`: Vorgangsdetail,
Radar-Reiter Wahlkreis, Einstellungen, Anmeldung (nachher). Alle Inhalte stammen aus den
vorhandenen synthetischen Test-Fixtures der Browser-Smoke-Suite, keine Produktion, keine Modellaufrufe.

## Nicht umgesetzt (Entwurf kennt es, Produkt nicht)
„Kann warten“, Positionen, Farbwörter als Wertung, „Kopieren“, feste Wahlkreis-Zeile, „Nichts Wichtiges übersehen“.

## Motor-Anforderungen
Keine. Für die Büro-Formatwahl/Entwurf (mit Daten) und Admin liegen in den Fixtures keine Daten vor;
sie erben die neuen Tokens, wurden aber nicht einzeln bebildert.
