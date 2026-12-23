# Offene Punkte — eine Seite

**Zuerst [Hier weitermachen](../WEITERMACHEN.md) lesen.** Dort stehen Ziel und Reihenfolge.

**Stand:** 23.12.2026. **Zweck:** einziger Einstieg in alle offenen Punkte. Ohne Datum 12.12.
oder 23.12. ist eine Zeile alter Stand und nicht neu geprüft.
**Regel:** Dieses Dokument ist ein Wegweiser, keine zweite Wahrheit. Jeder Punkt hat
genau eine kanonische Quelle; hier steht nur eine Statuszeile mit Datum. Ein Eintrag
ist keine Freigabe für Umsetzung, Production, Kosten oder Deployment. Historische
Nachweise bleiben unverändert und werden nur verlinkt.

## 1 · Woran aktuell gearbeitet wird

Quellenprobleme. Reihenfolge und Belege nur in [Hier weitermachen](../WEITERMACHEN.md).

Aus dem Stand 30.11. noch nicht nachgeprüft:

| Thema | Stand 30.11. | Quelle |
|---|---|---|
| Inhaltsqualität | offen: Volltext, Kalender, Gratis-Vorfilter, Feed-Aussortierung, Produktregel | [Inhaltsqualität](../betrieb/inhaltsqualitaet-20261130.md) |
| Berliner LPD-Feed | Leser gemergt, Katalog und Datenbank unverändert, inaktiv | [Vorlage](../betrieb/berlin-lpd-feed-umstellung-20261130.md) |
| Artikeltext / Originalabrufe | Entscheidung 16 → 50 nicht umgesetzt | [Befund](../betrieb/artikeltext-ursache-20261130.md) |

Grenzen laut Stand 30.11., kein offener Punkt: Gelddeckel 2,00 USD je UTC-Tag, 60 USD gesamt,
300 Aufrufe/Tag; Warteschlange hart 1.200, Relevanzfenster 72 h (Medien) / 14 Tage (amtlich).
[Gelddeckel](../betrieb/gelddeckel-20261129.md) · [Warteschutz](../betrieb/warteschlange-schutz-20261129.md)

## 2 · Wartet auf eine Betreiberentscheidung

| Entscheidung | Warum sie blockiert | Quelle |
|---|---|---|
| Produktregel „Heute relevant“ (auch ohne Frist) | Bestimmt, ob Karten ohne formalen Termin sichtbar werden | [§5](../betrieb/inhaltsqualitaet-20261130.md) |
| Berlin/Brandenburg: drei Quellenwechsel | Drei Wege liefern heute 0 bzw. nur Suchtreffer; Vorlage liegt unterschriftsreif | [Vorlage](../betrieb/berlin-quellen-freigabevorlage-20261130.md) |
| PARDOK-API-Schlüssel | Testschlüssel läuft Ende Dezember 2026 aus; Antrag ist nur Entwurf | [Entwurf](../betrieb/berlin-pardok-apikey-anfrage-20261130.md) |
| Wiederherstellungsziel und PITR (OP-01) | Pro aktiv, PITR aus (12.12.); Betreiber entscheidet Zeitpunkt, Dauer und Ablagen | [Restliste OP-01](../datenmotor-restliste.md) |
| Rechtliche Festlegungen (OP-02) | Pilotvereinbarung, AVV, DSFA, Fristen fehlen; blockiert Löschbetrieb | [Restliste OP-02](../datenmotor-restliste.md) |
| Demo-Mandate (OP-04) | Behalten/Löschen der drei deaktivierten Demo-Profile offen; Klarname einer realen Abgeordneten bleibt gespeichert | [Restliste OP-04](../datenmotor-restliste.md) |

## 3 · Technisch offen (verbindliche OP-Nummern)

Kanonisch ist die [Datenmotor-Restliste](../datenmotor-restliste.md). Deren Kopf nennt
das Prüfdatum 29.07.2026; einzelne Punkte tragen spätere Nachträge bis September 2026.
Wo unten ein Datum steht, stammt der Status aus diesem Nachtrag. Alle übrigen Status
vor Bearbeitung rein lesend nachprüfen.

