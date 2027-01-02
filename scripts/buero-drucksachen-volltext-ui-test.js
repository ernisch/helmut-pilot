"use strict";

// Ganze Drucksache statt der ersten 3.000 Zeichen: Abruf, Gliederung, Auswahl, Fundstelle und Belegprüfung.
// Echte Module, echte Serverroute, echter Generator; DIP, KI und Ablage sind nachgebildet. Kein Netz, nur erfundene Inhalte.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const F = require("./fixtures/drucksachen-volltext");
const B = require("../lib/helmut/buero-grundlage");
const V = require("../lib/helmut/drucksache-volltext");
const G = require("../lib/helmut/drucksache-gliederung");
const P = require("../lib/helmut/buero-entwurfspruefung");
const DV = require("../lib/helmut/dip-volltext");
const Dip = require("../lib/helmut/dip-quellfelder");
const { ansicht } = require("../lib/helmut/buero-auswahl");
const { hash } = require("../lib/helmut/quellen-lektuerebeleg");

const NR = 9203, NUMMER = `21/${NR}`, AN = { HELMUT_DRUCKSACHEN_VOLLTEXT: "on", HELMUT_ANBIETER_STEUERUNG: "on", DIP_API_KEY: "nur-test" };
const url = nr => `https://dserver.bundestag.de/btd/21/${String(nr).padStart(5, "0").slice(0, 3)}/21${String(nr).padStart(5, "0")}.pdf`;
const buchstaben = t => (t.toLowerCase().match(/[\p{L}\p{N}]/gu) || []).join("");

function dokument(typ, text, { nr = NR, urheber = "Fraktion Beispielpartei" } = {}) {
  const ziel = url(nr), tag = "2026-12-18";
  const felder = Dip.neu({ id: String(nr), titel: F.TITEL, drucksachetyp: typ, dokumentart: "Drucksache", datum: tag, ressort: null,
    urheber: [{ titel: urheber, bezeichnung: null, einbringer: false, rolle: null }] }, { id: String(nr), title: F.TITEL, url: ziel, date: tag, type: typ });
  // Gespeichert wird wie heute der Auszug des echten Auszugsbauers.
  const auszug = DV.auszugAus(text);
  return { id: "rd-" + hash(ziel), title: F.TITEL, summary: auszug.ok ? auszug.auszug : "", url: ziel, canonical_url: ziel, published_at: tag,
    document_type: typ, source_id: "dip", source_name: "DIP Bundestag", dip_quellfelder: felder };
}
const KURZTEXT = "In vielen Städten fehlen nach Ansicht der Fragesteller öffentliche Brunnen.";
const itemAus = d => ({ id: "item-a", vorgangId: "vg-a", knowledgeObjectId: "ko-vg-a", title: d.title, displayTitle: d.title, decision: "Beobachten", finalScore: 50,
  sources: [{ url: d.url, title: d.title, name: d.source_name, linkType: "direct", publishedAt: d.published_at, summary: d.summary,
    dipDokumentbeleg: { documentId: d.id, quellfelderHash: d.dip_quellfelder.hash, url: d.url } }],
  buero: { version: 2, url: d.url, text: KURZTEXT, grund: "Erfundener Anlass.", rang: null, gewicht: 1, ausschuesse: [] } });
const ablage = docs => ({ getRawDocumentsByIds: async ids => docs.filter(d => ids.includes(d.id)), artikelkontextSpeicher: () => ({ lesen: async () => null }) });

const ANFRAGE_NR = Number(F.ANFRAGE_NR.split("/")[1]);
const anfrageTreffer = (text, mehr = {}) => [{ id: "8800", dokumentnummer: F.ANFRAGE_NR, drucksachetyp: "Kleine Anfrage", fundstelle: { pdf_url: url(ANFRAGE_NR) }, text, ...mehr }];
// Der zweite Abruf holt die beantwortete Anfrage über ihre Nummer.
function dip(antwort, { tagErlaubt = true, tagPruefbar = true, anfrage = anfrageTreffer(LANG.anfrage.text) } = {}) {
  const u = { abrufe: [], gebucht: [], gemeldet: [] };
  u.fetch = async (adresse, optionen) => {
    u.abrufe.push({ adresse: String(adresse), optionen });
    const wert = new URL(String(adresse)).searchParams.has("f.dokumentnummer") ? anfrage : antwort;
    const a = typeof wert === "function" ? await wert(optionen) : wert;
    return a instanceof Response ? a : new Response(JSON.stringify({ numFound: 1, cursor: "", documents: a }), { headers: { "content-type": "application/json" } });
  };
  u.deps = { reserviere: async o => { u.gebucht.push(o); return o.schluessel === V.TAGESSCHLUESSEL ? { verfuegbar: tagPruefbar, erlaubt: tagErlaubt } : { verfuegbar: true, erlaubt: true }; },
    melde: async o => { u.gemeldet.push(o); return { verfuegbar: true }; } };
  return u;
}
const treffer = (text, mehr = {}) => [{ id: String(NR), dokumentnummer: NUMMER, fundstelle: { pdf_url: url(NR) }, text, ...mehr }];
const volltext = u => ({ aktiv: V.aktiv, gliederung: o => V.gliederung({ ...o, fetch: u.fetch, deps: u.deps, zeitMs: 200 }) });
const gliederung = (typ, text, anfrage = typ === "Antwort" ? LANG.anfrage : null) => G.gliedere({ nummer: NUMMER, felder: dokument(typ, text, typ === "Antwort" ? { urheber: "Bundesregierung" } : {}).dip_quellfelder, text, anfrage });
const zuordnung = g => g.teile.filter(t => t.art === "antwort").map(t => G.fundstelle(NUMMER, t).replace(/^.*?auf (?:die )?Fragen? /u, ""));

const ROOT = path.join(__dirname, ".."), DATEI = path.join(ROOT, "lib/helmut/ai.js"), laden = createRequire(DATEI);
let antwort = "", auftraege = [];
const box = { process, console, URL, Buffer, Intl, module: { exports: {} },
  require: name => name === "./storage" ? { canSpendLlmForTenant: async () => ({ allowed: true }), recordLlmUsage: async () => ({}) } : laden(name),
  ki: prompt => { auftraege.push(prompt); return { text: antwort, rationale: "Test" }; } };
