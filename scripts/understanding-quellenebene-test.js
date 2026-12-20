"use strict";

// Ein Bundestagsfeed belegt die parlamentarische Herkunft. Die Beteiligung
// eines Ausschusses braucht den Beleg zum konkreten Dokument.
const A = require("node:assert/strict");
const F = require("../lib/helmut/quellenarchitektur/seeds/fach-parteiquellen");
const U = require("../lib/helmut/understanding");
let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`PASS ${name}`); }

test("ebeneAusQuelle: bt-fach-Feed belegt 'bund'", () => {
  A.equal(F.ebeneAusQuelle("bt-fach-arbeit-soziales-rss"), "bund");
  A.equal(F.ebeneAusQuelle("fach-dlf-rss"), null);
  A.equal(F.ebeneAusQuelle(null), null);
  A.equal(F.ebeneAusQuelle("bt-fach-unbekannt-rss"), "bund"); // Der bestehende Herkunftspräfix zählt.
});

const aiResult = {
  was_ist_passiert: "A", warum_wichtig: "B", wer_ist_betroffen: "C", handlungsempfehlung: "D",
  confidence_score: 60
};

test("Fachfeed darf einem fremden Plenarvorgang weder seinen Ausschuss noch sein Fach zuweisen", () => {
  const cluster = { documents: [{ id: "rd-bt", source_id: "bt-fach-gesundheit-rss",
    title: "Plenardebatte zum Mietrecht",
    summary: "Der Bundestag beriet im Plenum mehrere Vorhaben zur Regulierung von Mieten." }] };
  const antwort = { ...aiResult, headline: cluster.documents[0].title,
    was_ist_passiert: cluster.documents[0].summary, ausschuesse: [] };
  const prompt = U.buildUnderstandingPrompt(cluster);
  const ko = U.assembleKnowledgeObject(antwort, cluster, "vg-mietrecht", { prompt });
  A.deepEqual(ko.ausschuesse, []);
  A.ok(!(ko.policy_field || []).includes("Gesundheit"));
  A.equal(ko.was_ist_passiert, antwort.was_ist_passiert);
  A.equal(ko.decision_level, "bund");
  A.equal(ko.political_level, "bund");
});

test("Im Original belegte Ausschussbeteiligung bleibt auch im fachfremden Feed erhalten", () => {
  const name = "Ausschuss für Arbeit und Soziales";
  const cluster = { documents: [{ id: "rd-einzel", source_id: "bt-fach-gesundheit-rss",
    title: "Überweisung eines Rentenberichts",
    summary: `Der Bundestag überwies den Bericht federführend an den ${name}.` }] };
  const antwort = { ...aiResult, headline: cluster.documents[0].title,
    was_ist_passiert: cluster.documents[0].summary, ausschuesse: [name] };
  const prompt = U.buildUnderstandingPrompt(cluster);
  const ko = U.assembleKnowledgeObject(antwort, cluster, "vg-rentenbericht", { prompt });
  A.deepEqual(ko.ausschuesse, [name]);
  A.ok((ko.policy_field || []).includes("Arbeit und Soziales"));
  const unbelegt = { ...antwort, ausschuesse: ["Ausschuss für Gesundheit"] };
  A.ok(U.validateUnderstandingResult(ko, unbelegt, prompt).sichereFehler.includes("quellenbeleg-ausschuesse"));
});

test("Fremde Quelle belegt keinen Ausschuss und bleibt ehrlich 'unknown'", () => {
  const ko = U.assembleKnowledgeObject(aiResult,
    { documents: [{ id: "rd-x", source_id: "fach-dlf-rss", title: "Medienbericht." }] },
    "vg-x");
  A.equal((ko.ausschuesse || []).length, 0, JSON.stringify(ko.ausschuesse));
  A.equal(ko.decision_level, "unknown");
});

console.log(`\n${passed} PASS — Quellenebene bleibt deterministisch und belegt.`);
