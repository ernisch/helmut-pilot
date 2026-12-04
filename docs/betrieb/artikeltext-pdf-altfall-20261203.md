# Artikeltext: PDF-Altfall behoben (03.12.2026)

**Zweck:** Belegter Produktionsnachweis für die zentrale Reparatur des PDF-Altfalls
(alter `inhaltstyp`-Negativbeleg blockierte amtliche Drucksachen) und für die
Zeit-/Reserveprüfung. Alle Zeitstempel in UTC, wie in `process_runs` gespeichert.

## Ausgangslage (vor dem Fix)

- Lauf `cron-crawl-20261203211500-qoehg`: success, 104 s, 2 erledigt, 70 vertagt.
- 44 wartende Jobs mit `artikelkontext-offen: inhaltstyp`; alle URLs amtliche PDFs
  (38 × `dserver.bundestag.de`, 6 × `www.bundestag.de/resource/blob/...pdf`).
- 146 Artikelkontext-Lücken im Store, davon 42 × `version:1` `inhaltstyp`.
- Ursache: Der HTML-Abrufpfad prüfte die PDF-URL, der PDF-Weg existierte zum
  Zeitpunkt des Negativbelegs noch nicht. Der alte Beleg blockierte denselben
  Schlüssel dauerhaft. Die Relevanzprüfung war nicht die Ursache.

## Reparatur

PR #1493 (`202cbad6`), gemergt 03.12.2026 21:27 UTC, ausgerollt 21:40 UTC:

- `amtsPdfFolgeschluessel` öffnet für `version:1` + `reason:"inhaltstyp"` genau einen
  eigenen Folgeschlüssel `artikelkontext-pdf-v1`, nur im Einstieg und nur bei
  gültiger amtlicher PDF-URL (`dip-volltext.istErlaubt`).
- Der alte Negativbeleg bleibt unverändert. Ausserhalb des Einstiegs und ohne
  PDF-URL öffnet sich nichts.
- Der reine Leser (`leseAktuellenArtikelstand`) findet einen belegten Folgeschlüssel
  ohne Abruf; damit funktionieren auch Nachhol- und Anzeigepfade.
- `pruefeBelegstand` akzeptiert `bundestag-drucksache-pdf-v1` im Einstieg als
  vollständigen Originaltext.

## Produktionsnachweis

| Lauf | Status | Dauer | erledigt | vertagt | fehlgeschlagen |
|---|---|---|---|---|---|
| `cron-crawl-20261203223001-h75kn` | success | 201,1 s | 10 | 40 | 0 |
| `cron-crawl-20261203224500-mtnsa` | success | 196,1 s | 8 | 20 | 0 |

- **20 neue Belege**, alle mit Verfahren `bundestag-drucksache-pdf-v1`
  (19 Drucksachen `/btd/`, 1 Plenarprotokoll `/btp/21/21112.pdf`).
- Originalabrufe: **83 → 105** (+22). Store `belegt`: **66 → 86** (+20).
- **12 neue `knowledge_objects`**, alle `understanding_status=complete`, erstellt
  22:30:28–22:47:39 UTC. Zehn tragen als `best_source_url` exakt eine der neuen
  PDF-URLs, darunter:
  - `btp/21/21112.pdf` → Plenarprotokoll der 112. Sitzung
  - `btd/21/094/2109482.pdf`, `2109483.pdf`
  - `btd/21/093/2109389.pdf`
  - `btd/21/094/2109468.pdf`, `2109440.pdf`, `2109477.pdf`
  - `btd/21/092/2109246.pdf`, `2109262.pdf`
  - `btd/21/094/2109404.pdf`
- `artikelkontext-offen: inhaltstyp`: **44 → 0**. Die verbleibenden Gründe sind
  Zeitgate (17 × `restzeit-vor-abruf`, nächste Fälligkeit), Altfälle an älteren
  Quellenständen (36 × `verstehen-uebersprungen`) und ehrliche Einzelfälle
  (`artikeldatum-abweichend` 3, je 1 × `zwischenkontext-ungueltig`,
  `gewinnung-ungueltig`, `artikelvorspann-ungebunden`, `dip-volltext-auszug-zu-kurz`).
