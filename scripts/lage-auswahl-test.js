"use strict";
// Vorfall aus dem lokalen Wochenlauf (`live-woche`, 02.02.2027): Zwölf ältere Vorgänge des Hauptausschusses belegten alle
// Plätze der Lage, die Mitteilung des Tages zur Stellvertretung fiel heraus. Und eine Meldung nur über Berlin und
// Brandenburg stand in der Lage eines Mandats aus Niedersachsen. Geprüft wird der echte Lagepfad, ersetzt ist nur der
// Speicher. Alle Meldungen und Mandate sind erfunden. Kein Netz, kein Modell.
require("./fixtures/quellenrechte-offen")();
const A = require("node:assert/strict"), { mock } = require("node:test");
const JETZT = Date.parse("2026-11-11T05:10:00Z"); // Mittwoch, 06:10 Uhr in Berlin
mock.timers.enable({ apis: ["Date"], now: JETZT });
const L = require("../lib/helmut/lage"), storage = require("../lib/helmut/storage"), ai = require("../lib/helmut/ai");
const metadaten = require("./fixtures/lage-quellenmetadaten");

const TAG = 86400000, vor = tage => new Date(JETZT - tage * TAG).toISOString(), GESTERN = "2026-11-10T11:30:00.000Z";
const mandat = (id, state, extra = {}) => ({ id, parliamentType: "Bundestag", state, committees: ["Ausschuss für Arbeit und Soziales"],
  deputyCommittees: ["Ausschuss für Gesundheit"], ...extra });
