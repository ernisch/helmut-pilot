"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const PARDOK = require("../lib/helmut/berlin-pardok-api");
const S = require("../lib/helmut/berlin-pardok-serienstand");

const drucksachen = S.QUELLEN.find(q => q.endpunkt === "drucksache");
const plenum = S.QUELLEN.find(q => q.endpunkt === "plenarprotokoll");
const ausschuss = S.QUELLEN.find(q => q.endpunkt === "ausschussprotokolle");
const vorgang = S.QUELLEN.find(q => q.endpunkt === "vorgang");
const seit = "2026-12-05";
const abgerufenAm = "2026-12-12T10:00:00.000Z";
const PDF = `https://${PARDOK.HOST}/starweb/adis/citat/VT/20/DruckSachen/d20-0033.pdf`;
const feld = main => [{ main }];

function dokument({ id = "D-99001", art = "D", nummer = "0033", pdf = PDF, tag = "2026.11.24", stand } = {}) {
  return { id: feld(id), datum: tag, wahlperiode: feld("20"), dokumentart: feld(art),
    ...(nummer === null ? {} : { dokumentnummer: feld(nummer) }), vorgangsbezug: feld("V-99001"),
    ...(pdf === null ? {} : { pdf_url: feld(pdf) }), ...(stand ? { drucksachentyp: feld(stand) } : {}) };
}
function seite({ q = drucksachen, documents = [dokument()], limit = 20, eingangsCursor = "", cursor = "", numFound = documents.length } = {}) {
  const url = PARDOK.urlFuerMetadaten(q.url, { seit, limit, cursor: eingangsCursor });
  return { url, metadaten: PARDOK.leseMetadatenWp20({ url, http: 200, json: { cursor, numFound, documents } }) };
}
function zeile({ q = drucksachen, seiten = [seite()], limit = 20, ...aenderungen } = {}) {
  return S.pardokRohdokument({ url: q.url, seit, limit, seiten, abgerufenAm, ...aenderungen });
}

test("vier Endpunkte verwenden ihre vorbereiteten Quellen und einen gemeinsamen Rohdatenvertrag", () => {
  assert.deepEqual(S.QUELLEN.map(q => [q.id, q.pathId, q.endpunkt]), [
    ["be-drucksachen", "rp-be-drucksachen", "drucksache"],
    ["be-plenum", "rp-be-plenum", "plenarprotokoll"],
    ["be-ausschuesse", "rp-be-ausschuesse", "ausschussprotokolle"],
    ["be-gesetzgebung", "rp-be-gesetzgebung", "vorgang"]
  ]);
  const row = zeile();
  const stand = S.lesePardokStand(row);
  assert.deepEqual(Object.keys(row.raw), [S.ROHFELD]);
  assert.equal(row.id, `rd-${stand.belegHash}`);
  assert.equal(row.content_hash, stand.belegHash);
  assert.equal(row.published_at, null);
  assert.equal(row.retrieved_at, abgerufenAm);
  assert.equal(row.source_type, "parliament");
  assert.equal(stand.numFound, 1);
  assert.equal(stand.nutzung.bereitsteller, PARDOK.BEREITSTELLER);
  assert.equal(stand.nutzung.lizenz, PARDOK.LIZENZ_KURZ);
  assert.equal(stand.nutzung.lizenzUrl, PARDOK.LIZENZ_URL);
  assert.equal(stand.nutzung.quelladresse, drucksachen.url);
  assert.match(stand.nutzung.bearbeitung, /Metadaten ausgewählt/);
  assert.deepEqual(stand.dokumente[0], { id: "D-99001", datum: "2026-11-24", dokumentart: "D", dokumentnummer: "0033",
    vorgangsnummer: "V-99001", beratungsstand: null, datensatzUrl: `${drucksachen.url}/D-99001`,
    originalUrl: PDF, dokumentbeleg: "api_verlinkt" });
});

test("nur strukturelle Felder gelangen durch den Metadatenadapter in den Serienstand", () => {
  const roh = { ...dokument(), titel: [{ main: "Synthetischer Namensmarker" }], berichterstatter: feld("Synthetischer Namensmarker") };
  Object.defineProperty(roh, "volltext", { get() { assert.fail("Volltext wird gelesen"); } });
  const row = zeile({ seiten: [seite({ documents: [roh], cursor: "interner-cursor" })] });
  assert(!JSON.stringify(row).includes("Synthetischer Namensmarker"));
  assert(!JSON.stringify(row).includes("interner-cursor"));
  assert(!Object.hasOwn(row, "summary"));
});

