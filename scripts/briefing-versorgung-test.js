"use strict";
// Bekannter technischer Rueckstand ist kein fachlich ruhiger Tag. Vorhandene
// Fachadapter, Materialisierung und Renderer; kein Netz und kein Modell.
const A = require("node:assert/strict");
const C = require("../lib/helmut/briefingContract");
const B = require("../lib/helmut/briefing-speicher");
const render = require("./lib/briefing-ansichten");
const now = new Date("2026-11-09T05:15:33Z");
const profile = { id: "versorgung-isoliert", fullName: "Isoliertes Fachprofil", party: "SPD",
  parliamentType: "Bundestag", focusTopics: ["Pflege"], state: "Berlin" };
const ko = { id: "ko-versorgung", vorgang_id: "vg-versorgung", understanding_status: "complete", status: "neu",
  headline: "Pflegebericht veroeffentlicht", was_ist_passiert: "Der Bericht beschreibt die Pflegeversorgung.",
  created_at: "2026-11-06T06:00:00Z", updated_at: "2026-11-06T06:00:00Z" };
const doc = { id: "rd-versorgung", title: ko.headline, url: "https://example.org/isoliert/pflegebericht",
  source_name: "Deklariertes Testmedium", published_at: "2026-11-06T03:57:13Z",
  summary: "Der Bericht beschreibt die regionale Pflegeversorgung und den bestehenden Beratungsbedarf der beteiligten Einrichtungen. Er nennt keinen bevorstehenden Verfahrensschritt." };
