"use strict";

const { createHash } = require("node:crypto");
const { plain } = require("./quellen-auszug");
const { berlinTagKey } = require("./briefing-frische");
const { istUtcIso, tagDesWerts } = require("./brandenburg-landtag-presseartikelstand");

const ORIGIN = "https://www.stadt-brandenburg.de";
const INDEX_URL = ORIGIN + "/rathaus/amtsblatt";
const SOURCE_ID = "bb-havel-amtsblatt";
const ROHFELD = "helmutBrandenburgHavelAmtsblatt";
const MAX_INDEX_BYTES = 512 * 1024;
const MAX_PDF_BYTES = 1024 * 1024;
const GRENZEN = Object.freeze({ maxPages: 8, maxBytes: MAX_PDF_BYTES, maxText: 96000, seitenKappen: true });
const HASH = /^[a-f0-9]{64}$/;
const AUSGABE = /^[1-9]\d{0,2}$/;
const BESCHLUSS = /^[1-9]\d{0,5}\/20\d{2}$/;
const PDF_PFAD = /^\/fileadmin\/pdf\/10\/Buero_SVV\/Amtsblatt\/(20\d{2})\/Amtsblatt_(\d{1,3})_(\d{2})\.pdf$/;
const DATUM_DE = "(\\d{2})\\.(\\d{2})\\.(20\\d{2})";
const ANKUENDIGUNG = new RegExp(`^Amtsblatt Nummer (\\d{1,3}), erschienen am ${DATUM_DE}$`, "i");
const TITELTAG = new RegExp(`\\bBrandenburg an der Havel, ${DATUM_DE} Nr\\. (\\d{1,3})$`, "i");
const SITZUNGSTAG = new RegExp(`^In der Sitzung der Stadtverordnetenversammlung der Stadt Brandenburg an der Havel vom ${DATUM_DE} wurden(?: folgende Beschlüsse gefasst:)?$`, "i");
const SVV_KOPF = /^Beschlüsse der Stadtverordnetenversammlung der Stadt Brandenburg an der Havel$/i;
const OEFFENTLICH = /^[-–]\s*öffentliche Sitzung\s*[-–]$/i;
const ABSCHNITTSENDE = /^(?:[-–]\s*(?:nicht\s*öffentliche|vertrauliche) Sitzung\s*[-–]|[-–](?:\s*[-–]){3,}|(?:Einladung|Bekanntmachung|Nichtamtlicher Teil)(?:\s|$))/i;

const sha256 = value => createHash("sha256").update(value).digest("hex");
const datum = (tt, mm, jjjj) => tagDesWerts(`${jjjj}-${mm}-${tt}`);

function originalAdresse(href) {
  if (typeof href !== "string") return null;
  const pfad = href.startsWith(ORIGIN + "/") ? href.slice(ORIGIN.length) : href;
  const teile = PDF_PFAD.exec(pfad);
  if (!teile || !Number(teile[2]) || teile[1].slice(2) !== teile[3]) return null;
  return { originalUrl: ORIGIN + pfad, ausgabenummer: String(Number(teile[2])), ausgabejahr: teile[1] };
}

function passendeAusgabe(ausgabe) {
  const link = originalAdresse(ausgabe?.originalUrl);
  return link && link.originalUrl === ausgabe.originalUrl && link.ausgabenummer === ausgabe.ausgabenummer
    && link.ausgabejahr === ausgabe.ausgabejahr && tagDesWerts(ausgabe.veroeffentlichtAm)?.slice(0, 4) === link.ausgabejahr;
}

