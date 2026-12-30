"use strict";
const assert = require("node:assert/strict");
const B = require("../lib/helmut/briefing-bereichsvertrag");
const R = require("../lib/helmut/radarState");
const C = require("../lib/helmut/briefingContract");
const L = require("../lib/helmut/lage");
const F = require("../lib/helmut/briefing-fachurteil");
const now = new Date("2026-09-24T10:00:00Z");
const profile = { id: "abgrenzung-synthetisch", fullName: "Alex Beispiel", party: "Testpartei", committees: [], topics: ["Verkehr"], focusTopics: ["Verkehr"] };
const doc = (id, day, extra = {}) => ({ id, url: `https://example.org/bericht/${id}`, title: "Alex Beispiel spricht über Verkehr",
  summary: "Alex Beispiel spricht über den Vorschlag zum Verkehr.", published_at: `${day}T08:00:00Z`, source_type: "media", ...extra });
const ko = (id = "a") => ({ id: `ko-${id}`, vorgang_id: `vg-${id}`, status: "neu", understanding_status: "complete",
  display_title: "Vorschlag zum Verkehr", display_summary: "Ein neuer Vorschlag zum Verkehr liegt vor.",
  was_ist_passiert: "Ein neuer Vorschlag zum Verkehr liegt vor.", why_relevant: "Der Vorschlag betrifft den Verkehr im Wahlkreis.",
  warum_wichtig: "Für den Wahlkreis relevant.", recommendation: "Die Auswirkungen für den Wahlkreis prüfen.",
  handlungsempfehlung: "Die Auswirkungen für den Wahlkreis prüfen.", mentioned_people: [profile.fullName],
  created_at: "2026-09-20T08:00:00Z", updated_at: now.toISOString(), source_document_count: 200, confidence_score: 90 });
const decision = k => ({ knowledge_object_id: k.id, vorgang_id: k.vorgang_id, score: 70, decision: "Sofort reagieren", matched_features: [] });
const input = (ks, sources) => ({ profile, now, decisions: ks.map(decision), kosById: Object.fromEntries(ks.map(k => [k.id, k])),
  knowledgeObjects: ks, sourcesByVorgang: sources });
