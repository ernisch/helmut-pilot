# Worker-Prüfung Artikeltext: genaue Lese-Befehle (30.11.2026)

**Zweck:** Die entscheidenden Werte der Worker-Umgebung rein lesend erheben. Grundlage
und Begründung: [Artikeltext-Befund](artikeltext-ursache-20261130.md).

**Grenzen:** ausschließlich lesen. Keine Änderung, kein Neustart, kein Deploy, keine
Migration. **Niemals die ganze Datei ausgeben** — sie enthält Zugangsschlüssel. Die
Befehle unten geben nur die ausdrücklich genannten Variablen aus; diese Werte
(`on`/`off`, Zahlen, Hostnamen) sind keine Geheimnisse. Werte nicht in Chat, Tickets
oder Git kopieren, solange sie Schlüssel enthalten könnten.

Arbeitsverzeichnis auf dem Host: `~/helmut-pilot`.

## 1 · Werte aus der Worker-Konfiguration

```bash
sudo -n grep -E '^(HELMUT_(ARTIKELKONTEXT|SUCHWEGAUSZUEGE|SUCHWEGAUSZUEGE_HOSTS|ANBIETER_STEUERUNG|VERSTEHEN_CAS|QUELLEN_ARBEITSFENSTER|QUELLEN_FENSTER_TAG|QUELLEN_SEKUNDEN_TAG|ORIGINALABRUFE_TAG|CRAWL_EXECUTOR|SOURCE_MODE|COMMIT_SHA))=' /etc/helmut/worker.env
```

Falls `-n` ohne passwortloses sudo scheitert: denselben Befehl ohne `-n` ausführen und
das Passwort eingeben. Fehlt die Datei, abbrechen und melden — dann stimmt der Pfad
nicht und es wird nichts geraten.

## 2 · Wirksame Werte im laufenden Container

```bash
cd ~/helmut-pilot && sudo docker compose exec -T worker env | grep -E '^HELMUT_(ARTIKELKONTEXT|SUCHWEGAUSZUEGE|SUCHWEGAUSZUEGE_HOSTS|ANBIETER_STEUERUNG|VERSTEHEN_CAS|QUELLEN_ARBEITSFENSTER|QUELLEN_FENSTER_TAG|QUELLEN_SEKUNDEN_TAG|ORIGINALABRUFE_TAG|CRAWL_EXECUTOR|SOURCE_MODE)='
```

Das ist der entscheidende Abgleich: Datei kann neuer sein als der laufende Prozess.

## 3 · Bereitschaft des Workers (lesend)

```bash
cd ~/helmut-pilot && sudo docker compose run --rm --no-deps worker node worker.js --check
```

Der dokumentierte Prüfmodus liest Bereitschaft, DLQ und Kostenbuch; er startet keinen
Quellenabruf und keine Modellaufrufe.

**Wichtig:** Ablehnungsgründe wie `herausgeber-nicht-freigegeben` oder
`cas-erforderlich` stehen **nicht** in den Container-Logs, sondern in den Lauf- und
Telemetriedatensätzen. Eine Auswertung dieser Gründe ist ein eigener, danach
festzulegender Schritt — kein Log-Grep. Startfehler und Abbruchmeldungen des Workers
erscheinen dagegen in den Logs.

## 4 · Auswertung (erwartet → Bedeutung)

| Wert | Erwartet | Wenn abweichend |
|---|---|---|
| `HELMUT_ARTIKELKONTEXT` | `on` | Pfad aus; dann ist der Schalter selbst die Ursache — Stufe 1 wird gar nicht erreicht |
| `HELMUT_SOURCE_MODE` | nicht `off` | `off` leert die Hostliste und sperrt Abrufe (`quellenmodus-aus` in der Bereitschaft); ohne Env-Wert gilt die Repo-Datei `helmut-flags.json` mit `on` |
| `HELMUT_SUCHWEGAUSZUEGE` | `on` | eigener Schalter für den Textpfad; Standard AUS. Auch bei allen anderen Stufen kann er „0 Texte“ erklären |
| `HELMUT_SUCHWEGAUSZUEGE_HOSTS` | nicht leer **und** gültig | exakte Hostnamen, kommagetrennt, keine Wildcards oder URLs — **ein** ungültiger Eintrag leert die ganze Liste, und jeder Abruf endet mit `herausgeber-nicht-freigegeben` |
| `HELMUT_ANBIETER_STEUERUNG` | `on` | Abruf endet mit `anbietersteuerung-nicht-aktiv` |
| `HELMUT_VERSTEHEN_CAS` | `on` | Kontext endet mit `cas-erforderlich` (am 23.11. in 2.155 von 2.156 Fällen) |
| `HELMUT_QUELLEN_ARBEITSFENSTER` | `on` | Tageskontingent wirkt nicht; 16 → 50 bleibt folgenlos |
| `HELMUT_QUELLEN_FENSTER_TAG`, `…_SEKUNDEN_TAG`, `HELMUT_ORIGINALABRUFE_TAG` | 8 / 2400 / 16 | Ausgangswerte für die spätere Entscheidung |
| `HELMUT_CRAWL_EXECUTOR` | `hetzner` | Sonst läuft die Quellenarbeit am Worker vorbei |

Zuordnung der Gründe zu den Stufen der Kette: `quelle-nicht-direkt` → Stufe 1,
`anbietersteuerung-nicht-aktiv` → 2, `herausgeber-nicht-freigegeben` → 3,
`restzeit-*` → 4, `cas-erforderlich` → 5, `original-tagesgrenze` → 6
(Zählung nach [Artikeltext-Befund](artikeltext-ursache-20261130.md) §3).

## 5 · Rückgabe

Zurückgeben: die Zeilen aus Schritt 1 und 2 sowie das Ergebnis von Schritt 3 — sonst
nichts. Danach ist die kleinste Änderung bestimmbar. **Jede Änderung an diesen Werten
ist freigabepflichtig**; dieser Beleg ändert nichts.
