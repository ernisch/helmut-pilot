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
    wahl: (p, d) => { profile = p; activePoliticianId = p.id; officeTopicPool = [d]; currentView = "office"; officeDraftsGenerating = false;
      officeFormatTarget = { profileId: p.id, id: d.id, knowledgeObjectId: d.knowledgeObjectId, vorgangId: d.vorgangId, decisionSnapshot: d };
      return renderOfficeFormatSheet(); },
    meldung: grund => officeDraftFailure(grund),
    varianten: (p, d) => { profile = p; return renderCommunicationVariants(d); },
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
  await fall("Erfundene Zahlen und Zitate erreichen in keinem Format das Büro", async () => {
    for (const kanal of ["press", "committee_question", "citizen_dialogue", "internal_line", "rede"]) {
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
  if (process.argv.includes("--anweisungen")) for (const channel of ["rede", "kleine_anfrage"]) {
    await entwurf(channel, channel === "rede" ? REDE : anfrage(FRAGEN)); console.log(`\n=== ${channel}\n${auftraege.at(-1).prompt}`);
  }
  console.log(`${n} von 10 bestanden`);
})();
