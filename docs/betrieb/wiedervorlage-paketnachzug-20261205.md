# Beleggebundene Wiedervorlage und Paketnachzug (05.12.2026)

Aufbauend auf PR #1519 / Commit `68029bec`. Zwei Luecken der automatischen
Fehlerbehandlung werden **innerhalb des bestehenden Hetzner-Betriebs** geschlossen.
Kein paralleles System, keine pauschalen Job-Ruecksetzungen, keine Budget-, Cron-
oder Modellaenderung.

## Architektur — wer ist der produktive Quellenexecutor?

- **Hetzner** ist der produktive Quellenexecutor. Der Quellenlauf läuft dort im
  bestehenden Arbeitsfenster (`worker.js` -> `arbeitsfenster.fuehreAus` ->
  `runCronUeberWarteschlange` mit `arbeitsfenster`).
- Der **Vercel-Cron ist nur ein manueller Rueckweg** (`/api/cron/crawl` ohne
  `arbeitsfenster`). Er bleibt unveraendert bei der universellen Alters-Wiedervorlage
  (24 h, max 2).
- Bis hierher war die Wiedervorlage im Hetzner-Fenster hart abgeschaltet
  (`wiedervorlage-braucht-quellenbeleg`). Folge: reparierbare
  `document_understanding`-Fehlschlaege wurden nie automatisch wiederaufgenommen.

## Luecke 1 — beleggebundene Wiedervorlage im Hetzner-Fenster

Lauf `cron-crawl-20261205071500-x1o63` (Beleg:
[17 Quellenfehler](quellen-eingangsfehler-20261205.md)): 17
`document_understanding`-Fehlschlaege, davon

| Anzahl | `last_error` | Behandlung |
|---|---|---|
| 11 | `artikel-eingangsfehler: quellenstand-nicht-bestaetigt` | modellfrei reparierbar (`loeseEingangsfehlerAuf`) |
| 5 | `quellenstand-metadatenabweichung` | Lesepfad bindet belegte neuere Fassung |
| 1 | `artikel-pruefung-fehlgeschlagen: skipped-failed` | echter Modellfehlschlag, **ausgeschlossen** |

Die neue Wiedervorlage waehlt **ausschliesslich** die per `last_error`-Muster
erlaubten Klassen und nur den Typ `document_understanding`. Die Wiedervorlage
selbst ist modellfrei; die Folgeverarbeitung nutzt den bestehenden Pfad und ist
durch das bestehende Limit (2 USD je UTC-Tag / 60 USD gesamt / 300 Aufrufe)
gedeckelt — keine Budgeterhoehung:

- Eingang (11): `rd-5a4e9ff6`, `rd-6d8c7ceb`, `rd-3a9c008c`, `rd-9ca251ed`,
  `rd-f3cb20c2`, `rd-4ff078c7`, `rd-057eceef`, `rd-885f25f0`, `rd-b335501a`,
  `rd-b14e0205`, `rd-8ce6362b`.
- Metadaten (5): `rd-4fa001db`, `rd-4616be88`, `rd-bbeb9e19`, `rd-ac06f140`,
  `rd-3e1749c9`.

Das sind **genau 16** Fälle. Der 17. (`rd-daddbd0777`,
`artikel-pruefung-fehlgeschlagen: skipped-failed`) ist ein echter Modellfehlschlag
und bleibt bewusst draussen; fuer ihn gilt unveraendert der bestehende `erneut`-Pfad
(ausdrueckliche Kostenfreigabe).

**Ehrlich zu den 5 Metadatenfaellen:** Sie werden am Lesepfad modellfrei an die
belegte neuere Fassung gebunden. Ein erneut vorgelegter `document_understanding`-
Auftrag kann je nach vorhandenem Text aber den bestehenden Handler-/Shadow-Pfad
erreichen; dieser bleibt durch das bestehende Tageslimit gedeckelt (keine neue
Kostenfreigabe, keine Budgeterhoehung).

**Ehrlich zu `rd-8ce6362b`:** Sein Kanon-Job (`d65f0727…`) ist noch offen. Der
Eingangsfehler wird wieder vorgelegt, aber der bestehende Pfad vertagt ihn erneut,
weil der Kanon-Job nicht `erledigt` ist. Kein Modell, kein Falsch-Erfolg.

### Grenzen der Mechanik

- **Kein Reset:** `first_due_at` bleibt unveraendert (Rueckstandsmessung); der alte
  Fehlertext bleibt als Vorgeschichte (`wiedervorlage-belegt N nach: …`).
