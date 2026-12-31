"use strict";
// Baut lib/helmut/quellenarchitektur/seeds/wahlkreis-orte.json aus amtlichen offenen Daten. Nur von Hand, kein Netz, keine Produktion.
// Aufruf: node scripts/lokal.js -- node scripts/wahlkreis-orte-bauen.js <Ordner>
// Der Ordner enthält unverändert heruntergeladen:
//   wkr.csv          Wahlkreise und zugeordnete Gemeinden (Die Bundeswahlleiterin, Datenlizenz Deutschland Namensnennung 2.0)
//   wahlkreise.shp   und wahlkreise.dbf: Wahlkreisgrenzen VG250 in Länge und Breite (Die Bundeswahlleiterin, gleiche Lizenz)
//   adr-*.json       Adressen Berlin mit Postleitzahl und Punkt in EPSG:25833 (Geoportal Berlin, Datenlizenz Deutschland Zero 2.0)
const fs = require("node:fs"), path = require("node:path");
const ZIEL = path.join(__dirname, "../lib/helmut/quellenarchitektur/seeds/wahlkreis-orte.json");
// Eine Berliner Postleitzahl gilt nur, wenn fast alle ihre Adressen in einem Wahlkreis liegen. Die Grenzen sind leicht vereinfacht.
const ANTEIL = 0.97;

function gemeinden(csv) {
  const zeilen = csv.replace(/^\uFEFF/, "").split(/\r?\n/), kopf = zeilen.findIndex(z => z.startsWith("Wahlkreis-Nr;"));
  const spalten = zeilen[kopf].split(";"), jeGemeinde = new Map(), namen = {};
  for (const zeile of zeilen.slice(kopf + 1).filter(Boolean)) {
    const w = zeile.split(";"), r = Object.fromEntries(spalten.map((s, i) => [s, (w[i] || "").trim()]));
    namen[Number(r["Wahlkreis-Nr"])] = r["Wahlkreis-Bez"];
    const key = ["RGS_Land", "RGS_RegBez", "RGS_Kreis", "RGS_GemVerband", "RGS_Gemeinde"].map(s => r[s]).join("");
    const g = jeGemeinde.get(key) || { name: r.Gemeindename.split(",")[0].trim(), land: r.RGS_Land, plz: r["PLZ-GemVerwaltung"], wk: new Set() };
    g.wk.add(Number(r["Wahlkreis-Nr"])); jeGemeinde.set(key, g);
  }
  return { alle: [...jeGemeinde.values()], namen };
}

function wahlkreisflaechen(shp, dbf, von, bis) {
  const satz = dbf.readUInt16LE(10), kopf = dbf.readUInt16LE(8), flaechen = [];
  const nummer = i => Number(dbf.toString("latin1", kopf + i * satz + 1, kopf + i * satz + 1 + dbf[32 + 16]).trim());
  for (let pos = 100, i = 0; pos < shp.length; i++) {
    const laenge = shp.readUInt32BE(pos + 4) * 2, a = pos + 8, nr = nummer(i);
    if (nr >= von && nr <= bis) {
      const teile = shp.readUInt32LE(a + 36), punkte = shp.readUInt32LE(a + 40), start = a + 44 + 4 * teile;
      const grenzen = [...Array.from({ length: teile }, (_, k) => shp.readUInt32LE(a + 44 + 4 * k)), punkte];
      flaechen.push({ nr, ringe: grenzen.slice(0, -1).map((s, k) => Array.from({ length: grenzen[k + 1] - s }, (_, j) =>
        [shp.readDoubleLE(start + 16 * (s + j)), shp.readDoubleLE(start + 16 * (s + j) + 8)])) });
    }
    pos = a + laenge;
  }
  return flaechen;
}
const liegtIn = (ringe, x, y) => {
  let innen = false;
  for (const r of ringe) for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) innen = !innen;
  return innen;
};
// UTM Zone 33 nach Länge und Breite (Standardreihen, Genauigkeit im Zentimeterbereich).
function laengeBreite(ost, nord) {
  const a = 6378137, f = 1 / 298.257222101, k = 0.9996, e = f * (2 - f), e1 = (1 - Math.sqrt(1 - e)) / (1 + Math.sqrt(1 - e)), ep = e / (1 - e);
  const mu = nord / k / (a * (1 - e / 4 - 3 * e * e / 64 - 5 * e ** 3 / 256));
  const p = mu + (1.5 * e1 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu) + 151 * e1 ** 3 / 96 * Math.sin(6 * mu);
  const s = Math.sin(p), c = Math.cos(p), t = (s / c) ** 2, C = ep * c * c, n = a / Math.sqrt(1 - e * s * s), r = a * (1 - e) / (1 - e * s * s) ** 1.5, d = (ost - 500000) / (n * k);
  const breite = p - n * s / c / r * (d * d / 2 - (5 + 3 * t + 10 * C - 4 * C * C - 9 * ep) * d ** 4 / 24 + (61 + 90 * t + 298 * C + 45 * t * t - 252 * ep - 3 * C * C) * d ** 6 / 720);
  const laenge = (d - (1 + 2 * t + C) * d ** 3 / 6 + (5 - 2 * C + 28 * t - 3 * C * C + 8 * ep + 24 * t * t) * d ** 5 / 120) / c;
  return [15 + laenge * 180 / Math.PI, breite * 180 / Math.PI];
}

