"use strict";
// Vorfall aus dem lokalen Wochenlauf (`live-woche`, 02.02.2027): Zwölf ältere Vorgänge des Hauptausschusses belegten alle
// Plätze der Lage, die Mitteilung des Tages zur Stellvertretung fiel heraus. Und eine Meldung nur über Berlin und
// Brandenburg stand in der Lage eines Mandats aus Niedersachsen. Geprüft wird der echte Lagepfad, ersetzt ist nur der
// Speicher. Alle Meldungen und Mandate sind erfunden. Kein Netz, kein Modell.
const echteRechte = require("./fixtures/quellenrechte-offen")();
const A = require("node:assert/strict"), { mock } = require("node:test");
const JETZT = Date.parse("2026-11-11T05:10:00Z"); // Mittwoch, 06:10 Uhr in Berlin
mock.timers.enable({ apis: ["Date"], now: JETZT });
const L = require("../lib/helmut/lage"), storage = require("../lib/helmut/storage"), ai = require("../lib/helmut/ai");
const metadaten = require("./fixtures/lage-quellenmetadaten");

const TAG = 86400000, vor = tage => new Date(JETZT - tage * TAG).toISOString(), GESTERN = "2026-11-10T11:30:00.000Z";
const mandat = (id, state, extra = {}) => ({ id, parliamentType: "Bundestag", state, committees: ["Ausschuss für Arbeit und Soziales"],
  deputyCommittees: ["Ausschuss für Gesundheit"], ...extra });
const NORD = mandat("lokal-nord", "Niedersachsen"), MITTE = mandat("lokal-mitte", "Brandenburg");
function vorgang(id, titel, { text = `Die Beteiligten haben ihren gemeinsamen Vorschlag ${id} am Montag öffentlich vorgestellt.`, am = vor(4), ebene = "unknown", docs, url, koText } = {}) {
  const ko = { id: "ko-vg-" + id, vorgang_id: "vg-" + id, status: "neu", understanding_status: "complete", decision_level: ebene,
    headline: titel, was_ist_passiert: koText || text, updated_at: am, best_source_url: url || "https://example.org/" + id };
  return { ko, docs: docs || [{ id: "rd-" + id, title: titel, summary: text, url: ko.best_source_url, published_at: am, source_name: "Testquelle" }] };
}
const alt = n => Array.from({ length: n }, (_, i) => vorgang("alt" + i, `Tarifbindung im Betrieb Nummer ${i + 1} wird gestärkt`, { am: vor(3 + i / 10) }));
const klinik = (id, extra = {}) => vorgang(id, `Krankenhaus ${id} meldet Personal künftig digital`, { am: GESTERN, ...extra });

const ersetzt = ["v3StoreReady", "listKnowledgeObjects", "listKnowledgeObjectsByIds", "listMatchingResults", "listAktuelleLageQuellen",
  "getSourcesForVorgang", "getRenderedBriefingV3", "saveRenderedBriefingV3", "insertRenderedBriefingV3"];
const vorher = Object.fromEntries(ersetzt.map(n => [n, storage[n]])), kiVorher = ai.generateLageBriefing;
async function lage(profile, liste) {
  const pool = liste.map(x => x.ko), docs = Object.fromEntries(liste.map(x => [x.ko.vorgang_id, x.docs]));
  const nie = () => { throw new Error("Modell oder Schreiben unzulässig"); };
  Object.assign(storage, { v3StoreReady: () => true, listKnowledgeObjects: async () => pool,
    listKnowledgeObjectsByIds: async ids => pool.filter(k => ids.includes(k.id)),
    listMatchingResults: async ({ userId }) => { A.equal(userId, profile.id, "Nur das angefragte Mandat wird gelesen"); return []; },
    listAktuelleLageQuellen: metadaten(pool, id => docs[id]), getSourcesForVorgang: async id => docs[id] || [],
    getRenderedBriefingV3: async userId => { A.equal(userId, profile.id); return null; }, saveRenderedBriefingV3: nie, insertRenderedBriefingV3: nie });
  ai.generateLageBriefing = nie;
  const aus = await L.buildLageBriefing(profile, { cacheOnly: true });
  return { aus, ids: (aus.vorgaenge || []).map(k => k.vorgangId.slice(3)) };
}

