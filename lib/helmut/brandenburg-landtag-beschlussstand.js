"use strict";

const { createHash } = require("node:crypto");
const { tagDesWerts, istUtcIso } = require("./brandenburg-landtag-presseartikelstand");
const { berlinTagKey } = require("./briefing-frische");

const ROHFELD = "helmutBrandenburgBeschlussstand";
const VERKUENDUNGS_ROHFELD = "helmutBrandenburgVerkuendungsstand";
const SOURCE_ID = "bb-landtag-beschlossene-gesetze";
const VERZEICHNIS = "/de/parlament/plenum_und_gesetze/beschlossene_gesetze/beschlossene_gesetze_der_8._wahlperiode/39257";
const VERZEICHNIS_START_URL = "https://www.landtag.brandenburg.de" + VERZEICHNIS;
const HASH = /^[a-f0-9]{64}$/;
const MAX_ZEILEN = 12;

function beschlussVerzeichnisUrl(value) {
  if (typeof value !== "string" || value.length > 700) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.href !== value || url.protocol !== "https:" || url.username || url.password || url.port || url.hash
      || !["www.landtag.brandenburg.de", "landtag.brandenburg.de"].includes(url.hostname)
      || url.pathname !== VERZEICHNIS) return null;
  if (!url.search) return url;
  const skip = /^\?skip=(0|[1-9]\d{0,5})$/.exec(url.search);
  return skip && Number(skip[1]) % MAX_ZEILEN === 0 ? url : null;
}

function seitenIdentitaet(value) {
  const url = beschlussVerzeichnisUrl(value);
  return url ? `landtag.brandenburg.de${VERZEICHNIS}?skip=${url.searchParams.get("skip") || "0"}` : null;
}

function dokumentlink({ nummer, url } = {}) {
  const drs = typeof nummer === "string" && /^8\/([1-9]\d{0,5})$/.exec(nummer);
  const adresse = typeof url === "string" && /^https:\/\/(?:www\.)?parlamentsdokumentation\.brandenburg\.de\/starweb\/LBB\/ELVIS\/parladoku\/w8\/drs\/ab_(\d+)\/([1-9]\d{0,5})\.pdf$/.exec(url);
  return Boolean(drs && adresse && drs[1] === adresse[2] && Number(adresse[1]) <= Number(drs[1]));
}

