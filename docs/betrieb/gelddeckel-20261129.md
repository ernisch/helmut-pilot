# Gelddeckel 2 USD/Tag · 60 USD gesamt (Betreiberentscheidung 29.11.2026)

**Stand 29.11.2026, 21:10 Berlin.** Betreiberentscheidung und **abgeschlossene Umschaltung**.
Seit 20:58 Berlin gelten in beiden KI-Umgebungen 2,00 USD/Tag, 60,00 USD gesamt und
300 Aufrufe/Tag. Der Altbestand aus der Zeit vor dem Tagesbetrieb wurde geschlossen
(kein Loeschen). Der Nachweis steht in Abschnitt 5 und 8.

## Anfragebezogene Reservierung · Einführung und Rückweg

Der isolierte Prüflauf berechnet eine Reserve für zustandslose Textanfragen
der zugelassenen Azure-GPT-5-mini-Route. Sie bindet die UTF-8-Länge des finalen
JSON einschließlich Schema an das Request-Ticket. Die Simulation rechnet
zwei Token je JSON-Byte und zusätzlich 4.096 Token für den Provider-Rahmen.
Unbekannte Formate und große Anfragen behalten die bestehende Vollreserve.
Das maximale Ausgabelimit umfasst auch Reasoning-Token. Die bestehenden
konservativen Oberpreise von 0,50 und 4,00 USD je Million Eingabe- und
Ausgabetoken bleiben der Buchungstarif.

Azure Responses liefert vor dem Versand keinen autoritativen Eingabewert.
Die aktive Modellroute hat hier keinen aktuellen, an den konkreten Request
gebundenen Nachweis für eine kleinere Obergrenze. Die kleinere Reserve ist
deshalb auf Prüfungen mit injiziertem Speicher beschränkt. Reguläre App,
Briefing-Listener und Worker behalten die Vollreserve und den 2/60-USD-Vertrag.

Der kompatible Leser bewahrt alle Buchungen ohne Migration. Zwei
Nutzungszeilen mit derselben ID oder ein Beleg mit mehreren passenden
Buchungen lassen den Betrag gebunden. Ein eindeutig zugeordneter Beleg
oberhalb der simulierten Reserve stoppt weitere Versuche auch dann, wenn
der reguläre Abschluss ausfiel. Vor einer produktiven Änderung braucht es
eine belegte Obergrenze des aktiven Modells und einen lesekompatiblen Rückweg.
Ein Release von vor dieser Änderung kann die kleineren Buchungsbeträge
nicht lesen.

