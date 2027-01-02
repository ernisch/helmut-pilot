"use strict";

// Nachstellung vom 02.01.2027: ruhiger Samstag ohne Tagesanlass, in der Lage stehen belegte Vorgänge, das Büro war leer.
// Echter Briefingvertrag, echte Ausgabe, echte Serverroute, echte App, nachgebildete KI. Kein Netz, nur erfundene Inhalte.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const Dip = require("../lib/helmut/dip-quellfelder");
const { toBriefingContractV3 } = require("../lib/helmut/briefingContract");
const { briefingsAusgabe } = require("../lib/helmut/briefing-sachbelege");
const { ansicht } = require("../lib/helmut/buero-auswahl");
const { hash } = require("../lib/helmut/quellen-lektuerebeleg");

const SAMSTAG = new Date("2027-01-02T09:00:00Z");
const ROOT = path.join(__dirname, "..");
const profil = { id: "mandat-a", fullName: "Alex Beispiel", party: "Beispielpartei", parliamentType: "Bundestag",
  committees: ["Arbeit und Soziales"], topics: ["Gesundheit"], focusTopics: ["Gesundheit"], updatedAt: "2026-12-01T08:00:00Z" };

function drucksache(nr, typ, titel, inhalt, tag = "2026-12-21") {
  const url = `https://dserver.bundestag.de/btd/21/0${String(nr).slice(0, 2)}/210${nr}.pdf`;
  const felder = Dip.neu({ id: String(nr), titel, drucksachetyp: typ, dokumentart: "Drucksache", datum: tag, ressort: null,
    urheber: [{ titel: "Fraktion Beispielpartei", bezeichnung: null, einbringer: false, rolle: null }] }, { id: String(nr), title: titel, url, date: tag, type: typ });
  assert.ok(felder);
  return { id: "rd-" + hash(url), title: titel, url, canonical_url: url, published_at: `${tag}T00:00:00.000Z`, document_type: typ,
    source_id: "dip", source_name: "DIP Bundestag", source_type: "official", link_type: "direct", dip_quellfelder: felder,
    summary: `Deutscher Bundestag Drucksache 21/${nr} 21. Wahlperiode ${tag.split("-").reverse().join(".")} ${typ} der Fraktion Beispielpartei ${titel} ${inhalt}` };
}
const GESETZ = drucksache(9301, "Gesetzentwurf", "Entwurf eines Gesetzes zur Änderung bestimmter arbeitsrechtlicher Vorschriften",
  "A. Problem und Ziel Viele Betriebe melden 1 200 offene Verfahren zum Arbeitsrecht. Die wirtschaftliche Lage ist seit Jahren von mehreren Krisen geprägt. "
  + "B. Lösung Der Entwurf ordnet die Regeln im Arbeitsrecht neu und verkürzt die Verfahren. C. Alternativen Keine.");
const ANFRAGE = drucksache(9302, "Kleine Anfrage", "Anerkennung von Langzeitfolgen als Berufskrankheit",
  "Viele Beschäftigte leiden nach Angaben der Verbände noch Jahre später unter den Folgen einer Infektion am Arbeitsplatz. Die Anerkennung als Berufskrankheit dauert nach ihren Angaben oft mehr als ein Jahr. "
  + "Wir fragen die Bundesregierung: 1. Wie viele Anträge liegen vor?", "2026-12-28");
const PFLEGE = drucksache(9303, "Antrag", "Pflege in ländlichen Regionen verlässlich sichern",
  "Der Bundestag wolle beschließen: I. Der Deutsche Bundestag stellt fest: In ländlichen Regionen fehlen nach Angaben der Träger viele Plätze in der stationären Pflege. Angehörige müssen deshalb weite Wege auf sich nehmen.", "2026-12-18");
const WEITERE = drucksache(9304, "Kleine Anfrage", "Entwicklung der Arbeitslosigkeit in Küstenregionen",
  "In den Küstenregionen ist die Arbeitslosigkeit nach Angaben der Kammern im vergangenen Jahr deutlich gestiegen. Besonders betroffen sind ältere Beschäftigte in kleinen Betrieben.", "2026-12-17");
const VERKEHR = drucksache(9305, "Kleine Anfrage", "Zustand der Autobahnbrücken im Norden",
  "Viele Autobahnbrücken im Norden gelten nach Angaben der Länder als sanierungsbedürftig. Die Sperrungen belasten den Verkehr in den Hafenstädten seit Jahren.");
