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
   Abnahme: "Haushaltsdebatte zu Arbeit und Soziales" erreicht fuer `pilotmandat` mindestens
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

## 7 · Quellenkontingent und Kosten (Betreiberfragen 29.11.)

**Kontingent heisst nicht Quellenmangel.** Der Katalog hat 129 Quellen. Begrenzt ist nur,
wie viele **Originalseiten** pro Tag geoeffnet werden duerfen: `HELMUT_ORIGINALABRUFE_TAG`
= **16** (vor 06:45 nur ein Viertel = 4). Das ist eine Schutzgrenze fuer Verlage, kein
Produktziel. Am 29.11. wurden **0 von 16** genutzt, weil der Artikeltext-Pfad
(`HELMUT_ARTIKELKONTEXT`) aus ist.

| Was | Menge pro Tag | KI-Kosten |
|---|---|---|
| erfasste Artikel (Titel/Auszug aus Feeds) | ~340–490 | – |
| Volltext geoeffnet | max. 16 (Ziel ~50) | – |
| bezahlte Verstehenslaeufe | derzeit alle | ~0,7 Cent je Aufruf |

**Skalierung:** Ein Artikel wird **global genau einmal** verstanden (ein Knowledge
Object, kein Mandantenbezug). Der Relevanzabgleich ist deterministisch und kostenlos.
Nur der kurze Lage-Text entsteht je Abgeordnetem.

| Position | 1 Abgeordneter | 50 Abgeordnete |
|---|---|---|
| 50 Artikel mit Volltext | 50/Tag | 50/Tag (dieselben) |
| globale Auswertung | ~0,4–0,8 USD | + zusaetzliche Themenartikel ~1,5–4 USD |
| Lage-Texte | ~0,01 USD | ~0,35–0,70 USD |
| **Summe/Tag (Schaetzung)** | **~0,5–1 USD** | **~2,5–6 USD** |

Grundlage: gemessene 0,7 Cent je Aufruf (0,792 USD / 113 Aufrufe am 29.11.). Fuer 50
Abgeordnete sind ausserdem noetig: 50 Profile, Zulassung fuer diese Profile, ein hoeherer
Tagesdeckel (realistisch 6–8 USD) und ggf. ein hoeheres Originalkontingent. Empfehlung:
erst mit einem Profil messen, dann auf 5–10 hochziehen.

## 8 · Landtag (Betreiberfrage)

Kein Umbau noetig. Der Scheduler baut fuer Profile mit `politische_ebene = Landtag` und
`bundesland` bereits Landtags-/Regional-/Ausschussrecherchen. Es fehlen zwei additive
Bausteine je Bundesland: **amtliche Quellen** (Landtag, Landesregierung, Ministerien;
aktuell existiert nur eine Landtagsquelle, Niedersachsen) und **Landtagsparlamentsdaten**
(Drucksachen, Ausschuesse, Termine) – ohne die bleibt die Lage dort leer, aus demselben
Grund wie beim Bundestag. Reihenfolge: Berlin/Brandenburg zuerst.

## 9 · Betreiberentscheidungen fuer 30.11. (offen und getroffen)

1. **Originalkontingent:** 16 → ca. 50 pro Tag (Policy gegenueber Verlagen) —
   **Betreiberentscheidung 30.11.2026: freigegeben, nicht umgesetzt.** Begruendung und
   Blocker: [Befund zum Artikeltext](artikeltext-ursache-20261130.md).
2. **Produktregel:** „Heute relevant“ (auch ohne Frist) als eigene Ebene bestaetigen?
3. **Gelddeckel** fuer mehr Profile (spaeter, erst nach Messung mit 1 Profil).
4. **Landtag:** Start mit Berlin/Brandenburg?

## 10 · Arbeitsplan 30.11. 11:00 (off-peak), geaenderte Reihenfolge

**Simulation 29.11. (nur lesend, echte 295 KOs, echter Motor):** Der geplante
Themenabgleich aus dem Titel allein verschiebt nur **8 zusaetzliche Karten** in
"Beobachten" (vorher 1, nachher 9; "Sofort reagieren" bleibt 0). Er ist richtig, aber
**nicht der Hebel**. Deshalb neue Reihenfolge:

1. **Volltext der wichtigsten Artikel** (Entscheidung: 16 -> ca. 50/Tag). Erwartung:
   echte Parteien/Ausschuesse/Politikfelder -> Abgleich greift.
2. **Parlamentarischer Kalender** (Ausschuss-Tagesordnungen/Termine) -> Fristen und
   Verfahrensstand -> "Sofort reagieren" und Buero.
3. Themenabgleich aus Titel/Auszug als Ergaenzung.
4. Nicht-politische Feeds aussortieren.
5. Produktregel bestaetigen: "Heute relevant" (auch ohne Frist) als eigene Ebene.
6. 06:45 (01.12.): Briefing pruefen (Lage, Karten, Buero) und Zahlen dokumentieren.

