# Aufbewahrung & Löschung — Datenklassen-Matrix & Retention-Konzept

> Für die bezahlte Aufnahme gelten die ergänzenden [Betreiberabläufe zu Betroffenenrechten, Offboarding und Wiederherstellung](../recht/verkaufsabnahme-betrieb-20261212.md).

> **Status: TECHNISCHE EMPFEHLUNG, AUSFÜHRUNG NICHT AKTIV.** Kein automatisches Löschen läuft.
> Die SQL-Stufen OP-03, Retention und KO-Abschluss sind seit 27./28.12.2026 produktiv
> angewendet; die Ausführungs-/Automatikschalter bleiben aus
> ([Produktionsstand](speicher-retention-20261225.md)).
> Die konkreten Fristen bleiben eine **Betreiber-/Rechtsfreigabe** (Frist = juristische
> Entscheidung, hier nur die technische Grundlage). Die Zielwerte des Betreibers vom
> 25.12.2026 und die technische Umsetzung samt lokaler Belege stehen in
> [speicher-retention-20261225.md](speicher-retention-20261225.md). Bezug: Audit R11
> (raw_documents und knowledge_objects wuchsen unbegrenzt).

| | |
|---|---|
| **Bezug** | Audit R11 / P3-1 · DSGVO Art. 5 (1) e (Speicherbegrenzung), Art. 17 (Löschung) |
| **Werkzeug** | `scripts/retention-dryrun.js` (Trockenlauf-Default), `lib/helmut/retention.js` (Planer/Regeln), `lib/helmut/retention-lauf.js` (Batch-Orchestrierung), Migration `20261225120000_speicher_retention.sql` (atomare RPCs) |
| **Tests** | `scripts/retention-test.js`, `scripts/retention-datenbank-test.js`, `scripts/retention-lauf-test.js`, `scripts/retention-metadaten-test.js`, `scripts/quellen-retention-integritaet-test.js` |
| **Freigabe** | Fristen + Ausführung = unabhängige Abnahme + Betreiber + Rechtsfreigabe (Migrationen angewendet; Flags `HELMUT_RETENTION_EXECUTE`, für Automatik zusätzlich `HELMUT_RETENTION_AUTO`; Default AUS) |

## 1. Datenklassen-Matrix (Zielregeln 25.12.2026)

| Datenklasse | Tabelle/Feld | Art. 9 DSGVO? | Ziel-Aufbewahrung | Löschmechanik / Schutz |
|---|---|---|---|---|
| Quellen-Inhalt (minimiert) | `raw_documents` | nein (kann Personen in Schlagzeilen nennen) | **30 Tage** | Purge nur ohne KO-Link, ohne Quellenfassung und ohne Bezug in offenem Auftrag; Cascade auf `document_findings`/Links |
| Politische Analyse | `knowledge_objects` | **JA — besonders schutzbedürftig** | **90 Tage nach belegtem Abschluss**; aktive Vorgänge unbegrenzt | Nur `status='abgeschlossen'` + `understanding_status='complete'` + `abgeschlossen_am` + nichtleerer `abschluss_beleg` (regulärer Abschluss nur aktuelle Zeit; Rückdatierung nur ausdrücklicher Korrektur-RPC mit Begründung); Vorgangsfamilie gemeinsam; geschützte Quellenfassungen, Relationen zu aktiven KOs und Nutzerbindungen (`decisions`, `topic_memory`, `interactions`, `office_outputs`, `matching_results`) sperren |
| Provenienz | `ko_document_links`, `document_findings` | nein (Ableitung) | folgt Parent | Kaskade mit Parent; `helmut_ko_quellenfassungen` sperrt |
| Geschützte Quellenhistorie | `helmut_ko_quellenfassungen` / `helmut_store`-Rohstände | nein | solange KO/Inhalt erhalten | FK- und Archivschutz; Rohstand erst ohne Referenz und ohne Rohdokument |
| Quellen-Telemetrie | `source_crawl_telemetry` | nein (technisch) | **30 Tage** | Batch-Purge nach Alter |
| Gate-Telemetrie | `gate_shadow_events` | nein (technisch) | **30 Tage** | Batch-Purge nach Alter; alte Drain-Bewertung ehrlich unbewertet |
| Crawl-Läufe | `crawl_runs` / Blob `crawlRuns` | nein (technisch) | **30 Tage** (Tabelle); Blobring größenbegrenzt | Purge nach Alter; fehlt `crawl_runs` (Migration 20260720), 0 Kandidaten + Hinweis |
| Abgeschlossene technische Aufträge | `helmut_jobs` (`erledigt`), `helmut_job_outbox` | nein (technisch) | **14 Tage** | `helmut_jobs_bereinigen` mit `FOR UPDATE SKIP LOCKED` und direkter Status-/Fristprüfung im DELETE; offen/laufend/fehlgeschlagen bleiben; Outbox per Cascade |
| Prozess-Laufzeit | `process_runs` / Auth-Blob `processRuns` | nein (technisch) | **30 Tage** | Purge außer `running`; Blob per CAS, laufende Läufe/Zeitstempel erhalten |
| Fehler-Metadaten | Auth-Blob `systemErrors` | nein (personenbezogen möglich: `userId`) | **7 Tage** | CAS-Bereinigung; Einträge ohne Zeitstempel bleiben |
| Kosten/Audit | `llm_usage` / Auth-Blob `llmUsage` | nein | **365 Tage** | Purge nach Alter (`llm_usage`; Auth-`llmUsage` per CAS, Ring max. 5000 bleibt); Rechnungen/Finanzunterlagen außerhalb der DB, gesetzlich aufbewahrt |
| Nutzer-Ausgabe | `briefings` (payload) | **JA (politisches Profil)** | **90 Tage** | Purge nach Alter; Mandantentrennung bleibt erhalten; `deleteProfileDataV3` bleibt |
| Temporäre Plan-/Teilbelege | `helmut_store` Quellenplan (fertig), BT-Originalteile | nein | **7 Tage** | nur fertige Pläne bzw. ohne offenen Auftrag der Quelle |
| Zwischengespeicherte Artikelinhalte | `helmut_verstehen_reservierungen.artikel_inhalt`, `artikel_archiviert_am` | **JA (Artikeltext)** | **30 Tage nach terminalem Abschluss** | Kandidatenzeile `FOR UPDATE SKIP LOCKED`; nur Text/Archivzeitpunkt leeren (Zustand/Alter im UPDATE erneut geprüft); `verworfene_artikelinhalte`-Fingerabdrücke bleiben dauerhaft; Zeile/CAS-Zustand bleibt; offen/reserviert/unbekannt unangetastet |
| Weitere Quellenbelege | `helmut_store` DIP/BT-Stände, Quellenquittungen, Artikelkontext, `quellenplan` | nein | solange erforderlich | nur überholte/verwaiste Stände; BT-Stände mit gleichem jüngstem `retrievedAt` bleiben gemeinsam; vorhandene Rohdokumente/Aufträge/negative Belege schützen |
| Alt-Testsicherungen | z. B. `backup_*` (nicht im Repo-Schema) | unbekannt | nach bestätigter Entbehrlichkeit | **keine Automatik**; lesende Inventur, Sicherung, gesonderte Betreiberfreigabe |

