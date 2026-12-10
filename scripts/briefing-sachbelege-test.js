"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const S = require("../lib/helmut/briefing-sachbelege");
const Q = require("../lib/helmut/lage-textqualitaet");
const C = require("../lib/helmut/briefingContract");

const now = new Date("2026-11-23T07:00:00Z");
const motion = "Der Bundestag wolle beschliessen: Die Bundesregierung wird aufgefordert, ein Konzept zur Arbeitsmarktpolitik vorzulegen.";
const committee = "Der Ausschuss für Arbeit und Soziales hat eine öffentliche Anhörung zur digitalen Arbeitsvermittlung beschlossen.";
const unsupported = "Bundestag fordert Konzept zur Arbeitsmarktpolitik";
const doc = { id: "rd-dip-sachbeleg", url: "https://dserver.bundestag.de/btd/21/099/2109900.pdf",
  title: "Antrag zur Beratung über Arbeitsmarktpolitik", source_type: "bundestag", source_name: "DIP Bundestag",
  published_at: "2026-11-22T11:00:00Z", link_type: "direct",
  summary: "Deutscher Bundestag Drucksache 21/9900 Antrag zur Beratung über Arbeitsmarktpolitik " + motion + " Begründung: " + committee };
const ko = { id: "ko-dip-sachbeleg", vorgang_id: "dip-sachbeleg", status: "neu", understanding_status: "complete",
  created_at: doc.published_at, display_title: unsupported, headline: unsupported,
  display_summary: "Der Bundestag hat die Anhörung beschlossen.", was_ist_passiert: unsupported,
  mentioned_people: ["Erfundene Person"], source_document_count: 1 };

test("Die Azure-Fehlzuschreibung ist reproduzierbar und verschwindet aus der Ausgabe", () => {
  const belege = S.original([doc], ko, now);
  assert.equal(belege.titel, doc.title);
  assert.equal(belege.text, `${motion} ${committee}`);
  assert.deepEqual(belege.stufen, ["antrag", "beschluss"]);
  assert.equal(belege.verfahrenshinweis, "Antrag · Ausschussbeschluss");
  const args = { profile: { parliamentType: "Bundestag", focusTopics: ["Arbeitsmarktpolitik"] },
    decisions: [{ knowledge_object_id: ko.id, vorgang_id: ko.vorgang_id, decision: "Beobachten", score: 50 }],
    kosById: { [ko.id]: ko }, sourcesByVorgang: { [ko.vorgang_id]: [doc] }, now };
  assert.equal(C.toBriefingContractV3(args).items[0].title, unsupported);
  const ausgabe = C.toBriefingContractV3({ ...args, originalbelege: true });
  assert.equal(ausgabe.items[0].title, doc.title);
  assert.equal(ausgabe.items[0].summary, belege.text);
  assert.equal(ausgabe.items[0].primarySource.url, doc.url);
  assert.doesNotMatch(JSON.stringify(ausgabe.items), /Bundestag fordert|Erfundene Person/);
});

test("Stufen binden denselben Akteur und unterscheiden Ankündigung, Beratung, Abstimmung und Ergebnis", () => {
  const stage = sentence => S.verfahren(sentence)?.art;
  assert.equal(stage(motion), "antrag");
  assert.equal(stage("Der Bundestag wird über den Antrag abstimmen."), "ankuendigung");
  assert.equal(stage("Der Bundestag hat den Antrag beraten."), "beratung");
  assert.equal(stage("Der Bundestag hat über den Antrag abgestimmt."), "abstimmung");
  assert.equal(stage("Der Bundestag hat den Antrag angenommen."), "beschluss");
  assert.equal(stage("Der Landtag beschloss den Antrag."), "beschluss");
  assert.equal(stage("Der Gesundheitsausschuss hat den Gesetzentwurf gebilligt."), "beschluss");
  assert.equal(stage("Zu Beginn der Plenarsitzung am Freitag, 25. September 2026, hat der Bundestag den Gesetzentwurf angenommen."), "beschluss");
  assert.equal(stage("Der Bundestag hat den Antrag abgelehnt."), "ablehnung");
  assert.equal(stage("Der Bundestag hat den Antrag nicht beschlossen."), undefined);
  assert.equal(stage("Antrag angenommen"), undefined);
  const source = { titel: doc.title, auszug: doc.summary, url: doc.url, quelle_id: "q-dip" };
  assert(S.verfahrenGebunden(committee, source));
  assert(!S.verfahrenGebunden("Der Bundestag hat eine öffentliche Anhörung beschlossen.", source));
  assert(!S.verfahrenGebunden("Der Ausschuss für Gesundheit hat eine öffentliche Anhörung beschlossen.", source));
  assert(!S.verfahrenGebunden("Der Bundestag fordert ein Konzept zur Arbeitsmarktpolitik.", source));
  assert(!S.verfahrenGebunden("Der Bundestag beschließt das Konzept zur Arbeitsmarktpolitik.", source));
  assert(!S.verfahrenGebunden("Der Landtag beschloss den Antrag.", { auszug: "Der Landtag hat über den Antrag abgestimmt." }));
  assert(!Q.sachdetailsGebunden([{ text: "Der Bundestag hat eine öffentliche Anhörung beschlossen.", quellen_ids: [source.quelle_id] }],
    [{ quellenbelege: [source] }], now));
});