let bestanden = 0, fehler = 0;
async function test(name, fn) {
  try { await fn(); bestanden++; console.log("PASS " + name); }
  catch (e) { fehler++; console.log(`FAIL ${name}: ${String(e.message).slice(0, 400)}`); }
}
const region = (titel, text, extra) => vorgang("region", titel, { text, am: GESTERN, ...extra });
const REGION = region("Mehr Beschäftigte in Beispielbetrieben", "In den Beispielbetrieben in Berlin und Brandenburg arbeiteten 1,3 Tausend Menschen.",
  { url: "https://www.statistik-berlin-brandenburg.de/presse/2026/beispiel" });
const nur = async (profile, x) => (await lage(profile, [x, vorgang("bund", "Bundestag berät die Tarifbindung")])).ids.includes("region");

(async () => {
  await test("Die Mitteilung des Tages bekommt trotz zwölf höher gewichteter Vorgänge einen Platz", async () => {
    const { ids } = await lage(NORD, [...alt(14), klinik("neu")]);
    A(ids.includes("neu"), "Die neue Meldung fehlt: " + ids);
    A.equal(ids.length, 12, "Die Obergrenze von zwölf Vorgängen bleibt");
    A.equal(ids.filter(id => id.startsWith("alt")).length, 11, "Nur ein Platz wird für die neue Meldung gebraucht");
  });
  await test("Neues steht vorn, verdrängt aber höchstens fünf ältere Vorgänge", async () => {
    const ohne = (await lage(NORD, alt(14))).ids, { ids } = await lage(NORD, [...alt(14), ...["a", "b", "c", "d", "e", "f"].map(x => klinik(x))]);
    A.equal(ids.length, 12);
    A(ids.slice(0, 5).every(id => /^[a-f]$/.test(id)), ids.join()); A.deepEqual(ids.slice(5), ohne.slice(0, 7));
    // Warten keine anderen passenden Vorgänge, belegt Neues auch mehr Plätze.
    const wenig = (await lage(NORD, [...alt(3), ...["a", "b", "c", "d", "e", "f", "g", "h"].map(x => klinik(x))])).ids;
    A.equal(wenig.length, 11); A.equal(wenig.filter(id => /^[a-h]$/.test(id)).length, 8);
  });
  await test("Ohne freie Not ändert sich nichts: wenige Vorgänge, nichts Neues, Neues schon in der Auswahl", async () => {
    A.equal((await lage(NORD, [...alt(5), klinik("neu")])).ids.length, 6);
    const ohne = (await lage(NORD, alt(14))).ids;
    A.deepEqual((await lage(NORD, [...alt(14), klinik("vorgestern", { am: "2026-11-09T11:00:00.000Z" })])).ids, ohne, "Vorgestern ist nicht neu");
    A.deepEqual((await lage(NORD, [...alt(14), klinik("kuenftig", { am: vor(-1) })])).ids, ohne, "Künftig datiert ist nicht neu");
  });
  await test("Auch wenn parlamentarischer Kontext Plätze braucht, bleibt die neue Meldung", async () => {
    const kontext = Array.from({ length: 6 }, (_, i) => {
      const thema = ["Raumfahrt", "Seeschifffahrt", "Jagd", "Fischerei", "Denkmalpflege", "Münzprägung"][i];
      const v = vorgang("kontext" + i, `Reform der ${thema}`, { text: `Der Bundestag hat den Gesetzentwurf zur Reform der ${thema} beschlossen. Die Vorlage wurde in dritter Lesung angenommen.`,
        am: new Date(Date.parse(GESTERN) - i * 3600000).toISOString(), ebene: "bund" });
      Object.assign(v.docs[0], { url: `https://www.bundestag.de/dokumente/textarchiv/2026/kw46-kontext-${i}-${100000 + i}`, source_name: "Deutscher Bundestag", source_type: "official", link_type: "direct" });
      return v;
    });
    const { ids } = await lage(NORD, [...alt(14), klinik("neu"), ...kontext]);
    A(ids.some(id => id.startsWith("kontext")), "Kein Kontext im Szenario: " + ids); A.equal(ids.length, 12); A(ids.includes("neu"), "" + ids);
  });
  await test("Fachfremdes Neues und eine bloße Überschrift bekommen keinen reservierten Platz", async () => {
    const ohne = (await lage(NORD, alt(14))).ids;
    A.deepEqual((await lage(NORD, [...alt(14), vorgang("fremd", "Museum eröffnet eine Ausstellung zur Barockmalerei", { am: GESTERN })])).ids, ohne);
    const titel = klinik("titel"); titel.docs[0].summary = null;
    A(!(await lage(NORD, [...alt(14), titel])).ids.includes("titel"), "Eine Überschrift ohne Text verdrängt keinen Vorgang mit Text");
  });
  await test("Vier neue Überschriften ohne Text verbrauchen die Zusatzplätze nicht", async () => {
    const titel = Array.from({ length: 4 }, (_, i) => { const v = vorgang("titel" + i, `Tarifbindung in der Branche ${i + 1} sinkt weiter`, { am: GESTERN }); v.docs[0].summary = null; return v; });
    const { ids } = await lage(NORD, [...alt(14), ...titel, klinik("neu")]);
    A(ids.includes("neu"), "" + ids); A(!ids.some(id => id.startsWith("titel")));
    const { ohneText } = require("../lib/helmut/lage-auswahl"), BREG = "https://www.bundesregierung.de/breg-de/aktuelles/beispiel-2470001";
    echteRechte();
    try {
      A.equal(ohneText([{ id: "rd", source_id: "bundesregierung", url: BREG }]), true, "Die Internetseite gibt nur die Überschrift frei");
      A.equal(ohneText([{ id: "rd", source_id: "bundesregierung-presse-govdata-rss", url: BREG }]), false, "Derselbe Beitrag aus dem freien Datensatz hat Text");
      A.equal(ohneText([{ id: "a", source_id: "bundesregierung", url: BREG }, { id: "b", source_id: "bundesregierung-presse-govdata-rss", url: BREG }]), false, "Eine Quelle mit Text genügt");
      A.equal(ohneText([]), false);
    } finally { require("./fixtures/quellenrechte-offen")(); }
  });
  await test("Montags zählt Neues seit Freitag, an anderen Tagen nicht", async () => {
    const pool = am => [...Array.from({ length: 14 }, (_, i) => vorgang("alt" + i, `Tarifbindung im Betrieb Nummer ${i + 1} wird gestärkt`, { am: new Date(Date.now() - (4.5 + i / 10) * TAG).toISOString() })), klinik("neu", { am })];
    try { for (const [jetzt, am, soll] of [["2026-11-16T05:10:00Z", "2026-11-13T14:00:00.000Z", true], ["2026-11-16T05:10:00Z", "2026-11-12T22:55:00.000Z", false],
      ["2026-11-17T05:10:00Z", "2026-11-15T14:00:00.000Z", false], ["2026-10-26T05:10:00Z", "2026-10-22T22:05:00.000Z", true]]) {
      mock.timers.setTime(Date.parse(jetzt)); A.equal((await lage(NORD, pool(am))).ids.includes("neu"), soll, `${jetzt} ${am}`); }
    } finally { mock.timers.setTime(JETZT); }
  });
  await test("Nach bundesweiten Feiertagen zählt Neues seit dem Werktag davor", () => {
    const { istNeu } = require("../lib/helmut/lage-auswahl");
    const neu = (jetzt, am) => istNeu({ id: "ko", vorgang_id: "v", headline: "Meldung", status: "neu", understanding_status: "complete" },
      [{ id: "rd", title: "Meldung", summary: "Die Beteiligten haben ihren Vorschlag öffentlich vorgestellt.", url: "https://example.org/m", published_at: am, source_name: "Testquelle" }], NORD, new Date(jetzt));
    // [Zeitpunkt in Berlin, letzter Werktag davor]
    for (const [jetzt, werktag] of [["2027-03-30", "2027-03-25"], ["2027-03-29", "2027-03-25"], ["2027-05-07", "2027-05-05"], ["2027-05-18", "2027-05-14"],
      ["2027-01-04", "2026-12-31"], ["2027-10-04", "2027-10-01"], ["2028-05-02", "2028-04-28"], ["2028-04-18", "2028-04-13"],
      ["2027-12-27", "2027-12-24"], ["2026-12-28", "2026-12-24"], ["2026-11-11", "2026-11-10"], ["2027-05-03", "2027-04-30"]]) {
      const davor = new Date(Date.parse(`${werktag}T12:00:00Z`) - TAG).toISOString().slice(0, 10);
      A.equal(neu(`${jetzt}T06:10:00+01:00`, `${werktag}T12:00:00Z`), true, `${jetzt} zählt ${werktag}`);
      A.equal(neu(`${jetzt}T06:10:00+01:00`, `${davor}T12:00:00Z`), false, `${jetzt} zählt ${davor} nicht`);
    }
    A.equal(neu("2027-03-29T22:30:00Z", "2027-03-29T12:00:00Z"), true, "Berliner Tag, nicht UTC: schon Dienstag");
    A.equal(neu("2027-03-29T22:30:00Z", "2027-03-24T12:00:00Z"), false);
  });
  await test("Auch Plenum heute und heute endende Votenfrist schützen die Drucksache", () => {
    const P = require("../lib/helmut/lage-auswahl"), heute = new Date(JETZT), morgen = "2026-11-12T09:30:00.000Z", beginn = "2026-11-11T09:30:00.000Z";
    const doc = (beleg) => [{ parlamentsBelege: [{ rolle: "Hauptausschuss", sitzungen: [], ...beleg }] }];
    const sitzung = (tag, mehr = {}) => ({ art: "ausschuss", sitzungen: [{ stand: "geplant", beginn: morgen, konflikte: [], tops: [{ fristen: [{ tag }] }], ...mehr }] });
    A.equal(P.hatTerminHeute(doc({ art: "plenum", plenarTermine: [{ beginn }] }), heute), true); A.equal(P.hatTerminHeute(doc({ art: "plenum", plenarTermine: [{ beginn: morgen }] }), heute), false);
    A.equal(P.hatTerminHeute(doc(sitzung("2026-11-11")), heute), true); A.equal(P.hatTerminHeute(doc(sitzung("2026-11-12")), heute), false);
    A.equal(P.hatTerminHeute(doc(sitzung("2026-11-11", { konflikte: ["sitzungstag-widerspruch"] })), heute), false);
    A.equal(P.hatTerminHeute(doc({ ...sitzung("2026-11-11"), rolle: null }), heute), false, "Ein fremder Ausschuss zählt nicht");
  });
  await test("Die Auswahl bleibt den ganzen Berliner Tag gleich", async () => {
    const pool = [...alt(14), klinik("neu", { am: "2026-11-10T04:00:00.000Z" })], frueh = (await lage(NORD, pool)).ids;
    mock.timers.setTime(Date.parse("2026-11-11T21:30:00Z"));
    try { A.deepEqual((await lage(NORD, pool)).ids, frueh); } finally { mock.timers.setTime(JETZT); }
    A(frueh.includes("neu"));
  });
  await test("Eine heute erfasste Drucksache mit älterem Datum gilt als neu, der heutige Termin im eigenen Ausschuss bleibt", async () => {
    const E = require("../lib/helmut/quellen-bundestag-termine"), T = require("../lib/helmut/parlamentsbelege-produkt"), D = require("../lib/helmut/dedup");
    const DIP = require("../lib/helmut/dip"), S = require("../lib/helmut/scheduler"), P = require("../lib/helmut/lage-auswahl");
    const q = E.QUELLEN.find(x => T.rolle({ parliamentType: "Bundestag", committees: ["Wirtschaft und Energie"] }, x) === "Hauptausschuss");
    const profil = mandat("lokal-termin", "Niedersachsen", { committees: ["Arbeit und Soziales", "Wirtschaft und Energie"] });
    const drucksache = (nummer, titel, datum, erfasst) => ({ ...D.toRawDocumentRow(S.dipDocToRawItem(DIP.normalizeDrucksache({ id: 990000 + nummer, titel, drucksachetyp: "Antrag",
      dokumentart: "Drucksache", datum, wahlperiode: 21, urheber: [{ titel: "Fraktion Beispiel", einbringer: true }], vorgangsbezug: [{ id: String(880000 + nummer), titel, vorgangstyp: "Antrag" }],
      fundstelle: { pdf_url: `https://dserver.bundestag.de/btd/21/081/210${nummer}.pdf` } }))), retrieved_at: erfasst });
    const heute = new Date(JETZT);
    A.equal(P.istNeu({ vorgang_id: "v" }, [drucksache(8120, "Strompreise senken", "2026-11-06", vor(0.1))], profil, heute), true);
    A.equal(P.istNeu({ vorgang_id: "v" }, [drucksache(8120, "Strompreise senken", "2026-11-06", vor(3))], profil, heute), false);
    const text = `Mitteilung\nBerlin, den 5. November 2026\nDie Tagesordnung der 59. Sitzung des Ausschusses\nMittwoch, dem 11. November 2026, 10:30 Uhr\nTagesordnungspunkt 1\nSynthetischer Testgegenstand\nBT-Drucksache 21/8119\nVoten angefordert für den: 11.11.2026`;
    const ordnung = E.tagesordnung(q, { url: "https://www.bundestag.de/resource/blob/999999/fixture.pdf", listedDay: "2026-11-06", listedMeeting: "59", revision: 0, visibility: "nichtoeffentlich" },
      Buffer.from("%PDF-deklarierte-Fiktion"), [text]);
    const stand = E.baueStand(q, [ordnung], vor(0.1), "a".repeat(64));
    const [doc] = await T.mitGespeichertenStaenden([drucksache(8119, "Strompreise für Haushalte senken", "2026-11-06", vor(3))],
      { leseParlamentsStaende: async () => [{ q, stand }], now: () => JETZT });
    const gebunden = (profile, jetzt) => P.hatTerminHeute(T.fuerMandat({ v: [doc] }, profile, jetzt).v, jetzt);
    A.equal(gebunden(profil, heute), true); A.equal(gebunden(profil, new Date(JETZT + 12 * 3600000)), true, "Auch nach Sitzungsbeginn");
    A.equal(gebunden(profil, new Date(JETZT + TAG)), false, "Morgen ist es kein heutiger Termin mehr");
    A.equal(gebunden(NORD, heute), false, "Ein fremder Ausschuss zählt nicht");
    const termin = vorgang("termin", "Strompreise für Haushalte senken", { docs: [doc], ebene: "bund" });
    const { ids } = await lage(profil, [...alt(11), termin, ...["a", "b", "c", "d", "e"].map(x => klinik(x))]);
    A(ids.includes("termin"), "Der heutige Termin fiel heraus: " + ids);
    A.equal(ids.length, 12); A.equal(ids[0], "termin"); A.equal(ids.filter(id => /^[a-e]$/.test(id)).length, 5);
  });
  // Drucksache mit echtem gespeichertem Terminstand: Ausschusstagesordnung im amtlichen Aufbau, erfundener Inhalt.
  const beraten = async (id, nummer, tag, am = vor(9)) => {
    const E = require("../lib/helmut/quellen-bundestag-termine"), T = require("../lib/helmut/parlamentsbelege-produkt"), D = require("../lib/helmut/dedup");
    const DIP = require("../lib/helmut/dip"), S = require("../lib/helmut/scheduler"), titel = `Strompreise im Betrieb ${id} senken`;
    const auszug = `Die Strompreise im Betrieb ${id} sollen nach dem Antrag für alle Beschäftigten dauerhaft sinken.`;
    const q = E.QUELLEN.find(x => T.rolle({ parliamentType: "Bundestag", committees: ["Wirtschaft und Energie"] }, x) === "Hauptausschuss");
    const row = { ...D.toRawDocumentRow(S.dipDocToRawItem({ volltext: { auszug, zeichen: auszug.length, hash: "a".repeat(64) }, ...DIP.normalizeDrucksache({ id: 990000 + nummer, titel, drucksachetyp: "Antrag", dokumentart: "Drucksache",
      datum: am.slice(0, 10), wahlperiode: 21, urheber: [{ titel: "Fraktion Beispiel", einbringer: true }], vorgangsbezug: [{ id: String(880000 + nummer), titel, vorgangstyp: "Antrag" }],
      fundstelle: { pdf_url: `https://dserver.bundestag.de/btd/21/081/210${nummer}.pdf` } }) })), retrieved_at: am };
    const text = `Mitteilung\nBerlin, den 5. November 2026\nDie Tagesordnung der 59. Sitzung des Ausschusses\n${tag}, 10:30 Uhr\nTagesordnungspunkt 1\nSynthetischer Testgegenstand\nBT-Drucksache 21/${nummer}`;
    const ordnung = E.tagesordnung(q, { url: "https://www.bundestag.de/resource/blob/999999/fixture.pdf", listedDay: "2026-11-06", listedMeeting: "59", revision: 0, visibility: "nichtoeffentlich" },
      Buffer.from("%PDF-deklarierte-Fiktion"), [text]);
    const [doc] = await T.mitGespeichertenStaenden([row], { leseParlamentsStaende: async () => [{ q, stand: E.baueStand(q, [ordnung], vor(0.1), "a".repeat(64)) }], now: () => JETZT });
    return vorgang(id, titel, { docs: [doc], ebene: "bund", am });
  };
  const ENERGIE = mandat("lokal-energie", "Niedersachsen", { committees: ["Arbeit und Soziales", "Wirtschaft und Energie"] });
  await test("Heute Beratenes steht vor morgen Beratenem, beides vor Vorlagen ohne nahen Termin", async () => {
    const pool = [...alt(3), await beraten("freitag", 8121, "Freitag, dem 13. November 2026"), await beraten("morgen", 8122, "Donnerstag, dem 12. November 2026"),
      await beraten("heute", 8123, "Mittwoch, dem 11. November 2026")];
    const { ids } = await lage(ENERGIE, pool), rest = l => l.filter(id => !["heute", "morgen"].includes(id));
    A.deepEqual(ids.slice(0, 2), ["heute", "morgen"], "Reihenfolge: " + ids);
    const ohne = (await lage(ENERGIE, pool.filter(x => !["vg-heute", "vg-morgen"].includes(x.ko.vorgang_id)))).ids;
    A.deepEqual(rest(ids), ohne, "Alles ohne nahen Termin behält seine Ordnung");
    mock.timers.setTime(Date.parse("2026-11-11T21:30:00Z"));
    try { A.deepEqual((await lage(ENERGIE, pool)).ids, ids, "Den ganzen Berliner Tag gleich"); } finally { mock.timers.setTime(JETZT); }
    const fremd = (await lage(mandat("lokal-fremd", "Niedersachsen", { interests: ["Strompreise"] }), pool)).ids;
    A(!["heute", "morgen"].includes(fremd[0]), "Der Termin eines fremden Ausschusses ordnet nichts um: " + fremd);
  });
  await test("Ein morgen beratener Vorgang bekommt auch bei vollen Plätzen einen Platz", async () => {
    const { ids } = await lage(ENERGIE, [...alt(11), await beraten("morgen", 8122, "Donnerstag, dem 12. November 2026"), klinik("n1"), klinik("n2")]);
    A.equal(ids.length, 12); A.equal(ids[0], "morgen", String(ids));
  });
  await test("„Neu“ steht nur an Karten, bei denen für das Mandat seit dem letzten Werktag etwas neu ist", async () => {
    const { aus } = await lage(NORD, [...alt(3), klinik("neu")]), status = Object.fromEntries(aus.vorgaenge.map(k => [k.vorgangId.slice(3), k.status]));
    A.deepEqual(status, { alt0: "", alt1: "", alt2: "", neu: "neu" });
  });
  await test("Eine Meldung nur über andere Länder steht nicht in der Lage, im eigenen Land schon", async () => {
    A.equal(await nur(NORD, REGION), false, "Niedersachsen sieht eine Meldung über Berlin und Brandenburg");
    const amt = { text: "Nach Angaben des Amtes für Statistik Berlin-Brandenburg arbeiteten in Berlin und Brandenburg mehr Beschäftigte in Krankenhäusern.", ebene: "land", am: GESTERN };
    for (const [profile, soll] of [[NORD, false], [MITTE, true]]) A.equal(await nur(profile, vorgang("region", "Mehr Beschäftigte im Gesundheitswesen", amt)), soll, "Landesstelle nur im Text genannt");
    for (const profile of [MITTE, mandat("lokal-berlin", "Berlin"), mandat("lokal-wahlkreis", undefined, { constituency: "Potsdam – Potsdam-Mittelmark II" }),
      mandat("lokal-interesse", "Niedersachsen", { regionalInterests: ["Brandenburg"] })]) A.equal(await nur(profile, REGION), true, profile.id);
    A.equal(await nur(MITTE, region("Hessischer Landtag berät über Pflegeheime", "Der Hessische Landtag berät über die Pflege.", { ebene: "land" })), false);
    A.equal(await nur(mandat("lokal-hessen", "Hessen"), region("Hessischer Landtag berät über Pflegeheime", "Der Hessische Landtag berät über die Pflege.", { ebene: "land" })), true);
  });
  const LANDTAG = (text, titel = "Landtag Brandenburg zur Lage der Beschäftigten") => region(titel, text, { ebene: "land" });
  await test("Bundesbezug, Ländervergleich, Stellungnahme und konkreter Mandatsbezug lassen die Landesmeldung stehen", async () => {
    A.equal(await nur(NORD, LANDTAG("Der Landtag Brandenburg beriet über Beschäftigte.")), false, "Ohne Ausnahme entfällt sie");
    for (const text of ["Der Landtag Brandenburg beriet über Beschäftigte. Die Bundesregierung will das Modell übernehmen.",
      "Beschäftigte in Brandenburg verdienen weniger als im Durchschnitt Deutschlands.", "Die Zahl der Beschäftigten stieg am stärksten in Brandenburg.",
      "Auch in Bayern und Hessen streiken Beschäftigte.", "Brandenburg und alle anderen Länder zahlen Beschäftigten eine Zulage.",
      "Im Vergleich der Bundesländer verdienen Beschäftigte hier weniger.", "Beschäftigte verdienen am wenigsten unter den Bundesländern.",
      "Ostdeutsche Länder zahlen Beschäftigten weniger.", "Brandenburg liegt unter den ostdeutschen Ländern vorn."]) A.equal(await nur(NORD, LANDTAG(text)), true, text);
    A.equal(await nur(NORD, LANDTAG("Das gilt in beiden Ländern, in Berlin und in Brandenburg.")), false, "Beide genannten Länder sind kein Vergleich");
    A.equal(await nur(NORD, region("Landtag Brandenburg zur Lage der Beschäftigten", "Der Landtag beriet.", { ebene: "bund" })), true, "Ein Bundesvorgang bleibt ein Bundesvorgang");
    const aufgabe = LANDTAG("Der Landtag Brandenburg beriet über Betriebsratswahlen für Beschäftigte.");
    A.equal(await nur(NORD, aufgabe), false);
    A.equal(await nur(mandat("lokal-aufgabe", "Niedersachsen", { reportingTopics: ["Betriebsratswahlen"] }), aufgabe), true);
  });
  await test("Landesmeldungen mit bundesrechtlichem Gegenstand, Tarif- und Firmenmeldungen bleiben, auch mit Ebene Land", async () => {
    for (const [titel, text] of [["Sachsen fordert schärfere Sanktionen beim Bürgergeld", "Der sächsische Arbeitsminister legte ein Papier mit Forderungen zum Bürgergeld vor."],
      ["Hessens Sozialministerin lehnt Rentenpaket ab", "Die Ministerin kündigte an, dem Rentenpaket in der Länderkammer nicht zuzustimmen."],
      ["Hessische Landesregierung gegen das Rentenpaket", "Die Landesregierung will in der Länderkammer mit Nein stimmen."],
      ["Landtag Nordrhein-Westfalen fordert Änderung des Arbeitszeitgesetzes", "Der Landtag Nordrhein-Westfalen hat die Landesregierung aufgefordert, sich für eine Reform des Arbeitszeitgesetzes einzusetzen."],
      ["Bayern will Pflegereform über die Länderkammer anstoßen", "Das Kabinett in München beschloss am Dienstag einen Entschließungsantrag zur Pflegeversicherung."],
      ["Metall-Tarifabschluss in Baden-Württemberg: 5,1 Prozent mehr Lohn", "IG Metall und Arbeitgeber einigten sich in Baden-Württemberg auf einen Pilotabschluss für die Beschäftigten."],
      ["Stahlkonzern streicht 11.000 Stellen in Nordrhein-Westfalen", "Der Konzern will bis 2030 Arbeitsplätze abbauen. Beschäftigte und Gewerkschaft kündigten Protest an."],
      ["Autobauer schließt Werk in Sachsen", "Rund 2.000 Beschäftigte verlieren ihren Arbeitsplatz. Der Betriebsrat fordert Verhandlungen über einen Sozialtarifvertrag."],
      ["Rente: Sachsen hat die meisten Grundsicherungsempfänger unter den Bundesländern", "Im Vergleich der Bundesländer liegt Sachsen bei der Grundsicherung im Alter vorn."]])
      for (const ebene of ["unknown", "land"]) A.equal(await nur(MITTE, region(titel, text, { ebene })), true, `${ebene}: ${titel}`);
  });
  await test("Über den Landesbezug entscheiden erst die geladenen Quellen, auch bei 14 anderen Kandidaten", async () => {
    const schwach = Array.from({ length: 14 }, (_, i) => klinik("schwach" + i, { am: vor(3 + i / 10) })), koText = "Der Landtag Brandenburg beriet über Beschäftigte.";
    const titel = "Landtag Brandenburg zur Lage der Beschäftigten", bund = "Der Landtag Brandenburg beriet über Beschäftigte. Die Bundesregierung will das Modell übernehmen.";
    const allein = (await lage(NORD, [vorgang("x", titel, { koText, text: bund, ebene: "land", am: GESTERN }), ...schwach])).ids;
    A.equal(allein[0], "x", "Rang nach Fachgewicht bleibt: " + allein); A.equal(allein.length, 12);
    const zwei = vorgang("x", titel, { text: "Der Landtag Brandenburg beriet am Montag über eine neue Auswertung zur Zahl der Beschäftigten.", ebene: "land", am: vor(3) });
    zwei.docs.push({ ...zwei.docs[0], id: "rd-x2", url: "https://example.org/x2", summary: "Die Bundesagentur für Arbeit meldet mehr Beschäftigte." });
    A.equal((await lage(NORD, [zwei, ...schwach])).ids[0], "x", "Die zweite Quelle entscheidet mit");
    const neu = vorgang("x", "Landtag Brandenburg zu Krankenhäusern", { koText: "Der Landtag Brandenburg beriet über Krankenhäuser.", text: bund, ebene: "land", am: GESTERN });
    A((await lage(NORD, [...alt(14), neu])).ids.includes("x"), "Auch der reservierte Platz bleibt");
  });
  await test("Unklarer Landesbezug wird nicht verschluckt", async () => {
    A.equal(await nur(NORD, region("Landtag Brandenburg zur Lage der Beschäftigten", "Der Landtag beriet.")), true, "Ohne gespeicherte Ebene bleibt sie");
    A.equal(await nur(NORD, region("Gewerkschaft fordert mehr Lohn", "Die Gewerkschaft stellte ihre Forderung für Beschäftigte in Berlin vor.")), true, "Der Tagungsort ist kein Landesbezug");
    for (const extra of [{}, { regionalInterests: ["Berlin"] }, { constituency: "Unbekannter Wahlkreis", regionalInterests: ["Hessen"] }])
      A.equal(await nur(mandat("lokal-ohne-land", undefined, extra), REGION), true, "Ohne auflösbares Land im Profil ist nichts entscheidbar");
    const nrw = region("Landtag Nordrhein-Westfalen zur Lage der Beschäftigten", "Der Landtag beriet über Beschäftigte.", { ebene: "land" }),
      kurz = region("Landesregierung von NRW und Hessen zu Beschäftigten", "Die Landesregierung in NRW und die in Hessen berieten.", { ebene: "land" });
    for (const land of ["NRW", "Land Nordrhein-Westfalen"]) for (const x of [nrw, kurz]) A.equal(await nur(mandat("lokal-nrw", land), x), true, land);
    A.equal(await nur(mandat("lokal-bayern", "Freistaat Bayern"), nrw), false, "Auch „Freistaat Bayern“ ist ein aufgelöstes Land");
    const bayern = region("Bayerischer Landtag zu Beschäftigten", "Der Landtag beriet über Beschäftigte.", { ebene: "land" });
    A.equal(await nur(mandat("lokal-bayern", "Freistaat Bayern"), bayern), true); A.equal(await nur(mandat("lokal-nrw", "NRW"), bayern), false);
    const gemischt = structuredClone(REGION);
    gemischt.docs.push({ ...gemischt.docs[0], id: "rd-zweite", url: "https://example.org/zweite", summary: "In den Beispielbetrieben arbeiteten 1,3 Tausend Menschen mehr Beschäftigte." });
    A.equal(await nur(NORD, gemischt), true, "Eine zweite Quelle ohne Landesbezug genügt");
  });
  await test("Gerichtssenate sind keine Landeseinrichtung, der Senat eines Stadtstaats schon", async () => {
    const satz = subjekt => region("Neue Regel für Beschäftigte", `${subjekt} in Berlin hat über Beschäftigte entschieden.`, { ebene: "land" });
    for (const subjekt of ["Der Erste Senat", "Der 1. Senat", "Der Zweite Senat", "Der Senat des Oberverwaltungsgerichts", "Der Senat des Hamburgischen Finanzgerichts",
      "Ein Richter des 12. Senats"]) A.equal(await nur(NORD, satz(subjekt)), true, subjekt);
    for (const subjekt of ["Der Berliner Senat", "Der Senat", "Der Berliner Senat vor dem Verwaltungsgericht"]) A.equal(await nur(NORD, satz(subjekt)), false, subjekt);
    for (const [land, name] of [["Hamburger", "Hamburg"], ["Bremer", "Bremen"]])
      A.equal(await nur(NORD, region("Neue Regel für Beschäftigte", `Der ${land} Senat hat in ${name} über Beschäftigte entschieden.`, { ebene: "land" })), false, land);
  });
  await test("Landtagsmandate bleiben unverändert, und ohne passenden Vorgang bleibt die Lage ehrlich leer", async () => {
    A.equal(await nur({ ...NORD, id: "lokal-landtag", parliamentType: "Landtag" }, REGION), true);
    const { aus, ids } = await lage(NORD, [REGION]);
    A.deepEqual(ids, []); A.equal(aus.available, false); A.equal(aus.reason, "no-vorgaenge");
  });
  await test("Eine fremde Landesmeldung belegt keinen Platz vor passenden Vorgängen", async () => {
    const fremde = Array.from({ length: 20 }, (_, i) => vorgang("fremd" + i, `Landtag Brandenburg berät über Beschäftigte, Teil ${i + 1}`, { am: GESTERN, ebene: "land" }));
    const { ids } = await lage(NORD, [...fremde, ...alt(3), klinik("neu")]);
    A.deepEqual(new Set(ids), new Set(["alt0", "alt1", "alt2", "neu"]));
  });
  Object.assign(storage, vorher); ai.generateLageBriefing = kiVorher;
  console.log(`${bestanden}/${bestanden + fehler} Gruppen bestanden.`);
  if (fehler) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 1; });