function neuesteAusgabe({ url, html, abgerufenAm } = {}) {
  if (url !== INDEX_URL || !istUtcIso(abgerufenAm) || typeof html !== "string"
    || !html || Buffer.byteLength(html) > MAX_INDEX_BYTES) throw Error("havel-amtsblatt-index-ungueltig");
  const sichtbar = html.replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  const heute = berlinTagKey(new Date(abgerufenAm));
  const ueberschriften = [...sichtbar.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)];
  const jahrgaenge = ueberschriften.map((h, i) => ({
    jahr: /^Jahrgang (20\d{2})$/.exec(plain(h[1]))?.[1],
    abschnitt: sichtbar.slice(h.index + h[0].length, ueberschriften[i + 1]?.index)
  })).filter(h => h.jahr);
  jahrgaenge.sort((a, b) => b.jahr.localeCompare(a.jahr));
  const [aktueller, vorheriger] = jahrgaenge;
  if (!aktueller || aktueller.jahr > heute.slice(0, 4) || aktueller.jahr === vorheriger?.jahr)
    throw Error("havel-amtsblatt-index-ausgabe-ungueltig");
  const kandidaten = [];
  for (const [, beginn, inhalt] of aktueller.abschnitt.matchAll(/(<p\b[^>]*>)([\s\S]*?)<\/p\s*>/gi)) {
    const text = plain(inhalt);
    if (!/^Amtsblatt Nummer\b/i.test(text)) continue;
    const angabe = ANKUENDIGUNG.exec(text);
    const anker = beginn.toLowerCase() === "<p>"
      && /^\s*<a\s+href=(?:"([^"]+)"|'([^']+)')(?:\s+target="_blank")?\s*>[^<]*<\/a>\s*$/i.exec(inhalt);
    const link = originalAdresse(anker?.[1] ?? anker?.[2]);
    const veroeffentlichtAm = angabe && datum(angabe[2], angabe[3], angabe[4]);
    kandidaten.push({ ausgabenummer: angabe && String(Number(angabe[1])), ausgabejahr: angabe?.[4],
      veroeffentlichtAm, originalUrl: link?.originalUrl });
  }
  // Ein veröffentlichter Titel ohne eindeutigen Link darf nicht zugunsten einer
  // älteren Ausgabe ignoriert werden, auch wenn er außerhalb des belegten Markups steht.
  const sichtbarAnzahl = [...plain(aktueller.abschnitt).matchAll(/\bAmtsblatt Nummer\s+\d+,\s*erschienen am\b/gi)].length;
  if (!kandidaten.length || kandidaten.length !== sichtbarAnzahl
    || kandidaten.some(a => !passendeAusgabe(a) || a.ausgabejahr !== aktueller.jahr || a.veroeffentlichtAm > heute))
    throw Error("havel-amtsblatt-index-ausgabe-ungueltig");
  kandidaten.sort((a, b) => b.veroeffentlichtAm.localeCompare(a.veroeffentlichtAm)
    || Number(b.ausgabenummer) - Number(a.ausgabenummer));
  const [neueste, ...vorherige] = kandidaten;
  if (vorherige.some(a => a.ausgabejahr === neueste.ausgabejahr
    && (Number(a.ausgabenummer) >= Number(neueste.ausgabenummer)
      || a.veroeffentlichtAm === neueste.veroeffentlichtAm)))
    throw Error("havel-amtsblatt-index-mehrdeutig");
  for (const [, doppelt, einfach] of sichtbar.matchAll(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>/gi)) {
    const verlinkt = originalAdresse(doppelt ?? einfach);
    if (verlinkt && (verlinkt.ausgabejahr > neueste.ausgabejahr || (verlinkt.ausgabejahr === neueste.ausgabejahr
      && Number(verlinkt.ausgabenummer) > Number(neueste.ausgabenummer))))
      throw Error("havel-amtsblatt-index-ausgabe-ungueltig");
  }
  return neueste;
}

function beschlussnummern(seiten, ausgabe) {
  if (!Array.isArray(seiten) || !seiten.length || seiten.length > GRENZEN.maxPages
    || seiten.some(seite => typeof seite !== "string")
    || seiten.join("").length > GRENZEN.maxText) throw Error("havel-amtsblatt-pdf-text");
  const zeilen = seiten.map(seite => seite.split(/\r?\n/).map(zeile => zeile.replace(/\s+/gu, " ").trim()).filter(Boolean));
  const titelzeilen = zeilen[0].slice(0, 10).map(zeile => TITELTAG.exec(zeile)).filter(Boolean);
  const [titel] = titelzeilen;
  if (zeilen[0][0] !== "Amtsblatt" || zeilen[0][1] !== "für die Stadt Brandenburg an der Havel"
    || titelzeilen.length !== 1 || String(Number(titel[4])) !== ausgabe.ausgabenummer
    || datum(titel[1], titel[2], titel[3]) !== ausgabe.veroeffentlichtAm)
    throw Error("havel-amtsblatt-pdf-ausgabe-widerspruch");
  const beschluesse = new Map();
  for (let seite = 1; seite < zeilen.length; seite++) {
    const zeilenDerSeite = zeilen[seite];
    const kopf = zeilenDerSeite.findIndex(zeile => SVV_KOPF.test(zeile));
    if (kopf < 0) continue;
    const sitzung = SITZUNGSTAG.exec(zeilenDerSeite[kopf + 1] || "");
    const sitzungstag = sitzung && datum(sitzung[1], sitzung[2], sitzung[3]);
    if (!sitzungstag || sitzungstag > ausgabe.veroeffentlichtAm)
      throw Error("havel-amtsblatt-pdf-sitzungsbezug");
    const vorspann = kopf + 2 + Number(/^folgende Beschlüsse gefasst:$/i.test(zeilenDerSeite[kopf + 2] || ""));
    if (!OEFFENTLICH.test(zeilenDerSeite[vorspann] || "")) continue;
    // Folgeblätter haben keinen selbständigen Sektionsnachweis. Ausgewertet
    // wird der Abschnitt, dessen Kopf, Datum und Öffentlichkeit hier belegt sind.
    for (const zeile of zeilenDerSeite.slice(vorspann + 1)) {
      if (ABSCHNITTSENDE.test(zeile) || SVV_KOPF.test(zeile)
        || /Sitzung der Stadtverordnetenversammlung|^[-–].+[-–]$/i.test(zeile)) break;
      const nummer = /^Beschluss-Nr\.\s+([1-9]\d{0,5}\/20\d{2})$/i.exec(zeile)?.[1];
      if (!nummer) continue;
      if (beschluesse.has(nummer)) throw Error("havel-amtsblatt-pdf-doppelte-nummer");
      beschluesse.set(nummer, { sitzungstag, nummer });
    }
  }
  if (beschluesse.size > 40) throw Error("havel-amtsblatt-pdf-beschlusslimit");
  return [...beschluesse.values()];
}

