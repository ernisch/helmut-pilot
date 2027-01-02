"use strict";
// Paket C (08.12.2026): AGH-Meldungsfeed /rss/meldungen laeuft ueber den generischen RSS-Leser.
// Synthetisches Fixture in der belegten Struktur (CDATA, HTML-Entitaeten, pubDate mit Offset).
require("./fixtures/abbau-e-altbestand").landeswegeImKandidatenstand(); // Testdaten: Landeswege, die Schritt E aus dem Katalog nahm.
const { parseRssItems } = require("../lib/helmut/crawler");
const { BERLIN_KANDIDATEN } = require("../lib/helmut/quellenarchitektur/seeds/landesmodule-kandidaten");
let fail = 0;
const check = (n, c) => { console.log(`${c ? "PASS" : "FAIL"}  ${n}`); if (!c) fail += 1; };

const xml = `<?xml version="1.0" encoding="UTF-8"?><rss xmlns:atom="http://www.w3.org/2005/Atom" version="2.0"><channel><title>RSS Feed Aktuelle Pressemitteilungen</title><link>https://www.parlament-berlin.de/rss/meldungen</link>
<item><description><![CDATA[Ausschreibung f&uuml;r eine Medaille]]></description><title><![CDATA[Ausschreibung f&uuml;r eine Medaille]]></title><link>https://www.parlament-berlin.de/Meldungen/beispiel-eins</link><pubDate>Thu, 03 Dec 2026 14:00:00 +0100</pubDate></item>
<item><description><![CDATA[Zweite Meldung]]></description><title><![CDATA[Zweite Meldung]]></title><link>https://www.parlament-berlin.de/Meldungen/beispiel-zwei</link><pubDate>Mon, 30 Nov 2026 16:21:00 +0100</pubDate></item>
<item><title>Ohne Link</title></item></channel></rss>`;
const items = parseRssItems(xml, 20);
check("2 gueltige Items, Item ohne Link verworfen", items.length === 2);
check("Titel mit Entitaet sauber dekodiert", items[0].title === "Ausschreibung für eine Medaille");
check("Originaladresse auf parlament-berlin.de", items.every((i) => /^https:\/\/www\.parlament-berlin\.de\/Meldungen\//.test(i.url)));
check("Veroeffentlichungsdatum aus pubDate lesbar (03.12.2026 13:00 UTC)", Date.parse(items[0].publishedAt) === Date.UTC(2026, 11, 3, 13, 0, 0));

const lp = BERLIN_KANDIDATEN.find((k) => k.klasse === "landesparlament");
check("Katalog: landesparlament = amtlicher AGH-Feed (rss), kein Google", lp.method === "rss" && lp.url === "https://www.parlament-berlin.de/rss/meldungen");
console.log(fail ? `${fail} FEHLER` : "ALLE GRUEN");
process.exit(fail ? 1 : 0);
