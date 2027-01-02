"use strict";

// Mehr Grundlage für Büroentwürfe aus gespeicherten Bundestagsdrucksachen und Plenarreden.
// Echte Module, echte Serverroute, echter Generator, nachgebildete KI und Ablage. Kein Netz, nur erfundene Inhalte.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const G = require("../lib/helmut/buero-grundlage");
const Dip = require("../lib/helmut/dip-quellfelder");
const Reden = require("../lib/helmut/dip-reden");
const { ansicht } = require("../lib/helmut/buero-auswahl");
const { hash } = require("../lib/helmut/quellen-lektuerebeleg");

const TITEL = "Trinkwasserbrunnen in Städten ausbauen";
const kopf = nr => `Deutscher Bundestag Drucksache 21/${nr} 21. Wahlperiode 18.12.2026 `;
const url = nr => `https://dserver.bundestag.de/btd/21/${String(nr).padStart(5, "0").slice(0, 3)}/21${String(nr).padStart(5, "0")}.pdf`;
const ANTRAG = nr => `${kopf(nr)}Antrag der Abgeordneten Max Muster, Erika Beispiel und der Fraktion Beispielpartei ${TITEL} `
  + "Der Bundestag wolle beschließen: I. Der Deutsche Bundestag stellt fest: In den Städten fehlen nach Angaben der Kommunen 4 200 öffentliche Trink- wasserbrunnen (vgl. www.beispiel.test/brunnen _ 2026.pdf). "
  + `Besonders betroffen sind ältere Menschen ${kopf(nr)}und Kinder in dicht bebauten Vierteln. Mehr dazu steht unter www.beispiel.test im Netz. Diese Zahlen gelten als vorläufig. `
  + "II. Der Deutsche Bundestag fordert die Bundesregierung auf, 1. bis zum 30. Juni 2027 ein Förderprogramm über 120 Millionen Euro vorzulegen; 2. den Ländern dafür einen Anteil von 75 Prozent zu erstatten. "
  + "Berlin, den 16. Dezember 2026 Paula Vorsitz, Karl Vorsitz und Fraktion "
  + "Begründung Im Sommer 2026 mussten 310 Kommunen die Wasserentnahme einschränken. Öffentliche Brunnen entlasten in Hitzewochen die Krankenhäuser.";

function dokument(nr, { typ = "Antrag", titel = TITEL, urheber = "Fraktion Beispielpartei", text = ANTRAG(nr) } = {}) {
  const ziel = url(nr), tag = "2026-12-18";
  const felder = Dip.neu({ id: String(nr), titel, drucksachetyp: typ, dokumentart: "Drucksache", datum: tag, ressort: null,
    urheber: [{ titel: urheber, bezeichnung: null, einbringer: false, rolle: null }] }, { id: String(nr), title: titel, url: ziel, date: tag, type: typ });
  assert.ok(felder);
  return { id: "rd-" + hash(ziel), title: titel, summary: text, url: ziel, canonical_url: ziel, published_at: tag,
    document_type: typ, source_id: "dip", source_name: "DIP Bundestag", dip_quellfelder: felder };
}
const AUSZUG = "Im Antrag heißt es: In den Städten fehlen nach Angaben der Kommunen 4 200 öffentliche Trinkwasserbrunnen.";
function itemAus(d) {
  const quelle = { url: d.url, title: d.title, name: d.source_name, linkType: "direct", publishedAt: d.published_at, summary: d.summary,
    dipDokumentbeleg: { documentId: d.id, quellfelderHash: d.dip_quellfelder.hash, url: d.url } };
  return { id: "item-a", vorgangId: "vg-a", knowledgeObjectId: "ko-vg-a", title: d.title, displayTitle: d.title, decision: "Beobachten", finalScore: 50,
    sources: [quelle], buero: { version: 2, url: d.url, text: AUSZUG, grund: "Erfundener Anlass.", rang: null, gewicht: 1, ausschuesse: [] } };
}
// Nur lesende Zugriffe; jeder andere Aufruf bricht den Test ab.
function ablage(docs, mehr = {}) {
  const a = { gelesen: [], getRawDocumentsByIds: async ids => { a.gelesen.push(...ids); return docs.filter(d => ids.includes(d.id)); },
    artikelkontextSpeicher: () => ({ lesen: async () => null }), ...mehr };
  return new Proxy(a, { get(ziel, name) { if (!(name in ziel) && name !== "then") throw Error(`unerwarteter Zugriff: ${String(name)}`); return ziel[name]; } });
}
const entscheidung = item => ansicht({ items: [item] }, new Date())[0];
const alles = absaetze => absaetze.map(a => a.text).join(" ");

