# Brandenburg: Quellenprüfung für Landtagsprofile (rein lesend, 30.11.2026)

**Status:** Nur-Lese-Prüfung. Keine Aktivierung, kein Katalogschreibzugriff, keine Modellaufrufe,
keine Produktionsdaten geändert. Alle Abrufe 30.11.2026 zwischen 12:15 und 12:30 Uhr
Berlin (`Europe/Berlin`), einfacher `curl`-Client, keine Bot-Umgehung, kein Retry auf 403.
Grundlage: `landtag-playbook-20261130.md`, Paket `pkg-brandenburg-basis`.

## 1 · Befund je Quelle

| class | Quelle (exakte URL) | HTTP | robots.txt | RSS/Text | Textlänge | Lizenz/Nutzung | Urteil |
|---|---|---|---|---|---|---|---|
| plenum, drucksachen, ausschuesse, schriftliche_anfragen, gesetzgebung | `https://www.parlamentsdokumentation.brandenburg.de/opendata/exportWP8.xml` | **200** | **`User-agent: * / Disallow: /`** | XML-Vollbestand (~12 MB, 8. WP) | Vorgang/Dokument-Felder, **kein Volltext** | nicht ausgewertet (robots sperrt) | **gesperrt (robots)** |
| plenum, drucksachen, gesetzgebung (RSS) | `https://www.landtag.brandenburg.de/cms/detail.php?template=ltbrb_rss_beschlossene_gesetze_d` | **200** | HTTP 200, Body „template not found" = **keine Regel** | RSS 2.0, **547** Items | Titel + Metadaten, kein Abstract | Impressum `/de/impressum/24219`: kein TDM-Vorbehalt gefunden | **sofort nutzbar (Radar)** |
| ausschuesse (Tagesordnungen) | `https://www.landtag.brandenburg.de/cms/detail.php?template=ltbrb_rss_termine_d` | **200** | s. o. | RSS 2.0, **33** Items | **~278 Z.** Tagesordnung je Sitzung | s. o. | **sofort nutzbar (Text)** |
| landesparlament (Meldungen) | `https://www.landtag.brandenburg.de/cms/detail.php?template=ltbrb_rss_meldungen_d` | **200** | s. o. | RSS 2.0, **15** Items | **0 Z.** (kein `description`) | s. o. | **nur Titel (Radar)** |
| landesparlament (Presse) | `https://www.landtag.brandenburg.de/cms/detail.php?template=lt_rss_presse_d` | **200** (Redirect `ltbrb_rss_d`) | s. o. | RSS 2.0, 15 Items | Titel/CDATA + Link, kein Body | s. o.; bestehender Leser `brandenburg-landtag-presse-rss.js` | **nur Titel (Radar)** |
| landesregierung, staatskanzlei | `https://landesregierung-brandenburg.de/feed/` | **200** | nicht geprüft (Brandenburg.de: 404) | RSS, **0 Items**, `lastBuildDate` 20.11.2026 | 0 | — | **inaktiv/leer** |
| staatskanzlei, landesregierung | `https://www.brandenburg.de/de/portal/bb1.c.473964.de` (Portal) | **200** | **404** (keine robots) | HTML, kein Feed-Link | Pressemitteilungen nur als HTML | keine Nutzungsregel aufgefunden | **nur HTML** |
| ministerien (Muster) | `https://mil.brandenburg.de/mil/de/rss/detail/~mil-alle-pressemitteilungenrss.xml` | **200** | nicht geprüft | RSS, **23** Items | **~457 Z.** Abstract | nicht aufgefunden | **sofort nutzbar (Text)** |
| ministerien (MWFK) | `https://mwfk.brandenburg.de/mwfk/de/rss/~pressemitteilungen-des-mwfk-rss.xml` | **404** | — | — | — | — | Pfad liefert 404, Feed-Adresse offen |
| ministerien (MIK, StK) | `https://mik.brandenburg.de/mik/de/rss/~mik-alle-pressemitteilungenrss.xml`, `https://stk.brandenburg.de/stk/de/rss/` | **404** | — | — | — | — | Pfade nicht bestätigt |
| oer_landesberichterstattung | `https://www.rbb24.de/brandenburg/index.xml/feed=rss.xml` | **200** | 200; TDM-Vorbehalt §44b(3) UrhG, **RAG/Grounding mit Attribution ausdrücklich erlaubt** | RSS, **74** Items | **0 Z.** (kein Teaser) | Feed-Kommentar: **nur nicht-kommerzielle Angebote, kein Archivieren** | **nur Titel (Radar) – Lizenzwiderspruch** |
| oer_landesberichterstattung | `https://www.rbb24.de/politik/index.xml/feed=rss.xml` | **200** | s. o. | RSS (Berlin/Brandenburg gemischt) | 0 | s. o. | **nur Titel + Mehrländer-Mix** |
| regionale_leitmedien | `https://www.pnn.de/contentexport/feed/potsdam` | **200** | nicht geprüft | RSS, **100** Items | **~216 Z.** Teaser | nicht aufgefunden | **technisch nutzbar, Rechtslage offen** |
| regionale_leitmedien | `https://www.maz-online.de/rss` | **403** | — | — | — | — | **gesperrt (403)** |
| regionale_leitmedien | `https://www.moz.de/rss` | **404** | — | — | — | — | **kein nativer Feed** |
| regionale_leitmedien | `https://www.lr-online.de/rss` | **404** | — | — | — | — | **kein nativer Feed** |
| landesfraktionen | — (je Fraktion einzeln prüfen; Hub `landtag.brandenburg.de` ist HTML) | — | — | — | — | — | **offen, nicht geprüft** |