test("fehlende und unzureichend gebundene PDFs bleiben ausdrücklich ohne Original-Link", () => {
  const faelle = [
    [drucksachen, dokument({ pdf: null }), "fehlend", null],
    [drucksachen, dokument({ nummer: "0034" }), "beschraenkt", null],
    [drucksachen, dokument({ pdf: PDF.replace("/VT/20/", "/VT/19/") }), "fehlend", null],
    [drucksachen, dokument({ pdf: `${PDF}?fassung=2` }), "fehlend", null],
    [plenum, dokument({ art: "P", stand: "Behandlung im Plenum" }), "beschraenkt", "Behandlung im Plenum"],
    [ausschuss, dokument({ art: "A", pdf: null, stand: "Behandlung im Ausschuss" }), "fehlend", "Behandlung im Ausschuss"],
    [vorgang, dokument({ id: "V-99001", art: null, nummer: null }), "nicht_anwendbar", null]
  ];
  for (const [q, roh, beleg, beratungsstand] of faelle) {
    const row = zeile({ q, seiten: [seite({ q, documents: [roh] })] });
    assert.equal(row.source_id, q.id);
    const [fakt] = S.lesePardokStand(row).dokumente;
    assert.equal(fakt.originalUrl, null);
    assert.equal(fakt.dokumentbeleg, beleg);
    assert.equal(fakt.beratungsstand, beratungsstand);
  }
});

test("vollständige Cursorfolge und leer bestätigte Antwort ergeben je genau einen Stand", () => {
  const erste = seite({ documents: [dokument({ id: "D-99002" })], limit: 1, numFound: 2, cursor: "seite-2" });
  const zweite = seite({ limit: 1, numFound: 2, eingangsCursor: "seite-2", cursor: "seite-3" });
  const stand = S.lesePardokStand(zeile({ limit: 1, seiten: [erste, zweite] }));
  assert.equal(stand.seitenAnzahl, 2);
  assert.deepEqual(stand.dokumente.map(d => d.id), ["D-99001", "D-99002"]);
  const leer = S.lesePardokStand(zeile({ seiten: [seite({ documents: [] })] }));
  assert.deepEqual(leer.dokumente, []);
  assert.equal(leer.numFound, 0);
});

test("Teilseiten, fremde Abfrageparameter und doppelte Kennungen bleiben gesperrt", () => {
  const erste = seite({ limit: 1, numFound: 2, cursor: "seite-2" });
  assert.throws(() => zeile({ limit: 1, seiten: [erste] }), /unvollstaendig/);
  const zweiteDoppelt = seite({ limit: 1, numFound: 2, eingangsCursor: "seite-2" });
  assert.throws(() => zeile({ limit: 1, seiten: [erste, zweiteDoppelt] }), /doppelte-kennung/);
  const zweiteFalscherCursor = seite({ limit: 1, numFound: 2, eingangsCursor: "ungueltig" });
  assert.throws(() => zeile({ limit: 1, seiten: [erste, zweiteFalscherCursor] }), /-seite/);
  const zweiteAbweichenderZaehler = seite({ limit: 1, numFound: 3, eingangsCursor: "seite-2" });
  assert.throws(() => zeile({ limit: 1, seiten: [erste, zweiteAbweichenderZaehler] }), /-seite/);
  const extras = seite();
  assert.throws(() => zeile({ seiten: [{ ...extras, url: `${extras.url}&f.wahlperiode=19` }] }), /-seite/);
  assert.throws(() => zeile({ q: plenum }), /-seite/);
  assert.throws(() => zeile({ limit: 21 }), /-anfrage/);
  assert.throws(() => zeile({ seiten: Array.from({ length: 4 }, () => seite()) }), /-anfrage/);
  assert.throws(() => zeile({ seit: "2026-12-13" }), /-anfrage/);
  assert.throws(() => zeile({ seiten: [seite({ documents: [dokument({ tag: "2026.12.13" })] })] }), /-dokument/);
});

test("Readback prüft Quelle, Original, Fassung, Datum und Lizenz mit dem Standhash", () => {
  const row = zeile();
  const kopie = () => JSON.parse(JSON.stringify(row));
  assert.deepEqual(S.lesePardokStand({ ...kopie(), retrieved_at: "2026-12-12T10:00:00+00:00" }), S.lesePardokStand(row));
  for (const aenderung of [
    r => { r.source_id = plenum.id; },
    r => { r.published_at = abgerufenAm; },
    r => { r.raw[S.ROHFELD].nutzung.lizenz = "unbekannt"; },
    r => { r.raw[S.ROHFELD].dokumente[0].originalUrl = PDF.replace("0033", "0034"); },
    r => { r.raw[S.ROHFELD].dokumente[0].datum = "2026-11-25"; },
    r => { r.raw[S.ROHFELD].dokumente[0].name = "Synthetischer Namensmarker"; }
  ]) {
    const geaendert = kopie();
    aenderung(geaendert);
    assert.equal(S.lesePardokStand(geaendert), null);
  }
});
