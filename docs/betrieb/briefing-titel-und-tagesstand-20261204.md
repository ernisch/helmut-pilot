# Briefing: Anzeigetitel und belegter Tagesstand (04.12.2026)

Stand: 04.12.2026, Berlin. Auftrag: Anzeigetitel und Ermittlung der
Tagesprioritaet aus vorhandenen, belegten Informationen reparieren; keine
erfundenen Daten, keine neuen KI-Kosten, keine pauschale Absenkung der
Relevanzschwellen. Zusaetzlich: fachliche Abnahme von Lage, Radar und
Morgenbriefing fuer das Pilotmandat mit echten Production-Daten.

## 1 · Ausgangsbefund (gespeichertes Briefing 04.12., 06:20 UTC)

- 45 Karten im Briefing: **41 Ignorieren, 3 Beobachten, 1 Sofort reagieren**.
- `currentHelmutState.status = empty`, `emptyState.kind = gap`, Kopf
  `"Fachliche Einordnung noch offen"`, kein `tagesAnlass`, kein `primaryItem`.
- Alle 45 `item.displayTitle` leer; die UI zeigte den langen Ersatzsatz aus
  `title` (erster Satz der Sachzusammenfassung).
- Kein Knowledge Object des Tages hat eine `deadline`; kein belegter
  Parlaments-/Ausschusstermin im 7-Tage-Fenster. Ein echter Tagesauftrag ist
  damit nicht belegt. `neue-quelle` allein ist nach dem bestehenden Vertrag
  ausdruecklich **kein** Tagesauftrag.

Die gespeicherten Entscheidungen wurden um 05:15 UTC erzeugt, also **vor** dem
Deployment von PR #1499 (12:04 Berlin). Der frische Lesepfad
(`/api/app/start`, `/api/briefing/latest`) rechnet seitdem mit dem neuen Code
und 0 KI neu.

## 2 · Was geaendert wurde

### 2.1 Deterministischer Anzeigetitel (`lib/helmut/anzeigetitel.js`)

Neuer, reiner Adapter ohne Modell/Netz:

1. vorhandener `display_title` (jetzt ebenfalls auf max. 80 Zeichen begrenzt),
2. Vorgangs-Ueberschrift (`headline`), gekuerzt,
3. Ueberschrift der Primaerquelle, gekuerzt,
4. erster Satz der Sachzusammenfassung, gekuerzt,
5. lesbare Vorgangskennung.

Gekuerzt wird nur an Satz-/Klausel-/Wortgrenzen, ohne Ellipse und ohne
Funktionswort am Ende. Jeder Titel ist ein zusammenhaengender Anfang des
gespeicherten Ausgangstextes, nie eine Erfindung. Relativzeit-Titel ("Heute")
bleiben an den Quellentag gebunden.

Nachgezogen am 04.12. nach der ersten Production-Abnahme: Eine Klauselgrenze
zwischen 80 und 94 Zeichen darf nicht mehr verwendet werden (der Titel bleibt
jetzt sicher ≤ 80). Ein Punkt nach einer Ziffer gilt nicht als Satzgrenze
("vom 7. bis 11." wird nicht zu "… vom 7"). Aufeinanderfolgende
Funktionswoerter am Ende werden vollstaendig entfernt ("… fuer den" → nicht
mehr "… fuer").

Verbraucher: `briefingContract.toItem`, `toRecommendation`,
`toHelmutVorgangItem`, `lage.koToVorgangCard`; der Client bevorzugt
`displayTitle` in `toDecision`/`recommendationToDecisionItem`.

### 2.2 Belegter Stand statt falscher Gesamtauswertung

In `buildCurrentHelmutState` hatte die allgemeine Fachstatuspruefung den
belegten Versorgungsengpass ueberdeckt: ein einzelner frischer, fachlich noch
nicht gebundener Vorgang erzeugte "Fachliche Einordnung noch offen", obwohl 45
Karten bewertet vorlagen. Reihenfolge jetzt:

1. belegter Versorgungsengpass (nennt den vorhandenen Stand),
2. erst danach die vorsichtige Fachstatuspruefung (wenn kein Rueckstand bekannt
   ist).

Ergebnis im Production-Fall: `"Kein neuer Tagesanlass — Stand in der Lage"`.
Die Ruhelage wird weiterhin nicht behauptet.

