# Testlauf GDELT als Pressesuche (30.12.2026)

**Stand:** 30.12.2026. Messung und Recherche, **ohne Betriebsänderung**. Nutzungsregeln stehen in [quellenrechte-20261230.md](quellenrechte-20261230.md).
Auftrag des Betreibers: kostenlose, kommerziell nutzbare Quellen finden und GDELT mit einer Vergleichsmenge messen.

## Messung

Skript: [`gdelt-testlauf.js`](../../scripts/gdelt-testlauf.js), ohne Anbindung an Helmut. Es speichert nur Titel, Adresse und Zeit.

- **Referenz:** 165 zufällig gezogene Überschriften aus 72 Stunden, ohne Personenquellen.
- **GDELT:** Article List, 110 Stunden, 440 von 440 Viertelstunden mit Datei, 87.189 verschiedene deutsche Artikel aus 517 Medien. Abruf in gut einer Minute.

### Findet GDELT dieselben Themen?

Alle 165 Zeilen unabhängig von Hand beurteilt (Fable 5.2). Das Skript zählt strenger und dient nur als Vorauswahl.

| Menge | Funde | Von Hand gefunden | Skript |
|---|---|---|---|
| Medienfunde | 71 | **93 %** | 87 % |
| Ohne Belangloses und amtliche Seiten | 125 | **91 %** | 82 % |
| Gesamt | 165 | 74 % | 66 % |

- **Verzug:** im Median 1,5 Stunden gegenüber der Referenz, höchstens 5,5 Stunden (30 Artikel mit gleicher Adresse).
- **Fehlt ganz oder fast ganz:** RND, ZEIT, ZDFheute, Stern, RP Online, Frankfurter Rundschau, WAZ. Ihre Agenturthemen kommen meist über andere Medien an, eigene Recherchen nicht.
- **Amtliche Seiten:** findet GDELT praktisch nicht, sie müssen direkt abgerufen werden.
- **Vorbehalte:** vier Tage zwischen den Jahren, drei große Themen heben die Quote, Beurteilung nur anhand der Titel. Von den 82 strengsten Skripttreffern war keiner falsch, von den 27 der Stufe „thema“ fünf.

### Liefert eine freie Quelle den Inhalt?

Unabhängiger Lauf mit Fable 5.2, 30 verschiedene Themen aus der Stichprobe. Häufigkeiten teils geschätzt.

| Urteil | Themen | Anteil an den Funden |
|---|---|---|
| Kern samt Anlass aus freier Quelle erklärbar | 3 von 30 | rund 7 % |
| Nur Hintergrund frei, der Anlass steht nur in der Presse | 16 von 30 | rund 76 % |
| Keine freie Quelle | 11 von 30 | rund 17 % |

- **Gelingt:** Reisewarnung, Mindestlohn, Gesetzesinhalte, Parlamentsvorgänge.
- **Gelingt nicht:** Interviews, Koalitionsstreit, durchgestochene Entwürfe, exklusive Antworten an Agenturen.
- **Vorbehalte:** Nur vier Quellen wurden geöffnet und datiert, die übrigen stammen aus Suchtreffern. Mehrere davon sind hib-Meldungen, die nur mit Zustimmung nutzbar sind. Zwischen den Jahren veröffentlichen Behörden vermutlich weniger als sonst, eine zweite Messung in einer Sitzungswoche steht aus.

## Freie Inhaltsquellen

- **Text kommerziell nutzbar:** [DIP](https://dip.bundestag.de/documents/nutzungsbedingungen_dip.pdf) (Drucksachen und Protokolle von Bundestag und Bundesrat), [Destatis](https://www.destatis.de/DE/Service/Impressum/copyright-allgemein.html), [EU-Kommission](https://commission.europa.eu/legal-notice_de), Entscheidungen der Bundesgerichte, Daten von [abgeordnetenwatch](https://www.abgeordnetenwatch.de/api), Statistikdaten der Bundesagentur für Arbeit. Pflichten je Quelle beachten.
- **Nur Tatsachen in eigenen Worten mit Link:** Bundesregierung, CDU/CSU-, Grüne und Linksfraktion, Gewerkschaften und viele Verbände.
- **Nur mit Erlaubnis:** [Presseportal](https://www.presseportal.de/nutzungsbedingungen), viele Institute, mehrere Ministerien.
- **Lücke:** Eine tagesaktuelle deutschsprachige Nachrichtenquelle mit freier Lizenz wurde nicht gefunden.

## Grenzen von GDELT

- Keine Verfügbarkeitszusage, die Bedingungsseite leitete am Prüftag zeitweise auf den Blog um.
- Die DOC-Suchschnittstelle bremst (HTTP 429). Verlässlich waren nur die Dateien der Article List.
- Die Zeit ist oft nur „zuerst gesehen“, rund zehn Prozent der Einträge waren älter. Österreich, Schweiz und Nichtnachrichten sind dabei.
- Einzelne Medien fehlen fast ganz. Vollständigkeit darf Helmut nicht behaupten.
