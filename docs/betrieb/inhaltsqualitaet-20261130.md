# Inhaltsqualitaet: warum die Lage leer ist (Stand 29.11.2026, 23:00 Berlin)

**Status:** Befund abgeschlossen, Umsetzung geplant fuer **30.11.2026, 06:00**. Keine
Produktionsaenderung aus diesem Befund. Alle Zahlen sind rein lesend gemessen.

## 1 · Kurzbild

Helmut hat zwei Zutaten: **Nachrichten** und **parlamentarische Vorgaenge mit Termin**.
Die Nachrichten kommen, der parlamentarische Kalender fehlt. Zusaetzlich sind 90 % der
Nachrichten nur Titel ohne Text, wodurch der Abgleich keine Merkmale findet. Ergebnis:
alle Briefing-Karten stehen auf "Ignorieren", Lage und Buero sind leer.

## 2 · Messungen

| Messung | Wert |
|---|---|
| Dokumente letzte 7 Tage | 3.455 |
| davon **ohne jeden Text** | **3.123 (90 %)** |
| davon 80–399 Zeichen | 278 (8 %) |
| davon ab 400 Zeichen | 27 (1 %) |
| Bezahlte Verstehenslaeufe letzte 2 Tage | 561 |
| davon auf Dokumenten **ohne Text** | **501 (92 %)** |
| KOs letzte 2 Tage | 213 |
| ohne `mentioned_committees` | 211 |
| ohne `mentioned_parties` | 178 |
| mit `policy_field` | **0** |
| KOs ohne `deadline`/`stage` | 265 von 265 |
| Dokumente mit `parlamentsOriginalbelege` | **0 von 39.692** |
| Dokumente mit `dipBeratungsstaende` | **0 von 39.692** |
| Briefing 29.11. | 55 Karten, **alle "Ignorieren"**, 0 Tagesanlass |
| Originalabruf-Kontingent 29.11. | **0 von 16 genutzt** |

Das Profil ist vollstaendig (Die Linke, Bundestag, Ausschuss Arbeit und Soziales,
Schwerpunkte u. a. Buergergeld/Pflege/Mindestlohn). Die Datenbasis ist also nicht die Ursache.

## 3 · Ursachenkette (belegt im Code)

1. **Titel ohne Text** (90 %): RSS liefert bei vielen Quellen nur den Titel; der gelieferte
   RSS-Text wird nicht gespeichert (`raw` enthaelt nur `originalUrl, sourcePriority,
   retrievalPathId`). Der Original-Abruf (`HELMUT_ARTIKELKONTEXT`) ist **aus**.
2. **Keine Merkmale**: ohne Text erkennt die KI kaum Parteien/Ausschuesse/Politikfelder.
3. **Themenabgleich greift nicht**: `matching.matchedFeatures` vergleicht Profilthemen nur
   mit `tags`/`policy_field`/abgeleiteten Ausschuessen des KOs (alle leer). Der **Titeltext
   wird fuer den Themenabgleich nicht genutzt**.
4. **Gewichte**: Ausschuss 34, Partei 22, Wahlkreis 20, Thema 12, Aehnlichkeit max. 24.
   Ohne Ausschuss/Partei/Thema bleiben nur ≤24 Punkte → immer unter der
   "Beobachten"-Schwelle 40.
5. **Kein Tagesanlass**: `currentHelmutState` verlangt einen Ausschuss-Anlass mit Frist
   (`terminAnlaesse`), der aus `parlamentsOriginalbelege` + `dipBeratungsstaende` kommt.
   Beide sind **0**. Deshalb Status "Keine aktuellen Vorgaenge", keine "Sofort reagieren"-
   Karte und kein Buero-Entwurf.
6. **Nicht-politisches Rauschen**: einzelne Feeds liefern Stellenanzeigen (belegt:
   `news-diakonie`, "Pflegefachkraft (m/w/d)").

## 4 · Geplante Aenderungen (Reihenfolge, jeweils mit Abnahmekriterium)

1. **Themenabgleich aus Titel/Auszug** (deterministisch, ganzes Wort, Profilthemen).
   Abnahme: "Haushaltsdebatte zu Arbeit und Soziales" erreicht fuer `cem-ince` mindestens
   "Beobachten" (≥40); ein fachfremder Titel bleibt "Ignorieren".
2. **Gratis-Vorfilter vor der bezahlten Auswertung**: nur auswerten, wenn der Titel Partei,
   Fraktion, Ausschuss, Thema, Wahlkreis oder Ministerium nennt; sonst als reine
   Titelbeobachtung fuer das Radar ablegen (kein Modellaufruf). Abnahme: bezahlte Aufrufe
   sinken messbar, kein relevanter Titel wird uebersprungen (Fixture-Tag).
3. **Artikeltext fuer die wichtigsten Treffer** (Original-Abruf). Offene Entscheidung:
   Kontingent ist **16 Originale/Tag** – reicht das, oder wird es erhoeht?
4. **Nicht-politische Feeds** (Stellenanzeigen) aussortieren.
5. **Parlamentarischer Kalender**: Ausschuss-Tagesordnungen/Termine zuliefern → echte
   Fristen/`stage` → "Sofort reagieren" und Buero.

## 5 · Produktregel (Vorschlag zur Bestaetigung)

Zwei sichtbare Ebenen, damit Helmut fuellt, ohne zu luegen:

* **"Heute relevant"** – aus Relevanz (Ausschuss, Partei, Thema, Wahlkreis), auch **ohne**
  Frist. Ehrliches Label "Beobachten".
* **"Handlungsbedarf"** – nur mit belegtem Tagesanlass (Frist/Sitzung). Basis fuer
  "Sofort reagieren" und Buero-Entwuerfe.

Leerzustand nur, wenn wirklich nichts Relevantes vorliegt – nicht schon dann, wenn kein
formaler Termin existiert.

## 6 · Nicht Teil dieses Befunds

Keine Loeschung von Dokumenten. Keine Aenderung an Gelddeckel, Warteschlange, Cron oder
Env. Keine Modellaufrufe fuer die Messung.
