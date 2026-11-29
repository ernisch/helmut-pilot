# RSS-Text-Befund (29.11.2026, rein lesend) – Branch, NICHT gemergt

Zweck: Prüfen, ob der fehlende Artikeltext aus den Feeds „gerettet" werden kann, bevor
das Originalkontingent erhöht wird. Keine Schreibvorgänge, keine Modellaufrufe.

## 1 · Ergebnis: Bei Google News gibt es keinen Text zu retten

| Feed | HTTP | Einträge | mit „description" | echter Artikeltext |
|---|---|---|---|---|
| tagesschau (Verlags-Feed) | 200 | 40 | 40 | **ja**, ~222 Zeichen Teaser |
| Google-News-Suche CDU/CSU | 200 | 37 | 37 | **nein** – nur Link + Titel |
| Google-News-Suche Finanzen | 200 | 23 | 23 | **nein** – nur Link + Titel |

Der „description"-Inhalt der Google-News-Feeds besteht aus einem `news.google.com`-Link
und dem Titel; nach dem Entfernen der HTML-Tags bleibt kein Artikeltext. Genau diese
Feeds erzeugen aber den Großteil der 90 % textlosen Dokumente (Fraktionen, Ausschüsse,
Themenradar, Ministerien, Region, Personensuche).

Verlags-Feeds (tagesschau und ähnliche) liefern dagegen echte Teaser – die sind bereits
in den 8 % Dokumenten mit 80–399 Zeichen enthalten.

## 2 · Volltext aus der Artikelseite: machbar, aber der Extraktor blockiert

Stichprobe an 8 gespeicherten Verlagslinks (kein Speichern):

| Merkmal des vorhandenen Extraktors | Treffer |
|---|---|
| HTTP 200 | 7 von 8 (1 × 403, zeit.de) |
| genau **ein** `<article>` | 4 von 8 |
| JSON-LD `articleBody` ≥ 60 Zeichen | **0 von 8** |
| damit insgesamt tauglich | **0 von 8** |

Der generische Pfad von `artikelkontext-gewinnung` verlangt: `<head>` mit genau einem
canonical **und** einem `og:title`, genau ein `<article>` und **JSON-LD `articleBody`**.
Nur die Sonderlayouts (breg, dlf, bmg, bmas, zdf, adhoc, Bundestag-Textarchiv) umgehen
das. Ergebnis: fuer normale Verlagsseiten liefert er **keinen** Text – nicht wegen
fehlendem Text, sondern wegen der Strukturvorgabe.

**Das ist der eigentliche Engpass**, nicht das Kontingent. Belegt: alle Seiten hatten
Fliesstext im HTML (39–540 KB), aber 0 erfuellten die Vorgabe.

### Kleinster tragfaehiger Fix

Im generischen Pfad die zwei Bedingungen lockern, die den Text nicht schuetzen:

1. **JSON-LD `articleBody` optional**: wenn vorhanden nutzen, sonst die bereits
   implementierte Absatzauswahl mit Titelwort-Ueberlappung verwenden.
2. **`<article>` nicht Pflicht, solange eindeutig**: genau ein `<article>` **oder** ein
   eindeutiger `<main>`-Bereich; mehrdeutige Seiten weiterhin ablehnen (fail closed).

Titelbezug, Hashbindung, Laengengrenzen und die Ablehnung mehrdeutiger Seiten bleiben
unveraendert. Damit sollten typische Verlagsseiten Text liefern, ohne dass die
Ehrlichkeitspruefungen weicher werden.

Zusatz: `zeit.de` liefert 403 – solche Seiten bleiben ohne Text und fallen auf den
Titel-/Teaser-Pfad zurueck (kein Fehler).

## 3 · Nebenbefund

Ein Treffer aus einem Ausschuss-Feed führte auf `www.bundestag.de` – die Google-News-Weiterleitung
wird also aufgelöst und die Original-URL gespeichert. Das ist gut für den Volltextabruf.

## 5 · Google-News-Feeds: behalten, nicht loeschen

**Entscheidung (Head of Helmut):** Die Google-News-Feeds bleiben. Sie sind die einzige
Breite, die wir haben: Fraktionen, Ausschuesse, Ministerien, Themenradar, Region und
Personensuche kommen ausschliesslich daraus. Verlags-Feeds allein decken diese
Perspektiven nicht ab. Ohne sie wuerde Helmut schmaler, nicht besser.

Die Feeds werden **umfunktioniert**:

* **Rolle:** Radar und Vorauswahl (Titel, Verlag, aufgeloester Verlagslink) – kostenlos.
* **Kein** bezahlter Verstehenslauf allein auf Basis eines Titels, wenn der Titel keinen
  Bezug zum Mandat erkennen laesst (deterministischer Vorfilter, spaeter).
* **Volltext** nur fuer die ausgewaehlten, relevanten Artikel – sobald der Extraktor
  Verlagsseiten akzeptiert (Abschnitt 2).
* **Nicht-politische Treffer** (Stellenanzeigen o. ae.) werden aussortiert.

## 6 · Drei-Tage-Plan (realistisch fuer 1 Abgeordneten)

| Tag | Ziel | Abnahme |
|---|---|---|
| 1 | Generischer Textextraktor fuer Verlagsseiten + nicht-politische Filter | >= 50 % der Testseiten liefern Text; Jobanzeigen werden verworfen; Pflicht-CI gruen |
| 2 | Parlamentskalender (Tagesordnungen/Termine) und echtes Tagesanlass-Signal | Erster "Sofort reagieren"-Anlass mit Frist im Briefing |
| 3 | Ende-zu-Ende: Briefing, Lage, Buerotauglichkeit, Zahlen | 06:45-Briefing mit Lage und mind. einem Anlass; Beleg dokumentiert |

Landtag (Berlin/Brandenburg) ist danach ein additiver Schritt (amtliche Quellen +
Landtagsparlamentsdaten), kein Umbau.