function main(ordner) {
  const lies = name => fs.readFileSync(path.join(ordner, name)), { alle, namen } = gemeinden(lies("wkr.csv").toString("utf8"));
  const wahlkreise = {}, geteilt = [];
  for (const g of alle) {
    if (g.wk.size > 1) { geteilt.push(`${g.name}|${g.land}|${g.plz}`); continue; }
    (wahlkreise[[...g.wk][0]] ||= []).push(`${g.name}|${g.land}|${g.plz}`);
  }
  // Berlin ist in der Gemeindeliste eine einzige Gemeinde. Die Postleitzahlen kommen aus Adressen und Wahlkreisgrenzen.
  const berlin = alle.find(g => g.land === "11"), flaechen = wahlkreisflaechen(lies("wahlkreise.shp"), lies("wahlkreise.dbf"), Math.min(...berlin.wk), Math.max(...berlin.wk));
  const zaehler = {};
  for (const datei of fs.readdirSync(ordner).filter(f => /^adr-\d+\.json$/.test(f))) for (const x of JSON.parse(lies(datei)).features) {
    const [l, b] = laengeBreite(...x.geometry.coordinates), wk = flaechen.find(w => liegtIn(w.ringe, l, b))?.nr;
    if (wk && /^\d{5}$/.test(x.properties.plz)) { const z = zaehler[x.properties.plz] ||= {}; z[wk] = (z[wk] || 0) + 1; }
  }
  const plzBerlin = {};
  let offen = 0;
  for (const [plz, z] of Object.entries(zaehler).sort()) {
    const [[wk, n]] = Object.entries(z).sort((x, y) => y[1] - x[1]), summe = Object.values(z).reduce((x, y) => x + y);
    if (n / summe >= ANTEIL) (plzBerlin[wk] ||= []).push(plz); else offen++;
  }
  const quellen = ["© Die Bundeswahlleiterin, Statistisches Bundesamt, Wiesbaden 2024, Wahlkreise und zugeordnete Gemeinden, Gebietsstand 30.11.2024 (Datenlizenz Deutschland Namensnennung 2.0, https://www.govdata.de/dl-de/by-2-0), gekürzt und umgeformt",
    "© Die Bundeswahlleiterin, Statistisches Bundesamt, Wiesbaden 2024, Wahlkreiskarte für die Wahl zum 21. Deutschen Bundestag, Grundlage der Geoinformationen © Geobasis-DE / BKG 2024 (Datenlizenz Deutschland Namensnennung 2.0, https://www.govdata.de/dl-de/by-2-0), mit Adressen verschnitten",
    "Geoportal Berlin / Adressen Berlin, abgerufen am 31.12.2026 (Datenlizenz Deutschland Zero 2.0, https://www.govdata.de/dl-de/zero-2-0)"];
  fs.writeFileSync(ZIEL, JSON.stringify({ quellen, namen, geteilt, plzBerlin, wahlkreise }, null, 0).replace(/("(?:namen|geteilt|plzBerlin|wahlkreise|\d+)":)/g, "\n$1") + "\n");
  console.log(`${alle.length} Gemeinden, ${Object.keys(wahlkreise).length} Wahlkreise mit ganzen Gemeinden, ${geteilt.length} geteilt, Berlin ${Object.values(plzBerlin).flat().length} Postleitzahlen zugeordnet, ${offen} offen`);
}
main(process.argv[2]);
