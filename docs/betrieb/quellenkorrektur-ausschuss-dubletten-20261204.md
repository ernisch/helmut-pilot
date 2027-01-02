# Quellenkorrektur Ausschuss-Dubletten 04.12.2026

## Ergebnis

Der Codefix für die 21 offenen Pflichtquellen ist umgesetzt und getestet.
Er löst eine Ausschuss-RSS-Dublette ausschließlich dann auf, wenn dieselbe
Meldung bereits als kanonische Bundestagszeile vorliegt **und** ein belegter,
erledigter kanonischer Analysejob existiert. Der Feedstand wird nie
Modelltext und nie neu eingereiht. Bereits analysierte identische Inhalte
verursachen dadurch keine neuen Kosten.

**Keine Vollversorgungsbehauptung:** Am 04.12. bleibt die Versorgung
`offen`. Der Fix wirkt erst nach regulärem Rollout im nächsten Quellenlauf
(05.12., 01:00 Berlin). Ein manueller Zusatzlauf wurde nicht gestartet.

## Produktionsbeleg 04.12. (rein lesend)

- Regulärer Lauf 01:00–01:03 Berlin (00:01–00:03Z). Genau 24
  `bt-fach-*-rss`-Ausschussfeeds: 21 `teilweise`, 3 `rohfassungen`
  (Forschung/Technologie, Petitionen, Wahlprüfung).
- Pflichtquellen: 41 geplant, 41 geliefert, 20 vollständig, 21 mit Lücken;
  Zustand `offen`. Die 21 Lücken sind genau die 21 `teilweise`-Feeds.
- 17 frische Eingangsfehler (`quellenstand-nicht-bestaetigt`) betreffen
  16 eindeutige Artikel. 15 davon sind inhaltsgleich mit der kanonischen
  Zeile: 13 mit erledigtem kanonischem Analysejob, einer wartend
  (`rd-a116e61c…`), einer fehlgeschlagen (`rd-fc39aef1…`). Ein DIP-Fall
  (`rd-2bc51a21…`, Summary 18 Zeichen, abweichender Titel) ist eine echte
  Inhaltslücke.
- Neun der 16 Artikel berichten über AfD-Anfragen. Das ist zulässig:
  Nachrichten über die AfD bleiben erlaubt; es werden keine AfD-Profile
  angelegt oder versorgt.

### Vollständige Klassifikation der Fehlerstände

Alle Fehlerstände unter den heutigen Feed-Artikeln, distinct
`(Artikel, Stand)`, rein lesend ermittelt: **335 Stände von 171 Artikeln**.

| Klasse | Stände | Artikel | Bedeutung |
| --- | ---: | ---: | --- |
| Auflösbar | 18 | 17 | Signatur erfüllt, kanonischer Job erledigt |
| Dublette ohne erledigten Job | 160 | 77 | 158 ohne Job, 1 wartend, 1 fehlgeschlagen |
| Kanonisch unvollständig | 141 | 74 | u. a. DIP, HIB-Zeilen ohne identischen Inhalt, fehlende/abweichende Zeile |
| Kein Feedstand | 16 | 14 | Archivstand eines anderen Abrufpfads (HIB/Bundestag) |

Die Artikelzahlen überlappen, weil ein Artikel mehrere Stände haben kann.
Die 18 auflösbaren Stände sind der sofortige, kostenfreie Effekt des Fixes.
Die übrigen 317 Stände bleiben sichtbar; darunter sind sowohl wartende Jobs,
die sich später kostenfrei auflösen können, als auch echte Inhaltslücken.

### Hash-Nachweis

Der kanonische Job `rd-ce70ed85…` trägt den Stand `53040cf8…` (erledigt
01:45Z). Der Stand wurde aus den echten Zeilenfeldern ohne `raw` exakt
nachgebaut; die SQL-Probe ergibt denselben Hash. Damit ist belegt, dass
`leseErledigtenArtikelauftrag({ id, stand: kanonischerStand })` den
richtigen, bereits bezahlten Job findet.

## Ursache

`amtlicherHibFeedstand` akzeptiert nur die HIB-Suchwege `general-hib` und
`process-hib-arbeit-soziales`. Eine Ausschuss-RSS-Fundstelle trägt dagegen
`source_type:"committee"`, einen Namen mit dem Suffix `" — amtlicher RSS"`
und `published_at:null`. Deshalb wurde die inhaltsgleiche Dublette als
`inhaltlichAbweichend` behandelt und terminal abgewiesen.

## Änderung

- `lib/helmut/quellenstand-bindung.js`: `amtlicherAusschussFeedstand`
  prüft beide Seiten streng: kanonisch `bundestag`/`rp-bundestag`/`direct`,
  gültige ID und HTTPS-Adressen, nicht-leerer Titel und Auszug, gültiges
  Publikationsdatum; Fundstelle `bt-fach-*-rss`, `committee`, Pfad
  `rp-<source_id>`, Name exakt mit `" — amtlicher RSS"`, `published_at:null`,
  und `id`, `url`, `canonical_url`, `title`, `summary` exakt gleich. Kein
  Fuzzy-Matching.
