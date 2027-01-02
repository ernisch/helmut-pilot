"use strict";
// Anlass (02.01.2027): Jeder Vorgang der Lage wurde zweimal einzeln gelesen, dazu sein DIP-Stand. An einem vollen Sitzungstag waren das
// bis zu 108 Abfragen über zwei Datenbankplätze. Die App bricht die Lage nach fünf Sekunden ab. Diese Prüfung läuft durch den echten
// Speicherweg mit einer nachgestellten Datenbank: Alles kommt im Stapel, mit demselben Inhalt wie beim Einzelleser.
// Alle Inhalte sind erfunden. Kein Netz, kein Modell.
Object.assign(process.env, { SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SERVICE_ROLE_KEY: "erfunden", HELMUT_V3_STORE: "on",
  HELMUT_V3_STORE_ENABLED: "true", HELMUT_STORAGE_BACKEND: "supabase" });
require("./fixtures/quellenrechte-offen")();
const A = require("node:assert/strict"), { mock } = require("node:test");
const JETZT = Date.parse("2026-11-11T05:10:00Z"); // Mittwoch, 06:10 Uhr in Berlin
mock.timers.enable({ apis: ["Date"], now: JETZT });
const L = require("../lib/helmut/lage"), storage = require("../lib/helmut/storage"), ai = require("../lib/helmut/ai");
const E = require("../lib/helmut/quellen-bundestag-termine"), T = require("../lib/helmut/parlamentsbelege-produkt"), D = require("../lib/helmut/dedup");
const DIP = require("../lib/helmut/dip"), S = require("../lib/helmut/scheduler"), R = require("../lib/helmut/quellenrechte-anzeige");
const TAG = 86400000, vor = tage => new Date(JETZT - tage * TAG).toISOString();
const MANDAT = { id: "lokal-digital", fullName: "Mara Muster", parliamentType: "Bundestag", state: "Niedersachsen",
  committees: ["Digitales und Staatsmodernisierung"], deputyCommittees: [], focusTopics: [] };
const q = E.QUELLEN.find(x => T.rolle(MANDAT, x) === "Hauptausschuss");
const ordnung = E.tagesordnung(q, { url: "https://www.bundestag.de/resource/blob/999998/fixture.pdf", listedDay: "2026-11-06", listedMeeting: "59", revision: 0,
  visibility: "nichtoeffentlich" }, Buffer.from("%PDF-deklarierte-Fiktion"), ["Mitteilung\nBerlin, den 5. November 2026\nDie Tagesordnung der 59. Sitzung des Ausschusses\n"
  + "Mittwoch, dem 11. November 2026, 10:30 Uhr\n" + Array.from({ length: 16 }, (_, i) => `Tagesordnungspunkt ${i + 1}\nSynthetischer Testgegenstand ${i + 1}\nBT-Drucksache 21/${8100 + i}`).join("\n")]);
const stand = E.baueStand(q, [ordnung], vor(0.1), "a".repeat(64));

const ko = (id, titel, text, am, url) => ({ id: "ko-vg-" + id, vorgang_id: "vg-" + id, status: "neu", understanding_status: "complete", decision_level: "unknown",
  headline: titel, was_ist_passiert: text, updated_at: am, created_at: am, best_source_url: url });
function meldung(id, am) {
  const titel = `Datenschutz in Behörden ${id}`, text = `Die zuständige Stelle hat ihren Vorschlag ${id} öffentlich vorgestellt.`, url = "https://example.org/" + id;
  return { ko: ko(id, titel, text, am, url), docs: [0, 1].map(n => ({ id: `rd-${id}-${n}`, title: titel + (n ? " im Überblick" : ""), summary: text, url: url + (n || ""),
    published_at: am, source_name: "Testquelle", link_type: "direct" })) };
}
function termin(i, tage) {
  const nr = 8100 + i, titel = `Datenschutz in Behörden Vorlage ${nr}`, am = vor(tage), auszug = `Der Datenschutz in Behörden soll mit Vorlage ${nr} einfacher werden.`;
  const row = { ...D.toRawDocumentRow(S.dipDocToRawItem({ volltext: { auszug, zeichen: auszug.length, hash: "a".repeat(64) },
    ...DIP.normalizeDrucksache({ id: 990000 + nr, titel, drucksachetyp: "Antrag", dokumentart: "Drucksache", datum: am.slice(0, 10), wahlperiode: 21,
      urheber: [{ titel: "Fraktion Beispiel", einbringer: true }], vorgangsbezug: [{ id: String(880000 + nr), titel, vorgangstyp: "Antrag" }],
      fundstelle: { pdf_url: `https://dserver.bundestag.de/btd/21/081/210${nr}.pdf` } }) })), retrieved_at: am };
  return { ko: ko("termin" + i, titel, auszug, am, row.url || row.canonical_url), docs: [row] };
}
const reihe = (n, f) => Array.from({ length: n }, (_, i) => f(i));

