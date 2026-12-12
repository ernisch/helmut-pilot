"use strict";

const { createHash } = require("node:crypto");
const { firstField, iterateRecordBlocks } = require("./quellenarchitektur/pardok-parser");
const { tagDesWerts, istUtcIso } = require("./brandenburg-landtag-presseartikelstand");

const ROHFELD = "helmutBerlinSitzungsstand";
const QUELLEN = [
  { url: "https://www.parlament-berlin.de/appointments_plen_utf8.xml", art: "plenum", sourceId: "be-landtag-termine-plenum", sqlId: "7" },
  { url: "https://www.parlament-berlin.de/appointments_com_utf8.xml", art: "ausschuss", sourceId: "be-landtag-termine-ausschuesse", sqlId: "8" }
];
const FELDER = new Set(["Termin_ID", "committee_name", "wahlperiode", "date_time", "date_time_end",
  "title", "address", "capacity", "updated"]);
const HASH = /^[a-f0-9]{64}$/;
const KENNUNG = /^\d{1,10}$/;
const UHRZEIT = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const statuswerte = ["angekuendigt", "abgesagt", "unklar"];
// Das amtliche Plenarprotokoll 20/3, gedruckte S. 64, bestätigt die Absage
// vom 26.11.2026. Der XML-Kalender führt die ursprüngliche Planung weiter.
const PLENARABSAGEN = [{ id: "5125", tag: "2026-12-10", beschlossenAm: "2026-11-26" }];

function istBelegtAbgesagt(stand, termin, heute) {
  return stand.terminart === "plenum" && stand.fundstelleUrl === QUELLEN[0].url
    && PLENARABSAGEN.some(absage => absage.id === termin.id && absage.tag === termin.tag
      && absage.beschlossenAm <= heute);
}

function quelleZuUrl(url) {
  return QUELLEN.find(q => url === q.url || url === q.url.replace("www.", ""));
}

function terminUhrzeit(wert) {
  const treffer = /^(\d{4}-\d{2}-\d{2}) ((?:[01]\d|2[0-3]):[0-5]\d):00$/.exec(wert || "");
  return treffer && tagDesWerts(treffer[1]) ? { tag: treffer[1], uhrzeit: treffer[2] } : null;
}

function aenderungszeit(wert) {
  return typeof wert === "string" && /^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(wert)
    && tagDesWerts(wert.slice(0, 10));
}

function gremium(name, art) {
  return art === "plenum" ? name === "Plenum"
    : typeof name === "string" && name.length <= 130 && /Ausschuss|Kommission|Ältestenrat|Präsidium/iu.test(name)
      && /^[\p{L}\p{N} ()/.,&-]+$/u.test(name);
}

function standHash(stand) {
  const { fundstelleUrl, abgerufenAm, terminart, termine } = stand;
  return createHash("sha256").update(JSON.stringify([ROHFELD, fundstelleUrl, abgerufenAm, terminart,
    termine.map(({ id, ausschuss, geaendertAm, stand: status, tag, uhrzeit }) =>
      [id, ausschuss, geaendertAm, status, tag, uhrzeit])])).digest("hex");
}

function berlinStand(doc = {}) {
  const stand = Object.hasOwn(doc, "landes_berlin_termine") ? doc.landes_berlin_termine : doc.raw?.[ROHFELD];
  if (!stand || stand.version !== 1 || Object.keys(stand).length !== 6 || !istUtcIso(stand.abgerufenAm)
      || !HASH.test(stand.belegHash || "") || doc.id !== "rd-" + stand.belegHash
      || (doc.content_hash != null && doc.content_hash !== stand.belegHash)
      || !Array.isArray(stand.termine) || stand.termine.length > 200) return null;
  const quelle = QUELLEN.find(q => q.url === stand.fundstelleUrl && q.art === stand.terminart
    && q.sourceId === (doc.source_id || doc.sourceId));
  if (!quelle || quelleZuUrl(doc.url) !== quelle || (doc.canonical_url && quelleZuUrl(doc.canonical_url) !== quelle)
      || (doc.source_type || doc.sourceType) !== "parliament") return null;
  const ids = new Set();
  for (const termin of stand.termine) {
    if (!termin || Object.keys(termin).length !== 6 || !KENNUNG.test(termin.id || "") || ids.has(termin.id)
        || !gremium(termin.ausschuss, quelle.art) || !aenderungszeit(termin.geaendertAm)
        || !statuswerte.includes(termin.stand)
        || (termin.stand === "angekuendigt" ? !tagDesWerts(termin.tag) || !UHRZEIT.test(termin.uhrzeit || "")
          : termin.tag !== null || termin.uhrzeit !== null)) return null;
    ids.add(termin.id);
  }
  return stand.belegHash === standHash(stand) ? stand : null;
}

