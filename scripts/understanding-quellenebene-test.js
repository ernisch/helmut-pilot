"use strict";

// Punkt 3 (01.12.2026): Der amtliche Bundestags-Ausschuss-Feed `bt-fach-*-rss`
// belegt seinen Ausschuss und die Entscheidungsebene 'bund' deterministisch —
// auch wenn Titel/Auszug den Ausschuss nicht woertlich nennen. Nie geraten:
// nur die belegte Zuordnung Quelle -> Ausschuss aus dem Seed.
const A = require("node:assert/strict");
const F = require("../lib/helmut/quellenarchitektur/seeds/fach-parteiquellen");
const U = require("../lib/helmut/understanding");
let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`PASS ${name}`); }

test("ebeneAusQuelle: bt-fach-Feed belegt 'bund'", () => {
  A.equal(F.ebeneAusQuelle("bt-fach-arbeit-soziales-rss"), "bund");
  A.equal(F.ebeneAusQuelle("fach-dlf-rss"), null);
  A.equal(F.ebeneAusQuelle(null), null);
  A.equal(F.ebeneAusQuelle("bt-fach-unbekannt-rss"), "bund"); // Muster zaehlt, Key wird separat aufgeloest
});

test("ausschussNameAusQuelle: loest nur bekannte Ausschuss-Keys auf", () => {
  const name = F.ausschussNameAusQuelle("bt-fach-arbeit-soziales-rss");
  A.ok(typeof name === "string" && name.length > 0, name);
  A.equal(F.ausschussNameAusQuelle("fach-dlf-rss"), null);
  A.equal(F.ausschussNameAusQuelle("bt-fach-gibt-es-nicht-rss"), null);
});

const aiResult = {
  was_ist_passiert: "A", warum_wichtig: "B", wer_ist_betroffen: "C", handlungsempfehlung: "D",
  confidence_score: 60
};

test("Ausschuss-Feed belegt Ausschuss + Ebene 'bund' deterministisch", () => {
  const name = F.ausschussNameAusQuelle("bt-fach-arbeit-soziales-rss");
  const ko = U.assembleKnowledgeObject(aiResult,
    { documents: [{ id: "rd-bt", source_id: "bt-fach-arbeit-soziales-rss", title: "TOP 1", summary: "Tagesordnung." }] },
    "vg-test");
  A.ok((ko.ausschuesse || []).includes(name), JSON.stringify(ko.ausschuesse));
  A.equal(ko.decision_level, "bund");
  A.equal(ko.political_level, "bund");
});

test("Fremde Quelle belegt keinen Ausschuss und bleibt ehrlich 'unknown'", () => {
  const ko = U.assembleKnowledgeObject(aiResult,
    { documents: [{ id: "rd-x", source_id: "fach-dlf-rss", title: "Medienbericht." }] },
    "vg-x");
  A.equal((ko.ausschuesse || []).length, 0, JSON.stringify(ko.ausschuesse));
  A.equal(ko.decision_level, "unknown");
});

console.log(`\n${passed} PASS — Quellenebene bleibt deterministisch und belegt.`);
