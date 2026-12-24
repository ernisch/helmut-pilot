"use strict";

// Echte Fachfunktionen, isolierte Modell- und Speicherattrappen. Kein Netz/DB/LLM.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const U = require("../lib/helmut/understanding");
const A = require("../lib/helmut/artikelkontext");
const V = require("../lib/helmut/verstehen-vertrag");
const D = require("../lib/helmut/dedup");
const vorgangId = "vg-test-konferenz";
const ANALYSE = {
  headline: "Konferenz", was_ist_passiert: "Synthetischer Testinhalt", warum_wichtig: "Test", wer_ist_betroffen: "Test",
  parteien: [], ausschuesse: [], ministerien: [], risiken: [], chancen: [],
  zeitdruck: "mittel", handlungsempfehlung: "Test", confidence_score: 70,
  display_title: "Konferenz zur Verkehrspolitik in Neustadt", display_summary: "Synthetischer Testinhalt",
  why_relevant: "Test", recommendation: "Test", display_category: "Verkehr"
};
function fixture() {
  const doc = D.toRawDocumentRow({ title: ANALYSE.display_title,
    summary: "Die Konferenz sollte einen Austausch ueber neue Bahnstrecken ermoeglichen.",
    url: "https://example.org/politik/konferenz", sourceName: "Testmedium",
    publishedAt: "2026-09-14T16:00:00Z" });
  return { cluster: { documents: [doc] }, beleg: {
    version: 1, dokumentId: doc.id, quellenHash: A.quellenstandHash(doc),
    artikelUrl: doc.url, artikelTitel: doc.title, herkunft: "manueller-originalvergleich",
    gelesenAm: "2026-09-17T12:30:00Z", absatzPosition: 2,
    text: "Die Konferenz endete am Montag mit einer gemeinsamen Erklaerung."
  } };
}
function mehrere() {
  const f = fixture(), d = D.toRawDocumentRow({ ...f.cluster.documents[0],
    title: "Zweite Quelle berichtet ueber die Verkehrskonferenz", url: "https://example.org/politik/zweite-quelle" });
  f.cluster.documents.push(d);
  f.belege = [f.beleg, { ...f.beleg, dokumentId: d.id, artikelUrl: d.url, artikelTitel: d.title,
    quellenHash: A.quellenstandHash(d), text: "Die zweite Quelle berichtet von einer Erklaerung zur Verkehrspolitik." }];
  return f;
}
function pruefstand(overrides = {}) {
  const p = { schritte: [], hashes: [], prompts: [], kos: [], unbekannt: 0 };
  const vertrag = {
    reserviere: async ({ eingabeHash }) => { p.schritte.push("reservieren"); p.hashes.push(eingabeHash); return { erlaubt: true, fencing: 1 }; },
    modellstart: async () => { p.schritte.push("modellstart"); return { erlaubt: true }; },
    schreibrecht: async () => ({ erlaubt: true }),
    speichere: async ({ ko }) => { p.schritte.push("speichern"); p.kos.push(ko); return { gespeichert: true, pruefbar: true }; },
    freigabe: async () => { p.schritte.push("freigabe"); },
    freigabeOhneAufruf: async () => { p.schritte.push("freigabe-ohne-aufruf"); },
    ausgangUnbekannt: async () => { p.unbekannt++; },
    vormerkungLese: async () => ({ verfuegbar: true, vorhanden: false, fehlversuche: 0 }),
    vormerkungErhoehe: async () => {}, vormerkungLoese: async () => {}
  };
  const deps = {
    canSpend: async () => { p.schritte.push("budget"); return { allowed: true }; },
    requestUnderstanding: async prompt => { p.schritte.push("modellattrappe"); p.prompts.push(prompt); return { ...ANALYSE }; },
    getExistingStreng: async id => [...p.kos].reverse().find(ko => ko.vorgang_id === id) || null,
    save: async () => { throw new Error("Unbedingter Speicherweg unerlaubt"); },
    saveSources: async (_id, docs) => ({ saved: docs.length }), markFailed: async () => {}, modelName: () => "isolierte-attrappe", logSkip: () => {},
    findVorgangCandidates: async () => [], listVorgangDocuments: async () => [], ...overrides
  };
  return { p, vertrag, deps };
}
function run(f, s, extra = {}) {
  return U.understandOneCluster(f.cluster, s.deps, {
    vorgangId, existing: null, vertrag: s.vertrag, artikelkontextVersuch: f.beleg, ...extra
  });
}
const sources = p => p.split("\n").filter(s => s.startsWith('{"quelle_id":')).map(JSON.parse);
const basisHash = (f, modus = "erst", koVersion = null) => V.eingabeHash({ vorgangId, dokumente: f.cluster.documents, modus, koVersion });
const promptHash = (basis, prompt) => crypto.createHash("sha256")
  .update(JSON.stringify(["artikelkontext-v1", basis, prompt])).digest("hex").slice(0, 40);
let pass = 0;
async function test(name, fn) { await fn(); pass++; console.log("PASS " + name); }

