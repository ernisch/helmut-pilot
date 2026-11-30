"use strict";

// Amtlicher Termin im leeren Tageskopf: reine Helfer, kein Netz, keine DB, kein Modell.
const A = require("node:assert/strict");
const L = require("../lib/helmut/lage");

const JETZT = Date.parse("2026-11-30T09:00:00Z");
function kontext({ plenum = [], wochen = [], ausschuss = [] } = {}) {
  return { version: 1, coverage: "partial", belege: [
    { sourceId: "bt-termine-plenum", art: "plenum", name: "Plenum", rolle: "Bundestagsmandat",
      aktuell: true, sitzungen: plenum, termine: [], originale: [], gelesenAm: "2026-11-30T01:01:00Z" },
    { sourceId: "bt-termine-sitzungswochen", art: "kalender", name: "Sitzungswochen", rolle: "Bundestagsmandat",
      aktuell: true, sitzungen: [], termine: wochen, originale: [], gelesenAm: "2026-11-30T01:00:00Z" },
    { sourceId: "bt-termine-arbeit-soziales", art: "ausschuss", name: "Arbeit und Soziales", rolle: "Hauptausschuss",
      aktuell: true, sitzungen: ausschuss, termine: [], originale: [], gelesenAm: "2026-11-30T01:02:00Z" }
  ] };
}
const sitzung = (kennung, beginn, extra = {}) => ({ kennung, stand: "geplant", beginn, konflikte: [], tops: [], ...extra });

// 1) Kommende Plenarsitzung wird zum Termin-Tageskopf.
{
  const h = L.terminHinweis(kontext({ plenum: [sitzung("116|2026-12-09", "2026-12-09T13:00:00.000Z")] }), JETZT);
  A.equal(h.kind, "termin");
  A.equal(h.headline, "Amtlicher Termin");
  A.match(h.detail, /Der Bundestag, 116\. Sitzung am Mittwoch, 9\. Dezember 2026, 14:00 Uhr\./);
  A.match(h.detail, /Planungsangabe; Durchfuehrung und Beschluesse sind nicht bestaetigt\./);
}

// 2) Vergangene Termine erzeugen nichts.
A.equal(L.terminHinweis(kontext({ plenum: [sitzung("45|2026-11-26", "2026-11-26T08:00:00.000Z")] }), JETZT), null);

// 3) Ungeklaerte Sitzung wird nicht als Termin behauptet.
A.equal(L.terminHinweis(kontext({ plenum: [sitzung("116|2026-12-09", "2026-12-09T13:00:00.000Z",
  { stand: "ungeklaert" })] }), JETZT), null);
A.equal(L.terminHinweis(kontext({ plenum: [sitzung("116|2026-12-09", "2026-12-09T13:00:00.000Z",
  { konflikte: ["sitzungstag-widerspruch"] })] }), JETZT), null);

// 4) Sitzungswoche ohne konkrete Sitzung.
{
  const h = L.terminHinweis(kontext({ wochen: [{ von: "2026-12-07", bisExklusiv: "2026-12-12", status: "geplant" }] }), JETZT);
  A.match(h.detail, /Sitzungswoche des Bundestages vom Montag, 7\. Dezember 2026 bis Freitag, 11\. Dezember 2026\./);
}

// 5) Ausschuss mit Rolle.
{
  const h = L.terminHinweis(kontext({ ausschuss: [sitzung("46|2026-12-02", "2026-12-02T10:00:00.000Z")] }), JETZT);
  A.match(h.detail, /Ihr Hauptausschuss Arbeit und Soziales, Sitzung 46 am Mittwoch, 2\. Dezember 2026, 11:00 Uhr\./);
}

// 6) Nur ein ruhiger Leerzustand wird ersetzt; ein gemeldeter Gap bleibt sichtbar.
{
  const leer = { available: false, paragraphs: [], vorgaenge: [] };
  const mit = L.tageskopfMitTermin(leer, kontext({ plenum: [sitzung("116|2026-12-09", "2026-12-09T13:00:00.000Z")] }), JETZT);
  A.equal(mit.emptyState.kind, "termin");
  const gap = { available: false, paragraphs: [], vorgaenge: [], emptyState: { kind: "gap", headline: "Gap" } };
  A.equal(L.tageskopfMitTermin(gap, kontext({ plenum: [sitzung("116|2026-12-09", "2026-12-09T13:00:00.000Z")] }), JETZT).emptyState.kind, "gap");
  const voll = { available: true, paragraphs: [], vorgaenge: [] };
  A.equal(L.tageskopfMitTermin(voll, kontext({ plenum: [sitzung("116|2026-12-09", "2026-12-09T13:00:00.000Z")] }), JETZT).emptyState, undefined);
}

console.log("PASS 6 Termin-Tageskopf-Faelle; nur lokal");
