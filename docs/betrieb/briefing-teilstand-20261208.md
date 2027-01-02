# Morgenbriefing 08.12.2026: Teilstand und fehlende Pflichtquellen

Stand: 08.12.2026. Rein lesende Production-Belege und ein eng begrenzter
Wartezeit-Fix. Betroffen: Pilotmandat `pilotmandat`.

## Belegter Ablauf (Europe/Berlin, Quelle UTC)

| Berlin | UTC | Prozess | Status | Grund |
|---|---|---|---|---|
| 06:10 | 05:10 | briefing-morning | blocked | `kein-berliner-ausgabefenster` |
| 06:20 | 05:20 | briefing-morning | blocked | `kein-berliner-ausgabefenster` |
| 07:10 | 06:10 | briefing-morning | partial | `morgenversorgung-unvollstaendig`, deferred 1 |
| 07:20 | 06:20 | briefing-morning | partial | `morgenversorgung-unvollstaendig`, deferred 1 |
| 07:10 | 06:10 | quellen-abdeckung | blocked | `unbekannt` (Telemetrie `pruefung_zeitbudget`) |

Paket `bf-pilotmandat-mandatsbriefing-2026-12-08` wurde gespeichert, blieb aber
`versorgung.zustand = "offen"`; Pflichtabrufabdeckung `{geplant:41, geliefert:36,
bestaetigt:35}`. Es fehlten also 6 der 41 Pflichtquellen.

## Fehlende Pflichtquellen (41 − 35)

| Quelle | Zustand | Beleg | Ursache |
|---|---|---|---|
| `bt-fach-finanzen-rss` | wartend, attempts 0, due 12:00 UTC | keiner | `zurueckgestellt: artikelabschluss-noch-offen` |
| `bt-fach-gesundheit-rss` | dito | keiner | dito |
| `bt-fach-tourismus-rss` | dito | keiner | dito |
| `bt-fach-wirtschaft-energie-rss` | dito | keiner | dito |
| `bundestag` | erledigt erst 08:45 UTC | vorhanden, nach Redaktionsschluss | Job hing ~8 h 44 (Quote/Lease, nicht abschliessend belegt) |
| `bt-fach-inneres-heimat-rss` | erledigt 00:03 UTC | `art: teilweise` | Artikel-Teilfehler, geliefert aber nicht bestaetigt |

## Ursachenkette der vier wartenden Feeds

1. Ein Ausschuss-RSS-Artikel ist Dublette eines kanonischen
   Bundestags-Dokuments. Beim Aufloesen prueft die Pipeline
   `leseOffenenArtikelauftrag`; ein offener kanonischer Auftrag fuehrt zu
   `zurueckgestellt:true, langeWarten:true, grund:"artikelabschluss-noch-offen"`.
   Es wird kein Beleg geschrieben; der ganze Feed wird vertagt.
2. Production bestaetigt 54 `document_understanding`-Jobs `wartend`, `attempts:0`,
   `last_error = 'zurueckgestellt: verstehen-uebersprungen:
   artikelkontext-offen: originalinhalt-fehlt'`, aeltester 02.12. 15:45 UTC.
   Diese Jobs loesen sich nicht selbst auf, weil der Artikelinhalt dauerhaft
   nicht extrahiert wird (`summary` 105–158 Zeichen, `published_at: null`).
   Beispiel: `https://www.bundestag.de/presse/hib/kurzmeldungen-1239028` ist
   oeffentlich erreichbar (per Abruf geprueft); die Extraktion scheitert technisch,
   nicht an einer Paywall.
3. Wegen `langeWarten: true` galt die volle Budgetwartezeit (Default 1 h). Jeder
   Lauf schob den Feed eine weitere Stunde weiter, bis er hinter dem
   Redaktionsschluss (~05:45 UTC) lag. Im Morgenfenster entstand kein
   Quittungsbeleg mehr.

## Umgesetzter Fix

`lib/helmut/scalable-pipeline.js`: neue Funktion `quellenAbschlussWarteMs`. Bei
`source_fetch` + `artikelabschluss-noch-offen` und noch offener Quellenfrist
(`payload.faelligkeit.frist`) wird die Wartezeit auf die halbe Restzeit begrenzt
(nie unter `VORBEDINGUNG_WARTE_MS`, nie ueber `BUDGET_WARTE_MS`). Nach der Frist
bleibt das bisherige Verhalten. Damit finden vor dem Redaktionsschluss mehrere
echte Versuche statt, statt einmal stuendlich hinter die Frist zu rutschen.

Geprueft: `scripts/artikel-versionskonflikt-test.js` (23/23),
`scripts/quellen-versorgungsstand-test.js` (16/16),
`scripts/quellen-inhaltsversorgung-queue-test.js` (39/39).

## Offene Luecken

- Die 54 Artikeljobs mit `originalinhalt-fehlt` bleiben dauerhaft offen. Der Fix
  verbessert nur das Wiederholen; die Wurzel (Extraktionsfehler bei erreichbarem
  Bundestags-HIB-Artikel oder ehrliche `teilweise`-Quittung) ist nicht behoben.
  Der Versorgungsstand bleibt daher bei 35/41, bis die Artikelauftraege aufgeloest
  oder ehrlich quittiert sind.
- `bundestag`-Verzoegerung (first_claimed 00:01 UTC, finished 08:45 UTC) ist nicht
  abschliessend belegt; Verdacht Quote/Lease, separat rein lesend pruefen.
- `bt-fach-inneres-heimat-rss` bleibt `teilweise`.
- `quellen-abdeckung` brach mit `pruefung_zeitbudget` ab.
