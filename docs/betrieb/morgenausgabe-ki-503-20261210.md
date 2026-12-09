# Morgenlage bei einem KI-503

Stand 10.12.2026. Reproduktion auf `da69ac8e` mit einem synthetischen
Mandat und der isolierten PostgreSQL-/PostgREST-Umgebung aus #1594.

## Erstfehler

Der erste Lageentwurf wurde gespeichert. Der dritte Modellaufruf erhielt
beim anschließenden Lage-Review einen vollständigen HTTP-503. Die
Kostenbuchung blieb mangels nativer Usage ungeklärt. Der zweite Lageslot
sperrte weitere Arbeit am offenen Prüfstart. Der Morgenlauf speicherte
zwar ein Teilpaket, der Kundenleser lieferte aber einen Leerzustand.
Der schnelle PostgREST-Leser hatte `lage: null` aus der Projektion entfernt.
Dadurch wich der Paket-Hash von der gespeicherten Zeile und ihrer
Ausgabequittung ab.

## Verhalten nach der Korrektur

- Der reguläre Lagepfad kann einen vollständigen Azure-503 innerhalb
  derselben laufenden Phase genau einmal wiederholen. Er verlangt den
  bestätigten Usage-Eintrag und die weiterhin volle erste
  Betriebskostenreserve. Die Wiederholung reserviert erneut über die
  bestehenden Modell-, Tages-, Dollar- und Anbieterschranken. Die erste
  Buchung bleibt als ungeklärt erhalten. Abgebrochene Antworten,
  Transport-Timeouts und ungeklärte Schreibausgänge bleiben gesperrt.
- Der Zusatzaufruf braucht nach den asynchronen Vorprüfungen ausreichend
  Zeit für Provider-Timeout, Speicher und Abschluss. Maßgeblich ist die
  frühere Grenze aus Mandats-/Auftragsfrist und bestehender Lage-Sperre.
  Vor der Veröffentlichung prüft der Lauf den verbleibenden Platz für
  Speicherung und Rücklesen erneut. Abrechnung und private Belege eines
  bereits versandten Aufrufs bleiben erhalten. Eine abgelaufene
  Lage-Sperre wird vom alten Lauf nicht freigegeben.
- Der Kundenleser erhält `lage: null` in der Hashprüfung. Ein unvollständiges
  Paket zeigt seine belegten Briefing- und Lagekarten, kennzeichnet die
  fehlende Lageeinordnung und enthält keine ungeprüften Absätze.

## Gezielte Prüfung

Alle Varianten verwenden denselben kurzen synthetischen Morgen und
denselben Kundenleser. Der Fixture-Sender kommuniziert ausschließlich
lokal. Für die Budgetprobe gelten 0,30 USD im lokalen Kostenvertrag.
Die zwei fehlgeschlagenen 503-Aufrufe der Dauerstörung halten jeweils
0,212 USD Testreserve gebunden.

| Szenario | Erwartung |
| --- | --- |
| `morgen-ki-503` | HTTP-503 in der Lageprüfung, ein neu reservierter Versuch, vollständiges quittiertes Paket |
| `morgen-ki-503-teilfassung` | Beide Antworten liefern 503, quittierte Teilfassung mit belegten Karten und Lagehinweis |
| `morgen-ki-503-budget` | Reserve reicht nach dem ersten 503 für keinen Zusatzaufruf, quittierte Teilfassung |

Aufruf je Szenario mit `node scripts/lokal.js -- node scripts/helmut-lokal.js szenario <id> --nur-commit`.
Der Budget-Vertragstest prüft zusätzlich vollständigen 503 nach Ablauf
der Frist sowie unvollständigen 503 ohne Wiederholung. Der Projektionstest
erhält `null` samt Paket-Hash, der Anzeigetest prüft Lagelücke und Karten
im echten Renderer.

Rückweg durch Revert des PR. Ein regulärer Produktionsmorgen ist ein
eigener Nachweis.
