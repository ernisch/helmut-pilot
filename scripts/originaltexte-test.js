"use strict";

// Originaltexte auf Karten: Nachlese im Quellenfenster, Belegablage, Kartentext, Auslieferung.
// Frei erfundene Dokumente, echter PDF-Leser, kein Netz, keine echte Ablage, kein Modell.
const A = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { spawnSync } = require("node:child_process");
const O = require("../lib/helmut/originaltexte");
const K = require("../lib/helmut/drucksachen-karte");
const Dip = require("../lib/helmut/dip-quellfelder");
const Dedup = require("../lib/helmut/dedup");
const Q = require("../lib/helmut/quellen-auszug");
const DV = require("../lib/helmut/dip-volltext");
const { erzeugeBelegspeicher } = require("../lib/helmut/artikelkontext-belegspeicher");
const { beschaffeArtikelkontext } = require("../lib/helmut/artikelkontext-beschaffung");

const HOSTS = "www.bundestag.de,dserver.bundestag.de";
const ENV = { HELMUT_ARTIKELKONTEXT: "on", HELMUT_SUCHWEGAUSZUEGE_HOSTS: HOSTS, HELMUT_ANBIETER_STEUERUNG: "on" };
const START = Date.parse("2026-12-22T15:30:00Z");
const PROFIL = { id: "synthetisch-a", fullName: "Dr. Erika Beispiel" };