const ohneDip = (id, url, titel, summary, mehr = {}) => ({ id, url, canonical_url: url, title: titel, summary, published_at: "2026-12-21T08:00:00Z",
  source_type: "official", link_type: "direct", ...mehr });

const ko = (id, d) => ({ id: `ko-vg-${id}`, vorgang_id: `vg-${id}`, status: "neu", understanding_status: "complete", headline: d.title, display_title: d.title,
  display_summary: d.title, was_ist_passiert: d.title, created_at: "2026-12-18T08:00:00Z", updated_at: "2026-12-29T08:00:00Z",
  source_document_count: 1, confidence_score: 80 });
// [Kennung, Dokument, Punktzahl, redaktioneller Rang]
function briefing(faelle, profile = profil, now = SAMSTAG) {
  const kos = faelle.map(([id, d]) => ko(id, d));
  return toBriefingContractV3({ profile, now, originalbelege: true, knowledgeObjects: kos, kosById: Object.fromEntries(kos.map(k => [k.id, k])),
    sourcesByVorgang: Object.fromEntries(faelle.map(([id, d]) => [`vg-${id}`, [d]])),
    decisions: faelle.map(([id, , score, rang]) => ({ knowledge_object_id: `ko-vg-${id}`, vorgang_id: `vg-${id}`, score, matched_features: [],
      decision: require("../lib/helmut/decisions").decisionFromScore(score), ...(Number.isInteger(rang) ? { redaktionellerRang: rang } : {}) })) });
}
const themen = (...args) => briefingsAusgabe(briefing(...args), args[2] || SAMSTAG).officeTopics || [];
const ids = liste => liste.map(t => t.vorgangId);
const RUHIG = [["gesetz", GESETZ, 30], ["anfrage", ANFRAGE, 28], ["pflege", PFLEGE, 25], ["weitere", WEITERE, 12], ["verkehr", VERKEHR, 20]];

const AI_DATEI = path.join(ROOT, "lib/helmut/ai.js"), laden = createRequire(AI_DATEI);
let antwort = "", auftraege = [];
const box = { process, console, URL, Buffer, Intl, module: { exports: {} },
  require: name => name === "./storage" ? { canSpendLlmForTenant: async () => ({ allowed: true }), recordLlmUsage: async () => ({}) } : laden(name),
  ki: prompt => { auftraege.push(prompt); return { text: antwort, rationale: "Test" }; } };
vm.createContext(box);
vm.runInContext(`${fs.readFileSync(AI_DATEI, "utf8")}\nisAiEnabled=()=>true; requestJson=async p=>ki(p);`, box);
const serverText = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
const von = serverText.indexOf('  if (url.pathname === "/api/communication/generate"'), bis = serverText.indexOf('  if (url.pathname === "/api/learning/status"', von);
// `stand`: gespeichertes Briefing des angemeldeten Mandats; `frisch`: eben neu gebautes Briefing.
async function route(auswahl, { stand, frisch = stand, channel = "press", profile = profil, extra = {} }) {
  auftraege = [];
  const s = { previewMode: false, politicianId: profile.id, op03Runtime: { currentSession: () => null }, authUser: null, kiKennzeichnung: { pruefwert: () => "x" },
    accounts: { recordAudit: async () => {} }, console,
    require: name => name.endsWith("/buero-grundlage") ? { lade: async () => null } : require(path.join(ROOT, name)),
    allowRate: () => true, handleJson: (_a, _b, fn) => fn({ office: true, userInitiated: true, channel,
      decision: { vorgangId: auswahl.vorgangId, knowledgeObjectId: auswahl.knowledgeObjectId, bueroQuellenbindung: auswahl.bueroQuellenbindung, ...extra } }),
    activeProfile: async id => { assert.equal(id, profile.id); return profile; }, getInteractions: async () => [], buildLearningProfile: () => ({}),
    latestBriefingPayload: async () => briefingsAusgabe(stand, SAMSTAG), buildV3Briefing: async () => frisch,
    generateCommunicationDraft: box.module.exports.generateCommunicationDraft };
  vm.createContext(s);
  return vm.runInContext(`(async function(request,response,url){${serverText.slice(von, bis)}})`, s)({ method: "POST" }, {}, { pathname: "/api/communication/generate" });
}
const client = require("./lib/briefing-ansichten").loadClient(SAMSTAG.toISOString(), `
  globalThis.__helmutTest.buero = (b, p) => { profile = p; activePoliticianId = p.id; briefing = b; currentView = "office";
    officeTopicPool = (b.officeTopics || []).map(toDecision); return { ids: officeDecisions().map(d => d.vorgangId), html: renderOfficeView() }; };`);