test("Amtliche Langtexte im gebundenen Altstand behalten Verfahrensstand und Original", () => {
  const intro = "Deutscher Bundestag Drucksache und Testunterlagen. ";
  const empfehlung = "Der federführende Ausschuss für Arbeit und Soziales empfiehlt dem Bundesrat, zu dem Gesetzentwurf wie folgt Stellung zu nehmen:";
  const testPdf = { ...doc, summary: intro + empfehlung + " Der Bundestag hat den Antrag beraten.".repeat(45) };
  assert.equal(S.original([testPdf], ko, now).text, "");
  const auszug = S.original([testPdf], ko, now, { quittierterAltstand: true });
  assert.equal(auszug.text, empfehlung.slice(0, -1) + ".");
  assert.deepEqual(auszug.belegteStufen, ["empfehlung"]);
  const media = { ...testPdf, url: "https://www.tagesschau.de/inland/dokument.pdf" };
  assert.equal(S.original([media], ko, now, { quittierterAltstand: true }).text, "");
  const konflikt = { ...testPdf, publishedAt: "2026-11-21T11:00:00Z" };
  assert.equal(S.original([konflikt], ko, now, { quittierterAltstand: true }).text, "");
  const agenda = { ...testPdf, summary: "21. Wahlperiode Haushaltsausschuss 1. Änderungsmitteilung. Die Tagesordnung der 57. Sitzung des Haushaltsausschusses am Freitag, dem 20. November 2026, wird ergänzt. "
    + "Weitere Verfahrensunterlagen sind im amtlichen Original einsehbar.".repeat(40) };
  const stand = S.original([agenda], ko, now, { quittierterAltstand: true });
  assert.equal(stand.titel, "Tagesordnung zur 57. Sitzung – Haushaltsausschuss");
  assert.equal(stand.termin, "2026-11-20");
  const auswahl = require("../lib/helmut/buero-auswahl");
  const item = { vorgangId: ko.vorgang_id, knowledgeObjectId: ko.id, decision: "Sofort reagieren",
    sources: [agenda], matchedFeatures: [{ type: "ausschuss", value: "Haushalt" }] };
  assert.equal(auswahl.grundlage(item, stand, now, { committees: ["Haushalt"] }), null);
});

test("Büro reiht einen gebundenen Tagesauftrag vor hoch bewerteten Sachständen ein", () => {
  const auswahl = require("../lib/helmut/buero-auswahl");
  const url = doc.url;
  const quelle = { url, title: doc.title, linkType: "direct", publishedAt: doc.published_at };
  const prim = { id: "vg-frist", sourceUrl: url, sourceIds: [doc.id] };
  const tagesAnlass = { art: "heutige-frist", text: "Für Ihr Fachthema endet heute die Stellungnahmefrist.",
    recommendation: "Bereiten Sie Ihre Stellungnahme vor.", documentIds: [doc.id],
    beleg: { documentId: doc.id, url }, profilbezug: { satz: "Die Quelle betrifft Ihr Fachgebiet.", belege: [{}] } };
  const currentHelmutState = { status: "fresh", generatedAt: now.toISOString(), primaryVorgangId: prim.id, primaryItem: prim, tagesAnlass };
  const item = { id: "item-frist", title: doc.title, vorgangId: prim.id, knowledgeObjectId: "ko-frist",
    decision: "Beobachten", finalScore: 42, sources: [quelle] };
  const sachstand = { ...item, id: "item-sachstand", vorgangId: "vg-sachstand", knowledgeObjectId: "ko-sachstand", finalScore: 99 };
  const beleg = S.original([doc], ko, now);
  const profile = { committees: ["Arbeit und Soziales"] };
  const anlass = auswahl.prioritaeten(currentHelmutState, now).get(prim.id);
  const items = [{ ...sachstand, buero: auswahl.grundlage(sachstand, beleg, now, profile) },
    { ...item, buero: auswahl.grundlage(item, beleg, now, profile, anlass) }];
  assert.deepEqual(auswahl.ansicht({ items, currentHelmutState }, now).map(i => i.id), ["item-frist", "item-sachstand"]);
  assert.deepEqual(auswahl.ansicht({ items, currentHelmutState }, new Date("2026-11-24T07:00:00Z")).map(i => i.id),
    ["item-sachstand"]);
  assert.equal(auswahl.grundlage(sachstand, { ...beleg, belegteStufen: [] }, now, profile), null);
});

