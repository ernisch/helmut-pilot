"use strict";

// Karten beginnen am Anfang des Quellentextes und nennen, wer spricht. Anlass: Am 22.12.2026
// zeigte das Briefing halbe Zitate ohne Absender und Reste aus Tagesordnungen. Alle Texte sind erfunden.
const A = require("node:assert/strict");
const K = require("../lib/helmut/quellentext-karte");
const B = require("../lib/helmut/briefing-sachbelege");

const JETZT = new Date("2026-12-22T17:00:00Z");
const PRESSE = "https://www.linksfraktion.de/presse/detail/x", AMT = "https://www.bundesregierung.de/meldung-1";
const ANLASS = "zu den aktuellen Zahlen des Statistischen Amtes, wonach viele Menschen zu Hause versorgt werden";
const LANG = "Auch die neuen Zahlen zeigen: Die Versorgung zuhause ist nicht nur das Fundament des Systems, ohne das alles zusammenbrechen würde, sie wird auch immer wichtiger.";
const ZWEI = "Diese Menschen brauchen Verbesserungen, bekommen aber ein Kürzungsgesetz.";
const quelle = (summary, mehr = {}) => ({ name: "Beispielfraktion im Bundestag", title: "Titel der Meldung", url: PRESSE, linkType: "direct",
  publishedAt: "2026-12-17T12:46:46+00:00", summary, ...mehr });
const karte = (summary, q, mehr = {}) => ({ id: "i1", vorgangId: "vg1", decision: "Beobachten", finalScore: 60, title: "Titel der Meldung",
  displayTitle: "Titel der Meldung", summary, whyItMatters: "", url: q.url, primarySource: q, sources: [q], ...mehr });
const ausgabe = item => B.briefingsAusgabe({ engine: "v3", sachbelegVersion: 1, lageBriefing: { paragraphs: [], vorgaenge: [] }, items: [item] }, JETZT).items[0];

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test("Halbes Zitat wird zur Stellungnahme mit Absender, Tag, Anlass und erstem Satz", () => {
  for (const [auf, zu] of [['"', '"'], ["„", "“"]]) {
    const neu = ausgabe(karte(`${ZWEI}${zu}`, quelle(`${ANLASS}: ${auf}${LANG} ${ZWEI}${zu}`)));
    A.deepEqual(neu.originaltext, [`Beispielfraktion im Bundestag am 17. Dezember 2026 ${ANLASS}:`, `„${LANG} ${ZWEI}“`]);
    A.equal(neu.summary, neu.originaltext.join(" ")); A.deepEqual(K.maengel(neu), []);
    A.equal(neu.title, "Titel der Meldung"); A.equal(neu.decision, "Beobachten");
  }
});

test("Steht der Sprecher im Text, bleibt der Kopf wörtlich hinter dem Absender; unsichtbare Zeichen stören nicht", () => {
  const kopf = "zum Beispielgesetz erklärt Erika Beispiel, wohnungspolitische Sprecherin";
  A.equal(K.lies(quelle(`\u200b${kopf}: „${LANG}“`)).absaetze[0], `Beispielfraktion im Bundestag am 17. Dezember 2026: Z${kopf.slice(1)}:`);
  A.equal(K.lies(quelle(`${kopf}: „${LANG}“`, { name: "" })).absaetze[0], `Z${kopf.slice(1)}:`);
  A.match(K.lies(quelle(`zur Meldung, Minister Muster fordert Verschärfungen: „${LANG}“`)).absaetze[0], /^Beispielfraktion im Bundestag am 17\. Dezember 2026: Zur Meldung/u);
  A.equal(K.lies(quelle(`zum Beispielgesetz: „${LANG}“`, { publishedAt: null })).absaetze[0], "Beispielfraktion im Bundestag zum Beispielgesetz:");
  A.equal(K.lies(quelle(`zum Beispielgesetz: „${LANG}“`, { name: "" })), null);
});