- `lib/helmut/storage.js`: native Pfadprojektion `ausschussMetadaten`;
  `aussDublette` und `kanonischerStand` (Hash der kanonischen Zeile) im
  privaten Konfliktbeleg. `inhaltlichAbweichend` bleibt `true`; der
  öffentliche Fehler bleibt `quellenstand-metadatenabweichung`.
- `lib/helmut/scalable-pipeline.js`: Bei belegter Ausschuss-Dublette wird
  nur ein erledigter kanonischer Job gelesen. Existiert er, wird der
  vorhandene Stand als Analysebeleg übernommen und der Feedstand nicht
  eingereiht. Fehlt er, bleibt der bisherige Fehlerpfad sichtbar.
- `scripts/artikel-versionskonflikt-test.js`: Positivfall, Negativfall ohne
  erledigten Job, 15 Metadatenabweichungen und ein Sicherheitsfall für den
  Feedstand. Zähler 16 → 17.

## Sicherheit, Kosten, Restgrenzen

- Keine neuen Modellaufrufe, keine neuen Kosten, keine Reservierung. Das
  Budget bleibt bei 101 Aufrufen, 0,857195 USD und 0 offenen Reservierungen;
  Deckel unverändert 2 USD/UTC-Tag, 300 Aufrufe/Tag, 60 USD gesamt.
- Keine Produktionszeilen, Quittungen, Jobs oder Budgets umgeschrieben.
  Keine Migration, kein Cron, keine Secrets, keine Infrastrukturänderung.
- **Restgrenze `raw`:** `kanonischerStand` wird aus der
  `raw_documents`-Projektion ohne `raw` berechnet. Kanonische Jobs mit
  inhaltsrelevanten `raw`-Feldern (`helmutDipQuellfelder`,
  `helmutPardokBeleg`, `parlamentsdatenHerkunft`, `sachsenMedienservice`)
  würden nicht matchen; die Lücke bliebe sichtbar (fail closed, kein
  falscher Text). Unter den 335 Ständen tragen nur 2 DIP-Artikel ein
  solches Feld; beide sind bereits als echte Lücke klassifiziert. Die 18
  auflösbaren Stände sind nicht betroffen.
- 81 Stände der Klasse „kanonisch unvollständig“ stammen aus
  `general-hib`/`process-hib`; ihre Zeilen sind **nicht** inhaltsgleich mit
  der Feed-Zeile (0 Treffer bei ID, URL, Titel und Auszug). Sie bleiben
  bewusst sichtbar.
- **Nachtrag 04.12.:** Die Altform vor F9 bindet das volle `raw` der
  kanonischen Zeile. Betroffen sind 112 Stände/52 Artikel; der gezielte
  Leseabruf im Ausschuss-Zweig löst sie, wenn ein erledigter Altform-Job
  vorliegt. Die 3 DIP-Stände bleiben Grenze.
  [Klassifikation](quellenklassifikation-20261204.md)

## Tests

Über `scripts/lokal.js`, ohne Production-Zugriff:

- `scripts/artikel-versionskonflikt-test.js`: **17/17 PASS**
- `scripts/quellen-versorgungsstand-test.js`: **16/16 PASS**
- `scripts/roh-quellenstaende-altform-test.js`: **5/5 PASS**
- `node --check` auf allen vier geänderten Dateien: OK
- `scripts/ci-pruefplan.js`: `mode:"full"`, `database:true`,
  `area:true` (`warteschlange-pipeline`), `browser:false`; die Pflicht-CI
  bleibt die externe Abnahme.

## Wirkung und offene Punkte

- Der Fix löst im nächsten Lauf höchstens die 18 belegten Stände auf. Die
  21 Feeds können danach überwiegend weiter `teilweise` bleiben, weil 317
  Stände sichtbar bleiben. Das ist kein neuer Fehler, sondern die ehrliche
  Restlücke.
- **Vollständige Pflichtquellenversorgung für `pilotmandat` ist mit den
  Quittungen vom 04.12. nicht belegbar.** Neue Belege frühestens nach dem
  regulären Lauf am 05.12. um 01:00 Berlin.
- Nächster Prüfschritt (rein lesend, kein manueller Lauf): Quittungen des
  05.12.-Laufs und `quellen-versorgungsstand` für `pilotmandat` vergleichen.

## Rückweg

Der Fix ist auf den eigenen Branch und PR begrenzt und kann durch Revert
des Commits zurückgenommen werden. Es wurden keine Produktionsdaten
gelöscht oder überschrieben; der gespeicherte Kundenstand und die
bisherigen Quittungen bleiben unverändert.
