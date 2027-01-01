"use strict";
// Ausschuss-, Personen- und Textbezug aus DIP. Attrappen nach der OpenAPI 1.5 des
// Bundestags; kein Netz, kein Speicher, kein Modell, keine echten Personen.
const A = require("node:assert/strict");
const DIP = require("../lib/helmut/dip");
const S = require("../lib/helmut/scheduler");
const D = require("../lib/helmut/dedup");
const Q = require("../lib/helmut/dip-quellfelder");
const N = require("../lib/helmut/dip-terminnachladung");
const amtlich = require("./fixtures/dip-vorgangsfakten-amtlich.json");

let zeit = Date.parse("2026-09-12T04:00:00Z");
const katalog = { retrievalPaths: [{ id: "rp-dip", legacy_source_id: "dip", publisher_id: "publisher-dip.bundestag.de",
  method: "api", parser: "dip-json", url: "https://search.dip.bundestag.de/api/v1", status: "healthy", activation_mode: "always_on" }] };
const haushalt = { id: "mandat-a", parliamentType: "Bundestag", committee: "Haushaltsausschuss", focusTopics: ["Raumfahrt"] };
const verkehr = { id: "mandat-b", parliamentType: "Bundestag", committee: "Verkehrsausschuss", fullName: "Erika von der Beispielfrau" };
const FUELLTEXT = " Die Bundesregierung wird aufgefordert, dem Bundestag zeitnah zu berichten und die Mittel bereitzustellen.".repeat(4);

const drucksache = (nummer, titel, mehr = {}) => ({ id: String(700000 + Number(nummer.split("/")[1])), typ: "Dokument",
  titel, datum: "2026-09-04", drucksachetyp: "Gesetzentwurf", dokumentart: "Drucksache", dokumentnummer: nummer,
  herausgeber: "BT", wahlperiode: 21, urheber: [{ titel: "Bundesregierung", bezeichnung: "BRg" }],
  fundstelle: { id: "1", dokumentart: "Drucksache", herausgeber: "BT", datum: "2026-09-04", dokumentnummer: nummer,
    pdf_url: N.drucksachenUrl(nummer) }, vorgangsbezug: [], vorgangsbezug_anzahl: 0, ...mehr });
const person = (id, vorname, namenszusatz, nachname, mehr = {}) => ({ id, vorname, namenszusatz, nachname, typ: "Person",
  titel: nachname, funktion: "MdB", wahlperiode: [21], ...mehr });
const aktivitaet = (person_id, nummer, dokumentart = "Drucksache") => ({ id: "1", aktivitaetsart: "Kleine Anfrage", typ: "Aktivität",
  dokumentart, wahlperiode: 21, datum: "2026-09-09", titel: "x", person_id, vorgangsbezug_anzahl: 0,
  fundstelle: { dokumentart, dokumentnummer: nummer } });

function api(antworten) {
  const aufrufe = [];
  const fetch = async (url, options) => {
    const u = new URL(url), pfad = u.pathname.replace("/api/v1", "");
    A.equal(u.origin, "https://search.dip.bundestag.de");
    A(!url.includes("attrappe"), "Der Schlüssel gehört nur in den Header");
    A.equal(options.headers.Authorization, "ApiKey attrappe");
    aufrufe.push({ pfad, p: u.searchParams });
    const wert = antworten[pfad]?.(u.searchParams, aufrufe) ?? [];
    if (wert instanceof Response) return wert;
    const daten = Array.isArray(wert) ? { numFound: wert.length, cursor: "ende", documents: wert } : wert;
    return new Response(JSON.stringify(daten), { headers: { "content-type": "application/json" } });
  };
  return { fetch, aufrufe, von: pfad => aufrufe.filter(a => a.pfad === pfad) };
}
async function lies(profile, antworten, { personen = null, env = {} } = {}) {
  zeit += 3600000; // Basiscache abgelaufen
  const a = api(antworten);
  let reserviert = 0;
  const docs = await DIP.getQueueDocuments(profile, { now: () => zeit, deadlineMs: zeit + 60000, fetch: a.fetch, personen,
    env: { DIP_API_KEY: "attrappe", HELMUT_ANBIETER_STEUERUNG: "on", HELMUT_TERMINNACHLADUNG: "off", ...env },
    anbieterDeps: { reserviere: async () => { reserviert++; return { verfuegbar: true, erlaubt: true }; }, melde: async () => ({ verfuegbar: true }) } });
  A.equal(reserviert, a.aufrufe.length, "Jeder Abruf braucht eine Anbieterreserve");
  return { docs, ...a, nummern: docs.map(d => N.nummerAusUrl(d.url)) };
}
const zeile = doc => ({ ...D.toRawDocumentRow(S.dipDocToRawItem(doc)), created_at: new Date(zeit).toISOString() });
const sichtbar = (row, profil) => DIP.dokumentSichtbar(row, profil, katalog,
  [{ raw_document_id: row.id, source_id: "dip", retrieval_path_id: "rp-dip", original_url: row.url }]);

let anzahl = 0;
async function test(name, fn) { await fn(); anzahl++; console.log("PASS " + name); }
const stumm = async fn => {
  const alt = console.warn, zeilen = [];
  console.warn = (...w) => zeilen.push(w.join(" "));
  try { return { wert: await fn(), zeilen }; } finally { console.warn = alt; }
};