vm.createContext(box);
vm.runInContext(`${fs.readFileSync(DATEI, "utf8")}\nisAiEnabled=()=>true; requestJson=async p=>ki(p);`, box);
const serverText = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
const von = serverText.indexOf('  if (url.pathname === "/api/communication/generate"'), bis = serverText.indexOf('  if (url.pathname === "/api/learning/status"', von);
async function route(d, u, { env = AN, kanal = "rede", text }) {
  auftraege = []; antwort = text;
  const item = itemAus(d), frisch = { items: [item] }, [angezeigt] = ansicht(frisch, new Date());
  const s = { previewMode: false, politicianId: "mandat-a", op03Runtime: { currentSession: () => null }, authUser: null, kiKennzeichnung: { pruefwert: () => "x" }, accounts: { recordAudit: async () => {} }, console,
    require: name => name.endsWith("/buero-grundlage") ? { lade: e => B.lade({ ...e, storage: ablage([d]), env, volltext: volltext(u) }) } : require(path.join(ROOT, name)),
    allowRate: () => true, handleJson: (_a, _b, fn) => fn({ office: true, userInitiated: true, channel: kanal,
      decision: { vorgangId: angezeigt.vorgangId, knowledgeObjectId: angezeigt.knowledgeObjectId, bueroQuellenbindung: angezeigt.bueroQuellenbindung } }),
    activeProfile: async id => ({ id, parliamentType: "Bundestag", state: "Brandenburg" }), getInteractions: async () => [], buildLearningProfile: () => ({}),
    latestBriefingPayload: async () => ({ officeTopics: [angezeigt] }), buildV3Briefing: async () => frisch, generateCommunicationDraft: box.module.exports.generateCommunicationDraft };
  vm.createContext(s);
  return vm.runInContext(`(async function(request,response,url){${serverText.slice(von, bis)}})`, s)({ method: "POST" }, {}, { pathname: "/api/communication/generate" });
}
const quelle = () => JSON.parse(auftraege[0].split("\nKontext:\n")[1]).originalSources[0];
async function still(fn) {
  const warn = console.warn, meldungen = [];
  console.warn = (...t) => meldungen.push(t.join(" "));
  try { return { wert: await fn(), meldungen }; } finally { console.warn = warn; }
}

const LANG = F.langeAntwort(NUMMER), ANTWORT = dokument("Antwort", LANG.text, { urheber: "Bundesregierung" });
const STELLE = `BT-Drs. ${NUMMER}, Antwort auf Frage ${F.SCHLUESSEL}`;
const tests = [], test = (name, fn) => tests.push([name, fn]);

test("Nutzen: Die Zahl aus Antwort 41 steht weit hinter Zeichen 3.000 und trägt jetzt Rede und Anfrage", async () => {
  const ort = LANG.text.indexOf("1 874");
  assert.ok(LANG.seiten >= 38 && ort > 60000, `${LANG.seiten} Seiten, Stelle ${ort}`);
  assert.ok(!ANTWORT.summary.includes("1 874") && ANTWORT.summary.length <= 3000);
  const rede = "Nach Kenntnis der Bundesregierung waren zum 30. September 2026 insgesamt 1 874 geförderte Brunnen außer Betrieb. Häufigster Grund sind fehlende Mittel für die Wartung.";
  const alt = await route(ANTWORT, dip([]), { env: {}, text: rede });
  assert.deepEqual([alt.text, alt.fallbackReason, alt.grundlageHinweis], ["", "lokale-formulierungspruefung", undefined], "bisher unbelegt");
  V.leere();
  const u = dip(treffer(LANG.text)), neu = await route(ANTWORT, u, { text: rede });
  assert.equal(neu.text, rede);
  const seite = LANG.text.slice(0, ort).match(/ – (\d+) – /gu).at(-1).replace(/\D/gu, "");
  assert.equal(neu.grundlageHinweis, `Belegstellen für Zahlen, Daten und Zitate: ${STELLE}, Seite ${seite}. Tabellen des Dokuments sind nicht enthalten.`);
  const absaetze = quelle().absaetze;
  assert.ok(absaetze.some(a => a.abschnitt === "Frage 41" && a.sprecher === "Fragesteller") && absaetze.some(a => a.abschnitt === "Antwort auf Frage 41" && a.sprecher === "Bundesregierung"));
  assert.ok(absaetze.reduce((n, a) => n + a.text.length + 1, quelle().excerpt.length) <= B.MAX_ZEICHEN, "gleiche Obergrenze wie bisher");
  assert.equal(neu.grundlageHash, hash([quelle()]));
  const offen = n => `${n}. Welche Erkenntnisse hat die Bundesregierung über die Wartung der Brunnen in Ländern und Kommunen?`;
  const anfrage = `Viele geförderte Brunnen sind außer Betrieb.\n1. Wie viele der 1 874 Brunnen sind inzwischen wieder in Betrieb (${STELLE}, Seite ${seite})?\n${[2, 3, 4, 5].map(offen).join("\n")}`;
  const r = await route(ANTWORT, u, { kanal: "kleine_anfrage", text: anfrage });
  assert.equal(r.text, anfrage);
  assert.equal(u.abrufe.length, 2, "Antwort und Anfrage je einmal; zweiter Entwurf nutzt den geteilten Zwischenspeicher");
  assert.match(auftraege[0], /in Klammern die fundstelle/u);
});

test("Belegprüfung: Zahl erfunden, falsche Fundstelle, falsche Seite oder fremde Nummer werden nicht ausgegeben", async () => {
  V.leere();
  const u = dip(treffer(LANG.text));
  for (const text of ["Es sind 1 875 geförderte Brunnen außer Betrieb.", "Es sind 41 Brunnen außer Betrieb.",
    `Es sind 1 874 Brunnen außer Betrieb (BT-Drs. ${NUMMER}, Antwort auf Frage 33, Seite 21).`, `Es sind 1 874 Brunnen außer Betrieb (${STELLE}, Seite 99).`,
    "Es sind 1 874 Brunnen außer Betrieb (BT-Drs. 21/9999).", "In Hessen waren es 618 Tausend Euro."])
    assert.equal((await route(ANTWORT, u, { text })).text, "", text);
  const mitNummer = `Es sind 1 874 geförderte Brunnen außer Betrieb, so steht es in Bundestagsdrucksache ${NUMMER}.`;
  assert.equal((await route(ANTWORT, u, { text: mitNummer })).text, mitNummer);
});

