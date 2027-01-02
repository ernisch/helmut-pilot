"use strict";
// Reden im Plenum aus DIP. Attrappen nach der OpenAPI 1.5 des Bundestags, Protokolltext im
// Aufbau des amtlichen Stenografischen Berichts. Kein Netz, kein Speicher, kein Modell.
// Alle Personen und Reden sind erfunden.
const A = require("node:assert/strict");
const DIP = require("../lib/helmut/dip");
const R = require("../lib/helmut/dip-reden");
const S = require("../lib/helmut/scheduler");
const D = require("../lib/helmut/dedup");
const G = require("../lib/helmut/quellenarchitektur/dedup-global");
const Q = require("../lib/helmut/dip-quellfelder");
const H = require("../lib/helmut/quellen-hinweis");

let zeit = Date.parse("2026-09-12T04:00:00Z");
const katalog = { retrievalPaths: [{ id: "rp-dip", legacy_source_id: "dip", publisher_id: "publisher-dip.bundestag.de",
  method: "api", parser: "dip-json", url: "https://search.dip.bundestag.de/api/v1", status: "healthy", activation_mode: "always_on" }] };
const eigen = { id: "mandat-a", parliamentType: "Bundestag", fullName: "Erika von der Beispielfrau", focusTopics: ["Raumfahrt"] };
const thema = { id: "mandat-b", parliamentType: "Bundestag", fullName: "Otto Andersmann", focusTopics: ["Schleuse"] };
const personen = new Map([["mandat-a", "Dr. Erika von der Beispielfrau"], ["mandat-b", "Otto Andersmann"]]);

const satz = (was, n = 6) => Array.from({ length: n }, (_, i) => `Zum ${i + 1}. Punkt sage ich hier etwas über ${was}.\nDas ist für die Men-\nschen im Land wichtig.`).join("\n");
const kopf = seite => `Deutscher Bundestag – 21. Wahlperiode – 91. Sitzung. Berlin, Donnerstag, den 10. September 2026${seite}`;
const PROTOKOLL = `Deutscher Bundestag
Stenografischer Bericht
I n h a l t :
Dr. Erika von der Beispielfrau (SPD) . . . . . . . . 10862 C
Max Mustermann (CDU/CSU) . . . . . . . . 10863 A
${kopf("II")}
Vizepräsidentin Berta Vorsitz:
Das Wort hat Frau Dr. von der Beispielfrau.
${kopf(" 10862")}
(A)
(B)
Dr. Erika von der Beispielfrau (SPD):
Frau Präsidentin! Liebe Kolleginnen und Kollegen!
${satz("die Schleuse")}
(Beifall bei der SPD sowie des Abg.
Otto Andersmann [Die Linke])
Und das bleibt unser Ziel.
Vizepräsidentin Berta Vorsitz:
Vielen Dank. Der nächste Redner ist Max Mustermann.
${kopf("10863")}
Max Mustermann (CDU/CSU):
Frau Präsidentin!
${satz("die Brücke")}
Karl Amtsinhaber, Parl. Staatssekretär bei der Bundes-
ministerin für Beispiele:
${satz("den Haushalt")}
Ina Doppelt (AfD):
${satz("die Schleuse, erster Beitrag")}
Max Mustermann (CDU/CSU):
Ja, bitte.
Ina Doppelt (AfD):
${satz("die Schleuse, zweiter Beitrag")}`;

const rede = (id, person_id, titel, seite, mehr = {}) => ({ id, aktivitaetsart: "Rede", typ: "Aktivität", dokumentart: "Plenarprotokoll",
  wahlperiode: 21, datum: "2026-09-10", titel, person_id, vorgangsbezug_anzahl: 1,
  vorgangsbezug: [{ id: "4711", titel: "Ausbau der Schleuse", vorgangstyp: "Antrag", vorgangsposition: "Beratung" }],
  deskriptor: [{ name: "Binnenschifffahrt", typ: "Sachbegriffe" }],
  fundstelle: { id: "5900", dokumentart: "Plenarprotokoll", herausgeber: "BT", dokumentnummer: "21/91", datum: "2026-09-10", seite,
    pdf_url: `https://dserver.bundestag.de/btp/21/21091.pdf#P.${parseInt(seite, 10)}`, urheber: [] }, ...mehr });
