"use strict";
// Geprüft wird hier die Einordnung amtlicher Verfahrensschritte, nicht das Nutzungsrecht: Die Beispieladressen sind inzwischen gesperrt.
// Die Anzeigesperre selbst prüft quellenrechte-anzeige-test.js.
require("./fixtures/quellenrechte-offen")();

const assert = require("node:assert/strict");
const K = require("../lib/helmut/briefing-parlamentarischer-kontext");
const P = require("../lib/helmut/lage-profilbezug");
const storage = require("../lib/helmut/storage");
const decisions = require("../lib/helmut/decisions");
const ai = require("../lib/helmut/ai");

const now = new Date();
const zeit = stunden => new Date(+now - stunden * 3600000).toISOString();
const profile = { id: "lokal-parlament", parliamentType: "Bundestag", focusTopics: ["Gesundheit", "Mindestlohn"] };
const ko = (id, headline, text = headline) => ({
  id: "ko-" + id, vorgang_id: "vg-" + id, headline, was_ist_passiert: text,
  status: "neu", understanding_status: "complete", updated_at: zeit(2)
});
const doc = (k, summary, felder = {}) => ({
  id: k.id.replace("ko-", "rd-"), title: k.headline, summary, link_type: "direct",
  url: "https://www.bundestag.de/presse/hib/test-" + k.vorgang_id,
  published_at: zeit(2), source_name: "Deutscher Bundestag", source_type: "bundestag", ...felder
});
const wahl = ko("wahl", "Föderale Zuständigkeiten im Parlament", "Der Bundestag debattiert erstmals über einen Antrag zur Neuordnung föderaler Zuständigkeiten.");
const wahlDoc = doc(wahl,
  "Inneres/Antrag Der Bundestag debattiert am Donnerstag erstmals über einen Antrag zur Neuordnung föderaler Zuständigkeiten. Grundlage ist die veröffentlichte Drucksache.");
const medizin = ko("medizin", "Bundestag entscheidet über die Organspende", "Der Bundestag hat eine neue Regelung bei der Organspende beschlossen. Sie betrifft die Gesundheitsversorgung.");
const medizinDoc = doc(medizin, "Der Bundestag hat die Einführung einer Widerspruchsregelung bei der Organspende beschlossen. Die Vorlage wurde in dritter Lesung angenommen.", {
  url: "https://www.deutschlandfunk.de/test-organspende-100.html", source_name: "Deutschlandfunk", source_type: "media"
});
const personalie = ko("person", "Neue Parteispitze kündigt Kandidatur an");
const personalieDoc = doc(personalie, "Die Parteivorsitzende kündigt eine Kandidatur an. Die Bundestagsfraktion begrüßt die Bewerbung um das Parteiamt.");

let gruppen = 0;
async function test(name, fn) { await fn(); gruppen++; console.log("PASS " + name); }

