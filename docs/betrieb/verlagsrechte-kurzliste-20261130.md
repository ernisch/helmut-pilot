# Verlagsrechte: Kurzprüfung für Medien-Volltexte (30.11.2026)

**Status:** rein lesende Prüfung. **Keine Aktivierung**, keine Env-, Katalog- oder
Codeänderung, keine Abrufe von Artikelseiten. Gelesen wurden ausschließlich die
`robots.txt`-Dateien am 30.11.2026 (Berlin). Keine Inhalte gespeichert.

Anlass: Der größte verbleibende Texthebel sind Medien-Volltexte. Die zwei
freigegebenen Hosts (`www.dgb.de`, `www.radio-hannover.de`) decken fast keinen
der gemessenen direkten Artikellinks ab. Die 18 vorbereiteten Hosts sind eine
Bedarfsliste, **kein Rechtebeleg**.

## 1 · Ergebnis in Kürze

Fünf große Verlage geprüft. **Keiner ist ohne ausdrückliche Erlaubnis für
kommerzielles Text- und Data-Mining nutzbar.**

| Verlag | robots.txt für allgemeine Agenten | § 44b UrhG (kommerzielles TDM) | KI-Bots | Empfehlung |
|---|---|---|---|---|
| Süddeutsche Zeitung | überwiegend erlaubt, einzelne Pfade gesperrt | **ausdrücklich vorbehalten**, automatisierter Zugriff ohne Erlaubnis untersagt | GPTBot, ClaudeBot, ChatGPT-User, PerplexityBot, anthropic-ai gesperrt | **nicht freigeben**, schriftliche Anfrage |
| DIE ZEIT | `Disallow: /` für allgemeine Agenten (nur `/llms.txt` erlaubt) | **ausdrücklich vorbehalten** | Google-Extended gesperrt | **nicht freigeben**, schriftliche Anfrage |
| WELT | Artikelpfade überwiegend erlaubt, viele Sonderpfade gesperrt | in `robots.txt` nicht genannt; **Nutzungsbedingungen nicht geprüft** | lange Sperrliste inkl. CCBot, cohere, Perplexity, MistralAI | **nicht freigeben**, AGB prüfen und Anfrage |
| FAZ | überwiegend erlaubt, Sonderpfade gesperrt | **ausdrücklich vorbehalten**, automatisierter Zugriff ohne Erlaubnis untersagt | u. a. **DeepSeekBot/DeepSeek**, GPTBot, ClaudeBot, PerplexityBot gesperrt | **nicht freigeben**, schriftliche Anfrage |
| Tagesspiegel | überwiegend erlaubt | **ausdrücklich vorbehalten**, automatisierter Zugriff ohne Erlaubnis untersagt | u. a. **DeepseekBot**, GPTBot, ClaudeBot, CCBot gesperrt | **nicht freigeben**, schriftliche Anfrage |

**Kontaktwege laut robots.txt:** SZ `syndication@sz.de`, ZEIT
`crawl-request@zeit.de`, FAZ `nutzungsrechte@faz.de`. Für WELT und Tagesspiegel
nennt die robots.txt keinen Kontakt; der Weg führt über Impressum/Nutzungsbedingungen.

## 2 · Was das bedeutet

- **Eine Hostliste ersetzt keine Lizenz.** Technisch könnten wir Seiten öffnen;
  rechtlich dürfen wir es bei diesen Verlagen ohne Erlaubnis nicht.
- **Warten hilft nicht.** Der Blocker ist eine Zustimmung oder ein Lizenzvertrag,
  keine Codeänderung.
- **Technisch verfügbarer Text:** Einzelne Medienfeeds liefern Auszüge. Die
  Rechteprüfung vom 21.12. ergab für Tagesschau und Deutschlandfunk öffentliche
  Einschränkungen der kommerziellen Nutzung. Für amtliche Feeds und Termindaten
  gilt der bestätigte Nutzungsumfang je Quelle. [Rechteprüfung vom 21.12.2026](quellenoptimierung-20261221.md#rechteentscheidung-für-den-laufenden-medienbestand)
- **Kosten:** keine. Diese Prüfung hat keine Modell- oder Abrufkosten erzeugt.

## 3 · Vorschlag für eine kleine erste Anfrage

Empfohlen: **zuerst Süddeutsche Zeitung und FAZ** (große Reichweite, klarer
Kontaktweg). ZEIT hat den strengsten robots-Stand (`Disallow: /`), WELT braucht
zuerst eine AGB-Prüfung.

Entwurf (Platzhalter; Absenderdaten kommen ausschließlich aus der privaten
Absenderdatei und stehen nicht im Repository):

> **Betreff:** Anfrage zur Nutzung kurzer Artikelauszüge für ein
> Abgeordneten-Informationswerkzeug
>
> Sehr geehrte Damen und Herren,
>
> wir betreiben HELMUT, ein Softwarewerkzeug für Abgeordnetenbüros. Es fasst für
> den jeweiligen Abgeordneten die politische Lage zusammen und verlinkt jede
> Aussage auf das Original.
>
> Wir bitten um Erlaubnis, aus Ihren öffentlich abrufbaren Artikeln **kurze
> Auszüge** (wenige Sätze) zu speichern und in internen Briefings mit
> Quellenangabe, Titel, Datum und Link zum Original wiederzugeben.
>
> Ausdrücklich **nicht** vorgesehen: vollständige Artikel, Bilder, Weitergabe an
> Dritte, KI-Training oder eine eigene öffentliche Wiedergabe. Der Zugriff erfolgt
> technisch begrenzt und wird protokolliert.
>
> Bitte teilen Sie uns mit, ob und zu welchen Bedingungen eine solche Nutzung
> möglich ist, oder ob ein Lizenzangebot besteht.
>
> Mit freundlichen Grüßen
> [Absenderdaten aus privater Datei]

**Nicht versendet.** Externe Kontaktaufnahme braucht eine eigene Freigabe.

## 4 · Grenzen dieser Prüfung

- `robots.txt` regelt den technischen Zugriff, **nicht** die urheberrechtliche
  Nutzung. Ein „Allow" wäre keine Lizenz.
- Die Nutzungsbedingungen der WELT wurden hier nicht geprüft.
- Keine rechtliche Prüfung, keine Zusage an Dritte, keine Aktivierung.

## 5 · Genau ein nächster Schritt

Der Betreiber entscheidet, ob die zwei Anfragen (SZ, FAZ) versendet werden.
Bis zu einer Zustimmung bleiben diese Verlage für Volltexte gesperrt; Briefing
und Lage bleiben für sie ehrlich dünn, aber korrekt.

Belege: die oben genannten `robots.txt`-Adressen, gelesen am 30.11.2026. Keine
Volltexte oder Zitate aus den Seiten gespeichert.
