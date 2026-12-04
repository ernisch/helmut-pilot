# Pilotabnahme 04.12.2026

## Ergebnis

Das Pilotmandat `cem-ince` ist mit dem gespeicherten Tagespaket vom 04.12.2026
technisch und fachlich abgenommen. Die Kundenausgabe ist vollständig belegt:
58 Karten, 0 leere Titel, alle Karten mit Quelle, 2 Lageabsätze und 12
Lagevorgänge. Die Versorgung ist ehrlich als `offen` gekennzeichnet (20/41
Pflichtquellen vollständig); die Ursache der 21 Lücken ist belegt und
verursacht keinen Inhaltsverlust in der Kundenausgabe.

**Entscheidung:** Verkaufsfreigabe für das Pilotmandat mit ehrlicher
Teilversorgung. Kein Verkaufsblocker belegt. Die Quellenzuordnung bleibt als
dokumentierte Folgelieferung offen.

## Kontrollierte KI-Lagegenerierung

- Aufruf 16:41 Berlin (15:41Z): `GET /api/cron/lage-briefing` ohne
  `betrieb`; HTTP 200, 45,6 s, `prewarmed:1`, `fromCache:false`,
  `vorgaenge:12`, `reason:"quellenversorgung-offen"`, `vollstaendig:false`.
- Neue Lage `bf-cem-ince-lage-2026-12-04`: 34.067 Zeichen, 8 Quellen,
  4 amtliche Belege, 2 Absätze,
  `qualitaet.vollstaendigeFaktenpruefung:false`. Die Prüfung bleibt ehrlich
  unvollständig, weil die Pflichtquellenversorgung offen ist.
- Budget vorher: 99 Aufrufe, 0,842715 USD, 0 offene Reservierungen.
- Budget nachher: 101 Aufrufe, 0,857195 USD, 0 offene Reservierungen.
  Kosten des Laufs: 0,014480 USD. Vertrag unverändert: 2 USD je UTC-Tag,
  300 Aufrufe/Tag, 60 USD gesamt. Keine Erhöhung, keine neue Reservierung.

## Morgenlauf und gespeichertes Kundenpaket

- Aufruf 16:41 Berlin (15:41Z): `GET /api/cron/morning-briefing` ohne
  `betrieb`; HTTP 200, 37 s, `ok:false`,
  `reason:"morgenversorgung-unvollstaendig"`.
- Paketbeleg: Tag `2026-12-04`, `gespeichert:true`, `verifiziert:true`,
  `vollstaendig:false`, `fachlichGeprueft:false`; `frischevertrag.belegt:1`.
- Gespeichertes Paket `bf-cem-ince-mandatsbriefing-2026-12-04`,
  16:41:46 Berlin, 2.165.277 Zeichen.
  `pruefung.fehler:["quellenversorgung-unvollstaendig","briefing-ohne-tagesanlass"]`.
- Der Lauf hat das Paket bewusst gespeichert, obwohl die Versorgung offen ist.
  Die ehrliche Teilversorgung wird in der Kundenausgabe angezeigt; es wurden
  keine Inhalte erfunden oder ergänzt.

## Kundenausgabe abgenommen

Abnahme 16:42 Berlin (15:42Z) auf den gespeicherten Endpunktdaten:
`ohne Tag` und `Tag=2026-12-04`, SHA256 `1abcdbc7…` bzw. `42e2ebb1…`.

- 58 Karten, 58 Empfehlungen, Verteilung 2 Sofort / 4 Beobachten /
  52 Ignorieren.
- 0 leere Titel, max. 80 Zeichen, 0 Karten ohne Quelle, 0 Host-Mismatch,
  0 doppelte Titel.
- Kopf: „Kein neuer Tagesanlass — Stand in der Lage"; `tagesAnlass:null`,
  `radarStatus:"fresh"`.
- 5 Radardynamiken ohne Tag, 6 mit Tag; Spanien erscheint nur noch im
  legitimen Linke-Pressemitteilungs-Item.
- 2 Lageabsätze, 12 Lagevorgänge, 2 Lagequellen; Koalitions-/Rentenvorgang
  ohne Spanien-Artikel.
- Versorgung `offen`, `lageFaktenpruefung:false` — beides wird ehrlich
  angezeigt, nicht verdeckt.

## 45 / 57 / 58 Karten

Kein Widerspruch; drei verschiedene Lesepfade zu drei Zeitpunkten:

