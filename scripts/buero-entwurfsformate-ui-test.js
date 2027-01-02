"use strict";

// Kurze Rede und Kleine Anfrage im Büro, dazu die Nachprüfung aller Büroentwürfe.
// Echter Generator, echte Clientfunktionen, nachgebildete KI. Kein Netz, keine Kosten, nur erfundene Inhalte.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const DATEI = path.join(__dirname, "../lib/helmut/ai.js");
const laden = createRequire(DATEI);
let antwort = { text: "" }, budget = { allowed: true }, fehler = null;
const auftraege = [], budgetfragen = [], protokoll = [];
const box = { process, console, URL, Buffer, Intl, module: { exports: {} },
  require: name => name === "./storage" ? {
    canSpendLlmForTenant: async (id, grenzen) => { budgetfragen.push({ id, grenzen }); return budget; },
    recordLlmUsage: async eintrag => { protokoll.push(eintrag); return {}; } } : laden(name),
  ki: (prompt, meta) => { auftraege.push({ prompt, meta }); if (fehler) throw fehler; return antwort; } };
vm.createContext(box);
vm.runInContext(`${fs.readFileSync(DATEI, "utf8")}\nisAiEnabled=()=>true; requestJson=async (p,m)=>ki(p,m);`, box);
const ai = box.module.exports;

const quelle = { url: "https://example.test/meldungen/stadtbaeume", title: "Mehr Geld für Stadtbäume in Musterstadt",
  sourceName: "Beispielamt", linkType: "direct", publishedAt: "2027-01-01T23:30:00Z",
  excerpt: "Das Beispielamt stellt im Jahr 2027 insgesamt 1.200.000 Euro für 400 neue Stadtbäume bereit. „Jeder Baum kühlt seine Straße“, sagte das Amt. Das Programm läuft drei Jahre." };
const anlass = { id: "item-a", vorgangId: "vg-a", knowledgeObjectId: "ko-a", decision: "Sofort reagieren", title: quelle.title,
  summary: quelle.excerpt, bueroBegruendung: "Erfundener Anlass.", bueroAusschuesse: [],
  bueroQuellenbindung: "a".repeat(64), primarySource: quelle, sources: [quelle] };
const bund = { id: "mandat-a", parliamentType: "Bundestag" };
const entwurf = async (channel, text, profile = bund, office = true) => {
  antwort = text && typeof text === "object" ? text : { text, rationale: "Test" };
  return ai.generateCommunicationDraft({ office, decision: anlass, profile, channel, prompt: "x" });
};
const REDE = "Stadtbäume sind kein Luxus. Das Beispielamt stellt 1.200.000 Euro bereit. Damit entstehen 400 neue Bäume.\n\nJetzt zählt, dass sie dort stehen, wo Menschen sie brauchen.";
const FRAGEN = ["Welche Kenntnis hat die Bundesregierung über das Programm?", "Welcher Zeitplan ist vorgesehen?",
  "Nach welchen Kriterien werden die Standorte ausgewählt?", "Welche Kosten entstehen für die Pflege?",
  "Welche Stellen sind an der Umsetzung beteiligt?"];
const anfrage = (fragen, kopf = "Das Beispielamt stellt 1.200.000 Euro für 400 neue Stadtbäume bereit. Das Programm läuft 3 Jahre.\n") =>
  kopf + fragen.map((f, i) => `${i + 1}. ${f}`).join("\n");

const client = require("./lib/briefing-ansichten").loadClient("2027-01-02T09:00:00Z", `
  globalThis.__helmutTest = { ...globalThis.__helmutTest,
    formate: (p, d) => { profile = p; return activeOfficeFormats(d).map(f => f.id); },
    namen: (p, d) => { profile = p; return activeOfficeFormats(d).map(f => f.label); },
    wahl: (p, d) => { profile = p; activePoliticianId = p.id; officeTopicPool = [d]; currentView = "office"; officeDraftsGenerating = false;
      officeFormatTarget = { profileId: p.id, id: d.id, knowledgeObjectId: d.knowledgeObjectId, vorgangId: d.vorgangId, decisionSnapshot: d };
      return renderOfficeFormatSheet(); },
    meldung: grund => officeDraftFailure(grund),
    varianten: (p, d) => { profile = p; return renderCommunicationVariants(d); },
    erzeugen: async (p, d, id, antwort) => {
      profile = p; activePoliticianId = p.id; officeTopicPool = [d]; currentUser = null; previewMode = false;
      privateAccess = privateAccess || {};
      privateAccessContext = () => ({}); privateAccessIsCurrent = () => true; render = () => {};
      officeDecisions = () => [d]; officeCreationReady = () => true; officeDraftsGenerating = false;
      officeDrafts = {}; officeDraftErrors = {};
      const ablage = {}; localStorage.setItem = (k, v) => { ablage[k] = v; }; localStorage.getItem = k => ablage[k] || null;
      generateStatementWithBackend = async () => antwort;
      const format = OFFICE_FORMATS.find(f => f.id === id);
      selectedOfficeDraft = uiOfficeSelection(d, format);
      await generateSelectedOfficeDraft({ userInitiated: true });
      officeDrafts = {}; loadOfficeDraftCache();
      selectedOfficeDraft = uiOfficeSelection(d, format);
      return { gespeichert: JSON.parse(ablage[officeDraftCacheKey()])[officeDraftKey(d, format)].text, html: renderOfficeDraftDetail() };
    },
    teilen: async (p, d, id, text, geteilt) => {
      profile = p; activePoliticianId = p.id; officeTopicPool = [d];
      privateAccessContext = () => ({}); privateAccessIsCurrent = () => true;
      const format = OFFICE_FORMATS.find(f => f.id === id), aus = [];
      officeDrafts = { [officeDraftKey(d, format)]: { text, source: "ki", binding: officeDraftBinding(d, format), createdAt: Date.now() } };
      selectedOfficeDraft = uiOfficeSelection(d, format);
      if (geteilt) navigator.share = async x => { aus.push(x.text); }; else delete navigator.share;
      navigator.clipboard = { writeText: async t => { aus.push(t); } };
      const html = renderOfficeDraftDetail(); await shareOfficeDraft();
      const andere = OFFICE_FORMATS.filter(f => officeDraftEntry(d, f)).map(f => f.id);
      profile = { ...p, state: "Berlin" };
      return { html, aus, andere, nachProfilwechsel: Boolean(officeDraftEntry(d, format)) };
    } };`);