const EIGENE = rede("1001", "55", "Dr. Erika von der Beispielfrau, MdB, SPD", "10862C");
const FREMDE = rede("1002", "56", "Max Mustermann, MdB, CDU/CSU", "10863A",
  { vorgangsbezug: [{ id: "4712", titel: "Sanierung einer Brücke", vorgangstyp: "Antrag" }] });
const AMT = rede("1003", "57", "Karl Amtsinhaber, Parl. Staatssekr., Bundesministerium für Beispiele", "10863B",
  { vorgangsbezug: [], deskriptor: [{ name: "Schleuse", typ: "Sachbegriffe" }] });
const protokollText = (mehr = {}) => ({ id: "5900", dokumentart: "Plenarprotokoll", dokumentnummer: "21/91", herausgeber: "BT",
  datum: "2026-09-10", fundstelle: { pdf_url: "https://dserver.bundestag.de/btp/21/21091.pdf" }, text: PROTOKOLL, ...mehr });
const person = { id: "55", vorname: "Erika", namenszusatz: "von der", nachname: "Beispielfrau", typ: "Person", titel: "x", funktion: "MdB", wahlperiode: [21] };
const person2 = { id: "88", vorname: "Otto", nachname: "Andersmann", typ: "Person", titel: "x", funktion: "MdB", wahlperiode: [21] };

const STANDARD = {
  "/person": () => [person, person2],
  "/plenarprotokoll": () => [protokollText({ text: undefined })],
  "/aktivitaet": p => p.has("f.person_id") ? [EIGENE] : [EIGENE, FREMDE, AMT],
  "/plenarprotokoll-text": () => [protokollText()]
};
async function lies(profile, antworten = {}, env = {}) {
  zeit += 3600000; // Basiscache abgelaufen
  const aufrufe = [], weg = { ...STANDARD, ...antworten };
  let reserviert = 0;
  const fetch = async (url, options) => {
    const u = new URL(url), pfad = u.pathname.replace("/api/v1", "");
    A.equal(u.origin, "https://search.dip.bundestag.de", "Reden kommen nur aus der DIP-Schnittstelle");
    A(!url.includes("attrappe")); A.equal(options.headers.Authorization, "ApiKey attrappe");
    aufrufe.push({ pfad, p: u.searchParams });
    const wert = weg[pfad]?.(u.searchParams) ?? [];
    if (wert instanceof Response) return wert;
    return new Response(JSON.stringify({ numFound: wert.length, cursor: "ende", documents: wert }), { headers: { "content-type": "application/json" } });
  };
  const alt = console.warn, zeilen = [];
  console.warn = (...w) => zeilen.push(w.join(" "));
  try {
    const docs = await DIP.getQueueDocuments(profile, { now: () => zeit, deadlineMs: zeit + 60000, fetch, personen,
      env: { DIP_API_KEY: "attrappe", HELMUT_ANBIETER_STEUERUNG: "on", HELMUT_TERMINNACHLADUNG: "off", HELMUT_DIP_REDEN: "on", ...env },
      anbieterDeps: { reserviere: async () => { reserviert++; return { verfuegbar: true, erlaubt: true }; }, melde: async () => ({ verfuegbar: true }) } });
    A.equal(reserviert, aufrufe.length, "Jeder Abruf braucht eine Anbieterreserve");
    return { docs, zeilen, von: pfad => aufrufe.filter(a => a.pfad === pfad) };
  } finally { console.warn = alt; }
}
const zeile = doc => ({ ...D.toRawDocumentRow(S.dipDocToRawItem(doc)), created_at: new Date(zeit).toISOString() });
const sichtbar = (row, profil) => DIP.dokumentSichtbar(row, profil, katalog,
  [{ raw_document_id: row.id, source_id: "dip", retrieval_path_id: "rp-dip", original_url: row.url }]);
const ids = r => r.docs.map(d => d.id).sort();

let anzahl = 0;
async function test(name, fn) { await fn(); anzahl++; console.log("PASS " + name); }

