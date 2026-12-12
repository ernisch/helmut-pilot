"use strict";

const assert = require("node:assert/strict");
const { PACKAGE_DEFINITIONS, packageKeysForSource } = require("../lib/helmut/quellenarchitektur/seeds/packages");
const { computeGlobalActivation, regionalerProfilbezug, resolveProfilePackages } = require("../lib/helmut/quellenarchitektur/profile-packages");

const bund = { id: "regional-bund", parliamentType: "Bundestag", wahlperiode: 21, party: "SPD", fullName: "Fiktives Regionalmandat", focusTopics: ["Wohnen"] };
const berlin = { id: "regional-be", politische_ebene: "landtag", bundesland: "BE", wahlperiode: 20, partei: "CDU", fullName: "Fiktives Berliner Regionalmandat", focusTopics: ["Wohnen"] };
const brandenburg = { id: "regional-bb", parliamentType: "Landtag", state: "Brandenburg", wahlperiode: 8, party: "SPD", fullName: "Fiktives Brandenburger Regionalmandat", focusTopics: ["Wohnen"] };

for (const [staat, wahlkreis, nummer, landnummer] of [
  ["Bayern", "Aschaffenburg", 246, 9], ["Schleswig-Holstein", "Pinneberg", 7, 1],
  ["Niedersachsen", "Lüchow-Dannenberg – Lüneburg", 37, 3], ["Sachsen", "Leipzig I", 151, 14],
  ["Berlin", "Berlin-Mitte", 74, 11], ["Brandenburg", "WK 061", 61, 12]
]) {
  const resolved = resolveProfilePackages({ ...bund, state: staat, constituency: wahlkreis });
  const { regional } = resolved.diagnostics;
  assert.equal(regional.status, "wahlkreis_belegt");
  assert.equal(regional.wahlkreis.nummer, nummer);
  assert.equal(regional.originale[0].originalUrl, `https://bundeswahlleiterin.de/bundestagswahlen/2025/wahlkreiseinteilung/bund-99/land-${landnummer}/wahlkreis-${nummer}.html`);
  assert.deepEqual(resolved.required, ["bund-basis"]);
}

const mitte = resolveProfilePackages({ ...berlin, wahlkreis: "Mitte 7" });
assert.deepEqual(mitte.diagnostics.regional.wahlkreis, { nummer: 7, name: "Mitte 7", bezirk: "Mitte", kennung: "0107" });
assert(mitte.diagnostics.regional.suchbegriffe.includes("Berlin-Mitte"));
assert.deepEqual(mitte.diagnostics.regional.originale.map(o => o.art), ["wahlgebiet", "offener-datensatz", "wahlkreis", "bezirksdaten"]);
assert.equal(mitte.diagnostics.regional.originale[2].originalUrl, "https://www.wahlen-berlin.de/wahlen/BE2026/Afspraes/AGH/ergebnisse_wahlkreis_0107.html");
assert.equal(mitte.diagnostics.regional.originale[3].originalUrl, "https://www.sitzungsdienst-mitte.de/oi/oparl/1.0/system.asp");
assert.equal(mitte.diagnostics.regional.originale[3].lizenz, "https://creativecommons.org/licenses/by/3.0/de/");
assert.deepEqual(regionalerProfilbezug({ ...berlin, wahlkreis: "WK 0107: Mitte 7" }).wahlkreis, mitte.diagnostics.regional.wahlkreis);
assert.equal(regionalerProfilbezug({ ...berlin, wahlkreis: "Treptow-Köpenick 7" }).wahlkreis.kennung, "0907");
assert.deepEqual(regionalerProfilbezug({ ...berlin, wahlkreis: "Marzahn-Hellersdorf 5" }).originale.map(o => o.art), ["wahlgebiet", "offener-datensatz", "wahlkreis"]);
assert(mitte.optional.includes("regional-berlin"));
assert(mitte.optionalMissing.includes("regionalpaket:berlin"));
assert(!mitte.optional.includes("regional-brandenburg"));

const potsdam = resolveProfilePackages({ ...brandenburg, constituency: "Potsdam I" });
assert.equal(potsdam.diagnostics.regional.wahlkreis.nummer, 21);
assert.equal(potsdam.diagnostics.regional.originale[0].herausgeber, "Landeswahlleiter Brandenburg");
assert.equal(potsdam.diagnostics.regional.originale[0].wahlperiode, 8);
assert.equal(potsdam.diagnostics.regional.originale[1].originalUrl, "https://wahlergebnisse.brandenburg.de/12/500/20240922/landtagswahl_land/ergebnisse_wahlkreis_21.html");
assert(potsdam.optional.includes("regional-brandenburg"));
assert(potsdam.optionalMissing.includes("regionalpaket:brandenburg"));
assert(!potsdam.optional.includes("regional-berlin"));

