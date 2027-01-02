"use strict";

// Regierung oder Opposition aus der Bundestagsfraktion. Nur erfundene Mandate, kein Netz, keine echte KI.
const A = require("node:assert/strict");
const { test } = require("node:test");
const { regierungsrolle, BUNDESTAG } = require("../lib/helmut/regierungsrolle");
const ai = require("../lib/helmut/ai"), Q = require("../lib/helmut/lage-textqualitaet");
const { hashProfil } = require("../lib/helmut/lage-profilbezug"), { profilHash } = require("../lib/helmut/briefing-speicher");

const JETZT = new Date("2027-01-02T08:00:00Z");
const mandat = (party, faction = party, mehr = {}) => ({ id: "synthetisch-rolle", fullName: "Erfundenes Mandat", parliamentType: "Bundestag",
  party, faction, state: "Berlin", committees: ["Finanzausschuss"], focusTopics: ["Steuern"], ...mehr });
const vorgaenge = [{ vorgang_id: "vg-steuer", quellenbelege: [{ quelle_id: "q-" + "a".repeat(20), titel: "Steuerreform", auszug: "Der Bundestag berät die Steuerreform.", url: "https://www.bundestag.de/x" }] }];
const lageauftrag = p => ai.buildLageBriefingPrompt(vorgaenge, p, { briefingDatum: "2027-01-02T08:00:00.000Z" });

test("Fraktion ergibt die Rolle in allen üblichen Schreibweisen", () => {
  for (const [soll, namen] of Object.entries({
    regierung: ["CDU/CSU", "CDU/CSU-Fraktion", "CDU/CSU-Bundestagsfraktion", "Fraktion der CDU/CSU", "Unionsfraktion", "CDU und CSU", "CDU", "CSU", "SPD", "SPD-Fraktion",
      "SPD-Bundestagsfraktion", "Fraktion der SPD", "Sozialdemokratische Partei Deutschlands"],
    opposition: ["Bündnis 90/Die Grünen", "BÜNDNIS 90/DIE GRÜNEN", "Fraktion BÜNDNIS 90/DIE GRÜNEN", "Bundestagsfraktion Bündnis 90/Die Grünen", "Bündnis90/Die Grünen", "B90/Grüne",
      "Grüne", "Die Grünen", "Die Linke", "Linke", "Fraktion Die Linke", "Linksfraktion", "AfD", "AfD-Fraktion", "Alternative für Deutschland"]
  })) for (const name of namen) A.equal(regierungsrolle(mandat("", name), JETZT), soll, name);
  A.equal(regierungsrolle(mandat("CSU", "CDU/CSU"), JETZT), "regierung");
  A.equal(regierungsrolle({ politische_ebene: "bundestag", partei: "SPD", fraktion: "SPD" }, JETZT), "regierung");
});

test("Ausdrückliche Angabe gewinnt, Unklares bleibt neutral", () => {
  A.equal(regierungsrolle(mandat("SPD", "SPD", { governmentRole: "opposition" }), JETZT), "opposition");
  A.equal(regierungsrolle(mandat("SPD", "SPD", { governmentRole: "unbekannt" }), JETZT), null);
  A.equal(regierungsrolle(mandat("SPD", "SPD", { parliamentType: "Landtag", governmentRole: "Regierung" }), JETZT), "regierung");
  for (const [grund, p] of Object.entries({
    Landtag: mandat("SPD", "SPD", { parliamentType: "Landtag" }),
    "Ebene nur aus dem Vorgabewert": mandat("SPD", "SPD", { parliamentType: "", politicalLevel: "Bund" }),
    fraktionslos: mandat("SPD", "fraktionslos"), "ohne Fraktion": mandat("SPD", ""), "nicht im Bundestag": mandat("FDP"), unbekannt: mandat("Testpartei", "Testfraktion"),
    "Partei und Fraktion widersprechen sich": mandat("SPD", "Bündnis 90/Die Grünen"),
    "zwei Koalitionsfraktionen": mandat("SPD", "CDU/CSU"), "zwei Fraktionsfelder": mandat("SPD", "SPD", { fraktion: "Die Linke" }), leer: {}
  })) A.equal(regierungsrolle(p, JETZT), null, grund);
  A.equal(regierungsrolle(null, JETZT), null);
});