function textPdf(inhalt) {
  const zeilen = [];
  for (let rest = inhalt; rest;) {
    const ende = rest.length <= 80 ? rest.length : rest.lastIndexOf(" ", 80);
    zeilen.push(rest.slice(0, ende)); rest = rest.slice(ende).trim();
  }
  const stream = `BT /F1 10 Tf 50 800 Td ${zeilen.map((z, i) => `${i ? "0 -13 Td " : ""}(${z.replace(/[()\\]/g, "\\$&")}) Tj`).join(" ")} ET`;
  const objekte = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let out = "%PDF-1.4\n"; const stellen = [];
  objekte.forEach((o, i) => { stellen.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += "xref\n0 6\n0000000000 65535 f \n" + stellen.map(o => `${String(o).padStart(10, "0")} 00000 n \n`).join("")
    + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const TITEL = "Arbeitszeiten in der Binnenschifffahrt";
const kopf = nr => `Deutscher Bundestag Drucksache 21/${nr} 21. Wahlperiode 18.12.2026 `;
const ANFRAGE = nr => `${kopf(nr)}Kleine Anfrage der Abgeordneten Max Muster, Dr. Erika Beispiel, Ute Probe und der Fraktion Beispielpartei `
  + `${TITEL} Die Binnenschifffahrt verzeichnete im Jahr 2025 nach Angaben des Fachverbands 4 200 offene Stellen. `
  + "Lange Schichten gelten als ein Grund daf\u00fcr. Betroffen sind vor allem kleine Betriebe mit weniger als zehn Beschäftigten. "
  + "Wir fragen die Bundesregierung: 1. Wie viele Verst\u00f6\u00dfe gegen die Arbeitszeit wurden 2025 festgestellt (bitte nach Monaten aufschl\u00fcsseln)? "
  + "2. Welche Folgerungen zieht die Bundesregierung daraus?";

const url = nr => `https://dserver.bundestag.de/btd/21/${String(nr).padStart(5, "0").slice(0, 3)}/21${String(nr).padStart(5, "0")}.pdf`;
function dokument(nr, { typ = "Kleine Anfrage", titel = TITEL, urheber = "Fraktion Beispielpartei", summary = String(urheber) } = {}) {
  const ziel = url(nr), tag = "2026-12-18";
  const felder = Dip.neu({ id: String(nr), titel, drucksachetyp: typ, dokumentart: "Drucksache", datum: tag, ressort: null,
    // Echte Form: DIP liefert `einbringer: false` auch für die Fraktion, von der das Dokument stammt.
    urheber: [].concat(urheber).map(titel => ({ titel, bezeichnung: null, einbringer: false, rolle: null })) }, { id: String(nr), title: titel, url: ziel, date: tag, type: typ });
  A.ok(felder);
  return { id: "rd-" + Dedup.contentHash({ url: ziel }), title: titel, summary, url: ziel, canonical_url: Dedup.canonicalizeUrl(ziel),
    published_at: tag, document_type: typ, source_id: "dip", source_name: "DIP Bundestag", link_type: null, dip_quellfelder: felder };
}
const quelle = (d, mehr = {}) => ({ name: d.source_name, title: d.title, summary: d.summary, url: d.url, linkType: d.link_type,
  publishedAt: d.published_at, dipDokumentbeleg: { documentId: d.id, quellfelderHash: d.dip_quellfelder.hash, url: d.url }, ...mehr });
const karte = (d, mehr = {}) => ({ id: "item-" + d.id, vorgangId: "vg-" + d.id, decision: "Beobachten", finalScore: 60, title: d.title, displayTitle: d.title,
  summary: "", whyItMatters: "", verfahrenshinweis: null, url: d.url, sources: [quelle(d)], primarySource: quelle(d), ...mehr });
const briefing = (...items) => ({ engine: "v3", sachbelegVersion: 1, items });

function umgebung(docs, { items = docs.map(d => karte(d)), holen } = {}) {
  const u = { rows: new Map(), netz: [], loeschungen: 0, jetzt: START, antwort: holen || (ziel => {
    const nr = Number(/21(\d{5})\.pdf$/.exec(ziel)[1]);
    return { status: 200, finalUrl: ziel, bytes: textPdf(ANFRAGE(nr)) };
  }) };
  const speicher = erzeugeBelegspeicher({ storeId: "isoliert", request: async (endpoint, init = {}) => {
    const p = new URL(endpoint, "https://local.invalid").searchParams, method = init.method || "GET";
    if (method === "GET") {
      const ids = p.get("id").startsWith("in.") ? p.get("id").slice(4, -1).split(",") : [p.get("id").slice(3)];
      return ids.filter(id => u.rows.has(id)).map(id => ({ id, data: structuredClone(u.rows.get(id)) }));
    }
    if (method === "POST") {
      const row = JSON.parse(init.body);
      if (u.rows.has(row.id)) throw Error("23505");
      u.rows.set(row.id, row.data); return [{ id: row.id }];
    }
    const id = p.get("id").slice(3);
    if (method === "DELETE") {
      if (JSON.stringify(u.rows.get(id)) !== p.get("data").slice(3)) return [];
      u.loeschungen += 1; u.rows.delete(id); return [{ id }];
    }
    A.equal(p.get("data->>zustand"), "eq.reserviert");
    u.rows.set(id, JSON.parse(init.body).data); return [{ id }];
  } });
  u.storage = { artikelkontextSpeicher: () => speicher, listFullProfiles: async () => [{ id: PROFIL.id }, { id: "synthetisch-inaktiv", profileActive: false }],
    getRenderedBriefingV3: async (userId, slot, tag, opts) => {
      A.equal(userId, PROFIL.id); A.equal(slot, "mandatsbriefing"); A.equal(tag, "2026-12-22"); A.deepEqual(opts, { strict: true });
      return { payload: { briefing: briefing(...items) } };
    },
    supabaseRequest: async endpoint => {
      const p = new URL(endpoint, "https://local.invalid").searchParams;
      A.equal(p.get("url"), "like.https://dserver.bundestag.de/btd/*"); A.equal(p.get("select"), "id"); A.equal(p.get("limit"), "80");
      return docs.map(d => ({ id: d.id }));
    },
    getRawDocumentsByIds: async (ids, opts) => { A.equal(opts.requireArray, true);
      return docs.filter(d => ids.includes(d.id)).map(d => Q.geleseneQuelle(structuredClone(d))); } };
  u.fenster = (mehr = {}) => O.nachlesen({ deadlineMs: u.jetzt + 200000, now: () => u.jetzt, env: ENV, storage: u.storage,
    beschaffe: (doc, opts, deps) => beschaffeArtikelkontext(doc, opts, { ...deps, fetchUrl: async ziel => { u.netz.push(ziel); return u.antwort(ziel); }, ...mehr.beschaffung }),
    ...mehr.auftrag });
  return u;
}
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test("Volltext wird einmal geholt, belegt und als gegliederter Kartentext mit Mitzeichnung ausgeliefert", async () => {
  const d = dokument(9001), u = umgebung([d]);
  const vorher = structuredClone(d);
  A.deepEqual(await u.fenster(), { kandidaten: 1, offen: 1, abgerufen: 1, belegt: 1, gruende: {} });
  A.equal((await u.fenster()).abgerufen, 0);
  A.deepEqual(u.netz, [d.url]);
  A.deepEqual(d, vorher);
  const stand = [{ stand: "Noch nicht beantwortet", gelesenAm: "2026-12-22T01:00:00.000Z", schritte: [{ originalUrl: d.url }] }];
  const q = quelle(d, { dipBeratungsstaende: stand });
  const eingang = briefing(karte(d, { sources: [q], primarySource: q })), kopie = structuredClone(eingang);
  const [item] = (await O.ergaenze(eingang, PROFIL, { storage: u.storage })).items;
  A.deepEqual(eingang, kopie);
  A.deepEqual(item.originaltext, [
    "Kleine Anfrage der Fraktion Beispielpartei vom 18. Dezember 2026 (Drucksache 21/9001). Stand im Bundestag am 22. Dezember 2026: noch nicht beantwortet.",
    "Die Fragesteller schreiben: Die Binnenschifffahrt verzeichnete im Jahr 2025 nach Angaben des Fachverbands 4 200 offene Stellen. "
      + "Lange Schichten gelten als ein Grund dafür. Betroffen sind vor allem kleine Betriebe mit weniger als zehn Beschäftigten.",
    "Erste Frage an die Bundesregierung: Wie viele Verstöße gegen die Arbeitszeit wurden 2025 festgestellt?"]);
  A.equal(item.summary, item.originaltext.join(" "));
  A.equal(item.whyItMatters, "Sie haben diese Kleine Anfrage mitgezeichnet.");
  A.equal(u.netz.length, 1);
});

test("Mitzeichnung nur bei vollem Namen im Dokumentkopf; „weiterer Abgeordneter“ belegt niemanden", () => {
  const text = `${kopf(1)}Antrag der Abgeordneten Max Muster, Dr. Erika Beispiel, weiterer Abgeordneter und der Fraktion Beispielpartei `
    + `sowie der Abgeordneten Hans Dampf, Pia Klar und der Fraktion Andere ${TITEL} Text`;
  A.equal(K.mitgezeichnet(text, { fullName: "Erika Beispiel" }, TITEL), true);
  A.equal(K.mitgezeichnet(text, { fullName: "Pia Klar" }, TITEL), true);
  A.equal(K.mitgezeichnet(text, { fullName: "Erika Beispiel" }, "Ein anderer Titel"), false);
  A.equal(K.mitgezeichnet(text, { name: "E. Beispiel", nameVariants: ["Max Muster"] }, TITEL), true);
  for (const p of [{ fullName: "Beispiel" }, { fullName: "Erika Beispielhaft" }, { fullName: "Rika Beispiel" }, {}, null]) A.equal(K.mitgezeichnet(text, p, TITEL), false);
  // Zitierte fremde Anfrage und zugrunde liegende Anfrage einer Antwort sind keine eigene Unterschrift.
  for (const fremd of [`Antrag der Abgeordneten Max Muster, Ute Probe, weiterer Abgeordneter Abweichender Titel Es sprachen Hans Dampf, Erika Beispiel und andere zu ${TITEL}`,
    `Antrag der Abgeordneten Max Muster, Ute Probe Abweichender Titel Auf die Schriftliche Frage der Abgeordneten Erika Beispiel und der Fraktion Andere zu ${TITEL}`,
    `Antrag der Abgeordneten Max Muster, Ute Probe Abweichender Titel Der Entschließungsantrag der Abgeordneten Hans Dampf, Erika Beispiel und der Fraktion Andere zu ${TITEL}`,
    `Antrag der Abgeordneten Max Muster, Ute Probe Abweichender Titel Die Kleine Anfrage der Abgeordneten Hans Dampf, Erika Beispiel und der Fraktion Andere zu ${TITEL}`,
    `Antrag der Abgeordneten Max Muster, Ute Probe ${TITEL} Die Kleine Anfrage der Abgeordneten Hans Dampf, Erika Beispiel und der Fraktion Andere`,
    `Antrag der Fraktion Beispielpartei ${TITEL} Die Antwort auf die Kleine Anfrage der Abgeordneten Max Muster, Erika Beispiel und der Fraktion Andere`,
    `Antwort der Bundesregierung auf die Kleine Anfrage der Abgeordneten Erika Beispiel, Max Muster und der Fraktion Andere ${TITEL}`])
    A.equal(K.mitgezeichnet(kopf(1) + fremd, { fullName: "Erika Beispiel" }, TITEL), false);
});

test("Noch nicht veröffentlicht: nach sechs Stunden erneut, vorher nicht; danach zählt der gelesene Text", async () => {
  const d = dokument(9002), u = umgebung([d]), pdf = u.antwort;
  u.antwort = () => { throw Object.assign(new Error("HTTP 404"), { statusCode: 404 }); };
  A.deepEqual((await u.fenster()).gruende, { [DV.NOCH_NICHT_DA]: 1 });
  u.jetzt += O.WIEDERVORLAGE_MS - 60000;
  A.equal((await u.fenster()).offen, 0);
  A.equal(u.netz.length, 1);
  u.jetzt += 60000; u.antwort = pdf;
  A.equal((await u.fenster()).belegt, 1);
  A.equal(u.loeschungen, 1); A.equal(u.netz.length, 2);
});

test("Andere Fehlversuche bleiben gesperrt und lassen sich nicht wieder öffnen", async () => {
  const d = dokument(9003), u = umgebung([d]);
  u.antwort = () => { throw Object.assign(new Error("HTTP 500"), { statusCode: 500 }); };
  A.deepEqual((await u.fenster()).gruende, { "dip-volltext-abruf-fehler": 1 });
  u.jetzt += O.WIEDERVORLAGE_MS;
  A.equal((await u.fenster()).offen, 0);
  const [[id, data]] = u.rows, key = id.slice("isoliert-artikelkontext-".length);
  await A.rejects(u.storage.artikelkontextSpeicher().wiedervorlage(key, data), /wiedervorlage/);
  await A.rejects(u.storage.artikelkontextSpeicher().wiedervorlage(key, { ...data, zustand: "belegt", reason: DV.NOCH_NICHT_DA }), /wiedervorlage/);
  A.equal(u.loeschungen, 0); A.equal(u.rows.size, 1);
});

test("Vor dem Abruf vertagt: keine dauerhafte Lücke, das Dokument bleibt offen, das Fenster endet", async () => {
  const docs = [dokument(9004), dokument(9005)], u = umgebung(docs);
  u.antwort = () => { throw Object.assign(new Error("vertagt"), { anbieterVertagung: { vorAbruf: true, grund: "takt" } }); };
  const b = await u.fenster();
  A.deepEqual(b.gruende, { anbietergrenze: 1 }); A.equal(b.abgerufen, 1);
  A.equal(u.rows.size, 0);
  A.equal((await u.fenster()).offen, 2);
});

test("Grenzen: drei Abrufe je Fenster, Karten zuerst, nichts vor Redaktionsschluss, ohne Freigabe oder ohne Restzeit", async () => {
  const docs = [9011, 9012, 9013, 9014, 9015].map(nr => dokument(nr)), u = umgebung(docs, { items: [karte(docs[4])] });
  for (const auftrag of [{ env: { ...ENV, HELMUT_ARTIKELKONTEXT: "off" } }, { env: { ...ENV, HELMUT_SUCHWEGAUSZUEGE_HOSTS: "" } },
    { now: () => Date.parse("2026-12-22T05:44:00Z") }]) A.equal((await u.fenster({ auftrag })).uebersprungen, true);
  A.equal((await u.fenster({ auftrag: { env: { ...ENV, HELMUT_SUCHWEGAUSZUEGE_HOSTS: "www.bundestag.de" } } })).kandidaten, 0);
  A.deepEqual((await u.fenster({ auftrag: { deadlineMs: START + 30000 } })).gruende, { "restzeit-vor-abruf": 1 });
  A.equal(u.netz.length, 0);
  A.equal((await u.fenster()).abgerufen, O.ABRUFE_JE_FENSTER);
  A.equal(u.netz[0], docs[4].url);
  A.equal((await u.fenster()).abgerufen, 2);
});

test("Petitionsübersichten bekommen ihren Text, weil die Themenprüfung darauf wartet, aber erst nach den Karten", async () => {
  const uebersicht = dokument(9912, { typ: "Beschlussempfehlung" }), anfrage = dokument(9913), u = umgebung([uebersicht, anfrage], { items: [] });
  A.equal(O.fehltOriginal(uebersicht), false, "kein Kartentext für diese Dokumentart");
  A.equal((await u.fenster()).belegt, 2); A.deepEqual(u.netz, [anfrage.url, uebersicht.url]);
});

test("Fremdes Dokument, geänderte Aktendaten oder fehlender Beleg lassen die Karte unverändert", async () => {
  const d = dokument(9021), u = umgebung([d], { holen: ziel => ({ status: 200, finalUrl: ziel, bytes: textPdf(ANFRAGE(9999)) }) });
  const eingang = briefing(karte(d));
  A.deepEqual(await O.ergaenze(eingang, PROFIL, { storage: u.storage }), eingang);
  A.equal((await u.fenster()).belegt, 1);
  A.deepEqual(await O.ergaenze(eingang, PROFIL, { storage: u.storage }), eingang);
  const e = dokument(9022), v = umgebung([e]);
  await v.fenster();
  const q = quelle(e, { dipDokumentbeleg: { documentId: e.id, quellfelderHash: "0".repeat(64), url: e.url } });
  const fremd = briefing(karte(e, { sources: [q], primarySource: q }));
  A.deepEqual(await O.ergaenze(fremd, PROFIL, { storage: v.storage }), fremd);
  A.ok((await O.ergaenze(briefing(karte(e)), PROFIL, { storage: v.storage })).items[0].originaltext);
});

test("Belegter Text aus anderer Quelle bleibt; eine leere Karte wechselt sichtbar zur Drucksache; Kurzmeldungen bleiben außen vor", async () => {
  const d = dokument(9031), u = umgebung([d]);
  await u.fenster();
  const hib = { name: "Bundestag", title: "Anfrage zur Schifffahrt", summary: "Kurz.", url: "https://www.bundestag.de/presse/hib/kurzmeldungen-1", linkType: "direct" };
  const mit = mehr => karte(d, { title: hib.title, displayTitle: hib.title, url: hib.url, sources: [hib, quelle(d)], primarySource: hib, ...mehr });
  const [belegt, leer, nurHib] = (await O.ergaenze(briefing(mit({ summary: "Belegter Text." }), mit({}), mit({ sources: [hib] })), {}, { storage: u.storage })).items;
  A.equal(belegt.summary, "Belegter Text."); A.equal(belegt.originaltext, undefined);
  A.equal(leer.title, TITEL); A.equal(leer.primarySource.url, d.url); A.equal(leer.sources.length, 2); A.equal(leer.whyItMatters, "");
  A.equal(nurHib.originaltext, undefined);
  A.ok(u.netz.every(ziel => ziel.startsWith("https://dserver.bundestag.de/btd/")));
});

test("Dokumentarten: Regierungsantwort benennt die Lücke, Antrag und Ausschussvotum werden zugeschrieben, Unbekanntes bleibt leer", () => {
  const lies = (nr, typ, urheber, rest) => K.lies({ dokument: dokument(nr, { typ, urheber }), text: kopf(nr) + rest, profile: PROFIL });
  A.deepEqual(lies(9041, "Antwort", "Bundesregierung", "Antwort der Bundesregierung auf die Kleine Anfrage der Abgeordneten Erika Beispiel, weiterer Abgeordneter und der Fraktion Beispielpartei "
    + `– Drucksache 21/8000 – ${TITEL} V o r b e m e r k u n g  d e r  F r a g e s t e l l e r In der Binnen- schifffahrt fehlen nach Angaben der Verbände seit Jahren zahlreiche Fachkräfte. 1. Wie`), {
    absaetze: ["Antwort der Bundesregierung vom 18. Dezember 2026 (Drucksache 21/9041).",
      "Vorbemerkung der Fragesteller: In der Binnenschifffahrt fehlen nach Angaben der Verbände seit Jahren zahlreiche Fachkräfte.",
      "Die Antworten im Einzelnen stehen im verlinkten Dokument."], eigen: "" });
  const antrag = lies(9042, "Antrag", "Fraktion Beispielpartei", `Antrag der Abgeordneten Erika Beispiel, Max Muster und der Fraktion Beispielpartei ${TITEL} Der Bundestag wolle beschließen: `
    + "I. Der Deutsche Bundestag stellt fest: Die Arbeitszeiten in der Binnenschifffahrt sind seit Jahren zu lang und zu unregelmäßig. II. Der Deutsche Bundestag fordert die Bundesregierung auf, 1. eine verbindliche Obergrenze für Schichten vorzulegen; 2. mehr.");
  A.equal(antrag.absaetze[1], "Im Antrag heißt es: Die Arbeitszeiten in der Binnenschifffahrt sind seit Jahren zu lang und zu unregelmäßig.");
  A.equal(antrag.absaetze[2], "Erste Forderung an die Bundesregierung: eine verbindliche Obergrenze für Schichten vorzulegen.");
  A.equal(antrag.eigen, "Sie haben diesen Antrag mitgezeichnet.");
  const votum = lies(9043, "Beschlussempfehlung und Bericht", "Ausschuss für Verkehr", "Beschlussempfehlung und Bericht A. Problem Die antragstellende Fraktion hält die Arbeitszeiten in der Binnenschifffahrt für zu lang. "
    + "B. Lösung Ablehnung des Antrags mit den Stimmen der Fraktionen A und B gegen die Stimmen der Fraktion C. C. Alternativen Keine.");
  A.equal(votum.absaetze[1], "Empfehlung des Ausschusses an den Bundestag: Ablehnung des Antrags mit den Stimmen der Fraktionen A und B gegen die Stimmen der Fraktion C.");
  A.match(votum.absaetze[0], /, Ausschuss für Verkehr\.$/);
  A.equal(lies(9044, "Unterrichtung", "Bundesregierung", `${TITEL} Text ohne bekannten Aufbau, der lang genug für einen Auszug wäre und trotzdem nicht erscheint.`), null);
});

const GESPERRT_F = "V o r b e m e r k u n g d e r F r a g e s t e l l e r ", GESPERRT_R = "V o r b e m e r k u n g d e r B u n d e s r e g i e r u n g ";
const LANG = "Die Schichten in der Binnenschifffahrt sind nach Angaben der Verbände seit Jahren zu lang. ";

test("Regierungsantwort: Fragesteller, Fragen und Regierung werden nie vertauscht", () => {
  const lies = rest => K.lies({ dokument: dokument(9051, { typ: "Antwort", urheber: "Bundesregierung" }), profile: PROFIL,
    text: `${kopf(9051)}Antwort der Bundesregierung auf die Kleine Anfrage der Abgeordneten Max Muster und der Fraktion Beispielpartei ${TITEL} ${rest}` }).absaetze.slice(1);
  const verweis = "Die Antworten im Einzelnen stehen im verlinkten Dokument.";
  A.deepEqual(lies(`${GESPERRT_F}${LANG}Entgegen der Vorbemerkung der Bundesregierung auf Bundestagsdrucksache 21/7000 hat die Bundesregierung das Parlament getäuscht. 1. Wie viele Schichten gab es?`),
    [`Vorbemerkung der Fragesteller: ${LANG}Entgegen der Vorbemerkung der Bundesregierung auf Bundestagsdrucksache 21/7000 hat die Bundesregierung das Parlament getäuscht.`, verweis]);
  A.deepEqual(lies(`${GESPERRT_F}Kurz. ${GESPERRT_R}Die Bundesregierung verweist auf den Bericht des Fachverbands zur Lage der Beschäftigten vom 1. Juli 2026 und dessen Zahlen. 1. Wie viele haben wegen der verfehlten Politik ihre Arbeit verloren? Keine.`),
    ["Die Bundesregierung schreibt: Die Bundesregierung verweist auf den Bericht des Fachverbands zur Lage der Beschäftigten vom 1. Juli 2026 und dessen Zahlen."]);
  A.deepEqual(lies(`${GESPERRT_F}${LANG}1. Wie viele Stellen sind unbesetzt? Nach Kenntnis der Bundesregierung sind rund 300 Stellen unbesetzt. Einen Handlungsbedarf sieht die Bundesregierung nicht.`),
    [`Vorbemerkung der Fragesteller: ${LANG.trim()}`, verweis]);
  for (const wechsel of ["1.Bitte alle Stellen auflisten. Nach Kenntnis der Bundesregierung sind rund 300 Stellen unbesetzt.",
    "Vorbemerkung der Bundesregierung: Die Bundesregierung sieht keinen Handlungsbedarf in der Binnenschifffahrt.",
    "Vorbemerkung der Bundesregierung Die Bundesregierung sieht keinen Handlungsbedarf in der Binnenschifffahrt."])
    A.deepEqual(lies(`${GESPERRT_F}${LANG}${wechsel}`), [`Vorbemerkung der Fragesteller: ${LANG.trim()}`, verweis]);
  A.deepEqual(lies(`${GESPERRT_F}${LANG}Es fehlen 1.000 Fachkräfte in den Betrieben. 1. Wie`), [`Vorbemerkung der Fragesteller: ${LANG}Es fehlen 1.000 Fachkräfte in den Betrieben.`, verweis]);
  A.deepEqual(lies(`${GESPERRT_F}${LANG}Das ist nicht hinnehm- Die Antwort wurde namens der Bundesregierung mit Schreiben des Ministeriums vom 9. Dezember 2026 übermittelt. Die Drucksache enthält zusätzlich – in kleinerer Schrifttype – den Fragetext. bar. 1. Wie`),
    [`Vorbemerkung der Fragesteller: ${LANG}Das ist nicht hinnehmbar.`, verweis]);
});

test("Erste Forderung nur aus dem förmlichen Beschlussteil und nur vollständig", () => {
  const lies = rest => K.lies({ dokument: dokument(9052, { typ: "Antrag" }), profile: {},
    text: `${kopf(9052)}Antrag der Fraktion Beispielpartei ${TITEL} Der Bundestag wolle beschließen: I. Der Deutsche Bundestag stellt fest: ${LANG}${rest}` })
    .absaetze.find(a => a.startsWith("Erste Forderung")) || null;
  const auf = "II. Der Deutsche Bundestag fordert die Bundesregierung auf, ";
  A.equal(lies(`Der Reederverband fordert die Bundesregierung auf, die Ruhezeiten in der Binnenschifffahrt vollständig abzuschaffen. Das lehnen wir ab. ${auf}1. die gesetzlichen Ruhezeiten wirksam zu schützen; 2. mehr.`),
    "Erste Forderung an die Bundesregierung: die gesetzlichen Ruhezeiten wirksam zu schützen.");
  A.equal(lies(`Die Begründung der Verbände trägt nicht. ${auf}1. die gesetzlichen Ruhezeiten wirksam zu schützen; 2. mehr.`),
    "Erste Forderung an die Bundesregierung: die gesetzlichen Ruhezeiten wirksam zu schützen.");
  A.equal(lies(`${auf}1. einen Gesetzentwurf vorzulegen, der bis zum 1. Januar 2028 die Schichten auf zehn Stunden begrenzt, und 2. zu berichten.`),
    "Erste Forderung an die Bundesregierung: einen Gesetzentwurf vorzulegen, der bis zum 1. Januar 2028 die Schichten auf zehn Stunden begrenzt.");
  for (const punkt of ["die Ergebnisse und Empfehlungen der 2. Stufe der Arbeitszeitstudie umzusetzen", "keinen Gesetzentwurf vorzulegen, der hinter das 2. Betriebsrentenstärkungsgesetz zurückfällt"])
    A.equal(lies(`${auf}1. ${punkt}; 2. mehr.`), `Erste Forderung an die Bundesregierung: ${punkt}.`);
  // Zitierte Forderungen Dritter nach dem Beschlussteil oder in Anführungszeichen sind nie die des Antrags.
  const fremd = "Der Deutsche Bundestag fordert die Bundesregierung auf, 1. die Obergrenze für Schichten vollständig abzuschaffen; 2. mehr.";
  for (const zitat of [`II. Die Bundesregierung wird aufgefordert, die Obergrenze einzuhalten. Begründung Im Antrag der Fraktion Andere heißt es: ${fremd}`,
    `II. Der Deutsche Bundestag fordert deshalb die Bundesregierung auf, die Obergrenze einzuhalten. Begründung Dort steht: ${fremd}`,
    `Berlin, den 18. Dezember 2026 Max Muster und Fraktion ${fremd}`,
    `Im Antrag der Fraktion Andere heißt es: „II. ${fremd}“ Das lehnen wir ab.`,
    `Im Antrag der Fraktion Andere heißt es: „${fremd}“ Das lehnen wir ab.`]) A.equal(lies(zitat), null);
  for (const ohne of ["1. die Regelung in § 7 Absatz 1 Buchstabe a, 2. Alternative des Gesetzes nicht zu streichen; 2. mehr.",
    "1. die Ergebnisse und Empfehlungen der 1. und 2. Stufe der Arbeitszeitstudie nicht umzusetzen; 2. mehr.",
    "1. die Regelung in § 7 Absatz 1 Satz 1, 2. Halbsatz des Gesetzes nicht zu streichen; 2. mehr.",
    "1. die gesetzlichen Ruhezeiten in der Schifffahrt wirksam zu schützen. Berlin, den 18. Dezember 2026 Max Muster und Fraktion Begründung Das ist nötig; es eilt.",
    "den Vorschlag der Kommission abzulehnen und sich nicht länger dafür einzusetzen, dass Schichten verlängert werden.",
    "– Verstöße strenger zu ahnden, – Bußgelder bei Verstößen gegen das Arbeitszeitgesetz deutlich anzuheben.",
    "1. einen Gesetzentwurf vorzulegen, der a) Schichten auf zehn Stunden begrenzt; b) Pausen regelt; 2. mehr.",
    "1. einen Gesetzentwurf vorzulegen, der das Aufenthaltsrecht für Beschäftigte in der Binnenschifffahrt"]) A.equal(lies(auf + ohne), null);
});

test("Urheber: Fraktionen, Regierung und Ausschuss stehen in der Kopfzeile, Unbekanntes bleibt weg", () => {
  const kopfzeile = (nr, typ, urheber) => K.lies({ dokument: dokument(nr, { typ, urheber }), text: `${kopf(nr)}${typ} ${TITEL} ${typ === "Antrag" ? `Der Bundestag wolle beschließen: I. Der Deutsche Bundestag stellt fest: ${LANG}` : `A. Problem ${LANG}B. Lösung Annahme.`}` })?.absaetze[0] || "";
  A.match(kopfzeile(9061, "Antrag", "Fraktion der AfD"), /^Antrag der Fraktion der AfD vom 18\. Dezember 2026 /);
  A.match(kopfzeile(9062, "Antrag", ["Fraktion der CDU/CSU", "Fraktion der SPD"]), /^Antrag der Fraktion der CDU\/CSU und der Fraktion der SPD vom /);
  A.match(kopfzeile(9063, "Beschlussempfehlung und Bericht", "Auswärtiger Ausschuss"), /^Beschlussempfehlung und Bericht vom .+\(Drucksache 21\/9063\), Auswärtiger Ausschuss\.$/);
  A.match(kopfzeile(9064, "Antrag", "Unbekannte Stelle"), /^Antrag vom 18\. Dezember 2026 \(Drucksache 21\/9064\)\.$/);
});

test("Erste Frage ohne Fragezeichen erscheint nicht vermischt mit der zweiten", () => {
  const k = K.lies({ dokument: dokument(9054), profile: {}, text: `${kopf(9054)}Kleine Anfrage der Fraktion Beispielpartei ${TITEL} ${LANG}`
    + "Wir fragen die Bundesregierung: 1. Bitte alle Schichten nach Monaten auflisten. 2. Welche Folgerungen zieht die Bundesregierung?" });
  A.deepEqual(k.absaetze.slice(1), [`Die Fragesteller schreiben: ${LANG.trim()}`]);
});

test("Mehrere Vorlagen in einem Bericht: Der Auszug benennt, dass er nur die erste betrifft", () => {
  const k = K.lies({ dokument: dokument(9053, { typ: "Beschlussempfehlung und Bericht", urheber: "Ausschuss für Verkehr" }), text: `${kopf(9053)}Beschlussempfehlung und Bericht `
    + `A. Problem Zu Buchstabe a ${LANG}Zu Buchstabe b Etwas anderes. B. Lösung Zu Buchstabe a Annahme des Antrags mit den Stimmen der Fraktion A. C. Alternativen Keine.` });
  A.deepEqual(k.absaetze.slice(1), [`Worum es in der ersten von mehreren Vorlagen geht: ${LANG.trim()}`]);
});

test("Umbruchreste verschwinden, unlesbare Stellen beenden den Auszug", () => {
  A.equal(K.lesbar("Die Arbeitsunfähig- keit in Bund- und Ländern, GKV- Mitglieder und Verant - 1 wortung."), "Die Arbeitsunfähigkeit in Bund- und Ländern, GKV-Mitglieder und Verantwortung.");
  A.equal(K.lesbar("Der Wechsel von Voll- auf Teilzeit und Teil- statt Vollzeit ist da - mit ver- ant- wortbar, Da- mit und dar- auf auch."),
    "Der Wechsel von Voll- auf Teilzeit und Teil- statt Vollzeit ist damit verantwortbar, Damit und darauf auch.");
  for (const gleich of ["Pflegestufe - 5 und 6", "Zeit - 14 bis 16 Uhr", "Arbeit - auch nachts"]) A.equal(K.lesbar(gleich), gleich);
  A.equal(K.lesbar("Dem- nach Durch- aus Über- aus Gegen- über"), "Demnach Durchaus Überaus Gegenüber");
  A.equal(K.lesbar("Anfang. Vorabfassung – wird durch die lektorierte Fassung ersetzt. Ende."), "Anfang. Ende.");
});

test("Kundenansicht zeigt den Originaltext in Absätzen und unverändert, ohne Originaltext bleibt der bisherige Absatz", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "client.js"), "utf8");
  const start = source.indexOf("function renderHstandStandKarten("), ende = source.indexOf("\nfunction ", start + 10);
  A.ok(start > 0 && ende > start);
  const text = v => String(v ?? "").replace(/\s+/g, " ").trim();
  const sandbox = { hstandText: text, uiSieText: v => v.replace("Fragesteller", "GEÄNDERT"), escapeHtml: v => v.replace(/</g, "&lt;"), escapeAttribute: v => v,
    uiKurzAnWortgrenze: v => v, hstandStandQuelle: () => null, renderSourceNotice: () => "", hstandKicker: () => "", renderNaechsterTermin: () => "", HELMUT_ICON_DOC: "",
    kiMerkmal: istKi => istKi ? " data-ki" : "", briefingkartenSindKi: () => false };
  const render = vm.runInNewContext(`${source.slice(start, ende)}\nrenderHstandStandKarten`, sandbox);
  const html = render([{ title: "T", summary: "Eins. Zwei Fragesteller <b>.", originaltext: ["Eins.", "Zwei Fragesteller <b>."] }]);
  A.ok(html.includes('<p class="hstand-body">Eins.</p><p class="hstand-body hstand-stand-why">Zwei Fragesteller &lt;b>.</p>'));
  A.ok(render([{ title: "T", summary: "Fragesteller" }]).includes('<p class="hstand-body">GEÄNDERT</p>'));
});