Die Zustandskarte nennt zuerst die bereits bewerteten, quellenbelegten
Briefing-Vorgaenge (Decision ≠ Ignorieren), erst danach die Lage-Liste. Die
`executiveSummary` nennt ohne Tagesanlass den belegten Stand (max. zwei Titel)
statt nur "Kein belegter Hauptvorgang verfügbar.".

### 2.3 Themenkomposita (`lib/helmut/matching.js`, Rezept `v5`)

Profil-Schwerpunkte treffen im Titel jetzt zusaetzlich belegte deutsche
Komposita/Beugungen am Wortanfang: "Rente" → "Rentenpaket",
"Pflege" → "Pflegeversicherung", "Arbeit" → "Arbeitsmarkt". Kein
Fliesstext, keine KI, keine neuen Begriffe; "Bearbeitung" trifft "Arbeit"
weiterhin nicht. Schwellen (40/60), Gewichte, Vektor und Ausschussbeleg sind
unveraendert. Rezeptversion `legacy_relevance_v4` → `legacy_relevance_v5`,
damit gespeicherte und neue Zeilen im Audit trennbar bleiben.

## 3 · Fachliche Abnahme der 45 Karten (Production, rein lesend)

### 3.1 Belegte relevante Vorgaenge

| Score | Entscheidung | Vorgang | Belegter Treffer |
| --- | --- | --- | --- |
| 74 | Sofort reagieren | BAG-Urteil zur Beitragspflicht Rohr-/Kanaltechnik | Ausschuss Arbeit und Soziales + Arbeit/Soziales |
| 56 | Beobachten | Lipödemversorgung und Diskriminierung (Drucksache 21/9389) | Partei Die Linke + Gesundheit |
| 43 | Beobachten | BMAS-Entwurf Rentenreform | Rente |
| 41 | Beobachten | Erwerbsarbeit neben Altersrente | Rente |

Diese vier sind fachlich plausibel und quellenbelegt. Der BAG-Vorgang traegt
den Hauptausschuss; die drei Beobachten-Karten tragen einen erklaerten
Profilbezug.

### 3.2 Grenzfaelle unter der unveraenderten Schwelle 40

- 39: Ford/Woelki-Beschaeftigtenperspektive (`thema:Gewerkschaften`, eine
  Quelle). Sachlich nah am Mandat, aber ohne zweiten Beleg und ohne
  Ausschussbezug.
- 38: Pflegeneuordnungsgesetz/Pflegeversicherung (`thema:Pflegeversicherung`,
  zwei Quellen). Fachlich relevant; der Score bleibt zwei Punkte unter 40.
- 34/33: zwei Ethikrat-Pflegeempfehlungen (`thema:Pflege`).
- 31/32: Gesundheitsthemen (RKI/Herzinfarkte, EMIS-2024,
  Selbstzahlerangebote).
- 37: reine Parteimeldungen/-anfragen (`partei:Die Linke`); Parteizugehoerigkeit
  allein ist bewusst kein ausreichender Handlungsanlass.

**Befund:** In den heutigen 45 Karten wurde kein Vorgang gefunden, der trotz
klaren, belegten Ausschuss- oder Schwerpunktbezugs falsch als "Ignorieren"
eingestuft wurde. Die Grenzfaelle liegen nach der dokumentierten
Score-Formel unter 40. Die Schwelle wurde nicht abgesenkt.

### 3.3 Grenzen der Titel-/Themenpruefung

- Bei Vorgaengen mit Titel wird bewusst nur der Titel gegen Profil-Themen
  geprueft, nicht der Fliesstext. Dadurch bleiben z. B. "Hilfsmittelversorgung"
  (Nennung von Pflegeeinrichtungen nur im Sachtext) und "Masern-Impfpflicht"
  ohne Gesundheitstreffer. Das ist eine bekannte Grenze der Titelregel, keine
  falsche Schwelle.
- Ein falsch-positiver Texttreffer bleibt: "Familie" trifft in der
  Ressortbezeichnung "Bundesministerium fuer Bildung, Familie, Senioren,
  Frauen und Jugend" (Islamismuspraevention, Score 35, weiterhin Ignorieren).
  Der Treffer ist erklaert, aber fachlich nicht der Hauptvorgang.

## 4 · Lage und Radar (Production, gespeichert 04.12.)