Nicht erneut angetastet gemäß Auftrag: `berlin.de`, `zeit.de` (403, nicht umgangen).

## Nachtrag am 12.12.2026 · Primärbeleg für die Verkündung

Die amtliche [BRAVORS-Jahresübersicht](https://bravors.brandenburg.de/de/veroeffentlichungsblaetter_chronologisch/2026)
verlinkt zum [Ausgabeblatt I/2026/Nr. 19](https://bravors.brandenburg.de/fm/76/GVBl_I_19_2026.pdf).
Der lokale PDF-Leser bestätigte auf der Titelseite den 22.06.2026, die
Ausgabenummer 19 und den Titel des Hochschulgesetzes zu Drs. 8/2624.
SHA-256 `6b4bbc06bfd2edc019d63f5e35787fbb7330dfda387d971455452d35bf7cadfc`.
Die Kundenausgabe verlinkt auf das direkte BRAVORS-Original, wenn der bereits
mandatsgebundene Gesetzesbeleg Ausgabeteil, Jahr, Nummer und Datum bestätigt.
Der neue Link entsteht aus dem belegten Original, nicht aus einer vermuteten
Dateiadresse. Die BRAVORS-Abrufregeln geben 20 Sekunden Wartezeit vor.

## 2 · Empfehlung

**Sofort nutzbar (RSS + verwertbarer Text, kein gefundener TDM-Vorbehalt):**
`ltbrb_rss_termine_d` (Ausschüsse, Tagesordnungen, ~278 Z.) und das MIL-Feed-Muster
(`~457 Z.` Abstract) – beide passen zu `ausschuesse` bzw. `ministerien`.
Das Termine-Feed ist der Playbook-„zweite Baustein" („Sofort reagieren").

**Nur Titel (→ Radar, kein Beleg):** `ltbrb_rss_beschlossene_gesetze_d` (Vorgangstitel),
`ltbrb_rss_meldungen_d`, `lt_rss_presse_d`, beide rbb24-Feeds (0-Zeichen-Teaser).

**Gesperrt:** `parlamentsdokumentation.brandenburg.de` (robots `Disallow: /` – der bisher
vorgesehene Kern-Datenträger für Drucksachen/Plenum/Anfragen) und `maz-online.de` (403).

**Inaktiv/unbelegt:** `landesregierung-brandenburg.de/feed/` (0 Items), MWFK/MIK/StK-Pfade (404),
MOZ/LR (kein nativer Feed), `brandenburg.de`-Portal ohne robots.txt und ohne Feed.

## 3 · Was für eine spätere Katalogaktivierung fehlt

1. **Rechtsgrundlage für parldok:** robots.txt verbietet jeden Abruf. Ohne schriftliche Erlaubnis
   oder offiziellen API-Zugang sind Drucksachen, Plenum, Anfragen, Gesetzgebung **nicht abrufbar**.
2. **rbb24-Lizenz:** Feed-Kommentar („nur nicht-kommerziell, kein Archivieren") widerspricht einem
   kommerziellen, archivierenden Städtebericht – Klärung mit `ki@rbb-online.de` nötig.
3. **Feeds ohne Rechtehinweis** (`landtag.brandenburg.de` ohne robots, MIL): Attribution,
   Vervielfältigungs- und Speicherumfang müssen vor Aktivierung belegt werden.
4. **Fehlende Feed-Pfade:** Landesregierung, Staatskanzlei, MIK, MWFK, MBJS, MLEUV und die vier
   Landtagsfraktionen haben keine bestätigte Feedadresse.
5. **Geschätzte Textlängen** sind Zeichen des sichtbaren Feed-Textes (kein Volltext) – nicht mit
   Volltextgleichheit verwechseln.