(async () => {
  await test("Überweisung an den eigenen Ausschuss bringt die Drucksache ohne Titeltreffer bis zum Mandat", async () => {
    const { wert: r } = await stumm(() => lies([haushalt, verkehr], {
      "/drucksache": p => p.has("f.dokumentnummer") ? [drucksache("21/6133", "Umsetzung einer Richtlinie")]
        : [drucksache("21/7860", "Begleitgesetz 2027"), drucksache("21/7900", "Ohne jeden Bezug")],
      "/vorgangsposition": () => amtlich.documents }));
    A.deepEqual(r.nummern, ["21/7860"], "Nur die an den Haushaltsausschuss überwiesene Vorlage");
    const abruf = r.von("/vorgangsposition")[0].p;
    A.equal(abruf.get("f.zuordnung"), "BT"); A.equal(abruf.get("f.wahlperiode"), "21");
    const row = zeile(r.docs[0]);
    A.match(row.summary, /Ausschussüberweisung laut DIP am 2026-\d{2}-\d{2}: Haushaltsausschuss \(federführend\); /);
    A(row.summary.includes("Finanzausschuss"), "Mandatsneutral: alle Ausschüsse, nicht nur der eigene");
    A(Q.lese(row), "Der gebundene Metadatenbeleg bleibt gültig");
    A.equal(sichtbar(row, haushalt), true);
    A.equal(sichtbar(row, verkehr), false);
    A.equal(sichtbar(row, { ...haushalt, parliamentType: "Landtag" }), false);
    A.equal(Q.auszugOhneMetadaten(row.summary, Q.quellenangaben(row)), "", "Eine DIP-Angabe zählt nicht als Dokumenttext");
  });
  await test("Fehlende Drucksachen werden in einem Abruf nachgeladen, Fremdes wird nicht übernommen", async () => {
    const umwelt = { id: "mandat-c", parliamentType: "Bundestag", stellvertretende_ausschuesse: ["Ausschuss für Umwelt, Klimaschutz, Naturschutz und nukleare Sicherheit"] };
    const { wert: r } = await stumm(() => lies([umwelt], {
      "/drucksache": p => p.has("f.dokumentnummer") ? [drucksache("21/6133", "A"), drucksache("21/6668", "B"), drucksache("21/1", "Fremd")] : [],
      "/vorgangsposition": () => amtlich.documents }));
    A.deepEqual(r.nummern.sort(), ["21/6133", "21/6668"]);
    A.deepEqual(r.von("/drucksache").at(-1).p.getAll("f.dokumentnummer").sort(), ["21/6133", "21/6668"]);
  });
  await test("Person wird eindeutig bestimmt; ihre Drucksachen erreichen nur ihr Mandat", async () => {
    const text = "Deutscher Bundestag Drucksache 21/7001. Kleine Anfrage der Abgeordneten Max Muster, Erika von der Beispiel-\nfrau und der Fraktion." + FUELLTEXT;
    const { wert: r } = await stumm(() => lies([haushalt, verkehr], {
      "/drucksache": () => [drucksache("21/7001", "Sanierung einer Schleuse"), drucksache("21/7002", "Anderes")],
      "/drucksache-text": p => p.getAll("f.id").map(id => ({ ...drucksache("21/" + (Number(id) - 700000), "x"), text })),
      "/person": () => [person("55", "Erika", "von der", "Beispielfrau"), person("56", "Erich", undefined, "Beispielfrau")],
      "/aktivitaet": () => [aktivitaet("55", "21/7001"), aktivitaet("56", "21/7002"), aktivitaet("55", "21/93", "Plenarprotokoll")]
    }, { personen: new Map([["mandat-b", "Dr. Erika von der Beispielfrau"]]) }));
    A.deepEqual(r.von("/person")[0].p.getAll("f.person"), ["Beispielfrau"]);
    A.deepEqual(r.von("/aktivitaet")[0].p.getAll("f.person_id"), ["55"]);
    A.deepEqual(r.nummern, ["21/7001"]);
    const row = zeile(r.docs[0]);
    A.equal(sichtbar(row, verkehr), true); A.equal(sichtbar(row, haushalt), false);
    A.equal(sichtbar(row, { ...verkehr, fullName: "Erika Beispielfrau" }), false, "Kein Teilname");
  });
  await test("Mehrdeutige, unvollständige oder fremde Personentreffer ergeben keine Zuordnung", async () => {
    const zwei = [person("55", "Erika", "von der", "Beispielfrau"), person("57", "Erika", "von der", "Beispielfrau")];
    for (const antwort of [zwei, { numFound: 140, cursor: "x", documents: zwei.slice(0, 1) }, [],
      [person("55", "Erika", "von der", "Beispielfrau", { wahlperiode: [17] })],
      [person("55", "Erika", "von der", "Beispielfrau", { funktion: "LMin" })]]) {
      const { wert: r, zeilen } = await stumm(() => lies([verkehr], { "/person": () => antwort },
        { personen: new Map([["mandat-b", "Erika von der Beispielfrau"]]) }));
      A.equal(r.von("/aktivitaet").length, 0);
      A(zeilen.some(z => z.includes("nicht eindeutig zugeordnet: 1")), "Fehlende Zuordnung bleibt sichtbar");
      A(!zeilen.join().includes("Beispielfrau"), "Kein Name im Protokoll");
    }
    const ohne = await stumm(() => lies([verkehr], {}));
    A.equal(ohne.wert.von("/person").length, 0, "Ohne freigegebenen Katalognamen geht kein Name an DIP");
  });
  await test("Amtlicher Text kommt aus der API auch für das 13. Dokument und ohne PDF", async () => {
    const profile = [{ ...haushalt, focusTopics: ["Schleuse"] }, { ...verkehr, fullName: "", focusTopics: ["Brücke"] }];
    const liste = Array.from({ length: 16 }, (_, i) => drucksache("21/" + (7100 + i), i % 2 ? "Schleuse " + i : "Brücke " + i));
    const text = id => `Deutscher Bundestag Drucksache ${id}.` + FUELLTEXT;
    const { wert: r } = await stumm(() => lies(profile, { "/drucksache": () => liste,
      "/drucksache-text": p => { A(p.getAll("f.id").length <= 10); return liste.filter(d => p.getAll("f.id").includes(d.id)).map(d => ({ ...d, text: text(d.id) })); } }));
    A.equal(r.docs.length, 16);
    for (const d of r.docs) {
      const item = S.dipDocToRawItem(d), row = D.toRawDocumentRow(item);
      A(row.summary.includes(`Drucksache ${d.id}.`), row.summary.slice(0, 80));
      A(Q.auszugOhneMetadaten(row.summary, Q.quellenangaben(row)).length >= 200, "Text erreicht das Verstehen");
    }
    const V = require("../lib/helmut/dip-volltext"), items = r.docs.map(d => S.dipDocToRawItem(d));
    delete items[15].dipVolltext;
    const pdf = [];
    await V.anreichern(items, { env: {}, fetchUrl: async url => { pdf.push(url); throw Object.assign(new Error("x"), { statusCode: 404 }); } });
    A.deepEqual(pdf, [items[15].url], "Das PDF ist nur noch Rückfall");
  });
  await test("Fremder, fehlender und zu großer Text bleibt aus und wird gemeldet", async () => {
    const liste = [drucksache("21/7201", "Raumfahrt eins"), drucksache("21/7202", "Raumfahrt zwei"), drucksache("21/7203", "Raumfahrt drei")];
    const lang = "Deutscher Bundestag. " + FUELLTEXT;
    const { wert: r, zeilen } = await stumm(() => lies([haushalt], { "/drucksache": () => liste,
      "/drucksache-text": p => {
        const ids = p.getAll("f.id");
        if (ids.includes(liste[0].id)) return [{ ...liste[0], text: "x".repeat(1200000) }];
        return ids.map(id => liste.find(d => d.id === id)).map(d => d === liste[1] ? { ...d, text: lang }
          : { ...d, text: lang, fundstelle: { ...d.fundstelle, pdf_url: N.drucksachenUrl("21/9999") } });
      } }, { env: { HELMUT_CRAWL_MAX_RESPONSE_BYTES: "1000000" } }));
    A.deepEqual(r.docs.map(d => [N.nummerAusUrl(d.url), Boolean(d.volltext)]).sort(),
      [["21/7201", false], ["21/7202", true], ["21/7203", false]]);
    A(zeilen.some(z => z.includes('"dokumente":3,"mitText":1')));
    const aus = await stumm(() => lies([haushalt], { "/drucksache": () => liste }, { env: { HELMUT_DIP_VOLLTEXT: "off" } }));
    A.equal(aus.wert.von("/drucksache-text").length, 0);
  });
  await test("Ausfall der Zusatzlisten lässt den regulären Abruf bestehen und wird gemeldet", async () => {
    const kaputt = () => new Response("nein", { status: 500 });
    const { wert: r, zeilen } = await stumm(() => lies([haushalt, verkehr], { "/drucksache": () => [drucksache("21/7301", "Raumfahrt")],
      "/vorgangsposition": kaputt, "/person": kaputt, "/drucksache-text": kaputt }, { personen: new Map([["mandat-b", "Erika Beispielfrau"]]) }));
    A.deepEqual(r.nummern, ["21/7301"]);
    for (const name of ["ueberweisung", "person", "text"]) A(zeilen.some(z => z.startsWith(`[dip-${name}] unvollständig: dip-http-500`)), name);
  });
  await test("Überweisung ohne eigene Drucksachennummer wird nicht geraten", async () => {
    const ohne = structuredClone(amtlich.documents[0]);
    delete ohne.beschlussfassung[0].dokumentnummer;
    const { wert: r, zeilen } = await stumm(() => lies([haushalt], { "/vorgangsposition": () => [ohne] }));
    A.deepEqual(r.docs, []); A(zeilen.some(z => z.includes("ohne zuordenbare Drucksache: 1")));
    const B = require("../lib/helmut/dip-bezug");
    const eigen = { ...ohne, beschlussfassung: [], dokumentart: "Drucksache", fundstelle: { dokumentnummer: "21/8000" } };
    A.deepEqual([...B.ueberweisungen([eigen]).jeNummer.keys()], ["21/8000"]);
  });
  await test("Sourcejob gibt nur den im Katalog freigegebenen Namen weiter", async () => {
    const P = require("../lib/helmut/scalable-pipeline"), M = require("../lib/helmut/quellenarchitektur/model");
    const { personalPackageKeyFor } = require("../lib/helmut/quellenarchitektur/profile-packages");
    const profil = id => ({ id, name: "Synthetisch", fullName: "Nicht Freigegeben", party: "SPD", parliamentType: "Bundestag",
      state: "Niedersachsen", focusTopics: ["Arbeit"], profileActive: true });
    let personen;
    await P.HANDLER.source_fetch({ id: "s", tenantId: null, freshnessWindow: "2026-11-13T00Z", payload: { art: "dip-geteilt",
      quelle: { id: "dip", retrievalPathId: "rp-dip", url: "https://search.dip.bundestag.de/api/v1", crawlMethod: "dip" } } }, {
      env: { HELMUT_SCALABLE_PIPELINE: "on", DIP_API_KEY: "attrappe" }, now: () => zeit,
      klassen: { belege: async () => ({ erlaubt: true, slot: "s" }), gebeFrei: async () => {} },
      listFullProfiles: async () => [profil("mandat-a"), profil("mandat-b")],
      leseDipKatalog: async () => ({ packages: [{ id: "p", key: personalPackageKeyFor("mandat-a"), status: "active" }],
        packagePaths: [{ package_id: "p", retrieval_path_id: "rp-mandat-a-news" }],
        retrievalPaths: [...katalog.retrievalPaths, { id: "rp-mandat-a-news", legacy_source_id: "mandat-a-news", status: "healthy",
          activation_mode: "always_on", method: "rss", publisher_id: M.GDELT_PUBLISHER_ID,
          url: require("../lib/helmut/gdelt-suche").suchadresse('"Erika Beispielfrau"') }] }),
      dipQueueDocuments: async (_ziel, opts) => { personen = opts.personen; return []; }, dipDocToRawItem: d => d,
      persistRohdokumente: async () => ({ ok: true, neuIds: [], bestaetigteIds: [], quellenstaende: {}, fundstellenBestaetigt: true })
    }, { auftragsDeadlineMs: zeit + 120000 });
    A.deepEqual([...personen], [["mandat-a", "Erika Beispielfrau"], ["mandat-b", ""]]);
  });
  // Quittung je eigenem Ausschuss.
  const position = (nummer, datum, ...ausschuesse) => ({ id: nummer, zuordnung: "BT", datum, dokumentart: "Drucksache",
    fundstelle: { dokumentnummer: nummer }, ueberweisung: ausschuesse.map((ausschuss, i) => ({ ausschuss, federfuehrung: i === 0 })) });
  const GES = "Ausschuss für Gesundheit", AUS = "Ausschuss für Arbeit und Soziales", FAM = "Ausschuss für Bildung, Familie, Senioren, Frauen und Jugend";
  const fach = { id: "mandat-f", parliamentType: "Bundestag", committee: AUS, focusTopics: ["Pflege", "Familie"] };
  const zwei = { ...fach, deputyCommittees: [GES] };
  const stand = r => new Map(DIP.queueAusschussstand(r.docs).map(a => [a.ausschuss, `${a.geliefert} von ${a.ueberwiesen}`]));
  const belegt = r => DIP.queueAusschussstand(r.docs).filter(a => a.geliefert === a.ueberwiesen).map(a => a.ausschuss);
  const vorlagen = (start, n) => Array.from({ length: n }, (_, i) => "21/" + (start + i));
  await test("Vorlagen fremder Ausschüsse verdrängen nie eigene, auch nicht über Schwerpunkte", async () => {
    // Lage vom 31.12.: fünf Vorlagen an den eigenen Ausschuss, je zwei neuere nur an Schwerpunkt-Ausschüsse.
    const eigene = vorlagen(7601, 5), fremde = [["21/7701", GES], ["21/7702", GES], ["21/7703", FAM], ["21/7704", FAM]];
    const { wert: r } = await stumm(() => lies([fach], {
      "/drucksache": () => [...eigene, ...fremde.map(([n]) => n)].map(n => drucksache(n, "Vorlage " + n)),
      "/vorgangsposition": () => [...fremde.map(([n, a]) => position(n, "2026-09-11", a)), ...eigene.map(n => position(n, "2026-09-01", AUS))] }));
    A.deepEqual([...r.nummern].sort(), eigene, "Alle eigenen, keine fremde");
    A.deepEqual(DIP.queueAusschussstand(r.docs), [{ ausschuss: "arbeit-soziales", geliefert: 5, ueberwiesen: 5 }], "Nur eigene Ausschüsse");
  });
  await test("Die Höchstzahl je Mandat bleibt; was darüber liegt, ist nicht belegt", async () => {
    const viele = vorlagen(7510, 30);
    const { wert: r } = await stumm(() => lies([fach], { "/drucksache": () => viele.map(n => drucksache(n, "Vorlage " + n)),
      "/vorgangsposition": () => viele.map(n => position(n, "2026-09-10", AUS)) }));
    A.deepEqual(r.nummern, [...viele].reverse().slice(0, 24), "Jüngste zuerst, höchstens 24");
    A.equal(stand(r).get("arbeit-soziales"), "24 von 30"); A.deepEqual(belegt(r), []);
  });
  await test("Ältere Vorlage zählt ab dem Überweisungstag: geladen, ausgewertet und in der Lage lesbar", async () => {
    const alt = doc => ({ ...doc, datum: "2026-07-01", fundstelle: { ...doc.fundstelle, datum: "2026-07-01" } });
    const akten = [...vorlagen(7601, 12).map(n => alt(drucksache(n, "Alte Vorlage " + n))), ...vorlagen(7701, 4).map(n => drucksache(n, "Neue Vorlage " + n))];
    // Wie DIP: Der Datumsfilter gilt dem Datum der Drucksache.
    const { wert: r } = await stumm(() => lies([fach], {
      "/drucksache": p => akten.filter(d => (!p.has("f.datum.start") || d.datum >= p.get("f.datum.start"))
        && (!p.has("f.dokumentnummer") || p.getAll("f.dokumentnummer").includes(d.dokumentnummer))),
      "/vorgangsposition": () => akten.map(d => position(d.dokumentnummer, "2026-09-10", AUS)) }));
    A.equal(stand(r).get("arbeit-soziales"), "16 von 16", "Zuvor kamen hier nur 4 von 16 an");
    A(belegt(r).includes("arbeit-soziales"));
    const row = zeile(r.docs.find(d => d.date.startsWith("2026-07-01"))), R = require("../lib/helmut/artikel-tagesrelevanz");
    const am = tag => ({ jetztMs: Date.parse(tag + "T06:00:00Z"), tage: R.TAGE_AMTLICH });
    A.equal(R.pruefe(row, am("2026-09-12")).geeignet, true);
    A.equal(R.istBestaetigtAbgelaufen(row, am("2026-09-12")), false);
    A.equal(R.pruefe(row, am("2026-10-01")).geeignet, false, "Auch die Überweisung veraltet");
    A.equal(R.istBestaetigtAbgelaufen(row, am("2026-10-01")), true);
    const ohne = { ...row, summary: row.summary.replace(" am 2026-09-10", "") };
    A.equal(R.pruefe(ohne, am("2026-09-12")).geeignet, false, "Ohne belegten Tag gilt nur das Dokumentdatum");
    A.equal(sichtbar(ohne, fach), true, "Bestand ohne Tag bleibt dem Mandat zugeordnet");
    const angaben = Q.quellenangaben(row);
    A.equal(angaben.dokumentdatum, "2026-07-01", "Das Datum der Vorlage wird nicht umgedeutet");
    A.equal(angaben.ueberweisungLautDIP.datum, "2026-09-10");
    A.deepEqual(angaben.ueberweisungLautDIP.ausschuesse, [AUS + " (federführend)"]);
    // Der Leser der Lage filtert sonst nach dem Datum der Drucksache.
    const S2 = require("../lib/helmut/storage"), pfade = [];
    const gelesen = async dok => S2.listAktuelleLageQuellen(["ko-1"], new Date("2026-09-12T06:00:00Z"), { ready: () => true, request: async pfad => {
      pfade.push(decodeURIComponent(pfad));
      return pfad.includes("source_id=eq.dip") && pfad.includes("offset=0") ? [{ knowledge_object_id: "ko-1", raw_documents: dok }] : []; } });
    const roh = { ...row, source_id: "dip", dip_quellfelder: row.raw.helmutDipQuellfelder };
    A.equal((await gelesen(roh)).length, 1);
    A(pfade.some(p => p.includes("summary=like.*Ausschussüberweisung laut DIP am *") && p.includes("published_at=lt.")));
    A.equal((await gelesen({ ...roh, summary: roh.summary.replace("2026-09-10", "2026-07-20") })).length, 0, "Alte Überweisung bleibt draußen");
    const belege = require("../lib/helmut/lage-quellenbeleg").baueEingabe([{ id: "ko-1", vorgang_id: "vg-1" }], { "vg-1": [roh] }, new Date("2026-09-12T06:00:00Z"));
    A.equal(belege[0].quellenbelege[0].veroeffentlichtAm, "2026-07-01");
    A.equal(belege[0].quellenbelege[0].dokumentangaben.ueberweisungLautDIP.datum, "2026-09-10");
  });
  await test("Überweisungen außerhalb des Auswertungsfensters zählen weder als Bedarf noch als Lieferung", async () => {
    const R = require("../lib/helmut/artikel-tagesrelevanz"), T = (n) => new Date(zeit + 3600000 - n * 86400000).toISOString().slice(0, 10);
    const akten = vorlagen(7801, 3).map(n => drucksache(n, "Vorlage " + n)).map(d => ({ ...d, datum: "2026-07-01", fundstelle: { ...d.fundstelle, datum: "2026-07-01" } }));
    const tage = [T(3), T(R.TAGE_AMTLICH - 1), T(R.TAGE_AMTLICH + 2)];
    const { wert: r, zeilen } = await stumm(() => lies([fach], {
      "/drucksache": p => akten.filter(d => p.has("f.dokumentnummer") && p.getAll("f.dokumentnummer").includes(d.dokumentnummer)),
      "/vorgangsposition": () => akten.map((d, i) => position(d.dokumentnummer, tage[i], AUS)) }));
    A.equal(stand(r).get("arbeit-soziales"), "2 von 2");
    A(zeilen.some(z => z.includes("außerhalb des Auswertungsfensters: 1")), "Das Ausgelassene wird benannt");
    // Was als geliefert zählt, muss die Tagesauswahl auch lesen.
    for (const d of r.docs) A.equal(R.pruefe(zeile(d), { jetztMs: zeit, tage: R.TAGE_AMTLICH }).geeignet, true, d.url);
  });
  await test("Ältere Vorlage mit Auszug und Lektürebeleg besteht die Vorauswahl der Lage", async () => {
    const S2 = require("../lib/helmut/storage"), L = require("../lib/helmut/quellen-lektuerebeleg"), AB = require("../lib/helmut/artikel-abschnitte");
    const jetzt = new Date("2026-09-12T06:00:00Z"), B = require("../lib/helmut/dip-bezug");
    const roh = drucksache("21/7601", "Entwurf eines Gesetzes zur Stärkung der Tarifbindung");
    const doc = { ...DIP.normalizeDrucksache({ ...roh, datum: "2026-07-01", fundstelle: { ...roh.fundstelle, datum: "2026-07-01" } }),
      ueberweisung: B.ueberweisungstext([{ ausschuss: AUS, federfuehrung: true, datum: "2026-09-10" }]),
      volltext: { auszug: "Die Bundesregierung will die Tarifbindung stärken und öffentliche Aufträge an Tariftreue knüpfen. ".repeat(28).trim(), zeichen: 2800, hash: "abcdabcdabcdabcd" } };
    const row = D.toRawDocumentRow(S.dipDocToRawItem(doc));
    A(row.summary.length > 1400);
    const voll = { ...row, source_id: "dip", retrieved_at: "2026-09-11T05:00:00+00:00", dip_quellfelder: row.raw.helmutDipQuellfelder };
    const { abschnitte, ...meta } = AB.segmentiere(voll.summary);
    const b = L.quellenLektuereBeleg(L.quelleMitAbschnitt(voll, 0, null, { ...meta, ...abschnitte[0] }), 2);
    const q = { dokumentId: voll.id, hashVersion: 2, quellenHash: b.quellenHash, textstandHash: b.textstandHash, abschnitt: b.abschnitt, geleseneAbschnitte: [b.textstandHash] };
    const ko = { id: "ko-1", vorgang_id: "vg-1", ko_version: 1, source_document_count: 1, understanding_status: "complete", status: "active",
      headline: "Tarifbindung stärken", was_ist_passiert: "Die Bundesregierung will die Tarifbindung stärken.",
      classification_confidence: { helmut_quellen_lektuere: { version: 2, vorgangId: "vg-1", koVersion: 1, quellen: [q], belegHash: L.hash([2, "vg-1", 1, [q]]) } } };
    // Wie PostgREST: nur die angeforderten Spalten kommen zurück.
    const rows = await S2.listAktuelleLageQuellen(["ko-1"], jetzt, { ready: () => true, request: async pfad => {
      if (!pfad.includes("source_id=eq.dip") || !pfad.includes("offset=0")) return [];
      const felder = /raw_documents!inner\((.*?)\)&/.exec(decodeURIComponent(pfad))[1].split(",").map(f => f.split(":")[0]);
      return [{ knowledge_object_id: "ko-1", raw_documents: Object.fromEntries(felder.map(f => [f, voll[f] ?? null])) }]; } });
    A.equal(rows.length, 1);
    const baue = (d, vorauswahl) => require("../lib/helmut/lage-quellenbeleg").baueEingabe([ko], { "vg-1": [d] }, jetzt, {}, null, { metadatenVorauswahl: vorauswahl });
    A.equal(baue(voll, false).length, 1, "Endfassung");
    A.equal(baue(rows[0].raw_documents, true).length, 1, "Vorauswahl");
    const { source_name, ...ohne } = rows[0].raw_documents;
    A(source_name); A.equal(baue(ohne, true).length, 0, "Gegenprobe: ohne Herausgeber passt der Lektürebeleg nicht");
  });
  await test("Der Personenbezug behält das Datumsfenster, am selben Tag geht federführend vor", async () => {
    const B = require("../lib/helmut/dip-bezug");
    const { wert: r } = await stumm(() => lies([verkehr], { "/person": () => [person("55", "Erika", "von der", "Beispielfrau")],
      "/aktivitaet": () => [aktivitaet("55", "21/7001")], "/drucksache": () => [] }, { personen: new Map([["mandat-b", "Erika von der Beispielfrau"]]) }));
    A(r.von("/drucksache").at(-1).p.has("f.datum.start"));
    const ziel = feder => [{ ausschuss: AUS, federfuehrung: feder, datum: "2026-09-10" }];
    A.deepEqual(B.nummernFuerProfil(new Map([["21/9", ziel(false)], ["21/8", ziel(true)]]), fach), ["21/8", "21/9"]);
  });
  await test("Belegt ist ein Ausschuss nur mit allen überwiesenen Drucksachen, auch bei Sammelvorlagen", async () => {
    const lauf = async (geliefert, positionen) => (await stumm(() => lies([zwei], {
      "/drucksache": () => geliefert.map(n => drucksache(n, "Vorlage " + n)), "/vorgangsposition": () => positionen })));
    const an = (nummern, ...aus) => nummern.map(n => position(n, "2026-09-10", ...aus));
    const dreissig = await lauf(["21/8101"], an(vorlagen(8101, 30), AUS));
    A.equal(stand(dreissig.wert).get("arbeit-soziales"), "1 von 30"); A(!belegt(dreissig.wert).includes("arbeit-soziales"));
    A(dreissig.zeilen.some(z => z === "[dip-ueberweisung] arbeit-soziales: 1 von 30 überwiesenen Drucksachen geliefert"));
    const sammel = await lauf(["21/8200"], [position("21/8200", "2026-09-10", GES, AUS, FAM), ...an(vorlagen(8201, 5), AUS)]);
    A.equal(stand(sammel.wert).get("arbeit-soziales"), "1 von 6", "Die Sammelvorlage ersetzt keine eigene Vorlage");
    A.deepEqual(belegt(sammel.wert).filter(k => k === "arbeit-soziales" || k === "gesundheit"), ["gesundheit"]);
    const alle = await lauf(vorlagen(8301, 4), an(vorlagen(8301, 4), AUS));
    A.equal(stand(alle.wert).get("arbeit-soziales"), "4 von 4"); A(belegt(alle.wert).includes("arbeit-soziales"));
    A(!alle.zeilen.some(z => z.startsWith("[dip-ueberweisung]")));
  });
  await test("Vollständig gelesen heißt: Gesamtzahl erreicht", async () => {
    const viele = Array.from({ length: 250 }, (_, i) => ({ id: String(i), zuordnung: "BT", datum: "2026-09-01" }));
    const lauf = antwort => stumm(() => lies([zwei], { "/vorgangsposition": antwort }));
    const faelle = {
      "leere Folgeseite": p => ({ numFound: 250, cursor: "a", documents: p.has("cursor") ? [] : viele.slice(0, 100) }),
      "stehender Cursor": p => ({ numFound: 250, cursor: "a", documents: p.has("cursor") ? viele.slice(100, 200) : viele.slice(0, 100) }),
      "doppelte Seite": p => ({ numFound: 200, cursor: p.has("cursor") ? "b" : "a", documents: viele.slice(0, 100) }),
      "ohne Gesamtzahl": () => ({ cursor: "a", documents: [] }),
      "Gesamtzahl fehlt auf einer Seite": p => p.has("cursor") ? { cursor: "b", documents: viele.slice(100, 250) }
        : { numFound: 250, cursor: "a", documents: viele.slice(0, 100) }
    };
    for (const [name, antwort] of Object.entries(faelle)) {
      const { wert, zeilen } = await lauf(antwort);
      A.deepEqual(belegt(wert), [], name);
      A(zeilen.some(z => z.startsWith("[dip-ueberweisung] unvollständig: dip-")), name);
    }
    for (const [name, antwort] of Object.entries({ "Feld fehlt": () => ({ cursor: "a", documents: [] }), "Text statt Zahl": () => ({ numFound: "0", cursor: "a", documents: [] }),
      "null": () => ({ numFound: null, cursor: "a", documents: [] }), "0 trotz Treffern": () => ({ numFound: 0, cursor: "a", documents: viele.slice(0, 100) }),
      "Fehlerantwort": () => new Response(JSON.stringify({ numFound: 0, documents: [] }), { status: 500, headers: { "content-type": "application/json" } }) }))
      A.deepEqual(belegt((await lauf(antwort)).wert), [], "numFound 0 nicht belegt: " + name);
    A(belegt((await lauf(() => ({ numFound: 0, cursor: "a", documents: [] }))).wert).includes("arbeit-soziales"), "Echte 0");
    const ganz = await lauf(p => { const ab = Number((p.get("cursor") || "s0").slice(1));
      return { numFound: 250, cursor: "s" + (ab + 100), documents: viele.slice(ab, ab + 100) }; });
    A.equal(ganz.wert.von("/vorgangsposition").length, 3);
    A.equal(stand(ganz.wert).get("arbeit-soziales"), "0 von 0", "Vollständig gelesen und nichts überwiesen ist belegt");
    A(belegt(ganz.wert).includes("arbeit-soziales"));
  });
  await test("Unvollständige, gestörte oder nicht zuordenbare Überweisungen belegen keinen Ausschuss", async () => {
    const basis = { "/drucksache": () => [drucksache("21/7401", "Achtes Änderungsgesetz")] };
    const eine = [position("21/7401", "2026-09-04", GES)];
    const faelle = {
      fehler: () => new Response("nein", { status: 500 }),
      seitengrenze: p => ({ numFound: 9999, cursor: "c" + (Number((p.get("cursor") || "c0").slice(1)) + 1), documents: eine })
    };
    for (const [name, antwort] of Object.entries(faelle)) {
      const { wert: r, zeilen } = await stumm(() => lies([zwei], { ...basis, "/vorgangsposition": antwort }));
      A.deepEqual(belegt(r), [], name); A(zeilen.some(z => z.startsWith("[dip-ueberweisung] unvollständig")), name);
    }
    const nichtGeliefert = await stumm(() => lies([zwei], { "/vorgangsposition": () => eine }));
    A(!belegt(nichtGeliefert.wert).includes("gesundheit"), "Überwiesen, aber die Drucksache fehlt");
    A(belegt(nichtGeliefert.wert).includes("arbeit-soziales"));
    const mit = async p => (await stumm(() => lies([zwei], { ...basis, "/vorgangsposition": () => [eine[0], { ...eine[0], id: "zwei", ...p }] }))).wert;
    A(belegt(await mit({})).includes("gesundheit"));
    A(!belegt(await mit({ fundstelle: {} })).includes("gesundheit"), "Zweite Überweisung ohne Nummer");
    A(!belegt(await mit({ beschlussfassung: [{ beschlusstenor: "Überweisung", dokumentnummer: "21/7401, unklar" }] })).includes("gesundheit"), "Eine Nummer unlesbar");
    for (const [erwartet, p] of [
      ["Ausschuss unbekannt: keine Angabe", { ueberweisung: [{ ausschuss: null }] }],
      ["Ausschuss unbekannt: Sonderausschuss Zukunft", { ueberweisung: [{ ausschuss: "Sonderausschuss Zukunft", federfuehrung: true }] }],
      ["ohne Ausschuss: 21/7401", { ueberweisung: undefined, beschlussfassung: [{ beschlusstenor: "Überweisung", dokumentnummer: "21/7401" }] }]
    ]) {
      const { wert, zeilen } = await stumm(() => lies([zwei], { ...basis, "/vorgangsposition": () => [eine[0], { ...eine[0], id: "zwei", ...p }] }));
      A.deepEqual(belegt(wert), [], erwartet);
      A(zeilen.some(z => z.startsWith("[dip-ueberweisung] nicht zuordenbar (1)") && z.endsWith(erwartet)), "Im Protokoll: " + erwartet);
    }
  });
  await test("Die Ausschussquittung steht im Ergebnis des Sourcejobs und besteht dessen Prüfung", async () => {
    const P = require("../lib/helmut/scalable-pipeline"), F = require("../lib/helmut/quellen-faelligkeit");
    zeit += 3600000;
    const a = api({}), profil = { ...zwei, name: "Synthetisch", fullName: "Synthetisch", party: "SPD", state: "Niedersachsen", profileActive: true };
    const lauf = await P.HANDLER.source_fetch({ id: "s", tenantId: null, freshnessWindow: "2026-11-13T00Z", payload: { art: "dip-geteilt",
      quelle: { id: "dip", retrievalPathId: "rp-dip", url: "https://search.dip.bundestag.de/api/v1", crawlMethod: "dip" } } }, {
      env: { HELMUT_SCALABLE_PIPELINE: "on", DIP_API_KEY: "attrappe", HELMUT_ANBIETER_STEUERUNG: "on", HELMUT_TERMINNACHLADUNG: "off" }, now: () => zeit,
      klassen: { belege: async () => ({ erlaubt: true, slot: "s" }), gebeFrei: async () => {} },
      listFullProfiles: async () => [profil], leseDipKatalog: async () => ({ packages: [], packagePaths: [], ...katalog }),
      dipQueueDocuments: (ziel, opts) => DIP.getQueueDocuments(ziel, { ...opts, klassen: null, slot: null, fetch: a.fetch,
        anbieterDeps: { reserviere: async () => ({ verfuegbar: true, erlaubt: true }), melde: async () => ({ verfuegbar: true }) } }),
      dipDocToRawItem: S.dipDocToRawItem,
      persistRohdokumente: async () => ({ ok: true, neuIds: [], bestaetigteIds: [], quellenstaende: {}, fundstellenBestaetigt: true })
    }, { auftragsDeadlineMs: zeit + 120000 });
    A.equal(lauf.abrufErgebnis.art, "keine-funde");
    A.deepEqual(lauf.abrufErgebnis.dipAusschuesse.find(a => a.ausschuss === "gesundheit"), { ausschuss: "gesundheit", geliefert: 0, ueberwiesen: 0 });
    const auftrag = { id: "00000000-0000-4000-8000-000000000001", tenantId: null, firstDueAt: "2026-11-13T00:00:00Z",
      payload: { quelle: { id: "dip", retrievalPathId: "rp-dip", url: "https://search.dip.bundestag.de/api/v1", crawlMethod: "dip" } } };
    const gueltig = ergebnis => {
      const basis = { version: 1, bindung: F.quellbindung(auftrag), bestaetigtAm: "2026-11-13T00:01:00.000Z", ergebnis };
      return Boolean(F.belegGueltig({ ...basis, belegHash: require("../lib/helmut/briefing-speicher").hash(basis) }, auftrag));
    };
    A.equal(gueltig(lauf.abrufErgebnis), true);
    for (const falsch of [[], null, ["gesundheit"], [{ ausschuss: "gesundheit", geliefert: 2, ueberwiesen: 1 }],
      [{ ausschuss: "Mandat Muster", geliefert: 0, ueberwiesen: 0 }], [{ ausschuss: "gesundheit", geliefert: 0 }],
      [1, 2].map(() => ({ ausschuss: "gesundheit", geliefert: 0, ueberwiesen: 0 }))])
      A.equal(gueltig({ ...lauf.abrufErgebnis, dipAusschuesse: falsch }), false, JSON.stringify(falsch));
  });
  await test("App nennt Quelle, Dokumentart, Nummer und den Weg zu den kostenlosen Daten", async () => {
    // Vorhandener Client-Bootstrap statt eines zweiten UI-Mocks.
    const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
    const quelle = fs.readFileSync(path.join(__dirname, "parlamentsdaten-quellen-ui-test.js"), "utf8");
    const code = quelle.slice(quelle.indexOf("function loadClient()"), quelle.indexOf("\nconst api = loadClient();"))
      .replace("{ renderSourceNotice,", "{ renderDipBeratungsstandKern, renderSourceNotice,");
    const api = vm.runInNewContext(code + "\nloadClient()", { root: path.resolve(__dirname, ".."), fs, vm, assert: A, console, path, URL, URLSearchParams, Intl, Date });
    const leer = href => api.renderDipBeratungsstandKern({ dipBeratungsstaende: [], dipDokumentUrl: href }, href);
    for (const [href, name] of [[N.drucksachenUrl("21/7860"), "BT-Drucksache 21/7860"], ["https://dserver.bundestag.de/btp/21/21091.pdf", "BT-Plenarprotokoll 21/91"],
      ["https://dserver.bundestag.de/brd/2026/0399-26.pdf", "BR-Drucksache 399/26"], ["https://dserver.bundestag.de/brd/2026/0399(B)-26.pdf", "BR-Drucksache 399/26(B)"]]) {
      const html = leer(href);
      A(html.includes(name + ". Quelle: Deutscher Bundestag/Bundesrat – DIP. <a href=\"https://dip.bundestag.de/\""), html || name);
      A(html.includes("Originaldaten kostenlos bei DIP"));
    }
    A.equal(leer("https://fremd.example/btd/21/078/2107860.pdf"), "");
    const href = N.drucksachenUrl("21/7860");
    A(api.renderDipBeratungsstandKern({ dipBeratungsstaende: [{ version: 1, vorgangId: "5", artikelUrl: href, originalUrl: "https://dip.bundestag.de/vorgang/-/5",
      folgestand: "unbekannt", titel: "T", stand: "Überwiesen", schritte: [], gelesenAm: null }] }, href).includes("<p>BT-Drucksache 21/7860. Quelle: Deutscher Bundestag/Bundesrat – DIP."));
  });
  console.log(`${anzahl}/${anzahl} DIP-Bezugsgruppen bestanden; kein echter DIP-Abruf.`);
})().catch(e => { console.error(e.stack); process.exitCode = 1; });