- **45** = alter Morgenstand 07:20 Berlin (06:20Z, 1 Sofort / 3 Beobachten /
  41 Ignorieren), App-Ansicht ohne Tag vor der KI-Lage. Im Rückweg erhalten.
- **57** = frischer Betreiber-Lesepfad 13:24 Berlin, nicht persistiert
  (2 Sofort / 4 Beobachten / 51 Ignorieren).
- **58** = gespeicherter und abgenommener Tag nach der KI-Lage
  (2 Sofort / 4 Beobachten / 52 Ignorieren). Die App zeigt diesen Stand
  jetzt auch ohne Tag.

## 21 Pflichtquellen mit Lücken

- 41 Pflichtquellen, 41 geliefert, 20 vollständig, 21 mit Lücken;
  Zustand `offen`. Betroffen sind genau die 21
  `bt-fach-*-rss`-Ausschussfeeds mit Quittung `ergebnis.art:"teilweise"`.
- `quellen-versorgungsstand.js` zählt nur
  `rohfassungen|keine-funde|terminstand` als vollständig; `teilweise`
  erzeugt die Lücke. `teilweise` entsteht, wenn die Pipeline
  `artikelFehler` meldet.
- Fehlerbild heute: 17 Eingangsfehler, 4 fehlgeschlagene Artikelprüfungen,
  4 Metadatenabweichungen, 3 unbekannte Modellausgänge, 1 gewollte
  Stellenanzeige.
- Von den 17 Eingangsfehlern sind 14 belegte Dubletten: Der Artikel liegt
  bereits über den kanonischen Pfad `rp-bundestag` vor und ist dort
  analysiert (erledigter `document_understanding`-Job). Die
  Ausschuss-RSS-Fundstelle trägt denselben Text-Hash, aber einen anderen
  `source_name` und `published_at:null`. `amtlicherHibFeedstand` akzeptiert
  die Ausschuss-Pfade nicht (`HIB_SUCHWEGE` enthält nur
  `general-hib` und `process-hib-arbeit-soziales`) und verlangt
  `source_name:"Deutscher Bundestag"` sowie ein Publikationszeitfenster.
  Deshalb wird die Dublette als `inhaltlichAbweichend` behandelt und
  terminal abgewiesen. Ein Fall wartet noch, ein Fall ist eine zulässige
  AfD-Anfrage.
- **Bewertung:** kein Inhaltsverlust in der Kundenausgabe, keine falschen
  oder erfundenen Inhalte; die App zeigt „Stand unvollständig" und die
  konkrete Abdeckung. Kein Verkaufsblocker nachgewiesen.
- **Folgelieferung:** Die HIB-Normalisierung kann um die belegten
  Ausschuss-Pfade erweitert werden, ausschließlich bei identischem
  Text-Hash und identischer Artikeladresse. Das wirkt erst beim nächsten
  regulären Quellenlauf, nicht rückwirkend auf die heutige Ausgabe. Kein
  manueller Zusatzlauf wurde gestartet.

## Warteschlange

- 1.010 wartende `document_understanding`-Jobs, davon 0 überfällig;
  80 in den nächsten 24 h fällig, 930 als Vorlauf bis 11.12.2026.
- Heute 93 Jobs erledigt (00–02Z und 06–08Z, zuletzt 13:31Z). Der Worker
  arbeitet im bestehenden Zeitfenster; kein Stau, kein Stillstand belegt.
- 5.317 historisch fehlgeschlagene Jobs bleiben als Bestand erhalten; sie
  sind nicht Teil dieser Abnahme und wurden nicht verändert.

## Rückweg

Der bisherige Kundenstand ist privat außerhalb von Git gesichert:
gespeicherter Tag, Kundenansicht ohne Tag, Manifest und SHA256, alle Dateien
mit Rechten 600, Prüfsummen rückgelesen. Der Rückweg enthält den
45-Karten-Morgenstand und die zugehörige Paketbindung. Es wurden keine
Produktionsdaten gelöscht oder überschrieben.

## Entscheidung

- ✅ Technische und fachliche Abnahme der Kundenausgabe bestanden.
- ✅ Verkaufsfreigabe für das Pilotmandat `cem-ince` mit ehrlicher
  Teilversorgung und unverändertem 2-USD-Tagesdeckel.
- 🟡 21 Pflichtquellenlücken: Ursache belegt, kein Inhaltsverlust, Codefix
  als Folgelieferung dokumentiert.
- 🔴 Kein Verkaufsblocker belegt.
