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

### Begrenzung auf den laufenden Berliner Tag (05.12.2026, Trockenlauf belegt)

Der erste Entwurf zog **732** Auftraege, davon **716 Altbestand** bis 24.11. zurueck.
Das haette unnoetige Altverarbeitung und doppelte Modellkosten erzeugt. Deshalb gilt
zusaetzlich `finished_at >= Beginn des laufenden Berliner Kalendertags`
(`date_trunc('day', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin'`).

Rein lesender Trockenlauf gegen die Produktionsdatenbank am 05.12.2026, 12:34 Berlin
(identische WHERE-Bedingungen wie die Migration):

| Kennzahl | Wert |
|---|---|
| Kandidaten ohne Tagesgrenze | 732 |
| davon heute (Berlin) | **16** |
| davon Altbestand, ausgeschlossen | 716 |
| Kandidaten mit Tagesgrenze | **16** |

Die 16 sind exakt die belegten reparierbaren Faelle (11 Eingang, 5 Metadaten); der
Modellfehlschlag `rd-daddbd0777` bleibt aussen. `idempotency_key` ist UNIQUE — eine
zweite Zeile oder ein doppelter Schluessel ist nicht moeglich; Doppelkosten sind real
ueber `wiedervorlagen < 2` und die Tagesgrenze gedeckelt.

Ehrliche Grenze: Ein Fehlschlag kurz vor Mitternacht faellt am Folgetag aus dem
Fenster und wird nicht stillschweigend nachgeholt. Das ist gewollt (kein
Altbestandsnachlauf) und im Trockenlauf belegbar.

Der Datenbanktest seedet deshalb innerhalb des laufenden Berliner Tags und nutzt fuer
die Reparaturpruefungen den ausdruecklich erlaubten Vorlauf `0`; der Produktivpfad
uebergibt unveraendert `1` Stunde (eigene Pruefung 7.1). So bleibt die Suite zu jeder
Uhrzeit reproduzierbar; einzige Restunsicherheit ist ein Mitternachtswechsel genau
zwischen Seed und Aufruf (Millisekundenfenster).

### Grenzen der Mechanik

- **Kein Reset:** `first_due_at` bleibt unveraendert (Rueckstandsmessung); der alte
  Fehlertext bleibt als Vorgeschichte (`wiedervorlage-belegt N nach: …`).
- `wiedervorlagen` zaehlt hoch, Obergrenze **2** (`WIEDERVORLAGE_MAX`), danach
  endgueltig `fehlgeschlagen`.
- Nur `status=fehlgeschlagen`, nur nach kurzem Vorlauf (1 h), nur Fehlschlaege des
  laufenden Berliner Kalendertags, DLQ-Zeilen ausgeschlossen, `source_fetch` nie.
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
  Lese-Transformationen. Liefert `buildLage(cacheOnly)` ein **ungebundenes Shell**
  (kein Cache-Treffer: `available`/`fromCache` gesetzt, aber leere Absaetze), wird
  dieses NICHT weitergereicht. Ist der vorhandene Lagetext unveraendert gueltig und
  besitzt das Paket eine daran gebundene `lageAnsicht`, wird genau diese bestehende
  Bindung wiederverwendet; andernfalls `undefined`. Beides verhindert den Volltext-
  verlust; ein blosses `undefined`/`null` wuerde das Gate `BRIEFING_VOLLTEXT_ERHALT`
  weiterhin korrekt ausloesen und den Nacchzug blockieren.
- Kein Push, keine neue Frischequittung. CAS-Verweigerung/Schreibfehler zaehlen
  ehrlich als `offen`, nie als `aufgewertet`.

### Nachtrag 05.12.2026, 15:00 Berlin — warum der Nachzug noch nicht schrieb

Der Nachzug startete nach dem erledigten 14:00-Z-Lauf, baute neu (`edge_logs`: Burst
`main-*`), endete aber ohne jeden Schreibzugriff auf `/rest/v1/briefings` und ohne
Grund. Ursache (aus Produktionsdaten belegt): `buildLage(cacheOnly)` lieferte fuer
`bf-pilotmandat-mandatsbriefing-2026-12-05` nur einen Shell ohne Absaetze. Der alte
Code reichte `null`/Shell weiter, der Speicher nullte den gueltigen Lagetext und
blockierte korrekt mit `BRIEFING_VOLLTEXT_ERHALT` — ohne sichtbaren Grund. Der
vorhandene Lagetext und seine `lageAnsicht` sind unveraendert gueltig (2 Absaetze,
gleiche `koSetHash`/`quellenHash`); deshalb wird jetzt die gebundene Bestandsansicht
wiederverwendet. Der `status` bleibt ehrlich: `paketVollstaendig` ist weiterhin
`false`, solange `versorgung.zustand=offen` (19/41) ist; ein Schreibzugriff
aktualisiert den Briefinginhalt aber unabhaengig davon, `aufgewertet` zaehlt erst
bei vollstaendiger Versorgung. Grundcodes (`bilan.gruende`) und die
`quellenfenster`-Logzeile (`paketNachzug`) machen den Ausgang kuenftig belegbar.