Nichts davon laeuft ohne gruene Pflicht-CI, unabhaengige Pruefung und Beleg.

## 11 · Simulation Themenabgleich (29.11.2026, rein lesend)

| Bewertung | heute | mit Themenabgleich aus Titel |
|---|---|---|
| Sofort reagieren | 0 | 0 |
| Beobachten | 1 | 9 |
| Ignorieren | 170 | 171 |

Grundlage: 295 KOs der letzten 3 Tage, Profil `pilotmandat`, echter `decisions`-Motor.
Skript nicht im Git (nur Analyse). Ergebnis: Titelthemen allein reichen nicht; ohne
Volltext und Kalender bleibt die Lage duenn.

## 12 · Profilwirkung (belegt)

Das Profil wirkt: Die Quellen werden aus ihm gebaut (`pilotmandat-news-ausschuss-themen`,
`-ministerien`, `-fraktion-partei`, `-themen-medien`, `-region`), der Abgleich nutzt
Partei/Ausschuesse/Wahlkreis/Themen, der Radar nutzt Partei/Fraktion. Sichtbar fehlt nur
der Input: keine erkannten Akteure (`mentions: 0`) und kein Kalender. Das ist kein
Profilfehler.

## 13 · Umsetzungsstand Schritt 3 (Titelabgleich), 30.11.2026

Umgesetzt im Code; dieser Abschnitt aendert keine Produktivkonfiguration.

- **Datei:** `lib/helmut/matching.js` — `matchedFeatures(pf, kf, ko)` prueft zusaetzlich
den Titel (`headline`, ersatzweise `display_title`) gegen die **bereits im Profil**
hinterlegten Merkmale. Gemeldet wird immer das Profil-Label; es entstehen keine neuen
Begriffe. Ganze Woerter/Phrasen; Umlautschreibweisen fallen zusammen.
- **Ausschuss:** Ein im Titel genannter Ausschuss zaehlt nur bei passendem
Zustaendigkeitsraum als Mitgliedschaft (Regeln 27A-1/27A-2, unveraendert). Das
abgeleitete Politikfeld bleibt als `thema` erhalten.
- **Wirkung:** nur `matched_features` (Entscheidung, Erklaerung, Rangfolge ueber
  `priorityRank`). Merkmalsvektor, Aehnlichkeit und Kandidatenmenge bleiben unveraendert.
- **Rezeptversion v3 → v4:** Weil dieselbe Eingabe andere `matched_features` erzeugt,
  verlangt die Auditachse die Anhebung; ohne sie waeren alte und neue Zeilen nicht
  unterscheidbar und ein identischer Eingabehash wuerde die neue Rechnung als Wiederholung
  werten. Folge: der Eingabefingerabdruck aendert sich je Mandant genau einmal, der naechste
  **regulaere** Lauf rechnet neu und loest die alten Zeilen ab. Kein KI-Aufruf, kein Backfill,
  kein zusaetzlicher Start.
- **Weitere Leser von `matched_features` (gewollt, Code unveraendert):**
  `lazyUnderstanding` (Interessenpruefung; nach [Env-Inventar](env-inventar.md) Default AUS —
  der aktuelle Produktionswert ist von hier nicht verifiziert), der M8-Relevanzriegel (AUS)
  und `briefingContract`: Eine „Ignorieren“-Karte mit reinem Titeltreffer gilt nicht mehr als
  „ohne Profilzuordnung“ und uebernimmt die globale Begruendung. Titelmerkmale sind damit
  ein belegter Bezug, kein Freitext.
- **Abnahme aus §4 erfuellt:** „Haushaltsdebatte zu Arbeit und Soziales“ erreicht fuer das
Pilotprofil (Bundestag, Die Linke, Ausschuss Arbeit und Soziales) **Score 46 =
„Beobachten“**; ein fachfremder Titel bleibt „Ignorieren“.
  Nachweis: `scripts/matching-titelabgleich-test.js` **20/20** ueber `scripts/lokal.js`,
  Bereichsregression `matching-scoring` **15/15**.
- **Anker:** Die Projektionsanker der Suite
`matching-ausschuss-zustaendigkeit-test.js` wurden fuer diesen freigegebenen fachlichen
Schritt neu erhoben; die historischen Werte bleiben dort dokumentiert.
- **Offen:** Volltext der wichtigsten Artikel (Schritt 1), Parlamentskalender (Schritt 2),
Gratis-Vorfilter vor der bezahlten Auswertung (Schritt 4), Aussortieren nicht-politischer
Feeds (Schritt 5), Produktregel „Heute relevant“ (Schritt 6).
