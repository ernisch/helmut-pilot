# HIB-Kurzmeldung: Dokumentart im Ausschuss-RSS (29./30.12.2026)

Stand: 30.12.2026. Rein lesende Production-Belege und lokale Nachstellung mit
synthetischen Daten. Keine Production-Schreibzugriffe, keine bezahlten Modellaufrufe,
keine Schemaänderung.

## Primärbeleg (Production, rein lesend)

Zwei wiederkehrende terminale `document_understanding`-Fehlschlaege mit
`artikel-eingangsfehler: quellenstand-nicht-bestaetigt`:

| Fall | Artikel (URL-Kennung) | Kanonische Zeile (`raw_documents`) | Erledigter Kanon-Job | Ausschuss-RSS (`bt-fach-*-rss`) | Fehlerauftrag |
| --- | --- | --- | --- | --- | --- |
| 30.12. | `kurzmeldungen-1247388`, `rd-74e37b7d…` | `bundestag`, `rp-bundestag`, `retrieved_at` 29.12. 00:00:35 UTC, `published_at` 28.12. 17:04 UTC, Auszug 169 Zeichen (`Auswärtiges/AntwortAufGroßeAnfrage …`) | `0829f3a2-4103-4460-b41d-5fef51f3557f`, `erledigt` 29.12. 00:17:17 UTC | `bt-fach-auswaertiges-rss`, Archivstand 30.12. 00:15:10 UTC, Auszug 154 Zeichen (`Auswärtiges/Antwort …`) | `3a1b9ffa-d9ef-457e-abe5-ff6e21c38d3e`; angelegt 30.12. 00:15:15 UTC, `freshness_window 2026-12-29T16Z`, `max_attempts 1`, `attempts 1`, `wiedervorlagen 2`, terminal 30.12. 09:00:13 UTC (10:00 Uhr Berlin) |
| 29.12. | `kurzmeldungen-1246746`, `rd-683ff4f9…` | `bundestag`, `rp-bundestag`, `retrieved_at` 22.12. 00:01:34 UTC, `published_at` 21.12. 15:02 UTC, Auszug 201 Zeichen (`Verteidigung/Antrag …`) | `01c96318-be66-4428-8f2a-f8fb4516fb65`, `erledigt` 22.12. 00:30:49 UTC | `bt-fach-verteidigung-rss`, Archivstand 29.12. 00:18:33 UTC, Auszug 202 Zeichen (`Verteidigung/Antwort …`) | `d4e6dbf1-0dc8-42b6-8ec9-6dd802bd7e97`; angelegt 29.12. 00:18:38 UTC, terminal 29.12. 09:15:15 UTC (10:15 Uhr Berlin) |

Fuer beide URLs existiert genau eine `raw_documents`-Zeile (der kanonische
Bundestagsstand). Die aelteren, noch textgleichen Ausschuss-RSS-Fassungen
(`6e801464…` am 29.12. 00:03 UTC bzw. `125bb2c2…` am 22.12. 00:15 UTC) liefen
ohne Eingangsfehler. Erst die spaetere Korrektur der vorangestellten
Ressort-/Dokumentart (`AntwortAufGroßeAnfrage` → `Antwort`,
`Antrag` → `Antwort`) erzeugte den Fehler.

## Ursache

`amtlicherHibAusschussFeedstand` akzeptierte als kanonischen Stand nur einen
HIB-Suchindex (`general-hib`/`process-hib-*`, Titel mit ` - Deutscher Bundestag`).
Der hier gespeicherte kanonische Stand kommt aber aus dem amtlichen
HIB-Direktfeed (`bundestag`, `rp-bundestag`, Rumpftitel ohne Suffix).
`amtlicherAusschussFeedstand` und `amtlicheFassungsgleichheit` verlangen
bytegleiche Auszuege. Weil sich nur die Dokumentart im Auszug unterschied, galt
der Ausschuss-RSS faelschlich als `inhaltlichAbweichend` statt als Fundstelle
(`aussDublette=false`). Die Pipeline legte einen Fehlerauftrag mit dem
Feed-Stand an; `loeseEingangsfehlerAuf` scheiterte bei jeder Wiedervorlage an
derselben Pruefung und endete nach zwei Wiedervorlagen terminal, obwohl der
kanonische Analysejob bereits `erledigt` war.

## Lokale Nachstellung (synthetisch)

- `scripts/artikel-versionskonflikt-test.js`: neue Gruppe zu beiden
  Dokumentart-Varianten. Sie prueft Bindung, native Leseprojektion,
  erledigten Kanon-Job ohne Zweit-/Fehlerauftrag, modellfreie Aufloesung eines
  bestehenden Eingangsfehler-Auftrags und die Fail-closed-Gegenprobe bei echter
  Textabweichung.
- `scripts/artikelfehler-dreitage-test.js`: neuer Drei-Tage-Fall mit
  `bundestag` Tag 1 und `bt-fach-auswaertiges-rss` Tag 2 (nur Dokumentart im
  Auszug geaendert).