- **Lage:** 2 Absaetze, 12 Quellen, 54 Woerter. Inhalt: Mindestlohn-Anfrage der
  Linken und BMAS-Rentenentwurf. Beide Absaetze quellenbelegt. Die
  Qualitaetsangabe nennt ehrlich `vollstaendigeFaktenpruefung:false`
  (`geprueftePaare:1`).
- **Radar:** 6 Dynamiken, Status `stale` (letzter Quellenstand 02.12.), keine
  Eigenerwaehnungen, kein Umfeld-Segment. Fuenf Dynamiken sind plausibel
  (Rentenkonzept, Arbeitslosigkeit Niedersachsen/Bremen, Hilfsmittelversorgung,
  Pflegeneuordnungsgesetz, Berufsbildungsgesetz).
- **Radar-Befund:** Die Dynamik `vg-koalitionsstreit-20261126-fa47a6`
  ("Koalitionsstreit ueber abschlagsfreie Fruehrente") ist mit einem
  Spanien-Wahl-Artikel als Primaerquelle gebunden; die Radar-Anzeige zeigt
  deshalb dessen Titel. Das ist eine Quellen-Cluster-Vermischung, kein
  Tagesanlass und kein Titelproblem. Sie wird hier als offener Quellenbefund
  dokumentiert, nicht in diesem Auftrag umgebaut.

## 5 · Pruefungen

- `node scripts/lokal.js -- node scripts/run-offline-tests.js`:
  **119/119 Suiten gruen** (inkl. der zwei neuen Pflichtvertraege).
- Bereichs-Regression ueber alle 20 geaenderten Dateien:
  **386/386 Suiten gruen** (263 s).
- `scripts/briefing-anzeigetitel-test.js`: **11/11** (neu: 80-Zeichen-Grenze
  auch fuer `display_title`, kein Datumsbruch, mehrere Funktionswoerter am
  Ende, Klauselgrenze jenseits 80 wird nicht verwendet).
- `scripts/briefing-versorgung-test.js`: 9/9 (neu: frischer unklassifizierter
  Vorgang verdeckt den belegten Engpass nicht).
- `scripts/matching-titelabgleich-test.js`: 29/29 (neu: Komposita).
- `scripts/matching-ausschuss-zustaendigkeit-test.js`: 89/89, Goldanker nach
  der bewussten Rezeptanhebung neu erhoben.
- `scripts/matching-audit-test.js`: 178/178.
- `scripts/matching-erklaerungsabdeckung-test.js`: 60/60.
- `scripts/matching-rezeptversion-v2-test.js`: 39/39;
  `-v3-test.js`: 5/5.
- `scripts/briefing-bereichsvertrag-test.js`: 59/59.
- `scripts/briefing-aussagenbindung-test.js`: 15/15.
- `scripts/briefing-titel-satzgrenze-test.js`: 8/8 (Kopf zeigt jetzt den
  kurzen Anzeigetitel; der lange Vertragstitel bleibt in `title`).
- `scripts/briefing-schwerpunkt-frische-test.js`: 65/65.
- Nach dem Titel-Nachzug: `briefing-anzeigetitel` 11/11,
  `briefing-titel-satzgrenze` 8/8, `briefing-relativzeit` 1/1,
  `briefing-versorgung` 9/9; Bereichs-Regression **46/46**.

Kein Modellaufruf, kein Netzabruf, keine Production-Schreibung, kein
zusatzlicher KI-Cent.

## 5.1 · Production-Abnahme nach Deployment (04.12., 13:24 Berlin)

Merge PR #1500 (`847fbcd4`), Production-Deployment `8285359993` erfolgreich.
Rein lesender Abruf des frischen 0-KI-Lesepfads ueber den bestehenden
Cron-Nachweis (`/api/cron/briefing-nachweis?mandat=pilotmandat&tag=2026-12-04`,
mit gebundenem Publikations-Policy-Header):

| Kennzahl | gespeicherter Morgenstand 07:20 | frischer Betreiber-Lesepfad 13:24 (nur Abnahme) |
| --- | --- | --- |
| Karten | 45 | 57 |
| Sofort reagieren / Beobachten / Ignorieren | 1 / 3 / 41 | 2 / 4 / 51 |
| leere Anzeigetitel (Karten und Empfehlungen) | 45 | **0** |
| Kopf | "Fachliche Einordnung noch offen" | "Kein neuer Tagesanlass — Stand in der Lage" |
| Tagesanlass | keiner | keiner (ehrlich) |
| Radar | 6 Dynamiken, `stale` | 6 Dynamiken, `fresh` |