(async () => {
  await test("Eigene Rede und Rede zum Profilthema werden eigene Dokumente mit Text, Datum, Fundstelle und Link", async () => {
    const r = await lies([eigen, thema]);
    A.deepEqual(ids(r), ["1001", "1003"], "Die Rede ohne Bezug zu einem Mandat bleibt weg");
    const abruf = r.von("/aktivitaet").at(-1).p;
    A.equal(abruf.get("f.dokumentart"), "Plenarprotokoll"); A.deepEqual(abruf.getAll("f.dokumentnummer"), ["21/91"]);
    A.deepEqual(r.von("/plenarprotokoll-text").map(a => a.p.get("f.id")), ["5900"], "Ein Protokoll wird nur einmal gelesen");
    const row = zeile(r.docs.find(d => d.id === "1001"));
    A.equal(row.title, "Rede von Dr. Erika von der Beispielfrau (SPD) im Bundestag: Ausbau der Schleuse");
    A.equal(row.url, "https://dip.bundestag.de/aktivit%C3%A4t/-/1001");
    A.equal(row.canonical_url, row.url); A.equal(row.document_type, "Rede"); A.equal(row.published_at, "2026-09-10");
    A(row.summary.startsWith("Frau Präsidentin! Liebe Kolleginnen und Kollegen! Zum 1. Punkt"), row.summary.slice(0, 90));
    A(row.summary.includes("für die Menschen im Land"), "Zeilentrennung ist aufgelöst");
    A(row.summary.endsWith("Und das bleibt unser Ziel."), row.summary.slice(-60));
    A(!/Beifall|Andersmann|Vielen Dank|Brücke/.test(row.summary), "Kein Beifall, kein Zuruf, keine fremde Rede");
    const angaben = Q.quellenangaben(row);
    A.deepEqual(angaben.redeLautDIP, { redner: "Dr. Erika von der Beispielfrau", rolle: "SPD", fundstelle: "BT-PlPr. 21/91, S. 10862C", mitgliedId: "55" });
    A.equal(Q.auszugOhneMetadaten(row.summary, angaben), row.summary);
    const amt = zeile(r.docs.find(d => d.id === "1003"));
    A.equal(amt.title, "Rede von Karl Amtsinhaber (Parl. Staatssekr., Bundesministerium für Beispiele) im Bundestag, BT-PlPr. 21/91, S. 10863B");
    A(amt.summary.includes("Haushalt") && !amt.summary.includes("Beiträge"));
  });
  await test("Sichtbarkeit: eigene Person und Themen, sonst niemand", async () => {
    const r = await lies([eigen, thema]);
    const [a, b] = ["1001", "1003"].map(id => zeile(r.docs.find(d => d.id === id)));
    A.equal(sichtbar(a, eigen), true); A.equal(sichtbar(a, thema), true, "Vorgangstitel trifft das Thema");
    A.equal(sichtbar(b, eigen), false); A.equal(sichtbar(b, thema), true, "DIP-Schlagwort trifft das Thema");
    A.equal(sichtbar(a, { ...eigen, fullName: "Erika Beispielfrau" }), false, "Kein Teilname");
    A.equal(sichtbar(a, { ...eigen, parliamentType: "Landtag" }), false);
    A.equal(DIP.dokumentSichtbar(a, eigen, { retrievalPaths: [] }, []), false, "Ohne freigegebenen Weg unsichtbar");
  });
  await test("Die Personenkennung bindet die Rede: Gleichnamige und unklare Personen sind nie die eigene Person", async () => {
    const P = require("../lib/helmut/reden-plaetze"), beide = { "/aktivitaet": () => [EIGENE, FREMDE, AMT] };
    const hol = async antworten => zeile((await lies([eigen, thema], antworten)).docs.find(d => d.id === "1001"));
    const beleg = row => { const { personId, mitgliedId } = Q.lese(row).rede; return [personId, mitgliedId]; };
    const a = await hol({});
    A.deepEqual(beleg(a), ["55", "55"]); A.equal(P.istEigene(a, eigen), true); A.equal(P.istEigene(a, thema), false);
    // Das Mitglied heißt genauso, gesprochen hat laut DIP aber eine andere Person.
    const andere = { ...EIGENE, person_id: "99" };
    const b = await hol({ "/aktivitaet": p => p.has("f.person_id") ? [] : [andere] });
    A.deepEqual(beleg(b), ["99", "55"]); A.equal(P.istEigene(b, eigen), false); A.equal(sichtbar(b, eigen), false); A.equal(sichtbar(b, thema), true);
    // Zwei Gleichnamige in /person: keine eindeutige Zuordnung.
    const c = await hol({ ...beide, "/person": () => [person, { ...person, id: "99" }, person2] });
    A.deepEqual(beleg(c), ["55", null]); A.equal(P.istEigene(c, eigen), false); A.equal(sichtbar(c, eigen), false);
    for (const parliamentType of ["Landtag", "Abgeordnetenhaus"]) A.equal(P.istEigene(a, { ...eigen, parliamentType }), false);
    for (const falsch of [{ personId: 55 }, { personId: "" }, { mitgliedId: "x" }, { mitgliedId: undefined }]) {
      const k = structuredClone(a); Object.assign(k.raw.helmutDipQuellfelder.rede, falsch); A.equal(Q.lese(k), null, JSON.stringify(falsch));
    }
  });
  await test("Ohne vollständige Personenantwort warten die Reden; viele Namen werden geteilt abgefragt", async () => {
    for (const kaputt of [() => new Response("nein", { status: 503 }), () => new Response(JSON.stringify({ numFound: 9, documents: [] }), { headers: { "content-type": "application/json" } })]) {
      const r = await lies([thema], { "/person": p => p.getAll("f.person").some(n => /Andersmann/.test(n)) ? [person2] : kaputt() });
      A.deepEqual(r.docs, []); A(r.zeilen.some(z => z.startsWith("[dip-redner] unvollständig")), r.zeilen.join("|"));
      A.equal(r.von("/plenarprotokoll-text").length, 0);
    }
    const mandate = Array.from({ length: 12 }, (_, i) => ({ id: "m" + i, parliamentType: "Bundestag", fullName: `Person Nummer${i}`, focusTopics: [`Fach${"abcdefghijkl"[i]}wesen`] }));
    const reden = mandate.flatMap((_, i) => Array.from({ length: 6 }, (_, k) => rede(String(3000 + i * 6 + k), String(500 + i * 6 + k), `Redner${i} Beispiel${k}, MdB, SPD`, "10862C",
      { vorgangsbezug: [], deskriptor: [{ name: `Fach${"abcdefghijkl"[i]}wesen`, typ: "Sachbegriffe" }] })));
    const r = await lies(mandate, { "/aktivitaet": p => p.has("f.person_id") ? [] : reden, "/person": () => [] });
    const fragen = r.von("/person").map(a => a.p.getAll("f.person").length).filter(n => n > 0);
    A(fragen.every(n => n <= R.NAMEN_JE_ABRUF), fragen.join()); A.equal(fragen.reduce((a, b) => a + b, 0), 72);
  });
  await test("Zwei Reden derselben Sitzung bleiben zwei Dokumente, Drucksachen mit gleicher Nummer ebenso", async () => {
    const r = await lies([eigen, thema]);
    const items = r.docs.map(d => S.dipDocToRawItem(d));
    A.equal(new Set(items.map(D.contentHash)).size, 2); A.equal(new Set(items.map(i => i.id)).size, 2);
    A.equal(G.mergeIntoDocuments(items).length, 2);
    const drucksache = DIP.normalizeDrucksache({ id: "1001", titel: "Etwas anderes", datum: "2026-09-10", dokumentart: "Drucksache", drucksachetyp: "Antrag",
      fundstelle: { pdf_url: "https://dserver.bundestag.de/btd/21/078/2107860.pdf" } });
    const alt = S.dipDocToRawItem(drucksache);
    A.notEqual(G.fingerprint(alt), G.fingerprint(items.find(i => i.id === "dip-rede-1001")));
    A.equal(alt.id, "dip-1001", "Kennung bestehender Drucksachen bleibt");
  });
  await test("Unklare Textstelle ergibt kein Dokument und eine Meldung", async () => {
    const doppelt = [rede("1004", "58", "Ina Doppelt, MdB, AfD", "10863C"), rede("1005", "58", "Ina Doppelt, MdB, AfD", "10863D")];
    const falscheSeite = rede("1006", "56", "Max Mustermann, MdB, CDU/CSU", "10901A");
    const fremderName = rede("1007", "59", "Nie Gesprochen, MdB, SPD", "10863A");
    const kurz = rede("1008", "60", "Berta Vorsitz, MdB, SPD", "10862D");
    const r = await lies([thema], { "/aktivitaet": p => p.has("f.person_id") ? [] : [...doppelt, falscheSeite, fremderName, kurz] });
    A.deepEqual(r.docs, []);
    A(r.zeilen.some(z => z === '[dip-redetext] {"reden":5,"mitText":0}'), r.zeilen.join("|"));
    A(!r.zeilen.join().includes("Doppelt"), "Kein Name im Protokoll");
    const zwischenfrage = { ...rede("1009", "56", "Max Mustermann, MdB, CDU/CSU", "10863A"), aktivitaetsart: "Zwischenfrage" };
    const m = R.wortmeldungen(PROTOKOLL), max = R.ausAktivitaet(FREMDE);
    A(R.schneide(max, m, [FREMDE]).startsWith("Frau Präsidentin! Zum 1. Punkt"));
    A.equal(R.schneide(max, m, [FREMDE, zwischenfrage]), null, "Zweite Wortmeldung auf derselben Seite");
  });
  await test("Andere Aktivitätsarten und widersprüchliche Fundstellen werden nicht zur Rede", async () => {
    const f = EIGENE.fundstelle;
    for (const falsch of [{ aktivitaetsart: "Zwischenfrage" }, { aktivitaetsart: "Frage" }, { dokumentart: "Drucksache" }, { titel: "" }, { titel: "Einwort" },
      { datum: "10.09.2026" }, { person_id: null }, { id: "x" }, { fundstelle: null }, { fundstelle: { ...f, seite: "xx" } },
      { fundstelle: { ...f, herausgeber: "BR" } }, { fundstelle: { ...f, dokumentnummer: "21/92" } },
      { fundstelle: { ...f, pdf_url: "https://fremd.example/btp/21/21091.pdf" } }]) A.equal(R.ausAktivitaet({ ...EIGENE, ...falsch }), null, JSON.stringify(falsch));
    A(R.ausAktivitaet({ ...EIGENE, aktivitaetsart: "Rede (zu Protokoll gegeben)" }));
    for (const v of [null, undefined, 7, "x", []]) A.equal(R.ausAktivitaet(v), null);
  });
  await test("Ausfall, leere Antwort und unbekanntes Format lassen den übrigen Abruf bestehen", async () => {
    const druck = { id: "700001", titel: "Raumfahrt", datum: "2026-09-04", dokumentart: "Drucksache", drucksachetyp: "Antrag",
      fundstelle: { pdf_url: "https://dserver.bundestag.de/btd/21/070/2107001.pdf" }, vorgangsbezug: [] };
    const basis = { "/drucksache": () => [druck] };
    const kaputt = () => new Response("nein", { status: 503 });
    let r = await lies([eigen, thema], { ...basis, "/plenarprotokoll-text": kaputt });
    A.deepEqual(ids(r), ["700001"]); A(r.zeilen.some(z => z === "[dip-redetext] unvollständig: dip-http-503"));
    r = await lies([eigen, thema], { ...basis, "/plenarprotokoll": kaputt });
    A.deepEqual(ids(r), ["1001", "700001"], "Eigene Reden brauchen die Protokolliste nicht");
    A(r.zeilen.some(z => z.startsWith("[dip-protokoll] unvollständig")));
    r = await lies([eigen, thema], { ...basis, "/aktivitaet": () => [], "/plenarprotokoll": () => [] });
    A.deepEqual(ids(r), ["700001"]); A.equal(r.von("/plenarprotokoll-text").length, 0);
    for (const text of ["", null, "Ein Text ohne jeden Aufbau. ".repeat(80), PROTOKOLL.replaceAll("10862", "20862").replaceAll("10863", "20863")]) {
      r = await lies([eigen, thema], { ...basis, "/plenarprotokoll-text": () => [protokollText({ text })] });
      A.deepEqual(ids(r), ["700001"]);
    }
    r = await lies([eigen, thema], { ...basis, "/plenarprotokoll-text": () => [protokollText({ id: "5901" })] });
    A.deepEqual(ids(r), ["700001"], "Ein fremdes Protokoll wird nicht benutzt");
    r = await lies([eigen, thema], { ...basis, "/plenarprotokoll-text": () => new Response("<html>", { headers: { "content-type": "text/html" } }) });
    A(r.zeilen.some(z => z === "[dip-redetext] unvollständig: dip-antworttyp"));
  });
  await test("Mengen bleiben je Profil begrenzt und passen in den Sourcejob; Abschaltung wirkt", async () => {
    const viele = Array.from({ length: 30 }, (_, i) => rede(String(2000 + i), "56", "Max Mustermann, MdB, CDU/CSU", "10863A",
      { fundstelle: { ...FREMDE.fundstelle, id: String(6000 + i), dokumentnummer: `21/${60 + i}`, pdf_url: `https://dserver.bundestag.de/btp/21/210${60 + i}.pdf` } }));
    const text = p => { const i = Number(p.get("f.id")) - 6000; return [protokollText({ id: String(6000 + i), dokumentnummer: `21/${60 + i}` })]; };
    const r = await lies([thema], { "/aktivitaet": p => p.has("f.person_id") ? [] : viele, "/plenarprotokoll-text": text });
    A.equal(r.docs.length, R.JE_PROFIL, r.zeilen.join("|")); A(r.von("/plenarprotokoll-text").length <= R.MAX_PROTOKOLLE);
    // Ohne ausdrückliches „on“ sind die Reden aus, auch nach einem Deployment ohne gesetzten Schalter.
    for (const env of [{ HELMUT_DIP_REDEN: undefined }, { HELMUT_DIP_REDEN: "" }, { HELMUT_DIP_REDEN: "off" }, { HELMUT_DIP_REDEN: "1" }, { HELMUT_DIP_VOLLTEXT: "off" }]) {
      const aus = await lies([eigen, thema], {}, env);
      A.deepEqual(aus.docs, []); A.equal(aus.von("/plenarprotokoll-text").length, 0); A.equal(aus.von("/plenarprotokoll").length, 0);
    }
    A(!R.aktiv({})); A(R.aktiv({ HELMUT_DIP_REDEN: " On " }));
  });
  await test("Verfälschter Beleg wird abgewiesen", async () => {
    const row = zeile((await lies([eigen])).docs.find(d => d.id === "1001"));
    A(Q.lese(row));
    const mit = fn => { const k = structuredClone(row); fn(k.raw.helmutDipQuellfelder, k); return Q.lese(k); };
    A.equal(mit(q => { q.rede.redner = "Jemand Anderes"; }), null); A.equal(mit(q => { q.rede.seite = "1"; }), null);
    A.equal(mit(q => { q.herkunft = "dip-api-drucksache"; }), null); A.equal(mit((q, k) => { k.url = k.url.replace("1001", "1002"); }), null);
  });
  await test("App nennt Fundstelle, Quelle, Kürzung und die richtige Protokollseite", async () => {
    const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
    const quelle = fs.readFileSync(path.join(__dirname, "parlamentsdaten-quellen-ui-test.js"), "utf8");
    const code = quelle.slice(quelle.indexOf("function loadClient()"), quelle.indexOf("\nconst api = loadClient();"));
    const api = vm.runInNewContext(code + "\nloadClient()", { root: path.resolve(__dirname, ".."), fs, vm, assert: A, console, path, URL, URLSearchParams, Intl, Date });
    const row = zeile((await lies([eigen])).docs.find(d => d.id === "1001"));
    const { sourceNotice } = H.quellenhinweisFelder(row, row.url);
    const html = api.renderSourceNotice({ sourceId: "dip", url: row.url, sourceNotice }, row.url);
    A(html.includes("BT-PlPr. 21/91, S. 10862C. Quelle: Deutscher Bundestag/Bundesrat – DIP."), html);
    A(html.includes('href="https://dserver.bundestag.de/btp/21/21091.pdf#P.10862"')); A(html.includes('href="https://dip.bundestag.de/"'));
    A(html.includes("Beifall und Zwischenrufe sind ausgelassen"));
    A.deepEqual(H.quellenhinweisFelder(row, "https://dip.bundestag.de/x").sourceNotice, undefined);
    for (const falsch of [{ originalUrl: "https://dserver.bundestag.de/btp/21/21092.pdf#P.10862" }, { originalUrl: "https://fremd.example/" }, { scope: "x" }, { articleUrl: "https://dip.bundestag.de/" }])
      A.equal(api.renderSourceNotice({ sourceId: "dip", url: row.url, sourceNotice: { ...sourceNotice, ...falsch } }, row.url), "", JSON.stringify(falsch));
  });
  console.log(`${anzahl}/${anzahl} Gruppen zu Reden bestanden; kein echter DIP-Abruf.`);
})().catch(e => { console.error(e.stack); process.exitCode = 1; });