test("Zahl und Fundstelle gehören zusammen, auch wenn die Fundstelle in einem eigenen Satz steht", () => {
  const belege = [{ title: "T", excerpt: "x", absaetze: [{ text: "Es sind 86 Brunnen.", fundstelle: "BT-Drs. 21/1, Antwort auf Frage 4, Seite 2" }, { text: "Es sind 142 Brunnen.", fundstelle: "BT-Drs. 21/1, Antwort auf Frage 4, Seite 27" }] }];
  const ok = text => Boolean(P.pruefe({ kanal: "rede", text, belege }));
  assert.ok(ok("Es sind 86 Brunnen (BT-Drs. 21/1, Antwort auf Frage 4, Seite 2)."));
  assert.ok(ok("Es sind 142 Brunnen (BT-Drs. 21/1, Antwort auf Frage 4, Seite 27)."));
  assert.ok(!ok("Es sind 86 Brunnen (BT-Drs. 21/1, Antwort auf Frage 4, Seite 27)."));
  assert.ok(!ok("Es sind 86 Brunnen. (BT-Drs. 21/1, Antwort auf Frage 4, Seite 27)"));
  assert.ok(!ok("Es sind 27 Brunnen."), "Die Seitenzahl belegt keine Menge");
});

test("Antwort mit 60 Fragen: jede Antwort bei ihrer Frage, gemeinsame Antworten, Unterfragen, Seiten, keine Tabellenzahl", () => {
  const g = gliederung("Antwort", LANG.text), antworten = g.teile.filter(t => t.art === "antwort"), zu = nr => antworten.find(t => t.ziffern.includes(nr));
  assert.equal(g.seiten, LANG.seiten);
  assert.deepEqual(g.teile.filter(t => t.art === "frage" && /^\d+$/u.test(t.ziffern[0])).map(t => Number(t.ziffern[0])), Array.from({ length: 60 }, (_, i) => i + 1));
  assert.deepEqual(zu("12").ziffern, ["12", "13"]); assert.match(zu("13").text, /142 Brunnen/u);
  assert.match(zu("33").text, /^\s*Hierzu liegen der Bundesregierung keine Erkenntnisse vor\.\s*$/u);
  assert.match(zu("33b").text, /2 350 Euro/u); assert.match(zu("33b").zu[0].text, /jährlichen Betriebskosten/u);
  assert.match(zu("31").text, /Bereich Wartung/u, "Listenpunkt „31.“ in Antwort 30 ist keine Frage");
  for (const n of [5, 17, 31, 59]) assert.ok(!/\?/u.test(zu(String(n)).text), `Antwort ${n} enthält keine Frage`);
  const { absaetze, tabelle } = B.waehleAbschnitte({ gliederung: g, kanal: "rede", profil: { state: "Brandenburg" } });
  assert.equal(tabelle, true);
  const alles = absaetze.map(a => a.text).join(" ");
  assert.doesNotMatch(alles, /1 310|905|Tabelle 1/u); assert.match(alles, /In Brandenburg wurden 86 Brunnen/u);
  const seiten = LANG.text.split(/\n(?=Drucksache 21\/\d+ – |Deutscher Bundestag – )/u).map(buchstaben);
  // Ein Satz, der auf mehreren Seiten steht, bekommt keine Seite. Jede genannte Seite stimmt.
  const mitSeite = absaetze.filter(a => /Seite \d+$/u.test(a.fundstelle));
  assert.ok(mitSeite.length >= absaetze.length / 2, `${mitSeite.length} von ${absaetze.length}`);
  for (const a of mitSeite) {
    const nr = Number(/Seite (\d+)$/u.exec(a.fundstelle)[1]);
    assert.ok(`${seiten[nr - 1]}${seiten[nr] || ""}`.includes(buchstaben(a.text).slice(0, 15)), a.fundstelle);
  }
  for (const a of absaetze.filter(x => x.abschnitt.startsWith("Antwort"))) for (const nr of a.abschnitt.match(/\d+[a-z]?/gu))
    assert.ok(absaetze.some(f => f.abschnitt === `Frage ${nr}`), `Frage zu ${a.abschnitt} fehlt`);
});

test("Kurzer Antrag: Forderungen einzeln mit Nummer, obwohl sie hinter dem gespeicherten Anfang liegen", () => {
  const t = F.kurzerAntrag(NUMMER).text, d = dokument("Antrag", t);
  assert.ok(!d.summary.includes("310 Kommunen") && t.indexOf("310 Kommunen") > 2900);
  const { absaetze } = B.waehleAbschnitte({ gliederung: gliederung("Antrag", t) }), finde = s => absaetze.find(a => a.abschnitt === s);
  assert.equal(finde("Forderung 1").text, "bis zum 30. Juni 2027 ein Förderprogramm über 120 Millionen Euro vorzulegen;");
  assert.match(finde("Forderung 2").text, /Satz 2 Nummer 3\. der bisherigen Richtlinie zu streichen;$/u);
  assert.equal(finde("Forderung 3").fundstelle, `BT-Drs. ${NUMMER}, Forderung 3, Seite 2`);
  assert.match(finde("Begründung").text, /310 Kommunen/u);
  assert.ok(absaetze.every(a => a.sprecher === "Fraktion Beispielpartei" && !/Muster|Vorsitz/u.test(a.text)));
});