async function main() {
  await test("Vollstaendiger vorhandener DGB-Artikel erreicht abgefangenen Modellprompt inklusive Branchenkontext", async () => {
    const fs = require("node:fs"), path = require("node:path");
    const C = require("../lib/helmut/crawler"), G = require("../lib/helmut/artikelkontext-gewinnung");
    const feed = C.parseRssItems(fs.readFileSync(path.join(__dirname, "fixtures/quelleninhalt-20261107/dgb-google.xml"), "utf8"))[0];
    const url = "https://www.dgb.de/service/weiterer-service/tarifmeldungen/tarifmeldung/dritte-tarifrunde-im-gebaeudereiniger-handwerk-endet-ohne-ergebnis/";
    const doc = D.toRawDocumentRow(C.normalizeRawItem({ ...feed, url, originalUrl: feed.url },
      { id: "dgb", name: "DGB", type: "association", url: "https://news.google.com/rss/search?q=site:dgb.de" }));
    const result = G.gewinneArtikeltext(doc, { body: fs.readFileSync(path.join(__dirname, "fixtures/inhaltsversorgung-20261108/dgb-artikel.html"), "utf8"),
      finalUrl: url, gelesenAm: "2026-11-08T08:00:00.000Z" });
    assert.equal(result.ok, true, result.reason);
    const s = pruefstand({ runId: "auftrag-dgb", listVorgangDocuments: async () => [doc] });
    const f = { cluster: { documents: [doc] }, beleg: result.beleg };
    const rest = { quellenRestDokumentIds: [doc.id] };
    const saved = await run(f, s, rest); assert.equal(saved.status, "saved");
    const sent = sources(s.p.prompts[0])[0].artikelkontext;
    assert.equal(sent.text, result.beleg.text); assert(sent.text.includes("700.000 Menschen"));
    assert(sent.text.includes("500.000 von ihnen")); assert.equal(sent.gewinnung.verfahren, "artikeltext-v3");
    assert.deepEqual(saved.promptDokumentIds, [doc.id]);
    let bestandslesungen = 0;
    s.deps.artikelkontextVersorgung = Object.assign(async () => {
      bestandslesungen++;
      return { angefordert: true, ok: true, beleg: result.beleg };
    }, { nurBestand: true });
    s.vertrag.vormerkungLese = async () => ({ verfuegbar: false });
    const replay = await run(f, s, { ...rest, artikelkontextVersuch: undefined, existing: s.p.kos[0] });
    assert.equal(replay.promptBereitsGespeichert, true);
    assert.equal(bestandslesungen, 1);
    assert.equal(s.p.prompts.length, 1);
  });
  await test("Gebundener Einzelartikel im gemischten Bestand quittiert nur exakt bestätigte Lektüre", async () => {
    const f = fixture(), [doc] = f.cluster.documents;
    const anderer = D.toRawDocumentRow({ title: "Lachswanderung im Fluss", summary: "Fischbestände und Laichplätze.",
      url: "https://example.org/anderes-ereignis" });
    const fremderBestand = [doc, anderer];
    const s = pruefstand({ runId: "auftrag-lektuere-konflikt", listVorgangDocuments: async () => fremderBestand });
    const rest = { quellenRestDokumentIds: [doc.id], deadlineMs: Date.now() + 120000 };
    const alt = await run(f, s, rest);
    assert.equal(alt.status, "saved");
    const ko = { ...s.p.kos[0], understanding_status: "complete", source_document_count: 2 };
    s.deps.findVorgangCandidates = async () => [ko];
    s.deps.getExistingStreng = async id => id === ko.vorgang_id ? ko : null;
    const start = s.p.schritte.length;
    const lauf = (extra = {}) => run(f, s, { ...rest, vorgangId: undefined, ...extra });

    const quittung = await lauf();
    assert.equal(quittung.status, "duplicate");
    assert.equal(quittung.promptBereitsGespeichert, true);
    assert.deepEqual(quittung.promptDokumentIds, [doc.id]);
    assert.deepEqual(s.p.schritte.slice(start), []);

    const neu = await lauf({ artikelkontextVersuch: { ...f.beleg, text: f.beleg.text + " Neue belegte Fassung." } });
    assert.equal(neu.status, "skipped-bestandslesefehler");
    assert.equal(neu.begruendung, "artikel-bestandszuordnung-konflikt");
    assert.equal(neu.promptDokumentIds, undefined);

    let bestandslesungen = 0;
    s.deps.listVorgangDocuments = async () => ++bestandslesungen === 1 ? fremderBestand : [doc];
    assert.equal((await lauf()).status, "skipped-bestandslesefehler");

    const maxDokumente = require("../lib/helmut/vorgang-identity").VORGANG_MAX_DOKUMENTE;
    const voll = [doc, ...Array.from({ length: maxDokumente - 1 }, (_, i) => ({ ...anderer, id: "berg-" + i }))];
    s.deps.listVorgangDocuments = async () => voll;
    s.deps.findVorgangCandidates = async () => [{ ...ko, source_document_count: voll.length }];
    assert.equal((await lauf()).zuordnungsgrund, "vorgang-voll");
    s.deps.findVorgangCandidates = async () => [ko];

    s.deps.listVorgangDocuments = async () => fremderBestand;
    s.deps.getExistingStreng = async id => id === ko.vorgang_id ? { ...ko, ko_version: ko.ko_version + 1 } : null;
    assert.equal((await lauf()).status, "skipped-bestandslesefehler");
    assert.deepEqual(s.p.schritte.slice(start), [], "Kein Modell, keine Reservierung, kein Schreiben");
  });
  await test("Volltextbudget zaehlt serialisierte Eingabe und setzt ganze nichtgesendete Quellen fort", async () => {
    const f = fixture(), hash = value => crypto.createHash("sha256").update(value).digest("hex");
    // Deklarierte synthetische Grosskontexte mit JSON-Escaping, kein Lasttest.
    const text = ('Die Konferenz diskutiert "Bahnstrecken" und \\Finanzierung\\. ').repeat(110);
    f.cluster.documents = Array.from({ length: 12 }, (_, i) => D.toRawDocumentRow({ ...f.cluster.documents[0],
      url: `https://example.org/konferenz/volltext-${i}`, title: `${ANALYSE.display_title} Quelle ${i}` }));
    const belege = f.cluster.documents.map(d => A.pruefeArtikelkontext([d], { version: 2,
      dokumentId: d.id, quellenHash: A.quellenstandHash(d), artikelUrl: d.url, artikelTitel: d.title,
      herkunft: "strukturierter-originalartikel", gelesenAm: "2026-09-17T12:30:00Z", absatzPosition: 1, text: text.trim(),
      gewinnung: { verfahren: "artikeltext-v3", positionsbasis: "html-article-p", antwortHash: hash("synthetische HTML-Antwort"),
        artikelTextHash: hash(text.trim()), artikelTextPosition: 0, titelTreffer: 0, kandidatZahl: 1,
        artikelAbsatzZahl: 1, absaetze: [text.trim()], zwischenTexte: [], struktur: "jsonld",
        datumsFeld: "datePublished", originalDatum: d.published_at, kanonischDeklariert: d.url } }));
    const ids = f.cluster.documents.map(d => d.id), s = pruefstand({ runId: "queue-volltextbudget",
      listVorgangDocuments: async () => f.cluster.documents });
    s.deps.artikelkontextVersorgung = async selected => ({ angefordert: true, ok: true,
      belege: belege.filter(b => selected.some(d => d.id === b.dokumentId)) });
    s.deps.artikelkontextVersorgung.nurBestand = true;
    let rest = ids, existing = null;
    for (let i = 0; rest.length && i < 4; i++) {
      const result = await run(f, s, { artikelkontextVersuch: undefined, existing, quellenRestDokumentIds: rest });
      assert(["saved", "updated"].includes(result.status), JSON.stringify(result));
      const sent = sources(s.p.prompts.at(-1));
      assert(sent.length > 0 && sent.length < 12); assert.deepEqual(result.promptDokumentIds, sent.map(q => q.quelle_id));
      assert(sent.every(q => q.artikelkontext.text === text.trim()), "Keine kuerzeren Saetze zur Budgetanpassung");
      const schema = require("../lib/helmut/understanding-schema").KNOWLEDGE_OBJECT_SCHEMA;
      assert(Buffer.byteLength(JSON.stringify({ input: s.p.prompts.at(-1), schema }), "utf8") + 4096 <= 128000);
      const next = rest.filter(id => !result.promptDokumentIds.includes(id));
      assert(next.length < rest.length, "Rest muss trotz stabiler globaler Sortierung fortschreiten");
      rest = next; existing = { ...s.p.kos.at(-1), status: "active", understanding_status: "complete" };
    }
    assert.equal(rest.length, 0); assert(s.p.prompts.length > 1);
    assert.equal(existing.classification_confidence.helmut_quellen_lektuere.quellen.length, 12);
  });
  await test("13 Quellen behalten den ungelesenen Rest und aktualisieren complete mit hoechstens 12 Promptquellen", async () => {
    const f = fixture();
    f.cluster.documents = Array.from({ length: 13 }, (_, i) => D.toRawDocumentRow({
      ...f.cluster.documents[0], url: `https://example.org/konferenz/quelle-${i}`,
      title: `${ANALYSE.display_title} Quelle ${i}` }));
    const ids = f.cluster.documents.map(d => d.id), links = [];
    const s = pruefstand({ runId: "queue-13-quellen", listVorgangDocuments: async () => f.cluster.documents,
      saveSources: async (_ko, docs) => { links.push(...docs.map(d => d.id)); return { saved: docs.length }; } });
    let reservierterHash, gespeicherterHash;
    const reserviere = s.vertrag.reserviere, speichere = s.vertrag.speichere;
    s.vertrag.reserviere = async args => {
      reservierterHash = args.eingabeHash;
      if (reservierterHash === gespeicherterHash) return { erlaubt: false, grund: "bereits-fertig" };
      return reserviere(args);
    };
    s.vertrag.speichere = async args => { const result = await speichere(args); gespeicherterHash = reservierterHash; return result; };
    s.deps.listWiederaufnahmen = async () => { throw new Error("Keine Betreiberfreigabe fuer Queue-Rest"); };
    const extra = { artikelkontextVersuch: undefined, quellenRestDokumentIds: ids };
    const first = await run(f, s, extra);
    assert.equal(first.status, "saved");
    assert.equal(first.promptDokumentIds.length, 12);
    assert.deepEqual(first.promptDokumentIds, sources(s.p.prompts[0]).map(q => q.quelle_id));
    assert.equal(new Set(links).size, 13, "Herkunftsverknuepfung darf nicht als Lektuere aller Quellen gelten");
    const rest = ids.filter(id => !first.promptDokumentIds.includes(id));
    assert.equal(rest.length, 1);
    const existing = { ...s.p.kos[0], status: "active", understanding_status: "complete", ko_version: 1 };
    const replay = await run(f, s, { ...extra, existing });
    assert.equal(replay.status, "duplicate"); assert.equal(replay.begruendung, "eingabe-bereits-verstanden");
    assert.equal(replay.promptBereitsGespeichert, true);
    assert.deepEqual(replay.promptDokumentIds, first.promptDokumentIds);
    assert.equal(s.p.prompts.length, 1, "Crash nach KO-Speichern fuehrt nicht zum zweiten Modellaufruf");
    const next = await run(f, s, { ...extra, existing, quellenRestDokumentIds: rest });
    assert.equal(next.status, "updated"); assert.equal(next.koVersion, 2);
    assert.equal(next.promptDokumentIds.length, 12); assert(next.promptDokumentIds.includes(rest[0]));
    assert.deepEqual(next.promptDokumentIds, sources(s.p.prompts[1]).map(q => q.quelle_id));
    assert.equal(new Set([...first.promptDokumentIds, ...next.promptDokumentIds]).size, 13);
    assert.notEqual(s.p.hashes[0], s.p.hashes[1]);
    const replayNext = await run(f, s, { ...extra, existing: s.p.kos[1], quellenRestDokumentIds: rest });
    assert.equal(replayNext.promptBereitsGespeichert, true); assert.equal(s.p.prompts.length, 2);
    // Ein anderer Auftrag mit einer ueberlappenden TEILMENGE hat weder denselben
    // Job noch dieselbe Resteingabe. Nur der dauerhaft gespeicherte Quellenbeleg traegt.
    s.deps.runId = "queue-zweiter-auftrag";
    const teil = { cluster: { documents: f.cluster.documents.slice(2, 6) } };
    const andererJob = await run(teil, s, { artikelkontextVersuch: undefined, existing: s.p.kos[1],
      quellenRestDokumentIds: teil.cluster.documents.map(d => d.id) });
    assert.equal(andererJob.status, "duplicate"); assert.equal(andererJob.promptBereitsGespeichert, true);
    assert(teil.cluster.documents.every(d => andererJob.promptDokumentIds.includes(d.id)));
    assert.equal(s.p.prompts.length, 2, "Anderer Queuejob modelliert bestaetigte Quellen nicht erneut");
    assert.equal(s.p.kos[1].classification_confidence.helmut_quellen_lektuere.quellen.length, 13);
    assert.equal(f.cluster.quellenRest, undefined, "Queue-Prioritaet mutiert den Eingabecluster nicht");
  });
  await test("Queue-Rest ist an aktuelle Dokumente und Auftrag gebunden und behaelt CAS Budget Deadline Endzustand", async () => {
    const f = fixture(), ids = f.cluster.documents.map(d => d.id);
    for (const rest of [["rd-fremd"], [...ids, ...ids], "falsch"]) {
      const s = pruefstand({ runId: "queue-negativ" });
      await assert.rejects(run(f, s, { quellenRestDokumentIds: rest }), /quellen-restbindung-ungueltig/);
      assert.deepEqual(s.p.schritte, []);
    }
    await assert.rejects(run(f, pruefstand(), { quellenRestDokumentIds: ids }), /quellen-restbindung-ungueltig/);
    for (const mode of ["cas", "budget", "deadline", "terminal", "unbekannt", "versuchsdeckel", "vormerkung-lesefehler"]) {
      const s = pruefstand({ runId: "queue-negativ", listVorgangDocuments: async () => f.cluster.documents });
      const extra = { artikelkontextVersuch: undefined, quellenRestDokumentIds: ids,
        existing: { id: "ko-" + vorgangId, status: "active", ko_version: 1, understanding_status: "complete" } };
      s.deps.getExistingStreng = async () => extra.existing;
      if (mode === "cas") extra.vertrag = null;
      if (mode === "budget") s.deps.canSpend = async () => ({ allowed: false });
      if (mode === "deadline") extra.deadlineMs = Date.now() - 1;
      if (mode === "terminal") extra.existing.understanding_status = "failed-final";
      if (mode === "unbekannt") s.vertrag.reserviere = async () => ({ erlaubt: false, grund: "ausgang-unbekannt" });
      if (mode === "versuchsdeckel") s.vertrag.vormerkungLese = async () => ({ verfuegbar: true, vorhanden: true, fehlversuche: 999 });
      if (mode === "vormerkung-lesefehler") s.vertrag.vormerkungLese = async () => ({ verfuegbar: false });
      const r = await run(f, s, extra);
      assert(r.status.startsWith("skipped-"), mode); assert.equal(r.promptDokumentIds, undefined, mode);
      assert.equal(r.promptBereitsGespeichert, undefined, mode); assert.equal(s.p.prompts.length, 0, mode);
    }
  });
  await test("Exakt gespeicherte Restlektüre bleibt bei erschöpfter oder nicht lesbarer Vormerkung nachholbar", async () => {
    const f = mehrere(), ids = f.cluster.documents.map(d => d.id);
    const s = pruefstand({ runId: "auftrag-vormerkung", listVorgangDocuments: async () => f.cluster.documents });
    const input = { artikelkontextVersuch: undefined, artikelkontextBelege: f.belege, quellenRestDokumentIds: ids };
    const first = await run(f, s, input);
    assert.equal(first.status, "saved");
    const existing = s.p.kos[0];
    const hashes = [...s.p.hashes], schritte = [...s.p.schritte];
    s.deps.artikelkontextVersorgung = async () => assert.fail("Kein Originalabruf zur Quittung");
    s.deps.saveSources = async () => assert.fail("Bestandsquittung bleibt lesend");
    s.vertrag.vormerkungErhoehe = s.vertrag.vormerkungLoese = async () => assert.fail("Vormerkung bleibt erhalten");
    const rest = [ids[0]];
    for (const vormerkung of [{ verfuegbar: true, vorhanden: true, fehlversuche: 3 }, { verfuegbar: false }]) {
      s.vertrag.vormerkungLese = async () => vormerkung;
      const replay = await run(f, s, { ...input, quellenRestDokumentIds: rest, existing });
      assert.equal(replay.status, "duplicate");
      assert.equal(replay.begruendung, "eingabe-bereits-verstanden");
      assert.equal(replay.promptBereitsGespeichert, true);
      assert.deepEqual(replay.promptDokumentIds, rest);
    }
    s.vertrag.vormerkungLese = async () => ({ verfuegbar: true, vorhanden: true, fehlversuche: 3 });
    const doc = f.cluster.documents[0];
    for (const bestand of [[], [{ ...doc, summary: "Ein älterer Stand." }]]) {
      s.deps.listVorgangDocuments = async () => bestand;
      const offen = await run(f, s, { ...input, quellenRestDokumentIds: rest, existing });
      assert.equal(offen.status, "skipped-update-final");
      assert.equal(offen.promptBereitsGespeichert, undefined);
    }
    let gelesen = 0;
    s.deps.listVorgangDocuments = async () => { gelesen++; return f.cluster.documents; };
    s.deps.getExistingStreng = async () => gelesen > 1 ? { ...existing, ko_version: existing.ko_version + 1 } : existing;
    const gewechselt = await run(f, s, { ...input, quellenRestDokumentIds: rest, existing });
    assert.equal(gewechselt.status, "skipped-update-final");
    assert.equal(gewechselt.promptBereitsGespeichert, undefined);
    assert.deepEqual(s.p.hashes, hashes);
    assert.deepEqual(s.p.schritte, schritte);
    assert.equal(s.p.kos.length, 1);
    assert.equal(s.p.prompts.length, 1);
  });
  await test("Gesperrte Vormerkung quittiert keine leeren, ungültigen oder älteren Restbelege", async () => {
    const f = fixture(), ids = f.cluster.documents.map(d => d.id);
    const s = pruefstand({ runId: "auftrag-vormerkung-negativ", listVorgangDocuments: async () => f.cluster.documents });
    const input = { quellenRestDokumentIds: ids };
    assert.equal((await run(f, s, input)).status, "saved");
    const existing = s.p.kos[0], nurLink = structuredClone(existing);
    delete nurLink.classification_confidence.helmut_quellen_lektuere;
    const leer = structuredClone(existing), l = leer.classification_confidence.helmut_quellen_lektuere;
    l.quellen = [];
    l.belegHash = require("../lib/helmut/quellen-lektuerebeleg").hash([l.version, l.vorgangId, l.koVersion, l.quellen]);
    const manipuliert = structuredClone(existing);
    manipuliert.classification_confidence.helmut_quellen_lektuere.quellen[0].textstandHash = "0".repeat(64);
    const andererText = { ...f.beleg, text: "Dieser Absatz beschreibt einen neuen, noch nicht analysierten Beschluss." };
    const neuerStand = structuredClone(f);
    neuerStand.cluster.documents[0].summary += " Eine weitere, bisher ungelesene Änderung.";
    neuerStand.beleg.quellenHash = A.quellenstandHash(neuerStand.cluster.documents[0]);
    const bregNeufassung = structuredClone(f);
    bregNeufassung.cluster.documents[0].bregOriginalNachSuchfund = true;
    let originalabrufe = 0, archivaufrufe = 0;
    s.vertrag.vormerkungLese = async () => ({ verfuegbar: true, vorhanden: true, fehlversuche: 3 });
    s.deps.saveSources = async () => assert.fail("Ohne passenden Nachweis keine Verknüpfung");
    s.deps.artikelkontextVersorgung = async () => { originalabrufe++; throw Error("unerwarteter Originalabruf"); };
    s.deps.bindeBregAltquellen = async (_id, _version, docs) => { archivaufrufe++; return docs; };
    const schritte = [...s.p.schritte];
    for (const [fixture, opts, status] of [
      [f, { existing: nurLink }, "skipped-update-final"],
      [f, { existing: leer }, "skipped-update-final"],
      [f, { existing: manipuliert }, "skipped-bestandslesefehler"],
      [f, { existing, artikelkontextVersuch: andererText }, "skipped-update-final"],
      [neuerStand, { existing }, "skipped-update-final"],
      [bregNeufassung, { existing }, "skipped-update-final"],
      [f, { existing, artikelkontextVersuch: undefined }, "skipped-update-final"],
      [f, { existing, deadlineMs: Date.now() - 1 }, "skipped-update-final"]
    ]) {
      const r = await run(fixture, s, { ...input, ...opts });
      assert.equal(r.status, status);
      assert.equal(r.promptBereitsGespeichert, undefined);
    }
    s.deps.getExistingStreng = async () => ({ ...existing, ko_version: existing.ko_version + 1 });
    const veraltet = await run(f, s, { ...input, existing });
    assert.equal(veraltet.status, "skipped-update-final");
    assert.equal(veraltet.promptBereitsGespeichert, undefined);
    assert.deepEqual(s.p.schritte, schritte);
    assert.equal(originalabrufe, 0);
    assert.equal(archivaufrufe, 0);
  });
  await test("Lesende Restquittung verlangt bei archivierter Quelle dieselbe Archivbindung", async () => {
    const f = fixture();
    const { bindeArchiv } = require("../lib/helmut/ko-quellenfassung");
    const archiv = bindeArchiv(f.cluster.documents[0]);
    f.cluster.documents[0] = archiv;
    const s = pruefstand({ runId: "auftrag-vormerkung-archiv", listVorgangDocuments: async () => [archiv] });
    const input = { quellenRestDokumentIds: [archiv.id] };
    assert.equal((await run(f, s, input)).status, "saved");
    const existing = s.p.kos[0];
    s.vertrag.vormerkungLese = async () => ({ verfuegbar: true, vorhanden: true, fehlversuche: 3 });
    s.deps.saveSources = async () => assert.fail("Geschützte Verknüpfung bleibt lesend");
    assert.equal((await run(f, s, { ...input, existing })).promptBereitsGespeichert, true);
    const andererDigest = { ...archiv, helmutQuellenfassung: { ...archiv.helmutQuellenfassung, sha256: "f".repeat(64) } };
    s.deps.listVorgangDocuments = async () => [andererDigest];
    assert.equal((await run(f, s, { ...input, existing })).status, "skipped-update-final");
    const { helmutQuellenfassung, ...ungebunden } = archiv;
    s.deps.listVorgangDocuments = async () => [ungebunden];
    assert.equal((await run(f, s, { ...input, existing })).status, "skipped-update-final");
    assert.equal(s.p.prompts.length, 1);
  });
  await test("Globaler Lektuerebeleg bindet separaten Textstand und weist Manipulation sowie konkurrierenden Bestand ab", async () => {
    const f = fixture(), ids = f.cluster.documents.map(d => d.id);
    const s = pruefstand({ runId: "auftrag-original", listVorgangDocuments: async () => f.cluster.documents });
    await run(f, s, { quellenRestDokumentIds: ids });
    const existing = s.p.kos[0], old = structuredClone(existing);
    s.deps.runId = "auftrag-anders";
    assert.equal((await run(f, s, { existing, quellenRestDokumentIds: ids })).status, "duplicate");
    assert.equal(s.p.prompts.length, 1);
    const kaputt = structuredClone(existing);
    kaputt.classification_confidence.helmut_quellen_lektuere.quellen[0].textstandHash = "0".repeat(64);
    const invalid = await run(f, s, { existing: kaputt, quellenRestDokumentIds: ids });
    assert.equal(invalid.status, "skipped-bestandslesefehler"); assert.equal(invalid.promptDokumentIds, undefined);
    assert.equal(s.p.prompts.length, 1);
    const beleg = { ...f.beleg, text: "Ein anderer gebundener Absatz beschreibt den aktualisierten Konferenzbeschluss." };
    const changed = await run(f, s, { existing, artikelkontextVersuch: beleg, quellenRestDokumentIds: ids });
    assert.equal(changed.status, "updated"); assert.equal(s.p.prompts.length, 2);
    assert.notEqual(s.p.kos[1].classification_confidence.helmut_quellen_lektuere.quellen[0].textstandHash,
      old.classification_confidence.helmut_quellen_lektuere.quellen[0].textstandHash);
    const t = pruefstand({ runId: "auftrag-konkurrierend", listVorgangDocuments: async () => f.cluster.documents });
    const snapshot = { id: "ko-" + vorgangId, vorgang_id: vorgangId, status: "active", ko_version: 1,
      understanding_status: "complete", source_document_count: 1 };
    let aktuell = snapshot;
    t.deps.getExistingStreng = async () => aktuell;
    const reserve = t.vertrag.reserviere;
    t.vertrag.reserviere = async args => { aktuell = { ...snapshot, ko_version: 2 }; return reserve(args); };
    const raced = await run(f, t, { existing: snapshot, quellenRestDokumentIds: ids });
    assert.equal(raced.status, "skipped-veraltet"); assert.equal(raced.promptDokumentIds, undefined);
    assert.equal(t.p.prompts.length, 0); assert(t.p.schritte.includes("freigabe"));
  });
  await test("Schattenlauf reicht Queue-Rest bis zum echten Updateprompt und ueberspringt bereits gelesene Cluster", async () => {
    const f = fixture(), docs = Array.from({ length: 13 }, (_, i) => D.toRawDocumentRow({
      ...f.cluster.documents[0], url: `https://example.org/schatten/quelle-${i}` }));
    const fremd = D.toRawDocumentRow({ title: "Windenergiegesetz regelt Offshoreparks in Nordsee",
      summary: "Das Windenergiegesetz foerdert Offshoreanlagen an der Nordsee.",
      url: "https://example.org/offshore", publishedAt: "2026-09-14T16:00:00Z" });
    const s = pruefstand({ enabled: () => true, aiEnabled: () => true,
      acquireLock: async () => ({ granted: true }), releaseLock: async () => {},
      getExistingStreng: async id => s.p.kos.find(ko => ko.vorgang_id === id) || null,
      listVorgangDocuments: async () => docs, gateMode: () => "off", priorityEnabled: () => false });
    const deps = { ...s.deps, runId: "queue-schatten", verstehenVertrag: () => s.vertrag };
    const first = await U.runUnderstandingShadow([...docs, fremd], {
      ...deps, quellenRestDokumentIds: docs.map(d => d.id) });
    assert.equal(first.clusters, 1); assert.equal(first.results[0].status, "saved");
    const read = first.results[0].promptDokumentIds;
    assert.equal(read.length, 12); assert(!read.includes(fremd.id));
    const rest = docs.filter(d => !read.includes(d.id)).map(d => d.id);
    assert.equal(rest.length, 1);
    const vormerkungLese = s.vertrag.vormerkungLese;
    s.vertrag.vormerkungLese = async () => ({ verfuegbar: true, vorhanden: true, fehlversuche: 3 });
    const replay = await U.runUnderstandingShadow([...docs, fremd], { ...deps, quellenRestDokumentIds: [read[0]] });
    assert.equal(replay.results[0].promptBereitsGespeichert, true);
    assert.deepEqual(replay.results[0].promptDokumentIds, [read[0]]);
    const ungelesen = await U.runUnderstandingShadow([...docs, fremd], { ...deps, quellenRestDokumentIds: rest });
    assert.equal(ungelesen.results[0].status, "skipped-update-final");
    assert.equal(s.p.prompts.length, 1);
    s.vertrag.vormerkungLese = vormerkungLese;
    const next = await U.runUnderstandingShadow([...docs, fremd], { ...deps, quellenRestDokumentIds: rest });
    assert.equal(next.clusters, 1); assert.equal(next.results[0].status, "updated");
    assert(next.results[0].promptDokumentIds.includes(rest[0]));
    assert.equal(s.p.prompts.length, 2); assert.equal(sources(s.p.prompts[1]).length, 12);
  });
  await test("Hashgebundene Altzeilen ohne content_hash erreichen den echten Queueprompt vollstaendig", async () => {
    const R = require("../lib/helmut/roh-quellenstaende"), f = fixture();
    const text = "Die Konferenz diskutiert neue Bahnstrecken in Neustadt. ".repeat(24).trim();
    assert(text.length > D.SUMMARY_MAX && text.length <= 1400);
    const docs = [
      { ...f.cluster.documents[0], summary: text, content_hash: null },
      D.toRawDocumentRow({ ...f.cluster.documents[0], url: "https://example.org/politik/zweiter-weg" })
    ];
    delete docs[1].content_hash;
    const before = structuredClone(docs), staende = Object.fromEntries(docs.map(d => [d.id, R.standHash(d)]));
    const s = pruefstand({ enabled: () => true, aiEnabled: () => true,
      acquireLock: async () => ({ granted: true }), releaseLock: async () => {},
      gateMode: () => "off", priorityEnabled: () => false });
    const result = await U.runUnderstandingShadow(docs, { ...s.deps, runId: "queue-gebundene-altzeilen",
      verstehenVertrag: () => s.vertrag, quellenstaende: staende,
      quellenRestDokumentIds: docs.map(d => d.id), quellenAbschnitte: {} });
    assert.equal(result.clusters, 1); assert.equal(result.results[0].status, "saved");
    assert.equal(s.p.prompts.length, 1);
    const sent = sources(s.p.prompts[0]);
    assert.deepEqual(new Set(sent.map(q => q.quelle_id)), new Set(docs.map(d => d.id)));
    assert.equal(sent.find(q => q.quelle_id === docs[0].id).auszug, text);
    assert.deepEqual(new Set(result.results[0].promptDokumentIds), new Set(docs.map(d => d.id)));
    assert.deepEqual(docs, before, "Gebundene Originale bleiben byteinhaltlich erhalten");
    for (const d of docs) {
      const normal = R.normiereGebunden(d, staende);
      assert.equal(normal.content_hash, d.id.slice(3));
      assert.equal(R.standHash(normal), staende[d.id], "Abgeleiteter Dedupwert aendert den Quellenstand nicht");
    }
  });
  await test("Gebundene Altzeilen reparieren weder fremde Kennung noch falschen Quellenstand oder Deduphash", async () => {
    const R = require("../lib/helmut/roh-quellenstaende"), doc = { ...fixture().cluster.documents[0], content_hash: null };
    const fremd = { ...doc, id: "rd-" + "f".repeat(64) };
    for (const [row, hash] of [[fremd, R.standHash(fremd)], [doc, "f".repeat(64)],
      [{ ...doc, content_hash: "f".repeat(64) }, R.standHash(doc)]]) {
      const s = pruefstand({ enabled: () => true, aiEnabled: () => true,
        acquireLock: async () => ({ granted: true }), releaseLock: async () => {} });
      await assert.rejects(U.runUnderstandingShadow([row], { ...s.deps, runId: "queue-altstand-negativ",
        quellenstaende: { [row.id]: hash }, quellenRestDokumentIds: [row.id] }), /quellenstand-eingabe-abweichend/);
      assert.deepEqual(s.p.schritte, [], "Keine Reservierung, Modellattrappe oder Speicherung bei falscher Bindung");
    }
  });
  await test("F15c: gebundene Altstaende (Form vor F9) bleiben gueltig", async () => {
    const R = require("../lib/helmut/roh-quellenstaende"), doc = { ...fixture().cluster.documents[0], content_hash: null };
    const alt = R.standHashMitRaw(doc), neu = R.standHash(doc);
    assert.notEqual(alt, neu, "Fixture muss beide Formen unterscheiden");
    assert.equal(R.normiereGebunden(doc, { [doc.id]: alt }).id, doc.id, "Altstand wird akzeptiert");
    assert.equal(R.normiereGebunden(doc, { [doc.id]: neu }).id, doc.id, "Neustand bleibt gueltig");
    assert.throws(() => R.normiereGebunden(doc, { [doc.id]: "f".repeat(64) }), /quellenstand-eingabe-abweichend/);
  });
  await test("Singlepromptbytes aus main 6763dc8e aendern sich nur um die festgelegten Analysehinweise", async () => {
    const f = fixture(), sha = s => crypto.createHash("sha256").update(s).digest("hex");
    const historischerPrompt = prompt => {
      const zeilen = prompt.split("\n");
      const start = zeilen.findIndex(zeile => zeile.startsWith("PARTEIENAUSWAHL:"));
      assert(start >= 0);
      assert.match(zeilen[start + 1], /^Fuer bekannte Parteien\/Fraktionen nur Bezeichnungen aus dieser Auswahl verwenden\./);
      assert.match(zeilen[start + 2], /^Partei oder Fraktion des Herausgebers/);
      zeilen.splice(start, 3);
      const rollen = "Unterscheide Antrag, Ankuendigung, erfolgte Beratung, erfolgte Abstimmung und belegtes Ergebnis. 'Der Bundestag wolle beschliessen' ist ein Antrag. Ein Beschluss eines Ausschusses ist kein Beschluss des Plenums. Eine erfolgte Abstimmung ohne genanntes Ergebnis belegt keine Annahme.";
      const rolle = zeilen.indexOf(rollen);
      assert(rolle >= 0);
      assert.equal(rolle, zeilen.lastIndexOf(rollen));
      zeilen.splice(rolle, 1);
      const beleggrenzen = [
        "wer_ist_betroffen ist ein Pflichtfeld. Nenne nur Gruppen oder Akteure, deren Betroffenheit der Quellentext belegt. Fehlt dieser Beleg, schreibe: 'Die Quellen benennen keine konkret Betroffenen.'",
        "In was_ist_passiert beschreibe den belegten Vorgang auch bei offenem Ausgang. Nenne etwa den vorliegenden Antrag, wenn der Text nur einen Antrag und noch keinen Beschluss belegt.",
        "  Ein Ausschussname im Feed, im Namen des Herausgebers oder in Katalogdaten belegt keine Beteiligung. Belegt der Quellentext keinen beteiligten Ausschuss, gib ausschuesse als [] aus.",
      ];
      for (const hinweis of beleggrenzen) {
        const index = zeilen.indexOf(hinweis);
        assert(index >= 0);
        assert.equal(index, zeilen.lastIndexOf(hinweis));
        zeilen.splice(index, 1);
      }
      const pflichtprosa = zeilen.findIndex(zeile =>
        zeile.startsWith("Pflichtprosa (was_ist_passiert, warum_wichtig, wer_ist_betroffen, handlungsempfehlung)"));
      assert(pflichtprosa >= 0);
      assert.equal(pflichtprosa, zeilen.lastIndexOf(zeilen[pflichtprosa]));
      zeilen.splice(pflichtprosa, 1);
      const pflichtfelder = zeilen.findIndex(zeile => zeile.startsWith("Pflichtfelder (")) + 1;
      assert(pflichtfelder > 0);
      assert.match(zeilen[pflichtfelder], /^confidence_score, was_ist_passiert, /);
      // Nur die vier früher angeforderten Speicherwerte für den Altvergleich zurücksetzen.
      zeilen[pflichtfelder] = zeilen[pflichtfelder].replace(/^confidence_score, /,
        "id, vorgang_id, status, confidence_score, source_document_count, ");
      return zeilen.join("\n");
    };
    assert.equal(sha(historischerPrompt(U.buildUnderstandingPrompt(f.cluster))), "5aa5cfb6be34bacb06a6727cac9ebfcc389e7ae96772a5048ebba05750f7a016");
    const single = U.buildUnderstandingPrompt(f.cluster, { artikelkontextVersuch: f.beleg });
    assert.equal(sha(historischerPrompt(single)), "32c33d3ce48818dfddec64f0f8f8ef6ce14363bccce97528e32e4b53db153461");
    assert.equal(U.buildUnderstandingPrompt(f.cluster, { artikelkontextBelege: [f.beleg] }), single);
    const s = pruefstand();
    await run(f, s);
    await run(f, s, { artikelkontextVersuch: undefined, artikelkontextBelege: [f.beleg] });
    assert.equal(s.p.hashes[0], s.p.hashes[1]); assert.equal(s.p.prompts[0], s.p.prompts[1]);
  });
  await test("Mehrere Texte bleiben getrennt und vollstaendig in Prompt und Reservierungskennung", async () => {
    const f = mehrere(), s = pruefstand(), before = structuredClone(f);
    const extra = { artikelkontextVersuch: undefined, artikelkontextBelege: f.belege };
    assert.equal((await run(f, s, extra)).status, "saved");
    assert.equal(s.p.hashes[0], promptHash(basisHash(f), s.p.prompts[0]));
    for (const b of f.belege) {
      const q = sources(s.p.prompts[0]).find(q => q.quelle_id === b.dokumentId);
      assert.equal(q.artikelkontext.text, b.text); assert.equal(q.url, b.artikelUrl);
    }
    await run(f, s, { ...extra, artikelkontextBelege: [...f.belege].reverse() });
    assert.equal(s.p.hashes[0], s.p.hashes[1]); assert.equal(s.p.prompts[0], s.p.prompts[1]);
    await run(f, s, { ...extra, artikelkontextBelege: [f.belege[0], { ...f.belege[1], text: "Zweiter gebundener Originalabsatz." }] });
    assert.notEqual(s.p.hashes[0], s.p.hashes[2]); assert.deepEqual(f, before);
  });
  await test("Leere, doppelte, fremde oder widerspruechliche Mehrbelege stoppen vor Wirkungen", async () => {
    const f = mehrere();
    for (const belege of [[], [f.belege[0], f.belege[0]],
      [f.belege[0], { ...f.belege[1], quellenHash: "0".repeat(64) }],
      [f.belege[0], { ...f.belege[1], dokumentId: "rd-fremd" }], Array(13).fill(f.belege[0])]) {
      assert.throws(() => U.buildUnderstandingPrompt(f.cluster, { artikelkontextBelege: belege }), /artikelkontext-/);
      const s = pruefstand();
      const result = await run(f, s, { artikelkontextVersuch: undefined, artikelkontextBelege: belege });
      assert.equal(result.status, "skipped-artikelkontext"); assert.deepEqual(s.p.schritte, []);
    }
    assert.throws(() => U.buildUnderstandingPrompt(f.cluster,
      { artikelkontextVersuch: f.beleg, artikelkontextBelege: f.belege }), /doppelte-option/);
    const s = pruefstand();
    assert.equal((await run(f, s, { artikelkontextBelege: f.belege })).status, "skipped-artikelkontext");
    assert.deepEqual(s.p.schritte, []);
  });
  await test("Mehrbelege bleiben auch bei Aktualisierung und nachtraeglicher Mutation an reservierte Eingabe gebunden", async () => {
    const f = mehrere(), s = pruefstand(), expected = U.buildUnderstandingPrompt(f.cluster, { artikelkontextBelege: f.belege });
    const reserve = s.vertrag.reserviere, original = structuredClone(f);
    s.vertrag.reserviere = async args => {
      const result = await reserve(args);
      f.belege[1].text = "Nachtraegliche Aenderung";
      f.cluster.documents[1].summary = "Nachtraegliche Quellenmutation";
      return result;
    };
    const result = await U.understandUpdate(f.cluster, s.deps, { vorgangId,
      existing: { id: "ko-" + vorgangId, ko_version: 4 }, neueDocs: [], neueAnker: [], spur: {},
      alleDocs: f.cluster.documents, vertrag: s.vertrag, artikelkontextBelege: f.belege });
    assert.equal(result.status, "updated"); assert.equal(result.koVersion, 5);
    assert.equal(s.p.prompts[0], expected);
    assert.equal(s.p.hashes[0], promptHash(basisHash(original, "update", 5), expected));
  });
  await test("Erstverstehen reicht den geprueften Beleg weiter und reserviert genau diesen Prompt", async () => {
    const f = fixture(), before = structuredClone(f), s = pruefstand();
    const r = await run(f, s);
    assert.equal(r.status, "saved");
    assert.equal(s.p.prompts.length, 1);
    assert.equal(sources(s.p.prompts[0])[0].artikelkontext?.text, f.beleg.text,
      "Der vorbereitete Originalkontext geht vor dem Verstehensaufruf verloren");
    assert.equal(s.p.hashes[0], promptHash(basisHash(f), s.p.prompts[0]));
    assert.deepEqual(s.p.schritte, ["reservieren", "budget", "modellstart", "modellattrappe", "speichern"]);
    assert.deepEqual(f, before);
    assert(!JSON.stringify(s.p.kos).includes("artikelkontext"), "Kein Text wird in fremde KO Felder geschmuggelt");
  });

  await test("Ohne Zusatz bleiben normaler Prompt und bisherige Reservierungskennung identisch", async () => {
    const f = fixture(), s = pruefstand();
    await run(f, s, { artikelkontextVersuch: undefined });
    assert.equal(s.p.prompts[0], U.buildUnderstandingPrompt(f.cluster));
    assert.equal(s.p.hashes[0], basisHash(f));
    const inherited = Object.assign(Object.create({ artikelkontextVersuch: f.beleg }),
      { vorgangId, existing: null, vertrag: s.vertrag });
    await U.understandOneCluster(f.cluster, s.deps, inherited);
    assert.equal(s.p.prompts[1], s.p.prompts[0]);
    assert.equal(s.p.hashes[1], s.p.hashes[0]);
  });

  await test("Anderer Zusatz und kein Zusatz werden bei gleicher Dokumentmenge unterschieden", async () => {
    const f = fixture(), s = pruefstand();
    await run(f, s);
    await run(f, s);
    f.beleg.text = "Der Termin soll erst am Dienstag stattfinden; die Angabe ist widerspruechlich.";
    await run(f, s);
    await run(f, s, { artikelkontextVersuch: undefined });
    assert.equal(s.p.hashes[0], s.p.hashes[1]);
    assert.notEqual(s.p.hashes[0], s.p.hashes[2]);
    assert.notEqual(s.p.hashes[0], s.p.hashes[3]);
    assert.equal(sources(s.p.prompts[2])[0].artikelkontext.text, f.beleg.text);
  });

  await test("Nach der Reservierung veraenderte Objekte veraendern den vorbereiteten Prompt nicht", async () => {
    const f = fixture(), s = pruefstand();
    const originalUrl = f.cluster.documents[0].url;
    const expected = U.buildUnderstandingPrompt(f.cluster, { artikelkontextVersuch: f.beleg });
    const reserve = s.vertrag.reserviere;
    s.vertrag.reserviere = async args => {
      const r = await reserve(args);
      f.beleg.text = "Nachtraeglicher Fremdtext.";
      f.cluster.documents[0].summary = "Nachtraeglich veraenderte Quelle.";
      f.cluster.documents[0].url = "https://example.org/fremder-artikel";
      return r;
    };
    await run(f, s);
    assert.equal(s.p.prompts[0], expected);
    assert.equal(s.p.hashes[0], promptHash(basisHash(f), expected));
    assert.equal(s.p.kos[0].best_source_url, originalUrl,
      "Auch der Quellenzeiger des Ergebnisses muss zur reservierten Eingabe gehoeren");
  });

  await test("Ungueltiger Zusatz oder fehlender CAS Vertrag endet vor Reservierung und Budget", async () => {
    for (const value of [null, { ...fixture().beleg, text: "x".repeat(601) },
      { ...fixture().beleg, dokumentId: "rd-fremd" }, { ...fixture().beleg, quellenHash: "0".repeat(64) }]) {
      const f = fixture(), s = pruefstand();
      await assert.rejects(run(f, s, { artikelkontextVersuch: value }), /artikelkontext-/);
      assert.deepEqual(s.p.schritte, []);
    }
    const f = fixture(), s = pruefstand();
    await assert.rejects(run(f, s, { vertrag: null }), /artikelkontext-cas-erforderlich/);
    assert.deepEqual(s.p.schritte, []);
  });

  await test("Direkte Aktualisierung bindet Beleg an alle Quelldokumente und die naechste Version", async () => {
    const f = fixture(), s = pruefstand();
    const originalUrl = f.cluster.documents[0].url;
    const reserve = s.vertrag.reserviere;
    s.vertrag.reserviere = async args => {
      const r = await reserve(args);
      f.cluster.documents[0].url = "https://example.org/fremde-fortsetzung";
      f.beleg.text = "Nach der Reservierung veraendert.";
      return r;
    };
    const originalText = f.beleg.text;
    const ctx = { vorgangId, existing: { id: "ko-" + vorgangId, ko_version: 4 },
      neueDocs: [], neueAnker: [], spur: {}, alleDocs: f.cluster.documents,
      vertrag: s.vertrag, artikelkontextVersuch: f.beleg };
    const r = await U.understandUpdate(f.cluster, s.deps, ctx);
    assert.equal(r.status, "updated"); assert.equal(r.koVersion, 5);
    assert.equal(sources(s.p.prompts[0])[0].artikelkontext.text, originalText);
    assert.equal(s.p.hashes[0], promptHash(basisHash(f, "update", 5), s.p.prompts[0]));
    assert.equal(s.p.kos[0].best_source_url, originalUrl);
  });

  await test("Weiterleitung in ausdruecklich freigegebene Aktualisierung erhaelt den Zusatz", async () => {
    const f = fixture(), s = pruefstand({ listVorgangDocuments: async () => f.cluster.documents });
    const r = await run(f, s, { existing: { id: "ko-" + vorgangId, status: "active", ko_version: 1 }, wiederaufnahmeFreigabe: true });
    assert.equal(r.status, "updated");
    assert.equal(sources(s.p.prompts[0])[0].artikelkontext.text, f.beleg.text);
  });

  await test("Neue Dokumente und vorgemerkte Aktualisierungen erhalten denselben expliziten Vertrag", async () => {
    for (const mode of ["neu", "vorgemerkt"]) {
      const f = fixture();
      const old = { ...f.cluster.documents[0], id: "rd-bestand", title: "Konferenz beginnt in Neustadt",
        summary: "Die Teilnehmenden treffen ein.", url: "https://example.org/politik/beginn",
        canonical_url: "https://example.org/politik/beginn" };
      const s = pruefstand({ listVorgangDocuments: async () => mode === "neu" ? [old] : f.cluster.documents });
      if (mode === "vorgemerkt") s.vertrag.vormerkungLese = async () => ({ verfuegbar: true, vorhanden: true, fehlversuche: 0 });
      const r = await run(f, s, { existing: { id: "ko-" + vorgangId, status: "active", ko_version: 1 } });
      assert.equal(r.status, "updated", mode);
      const q = sources(s.p.prompts[0]).find(q => q.artikelkontext);
      assert.equal(q.artikelkontext.text, f.beleg.text);
      assert.equal(q.artikelkontext.dokumentId, f.beleg.dokumentId);
      if (mode === "neu") assert.equal(sources(s.p.prompts[0]).length, 2);
    }
  });

  await test("Ein Zusatz erzwingt weder Neuverstehen eines Duplikats noch ein Aufheben des Endzustands", async () => {
    for (const existing of [{ id: "ko-" + vorgangId, status: "active", ko_version: 1 },
      { id: "ko-" + vorgangId, status: "pending", understanding_status: "failed-final" }]) {
      const f = fixture(), s = pruefstand({ listVorgangDocuments: async () => f.cluster.documents });
      const r = await run(f, s, { existing });
      assert(["duplicate", "skipped-terminal"].includes(r.status));
      assert.deepEqual(s.p.schritte, []);
    }
  });

  await test("Reservierungsabsage, unbekannter Ausgang, Budget und Deadline bleiben wirksam", async () => {
    for (const grund of ["belegt", "ausgang-unbekannt", "bereits-fertig"]) {
      const f = fixture(), s = pruefstand();
      s.vertrag.reserviere = async () => ({ erlaubt: false, grund });
      await run(f, s);
      assert.deepEqual(s.p.schritte, []);
    }
    const f = fixture(), s = pruefstand({ canSpend: async () => ({ allowed: false, reason: "budget" }) });
    assert.equal((await run(f, s)).status, "skipped-budget");
    assert.equal(s.p.prompts.length, 0); assert(s.p.schritte.includes("freigabe"));
    const t = pruefstand();
    assert.equal((await run(f, t, { deadlineMs: Date.now() - 1 })).status, "skipped-zeitbudget");
    assert.deepEqual(t.p.schritte, []);
  });
  await test("Langer RSS-Originalstand erreicht das Modell Abschnitt fuer Abschnitt ohne falschen Volllektuerestatus", async () => {
    const f = fixture(), doc = f.cluster.documents[0];
    doc.summary = Array.from({ length: 240 }, (_, i) => `Die Konferenz behandelt Bahnstrecken und Finanzierung im Abschnitt ${i} zur konkreten Planung.`).join(" ");
    const B = require("../lib/helmut/artikel-abschnitte"), bundle = B.segmentiere(doc.summary);
    assert(bundle.count > 1);
    const s = pruefstand({ runId: "queue-abschnitte", listVorgangDocuments: async () => [doc] });
    let existing = null;
    const gesendet = [];
    for (let index = 0; index < bundle.count; index++) {
      const extra = { artikelkontextVersuch: undefined, existing, quellenRestDokumentIds: [doc.id], quellenAbschnitte: { [doc.id]: index } };
      const result = await run(f, s, extra);
      assert(["saved", "updated"].includes(result.status), JSON.stringify(result));
      const q = sources(s.p.prompts.at(-1))[0];
      assert.equal(q.auszug, bundle.abschnitte[index].text); assert.equal(q.quellenabschnitt.index, index);
      assert.equal(q.quellenabschnitt.abschnitte, undefined, "Andere Originalabschnitte gehoeren nicht in dieselbe Modelleingabe");
      assert.equal(result.promptAbschnitte[doc.id].index, index); gesendet.push(q.auszug);
      existing = { ...s.p.kos.at(-1), status: "active", understanding_status: "complete" };
      assert.equal(existing.classification_confidence.helmut_quellen_lektuere.quellen[0].geleseneAbschnitte.length, index + 1);
      const vorher = s.p.prompts.length;
      const replay = await run(f, s, { ...extra, existing });
      assert.equal(replay.status, "duplicate"); assert.equal(replay.promptBereitsGespeichert, true);
      assert.equal(s.p.prompts.length, vorher, "Speichern vor Cursorwrite darf keinen zweiten Modellaufruf ausloesen");
      const vormerkungLese = s.vertrag.vormerkungLese;
      s.vertrag.vormerkungLese = async () => ({ verfuegbar: false });
      const nachgeholt = await run(f, s, { ...extra, existing });
      assert.equal(nachgeholt.promptBereitsGespeichert, true);
      assert.equal(nachgeholt.promptAbschnitte[doc.id].index, index);
      if (index + 1 < bundle.count) {
        const ungelesen = await run(f, s, { ...extra, existing, quellenAbschnitte: { [doc.id]: index + 1 } });
        assert.equal(ungelesen.status, "skipped-bestandslesefehler");
        assert.equal(ungelesen.promptAbschnitte, undefined);
      }
      assert.equal(s.p.prompts.length, vorher);
      s.vertrag.vormerkungLese = vormerkungLese;
    }
    assert.equal(gesendet.join(""), doc.summary);
    assert.equal(existing.classification_confidence.helmut_quellen_lektuere.quellen[0].geleseneAbschnitte.length, bundle.count);
    const p = pruefstand({ runId: "queue-falscher-abschnitt" });
    await assert.rejects(() => run(f, p, { artikelkontextVersuch: undefined, quellenRestDokumentIds: [doc.id], quellenAbschnitte: { [doc.id]: 1 } }), /abschnittsreihenfolge/);
    assert.equal(p.p.prompts.length, 0);
  });
  await test("Kanonische Quellenquittung ueberlebt JSONB-Reihenfolge; historischer v1-Beleg bleibt explizit und wiederverwendbar", async () => {
    const f = fixture(), doc = f.cluster.documents[0], s = pruefstand({ runId: "receipt-jsonb", listVorgangDocuments: async () => f.cluster.documents });
    const extra = { quellenRestDokumentIds: [doc.id] };
    const result = await run(f, s, extra); assert.equal(result.status, "saved");
    const ko = { ...s.p.kos.at(-1), status: "active", understanding_status: "complete" };
    const reorder = value => Array.isArray(value) ? value.map(reorder) : value && typeof value === "object"
      ? Object.fromEntries(Object.keys(value).sort().reverse().map(k => [k, reorder(value[k])])) : value;
    const L = require("../lib/helmut/quellen-lektuerebeleg");
    assert.deepEqual(L.leseQuellenLektuere(reorder(ko)), L.leseQuellenLektuere(ko));
    const before = s.p.prompts.length;
    assert.equal((await run(f, s, { ...extra, existing: reorder(ko) })).promptBereitsGespeichert, true);
    assert.equal(s.p.prompts.length, before);
    const legacy = structuredClone(ko), oldq = L.quellenLektuereBeleg(sources(s.p.prompts[0])[0], 1);
    delete oldq.hashVersion;
    const b = { version: 1, vorgangId: legacy.vorgang_id, koVersion: legacy.ko_version, quellen: [oldq] };
    b.belegHash = crypto.createHash("sha256").update(JSON.stringify([b.version, b.vorgangId, b.koVersion, b.quellen])).digest("hex");
    legacy.classification_confidence.helmut_quellen_lektuere = b;
    assert.equal(L.leseQuellenLektuere(reorder(legacy))[0].hashVersion, 1);
    const replay = await run(f, s, { ...extra, existing: reorder(legacy) });
    assert.equal(replay.promptBereitsGespeichert, true); assert.equal(s.p.prompts.length, before);
  });
  console.log(`${pass}/${pass} Pruefgruppen erfolgreich; ausschliesslich isolierte Attrappen.`);
}
main().catch(e => { console.error(e); process.exitCode = 1; });