const wahlkreiseBrandenburg = [];
for (let nummer = 1; nummer <= 44; nummer++) {
  const { wahlkreis } = regionalerProfilbezug({ ...brandenburg, constituency: `WK ${nummer}` });
  assert.equal(wahlkreis.nummer, nummer);
  assert.ok(wahlkreis.name, `Amtlicher Name für Wahlkreis ${nummer}`);
  assert.deepEqual(regionalerProfilbezug({ ...brandenburg, constituency: wahlkreis.name }).wahlkreis, wahlkreis);
  wahlkreiseBrandenburg.push(wahlkreis.name);
}
assert.equal(new Set(wahlkreiseBrandenburg).size, 44);
const havelI = regionalerProfilbezug({ ...brandenburg, constituency: "Brandenburg an der Havel I/Potsdam-Mittelmark I" });
assert.equal(havelI.wahlkreis.nummer, 16);
assert(havelI.originale.some(o => o.originalUrl.endsWith("/ergebnisse_wahlkreis_16.html")));
const havelII = regionalerProfilbezug({ ...brandenburg, constituency: "Brandenburg an der Havel II" });
assert.equal(havelII.wahlkreis.nummer, 17);
assert(havelII.originale.some(o => o.originalUrl.endsWith("/ergebnisse_wahlkreis_17.html")));
assert.equal(regionalerProfilbezug({ ...brandenburg, constituency: "Brandenburg an der Havel" }).status, "wahlkreis_offen");

const liste = regionalerProfilbezug({ ...berlin, listenmandat: true, constituency: "Mitte 7", location: "Mitte",
  regionalInterests: ["Pankow", "Niedersachsen"], regionNote: "Pankow" });
assert.equal(liste.status, "listenregion");
assert.equal(liste.wahlkreis, null);
assert.deepEqual(liste.suchbegriffe, ["Pankow", "Berlin"]);
assert.deepEqual(liste.originale.filter(o => o.art === "bezirksdaten").map(o => o.bezirk), ["Pankow"]);
const listWithoutRegion = regionalerProfilbezug({ ...bund, state: "Sachsen", constituency: "Leipzig I", profil_extras: { listenmandat: true } });
assert.equal(listWithoutRegion.status, "liste_land");
assert.equal(listWithoutRegion.wahlkreis, null);
assert.deepEqual(listWithoutRegion.suchbegriffe, ["Sachsen"]);
const listWithStateOnly = regionalerProfilbezug({ ...brandenburg, listenmandat: true, regionalInterests: ["Brandenburg"] });
assert.equal(listWithStateOnly.status, "liste_land");
assert.deepEqual(listWithStateOnly.suchbegriffe, ["Brandenburg"]);
assert(resolveProfilePackages({ ...bund, constituency: "Salzgitter" }).optional.includes("regional-niedersachsen"));
assert(!resolveProfilePackages({ ...bund, constituency: "Salzgitterstraße" }).optional.includes("regional-niedersachsen"));
assert(!resolveProfilePackages({ ...bund, constituency: "Salzgitter", listenmandat: true }).optional.includes("regional-niedersachsen"));

for (const profil of [
  { ...berlin, wahlkreis: "Mitte 8" }, { ...berlin, wahlkreis: "WK 0805: Mitte 1" }, { ...brandenburg, constituency: "45" },
  { ...brandenburg, constituency: "16: Brandenburg an der Havel II" },
  { ...bund, state: "Bayern", constituency: "74" }, { ...bund, state: "Berlin", constituency: "74: Berlin-Neukölln" },
  { ...bund, state: "Berlin", constituency: "Berlin-Mitte", wahlkreis: "Berlin-Pankow" },
  { ...bund, state: "Brandenburg", constituency: "Berlin-Mitte" }
]) {
  const regional = regionalerProfilbezug(profil);
  assert.equal(regional.status, "wahlkreis_widerspruch");
  assert.equal(regional.wahlkreis, null);
  assert(!regional.originale.some(o => o.art === "wahlkreis" || o.art === "bezirksdaten"));
}

const veraltet = regionalerProfilbezug({ ...berlin, wahlperiode: 19, wahlkreis: "Mitte 7" });
assert.equal(veraltet.status, "wahlperiode_offen");
assert.deepEqual(veraltet.originale, []);
assert.deepEqual(veraltet.suchbegriffe, ["Berlin"]);
const widerspruechlichesLand = resolveProfilePackages({ ...berlin, state: "Brandenburg", wahlkreis: "Mitte 2" });
assert.equal(widerspruechlichesLand.diagnostics.regional.status, "land_offen");
assert(widerspruechlichesLand.optionalMissing.includes("regionalpaket:unbekannt"));
assert(!widerspruechlichesLand.optional.some(key => key.startsWith("regional-")));

const ohneRegionalangabe = resolveProfilePackages({ ...bund, state: undefined, constituency: undefined });
assert.equal(ohneRegionalangabe.diagnostics.regional.status, "kein_regionalbezug");
assert(!ohneRegionalangabe.optionalMissing.some(key => key.startsWith("regionalpaket:")));
const angefordertOhneLand = resolveProfilePackages({ ...bund, state: undefined, constituency: "74" });
assert.equal(angefordertOhneLand.diagnostics.regional.status, "land_offen");
assert(angefordertOhneLand.optionalMissing.includes("regionalpaket:unbekannt"));

const aktivierung = computeGlobalActivation({ profiles: [berlin, brandenburg], packages: PACKAGE_DEFINITIONS });
for (const key of ["regional-berlin", "regional-brandenburg"]) {
  assert.equal(aktivierung.packageStatus.find(p => p.key === key).activation, "requested_unsupplied");
  assert.deepEqual(packageKeysForSource({ id: key, name: key, regional: true }), []);
  assert.deepEqual(packageKeysForSource({ id: key, name: key, regional: true, regionalPaket: key }), [key]);
}

console.log("PASS regionale Profilbindung: 6 Bundeswahlkreise, Berlin und alle 44 Brandenburger Wahlkreise, Direkt- und Listenmandate, Widersprüche und amtliche Originale");