test("App-Lesepfad legt Originaltexte an; Fehler und Zeitgrenze lassen die Ausgabe unverändert, Vorschau liest nichts", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const start = source.indexOf("async function latestBriefingPayload("), ende = source.indexOf("\n// opts.slot", start);
  const paket = briefing({ id: "a" }), radar = { lese: async () => [], ergaenze: b => b };
  const lies = async (ergaenze, previewMode = false) => {
    const sandbox = { storageModul: { marke: 1 }, v3StoreReady: () => true, radarVeroeffentlichungen: radar, prepareBriefingResponse: b => b,
      quellenTagesbetrieb: { zeiten: () => ({ frist: 0, redaktionsschluss: 1 }) }, withTimeout: (p, ms) => { A.ok(ms <= 2500); return p; },
      buildV3Briefing: async () => paket, buildLageBriefing: async () => ({}),
      require: name => ({ "./lib/helmut/tagespaket-auslieferung": { lese: async () => ({ briefing: paket, frischeKontext: null }) },
        "./lib/helmut/radar-veroeffentlichungen": radar, "./lib/helmut/parlamentsbelege-produkt": { ergaenzeAusgabe: async b => b },
        "./lib/helmut/briefing-altstand-nachzug": { nachzug: b => b }, "./lib/helmut/originaltexte": { ergaenze } })[name] || A.fail(name) };
    const fn = vm.runInNewContext(source.slice(start, ende) + "\nlatestBriefingPayload", sandbox);
    return fn({ politicianId: PROFIL.id, profile: PROFIL, compact: true, previewMode });
  };
  const mit = await lies(async (b, profil, deps) => { A.equal(profil, PROFIL); A.equal(deps.storage.marke, 1); return { ...b, items: [{ id: "a", originaltext: ["Text."] }] }; });
  A.deepEqual(mit.items[0].originaltext, ["Text."]);
  A.equal((await lies(async () => { throw Error("Lesefehler"); })).items[0].id, "a");
  A.equal((await lies(() => { throw Error("synchroner Fehler"); })).items[0].originaltext, undefined);
});

