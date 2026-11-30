# Amtliche Feeds nutzbar machen (30.11.2026)

**Status:** Code umgesetzt und lokal geprueft. Keine Env-, Budget-, Katalog- oder
Datenbankaenderung. Produktionswirkung erst nach Merge und regulaerem Deployment.

Anlass und Messung: [Wirkung der 29 amtlichen Feeds](amtliche-feeds-wirkung-20261130.md)
§3 und §5 (Option 1, empfohlen). Freigabe des Betreibers: „Erst Option B. Go“.

## 1 · Zwei belegte Blocker

1. **Relative RSS-Links.** Das G-BA-Feed liefert `/beschluesse/8082/`. Der Parser
   uebernahm den Wert unveraendert; `normalizeSourceUrl` akzeptiert nur `http(s)`,
   dadurch `link_type != direct`. Betroffen: 10 von 10 G-BA-Items.
2. **Undatierte amtliche Items.** Die 24 Bundestags-Ausschuss-Feeds liefern kein
   `<pubDate>`. `artikel-tagesrelevanz.pruefe` lehnte sie als
   `publikationsdatum-nicht-bestaetigt` ab; 311 Text-Items erreichten die Lage nicht.
   Zusaetzlich wurden die 29 Feeds nicht als amtlich erkannt (Fenster 3 statt 14 Tage).

## 2 · Aenderung

- `lib/helmut/crawler.js`: `absolutizeFeedLink` loest relative RSS-Links
  ausschliesslich gegen die geladene Feed-Adresse und nur innerhalb derselben
  Herkunft auf. Absolute URLs, fremde Herkuenfte, Backslash-Umgehungen und reine
  Kennungen (`urn:…`) bleiben unveraendert.
- `lib/helmut/artikel-tagesrelevanz.js`: `istAmtlicheFeedQuelle` erkennt exakt die
  amtlichen Katalogfeeds (24 Ausschuesse, 5 Behoerden) sowie DIP und die
  bestehenden amtlichen Wege. Bei gespeicherten Zeilen entscheidet die
  Katalogkennung (`source_id`), weil die Leseprojektion keine Quellen-URL traegt.
  Fehlt jedes Publikationsdatum, gilt die **belegte Ersterfassung** (`created_at`
  der gespeicherten Zeile, sonst `retrieved_at`) als Zeitbezug; der Grund heisst
  `amtlich-ersterfassung-fenster`.
- `lib/helmut/source-demand.js`: `amtlicherFachFeed` erkennt dieselben Feeds ueber
  exakte Feedidentitaet **und** exakte URL. Damit gilt fuer sie die amtliche
  Morgenklasse (Prioritaet 50, 14 Tage). Partei- und Fachmedien-Feeds bleiben aus.
  Der bereits gebundene Destatis-Feed zaehlt ebenfalls als amtlich; die Bezeichnung
  "29 Feeds" meint die heute aktivierten Wege, nicht die Zahl der erkannten Kennungen.

**Kein Datum wird erfunden.** `published_at` bleibt bei undatierten Items leer.
Die Anzeige nutzt die vorhandene ehrliche Kennzeichnung ohne belegtes Datum.

## 3 · Abnahme (lokal, 30.11.2026)

| Pruefung | Ergebnis |
|---|---|
| `scripts/artikel-tagesrelevanz-test.js` | **21/21** |
| Bereichsregression (`--nur-bereich`, 379 Suiten) | **375/379** |
| `node --check` auf allen vier geaenderten Dateien | bestanden |

Die vier Fehlschlaege (`invite-smtp-transport`, `kalender-ics`,
`quellen-bundestag-termine`, `quellen-bundestag-termin-pdf`) bestehen auf dem
unveraenderten `main` `ad407fc1` identisch. Sie sind vorbestehend und nicht Teil
dieses Auftrags.

## 4 · Grenzen

- Nur RSS-Links werden aufgeloest; HTML-Wege bleiben unveraendert.
- Die Ersterfassung ist **kein** Publikationsdatum. Sie steuert nur das
  Relevanzfenster und wird im Grund ausgewiesen.
- Ein undatiertes Item ausserhalb der 14 Tage wird nicht neu eingereiht. Die
  Fenstergrenze greift an der gespeicherten Zeile (`created_at`); der frische
  Vorfilter kann sie nicht allein durchsetzen.
- Bereits gespeicherte relative G-BA-Links hatten keine Artikel-URL. Durch die
  Aufloesung entsteht fuer diese wenigen Items eine zweite Rohzeile mit direkter
  URL. Alte Zeilen werden nicht geloescht; die Kosten bleiben auf wenige
  Verstehensauftraege begrenzt.
- Keine Aenderung an `matching.js`, `decisions.js`, Gelddeckel, Warteschlange,
  Cron, Env oder Quellenkatalog.

## 5 · Rueckweg

Ein Revert dieses Commits genuegt. Es wurden keine Daten geschrieben, keine
Migration angewendet und keine Konfiguration geaendert. Bereits gespeicherte
Dokumente und Verarbeitungsurteile bleiben unberuehrt.

## 6 · Genau ein naechster Schritt

Am 1.12. um 06:45 Berlin die beiden Zahlen aus §4 der
[Wirkungsmessung](amtliche-feeds-wirkung-20261130.md) rein lesend erheben: angekommen (`raw_documents`, Text vorhanden) und nutzbar
(`link_type='direct'`, Datum oder belegte Ersterfassung, im Fenster). Erst dieser
echte Lauf belegt die Produktionswirkung.