const tests = [], test = (name, fn) => tests.push([name, fn]);
// Amtlicher Stand je Dokumentadresse, wie ihn der geprüfte DIP-Leser an die Quelle hängt.
const DipStand = require("../lib/helmut/dip-beratungsstand"), echteAnzeige = DipStand.anzeige;
async function mitStand(staende, fn) {
  DipStand.anzeige = (doc, url) => staende[doc.url] ? [].concat(staende[doc.url]).map(s => ({ version: 1, vorgangId: "9001", titel: "Vorgang", artikelUrl: url || doc.url,
    originalUrl: "https://dip.bundestag.de/vorgang/-/9001", folgestand: "unbekannt", dokumentdatum: null, aktualisiert: null, gelesenAm: "2027-01-01T08:00:00.000Z",
    positionenVollstaendig: true, schritte: [], ...s })) : echteAnzeige(doc, url);
  try { return await fn(); } finally { DipStand.anzeige = echteAnzeige; }
}

test("Ruhiger Samstag: drei belegte Vorgänge aus eigenem Ausschuss und Thema, feste Reihenfolge, ehrliche Begründung", () => {
  const b = briefing(RUHIG), t = briefingsAusgabe(b, SAMSTAG).officeTopics;
  assert.equal(b.currentHelmutState.primaryVorgangId, null, "Es gibt keinen Tagesanlass");
  assert.ok(b.items.every(i => i.decision === "Ignorieren"));
  assert.deepEqual(ids(t), ["vg-gesetz", "vg-anfrage", "vg-weitere"]);
  assert.deepEqual(ids(themen([...RUHIG].reverse())), ids(t), "Die Eingangsreihenfolge ändert nichts");
  for (const x of t) {
    assert.match(x.bueroBegruendung, /Arbeit und Soziales.* Zur Vorbereitung geeignet, kein neuer Tagesanlass\. Beratungsstand unbekannt\.$/u);
    assert.ok(x.primarySource.url.startsWith("https://dserver.bundestag.de/") && x.primarySource.excerpt.length >= 120);
    assert.equal(x.sources.length, 1);
  }
  assert.match(t[0].primarySource.excerpt, /Arbeitsrecht/u);
});

test("App: Die Themen stehen im Büro; ohne Kennzeichen bleibt ein ignorierter Vorgang draußen", () => {
  const b = briefingsAusgabe(briefing(RUHIG), SAMSTAG), { ids: sichtbar, html } = client.buero(b, profil);
  assert.deepEqual([...sichtbar], ["vg-gesetz", "vg-anfrage", "vg-weitere"]);
  assert.match(html, /Zur Vorbereitung geeignet, kein neuer Tagesanlass\./u);
  assert.doesNotMatch(html, /Noch kein Thema für einen Entwurf/u);
  const ohne = { ...b, officeTopics: b.officeTopics.map(({ bueroVorbereitung, ...t }) => t) };
  assert.match(client.buero(ohne, profil).html, /Noch kein Thema für einen Entwurf/u);
});

test("Anfrage ohne Verfahrensstand wird auch mit Bewertung „Beobachten“ zum Thema", () => {
  assert.deepEqual(ids(themen([["anfrage", ANFRAGE, 45]])), ["vg-anfrage"]);
});

test("Nichts Belegtes: ehrlich leer", () => {
  assert.deepEqual(themen([]), []);
  const titel = "Arbeitsmarkt und Beschäftigung in Deutschland im Dezember 2026";
  const url = "https://www.destatis.de/DE/Presse/Pressemitteilungen/2026/12/PD26_901_13.html";
  for (const text of ["", titel, `${titel} — ${titel}`]) assert.deepEqual(themen([["titel", ohneDip("rd-titel", url, titel, text), 30]]), [], `Nur Überschrift: ${text}`);
  const b = briefingsAusgabe(briefing([["verkehr", VERKEHR, 20]]), SAMSTAG);
  assert.deepEqual(b.officeTopics || [], [], "Ohne Bezug zu Ausschuss oder Thema");
  assert.match(client.buero(b, profil).html, /Noch kein Thema für einen Entwurf/u);
});

