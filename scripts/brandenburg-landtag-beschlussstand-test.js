"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const B = require("../lib/helmut/brandenburg-landtag-beschlussstand");

const url = `${B.VERZEICHNIS_START_URL}?skip=12`;
const drs = "https://www.parlamentsdokumentation.brandenburg.de/starweb/LBB/ELVIS/parladoku/w8/drs/ab_2600/2624.pdf";
const gvbl = '<span class="icon-quiz d-block my-1">Gesetz- und Verordungsblatt: I/2026/Nr. 19</span>';
const publikation = "Verkündung: 22.06.2026";
const html = ({ blatt = gvbl, termine = publikation } = {}) => `<!doctype html><html><head><link rel="canonical" href="${B.VERZEICHNIS_START_URL}"></head><body>
  <main class="col-lg"><h1>Beschlossene Gesetze der 8. Wahlperiode</h1>
  <div class="table-responsive my-4"><table><thead><tr><th>lfd. Nr.</th><th>Gesetz</th></tr></thead><tbody>
  <tr><td>30</td><td><strong>Synthetisches Testgesetz</strong>${blatt}
  <span class="icon-calendar d-block my-1">${termine} | Ausfertigung: 22.06.2026 | Beschluss: 17.06.2026</span>
  <a class="download parldoc" href="${drs}">8/2624</a></td></tr>
  </tbody></table></div><nav class="pagination-wrapper" aria-label="In den Ergebnissen blättern">
  <ul class="pagination"><li class="page-item active" aria-current="page"><a class="page-link" href="#">2</a></li></ul></nav></main></body></html>`;
const abgerufenAm = "2026-12-12T10:00:00.000Z";
const eingang = bestand => B.beschlussRohdokument({ url, html: bestand, abgerufenAm });
const neueZeile = eingang(html());
const altzeile = eingang(html({ blatt: "" }));
const belegt = { laufendeNummer: "30", verkuendungsdatum: "2026-06-22", gvbl: { teil: "I", jahr: "2026", nummer: "19" } };
assert.equal(neueZeile.id, altzeile.id);
assert.deepEqual(B.leseBeschlussstand(neueZeile), B.leseBeschlussstand(altzeile));
assert.equal(B.leseBeschlussstand(neueZeile).beschluesse[0].tag, "2026-06-17");
assert.deepEqual(B.leseVerkuendungsstand(neueZeile).verkuendungen, [belegt]);
assert.equal(B.leseVerkuendungsstand(altzeile), null);
for (const bestand of [html({ blatt: gvbl + gvbl }), html({ termine: `${publikation} | Verkündung: 23.06.2026` }),
  html({ termine: "Verkündung: 16.06.2026" }), html({ termine: "Inkrafttreten: 23.06.2026" }),
  html({ blatt: gvbl.replace("2026", "2025") })]) {
  const zeile = eingang(bestand);
  assert.equal(zeile.id, altzeile.id);
  assert.equal(B.leseVerkuendungsstand(zeile), null);
}
const neuerStand = B.leseVerkuendungsstand(neueZeile);
const mandatsprojektion = { ...neueZeile, raw: null, landes_beschluesse: B.leseBeschlussstand(neueZeile),
  landes_verkuendungen: neuerStand };
assert.deepEqual(B.leseVerkuendungsstand(mandatsprojektion), neuerStand);
assert.equal(B.leseVerkuendungsstand({ ...mandatsprojektion, landes_verkuendungen: {
  ...neuerStand, verkuendungen: [{ ...belegt, verkuendungsdatum: "2026-06-23" }]
} }), null);
const vorVerkuendung = B.beschlussRohdokument({ url, html: html(), abgerufenAm: "2026-06-20T10:00:00.000Z" });
assert(B.leseBeschlussstand(vorVerkuendung));
assert.equal(B.leseVerkuendungsstand(vorVerkuendung), null);

if (process.argv[2]) {
  const echt = eingang(readFileSync(process.argv[2], "utf8"));
  assert(B.leseBeschlussstand(echt).beschluesse.some(b => b.laufendeNummer === "30" && b.drucksachen.some(d => d.nummer === "8/2624")));
  assert.deepEqual(B.leseVerkuendungsstand(echt).verkuendungen.find(v => v.laufendeNummer === "30"), belegt);
  console.log("PASS amtliche Originalprobe: Drs. 8/2624, Verkündung 22.06.2026, GVBl. I/2026/Nr. 19");
}
console.log("PASS getrennte Verkündungsfakten und kompatibler Beschlussstand");