Der frische Pfad nennt als belegten Stand das BAG-Urteil (74) und die
FDP-Strategiemeldung (60, Schwelle unveraendert). Die Quelle des 60er-Scores
ist ein vorhandener, belegter Artikel; es wurde kein Inhalt erzeugt.

Die erste Production-Abnahme deckte zwei Titelgrenzen auf, die der
regulaere Bereichslauf nicht zeigte: einen 93-Zeichen-Titel aus einer
Klauselgrenze jenseits 80 und ein Bruchstueck "… vom 7" aus einem Datum.
Beide sind im Nachzug behoben (PR #1501, `b37fc5dd`, Deployment 13:30 Berlin).

Erneuter rein lesender Abruf 13:34 Berlin:

- 57 Karten, **0 leere Anzeigetitel** in Karten und Empfehlungen,
- **maximale Titellaenge 80, kein Titel ueber 80**,
- kein Titel mehr mit Datumsbruch ("… vom 7"),
- Kopf unveraendert `"Kein neuer Tagesanlass — Stand in der Lage"`,
- Radar 6 Dynamiken, `fresh`; Entscheidungen 2 / 4 / 51.

Ein Titel endet auf `"… nach China zu"`. Das ist das trennbare Verb
"zugeben" und kein Kuerzungsrest; der Adapter laesst kurze, grammatisch
korrekte Titel bewusst unveraendert.

## 5.2 · App-Kundenansicht (ohne Tag, 14:30 Berlin)

Der normale App-Start liest bewusst das gespeicherte Tagespaket. Ein erster
Versuch, dort die frische Ansicht zu bauen (PR #1503), wurde verworfen: der
frische Bau dauerte in Production rund 29 s und sprengt das App-Start-Fenster.
Stattdessen ergaenzt PR #1504 (`67a132a2`, Deployment 14:29 Berlin) das
gespeicherte Paket rein lesend:

- `displayTitle` aus den gespeicherten Belegfeldern (keine Entscheidungen,
  Scores, Quellen oder Daten geaendert),
- neuer Kopf nur bei exakt altem Fachstatus, `versorgung.zustand = "offen"`
  und mindestens einem bewerteten Vorgang,
- `aktuellerLesestand.anzeigetitelNachgezogen: true`.

Rein lesender Abruf des App-Pfads 14:30 Berlin:

| Kennzahl | App-Kundenansicht |
| --- | --- |
| Karten | 45 (gespeicherte Entscheidungen 1 / 3 / 41) |
| leere Anzeigetitel (Karten und Empfehlungen) | **0** |
| maximale Titellaenge | **78**, kein Titel ueber 80 |
| Kopf | `"Kein neuer Tagesanlass — Stand in der Lage"` |
| Tagesanlass | keiner (ehrlich) |
| Radar | 6 Dynamiken, `fresh` |
| Schreib-/Modellaufrufe | 0 |

Die frische Bewertung mit Rezept v5 (57 Karten, 2 / 4 / 51) bleibt ueber den
Betreiber-Lesepfad abrufbar und wird mit dem naechsten regulaeren Morgenlauf
zum gespeicherten Kundenstand.

## 6 · Offen / naechster Schritt

1. Die verbleibenden Grenzfaelle (38/39) nicht durch eine pauschale
   Schwellenabsenkung loesen. Wenn der Betreiber sie sichtbar haben will, ist
   das eine eigene Produktentscheidung mit belegtem, engerem Kriterium.
2. Radar-Quellenvermixung (`koalitionsstreit` + Spanien-Artikel) im
   Quellen-/Clusterpfad separat pruefen; nicht Teil dieses Auftrags.
3. Der gespeicherte Morgenstand (45 Karten) bleibt bis zum naechsten regulaeren
   Lauf inhaltlich unveraendert; die App-Kundenansicht zeigt bereits die
   belegten Kurztitel und den belegten Kopf. Die neue Relevanzbewertung
   (Rezept v5, 57 Karten) wird mit dem naechsten Morgenlauf gespeichert.
