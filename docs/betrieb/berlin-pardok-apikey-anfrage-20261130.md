# Antrag auf eigenen PARDOK-API-Schlüssel (30.11.2026)

**Status (berichtigt 01.01.2027):** Versendet und beantwortet. Antwort und Schlüssel liegen beim Betreiber, nicht im Repository.
Platzhalter in eckigen Klammern vor dem Senden ausfüllen. Empfänger laut
`https://pardok.parlament-berlin.de/portala/opendata.tt.html`: `opendata@parlament-berlin.de`.
Anlass: Der dort veröffentlichte Testschlüssel ist bis Ende Dezember 2026 befristet.

---

**Betreff:** Antrag auf eigenen API-Schlüssel für die PARDOK-Open-Data-API (Laufzeit zehn Jahre)

Sehr geehrte Damen und Herren,

wir entwickeln HELMUT, ein Softwarewerkzeug, das Abgeordnetenbüros und deren Mitarbeitende bei
der täglichen politischen Lagearbeit unterstützt. Wir möchten die PARDOK-Open-Data-API dafür im
ausschließlich lesenden Betrieb nutzen.

Bislang verwenden wir den auf Ihrer Open-Data-Seite veröffentlichten Testschlüssel, der Ende
Dezember 2026 ausläuft. Wir beantragen daher einen eigenen Schlüssel mit der von Ihnen genannten
Laufzeit von zunächst zehn Jahren.

Angaben zur antragstellenden Stelle:

- Organisation: [Organisation / Firma]
- Verantwortliche Person: [Vor- und Nachname, Funktion]
- Anschrift: [Straße, PLZ, Ort]
- Technischer Kontakt: [E-Mail-Adresse]

Geplanter Nutzungsumfang:

- Lesender Zugriff auf Metadaten und Volltexte von Drucksachen, Plenar- und
  Ausschussprotokollen, Vorgängen und Aktivitäten.
- Abruf etwa [Anzahl] Mal täglich, überwiegend inkrementell über den Filter `f.aktualisiert`.
- Verwendung ausschließlich als Grundlage für Zusammenfassungen und Lageberichte mit
  Quellenangabe. Keine Weitergabe von Volltexten an Dritte, keine Verwendung zum Training von
  KI-Modellen.

Wir bitten um Klärung folgender Punkte:

1. Ist diese Nutzung auch in einem kommerziell vertriebenen Werkzeug zulässig, solange Volltexte
   nicht weiterverbreitet, sondern nur mit Quellenangabe zusammengefasst werden?
2. Wie lange dürfen abgerufene Inhalte gespeichert werden, und welche Vorgaben gelten für eine
   Zwischenspeicherung zur Vermeidung von Mehrfachabrufen?
3. Welche Form der Quellenangabe (Herausgeber, Dokumentnummer, Link) wünschen Sie?
4. Welches Abrufintervall und welche Obergrenzen empfehlen Sie?
5. Die Schnittstelle ist als BETA gekennzeichnet. Gibt es Ankündigungen vor Änderungen oder
   Abschaltungen, und wie werden diese mitgeteilt?
6. Bleiben die Endpunkte unabhängig von der Wahlperiode nutzbar, sodass der Wechsel auf eine neue
   Wahlperiode nur über den Filter `f.wahlperiode` erfolgt?

Für eine kurze Bestätigung wären wir dankbar. Bei Rückfragen stehen wir jederzeit zur Verfügung.

Mit freundlichen Grüßen

[Vor- und Nachname]
[Organisation]
[Telefon]
[E-Mail]

---

## Hinweise für den Versand

- Keine Zugangsdaten, Schlüssel oder personenbezogenen Daten Dritter in der Mail.
- Keine Zusage zu Nutzungsumfang machen, die die Nutzungsbedingungen nicht decken.
- Antwort des Parlaments ist ein Belegdokument: nach Erhalt als Referenz für die spätere
  Katalogaktivierung ablegen.

## Stand der Antwort