Die Matrix ist maschinenlesbar in `lib/helmut/retention.js` (`DATA_CLASSES`,
`RETENTION_FRISTEN`) und wird vom Planer, Trockenlauf und den Tests benutzt.

## 2 · Begründete technische Empfehlung

- **raw_documents 30 Tage:** kürzere Aufbewahrung als die frühere Empfehlung, weil
  Aktualität und Dedup-Fenster (14 Tage) deutlich darunter liegen; die Analyse bleibt
  separat erhalten, solange sie fachlich aktiv ist. Gebundene Originale bleiben als
  Quellenbeleg erhalten.
- **knowledge_objects nur abgeschlossen + 90 Tage:** aktive Vorgänge sind fachlich
  relevant und bleiben unbegrenzt. Ein Vorgang wird erst nach ausdrücklichem Abschluss
  und vollständig verstanden bereinigt; Schutzbelege und Nutzerbindungen gehen vor.
- **Technische Telemetrie 30 Tage / Fehler 7 / temporäre Zwischenspeicher 7:** deckt
  Betriebsdiagnose, aktuelle Läufe und Wiederaufnahme; ältere Werte werden nicht
  benötigt und sind datensparsam (personenbezogene Anteile möglich).
- **Kosten 365 Tage:** Betriebs-/Kostenkontrolle. Tatsächliche Rechnungen und
  Buchhaltungsbelege liegen nicht in der Datenbank und werden dort nach gesetzlicher
  Frist aufbewahrt; die rechtliche Einordnung ist vor Aktivierung zu bestätigen.
- **Provenienz folgt Parent:** niemals eigenständig löschen — sonst verwaist die
  Nachvollziehbarkeit „warum stand das im Briefing“. Geschützte Quellenfassungen
  und erhaltene Rohdokumente sperren die Löschung.

## 3 · Sicherer Trockenlauf (Archivierung & Löschung)

`node scripts/retention-dryrun.js` plant bzw. zeigt die Kandidaten und meldet die
betroffenen Datensätze, **schreibt nichts**. Die Abfrage bricht bei fehlender
Verbindung/Migration oder unerwarteter Antwort fail closed ab (kein stilles Grün).
Der echte Lauf (`--execute`) verlangt zusätzlich `HELMUT_RETENTION_EXECUTE=on`
und den V3-Store; die automatische tägliche Bereinigung braucht zusätzlich
`HELMUT_RETENTION_AUTO=on` und läuft nur im Nachtfenster 01:30–04:00 Berlin über
den Worker in kleinen, fortsetzbaren Batches (Standard 500, hart max. 5000).
Ein politischer Vorgang gilt erst nach belegtem Abschluss über
`POST /api/admin/vorgang-abschliessen` bzw. `helmut_vorgang_abschliessen`
(Pflicht-Beleg und aktueller Zeitpunkt) als abgeschlossen; bloßes
`status='abgeschlossen'` genügt nicht. Historische Abschlusszeitpunkte setzt
nur das ausdrückliche Korrekturverfahren
`POST /api/admin/vorgang-abschluss-korrigieren` bzw.
`helmut_vorgang_abschluss_korrigieren` mit Pflicht-Begründung und Auditfeldern.
Zusätzlich existiert ein lokaler, standardmäßig inaktiver Automatikpfad
(`20261225235500_ko_automatischer_abschluss.sql`, `HELMUT_KO_ABSCHLUSS_AUTO`),
der nur vollständig verstandene, ungebundene Vorgangsfamilien mit gültigem
amtlichem DIP-Endbeleg abschließt; Kriterien/Beleg siehe
[speicher-retention-20261225.md §10](speicher-retention-20261225.md).