test("Geschlossenes Zitat mit Jahreszahl am Ende bleibt ganz, langes Zitat endet an einer Satzgrenze mit Auslassung", () => {
  const jahr = "15,5 Milliarden Euro liefert das Land an Gütern, bereits mehr als im gesamten Vorjahr 2025.";
  A.equal(K.lies(quelle(`zu den Ausfuhren: „${jahr}“`)).absaetze[1], `„${jahr}“`);
  const lang = K.lies(quelle(`zu den Ausfuhren: „${Array(9).fill(LANG).join(" ")}“`)).absaetze[1];
  A.ok(lang.length < 620 && lang.endsWith("wichtiger. …“"), lang.slice(-60));
});

test("Unklare Formen, Medien, fremde Quelle und belegter Verfahrensstand bleiben unverändert", () => {
  for (const text of [`Der Minister sagte am Abend: „${LANG}“`, `zu Berichten. Danach folgte mehr: „${LANG}“`, `zum Gesetz: „kurz“`, LANG,
    `zum Gesetz: „${LANG} Er sprach von „Unsinn.“`]) A.equal(K.lies(quelle(text)), null, text.slice(0, 40));
  const voll = `${ANLASS}: „${LANG} ${ZWEI}“`;
  const medium = quelle(voll, { url: "https://www.deutschlandfunk.de/meldung-100.html", name: "Beispielsender" });
  A.equal(ausgabe(karte(ZWEI, medium)).summary, ZWEI);
  A.equal(ausgabe(karte("Ein Satz aus einer anderen Quelle.", quelle(voll))).summary, "Ein Satz aus einer anderen Quelle.");
  A.equal(ausgabe(karte(ZWEI, quelle(voll), { verfahrenshinweis: "Ausschussbeschluss" })).summary, ZWEI);
  A.equal(ausgabe(karte(ZWEI, quelle(voll, { linkType: "search" }))).summary, ZWEI);
});

test("Amtliche Meldung verliert den Rubrikkopf und behält einen langen ersten Satz", () => {
  const erster = `Der Beispielbericht über den Stand der Versorgung ${"und der Beratung in den Ländern und Gemeinden ".repeat(5)}liegt vor.`;
  A.ok(erster.length > 240);
  const amt = quelle(`Arbeit und Soziales/Antwort ${erster} ${ZWEI}`, { url: AMT, name: "Bundestag" });
  A.equal(ausgabe(karte(ZWEI, amt)).summary, `${erster} ${ZWEI}`);
  const ohneDatum = quelle(`Gesundheit/Antwort Der Ausschuss tagte am Mittwoch zur Versorgung. ${ZWEI}`, { url: AMT, publishedAt: null });
  A.equal(ausgabe(karte(ZWEI, ohneDatum)).summary, ZWEI);
});

test("Reste aus Tagesordnungen erscheinen nicht", () => {
  for (const rest of ["Max Muster [ABC/DEF] Abg. N.", "Erika Beispiel [ABC] 2. Bericht des Beirats Mitberichterstatter beim Ministerium Abg. Dr."]) A.equal(ausgabe(karte(rest, quelle(`21. Wahlperiode Ausschuss ${rest} Weiterer Text`, { url: AMT }))).summary, "", rest);
});

test("Ein abgebrochener letzter Satz entfällt, der lesbare Anfang bleibt", () => {
  const satz = "Der Ausschuss empfiehlt die Annahme des Gesetzentwurfs in geänderter Fassung.";
  A.equal(ausgabe(karte(`${satz} Dies folgt aus § 5 Abs.`, quelle(`Vorspann ${satz} Dies folgt aus § 5 Abs. 2`, { url: AMT, linkType: "search" }))).summary, satz);
  A.equal(ausgabe(karte(`${satz} Vorgesehen sind 25.`, quelle(satz, { url: AMT }))).summary, `${satz} Vorgesehen sind 25.`);
});