const decision = { knowledge_object_id: ko.id, vorgang_id: ko.vorgang_id, decision: "Ignorieren", score: 10, matched_features: [] };
const base = { profile, decisions: [decision], kosById: { [ko.id]: ko }, sourcesByVorgang: { [ko.vorgang_id]: [doc] }, now };
let checks = 0;
function check(name, fn) { fn(); checks++; console.log("PASS " + name); }
(async () => {
  check("Ohne bestätigte Quellenversorgung bleibt ein Ruhetag offen", () => {
    const stand = C.toBriefingContractV3(base).currentHelmutState;
    A.equal(stand.emptyState.kind, "gap");
    A.equal(stand.emptyState.headline, "Quellenversorgung nicht bestätigt");
    A.equal(B.istBelegteRuhelage(stand), false);
  });
  check("offen: belegter Vorgang nennt den Grund statt 'nicht ausgewertet'", () => {
    const b = C.toBriefingContractV3({ ...base, versorgung: { version: 1, zustand: "offen" } });
    A.equal(b.currentHelmutState.emptyState.kind, "gap"); A.equal(b.currentHelmutState.primaryItem, null);
    A.equal(b.currentHelmutState.versorgung.zustand, "offen");
    const html = render(b, now.toISOString()).html.briefing;
    A(html.includes('data-empty-kind="gap"')); A(!html.includes("hstand-state-card--quiet"));
    // BELEGT IST NICHT AUSGEWERTET (01.12.2026): Der Artikel liegt vor, nur ein
    // neuer Tagesanlass fehlt. Die alte Meldung waere hier falsch.
    // Seit 24.12.2026 sieht der Kunde weder den Grund noch eine Entwarnung; der Zustand bleibt im DOM.
    A(!/Kein neuer Tagesanlass|nichts Neues|ruhiger Tag/i.test(html));
    A(!html.includes("Quellenlage noch nicht ausreichend ausgewertet"));
  });
  check("Frische unklassifizierte Quelle verdeckt den belegten Engpass nicht", () => {
    // Production-Befund 04.12.2026: Ein einzelner frischer, fachlich noch nicht
    // gebundener Vorgang darf 45 bereits bewertete Karten nicht als "Fachliche
    // Einordnung offen" erscheinen lassen. Der belegte Versorgungsstand ist der
    // naehere Grund; die Ruhelage wird weiterhin nicht behauptet.
    const frisch = { ...doc, id: "rd-versorgung-frisch", published_at: "2026-11-09T04:00:00Z" };
    const b = C.toBriefingContractV3({ ...base, sourcesByVorgang: { [ko.vorgang_id]: [frisch] },
      versorgung: { version: 1, zustand: "offen" } });
    A.equal(b.currentHelmutState.emptyState.kind, "gap");
    A.equal(b.currentHelmutState.emptyState.headline, "Kein neuer Tagesanlass — Stand in der Lage");
    A(!/Fachliche Einordnung noch offen/.test(JSON.stringify(b.currentHelmutState.emptyState)));
  });
  check("unbekannt: keine unbelegte Aussage ueber einen Tagesanlass", () => {
    const b = C.toBriefingContractV3({ ...base, versorgung: { version: 1, zustand: "unbekannt" } });
    A.equal(b.currentHelmutState.emptyState.kind, "gap");
    const html = render(b, now.toISOString()).html.briefing;
    A(!html.includes("Kein neuer Tagesanlass"));
    A(!/Quellenlage|ausgewertet/.test(html)); A(html.includes("Ihr Briefing steht bereit."));
  });
  check("Ohne belegten Vorgang bleibt die Quellenlage-Meldung", () => {
    const b = C.toBriefingContractV3({ ...base, decisions: [], sourcesByVorgang: {},
      versorgung: { version: 1, zustand: "offen" } });
    A.equal(b.currentHelmutState.emptyState.kind, "gap");
    A(/Quellenlage/.test(b.currentHelmutState.emptyState.headline), b.currentHelmutState.emptyState.headline);
    const altstand = require("../lib/helmut/briefing-altstand-nachzug").nachzug(b, now);
    const html = render(altstand, now.toISOString()).html.briefing;
    A(!/keine neuen Vorgänge|nichts Neues|ruhiger Tag/i.test(html), "Offene Versorgung darf keine fehlenden Neuigkeiten behaupten");
  });
  check("Keine bekannten Rueckstaende behauptet keine allgemeine Vollabdeckung", () => {
    A.equal(C.toBriefingContractV3({ ...base, versorgung: { version: 1, zustand: "kein-bekannter-rueckstand" } })
      .currentHelmutState.emptyState.kind, "quiet");
    A.equal(C.toBriefingContractV3({ ...base, versorgung: { version: 9, zustand: "vollstaendig" } })
      .currentHelmutState.emptyState.kind, "gap");
  });
  check("Ein belegter Vorbereitungsauftrag bleibt trotz Rueckstand erhalten", () => {
    const d = { ...doc, summary: "Die öffentliche Beratung zur Pflegereform findet am 2026-11-11 mit den beteiligten Verbänden im Parlament statt." };
    const b = C.toBriefingContractV3({ ...base, sourcesByVorgang: { [ko.vorgang_id]: [d] }, versorgung: { version: 1, zustand: "offen" } });
    A(b.currentHelmutState.primaryItem); A.equal(b.currentHelmutState.primaryVorgangId, ko.vorgang_id);
    A.equal(b.currentHelmutState.versorgung.zustand, "offen");
  });
  const store = require("../lib/helmut/storage"), decisions = require("../lib/helmut/decisions");
  store.v3StoreReady = () => true;
  store.listKnowledgeObjects = async () => [ko];
  store.getPruefSourcesByVorgaenge = async () => ({ [ko.vorgang_id]: [doc] });
  decisions.decideForUser = () => [decision];
  const b = await require("../server").__buildV3Briefing(profile, profile.id,
    { now, versorgung: { version: 1, zustand: "offen" } });
  check("Echter Server-Lesepfad gibt den technischen Stand bis zum Fachadapter weiter", () => {
    A.equal(b.currentHelmutState.emptyState.kind, "gap"); A.equal(b.currentHelmutState.versorgung.zustand, "offen");
  });
  const rows = new Map(), storage = { assertTenant: store.assertTenant,
    getRenderedBriefingV3: async (id, slot, day) => structuredClone(rows.get(`bf-${id}-${slot}-${day}`) || null),
    insertRenderedBriefingV3: async row => { rows.set(row.id, structuredClone(row)); return { saved: true }; } };
  const r = await B.materialisiere({ profile, userId: profile.id, now, storage, briefing: b });
  const read = await B.lese({ userId: profile.id, day: "2026-11-09", profile, storage });
  check("Technische Unterversorgung bleibt gespeichert, zurueckgelesen und angezeigt unvollstaendig", () => {
    A.equal(r.gespeichert, true); A.equal(r.vollstaendig, false); A.equal(r.qualitaetBestanden, false);
    A.equal(read.payload.briefing.currentHelmutState.emptyState.kind, "gap");
    const view = render(read.payload.briefing, now.toISOString());
    A.equal(view.fachinhalt.briefing, false); A(view.html.briefing.includes('data-empty-kind="gap"'));
    A.equal(read.payload.pruefung.bestanden, false);
  });
  // Ketteninflation: Ein reiner Wiederaufbau, der sich ausschliesslich in
  // Bauzeitstempeln unterscheidet, darf keine neue Paketversion anhaengen.
  // Belegt 05.12.2026: 16:00-21:45, identischer Inhalt, 21 Stufen bis 18,4 MB.
  const kettenRows = new Map(), kettenWrites = [];
  const kettenStorage = { assertTenant: store.assertTenant,
    getRenderedBriefingV3: async (id, slot, tag) => structuredClone(kettenRows.get(`bf-${id}-${slot}-${tag}`) || null),
    insertRenderedBriefingV3: async row => { kettenWrites.push("insert"); kettenRows.set(row.id, structuredClone(row)); return { saved: true }; },
    ergaenzeUnvollstaendigesBriefing: async (_before, after) => { kettenWrites.push("ergaenzen"); kettenRows.set(after.id, structuredClone(after)); return { saved: true }; } };
  const baustand = (basis, zeit) => ({ ...structuredClone(basis), available: false, items: [], generatedAt: zeit,
    currentHelmutState: { ...structuredClone(basis.currentHelmutState), generatedAt: zeit },
    currentRadarState: { generatedAt: zeit, dynamics: [], quality: { sourcesLoaded: true } },
    decisionMetrics: { generatedAt: zeit, react: 1, risks: 0, total: 1 },
    helmutAssessment: { generatedAt: zeit, text: "Synthetische Einordnung." } });
  const erst = baustand(b, "2026-11-09T05:15:33.000Z"), spaeter = baustand(b, "2026-11-09T05:20:33.000Z");
  const k1 = await B.materialisiere({ profile, userId: profile.id, now: new Date(erst.generatedAt), storage: kettenStorage, briefing: erst });
  const k2 = await B.materialisiere({ profile, userId: profile.id, now: new Date(spaeter.generatedAt), storage: kettenStorage, briefing: spaeter });
  check("Reiner Wiederaufbau mit nur neuen Bauzeitstempeln haengt keine Kettenstufe an", () => {
    A.equal(k1.gespeichert, true);
    A.equal(k2.bereitsVorhanden, true);
    A.equal(kettenWrites.length, 1, "nur der erste Lauf schreibt");
    const row = kettenRows.get(`bf-${profile.id}-${B.SLOT}-2026-11-09`);
    A.equal(row.payload.vorherigerStand, undefined);
    A.equal(row.payload.erzeugtAm, erst.generatedAt);
  });
  console.log(`${checks}/${checks} Versorgungsgruppen bestanden; keine Modellbefolgung oder Productionwirkung behauptet.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
