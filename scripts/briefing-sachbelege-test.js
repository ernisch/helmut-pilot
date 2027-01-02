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
// Nur Meldungen belegen Verfahrensschritte im Text; eine Drucksache belegt allein ihre Dokumentart.
const meldung = { ...doc, url: "https://www.bundesregierung.de/breg-de/aktuelles/beispiel-1234567" };
const ko = { id: "ko-dip-sachbeleg", vorgang_id: "dip-sachbeleg", status: "neu", understanding_status: "complete",
  created_at: doc.published_at, display_title: unsupported, headline: unsupported,
  display_summary: "Der Bundestag hat die Anhörung beschlossen.", was_ist_passiert: unsupported,
  mentioned_people: ["Erfundene Person"], source_document_count: 1 };

test("Die Azure-Fehlzuschreibung ist reproduzierbar und verschwindet aus der Ausgabe", () => {
  const belege = S.original([doc], ko, now);
  assert.equal(belege.titel, doc.title);
  assert.equal(belege.text, `${motion} Im Antrag heißt es: ${committee}`, "die Begründung ist eine Behauptung des Urhebers");
  assert.deepEqual(belege.stufen, ["antrag"], "ein Beschluss im Antragstext ist eine Behauptung des Urhebers");
  assert.equal(belege.verfahrenshinweis, "Antrag");
  const gemeldet = S.original([{ ...meldung, title: "Anhörung zur Arbeitsvermittlung", summary: committee }], ko, now);
  assert.equal(gemeldet.verfahrenshinweis, "Ausschussbeschluss");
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

test("Mandatsbezogene Satzwahl übernimmt nur sichtbare Verfahrensstufen", () => {
  const relevant = "Der Bundestag hat den Antrag zur Pflegefinanzierung beraten.";
  const quelle = { ...meldung, title: "Bericht aus dem Parlament",
    summary: "Der Bundestag hat den Antrag zur Verkehrsfinanzierung abgelehnt. "
      + relevant + " Der Bundestag hat den Entwurf zur Pflegeversorgung beraten." };
  const b = S.original([quelle], ko, now, { passtSachtext: (_titel, text) => text.startsWith(relevant) });
  assert.match(b.text, /^Der Bundestag hat den Antrag zur Pflegefinanzierung beraten\./);
  assert.deepEqual(b.stufen, ["beratung"]);
  assert.equal(b.verfahrenshinweis, "Beratung");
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

test("Die Paketquittung gibt amtliche Alttexte ohne Abschnittsnachweis nicht frei", () => {
  const intro = "Deutscher Bundestag Drucksache und Testunterlagen. ";
  const empfehlung = "Der federführende Ausschuss für Arbeit und Soziales empfiehlt dem Bundesrat, zu dem Gesetzentwurf wie folgt Stellung zu nehmen:";
  const testPdf = { ...doc, summary: intro + empfehlung + " Der Bundestag hat den Antrag beraten.".repeat(45) };
  assert.equal(S.original([testPdf], ko, now).text, "");
  const altItem = { title: doc.title, summary: empfehlung, sources: [{ ...testPdf, excerpt: empfehlung }],
    vorgangId: ko.vorgang_id, knowledgeObjectId: ko.id, decision: "Sofort reagieren" };
  const alt = S.briefingsAusgabe({ engine: "v3", paketStatus: { quittungGebunden: true }, items: [altItem] }, now);
  assert.equal(alt.items[0].sources[0].url, doc.url);
  assert.equal(alt.items[0].summary, "");
  assert.deepEqual(alt.officeTopics, []);
  assert.ok(!JSON.stringify(alt).includes(empfehlung));
  // Positivkontrolle am vorhandenen Abschnittsnachweis. Die Projektion im
  // jetzigen Produktionspfad erhält den bestätigten Abschnitt.
  const L = require("../lib/helmut/quellen-lektuerebeleg");
  const mitQuittung = quelle => {
    const receipt = L.quellenLektuereBeleg(L.quelleFuerPrompt(quelle, 0, null, 0));
    const b = { version: 2, vorgangId: ko.vorgang_id, koVersion: 1,
      quellen: [{ ...receipt, geleseneAbschnitte: [receipt.textstandHash] }] };
    b.belegHash = L.hash([b.version, b.vorgangId, b.koVersion, b.quellen]);
    return { ...ko, headline: quelle.title, was_ist_passiert: quelle.summary.slice(0, 170),
      ko_version: 1, classification_confidence: { helmut_quellen_lektuere: b } };
  };
  const gebunden = S.original([testPdf], mitQuittung(testPdf), now);
  assert.equal(gebunden.text, empfehlung.slice(0, -1) + ".");
  assert.deepEqual(gebunden.belegteStufen, ["empfehlung"]);
  const agenda = { ...testPdf, summary: "21. Wahlperiode Haushaltsausschuss 1. Änderungsmitteilung. Die Tagesordnung der 57. Sitzung des Haushaltsausschusses am Freitag, dem 27. November 2026, ist wegen Absage gegenstandslos. "
    + "Weitere Verfahrensunterlagen sind im amtlichen Original einsehbar.".repeat(40) };
  const stand = S.original([agenda], mitQuittung(agenda), now);
  assert.deepEqual(stand.belegteStufen, ["tagesordnung-ungeklaert"]);
  assert.match(stand.verfahrenshinweis, /Absage/);
  const auswahl = require("../lib/helmut/buero-auswahl");
  const item = { vorgangId: ko.vorgang_id, knowledgeObjectId: ko.id, decision: "Sofort reagieren",
    sources: [agenda], matchedFeatures: [{ type: "ausschuss", value: "Haushalt" }] };
  assert.equal(auswahl.grundlage(item, stand, { committees: ["Haushalt"] }), null);
});

test("Ausschussfragen folgen dem nachgewiesenen Gremium im ausgewählten Original", () => {
  const auswahl = require("../lib/helmut/buero-auswahl");
  const quelle = { ...meldung, title: "Beratung über Pflegeversorgung", summary:
    "Der Bundestag hat den Gesetzentwurf zur Pflegeversorgung im Ausschuss für Gesundheit beraten." };
  const beleg = S.original([quelle], ko, now);
  const item = { id: "pflege", vorgangId: "vg-pflege", knowledgeObjectId: "ko-pflege", title: quelle.title,
    decision: "Beobachten", sources: [quelle] };
  const profile = { parliamentType: "Bundestag", focusTopics: ["Pflege"], committees: ["Verteidigung"] };
  const fachfremd = auswahl.grundlage(item, beleg, profile);
  const zustaendig = auswahl.grundlage(item, beleg, { ...profile, committees: ["Gesundheit", "Verteidigung"] });
  assert.deepEqual(fachfremd.ausschuesse, []);
  assert.deepEqual(zustaendig.ausschuesse, ["Gesundheit"]);
  const [basis] = auswahl.ansicht({ items: [{ ...item, buero: zustaendig }] }, now);
  const [neu] = auswahl.ansicht({ items: [{ ...item, buero: { ...zustaendig, text: beleg.text + " Der Bundestag informierte über die Beratung." } }] }, now);
  assert.notEqual(basis.bueroQuellenbindung, neu.bueroQuellenbindung);
  assert.deepEqual(auswahl.ansicht({ items: [{ ...item, buero: { ...zustaendig, version: undefined } }] }, now), []);
  const gemischt = { ...meldung, title: "Gynäkologische Versorgung", summary:
    "Der Ausschuss für Gesundheit hat den Antrag zur gynäkologischen Versorgung für behinderte Frauen beraten. "
    + "Der Bundestag hat den Antrag des Verteidigungsausschusses zu einer Anhörung zur Luftabwehr angenommen." };
  const auszug = S.original([gemischt], ko, now);
  const thema = auswahl.grundlage({ ...item, title: gemischt.title, sources: [gemischt] }, auszug,
    { ...profile, focusTopics: ["Gesundheit"] });
  assert.deepEqual(thema.ausschuesse, []);
  assert.doesNotMatch(thema.grund + thema.text, /Luftabwehr|Verteidigung/i);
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
  const items = [{ ...sachstand, buero: auswahl.grundlage(sachstand, beleg, profile) },
    { ...item, buero: auswahl.grundlage(item, beleg, profile, anlass) }];
  assert.deepEqual(auswahl.ansicht({ items, currentHelmutState }, now).map(i => i.id), ["item-frist", "item-sachstand"]);
  assert.deepEqual(auswahl.ansicht({ items, currentHelmutState }, new Date("2026-11-24T07:00:00Z")).map(i => i.id),
    ["item-sachstand"]);
  // Auch bei einem Tagesanlass nennt die Karte den bekannten Stand. Nach dem Abschluss entfällt der Arbeitsauftrag.
  const heute = now.toISOString().slice(0, 10), mitStand = (stand, datum = null) => auswahl.ansicht({ currentHelmutState,
    items: [{ ...items[1], sources: [{ ...quelle, dipBeratungsstaende: [{ vorgangId: "1", stand, schritte: [{ datum }] }] }] }] }, now)[0]?.bueroBegruendung;
  assert.match(mitStand("Überwiesen"), /Stellungnahme vor\. Beratungsstand laut DIP: Überwiesen\.$/u);
  assert.match(mitStand("unbekannt"), /Stellungnahme vor\.$/u);
  assert.match(mitStand("Abgelehnt", heute), /Stellungnahmefrist\. Beratungsstand laut DIP: Abgelehnt am \d{1,2}\. \p{L}+ 2026\.$/u);
  assert.equal(mitStand("Abgelehnt"), undefined, "Ohne belegten Schritt von heute oder gestern entfällt das Thema");
  assert.equal(auswahl.grundlage(sachstand, { ...beleg, text: "Der Text beschreibt den allgemeinen Hintergrund zur Arbeitsmarktpolitik.", belegteStufen: [] }, profile), null);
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

test("Eine Karte ohne Text zeigt den Originaltext der amtlichen Quelle ohne Datum", () => {
  const dip = { name: "DIP Bundestag", title: "Psychische Belastungen in der Arbeitswelt", summary: "Fraktion DIE LINKE",
    url: "https://dserver.bundestag.de/btd/21/097/2109767.pdf", linkType: null, publishedAt: "2026-11-11" };
  const hib = { name: "Ausschuss für Arbeit und Soziales — amtlicher RSS", title: "Die Linke fragt nach psychischen Belastungen",
    summary: "Arbeit und Soziales/KleineAnfrage Nach psychischen Belastungen in der Arbeitswelt fragt die Fraktion Die Linke in einer Kleinen Anfrage.",
    url: "https://www.bundestag.de/presse/hib/kurzmeldungen-1245234", linkType: "direct", publishedAt: null,
    retrievedAt: "2026-11-16T00:03:00Z" };
  const karte = sources => ({ id: "item-a", vorgangId: "vg-a", decision: "Sofort reagieren", title: dip.title, displayTitle: dip.title,
    summary: "", whyItMatters: "", sources, primarySource: sources[0], url: sources[0].url });
  const ausgabe = (item, felder = {}) => S.briefingsAusgabe({ engine: "v3", sachbelegVersion: 1, items: [item], ...felder }, now).items[0];
  const item = karte([dip, hib]), vorher = structuredClone(item), neu = ausgabe(item);
  assert.equal(neu.summary, "Nach psychischen Belastungen in der Arbeitswelt fragt die Fraktion Die Linke in einer Kleinen Anfrage.");
  // Titel, Text und Link kommen aus derselben Quelle; ein Datum wird nicht ergänzt.
  assert.equal(neu.displayTitle, hib.title);
  assert.equal(neu.primarySource.url, hib.url);
  assert.equal(neu.primarySource.publishedAt, null);
  assert.equal(neu.url, hib.url);
  assert.deepEqual(neu.sources.map(q => q.url), [hib.url, dip.url]);
  assert.equal(neu.decision, item.decision);
  assert.deepEqual(item, vorher, "gespeicherter Stand bleibt unverändert");
  assert.deepEqual(ausgabe(item, { lageBriefing: { vorgaenge: [], paragraphs: [] } }).summary, neu.summary);
  // Kein Text aus Medien, bei widersprüchlicher oder ungültiger Zeit, aus einem Zugriffshinweis oder Vorlesetext.
  for (const q of [{ ...hib, url: "https://www.tagesschau.de/inland/testfall" }, { ...hib, publishedAtConflict: true },
    { ...hib, publishedAt: "2027-01-01T00:00:00Z" }, { ...hib, linkType: "search" }, { ...hib, summary: "Zugriff verweigert" }])
    assert.equal(ausgabe(karte([dip, q])).summary, "");
  assert.equal(ausgabe(karte([dip])).summary, "");
  // Ein belegter Verfahrensstand der datierten Quelle erhält keinen Text einer anderen Quelle.
  const stand = { ...karte([dip, hib]), verfahrenshinweis: "Ablehnung" };
  assert.deepEqual([ausgabe(stand).displayTitle, ausgabe(stand).summary], [dip.title, ""]);
  // Relative Tagesangaben sind ohne Veröffentlichungstag nicht zuzuordnen, ein ausgeschriebener Tag schon.
  const satz = zeit => ({ ...hib, summary: `Der Ausschuss berät ${zeit} über psychische Belastungen in der Arbeitswelt und deren Folgen für Beschäftigte.` });
  for (const zeit of ["heute", "gestern", "am Mittwoch", "am Mittwochnachmittag", "am Freitag", "in dieser Woche"])
    assert.equal(ausgabe(karte([dip, satz(zeit)])).summary, "", zeit);
  assert.match(ausgabe(karte([dip, satz("am Freitag, 18. Dezember 2026,")])).summary, /18\. Dezember 2026/);
  assert.equal(ausgabe(karte([dip, { ...hib, summary: hib.summary + " <b></b>".repeat(200) }])).summary, "", "langer Auszug ohne Lesebeleg");
  for (const [kopf, rest] of [["Wohnen, Stadtentwicklung, Bauwesen und Kommunen/Unterrichtung ", ""], ["Menschenrechte und humanitäre Hilfe/Unterrichtung ", ""],
    ["Recht/Öffentliche Anhörung ", ""], ["", "Die Abgeordneten stimmten über Gesetzentwurf/Antrag Drucksache ab. "]])
    assert(ausgabe(karte([{ ...hib, summary: kopf + rest + "Nach psychischen Belastungen in der Arbeitswelt fragt die Fraktion Die Linke in einer Kleinen Anfrage." }]))
      .summary.startsWith(rest || "Nach psychischen"), kopf || rest);
  assert.equal(ausgabe({ ...karte([dip, hib]), summary: "Belegter Text." }).displayTitle, dip.title);
  assert.doesNotMatch(ausgabe(karte([{ ...hib, summary: hib.summary + " Die Drucksache (21/8388(Dokument, öffnet ein neues Fenster)) liegt vor." }])).summary, /neues Fenster/);
  // Frische und Verfahrensstand verlangen weiterhin ein Datum.
  assert.equal(S.original([hib], {}, now).titel, "Quellenhinweis");
});