- Zwei neue Store-Lücken sind ehrliche Grenzfälle: `dip-volltext-auszug-zu-kurz`
  und `gewinnung-ungueltig`. Kein Systemfehler.

## Zeitreserve

- Letzte 20 Läufe vor dem Fix: maximal 114,6 s (15:45 UTC).
- Nach dem Fix: 201,1 s und 196,1 s bei je 8–10 grossen PDFs, beide `ende-ok`.
- Abschlussfrist 290 s, Fenster 300 s. Die 10-s-Reserve wurde nicht beansprucht;
  der Abschluss beginnt planmässig vor 290 s. Kein Beleg für eine Erhöhung.
- Das Zeitgate `restzeit-vor-abruf` begrenzt die PDF-Abrufe pro Lauf (25 s vor
  Abschluss), damit der Abschluss nie in die Reserve läuft. Die restlichen
  PDF-Aufträge bleiben fällig und werden in den Folgeläufen abgearbeitet.

## Zweiter Zeitkonflikt: Cron-Lease 120 s gegen 85-s-Beschaffungsgate

Beim Prüfen der verbleibenden 17 Zeitgate-Jobs wurde ein zweiter, unabhängiger
Widerspruch belegt:

- Der Cron-Pfad nutzte die Default-Lease 120 s. Die halbe Lease ist die harte
  Auftragsobergrenze: **60 s Auftragsbudget**.
- Das Beschaffungs-Gate verlangt **85 s** (25 s + 6 × 10 s Speicher).
- Im Lauf `cron-crawl-20261203231500-6x60u` wurden 25 fällige Jobs genommen, aber
  **0 beschafft** und alle mit `restzeit-vor-abruf` vertagt.
- Der Queue-Verbraucher nutzt bereits 300 s Lease / 150 s Budget; der Kommentar dort
  bezeichnete das als „identisch zum Cron-Pfad“ — das war nicht mehr wahr.

**Reparatur #1495** (`1da39cb4`, ausgerollt 23:40 UTC): Default
`HELMUT_WORKER_LEASE_MS` von 120000 auf 300000. Die Halb-Lease-Regel bleibt die harte
Obergrenze (maximal 150 s = 85 s Textbeschaffung + 55 s Modellreserve + Puffer). Keine
Erhöhung von Kosten, Kontingenten oder Sicherheitsgrenzen.

**Wirkung:** Lauf `cron-crawl-20261204000000-0y4kx`: success, 236,6 s, **35 erledigt**,
2 vertagt, 0 fehlgeschlagen. Die 60-s-Grenze greift nicht mehr.

**Verbleibende 17 Zeitgate-Jobs:** Sie tragen `last_seen_window` 01./02.12. und sind
damit „alte Arbeit“; der Claim nimmt sie nur bei freien Plätzen nach der Tagesarbeit.
Das ist die bestehende Priorisierung, kein Gate-Block mehr. Sobald sie gezogen werden,
öffnet die 150-s-Lease das Beschaffungsgate.

## Verbleibende Altfälle (belegt, nicht Teil dieses PR)

- 36 × `verstehen-uebersprungen` (HIB/Medien): Der Job hängt an einem älteren
  Quellenstand; der aktuelle Text ist teils bereits belegt, aber kein Job ist an
  den aktuellen Stand gebunden. Separater Datenstand-Altfall, keine PDF-Ursache.
- 18 × `version:2`-Lücken mit gespeicherter Originalantwort (Wiedergewinnung
  Revision 2) und ältere Lücken ohne Originalantwort. Letztere öffnen nur über
  einen neuen Quellenstand, nicht durch pauschale Wiederholung.

## Rückweg

Revert von #1493. Der Folgeschlüssel ist eine zusätzliche Store-Zeile; alte Belege
bleiben unverändert. Keine Limits, Zähler, Kosten oder Sicherheitsregeln geändert.