test("Gesetzentwurf und Kleine Anfrage: Regelung, Begründung und Fragen mit Fundstelle; Bundesrat spricht nicht für die Regierung", () => {
  const t = F.gesetzentwurf(NUMMER).text, { absaetze } = B.waehleAbschnitte({ gliederung: gliederung("Gesetzentwurf", t) }), finde = s => absaetze.find(a => a.abschnitt === s);
  assert.ok(t.indexOf("Der Bund trägt 60 Prozent") > 3000);
  assert.match(finde("Artikel 1 § 2").text, /^Der Bund trägt 60 Prozent der Baukosten/u);
  assert.match(finde("Artikel 2").text, /tritt am 1\. Januar 2028 in Kraft/u);
  assert.match(finde("Kosten").text, /120 Millionen Euro/u); assert.match(finde("Erfüllungsaufwand").text, /3,4 Millionen/u);
  assert.match(finde("Begründung zu Artikel 1 § 2").text, /finanzschwacher Gemeinden/u);
  assert.ok(!absaetze.some(a => /90 Prozent/u.test(a.text)));
  const k = B.waehleAbschnitte({ gliederung: gliederung("Kleine Anfrage", F.kleineAnfrage(NUMMER).text) }).absaetze;
  assert.deepEqual(k.filter(a => a.abschnitt.startsWith("Frage")).map(a => a.text), ["Wie viele Brunnen wurden seit 2020 gebaut?", "Welche Mittel sind für den Betrieb bis 2029 eingeplant?"]);
});

test("Gesperrte Überschriften, fehlende Seitenköpfe und Köpfe am Seitenende: gelesen wird, geraten wird nicht", () => {
  const gesperrt = LANG.text.replace("Vorbemerkung der Bundesregierung", "V o r b e m e r k u n g  d e r  B u n d e s r e g i e r u n g");
  assert.equal(gliederung("Antwort", gesperrt).teile.find(t => t.abschnitt === "Vorbemerkung der Bundesregierung").sprecher, "Bundesregierung");
  const luecke = gliederung("Antwort", LANG.text.replace(/^Drucksache 21\/\d+ – 8 – .*$/mu, ""));
  assert.equal(luecke.ok, true); assert.equal(luecke.seiten, null);
  assert.ok(B.waehleAbschnitte({ gliederung: luecke }).absaetze.every(a => !/Seite/u.test(a.fundstelle) && a.fundstelle.startsWith(`BT-Drs. ${NUMMER}, `)));
  const seiten = LANG.text.split(/\n(?=Drucksache 21\/\d+ – |Deutscher Bundestag – )/u).map((s, i) => { const z = s.split("\n"), k = z.splice(0, i ? 1 : 2); return [...z, ...k].join("\n"); });
  assert.equal(gliederung("Antwort", seiten.join("\n")).seiten, null);
});

test("Rückfall: Jede Störung nutzt den heutigen Auszug und sagt es; kein Geheimnis im Protokoll", async () => {
  const satz = "In vielen Städten fehlen nach Ansicht der Fragesteller öffentliche Brunnen.", HINWEIS = "Grundlage war nur ein Auszug der Drucksache, nicht das ganze Dokument.";
  const heute = await route(ANTWORT, dip([]), { env: {}, text: satz }), heuteQuelle = JSON.stringify(quelle()), heuteAuftrag = auftraege[0];
  assert.equal(heute.text, satz);
  const faelle = [["abruf-fehlgeschlagen", () => { throw Error("https://geheim.example/?key=nur-test"); }], ["abruf-status", () => new Response("x", { status: 503 })],
    ["abruf-antworttyp", () => new Response("<html>", { headers: { "content-type": "text/html" } })], ["abruf-antwort", () => new Response("{", { headers: { "content-type": "application/json" } })],
    ["abruf-zeit", o => new Promise((_, nein) => o.signal.addEventListener("abort", () => nein(Error("x"))))], ["text-anderer-drucksache", []], ["text-anderer-drucksache", treffer(LANG.text, { dokumentnummer: "21/1" })],
    ["text-anderer-drucksache", treffer(LANG.text, { fundstelle: { pdf_url: url(1) } })], ["text-anderer-drucksache", treffer(F.langeAntwort("21/7777").text)],
    ["text-leer-oder-gescannt", treffer("")], ["text-leer-oder-gescannt", treffer(" \n 1 2 3 \n")], ["text-beschaedigt", treffer(F.kaputt(NUMMER))],
    ["dokument-zu-gross", treffer("Ein Satz. ".repeat(V.MAX_ZEICHEN / 10 + 1))], ["dokument-zu-gross", () => new Response("x".repeat(V.MAX_BYTES + 1), { headers: { "content-type": "application/json" } })]];
  for (const [grund, a] of faelle) {
    V.leere();
    const { wert, meldungen } = await still(() => route(ANTWORT, dip(a), { text: satz }));
    assert.deepEqual([wert.text, wert.grundlageHinweis], [satz, HINWEIS], grund);
    assert.equal(JSON.stringify(quelle()), heuteQuelle, grund); assert.equal(auftraege[0], heuteAuftrag, `${grund}: gleicher Auftrag an die KI`);
    assert.deepEqual(meldungen, [`[buero-grundlage] Nur Auszug: ${grund}`]);
  }
  for (const env of [{ ...AN, DIP_API_KEY: "" }, { ...AN, HELMUT_ANBIETER_STEUERUNG: "" }]) {
    V.leere(); const u = dip(treffer(LANG.text));
    assert.equal((await still(() => route(ANTWORT, u, { env, text: satz }))).wert.grundlageHinweis, HINWEIS); assert.equal(u.abrufe.length, 0);
  }
});

test("Grenzen: Tagesgrenze für alle Mandate, geteilter Abruf, Fehler werden gemerkt, kein Mandat im Abruf", async () => {
  const hole = (u, mehr = {}) => V.gliederung({ dokument: ANTWORT, env: AN, fetch: u.fetch, deps: u.deps, ...mehr });
  V.leere();
  const u = dip(treffer(LANG.text)), [a, b] = await Promise.all([hole(u), hole(u)]);
  assert.equal(a, b); assert.equal(a.ok, true); assert.equal(u.abrufe.length, 2);
  assert.equal(u.abrufe[0].adresse, `https://search.dip.bundestag.de/api/v1/drucksache-text?f.id=${NR}&format=json`);
  assert.equal(u.abrufe[1].adresse, "https://search.dip.bundestag.de/api/v1/drucksache-text?f.wahlperiode=21&f.dokumentnummer=21%2F8800&format=json");
  assert.equal(u.abrufe[0].optionen.headers.Authorization, "ApiKey nur-test");
  assert.deepEqual(u.gebucht.map(g => [g.schluessel, g.grenzeTag]), [1, 2].flatMap(() => [[V.TAGESSCHLUESSEL, V.ABRUFE_TAG], ["quelle|search.dip.bundestag.de|volltext", 0]]), "zwei Abrufe zählen zweimal");
  assert.ok(!/mandat/iu.test(JSON.stringify([u.gebucht, u.abrufe])));
  for (const [grenze, grund] of [[{ tagErlaubt: false }, "tagesgrenze-erreicht"], [{ tagPruefbar: false }, "tagesgrenze-nicht-pruefbar"]]) {
    V.leere(); const zu = dip(treffer(LANG.text), grenze);
    assert.deepEqual(await hole(zu), { ok: false, grund }); assert.equal(zu.abrufe.length, 0);
    assert.equal((await hole(dip(treffer(LANG.text)))).ok, true, "Am nächsten Tag geht es ohne Wartefrist weiter");
  }
  V.leere();
  let uhr = 1000;
  const defekt = dip([]); await hole(defekt, { now: () => uhr }); await hole(defekt, { now: () => uhr });
  assert.equal(defekt.abrufe.length, 1); uhr += 31 * 60000; await hole(defekt, { now: () => uhr }); assert.equal(defekt.abrufe.length, 2);
});

