"use strict";
// Plenarreden verdrängen nichts (Regel vom 02.01.2027). Anlass: Im lokalen Zwei-Tage-Lauf fiel mit sieben Reden die
// Mitteilung des Tages aus der Lage. Geprüft werden der echte Lagepfad, Briefing, Radar und der echte Warteschlangenpfad,
// ersetzt sind nur Speicher, Abruf und Modell. Alle Personen, Reden und Meldungen sind erfunden.
require("./fixtures/quellenrechte-offen")();
const A = require("node:assert/strict"), { mock } = require("node:test");
const JETZT = Date.parse("2026-11-11T05:10:00Z"); // Mittwoch, 06:10 Uhr in Berlin
mock.timers.enable({ apis: ["Date"], now: JETZT });
const L = require("../lib/helmut/lage"), storage = require("../lib/helmut/storage"), ai = require("../lib/helmut/ai");
const Reden = require("../lib/helmut/dip-reden"), R = require("../lib/helmut/reden-plaetze"), S = require("../lib/helmut/scheduler");
const D = require("../lib/helmut/dedup"), V = require("../lib/helmut/dip-volltext"), P = require("../lib/helmut/scalable-pipeline");
const B = require("../lib/helmut/briefingContract"), entscheide = require("../lib/helmut/decisions").decideForUser;
const metadaten = require("./fixtures/lage-quellenmetadaten");

const TAG = 86400000, vor = tage => new Date(JETZT - tage * TAG).toISOString(), GESTERN = "2026-11-10T11:30:00.000Z";
const mandat = (id, fullName) => ({ id, fullName, parliamentType: "Bundestag", state: "Niedersachsen",
  committees: ["Ausschuss für Arbeit und Soziales"], deputyCommittees: ["Ausschuss für Gesundheit"], focusTopics: ["Tarifbindung"] });
const ERIKA = mandat("mandat-a", "Erika von der Beispielfrau"), OTTO = mandat("mandat-b", "Otto Andersmann");

function vorgang(id, titel, { am = vor(4), ko = {}, doc = {} } = {}) {
  const url = doc.url || "https://example.org/" + id, text = `Die Beteiligten haben ihren gemeinsamen Vorschlag ${id} am Montag öffentlich vorgestellt.`;
  return { ko: { id: "ko-vg-" + id, vorgang_id: "vg-" + id, status: "neu", understanding_status: "complete", decision_level: "unknown",
    headline: titel, was_ist_passiert: text, updated_at: am, created_at: am, best_source_url: url, ...ko },
  docs: [{ id: "rd-" + id, title: titel, summary: text, url, published_at: am, source_name: "Testquelle", ...doc }] };
}
const alt = n => Array.from({ length: n }, (_, i) => vorgang("alt" + i, `Tarifbindung im Betrieb Nummer ${i + 1} wird gestärkt`, { am: vor(3 + i / 10) }));
const neu = id => vorgang(id, `Krankenhaus ${id} meldet Personal künftig digital`, { am: GESTERN });