const geschlossen = (text, muster) => {
  const treffer = [...text.matchAll(muster)];
  return treffer.length === 1 ? treffer[0][1] : null;
};
const attribut = (text, name) => geschlossen(text, new RegExp(`(?:^|\\s)${name}="([^"<>]*)"`, "gi"));
const schlicht = text => text.replace(/<[^<>]+>/g, "").replace(/&nbsp;|&#160;/g, " ").trim();

function tabellenrumpf(html, url) {
  if (typeof html !== "string" || Buffer.byteLength(html) > 1024 * 1024) return null;
  const sichtbar = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  const kopf = geschlossen(sichtbar, /<head>([\s\S]*?)<\/head>/gi);
  const canonTags = [...(kopf || "").matchAll(/<link\b[^>]*>/gi)].filter(m => attribut(m[0], "rel") === "canonical");
  const canon = canonTags.length === 1 && attribut(canonTags[0][0], "href");
  const canonicalUrl = canon && beschlussVerzeichnisUrl(canon.replace(/^http:\/\//, "https://"));
  if (!canonicalUrl || canonicalUrl.search) return null;
  const main = geschlossen(sichtbar, /<main class="col-lg">([\s\S]*?)<\/main>/gi);
  if (!main || geschlossen(main, /<h1>([^<>]*)<\/h1>/g) !== "Beschlossene Gesetze der 8. Wahlperiode") return null;
  const tabelle = geschlossen(main,
    /^\s*(?:<nav aria-label="Sie sind hier" class="opensearchserver\.ignore">[\s\S]*?<\/nav>\s*)?<h1>Beschlossene Gesetze der 8\. Wahlperiode<\/h1>\s*<div class="table-responsive my-4">\s*<table>([\s\S]*?)<\/table>\s*<\/div>/g);
  if (!tabelle || /<\/?table\b/i.test(tabelle)) return null;
  const pagination = geschlossen(main,
    /<nav class="pagination-wrapper" aria-label="In den Ergebnissen blättern">\s*<ul class="pagination">([\s\S]*?)<\/ul>\s*<\/nav>/g);
  if (!pagination) return null;
  const seite = Number(url.searchParams.get("skip") || 0) / MAX_ZEILEN + 1;
  const aktiveSeite = geschlossen(pagination,
    /<li class="page-item active" aria-current="page">\s*<a class="page-link" href="#">([1-9]\d*)<\/a>\s*<\/li>/g);
  if (String(seite) !== aktiveSeite) return null;
  const spalten = [...(geschlossen(tabelle, /<thead>([\s\S]*?)<\/thead>/g) || "")
    .matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map(m => schlicht(m[1]));
  if (spalten.length !== 2 || spalten[0] !== "lfd. Nr." || spalten[1] !== "Gesetz") return null;
  return geschlossen(tabelle, /<tbody>([\s\S]*?)<\/tbody>/g);
}

function kalenderfelder(zelle) {
  const kalender = geschlossen(zelle, /<span class="icon-calendar d-block my-1">([^<>]*)<\/span>/g);
  return kalender === null ? null : schlicht(kalender).split("|").map(wert => wert.trim()).filter(Boolean);
}

function kalenderdatum(felder, name) {
  if (!felder) return null;
  const treffer = felder.filter(wert => wert.startsWith(name));
  if (treffer.length === 0) return undefined;
  const datum = treffer.length === 1 && new RegExp(`^${name}:\\s*(\\d{2})\\.(\\d{2})\\.(\\d{4})$`).exec(treffer[0]);
  return datum ? tagDesWerts(`${datum[3]}-${datum[2]}-${datum[1]}`) : null;
}

function verkuendungAusZeile(zelle, felder, { laufendeNummer, tag }) {
  const verkuendungsdatum = kalenderdatum(felder, "Verkündung");
  const amtsblatt = geschlossen(zelle, /<span class="icon-quiz d-block my-1">([^<>]*)<\/span>/g);
  // Das Original beschriftet das Feld teilweise mit „Verordungsblatt“.
  const gvbl = amtsblatt && /^Gesetz- und Verordn?ungsblatt:\s*(I{1,2})\/(\d{4})\/\s*Nr\.\s*([1-9]\d{0,3})$/.exec(schlicht(amtsblatt));
  if (!gvbl || !verkuendungsdatum || verkuendungsdatum < tag || !verkuendungsdatum.startsWith(`${gvbl[2]}-`)) return null;
  return { laufendeNummer, verkuendungsdatum, gvbl: { teil: gvbl[1], jahr: gvbl[2], nummer: gvbl[3] } };
}

function beobachteteBeschluesse(html, url, beobachtungstag) {
  const rumpf = tabellenrumpf(html, url);
  if (!rumpf) throw new Error("brandenburg-beschluss-verzeichnis-ungeklaert");
  const zeile = /<tr>\s*<td>(\d+)<\/td>\s*<td>([\s\S]*?)<\/td>\s*<\/tr>/g;
  const zeilen = [...rumpf.matchAll(zeile)];
  if (!zeilen.length || zeilen.length > MAX_ZEILEN || rumpf.replace(zeile, "").trim())
    throw new Error("brandenburg-beschluss-zeilen-ungeklaert");
  const beschluesse = [], verkuendungen = [];
  for (const [, laufendeNummer, zelle] of zeilen) {
    if (/<\/?(?:td|tr|th|table)\b/i.test(zelle)) throw new Error("brandenburg-beschluss-zeilen-ungeklaert");
    const felder = kalenderfelder(zelle);
    const tag = kalenderdatum(felder, "Beschluss");
    if (tag === undefined) continue;
    if (!tag) throw new Error("brandenburg-beschluss-datum-ungeklaert");
    const drucksachen = [...zelle.matchAll(/<a\b([^<>]*)>([^<>]*)<\/a>/g)].map(([, attrs, nummer]) => {
      const klassennamen = (attribut(attrs, "class") || "").split(/\s+/);
      if (!klassennamen.includes("parldoc") || /\bhidden\b|\bstyle=|\baria-hidden=/i.test(attrs))
        throw new Error("brandenburg-beschluss-drucksache-ungeklaert");
      return { nummer: schlicht(nummer), url: attribut(attrs, "href") };
    });
    const beschluss = { laufendeNummer, art: "gesetz-beschlossen", tag, drucksachen };
    beschluesse.push(beschluss);
    const verkuendung = verkuendungAusZeile(zelle, felder, beschluss);
    if (verkuendung && verkuendung.verkuendungsdatum <= beobachtungstag) verkuendungen.push(verkuendung);
  }
  return { beschluesse, verkuendungen };
}

function standHash({ originalUrl, abgerufenAm, beschluesse }) {
  const fakten = beschluesse.map(({ laufendeNummer, art, tag, drucksachen }) =>
    [laufendeNummer, art, tag, drucksachen.map(({ nummer, url }) => [nummer, url])]);
  return createHash("sha256").update(JSON.stringify([ROHFELD, originalUrl, abgerufenAm, fakten])).digest("hex");
}

function leseBeschlussstand(doc = {}) {
  if (!doc || typeof doc !== "object") return null;
  const stand = Object.hasOwn(doc, "landes_beschluesse") ? doc.landes_beschluesse : doc.raw?.[ROHFELD];
  if (!stand || stand.version !== 1 || Object.keys(stand).length !== 5 || !istUtcIso(stand.abgerufenAm)
      || !beschlussVerzeichnisUrl(stand.originalUrl) || doc.url !== stand.originalUrl
      || seitenIdentitaet(doc.canonical_url) !== seitenIdentitaet(stand.originalUrl)
      || doc.source_id !== SOURCE_ID || doc.source_type !== "parliament"
      || typeof stand.belegHash !== "string" || !HASH.test(stand.belegHash)
      || doc.content_hash !== stand.belegHash || doc.id !== `rd-${stand.belegHash}`
      || !Array.isArray(stand.beschluesse) || stand.beschluesse.length > MAX_ZEILEN) return null;
  const laufendeNummern = new Set(), drsNummern = new Set();
  const beobachtungstag = berlinTagKey(new Date(stand.abgerufenAm));
  for (const b of stand.beschluesse) {
    if (!b || Object.keys(b).length !== 4 || typeof b.laufendeNummer !== "string" || !/^[1-9]\d{0,4}$/.test(b.laufendeNummer)
        || laufendeNummern.has(b.laufendeNummer) || b.art !== "gesetz-beschlossen" || !tagDesWerts(b.tag) || b.tag > beobachtungstag
        || !Array.isArray(b.drucksachen) || !b.drucksachen.length || b.drucksachen.length > 12) return null;
    laufendeNummern.add(b.laufendeNummer);
    for (const doc of b.drucksachen) {
      if (!doc || Object.keys(doc).length !== 2 || !dokumentlink(doc) || drsNummern.has(doc.nummer)) return null;
      drsNummern.add(doc.nummer);
    }
  }
  return stand.belegHash === standHash(stand) ? stand : null;
}

function verkuendungHash(beschlussHash, verkuendungen) {
  const fakten = verkuendungen.map(({ laufendeNummer, verkuendungsdatum, gvbl }) =>
    [laufendeNummer, verkuendungsdatum, gvbl.teil, gvbl.jahr, gvbl.nummer]);
  return createHash("sha256").update(JSON.stringify([VERKUENDUNGS_ROHFELD, beschlussHash, fakten])).digest("hex");
}

// BRAVORS-Jahresverzeichnis und veröffentlichte PDF-Titelseite geprüft.
// Eine Fundstellennummer allein belegt keine Adresse einer Originaldatei.
const AMTLICHE_VERKUENDUNGSORIGINALE = new Map([
  ["I/2026/19/2026-06-22", "https://bravors.brandenburg.de/fm/76/GVBl_I_19_2026.pdf"]
]);

function verkuendungsOriginalUrl(verkuendung) {
  const { gvbl, verkuendungsdatum } = verkuendung || {};
  return gvbl ? AMTLICHE_VERKUENDUNGSORIGINALE.get(
    `${gvbl.teil}/${gvbl.jahr}/${gvbl.nummer}/${verkuendungsdatum}`) || null : null;
}

function leseVerkuendungsstand(doc = {}) {
  const beschlussstand = leseBeschlussstand(doc);
  if (!beschlussstand) return null;
  const stand = Object.hasOwn(doc, "landes_verkuendungen") ? doc.landes_verkuendungen : doc.raw?.[VERKUENDUNGS_ROHFELD];
  if (!stand || stand.version !== 1 || Object.keys(stand).length !== 4 || stand.beschlussHash !== beschlussstand.belegHash
    || !Array.isArray(stand.verkuendungen) || !stand.verkuendungen.length || stand.verkuendungen.length > beschlussstand.beschluesse.length) return null;
  const tagDerBeobachtung = berlinTagKey(new Date(beschlussstand.abgerufenAm));
  const beschluesse = new Map(beschlussstand.beschluesse.map(b => [b.laufendeNummer, b.tag]));
  for (const v of stand.verkuendungen) {
    const beschlusstag = beschluesse.get(v?.laufendeNummer);
    const datum = tagDesWerts(v?.verkuendungsdatum);
    if (!beschlusstag || !datum || datum < beschlusstag || datum > tagDerBeobachtung || Object.keys(v).length !== 3
      || !v.gvbl || Object.keys(v.gvbl).length !== 3 || !["I", "II"].includes(v.gvbl.teil)
      || v.gvbl.jahr !== datum.slice(0, 4) || typeof v.gvbl.nummer !== "string" || !/^[1-9]\d{0,3}$/.test(v.gvbl.nummer)) return null;
    beschluesse.delete(v.laufendeNummer);
  }
  return stand.belegHash === verkuendungHash(stand.beschlussHash, stand.verkuendungen) ? stand : null;
}

function beschlussRohdokument({ url, html, abgerufenAm } = {}) {
  const verzeichnis = beschlussVerzeichnisUrl(url);
  if (!verzeichnis || !istUtcIso(abgerufenAm)) throw new Error("brandenburg-beschluss-original-ungueltig");
  const { beschluesse, verkuendungen } = beobachteteBeschluesse(html, verzeichnis, berlinTagKey(new Date(abgerufenAm)));
  const basis = { version: 1, originalUrl: url, abgerufenAm, beschluesse };
  const stand = { ...basis, belegHash: standHash(basis) };
  const row = { id: `rd-${stand.belegHash}`, content_hash: stand.belegHash, url, canonical_url: url,
    source_id: SOURCE_ID, source_name: "Landtag Brandenburg", source_type: "parliament",
    published_at: null, retrieved_at: abgerufenAm, title: "Beschlossene Gesetze", raw: { [ROHFELD]: stand } };
  if (!leseBeschlussstand(row)) throw new Error("brandenburg-beschluss-stand-uneindeutig");
  if (verkuendungen.length) {
    const beschlussHash = stand.belegHash;
    row.raw[VERKUENDUNGS_ROHFELD] = { version: 1, beschlussHash, verkuendungen, belegHash: verkuendungHash(beschlussHash, verkuendungen) };
    if (!leseVerkuendungsstand(row)) throw new Error("brandenburg-verkuendung-stand-uneindeutig");
  }
  return row;
}

module.exports = { ROHFELD, VERKUENDUNGS_ROHFELD, SOURCE_ID, VERZEICHNIS_START_URL, beschlussVerzeichnisUrl, seitenIdentitaet,
  beschlussRohdokument, leseBeschlussstand, leseVerkuendungsstand, verkuendungsOriginalUrl };
