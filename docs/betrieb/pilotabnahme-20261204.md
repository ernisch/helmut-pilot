# Pilotabnahme 04.12.2026

## Ergebnis

Das Pilotmandat `pilotmandat` ist mit dem gespeicherten Tagespaket vom 04.12.2026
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
- Neue Lage `bf-pilotmandat-lage-2026-12-04`: 34.067 Zeichen, 8 Quellen,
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
- Gespeichertes Paket `bf-pilotmandat-mandatsbriefing-2026-12-04`,
  16:41:46 Berlin, 2.165.277 Zeichen.
  `pruefung.fehler:["quellenversorgung-unvollstaendig","briefing-ohne-tagesanlass"]`.
- Der Lauf hat das Paket bewusst gespeichert, obwohl die Versorgung offen ist.
  Die ehrliche Teilversorgung wird in der Kundenausgabe angezeigt; es wurden
  keine Inhalte erfunden oder ergänzt.

## Kundenausgabe abgenommen

Abnahme 16:42 Berlin (15:42Z) auf den gespeicherten Endpunktdaten:
`ohne Tag` und `Tag=2026-12-04`, SHA256 `1abcdbc7…` bzw. `42e2ebb1…`.
Weitere Belege: [Radar/Lage](radar-quellenkern-20261204.md) ·
[Titel/Tagesstand](briefing-titel-und-tagesstand-20261204.md).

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
- Fehlerbild heute: 17 Eingangsfehler (16 eindeutige Artikel), 4
  fehlgeschlagene Artikelprüfungen, 4 Metadatenabweichungen, 3 unbekannte
  Modellausgänge, 1 gewollte Stellenanzeige.
- 15 der 16 eindeutigen Eingangsfehler sind inhaltsgleich mit der
  kanonischen Bundestagszeile; 13 haben einen erledigten kanonischen
  Analysejob, einer wartet, einer ist fehlgeschlagen. Ein DIP-Fall
  (`rd-2bc51a21…`, Summary 18 Zeichen, abweichender Titel) ist eine echte
  Inhaltslücke. Neun der 16 Artikel berichten über AfD-Anfragen; das ist
  zulässig, weil keine AfD-Profile angelegt oder versorgt werden.
- Zusätzlich stammen Lücken aus älteren, wiederverwendeten Fehlerständen.
  Rein lesend klassifiziert: 335 Fehlerstände von 171 Artikeln = 18
  auflösbar (17 Artikel, erledigter kanonischer Job), 160 Dubletten ohne
  erledigten Job (77 Artikel; 158 ohne Job, 1 wartend, 1 fehlgeschlagen),
  141 kanonisch unvollständig (74 Artikel; u. a. DIP und HIB-Zeilen ohne
  identischen Inhalt), 16 Stände eines anderen Abrufpfads (14 Artikel).
- **Bewertung:** kein Inhaltsverlust in der Kundenausgabe, keine falschen
  oder erfundenen Inhalte; die App zeigt „Stand unvollständig" und die
  konkrete Abdeckung. Kein Verkaufsblocker nachgewiesen.
- **Folgelieferung umgesetzt:** Der Codefix löst eine Ausschuss-Dublette
  ausschließlich über einen belegten, erledigten kanonischen Analysejob
  auf; der Feedstand wird nie Modelltext und nie eingereiht. Er wirkt erst
  nach regulärem Rollout im nächsten Quellenlauf (05.12., 01:00 Berlin),
  nicht rückwirkend auf die heutige Ausgabe. Kein manueller Zusatzlauf
  wurde gestartet. [Beleg](quellenkorrektur-ausschuss-dubletten-20261204.md)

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
- ✅ Verkaufsfreigabe für das Pilotmandat `pilotmandat` mit ehrlicher
  Teilversorgung und unverändertem 2-USD-Tagesdeckel.
- 🟡 21 Pflichtquellenlücken: Ursache belegt, kein Inhaltsverlust, Codefix
  umgesetzt; Wirkung erst im nächsten regulären Lauf.
- 🔴 Kein Verkaufsblocker belegt.
