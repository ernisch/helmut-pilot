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
- **Termine von bundestag.de:** Sitzungstermine und Tagesordnungspunkte sind seit dem 18.11.2026
  [belegt](bundestag-faktenbetrieb-20261118.md) und seit dem 31.12.2026 im Code wieder erlaubt. Die Freigabe hängt am Weg:
  Nur die fünf Quellen `bt-termine-*` dürfen ihre Einstiegsseite, ihre amtliche Liste und ihre PDF- oder ICS-Originale lesen.
  Gespeichert werden Tatsachen und Link, kein Text. Für jeden anderen Abruf bleiben dieselben Adressen `nein`.
  Migration `20261231160000_bundestag_termine_freigabe.sql` stellt die fünf Wege auf den Stand vor der Sperre zurück.
  Sie ist **nicht angewendet** (Stand 31.12.2026). Anwendung nur mit Freigabe des Betreibers und **nach dem Ausrollen des Codes**.
- **rbb24 gesperrt (31.12.2026):** Der Feed erlaubt nur nicht kommerzielle Angebote und verbietet das Archivieren. Der Hinweis
  stand schon in der [Berliner Prüfung](berlin-quellenpruefung-20261130.md) (Punkt 5). `rbb24.de` steht deshalb auf `nein`,
  `rbb-online.de` und `inforadio.de` ebenso, weil dort nichts belegt ist. Überschriften des rbb kommen damit auch nicht mehr
  über GDELT. Migration `20261231170000_rbb24_sperre.sql` pausiert `rp-rbb24-politik`. Sie ist seit dem 31.12.2026 mit
  Freigabe des Betreibers in Production angewendet und bleibt unverändert. Von den 14 Wegen der ersten Sperre bleiben 13. Anfrage an den rbb folgt.
- **Verweise auf gesperrte Anbieter:** Verlinkt ein freier Feed dorthin, bleibt wie bei `titel` nur die Überschrift.
- **Offen:** Zustimmung für Meldungen und Texte von bundestag.de; Bedingungen der offenen Daten des Landtags Brandenburg
  (Seite am 30.12. nicht erreichbar); Rechtsprüfung zur Anzeige fremder Überschriften.