Referenzen zum Anbieter sind die [Azure Responses-Anleitung](https://learn.microsoft.com/azure/ai-services/openai/how-to/responses),
die [Microsoft-Auskunft zur Tokenzählung](https://learn.microsoft.com/en-us/answers/a/12772446)
und die [öffentliche GPT-5-Preistabelle zur Einführung](https://devblogs.microsoft.com/foundry/whats-new-in-azure-ai-foundry-august-2025/).

### Befristeter Azure-Modellvergleich

Die Freigabe vom 20. Dezember 2026 begrenzt den gemeinsamen Verbrauch aus
Regelbetrieb und Modellvergleich auf 5 USD für diesen UTC-Tag. Versand nur
am 20. Dezember Berliner Zeit bis vor Mitternacht. Der reguläre
2-USD-Vertrag, seine Azure-Route und der Gesamtdeckel von 60 USD bleiben
erhalten. Nur Vergleichsanfragen können die einmalige Zusatzfreigabe nutzen.
Ist nach dem Vergleich insgesamt mehr als 2 USD gebunden, erhält der
Regelbetrieb für diesen UTC-Tag keine weiteren Reservierungen.

Vor der ersten Buchung müssen App, Briefing-Listener und Worker sowie deren
vorgesehene Rückfallstände den neuen Eintrag lesen können. Der erste Release
führt den Leser mit gesperrten Schreibbefehlen ein. Der zweite darf die
Buchung erst nach dem lesenden Nachweis eines kompatiblen Rückwegs freigeben.

Der Operator liest den Stand mit
`node scripts/ops/redaktionsreserve.js vergleich-stand`. `vergleich-reservieren`
nimmt `planSha256`, `requestHash` und `name` über stdin entgegen. Der
atomare Eintrag reserviert die volle dokumentierte Modellobergrenze und
bindet genau eine Anfrage. Die isolierte Versandstelle prüft Endpunkt,
Deployment, Eingabefreigabe, unveränderte Request-Bytes und bestätigtes
Rücklesen. GPT-6 nutzt explizites Caching ohne Breakpoints. Ein offener oder
unklarer Versuch sperrt die nächste Reservierung.

`vergleich-abrechnen` nimmt `planSha256`, `requestHash` und einen nativen
Azure-Beleg mit eindeutiger Kennung und Tokenzahlen entgegen. Die Differenz
zwischen Vollreserve und verbrauchsbasiertem Betrag wird sofort freigegeben.
Bei fehlenden Nutzungsdaten bleibt die volle Reserve erhalten. Die
Tokenpreise sind die öffentlichen Sweden-Central-Verbrauchstarife vom
20. Dezember 2026. Tarif und Ausgabe- wie Eingabelimits sind an die fünf
Testdeployments gebunden. Die Azure-Abrechnung wird nach dem Lauf separat
abgeglichen. `vergleich-beenden` sperrt weitere Versuche und erhält
bestätigte Kosten und offene Belege. Ein vor Ablauf beendeter Vergleich
kann mit derselben Freigabe nicht erneut gestartet werden.

### Lokaler archivierter Vergleich

```bash
node scripts/lokal.js scripts/understanding-eval.js --archiv /pfad/zur/fallakte.json <SHA256>
```

Die private Datei wird lokal gehalten. Ihr Array `cases` enthält je Fall
`raw_documents`, die tatsächlich archivierte strukturierte `antwort` und bei
bekanntem Promptstand optional `promptSha256`. Zum Prüfen ist kein historischer
Commit und kein einmaliger Budgetauftrag nötig. Die Ausgabe enthält nur
Fallnummern, Validierungsstatus und die Aussage zum Promptstand. Ein geänderter
oder fehlender Promptbeleg ist sichtbar. Dieser technische Vergleich ersetzt
keine redaktionelle Prüfung oder fehlende historische Modellantwort.

## 1 · Entscheidung

| Grenze | vorher | neu |
|---|---|---|
| KI-Geld je UTC-Tag | 1,00 USD | **2,00 USD** |
| KI-Geld gesamt | 30,00 USD | **60,00 USD** |
| KI-Aufrufe je Tag (`HELMUT_MAX_LLM_CALLS_PER_DAY`) | 120 | **300** |

Der Deckel ist eine Obergrenze, keine Rechnung. An normalen Tagen bleibt der Verbrauch
bei 0,8 bis 1,0 USD; die zusaetzliche Luft wird nur an nachrichtenreichen Tagen und beim
Aufholen genutzt. Der Betreiber hat ausdruecklich entschieden, den Tagesdeckel **dauerhaft**
anzuheben, damit Helmut spaeter auch bei mehr Quellen oder starken Nachrichtentagen
mithaelt.

## 2 · Gemessene Ausgangslage (29.11.2026, 19:13 UTC)

| Kennzahl | Wert |
|---|---|
| Wartende Verstehensauftraege | 1.037 (davon 958 Altbestand Prioritaet 80) |
| Heute neu eingereiht | 337 |
| Heute ausgewertet | 304 |
| Geld heute abgerechnet | 0,792 USD von 1,000 USD |
| KI-Aufrufe heute | 113 (111 Verstehen, 2 Lage) |
| Tatsaechliche Kosten je Aufruf | ca. 0,7 Cent (Prompt ca. 7.000 Token) |
| Sicherheitsreserve je Aufruf | fester Betrag fuer 400.000 Eingabetoken = 0,212 USD |

**Befund:** Die Zeitfenster sind nicht die Bremse. Der Worker oeffnet alle 15 Minuten ein
Fenster (96 am Tag). Die Bremse war der Gelddeckel: ab 0,768 USD abgerechnetem Verbrauch
konnte die Sicherheitsreserve von 0,212 USD nicht mehr gedeckt werden, deshalb wurden ab
etwa 09:15 Berlin alle weiteren Aufrufe abgelehnt. Folge: 78 Auftraege liefen in die
48-Stunden-Frist und wurden endgueltig als `budget-nicht-verfuegbar` geschlossen.

Bewusste Gegenposition: 659 Auftraege wurden heute als ausserhalb des 72-Stunden-Fensters
geschlossen und 337 ueber die harte Warteschlangen-Obergrenze. Das ist die gewollte
Reihenfolge — alte Nachrichten verfallen zuerst — aber es zeigt, dass ohne mehr Budget
Nachrichten ungesehen verloren gehen.

## 3 · Warum eine Vertragsrevision noetig ist

Das Geldbuch (`helmut_store` → `betriebskostenBudget`) ist mit dem Vertragshash versiegelt.
Die beiden Deckel sind Teil dieses Hashes. Aendert man sie, wird das bestehende Buch fuer
jede Umgebung unlesbar (fail closed) — der Worker und die Lage-Cronjobs wuerden sofort
aufhoeren. Deshalb schreibt die Revision **ausschliesslich den Vertragskopf** neu:

* Profil (`cem-ince`), Startzeitpunkt (`2026-11-05T23:00:10.000Z`) und Route
  (`azure` / `gpt-5-mini-eu`) bleiben identisch.
* Keine Buchung wird umgeschrieben, geloescht oder neu bewertet; `bound` bleibt gleich.
* Zulaessig nur ohne laufende Reservierung; danach wird das Buch mit `pruefeBuch` und
  einem Ruecklesevorgang geprueft.
* Herabsetzen ist im Code gesperrt.

Neue Werte (offline berechnet, reproduzierbar aus den Werten in Abschnitt 1):

```
VERTRAG_JSON={"version":1,"profileId":"cem-ince","startsAt":"2026-11-05T23:00:10.000Z","dailyLimitUsd":2,"totalLimitUsd":60,"route":{"provider":"azure","responsesUrl":"https://helmut-resource.openai.azure.com/openai/v1/responses","model":"gpt-5-mini-eu"}}
VERTRAG_HASH=e1643db61c2a6dd059ff2941b3ffe41cb50aafee965ccf51ad742600d54f1e69
ZULASSUNG_JSON={"version":1,"budgetContractHash":"e1643db61c2a6dd059ff2941b3ffe41cb50aafee965ccf51ad742600d54f1e69","profileIds":["cem-ince"]}
```

Alter Vertragshash bleibt zum Vergleich erhalten:
`8c98b2e18ee5dc21c73561bbf5bad2d8cb6c76f8ccd533b3153270bbd7d9a348`.

## 4 · Aktivierungsablauf (am 29.11.2026 ausgefuehrt)

Der Ablauf ist fail closed: zwischen Umschreiben und Env-Wechsel findet keine KI-Arbeit
statt, und es entstehen keine Kosten. Die Lage- und Morgen-Crons laufen erst wieder
04:45–05:20 UTC, deshalb ist ein Fenster am Abend (Berlin) geeignet.

1. **Worker anhalten:** `sudo docker compose stop worker` in `~/helmut-pilot`.
2. **Trockenlauf** im Einmalcontainer (schreibt nichts):
   `sudo docker compose run --rm --no-deps worker node scripts/ops/betriebskosten-deckel-20261129.js --daily 2 --total 60`
3. **Revision schreiben** (nur mit Betreiber-GO):
   `sudo docker compose run --rm --no-deps worker node scripts/ops/betriebskosten-deckel-20261129.js --daily 2 --total 60 --apply`
   Erwartete Quittung: `geschrieben:true`, `rueckgelesen:true`, neuer Hash
   `e1643db6…`, unveraenderte Buchungszahl und `gebundenMicroUsd`.
4. **Beide Umgebungen umstellen** (gleiche Werte, sonst fail closed):
   * Hetzner `/etc/helmut/worker.env`: `HELMUT_BETRIEBSKOSTENVERTRAG_JSON`,
     `HELMUT_BETRIEBSZULASSUNG_JSON`, `HELMUT_MAX_LLM_CALLS_PER_DAY=300`.
   * Vercel Production: dieselben drei Variablen, danach Redeploy.
5. **Starten und belegen:** `sudo docker compose up -d`, dann im Journal `bereit` lesen
   und in der naechsten Quellenrunde eine erfolgreiche Reservierung, einen abgerechneten
   Aufruf und `bound`/`abgerechnet` innerhalb der neuen Grenzen pruefen.

## 5 · Umschaltung und Altbestand (ausgefuehrt 29.11.2026)

**Vercel-Zugang:** Der Betreiber hat sich neu angemeldet; der Zugang ist damit wieder
vorhanden. Die drei Werte wurden in Vercel Production gesetzt und per `env pull`
gegengeprueft (2,00 / 60,00 / 300, Vertragshash `e1643db6…`). Neues Deployment
`dpl_4AhXcCMiAQ2GkpXa2D7ztv9oFeBs` ist READY und traegt den Alias `helmut-pilot.vercel.app`.

**Altbestand (kein Loeschen):** 706 wartende Verstehensauftraege, die vor dem 29.11.
eingereiht und ausschliesslich Medien mit 72-Stunden-Fenster waren, wurden geschlossen
(`Status fehlgeschlagen`, Grund `nicht-mehr-relevant: altbestand-vor-tagesbetrieb-20261129`).
92 Auftraege mit amtlichen oder unbekannten Quellen blieben unangetastet; Rohdokumente,
Journale und alle original Belege bleiben erhalten. Warteschlange 1.037 → 322.

## 6 · Rueckweg

Der Rueckweg ist ein **eigener Vorgang**, kein Nebeneffekt der Erhoehung. Das Skript
senkt nur mit ausdruecklicher Freigabe (`--allow-lower`) und prueft danach das ganze Buch:

1. Worker anhalten.
2. `--daily 1 --total 30 --allow-lower` **ohne** `--apply` als Trockenlauf pruefen (die
   Senkung wird schon im Trockenlauf geprueft, geschrieben wird nichts).
3. `--daily 1 --total 30 --allow-lower --apply` schreiben; erwartete Quittung
   `richtung:"herabgesetzt"` und `rueckgelesen:true`.
4. Beide Umgebungen auf die alten Werte zurueckstellen und den Worker starten.

Harte Grenze: eine Senkung unter den **bereits gebuchten** Tagesverbrauch oder unter die
bestehende Gesamtbindung wird von `pruefeBuch` abgelehnt (`betriebskosten-buch-grenze-
verletzt`). Dann bleibt die Revision aus; das Buch bleibt lesbar. Buchungen bleiben in
jedem Fall erhalten. Ein Rueckweg ist keine Kostenerstattung; bereits abgerechnete Aufrufe
bleiben gebucht.

Falls nur der Verbrauch sofort sinken soll (ohne Vertragsaenderung): Worker anhalten und
`HELMUT_MAX_LLM_CALLS_PER_DAY` in beiden Umgebungen kleiner setzen. Das wirkt sofort und
beruehrt das Geldbuch nicht.

## 7 · Nicht Teil dieser Aenderung

Kein Loeschen von Artikeln, Rohdokumenten oder Auftraegen. Der geschlossene Altbestand
behaelt jede Zeile; nur der Status wechselte. Die harte Warteschlangen-Obergrenze (1.200)
bleibt unveraendert.

## 8 · Ausfuehrungsbeleg (29.11.2026, Berliner Zeit)

| Zeit | Schritt | Beleg |
|---|---|---|
| 20:49 | Sicherung Geldbuch und Env | Buch lokal gesichert (1.436 Buchungen, 11,839328 USD gebunden, Hash `8c98b2e1…`); Env-Kopie `/var/lib/helmut-worker-deploy/worker-env-vor-deckel-20261129`, SHA256 `10fd3e8d62694e0b` |
| 20:55 | Code auf Hetzner | Auto-Deploy meldet `Worker 7de188d669ac… bereit`, Journal `bereit` |
| 20:58 | Worker gestoppt, Revision | Trockenlauf: 1 → 2 / 30 → 60, Buchungen unveraendert; `--apply` → `geschrieben:true`, `rueckgelesen:true`, neuer Hash `e1643db6…` |
| 20:59 | Worker neu erstellt | Neuer Container mit neuem Env, Journal `bereit`; `HELMUT_MAX_LLM_CALLS_PER_DAY=300` im Container bestaetigt |
| 21:05 | Vercel umgestellt | 3 Env-Werte gesetzt, `env pull` bestaetigt 2/60/300 und Hash `e1643db6…`; Redeploy `dpl_4AhXcCMiAQ2GkpXa2D7ztv9oFeBs` READY |
| 21:20 | Erste Wirkung | Tagesverbrauch 0,811 USD — **oberhalb des alten Sperrpunkts 0,768 USD**; neue Aufrufe werden reserviert und abgerechnet, 0 neue Fehlschlaege seit dem Umbau |

Offene Nachkontrolle: der naechste Lage-/Morgenlauf auf Vercel (04:45–05:20 UTC) muss
regulaer durchlaufen; damit ist die Vercel-Seite auch fachlich belegt.