let bestand = [], abfragen = [], stapelfehler = false, veraendert = null;
const zeile = (x, d) => ({ knowledge_object_id: x.ko.id, raw_document_id: d.id, raw_source_version_id: null, raw_source_version_sha256: null,
  raw_documents: d.id === veraendert ? { ...d, title: d.title + " (geändert)" } : d });
const ids = wert => (wert || "").replace(/^in\.\(|\)$/g, "").split(",").map(x => decodeURIComponent(x.replace(/"/g, "")));
function antwort(pfad, p) {
  if (pfad === "knowledge_objects") {
    const treffer = p.get("id") ? bestand.filter(x => ids(p.get("id")).includes(x.ko.id)) : bestand.slice(Number(p.get("offset") || 0));
    if (p.get("select")?.includes("ko_document_links:helmut_ko_quellen(raw_source_version_id")) {
      if (stapelfehler) return null;
      return treffer.map(x => ({ id: x.ko.id, vorgang_id: x.ko.vorgang_id, ko_document_links: x.docs.slice(0, 40).map(d => zeile(x, d)) }));
    }
    return treffer.map(x => ({ ...x.ko, [R.VERKNUEPFUNG]: x.docs.map(d => ({ raw_document_id: d.id, raw_documents: { id: d.id, url: d.url, canonical_url: d.canonical_url, source_id: d.source_id } })) }));
  }
  if (pfad === "helmut_ko_quellen") {
    const k = p.get("knowledge_object_id") || "", nur = p.get("raw_document_id");
    if (k.startsWith("eq.")) return bestand.filter(x => x.ko.id === k.slice(3)).flatMap(x => x.docs.filter(d => !nur || ids(nur).includes(d.id)).slice(0, 40).map(d => zeile(x, d)));
    return [...p.values()].some(v => v.startsWith("gte.")) ? bestand.filter(x => ids(k).includes(x.ko.id)).flatMap(x => x.docs.filter(d => Date.parse(d.published_at) >= JETZT - 14 * TAG).map(d => zeile(x, d))) : [];
  }
  if (pfad === "retrieval_paths") return E.QUELLEN.filter(x => (p.get("id") || "").includes(x.retrievalPathId)).map(x => ({ id: x.retrievalPathId, url: x.url, method: x.crawlMethod,
    status: "healthy", legacy_source_id: x.id, publisher_id: "publisher-bundestag.de", activation_mode: "auto",
    package_paths: [{ package_id: x.packageId, source_packages: { id: x.packageId, status: "active" } }] }));
  if (pfad === "rpc/helmut_bt_juengste_terminstaende") return [{ source_id: q.id, rang: 1, id: "main-bt-terminstand-" + stand.belegHash, data: stand }];
  return [];
}
globalThis.fetch = async u => {
  const url = new URL(u), pfad = url.pathname.replace("/rest/v1/", "");
  abfragen.push(pfad + (/^eq\./.test(url.searchParams.get("knowledge_object_id") || "") ? " einzeln" : ""));
  const a = antwort(pfad, url.searchParams);
  return a ? new Response(JSON.stringify(a), { status: 200 }) : new Response("{}", { status: 400 });
};
let modell = 0;
ai.generateLageBriefing = async () => { modell++; throw new Error("Modell unzulässig"); };
async function lage(liste, opts = { cacheOnly: true }) {
  bestand = liste; abfragen = [];
  const ergebnis = await L.buildLageBriefing(MANDAT, { politicianId: MANDAT.id, ...opts });
  return { ...ergebnis, ids: (ergebnis.vorgaenge || []).map(k => k.vorgangId.slice(3)) };
}

let bestanden = 0, gesamt = 0;
async function test(name, f) {
  gesamt++;
  try { await f(); bestanden++; console.log("PASS " + name); } catch (e) { console.log("FAIL " + name + ": " + String(e.message).slice(0, 500)); process.exitCode = 1; }
}
(async () => {
  const still = console.error; console.error = () => {};
  const voll = [...reihe(14, i => termin(i, 42)), ...reihe(8, i => meldung("neu" + i, vor(0.5))), ...reihe(20, i => meldung("alt" + i, vor(4)))];
  await test("Ein voller Sitzungstag braucht wenige Abfragen und liest keinen Vorgang einzeln", async () => {
    const r = await lage(voll);
    A.equal(r.ids.length, 12);
    A.deepEqual(abfragen.filter(a => a.endsWith("einzeln")), []);
    A(abfragen.length <= 18, `${abfragen.length} Abfragen`);
  });
  await test("Füllen Termine alle Plätze, bleiben zwei für Neues", async () => {
    const r = await lage(voll);
    A.equal(r.ids.filter(id => id.startsWith("termin")).length, 10); A.equal(r.ids.filter(id => id.startsWith("neu")).length, 2);
    const ohne = await lage(voll.filter(x => !x.ko.id.includes("neu")));
    A.equal(ohne.ids.filter(id => id.startsWith("termin")).length, 12);
  });
  await test("Der Stapel liefert dieselben Quellen wie der Einzelleser, auch für die gebundene Auswahl", async () => {
    bestand = [termin(0, 9), termin(1, 42), meldung("a", vor(1)), meldung("b", vor(20))];
    const stapel = storage.lageQuellenstapel([...bestand.map(x => x.ko), { vorgang_id: "vg-geloescht" }]);
    for (const x of bestand) {
      const einzeln = await storage.getSourcesForVorgang(x.ko.vorgang_id);
      A(einzeln.length); A.deepEqual(await storage.getSourcesForVorgang(x.ko.vorgang_id, { stapel }), einzeln);
      const bindung = { lageQuellen: x.docs.slice(0, 1), lageKoId: x.ko.id };
      A.deepEqual(await storage.getSourcesForVorgang(x.ko.vorgang_id, { ...bindung, stapel }), await storage.getSourcesForVorgang(x.ko.vorgang_id, bindung));
    }
    A.deepEqual(await storage.getSourcesForVorgang("vg-geloescht", { stapel }), []);
  });
  await test("Ein Beleg hinter der Grenze von 40 Quellen wird einzeln nachgelesen", async () => {
    const x = meldung("viele", vor(1)); x.docs = reihe(45, i => ({ ...x.docs[0], id: "rd-viele-" + String(i).padStart(2, "0"), url: "https://example.org/viele" + i }));
    bestand = [x]; abfragen = [];
    const r = await storage.getSourcesForVorgang("vg-viele", { stapel: storage.lageQuellenstapel([x.ko]), lageQuellen: [x.docs[44]], lageKoId: x.ko.id });
    A.equal(r[0].id, "rd-viele-44"); A.equal(abfragen.filter(a => a.endsWith("einzeln")).length, 1);
  });
  await test("Ein Lesefehler und ein geänderter Beleg bleiben Fehler, nie eine leere Quelle", async () => {
    const x = meldung("a", vor(1)); bestand = [x];
    stapelfehler = true;
    await A.rejects(storage.getSourcesForVorgang("vg-a", { stapel: storage.lageQuellenstapel([x.ko]) }), { code: "KO_QUELLENFASSUNG_UNAVAILABLE" });
    A.equal((await lage([x])).reason, "store-error");
    stapelfehler = false; veraendert = x.docs[0].id;
    await A.rejects(storage.getSourcesForVorgang("vg-a", { stapel: storage.lageQuellenstapel([x.ko]), lageQuellen: [x.docs[0]], lageKoId: x.ko.id }), /abweichend/);
    veraendert = null;
  });
  await test("Ein Tag nur mit Terminen zu alten Vorlagen bleibt sichtbar, ohne Text und ohne Modellaufruf", async () => {
    const termine = reihe(12, i => termin(i, 42)), r = await lage(termine);
    A.equal(r.available, true); A.equal(r.pendingNarrative, true); A.deepEqual(r.paragraphs, []); A.equal(r.ids.length, 12);
    A(r.vorgaenge.every(k => k.status !== "neu"), "Eine alte Vorlage ist nicht neu"); A(r.vorgaenge[0].sources.some(s => s.parlamentsBelege?.length), "Der Termin ist belegt");
    const lauf = await lage(termine, {});
    A.equal(lauf.reason, "no-current-sources"); A.equal(modell, 0);
    const alt = await lage(reihe(3, i => termin(i + 40, 42)));
    A.equal(alt.available, false); A.equal(alt.reason, "no-current-sources");
  });
  console.error = still;
  console.log(`\n${bestanden}/${gesamt} Gruppen bestanden.`);
})();