- `wiedervorlagen` zaehlt hoch, Obergrenze **2** (`WIEDERVORLAGE_MAX`), danach
  endgueltig `fehlgeschlagen`.
- Nur `status=fehlgeschlagen`, nur nach kurzem Vorlauf (1 h), DLQ-Zeilen
  ausgeschlossen, `source_fetch` nie.
- Leeres Muster = fail closed (RPC und JS waehlen nichts).
- Standard der RPC ist Trockenlauf; das Fenster ruft sie bewusst mit
  `trockenlauf:false`.

Dateien: `lib/helmut/scalable-pipeline.js` (`wiedervorlageBelegt`,
`istWiedervorlageBelegtKandidat`), `lib/helmut/storage.js`
(`jobQueueWiedervorlageBelegt`), `lib/helmut/quellen-warteschlangenlauf.js`
(Fenster-Zweig), Migration
`supabase/migrations/20261205120000_wiedervorlage_belegt.sql` (+ Rollback).

## Luecke 2 — automatischer Paketnachzug

War ein Morgenpaket wegen fehlender Nachlieferung strukturell unvollstaendig, blieb
es bis zum Folgetag unvollstaendig. Der neue Nachzug (`lib/helmut/paket-nachzug.js`)
laeuft **nur im bestehenden Hetzner-Fenster, nach tatsaechlich erledigter Arbeit**
(`verarbeitung.erledigt > 0`) und nutzt den vorhandenen CAS-Paketspeicher
(`speicherePaket` -> `materialisiere` -> `ergaenzeUnvollstaendigesBriefing`).

- Nur aktive Mandate, nur vorhandene Tagespakete, nur **strukturell unvollstaendige**
  Pakete (nur die kann der CAS ehrlich aufwerten). Ein vollstaendiges Paket wird nie
  ueberschrieben.
- Gleicher Berliner Tag (erzwingt `speicherePaket`), harte Zeitgrenze je Lauf.
- **Keine KI:** `__buildV3Briefing` und die `cacheOnly`-Lage sind reine
  Lese-Transformationen. Fehlt die Lageansicht, wird `undefined` (nicht `null`)
  uebergeben, damit der vorhandene Lagetext erhalten bleibt.
- Kein Push, keine neue Frischequittung. CAS-Verweigerung/Schreibfehler zaehlen
  ehrlich als `offen`, nie als `aufgewertet`.

Dateien: `lib/helmut/paket-nachzug.js`, `worker.js`,
`lib/helmut/morgenversorgung.js` (`paketVollstaendig` als einheitliche Formel),
`server.js` (`__buildLageBriefing`-Hook).

## Belege (lokal, ohne Produktion/Modell)

- `scalable-pipeline-wiedervorlage-belegt-test.js` **5/5** — belegt exakt die
  16 Fälle, den Ausschluss von `rd-daddbd0777`, Grenzen (Typ, DLQ, Alter, Muster)
  und die Obergrenze 2.
- `morgen-paket-nachzug-test.js` **7/7** — nur aktive Mandate, kein Ueberschreiben,
  CAS-Aufwertung, `null`->`undefined`, ehrliches `offen`, Zeitgrenze, Lesefehler.
- `worker-queue-quittung-test.js` **53/53** — Fenster nutzt die beleggebundene, nicht
  die universelle Wiedervorlage.
- `quellen-versorgungsstand-test.js` **16/16**, `hetzner-quellenworker-test.js`
  PASS, `quellen-automatik-test.js` **18/18**, `migrations-organisation-test.js`
  **101/101**, `ci-pruefplan-test.js` **126/126**.
- `github-direkt500-test.js` **32 PASS / 0 FAIL**.

Die Datenbank-Suite `jobqueue-wiedervorlage-belegt-datenbank-test.js` braucht eine
echte, isolierte PostgreSQL. Sie ist als eigener CI-Pflichtschritt
("Beleggebundene Wiedervorlage gegen isolierte PostgreSQL") eingebunden und wird
dort real ausgefuehrt; lokal auf dem Mac ohne PostgreSQL wird sie **ehrlich
uebersprungen** (kein PASS).

## Freigabe / offener Punkt

Die Migration wird **nicht** durch den Merge angewendet (Produktionsschutz). Bis zur
Betreiberfreigabe und Anwendung liefert die RPC `migration-fehlt` — die Automatik
behauptet dann kein Gruen. Der Merge selbst aendert keine Datenbank, keine
Cronjobs, kein Budget.