const eindeutig = (bau, erwartet, pruefe) => test(`Nachgebildete echte Antwort „${bau}“: jede Antwort bei ihrer Frage, sonst Auszug`, () => {
  for (const kopf of ["anfang", "ende"]) {
    const d = F[bau](NUMMER, { kopf }), g = gliederung("Antwort", d.text, d.anfrage);
    assert.equal(g.ok, true, g.grund); assert.deepEqual(zuordnung(g), erwartet);
    assert.equal(g.seiten, kopf === "anfang" ? d.seiten : null, "Köpfe am Seitenende: keine Seitenzahl statt einer falschen");
    const zu = nr => g.teile.find(t => t.art === "antwort" && t.ziffern.includes(nr)), { absaetze } = B.waehleAbschnitte({ gliederung: g, kanal: "rede" });
    pruefe(zu, absaetze);
    for (const t of g.teile.filter(x => x.art === "antwort")) assert.doesNotMatch(t.text, /\?/u);
    assert.ok(absaetze.every(a => a.abschnitt.startsWith("Antwort") === (a.sprecher === "Bundesregierung") || a.abschnitt.startsWith("Vorbemerkung")));
  }
  // Fehlt der Wortlaut der Anfrage oder weicht er ab, wird nichts zugeordnet.
  const d = F[bau](NUMMER);
  for (const [anfrage, grund] of [[null, "anfrage-nicht-zugeordnet"], [{ ...d.anfrage, nummer: "21/1" }, "anfrage-nicht-zugeordnet"],
    [{ ...d.anfrage, text: d.anfrage.text.replace(/\n2\. (\p{L}+)/u, "\n2. $1 andere") }, "fragen-und-antworten-nicht-eindeutig"]]) assert.deepEqual(gliederung("Antwort", d.text, anfrage), { ok: false, grund });
});
const reihe = (von, bis) => Array.from({ length: bis - von + 1 }, (_, i) => String(von + i));
eindeutig("berichtImFragetext", [...reihe(1, 4), "5 bis 10", ...reihe(11, 14)], zu => {
  assert.match(zu("13").text, /^\s*Für den Bauabschnitt 13 stehen 13 Millionen/u); assert.match(zu("10").text, /17 Sitzungen/u); assert.match(zu("10").zu.at(-1).text, /13\. Bericht des Fachausschusses/u);
});
eindeutig("vorgezogeneFrage", ["1 bis 8 und 16", ...reihe(9, 15), "17"], zu => {
  assert.match(zu("16").text, /^\s*Der Fördersatz stieg/u); assert.match(zu("15").text, /14\. Lebensjahr noch nicht vollendet hat\. Der Betrag liegt bei 924 Euro/u); assert.match(zu("1").zu[0].text, /entwickelt, und welche Erwägungen/u);
});
eindeutig("umgestellteFragen", ["1", "2", "3", "4", "4a", "4b", "5", "6", "7 und 9", "8", "10 und 17", ...reihe(11, 15), "16 und 16a", "16b", ...reihe(18, 23), "24a", "24b"], (zu, absaetze) => {
  assert.match(zu("17").text, /71 Millionen/u); assert.match(zu("8").text, /^\s*Eine Meldepflicht/u); assert.match(zu("4b").text, /^\s*Vergeben wurden 3 Vorhaben/u);
  assert.match(zu("4b").zu[0].text, /Voraussetzungen fehlen[\s\S]*§ 16 Abs\. 2\) wurden vergeben\?/u, "Unterfrage mit Abkürzungen bleibt ganz und steht mit ihrer Hauptfrage");
  assert.ok(absaetze.some(a => a.abschnitt === "Antwort auf Frage 4a"));
});

test("Im Zweifel das ganze Dokument als Auszug: zitierte Frage, Satz aus der Anfrage, falsche Ansage, doppelte Frage, Fußnote", () => {
  const bau = (r, mehr = []) => F.antwortAus(NUMMER, [{ f: "1. Wie viele Brunnen sind defekt? Die Angaben sollen nach § 16 Abs. 2, z. B. je Land, erfolgen." }, { r: "Gemeldet sind 86 defekte Brunnen in allen Ländern." }, { f: "2. Welche Mittel stehen bereit?" }, { r }, ...mehr]);
  const g = d => gliederung("Antwort", d.text, d.anfrage), gut = g(bau("Es stehen 20 Millionen Euro bereit."));
  assert.deepEqual(zuordnung(gut), ["1", "2"]);
  assert.match(gut.teile.find(t => t.art === "antwort").text, /^\s*Gemeldet sind 86/u, "Der Aussagesatz nach dem Fragezeichen gehört zur Frage");
  for (const [name, r, mehr] of [["Frage im Regierungstext", "Zur Frage „Wer zahlt die Wartung?“ liegen keine Angaben vor."], ["Satz der Fragesteller", VORBEMERKUNG_SATZ],
    ["Ansage nennt andere Fragen", "Die Fragen 2 und 3 werden gemeinsam beantwortet.\nEs stehen 20 Millionen Euro bereit."], ["Antwort fehlt", "Es stehen 20 Millionen Euro bereit.", [{ f: "3. Wer trägt die Kosten der Wartung?" }]],
    ["Fußnote mitten im Satz", "Es stehen 20 Millionen\n1 Vergleiche dazu die Angaben der Kommunen aus dem Vorjahr.\nEuro bereit."]])
    assert.deepEqual(g(bau(r, mehr)), { ok: false, grund: "fragen-und-antworten-nicht-eindeutig" }, name);
  const doppelt = bau("Es stehen 20 Millionen Euro bereit."), frage = "\n2. Welche Mittel stehen bereit?\n";
  assert.equal(g({ ...doppelt, text: doppelt.text.replace(frage, frage + "Siehe oben." + frage) }).ok, false, "Frage steht zweimal im Text");
});
const VORBEMERKUNG_SATZ = "Aus Sicht der Fragesteller ist der Zustand in Fallgruppe 1 seit Jahren unbefriedigend und nicht hinreichend untersucht.";