const NORD = mandat("lokal-nord", "Niedersachsen"), MITTE = mandat("lokal-mitte", "Brandenburg");
function vorgang(id, titel, { text = `Die Beteiligten haben ihren gemeinsamen Vorschlag ${id} am Montag öffentlich vorgestellt.`, am = vor(4), ebene = "unknown", docs } = {}) {
  const ko = { id: "ko-vg-" + id, vorgang_id: "vg-" + id, status: "neu", understanding_status: "complete", decision_level: ebene,
    headline: titel, was_ist_passiert: text, updated_at: am, best_source_url: "https://example.org/" + id };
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
const REGION = region("Mehr Beschäftigte in Beispielbetrieben", "In den Beispielbetrieben in Berlin und Brandenburg arbeiteten 1,3 Tausend Menschen.", { ebene: "land" });
const nur = async (profile, x) => (await lage(profile, [x, vorgang("bund", "Bundestag berät die Tarifbindung")])).ids.includes("region");

(async () => {
  await test("Die Mitteilung des Tages bekommt trotz zwölf höher gewichteter Vorgänge einen Platz", async () => {
    const { ids } = await lage(NORD, [...alt(14), klinik("neu")]);
    A(ids.includes("neu"), "Die neue Meldung fehlt: " + ids);
    A.equal(ids.length, 12, "Die Obergrenze von zwölf Vorgängen bleibt");
    A.equal(ids.filter(id => id.startsWith("alt")).length, 11, "Nur ein Platz wird für die neue Meldung gebraucht");
  });
  await test("Viel Neues verdrängt höchstens vier Plätze, die oberen Fachvorgänge bleiben in ihrer Reihenfolge", async () => {
    const ohne = (await lage(NORD, alt(14))).ids, { ids } = await lage(NORD, [...alt(14), ...["a", "b", "c", "d", "e", "f"].map(x => klinik(x))]);
    A.equal(ids.length, 12);
    A.deepEqual(ids.slice(0, 8), ohne.slice(0, 8)); A.equal(ids.slice(8).filter(id => !id.startsWith("alt")).length, 4);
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
    A.equal(ids.length, 12); A.equal(ids.filter(id => /^[a-e]$/.test(id)).length, 4);
  });
  await test("Eine Meldung nur über andere Länder steht nicht in der Lage, im eigenen Land schon", async () => {
    A.equal(await nur(NORD, REGION), false, "Niedersachsen sieht eine Meldung über Berlin und Brandenburg");
    for (const profile of [MITTE, mandat("lokal-berlin", "Berlin"), mandat("lokal-wahlkreis", undefined, { constituency: "Potsdam – Potsdam-Mittelmark II" }),
      mandat("lokal-interesse", "Niedersachsen", { regionalInterests: ["Brandenburg"] })]) A.equal(await nur(profile, REGION), true, profile.id);
    A.equal(await nur(MITTE, region("Hessischer Landtag berät über Pflegeheime", "Der Hessische Landtag berät über die Pflege.")), false);
    A.equal(await nur(mandat("lokal-hessen", "Hessen"), region("Hessischer Landtag berät über Pflegeheime", "Der Hessische Landtag berät über die Pflege.")), true);
  });
  await test("Bundesbezug, Ländervergleich und konkreter Mandatsbezug lassen die Landesmeldung stehen", async () => {
    for (const text of ["Brandenburg meldet mehr Beschäftigte. Die Bundesregierung will das Modell übernehmen.",
      "Beschäftigte in Brandenburg verdienen weniger als im Durchschnitt Deutschlands.",
      "Die Zahl der Beschäftigten stieg am stärksten in Brandenburg.", "In Bayern, Hessen und Sachsen streiken Beschäftigte.",
      "Brandenburg und alle anderen Länder zahlen Beschäftigten eine Zulage."]) A.equal(await nur(NORD, region("Lage der Beschäftigten", text)), true, text);
    A.equal(await nur(NORD, region("Beschäftigte in Brandenburg", "Mehr Beschäftigte in Brandenburg.", { ebene: "bund" })), true, "Ein Bundesvorgang bleibt ein Bundesvorgang");
    const aufgabe = region("Betriebsratswahlen in Brandenburg", "In Brandenburg beginnen die Betriebsratswahlen für Beschäftigte.");
    A.equal(await nur(NORD, aufgabe), false);
    A.equal(await nur(mandat("lokal-aufgabe", "Niedersachsen", { reportingTopics: ["Betriebsratswahlen"] }), aufgabe), true);
  });
  await test("Unklarer Landesbezug wird nicht verschluckt", async () => {
    A.equal(await nur(NORD, region("Gewerkschaft fordert mehr Lohn", "Die Gewerkschaft stellte ihre Forderung für Beschäftigte in Berlin vor.")), true, "Der Tagungsort ist kein Landesbezug");
    A.equal(await nur(mandat("lokal-ohne-land", undefined), REGION), true, "Ohne Land im Profil ist nichts entscheidbar");
    const gemischt = structuredClone(REGION);
    gemischt.docs.push({ ...gemischt.docs[0], id: "rd-zweite", url: "https://example.org/zweite", summary: "In den Beispielbetrieben arbeiteten 1,3 Tausend Menschen mehr Beschäftigte." });
    A.equal(await nur(NORD, gemischt), true, "Eine zweite Quelle ohne Landesbezug genügt");
  });
  await test("Landtagsmandate bleiben unverändert, und ohne passenden Vorgang bleibt die Lage ehrlich leer", async () => {
    A.equal(await nur({ ...NORD, id: "lokal-landtag", parliamentType: "Landtag" }, REGION), true);
    const { aus, ids } = await lage(NORD, [REGION]);
    A.deepEqual(ids, []); A.equal(aus.available, false); A.equal(aus.reason, "no-vorgaenge");
  });
  await test("Eine fremde Landesmeldung belegt keinen Platz vor passenden Vorgängen", async () => {
    const fremde = Array.from({ length: 12 }, (_, i) => vorgang("fremd" + i, `Beschäftigte in Brandenburg, Betrieb ${i + 1}`, { am: GESTERN, ebene: "land" }));
    const { ids } = await lage(NORD, [...fremde, ...alt(3), klinik("neu")]);
    A.deepEqual(new Set(ids), new Set(["alt0", "alt1", "alt2", "neu"]));
  });
  Object.assign(storage, vorher); ai.generateLageBriefing = kiVorher;
  console.log(`${bestanden}/${bestanden + fehler} Gruppen bestanden.`);
  if (fehler) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 1; });