const ROOT = path.join(__dirname, "..");
const DATEI = path.join(ROOT, "lib/helmut/ai.js");
const laden = createRequire(DATEI);
let antwort = "", auftraege = [];
const box = { process, console, URL, Buffer, Intl, module: { exports: {} },
  require: name => name === "./storage" ? { canSpendLlmForTenant: async () => ({ allowed: true }), recordLlmUsage: async () => ({}) } : laden(name),
  ki: prompt => { auftraege.push(prompt); return { text: antwort, rationale: "Test" }; } };
vm.createContext(box);
vm.runInContext(`${fs.readFileSync(DATEI, "utf8")}\nisAiEnabled=()=>true; requestJson=async p=>ki(p);`, box);

const serverText = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
const von = serverText.indexOf('  if (url.pathname === "/api/communication/generate"'), bis = serverText.indexOf('  if (url.pathname === "/api/learning/status"', von);
async function route({ frisch, speicher, body = {}, angezeigt = entscheidung(frisch.items[0]) }) {
  auftraege = [];
  const s = { previewMode: false, politicianId: "mandat-a", op03Runtime: { currentSession: () => null }, authUser: null, kiKennzeichnung: { pruefwert: () => "x" },
    accounts: { recordAudit: async () => {} }, console,
    require: name => name.endsWith("/buero-grundlage") ? { lade: e => G.lade({ ...e, storage: speicher }) } : require(path.join(ROOT, name)),
    allowRate: () => true, handleJson: (_a, _b, fn) => fn({ office: true, userInitiated: true, channel: "press",
      decision: { vorgangId: angezeigt.vorgangId, knowledgeObjectId: angezeigt.knowledgeObjectId, bueroQuellenbindung: angezeigt.bueroQuellenbindung }, ...body }),
    activeProfile: async id => ({ id, parliamentType: "Bundestag" }), getInteractions: async () => [], buildLearningProfile: () => ({}),
    latestBriefingPayload: async () => ({ officeTopics: [angezeigt] }),
    buildV3Briefing: async (_profil, id) => { assert.equal(id, "mandat-a"); return frisch; },
    generateCommunicationDraft: box.module.exports.generateCommunicationDraft };
  vm.createContext(s);
  return vm.runInContext(`(async function(request,response,url){${serverText.slice(von, bis)}})`, s)({ method: "POST" }, {}, { pathname: "/api/communication/generate" });
}
const quellenImAuftrag = () => JSON.parse(auftraege[0].split("\nKontext:\n")[1]).originalSources;

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test("Antrag: Feststellung, Forderung mit Frist und Betrag, Begründung; ohne Kopf, Unterschriften und Netzadressen", () => {
  const d = dokument(9101), a = G.waehle({ dokument: d, text: d.summary });
  assert.deepEqual(a.map(x => x.abschnitt), ["Feststellung", "Forderung", "Begründung"]);
  assert.ok(a.every(x => x.sprecher === "Fraktion Beispielpartei"));
  assert.equal(a[0].text, "In den Städten fehlen nach Angaben der Kommunen 4 200 öffentliche Trinkwasserbrunnen. "
    + "Besonders betroffen sind ältere Menschen und Kinder in dicht bebauten Vierteln.");
  assert.equal(a[1].text, "1. bis zum 30. Juni 2027 ein Förderprogramm über 120 Millionen Euro vorzulegen; 2. den Ländern dafür einen Anteil von 75 Prozent zu erstatten.");
  assert.ok(a[2].text.startsWith("Im Sommer 2026 mussten 310 Kommunen"));
  assert.doesNotMatch(alles(a), /Muster|Beispiel,|Vorsitz|www|Drucksache|Diese Zahlen/u);
});

