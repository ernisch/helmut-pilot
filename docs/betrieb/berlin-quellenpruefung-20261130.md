# Berlin: Quellenprüfung für Landtagsprofile (rein lesend, 30.11.2026)

**Status:** Nur-Lese-Prüfung. Keine Aktivierung, kein Katalogschreibzugriff, keine Modellaufrufe,
keine Produktionsdaten geändert. Alle Abrufe 30.11.2026 zwischen 12:40 und 12:55 Uhr Berlin
(`Europe/Berlin`), einfacher `curl`-Client, keine Bot-Umgehung. Grundlage: `landtag-playbook-20261130.md`,
Paket `pkg-berlin-basis` (12 Pflichtklassen).

## 1 · Befund je Quelle

| class | Quelle (exakte URL) | HTTP | robots.txt | RSS/Text | Textlänge | Lizenz/Nutzung | Urteil |
|---|---|---|---|---|---|---|---|
| landesparlament, plenum, drucksachen, ausschuesse, schriftliche_anfragen, gesetzgebung | `https://pardok.parlament-berlin.de/api/v1/drucksache` (+ `/vorgang`, `/plenarprotokoll`, `/ausschussprotokolle`, `/aktivitaet`) | **200** | `User-Agent: * / Disallow:` = **alles erlaubt** | **JSON-API, Volltext** | Drucksache WP20 **~1,5–4 Tsd. Z.** je Dokument; `numFound` 113 Drucksachen / 59 Plenarprotokolle / 20 Ausschussprotokolle | **Datenlizenz Deutschland – Namensnennung 2.0** (`dl-de/by-2-0`), Stand 07.09.2026: kommerzielle Nutzung ausdrücklich erlaubt | **sofort nutzbar (Volltext)** |
| plenum, ausschuesse (Termine) | `https://www.parlament-berlin.de/rss/committee/19-plenum` und `…/19-<ausschuss>` | **200** | `/rss/` **nicht** gesperrt (gesperrt: `/opendata/`, `/suche/`) | RSS je Ausschuss | Einladung/Beschlussprotokoll, Sitzungsdatum im Text, Dokument als PDF | kein TDM-Vorbehalt gefunden | **sofort nutzbar (Termine)** |
| landesparlament (Presse) | `https://www.parlament-berlin.de/rss/meldungen` | **200** | s. o. | RSS, 9 Items | **Titel = Beschreibung**, kein Body | s. o. | **nur Titel (Radar)** |
| drucksachen, plenum (Altweg) | `https://www.parlament-berlin.de/opendata/pardok-wp19.xml` | **nicht abgerufen** | **`Disallow: /opendata/`** | — | — | — | **gesperrt (robots), überholt** |
| landesregierung, staatskanzlei, ministerien | `https://www.berlin.de/presse/pressemitteilungen/index/feed?page=N` (N = 1…6) | **200** | 200; erlaubt Startseite **und RSS-Feed** für eindeutig identifizierten, robots-konformen Client | RSS, 10 Items je Seite | **~340–450 Z.** Teaser; 60 Items = 27.–30.11.2026 | robots = AGB; Nutzung nur im Rahmen | **sofort nutzbar (nach Pfadfilter)** |
| landesregierung (Altparameter) | `…/index/feed?institutions%5B%5D=Senatskanzlei` | **200** | s. o. | RSS, 10 Items | **0 Z.**, alle Links **aus 2021** | s. o. | **defekter Filter → nicht verwenden** |
| ministerien (je Haus) | z. B. `https://www.berlin.de/sen/inneres/presse/pressemitteilungen/index.php/rss` | **200** | s. o. | RSS, **2 Items** | alle Links **2021** | s. o. | **veraltet (seit 2021) → nicht verwenden** |
| landesregierung, staatskanzlei (HTML) | `https://www.berlin.de/presse/pressemitteilungen/` | **200** | s. o. | HTML, **aktuell (30.11.2026)** | Artikeltext im HTML | s. o. | **technisch nutzbar, Parserarbeit** |
| regionale_leitmedien | `https://www.tagesspiegel.de/contentexport/feed/berlin` | **200** | `*` erlaubt Inhalte; **GPTBot/DeepseekBot: `Disallow: /`** | RSS, 100 Items | **~216 Z.** Teaser | Paywall für Volltext; KI-Bots gesperrt | **technisch nutzbar, Rechtslage offen** |
| regionale_leitmedien | `https://www.morgenpost.de/berlin/rss` | **200** | 200, Inhalte nicht gesperrt | RSS, 100 Items | **~154 Z.** Teaser | kein Hinweis aufgefunden | **technisch nutzbar, Rechtslage offen** |
| regionale_leitmedien | `https://www.berliner-zeitung.de/rss` | **200** | 200, Inhalte nicht gesperrt | **kein Feed** (Redirect auf Themen-Übersicht) | — | — | **kein nativer Feed** |
| oer_landesberichterstattung | `https://www.rbb24.de/berlin/index.xml/feed=rss.xml` | **200** | 200; § 44b(3) UrhG, RAG/Grounding mit Attribution erlaubt | RSS, 114 Items | **0 Z.** (kein Teaser) | Feed: **nur nicht-kommerziell, kein Archivieren** | **nur Titel (Radar) – Lizenzwiderspruch** |
| landesfraktionen | — (je Fraktion separat; kein zentraler Feed) | — | — | — | — | — | **offen, nicht geprüft** |