test("Gespeicherte Ausgaben behalten bestätigte Absätze, aber kein ungeprüftes Kartenfeld", () => {
  const src = { title: doc.title, url: doc.url, publishedAt: doc.published_at };
  const alt = { engine: "v3", lageBriefing: { paragraphs: [{ text: committee, vorgangIds: [ko.vorgang_id], sources: [src] }],
    vorgaenge: [{ vorgangId: ko.vorgang_id, displayTitle: unsupported, displaySummary: unsupported, sources: [src] }] },
    items: [{ id: "item-alt", vorgangId: ko.vorgang_id, title: unsupported, sources: [src] }],
    homeSections: { topTasks: [{ id: "item-alt", title: unsupported }] } };
  const neu = S.briefingsAusgabe(alt, now);
  assert.equal(neu.lageBriefing.vorgaenge[0].displayTitle, doc.title);
  assert.equal(neu.lageBriefing.vorgaenge[0].displaySummary, committee);
  assert.deepEqual(neu.lageBriefing.paragraphs, alt.lageBriefing.paragraphs);
  assert.equal(neu.homeSections.topTasks[0].title, doc.title);
  assert.equal(alt.items[0].title, unsupported);
  assert.doesNotMatch(JSON.stringify(neu), /Bundestag fordert/);
});

test("Ein positives Azure-Urteil kann einen vertauschten Adressaten nicht freigeben", () => {
  const text = "Die Drucksache berichtet, der Bundestag werde aufgefordert, dass die Bundesregierung ein Konzept zur Arbeitsmarktpolitik vorlegen soll.";
  const q = { quelle_id: "q-dip", titel: doc.title, auszug: doc.summary, url: doc.url };
  const vorgaenge = [{ vorgang_id: ko.vorgang_id, quellenbelege: [q] }];
  const paragraph = { text, quelle_id: q.quelle_id, vorgang_ids: [ko.vorgang_id],
    mandatsbezug: { feld: "schwerpunkt", wert: "Arbeitsmarktpolitik" } };
  const review = { pruefungen: [{ absatz: 0, quelle_id: q.quelle_id, belegfeld: "auszug", vollstaendig_belegt: true,
    themenrein: true, profilbezug: true, textart: "konkreter_sachverhalt", pruefbegruendung: "Der Antrag ist in der Drucksache enthalten.",
    mandatsbegruendung: "Arbeitsmarktpolitik: Beantragt wird ein Konzept zur Arbeitsmarktpolitik." }], vergleiche: [] };
  const profile = { focusTopics: ["Arbeitsmarktpolitik"] };
  assert.deepEqual(Q.pruefe([paragraph], vorgaenge, review, profile).diagnose,
    { absatz: 0, fehler: ["aussage-unbelegt"] });
  assert(Q.pruefe([{ ...paragraph, text: motion }], vorgaenge, review, profile).ok);
  assert(S.verfahrenGebunden("Die Landesregierung werde aufgefordert, einen Bericht vorzulegen.",
    { auszug: "Der Antrag fordert die Landesregierung auf, einen Bericht vorzulegen." }));
  assert(!S.verfahrenGebunden("Der Landtag werde aufgefordert, einen Bericht vorzulegen.",
    { auszug: "Der Landtag berät einen Antrag. Der Antrag fordert die Landesregierung auf, einen Bericht vorzulegen." }));
  const erneut = "Die Drucksache berichtet, der Bundestag werde aufgefordert, dass die Bundesregierung ein Konzept zur Arbeitsmarktpolitik vorlegt, so die DIP Bundestag-Drucksache.";
  assert.deepEqual(Q.pruefe([{ ...paragraph, text: erneut }], vorgaenge, review, profile).diagnose,
    { absatz: 0, fehler: ["aussage-unbelegt"] });
  assert(Q.pruefe([{ ...paragraph, text: "Der Antrag fordert die Bundesregierung auf, ein Konzept zur Arbeitsmarktpolitik vorzulegen." }],
    vorgaenge, review, profile).ok);
});

test("Zeit- und Quellenkonflikte liefern keinen neuen Sachtext", () => {
  const konflikt = { ...doc, published_at: "2026-11-21T11:00:00Z" };
  assert.equal(S.original([doc, konflikt], ko, now).titel, "Quellenhinweis");
  assert.equal(S.original([{ ...doc, summary: "Zugriff verweigert" }], ko, now).text, "");
});

