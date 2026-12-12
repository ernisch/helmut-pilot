"use strict";

const op03 = require("./op03-runtime");
const { localBase } = require("./op03-supabase-auth");
const kalender = require("./berlin-sitzungskalender");
const fristen = require("./brandenburg-landtag-vorgangsfrist");
const beschluesse = require("./brandenburg-landtag-beschlussstand");

const ABRUFMETHODE = "landesfakten";
const AGENDA_URL = "https://www.landtag.brandenburg.de/de/termine/sitzung_des_ausschusses_fuer_wissenschaft_forschung_und_kultur/45272";
const BESCHLUSS_URL = "https://www.landtag.brandenburg.de/de/parlament/plenum_und_gesetze/beschlossene_gesetze/beschlossene_gesetze_der_8._wahlperiode/39257?skip=12";

function ausschussAgenda(value) {
  if (typeof value !== "string") return false;
  let url;
  try { url = new URL(value); } catch { return false; }
  if (!["https://www.landtag.brandenburg.de", "https://landtag.brandenburg.de"].includes(url.origin)
      || value !== url.origin + url.pathname) return false;
  const slug = /^\/de\/termine\/((?:[a-z\d._()-]|%2[89]){1,220})\/\d{1,10}$/i.exec(url.pathname)?.[1];
  return Boolean(slug && /(?:^|_)sitzung_des_ausschusses_fuer_[a-z\d_()-]+$/i.test(decodeURIComponent(slug)));
}

function quellvertrag(source) {
  if (source?.crawlMethod !== ABRUFMETHODE || source.type !== "parliament") return null;
  const { id, url } = source;
  if (kalender.QUELLEN.some(q => q.sourceId === id && q.url === url)) return {
    host: "parlament-berlin.de", maxBytes: 1024 * 1024,
    parse: (xml, abgerufenAm) => kalender.kalenderRohdokument({ url, xml, abgerufenAm })
  };
  if (id === fristen.SOURCE_ID && ausschussAgenda(url)) return {
    host: "landtag.brandenburg.de", maxBytes: 256 * 1024,
    parse: (html, abgerufenAm) => fristen.fristRohdokument({ url, html, abgerufenAm })
  };
  if (id === beschluesse.SOURCE_ID && beschluesse.beschlussVerzeichnisUrl(url)) return {
    host: "landtag.brandenburg.de", maxBytes: 1024 * 1024,
    parse: (html, abgerufenAm) => beschluesse.beschlussRohdokument({ url, html, abgerufenAm })
  };
  return null;
}

async function abrufen(source, { fetchUrl, now = Date.now, env = process.env, landesfaktenLokal, abbruchSignal } = {}) {
  if (landesfaktenLokal !== true || !op03.configured(env) || process.env.NODE_ENV === "production"
      || process.env.VERCEL || process.env.VERCEL_ENV || process.env.HELMUT_LOKALER_SCHUTZ !== "aktiv"
      || process.env.HELMUT_SOURCE_MODE !== "off") throw new Error("landesfakten-nur-op03-lokal");
  if (process.env.SUPABASE_URL) localBase(process.env.SUPABASE_URL);
  const vertrag = quellvertrag(source);
  if (!vertrag || typeof fetchUrl !== "function") throw new Error("landesfakten-quellweg-ungueltig");
  const { host: allowedHost, maxBytes, parse } = vertrag;
  abbruchSignal?.throwIfAborted();
  // Der geschützte Prüfstand verarbeitet erfasste Originalantworten. Dieser
  // Weg besitzt weder einen eigenen Netztransport noch einen Serienauftrag.
  const antwort = await fetchUrl(source.url, 0, { allowedHost, binary: true, maxBytes, abbruchSignal });
  abbruchSignal?.throwIfAborted();
  const robots = antwort?.headers?.["x-robots-tag"];
  const tdm = antwort?.headers?.["tdm-reservation"];
  if ((tdm != null && tdm !== "0") || /\b(?:noai|notdm)\b/i.test(robots || ""))
    throw new Error("landesfakten-nutzungsvorbehalt");
  if (antwort?.status !== 200 || antwort.finalUrl !== source.url
      || !Buffer.isBuffer(antwort.bytes) || !antwort.bytes.length || antwort.bytes.length > maxBytes)
    throw new Error("landesfakten-original-ungueltig");
  let original;
  try { original = new TextDecoder("utf-8", { fatal: true }).decode(antwort.bytes); }
  catch { throw new Error("landesfakten-original-ungueltig"); }
  // Das Original bleibt im Parser. Nur dessen geprüfte Rohzeile geht in die
  // bestehende relationale Speicherung und behält ihre genaue Originaladresse.
  return [parse(original, new Date(now()).toISOString())];
}

module.exports = { ABRUFMETHODE, AGENDA_URL, BESCHLUSS_URL, abrufen };