**Referenzielle Integrität (kritisch):** `ko_document_links` und
`document_findings` referenzieren `raw_documents` mit `ON DELETE CASCADE`. Die
Planung und die SQL-Bereinigung prüfen unmittelbar vor jeder Löschung atomar:
die Ausführung serialisiert Retention-Läufe per Advisory-Sperre, sperrt die
Schutz-Referenztabellen kurz gegen Phantom-Inserts, sperrt Kandidatenzeilen mit
`FOR UPDATE SKIP LOCKED` und prüft Zielzeilen- und Referenzbedingungen danach
direkt im `DELETE`/`UPDATE` erneut. Ein `raw_document` wird **nur** gelöscht,
wenn es überaltert ist UND an **kein** behaltenes `knowledge_object` gebunden
ist UND in keinem offenen/laufenden Auftrag referenziert wird. KOs werden vor
Rohdokumenten bereinigt; Quellenbelege und `helmut_ko_quellenfassungen` werden
gegen Referenzen/FK geschützt (Quellenfassung über die gesperrten
`ko_document_links`-Zeilen und FK/Recheck). Nur nachweisliche Timeout-/Abbruch-
fehler am erschöpften Zeitbudget gelten als Teil-Stopp; SQL-/Constraint- und
sonstige Fehler brechen ab und melden über die bestehende Überwachung.
KO-Familien und -Relationskomponenten werden als atomare Einheit behandelt und
nie an der Batchgrenze zerschnitten; die letzte Komponente darf die Grenze
überschreiten. 0 gelöschte Zeilen bei vorhandenen, aber gesperrten oder
gebundenen Kandidaten gelten nicht als „fertig".

## 4 · Bericht über betroffene Datensätze

Der Trockenlauf liefert je Klasse `kandidaten` (inkl. `erledigte_auftraege` aus
der bestehenden Queue-Vorschau mit Schutz-/Alterszahlen) und in der Summe
`geloescht: 0`. Die SQL-Vorschau `helmut_retention_uebersicht()` liefert
dieselben Kandidatenzahlen ohne Inhalte. Die lokale Messung dokumentiert
zusätzlich Tabellen-/Index-/TOAST-/WAL-/Gesamtgrößen und die 90-Tage-Stabilität
in [speicher-retention-20261225.md](speicher-retention-20261225.md).

## 5 · Tests

Die Suiten belegen offline/lokal mit synthetischen Daten:
- **Trockenlauf** ändert nichts, meldet betroffene Datensätze, fail closed bei Lesefehlern.
- **Referenzielle Integrität und Schutz**: aktive/pending/geschützte KOs, Quellenfassungen,
  offene Aufträge, Laufquittungen, negative/reservierte Belege und Nutzerbindungen bleiben.
- **Idempotenz, Batchgrenzen, Transaktionsabbruch/Rollback und Rechte**: zweiter Lauf 0,
  max. Batchgröße, keine Teil-Löschung bei Abbruch, nur `service_role`.
- **Mandantentrennung**: Briefings verschiedener Mandanten werden nur nach Frist und
  getrennt behandelt.
- **Datenklassen-Matrix**: Zielwerte und Art.-9-Markierung.

## 6 · Offene Freigaben (Betreiber + Recht)

1. Konkrete Aufbewahrungsfristen je Datenklasse bestätigen (juristische Entscheidung,
   insbesondere Artikelinhalte/Reservierungen und Kostenbelege/Rechnungen).
2. Migration `20261225120000_speicher_retention.sql` ist seit 27.12.2026 produktiv
   angewendet (lesender Abgleich und Rollback-Voraussetzungen siehe
   [Produktionsstand](speicher-retention-20261225.md)); Production-Trockenlauf,
   kleine Schreibprobe je Klasse und Ausführungsfreigabe bleiben offen.
3. Verschlüsselte Sicherung außerhalb der DB + geprüfter Restore-Nachweis, dann
   `HELMUT_RETENTION_EXECUTE=on` (manuell) bzw. zusätzlich `HELMUT_RETENTION_AUTO=on`
   (Automatik) erst nach dokumentierter Abnahme; Aktivierung nicht Teil dieses Auftrags.
4. Verhältnis zum bestehenden Löschkonzept `docs/recht/toms-loeschkonzept-vvt-entwurf.md`
   klären (dieses Dokument liefert die technische Mechanik, jenes den VVT/das TOM-Konzept).