**Rot vor Fix** (`b5071a2b`, neue Tests gegen alten Laufzeitcode):
- Bindungstest: `AssertionError: Amtlicher Ausschuss-RSS bindet dieselbe HIB-Meldung false !== true`.
- Dreitage-Lauf: `15 von 16 Fällen über drei Tage ohne Artikelfehler`; der neue
  Fall endete `fehlgeschlagen: artikel-eingangsfehler: quellenstand-nicht-bestaetigt`.

**Gruen nach Fix** (Code-Commit `e15cbdf5`):
- `artikel-versionskonflikt-test.js` 40/40,
- `artikelfehler-dreitage-test.js` 16/16,
- `artikel-tagesrelevanz-test.js` 28/28,
- `quellen-bundesregierung-govdata-test.js` gruen,
- `roh-quellenstaende-altform-test.js` 10/10.

**Review-Gegenprobe (30.12.2026):** Die beiden neueren Negativproben
(`21/9082` gegen `21/9083` und Ressortwechsel) setzen nun beide amtlichen
Abrufpfade (`rp-bundestag` / `rp-bt-fach-…-rss`) wie die native Projektion.
Gegen den alten Laufzeitstand `afe7c704` schlagen sie rot fehl (`true !== false`;
der Auszugvergleich wird erreicht), am neuen Kopf bleiben
`artikel-versionskonflikt-test.js` 40/40 und `artikelfehler-dreitage-test.js`
16/16 gruen. Keine Laufzeitaenderung.

Bereich `quellen`: 247/256 Suiten gruen; die 9 Fehlschlaege sind lokale
Umgebungs-/Abhaengigkeitsfehlbefunde (fehlende Pakete `ical.js`, `pdfjs-dist`
bzw. PDF-Parser), nicht durch diese Aenderung verursacht.

## Aenderung und Rueckweg

`lib/helmut/quellenstand-bindung.js`: `amtlicherHibAusschussFeedstand` bindet
zusaetzlich den amtlichen HIB-Direktfeed (`bundestag`) an den amtlichen
Ausschuss-RSS. Zulaessig sind ausschliesslich die belegten
Dokumentart-Wechsel `AntwortAufGroßeAnfrage` -> `Antwort` und
`Antrag` -> `Antwort` innerhalb desselben Ressorts; der uebrige Auszug muss
bytegleich bleiben. Freie Wort-/Zahlenpaare (`21/9082` gegen `21/9083`) und
Ressortwechsel bleiben ein Versionskonflikt. Titel, URL, Kennung, Abrufpfade,
Herausgeber und fehlendes Feed-Datum bleiben strikt gebunden; der Feed bleibt
Fundstelle und wird nie Modelltext. Rueckweg: Revert des Code-Commits bzw.
reguläres Vorher-Release; keine Migration, kein Datenumbau.

## Guardgesicherter Vorschlag fuer die zwei Altfaelle (nicht ausgefuehrt)

Die kanonischen Artikel sind bereits erledigt; offen ist nur die falsche
Fehlerzeile in `helmut_jobs`. Nach Merge/Deploy und gruener CI kann der
Betreiber eine einzelne, guardgesicherte Wiederaufnahme freigeben:

1. Lesend belegen: exakte Fehlerzeile (`id`, `idempotency_key`,
   `status=fehlgeschlagen`, `last_error=artikel-eingangsfehler: quellenstand-nicht-bestaetigt`,
   `attempts=1`, `max_attempts=1`, `wiedervorlagen=2`,
   `payload.artikelFehler=quellenstand-nicht-bestaetigt`, Feed-Stand), vorhandene
   kanonische `raw_documents`-Zeile (`bundestag`, `rp-bundestag`), kanonischer
   Archivstand in `helmut_store` und dazugehoeriger Kanon-Job `erledigt` mit
   exakt gleichem Payload-Binding; aktive Worker-Version enthaelt den Fix.
2. In einer expliziten Transaktion genau eine Zeile per `UPDATE ... WHERE`
   auf alle gelesenen Felder (inklusive `updated_at`/`finished_at`) auf
   `status=wartend`, `attempts=0`, `due_at=now()`, `finished_at=null`,
   `lease_owner=null`, `lease_expires_at=null`, `last_error`-Vorgeschichte
   setzen; keine Payload- oder Standaenderung.
3. Exakt eine Zeile mit den erwarteten Werten ruecklesen. Der naechste
   regulaere Lauf muss den Auftrag modellfrei mit
   `kanonischer-stand-bestaetigt` abschliessen. Rueckweg: gespeichertes
   Vorabbild nur per bedingtem `UPDATE` auf den nachgelesenen Stand
   zuruecksetzen; bei bereits vom Worker veraenderter Zeile nicht ueberschreiben.

Alternativ koennen die Zeilen als historischer Fehler stehen bleiben; die
Kundenausgabe ist davon nicht betroffen.