test("Gesperrte, nicht amtliche und redaktionell ausgelassene Vorgänge werden nicht angeboten", () => {
  const titel = "Arbeitszeit in Betrieben", text = "Die Arbeitszeit in den Betrieben ist nach Angaben der Verbände im vergangenen Jahr gestiegen. Viele Beschäftigte berichten von Arbeitszeit ohne Ausgleich in den Betrieben.";
  for (const url of ["https://www.bmas.de/DE/arbeitszeit.html", "https://www.bundestag.de/presse/hib/kurzmeldungen-1", "https://www.tagesschau.de/inland/arbeitszeit-100.html", "https://example.test/arbeitszeit"])
    assert.deepEqual(themen([["fremd", ohneDip("rd-fremd", url, titel, text), 30]]), [], url);
  assert.deepEqual(themen([["gesetz", GESETZ, 30, 1]]), [], "Redaktionelle Auslassung");
  const R = require("../lib/helmut/quellenrechte"), alt = R.recht;
  R.recht = url => url === GESETZ.url ? { nutzung: "nein" } : alt(url);
  try { assert.deepEqual(ids(themen(RUHIG)), ["vg-anfrage", "vg-weitere", "vg-pflege"], "Entzogenes Textrecht"); } finally { R.recht = alt; }
});

test("Gleiches Dokument in zwei Vorgängen erscheint einmal", () => {
  assert.equal(themen([["a", ANFRAGE, 45], ["b", ANFRAGE, 45]]).length, 1);
});

test("Normaler Tag: Gibt es ein Tagesthema, bleibt das Büro wie bisher", () => {
  const t = themen([...RUHIG, ["beschluss", PFLEGE, 70]].filter(([id]) => id !== "pflege"));
  assert.deepEqual(ids(t), ["vg-beschluss"]);
  assert.equal(t[0].bueroVorbereitung, undefined);
  assert.match(t[0].bueroBegruendung, /Anhand des Antrags/u);
});

test("Entwurf zum Vorbereitungsthema: nur auf Klick, am Server gebunden und gegen den Beleg geprüft", async () => {
  const stand = briefing(RUHIG), [thema] = briefingsAusgabe(stand, SAMSTAG).officeTopics;
  assert.equal(auftraege.length, 0, "Die Auswahl ruft keine KI auf");
  antwort = "Viele Betriebe melden 1 200 offene Verfahren zum Arbeitsrecht. Der Entwurf ordnet die Regeln neu.";
  const gut = await route(thema, { stand });
  assert.equal(gut.aiEnabled, true, JSON.stringify(gut));
  assert.equal(gut.bueroQuellenbindung, thema.bueroQuellenbindung);
  assert.equal(auftraege.length, 1);
  const kontext = JSON.parse(auftraege[0].split("\nKontext:\n")[1]);
  assert.equal(kontext.originalSources[0].url, GESETZ.url);
  assert.equal(kontext.decision.decision, undefined, "„Ignorieren“ erreicht das Modell nicht");
  antwort = "Viele Betriebe melden 7 700 offene Verfahren zum Arbeitsrecht.";
  const erfunden = await route(thema, { stand });
  assert.ok(!erfunden.text.includes("7 700"), "Erfundene Zahl bleibt weg");
});