let n = 0;
async function fall(name, pruefe) {
  auftraege.length = budgetfragen.length = protokoll.length = 0; budget = { allowed: true }; fehler = null;
  try { await pruefe(); n += 1; console.log(`PASS ${name}`); }
  catch (error) { process.exitCode = 1; console.error(`FAIL ${name}: ${error.message}`); }
}

(async () => {
  await fall("Kurze Rede: eigener Auftrag, gesprochene Sprache, Text bleibt erhalten", async () => {
    const r = await entwurf("rede", REDE);
    assert.equal(r.aiEnabled, true); assert.equal(r.text, REDE); assert.equal(r.channel, "rede");
    const { prompt } = auftraege[0];
    for (const teil of ["Kanal: Kurze Rede", "etwa eine Minute", "genau einem Schlusssatz", "Keine Bühnenanweisungen",
      "nicht als Position der redenden Person erfinden", quelle.excerpt.slice(0, 40)]) assert.ok(prompt.includes(teil), teil);
  });
  await fall("Kleine Anfrage: richtige Regierung je Parlament, sonst kein Auftrag", async () => {
    for (const [profil, regierung] of [[bund, "die Bundesregierung"], [{ id: "b", parliamentType: "Landtag", state: "Berlin" }, "der Senat"],
      [{ id: "c", politische_ebene: "landtag", bundesland: "Brandenburg" }, "die Landesregierung"]]) {
      const r = await entwurf("kleine_anfrage", anfrage(FRAGEN), profil);
      assert.equal(r.aiEnabled, true); assert.equal(r.text, anfrage(FRAGEN));
      const { prompt } = auftraege.at(-1);
      assert.ok(prompt.includes(`"regierung": "${regierung}"`), regierung);
      for (const teil of ["5 bis 8 Fragen", "einzeln beantwortbar", "Nicht behaupten, er sei geprüft oder einreichungsfertig"]) assert.ok(prompt.includes(teil), teil);
      assert.ok(!prompt.includes("keine formgerechte Kleine Anfrage"), "widersprüchliche Regel der Ausschussfragen");
    }
    auftraege.length = 0;
    for (const profil of [{ id: "d" }, { id: "d", politicalLevel: "Bund" }, { id: "d", parliamentType: "Landtag" },
      { id: "d", parliamentType: "Bundestag", politische_ebene: "landtag", state: "Berlin" }]) {
      const r = await entwurf("kleine_anfrage", anfrage(FRAGEN), profil);
      assert.deepEqual([r.fallbackReason, r.text, r.aiEnabled], ["zustaendigkeit-offen", "", false]);
    }
    assert.equal(auftraege.length, 0, "kein bezahlter Aufruf ohne eindeutiges Parlament");
  });
  await fall("Kleine Anfrage: nur Vorbemerkung und 5 bis 8 fortlaufende Fragen", async () => {
    const acht = [...FRAGEN, "Wer trägt die Kosten?", "Welche Ergebnisse liegen vor?", "Was ist danach geplant?"];
    assert.equal((await entwurf("kleine_anfrage", anfrage(acht))).aiEnabled, true);
    const einzeilig = anfrage(FRAGEN).replace(/\n/g, " ");
    assert.equal((await entwurf("kleine_anfrage", einzeilig)).text.split("\n").length, 6, "Nummern in einer Zeile werden getrennt");
    for (const [grund, text] of [["vier Fragen", anfrage(FRAGEN.slice(0, 4))], ["neun Fragen", anfrage([...acht, "Was noch?"])],
      ["keine Vorbemerkung", anfrage(FRAGEN, "")], ["Aussage statt Frage", anfrage([...FRAGEN.slice(0, 4), "Das ist schlecht."])],
      ["Lücke in der Zählung", anfrage(FRAGEN).replace("5. ", "7. ")], ["Platzhalter", anfrage(FRAGEN, "Die Fraktion [Name] fragt nach.\n")]]) {
      const r = await entwurf("kleine_anfrage", text);
      assert.deepEqual([r.fallbackReason, r.text], ["lokale-formulierungspruefung", ""], grund);
    }
  });
  await fall("Kurze Rede: Bühnenanweisungen entfallen, Überlänge und Platzhalter werden gesperrt", async () => {
    assert.equal((await entwurf("rede", REDE.replace("Luxus.", "Luxus. (kurze Pause)").replace("Bäume.", "Bäume. [Applaus]"))).text, REDE);
    assert.equal((await entwurf("rede", "Wort ".repeat(201))).text, "");
    assert.equal((await entwurf("rede", "Ich spreche für [Wahlkreis].")).text, "");
  });
  await fall("Ziffern und Zitate ab vier Wörtern ohne Beleg werden in allen Textformaten gesperrt", async () => {
    for (const kanal of ["press", "x", "linkedin", "instagram", "committee_question", "citizen_dialogue", "internal_line", "rede"]) {
      const profil = bund, mitAusschuss = anlass.bueroAusschuesse;
      anlass.bueroAusschuesse = ["Ausschuss für Gesundheit"];
      for (const text of ["Dafür fließen 12 Milliarden Euro.", "Das Programm endet am 31.12.2029.",
        "Das Amt sagte: „Wir pflanzen in jeder Straße einen Baum“."]) {
        const r = await entwurf(kanal, text, profil);
        assert.deepEqual([r.aiEnabled, r.text, r.fallbackReason], [false, "", "lokale-formulierungspruefung"], `${kanal}: ${text}`);
      }
      for (const text of ["Es geht um 1200000 Euro und 400 Bäume.", "Das Amt sagte am 2. Januar 2027: „Jeder Baum kühlt seine Straße.“",
        "Das Programm läuft 3 Jahre.", "1. Sachstand prüfen.\n2. Das „Programm“ einordnen.", "Bündnis 90/Die Grünen begrüßen das."])
        assert.equal((await entwurf(kanal, text, profil)).text, text, `${kanal}: ${text}`);
      anlass.bueroAusschuesse = mitAusschuss;
    }
  });
  const { pruefe } = require("../lib/helmut/buero-entwurfspruefung");
  const jetzt = new Date("2027-01-02T09:00:00Z");
  const belege = [{ title: "Förderung für Stadtbäume", sourceName: "Beispielamt", publishedAt: "2026-12-18T10:00:00Z",
    excerpt: "Der Anteil steigt von 12 auf 15 Prozent. Dafür stehen 10.000 Euro und 3,5 Millionen Euro bereit. Im Schuljahr 2027/28 gilt das. Es gibt 400 Bäume und drei Jahre Zeit.",
    absaetze: [{ abschnitt: "Forderung", sprecher: "Fraktion Beispielpartei", text: "Wir müssen jetzt handeln – für alle Städte. Die Frist endet am 31. März 2027." }] }];
  const geht = (text, kanal = "press") => pruefe({ kanal, text, belege, titel: "Stadtbäume", jetzt }) !== "";
  await fall("Zahl und Einheit gehören zusammen", () => {
    for (const ja of ["Der Anteil liegt bei 12 Prozent.", "Der Anteil liegt bei 15 %.", "Es sind 3,5 Mio. Euro.", "Es sind 3.500.000 €.", "Es geht um 400 Bäume.", "Das gilt 3 Jahre."])
      assert.equal(geht(ja), true, ja);
    for (const nein of ["Es sind 12 Milliarden Euro.", "Es sind 12 Euro.", "Es sind 12 Millionen Menschen.", "Der Anteil steigt um 15 Prozentpunkte.", "Es sind 3,5 Milliarden Euro.",
      "Es sind 3,5 Prozent.", "Es sind 10.000 Menschen.", "Es sind 400 Euro.", "Das gilt 3 Monate.", "Es sind zwölf Milliarden Euro.", "Es sind 31 Prozent."]) assert.equal(geht(nein), false, nein);
  });
  await fall("Gleichwertige Schreibweisen gelten, andere Werte nicht", () => {
    for (const ja of ["Es sind 10 000 Euro.", "Es sind 10\u00a0000 Euro.", "Es sind 10\u202f000 Euro.", "Es sind 10000 Euro.", "Im Schuljahr 2027/2028 gilt das.", "Im Schuljahr 2027/28 gilt das.",
      "„Wir müssen jetzt handeln - für alle Städte“, heißt es.", "„Wir müssen jetzt handeln — für alle Städte.“", "Heute, am 2. Januar 2027, liegt das vor.", "Stand: 02.01.2027.",
      "Veröffentlicht am 18.12.2026.", "Die Frist endet am 31.03.2027."]) assert.equal(geht(ja), true, ja);
    for (const nein of ["Es sind 100 000 Euro.", "Im Schuljahr 2028/29 gilt das.", "Im Schuljahr 2027/29 gilt das.", "„Wir müssen jetzt handeln - für alle Länder“, heißt es.",
      "Am 3. Januar 2027 liegt das vor.", "Die Frist endet am 31. März 2028.", "„Drei Jahre Zeit. Wir müssen jetzt handeln“, heißt es."]) assert.equal(geht(nein), false, nein);
    // Das heutige Datum belegt nicht die Jahreszahl für sich.
    const ohneJahr = text => pruefe({ kanal: "press", text, belege: [{ title: "Bäume", excerpt: "Die Stadt pflanzt Bäume." }], titel: "Bäume", jetzt });
    assert.notEqual(ohneJahr("Heute, am 2. Januar 2027, pflanzt die Stadt Bäume."), "");
    assert.equal(ohneJahr("Die Stadt pflanzt 2027 Bäume."), "");
  });
  await fall("Jahreszahlen: in Fragen als Zeitraum erlaubt, in Aussagen belegpflichtig", () => {
    const mit = (frage, kopf) => pruefe({ kanal: "kleine_anfrage", text: anfrage([...FRAGEN.slice(0, 4), frage], kopf || "Der Anteil steigt auf 15 Prozent.\n"), belege, titel: "Stadtbäume", jetzt }).includes(frage);
    for (const ja of ["Welche Mittel sind bis 2030 geplant?", "Wie viele Bäume wurden in den Jahren 2024 und 2025 gepflanzt?", "Wie hoch waren die Kosten seit 2019?",
      "Welche Ausgaben sind für die Jahre 2028 bis 2031 vorgesehen?", "Plant die Bundesregierung, die Mittel bis 2030 aufzustocken?"]) assert.equal(mit(ja), true, ja);
    for (const nein of ["Warum wurde das Programm im Jahr 2019 beendet?", "Wie bewertet die Bundesregierung das Gesetz, das im Jahr 2019 beschlossen wurde?",
      "Im Jahr 2019 wurde das Programm beendet. Welche Folgen hat das?", "Welche Folgen hatte der Beschluss vom 4. Mai 2019?", "Wie viele der 2019 Bäume stehen noch?",
      "Welche Mittel sind bis 2030 geplant, nachdem 12 Milliarden Euro zugesagt wurden?"]) assert.equal(mit(nein), false, nein);
    assert.equal(mit(FRAGEN[4], "Bis 2030 werden alle Bäume ersetzt.\n"), false, "Vorbemerkung ist eine Aussage");
    for (const kanal of ["press", "rede", "committee_question"]) assert.equal(geht("Was geschieht bis 2030?", kanal), false, `${kanal}: nur die Kleine Anfrage ist ausgenommen`);
  });
  await fall("Kleine Anfrage: keine Jahreszahl zu einem erfundenen Ereignis, einfache Mengen- und Planungsfragen gehen durch", () => {
    const pflege = [{ title: "Pflegeförderung ausbauen", sourceName: "Beispielamt", publishedAt: "2026-12-18T12:00:00Z",
      excerpt: "Die Fraktion kritisiert die Kürzung der Förderung und fordert mehr Geld für die Pflege in den Ländern." }];
    const k = frage => pruefe({ kanal: "kleine_anfrage", text: anfrage([...FRAGEN.slice(0, 4), frage], "Die Fraktion fordert mehr Geld für die Pflege.\n"), belege: pflege, titel: "Pflege", jetzt }).includes(frage);
    const erfunden = ["Welche Folgen hatte die Kürzung im Jahr 2019?",
      "Welche Folgen hatte die Kürzung der Pflegeförderung in den Jahren 2019 und 2020?",
      "Was folgt aus dem Pflegeskandal im Jahr 2022?",
      "Wie konnte es im Jahr 2022 zu dem Datenleck kommen?",
      "Welche Lehren zieht die Bundesregierung aus dem im Jahr 2022 gescheiterten Gesetz?",
      "Wie viele Heime wurden nach der Insolvenzwelle im Jahr 2023 geschlossen?",
      "Hält die Bundesregierung an der Zusage fest, die Mittel bis 2035 zu verdoppeln?",
      "Welche Gründe hatte die Streichung des Programms im Jahr 2019?",
      "Warum sank die Zahl im Jahr 2019?",
      "Trifft es zu, dass seit 2018 Heime schließen?",
      "Wie hoch war die Kürzung im Jahr 2019?",
      "Wie hoch war der Schaden im Jahr 2022?",
      "Wie hoch waren die Ausgaben für die Pflege nach dem Skandal 2022?",
      "Wie hoch waren die gekürzten Mittel im Jahr 2019?",
      "Wie viele Milliarden verschwendete die Bundesregierung 2021?",
      "Wie viele Milliarden hat die Bundesregierung 2021 verschwendet?",
      "Wie viele Stellen hat die Bundesregierung im Jahr 2019 gestrichen?",
      "Wie viele Opfer forderte der Anschlag 2022?",
      "Wie viele Menschen starben 2022 beim Brückeneinsturz?",
      "Wie viele Opfer des Pflegeskandals gab es 2022?",
      "Wie viele Heime, die 2023 geschlossen wurden, waren öffentlich gefördert?",
      "Wie viele weitere Kürzungen gab es 2024?",
      "Wie viele der 2019 Bäume stehen noch?",
      "Wie viele Fälle gab es 2035?",
      "Wie viele Pflegekräfte werden 2035 fehlen?",
      "Wie hat sich der Pflegeskandal seit 2019 entwickelt?",
      "Wie hat sich die Lage seit dem Beschluss im Jahr 2021 entwickelt?",
      "Welche Kürzungen sind bis 2030 geplant?",
      "Welche zugesagten Mittel sind bis 2030 geplant?",
      "Plant die Bundesregierung, an der Kürzung bis 2030 festzuhalten?",
      "Plant die Bundesregierung, das Versprechen bis 2030 einzulösen?",
      "Welche Mittel sind bis 2030 geplant, nachdem das Gesetz gescheitert ist?",
      "Welche Mittel waren im Jahr 2019 geplant?",
      "Wie viele Fälle gab es 2023 wegen der Kürzung?",
      "Wie viele Fälle gab es 2023? Im Jahr 2019 wurde das Programm beendet.",
      "Im Jahr 2019 scheiterte das Programm. Wie viele Fälle gab es 2023?",
      "Wie viele Fälle gab es 2023 und welche Folgen hatte die Kürzung 2019?",
      "Wie viele Stellen waren zum 31. Dezember 2031 unbesetzt?",
      "Wie viele Fälle gab es in den letzten 12 Millionen Jahren?",
      "Wie viele Anträge wurden zum Start des Förderprogramms im Jahr 2024 gestellt?",
      "Wie hoch waren die Strafzahlungen im Jahr 2023?",
      "Wie hoch waren Strafzahlungen im Jahr 2023?",
      "Wie hoch ist der Betrag, der 2019 veruntreut wurde?",
      "Welche Mittel sind für den Wiederaufbau bis 2030 vorgesehen?",
      "Bitte die Folgen der Kürzung im Jahr 2019 darstellen?",
      "Wie hoch waren die Einsparungen im Jahr 2023?",
      "Wie hat sich der Rückgang seit 2019 entwickelt?"];
    const richtig = ["Welche Mittel sind bis 2030 geplant?",
      "Wie viele Fälle gab es 2023?",
      "Wie viele Fälle gab es jeweils 2022, 2023 und 2024?",
      "Wie viele Anträge wurden im Jahr 2024 gestellt?",
      "Wie viele Stellen waren zum 31. Dezember 2025 unbesetzt?",
      "Welche Mittel sind im Haushalt 2028 vorgesehen?",
      "Wie hat sich die Zahl seit 2019 entwickelt?",
      "Wie hoch waren die Ausgaben in den Jahren 2023 bis 2025?",
      "Wie viele Fälle gab es in den letzten fünf Jahren?",
      "Wie viele Fälle gab es in den letzten 5 Jahren?",
      "Welche Mittel plant die Bundesregierung bis 2030?",
      "Wie hoch waren die Ausgaben für die Pflege im Jahr 2024?",
      "Wie hoch waren die Mittel im Bundeshaushalt 2025?",
      "Wie viele Pflegekräfte gab es nach Kenntnis der Bundesregierung in den Jahren 2022 bis 2024?",
      "Wie viele Fälle gab es 2023 in den Ländern? Bitte nach Ländern aufschlüsseln.",
      "Wie viele Fälle gab es? Bitte für die Jahre 2022 bis 2024 angeben.",
      "Plant die Bundesregierung, die Mittel bis 2030 aufzustocken?",
      "Welche Ausgaben sind für die Jahre 2028 bis 2031 vorgesehen?",
      "Wie hat sich die Zahl der Pflegekräfte seit 2019 entwickelt?",
      "Wie viele Stellen waren zum 31.12.2025 unbesetzt?",
      "Wie viele Heime wurden im Jahr 2023 geschlossen?",
      "Wie viele Mittel sind im Haushaltsjahr 2028 geplant?",
      "Wie haben sich die Ausgaben in den vergangenen 10 Jahren entwickelt?",
      "Wie hoch ist der Anteil der Anträge, der bewilligt wurde?"];
    // Auch mit Rückgang und Einsparung im Beleg bleibt die Jahreszahl dazu belegpflichtig; belegte Jahre gehen.
    const sparen = (frage, satz) => pruefe({ kanal: "kleine_anfrage", text: anfrage([...FRAGEN.slice(0, 4), frage], "Die Fraktion fragt nach.\n"),
      belege: [{ title: "Pflege", excerpt: `Die Fraktion nennt einen Rückgang und eine Einsparung. ${satz}` }], titel: "Pflege", jetzt }).includes(frage);
    for (const frage of ["Wie hoch war die Einsparung im Jahr 2023?", "Wie hoch war der Rückgang im Jahr 2023?"]) {
      assert.equal(sparen(frage, ""), false, frage);
      assert.equal(sparen(frage, "Das betrifft 2023."), true, frage);
    }
    assert.deepEqual(erfunden.filter(k), [], "erfunden, aber durchgelassen");
    assert.deepEqual(richtig.filter(frage => !k(frage)), [], "richtig, aber gesperrt");
    // Bekannte Grenze: Ohne Ziffer erkennt die Prüfung ein erfundenes Ereignis nicht.
    assert.deepEqual(["Welche Folgen hatte die Kürzung der Pflegeförderung?", "Was folgt aus dem Pflegeskandal?"].map(k), [true, true]);
  });
  await fall("Gliederung: Fettung und ein Satz nach der Frage sind erlaubt, ein Datum ist keine Nummer", () => {
    const fett = anfrage(FRAGEN).replace(/^(\d)\. /gmu, "**$1.** "), eigene = [{ title: quelle.title, excerpt: quelle.excerpt }];
    const k = text => pruefe({ kanal: "kleine_anfrage", text, belege: eigene, titel: quelle.title, jetzt });
    assert.equal(k(fett), anfrage(FRAGEN));
    const satz = `${FRAGEN[3]} Bitte nach Ländern aufschlüsseln.`;
    assert.ok(k(anfrage([...FRAGEN.slice(0, 3), satz, FRAGEN[4]])).includes(satz));
    assert.equal(k(anfrage([...FRAGEN.slice(0, 3), `${FRAGEN[3]} Das ist schlecht. Das muss enden.`, FRAGEN[4]])), "", "zwei Sätze danach");
    assert.ok(!k(anfrage([...FRAGEN.slice(0, 3), `${FRAGEN[3]} Es sind 17 Prozent.`, FRAGEN[4]])).includes("17"), "erfundene Zahl danach");
    assert.equal(geht("**1.** Sachstand prüfen.\n**2.** Frist beachten."), true);
    assert.equal(geht("31. März ist Stichtag."), true, "belegtes Datum");
    assert.equal(geht("30. April ist Stichtag."), false, "erfundenes Datum am Zeilenanfang");
    assert.equal(geht("17. Sachstand prüfen."), false, "keine Folge ab 1");
    assert.equal(geht("1. März ist Stichtag."), false, "auch der Monatserste ist ein Datum");
  });
  await fall("Abgeordnetenhaus Berlin: Das Format heißt überall Schriftliche Anfrage, sonst Kleine Anfrage", async () => {
    const berlin = { id: "b", parliamentType: "Landtag", state: "Berlin" };
    const r = await entwurf("kleine_anfrage", anfrage(FRAGEN), berlin);
    assert.deepEqual([r.channel, r.channelLabel, r.text], ["kleine_anfrage", "Schriftliche Anfrage", anfrage(FRAGEN)]);
    assert.ok(auftraege[0].prompt.includes("Kanal: Schriftliche Anfrage") && auftraege[0].prompt.includes('"anfrageform": "Schriftliche Anfrage"'));
    for (const profil of [bund, { id: "c", parliamentType: "Landtag", state: "Brandenburg" }, { id: "e", parliamentType: "Bundestag", state: "Berlin" }]) {
      assert.equal((await entwurf("kleine_anfrage", anfrage(FRAGEN), profil)).channelLabel, "Kleine Anfrage");
      assert.ok(auftraege.at(-1).prompt.includes("Kanal: Kleine Anfrage"));
      const namen = client.namen(profil, anlass);
      assert.ok(namen.includes("Kleine Anfrage") && !namen.includes("Schriftliche Anfrage"));
    }
    const namen = client.namen(berlin, anlass), wahl = client.wahl(berlin, anlass);
    assert.ok(namen.includes("Schriftliche Anfrage") && !namen.includes("Kleine Anfrage"));
    assert.ok(wahl.includes("Schriftliche Anfrage") && !wahl.includes("Kleine Anfrage"));
  });
  await fall("Zu knappe Grundlage ist ein ehrlicher Leerzustand ohne Aufforderung zum Wiederholen", async () => {
    for (const kanal of ["press", "rede", "kleine_anfrage"]) {
      const r = await entwurf(kanal, "");
      assert.deepEqual([r.aiEnabled, r.text, r.fallbackReason], [false, "", "quellenbasis-fehlt"], kanal);
    }
    assert.equal(client.meldung("quellenbasis-fehlt").retry, false);
    assert.equal((await entwurf("press", {})).fallbackReason, "ki-antwort-leer", "eine kaputte Antwort bleibt ein KI-Fehler");
    auftraege.length = 0;
    const ohneText = { ...anlass, primarySource: { ...quelle, excerpt: "" }, sources: [] };
    for (const channel of ["rede", "kleine_anfrage"]) {
      const r = await ai.generateCommunicationDraft({ office: true, decision: ohneText, profile: bund, channel });
      assert.deepEqual([r.fallbackReason, r.text], ["quellenbasis-fehlt", ""]);
    }
    assert.equal(auftraege.length, 0);
  });
  await fall("Kostenbremse, Protokoll und Mandat gelten für beide Formate", async () => {
    for (const channel of ["rede", "kleine_anfrage"]) {
      const text = channel === "rede" ? REDE : anfrage(FRAGEN);
      await entwurf(channel, text, { ...bund, aiBudgetDailyCents: 5 });
      assert.deepEqual({ ...auftraege.at(-1).meta }, { callType: "communicationDraft", politicianId: "mandat-a", office: true });
      assert.equal(budgetfragen.at(-1).id, "mandat-a"); assert.equal(budgetfragen.at(-1).grenzen.dailyBudgetCent, 5);
      const vorher = auftraege.length;
      budget = { allowed: false, reason: "tenant-daily-budget-reached" };
      const r = await entwurf(channel, text);
      assert.deepEqual([r.fallbackReason, r.text, auftraege.length], ["budget-erschoepft", "", vorher]);
      budget = { allowed: true };
      fehler = Object.assign(Error("x"), { code: "LLM_BUDGET_EXHAUSTED", reason: "daily-llm-budget-reached" });
      const spaet = await entwurf(channel, text);
      assert.deepEqual([spaet.fallbackReason, spaet.text], ["budget-erschoepft", ""]);
      fehler = null;
    }
  });
  await fall("Der freie Kommunikationsweg ohne Quellenprüfung kennt beide Formate nicht", async () => {
    for (const channel of ["rede", "kleine_anfrage"]) assert.equal((await entwurf(channel, "Text.", bund, false)).channel, "press");
  });

  const land = { id: "mandat-a", parliamentType: "Landtag", state: "Brandenburg" };
  await fall("Formatwahl: Statement, Rede und Anfrage vorn, Seltenes unter „Weitere Formate“", () => {
    const html = client.wahl(bund, anlass), ids = s => [...s.matchAll(/data-office-create="([^"]+)"/g)].map(m => m[1]);
    const [vorn, hinten] = html.split('<details class="buero-more-formats">');
    assert.deepEqual(ids(vorn), ["presse", "rede", "kleine_anfrage"]);
    assert.deepEqual(ids(hinten), ["buergerbrief", "x", "linkedin", "instagram"]);
    assert.ok(client.formate(land, anlass).includes("kleine_anfrage"));
    for (const p of [{ id: "mandat-a" }, { id: "mandat-a", politicalLevel: "Bund" }, { ...land, state: "" }, { ...bund, politische_ebene: "landtag" }]) {
      const formate = client.formate(p, { ...anlass, bueroAusschuesse: ["Gesundheit"] });
      assert.ok(formate.includes("rede") && !formate.includes("kleine_anfrage") && !formate.includes("anfrage"));
    }
    assert.ok(!/Kurze Rede|Kleine Anfrage/.test(client.varianten(bund, anlass)), "kein Ersatztext unter falschem Namen");
  });
  await fall("Kopieren und Teilen tragen den KI-Hinweis; der Zwischenspeicher bleibt an Format und Profil gebunden", async () => {
    for (const [id, text] of [["rede", REDE], ["kleine_anfrage", anfrage(FRAGEN)]]) for (const geteilt of [true, false]) {
      const r = await client.teilen(bund, anlass, id, text, geteilt);
      assert.deepEqual([...r.aus], [`${text}\n\nMit KI erstellt (Helmut), bitte prüfen.`], id);
      assert.ok(r.html.includes('data-ki-erzeugt="true"') && r.html.includes("Von KI erstellt."));
      assert.equal(r.html.includes("keine formgerechte parlamentarische Anfrage"), id === "kleine_anfrage");
      assert.deepEqual([...r.andere], [id]); assert.equal(r.nachProfilwechsel, false);
    }
  });
  // Sechs Fragen mit je eigener Kennung; die genannten sind wegen einer erfundenen Summe nicht belegt.
  const SECHS = [...FRAGEN, "Welche Ergebnisse liegen vor?"];
  const FALSCH = i => `Wie werden die ${20 + i} Milliarden Euro verteilt?`;
  const sechs = (...unbelegt) => SECHS.map((f, i) => unbelegt.includes(i) ? FALSCH(i) : f);
  const KOPF = "Das Beispielamt stellt 1.200.000 Euro für 400 neue Stadtbäume bereit. Das Programm läuft 3 Jahre.\n";
  const gesperrt = async (grund, text) => {
    const r = await entwurf("kleine_anfrage", text);
    assert.deepEqual([r.aiEnabled, r.text, r.fallbackReason, r.weggelasseneFragen], [false, "", "lokale-formulierungspruefung", undefined], grund);
  };
  await fall("Anfrage: eine unbelegte Frage entfällt, der Rest wird neu nummeriert und einmal bezahlt", async () => {
    for (const weg of [0, 2, 5]) {
      auftraege.length = 0;
      const r = await entwurf("kleine_anfrage", anfrage(sechs(weg)));
      assert.deepEqual([r.aiEnabled, r.text, r.weggelasseneFragen], [true, anfrage(SECHS.filter((_, i) => i !== weg)), 1], `Frage ${weg + 1}`);
      assert.equal(auftraege.length, 1, "kein zusätzlicher KI-Aufruf");
    }
    assert.equal((await entwurf("kleine_anfrage", anfrage(SECHS))).weggelasseneFragen, undefined, "ohne Lücke kein Hinweis");
    const vier = await entwurf("kleine_anfrage", anfrage(sechs(1, 4)));
    assert.deepEqual([vier.text, vier.weggelasseneFragen], [anfrage(SECHS.filter((_, i) => i !== 1 && i !== 4)), 2], "vier bleiben");
    const ausFuenf = await entwurf("kleine_anfrage", anfrage([...FRAGEN.slice(0, 4), FALSCH(4)]));
    assert.equal(ausFuenf.text, anfrage(FRAGEN.slice(0, 4)));
    for (const [grund, falsch] of [["Zitat", "Wie steht der Senat zu „Wir pflanzen in jeder Straße einen Baum“?"],
      ["Datum", "Was geschieht am 31.12.2029?"], ["Jahr zum Ereignis", "Welche Folgen hatte die Kürzung im Jahr 2019?"]])
      assert.equal((await entwurf("kleine_anfrage", anfrage([...SECHS.slice(0, 5), falsch]))).text, anfrage(SECHS.slice(0, 5)), grund);
  });
  await fall("Anfrage: weniger als vier Fragen oder unbelegte Vorbemerkung sperren den ganzen Entwurf", async () => {
    await gesperrt("drei von sechs", anfrage(sechs(0, 2, 4)));
    await gesperrt("alle", anfrage(sechs(0, 1, 2, 3, 4, 5)));
    await gesperrt("zwei von fünf", anfrage(sechs(0, 1).slice(0, 5)));
    const kopf = "Dafür fließen 12 Milliarden Euro.\n";
    await gesperrt("Vorbemerkung", anfrage(SECHS, kopf));
    await gesperrt("Vorbemerkung und eine Frage", anfrage(sechs(2), kopf));
    await gesperrt("Formfehler bleibt Sperre", anfrage([...sechs(2).slice(0, 5), "Das ist schlecht."]));
    await gesperrt("Platzhalter in der unbelegten Frage", anfrage([...SECHS.slice(0, 5), "Wie werden [Betrag] und 17 Prozent verteilt?"]));
    await gesperrt("Zitat über zwei Fragen", anfrage([...SECHS.slice(0, 4), "Was bedeutet „Wir pflanzen in?", "Jeder Straße einen Baum“ genau?"]));
  });
  await fall("Anfrage: Unterfragen gehören zur Frage, Verweise sperren den ganzen Entwurf", async () => {
    const unter = "Welche Angaben liegen vor?\na) Welche Standorte sind betroffen?\nb) Wie werden die 17 Milliarden Euro verteilt?";
    const r = await entwurf("kleine_anfrage", anfrage([SECHS[0], unter, ...SECHS.slice(2)]));
    assert.deepEqual([r.text, r.weggelasseneFragen], [anfrage([SECHS[0], ...SECHS.slice(2)]), 1]);
    assert.ok(!r.text.includes("a) ") && !r.text.includes("Standorte sind betroffen"));
    const gut = "Welche Angaben liegen vor?\na) Welche Standorte sind betroffen?\nb) Welche Stellen prüfen das?";
    assert.equal((await entwurf("kleine_anfrage", anfrage([...sechs(5).slice(0, 2), gut, ...sechs(5).slice(3)]))).text,
      anfrage([...SECHS.slice(0, 2), gut, ...SECHS.slice(3, 5)]));
    for (const verweis of ["Welche Stellen sind an der Umsetzung nach Frage 3 beteiligt?", "Welche Kosten entstehen (siehe Frage 3)?",
      "Wer prüft die Angaben zur Frage Nr. 3?", "Wie wirkt sich die in der vorherigen Frage genannte Summe aus?",
      "Wer trägt die oben genannten Kosten?", "Was folgt aus den Angaben unter Nummer 3?"]) {
      await gesperrt(verweis, anfrage([...sechs(2).slice(0, 5), verweis]));
      assert.equal((await entwurf("kleine_anfrage", anfrage([...SECHS.slice(0, 5), verweis]))).aiEnabled, true, `ohne Lücke bleibt: ${verweis}`);
    }
  });
  await fall("Anfrage: Rückbezüge direkt nach einer weggelassenen Frage entfallen mit, auch als Kette", async () => {
    const mit = (...nach) => [SECHS[0], FALSCH(1), ...nach, ...SECHS.slice(2)];
    const ohne = anfrage([SECHS[0], ...SECHS.slice(2)]);
    for (const bezug of ["Welche Länder waren von dieser Kürzung betroffen?", "Wenn ja, wann soll er starten?",
      "Wer prüft das in der zuvor gestellten Frage Genannte?", "Falls nicht, welche Gründe sprechen dagegen?",
      "Welcher Anteil davon ist bewilligt?", "Wann soll sie beginnen?", "Plant die Bundesregierung, sie auszubauen?",
      "Welche Stellen sind hierzu befragt worden?"]) {
      const r = await entwurf("kleine_anfrage", anfrage(mit(bezug)));
      assert.deepEqual([r.text, r.weggelasseneFragen], [ohne, 2], bezug);
      // Ohne weggelassene Frage davor bleibt dieselbe Frage stehen.
      const ganz = anfrage([SECHS[0], bezug, ...SECHS.slice(2)]);
      assert.equal((await entwurf("kleine_anfrage", ganz)).text, ganz, `ohne Lücke: ${bezug}`);
    }
    const kette = await entwurf("kleine_anfrage", anfrage(mit("Welche Länder sind davon betroffen?", "Wenn ja, seit wann?")));
    assert.deepEqual([kette.text, kette.weggelasseneFragen], [ohne, 3]);
    for (const frei of ["Welche Haltung vertritt diese Bundesregierung?", "Welche Schritte sind in dieser Wahlperiode vorgesehen?",
      "Gibt es weitere Programme?", "Welche Kosten entstehen und wer trägt sie?", "Wie viele Bäume gibt es?"]) {
      const r = await entwurf("kleine_anfrage", anfrage(mit(frei)));
      assert.deepEqual([r.text, r.weggelasseneFragen], [anfrage([SECHS[0], frei, ...SECHS.slice(2)]), 1], frei);
    }
    await gesperrt("Kette unter vier Fragen", anfrage([SECHS[0], FALSCH(1), "Wenn ja, seit wann?", "Wer prüft das dabei?", ...SECHS.slice(2, 4)]));
  });
  await fall("Anfrage in Berlin: gekürzter Entwurf mit Hinweis; Zwischenspeicher und Anzeige tragen genau diesen Text", async () => {
    const berlin = { id: "mandat-a", parliamentType: "Landtag", state: "Berlin" };
    const r = await entwurf("kleine_anfrage", anfrage(sechs(3)), berlin);
    const erwartet = anfrage(SECHS.filter((_, i) => i !== 3));
    assert.deepEqual([r.channelLabel, r.text, r.weggelasseneFragen], ["Schriftliche Anfrage", erwartet, 1]);
    const hinweis = '<p class="buero-detail-linecheck">Fragen ohne Beleg wurden weggelassen.</p>';
    const mit = await client.erzeugen(berlin, anlass, "kleine_anfrage", { ...r, bueroQuellenbindung: anlass.bueroQuellenbindung });
    assert.equal(mit.gespeichert, erwartet); assert.ok(mit.html.includes(hinweis));
    const ohne = await client.erzeugen(berlin, anlass, "kleine_anfrage",
      { aiEnabled: true, text: erwartet, bueroQuellenbindung: anlass.bueroQuellenbindung });
    assert.equal(ohne.gespeichert, erwartet); assert.ok(!ohne.html.includes("weggelassen"));
  });
  if (process.argv.includes("--anweisungen")) for (const channel of ["rede", "kleine_anfrage"]) {
    await entwurf(channel, channel === "rede" ? REDE : anfrage(FRAGEN)); console.log(`\n=== ${channel}\n${auftraege.at(-1).prompt}`);
  }
  console.log(`${n} von 21 bestanden`);
})();