Dateien: `lib/helmut/paket-nachzug.js`, `worker.js`,
`lib/helmut/morgenversorgung.js` (`paketVollstaendig` als einheitliche Formel),
`server.js` (`__buildLageBriefing`-Hook).

## Belege (lokal, ohne Produktion/Modell)

- `scalable-pipeline-wiedervorlage-belegt-test.js` **7/7** — belegt exakt die
  16 Faelle, den Ausschluss von `rd-daddbd0777`, den Ausschluss des Altbestands
  (Produktionsmenge 732 -> 16), Grenzen (Typ, DLQ, Alter, Muster) und die Obergrenze 2.
- `morgen-paket-nachzug-test.js` **9/9** — nur aktive Mandate, kein Ueberschreiben,
  CAS-Aufwertung, `null`->`undefined`, ungebundenes Shell -> gebundene Bestandsansicht
  bleibt erhalten, unterscheidbare Gruende, ehrliches `offen`, Zeitgrenze, Lesefehler.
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

Der Trockenlauf gegen echte Produktionsdaten ist belegt: 732 Kandidaten ohne
Tagesgrenze, davon 16 heute (gewaehlt) und 716 Altbestand (ausgeschlossen). Die
Migrationsfreigabe steht weiterhin aus; dieser Stand fuehrt keine Datenbankaenderung aus.

## Nachtrag 11.12.2026 · Lieferung und Kundenansicht