test("Serverprüfung: fremdes Mandat, geänderte Quelle, entfallener Vorgang und untergeschobenes Kennzeichen stoppen vor der KI", async () => {
  const stand = briefing(RUHIG), [thema] = briefingsAusgabe(stand, SAMSTAG).officeTopics;
  const fremd = { ...profil, id: "mandat-b", committees: ["Verkehr"], topics: ["Verkehr"], focusTopics: ["Verkehr"] };
  assert.deepEqual(ids(themen(RUHIG, fremd)), ["vg-verkehr"], "Jedes Mandat bekommt nur eigene Themen");
  const geaendert = { ...GESETZ, summary: GESETZ.summary.replace("1 200", "1 300") };
  const verkehr = { ...thema, vorgangId: "vg-verkehr", knowledgeObjectId: "ko-vg-verkehr" };
  for (const [auswahl, opts] of [[thema, { stand: briefing(RUHIG, fremd), profile: fremd }],
    [thema, { stand, frisch: briefing([["gesetz", geaendert, 30]]) }], [thema, { stand, frisch: briefing([["anfrage", ANFRAGE, 28]]) }],
    [verkehr, { stand, extra: { bueroVorbereitung: true, decision: "Beobachten" } }]]) {
    const r = await route(auswahl, opts);
    assert.equal(r.fallbackReason, "anlass-nicht-verfuegbar");
    assert.equal(auftraege.length, 0);
  }
  // Der Abgleich mit dem frischen Stand kennt alle Vorgänge, nicht nur die drei angezeigten.
  assert.ok(ansicht(stand, SAMSTAG).some(t => t.vorgangId === "vg-pflege"));
});

test("Abgeschlossene Verfahren stehen nie im Büro, auch nicht bei „Beobachten“", async () => {
  for (const stand of ["Abgelehnt", "Angenommen", "Zurückgezogen", "Für erledigt erklärt", "Verkündet", "Abgeschlossen - Ergebnis siehe Vorgangsablauf",
    "Erledigt durch Ablauf der Wahlperiode", "Zusammengeführt mit... (siehe Vorgangsablauf)", "Einbringung abgelehnt",
    "Verabschiedet", "Bundesrat hat zugestimmt", "Keine parlamentarische Behandlung"])
    await mitStand({ [PFLEGE.url]: { stand } }, () => {
      for (const punkte of [25, 45]) assert.deepEqual(themen([["pflege", PFLEGE, punkte]]), [], `${stand}, ${punkte} Punkte`);
    });
  await mitStand({ [PFLEGE.url]: [{ stand: "Abgelehnt" }, { stand: "Überwiesen", vorgangId: "9002" }] }, () =>
    assert.match(themen([["pflege", PFLEGE, 25]])[0].bueroBegruendung, /Beratungsstand laut DIP: Abgelehnt; Überwiesen\.$/u, "Ein Vorgang läuft noch"));
});

test("Laufende und beantwortete Vorgänge bleiben; der Stand steht auf der Karte und im KI-Auftrag", async () => {
  for (const [doc, stand] of [[PFLEGE, "Überwiesen"], [ANFRAGE, "Beantwortet"], [WEITERE, "Noch nicht beantwortet"], [GESETZ, "Nicht abgeschlossen - Einzelheiten siehe Vorgangsablauf"],
    [GESETZ, "Beschlussempfehlung liegt vor"], [GESETZ, "1. Durchgang im Bundesrat abgeschlossen"]])
    await mitStand({ [doc.url]: { stand } }, async () => {
      const b = briefing([["a", doc, 25]]), [t] = briefingsAusgabe(b, SAMSTAG).officeTopics;
      assert.ok(t.bueroBegruendung.endsWith(` Beratungsstand laut DIP: ${stand}.`), t.bueroBegruendung);
      assert.equal(t.bueroVorgaenge, undefined);
      antwort = "Dazu liegt ein Vorgang vor.";
      await route(t, { stand: b });
      assert.equal(JSON.parse(auftraege[0].split("\nKontext:\n")[1]).originalSources[0].beratungsstand, stand);
      assert.match(auftraege[0], /- beratungsstand ist der amtliche Stand/u);
    });
  const b = briefing(RUHIG), [t] = briefingsAusgabe(b, SAMSTAG).officeTopics;
  assert.match(client.buero(briefingsAusgabe(b, SAMSTAG), profil).html, /Beratungsstand unbekannt\./u);
  await route(t, { stand: b });
  assert.equal(JSON.parse(auftraege[0].split("\nKontext:\n")[1]).originalSources[0].beratungsstand, "unbekannt");
});

test("Seit dem Morgen geänderter Stand: Abschluss stoppt vor der KI, sonst gilt der neue Stand", async () => {
  const stand = briefing(RUHIG), [t] = briefingsAusgabe(stand, SAMSTAG).officeTopics;
  const zu = await mitStand({ [GESETZ.url]: { stand: "Zurückgezogen" } }, () => briefing(RUHIG));
  assert.equal((await route(t, { stand, frisch: zu })).fallbackReason, "anlass-nicht-verfuegbar");
  assert.equal(auftraege.length, 0);
  const weiter = await mitStand({ [GESETZ.url]: { stand: "Überwiesen" } }, () => briefing(RUHIG));
  await route(t, { stand, frisch: weiter });
  assert.equal(JSON.parse(auftraege[0].split("\nKontext:\n")[1]).originalSources[0].beratungsstand, "Überwiesen");
});

