"use strict";

// Regierung oder Opposition? Eine ausdrückliche Angabe im Profil gewinnt immer. Fehlt sie, ergibt sich die Rolle
// eines Bundestagsmandats aus seiner Fraktion. Sonst bleibt sie offen (null), nie geraten.
// Die Rolle wird nur gelesen, nie ins Profil geschrieben, und gehört nicht zum Profil-Hash (lage-textqualitaet.js):
// Die Fraktion steht dort schon, und gespeicherte Ausgaben desselben Tages bleiben gültig.
const { normalizeParty } = require("./matching");

// Zu pflegen bei Regierungswechsel, Koalitionsbruch oder neuer Wahlperiode: alten Eintrag mit `bis` schließen, neuen anfügen.
// Beleg: Der Bundestag wählte den Bundeskanzler am 06.05.2025 auf gemeinsamen Vorschlag von CDU/CSU und SPD, am selben Tag
// wurde das Kabinett vereidigt. Die übrigen drei Fraktionen der 21. Wahlperiode tragen die Regierung nicht.
const BUNDESTAG = Object.freeze([
  Object.freeze({ wahlperiode: 21, ab: "2025-05-06", bis: null,
    regierung: Object.freeze(["union", "spd"]), opposition: Object.freeze(["afd", "gruene", "linke"]),
    quelle: "https://www.bundestag.de/dokumente/textarchiv/2025/kw19-de-kanzlerwahl-1062470" })
]);

const WEITERE_NAMEN = { cdu: "union", csu: "union", unionsfraktion: "union", "cdu-und-csu": "union", "christlich-demokratische-union": "union",
  "christlich-soziale-union": "union", "sozialdemokratische-partei-deutschlands": "spd", "buendnis90-die-gruenen": "gruene",
  "buendnis-90-gruene": "gruene", "buendnis-90-die-gruene": "gruene", "b90-gruene": "gruene", linkspartei: "linke" };
function fraktion(wert) {
  const name = normalizeParty(wert);
  return WEITERE_NAMEN[name] || name;
}

function regierungsrolle(profile, jetzt = new Date()) {
  const p = profile || {};
  const angabe = [p.governmentRole, p.regierungsrolle].map(v => String(v || "").trim().toLowerCase()).find(Boolean);
  if (angabe) return ["regierung", "opposition"].includes(angabe) ? angabe : null;
  // Die allgemeine Ebene „Bund“ ist auch Vorgabewert leerer Profile und belegt kein Bundestagsmandat.
  if (require("./config").parliamentTypeOf({ parliamentType: p.parliamentType, politische_ebene: p.politische_ebene }) !== "Bundestag") return null;
  const fraktionen = [p.faction, p.fraktion].map(fraktion).filter(Boolean);
  // Nennt das Profil zwei verschiedene Fraktionen oder eine andere Partei, ist die Rolle unklar.
  if (!fraktionen.length || new Set([...fraktionen, ...[p.party, p.partei].map(fraktion).filter(Boolean)]).size !== 1) return null;
  const tag = require("./briefing-frische").berlinTagKey(jetzt);
  const stand = BUNDESTAG.find(s => tag >= s.ab && (!s.bis || tag <= s.bis));
  return ["regierung", "opposition"].find(rolle => stand?.[rolle].includes(fraktionen[0])) || null;
}

module.exports = { BUNDESTAG, regierungsrolle };