test("Ein Nebensatz schreibt dem Hauptakteur keinen fremden Beschluss zu", () => {
  for (const auszug of [
    "Der Bundestag hat darüber beraten, ob der Bundesrat den Gesetzentwurf zur Arbeitsmarktpolitik beschlossen hat.",
    "Der Bundestag hat den Gesetzentwurf zur Arbeitsmarktpolitik, den der Bundesrat beschlossen hat, beraten.",
    "Der Bundestag hat über den Gesetzentwurf zur Arbeitsmarktpolitik beraten, den der Bundesrat beschlossen hat."
  ]) {
    assert.deepEqual(S.verfahren(auszug), { art: "beratung", akteur: "bundestag" });
    assert(!S.verfahrenGebunden("Der Bundestag hat den Gesetzentwurf zur Arbeitsmarktpolitik beschlossen.", { auszug }));
    assert(S.verfahrenGebunden(auszug, { auszug }));
  }
});

test("Aufforderungen bleiben je Adressat an den zugehörigen Auftrag gebunden", () => {
  const auszug = "Der Antrag fordert den Bundestag auf, einen Bericht vorzulegen. Zudem wird die Bundesregierung aufgefordert, ein Konzept vorzulegen.";
  assert(S.verfahrenGebunden("Die Bundesregierung werde aufgefordert, ein Konzept vorzulegen.", { auszug }));
  assert(!S.verfahrenGebunden("Der Bundestag werde aufgefordert, ein Konzept vorzulegen.", { auszug }));
  assert(!S.verfahrenGebunden("In dem Antrag werde der Bundestag aufgefordert, ein Konzept vorzulegen.", { auszug }));
});

test("Eine sachfremde amtliche Quelle gibt eine kritische Einzelmeldung nicht frei", () => {
  const title = "Abgeordnete Nora Test wegen Bestechung verhaftet";
  const meldung = { ...doc, id: "meldung", title, summary: title, url: "https://www.tagesschau.de/inland/testfall", source_type: "media" };
  const amt = { ...doc, id: "amt", title: "Termine des Ausschusses" };
  const dementi = { ...amt, title: title + "? Amtliches Dementi",
    summary: `Die Behauptung „${title}“ ist falsch.` };
  const bestaetigung = { ...meldung, id: "bestaetigung", url: "https://www.spiegel.de/politik/testfall" };
  const ausgabe = quellen => C.toBriefingContractV3({ profile: { parliamentType: "Bundestag" },
    decisions: [{ knowledge_object_id: ko.id, vorgang_id: ko.vorgang_id, decision: "Beobachten", score: 50 }],
    kosById: { [ko.id]: ko }, sourcesByVorgang: { [ko.vorgang_id]: quellen }, now, originalbelege: true });
  assert.doesNotMatch(JSON.stringify(ausgabe([meldung, amt])), /Nora Test/);
  assert.equal(S.kritischBelegt(title, [meldung, dementi]), false);
  assert(!ausgabe([meldung, dementi]).items.some(item => item.title === title));
  assert.equal(S.original([meldung], ko, now).titel, "Quellenhinweis");
  assert.equal(S.original([meldung, bestaetigung], ko, now).titel, title);
});

test("Historische Empfehlungen geben ungeprüfte Kommunikationsentwürfe und Aufgaben nicht aus", () => {
  const entwurf = { recommendedCommunication: { communicationLine: unsupported }, actionItems: [{ what: unsupported }] };
  const item = { id: ko.id, ...entwurf, sources: [{ title: doc.title, url: doc.url, publishedAt: doc.published_at }] };
  const ausgabe = S.briefingsAusgabe({ engine: "v3", generatedAt: now.toISOString(), items: [item],
    helmutAssessment: { assessment: unsupported, recommendation: unsupported, risk: unsupported },
    currentHelmutState: { ...entwurf, primaryItem: item, items: [item] } }, now);
  assert.doesNotMatch(JSON.stringify(ausgabe), /Bundestag fordert/);
  assert.deepEqual(ausgabe.helmutAssessment, { assessment: "", chance: "", engine: "v3", generatedAt: now.toISOString(),
    greeting: "", priorityStatus: "stable", recommendation: "", risk: "", source: "deterministic", whyImportant: "" });
  const gepruefterStand = C.toBriefingContractV3({ now, originalbelege: true });
  assert.equal(S.briefingsAusgabe(gepruefterStand, now), gepruefterStand);
});

test("Die API liefert die belegte Radaranzeige auch über die alten Feldnamen", () => {
  const anzeige = { dynamics: [{ title: doc.title }], articles: [], mentions: [], environment: {}, summary: {} };
  const radar = { anzeige, dynamics: [{ title: unsupported }], articles: [{ title: unsupported }] };
  const api = S.briefingsAusgabe({ engine: "v3", sachbelegVersion: 1, currentRadarState: radar }, now);
  assert.deepEqual(api.currentRadarState.dynamics, anzeige.dynamics);
  assert.deepEqual(api.currentRadarState.articles, []);
  assert.equal(radar.dynamics[0].title, unsupported);
});