Nicht umgangen: `berlin.de` antwortet heute mit 200 auf einen ehrlich identifizierten Client; die im
Playbook vermerkten 403 sind **heute nicht reproduzierbar** (vermutlich IP-/UA-abhängig). Keine
Verschleierung des User-Agent, kein Proxy.

## 2 · Empfehlung

**Die Rechtsfrage ist geklärt – und sie fällt positiv aus.** Die Nutzungsbedingungen des
Open-Data-Angebots (PDF `https://pardok.parlament-berlin.de/portala/local/OpenData_Nutzungsbedingungen.pdf`,
Stand 07.09.2026, 3 Seiten) stellen die API-Daten unter die
**Datenlizenz Deutschland – Namensnennung – Version 2.0** (`dl-de/by-2-0`).
Wörtlich erlaubt: Vervielfältigen, Bearbeiten, Zusammenführen und die Einbindung in
**kommerzielle Produkte und Anwendungen**.

**Pflicht bei jeder Ausgabe (Quellenvermerk):**
1. Bereitsteller: „Parlamentsdokumentation, Abgeordnetenhaus von Berlin“
2. „Datenlizenz Deutschland – Namensnennung – Version 2.0“ bzw. `dl-de/by-2-0` mit Link
   `https://www.govdata.de/dl-de/by-2-0`
3. Verweis auf den Datensatz (URI/ Dokumentnummer) – Änderungen sind als Änderung zu kennzeichnen.

**Grenzen, die bleiben:**
- Die Lizenz gilt für die **API-Daten**. Die amtlichen **PDFs** (Drucksachen, Plenar- und
  Ausschussprotokolle) sind „amtliche Werke“ und dürfen **inhaltlich nicht verändert** werden
  (§ 5 Abs. 2 UrhG i. V. m. § 62 Abs. 1 UrhG); auszugsweise, erkennbar gekennzeichnete
  Wiedergabe ist zulässig (§ 62 Abs. 2 UrhG). Zusammenfassungen müssen also als solche kenntlich sein.
- Zweckbindung in der Präambel: Nutzung „nur zur wahrheitsgetreuen Information über das
  Parlamentsgeschehen“ (Art. 5 Abs. 1 lit. b DSGVO) – deckt den Helmut-Zweck, schließt aber
  eine Verwendung außerhalb davon aus.
- Keine Gewähr für Richtigkeit und für Rechte Dritter; das Risiko trägt der Nutzer.

**Sofort nutzbar – und deutlich besser als Brandenburg:** Die **PARDOK-API**
(`pardok.parlament-berlin.de/api/v1`) liefert Metadaten **und Volltext** zu Drucksachen,
Plenarprotokollen, Ausschussprotokollen, Vorgängen und Aktivitäten der laufenden 20. Wahlperiode
(seit 29.10.2026). Sie deckt **sechs Pflichtklassen mit echtem Text** ab. Der öffentliche
Test-API-Key ist auf `pardok.parlament-berlin.de/portala/opendata.tt.html` veröffentlicht.

**Sofort nutzbar (Termine, Text als PDF):** die RSS-Feeds je Ausschuss auf `parlament-berlin.de`
(Einladung, Beschlussprotokoll, Sitzungsdatum im Beschreibungstext).