function zeilenfelder(row) {
  const feld = /<field name="([A-Za-z_]+)"(?:(?:>[^<]*<\/field>)|(?: xsi:nil="true"\s*\/>))/g;
  const inner = row.slice(row.indexOf(">") + 1, row.lastIndexOf("</row>"));
  const werte = {};
  for (const match of inner.matchAll(feld)) {
    const [, name] = match;
    if (!FELDER.has(name) || Object.hasOwn(werte, name)) throw new Error("berlin-kalender-feld-mehrdeutig");
    werte[name] = firstField(match[0], "field");
  }
  if (Object.keys(werte).length !== FELDER.size || inner.replace(feld, "").trim())
    throw new Error("berlin-kalender-felder-ungueltig");
  return werte;
}

function kalenderRohdokument({ url, xml, abgerufenAm }) {
  const quelle = QUELLEN.find(q => q.url === url);
  if (!quelle || !istUtcIso(abgerufenAm) || typeof xml !== "string" || Buffer.byteLength(xml) > 1024 * 1024
      || /<!|<\?xml-stylesheet/i.test(xml)) throw new Error("berlin-kalender-quelle-ungueltig");
  const muster = new RegExp(`^\\s*<\\?xml version="1\\.0"\\?>\\s*<resultset statement="CALL GetAppointmentsForNewsMLG2\\(${quelle.sqlId}\\)" xmlns:xsi="http://www\\.w3\\.org/2001/XMLSchema-instance">([\\s\\S]*)<\\/resultset>\\s*$`);
  const rumpf = muster.exec(xml)?.[1];
  if (!rumpf || rumpf.replace(/<row>[\s\S]*?<\/row>/g, "").trim()) throw new Error("berlin-kalender-rumpf-ungueltig");
  const nachKennung = new Map();
  for (const row of iterateRecordBlocks(rumpf, "row")) {
    const f = zeilenfelder(row);
    if (f.wahlperiode !== "20") continue;
    const id = f.Termin_ID;
    if (!KENNUNG.test(id || "") || !gremium(f.committee_name, quelle.art) || !aenderungszeit(f.updated))
      throw new Error("berlin-kalender-termin-ungueltig");
    const beginn = terminUhrzeit(f.date_time);
    const abgesagt = /(?:\babgesagt\b|\bentfällt\b|fällt aus|findet nicht statt)/iu.test(f.title || "");
    const unklar = !beginn || !f.title || /(?:\bverlegt\b|\bverschoben\b|\bneuer Termin\b)/iu.test(f.title);
    const stand = abgesagt ? "abgesagt" : unklar ? "unklar" : "angekuendigt";
    const termin = { id, ausschuss: f.committee_name, geaendertAm: f.updated, stand,
      tag: stand === "angekuendigt" ? beginn.tag : null, uhrzeit: stand === "angekuendigt" ? beginn.uhrzeit : null };
    const vorher = nachKennung.get(id);
    if (!vorher || termin.geaendertAm > vorher.geaendertAm) nachKennung.set(id, termin);
    else if (termin.geaendertAm === vorher.geaendertAm && JSON.stringify(termin) !== JSON.stringify(vorher))
      nachKennung.set(id, { ...vorher, stand: "unklar", tag: null, uhrzeit: null });
  }
  const termine = [...nachKennung.values()].sort((a, b) => Number(a.id) - Number(b.id));
  const basis = { version: 1, fundstelleUrl: url, abgerufenAm, terminart: quelle.art, termine };
  const stand = { ...basis, belegHash: standHash(basis) };
  const row = { id: "rd-" + stand.belegHash, content_hash: stand.belegHash, url, canonical_url: url,
    source_id: quelle.sourceId, source_name: "Abgeordnetenhaus Berlin", source_type: "parliament",
    published_at: null, retrieved_at: abgerufenAm, title: quelle.art === "plenum" ? "Plenartermine" : "Ausschusstermine",
    raw: { [ROHFELD]: stand } };
  if (!berlinStand(row)) throw new Error("berlin-kalender-stand-ungueltig");
  return row;
}

module.exports = { ROHFELD, QUELLEN, quelleZuUrl, berlinStand, kalenderRohdokument, istBelegtAbgesagt };
