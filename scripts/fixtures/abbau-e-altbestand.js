"use strict";

// Eingefrorener Altbestand: die Quellen ohne Erlaubnis, die bis Abbauplan Schritt E im Katalog standen. Tests, die eine
// allgemeine Mechanik an diesen Quellen prüfen (Radar, Fälligkeit, Morgenabdeckung), setzen sie für ihren Prozess wieder
// ein. Kein Produktcode liest diese Datei. Die Rechteliste sperrt die Quellen auch hier unverändert.
const daten = require("./abbau-e-altbestand.json");

const klon = wert => JSON.parse(JSON.stringify(wert));
const altquellen = klon(daten.quellen);

// Vor dem Laden weiterer Produktmodule aufrufen: Einige bauen beim Laden eigene Verzeichnisse aus dem Katalog.
// Gibt eine Funktion zurück, die das Eingesetzte wieder herausnimmt, für Prüfungen am heutigen Katalog und Seed.
function imKatalog() {
  const { v1Sources } = require("../../lib/helmut/sources");
  const { ZUSAETZLICHE_QUELLEN } = require("../../lib/helmut/quellenarchitektur/seeds/fach-parteiquellen");
  // Gespeichert ist die Form vor der Rechteliste. Hier gilt dieselbe Regel wie in sources.js, mit der gerade geltenden Liste.
  const { recht } = require("../../lib/helmut/quellenrechte");
  const vorher = [v1Sources.length, ZUSAETZLICHE_QUELLEN.length];
  for (const quelle of klon(altquellen)) {
    if (v1Sources.some(q => q.id === quelle.id)) continue;
    const wege = [...new Set([quelle.rssUrl, ...(quelle.rssUrls || [])].filter(Boolean))];
    v1Sources.push(quelle.rechtePause === true || !(wege.length ? wege : [quelle.url]).some(weg => recht(weg).nutzung === "nein") ? quelle
      : { ...quelle, active: false, rechtePause: true, rechtePauseSeit: "2026-12-30T00:00:00.000Z" });
  }
  // Die Fach- und Parteiquellen zusätzlich in ihrer Seed-Form, also vor Anwendung der Rechteliste.
  for (const quelle of klon(daten.seedquellen)) if (!ZUSAETZLICHE_QUELLEN.some(q => q.id === quelle.id)) ZUSAETZLICHE_QUELLEN.push(quelle);
  return () => { v1Sources.length = vorher[0]; ZUSAETZLICHE_QUELLEN.length = vorher[1]; };
}

module.exports = { altquellen, imKatalog };

// Die Landeswege, die Schritt E aus den Kandidaten nahm (Berliner Feeds, brandenburgischer Parlamentsexport). Tests von
// Gate, Dedup und Parser setzen sie wieder ein. Danach liefert buildLandesmodulSeed() für diesen Prozess den alten Stand.
function landeswegeImKandidatenstand() {
  const { LANDESMODUL_KANDIDATEN } = require("../../lib/helmut/quellenarchitektur/seeds/landesmodule-kandidaten");
  const { PUBLISHER_META } = require("../../lib/helmut/quellenarchitektur/seeds/landesmodule-quellen");
  const land = require("./abbau-e-altbestand-land.json");
  const vorher = Object.values(LANDESMODUL_KANDIDATEN).map(liste => [liste, [...liste]]);
  Object.assign(PUBLISHER_META, klon(land.herausgeber));
  for (const [name, alte] of Object.entries(klon(land.kandidaten))) {
    const liste = LANDESMODUL_KANDIDATEN[name];
    for (const kandidat of alte) {
      const i = liste.findIndex(k => k.klasse === kandidat.klasse);
      if (liste[i].url !== kandidat.url) liste.splice(i, 1, kandidat);
    }
  }
  return () => {
    for (const [liste, alt] of vorher) liste.splice(0, liste.length, ...alt);
    for (const domain of Object.keys(land.herausgeber)) delete PUBLISHER_META[domain];
  };
}

module.exports.landeswegeImKandidatenstand = landeswegeImKandidatenstand;

// Der sächsische Medienservice stand als Landesquelle im Länderkatalog. Der Leser gespeicherter Beiträge bleibt geprüft.
function sachsenImLaenderkatalog() {
  const { LANDESQUELLEN } = require("../../lib/helmut/quellenarchitektur/seeds/landesmodule-deutschland");
  for (const quelle of klon(require("./abbau-e-altbestand-land.json").deutschland)) {
    if (!LANDESQUELLEN.some(q => q.id === quelle.id)) LANDESQUELLEN.push(quelle);
  }
}

module.exports.sachsenImLaenderkatalog = sachsenImLaenderkatalog;