**Nur Titel (→ Radar):** AGH-`/rss/meldungen`, rbb24 Berlin (0-Zeichen-Teaser).

**Ersatz für den Regierungs-Feed belegt (nicht mehr defekt):** Der Gesamtfeed
`…/index/feed?page=N` liefert **aktuelle** Meldungen mit Teaser. Sechs Seiten (60 Items) decken
ca. zwei Werktage ab. Er mischt aber alle Behörden – Polizei ~35 %, Bezirksämter ~30 %.
**Filter:** nur Items mit Linkpfad `/sen/<ressort>/…` oder `/rbmskzl/…` übernehmen
(60 Items → 8 Senat/Regierender Bürgermeister). Der Parameter `institutions[…]` und die
Feeds der einzelnen Häuser sind **seit 2021 eingefroren** und dürfen nicht verwendet werden.

**Gesperrt:** der alte PARDOK-XML-Download unter `www.parlament-berlin.de/opendata/` (robots
`Disallow: /opendata/`) – **überholt**, die API auf dem pardok-Host ersetzt ihn.

## 3 · Was für eine spätere Katalogaktivierung fehlt

1. **Eigener API-Key:** Der veröffentlichte Testschlüssel läuft **Ende Dezember 2026** ab. Vor
   Aktivierung Antrag auf einen 10-Jahres-Schlüssel bei `opendata@parlament-berlin.de`.
2. **Attribution umsetzen:** Quellenvermerk nach `dl-de/by-2-0` in jeder Ausgabe (Bereitsteller,
   Lizenzkürzel mit Link, Datensatz-URI, Änderungshinweis). Bei Zusammenfassungen zusätzlich die
   amtlichen PDFs als unveränderte „amtliche Werke“ kennzeichnen. Die API ist als **BETA** markiert.
3. **Ersatz für Berliner Regierungs-PR** ist belegt (Gesamtfeed + Pfadfilter `sen/`/`rbmskzl/`,
   sechs Seiten je Lauf). Offen bleibt nur die Freigabe dieses Wegs durch den Betreiber; der
   bisherige Weg `rp-be-landesregierung` läuft ins Leere (2021er-Inhalte).
4. **Rechte der Regionalmedien** (Tagesspiegel, Morgenpost): Teaser frei abrufbar, Volltext lizenzpflichtig;
   Tagesspiegel sperrt KI-Bots namentlich → Rechtslage vor Aktivierung klären.
5. **rbb24:** Feed-Kommentar („nur nicht-kommerziell, kein Archivieren") steht im Widerspruch zu einem
   kommerziellen, archivierenden Betrieb – Klärung mit `ki@rbb-online.de`.
6. **Landesfraktionen:** kein zentraler Feed; je Fraktion einzeln prüfen (AfD bleibt ausgeschlossen).
7. **Wahlperioden-Bindung:** alte Pfade tragen `wp19`/`19-`, geliefert werden WP-20-Inhalte – Pfade
   vor Aktivierung fixieren, sonst stille Fehlzuordnung.

## Nachtrag am 12.12.2026 · Amtlich abgesagter Plenartermin

Der öffentlich bereitgestellte [XML-Plenarkalender](https://www.parlament-berlin.de/appointments_plen_utf8.xml)
führt Termin-ID 5125 für die 20. Wahlperiode weiterhin am 10.12.2026 um
10:00 Uhr. Als Änderung steht 24.09.2026 im Eintrag. Das Plenum hat am
26.11.2026 den Ausfall dieses Termins beschlossen.
[Amtliches Plenarprotokoll 20/3, gedruckte S. 64](https://www.parlament-berlin.de/ados/20/IIIPlen/protokoll/plen20-003-pp.pdf#page=4)

In der lokalen Wiedervorlage vor dem Termin erschien die Uhrzeit zunächst als
geplant. Der gemeinsame Berliner Ausgabepfad berücksichtigt jetzt die
belegte Absage für genau diese Kalenderkennung und diesen Tag. Der Filter
greift ab dem Folgetag des Beschlusses, da dessen Uhrzeit nicht belegt ist.
Die originäre XML-Quittung bleibt lesbar. Andere Sitzungen behalten ihre
eigene Zuordnung.
