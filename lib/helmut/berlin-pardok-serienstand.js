"use strict";

const PARDOK = require("./berlin-pardok-api");
const { berlinTagKey } = require("./briefing-frische");
const { istUtcIso, tagDesWerts } = require("./brandenburg-landtag-presseartikelstand");
const { hash } = require("./quellen-bundestag-termine");

const ROHFELD = "helmutBerlinPardokSerienstand";
const MAX_SEITEN = 3;
const MAX_SEITENGROESSE = 20;
const MAX_DOKUMENTE = MAX_SEITEN * MAX_SEITENGROESSE;
const DOKUMENTTYP = "pardok-serienstand";
const QUELLEN = Object.freeze([
  ["be-drucksachen", "drucksache", "D", "PARDOK – Drucksachen"],
  ["be-plenum", "plenarprotokoll", "P", "PARDOK – Plenarprotokolle"],
  ["be-ausschuesse", "ausschussprotokolle", "A", "PARDOK – Ausschussprotokolle"],
  ["be-gesetzgebung", "vorgang", null, "PARDOK – Vorgänge"]
].map(([id, endpunkt, dokumentart, titel]) => Object.freeze({ id, pathId: `rp-${id}`,
  url: `https://${PARDOK.HOST}/api/v1/${endpunkt}`, endpunkt, dokumentart, titel })));
const BERATUNGSART = Object.freeze({ P: "Behandlung im Plenum", A: "Behandlung im Ausschuss" });
const ID = /^D-\d{1,10}$/;
const VORGANG = /^V-\d{1,10}$/;
const NUMMER = /^\d{1,8}(?:[-/]\d{1,8})?$/;
const DOKUMENTFELDER = ["id", "datum", "dokumentart", "dokumentnummer", "vorgangsnummer",
  "beratungsstand", "datensatzUrl", "originalUrl", "dokumentbeleg"];
const STANDFELDER = ["version", "apiUrl", "endpunkt", "wahlperiode", "seit", "limit", "seitenAnzahl",
  "abgerufenAm", "numFound", "nutzung", "dokumente", "belegHash"];

const exakt = (objekt, felder) => objekt && typeof objekt === "object" && !Array.isArray(objekt)
  && Object.keys(objekt).length === felder.length && felder.every(feld => Object.hasOwn(objekt, feld));
const quelleZuUrl = url => QUELLEN.find(q => q.url === url);
const zeitgueltig = (seit, abgerufenAm) => istUtcIso(abgerufenAm) && tagDesWerts(seit)
  && seit <= berlinTagKey(new Date(abgerufenAm));
const anzahlGueltig = (wert, minimum, maximum) => Number.isSafeInteger(wert) && wert >= minimum && wert <= maximum;
const fehler = grund => { throw Error(`berlin-pardok-serie-${grund}`); };

function nutzungsbeleg(q) {
  return {
    bereitsteller: PARDOK.BEREITSTELLER, lizenz: PARDOK.LIZENZ_KURZ, lizenzUrl: PARDOK.LIZENZ_URL,
    quelladresse: q.url, bearbeitung: "Metadaten ausgewählt und als Serienstand zusammengefasst."
  };
}

// Aus dem Beleg ist derzeit nur das Drucksachen-Dateimuster mit eindeutiger
// Nummernbindung bekannt. Auch dafür ist nur der API-Verweis belegt.
function gebundenesPdf(d) {
  if (d.dokumentart !== "D" || typeof d.originalUrl !== "string") return false;
  const datei = /^https:\/\/pardok\.parlament-berlin\.de\/starweb\/adis\/citat\/VT\/20\/DruckSachen\/d20-(\d{1,8})\.pdf$/.exec(d.originalUrl);
  const nummer = /^(?:20[-/])?(\d{1,8})$/.exec(d.dokumentnummer || "");
  return Boolean(datei && nummer && Number(datei[1]) > 0 && Number(datei[1]) === Number(nummer[1]));
}

function dokumentGueltig(d, q, heute) {
  if (!exakt(d, DOKUMENTFELDER) || typeof d.id !== "string"
      || !(q.dokumentart ? ID : VORGANG).test(d.id) || !tagDesWerts(d.datum) || d.datum > heute
      || d.dokumentart !== q.dokumentart || d.datensatzUrl !== `${q.url}/${d.id}`
      || (d.dokumentnummer !== null && (typeof d.dokumentnummer !== "string" || !NUMMER.test(d.dokumentnummer)))
      || (d.vorgangsnummer !== null && (typeof d.vorgangsnummer !== "string" || !VORGANG.test(d.vorgangsnummer)))
      || (d.beratungsstand !== null && (typeof d.beratungsstand !== "string"
        || d.beratungsstand !== BERATUNGSART[q.dokumentart]))) return false;
  if (!q.dokumentart) return d.vorgangsnummer === d.id && d.dokumentnummer === null
    && d.dokumentbeleg === "nicht_anwendbar" && d.originalUrl === null;
  if (d.dokumentbeleg === "api_verlinkt") return gebundenesPdf(d);
  return ["fehlend", "beschraenkt"].includes(d.dokumentbeleg) && d.originalUrl === null;
}