Der frühere Nachlauf bis 17:06:47 Uhr auf `f9148ac2` (#1626) hatte Session-CAS
und Analyse-Sperrgrund lokal bestätigt. Das SQL-Journal zu #1622 steht auf
`20261211121944`. Übergabe und regulärer DIP-Wirkungsnachweis blieben offen.

Um 18:05 Uhr war die von der Kundenansicht verwendete Tagesfassung weiterhin an
die Quittung von 07:10:36 Uhr gebunden. Diese Fassung wies 73 von 77 fälligen
Abrufen als geliefert aus, davon 70 bestätigt. Die 41 fälligen Pflichtabrufe
waren geliefert, davon 38 bestätigt. Die zuletzt um 17:16:51 Uhr gespeicherte
Fassung hatte keine neue Auslieferungsquittung und scheiterte strukturell an
`quellenversorgung-unvollstaendig` und `briefing-ohne-tagesanlass`.

| Ursprünglich fälliger Abruf | Belegte Lieferung (Berlin) |
| --- | --- |
| Bundesrat Sozialpolitik | 07:30:34 |
| ZDFheute | 07:30:40 |
| Ausschussthemen-Suche | 07:32:59 |
| Klima/Umwelt | 07:45:12 |

Der bisherige Nachzug verglich sowohl Fälligkeit als auch Eingang mit 06:45 Uhr.
Der korrigierte Nachzug behält denselben Fälligkeits- und Publikationsschnitt
und berücksichtigt bis zum tatsächlichen Nachlauf belegte Eingänge. Inhalte mit
später Publikation und spät eingegangene Inhalte ohne belegte Publikationszeit
bleiben ausgeschlossen. Die Nachprüfung nutzt das reguläre redaktionelle
Morgenfenster. Das fachliche Tagesanlass-Gate gilt unverändert.

Die Paketfassung und ihre Auslieferungsquittung müssen beide bestätigt sein.
Der Nachzug bindet über den vorhandenen versionierten CAS exakt Inhalt und
Speicherzeit des Pakets. Er kann die Quittung in einem ruhigen Folgefenster
vervollständigen, wenn die Paketfassung bereits verifiziert gespeichert war.
Ein verbesserter, weiterhin offener Abrufstand ohne Tagesanlass bleibt als
Teilfassung sichtbar, wenn der Lagetext gleich und gültig gebunden ist und
mindestens eine bestätigte Abrufzahl oder Lieferzahl steigt, ohne dass eine
andere sinkt. Eine vollständige Fassung
erfordert die bestehende Inhalts- und Lageprüfung. Zeit- und Kostengrenzen
bleiben wirksam.

Für die drei tatsächlichen Teilbelege von Bundesregierung, HIB Landwirtschaft
und DIP fehlt ein bestätigter Abschluss. Die damaligen Eingangsdiagnosen und
ungeklärten Modellausgänge lassen sich aus den verfügbaren Belegen nicht vollständig
rekonstruieren. Vier verspätete Lieferungen allein ergeben im lokalen Gegenfall
77 Lieferungen, davon 74 bestätigt, und keine erfundene Tagespriorität. Die
Produktionshistorie bleibt unverändert.

### Lokaler Nachweis

`node scripts/lokal.js scripts/helmut-lokal.js lauf pilot-paketerholung --ki simuliert`
bestand 26 von 26 Prüfungen in 156 Sekunden. Der Code- und Testdiff wurde auf
Basis `738d69ec` im isolierten PostgreSQL/PostgREST-Prüfstand ausgeführt. Beide
Tage liefen mit virtueller Uhr und durchgehendem Bestand. Der Prüflauf verwendete
den öffentlichen Pilotquellenplan, ein synthetisches Mandat und bereinigte
Fehlerformen aus dem Betrieb. Acht simulierte Modellaufrufe, 0 USD. Der Rückstand
fiel am ersten Tagesende von einem Altauftrag auf null und blieb am Folgetag null.

| Kundenstart (Berlin) | Sichtbare Ausgabe und Paketbindung |
| --- | --- |
| 11.12., 07:30 | Teilfassung von 07:20 Uhr, 40 von 41 Pflichtabrufen bestätigt. |
| 11.12., 13:05 bis 23:59 | Nachlieferung und automatische Bindung um 07:30:17 Uhr. Kundenstart zeigt diese vollständige Fassung mit 41 von 41 bestätigten Pflichtabrufen, auch um 18:05 Uhr. |
| 12.12., 07:30 bis 23:59 | Vollständige reguläre Fassung seit 07:10 Uhr mit 41 von 41 bestätigten Pflichtabrufen. |

Die gerenderten Ansichten zeigen je zwei geprüfte Lageabsätze und ein Radar mit
belegtem Ausschusstermin. Die jeweilige Briefingpriorität für die
Ausschussvorbereitung beruht auf dem synthetischen TOP und der verknüpften
Drucksache 21/9911 bzw. 21/9912. Büro zeigt den vorgesehenen Leerzustand, weil
im Prüfbestand kein geeigneter weiterer Auftrag belegt ist. Die drei HTML-Stände
07:30 und 18:05 sowie Folgemorgen wurden gezielt in Chromium geprüft. Die
separate Kundenansichtsprobe auf Desktop und Mobil bestand 5 von 5 Prüfungen.
Der zusätzliche Linux-Büro-Browsertest braucht den Linux-Netznamespace und lief
auf dem Mac nicht an. Die lokale Büro-Gegenprobe bestand 83 von 83 Prüfungen.

Die gezielten Regressionen belegen die Abrufbindung (18/18), die Paketauslieferung
inklusive Verbleib der drei realen Teilbelege (36/36), den Paketnachzug (9/9) und
die Worker-Quittungen (53/53). Das Frische-Audit bestand 40/40. Die Simulation belegt die automatische Erholung
bei nachweislich vollständigen Lieferungen. Die drei gespeicherten Produktions-
Teilbelege brauchen einen eigenen regulären Wirkungsnachweis.

### Unabhängige Nachabnahme vom 11.12.2026

Die Prüfung des ursprünglichen Commits `5ff33a6b` reproduzierte drei
Vertragsabweichungen. Der neue Folgestand schützt die vollständige gespeicherte
Fachausgabe beim reinen Fortschritt der Abrufzähler. Der Quittungswechsel prüft
die Auslieferungssperren des Kundenlesers und vergleicht die beim Nachzug
gelesene Vorquittung im bestehenden CAS. Wenn sich der Quittungsstand inzwischen
geändert hat, bleibt die jüngere Veröffentlichung erhalten. Für verspätet
eingegangene Quellen gleichen Tages reicht ein Publikationsdatum ohne Uhrzeit
für den Schnitt um 06:45 Uhr nicht aus. Das gilt auch für auf UTC-Mitternacht
normalisierte Datumsfelder. Die bestätigte Abrufmenge wird davon getrennt
ausgewiesen.

| Historischer Teilbeleg | Erneute lokale Gegenprobe |
| --- | --- |
| Bundesregierung | #1622 bindet die nachgewiesene amtliche RSS-Fassung trotz eines alten textlosen Suchfunds an den Originalauftrag und die Analyse. |
| HIB Landwirtschaft | #1620 bindet denselben amtlichen Artikel trotz der unterschiedlich kodierten Trennzeichen an die bereits erledigte Originalanalyse. |
| DIP | Drei früher genehmigte lesende Einzelabrufe haben die Diagnosehashes mit 1.027, 1.237 und 1.445 Titelzeichen gebunden. #1624 verarbeitet diese Formen innerhalb der bestehenden Gesamtbudgets. Der separate unbekannte Modellausgang bleibt gesperrt. |

Die ursprünglich gespeicherten Teilquittungen bleiben historisch teilweise.
Der reguläre Wirkungsnachweis der DIP-Langtitelkorrektur setzt weiterhin
einen passenden neuen Eingang voraus. Es gab keine neuen externen Abrufe.

### Vorbereitung der Produktionsfreigabe

Der Rückweg ist ein Revert des Code-Commits über den regulären Deploymentpfad.
Es gibt keine Migration, Konfigurations- oder Budgetänderung. Bereits gebundene
Ausgaben und historische Quittungen bleiben erhalten. Vor der Produktionsfreigabe
stehen die unabhängige Prüfung und beide Pflichtchecks am exakten PR-Kopf an.
Nach freigegebener Ausrollung Vercel-Produktionsalias und Hetzner-Commit prüfen.
Die Kundenabnahme verwendet die regulären Quittungen sowie die tatsächlich
ausgelieferte Lage, Radar, Briefing und Büro gemäß den
[verbindlichen Kriterien](quellenbelege-kundenuebergabe-20261211.md).
