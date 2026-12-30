# Quellenrechte, Stand 30.12.2026

Zentrale Entscheidung im Code: `lib/helmut/quellenrechte.js`. Abrufe und Weiterleitungen des Crawlers laufen durch
`pruefeAbruf`. Anbieter ohne Eintrag werden nicht abgerufen. Keine Rechtsberatung.

| Stufe | Bedeutung |
| --- | --- |
| `frei` | Text geschäftlich nutzbar, Quelle nennen |
| `titel` | nur Überschrift, Datum und Link. Kein Feedtext, kein Bild, kein Autor, kein Abruf der Artikelseite |
| `nein` | kein Abruf, bis eine Zustimmung oder ein Beleg vorliegt |

- **Katalog:** `sources.js` leitet die Pause aus der Rechteliste ab. Gesperrte Quellen bleiben sichtbar, werden nicht
  geplant und auch aus alten Aufträgen nicht abgerufen.
- **Plan:** Ein Datenbankweg ohne passende Rechte wird nicht eingeplant, auch wenn er dort noch aktiv ist. Er steht mit
  Grund im Plan und als `quellenrechte_gesperrt` in der Abdeckungsprüfung.
- **Datenbank:** Migration `20261230210000_quellenrechte_sperre.sql` lässt 14 geprüfte Wege aktiv, stellt die
  Personensuche auf GDELT um und pausiert alle übrigen. Sie bricht ab, wenn eine Personensuche nicht umgestellt werden
  kann. Vorwerte bleiben für den Rückweg `rollback_20261230210000_quellenrechte_sperre.sql` gespeichert. Anwendung nur mit
  Freigabe des Betreibers, **direkt nach dem Ausrollen des Codes** und vor der nächsten Tagesplanung.
- **Prüfung je Weg:** `scripts/quellenrechte-wege-test.js` führt jeden bleibenden Weg durch den echten Crawler bis zur
  Rechteschranke. Pausiert sind deshalb auch Landespressedienst Berlin, Landtagspresse Brandenburg und die
  BIBB-Einzelpublikation: Ihr Abruf liest Originalseiten, für die keine Textfreigabe belegt ist.
- **SQL-Prüfung:** `scripts/quellenrechte-sperre-datenbank-test.js` führt Migration, Abbruch und Rückweg im Pflichtcheck
  auf einer isolierten PostgreSQL aus. Auf dem Mac gibt es keine PostgreSQL, dort meldet der Test OFFEN.
- **GDELT:** Ausdrücklich gesperrte Anbieter erscheinen auch dort nicht. Nennung mit Link steht im Impressum der App.
- **DIP:** Quelle, Dokumentart und Nummer sowie der Hinweis auf die kostenfreien Originaldaten stehen am Beleg.
- **Neue Quelle:** erst Bedingungen im Original lesen, dann Eintrag mit Grund, dann Katalog.
- **Offen:** Zustimmung für Meldungen und Termine von bundestag.de; Bedingungen der offenen Daten des Landtags Brandenburg
  (Seite am 30.12. nicht erreichbar); Rechtsprüfung zur Anzeige fremder Überschriften.
