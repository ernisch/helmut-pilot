"use strict";

// Punkt 3 (01.12.2026): Ein ECHTER Fraktions-/Partei-Pressemitteilungs-DIREKTFED belegt
// seine Partei deterministisch als Eigenaussage (Betreiberfreigabe 01.12.2026, eng
// begrenzte Ausnahme analog #1454). NUR echte Direktfeeds — NIE Google-News-Suchwege
// (fraction-*, die-linke, partei-*-originalsuche) oder Medien. Nie geraten.
const A = require("node:assert/strict");
const F = require("../lib/helmut/quellenarchitektur/seeds/fach-parteiquellen");
const U = require("../lib/helmut/understanding");
let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`PASS ${name}`); }

test("parteiAusPmDirektquelle: echte PM-Direktfeeds belegen die Partei", () => {
  A.equal(F.parteiAusPmDirektquelle("linksfraktion"), "Die Linke");
  A.equal(F.parteiAusPmDirektquelle("partei-cdu-direkt-rss"), "CDU");
  A.equal(F.parteiAusPmDirektquelle("partei-csu-direkt-rss"), "CSU");
  A.equal(F.parteiAusPmDirektquelle("partei-spd-direkt-rss"), "SPD");
  A.equal(F.parteiAusPmDirektquelle("partei-fdp-direkt-rss"), "FDP");
});

test("parteiAusPmDirektquelle: Suchwege und Medien belegen KEINE Partei", () => {
  A.equal(F.parteiAusPmDirektquelle("fraction-linke"), null);        // Google-News-Suchweg
  A.equal(F.parteiAusPmDirektquelle("fraction-spd"), null);
  A.equal(F.parteiAusPmDirektquelle("die-linke"), null);            // Suchweg site:die-linke.de
  A.equal(F.parteiAusPmDirektquelle("partei-linke-originalsuche"), null); // Suchweg
  A.equal(F.parteiAusPmDirektquelle("bt-fach-arbeit-soziales-rss"), null); // Ausschuss-Feed
  A.equal(F.parteiAusPmDirektquelle("news-spiegel"), null);         // Medium
  A.equal(F.parteiAusPmDirektquelle(null), null);
  A.equal(F.parteiAusPmDirektquelle(""), null);
});

const aiResult = {
  was_ist_passiert: "A", warum_wichtig: "B", wer_ist_betroffen: "C", handlungsempfehlung: "D",
  confidence_score: 60
};

test("Fraktions-PM-Direktfeed belegt die Partei als parteien", () => {
  const ko = U.assembleKnowledgeObject(aiResult,
    { documents: [{ id: "rd-lf", source_id: "linksfraktion", title: "Rentenkompromiss", summary: "Die Fraktion kritisiert den Kompromiss." }] },
    "vg-lf");
  A.ok((ko.parteien || []).includes("Die Linke"), JSON.stringify(ko.parteien));
});

test("Partei-PM-Direktfeed (CDU) belegt die Partei; AI-Liste bleibt erhalten", () => {
  const ko = U.assembleKnowledgeObject({ ...aiResult, parteien: ["SPD"] },
    { documents: [{ id: "rd-cdu", source_id: "partei-cdu-direkt-rss", title: "Position", summary: "Die CDU fordert." }] },
    "vg-cdu");
  A.ok((ko.parteien || []).includes("CDU"), JSON.stringify(ko.parteien));
  A.ok((ko.parteien || []).includes("SPD"), JSON.stringify(ko.parteien)); // KI-Wert nicht ueberschrieben
});

test("Google-News-Suchweg belegt KEINE Partei (nur Erwaehnung, keine Eigenaussage)", () => {
  const ko = U.assembleKnowledgeObject(aiResult,
    { documents: [{ id: "rd-fl", source_id: "fraction-linke", title: "Medienbericht", summary: "Ein Bericht erwaehnt die Linke." }] },
    "vg-fl");
  A.equal((ko.parteien || []).length, 0, JSON.stringify(ko.parteien));
});

test("Medium belegt KEINE Partei", () => {
  const ko = U.assembleKnowledgeObject(aiResult,
    { documents: [{ id: "rd-sp", source_id: "news-spiegel", title: "Analyse", summary: "Ein Bericht." }] },
    "vg-sp");
  A.equal((ko.parteien || []).length, 0, JSON.stringify(ko.parteien));
});

test("Mehrere Quellen: nur der Direktfeed belegt die Partei, keine Doppelung", () => {
  const ko = U.assembleKnowledgeObject(aiResult,
    { documents: [
      { id: "rd-lf", source_id: "linksfraktion", title: "PM", summary: "Die Fraktion." },
      { id: "rd-sp", source_id: "news-spiegel", title: "Analyse", summary: "Ein Bericht." }
    ] },
    "vg-mix");
  A.deepEqual(ko.parteien, ["Die Linke"]);
});

console.log(`\n${passed} PASS — Parteiquellenbeleg bleibt deterministisch und belegt.`);