function dokumentFakten(d, q, heute) {
  if (!d || d.endpunkt !== q.endpunkt || d.wahlperiode !== "20"
      || (d.originalUrl !== null && (typeof d.originalUrl !== "string"
        || d.originalUrl.length > 500 || PARDOK.pruefePdfAdresse(d.originalUrl) !== d.originalUrl))) fehler("dokument");
  const apiVerlinkt = gebundenesPdf(d);
  const { id, datum, dokumentart, dokumentnummer, vorgangsnummer, beratungsstand, datensatzUrl } = d;
  const dokumentbeleg = !q.dokumentart ? "nicht_anwendbar" : apiVerlinkt ? "api_verlinkt"
    : d.originalUrl === null ? "fehlend" : "beschraenkt";
  const fakten = { id, datum, dokumentart, dokumentnummer, vorgangsnummer, beratungsstand, datensatzUrl, dokumentbeleg,
    originalUrl: apiVerlinkt ? d.originalUrl : null };
  if (!dokumentGueltig(fakten, q, heute)) fehler("dokument");
  return fakten;
}

function lesePardokStand(row = {}) {
  const stand = row?.raw?.[ROHFELD];
  if (!exakt(stand, STANDFELDER)) return null;
  const q = quelleZuUrl(stand.apiUrl);
  if (!q || stand.version !== 1 || stand.endpunkt !== q.endpunkt || stand.wahlperiode !== "20"
      || !zeitgueltig(stand.seit, stand.abgerufenAm) || !anzahlGueltig(stand.limit, 1, MAX_SEITENGROESSE)
      || !anzahlGueltig(stand.seitenAnzahl, 1, MAX_SEITEN)
      || !anzahlGueltig(stand.numFound, 0, stand.seitenAnzahl * stand.limit)
      || (stand.numFound === 0 ? stand.seitenAnzahl !== 1 : stand.seitenAnzahl > stand.numFound)
      || !exakt(stand.nutzung, Object.keys(nutzungsbeleg(q))) || hash(stand.nutzung) !== hash(nutzungsbeleg(q))
      || row.source_id !== q.id || row.source_name !== PARDOK.BEREITSTELLER || row.source_type !== "parliament"
      || row.document_type !== DOKUMENTTYP || row.link_type !== "direct"
      || row.url !== q.url || row.canonical_url !== q.url || row.title !== q.titel || row.published_at !== null
      || Date.parse(row.retrieved_at) !== Date.parse(stand.abgerufenAm)
      || row.summary != null || row.wahlperiode !== "20"
      || row.id !== `rd-${stand.belegHash}` || row.content_hash !== stand.belegHash
      || !Array.isArray(stand.dokumente) || stand.dokumente.length !== stand.numFound) return null;
  const heute = berlinTagKey(new Date(stand.abgerufenAm));
  for (const [index, dokument] of stand.dokumente.entries()) {
    if (!dokumentGueltig(dokument, q, heute) || (index > 0 && stand.dokumente[index - 1].id >= dokument.id)) return null;
  }
  const { belegHash, ...basis } = stand;
  return belegHash === hash(basis) ? stand : null;
}

function pardokRohdokument({ url, seit, limit, seiten, abgerufenAm } = {}) {
  const q = quelleZuUrl(url);
  if (!q || !zeitgueltig(seit, abgerufenAm) || !anzahlGueltig(limit, 1, MAX_SEITENGROESSE)
      || !Array.isArray(seiten) || !anzahlGueltig(seiten.length, 1, MAX_SEITEN)) fehler("anfrage");
  const heute = berlinTagKey(new Date(abgerufenAm));
  const dokumente = new Map(), verwendeteCursor = new Set([""]);
  let cursor = "", numFound;
  for (const [index, seite] of seiten.entries()) {
    const m = seite?.metadaten;
    if (seite?.url !== PARDOK.urlFuerMetadaten(q.url, { seit, limit, cursor })
        || m?.version !== PARDOK.VERSION || m.endpunkt !== q.endpunkt
        || !anzahlGueltig(m.numFound, 0, MAX_DOKUMENTE) || (index > 0 && m.numFound !== numFound)
        || !Array.isArray(m.dokumente) || m.dokumente.length > limit
        || typeof m.cursor !== "string" || m.cursor.length > 2048) fehler("seite");
    numFound = m.numFound;
    for (const d of m.dokumente) {
      const fakten = dokumentFakten(d, q, heute);
      if (dokumente.has(fakten.id)) fehler("doppelte-kennung");
      dokumente.set(fakten.id, fakten);
    }
    if (index < seiten.length - 1) {
      if (!m.dokumente.length || dokumente.size >= numFound || verwendeteCursor.has(m.cursor)) fehler("cursor");
      verwendeteCursor.add(m.cursor);
      cursor = m.cursor;
    }
  }
  if (dokumente.size !== numFound || (numFound > 0 && seiten.at(-1).metadaten.dokumente.length === 0))
    fehler("unvollstaendig");
  const basis = { version: 1, apiUrl: q.url, endpunkt: q.endpunkt, wahlperiode: "20", seit, limit,
    seitenAnzahl: seiten.length, abgerufenAm, numFound, nutzung: nutzungsbeleg(q),
    dokumente: [...dokumente.keys()].sort().map(id => dokumente.get(id)) };
  const belegHash = hash(basis);
  const row = { id: `rd-${belegHash}`, content_hash: belegHash, url, canonical_url: url, title: q.titel,
    source_id: q.id, source_name: PARDOK.BEREITSTELLER, source_type: "parliament", document_type: DOKUMENTTYP,
    wahlperiode: "20", published_at: null, retrieved_at: abgerufenAm, link_type: "direct",
    raw: { [ROHFELD]: { ...basis, belegHash } } };
  if (!lesePardokStand(row)) fehler("rohbindung");
  return row;
}

module.exports = { QUELLEN, ROHFELD, MAX_SEITEN, MAX_SEITENGROESSE, pardokRohdokument, lesePardokStand };