test("Anlagen gehören nie zu einer Antwort; leere Antworten, fremde Ansagen, Zusatzfragen und Zitate ergeben den Auszug", () => {
  const SATZ = "Nach Zählung der Verbände gelten 5 000 öffentliche Anlagen als gesperrt.", FRAGEN = ["1. Wie viele Brunnen sind defekt?", "2. Welche Mittel stellt der Bund für Brunnen bereit?"];
  const bau = (r1, r2, nach = []) => { const d = F.antwortAus(NUMMER, [{ f: FRAGEN[0] }, { r: r1 }, { f: FRAGEN[1] }, { r: r2 }, ...nach.map(r => ({ r }))], { vorbemerkung: SATZ }); return gliederung("Antwort", d.text, d.anfrage); };
  const A1 = "Gemeldet sind 86 defekte Brunnen in allen Ländern.", A2 = "Es stehen 20 Millionen Euro bereit.", ROT = { ok: false, grund: "fragen-und-antworten-nicht-eindeutig" };
  for (const kopf of ["Anlage", "Anlagen", "A n l a g e", "A n l a g e n", "Anlage 1", "Anlage 1: Gesperrte Brunnen", "Anlage 1 (zu Frage 1)", "Anlage zu Frage 1", "Anlage zur Kleinen Anfrage 21/8800", "Anlage 1 zur Antwort auf Frage 1", "Anlagen 1 bis 3", "Anlage Brunnen je Land", "Anhang", "Übersicht zu Frage 1"]) {
    const g = bau(A1, A2, [kopf, "Gemeldet wurden insgesamt 900 gesperrte Brunnen in Bayern."]);
    assert.equal(g.ok, true, kopf); assert.ok(!g.teile.some(t => /900/u.test(t.text)), kopf); assert.match(g.teile.at(-1).text, /20 Millionen/u);
    if (kopf !== "Übersicht zu Frage 1") assert.deepEqual(bau(`${A1}\n${kopf}\nGemeldet wurden insgesamt 900 gesperrte Brunnen in Bayern.`, A2), ROT, `${kopf} zwischen zwei Antworten`);
  }
  assert.deepEqual(bau(`${A1}\nÜbersicht zu Frage 2\nGemeldet wurden 900 Brunnen.`, A2), ROT); assert.deepEqual(bau(A1, "Es stehen 20 Millionen Euro\nAnlage 1\nbereit."), ROT, "Anlage mitten im Satz");
  for (const r of ["Gefördert werden auch die technischen\nAnlagen zur Aufbereitung in 86 Gemeinden.", "Die Zahlen sind der beigefügten\nAnlage zu entnehmen.", "Das Programm läuft.\nAnlagen werden nicht gesondert erfasst."]) assert.equal(bau(r, A2).ok, true, r);
  for (const [r1, name] of [["–", "leere Antwort"], ["Die Beantwortung erfolgt gemeinsam mit Frage 2.", "fremde Ansage"], [`Die Fragesteller schreiben: „${SATZ}“ ${A1}`, "Zitat mit Einleitung"], [`${SATZ}\n${A1}`, "erster Satz nach dem Titel"],
    ["Gemeldet sind 86\n* Angabe der Verbände: 5 000.\nBrunnen.", "Fußnote mit Stern"], ["Gemeldet sind 86¹\n¹ Angabe der Verbände: 5 000.\nBrunnen.", "hochgestellte Fußnote"], ["Gemeldet sind 86\n1 vgl. Angabe der Verbände: 5 000.\nBrunnen.", "Fußnote mit vgl."]])
    assert.deepEqual(bau(r1, A2), ROT, name);
  assert.deepEqual(bau(A1, A2, ["3. Bitte die 9 000 Beschwerden je Land auflisten.", "Eine Liste liegt nicht vor."]), ROT, "Zusatzfrage ohne Fragezeichen");
  const d = F.antwortAus(NUMMER, [{ f: FRAGEN[0] }, { f: FRAGEN[1] }, { r: "Aufgrund des Sachzusammenhangs werden die Fragen 1 und 2 gemeinsam beantwortet." }, { r: A2 }]);
  assert.deepEqual(zuordnung(gliederung("Antwort", d.text, d.anfrage)), ["1 und 2"]);
});

