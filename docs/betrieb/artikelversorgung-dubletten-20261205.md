# Artikelversorgung: drei Dublettenklassen behoben (05.12.2026)

Belegter Arbeitsstand des Fertigstellungssprints. Ziel: die 11 am 05.12.
eingefrorenen Eingangsfehler adressieren, ohne kuenstliche Vollstaendigkeit und
ohne neue Kosten.

## Belegte Ursachen und Fix

- **Klasse C — Timing-Race.** Der Quellenabruf belegte denselben Artikel, bevor
  die kanonische Analyse fertig war. Der fehlende Abschluss galt dann als
  endgueltiger Eingangsfehler. Neu: existiert fuer den kanonischen Stand ein
  **wartender oder laufender** Analysejob, wird die Quellenquittung non-terminal
  vertagt (`artikelabschluss-noch-offen`), nicht versiegelt. Danach bindet der
  naechste Versuch den erledigten Job. `lib/helmut/scalable-pipeline.js`.
- **Klasse E — textloser HIB-Index.** Ein textloser HIB-Index (`general-hib`,
  `process-hib-*`) und die amtliche `bundestag`-Beobachtung teilen den Artikel
  (gleiche URL, Titel, Standhash => gleiche `rd-`-Kennung), nur die interne
  `source_id` differiert. Der Textnachfuellblock verlangte Identitaet und verwarf
  den amtlichen Text. Neu: `source_id` ist fuer genau diesen belegten Fall aus
  der strikten Gleichheitsliste entfernt; die Herkunft bleibt unveraendert, nur
  der fehlende Inhalt wird nachgetragen. `lib/helmut/storage.js`.
  - **Nachtrag (Wurzelbefund aus unabhaengiger Pruefung):** Produktiv traegt
    die amtliche Beobachtung einen anderen **offiziellen** Anzeigenamen als der
    HIB-Index (`bundestag`=\*Bundestag\* vs. `general-hib`=\*Deutscher
    Bundestag\*/\*bundestag.de\*, belegt an 255/578/40 Zeilen der HIB-URLs). Die
    anfaengliche Gleichheit auf `source_name` haette Klasse E damit real **immer**
    gesperrt (still unwirksam). Korrigiert: nur die belegten amtlichen
    Namensvarianten sind zulaessig; ein fremder Anzeigename sperrt die Fuellung
    weiterhin, eine gleiche Quelle verlangt unveraendert denselben Namen.
    Zwei realistische Testfaelle belegen das jetzt.
- **DIP-Dublette.** Eine textlose Ausschuss-RSS-Fundstelle belegt erneut eine
  bereits analysierte DIP-Drucksache (identisch ueber die unveraenderliche
  PDF-Adresse). Der bisherige Ausschuss-Pfad verlangte kanonisch
  `source_id=bundestag` und erkannte die DIP-Zeile nicht. Neu:
  `amtlicherDipAusschussFeedstand` erkennt dieselbe Drucksache und bindet die
  Fundstelle ausschliesslich an einen **erledigten** kanonischen Analysejob;
  der Feedstand wird nie Modelltext. `lib/helmut/quellenstand-bindung.js`,
  `lib/helmut/storage.js` (Beleg), `lib/helmut/scalable-pipeline.js` (Bindung).

## Produktionsbeleg (nur lesend)

- DIP-Zeile `rd-4ff078c7…`: `source_id=dip`, `source_name=DIP Bundestag`,
  `source_type=bundestag`, `rp-dip`, DIP-PDF beidseitig, `published_at`
  vorhanden, `link_type` null. Ausschuss-Fundstelle
  `bt-fach-inneres-heimat-rss`: textlos, ohne Datum, `source_name` endet auf
  `— amtlicher RSS`.
- Erledigte Analysejobs existieren fuer den **aktuellen** Stand `f7047e14…`
  (Job `68608ec8…`, 03.12.) und die Altform `e1577e47…` (Job `590ddb0a…`).
  Die Job-Keys wurden lokal gegen die Datenbank geprueft: die Bindung greift.
  Der zusaetzlich vorhandene reichere Job `772171da…` (05.12., Stand
  `46cb5b6a…`, Volltext) bleibt unveraendert und muss nicht gebunden werden.

## Pruefungen

- `scripts/artikel-versionskonflikt-test.js`: 19/19 (neu: DIP-Dublette inkl.
  Negativfaelle und Nie-als-Modelltext).
- `scripts/verarbeitungskern-rohbestand-test.js`: 11/11 (Klasse E, inkl.
  produktiv-reale Namensdifferenz "Bundestag" vs. "Deutscher Bundestag" und
  "bundestag.de", sowie fremder Name sperrt weiterhin).
- `scripts/quellen-bundestag-termine-test.js`: 28/28 (Fassungsnummern-Konflikt,
  kein Teil dieses Auftrags, mitgeprueft).
- `node --check` auf allen geaenderten Quellen: OK.

## Offen / Grenzen

- **`8ce6362b…` (extern):** Beide Beobachtungen sind textlos (zwei
  Ausschuss-Feeds, dieselbe DIP-PDF, ohne Datum). Es existiert keine
  kanonische Textzeile zum Binden. Ehrlich unversorgt; kein Erfinden eines
  kanonischen Standes.
- Die 05.12.-Quittungen sind versiegelt. Der Code-Fix heilt **künftige** Laeufe;
  die Abnahme erfolgt am 06.12.-Lauf **rein lesend** (`pflichtAbrufabdeckung`
  `bestaetigt == geplant`, `kein-bekannter-rueckstand`).
- Kein Re-Run, keine neuen Kosten, keine neue Infrastruktur, kein Pauschal-
  Suppress. Job-Bindung bleibt an exakten Stand plus `status=erledigt`
  gebunden.