test("Worker liest nach dem Paketnachzug nach; ein Fehler ändert den Quellenlauf nicht, der Profilnachlauf liest nicht", () => {
  const datei = require.resolve("../worker");
  const lauf = (freigabe, wirft) => {
    const kind = `const M=require('node:module'),load=M._load,A=require('node:assert/strict'),folge=[];
      M._load=function(id,parent,isMain){if(parent?.filename===${JSON.stringify(datei)}){
        if(id.endsWith('/quellen-arbeitsfenster'))return{fuehreAus:async({arbeit})=>arbeit({freigabe:${JSON.stringify(freigabe)},startMs:Date.now()})};
        if(id.endsWith('/cron-abdeckung'))return{runQuellenCronMitAbdeckung:async()=>({ok:true})};
        if(id.endsWith('/paket-nachzug'))return{nachziehen:async()=>{folge.push('paket');return{ok:true};}};
        if(id.endsWith('/dip-stand-nachlesen'))return{nachlesen:async o=>{folge.push('stand');A.ok(o.deadlineMs<=Date.now()+290000);
          if(${wirft})throw Error('Speicher weg');return{gelesen:3};}};
        if(id.endsWith('/originaltexte'))return{nachlesen:async o=>{folge.push('original');A.ok(o.deadlineMs>Date.now()+200000&&o.deadlineMs<=Date.now()+290000);
          if(${wirft})throw Error('Speicher weg');return{belegt:2};}};
      }return load.apply(this,arguments);};
      M._load(${JSON.stringify(datei)},null,false).quellenlauf().then(r=>console.log(JSON.stringify({r,folge})));`;
    const r = spawnSync(process.execPath, ["-e", kind], { encoding: "utf8", timeout: 10000 });
    A.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim().split("\n").pop());
  };
  A.deepEqual(lauf({ slot: "12:00" }, false), { r: { ok: true, paketNachzug: { ok: true }, originaltexte: { belegt: 2 }, beratungsstaende: { gelesen: 3 } }, folge: ["paket", "original", "stand"] });
  A.deepEqual(lauf({ slot: "12:00" }, true).r, { ok: true, paketNachzug: { ok: true }, originaltexte: { ok: false, grund: "Speicher weg" },
    beratungsstaende: { ok: false, grund: "Speicher weg" } });
  A.deepEqual(lauf({ slot: "12:00", profilnachlauf: true }, false).folge, []);
});

(async () => {
  for (const [name, fn] of tests) { await fn(); console.log("PASS " + name); }
  console.log(`${tests.length} Tests bestanden`);
})().catch(error => { console.error(error); process.exitCode = 1; });