const mitTag = (doc, tag) => drucksache(doc.url.slice(-8, -4), "Kleine Anfrage", doc.title, doc.summary.split(doc.title)[1].trim(), tag);
test("Alte Dokumente ohne jüngeren Verfahrensschritt fehlen, mit jüngerem Schritt bleiben sie", async () => {
  for (const punkte of [30, 45]) {
    assert.deepEqual(themen([["alt", mitTag(WEITERE, "2026-06-15"), punkte]]), [], `${punkte} Punkte`);
    assert.equal(themen([["jung", mitTag(WEITERE, "2026-07-10"), punkte]]).length, 1);
  }
  const alt = mitTag(WEITERE, "2026-06-15");
  for (const [schritt, anzahl] of [["2026-11-20", 1], ["2026-06-20", 0], ["2027-02-01", 0]])
    await mitStand({ [alt.url]: { stand: "Überwiesen", schritte: [{ datum: schritt }] } }, () =>
      assert.equal(themen([["alt", alt, 30]]).length, anzahl, schritt));
});

test("Karte: Ein Dokument aus dem Vorjahr trägt sein Jahr, eines aus dem laufenden nicht", () => {
  const karte = doc => client.buero(briefingsAusgabe(briefing([["a", doc, 30]]), SAMSTAG), profil).html;
  assert.match(karte(WEITERE), /17\. Dezember 2026/u);
  assert.match(karte(mitTag(WEITERE, "2027-01-02")), / · 2\. Januar<\/a>/u);
});

test("Gleicher amtlicher Vorgang: nur das neueste Dokument, in jeder Kombination der Bewertungen", () => {
  const mitVorgang = (nr, typ, titel, text, tag) => {
    const d = drucksache(nr, typ, titel, text, tag), url = d.url;
    return { ...d, dip_quellfelder: Dip.neu({ id: String(nr), titel, drucksachetyp: typ, dokumentart: "Drucksache", datum: tag, ressort: null,
      urheber: [{ titel: "Fraktion Beispielpartei", bezeichnung: null, einbringer: false, rolle: null }],
      vorgangsbezug: [{ id: "9100", titel: "Gesetz gegen Arbeitslosigkeit", vorgangstyp: "Gesetzgebung" }] }, { id: String(nr), title: titel, url, date: tag, type: typ }) };
  };
  const text = "Die Arbeitslosigkeit ist nach Angaben der Kammern deutlich gestiegen. Besonders betroffen sind ältere Beschäftigte in kleinen Betrieben.";
  const entwurf = mitVorgang(9350, "Gesetzentwurf", "Entwurf eines Gesetzes gegen Arbeitslosigkeit in Regionen", `A. Problem und Ziel ${text} B. Lösung Der Entwurf ordnet die Arbeitsförderung neu.`, "2026-10-10");
  const empfehlung = mitVorgang(9351, "Beschlussempfehlung und Bericht", "Beschlussempfehlung zum Gesetz gegen Arbeitslosigkeit", `A. Problem ${text} B. Lösung Ablehnung des Gesetzentwurfs.`, "2026-12-10");
  assert.equal(Dip.lese(entwurf)?.vorgangsbezug?.[0]?.id, "9100");
  for (const a of [30, 45]) for (const b of [30, 45])
    assert.deepEqual(ids(themen([["entwurf", entwurf, a], ["empfehlung", empfehlung, b]])), ["vg-empfehlung"], `${a}/${b}`);
  const gleicherTag = mitVorgang(9352, "Gesetzentwurf", "Gesetz gegen Arbeitslosigkeit in Regionen", `A. Problem und Ziel ${text}`, "2026-12-10");
  assert.equal(themen([["a", gleicherTag, 30], ["b", empfehlung, 30]]).length, 1, "Gleicher Tag: ein Thema");
});

