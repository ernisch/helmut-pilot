# Qualitätsplan: vom Info-Werkzeug zum Stabschef (01.12.2026)

Ausgangslage: Betreiber-Auswertung + eigene Datenprüfung am 01.12.2026. HELMUTs
Engpass ist nicht die Quellenmenge, sondern die Zuverlässigkeit der Kernleistung.

## Drei Punkte (in Reihenfolge)

1. **Vorgangsbildung** — keine falsch verschmolzenen Vorgänge. Belegt am
   01.12.: `vg-kleineanfrage-20261201-771e99` fasst drei unverwandte Kleine
   Anfragen (Arbeit/Soziales, Umwelt/Klima, Verteidigung) zusammen, weil als
   einziges „Themenwort" die Dokumentenart „Kleine Anfrage" übrig bleibt.
   → **behoben:** Dokumentenart, Ressort und Fraktion/Partei (Akteur) zählen
   nicht mehr als Sachbeleg; die Vorgangskennung nutzt nur noch Identitätsanker.
   Beleg: `scripts/vorgang-verfahrensgattungen-test.js` (neuer Gegenfall „Drei
   Kleine Anfragen derselben Fraktion"), Regression 499/499.
2. **Ausschuss-Datum** — 48 von 48 Ausschuss-Quellen tragen kein
   Veröffentlichungsdatum (`publishedAt = null`). Aktualität ist dort nicht
   bewertbar.
   → **behoben (Briefing):** Fund-Datum (`retrieved_at`) wird ehrlich als
   „Erfasst am …" angezeigt, strikt getrennt vom Veröffentlichungsdatum; keine
   neue Quelle, keine Wirkung auf Frische/Sortierung. Beleg:
   `scripts/briefing-funddatum-anzeige-test.js` (7/7) + PR #1451.
3. **Priorisierung** — 72 von 74 Karten „Ignorieren", 2 „Beobachten", 0
   „Reagieren". Die Ausgabe nennt keinen belegten Hauptvorgang.
   → **behoben (erste Ursache):** Titelabgleich liest jetzt auch die
   Sach-Zusammenfassung (`was_ist_passiert`) — 35 % der Vorgänge hatten keinen
   Titel. Nur ganze Wörter, nur Profil-Merkmale, keine KI, keine Vektorwirkung.
   Beleg: `matching-titelabgleich-test.js` (23/23) + PR #1452. Wirkung wird beim
   nächsten Briefinglauf gemessen.

## Messung nach den Fixes (nächster Morgenlauf)

Rein lesend, nur Zählungen: Verteilung der Entscheidungen
(`Ignorieren`/`Beobachten`/`Reagieren`), Anteil Vorgänge mit `matched_features`
und die zwei verbleibenden Bremsen. Belegt am 01.12.: 46 Vorgänge heute —
83 % ohne Merkmal, nur 54 % mit `decision_level='bund'`, nur 26 % mit
`mentioned_parties`. Diese beiden Bremsen (Understanding-Felder) sind offen und
nicht Teil der heutigen Fixes.

## Drei Beweise für den Wert (Zielbild)

- **Korrektheit:** 7-Tage-Stichprobe mit 0 falsch verschmolzenen Vorgängen.
- **Relevanz:** jede Ausgabe hat 1–3 belegte Kernpunkte mit Begründung.
- **Nutzen:** ein erfahrener parlamentarischer Referent bewertet 7 Tage:
  „würde ich vermissen".

Erst wenn alle drei stehen, ist ein Preis um 200 €/Mandat verteidigbar. Fehlt der
Nutzen-Beleg, wird das klar benannt.

## Modellregel (Betreiberentscheidung 01.12.2026)

- **Pro / high:** Wahrheitsschutz, Vorgangsbildung/Dedup, Priorisierung,
  Architektur, alles mit stillem Fehlerrisiko.
- **Flash / high:** UI-Texte, kleine isolierte Änderungen, Doku, Tests,
  Datenabfragen.
- Der Agent nennt vor jedem Auftrag das passende Modell.

## Grenzen

Keine Verlagslizenzen, keine neuen Anbieter, keine Preis-/Vertriebsentscheidung.
Keine Änderung am Wahrheitsschutz ohne ausdrückliche Betreiberfreigabe.