test("Die Tabelle gilt ab dem Amtsantritt und ist belegt", () => {
  A.equal(regierungsrolle(mandat("SPD"), new Date("2025-05-05T21:59:00Z")), null);
  A.equal(regierungsrolle(mandat("SPD"), new Date("2025-05-05T22:00:00Z")), "regierung", "Berliner Kalendertag");
  for (const s of BUNDESTAG) {
    A.match(s.quelle, /^https:\/\/www\.bundestag\.de\//);
    A.equal(new Set([...s.regierung, ...s.opposition]).size, s.regierung.length + s.opposition.length);
  }
});

test("Aufträge an die KI unterscheiden Regierung und Opposition", () => {
  const regierung = mandat("SPD"), opposition = mandat("Bündnis 90/Die Grünen");
  A.match(lageauftrag(regierung), /"regierungsrolle":"regierung"/);
  A.match(lageauftrag(opposition), /"regierungsrolle":"opposition"/);
  A.match(ai.communicationRoleLine(regierung), /Regierungslogik/);
  A.match(ai.communicationRoleLine(opposition), /Oppositionslogik/);
  A.match(ai.briefingRoleLine(opposition), /Oppositions-Referent/);
  A.equal(ai.publicProfile(regierung).governmentRole, "regierung");
  A.equal(ai.publicProfile(opposition).governmentRole, "opposition");
});

test("Ohne klare Rolle bleibt der Auftrag zeichengleich", () => {
  const neutral = mandat("SPD", "fraktionslos");
  A.match(lageauftrag(neutral), /"regierungsrolle":null/);
  A.equal(Object.hasOwn(ai.publicProfile(neutral), "governmentRole"), false);
  A.equal(ai.communicationRoleLine(neutral), ai.communicationRoleLine({}));
  A.equal(ai.briefingRoleLine(neutral), ai.briefingRoleLine({}));
  // Eine ausdrückliche Angabe steht unverändert im Auftrag, auch in ihrer Schreibweise.
  A.match(lageauftrag(mandat("SPD", "SPD", { governmentRole: "Regierung" })), /"regierungsrolle":"Regierung"/);
});

test("Gespeicherte Ausgaben bleiben gültig, ein Fraktionswechsel erneuert sie", () => {
  const spd = mandat("SPD"), gruen = mandat("Bündnis 90/Die Grünen");
  // Diese Felder bilden Profil-Hash und Bindungsauswahl. Die abgeleitete Rolle darf dort nicht erscheinen, sonst entsteht jede Lage am Tag der Auslieferung neu.
  A.equal(Q.profilKontext(spd).regierungsrolle, null);
  A.equal(Q.modellProfilKontext(spd).regierungsrolle, null);
  A(!Q.mandatsbezugAuswahl(spd).some(b => b.feld === "regierungsrolle"));
  A(!Q.externeMandatsbezugAuswahl(spd).some(b => b.feld === "regierungsrolle"));
  A.equal(hashProfil(spd), "7c275cdebfbd185a5a60b4e57704a5023a6f6550b2c86a52608677d5514c62d6");
  A.equal(profilHash(spd), "469721e3e3d39402bbb25cdb7e06e13a95268e40881765134719b5fc400e2247");
  A.notEqual(hashProfil(spd), hashProfil(gruen));
  A.notEqual(profilHash(spd), profilHash(gruen));
  A.equal(regierungsrolle({ ...spd, party: gruen.party, faction: gruen.faction }, JETZT), "opposition");
  // Nennt die KI die Rolle aus dem Auftrag trotzdem als Bezug, verwirft das nicht die ganze Lage. Eine falsche Rolle schon.
  A.equal(Q.mandatsbezugGueltig({ feld: "regierungsrolle", wert: "regierung" }, spd), true);
  A.equal(Q.mandatsbezugGueltig({ feld: "regierungsrolle", wert: "opposition" }, spd), false);
});

test("Der Ersatztext der App legt keinem Mandat eine sozialpolitische Position in den Mund", () => {
  const quelltext = require("node:fs").readFileSync(require("node:path").join(__dirname, "../client.js"), "utf8");
  const funktion = /\nfunction channelFallbackStatement\([\s\S]*?\n\}\n/.exec(quelltext)[0];
  A.match(funktion, /citizen_dialogue[\s\S]*linkedin/);
  A.doesNotMatch(funktion, /gute[rn]? Arbeit|Arbeitsbedingungen|soziale[rn]? Sicherheit|faire[rn]? Chancen/);
});

test("Fragen zur Aufgabe nennen den Ausschuss des Mandats, ohne Ausschuss bleiben sie neutral", () => {
  const quelltext = require("node:fs").readFileSync(require("node:path").join(__dirname, "../client.js"), "utf8");
  const funktion = /\nfunction taskBriefQuestions\([\s\S]*?\n\}\n/.exec(quelltext)[0];
  const fragen = (profile, title) => new Function("profile", `${funktion}; return taskBriefQuestions(${JSON.stringify({ title })});`)(profile).join(" ");
  for (const title of ["Wohngeld", "Arbeitszeit"]) {
    A.match(fragen({ committees: ["Finanzen"] }, title), /Ihrem Ausschuss \(Finanzen\)/);
    A.match(fragen({}, title), /Linie passt zu Ihrem Mandat/);
    A.doesNotMatch(fragen({ committees: ["Finanzen"] }, title), /Arbeit und Soziales/);
  }
});
