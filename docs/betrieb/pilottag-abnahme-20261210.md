# Regulärer Pilottag und Störungsabgleich für das Pilotmandat

Stand 10.12.2026. Der Mac-Prüfstand läuft mit einem synthetischen
Bundestagsmandat, dem vorhandenen Quellenkatalog aus Fixtures, einer
frisch angelegten Datenbank und 0 Altaufträgen. Der Transport bleibt
unter Betriebssystem-Netzsperre. Tatsächliche Live-Quellenrechte,
Anbieterantworten, Zustellung und die Leistung der Cloud bleiben eigene
Nachweise. Die Probe ändert weder Qualitätsanforderungen noch
Kosten-, Zeit- oder Quellenlimits.

## Ein Tag im bestehenden Prüfstand

```bash
/usr/bin/time -p node scripts/lokal.js -- node scripts/helmut-lokal.js szenario pilottag --nur-commit
```

Der Quellenplan und seine Budgets verwenden den UTC-Tageswechsel.
Der simulierte Werktag umfasst im Winter 01:00 bis 00:59 Uhr
Berliner Zeit. Die Laufzeit misst die reale Befehlsdauer einschließlich
Checkout und Datenbank, unabhängig von der virtuellen Produktuhr.
Der Lauf mit Tagesmeldung bestand 6 von 6 Prüfungen in 59,48 Sekunden
realer Befehlsdauer. Davon entfielen 50,86 Sekunden auf die Tagesschleife.

- 93 Quellenfenster, davon 68 mit Arbeitsreservierung. 18 meldeten
  aufgeschobene Fälligkeit, 7 erledigte Automatik. 162 von 162 geplanten
  Quellenaufträgen endeten bestätigt. Die Queue der Quellenaufträge
  war zu Beginn und am Ende leer. Keine Planlücke.
- Acht konfigurierte Ausgabetermine wurden aufgerufen. Winterzeitbedingt
  waren die vorgesehenen vier um 06:45, 06:55, 07:10 und 07:20 Uhr aktiv.
  Lage gespeichert ab 06:45 Uhr, quittiertes Morgenpaket ab 07:10 Uhr.
- Um 07:30, 13:05 und 23:59 Uhr lieferte der Kundenleser Briefing, Lage
  und Radar. Die synthetische Tagesmeldung nach Redaktionsschluss erschien
  mit ihrer Quellenadresse erst abends in der Lage. Das quittierte
  Morgenpaket blieb auf seiner ursprünglichen Fassung. Der Fälligkeitsabgleich
  sucht für diese Tagesmeldung einen gespeicherten Paketnachweis und meldet
  `zuordnung_nicht_belegt`. Der Kundenleser belegt hier ihre Sichtbarkeit
  in der Tagesansicht.
- Zwei Artikelanalysen, eine Mandatsprojektion und eine
  Briefingmaterialisierung waren abgeschlossen. Vier Fixture-Modellantworten,
  0 USD. Büroentwürfe erfordern eine Aktion und gehören zu keinem
  automatischen Ausgabetermin.

## Produktionsbefunde vom 09.12.2026

Die folgenden Abfragen liefen rein lesend. Zeiten in Europe/Berlin.

| Befund | Abgleich und Folgerung |
| --- | --- |
| Lage 06:45 Uhr | Beide verarbeiteten Mandate meldeten `budget` auf `e482e5cc`. Es blieben zwei Startbelege ohne Entwurf. Die relationale Modelltelemetrie enthält keinen Lageeintrag in diesem Fenster. Welche Budgetwache ablehnte, lässt sich daraus nicht bestimmen. |
| Lage 06:55 Uhr | Beide Mandate meldeten `unbekannter-grund`. Lokal reproduziert eine abgelehnte Dollarreservierung den stehen gebliebenen Startbeleg ohne Modellversand. Der Folgeslot kann dadurch `verarbeitung-ausgang-unklar` liefern, was der frühere Lage-Logger zu `unbekannter-grund` zusammenfasste. Die historischen Belege stützen diese Kette. Der konkrete Grund des alten zweiten Slots bleibt ungesichert. |
| Morgenbriefing 07:10 und 07:20 Uhr | Beide Läufe meldeten `partial` auf `e482e5cc`. #1595 erhält die Lesbarkeit bei fehlender Lage und begrenzt die Wiederholung auf belegte HTTP-503-Fälle. #1590 zeigt später gescheiterte Pflichtanalysen als konkrete Lücke. Die alten Ausgaben bleiben historische Teilstände. |
| 23 gemeldete Artikelprüfungen, 8 gemeldete ungeklärte Analysen | Die lesende Abfrage nach dem Tagesfenster der aktuellen Jobzeilen ergab 20 finale `skipped-failed` und 7 ungeklärte Ausgänge. Die Betreiberzahlen beruhen auf einem anderen Ausschnitt oder Zeitpunkt. #1581 behebt belegte PDF- und Bestandskonflikte, #1590 hält verbleibende Lücken sichtbar. Ein ungeklärter Modellversand bleibt gesperrt. |
| Berliner Landesregierung | Drei Abruffehler, ein terminaler Queue-Auftrag mit bestätigtem `hostwechsel`. #1591 korrigiert genau die Hostbindung. Der gezielte Hosttest ist grün; aus dem gelesenen Nachzeitraum liegt noch kein weiterer Abruf vor. |
| `radar-arbeitszeit` | Ein Fehler ohne tieferen Telemetriecode um 08:01 Uhr. Vier Anbietervertagungen und erfolgreicher Abschluss um 08:30 Uhr. Der Einzelgrund bleibt unbekannt. Die Nachholung ist belegt. |
| Doppelte Abrufquittung | 965 Analysereferenzen auf 879 eindeutige Jobs. Zwei redundante Referenzen innerhalb einer HIB-Quittung. In 74 Fällen referenzierten mehrere Quittungen denselben Job. Unter den geprüften Bindungen gab es weder widersprüchliche Fassungen pro Job noch mehrere Jobs pro identischer Fassung. |

## Reparatur und gezielte Prüfung

- Die Betriebsreserve liefert bei Ablehnung vor dem Versand einen
  prozessinternen Nichtversandbeleg. Nur der eigene unbenutzte Lagestart
  darf dadurch gelöst werden. Ein möglicher offener Kostenbucheintrag bleibt
  bestehen. Ein bereits versendeter 503-Versuch bleibt gebunden. Der
  Budgettest mit 0 USD echtem Verbrauch reproduzierte den blockierenden
  Start und prüft seine bedingte Freigabe.
- Zwei feste Lagegründe für ungeklärten Ausgang und zu wenig Restzeit
  bleiben in der geschützten Telemetrie erhalten. Unbekannte oder freie
  Texte werden weiterhin nicht als Fehlercode ausgegeben.
- Abrufquittungen führen identische Analysebindungen einmal. Der
  Worker behält die Prüfung der genauen Rohversion und die bestehende
  Idempotenz. Die lesende Prüfung historischer Quittungen bleibt möglich.
  Die beiden betroffenen Suiten bestanden mit 11/11 und 25/25.

Rückweg durch Revert des PR. Der nächste reguläre Produktionsmorgen
liefert den noch offenen Live-Nachweis für das Pilotmandat.