test("Fremder oder unklarer Text ergibt keine Absätze", () => {
  const d = dokument(9102), leer = (dok, text) => assert.deepEqual(G.waehle({ dokument: dok, text }), []);
  assert.ok(G.waehle({ dokument: d, text: d.summary }).length, "Gegenprobe");
  leer(d, ANTRAG(9999));
  leer(d, ANTRAG(9102).replace(kopf(9102), "").replaceAll(kopf(9102), "").replace(TITEL, "Ein anderer Gegenstand"));
  leer(dokument(9102, { typ: "Unterrichtung" }), d.summary);
  leer({ ...d, dip_quellfelder: null }, d.summary);
  leer(dokument(9102, { typ: "Gesetzentwurf" }), `${kopf(9102)}Gesetzentwurf ${TITEL} A. Problem Zu Buchstabe a In den Städten fehlen seit Jahren viele öffentliche Brunnen. Zu Buchstabe b Anderes.`);
});

test("Regierungsantwort: Ab der ersten Frage bleibt alles weg, weil der Sprecher wechselt", () => {
  const d = dokument(9103, { typ: "Antwort", urheber: "Bundesregierung", text: `${kopf(9103)}Antwort der Bundesregierung auf die Kleine Anfrage der Abgeordneten Max Muster und der Fraktion Beispielpartei ${TITEL} `
    + "V o r b e m e r k u n g d e r F r a g e s t e l l e r In den Städten fehlen nach Ansicht der Fragesteller viele Brunnen. "
    + "V o r b e m e r k u n g d e r B u n d e s r e g i e r u n g Die Bundesregierung verweist auf die Zuständigkeit der Länder und Kommunen. "
    + "1. Wie viele Brunnen gibt es in den Ländern? Nach Kenntnis der Bundesregierung gibt es 1 300 Brunnen." });
  assert.deepEqual(G.waehle({ dokument: d, text: d.summary }).map(a => [a.sprecher, a.text]), [
    ["Fragesteller", "In den Städten fehlen nach Ansicht der Fragesteller viele Brunnen."],
    ["Bundesregierung", "Die Bundesregierung verweist auf die Zuständigkeit der Länder und Kommunen."]]);
});

test("Kleine Anfrage und Gesetzentwurf: Fragen, Problem, Lösung und Kosten bleiben unterscheidbar", () => {
  const f = dokument(9104, { typ: "Kleine Anfrage", text: `${kopf(9104)}Kleine Anfrage der Abgeordneten Max Muster und der Fraktion Beispielpartei ${TITEL} In den Städten fehlen nach Angaben der Kommunen viele Brunnen. `
    + "Wir fragen die Bundesregierung: 1. Wie viele Brunnen wurden seit 2020 gebaut? 2. Welche Mittel sind dafür im Haushalt eingeplant?" });
  assert.deepEqual(G.waehle({ dokument: f, text: f.summary }).map(a => a.abschnitt), ["Vorbemerkung der Fragesteller", "Fragen"]);
  const g = dokument(9105, { typ: "Gesetzentwurf", urheber: "Bundesregierung", text: `${kopf(9105)}Gesetzentwurf der Bundesregierung ${TITEL} A. Problem und Ziel In den Städten fehlen seit Jahren viele öffentliche Brunnen. `
    + "B. Lösung Der Bund fördert den Bau neuer Brunnen in allen Ländern. C. Alternativen Keine. D. Haushaltsausgaben ohne Erfüllungsaufwand Dem Bund entstehen Ausgaben von 120 Millionen Euro. E. Erfüllungsaufwand Keiner." });
  assert.deepEqual(G.waehle({ dokument: g, text: g.summary }).map(a => a.abschnitt), ["Problem", "Lösung", "Kosten"]);
});

test("Obergrenze 6.000 Zeichen samt Auszug: Forderungen zuerst, Dokumentreihenfolge bleibt, kein Satz ohne seinen Bezug", () => {
  const fuell = Array.from({ length: 90 }, (_, i) => `${i % 2 ? "Diese" : "Jede"} Stadt beschreibt ihre Lage bei den öffentlichen Brunnen ausführlich und in eigenen Worten (Stelle ${i}).`).join(" ");
  const d = dokument(9106), text = ANTRAG(9106).replace("In den Städten fehlen", `${fuell} In den Städten fehlen`);
  const a = G.waehle({ dokument: d, text, belegt: 400 });
  assert.ok(alles(a).length <= G.MAX_ZEICHEN - 400 && alles(a).length > 4000, String(alles(a).length));
  assert.ok(a.some(x => x.abschnitt === "Forderung" && x.text.includes("120 Millionen Euro")) && alles(a).includes("310 Kommunen"));
  const rang = a.map(x => ["Feststellung", "Forderung", "Begründung"].indexOf(x.abschnitt));
  assert.deepEqual(rang, [...rang].sort());
  assert.ok(a.every(x => !/^Diese/u.test(x.text)));
  assert.deepEqual(G.waehle({ dokument: d, text, belegt: G.MAX_ZEICHEN }), []);
});

