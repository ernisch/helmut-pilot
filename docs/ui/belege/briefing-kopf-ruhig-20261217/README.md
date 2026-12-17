# Briefing-Kopf am Handy: „Briefing noch nicht aktuell“ ruhiger (17.12.2026)

**Anlass:** Der Kopf zeigte in diesem Zustand vier Textstücke übereinander (Gruß, einen Absatz mit zwei Sätzen zur Aktualität, Status, Erstellzeit) und die lange Überschrift „Belegter Stand — keine heutige Tagespriorität“.

**Nur Darstellung und Bedienung. Nichts entfernt:** Der Wortlaut bleibt, nur der Ort ändert sich.

| Bereich | Vorher (Handy) | Nachher (Handy) |
| --- | --- | --- |
| Kopf bei „noch nicht aktuell“ | Gruß, Absatz zur Aktualität, Status, „Teilfassung erstellt: …“ | Gruß und Status. Absatz und Erstellzeit stehen unter „Details“ |
| Überschrift der Stand-Liste | „Belegter Stand — keine heutige Tagespriorität“ | „Belegter Stand“ (die Aussage „kein Briefing vom Vortag als heutiges“ steht unter „Details“) |
| Block unter der Stand-Liste | Großer Satz, zwei „Details“ (Kopf und Karte), unterstrichener Link | Leiser Satz, **ein** „Details“ mit allen Angaben, ruhiger Link |

Desktop und der Zustand „Vorläufiger Stand“ bleiben unverändert.

## Bilder (nur Platzhalter-Daten)

- `handy-nachher-kopf-dunkel.jpg` / `handy-nachher-kopf-hell.jpg`: zugeklappt
- `handy-nachher-kopf-offen-dunkel.jpg` / `handy-nachher-kopf-offen-hell.jpg`: „Details“ offen

Ein Vorher-Bild liegt nicht bei, weil es nur aus echten Produktionsdaten stammen würde. Die Bilder sind kleine JPEGs (450 px breit): Der CI-Schritt „Mock100“ lehnt Repo-Stände über 128 MiB ab (`MAX_SOURCE_BYTES`).

## Änderungen an `client.js` — nur Darstellung und Bedienung

| Funktion | Art | Änderung |
| --- | --- | --- |
| `renderHstandHeader(state, sammler)` | Darstellung | Neuer optionaler Parameter. Am Handy bei „noch nicht aktuell“ (ohne „Vorläufiger Stand“) wandern Aktualitäts-Absatz und Erstellzeit nach „Details“. Mit `sammler` übergibt der Kopf diese Details an die Zustandskarte statt ein eigenes „Details“ zu zeigen |
| `renderHstandStateCard` | Darstellung | Am Handy mit Stand-Liste: nimmt die Kopf-Details in das eine „Details“ auf |
| `renderHstandStandKarten` | Darstellung | Am Handy kurze Überschrift „Belegter Stand“ |

Kein Datenabruf, keine Aktualisierungslogik, keine Mandantentrennung und keine fachliche Verarbeitung geändert.

## Prüfung

- `node scripts/lokal.js -- node scripts/run-offline-tests.js --bereich ui`: 135 von 136 Suiten grün. Rot war `lage-pruefaufwand-transport-test.js` wegen des lokalen, von Git ignorierten Datenordners `.helmut-data` (`llm-budget-erschoepft`); in einer sauberen Kopie ist er grün (bereits beim PR 1773 belegt).
- Keine Testdatei geändert. Browser-Tests laufen nur in der CI.
- Nicht gesehen: echte Production-Daten, echtes Handy.