test("Ministerien und Kabinett zählen als Regierung; eine Verneinung gilt nur für ihren eigenen Satzteil", () => {
  const A = "BT-Drs. 21/9001, ", texte = ["Die Bundesregierung plant nicht, Mittel für Brunnen in Gemeinden zu kürzen.", "Auf Großstädte entfallen keine Mittel, 54 Prozent der Bewilligungen entfallen auf kleine Gemeinden.",
    "Die Förderung wurde verlängert, da die Mittel bisher nicht ausgeschöpft wurden.", "Es ist nicht vorgesehen, 20 Millionen Euro für Brunnen in Gemeinden einzusparen.", "Die Fragesteller gehen von 7 000 gesperrten Brunnen aus. Das trifft nicht zu.",
    "Die Bundesregierung setzt sich dafür ein, Haushalte mit geringem Einkommen bei der Sanierung zu entlasten.", "Der Abschlussbericht liegt noch nicht vor."];
  const absaetze = [{ sprecher: "Fragesteller", text: "Nach Angaben der Verbände sind 5 000 Anlagen gesperrt.", fundstelle: A + "Vorbemerkung der Fragesteller" }, ...texte.map((text, i) => ({ sprecher: "Bundesregierung", text, fundstelle: `${A}Antwort auf Frage ${i + 1}` }))];
  const ok = (text, nr) => Boolean(P.pruefe({ kanal: "rede", text: `${text}${nr ? ` (${A}Antwort auf Frage ${nr})` : ""}.`, belege: [{ title: "Brunnen", excerpt: "x", absaetze }] }));
  for (const wer of ["Laut Kabinett sind", "Laut Bundesministerium für Umwelt sind", "Nach Angaben des Finanzministeriums sind", "Das BMAS zählt", "Das Ministerium nennt", "Die Bundesumweltministerin nennt", "Der Bundeskanzler nennt", "Die Staatssekretärin nennt", "Der Bund zählt"])
    assert.equal(ok(`${wer} 5 000 Anlagen gesperrt`), false, wer);
  for (const [text, nr] of [["Die Bundesregierung plant, Mittel für Brunnen in Gemeinden zu kürzen", 1], ["54 Prozent der Bewilligungen entfallen nicht auf kleine Gemeinden", 2], ["54 Prozent der Mittel entfallen auf Großstädte", 2], ["Die Mittel wurden bisher ausgeschöpft", 3], ["Die Förderung wurde nicht verlängert", 3],
    ["20 Millionen Euro für Brunnen in Gemeinden werden eingespart", 4], ["Es sind 7 000 Brunnen gesperrt", 5], ["Die Bundesregierung setzt sich nicht dafür ein, Haushalte mit geringem Einkommen bei der Sanierung zu entlasten"]]) assert.equal(ok(text, nr), false, text);
  for (const [text, nr] of [["Die Bundesregierung plant nicht, Mittel für Brunnen in Gemeinden zu kürzen", 1], ["54 Prozent der Bewilligungen entfallen auf kleine Gemeinden", 2], ["Die Förderung wurde verlängert", 3], ["Der Abschlussbericht fehlt", 7], ["Nach Angaben der Verbände sind 5 000 Anlagen gesperrt"],
    ["Die Bundesregierung darf die Gemeinden bei der Sanierung nicht allein lassen"]]) assert.equal(ok(text, nr), true, text);
});

test("Urheber, Verneinung und beide Zitierweisen: Was der Entwurf zuschreibt, muss genau dort stehen", () => {
  const A = "BT-Drs. 21/9001, ", absaetze = [["Fragesteller", "Nach Angaben der Verbände sind 5 000 Brunnen gesperrt.", "Vorbemerkung der Fragesteller"], ["Fragesteller", "Wie viele Brunnen sind defekt?", "Frage 1"],
    ["Bundesregierung", "Der Bundesregierung liegen keine Zahlen vor. Sie plant keine Kürzung der Mittel.", "Antwort auf Frage 1"], ["Bundesregierung", "Der Bund stellt 20 Millionen Euro bereit.", "Antwort auf Frage 2"]]
    .map(([sprecher, text, stelle]) => ({ sprecher, text, fundstelle: A + stelle }));
  const ok = (text, mit = { absaetze }) => Boolean(P.pruefe({ kanal: "rede", text, belege: [{ title: "Trinkwasserbrunnen", excerpt: absaetze.map(a => a.text).join(" "), ...mit }] }));
  const bereit = ort => `Der Bund stellt 20 Millionen Euro bereit (${ort}).`;
  for (const text of ["Nach Angaben der Bundesregierung sind 5 000 Brunnen gesperrt.", `Nach Angaben der Bundesregierung sind 5 000 Brunnen gesperrt (${A}Vorbemerkung der Fragesteller).`, "Die Bundesregierung nennt 5 000 gesperrte Brunnen (BT-Drs. 21/9001).",
    "Die Bundesregierung hat geantwortet. Sie nennt 5 000 gesperrte Brunnen.", "Die Fragesteller sprechen von 20 Millionen Euro.", "Die Bundesregierung hält die Brunnen nach Angaben der Verbände für gesperrt.", "Die Bundesregierung plant eine Kürzung der Mittel.",
    `Die Bundesregierung plant eine Kürzung der Mittel (${A}Antwort auf Frage 1).`, `Der Bundesregierung liegen Zahlen vor (${A}Antwort auf Frage 1).`, `Der Bund stellt keine 20 Millionen Euro bereit (${A}Antwort auf Frage 2).`,
    ...["Antwort auf Frage 1 der BT-Drs. 21/9001", "BT-Drs. 21/9001, Antwort zu Frage 1", "Antwort der Bundesregierung auf Frage 1, Bundestagsdrucksache 21/9001", "Antwort auf Frage 1", "BT-Drs. 21/9001, S. 9", "BT-Drs. 21/9001, Artikel 1", "BT-Drs. 21/9999"].map(bereit)])
    assert.equal(ok(text), false, text);
  for (const text of ["Nach Angaben der Verbände sind 5 000 Brunnen gesperrt.", "Die Bundesregierung hat keine Zahlen dazu, wie viele Brunnen defekt sind.", `Nach Angaben der Verbände sind 5 000 Brunnen gesperrt (${A}Vorbemerkung der Fragesteller).`, "Die Bundesregierung plant keine Kürzung der Mittel.",
    `Die Bundesregierung plant keine Kürzung der Mittel (${A}Antwort auf Frage 1).`, "In der Antwort auf Frage 2 nennt die Bundesregierung 20 Millionen Euro.",
    ...["Antwort auf Frage 2 der BT-Drs. 21/9001", "BT-Drs. 21/9001, Antwort zu Frage 2", "BT-Drs. 21/9001", `${A}Antwort auf Frage 2`].map(bereit)]) assert.equal(ok(text), true, text);
  assert.equal(ok("Nach Angaben der Bundesregierung sind 5 000 Brunnen gesperrt.", {}), true, "ohne Fundstellen prüft Helmut wie bisher");
});

