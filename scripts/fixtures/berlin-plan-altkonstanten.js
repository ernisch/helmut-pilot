"use strict";

// Eingefrorene Eckwerte des Berliner Aktivierungsplans vom 26.07.2026 (Stand 08.12.2026). Der Plan selbst ist mit
// Abbauplan Schritt E entfallen. Gate-Tests brauchen weiterhin dieselben Wege und Pakete. Kein Produktcode liest das.
require("./abbau-e-altbestand").landeswegeImKandidatenstand();
const { buildLandesmodulSeed } = require("../../lib/helmut/quellenarchitektur/seeds/landesmodule-quellen");

const BASISPAKET_ID = "pkg-berlin-basis", BASISPAKET_KEY = "berlin-basis", PARTEIPAKET_ID = "pkg-die-linke-berlin";
const AKTIVIERUNGSSET = Object.freeze(["rp-be-landesregierung", "rp-be-regionale_leitmedien", "rp-rbb24-politik"]);
const STUFEN = Object.freeze({ 1: ["rp-be-regionale_leitmedien", "rp-rbb24-politik"], 2: ["rp-be-landesregierung"] });
const UMHAENGUNG = Object.freeze({ wege: Object.freeze(["rp-be-partei_pilot", "rp-be-fraktion_pilot", "rp-be-person_pilot"]) });

function berlinWegeAusSeed() {
  const seed = buildLandesmodulSeed();
  const ids = new Set(seed.packagePaths.filter(pp => [BASISPAKET_ID, PARTEIPAKET_ID].includes(pp.package_id))
    .map(pp => pp.retrieval_path_id));
  return seed.retrievalPaths.filter(p => ids.has(p.id))
    .map(p => ({ id: p.id, legacy_source_id: p.legacy_source_id, aktiviert: AKTIVIERUNGSSET.includes(p.id) }))
    .sort((a, b) => a.id.localeCompare(b.id));
}
const stufenWege = nummer => [...(STUFEN[nummer] || [])].sort();
function telemetrieQuellen(wegIds) {
  const nachId = new Map(berlinWegeAusSeed().map(w => [w.id, w.legacy_source_id]));
  return wegIds.map(id => nachId.get(id) || id).sort();
}

module.exports = { BASISPAKET_ID, BASISPAKET_KEY, PARTEIPAKET_ID, AKTIVIERUNGSSET, UMHAENGUNG,
  berlinWegeAusSeed, stufenWege, telemetrieQuellen };