test("Heute veröffentlicht heißt nicht „kein neuer Tagesanlass“", () => {
  const [t] = themen([["neu", mitTag(WEITERE, "2027-01-02"), 30]]);
  assert.match(t.bueroBegruendung, /Zur Vorbereitung geeignet\. Beratungsstand unbekannt\.$/u);
});

test("Im Profil ausgeschlossenes Thema: kein Angebot und kein KI-Aufruf", async () => {
  const gesperrt = { ...profil, noGoTopics: ["arbeitsRECHT "] };
  assert.deepEqual(ids(themen(RUHIG, gesperrt)), ["vg-anfrage", "vg-weitere", "vg-pflege"]);
  assert.deepEqual(themen([["pflege", PFLEGE, 70]], { ...profil, noGoTopics: ["Pflege"] }), [], "Auch kein Tagesthema");
  const stand = briefing(RUHIG), [t] = briefingsAusgabe(stand, SAMSTAG).officeTopics;
  assert.equal((await route(t, { stand, frisch: briefing(RUHIG, gesperrt), profile: gesperrt })).fallbackReason, "anlass-nicht-verfuegbar");
  assert.equal(auftraege.length, 0);
});

test("Die Bürogrundlage steht in der Ausgabe nur bei den Themen, nicht in den abgeleiteten Listen", () => {
  const roh = briefing([["pflege", PFLEGE, 45], ["beschluss", GESETZ, 70]]), aus = briefingsAusgabe(roh, SAMSTAG);
  assert.ok(roh.situationalBriefing.some(i => i.buero), "Der gespeicherte Stand trägt sie");
  assert.equal(aus.situationalBriefing.length, roh.situationalBriefing.length);
  const { officeTopics, ...rest } = aus;
  assert.ok(officeTopics.length && !JSON.stringify(rest).includes('"buero":{'));
});

test("Ausschlussthemen: kurze Einträge nur als ganzes Wort, längere ab Wortanfang, für Auswahl und Entwurf gleich", async () => {
  const { ausgeschlossen } = require("../lib/helmut/buero-auswahl");
  for (const [text, eintrag, treffer] of [["Deutscher Bundestag ordnet die Regeln neu", "EU", false], ["Die EU plant", "eu", true], ["EU-Kommission", "EU", true],
    ["(EU)", "EU", true], ["Pflegeversicherung", "Pflege", true], ["die PFLEGE", "pflege", true], ["Altenpflege", "Pflege", false], ["Asylrecht", "Asyl", true], ["Asylverfahren", "asyl", true], ["der ehemalige Minister", "Ehe", false], ["die Ehe für alle", "Ehe", true],
    ["Kosten (neu", "(neu", true], ["Wehrpflicht", "", false]]) assert.equal(ausgeschlossen(text, [eintrag]), treffer, `${eintrag} in ${text}`);
  const mitEu = { ...profil, noGoTopics: ["EU"] }, stand = briefing(RUHIG, mitEu), t = briefingsAusgabe(stand, SAMSTAG).officeTopics;
  assert.deepEqual(ids(t), ["vg-gesetz", "vg-anfrage", "vg-weitere"]);
  antwort = "Der Deutsche Bundestag berät den Entwurf. Er ordnet die Regeln im Arbeitsrecht neu.";
  assert.equal((await route(t[0], { stand, profile: mitEu })).aiEnabled, true);
  antwort = "Die EU gibt die Regeln im Arbeitsrecht vor.";
  assert.equal((await route(t[0], { stand, profile: mitEu })).fallbackReason, "lokale-formulierungspruefung");
});

test("Heute oder gestern abgeschlossen: Tagesthema mit Ergebnis und Datum; am Tag danach und an ruhigen Tagen nicht", async () => {
  for (const [datum, punkte, anzahl] of [["2027-01-02", 45, 1], ["2027-01-01", 45, 1], ["2027-01-01", 70, 1], ["2026-12-31", 45, 0], ["2027-01-01", 30, 0], [null, 45, 0]])
    await mitStand({ [PFLEGE.url]: { stand: "Abgelehnt", schritte: [{ datum }] } }, () => {
      const t = themen([["pflege", PFLEGE, punkte]]);
      assert.equal(t.length, anzahl, `${datum}, ${punkte} Punkte`);
      if (!anzahl) return;
      assert.equal(t[0].bueroVorbereitung, undefined);
      assert.match(t[0].bueroBegruendung, /\. Beratungsstand laut DIP: Abgelehnt am [12]\. Januar 2027\.$/u);
      assert.doesNotMatch(t[0].bueroBegruendung, /Vorbereitung|prüfen|kein neuer/u);
    });
  await mitStand({ [GESETZ.url]: { stand: "Verkündet", schritte: [{ datum: "2026-12-10" }], verkuendungen: [{ verkuendungsdatum: "2027-01-01" }] } }, () =>
    assert.match(themen([["gesetz", GESETZ, 45]])[0].bueroBegruendung, /Verkündet am 1\. Januar 2027\.$/u));
});