// Eine Rede entsteht wie im Betrieb: geprüfte DIP-Aktivität, DIP-Dokument, Rohdokument.
// `personId` ist die Kennung laut Aktivität, `mitgliedId` die laut /person eindeutige Kennung dieses Namens.
function redeDokument(nr, redner, { datum = "2026-11-10", thema = "Tarifbindung", personId = String(300 + nr), mitgliedId = personId, altbeleg = false } = {}) {
  const seite = 11000 + nr, id = String(7000 + nr);
  const aktivitaet = { id, aktivitaetsart: "Rede", typ: "Aktivität", dokumentart: "Plenarprotokoll", wahlperiode: 21, datum,
    titel: `${redner}, MdB, SPD`, person_id: personId, vorgangsbezug_anzahl: 1,
    vorgangsbezug: [{ id: String(4000 + nr), titel: `Antrag ${nr} zur ${thema}`, vorgangstyp: "Antrag", vorgangsposition: "Beratung" }],
    deskriptor: [{ name: thema, typ: "Sachbegriffe" }],
    fundstelle: { id: "5901", dokumentart: "Plenarprotokoll", herausgeber: "BT", dokumentnummer: "21/93", datum, seite: `${seite}A`,
      pdf_url: `https://dserver.bundestag.de/btp/21/21093.pdf#P.${seite}`, urheber: [] } };
  const text = "Frau Präsidentin! Liebe Kolleginnen und Kollegen! " + Array.from({ length: 12 }, (_, i) =>
    `Zum ${i + 1}. Punkt fordere ich bei der ${thema} bessere Regeln für alle Beschäftigten.`).join(" ");
  const doc = Reden.dokument({ ...Reden.ausAktivitaet(aktivitaet), mitgliedId }, V.auszugAus(text));
  if (altbeleg) { // Form vor dem 02.01.2027, ohne Personenkennung
    const { hash: _hash, ...data } = structuredClone(doc.dipQuellfelder);
    delete data.rede.personId; delete data.rede.mitgliedId;
    doc.dipQuellfelder = { ...data, hash: require("node:crypto").createHash("sha256").update(JSON.stringify(data)).digest("hex") };
  }
  const item = S.dipDocToRawItem(doc, { primary: true });
  return { item, row: { ...D.toRawDocumentRow(item), created_at: new Date(JETZT - 3600000).toISOString(), dip_quellfelder: item.dipQuellfelder } };
}
function rede(nr, redner, opts) {
  const { row } = redeDokument(nr, redner, opts);
  return { ko: { ...vorgang("rede" + nr, row.title).ko, best_source_url: row.url, updated_at: vor(0.1), created_at: vor(0.1),
    was_ist_passiert: `In der Rede geht es um ${opts?.thema || "Tarifbindung"}.` }, docs: [row] };
}
const namen = ["Mustermann", "Beispielberg", "Probst", "Testhuber", "Erfinder", "Vorlage", "Platzhalter", "Attrappe", "Schablone", "Entwurf"];
const fremdeReden = n => Array.from({ length: n }, (_, i) => rede(100 + i, `${["Anton", "Berta", "Carlo", "Dora"][Math.floor(i / 10)]} ${namen[i % 10]}`));
const EIGENE = rede(1, "Dr. Erika von der Beispielfrau");

const ersetzt = ["v3StoreReady", "listKnowledgeObjects", "listKnowledgeObjectsByIds", "listMatchingResults", "listAktuelleLageQuellen",
  "getSourcesForVorgang", "getRenderedBriefingV3", "saveRenderedBriefingV3", "insertRenderedBriefingV3"];
const vorher = Object.fromEntries(ersetzt.map(n => [n, storage[n]])), kiVorher = ai.generateLageBriefing;
async function lage(profile, liste, opts = { cacheOnly: true }) {
  const pool = liste.map(x => x.ko), docs = Object.fromEntries(liste.map(x => [x.ko.vorgang_id, x.docs]));
  const nie = () => { throw new Error("Modell oder Schreiben unzulässig"); };
  Object.assign(storage, { v3StoreReady: () => true, listKnowledgeObjects: async () => pool,
    listKnowledgeObjectsByIds: async ids => pool.filter(k => ids.includes(k.id)), listMatchingResults: async () => [],
    listAktuelleLageQuellen: metadaten(pool, id => docs[id]), getSourcesForVorgang: async id => docs[id] || [],
    getRenderedBriefingV3: async () => null, saveRenderedBriefingV3: nie, insertRenderedBriefingV3: nie });
  ai.generateLageBriefing = nie;
  const aus = await L.buildLageBriefing(profile, opts);
  return { karten: aus.vorgaenge || [], ids: (aus.vorgaenge || []).map(k => k.vorgangId.slice(3)) };
}
const istRede = id => id.startsWith("rede");

function briefing(profile, liste, extra = {}) {
  const kosById = Object.fromEntries(liste.map(x => [x.ko.id, x.ko])), kos = liste.map(x => x.ko);
  return B.toBriefingContractV3({ profile, kosById, knowledgeObjects: kos, now: new Date(JETZT), originalbelege: true,
    sourcesByVorgang: Object.fromEntries(liste.map(x => [x.ko.vorgang_id, x.docs])),
    decisions: R.bewerteGetrennt(kos, (k, limit) => entscheide(profile, k, { userId: profile.id, limit, now: new Date(JETZT) }), 50), ...extra });
}