test("Ein Dokumentkopf wird kein Kartenanfang; vollständige Sätze mit Klammer oder kleinem Anfang bleiben", () => {
  const satz = "Die Vorlage wurde ohne Aussprache beraten.";
  A.equal(ausgabe(karte(satz, quelle(`21. Wahlperiode Ausschuss für Beispiele, Raum 1. ${satz}`, { url: AMT }))).summary, satz);
  for (const text of ["Die Abgeordnete Beispiel [ABC] fordert mehr Vitamin D.", "gemeinsame Vorlage der Länder liegt vor."]) {
    A.equal(ausgabe(karte(text, quelle(text, { url: AMT }))).summary, text);
  }
});

test("Karten mit gelesenem Originaltext bleiben unberührt, zweimaliges Ausliefern ändert nichts", () => {
  const q = quelle(`${ANLASS}: „${LANG} ${ZWEI}“`), fertig = karte(`${ZWEI}“`, q, { originaltext: ["Kopf der Drucksache.", "Auszug nach Abs."] });
  const neu = ausgabe(fertig);
  A.deepEqual(neu.originaltext, fertig.originaltext); A.equal(neu.summary, fertig.summary);
  const einmal = ausgabe(karte(`${ZWEI}“`, q));
  A.deepEqual(ausgabe(einmal), einmal);
});

test("Mängel benennen unlesbare Karten, saubere Karten haben keine", () => {
  A.deepEqual(K.maengel({ summary: "" }), ["ohne-text"]);
  A.deepEqual(K.maengel({ summary: "", verfahrenshinweis: "Tagesordnung" }), []);
  A.deepEqual(K.maengel({ summary: "zum Bericht der Kommission liegt etwas vor." }), ["beginnt-mitten-im-satz"]);
  A.deepEqual(K.maengel({ summary: "Das Leben wird schwerer.\"" }), ["halbes-zitat"]);
  A.deepEqual(K.maengel({ summary: "Der Bericht nennt mehrere" }), ["endet-mitten-im-satz"]);
  A.deepEqual(K.maengel({ summary: LANG }), []);
});

test("Ein fremdes Zitat wird nie dem Absender zugeschrieben", () => {
  const gegner = `zur Aussage von Kanzler Muster: „${LANG}“ erklärt Erika Beispiel, Sprecherin: „${ZWEI} Das ist eine glatte Unwahrheit.“`;
  for (const text of [gegner, gegner.replace(/[„“]/gu, '"'), `zum Paket: »${LANG}« Kanzler Muster widersprach der Darstellung am Abend.`,
    `zum Paket: „Das „${ZWEI}“ gilt.“ Kanzler Muster: „${ZWEI}“`]) {
    A.equal(K.lies(quelle(text)), null, text.slice(0, 60));
    A.equal(ausgabe(karte(ZWEI, quelle(text))).summary, ZWEI);
  }
  A.ok(K.lies(quelle(`zum Paket: „Das sogenannte „Reformpaket“ hilft niemandem. ${ZWEI}“`)));
  for (const url of ["https://www.lr-online.de/x", "https://www.presseportal.de/pm/1", "https://news.google.com/rss/articles/x"]) {
    A.equal(ausgabe(karte(ZWEI, quelle(`${ANLASS}: „${LANG} ${ZWEI}“`, { url, linkType: null }))).summary, ZWEI, url);
  }
  A.equal(K.lies(quelle(`nach dem Beschluss warnt Verbandschef Max Muster: „${LANG}“`)).absaetze[0], "Beispielfraktion im Bundestag am 17. Dezember 2026: Nach dem Beschluss warnt Verbandschef Max Muster:");
});