**30.11.2026 — Eingangsbestätigung erhalten.** Die Parlamentsdokumentation (Abteilung II)
bestätigt den Antrag und teilt mit, dass **nicht alle Fragen in ihre Zuständigkeit fallen**.
Sie halten deshalb Rücksprache mit den zuständigen Fachbereichen und kündigen eine
„zeitnahe" Rückmeldung **zu den Fragen und zu einem individuellen API-Schlüssel** an.

**02.12.2026 — Die Parlamentsdokumentation beantwortete die sechs Fragen.**

1. **Kommerzielle Nutzung:** „grundsätzlich zulässig" auf Grundlage von `dl-de/by-2-0`.
   Zusammenfassungen sind erlaubt, wenn sie der wahrheitsgetreuen Information über das
   parlamentarische Geschehen dienen, **als eigenständige Bearbeitungen erkennbar** sind und
   eine Quellenangabe enthalten.
2. **Speicherdauer:** keine konkrete zeitliche Begrenzung; lokale Speicherung und
   **Zwischenspeicherung ausdrücklich empfohlen** (ressourcenschonend).
3. **Quellenangabe:** nach den Nutzungsbedingungen, insbesondere **„Ergänzende Hinweise"
   Seite 3** (Bereitsteller, Lizenzkürzel + Link, Datensatz-URI, Änderungshinweis).
4. **Abrufintervall:** kein verbindliches; **nur Neu-/Geändertes abrufen**, Filter
   `f.aktualisiert.start`.
5. **BETA:** Änderungen werden in der Änderungshistorie der API-Dokumentation ausgewiesen;
   **keine verbindlichen Vorankündigungsfristen**; regelmäßige Prüfung der Doku empfohlen.
6. **Wahlperiode:** Wechsel erfordert **keine strukturelle Anpassung** der API.

**02.12.2026 — Individueller API-Schlüssel erteilt.** Eine gesonderte Nachricht
bestätigt den Zugang. Der Herausgeber nennt 500 Abfragen pro Tag und eine
anfängliche Gültigkeit von zehn Jahren. Die Zugangsdaten stehen in der
privaten Originalkorrespondenz.

### Folgen für die Umsetzung

- **Inkrementell abrufen:** `crawlBerlinPardokApi` holt jetzt nur noch Neu-/Geändertes über
  `f.aktualisiert.start` (überlieferter Wasserstand `deps.pardokSeit`; ohne ihn ein 7-Tage-Fenster;
  ungültiger Wert bricht vor jedem Abruf ab). **Umgesetzt und geprüft.**
- **Bearbeitung kennzeichnen:** Zusammenfassungen müssen zusätzlich zum Quellenvermerk als
  eigenständige Bearbeitung erkennbar sein.
- **Doku-Wache:** ohne Vorankündigungsfristen muss die Open-Data-Seite regelmäßig geprüft werden.
- **Schlüssel:** Der individuelle Zugang ist bereits erteilt. Eine erneute
  Anfrage ist damit erledigt. Die Betreiberfreigabe vom 12.12.2026 umfasst
  die sichere lokale Ablage und eine begrenzte Metadatenabnahme. Die
  produktive Bereitstellung und Serienaktivierung sind eigene Schritte.

### Begrenzte Abnahme am 12.12.2026

Der individuelle Schlüssel wurde im lokalen macOS-Anmeldeschlüsselbund
gespeichert und bytegleich zurückgelesen. Die öffentliche OpenAPI-Datei
antwortete mit HTTP 200. Auch der separat geprüfte direkte TLS-Handshake
war erfolgreich.

Die Metadatenprobe war auf `/api/v1/drucksache`, Wahlperiode 20,
Aktualisierungen seit 05.12.2026 und maximal einen Datensatz begrenzt.
Volltext war abgewählt. Der erste HTTPS-Versuch endete ohne bestätigte
Antwort. Der gezielte Versuch über den für die öffentliche Dokumentation
erfolgreichen macOS-Transport endete mit Zeitüberschreitung (curl 28).
Ein HTTP-Status oder die Bewertung des individuellen Schlüssels durch
den Metadatenendpunkt konnte in diesen beiden Versuchen nicht festgestellt
werden. Der belegte Parserstand bleibt lokal verfügbar. Die Abnahme
mit einer echten Antwort und die Serienaktivierung bleiben offen.
