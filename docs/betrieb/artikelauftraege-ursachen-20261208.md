# Ursachen der 19 blockierenden Artikelauftraege (08.12.2026)

Stand 08.12.2026, 18:00 UTC. Quelle: rein lesende Production-Abfragen, Offline-Reproduktion mit den echten Bundestags-PDFs, Tests. Keine Production-Aenderung, keine Modellaufrufe.

## Befund

Die 19 wartenden Pflichtauftraege waren keine Inhaltsprobleme, sondern Softwarefehler (PR #1581):

| Ursache | Auftraege | Fehler | Korrektur |
|---|---|---|---|
| Sitzungs-PDFs unter `www.bundestag.de/resource/blob/` | 6 | `gewinnung-ungueltig`: Belegpruefung kannte nur `dserver.bundestag.de` | `artikelkontext.js` nutzt `dip-volltext.istErlaubt` |
| Listen-PDFs ohne ganze Saetze | 4 | `dip-volltext-auszug-zu-kurz` | `dip-volltext.js`: woertlicher Anfang an der Wortgrenze |
| Konfliktsperre „Artikel schon an Vorgang gebunden“ | 13 (davon 9 an Pflichtquittungen) | als `bestandslesefehler` gemeldet; 13 von 13 mit Link, 0 von 20 bei den uebrigen | Schliessen nur, wenn der Vorgang belegt `complete` ist |

Nachweis: 12 von 12 betroffenen PDFs lesen und validieren nach der Korrektur (lokaler Probelauf). Offen: 1 Pressemitteilung mit `zwischenkontext-ungueltig` (verstecktes Element, bewusst abgelehnt); Selbstheilung nach 14 Tagen.

## KI-Fehler (zweite Aenderung)

Am 08.12. scheiterten 10 von etwa 94 KI-pflichtigen Auftraegen an der KI-Stufe (`modellausgang-unbekannt`, `artikel-pruefung-fehlgeschlagen: skipped-failed`). Der Grund des ersten Versuchs wurde durch die Wiederholungen mit der Allgemeinmeldung ueberschrieben. Jetzt bleibt er als `| zuvor: <Grund>` (hoechstens 200 Zeichen, bereinigt, nie doppelt) in `last_error`. Die Ursache selbst ist damit noch nicht behoben, sondern ab dem naechsten Auftrag lesbar.

## Grenzen

Server-Protokoll nicht gelesen (kein Zugriff). Ob der Hetzner-Worker den neuen Stand laeuft, ist nicht belegt. Zaehlregel der Versorgung unveraendert.
