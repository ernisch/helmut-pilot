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

## 2 · Volltext aus der Artikelseite: machbar, aber noch nicht belegt

Stichprobe an gespeicherten Verlagslinks (6 Quellen, kein Speichern):

* Seiten sind erreichbar: 5 × HTTP 200, 1 × HTTP 403 (zeit.de), Größen 39 KB–540 KB.
* Der vorhandene Extraktor (`artikelkontext-gewinnung`) ist **streng und quellenspezifisch**:
  er verlangt eine Dokumentkennung, eine gültige Lesezeit (`gelesenAm`) und ein bekanntes
  Quellenlayout. Handaufrufe scheiterten deshalb an `dokumentkennung-fehlt` /
  `lesezeit-ungueltig` – nicht am Fehlen von Text.

**Konsequenz:** Vor der Erhöhung des Kontingents muss der **echte** Beschaffungspfad
(`artikelkontext-beschaffung` / `artikelkontext-lauf`, Flag `HELMUT_ARTIKELKONTEXT`) an
realen Seiten geprüft werden: Wie viele der 6 Testseiten liefern Text, wie lang, und
welche Layouts werden abgelehnt? Erst danach ist „16 → 50" sinnvoll.

## 3 · Nebenbefund

Ein Treffer aus einem Ausschuss-Feed führte auf `www.bundestag.de` – die Google-News-Weiterleitung
wird also aufgelöst und die Original-URL gespeichert. Das ist gut für den Volltextabruf.

## 4 · Nächster Schritt (morgen, 11:00 off-peak)

1. Echten Beschaffungspfad an den 6 Seiten testen (Dry-Run, ohne Speichern) und Trefferquote
   dokumentieren.
2. Nur wenn die Trefferquote trägt: Kontingent erhöhen und im Hauptfix verdrahten.
3. Nicht-politische Feeds (Stellenanzeigen) weiter separat filtern.