test("Der ausgewählte Satz geht weder bei amtlichen Meldungen noch bei Zitaten verloren", () => {
  const ziel = "Der Zuschuss für die Binnenschifffahrt steigt auf 40 Millionen Euro.", vorher = Array(8).fill(LANG).join(" ");
  A.equal(ausgabe(karte(ziel, quelle(`${vorher.slice(0, 1200)} ${ziel}`.replace(vorher, vorher.slice(0, 900)), { url: AMT }))).summary, ziel);
  const zitat = ausgabe(karte(`${ziel}“`, quelle(`zum Haushalt: „${vorher} ${ziel}“`))).summary;
  A.ok(zitat.includes("„Auch die neuen Zahlen") && zitat.endsWith(`[…] ${ziel}“`), zitat.slice(-120));
  const mitte = ausgabe(karte(ziel, quelle(`zum Haushalt: „${vorher} ${ziel} ${ZWEI}“`))).summary;
  A.ok(mitte.endsWith(`[…] ${ziel} …“`), mitte.slice(-120));
  // Beginnt der nächste Satz mit einer Zahl, steht der ausgewählte Satz trotzdem nur einmal da.
  const kurz = "Das reicht hinten und vorne nicht.", zahl = "15 Milliarden Euro fehlen im Haushalt.", fuell = `${LANG} ${LANG} ${ZWEI} ${ZWEI} ${ZWEI}`;
  const einmal = ausgabe(karte(`${kurz} ${zahl}`, quelle(`zum Haushalt: „${fuell} ${kurz} ${zahl} ${LANG}“`))).summary;
  A.equal(einmal.split(kurz).length, 2, einmal); A.ok(einmal.includes(zahl));
});

test("Die eigene Adresse einer Fraktion kommt aus dem Herausgeberregister, ohne deren Vertrauen zu ändern", () => {
  const seite = quelle(`zum Beispielgesetz: „${LANG} ${ZWEI}“`, { url: "https://www.dielinkebt.de/presse/pressemitteilungen/detail/x/" });
  A.match(ausgabe(karte(ZWEI, seite)).summary, /^Beispielfraktion im Bundestag am 17/u);
  A.notEqual(require("../lib/helmut/sourceSafety").assessLink(seite.url).category, "partei_fraktion");
});

test("hib-Texte werden wegen ungeklärter Rechte nicht verlängert", () => {
  const hib = quelle(`Gesundheit/Antwort ${LANG} ${ZWEI}`, { url: "https://www.bundestag.de/presse/hib/kurzmeldungen-1" });
  A.equal(ausgabe(karte(ZWEI, hib)).summary, ZWEI);
});

test("Eine Jahreszahl am Satzende ist kein Bruchstück; ohne lesbaren Text entfällt auch die Begründung", () => {
  const satz = "Der Zuschuss für die Pflegeheime steigt auf 25 Milliarden Euro im Jahr 2026.";
  A.equal(ausgabe(karte(`${satz} Das begründete die Abg. Dr.`, quelle(satz, { url: AMT }))).summary, satz);
  const leer = ausgabe(karte("Max Muster [ABC] Abg. N.", quelle("Anderer Text", { url: AMT }), { whyItMatters: "Betrifft Ihren Ausschuss." }));
  A.equal(leer.summary, ""); A.equal(leer.whyItMatters, "");
});

test("Ohne eindeutiges Datum nennt die Karte keinen Tag und übernimmt kein „heute“", () => {
  const heute = `zum heutigen Beschluss: „Heute ist ein schlechter Tag für viele Menschen im Land. ${ZWEI}“`;
  A.equal(ausgabe(karte(ZWEI, quelle(heute, { publishedAt: null }))).summary, ZWEI);
  A.equal(ausgabe(karte(ZWEI, quelle(heute, { publishedAtConflict: true }))).summary, ZWEI);
  A.equal(K.lies(quelle(`zum Gesetz: „${LANG}“`, { publishedAtConflict: true })).absaetze[0], "Beispielfraktion im Bundestag zum Gesetz:");
});

(async () => {
  for (const [name, fn] of tests) { await fn(); console.log("PASS " + name); }
  console.log(`${tests.length} Tests bestanden`);
})().catch(error => { console.error(error); process.exit(1); });
