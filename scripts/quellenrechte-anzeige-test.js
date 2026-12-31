"use strict";
// Die Rechteliste gilt auch beim ANZEIGEN gespeicherter Inhalte. Echte Kundenwege mit erfundenen Daten im Arbeitsspeicher,
// kein Netz, kein Modell, keine Datenbank. Mit dem Code vor dieser Regel zeigen die Wege den gesperrten Vorgang.
const A = require("node:assert/strict");
const S = require("../lib/helmut/storage"), P = require("../lib/helmut/publication-eligibility"), D = require("../lib/helmut/decisions");
const Q = require("../lib/helmut/quellenrechte"), B = require("../lib/helmut/briefing-speicher"), L = require("../lib/helmut/briefing-lauf");
const T = require("../lib/helmut/tagespaket-auslieferung"), LB = require("../lib/helmut/quellen-lektuerebeleg");
const Rechte = (() => { try { return require("../lib/helmut/quellenrechte-anzeige"); } catch { return {}; } })();
let n = 0, fehler = 0;
async function test(name, fn) {
  try { await fn(); n++; console.log("PASS " + name); } catch (e) { fehler++; console.log("FAIL " + name + ": " + (e && e.stack || e)); }
}
const enthaelt = (wert, text) => JSON.stringify(wert).includes(text);

const NEIN = "https://www.dielinkebt.de/themen/beispiel", HIB = "https://www.bundestag.de/presse/hib/kurzmeldungen-1";
const TITEL = "https://www.bundesregierung.de/breg-de/beispiel", FREI = "https://dserver.bundestag.de/btd/21/0123";
const now = new Date(), tag = require("../lib/helmut/briefing-frische").berlinTagKey(now);
const profile = { id: "anzeige-test", fullName: "Alex Beispiel", committees: ["Haushaltsausschuss"] };
const hex = z => z.repeat(64);
const beitrag = (id, url, mehr = {}) => ({ id, title: "Bundestag beraet Haushalt " + id,
  summary: "Der Bundestag beraet den Haushalt in erster Lesung. TEXT-" + id, url, canonical_url: url, source_id: "beispiel",
  link_type: "direct", published_at: new Date(now.getTime() - 60000).toISOString(), ...mehr });
// `gelesen`: Kennungen, aus denen das Modell den Text schrieb. `null` = Altbestand ohne Lektürebeleg.
function vorgang(name, docs, gelesen = docs.map(d => d.id)) {
  const ko = { id: "ko-vg-" + name, vorgang_id: "vg-" + name, status: "neu", understanding_status: "complete", ko_version: 1,
    source_document_count: docs.length, headline: "Bundestag beraet Haushalt " + name, display_title: "Bundestag beraet Haushalt " + name,
    display_summary: "Der Bundestag beraet den Haushalt in erster Lesung.", was_ist_passiert: "Der Bundestag beraet den Haushalt. KOTEXT-" + name,
    best_source_url: docs[0]?.url || null, created_at: now.toISOString(), updated_at: now.toISOString() };
  if (gelesen) {
    const quellen = gelesen.map(id => ({ dokumentId: id, hashVersion: 2, quellenHash: hex("a"), textstandHash: hex("b") }));
    ko.classification_confidence = { helmut_quellen_lektuere: { version: 2, vorgangId: ko.vorgang_id, koVersion: 1, quellen,
      belegHash: LB.hash([2, ko.vorgang_id, 1, quellen]) } };
    if (gelesen.length) A.equal(LB.leseQuellenLektuere(ko).length, gelesen.length);
  }
  return { ko, docs };
}
const d = { frei: beitrag("frei", FREI + ".pdf"), nein: beitrag("nein", NEIN), hib: beitrag("hib", HIB), titel: beitrag("titel", TITEL),
  gemischtFrei: beitrag("gf", FREI + "4.pdf"), gemischtNein: beitrag("gn", HIB + "2"), ungelesenFrei: beitrag("uf", FREI + "5.pdf"),
  ungelesenNein: beitrag("offen", NEIN + "-2") };
const bestand = () => [vorgang("frei", [d.frei]), vorgang("gesperrt", [d.nein]), vorgang("hib", [d.hib]), vorgang("titel", [d.titel]),
  vorgang("gemischt", [d.gemischtFrei, d.gemischtNein]), vorgang("ungelesen", [d.ungelesenNein, d.ungelesenFrei], ["uf"])];