let count = 0;
const test = (name, fn) => { fn(); count++; console.log(`PASS ${name}`); };
test("Lage behält Sachstand; neue Quelle und globale Empfehlung sind noch kein persönlicher Auftrag", () => {
  const k = ko(), ds = [doc("a", "2026-09-24")];
  const card = L.koToVorgangCard(k, ds, now);
  const b = C.toBriefingContractV3(input([k], { "vg-a": ds }));
  assert.equal(card.displaySummary, k.display_summary);
  assert.equal(b.currentHelmutState.primaryVorgangId, null);
  assert.equal(b.currentHelmutState.recommendation, "");
  assert.equal(b.currentHelmutState.whyItMatters, "");
  assert.equal(b.items[0].recommendedAction, k.recommendation);
  assert.deepEqual(B.tagesAnlass(ds, now).documentIds, ["a"]);
});
test("Reprocessing und hoher Score machen alte Quellen nicht zur Tagespriorität", () => {
  const b = C.toBriefingContractV3(input([ko()], { "vg-a": [doc("alt", "2026-09-01")] }));
  assert.equal(b.currentHelmutState.status, "empty");
  assert.equal(b.currentHelmutState.primaryVorgangId, null);
});
test("Vorabend ist im heutigen Standardfenster zulässig", () => {
  assert.ok(B.tagesAnlass([doc("abend", "2026-09-23", { published_at: "2026-09-23T20:00:00Z" })], now));
});
test("Undatierte und zukünftige Quellen sind kein Tagesbeleg", () => {
  assert.equal(B.tagesAnlass([doc("zukunft", "2026-09-25"), doc("ohne", "2026-09-24", { published_at: null })], now), null);
});
test("Identischer Vorgang und identischer Artikel erscheinen im Briefing nur einmal", () => {
  const a = ko(), b = ko("b"), c = { ...ko("c"), vorgang_id: "vg-a" };
  const ds = [doc("geteilt", "2026-09-24")];
  const state = C.toBriefingContractV3(input([a,b,c], { "vg-a": ds, "vg-b": ds })).currentHelmutState;
  assert.equal(state.items.length, 0);
});
test("Radar braucht zeitlichen Beleg; bloße Zähler und Umfelddimensionen reichen nicht", () => {
  const k = { ...ko(), mentioned_people: [] };
  const r = R.buildCurrentRadarState(input([k], { "vg-a": [doc("a", "2026-09-24", {
    title: "Ein Vorschlag zum Verkehr", summary: "Ein neuer Verkehrsvorschlag liegt vor."
  })] }));
  assert.equal(r.anzeige.status, "empty");
  assert.equal(r.anzeige.articles.length, 0);
});
test("Belegte Dynamik aus zwei gültig datierten Quellen erscheint in der Kundenanzeige", () => {
  // Zwei unabhaengige, oeffnende Quellen mit gueltigem Datum belegen die
  // Entwicklung. Die Dynamik selbst ist der Beobachtungsgrund; ein zweiter
  // "neuer Fakt" ist fuer "Breiter Widerhall" nicht Voraussetzung.
  const k = { ...ko(), mentioned_people: [] };
  const ds = [doc("a", "2026-09-24"), doc("b", "2026-09-24", {
    url: "https://example.org/bericht/b", title: "Alex Beispiel spricht über Verkehr"
  })];
  const dyn = { vorgangId: "vg-a", documentId: "a", title: "Alex Beispiel spricht über Verkehr",
    sourceUrl: "https://example.org/bericht/a", publishedAt: "2026-09-24T08:00:00Z",
    sourceName: "Beispielquelle", signalType: "broadening", signalLabel: "Breiter Widerhall",
    evidence: "Der Vorgang wird medial und von offizieller Seite aufgegriffen.", sourceCount: 2 };
  const r = B.radarAnzeige({ mentions: [], environment: { party: [], constituency: [], committees: [] }, dynamics: [dyn] },
    { "vg-a": ds }, now, [k], profile);
  assert.equal(r.dynamics.length, 1);
  assert.equal(r.dynamics[0].signalType, "broadening");
  assert.equal(r.dynamics[0].signalLabel, "Breiter Widerhall");
  assert.equal(r.dynamics[0].beobachtungsBeleg.art, "broadening");
});
test("Gespeicherter Quellenzähler wird nie als sichtbare Quellenzahl ausgegeben", () => {
  const k = { ...ko(), mentioned_people: [] };
  const ds = [doc("a", "2026-09-24"), doc("b", "2026-09-24", {
    url: "https://example.org/bericht/b", title: "Alex Beispiel spricht über Verkehr",
    source_type: "official"
  })];
  const dyn = { vorgangId: "vg-a", documentId: "a", title: "Alex Beispiel spricht über Verkehr",
    sourceUrl: "https://example.org/bericht/a", publishedAt: "2026-09-24T08:00:00Z",
    sourceName: "Beispielquelle", signalType: "broadening", signalLabel: "Breiter Widerhall",
    evidence: "Der Vorgang wird medial und von offizieller Seite aufgegriffen.", sourceCount: 200 };
  const r = B.radarAnzeige({ mentions: [], environment: { party: [], constituency: [], committees: [] }, dynamics: [dyn] },
    { "vg-a": ds }, now, [k], profile);
  assert.equal(r.dynamics.length, 1);
  assert.equal(r.dynamics[0].sourceCount, 2);
  assert.equal(/\b200\b/.test(JSON.stringify(r.dynamics[0])), false);
  // "Mehr Quellen" braucht weiterhin die echte Mindestzahl; zwei Dokumente
  // plus gespeicherter Zähler 200 begründen keinen steigenden Trend.
  const rising = { ...dyn, signalType: "rising", signalLabel: "Mehr Quellen",
    evidence: "200 Quellen berichten über diesen Vorgang." };
  const rr = B.radarAnzeige({ mentions: [], environment: { party: [], constituency: [], committees: [] }, dynamics: [rising] },
    { "vg-a": ds }, now, [k], profile);
  assert.equal(rr.dynamics.length, 0);
});
test("Zwei Dokumente plus Zähler 200 erzeugen keine sichtbare Radar-Dynamik", () => {
  const k = { ...ko(), mentioned_people: [], source_document_count: 200 };
  const ds = [doc("a", "2026-09-24", { title: "Ein Vorschlag zum Verkehr",
      summary: "Ein neuer Verkehrsvorschlag liegt vor." }),
    doc("b", "2026-09-24", { url: "https://example.org/bericht/b", title: "Ein Vorschlag zum Verkehr",
      summary: "Ein neuer Verkehrsvorschlag liegt vor." })];
  const r = R.buildCurrentRadarState(input([k], { "vg-a": ds }));
  assert.equal(r.anzeige.dynamics.length, 0);
  assert.equal(r.anzeige.status, "empty");
  assert.equal(/\b200\b/.test(JSON.stringify(r.anzeige)), false);
});
test("Kommende Frist bleibt auch an einer Roh-Dynamik als Frist erkennbar", () => {
  const k = { ...ko(), mentioned_people: [], deadline: "2026-09-30" };
  const ds = [doc("frist", "2026-09-24", { summary: "Die Stellungnahme ist bis 30.09.2026 einzureichen." }),
    doc("b", "2026-09-24", { url: "https://example.org/bericht/b" })];
  const dyn = { vorgangId: "vg-a", documentId: "frist", title: "Alex Beispiel spricht über Verkehr",
    sourceUrl: "https://example.org/bericht/frist", publishedAt: "2026-09-24T08:00:00Z",
    sourceName: "Beispielquelle", signalType: "broadening", signalLabel: "Breiter Widerhall",
    evidence: "Der Vorgang wird medial und von offizieller Seite aufgegriffen.", sourceCount: 2 };
  const r = B.radarAnzeige({ mentions: [], environment: { party: [], constituency: [], committees: [] }, dynamics: [dyn] },
    { "vg-a": ds }, now, [k], profile);
  assert.equal(r.dynamics.length, 1);
  assert.equal(r.dynamics[0].signalType, "deadline");
  assert.equal(r.dynamics[0].signalLabel, "Kommende Frist");
  assert.equal(r.dynamics[0].beobachtungsBeleg.art, "kommende-frist");
});
test("Persönliche Resonanz berührt denselben Vorgang mit anderer Funktion", () => {
  const k = ko(), args = input([k], { "vg-a": [doc("a", "2026-09-24")] });
  const before = JSON.stringify(args);
  const r = R.buildCurrentRadarState(args);
  assert.equal(r.anzeige.mentions.length, 1);
  assert.match(r.anzeige.mentions[0].evidence, /nennt deinen Namen/);
  assert.equal(r.anzeige.mentions[0].summary, "");
  assert.ok(!JSON.stringify(r.anzeige).includes(k.display_summary));
  assert.ok(!JSON.stringify(r.anzeige).includes(k.why_relevant));
  assert.equal(JSON.stringify(args), before);
});
test("Titel einer eigenen Rede belegt Name und Datum, weder Ton noch Resonanz", () => {
  const ds = [doc("rede", "2026-09-23", { title: "Rede von Alex Beispiel", summary: "" })];
  const r = R.buildCurrentRadarState(input([ko()], { "vg-a": ds }));
  const m = r.anzeige.mentions[0];
  assert.equal(m.title, ds[0].title);
  assert.equal(m.mentionTone, "unknown");
  assert.equal(m.confidence, "unknown");
  assert.equal(m.publishedAt, ds[0].published_at);
  assert.equal(r.anzeige.lastUpdated, ds[0].published_at);
  assert.doesNotMatch(m.evidence, /2026-09-23/);
  assert.match(m.evidence, /Bewertung.*liegt nicht vor/);
  assert.doesNotMatch(r.anzeige.summary.line1, /Quellenstand|2026-09-23/);
  assert.doesNotMatch(r.anzeige.summary.line1, /Aktuell|Heute|Resonanz/);
  assert.equal(r.anzeige.status, "stale");
  assert.equal(B.tagesAnlass(ds, now), null);
});
test("Vorabendquelle bleibt zulaessig und traegt sichtbar ihren wirklichen Tag", () => {
  const ds = [doc("abend", "2026-09-23", { published_at: "2026-09-23T20:00:00Z" })];
  const a = B.tagesAnlass(ds, now);
  assert.equal(a.art, "neue-quelle");
  assert.match(a.text, /Quellenstand: 2026-09-23/);
  assert.equal(ds[0].published_at, "2026-09-23T20:00:00Z");
});
test("Neue Ausschussentscheidung traegt begrenzte Beobachtung, keine Prognose", () => {
  const alt = doc("alt", "2026-09-22", {
    summary: "Der Ausschuss für Verkehr berät den Gesetzentwurf zur Finanzierung des öffentlichen Nahverkehrs." });
  const neu = doc("neu", "2026-09-24", {
    summary: "Der Ausschuss für Verkehr hat den Gesetzentwurf zur Finanzierung des öffentlichen Nahverkehrs beschlossen." });
  const s = B.beobachtung([alt, neu], now);
  assert.equal(s.sourceCount, 2);
  assert.equal(s.publishedAt, neu.published_at);
  assert.match(s.text, /noch kein politischer Trend/);
});
test("Mehr Artikel mit demselben Sachstand erzeugen keine neue Radarentwicklung", () => {
  const summary = "Der Ausschuss für Verkehr berät den Gesetzentwurf zur Finanzierung des öffentlichen Nahverkehrs.";
  const alt = doc("alt", "2026-09-22", { summary });
  for (const text of [summary, summary.toUpperCase(), summary + " Lesen Sie hier den vollständigen Bericht."]) {
    assert.equal(B.beobachtung([alt, doc("neu", "2026-09-24", { title: "Die Beratung im Überblick", summary: text })], now), null);
  }
  const beschlossen = doc("beschlossen", "2026-09-23", {
    summary: "Der Ausschuss für Verkehr hat den Gesetzentwurf zur Finanzierung des öffentlichen Nahverkehrs angenommen." });
  const paraphrase = doc("paraphrase", "2026-09-24", {
    summary: "Die Mitglieder des Verkehrsausschusses haben den Vorschlag über die Finanzierung des öffentlichen Nahverkehrs gebilligt." });
  assert.equal(B.beobachtung([alt, beschlossen, paraphrase], now), null);
  const geplant = doc("geplant", "2026-09-24", {
    summary: "Der Gesetzentwurf zur Finanzierung des öffentlichen Nahverkehrs soll im zuständigen Ausschuss beschlossen werden." });
  assert.equal(B.beobachtung([alt, geplant], now), null);
  const unklar = doc("unklar", "2026-09-24", {
    summary: "Es ist weiterhin unklar, ob der Ausschuss den Entwurf zur Finanzierung des öffentlichen Nahverkehrs beschlossen hat." });
  assert.equal(B.beobachtung([alt, unklar], now), null);
});
test("Geaenderte Zahlen sind beobachtbar, andere Datums- und Zahlenformate allein nicht", () => {
  const alt = doc("zahl-alt", "2026-09-22", {
    summary: "Der Ausschuss für Verkehr beziffert am 22.09.2026 den Anteil der Bundesmittel am öffentlichen Nahverkehr auf 10 Prozent." });
  const text = "Der Ausschuss für Verkehr nennt für den öffentlichen Nahverkehr am 2026-09-22 einen Bundesanteil von ";
  const quelle = wert => doc("zahl-neu", "2026-09-24", { summary: text + wert + "." });
  assert.equal(B.beobachtung([alt, quelle("10 %")], now), null);
  assert.equal(B.beobachtung([alt, quelle("12 %")], now).publishedAt, "2026-09-24T08:00:00Z");
  const geld = (wert, tag) => doc("geld-" + tag, tag, {
    summary: "Das Land stellt für die Förderung des öffentlichen Nahverkehrs " + wert + " Euro bereit." });
  for (const wert of ["1000", "1 000", "1.000,00"]) {
    assert.equal(B.beobachtung([geld("1.000", "2026-09-22"), geld(wert, "2026-09-24")], now), null);
  }
  assert.ok(B.beobachtung([geld("1.000", "2026-09-22"), geld("1.050,00", "2026-09-24")], now));
});
test("Zeitgleiche Bestandsquellen sind keine neue Dynamik", () => {
  assert.equal(B.beobachtung([doc("a", "2026-09-24"), doc("b", "2026-09-24")], now), null);
});
test("URL Varianten und gleiche Dokumentkennungen erzeugen kein Wachstum", () => {
  const a = doc("a", "2026-09-22");
  assert.equal(B.beobachtung([a, doc("b", "2026-09-24", { url: a.url + "?utm_source=test" })], now), null);
  assert.equal(B.beobachtung([a, doc("a", "2026-09-24", { url: "https://example.org/anderer-slug" })], now), null);
});
test("Alte oder zukünftige Resonanz bleibt aus dem Radar", () => {
  assert.equal(B.beobachtung([doc("a", "2026-09-01"), doc("b", "2026-09-02")], now), null);
  assert.equal(B.beobachtung([doc("a", "2026-09-24"), doc("b", "2026-09-25")], now), null);
  const r = R.buildCurrentRadarState(input([ko()], { "vg-a": [doc("a", "2026-09-01")] }));
  assert.equal(r.anzeige.mentions.length, 0);
});
test("Fremde Mandate erhalten kein persönliches Signal", () => {
  const args = input([ko()], { "vg-a": [doc("a", "2026-09-24")] });
  args.profile = { id: "anderes-mandat", fullName: "Robin Muster" };
  assert.equal(R.buildCurrentRadarState(args).anzeige.mentions.length, 0);
});
test("Semantische Bereichstrennung ist verpflichtendes Fachkriterium", () => {
  assert.ok(F.KRITERIEN.includes("bereichstrennung"));
});
test("Widersprüchliche Datumsvarianten sperren unabhängig von der Reihenfolge", () => {
  const a = doc("a", "2026-09-22"), b = doc("b", "2026-09-24", { url: a.url + "?utm_source=x" });
  for (const ds of [[a,b], [b,a], [b,{ ...a, published_at:null }]]) {
    assert.equal(B.tagesAnlass(ds, now), null);
    assert.equal(B.beobachtung(ds, now), null);
  }
});
test("Zukünftige Frist ist Radar; heutige Frist trägt Briefing auch mit älterer Quelle", () => {
  const k = { ...ko(), deadline:"2026-09-25" };
  const ds = [doc("frist", "2026-09-20", { summary:"Die Einreichungsfrist endet am 25.09.2026." })];
  assert.equal(B.tagesAnlass(ds, now, null, k), null);
  const r = R.buildCurrentRadarState(input([k], { "vg-a":ds }));
  assert.equal(r.anzeige.mentions[0].beobachtungsBeleg.art, "kommende-frist");
  k.deadline = "2026-09-24"; ds[0].summary = "Die Einreichungsfrist für Stellungnahmen zum Verkehr endet am 24.09.2026; die Unterlagen können beim Ausschuss eingereicht werden.";
  const b = C.toBriefingContractV3(input([k], { "vg-a":ds }));
  assert.equal(b.currentHelmutState.tagesAnlass.art, "heutige-frist");
});
test("Erfundene, abgesagte und bloße Datumsangaben sind kein Fristbeleg", () => {
  const k = { ...ko(), deadline:"2026-09-24" };
  for (const summary of ["Am 24.09.2026 wurde ein Bericht veröffentlicht.",
    "Die Frist am 24.09.2026 wurde aufgehoben.", "Die Frist endet nicht am 24.09.2026.",
    "Heute findet eine Beratung statt.", "Die Frist endet am 25.09.2026."]) {
    assert.equal(B.tagesAnlass([doc("frist", "2026-09-20", { summary })], now, null, k), null, summary);
  }
});
test("Verschieden formulierte Lage-Einordnungen werden nie zum Briefinggrund oder Radartext", () => {
  for (const why of ["Kommunen müssen mehr Geld für den Verkehr aufbringen.",
    "Für Städte erhöhen sich die Ausgaben im Verkehrsbereich."]) {
    const k = { ...ko(), why_relevant:why, warum_wichtig:why };
    const b = C.toBriefingContractV3(input([k], { "vg-a":[doc("neu", "2026-09-24")] }));
    assert.ok(!b.currentHelmutState.whyItMatters.includes(why));
    assert.ok(!JSON.stringify(b.currentRadarState.anzeige).includes(why));
  }
});
test("Rollenhinweise brauchen gebundene Ausgabeurteile, Handlung bleibt Quellen-Fachaussage", () => {
  const Q = require("../lib/helmut/briefing-aussagenbindung");
  const k = ko(), ds = [doc("a", "2026-09-24", { summary: "Die öffentliche Beratung zum Verkehr findet am 24.09.2026 mit den beteiligten Verbänden im Parlament statt." })], args = input([k], { "vg-a":ds });
  const briefing = C.toBriefingContractV3(args);
  const e = Q.baueEingabe({ briefing, sourcesByVorgang:args.sourcesByVorgang, profile,
    userId:profile.id, day:"2026-09-24", kos:[k] });
  assert.equal(e.aussagen.find(a => a.pfad === "/currentHelmutState/whyItMatters").art, "ausgabe");
  assert.equal(e.aussagen.find(a => a.pfad === "/currentHelmutState/recommendation").art, "fachaussage");
  assert.equal(e.aussagen.find(a => a.pfad.endsWith("mentions/0/evidence")).art, "ausgabe");
  assert.equal(Q.pruefe(e, null).bereit, false);
});
test("Hoch priorisierte heutige Frist wird nicht von bloßer Artikelfrische verdrängt", () => {
  const a = { ...ko(), deadline:"2026-09-24" }, b = ko("b");
  const args = input([a,b], { "vg-a":[doc("frist", "2026-09-20", { summary:"Die Abgabefrist für Stellungnahmen zum Verkehr endet am 24.09.2026; die Unterlagen können beim Ausschuss eingereicht werden." })],
    "vg-b":[doc("aktuell", "2026-09-24")] });
  args.decisions[0].score = 95;
  const state = C.toBriefingContractV3(args).currentHelmutState;
  assert.equal(state.primaryVorgangId, "vg-a");
  assert.equal(state.tagesAnlass.art, "heutige-frist");
  const debug = C.buildPrimarySelectionDebug({ ...args, decisionsAfter:args.decisions, state });
  assert.equal(debug.selectedPrimary.vorgang_id, state.primaryVorgangId);
});
test("Production-Zeitstempel und Berliner Tagesgrenze tragen denselben Fristvertrag", () => {
  const ds = [doc("frist", "2026-09-20", { summary:"Die Einreichungsfrist endet am 24.09.2026." })];
  for (const deadline of ["2026-09-24T00:00:00+00:00", "2026-09-23T22:30:00Z"]) {
    assert.equal(B.tagesAnlass(ds, now, null, { deadline }).art, "heutige-frist");
  }
  for (const deadline of ["2026-09-24T00:00:00", "2026-02-30", "2026-09-24T99:00:00Z"]) {
    assert.equal(B.tagesAnlass(ds, now, null, { deadline }), null);
  }
});
// Synthetische, hashgebundene amtliche Artikelstände. Eine fehlende Uhrzeit
// bleibt fehlend; nur der vorhandene Vertrag für einen ganzen Berliner Tag gilt.
const tageJetzt = new Date("2026-11-10T09:00:00Z");
const tageFenster = { start: "2026-11-08T00:00:00Z" };
const standArten = ["bundestag", "berlin", "brandenburg"];
function tagQuelle(art, tag = "2026-11-09", nummer = "10001") {
  const sha = s => require("node:crypto").createHash("sha256").update(s).digest("hex");
  const config = {
    bundestag: ["bundestag-artikelstand", `https://bundestag.de/dokumente/textarchiv/2026/kw46-de-synthetisch-${nummer}`, "helmutBundestagArtikelstand", "bundestag_artikelstand"],
    berlin: ["berlin-artikelstand", `https://berlin.de/sen/uvk/presse/pressemitteilungen/2026/pressemitteilung.${nummer}.php`, "helmutBerlinArtikelstand", "berlin_artikelstand"],
    brandenburg: ["brandenburg-landtag-presseartikelstand", `https://landtag.brandenburg.de/de/meldungen/synthetisch/${nummer}`, "helmutBrandenburgLandtagPresseArtikelstand", "brandenburg_artikelstand"]
  }[art];
  const [modul, url, rawFeld, alias] = config;
  const S = require("../lib/helmut/" + modul);
  const summary = "Der synthetische amtliche Artikel beschreibt einen neuen Vorschlag zum Verkehr und enthält ausschließlich erfundene Sachverhalte für die lokale Prüfung des bestehenden Quellenvertrags.";
  const stand = { version: S.VERSION, herkunft: art === "berlin" ? S.HERKUNFT_SONDER : S.HERKUNFT,
    url, titel: "Synthetische amtliche Verkehrsmeldung", publikationstag: tag, absatzHash: sha(summary),
    ...(art !== "bundestag" ? { volltextHash: sha(summary + "\n") } : {}),
    ...(art === "brandenburg" ? { publikationszeitpunktUtc: tag + "T12:00:00.000Z" } : {}) };
  stand.standHash = S.standHashFuer(stand);
  const d = { id: "rd-" + stand.standHash, content_hash: stand.standHash, url, canonical_url: url,
    title: stand.titel, summary, published_at: null, raw: { [rawFeld]: stand } };
  return { d, stand, alias };
}
for (const art of standArten) {
  test(`${art}: ganzer gebundener Artikelstandtag erreicht Tagesanlass und Briefing`, () => {
    const { d, stand, alias } = tagQuelle(art);
    // Derselbe geschlossene Stand kommt aus raw oder dem bestehenden REST-Alias.
    for (const quelle of [d, { ...d, raw: undefined, [alias]: stand }]) {
      const before = JSON.stringify(quelle), k = { ...ko(),
        created_at: tageJetzt.toISOString(), updated_at: tageJetzt.toISOString() };
      const args = { ...input([k], { "vg-a": [quelle] }), now: tageJetzt, frischeFenster: tageFenster };
      const anlass = B.tagesAnlass([quelle], tageJetzt, tageFenster);
      assert.ok(anlass); assert.deepEqual(anlass.documentIds, [d.id]);
      assert.match(anlass.text, /Quellenstand: 2026-11-09/);
      const state = C.toBriefingContractV3(args).currentHelmutState;
      assert.equal(state.primaryVorgangId, null);
      assert.equal(state.primaryItem, null);
      assert.equal(state.status, "empty");
      assert.equal(C.toBriefingContractV3(args).items[0].primarySource.publishedAt, null);
      assert.equal(require("../lib/helmut/lage-quellenbeleg").baueEingabe([k], args.sourcesByVorgang, tageJetzt).length, 1);
      assert.equal(JSON.stringify(quelle), before); assert.equal(quelle.published_at, null);
    }
  });
  test(`${art}: ungültiger Stand, Textdrift und erfundene Uhrzeit werden nicht gerettet`, () => {
    for (const change of [q => { Object.values(q.raw)[0].standHash = "a".repeat(64); },
      q => { q.summary += " Ungebunden."; }, q => { delete q.summary; },
      q => { q.published_at = "2026-11-09T12:00:00Z"; }, q => { q.publishedAt = "2026-11-09T12:00:00Z"; }]) {
      const { d } = tagQuelle(art); change(d);
      assert.equal(B.tagesAnlass([d], tageJetzt, tageFenster), null);
    }
  });
  test(`${art}: Alias ohne Stand oder mit anderer Fassung sperrt reihenfolgeunabhängig`, () => {
    const { d } = tagQuelle(art), ohne = { ...d, raw: {} };
    const andereFassung = tagQuelle(art, "2026-11-08").d;
    for (const alias of [ohne, { ...ohne, published_at: "2026-11-09T12:00:00Z" }, andereFassung])
      for (const rows of [[d, alias], [alias, d]]) assert.equal(B.tagesAnlass(rows, tageJetzt, tageFenster), null);
  });
  test(`${art}: laufender, zukünftiger und angeschnittener Tag bleiben ausgeschlossen`, () => {
    const { d } = tagQuelle(art);
    for (const tag of ["2026-11-10", "2026-11-11"])
      assert.equal(B.tagesAnlass([tagQuelle(art, tag).d], tageJetzt, tageFenster), null);
    assert.equal(B.tagesAnlass([d], tageJetzt, { start: "2026-11-09T05:15:00Z" }), null);
    const start = "2026-11-08T23:00:00.000Z", ende = new Date("2026-11-09T23:00:00.000Z");
    assert.ok(B.tagesAnlass([d], ende, { start }));
    assert.equal(B.tagesAnlass([d], ende, { start: "2026-11-08T23:00:00.001Z" }), null);
    assert.equal(B.tagesAnlass([d], new Date(ende.getTime() - 1), { start }), null);
  });
  test(`${art}: Tagesanlass erweitert weder Radar noch Personen- oder Fristbelege`, () => {
    const { d } = tagQuelle(art);
    assert.deepEqual(B.quellen([d], tageJetzt), []);
    assert.equal(B.beobachtung([d], tageJetzt), null);
    assert.deepEqual(B.personenQuellen([d], tageJetzt, profile), []);
    assert.equal(B.fristTag({ deadline: "2026-11-11" }, [d], tageJetzt), null);
  });
}
test("Tagesanlass: transitive Aliasdrift, ungültiges Fenster und gewöhnlich undatiert bleiben gesperrt", () => {
  const { d } = tagQuelle("berlin"), alias = tagQuelle("berlin", "2026-11-09", "10002").d;
  const bruecke = { ...d, url: alias.url, canonical_url: alias.url, raw: {} };
  for (const rows of [[d, bruecke, alias], [alias, bruecke, d]])
    assert.equal(B.tagesAnlass(rows, tageJetzt, tageFenster), null);
  for (const start of ["ungültig", "2026-11-11T00:00:00Z"])
    assert.equal(B.tagesAnlass([d], tageJetzt, { start }), null);
  assert.equal(B.tagesAnlass([{ ...doc("undatiert", "2026-11-09"), published_at: null }], tageJetzt, tageFenster), null);
});
test("Tagesanlass: gültige Duplikate zählen einmal, Zeitstempel behalten ihre Regeln", () => {
  const { d } = tagQuelle("berlin");
  const normal = doc("mit-zeit", "2026-11-09");
  const anlass = B.tagesAnlass([d, structuredClone(d), normal], tageJetzt, tageFenster);
  assert.deepEqual(anlass.documentIds, [normal.id, d.id]);
  assert.match(anlass.text, /Quellenstand: 2026-11-09/);
  assert.ok(B.tagesAnlass([normal], tageJetzt, { start: "2026-11-09T08:00:00Z" }));
  assert.equal(B.tagesAnlass([normal], tageJetzt, { start: "2026-11-09T08:00:00.001Z" }), null);
  // Ein zusätzlich geladener echter Zeitstempel bleibt ein Zeitstempelbeleg;
  // nur die interne KO-Zeit darf keinen solchen Beleg ersetzen.
  const k = { ...ko(), created_at: tageJetzt.toISOString(), updated_at: tageJetzt.toISOString() };
  const args = { ...input([k], { "vg-a": [d, normal] }), now: tageJetzt, frischeFenster: tageFenster };
  const ausgabe = C.toBriefingContractV3(args);
  assert.equal(ausgabe.currentHelmutState.primaryItem, null);
  assert.ok(ausgabe.items[0].sources.some(s => s.publishedAt === normal.published_at));
});
test("Ganze Artikelstandtage folgen unverändert den bestehenden Berliner Sommer-/Winterzeitgrenzen", () => {
  for (const [tag, start, ende] of [["2026-03-29", "2026-03-28T23:00:00Z", "2026-03-29T22:00:00Z"],
    ["2026-10-25", "2026-10-24T22:00:00Z", "2026-10-25T23:00:00Z"]]) {
    const { d } = tagQuelle("berlin", tag);
    assert.ok(B.tagesAnlass([d], new Date(ende), { start }));
    assert.equal(B.tagesAnlass([d], new Date(Date.parse(ende) - 1), { start }), null);
  }
});
test("Kaputter optionaler Stand wirft nicht den ganzen Briefingvertrag und erlaubt keinen Zeitfallback", () => {
  const normal = doc("zeitbeleg", "2026-11-09");
  const kaputt = { ...doc("kaputter-stand", "2026-11-09"), raw: { helmutBundestagArtikelstand: { version: "ungültig" } } };
  const { d } = tagQuelle("berlin");
  const k = { ...ko(), created_at: tageJetzt.toISOString(), updated_at: tageJetzt.toISOString() };
  for (const quellen of [[kaputt, normal], [normal, kaputt], [d, kaputt, normal], [normal, d, kaputt]]) {
    const args = { ...input([k], { "vg-a": quellen }), now: tageJetzt, frischeFenster: tageFenster };
    const before = JSON.stringify(args), state = C.toBriefingContractV3(args).currentHelmutState;
    assert.equal(state.primaryVorgangId, null);
    assert.ok(!B.tagesAnlass(quellen, tageJetzt, tageFenster).documentIds.includes(kaputt.id));
    assert.equal(state.primaryItem, null);
    assert.notEqual(state.status, "fresh");
    assert.equal(JSON.stringify(args), before);
  }
});
test("BT und LT: gleiche Originalfrist braucht denselben belegten Fachbezug", () => {
  const k = { ...ko(), deadline: "2026-09-24" }, docs = [doc("frist-bezug", "2026-09-20", {
    summary: "Die Einreichungsfrist für Stellungnahmen zum Verkehr endet am 24.09.2026; die Unterlagen können beim Ausschuss eingereicht werden." })];
  for (const parliamentType of ["Bundestag", "Landtag"]) {
    const p = { ...profile, id: "belegtes-testmandat-" + parliamentType, parliamentType };
    const a = B.tagesAnlass(docs, now, null, k, p);
    assert.equal(B.istTagesauftrag(a), true); assert.equal(a.art, "heutige-frist");
    assert.equal(a.beleg.text, docs[0].summary); assert.ok(a.profilbezug.belege.length);
    assert.equal(B.istTagesauftrag(B.tagesAnlass(docs, now, null, k, { ...p, focusTopics: ["Gesundheit"], topics: [] })), false);
  }
});
test("BT und LT: belegte Schlusszeiten gelten bis zum exakten Zeitpunkt", () => {
  for (const [day, zeit, cutoff] of [
    ["2026-09-24", "24.09.2026 um 12:10 Uhr", "2026-09-24T10:10:00Z"],
    ["2026-01-24", "24.01.2026 um 12:10 Uhr", "2026-01-24T11:10:00Z"],
    ["2026-09-24", "24.09.2026 um 10:10 Uhr UTC", "2026-09-24T10:10:00Z"],
    ["2026-01-24", "2026-01-24T12:10:00+01:00", "2026-01-24T11:10:00Z"],
    ["2026-09-24", "23.09.2026 um 23:30 Uhr UTC", "2026-09-23T23:30:00Z"]
  ]) {
    const k = { ...ko(), deadline: day };
    const ds = [doc("schlusszeit", day, {
      published_at: new Date(Date.parse(cutoff) - 3600000).toISOString(),
      summary: "Die Einreichungsfrist für Stellungnahmen zum Verkehr endet am " + zeit + " beim Parlament." })];
    for (const parliamentType of ["Bundestag", "Landtag"]) {
      const p = { ...profile, parliamentType };
      assert.equal(B.istTagesauftrag(B.tagesAnlass(ds, new Date(Date.parse(cutoff) - 1), null, k, p)), true, zeit);
      assert.equal(B.istTagesauftrag(B.tagesAnlass(ds, new Date(cutoff), null, k, p)), false, zeit);
    }
  }
});
test("Widerspruechliche und bei der Zeitumstellung uneindeutige Schlusszeiten sperren Handlungsauftrag", () => {
  const quelle = (id, time) => doc(id, "2026-10-24", {
    summary: "Die Einreichungsfrist für Stellungnahmen zum Verkehr endet am 25.10.2026 um " + time + " beim Parlament." });
  const k = { ...ko(), deadline: "2026-10-25" }, jetzt = new Date("2026-10-25T00:20:00Z");
  for (const docs of [[quelle("ohne-zone", "02:30 Uhr")], [quelle("unbekannt", "02:30 Uhr PST")],
    [quelle("eins", "02:30 Uhr MESZ"), quelle("zwei", "02:30 Uhr MEZ")]]) {
    assert.equal(B.istTagesauftrag(B.tagesAnlass(docs, jetzt, null, k, profile)), false);
  }
  assert.equal(B.istTagesauftrag(B.tagesAnlass([quelle("explizit", "02:30 Uhr MESZ")], jetzt, null, k, profile)), true);
  const iso = s => doc("iso", "2026-10-24", {
    summary: "Die Einreichungsfrist für Stellungnahmen zum Verkehr endet am " + s + " beim Parlament." });
  assert.equal(B.istTagesauftrag(B.tagesAnlass([iso("2026-10-25T12:00:00Z oder um 16:00 Uhr Berliner Zeit")],
    jetzt, null, k, profile)), false);
  assert.equal(B.istTagesauftrag(B.tagesAnlass([iso("25.10.2026 um 13:00 Uhr +01:00")], jetzt, null, k, profile)), true);
  for (const zone of ["PST", "pst", "PsT", "IST", "ist", "IsT"]) {
    const normal = doc("fremde-zone", "2026-09-23", { summary:
      "Die Einreichungsfrist für Stellungnahmen zum Verkehr endet am 24.09.2026 um 15:00 Uhr " + zone + " beim Parlament." });
    assert.equal(B.istTagesauftrag(B.tagesAnlass([normal], now, null, { ...ko(), deadline: "2026-09-24" }, profile)), false);
  }
  const berlin = doc("berliner-ortszeit", "2026-09-23", { summary:
    "Die Einreichungsfrist für Stellungnahmen zum Verkehr endet am 24.09.2026 um 15:00 Uhr Berliner Zeit beim Parlament." });
  assert.equal(B.istTagesauftrag(B.tagesAnlass([berlin], now, null, { ...ko(), deadline: "2026-09-24" }, profile)), true);
  const sprung = doc("sommerzeit", "2026-03-28", {
    summary: "Die Einreichungsfrist für Stellungnahmen zum Verkehr endet am 29.03.2026 um 02:30 Uhr beim Parlament." });
  assert.equal(B.istTagesauftrag(B.tagesAnlass([sprung], new Date("2026-03-29T00:40:00Z"), null,
    { ...ko(), deadline: "2026-03-29" }, profile)), false);
});
test("Niedriger bewertete heutige Frist steht vor neuer belegter Vorbereitung mit hohem Score", () => {
  const a = { ...ko(), deadline: "2026-09-24" }, b = ko("b");
  const args = input([b, a], { "vg-a": [doc("frist-heute", "2026-09-20", {
    summary: "Die Einreichungsfrist für Stellungnahmen zum Verkehr endet am 24.09.2026; die Unterlagen können beim Ausschuss eingereicht werden." })],
    "vg-b": [doc("neue-vorbereitung", "2026-09-24", {
      summary: "Für das neue Verkehrsgesetz wurden Nachbesserungen zur weiteren parlamentarischen Beratung angekündigt." })] });
  args.decisions[0].score = 99; args.decisions[1].score = 41;
  const amtlicheQuellen = Object.fromEntries(Object.entries(args.sourcesByVorgang).map(([vorgang, docs]) => [
    vorgang, docs.map(d => ({ ...d, url: `https://www.bundestag.de/presse/hib/kurzmeldungen-${d.id}`, link_type: "direct" }))
  ]));
  const kunde = C.toBriefingContractV3({ ...args, sourcesByVorgang: amtlicheQuellen, originalbelege: true });
  const { officeTopics } = require("../lib/helmut/briefing-sachbelege").briefingsAusgabe(kunde, now);
  assert.deepEqual(officeTopics.map(t => t.vorgangId), ["vg-a", "vg-b"]);
  assert.equal(officeTopics[0].primarySource.url, amtlicheQuellen["vg-a"][0].url);
  const scoring = process.env.HELMUT_SCORING_MODE;
  try {
    for (const mode of ["off", "on"]) {
      process.env.HELMUT_SCORING_MODE = mode;
      const state = C.toBriefingContractV3(args).currentHelmutState;
      assert.equal(state.primaryVorgangId, "vg-a"); assert.equal(state.tagesAnlass.art, "heutige-frist");
      assert.equal(state.items[0].id, "vg-b");
      assert.equal(C.buildPrimarySelectionDebug({ ...args, decisionsAfter: args.decisions, state }).selectedPrimary.vorgang_id, "vg-a");
    }
  } finally { if (scoring === undefined) delete process.env.HELMUT_SCORING_MODE; else process.env.HELMUT_SCORING_MODE = scoring; }
});
test("Persönliche Originalnennung mit Frist braucht keinen erfundenen Fachtreffer", () => {
  const p = { ...profile, focusTopics: [], topics: [], committees: [] }, k = { ...ko(), deadline: "2026-09-24" };
  const ds = [doc("persoenliche-frist", "2026-09-23", { title: "Persönliche Stellungnahme",
    summary: "Alex Beispiel kann die Unterlagen einreichen; die Einreichungsfrist für diese Stellungnahme endet am 24.09.2026 beim Parlament." })];
  const anlass = B.tagesAnlass(ds, now, null, k, p);
  assert.equal(B.istTagesauftrag(anlass), true); assert.equal(anlass.profilbezug.belege[0].art, "persoenlich");
  assert.equal(B.istTagesauftrag(B.tagesAnlass(ds, now, null, k, { ...p, fullName: "Robin Muster" })), false);
  const ohneBezug = [{ ...ds[0], summary: "Alex Beispiel nahm an der Sitzung teil. Die Einreichungsfrist für diese Stellungnahme endet am 24.09.2026 beim Parlament." }];
  assert.equal(B.istTagesauftrag(B.tagesAnlass(ohneBezug, now, null, k, p)), false);
});
test("Frische Parteimeldung und Kommunikationsfloskel erzeugen keinen persönlichen Auftrag", () => {
  const k = { ...ko(), headline: "Ein Ausschlussantrag liegt vor", was_ist_passiert: "Die Fraktion berät einen Ausschlussantrag.",
    recommendation: "Die Fraktion sollte bei Entscheidungsfindung transparente Verfahrenskommunikation sicherstellen.", parteien: [profile.party] };
  const ds = [doc("parteimeldung", "2026-09-24", { title: k.headline,
    summary: "In der Fraktion liegt ein Ausschlussantrag vor. Eine Entscheidung oder eine Frist sind bisher nicht bestätigt." })];
  const b = C.toBriefingContractV3(input([k], { "vg-a": ds }));
  assert.equal(b.currentHelmutState.primaryItem, null); assert.equal(b.currentHelmutState.recommendation, "");
  assert.equal(b.items[0].recommendedAction, k.recommendation); // Datenerhalt, kein persoenlicher Auftrag.
});
test("Höchstens drei belegte Tagesprioritäten, keine Auffüllung und keine Eingabemutation", () => {
  const ks = ["eins", "zwei", "drei", "vier"].map(ko), sources = Object.fromEntries(ks.map((k, i) => [k.vorgang_id,
    [doc("vorbereitung-" + i, "2026-09-24", { summary: "Für das Verkehrsgesetz wurden Nachbesserungen zur weiteren parlamentarischen Beratung angekündigt." })]]));
  const args = input(ks, sources), before = JSON.stringify(args), b = C.toBriefingContractV3(args);
  assert.ok(b.currentHelmutState.primaryItem); assert.equal(b.currentHelmutState.items.length, 2);
  assert.equal(b.items.length, 4); assert.equal(JSON.stringify(args), before);
});
test("Frist, Profilrelevanz und Originalstelle gelten in Tagesauswahl, Paketleser und Anzeige", () => {
  const cases = [
    { id: "zuerst", zeit: "10:15 Uhr UTC", score: 40, tag: "2026-09-24" },
    { id: "danach", zeit: "13:00 Uhr Berliner Zeit", score: 30, tag: "2026-09-22" },
    { id: "zuletzt", zeit: "16:00 Uhr Berliner Zeit", score: 90, tag: "2026-09-24" }
  ];
  const ks = cases.map(({ id }) => ({ ...ko(id), display_title: `Verkehr: ${id}`, deadline: "2026-09-24" }));
  const sources = Object.fromEntries(cases.map(({ id, zeit, tag }, i) => [ks[i].vorgang_id, [doc(id, tag, {
    summary: `Die Einreichungsfrist für Stellungnahmen zum Verkehr endet am 24.09.2026 um ${zeit}.`
  })]]));
  const args = { ...input(ks, sources), decisions: ks.map((k, i) => ({ ...decision(k), score: cases[i].score })),
    frischeFenster: require("../lib/helmut/briefing-frische").frischeFenster({ jetzt: now }) };
  const render = require("./lib/briefing-ansichten");
  for (const p of [{ ...profile, parliamentType: "Bundestag" }, { ...profile, parliamentType: "Landtag", state: "Berlin" }]) {
    const stand = C.buildCurrentHelmutState({ ...args, profile: p });
    assert.deepEqual([stand.primaryItem.id, ...stand.items.map(i => i.id)], ks.map(k => k.vorgang_id));
    const [a, b] = stand.items;
    const alt = { ...stand, primaryItem: { ...b, tagesAnlass: undefined }, tagesAnlass: b.tagesAnlass,
      items: [a, { ...stand.primaryItem, tagesAnlass: stand.tagesAnlass }] };
    const before = JSON.stringify(alt);
    const copy = C.pruefeGespeichertenHelmutStand(alt, p, now).stand;
    assert.deepEqual([copy.primaryItem.id, ...copy.items.map(i => i.id)], ks.map(k => k.vorgang_id));
    assert.equal(copy.status, "fresh"); assert.equal(copy.datenstandVonHeute, true);
    assert.equal(JSON.stringify(alt), before);
    const html = render({ currentHelmutState: copy }, now.toISOString()).html.briefing;
    // Betreiberentscheidung 30.11.2026: Das Briefing zeigt nur den Hauptvorgang als
    // Text; die Lage fuehrt alle Vorgaenge. Kein Vorgang erscheint doppelt.
    const titel = [...html.matchAll(/data-topic-title="([^"]+)"/gu)].map(m => m[1]);
    assert.deepEqual(titel, [ks[0].display_title]);
    assert.ok(html.includes(sources[ks[0].vorgang_id][0].summary));
    for (const k of ks.slice(1)) assert.ok(!html.includes(sources[k.vorgang_id][0].summary));
  }
});
test("Eine Frist im anderen Parlament begründet keine persönliche Ausschusszuständigkeit", () => {
  for (const [institution, passend, fremd] of [
    ["des Bundestags", { parliamentType: "Bundestag" }, { parliamentType: "Landtag", state: "Berlin" }],
    ["des Landtags Brandenburg", { parliamentType: "Landtag", state: "Brandenburg" }, { parliamentType: "Bundestag" }],
    ["des Abgeordnetenhauses von Berlin", { parliamentType: "Landtag", state: "Berlin" }, { parliamentType: "Landtag", state: "Brandenburg" }]
  ]) {
    const text = `Die Einreichungsfrist für Stellungnahmen zur Pflegereform im Gesundheitsausschuss ${institution} endet am 24.09.2026.`;
    const k = { ...ko(), deadline: "2026-09-24", headline: "Einreichungsfrist zur Pflegereform", was_ist_passiert: text };
    const sources = { [k.vorgang_id]: [doc("pflege-ausschuss", "2026-09-23", { summary: text })] };
    const profil = merkmale => ({ id: profile.id, ...merkmale, committees: ["Gesundheit"] });
    const eigen = profil(passend), thema = { ...profil(fremd), focusTopics: ["Pflege"] };
    const native = C.buildCurrentHelmutState({ ...input([k], sources), profile: eigen });
    assert.equal(native.tagesAnlass.profilbezug.belege[0].art, "haupt");
    const lesestand = C.pruefeGespeichertenHelmutStand(native, eigen, now).stand;
    assert.equal(lesestand.tagesAnlass.profilbezug.belege[0].art, "haupt");
    assert.equal(C.buildCurrentHelmutState({ ...input([k], sources), profile: profil(fremd) }).primaryItem, null);
    const fachstand = C.buildCurrentHelmutState({ ...input([k], sources), profile: thema });
    assert.equal(fachstand.tagesAnlass.profilbezug.belege[0].art, "thema");
    assert.equal(C.pruefeGespeichertenHelmutStand(fachstand, thema, now).stand.tagesAnlass.profilbezug.belege[0].art, "thema");
  }
});
test("Bei gleicher Schlusszeit geht eine belegte Zuständigkeit vor einem reinen Fachschwerpunkt", () => {
  const direkt = { ...ko("direkt"), deadline: "2026-09-24", was_ist_passiert: "Der Gesundheitsausschuss des Bundestags berät die Pflegereform." };
  const thema = { ...ko("thema"), deadline: direkt.deadline };
  const wortlaut = fach => `Die Einreichungsfrist für Stellungnahmen ${fach} endet am 24.09.2026 um 15:00 Uhr Berliner Zeit.`;
  const args = input([thema, direkt], {
    [direkt.vorgang_id]: [doc("direkt", "2026-09-23", { summary: wortlaut("zur Pflegereform im Gesundheitsausschuss des Bundestags") })],
    [thema.vorgang_id]: [doc("thema", "2026-09-24", { summary: wortlaut("zum Verkehr") })]
  });
  const p = { ...profile, parliamentType: "Bundestag", committees: ["Gesundheit"] };
  const stand = C.buildCurrentHelmutState({ ...args, profile: p,
    decisions: [{ ...decision(thema), score: 99 }, { ...decision(direkt), score: 10 }] });
  assert.equal(stand.primaryItem?.id, direkt.vorgang_id);
  assert.equal(stand.items[0]?.id, thema.vorgang_id);
});
test("Ein passendes Fachwort macht den anderen Ausschuss desselben Parlaments nicht zum eigenen", () => {
  const summary = "Die Einreichungsfrist für Stellungnahmen zur Zufahrt zum Krankenhaus endet im Ausschuss für Verkehr des Bundestags am 24.09.2026 um 16:00 Uhr Berliner Zeit.";
  const k = { ...ko(), headline: "Zufahrt zum Krankenhaus", was_ist_passiert: summary, deadline: "2026-09-24" };
  const args = input([k], { [k.vorgang_id]: [doc("krankenhauszufahrt", "2026-09-23", { summary })] });
  const p = { id: profile.id, parliamentType: "Bundestag", committees: ["Gesundheit"] };
  assert.equal(C.buildCurrentHelmutState({ ...args, profile: p }).primaryItem, null);
  const focus = C.buildCurrentHelmutState({ ...args, profile: { ...p, focusTopics: ["Krankenhaus"] } });
  assert.equal(focus.tagesAnlass.profilbezug.belege[0].art, "thema");
  const verkehr = { ...p, committees: [], deputyCommittees: ["Verkehr"] };
  const s = C.buildCurrentHelmutState({ ...args, profile: verkehr });
  assert.equal(s.tagesAnlass.profilbezug.belege[0].art, "stellvertretung");
  assert.equal(C.pruefeGespeichertenHelmutStand(s, verkehr, now).stand.tagesAnlass.profilbezug.belege[0].art, "stellvertretung");
});
test("Kommende Frist geht vor einer erst später angesetzten Beratung", () => {
  const frist = { ...ko("frist"), deadline: "2026-09-25" };
  const beratung = ko("beratung");
  const args = input([beratung, frist], {
    [frist.vorgang_id]: [doc("frist", "2026-09-23", { summary: "Die Einreichungsfrist für Stellungnahmen zum Verkehr endet am 25.09.2026." })],
    [beratung.vorgang_id]: [doc("beratung", "2026-09-24", { summary: "Die öffentliche Beratung zum Verkehr findet am 27.09.2026 im zuständigen Ausschuss statt." })]
  });
  const stand = C.buildCurrentHelmutState(args);
  assert.equal(stand.primaryItem?.id, frist.vorgang_id);
  assert.equal(stand.items[0]?.id, beratung.vorgang_id);
});
test("Neue Originalquelle mit eigenem Fachbezug wird trotz niedriger Vorauswahl zur Information, nie zur Priorität", () => {
  const speicher = require("../lib/helmut/briefing-speicher");
  const mandat = { id: profile.id, committees: [], focusTopics: ["Arbeitsmarkt", "Soziales"], state: "Niedersachsen" };
  const k = { ...ko("vermittlung"), display_title: "Bundesrat billigt Vorhaben", headline: "Bundesrat billigt Vorhaben zur Arbeitsvermittlung",
    display_summary: "", mentioned_people: [], recommendation: "", handlungsempfehlung: "",
    was_ist_passiert: "Der Bundesrat hat das Vorhaben zur Arbeitsvermittlung gebilligt." };
  const summary = "Die Arbeitsvermittlung soll moderner werden. Die Behörde erhält neue Instrumente. Der Bundesrat hat das Vorhaben der Bundesregierung gebilligt.";
  const quelle = mehr => doc("vermittlung", "2026-09-24", { title: "Vermittlung in Arbeit wird gestärkt", summary, source_type: "ministry", ...mehr });
  const baue = (d, dMehr = {}, p = mandat) => {
    const a = input([k], { [k.vorgang_id]: [d] });
    a.decisions = [{ ...a.decisions[0], score: 29, decision: "Ignorieren", ...dMehr }];
    return C.toBriefingContractV3({ ...a, profile: p, originalbelege: true });
  };
  const b = baue(quelle()), karte = b.items[0];
  assert.equal(karte.summary, summary, "lückenloser Originalabschnitt mit Gegenstand und Beschluss");
  assert.equal(karte.aktuellerInformationsbeleg, true); assert.match(karte.whyItMatters, /Schwerpunkt/u);
  assert.equal(karte.decision, "Ignorieren"); assert.equal(karte.finalScore, 29, "Bewertung unverändert");
  assert.equal(b.currentHelmutState.primaryItem, null); assert.equal(b.currentHelmutState.emptyState.kind, "information");
  assert.equal(speicher.istAktuelleInformationskarte(b, karte), true);
  for (const [name, x] of [
    ["ältere Quelle", baue(quelle({ published_at: "2026-09-20T08:00:00Z" }))],
    ["redaktionell ausgelassen", baue(quelle(), { redaktionellerRang: 3 })],
    ["fremdes Fach", baue(quelle(), {}, { ...mandat, focusTopics: ["Tourismus"] })],
    ["nur Bundesland", baue(quelle({ summary: summary + " Das Pilotprojekt startet in Niedersachsen." }), {}, { ...mandat, focusTopics: [] })],
    ["ohne Fachwort im Original", baue(quelle({ title: "Vorhaben gebilligt", summary: "Der Bundesrat hat das Vorhaben der Bundesregierung gebilligt." }))]
  ]) assert.equal(x.items.some(i => i.aktuellerInformationsbeleg), false, name);
});
test("Eine Meldung direkt vom zuständigen Bundesorgan braucht kein zusätzliches Politikwort im Text", () => {
  const mandat = { id: profile.id, committees: ["Ausschuss für Arbeit und Soziales"], focusTopics: ["Mindestlohn", "Pflege"], state: "Niedersachsen" };
  const titel = "Mindestlohn steigt zum 1. Januar 2027";
  const text = "Der gesetzliche Mindestlohn steigt auf 14,60 Euro brutto je Arbeitsstunde. Der gesetzliche Mindestlohn gilt grundsätzlich für alle Arbeitnehmerinnen und Arbeitnehmer.";
  const baue = (url, { title = titel, summary = text, tag = "2026-09-24", p = mandat, ...dMehr } = {}) => {
    const k = { ...ko("mindestlohn"), display_title: title, headline: title, was_ist_passiert: summary, display_summary: "", mentioned_people: [],
      recommendation: "", handlungsempfehlung: "" };
    const a = input([k], { [k.vorgang_id]: [doc("mindestlohn", tag, { title, summary, url, source_type: "ministry" })] });
    a.decisions = [{ ...a.decisions[0], score: 29, decision: "Ignorieren", ...dMehr }];
    return C.toBriefingContractV3({ ...a, profile: p, originalbelege: true });
  };
  for (const host of ["www.bmas.de", "bmas.de", "www.bundesregierung.de", "www.bundestag.de", "www.bundesrat.de",
    "www.bmbfsfj.bund.de", "www.bundeswirtschaftsministerium.de"]) {
    const b = baue(`https://${host}/DE/Meldungen/mindestlohn-steigt.html`), karte = b.items[0];
    assert.equal(karte.aktuellerInformationsbeleg, true, host);
    assert.equal(karte.decision, "Ignorieren"); assert.equal(karte.finalScore, 29, "Bewertung unverändert");
    assert.equal(b.currentHelmutState.primaryItem, null, "keine Priorität aus dem Absender");
  }
  const bmas = "https://www.bmas.de/DE/Meldungen/mindestlohn-steigt.html";
  for (const [name, b] of [
    ["Medienbericht ohne Politikwort", baue("https://example.org/mindestlohn-steigt")],
    ["Absender nur im Pfad", baue("https://example.org/www.bmas.de/mindestlohn-steigt")],
    ["ähnlicher Domainname", baue("https://www.bmas.de.example.org/mindestlohn-steigt")],
    ["Domain als Endung", baue("https://www.nicht-bmas.de/mindestlohn-steigt")],
    ["nachgeordnete Behörde", baue("https://www.rki.de/DE/Meldungen/pflege.html", { title: "Tag der Pflege", summary: "Am Aktionstag dreht sich alles um die Pflege. Besucher erhalten Tipps für den Alltag." })],
    ["ältere Meldung", baue(bmas, { tag: "2026-09-20" })],
    ["redaktionell ausgelassen", baue(bmas, { redaktionellerRang: 3 })],
    ["fremdes Fach", baue(bmas, { p: { ...mandat, committees: [], focusTopics: ["Tourismus"] } })],
    ["Ministerium ohne Fachbezug", baue(bmas, { title: "Tag der offenen Tür", summary: "Das Haus öffnet am Sonntag seine Türen. Besucher erhalten Führungen durch das Gebäude." })]
  ]) assert.equal(b.items.some(i => i.aktuellerInformationsbeleg), false, name);
});
test("Ortsbezug oder Fachwort in einer unpolitischen Meldung macht aus der niedrigen Vorauswahl keine Information", () => {
  const mandat = { id: profile.id, committees: ["Ausschuss für Arbeit und Soziales"], focusTopics: ["Pflege", "Rente"],
    constituency: "Salzgitter – Wolfenbüttel", state: "Niedersachsen" };
  const baue = (title, summary) => {
    const k = { ...ko("alltag"), display_title: title, headline: title, was_ist_passiert: summary, display_summary: "", mentioned_people: [] };
    const a = input([k], { [k.vorgang_id]: [doc("alltag", "2026-09-24", { title, summary })] });
    a.decisions = [{ ...a.decisions[0], score: 5, decision: "Ignorieren" }];
    return C.toBriefingContractV3({ ...a, profile: mandat, originalbelege: true }).items.some(i => i.aktuellerInformationsbeleg);
  };
  for (const [title, summary] of [
    ["Unfall in Salzgitter", "In Salzgitter sind am Montag zwei Autos zusammengestoßen. Eine Person wurde leicht verletzt."],
    ["Weihnachtsmarkt in Wolfenbüttel endet", "Der Weihnachtsmarkt in Wolfenbüttel ist am Sonntag zu Ende gegangen."],
    ["Bundesminister besucht Salzgitter", "Der Bundesminister hat am Montag den Weihnachtsmarkt in Salzgitter besucht."],
    ["Tipps für den Winter", "Die Schauspielerin spricht über die Pflege der Haut im Winter. Sie empfiehlt eine Creme mit viel Fett."],
    ["Das Gesetz der Serie", "Der Fußballer geht nach der Saison in Rente."],
    ["Fußballer geht in Rente", "Der Fußballer geht nach der Saison in Rente. Der Verein dankt ihm für viele Jahre."],
    ["Proteste in Paris", "Der französische Premierminister äußert sich zur Rente. Die Proteste in Paris dauern an."],
    ["Besuch in Tokio", "Der japanische Gesundheitsminister besucht eine Schule für Pflege in Tokio."],
    ["Ausland 1", "Die italienische Ministerpräsidentin spricht über die Rente. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Ausland 2", "Das japanische Gesundheitsministerium wirbt für die Pflege. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Ausland 3", "Die Koalition in Israel spricht über die Rente. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Ohne Bezug 1", "Frankreichs Arbeitsministerin will die Rente umbauen. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Ohne Bezug 2", "Die kanadische Gesundheitsministerin wirbt für die Pflege. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Ohne Bezug 3", "Eine große Koalition der Fans kümmert sich um die Pflege des Rasens. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Ohne Bezug 4", "Eine Koalition einiger Vereine kümmert sich um die Pflege des Rasens. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Riesling Kabinett", "Der Winzer stellt einen Riesling Kabinett vor. Die Pflege der Reben ist aufwendig."],
    ["Rasenpflege", "Eine Koalition der Fans kümmert sich um die Pflege des Rasens."],
    ["Blutprodukte", "Die leichte Fraktion des Blutes wird für die Pflege von Wunden genutzt."],
    ["Im Rudel", "Im Rudel gilt das Gesetz des Stärkeren. Zur Pflege des Fells gibt es Tipps."]
  ]) assert.equal(baue(title, summary), false, title);
  for (const [title, summary] of [
    ["Neue Regeln für die Pflege", "Das Bundesministerium für Gesundheit hat neue Regeln für die Pflege vorgelegt."],
    ["Umbau geplant", "Die Bundesgesundheitsministerin will die Pflege umbauen. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Urteil gefallen", "Das Bundessozialgericht hat sich zur Pflege geäußert. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Neue Aufgaben", "Das Pflegekompetenzgesetz gibt Fachkräften in der Pflege neue Aufgaben."],
    ["Antrag im Parlament", "Die SPD-Fraktion spricht über neue Aufgaben in der Pflege. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Meldung 1", "Arbeitsministerin Bas will die Rente umbauen. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Meldung 2", "Gesundheitsministerin Warken stellt Pläne für die Pflege vor. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Meldung 3", "Die Linksfraktion fordert mehr Geld für die Pflege. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Meldung 4", "Die schwarz-rote Koalition spricht über die Rente. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Meldung 5", "Die Koalition von Union und SPD spricht über die Rente. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Meldung 6", "Das Kabinett verabschiedet neue Regeln für die Pflege. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Meldung 7", "Die niedersächsische Landesministerin wirbt für die Pflege. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Meldung 8", "Die Regierungsfraktionen sprechen über die Pflege. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Meldung 9", "Die Fraktion Bündnis 90/Die Grünen spricht über die Pflege. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Weitere Meldung 1", "Neue Regeln für die Pflege sind laut Unterlagen aus Ministerien der Länder geplant. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Weitere Meldung 2", "Die Koalition in Hannover streitet über die Pflege. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Weitere Meldung 3", "Die Koalition einigt sich auf neue Regeln für die Pflege. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Neue Regeln beschlossen", "Das Kabinett hat neue Regeln für die Pflege beschlossen. Sie gelten ab Januar."],
    ["Streit im Bündnis", "Die Koalition spricht weiter über die Pflege. Das geht aus einer am Montag verbreiteten Mitteilung hervor."],
    ["Rente steigt", "Die Bundesregierung hat Zahlen zur Rente vorgelegt. Die Anpassung gilt ab Juli."]
  ]) assert.equal(baue(title, summary), true, title);
});
test("Eine Karte unterhalb der Vorauswahl schließt die offene Einordnung anderer Quellen nicht ab", () => {
  const speicher = require("../lib/helmut/briefing-speicher");
  const mandat = { id: profile.id, committees: [], focusTopics: ["Pflege"] };
  const vorgang = (id, title, text) => ({ ...ko(id), display_title: title, headline: title, was_ist_passiert: text,
    display_summary: "", mentioned_people: [], policy_field: [], tags: [] });
  const offen = vorgang("hafen", "Gericht verhandelt über Hafenvertrag", "Das Gericht verhandelt über den Hafenvertrag.");
  const pflege = vorgang("pflege", "Neue Regeln", "Das Bundesministerium für Gesundheit hat neue Regeln für die Pflege vorgelegt.");
  const quelle = k => [doc(k.vorgang_id, "2026-09-24", { title: k.headline, summary: k.was_ist_passiert })];
  const baue = ks => {
    const a = input(ks, Object.fromEntries(ks.map(k => [k.vorgang_id, quelle(k)])));
    a.decisions = a.decisions.map(d => ({ ...d, score: 6, decision: "Ignorieren" }));
    return C.toBriefingContractV3({ ...a, profile: mandat, originalbelege: true, knowledgeObjects: ks,
      versorgung: { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] } });
  };
  const b = baue([offen, pflege]);
  assert.equal(b.items.find(i => i.vorgangId === pflege.vorgang_id).aktuellerInformationsbeleg, true, "Karte bleibt sichtbar");
  assert.equal(b.currentHelmutState.emptyState.kind, "gap");
  assert.equal(b.currentHelmutState.emptyState.headline, "Fachliche Einordnung noch offen");
  assert.ok(speicher.pruefeInhalt(b, null).fehler.includes("briefing-ohne-tagesanlass"), "bleibt ein Teilstand");
  assert.equal(baue([pflege]).currentHelmutState.emptyState.kind, "information", "die eigene Einordnung ist durch das Original belegt");
});
test("Radar zeigt frische Veröffentlichungen der eigenen Fraktion im Umfeld, aber keine fremden oder alten", () => {
  const p = { ...profile, party: "Die Linke" };
  const punkt = (id, mehr = {}) => ({ vorgangId: `vg-${id}`, documentId: id, title: `Pressemitteilung ${id}`,
    sourceUrl: `https://dielinkebt.de/presse/pressemitteilungen/detail/${id}`, sourceName: "Die Linke im Bundestag",
    publishedAt: "2026-09-22T08:00:00Z", relationType: "faction", ...mehr });
  const zeige = (party, dynamics = []) => B.radarAnzeige({ mentions: [], dynamics,
    environment: { party, constituency: [], committees: [] } },
  Object.fromEntries(party.map(i => [i.vorgangId, [{ id: i.documentId, title: i.title, url: i.sourceUrl,
    source_name: i.sourceName, published_at: i.publishedAt, summary: "Eine Forderung zur Pflege." }]])), now, [], p);
  const r = zeige([punkt("frisch")]);
  assert.equal(r.environment.party.length, 1);
  assert.equal(r.environment.party[0].beobachtungsBeleg.art, "eigene-partei");
  assert.match(r.environment.party[0].evidence, /am 22\.09\.2026 veröffentlicht\. Eine Resonanz ist nicht belegt\./u);
  assert.equal(r.environment.party[0].signalType, undefined, "keine Entwicklung behauptet");
  for (const [name, i] of [["älter als sieben Tage", punkt("alt", { publishedAt: "2026-09-16T08:00:00Z" })],
    ["Zukunft", punkt("zukunft", { publishedAt: "2026-09-25T08:00:00Z" })],
    ["ohne Datum", punkt("ohne", { publishedAt: null })],
    ["fremder Herausgeber", punkt("fremd", { sourceUrl: "https://example.org/bericht/fremd" })],
    ["andere Partei", punkt("andere", { sourceUrl: "https://www.cducsu.de/presse/andere", sourceName: "CDU/CSU" })]])
    assert.equal(zeige([i]).environment.party.length, 0, name);
});
console.log(`${count}/${count} Bereichsvertragsfälle bestanden; offline, ohne Modellaufruf.`);