async function main() {
  await test("Originalbeleg trägt Beratung und Entscheidung unabhängig von der Partei", () => {
    for (const partei of ["Partei A", "Partei B", ""]) {
      const p = { ...profile, party: partei };
      assert.deepEqual(K.vorwahl([personalie, wahl, medizin], p).map(k => k.id).sort(), [medizin.id, wahl.id].sort());
      assert.equal(K.belege(wahl, [wahlDoc], p, now)[0]?.art, "beratung");
      assert.equal(K.belege(medizin, [medizinDoc], p, now)[0]?.art, "entscheidung");
      assert.deepEqual(K.belege(personalie, [personalieDoc], p, now), []);
    }
    assert.deepEqual(K.belege(wahl, [wahlDoc], {}, now), []);
  });
  await test("Ebenenbezug folgt dem tatsächlich handelnden Parlament", () => {
    const land = ko("land", "Wahl im Landtag von Brandenburg", "Der Landtag von Brandenburg hat einen Ministerpräsidenten gewählt.");
    const d = doc(land, "Der Landtag von Brandenburg hat in einer Sondersitzung einen Ministerpräsidenten gewählt. Die Wahl ist abgeschlossen.",
      { url: "https://www.landtag.brandenburg.de/test-wahl" });
    assert.deepEqual(K.belege(land, [d], profile, now), []);
    assert.deepEqual(K.belege(land, [d], { parliamentType: "Landtag", state: "Sachsen" }, now), []);
    assert.equal(K.belege(land, [d], { parliamentType: "Landtag", state: "Brandenburg" }, now)[0]?.art, "wahl");
    const fremd = { ...d, title: "Sächsischer Landtag stimmt Zusammenarbeit zu",
      summary: "Der Landtag hat den Antrag zur Zusammenarbeit mit dem Landtag Brandenburg beschlossen. Die Vorlage betrifft eine gemeinsame Initiative." };
    assert.deepEqual(K.belege(land, [fremd], { parliamentType: "Landtag", state: "Brandenburg" }, now), []);
  });
  await test("Radar trennt Beratung, angekündigte Abstimmung, Vollzug und Beschluss", () => {
    const schritt = summary => K.belege(wahl, [{ ...wahlDoc, summary }], profile, now)[0];
    assert.equal(schritt("Der Bundestag hat darüber beraten, ob der Bundesrat den Gesetzentwurf zur Arbeitsmarktpolitik beschlossen hat.")?.art, "beratung");
    assert.equal(schritt("Der Bundestag hat den Gesetzentwurf zur Arbeitsmarktpolitik, den der Bundesrat beschlossen hat, beraten.")?.art, "beratung");
    assert.equal(schritt("Der Bundestag beschließt am Freitag den Antrag zur Arbeitsmarktpolitik. Die Abstimmung steht auf der Tagesordnung."), undefined);
    assert.equal(K.label(schritt("Der Bundestag hat über den Antrag abgestimmt. Ein Ergebnis wurde nicht veröffentlicht.")), "Parlamentarische Abstimmung");
    assert.equal(schritt("Der Bundestag beschloss den Antrag zur Arbeitsmarktpolitik. Die Beratung ist beendet.")?.art, "entscheidung");
  });
  await test("Vermutungen, bloße Nennung des Parlaments und ungeeignete Quellen bleiben ausgeschlossen", () => {
    for (const artikel of [
      { ...wahlDoc, summary: "" },
      { ...wahlDoc, summary: "Im Bundestag fordert ein Fraktionsvorsitzender eine Verfahrensänderung. Ein Antrag wurde noch nicht eingebracht." },
      { ...wahlDoc, summary: "Der Bundestag könnte den Antrag zur Neuordnung des Parlamentsrechts erstmals beraten. Die Terminierung steht noch aus." },
      { ...wahlDoc, summary: "Der Bundestag wird den Änderungsantrag voraussichtlich erstmals beraten. Ein Termin ist offen." },
      { ...wahlDoc, summary: "Der Bundestag hat im Jahr 2018 das Wahlgesetz beschlossen. Die Meldung blickt auf die Entwicklung zurück." },
      { ...wahlDoc, summary: "Der Bundestag hat über einen Antrag auf Vertagung gestimmt. Das Plenum fährt mit der normalen Tagesordnung fort." },
      { ...wahlDoc, summary: "Der Bundestag debattiert erstmals über einen Antrag zur Neuordnung des Parlamentsrechts", link_type: "publisher" },
      { ...wahlDoc, url: "https://beispiel.invalid/test/unbekannt", source_type: "bundestag" },
      { ...wahlDoc, url: wahlDoc.url.replace("https:", "http:") },
      { ...wahlDoc, url: "https://beispiel.invalid/test/unbekannt", canonical_url: wahlDoc.url },
      { ...wahlDoc, url: "https://www.bundestag.de/" },
      { ...wahlDoc, published_at: zeit(-1) },
      { ...wahlDoc, publishedAtConflict: true },
      { ...wahlDoc, published_at: zeit(24 * 8) }
    ]) assert.deepEqual(K.belege(wahl, [artikel], profile, now), []);
    assert.deepEqual(K.belege(wahl, [wahlDoc, { ...wahlDoc, published_at: zeit(1) }], profile, now), []);
  });
  await test("Neuer Artikel allein erneuert dieselbe Verfahrensstufe nicht", () => {
    const alt = { ...wahlDoc, id: "rd-alt", url: wahlDoc.url + "-alt", published_at: zeit(24 * 8) };
    assert.deepEqual(K.belege(wahl, [alt, wahlDoc], profile, now), []);
    const beschlossen = { ...wahlDoc, id: "rd-beschluss", url: wahlDoc.url + "-beschluss", published_at: zeit(1),
      summary: "Der Bundestag hat den Antrag zur Neuordnung föderaler Zuständigkeiten beschlossen. Die Abstimmung beendete die Beratung." };
    assert.deepEqual(K.belege(wahl, [alt, wahlDoc, beschlossen], profile, now).map(b => b.art), ["entscheidung"]);
  });
  await test("Transplantationsrecht trägt den Gesundheitsbezug auch im Original", () => {
    assert.equal(P.mitQuellenbezug([medizin], profile, { [medizin.vorgang_id]: [medizinDoc] }).length, 1);
    assert.equal(P.bewerte({ headline: "Beratung über Änderungen im Transplantationsrecht" }, profile).passt, true);
    assert.equal(P.bewerte({ headline: "Datenmigration der elektronischen Patientenakten" }, profile).passt, true);
    assert.equal(P.bewerte({ headline: "Forschende transplantieren junge Linden im Stadtgarten" }, profile).passt, false);
  });

  const warn = () => { throw Error("Modell oder Schreibzugriff in der lokalen Abnahme"); };
  let bestand = [wahl, medizin, personalie];
  const sources = { [wahl.vorgang_id]: [wahlDoc], [medizin.vorgang_id]: [medizinDoc], [personalie.vorgang_id]: [personalieDoc] };
  let geladen = [];
  storage.v3StoreReady = () => true;
  storage.listKnowledgeObjects = async () => bestand;
  storage.listMatchingResults = async () => [];
  storage.getSourcesForVorgang = async id => sources[id] || [];
  storage.getPruefSourcesByVorgaenge = async kos => {
    geladen = kos.map(k => k.vorgang_id);
    return Object.fromEntries(kos.map(k => [k.vorgang_id, sources[k.vorgang_id] || []]));
  };
  storage.getRenderedBriefingV3 = async () => null;
  storage.acquirePipelineLock = warn;
  ai.generateLageBriefing = warn;
  // Belegt den Weg auch jenseits der vorausgewählten Briefingentscheidungen.
  decisions.decideForUser = () => [];
  const server = require("../server");
  const render = require("./lib/briefing-ansichten");

  await test("Echte Lesewege liefern begründete Lage und Radar ohne Briefingpriorität", async () => {
    const lage = await server.__buildLageBriefing(profile, { countOnly: true });
    const briefing = await server.__buildV3Briefing(profile, profile.id, { now,
      versorgung: { version: 1, zustand: "kein-bekannter-rueckstand" } });
    assert.deepEqual(lage.vorgaenge.map(v => v.vorgangId), [medizin.vorgang_id, wahl.vorgang_id]);
    assert.equal(lage.vorgaenge[1].displayCategory, "Parlamentarischer Kontext");
    assert.equal(lage.vorgaenge[1].sources[0].url, wahlDoc.url);
    assert.equal(lage.vorgaenge[1].recommendation, "");
    assert(lage.tagespaketGrundlage.some(k => k.id === wahl.id));
    assert(lage.vorgaenge[0].relevanz.belege.some(b => b.text.includes("Gesundheit")));
    assert.match(lage.vorgaenge[0].relevanz.satz, /Organspende.*Gesundheit/u);
    assert(geladen.includes(wahl.vorgang_id) && geladen.includes(medizin.vorgang_id));
    assert(!geladen.includes(personalie.vorgang_id));
    assert.equal(briefing.currentRadarState.anzeige.dynamics.length, 2);
    const signal = briefing.currentRadarState.anzeige.dynamics.find(d => d.vorgangId === wahl.vorgang_id);
    assert.deepEqual(signal.beobachtungsBeleg.documentIds, [wahlDoc.id]);
    assert.equal(signal.sourceUrl, wahlDoc.url);
    assert(briefing.tagespaketGrundlage.some(k => k.id === wahl.id));
    assert(!briefing.currentHelmutState.primaryItem);
    assert.equal(briefing.currentHelmutState.items.length, 0);
    const { html } = render({ ...briefing, lageBriefing: lage }, now.toISOString());
    assert(html.lage.includes("Parlamentarischer Kontext"));
    assert(!html.radar.includes("Angekündigte parlamentarische Beratung"));
    assert(!html.radar.includes("Parlamentarische Entscheidung"));
    assert(!html.lage.includes("KI-Einordnung · kann Fehler enthalten"));
    for (const compact of [false, true]) {
      const payload = server.__prepareBriefingResponse({ ...briefing, lageBriefing: lage }, { compact });
      assert.equal(payload.currentRadarState.anzeige.dynamics.length, 0);
      assert.equal(payload.currentRadarState.anzeige.lastUpdated, null);
      assert.equal(payload.currentRadarState.anzeige.status, "empty");
      assert.equal(payload.currentRadarState.summary.line2, "");
    }
    const ohneLage = render(briefing, now.toISOString()).html.radar;
    assert(ohneLage.includes("Angekündigte parlamentarische Beratung"));
    // Ein eigener späterer Schritt bleibt selbst beim selben Vorgang sichtbar.
    sources[wahl.vorgang_id].push({ ...wahlDoc, id: "rd-wahl-beschluss", url: wahlDoc.url + "-beschluss",
      published_at: zeit(1), summary: "Der Bundestag hat den Antrag zur Neuordnung föderaler Zuständigkeiten beschlossen. Dem Beschluss ging eine ausführliche Plenardebatte voraus." });
    const spaeter = await server.__buildV3Briefing(profile, profile.id, { now,
      versorgung: { version: 1, zustand: "kein-bekannter-rueckstand" } });
    assert(render({ ...spaeter, lageBriefing: lage }, now.toISOString()).html.radar.includes("Parlamentarische Entscheidung"));
    const radar = server.__prepareBriefingResponse({ ...spaeter, lageBriefing: lage }).currentRadarState;
    assert(radar.anzeige.dynamics.some(d => d.beobachtungsBeleg.schritt === "bundestag|entscheidung|"));
    assert.match(radar.summary.line2, /eine Entwicklung/u);
    sources[wahl.vorgang_id].pop();
  });
  await test("Amtliche Bundestagsbefassung verbindet die belegte Landeswahl ohne Namensregel", async () => {
    const zusammenhang = "Zwei Tage nach der Wahl von Lea Muster zur Ministerpräsidentin von Brandenburg hat der Bundestag über Konsequenzen aus der Bildung der Landesregierung debattiert.";
    const folge = ko("folge", "Bundestag berät Folgen der Regierungsbildung", zusammenhang + " Den Abgeordneten lag ein Antrag vor.");
    const original = doc(folge, folge.was_ist_passiert);
    assert.equal(K.belege(folge, [original], profile, now)[0]?.stufe, "durchgefuehrt");
    assert(!K.belege(folge, [{ ...original, summary: zusammenhang.replace("über Konsequenzen aus der Bildung der Landesregierung", "über einen Antrag zum Schienenverkehr") }], profile, now).length);
    assert(!K.belege(folge, [{ ...original, published_at: zeit(-1) }], profile, now).length);
    assert(!K.belege(folge, [{ ...original, url: medizinDoc.url, source_type: "media" }], profile, now).length);
    bestand = [folge];
    sources[folge.vorgang_id] = [original];
    const mitFamilie = { ...profile, focusTopics: [...profile.focusTopics, "Familie"] };
    assert(!P.bewerte(folge, mitFamilie).passt);
    assert(P.bewerte(ko("bildung", "Stärkere Bildung für Kinder"), mitFamilie).passt);
    const lage = await server.__buildLageBriefing(mitFamilie, { countOnly: true });
    const briefing = await server.__buildV3Briefing(mitFamilie, profile.id, { now,
      versorgung: { version: 1, zustand: "kein-bekannter-rueckstand" } });
    assert.match(lage.vorgaenge[0].displayTitle, /Bundestagsberatung.*Wahl von Lea Muster/u);
    assert.equal(lage.vorgaenge[0].sources[0].url, original.url);
    assert.equal(briefing.currentHelmutState.items.length, 0);
  });
  await test("Inkrafttreten erzeugt keine zweite Karte zum selben Beschluss", async () => {
    const erneuteMeldung = ko("medizin-erklaerung", "Bundestag beschließt Widerspruchsregelung zur Organspende");
    const mitFolgedatum = { ...medizinDoc,
      summary: medizinDoc.summary + ` Das Gesetz tritt im Jahr ${now.getUTCFullYear() + 4} in Kraft.` };
    const erklaerung = doc(erneuteMeldung, "Nach langer Diskussion hat der Bundestag die Einführung einer Widerspruchsregelung bei der Organspende beschlossen. Die Übersicht erläutert die Folgen für Angehörige.");
    assert(K.selbeEntwicklung(K.belege(medizin, [mitFolgedatum], profile, now)[0], K.belege(erneuteMeldung, [erklaerung], profile, now)[0]));
    bestand = [medizin, erneuteMeldung];
    sources[medizin.vorgang_id] = [mitFolgedatum];
    sources[erneuteMeldung.vorgang_id] = [erklaerung];
    const lage = await server.__buildLageBriefing(profile, { countOnly: true });
    const briefing = await server.__buildV3Briefing(profile, profile.id, { now,
      versorgung: { version: 1, zustand: "kein-bekannter-rueckstand" } });
    assert.equal(lage.vorgaenge.length, 1);
    assert.equal(briefing.currentRadarState.anzeige.dynamics.length, 1);
  });
  await test("Volle Vorschau bleibt bei fünf Lagekarten und drei Radarsignalen", async () => {
    const kontexte = [
      ko("wahlrecht", "Wahlkreisgrenzen in der ersten Lesung", "Der Bundestag debattiert erstmals über einen Gesetzentwurf zu Wahlkreisgrenzen."),
      ko("hafen", "Staatsvertrag zum Hafenschutz gebilligt", "Der Bundesrat hat einen Staatsvertrag über den Schutz der Seehäfen gebilligt."),
      ko("satelliten", "Satellitenschutzgesetz verabschiedet", "Das Europäische Parlament hat ein Satellitenschutzgesetz verabschiedet. Die Verordnung verpflichtet Betreiber zur Ortung veralteter Weltraumtechnik."),
      ko("vorsitz", "Neuer Präsident des Bundestages gewählt", "Der Bundestag hat den neuen Bundestagspräsidenten gewählt. Die Abgeordneten stimmten in geheimer Wahl über drei Bewerbungen ab.")
    ];
    const fachliche = ["Pflege", "Organspende", "Mindestlohn", "Patientenakte", "Krankenhaus", "Rentenrecht und Mindestlohn"]
      .map((thema, i) => ko(`fach-${i}`, `Eigenständiger Bericht zu ${thema}`, `Eine Untersuchung behandelt neue Erkenntnisse zu ${thema}.`));
    const zusatz = [...kontexte, ...fachliche];
    bestand = zusatz;
    for (const k of zusatz) sources[k.vorgang_id] = [doc(k, k.was_ist_passiert)];
    const lage = await server.__buildLageBriefing(profile, { countOnly: true });
    const briefing = await server.__buildV3Briefing(profile, profile.id, { now,
      versorgung: { version: 1, zustand: "kein-bekannter-rueckstand" } });
    assert(lage.vorgaenge.length > 5);
    assert(lage.vorgaenge.slice(0, 5).every(v => v.vorgangId.startsWith("vg-fach-")));
    assert.deepEqual(briefing.currentRadarState.anzeige.dynamics.map(d => d.vorgangId).sort(),
      kontexte.map(k => k.vorgang_id).sort());
    assert.equal(render({ ...briefing, lageBriefing: lage }, now.toISOString()).html.lage.match(/data-ui-lage-select=/g)?.length, 5);
    const nurRadar = render(briefing, now.toISOString()).html.radar;
    assert.equal(nurRadar.match(/class="radar2-card radar2-card--dynamic"/g)?.length, 3);
    assert(nurRadar.includes("Alle Hinweise anzeigen (4)"));
    assert.equal(briefing.currentHelmutState.items.length, 0);
  });
}

main().then(() => console.log(`${gruppen} Abnahmegruppen bestanden.`)).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
