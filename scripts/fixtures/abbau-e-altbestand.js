"use strict";

// Eingefrorener Altbestand: die Quellen ohne Erlaubnis, die bis Abbauplan Schritt E im Katalog standen. Tests, die eine
// allgemeine Mechanik an diesen Quellen prüfen (Radar, Fälligkeit, Morgenabdeckung), setzen sie für ihren Prozess wieder
// ein. Kein Produktcode liest diese Datei. Die Rechteliste sperrt die Quellen auch hier unverändert.
const daten = require("./abbau-e-altbestand.json");

const klon = wert => JSON.parse(JSON.stringify(wert));
const altquellen = klon(daten.quellen);

// Vor dem Laden weiterer Produktmodule aufrufen: Einige bauen beim Laden eigene Verzeichnisse aus dem Katalog.
function imKatalog() {
  const { v1Sources } = require("../../lib/helmut/sources");
  const { ZUSAETZLICHE_QUELLEN } = require("../../lib/helmut/quellenarchitektur/seeds/fach-parteiquellen");
  for (const quelle of klon(altquellen)) if (!v1Sources.some(q => q.id === quelle.id)) v1Sources.push(quelle);
  // Die Fach- und Parteiquellen zusätzlich in ihrer Seed-Form, also vor Anwendung der Rechteliste.
  for (const quelle of klon(daten.seedquellen)) if (!ZUSAETZLICHE_QUELLEN.some(q => q.id === quelle.id)) ZUSAETZLICHE_QUELLEN.push(quelle);
}

module.exports = { altquellen, imKatalog };