| OP | Thema | Belegter Stand |
|---|---|---|
| OP-01 | Sicherung und Wiederherstellung | teilweise: Pro-Tarif lesend bestätigt (23.12.), PITR aus (12.12.); Entwurf [#1774](https://github.com/ernisch/helmut-pilot/pull/1774) offen |
| OP-02 | Rechtliche Festlegungen | offen (23.12.); Entwürfe unter `docs/recht/`, Prüfung/Unterschrift fehlt; Entwurf [#1678](https://github.com/ernisch/helmut-pilot/pull/1678) offen |
| OP-03 | Zweitmandanten-Paket | offen (12.12.); Migration `20260721` ist angewendet (23.12. lesend bestätigt); Kostendeckel je Mandat noch zu prüfen |
| OP-04 | Demo-Mandate | teilweise (04.08.): drei Demo-Profile deaktiviert, Behalten/Löschen je Profil offen |
| OP-05 | Recovery der Alt-Fälle | 4 Restfälle offen; muss vor OP-12 erfolgen |
| OP-06 | Aussortieren der Rückstands-Reste | Werkzeug fertig, Lauf nicht ausgeführt |
| OP-07 | Monitoring-Zweitkanal | nicht aktiviert (23.12.); Entwurf [#1805](https://github.com/ernisch/helmut-pilot/pull/1805) offen |
| OP-09 | Lock-Deny-Pfad live | offen, nur beobachtbar (kein Doppelstart erlaubt) |
| OP-10 | Fehlerpfad → `systemErrors` + Alarm | offen, nur beobachtbar |
| OP-11 | Branch Protection `main` | aktiv (23.12. gelesen): PR und beide Pflichtchecks nötig, kein Force-Push, kein Löschen |
| OP-12 | Retention/Löschung scharf | vorbereitet, AUS; abhängig von OP-02, OP-05/06 |
| OP-13 | `failed`-KO-Recovery | Code live, Flag AUS; nach OP-06 |
| OP-14 | Understanding-Priorisierung | Code live, Flag AUS |
| OP-15 | Google-News-Klumpenrisiko | Härtung ohne Production-Beweis; Direkt-RSS-Umstellung nicht begonnen |
| OP-16 | Cron-Reihenfolge Morgenablauf | offen; Push läuft vor dem Understanding |
| OP-17 | Crawl-Läufe relational | vorbereitet; Migration `20260720` nicht im Datenbankprotokoll (23.12.) |
| OP-18 | Understanding-Gate + Cheap-Triage | Shadow-Modus, Aktivierung offen |
| OP-19 | Quellen-Dubletten-Freiheit | Umsetzung erfolgt, Live-Nachweis fehlt |
| OP-20 | Git-Historie bereinigen | optional; zwingend vor Weitergabe an Dritte |
| OP-21 | Landtag Berlin/Brandenburg | offen; Berlin 26.07. aktiviert und zurückgerollt, Brandenburg ohne Live-Ingest |
| OP-22 | Scoring scharfschalten | aus; Kalibrierung offen |
| OP-23 | Hygiene-Paket | Sammelposten, je Einzelpunkt ein PR |
| OP-25 | Crawl-Zeitdeckelung | Nachweis 08.08. bestanden (5-Mandate-Architektur); Wiederholung nach OP-30 |
| OP-26 | Matching je Mandant nicht auslösbar | offen; nur als Teil eines Vollcrawls möglich |
| OP-27 | Relevanzriegel im Matching | Code fertig hinter Flag, Aktivierung offen |
| OP-29 | Profilprüfung/Testmandate | (a)–(c) erledigt 04.08.; Testmandate und Nachweis (d)/(e) offen |
| OP-30 | Mandatseigene Abrufwege | offen; Aktivierung für fünf Mandate steht aus |
| OP-32 | Tagesinput | zurückgestellt auf Betreiberwunsch (06.11.) |
| OP-33 | Admin-Funktionen in Verwaltung | offen; Übergangsweg seit 06.11. live |

## 4 · Produkt-Roadmap (nicht begonnen)

| Initiative | Stand | Quelle |
|---|---|---|
| KALENDER | Machbarkeit 1 abgeschlossen; Rechtsfrage und Freigabe offen | [Produktroadmap](produkt-roadmap.md) |
| LINIE | angenommen, Umsetzung nicht begonnen | [Produktroadmap](produkt-roadmap.md) |

## 5 · Offene Abnahmen

| Abnahme | Stand | Quelle |
|---|---|---|
| Android-/Brave-Start | Geräteursache offen, Neuinstallation offen (11.11.) | [Befund](../betrieb/mobiler-start-20261111.md) |
| Sol-Briefing live | Vorschau bereit, Liveabnahme offen (21.11.) | [Beleg](../betrieb/briefing-sol-20261121.md) |

## 6 · Abgeschlossen — nicht erneut bearbeiten

OP-08 (18.07.), OP-24 (28.07.), OP-31 (11.08.), OP-28 (15.09.), Mock100.
Kein Mock500 und kein Production100-/Production500-Lasttest.

## 7 · Nicht als aktuellen Stand verwenden

- [`ROADMAP_BIS_500.md`](../ROADMAP_BIS_500.md) — archiviert am 10.10.2026.
- [`phase_1_checkliste.md`](phase_1_checkliste.md) — Abnahmequelle Datenmotor, Stand
  08.08.2026; die dortigen Nachweise gelten für die 5-Mandate-Architektur.
- Die Restliste bleibt Detailquelle, aber ihr Kopf-Prüfdatum ist der 29.07.2026.
- Angaben zu Vercel in älteren Belegen: Vercel ist seit 14.12.2026 außer Betrieb.

## 8 · Pflege dieser Seite

Nur geänderte Statuszeilen mit Datum anpassen, abgeschlossene Punkte nach §6
verschieben. Keine Statuskopie aus anderen Dokumenten, keine neuen Punkte ohne
belegte Quelle. Detaillierte Begründung, Risiko und Freigabe bleiben ausschließlich
in der kanonischen Quelle.