function standHash(stand) {
  const { indexUrl, originalUrl, ausgabenummer, ausgabejahr, veroeffentlichtAm, abgerufenAm, pdfSha256, beschluesse } = stand;
  return sha256(JSON.stringify([ROHFELD, indexUrl, originalUrl, ausgabenummer, ausgabejahr, veroeffentlichtAm,
    abgerufenAm, pdfSha256, beschluesse.map(({ sitzungstag, nummer }) => [sitzungstag, nummer])]));
}

function leseAmtsblattstand(doc = {}) {
  if (!doc || typeof doc !== "object") return null;
  const stand = Object.hasOwn(doc, "landes_havel_amtsblatt") ? doc.landes_havel_amtsblatt : doc.raw?.[ROHFELD];
  if (!stand || stand.version !== 1 || Object.keys(stand).length !== 10 || stand.indexUrl !== INDEX_URL
    || !passendeAusgabe(stand) || !AUSGABE.test(stand.ausgabenummer)
    || !istUtcIso(stand.abgerufenAm) || stand.veroeffentlichtAm > berlinTagKey(new Date(stand.abgerufenAm))
    || !HASH.test(stand.pdfSha256 || "") || !HASH.test(stand.belegHash || "")
    || doc.id !== "rd-" + stand.belegHash || doc.content_hash !== stand.belegHash
    || doc.url !== stand.originalUrl || (doc.canonical_url && doc.canonical_url !== stand.originalUrl
      && doc.canonical_url !== stand.originalUrl.replace("https://www.", "https://"))
    || doc.source_id !== SOURCE_ID || doc.source_type !== "parliament"
    || !Array.isArray(stand.beschluesse) || stand.beschluesse.length > 40) return null;
  const nummern = new Set();
  for (const b of stand.beschluesse) {
    if (!b || Object.keys(b).length !== 2 || !tagDesWerts(b.sitzungstag) || b.sitzungstag > stand.veroeffentlichtAm
      || typeof b.nummer !== "string" || !BESCHLUSS.test(b.nummer) || nummern.has(b.nummer)) return null;
    nummern.add(b.nummer);
  }
  return stand.belegHash === standHash(stand) ? stand : null;
}

async function amtsblattRohdokument({ ausgabe, url, bytes, abgerufenAm, signal,
  pdfText = require("./quellen-bundestag-termine-pdf").lesen } = {}) {
  if (!passendeAusgabe(ausgabe) || url !== ausgabe.originalUrl || !istUtcIso(abgerufenAm)
    || ausgabe.veroeffentlichtAm > berlinTagKey(new Date(abgerufenAm))
    || !Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_PDF_BYTES)
    throw Error("havel-amtsblatt-pdf-quelle-ungueltig");
  signal?.throwIfAborted();
  const pdfSha256 = sha256(bytes);
  const seiten = await pdfText(bytes, { signal, grenzen: GRENZEN });
  signal?.throwIfAborted();
  const { ausgabenummer, ausgabejahr, veroeffentlichtAm } = ausgabe;
  const basis = { version: 1, indexUrl: INDEX_URL, originalUrl: url, ausgabenummer, ausgabejahr, veroeffentlichtAm,
    abgerufenAm, pdfSha256, beschluesse: beschlussnummern(seiten, ausgabe) };
  const stand = { ...basis, belegHash: standHash(basis) };
  const row = { id: "rd-" + stand.belegHash, content_hash: stand.belegHash, url, canonical_url: url,
    source_id: SOURCE_ID, source_name: "Stadt Brandenburg an der Havel", source_type: "parliament",
    published_at: null, retrieved_at: abgerufenAm, title: "Amtliche Beschlussveröffentlichungen",
    raw: { [ROHFELD]: stand } };
  if (!leseAmtsblattstand(row)) throw Error("havel-amtsblatt-stand-ungueltig");
  return row;
}

module.exports = { INDEX_URL, SOURCE_ID, ROHFELD, MAX_INDEX_BYTES, MAX_PDF_BYTES,
  neuesteAusgabe, amtsblattRohdokument, leseAmtsblattstand };