test("Nur Bundestagsdrucksachen und Plenarreden aus DIP, nach der Rechteliste", () => {
  for (const ja of [url(9101), Reden.redeUrl("1234567")]) assert.equal(G.erlaubt(ja), true, ja);
  for (const nein of ["https://www.bundestag.de/presse/hib/kurzmeldungen-1", "https://www.bundestag.de/resource/blob/1/a.pdf", "https://dserver.bundestag.de/brd/2026/0684-26.pdf",
    "https://dserver.bundestag.de/btd/21/091/2109999.pdf", "https://www.destatis.de/DE/Presse/a.html", "https://www.tagesschau.de/inland/a.html", "https://pardok.parlament-berlin.de/a.pdf",
    `${url(9101)}?x=1`, "http://dserver.bundestag.de/btd/21/091/2109101.pdf", "", null]) assert.equal(G.erlaubt(nein), false, String(nein));
  const R = require("../lib/helmut/quellenrechte"), alt = R.recht;
  R.recht = () => ({ nutzung: "titel" });
  try { assert.equal(G.erlaubt(url(9101)), false, "Ändert sich die Rechteliste, entfällt der Text"); } finally { R.recht = alt; }
});

test("Plenarrede: Der Text bleibt der redenden Person zugeordnet", () => {
  const pdf = "https://dserver.bundestag.de/btp/21/21118.pdf#P.14890";
  const rede = Reden.ausAktivitaet({ id: "1234567", aktivitaetsart: "Rede", dokumentart: "Plenarprotokoll", person_id: "77", datum: "2026-12-17", titel: "Erika Beispiel, MdB, Beispielpartei",
    wahlperiode: 21, deskriptor: [], vorgangsbezug: [], fundstelle: { id: "5001", dokumentart: "Plenarprotokoll", herausgeber: "BT", dokumentnummer: "21/118", seite: "14890A", pdf_url: pdf } });
  const wort = "Die Brunnen in unseren Städten sind zu wenige, und im Sommer spüren das viele Familien. Wir haben dafür 120 Millionen Euro beantragt.";
  const n = Reden.dokument(rede, { ok: true, auszug: wort });
  const d = { id: "rd-" + hash(n.url), title: n.title, summary: wort, url: n.url, canonical_url: n.url, published_at: n.date, document_type: "Rede", source_id: "dip", source_name: "DIP Bundestag", dip_quellfelder: n.dipQuellfelder };
  assert.ok(Dip.lese(d)?.rede);
  assert.deepEqual(G.waehle({ dokument: d, text: wort }), [{ abschnitt: "Rede im Plenum", sprecher: "Erika Beispiel (Beispielpartei)", text: wort }]);
});

test("Nachladen nur mit vollständiger Bindung an Mandatsbriefing, Dokument und Aktendaten", async () => {
  const d = dokument(9107), item = itemAus(d), decision = entscheidung(item), speicher = ablage([d]);
  const r = await G.lade({ decision, items: [item], storage: speicher });
  assert.equal(r.url, d.url); assert.equal(r.absaetze.length, 3); assert.deepEqual(speicher.gelesen, [d.id]);
  const quelle = mehr => ({ ...item, sources: [{ ...item.sources[0], ...mehr }] }), beleg = item.sources[0].dipDokumentbeleg;
  const ohneLesen = [[], [{ ...item, vorgangId: "vg-b" }], [{ ...item, knowledgeObjectId: "ko-b" }], [item, item], [quelle({ dipDokumentbeleg: undefined })],
    [quelle({ title: "Anderer Titel" })], [quelle({ dipDokumentbeleg: { ...beleg, documentId: "fremd" } })], [quelle({ dipDokumentbeleg: { ...beleg, url: url(1) } })]];
  for (const items of ohneLesen) { const s = ablage([d]); assert.equal(await G.lade({ decision, items, storage: s }), null); assert.deepEqual(s.gelesen, []); }
  assert.equal(await G.lade({ decision, items: [quelle({ dipDokumentbeleg: { ...beleg, quellfelderHash: "0".repeat(64) } })], storage: ablage([d]) }), null);
  assert.equal(await G.lade({ decision, items: [item], storage: ablage([{ ...d, url: url(1) }]) }), null);
  assert.equal(await G.lade({ decision, items: [item], storage: ablage([]) }), null);
});