let anzahl = 0;
async function test(name, fn) { await fn(); anzahl++; console.log("PASS " + name); }

(async () => {
  A(EIGENE.docs[0].title.startsWith("Rede von Dr. Erika") && R.istRede(EIGENE.docs[0]), "Die Attrappe muss eine gültige Rede sein");

  await test("Vierzig fremde Reden verändern die Lage nicht, weder Auswahl noch Reihenfolge", async () => {
    for (const basis of [[...alt(14), neu("a"), neu("b")], [...alt(5), neu("a")]])
      A.deepEqual((await lage(ERIKA, [...fremdeReden(40), ...basis])).ids, (await lage(ERIKA, basis)).ids);
  });
  await test("Nur die jüngste eigene Rede kommt dazu, hinter allem anderen", async () => {
    const basis = [...alt(5), neu("a")], ohne = (await lage(ERIKA, basis)).ids;
    const aeltere = rede(2, "Erika von der Beispielfrau", { datum: "2026-11-09" });
    const { ids, karten } = await lage(ERIKA, [aeltere, EIGENE, ...fremdeReden(40), ...basis]);
    A.deepEqual(ids, [...ohne, "rede1"]);
    A.equal(karten.at(-1).relevanz.satz, "Das ist Ihre eigene Rede im Bundestag.");
    A(karten.at(-1).displaySummary.startsWith("Zum 1. Punkt"), "Der Text beginnt mit der Sache, nicht mit dem Gruß: " + karten.at(-1).displaySummary);
  });
  await test("Die Regel gilt je Mandat: Für ein anderes Mandat ist dieselbe Rede fremd", async () => {
    const basis = alt(3), ottos = rede(3, "Otto Andersmann");
    A.deepEqual((await lage(OTTO, [EIGENE, ottos, ...basis])).ids.filter(istRede), ["rede3"]);
    A.deepEqual((await lage(ERIKA, [EIGENE, ottos, ...basis])).ids.filter(istRede), ["rede1"]);
    A.deepEqual((await lage({ ...ERIKA, fullName: "" }, [EIGENE, ottos, ...basis])).ids.filter(istRede), [], "Ohne Namen keine eigene Rede");
  });
  // Der Name allein belegt keine Person. Jeder Fall nennt Rede und Mandat mit demselben Namen.
  const GLEICH = "Erika von der Beispielfrau", bund = ERIKA;
  for (const [fall, opts, profil] of [
    ["andere Personenkennung als das Bundestagsmitglied", { personId: "99", mitgliedId: "55" }, bund],
    ["zwei Gleichnamige, DIP nennt kein eindeutiges Mitglied", { personId: "55", mitgliedId: null }, bund],
    ["gespeicherter Beleg ohne Personenkennung", { altbeleg: true }, bund],
    ["Mandat im Landtag", {}, { ...bund, parliamentType: "Landtag", state: "Brandenburg" }],
    ["Mandat im Abgeordnetenhaus", {}, { ...bund, parliamentType: "Abgeordnetenhaus", state: "Berlin" }]])
    await test(`Gleicher Name, nicht die eigene Rede: ${fall}`, async () => {
      const x = rede(9, GLEICH, { thema: "Raumfahrt", ...opts }), Q = require("../lib/helmut/dip-quellfelder");
      A.equal(Q.lese(x.docs[0]).rede.redner, GLEICH, "Der Beleg bleibt lesbar");
      A.equal(R.istEigene(x.docs[0], profil), false);
      const basis = [...alt(13), neu("a")], mit = await lage(profil, [x, ...basis]);
      A.deepEqual(mit.ids, (await lage(profil, basis)).ids);
      A.deepEqual(briefing(profil, [x, ...alt(3)]).currentRadarState.anzeige?.mentions || [], [], "Keine Nennung unter „Über dich“");
      // Auch eine gespeicherte Karte oder Quelle mit passendem Titel wird beim Ausliefern nicht zur eigenen Rede.
      const E = require("../lib/helmut/lage-quellenbeleg");
      const original = { quellen: E.baueEingabe([x.ko], { [x.ko.vorgang_id]: x.docs }, new Date(JETZT)) };
      const q = original.quellen[0].quellenbelege[0];
      A.equal(R.istEigeneQuelle(q, profil), false);
      const stand = { paragraphs: [], vorgaenge: [{ vorgangId: x.ko.vorgang_id, displayTitle: q.titel, displaySummary: q.auszug,
        sources: [{ quelleId: q.quelle_id, name: q.quelle, title: q.titel, url: q.url, publishedAt: q.veroeffentlichtAm }] }] };
      require("../lib/helmut/tagespaket-auslieferung").bindeLageMandatsbezug(stand, original, profil, true, new Date(JETZT));
      A(!JSON.stringify(stand.vorgaenge).includes(R.EIGENER_BEZUG.satz));
    });
  await test("Auch der gespeicherte Lagetext weist die eigene Rede nur mit Personenkennung aus", () => {
    const E = require("../lib/helmut/lage-quellenbeleg"), { bindeLageMandatsbezug } = require("../lib/helmut/tagespaket-auslieferung");
    for (const [opts, soll] of [[{}, true], [{ personId: "99", mitgliedId: "55" }, false], [{ altbeleg: true }, false]]) {
      const x = rede(9, GLEICH, { thema: "Raumfahrt", ...opts }), id = x.ko.vorgang_id;
      const quellen = E.baueEingabe([x.ko], { [id]: x.docs }, new Date(JETZT)), q = quellen[0].quellenbelege[0];
      const sources = [{ quelleId: q.quelle_id, name: q.quelle, title: q.titel, url: q.url, publishedAt: q.veroeffentlichtAm }], text = "In der Rede ging es um bessere Regeln.";
      const stand = { vorgaenge: [], paragraphs: [{ text, vorgangIds: [id], sources }] };
      bindeLageMandatsbezug(stand, { quellen, paragraphs: [{ text, vorgang_ids: [id], quellen_ids: [q.quelle_id] }] }, ERIKA, true, new Date(JETZT));
      A.equal(stand.paragraphs[0].relevanz?.satz === R.EIGENER_BEZUG.satz, soll, JSON.stringify(opts));
    }
  });
  await test("Eine wieder geöffnete gespeicherte Lage führt den Personenbeleg bis zur Karte mit", () => {
    const E = require("../lib/helmut/lage-quellenbeleg"), { bindeLageMandatsbezug } = require("../lib/helmut/tagespaket-auslieferung");
    for (const [opts, soll] of [[{}, true], [{ personId: "99", mitgliedId: "55" }, false]]) {
      const liste = [rede(9, GLEICH, opts), vorgang("a", "Tarifbindung im Betrieb wird gestärkt")];
      const quellen = E.baueEingabe(liste.map(x => x.ko), Object.fromEntries(liste.map(x => [x.ko.vorgang_id, x.docs])), new Date(JETZT));
      const paragraphs = quellen.map((v, i) => { const q = v.quellenbelege[0], text = q.auszug.split(". ").slice(0, 2).join(". ").slice(0, 120);
        return { text: `Absatz ${"ab"[i]}: ${text}`, vorgang_ids: [v.vorgang_id], quellen_ids: [q.quelle_id], belegstellen: [{ quelle_id: q.quelle_id, text }] }; });
      const payload = { paragraphs, quellen, quellenHash: E.hashEingabe(quellen), quellenVersion: E.VERSION, koSetHash: "a".repeat(32),
        qualitaet: { version: require("../lib/helmut/lage-textqualitaet").VERSION }, generatedAt: new Date(JETZT).toISOString() };
      const ausgabe = require("../lib/helmut/briefing-speicher").lageAusgabe(payload);
      A.equal(ausgabe.vorgaenge.length, 2, "Die gespeicherte Lage muss gültig sein");
      bindeLageMandatsbezug(ausgabe, payload, ERIKA, true, new Date(JETZT));
      A.equal(ausgabe.vorgaenge.find(k => k.vorgangId === "vg-rede9")?.relevanz?.satz === R.EIGENER_BEZUG.satz, soll, JSON.stringify(opts));
    }
  });
  await test("Die eigene Rede zählt auch ohne Fachbezug zum Profil", async () =>
    A.deepEqual((await lage(ERIKA, [rede(4, "Erika von der Beispielfrau", { thema: "Raumfahrt" }), ...alt(2)])).ids.filter(istRede), ["rede4"]));
  await test("Volle Lage: Die neue eigene Rede ersetzt nur den letzten gewöhnlichen Vorgang", async () => {
    const basis = [...alt(14), neu("a"), neu("b"), neu("c"), neu("d")], ohne = (await lage(ERIKA, basis)).ids;
    const { ids } = await lage(ERIKA, [EIGENE, ...basis]), gewoehnlich = ohne.filter(id => id.startsWith("alt"));
    A.equal(ohne.length, 12); A.equal(ids.length, 12); A.equal(ids.at(-1), "rede1");
    A.deepEqual(ohne.filter(id => !ids.includes(id)), [gewoehnlich.at(-1)]);
    const alteRede = rede(5, "Erika von der Beispielfrau", { datum: "2026-11-09" });
    A.deepEqual((await lage(ERIKA, [alteRede, ...basis].map(x => x === alteRede ? { ...x, docs: x.docs.map(d => ({ ...d, created_at: vor(3), retrieved_at: vor(3) })) } : x))).ids, ohne, "Eine ältere Rede verdrängt nichts");
  });
  await test("Fristen, Neues und amtliche Meldungen weichen nie", async () => {
    const frist = alt(12).map(x => ({ ...x, ko: { ...x.ko, deadline: "2026-11-20" } }));
    const amt = alt(12).map((x, i) => vorgang("amt" + i, x.ko.headline, { am: x.ko.updated_at, doc: { url: `https://www.bundesregierung.de/breg-de/aktuelles/beispiel-${i}` } }));
    for (const basis of [frist, amt]) {
      const ohne = (await lage(ERIKA, basis)).ids;
      A.equal(ohne.length, 12); A.deepEqual((await lage(ERIKA, [EIGENE, ...basis])).ids, ohne);
    }
  });
  await test("Gemischter Vorgang: Die Rede fällt weg, der Vorgang bleibt mit seinen übrigen Quellen", async () => {
    const x = neu("a"), gemischt = { ko: x.ko, docs: [...fremdeReden(1)[0].docs, ...x.docs] };
    const { karten } = await lage(ERIKA, [gemischt, ...alt(2)]), karte = karten.find(k => k.vorgangId === "vg-a");
    A.deepEqual(karte.sources.map(s => s.url), ["https://example.org/a"]);
  });
  await test("Neuere fremde Reden nehmen der eigenen nicht den Ladeplatz", async () =>
    A.deepEqual((await lage(ERIKA, [...fremdeReden(40), rede(6, "Erika von der Beispielfrau", { datum: "2026-11-09" }), ...alt(3)])).ids.filter(istRede), ["rede6"]));
  await test("Eine frische Rede macht weder ihren Vorgang neu noch ältere Vorgänge unsichtbar", async () => {
    const letzter = vorgang("letzter", "Krankenhaus meldet Personal künftig digital", { am: vor(3.9) }), basis = [...alt(14), letzter];
    const ohne = (await lage(ERIKA, basis)).ids; A(!ohne.includes("letzter"));
    A.deepEqual((await lage(ERIKA, [...alt(14), { ko: letzter.ko, docs: [...fremdeReden(1)[0].docs, ...letzter.docs] }])).ids, ohne);
    const ruhig = Array.from({ length: 4 }, (_, i) => vorgang("ruhig" + i, `Tarifbindung im Werk ${i} wird gestärkt`, { am: vor(20 + i) }));
    const ruhigOhne = (await lage(ERIKA, ruhig)).ids; A.equal(ruhigOhne.length, 4);
    A.deepEqual((await lage(ERIKA, [...fremdeReden(5), ...ruhig])).ids, ruhigOhne);
    A.deepEqual((await lage(ERIKA, [EIGENE, ...ruhig])).ids, [...ruhigOhne, "rede1"]);
  });
  await test("Auch der Zählmodus ohne Quellenzeit gibt Reden keinen Platz", async () => {
    const basis = alt(14);
    A.deepEqual((await lage(ERIKA, [...fremdeReden(20), ...basis], { countOnly: true })).ids, (await lage(ERIKA, basis, { countOnly: true })).ids);
  });
  await test("Beim Ausliefern bleibt die eigene Rede stehen, für ein anderes Mandat fällt sie heraus", async () => {
    const { karten } = await lage(ERIKA, [EIGENE, ...alt(2)]), E = require("../lib/helmut/lage-quellenbeleg");
    const original = { quellen: E.baueEingabe([EIGENE.ko], { [EIGENE.ko.vorgang_id]: EIGENE.docs }, new Date(JETZT)) };
    A.equal(original.quellen.length, 1);
    for (const [profil, soll] of [[ERIKA, ["rede1"]], [{ ...OTTO, focusTopics: [], committees: [], deputyCommittees: [] }, []]]) {
      const stand = { paragraphs: [], vorgaenge: structuredClone(karten.filter(k => k.vorgangId === "vg-rede1")) };
      require("../lib/helmut/tagespaket-auslieferung").bindeLageMandatsbezug(stand, original, profil, true, new Date(JETZT));
      A.deepEqual(stand.vorgaenge.map(k => k.vorgangId.slice(3)), soll);
      for (const k of stand.vorgaenge) A.equal(k.relevanz.satz, R.EIGENER_BEZUG.satz);
    }
  });
  await test("Ohne Reden geben alle Regeln ihre Eingabe unverändert zurück", () => {
    const x = alt(3), docs = x[0].docs, kos = x.map(y => y.ko), eingabe = { decisions: [], kosById: {}, knowledgeObjects: kos, sourcesByVorgang: { a: docs } };
    A.equal(R.fuerLage(docs, ERIKA), docs); A.equal(R.ohneReden(docs), docs); A.equal(R.ansEnde(kos), kos);
    A.equal(R.setzeEin(kos, [], {}), kos); A.equal(R.radarBeleg(docs, ERIKA, JETZT), null);
    for (const [k, v] of Object.entries(R.fuerBriefing(eingabe))) A.equal(v, eingabe[k]);
    const aufrufe = []; R.bewerteGetrennt(kos, (k, n) => { aufrufe.push([k, n]); return []; }, 50);
    A.equal(aufrufe.length, 1); A.equal(aufrufe[0][0], kos); A.equal(aufrufe[0][1], 50);
  });
  await test("Das Briefing ist mit vierzig Reden dasselbe wie ohne", () => {
    const basis = [...alt(6), neu("a")], felder = b => ({ items: b.items, stand: b.currentHelmutState, metrik: b.decisionMetrics });
    A(briefing(ERIKA, basis).items.length > 0);
    A.deepEqual(felder(briefing(ERIKA, [EIGENE, ...fremdeReden(39), ...basis])), felder(briefing(ERIKA, basis)));
    const viele = [...alt(60)];
    A.equal(briefing(ERIKA, [...fremdeReden(40), ...viele]).items.length, briefing(ERIKA, viele).items.length, "Die Obergrenze von 50 gilt ohne Reden");
  });
  await test("Im Radar stehen die eigene Rede bei „Über dich“ und fremde Themenreden hinter allen anderen Beobachtungen", () => {
    const { anzeige } = briefing(ERIKA, [EIGENE, ...fremdeReden(40), ...alt(3)]).currentRadarState;
    A.deepEqual(anzeige.mentions.map(i => i.vorgangId), ["vg-rede1"]);
    A.equal(anzeige.dynamics.length, 8, "Die Obergrenze bleibt");
    A(anzeige.dynamics.every(i => i.signalLabel === "Rede im Bundestag" && /^\S+ \S+ hat am 10\.11\.2026 im Bundestag dazu gesprochen\. Eine Resonanz ist nicht belegt\.$/u.test(i.evidence)));
    const mehrere = Array.from({ length: 8 }, (_, i) => { const x = neu("dyn" + i), q = { ...x.docs[0], source_type: "ministry" };
      return { ko: { ...x.ko, source_document_count: 2 }, docs: [q, { ...q, id: "rd-amt" + i, url: `https://www.bmas.de/beispiel-${i}`, title: `Ministerium zu Krankenhaus ${i}`, published_at: vor(0.8) }] }; });
    // Auch ein Vorgang aus zwei Reden zählt als Entwicklung mit zwei Quellen und wäre hier der jüngste.
    const paare = Array.from({ length: 8 }, (_, i) => { const a = rede(200 + i, `Anton ${namen[i]}`, { datum: "2026-11-11" }), b = rede(300 + i, `Berta ${namen[i]}`, { datum: "2026-11-11" });
      return { ko: { ...a.ko, source_document_count: 2 }, docs: [...a.docs, ...b.docs] }; });
    const dynamik = liste => briefing(ERIKA, liste).currentRadarState, kennungen = liste => liste.map(i => i.vorgangId);
    const ohne = dynamik(mehrere), mit = dynamik([...paare, ...fremdeReden(10), ...mehrere]);
    A(ohne.dynamics.length >= 5, "Die Gegenprobe braucht andere Entwicklungen");
    A(dynamik(paare).dynamics.length >= 5, "Die Redenpaare müssen selbst Entwicklungen sein");
    A.deepEqual(kennungen(mit.dynamics).slice(0, ohne.dynamics.length), kennungen(ohne.dynamics));
    A.deepEqual(kennungen(mit.anzeige.dynamics).slice(0, ohne.anzeige.dynamics.length), kennungen(ohne.anzeige.dynamics));
    const fach = { ...OTTO, focusTopics: ["Schifffahrt"], committees: ["Verkehrsausschuss"], deputyCommittees: [] };
    A.equal(briefing(fach, fremdeReden(5)).currentRadarState.anzeige?.dynamics.length || 0, 0, "Ohne Profilthema keine fremde Rede");
  });
  await test("Auswertung: Reden bekommen Rang 70, Drucksachen behalten 35", async () => {
    const drucksache = S.dipDocToRawItem(require("../lib/helmut/dip").normalizeDrucksache({ id: 990011, titel: "Prüfung des Mindestlohns", datum: "2026-11-10",
      drucksachetyp: "Antwort", dokumentart: "Drucksache", fundstelle: { pdf_url: "https://dserver.bundestag.de/btd/21/099/2199011.pdf" } }), { primary: true });
    const roh = [redeDokument(1, "Otto Andersmann").item, drucksache].map(d => ({ ...d, retrievedAt: new Date(JETZT).toISOString() })), jobs = [], rows = new Map();
    const stand = require("../lib/helmut/roh-quellenstaende").standHash;
    await P.HANDLER.source_fetch({ id: "00000000-0000-4000-8000-000000000001", jobType: "source_fetch", tenantId: null, priority: 35, freshnessWindow: "2026-11-11T04Z",
      payload: { art: "dip-geteilt", quelle: { id: "dip", retrievalPathId: "rp-dip", url: "https://search.dip.bundestag.de/api/v1", crawlMethod: "dip" } } }, {
      env: { HELMUT_SCALABLE_PIPELINE: "on", DIP_API_KEY: "attrappe" }, now: () => JETZT,
      klassen: { belege: async () => ({ erlaubt: true, slot: "probe" }), gebeFrei: async () => {} }, listFullProfiles: async () => [{ ...ERIKA, name: ERIKA.fullName, party: "SPD", profileActive: true }],
      leseDipKatalog: async () => ({ retrievalPaths: [{ id: "rp-dip", legacy_source_id: "dip", publisher_id: "publisher-dip.bundestag.de", method: "api",
        parser: "dip-json", url: "https://search.dip.bundestag.de/api/v1", status: "healthy", activation_mode: "always_on" }] }),
      dipQueueDocuments: async () => roh, dipDocToRawItem: d => d,
      persistRohdokumente: async items => { for (const i of items) { const r = D.toRawDocumentRow(i); rows.set(r.id, r); }
        return { ok: true, neuIds: [...rows.keys()], bestaetigteIds: [...rows.keys()], fundstellenBestaetigt: true,
          quellenstaende: Object.fromEntries([...rows.values()].map(r => [r.id, stand(r)])) }; },
      ladeRohdokumentStaende: async ids => ids.map(id => structuredClone(rows.get(id))),
      enqueue: async job => { jobs.push(job); return { verfuegbar: true, id: `00000000-0000-4000-8000-00000000001${jobs.length}`, neu: true }; }
    }, { auftragsDeadlineMs: JETZT + 120000 });
    const rang = Object.fromEntries(jobs.map(j => [R.istRede(rows.get(j.payload.dokumentIds[0])) ? "rede" : "drucksache", j.priority]));
    A.deepEqual(rang, { rede: 70, drucksache: 35 });
  });
  await test("Auswertung: Eine Rede wartet ohne Modellaufruf, sobald der Anteil des Tagesrahmens für ihre Uhrzeit verbraucht oder nicht lesbar ist", async () => {
    const TAGESENDE = Date.parse("2026-11-11T23:59:59.999Z"), MITTERNACHT = Date.parse("2026-11-12T00:00:00Z");
    const lauf = async (doc, rahmen, jetzt = TAGESENDE) => {
      let weiter = false;
      const r = await P.HANDLER.document_understanding({ priority: 70, payload: { dokumente: [doc] } }, { env: {}, now: () => jetzt,
        leseRedenRahmen: rahmen, klassen: { belege: async () => { weiter = true; return { erlaubt: false, grund: "probe" }; } } });
      return weiter ? "weiter" : r.zurueckgestellt && r.grund;
    };
    const z = (remaining, limit = 300) => ({ ok: true, limit, remaining }), rede1 = EIGENE.docs[0], WARTET = "rede-wartet-auf-freien-tagesrahmen";
    const betrieb = (abgerechnetUsd, offenUsd = 0) => ({ verfuegbar: true, abgerechnetUsd, offenUsd });
    for (const [rahmen, soll] of [[{ zaehler: z(151) }, "weiter"], [{ zaehler: z(149) }, WARTET], [{ zaehler: z(null, null) }, "weiter"],
      [{ zaehler: { ok: false } }, WARTET], [{ zaehler: z(300), tagesbetragUsd: 2, betrieb: betrieb(0.6, 0.399) }, "weiter"],
      [{ zaehler: z(300), tagesbetragUsd: 2, betrieb: betrieb(0.7, 0.4) }, WARTET], [{ zaehler: z(300), tagesbetragUsd: 2, betrieb: { verfuegbar: false } }, WARTET]])
      A.equal(await lauf(rede1, async () => rahmen), soll, JSON.stringify(rahmen));
    // Um 00:00 UTC beginnt der Rahmen neu. Vor der Morgenarbeit dürfen Reden nur wenig davon nutzen: um 05:10 UTC 32 von 300 Aufrufen.
    for (const [jetzt, rest, soll] of [[MITTERNACHT, 299, WARTET], [JETZT, 268, "weiter"], [JETZT, 267, WARTET], [Date.parse("2026-11-11T12:00:00Z"), 225, "weiter"], [Date.parse("2026-11-11T12:00:00Z"), 224, WARTET]])
      A.equal(await lauf(rede1, async () => ({ zaehler: z(rest) }), jetzt), soll, `${new Date(jetzt).toISOString()} ${rest}`);
    A.equal(await lauf(rede1, async () => ({ zaehler: z(300), tagesbetragUsd: 1, betrieb: betrieb(0.15) }), JETZT), WARTET);
    A.equal(await lauf(rede1, async () => { throw new Error("Speicher weg"); }), WARTET);
    A.equal(await lauf(alt(1)[0].docs[0], () => { throw new Error("Für andere Arbeit darf niemand fragen"); }), "weiter");
  });
  Object.assign(storage, vorher); ai.generateLageBriefing = kiVorher;
  console.log(`${anzahl}/${anzahl} Gruppen bestanden.`);
})().catch(e => { console.error("FAIL", e); process.exitCode = 1; });