const VERBORGEN = ["vg-gesperrt", "vg-hib", "vg-titel", "vg-gemischt"], SICHTBAR = ["vg-frei", "vg-ungelesen"];
const TEXTE = ["TEXT-nein", "TEXT-hib", "TEXT-titel", "TEXT-gn", "TEXT-offen", "KOTEXT-gesperrt", "KOTEXT-gemischt", "KOTEXT-titel", "dielinkebt.de", "presse/hib"];
const mitVerknuepfung = ({ ko, docs }) => ({ ...ko, [Rechte.VERKNUEPFUNG || "quellenrechte_belege"]:
  docs.map(doc => ({ raw_document_id: doc.id, raw_documents: { id: doc.id, url: doc.url, canonical_url: doc.canonical_url, source_id: doc.source_id } })) });

(async () => {
  const echt = { listKnowledgeObjects: S.listKnowledgeObjects, listKnowledgeObjectsByIds: S.listKnowledgeObjectsByIds };
  let daten = bestand(), verboten = 0; const lesungen = [];
  global.fetch = () => { verboten++; throw Error("Netz gesperrt"); };
  for (const name of ["saveKnowledgeObject", "saveRawDocument", "saveRenderedBriefingV3", "acquirePipelineLock"])
    S[name] = () => { verboten++; throw Error("Schreiben gesperrt"); };
  S.v3StoreReady = () => true;
  const zeilen = (liste, o = {}) => liste.map(e => structuredClone(o.mitQuellenrechten || o.nurQuellenrechte ? mitVerknuepfung(e) : e.ko));
  S.listKnowledgeObjects = async (o = {}) => { lesungen.push("liste"); return zeilen(daten, o).slice(o.offset || 0, (o.offset || 0) + (o.limit || 50)); };
  S.listKnowledgeObjectsByIds = async (ids, o) => { lesungen.push("ids:" + ids.length); return zeilen(daten.filter(e => ids.includes(e.ko.id)), o); };
  S.getKnowledgeObjectByVorgang = async id => structuredClone(daten.find(e => e.ko.vorgang_id === id)?.ko || null);
  S.getSourcesForVorgang = async id => structuredClone(daten.find(e => e.ko.vorgang_id === id)?.docs || []);
  S.getPruefSourcesByVorgaenge = async kos => Object.fromEntries(kos.map(k => [k.vorgang_id, structuredClone(daten.find(e => e.ko.vorgang_id === k.vorgang_id)?.docs || [])]));
  S.bereiteVorgangsquellenAuf = async docs => docs; S.bereitePruefquellenAuf = async quellen => quellen;
  S.listMatchingResults = async () => daten.map(e => ({ knowledge_object_id: e.ko.id }));
  S.listAktuelleLageQuellen = async ids => daten.filter(e => ids.includes(e.ko.id)).flatMap(e => e.docs.map(doc => ({ knowledge_object_id: e.ko.id, raw_documents: structuredClone(doc) })));
  S.getRenderedBriefingV3 = async () => null; S.getProfile = async () => profile;
  D.decideForUser = (_p, kos) => kos.map((k, i) => ({ knowledge_object_id: k.id, vorgang_id: k.vorgang_id, score: 90 - i,
    decision: "Beobachten", priority_type: "watch", matched_features: [] }));
  const server = require("../server");
  const pruefeAnsicht = (ansicht, sichtbar = SICHTBAR) => {
    for (const id of VERBORGEN) A(!enthaelt(ansicht, id), id + " erscheint");
    for (const text of TEXTE) A(!enthaelt(ansicht, text), text + " erscheint");
    for (const id of sichtbar) A(enthaelt(ansicht, id), id + " fehlt");
  };

  await test("Briefing, Helmut und Entwurfsgrundlage zeigen nur Vorgänge aus erlaubten Quellen", async () => {
    pruefeAnsicht(await server.__buildV3Briefing(profile, profile.id, { now }));
  });
  await test("Der gemeinsame Paketbau und das Tagesradar folgen derselben Regel ohne Lesung je Vorgang", async () => {
    lesungen.length = 0;
    const eingang = server.__paketKandidateneingang(profile.id);
    pruefeAnsicht(await server.__buildV3Briefing(profile, profile.id, { now, ...eingang }));
    pruefeAnsicht(await server.__buildTagesradar(profile, profile.id, { now, ...eingang }), []);
    A.deepEqual(lesungen, ["liste"]);
  });
  await test("Lagekarten erscheinen nur aus erlaubten Quellen", async () => {
    const lage = await server.__buildLageBriefing(profile, { politicianId: profile.id, cacheOnly: true });
    A.equal(lage.available, true); pruefeAnsicht(lage);
  });
  await test("Das Radararchiv nennt keinen gesperrten Vorgang", async () => {
    daten = bestand().map(e => ({ ...e, ko: { ...e.ko, mentioned_people: ["Alex Beispiel"], headline: "Alex Beispiel " + e.ko.headline } }));
    try { pruefeAnsicht(await require("../lib/helmut/radar").buildRadarForUser({ profile, userId: profile.id, limit: 60 })); }
    finally { daten = bestand(); }
  });
  await test("Neue Bewertungen entstehen nur für erlaubte Vorgänge", async () => {
    let gespeichert = null;
    await D.runDecisionShadow({ profile, userId: profile.id }, { enabled: () => true, saveDecisions: async x => { gespeichert = x; return { saved: x.length }; } });
    pruefeAnsicht(gespeichert);
  });
  await test("Eine spätere Freigabe in der Rechteliste macht die Vorgänge ohne weitere Änderung sichtbar", async () => {
    const recht = Q.recht, vorher = JSON.stringify(daten);
    Q.recht = url => /dielinkebt\.de|bundestag\.de\/presse/.test(url) ? { nutzung: "frei", grund: "Testfreigabe", schluessel: "test" } : recht(url);
    try {
      const ansicht = await server.__buildV3Briefing(profile, profile.id, { now });
      for (const id of ["vg-gesperrt", "vg-hib", "vg-gemischt"]) A(enthaelt(ansicht, id), id + " fehlt nach Freigabe");
      A(!enthaelt(ansicht, "vg-titel"));
    } finally { Q.recht = recht; }
    A.equal(JSON.stringify(daten), vorher);
    A(!enthaelt(await server.__buildV3Briefing(profile, profile.id, { now }), "vg-gesperrt"));
  });
  await test("Ohne erlaubten Vorgang entsteht der vorhandene Leerzustand, keine erfundene Lage und keine Technik", async () => {
    daten = bestand().filter(e => VERBORGEN.includes(e.ko.vorgang_id));
    try {
      const b = await server.__buildV3Briefing(profile, profile.id, { now });
      A.equal(b.available, false); A.equal(b.reason, "keine-vorgaenge"); A.deepEqual(b.items, []);
      A.equal(b.currentHelmutState.status, "empty"); A.equal(b.currentHelmutState.primaryItem, null);
      pruefeAnsicht(b, []); A(!/gesperrt|Rechteliste|quellenrechte/i.test(JSON.stringify(b)));
      const lage = await server.__buildLageBriefing(profile, { politicianId: profile.id, cacheOnly: true });
      A.equal(lage.available, false); A.equal(lage.reason, "no-vorgaenge"); A.deepEqual(lage.vorgaenge, []);
    } finally { daten = bestand(); }
  });
  await test("Die Verwaltung nennt die Anzahl je Grund, ein Lesefehler ist keine Null", async () => {
    A.deepEqual(Rechte.zaehle(zeilen(daten, { mitQuellenrechten: true })), { geprueft: 6, sichtbar: 2, gesperrt: 3, nurTitel: 1, herkunftUnbekannt: 0 });
    const lesen = S.listUsers; S.listUsers = async () => [];
    try {
      const status = await server.__buildAdminDataStatus();
      A.deepEqual(status.global.quellenrechte, { geprueft: 6, sichtbar: 2, gesperrt: 3, nurTitel: 1, herkunftUnbekannt: 0 });
      A(status.legende["quellenrechte.gesperrt"]);
    } finally { S.listUsers = lesen; }
    const client = require("node:fs").readFileSync(require("node:path").join(__dirname, "../client.js"), "utf8");
    A(client.includes("Gespeicherte Vorgänge aus gesperrten Quellen ausgeblendet"));
  });

  await test("Ein gemischter Vorgang bleibt nur mit belegter Herkunft und zeigt dann nur die erlaubte Quelle", () => {
    const frage = (docs, gelesen) => Rechte.sperre(mitVerknuepfung(vorgang("x", docs, gelesen)));
    A.equal(frage([d.frei, d.nein], ["frei"]), null);
    A.equal(frage([d.frei, d.nein], ["frei", "nein"]), "gesperrt");
    A.equal(frage([d.frei, d.nein], null), "gesperrt", "Ohne Lektürebeleg ist die Herkunft nicht belegt");
    A.equal(frage([d.frei, d.titel], ["frei"]), null);
    A.equal(frage([d.frei, d.titel], ["frei", "titel"]), "titel");
    A.equal(frage([d.frei], null), null);
    A.equal(frage([d.frei, d.nein], ["frei", "entfernt"].slice(0, 2)), "herkunft-unbekannt");
    A.equal(frage([], null), "herkunft-unbekannt");
    const defekt = mitVerknuepfung(vorgang("x", [d.frei, d.nein], ["frei"]));
    defekt.classification_confidence.helmut_quellen_lektuere.belegHash = hex("0");
    A.equal(Rechte.sperre(defekt), "gesperrt", "Ein ungültiger Beleg gilt nicht");
    const [zeigbar] = Rechte.zeigbareVorgaenge([mitVerknuepfung(vorgang("ungelesen", [d.ungelesenNein, d.ungelesenFrei], ["uf"]))]);
    A.equal(zeigbar.best_source_url, d.ungelesenFrei.url); A(!Object.hasOwn(zeigbar, Rechte.VERKNUEPFUNG));
  });
  await test("Beitragsrecht: strengere Adresse, Titel ohne Text, Vermerk nur am eigenen Weg, Terminfakten erlaubt", () => {
    A.equal(Rechte.beitragsrecht({ url: FREI, canonical_url: NEIN }), "nein"); A.equal(Rechte.beitragsrecht({}), "nein");
    A.equal(Rechte.beitragsrecht({ url: "https://unbekannt-beispiel.de/x" }), "nein");
    A.deepEqual(Rechte.anzeigequellen([d.titel, d.nein, d.frei]), [{ ...d.titel, summary: "" }, d.frei]);
    const wb = "https://www.diw.de/de/diw_01.c.1029273.de/publikationen/wochenberichte/2026_51_4/beispiel.html";
    A.equal(Q.recht(wb).nurMitVermerk, true);
    A.equal(Rechte.beitragsrecht({ url: wb, source_id: "radar-beispiel" }), "titel");
    A.equal(Rechte.beitragsrecht({ url: wb, source_id: "fach-diw-wochenbericht-rss" }), "frei");
    const q = require("../lib/helmut/quellen-bundestag-termine").QUELLEN[0];
    A.equal(Rechte.beitragsrecht({ url: q.url, source_id: q.id }), "frei"); A.equal(Rechte.beitragsrecht({ url: q.url, source_id: "bt-fach-x" }), "nein");
    A.equal(P.held(null, [d.nein]), true); A.equal(P.held(null, [d.titel]), false);
  });
  await test("Der Speicher liefert die Adressen in derselben Abfrage; fehlen sie, ist das ein Lesefehler", async () => {
    const quelltext = require("node:fs").readFileSync(require("node:path").join(__dirname, "../lib/helmut/storage.js"), "utf8");
    for (const name of ["listKnowledgeObjects", "listKnowledgeObjectsByIds"]) {
      const start = quelltext.indexOf("async function " + name + "("), ende = quelltext.indexOf("\n}\n", start) + 3;
      const anfragen = []; let antwort;
      class StorageReadError extends Error {}
      const lese = new Function("require", "v3StoreReady", "supabaseRequest", "V3_KO_READ_SELECT", "KO_REIHENFOLGEN", "KO_ID_STAPEL", "StorageReadError", "console",
        quelltext.slice(start, ende) + "\nreturn " + name + ";")(m => require(m.replace("./", "../lib/helmut/")), () => true,
        async url => { anfragen.push(url); return antwort; }, "id,vorgang_id", { neueste: "updated_at.desc,id.asc" }, 100, StorageReadError, { error() {} });
      const rufe = o => name === "listKnowledgeObjects" ? lese({ ...o, _signalError: true }) : lese(["ko-a"], o);
      antwort = [mitVerknuepfung(daten[0])];
      A.equal((await rufe({ mitQuellenrechten: true })).length, 1);
      A.equal(anfragen.length, 1); A(anfragen[0].includes("ko_document_links(raw_document_id,raw_documents(id,url,canonical_url,source_id))"));
      antwort = [daten[0].ko]; await rufe({}); A(!anfragen[1].includes("ko_document_links"));
      if (name === "listKnowledgeObjects") A.deepEqual(await rufe({ mitQuellenrechten: true }), { __storeError: true });
      else await A.rejects(rufe({ mitQuellenrechten: true }));
    }
  });
  await test("Das Lesefenster bleibt auch mit Publikationssperre begrenzt", async () => {
    process.env[P.ENV] = JSON.stringify({ version: 1, holds: [{ publicationUrl: "https://publisher.example/a", reason: "unresolved-event-relation",
      review: { id: "test", receiptSHA256: hex("a"), koSHA256: hex("b"), sourceSHA256: hex("c") } }] });
    const leser = S.getPublicationSourceIdentities; S.getPublicationSourceIdentities = async kos => Object.fromEntries(kos.map(k => [k.id, []]));
    try {
      lesungen.length = 0;
      A.deepEqual((await P.listCandidates(S, { limit: 6 })).map(k => k.vorgang_id), SICHTBAR); A.deepEqual(lesungen, ["liste"]);
    } finally { delete process.env[P.ENV]; S.getPublicationSourceIdentities = leser; }
  });

  // ── Gespeichertes Paket von heute Morgen ──
  const abfragen = [];
  function paket(wann = now, { nurFrei = false } = {}) {
    const paketTag = require("../lib/helmut/briefing-frische").berlinTagKey(wann), zeit = new Date(wann.getTime() - 1000);
    const quelle = doc => ({ name: "Quelle", title: doc.title, summary: doc.summary, url: doc.url, linkType: "direct", publishedAt: doc.published_at });
    const liste = nurFrei ? [["frei", [d.frei]]] : [["gesperrt", [d.nein]], ["frei", [d.frei]], ["titel", [d.titel]], ["ungelesen", [d.ungelesenNein, d.ungelesenFrei]]];
    const items = liste.map(([name, docs]) => ({ id: "vg-" + name, vorgangId: "vg-" + name, knowledgeObjectId: "ko-vg-" + name, title: "Karte " + name,
      summary: "KOTEXT-" + name, decision: "Beobachten", priorityType: "watch", matchedFeatures: [], url: docs[0].url, linkType: "direct",
      primarySource: quelle(docs[0]), sources: docs.map(quelle), sourceCount: docs.length }));
    const kopf = nurFrei ? "vg-frei" : "vg-gesperrt";
    const radarkarte = name => { const i = items.find(x => x.vorgangId === "vg-" + name); return { vorgangId: i.vorgangId, title: i.title, shortSummary: i.summary, sourceUrl: i.url, publishedAt: zeit.toISOString() }; };
    const mentions = (nurFrei ? ["frei"] : ["gesperrt", "frei"]).map(radarkarte);
    const briefing = { available: true, engine: "v3", sachbelegVersion: 1, items, personalizedRecommendations: items.map(i => ({ id: i.id, vorgang_id: i.vorgangId, title: i.title, sources: i.sources })),
      situationalBriefing: items, homeSections: { topTasks: items, situational: items }, themeOfDay: items[0], riskOfDay: null, chanceOfDay: null,
      executiveSummary: "Belegter Stand: Karte " + (nurFrei ? "frei" : "gesperrt"), helmutAssessment: { greeting: "Guten Tag.", assessment: "Karte " + (nurFrei ? "frei" : "gesperrt"), generatedAt: zeit.toISOString() },
      decisionMetrics: { total: items.length, generatedAt: zeit.toISOString() }, personMentions: [], tagespaketGrundlage: items.map(i => ({ id: i.knowledgeObjectId, vorgang_id: i.vorgangId })),
      currentHelmutState: { status: "fresh", profileId: profile.id, generatedAt: zeit.toISOString(), briefingType: "daily", primaryVorgangId: kopf, primaryItem: { id: kopf, title: "Kopf", sourceUrl: items[0].url },
        headline: "Kopf KOTEXT-" + kopf.slice(3), relatedVorgangIds: items.map(i => i.vorgangId), items: [] },
      currentRadarState: { status: "fresh", profileId: profile.id, generatedAt: zeit.toISOString(), mentions, dynamics: [], articles: mentions, environment: { party: [], constituency: [], committees: [] } } };
    const vorgaenge = items.map(i => ({ id: i.id, vorgangId: i.vorgangId, displayTitle: i.title, displaySummary: i.summary, sources: i.sources, sourceCount: i.sources.length,
      chronologie: i.sources.map(s => ({ text: s.title })) }));
    const lageAnsicht = { available: true, demo: false, paragraphs: [], vorgaenge, tagespaketGrundlage: briefing.tagespaketGrundlage };
    const payload = { version: 1, mandat: profile.id, tag: paketTag, profilHash: B.profilHash(profile), briefing, lage: null, lageAnsicht, erzeugtAm: zeit.toISOString(),
      pruefung: B.pruefeInhalt(briefing, null, lageAnsicht) };
    payload.quellenStand = T.quellenStand(payload); payload.inhaltHash = B.inhaltHash(payload);
    const row = { id: `bf-${profile.id}-${B.SLOT}-${paketTag}`, user_id: profile.id, slot: B.SLOT, generated_at: zeit.toISOString(), payload };
    const storage = { ...S, getRenderedBriefingV3: async (_id, slot, t) => slot === B.SLOT && t === paketTag ? structuredClone(row) : null,
      listKnowledgeObjectsByIds: async (ids, o) => { abfragen.push([ids.length, o]); return S.listKnowledgeObjectsByIds(ids, o); } };
    return { row, storage, lese: o => T.lese({ userId: profile.id, profile, now, storage, ...o }) };
  }
  await test("Das gespeicherte Paket von heute Morgen verliert beim Lesen seine gesperrten Einträge", async () => {
    const f = paket(), vorher = JSON.stringify(f.row); abfragen.length = 0;
    const { briefing } = await f.lese();
    // Der technische Paketnachweis nennt nur Kennungen und bleibt unverändert prüfbar.
    pruefeAnsicht({ ...briefing, paketStatus: null });
    A.deepEqual(briefing.items.map(i => i.vorgangId), SICHTBAR); A.deepEqual(briefing.lageBriefing.vorgaenge.map(i => i.vorgangId), SICHTBAR);
    const rest = briefing.items[1];
    A.deepEqual([rest.url, rest.primarySource.url, rest.sources.length, rest.sourceCount], [d.ungelesenFrei.url, d.ungelesenFrei.url, 1, 1]);
    A.deepEqual(briefing.lageBriefing.vorgaenge[1].chronologie, [{ text: d.ungelesenFrei.title }]);
    A.equal(briefing.themeOfDay, null); A.equal(briefing.decisionMetrics.total, 2);
    A.equal(briefing.currentHelmutState.status, "empty"); A.equal(briefing.currentHelmutState.primaryItem, null);
    A.equal(briefing.currentHelmutState.emptyState.kind, "gap"); A(!enthaelt(briefing, "Karte gesperrt"));
    A.equal(briefing.currentRadarState.mentions.length, 1); A.match(briefing.currentRadarState.summary.text, /^Eine angezeigte Quelle/);
    A(!/Rechteliste|quellenrechte/i.test(JSON.stringify(briefing)));
    A.deepEqual(abfragen, [[4, { nurQuellenrechte: true }]], "Eine Abfrage für das ganze Paket"); A.equal(JSON.stringify(f.row), vorher);
  });
  await test("Ein Paket nur aus erlaubten Quellen bleibt unverändert und kostet keine Abfrage", async () => {
    const f = paket(now, { nurFrei: true }); abfragen.length = 0;
    const { briefing } = await f.lese();
    A.deepEqual(briefing.items, f.row.payload.briefing.items); A.equal(briefing.executiveSummary, "Belegter Stand: Karte frei"); A.deepEqual(abfragen, []);
  });
  await test("Der Rückgriff auf den Vortag folgt derselben Regel", async () => {
    const { briefing } = await paket(new Date(now.getTime() - 864e5)).lese();
    A.equal(briefing.reason, "tagespaket-fehlt"); A.deepEqual(briefing.vortagBriefing.items.map(i => i.vorgangId), SICHTBAR);
    pruefeAnsicht({ v: briefing.vortagBriefing, l: briefing.lageBriefing });
  });
  await test("Bleibt vom Paket nichts übrig, gilt der ehrliche Leerzustand; ein Lesefehler zeigt nichts Altes", async () => {
    const f = paket(), alle = daten; daten = daten.filter(e => VERBORGEN.includes(e.ko.vorgang_id));
    try {
      const { briefing } = await f.lese();
      A.equal(briefing.available, false); A.equal(briefing.reason, "keine-vorgaenge"); A.deepEqual(briefing.items, []);
      A.equal(briefing.lageBriefing.available, false); A.equal(briefing.lageBriefing.reason, "no-vorgaenge"); A.equal(briefing.currentRadarState.status, "empty");
    } finally { daten = alle; }
    f.storage.listKnowledgeObjectsByIds = async () => { throw Error("Lesefehler"); };
    const offen = (await f.lese()).briefing;
    A.equal(offen.available, false); A.equal(offen.reason, "tagespaket-quellenstand-nicht-bestaetigt"); pruefeAnsicht(offen, []);
  });
  await test("Lageabsätze aus gesperrten oder nur betitelten Quellen entfallen ganz", () => {
    const absatz = (id, ...docs) => ({ text: "Satz " + id, vorgangIds: ["vg-" + id], sources: docs.map(doc => ({ quelleId: doc.id, url: doc.url })) });
    const lage = Rechte.bereinigeLage({ available: true, wordCount: 8, vorgaenge: [], paragraphs: [absatz("frei", d.frei), absatz("gesperrt", d.frei), absatz("a", d.titel), absatz("b", d.nein)] }, new Set(["vg-gesperrt"]));
    A.deepEqual(lage.paragraphs.map(p => p.text), ["Satz frei"]); A.equal(lage.wordCount, 2);
  });
  await test("Amtliche Terminfakten am Paket bleiben erhalten", () => {
    const fakten = { parlamentsBelege: [{ url: "https://www.bundestag.de/ausschuesse/beispiel", termin: "2027-01-13" }] };
    const b = Rechte.bereinigeBriefing({ items: [{ vorgangId: "vg-frei", url: d.frei.url, sources: [{ url: d.frei.url, ...fakten }] }] }, new Set(["vg-x"]));
    A.deepEqual(b.items[0].sources[0].parlamentsBelege, fakten.parlamentsBelege);
  });
  await test("Einzelne Radarmeldungen aus gesperrten Quellen entfallen, Titelquellen bleiben mit Überschrift, Datum und Link", async () => {
    const V = require("../lib/helmut/radar-veroeffentlichungen"), partei = { id: "p", party: "Die Linke", parliament: "Bundestag" };
    const quellen = require("../lib/helmut/sources").v1Sources.filter(q => ["party", "faction"].includes(q.type));
    const linke = quellen.find(q => /dielinke/.test(q.rssUrl || q.url || "")); A(linke);
    const url = new URL("/beispielmeldung", linke.rssUrl || linke.url).href;
    const doc = { ...beitrag("rd-partei", url), source_id: linke.id, document_findings: [{ source_id: linke.id, original_url: url, link_type: "direct" }] };
    const lese = () => V.lese(partei, { now, storage: { supabaseRequest: async pfad => /document_findings\.link_type/.test(pfad) && !/aufgeloester_fund/.test(pfad) ? [doc] : [] }, meldeLeseluecke() {} });
    A.equal(Q.recht(url).nutzung, "nein"); A(!enthaelt(await lese(), "rd-partei"));
    const recht = Q.recht; Q.recht = u => u.startsWith(new URL(url).origin) ? { nutzung: "titel", schluessel: "test" } : recht(u);
    try { const karten = await lese(); A(enthaelt(karten, "rd-partei"), "Titelquelle fehlt"); A(!enthaelt(karten, "TEXT-rd-partei")); } finally { Q.recht = recht; }
  });
  await test("Büroentwurf und Morgenpush greifen auf den gefilterten Stand zu", () => {
    const server = require("node:fs").readFileSync(require("node:path").join(__dirname, "../server.js"), "utf8");
    const buero = server.slice(server.indexOf('"/api/office/generate"'), server.indexOf('"/api/lage/check"'));
    A.match(buero, /filterCandidates\(storageModul,\s*await storageModul\.listKnowledgeObjectsByIds\(\[ko\.id\], \{ mitQuellenrechten: true \}\)\)/);
    A.match(buero, /generateOfficeOutput\(userId, vorgangId, outputType, zeigbar\)/);
    A(!/sendBriefingReadyPush\(ausgabe\b/.test(server)); A.match(server, /sendBriefingReadyPush\(rechte\.bereinigeBriefing\(ausgabe,/);
  });
  A.equal(verboten, 0, "Kein Netz, kein Schreiben");
  Object.assign(S, echt);
  console.log(`${n} bestanden, ${fehler} fehlgeschlagen`);
  process.exit(fehler ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