test("Ablage gestört oder zu langsam: Der Entwurf bleibt beim bisherigen Auszug", async () => {
  const d = dokument(9108), item = itemAus(d), decision = entscheidung(item), warn = console.warn, meldungen = [];
  console.warn = text => meldungen.push(text);
  try {
    assert.equal(await G.lade({ decision, items: [item], storage: ablage([d], { getRawDocumentsByIds: async () => { throw Error("geheimer-host.example"); } }) }), null);
    assert.equal(await G.lade({ decision, items: [item], zeitgrenzeMs: 20, storage: ablage([d], { getRawDocumentsByIds: () => new Promise(() => {}) }) }), null);
  } finally { console.warn = warn; }
  assert.equal(meldungen.length, 1); assert.doesNotMatch(meldungen[0], /geheim/u);
});

test("Serverroute: KI, Belegprüfung und Prüfwert nutzen denselben Text; ohne Absätze wird dieselbe Aussage gesperrt", async () => {
  const d = dokument(9109), item = itemAus(d);
  antwort = "Die Fraktion Beispielpartei fordert bis zum 30. Juni 2027 ein Förderprogramm über 120 Millionen Euro. Die Länder sollen 75 Prozent erstattet bekommen.";
  const mit = await route({ frisch: { items: [item] }, speicher: ablage([d]) });
  assert.equal(mit.text, antwort); assert.equal(auftraege.length, 1);
  const [q] = quellenImAuftrag();
  assert.equal(q.excerpt, AUSZUG); assert.equal(q.absaetze.length, 3);
  assert.equal(mit.grundlageHash, hash([q]), "Prüfwert gehört zum Text im Auftrag");
  assert.equal(mit.bueroQuellenbindung, entscheidung(item).bueroQuellenbindung, "Die Quellenbindung des Tagespakets bleibt gleich");
  assert.match(auftraege[0], /sprecher nennt, von wem sie stammen/u);
  const ohne = await route({ frisch: { items: [item] }, speicher: ablage([]) });
  assert.deepEqual([ohne.text, ohne.fallbackReason, quellenImAuftrag()[0].absaetze], ["", "lokale-formulierungspruefung", undefined]);
  assert.doesNotMatch(auftraege[0], /sprecher nennt/u);
  for (const erfunden of ["Die Fraktion fordert 120 Milliarden Euro.", "Die Länder sollen 120 Prozent bekommen.", "Der Bund zahlt bis zum 30. Juli 2027."]) {
    antwort = erfunden;
    assert.equal((await route({ frisch: { items: [item] }, speicher: ablage([d]) })).text, "", erfunden);
  }
});

test("Serverroute: Absätze aus der Browseranfrage zählen nicht, andere Quellen lösen kein Nachladen aus", async () => {
  const d = dokument(9110), item = itemAus(d), fremd = { url: d.url, absaetze: [{ abschnitt: "Forderung", sprecher: "x", text: "Es sind 999 Millionen Euro." }] };
  antwort = "Es sind 999 Millionen Euro.";
  const r = await route({ frisch: { items: [item] }, speicher: ablage([]), body: { grundlage: fremd } });
  assert.equal(r.text, ""); assert.ok(!auftraege[0].includes("999"));
  const presse = { ...itemAus(d), sources: [{ ...item.sources[0], url: "https://example.test/meldung" }], buero: { ...item.buero, url: "https://example.test/meldung" } }, s = ablage([d]);
  antwort = "In den Städten fehlen Brunnen.";
  assert.equal((await route({ frisch: { items: [presse] }, speicher: s })).text, antwort);
  assert.deepEqual(s.gelesen, []); assert.equal(quellenImAuftrag()[0].absaetze, undefined);
});

(async () => {
  let gruen = 0;
  for (const [name, fn] of tests) {
    try { await fn(); gruen += 1; console.log(`PASS ${name}`); }
    catch (error) { process.exitCode = 1; console.error(`FAIL ${name}: ${error.stack}`); }
  }
  console.log(`${gruen} von ${tests.length} bestanden`);
})();