test("Entwurf nach dem Abschluss nennt das Ergebnis und stellt die Entscheidung nicht offen dar", async () => {
  await mitStand({ [PFLEGE.url]: { stand: "Abgelehnt", schritte: [{ datum: "2027-01-01" }] } }, async () => {
    const stand = briefing([["pflege", PFLEGE, 45]]), [t] = briefingsAusgabe(stand, SAMSTAG).officeTopics;
    assert.match(client.buero(briefingsAusgabe(stand, SAMSTAG), profil).html, /Abgelehnt am 1\. Januar 2027/u);
    for (const gut of ["Der Antrag zur Pflege wurde am 1. Januar 2027 abgelehnt. In ländlichen Regionen fehlen Plätze.", "Die Ablehnung des Antrags ist bedauerlich. Die Pflege braucht einen neuen Antrag, den der Bundestag beschließen muss."]) {
      antwort = gut;
      const r = await route(t, { stand });
      assert.equal(r.text, gut, JSON.stringify(r));
    }
    const [quelle] = JSON.parse(auftraege[0].split("\nKontext:\n")[1]).originalSources;
    assert.equal(quelle.beratungsstand, "Abgelehnt am 1. Januar 2027");
    assert.match(auftraege[0], /- Das Verfahren ist beendet\./u);
    for (const falsch of ["Der Bundestag soll dem Antrag zustimmen.", "Über den Antrag wird der Ausschuss bald entscheiden.", "Die Abstimmung über den Antrag steht noch aus.",
      "Der Antrag liegt dem Bundestag zur Beratung vor.", "Wir fordern die Abgeordneten auf, den Antrag anzunehmen.", "Der Antrag wurde am 30. Dezember 2026 abgelehnt."]) {
      antwort = falsch;
      assert.equal((await route(t, { stand })).fallbackReason, "lokale-formulierungspruefung", falsch);
    }
  });
  // Bei laufendem Verfahren bleibt derselbe Satz erlaubt.
  await mitStand({ [PFLEGE.url]: { stand: "Überwiesen" } }, async () => {
    const stand = briefing([["pflege", PFLEGE, 45]]), [t] = briefingsAusgabe(stand, SAMSTAG).officeTopics;
    antwort = "Der Bundestag soll dem Antrag zustimmen.";
    assert.equal((await route(t, { stand })).aiEnabled, true);
  });
});

test("Abgeschlossene Stände: Schreibweise egal, weitere Werte", async () => {
  for (const stand of ["ABGELEHNT", "für erledigt erklärt", "Für nichtig erklärt", "Für mit dem Grundgesetz unvereinbar erklärt", "Erledigt", "Zurückgenommen", "Ablehnung"])
    await mitStand({ [PFLEGE.url]: { stand } }, () => {
      for (const punkte of [25, 45]) assert.deepEqual(themen([["pflege", PFLEGE, punkte]]), [], `${stand}, ${punkte} Punkte`);
    });
});

test("Landtagsmandat bekommt keine Bundestagsdrucksache als Thema", () => {
  const land = { ...profil, parliamentType: "Landtag", state: "Berlin" };
  for (const punkte of [30, 45]) assert.deepEqual(themen([["weitere", WEITERE, punkte], ["pflege", PFLEGE, punkte]], land), [], `${punkte} Punkte`);
});

(async () => {
  let fehler = 0;
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`PASS  ${name}`); } catch (e) { fehler += 1; console.log(`FAIL  ${name}\n      ${e.stack.split("\n").slice(0, 12).join("\n      ")}`); }
  }
  console.log(`${tests.length - fehler} von ${tests.length} bestanden`);
  if (fehler) process.exitCode = 1;
})();
