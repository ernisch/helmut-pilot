# Gelddeckel 2 USD/Tag · 60 USD gesamt (Betreiberentscheidung 29.11.2026)

**Stand 29.11.2026, 21:10 Berlin.** Betreiberentscheidung und vorbereitete Umsetzung.
Die **Produktionsumschaltung ist noch nicht erfolgt**: sie braucht eine Env-Aenderung in
Vercel Production, fuer die aus dieser Sitzung kein gueltiger Zugang vorliegt (siehe
Abschnitt 5). Der Code ist vorbereitet und lokal geprueft.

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

## 4 · Aktivierungsablauf (erst nach Vercel-Zugang)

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

## 5 · Offener Blocker: Vercel-Zugang

Der Vercel-CLI-Zugang dieser Sitzung ist abgelaufen (`auth.json` → `invalidToken`), und
`api.vercel.com` ist aus der Sitzung nicht erreichbar. Vercel Production muss die drei
Werte aus Schritt 4 tragen, weil die Lage- und Morgenbriefings denselben Geldvertrag und
dasselbe Geldbuch benutzen. Ohne die Vercel-Aenderung wuerde das Umschreiben des Buches
die Morgenbriefings mit `betriebskosten-vertrag-im-buch-abweichend` scheitern lassen.

**Eine Betreiberaktion genuegt**, danach fuehrt die naechste Sitzung Schritt 4 vollstaendig
aus:

* `npx vercel login` im Terminal (Browser bestaetigen), **oder**
* in Vercel → Projekt `helmut-pilot` → Settings → Environment Variables die drei Werte
  aus Abschnitt 3/1 fuer **Production** eintragen und danach redeployen.

Bis dahin bleibt **alles unveraendert** bei 1 USD/Tag, 30 USD gesamt und 120 Aufrufen. Es
wird nichts umgeschrieben und nichts geloescht.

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

Kein Loeschen von Artikeln, Rohdokumenten oder Auftraegen. Der Altbestand (958 Auftraege
Prioritaet 80) verfaellt nach der bestehenden 72-Stunden-Regel von selbst, ohne
Modellkosten. Die harte Warteschlangen-Obergrenze (1.200) bleibt unveraendert.
