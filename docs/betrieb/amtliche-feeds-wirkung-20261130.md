# Wirkung der 29 amtlichen Feeds — Vortest 30.11.2026

**Status:** rein lesender Vortest der Live-Feeds. Keine Produktions-, Code-, Env-, Budget-
oder Modelländerung. Alle Zahlen heute (30.11.2026) direkt an den Feeds gemessen. Die
**verbindliche Messung** ist der erste echte Abruf mit dem Tagesplan für 1.12. (06:45 Lage /
07:20 Briefing); dieser Vortest zeigt vorab, was ankommen kann und wo es klemmt.

## 1 · Methode

Für alle 29 in [Beleg amtliche Feeds](amtliche-feeds-20261130.md) aktivierten Feeds jeweils **ein**
HTTP-GET (kein Redirect, 20 s), danach der **echte Produktionsparser** (`parseRssItems`,
`normalizeRawItem`, `toRawDocumentRow`, `artikelUrl`). Kein Storage, kein Modell, keine
Datenbank, kein Retry. „Echter Text" = `summary` vorhanden und nicht nur der Titel.

## 2 · Ergebnis (Vortest, live)

| Gruppe | Items | mit echtem Text | direkter Artikellink | ohne Datum |
|---|---:|---:|---:|---:|
| 24 Bundestags-Ausschüsse | 359 | **311** | 358 | **359 (alle)** |
| 5 Behörden | 253 | 235 | 253 | 0 |
| **Gesamt** | **612** | **546** | **611** | **359** |

Die Feeds liefern also **reichlich echten Text** — die Frage ist, ob er bis in die Lage kommt.

## 3 · Drei belegte Blocker

1. **Bundestags-Feeds liefern kein Datum.** Kein `<pubDate>`, kein `dc:date`, kein
   `lastBuildDate` (Beispiel `arbeitsoziales.rss`, geprüft). `published_at` bleibt `null`.
   Im modernen Pfad filtert `artikel-tagesrelevanz.pruefe` undatierte Dokumente als
   `publikationsdatum-nicht-bestaetigt`; `scalable-pipeline` reiht sie dann **nicht** zum
   Verstehen ein. Folge: die 311 Text-Items der 24 Ausschuss-Feeds — darunter der fachlich
   passende `arbeit-soziales` mit 15 — erreichen die Lage nicht. Ob Produktion diesen Pfad
   fährt, ist hier **nicht** verifiziert (Flagstand Worker unbekannt).
2. **G-BA-Links sind relativ** (`/beschluesse/8082/`). `normalizeSourceUrl` akzeptiert nur
   absolute URLs; dadurch `link_type != direct`, keine Artikel-URL, kein Lage-Beleg.
   Betroffen: 10 von 10 G-BA-Items. Kleiner, klar behebbarer Fehler.
3. **Behörden-Feeds sind überwiegend alt.** Innerhalb von 14 Tagen nutzbar: RKI 17, G-BA 10
   (nur mit Link-Fix), DJI 6, SWP 3, UBA 2. Bei einem 3-Tage-Fenster bleiben davon **4**
   (G-BA 2, SWP 1, UBA 1) bzw. **2** ohne Link-Fix. Die 29 Feeds sind Priorität 80;
   `amtlicheMorgenPrioritaet` erkennt sie nicht als amtlich, `fensterTage` ergibt daher 3,
   nicht 14 Tage.

**Ehrliche Einordnung:** 546 Items mit Text sind ein guter Rohstoff. Nach den heutigen
Regeln sind aber nur **38** (bei 14 Tagen) bzw. **4** (bei 3 Tagen) sofort nutzbar, und die
24 amtlichen Bundestags-Feeds (u. a. `arbeit-soziales`) tragen davon **0** bei — nicht wegen
fehlendem Text, sondern wegen fehlendem Datum.

## 4 · Messung für 1.12. (rein lesend)

Zwei getrennte Zahlen erheben, damit „angekommen" nicht mit „in der Lage" verwechselt wird:

- **Angekommen:** `raw_documents` je `source_id` der 29 IDs, `retrieved_at` seit
  1.12. 00:00 UTC; zähle `summary` nicht leer und `summary <> title`.
- **Nutzbar:** dieselben Zeilen mit `link_type='direct'`, gesetztem `published_at` und
  innerhalb des Relevanzfensters; zusätzlich, ob daraus ein KO/Lage-Beleg wurde.

Das trennt den Feed-Erfolg (Text da) sauber vom Produkterfolg (Karte in der Lage).

## 5 · Optionen mit Empfehlung

1. **Empfohlen: relative RSS-Links auflösen** (gleiche Herkunft) und **undatierte amtliche
   Items zulassen** — Analyse über „erstmals gesehen", `published_at` bleibt `null`, Anzeige
   ehrlich „ohne belegtes Datum". Kostengrenze (2 USD/Tag, 300 Aufrufe) bleibt unverändert
   und deckelt den Zusatz.
2. Nur relative Links auflösen; undatierte Items weiter ausschließen. Dann bleibt der
   wichtigste Ausschuss-Feed wirkungslos, bis eine Datumsquelle belegt ist.

## 6 · Grenzen

Keine Änderung an `lib/helmut/matching.js` oder `lib/helmut/decisions.js`. Kein neuer Abruf-,
Cron-, Secret- oder Budgetweg. Kein Modellaufruf. Keine Aussage über Produktionszahlen, die
hier nicht gemessen wurden.

## 7 · Genau ein nächster Schritt

Morgen 06:45/07:20 die beiden Zahlen aus §4 in Produktion rein lesend erheben und hier
datiert nachtragen. Erst danach die in §5 empfohlene kleinste Änderung umsetzen.

**Umgesetzt 30.11.2026 (Option 1, Code):** [Amtliche Feeds nutzbar](amtliche-feeds-nutzbar-20261130.md).
Die Messung am 1.12. bleibt der Produktionsbeleg.
