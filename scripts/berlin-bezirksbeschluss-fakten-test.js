"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { bezirksbeschlussAdresse, leseBezirksamtsbeschluesse } = require("../lib/helmut/berlin-bezirksbeschluss-fakten");

const original = {
  id: 3235, jahr: "2026", ba_sitzung: "2026-09-15", beschlussnummer: "905/26",
  link: "https://berlin.de/ba-treptow-koepenick/politik-und-verwaltung/bezirksamt/beschluesse/artikel.1714751.php"
};
const probe = (index = [original], rest = {}) => ({ finalUrl: bezirksbeschlussAdresse(), status: 200,
  json: { messages: { success: true }, results: { count: index.length, items_per_page: 20 }, index }, ...rest });

const { beschluesse, datensatzUrl, datenstand, quellenvermerk } = leseBezirksamtsbeschluesse(probe([
  { ...original, titel: "Synthetischer Freitext", datei: "https://fremd.invalid/privat.pdf" }
]));
assert.deepEqual(beschluesse, [{ art: "bezirksamtsbeschluss", bezirk: "Treptow-Köpenick", sitzungstag: "2026-09-15",
  beschlussnummer: "905/26", originalUrl: original.link.replace("berlin.de/", "www.berlin.de/") }]);
assert.equal(datenstand, "2026-09-17");
assert(quellenvermerk.includes(datensatzUrl) && quellenvermerk.includes("CC BY") && quellenvermerk.includes("Bezirksamt Treptow-Köpenick"));
for (const eingabe of [
  probe([original], { finalUrl: bezirksbeschlussAdresse().replace("index.json", "all.json") }),
  probe([original], { status: 403 }), probe([original, original]),
  probe([{ ...original, ba_sitzung: "2026-12-01" }]), probe([{ ...original, ba_sitzung: "2026-02-29" }]),
  probe([{ ...original, beschlussnummer: "905/25" }]),
  probe([{ ...original, link: original.link.replace("/ba-treptow-koepenick/", "/ba-pankow/") }]),
  probe([{ ...original, link: original.link + "#anhang" }])
]) assert.equal(leseBezirksamtsbeschluesse(eingabe), null);

if (process.argv[2]) {
  const json = JSON.parse(readFileSync(process.argv[2], "utf8"));
  const archiv = leseBezirksamtsbeschluesse(probe([], { json }));
  assert.equal(archiv.beschluesse.length, 20);
  assert.equal(archiv.ergebnisseGesamt, 99);
  assert.deepEqual(archiv.beschluesse.find(b => b.beschlussnummer === "905/26"), beschluesse[0]);
  console.log("PASS amtliche Originalprobe (20/99 Jahresdatensätze, archivierter Datenstand)");
}
console.log("PASS Bezirksamtsbeschlüsse Treptow-Köpenick: abgegrenzte Originale und Sitzungsdaten mit Attribution");