test("Zweiter Abruf, Frist und Speicher: fehlende Anfrage ergibt den Auszug, eine hängende Reservierung endet, alte Dokumente weichen", async () => {
  const hole = (u, mehr = {}) => V.gliederung({ dokument: ANTWORT, env: AN, fetch: u.fetch, deps: u.deps, zeitMs: 200, ...mehr });
  for (const [grund, anfrage] of [["text-anderer-drucksache", []], ["text-anderer-drucksache", anfrageTreffer(LANG.anfrage.text, { drucksachetyp: "Antrag" })], ["text-anderer-drucksache", anfrageTreffer(LANG.anfrage.text, { dokumentnummer: "21/1" })],
    ["text-anderer-drucksache", [...anfrageTreffer(LANG.anfrage.text), ...anfrageTreffer(LANG.anfrage.text)]], ["text-leer-oder-gescannt", anfrageTreffer("")], ["abruf-status", () => new Response("x", { status: 503 })],
    ["abruf-zeit", o => new Promise((_, nein) => o.signal.addEventListener("abort", () => nein(Error("x"))))]]) { V.leere(); assert.deepEqual(await hole(dip(treffer(LANG.text), { anfrage })), { ok: false, grund }); }
  for (const schluessel of [V.TAGESSCHLUESSEL, "quelle|search.dip.bundestag.de|volltext"]) {
    V.leere(); const u = dip(treffer(LANG.text)), vorher = u.deps.reserviere, ab = performance.now();
    u.deps.reserviere = o => o.schluessel === schluessel ? new Promise(() => {}) : vorher(o);
    assert.deepEqual(await hole(u), { ok: false, grund: "abruf-zeit" }); assert.ok(performance.now() - ab < 1500); assert.equal(u.abrufe.length, 0);
  }
  V.leere();
  const langsam = dip(treffer(LANG.text)), sofort = langsam.fetch;
  langsam.fetch = async (...a) => { await new Promise(r => setTimeout(r, 130)); return sofort(...a); };
  assert.deepEqual(await hole(langsam), { ok: false, grund: "abruf-zeit" }, "Die Frist gilt für beide Abrufe zusammen");
  // Große Dokumente: Der Speicher behält nur die neuesten.
  V.leere();
  const lang = F.kurzerAntrag(NUMMER).text.replace("Im Sommer 2026", `${"Die Kommunen melden Bedarf an Brunnen. ".repeat(36000)}Im Sommer 2026`), gross = dokument("Antrag", lang);
  const andere = nr => dokument("Antrag", lang, { nr }), abruf = nr => { const u = dip([{ id: String(nr), dokumentnummer: `21/${nr}`, fundstelle: { pdf_url: url(nr) }, text: lang.replaceAll(NUMMER, `21/${nr}`) }]); return hole(u, { dokument: andere(nr), zeitMs: 5000 }).then(r => [r.ok, u.abrufe.length]); };
  assert.ok(gross.url && lang.length > 1300000);
  for (let nr = 9300; nr < 9318; nr++) assert.deepEqual(await abruf(nr), [true, 1]);
  assert.deepEqual(await abruf(9317), [true, 0], "neuestes liegt noch im Speicher"); assert.deepEqual(await abruf(9300), [true, 1], "ältestes ist gewichen");
  assert.ok(V.belegt() <= V.MAX_SPEICHER, String(V.belegt()));
  V.leere();
});

test("Schalter aus: kein Abruf, gleicher Auftrag, gleiche Antwort; nur „on“ schaltet ein", async () => {
  const u = dip(treffer(LANG.text));
  for (const wert of [undefined, "", "off", "1", "true"]) {
    V.leere();
    const r = await route(ANTWORT, u, { env: { ...AN, HELMUT_DRUCKSACHEN_VOLLTEXT: wert }, text: "In vielen Städten fehlen öffentliche Brunnen." });
    assert.ok(!("grundlageHinweis" in r)); assert.ok(!auftraege[0].includes("fundstelle"));
  }
  assert.equal(u.abrufe.length + u.gebucht.length, 0);
  assert.equal(V.aktiv({ HELMUT_DRUCKSACHEN_VOLLTEXT: " ON " }), true);
});

test("Laufzeit: 1,5 Millionen Zeichen und ungünstiger Text blockieren den Server nicht", () => {
  const gross = F.langeAntwort(NUMMER, { fragen: 300, saetze: 32 }), riesig = gross.text, kopf = F.langeAntwort(NUMMER, { fragen: 3 }).text.slice(0, 900);
  for (const text of [riesig, "1. Frage ".repeat(60000), `${kopf}${Array.from({ length: 60000 }, (_, i) => `\n${i % 999 + 1}. Punkt ${i};`).join("")}`, `${kopf}\n${"Vertrieb: ".repeat(100000)}`, `${kopf}\n${"Gesamtherstellung: H. ".repeat(50000)}`, `${LANG.text.slice(0, 3000)}${"a) b? ".repeat(60000)}`, `${LANG.text.slice(0, 3000)}${" \n".repeat(200000)}x`]) {
    const ab = performance.now(), g = gliederung("Antwort", text, text === riesig ? gross.anfrage : undefined);
    for (const x of [g, gliederung("Antrag", text), gliederung("Kleine Anfrage", text)]) if (x.ok) B.waehleAbschnitte({ gliederung: x, kanal: "rede" });
    const ms = performance.now() - ab;
    if (text === riesig) assert.ok(g.ok && text.length > 1200000, `${text.length} ${g.grund}`);
    assert.ok(ms < 3000, `${text.length} Zeichen: ${Math.round(ms)} ms`);
  }
});

test("Oberfläche: eine Zeile am Entwurf, nur wenn der Server einen Hinweis liefert", () => {
  const client = fs.readFileSync(path.join(ROOT, "client.js"), "utf8");
  assert.match(client, /\$\{grundlageHinweis \? `\n\s+<p class="buero-detail-linecheck">\$\{escapeHtml\(grundlageHinweis\)\}<\/p>` : ""\}/u);
  assert.match(client, /\.\.\.\(result\.grundlageHinweis \? \{ grundlageHinweis: /u);
});

(async () => {
  let gruen = 0;
  for (const [name, fn] of tests) {
    try { await fn(); gruen += 1; console.log(`PASS ${name}`); }
    catch (error) { process.exitCode = 1; console.error(`FAIL ${name}: ${error.stack}`); }
  }
  console.log(`${gruen} von ${tests.length} bestanden`);
})();
