"use strict";

const { isDeepStrictEqual } = require("node:util");
const { berlinTagKey } = require("./briefing-frische");
const { istUtcIso, tagDesWerts } = require("./brandenburg-landtag-presseartikelstand");
const { allFields, parseGermanDate } = require("./quellenarchitektur/pardok-parser");
const { hash } = require("./quellen-bundestag-termine");

const SOURCE_ID = "bb-plenum";
const SOURCE_NAME = "Parlamentsdokumentation, Landtag Brandenburg";
const HOST = "parlamentsdokumentation.brandenburg.de";
const URL = "https://www." + HOST + "/opendata/exportWP8.xml";
const MAX_XML_BYTES = 20 * 1024 * 1024;
const ROHFELD = "helmutBrandenburgWp8Serienstand";
const DOKUMENTTYP = "brandenburg-wp8-serienstand";
const TITEL = "Brandenburg – Parlamentsdokumente WP8";
const MAX_DOKUMENTE = 60;
const MAX_TITEL = 500;
const TAGE = 7;

// Literal aus dem amtlichen WP8-Original. Es wird nur übersprungen; weder die
// entfernte DTD noch Entities, Includes oder zusätzliche Deklarationen werden ausgewertet.
const EXPORT_DTD = '<!DOCTYPE Export PUBLIC "-//Landtag NRW//DTD Parlamentsspiegel Export 1.0//DE" "http://www.parlamentsspiegel.de/dtd/export1.dtd">';
const START = /^(?:\uFEFF)?(?:<\?xml version="1\.0" encoding="utf-8"\s*\?>)?\s*/;
const TAG = /<(\/?)([A-Za-z_][\w.:-]*)(?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*(\/?)>/y;
const ATTRIBUT = /\s+([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const DOKUMENTART = new Map([["Drs", "drucksache"], ["Drucksache", "drucksache"],
  ["PlPr", "plenarprotokoll"], ["Plenarprotokoll", "plenarprotokoll"],
  ["APr", "ausschussprotokoll"], ["Ausschussprotokoll", "ausschussprotokoll"]]);
const VORGANGSTYP = new Map(["Anfrage", "Antrag", "Debatte", "Gesetzgebung", "Sonstiges"]
  .map(typ => [typ, typ]).concat([["Gesetz", "Gesetzgebung"]]));
const BERATUNG = new Map([["Behandlung im Plenum", "im-plenum-behandelt"],
  ["Behandlung im Ausschuss", "im-ausschuss-behandelt"]]);
const BERATUNGSART = { plenarprotokoll: "im-plenum-behandelt", ausschussprotokoll: "im-ausschuss-behandelt" };
const PDF_ART = { drs: "drucksache", plpr: "plenarprotokoll", apr: "ausschussprotokoll" };
const PDF = /^https:\/\/www\.parlamentsdokumentation\.brandenburg\.de\/starweb\/LBB\/ELVIS\/parladoku\/w8\/(drs|plpr|apr)\/(?:ab_\d{1,8}\/)?([a-zA-Z0-9_-]{1,120})\.pdf$/;
const VORGANGSNUMMER = /^V-[1-9]\d{0,11}$/;
const NUMMER = /^8\/[1-9]\d{0,7}$/;
const EXPORT_FELDER = ["version", "originalUrl", "wahlperiode", "abgerufenAm", "seit", "dokumente", "begrenzt", "belegHash"];
const LEGACY_DOKUMENT_FELDER = ["vorgangsnummer", "vorgangstyp", "dokumentart", "dokumentnummer",
  "dokumentdatum", "originalUrl", "beratungsstand"];
const DOKUMENT_FELDER = ["vorgangsnummer", "vorgangstyp", "dokumentart", "dokumentnummer",
  "titel", "dokumentdatum", "originalUrl", "beratungsstand"];
const VORGANG_FELDER = new Set(["VNr", "VID", "VFunktion", "VTyp", "VTypL"]);
const DIREKTE_DOKUMENT_FELDER = new Set(["Wp", "DHerk", "DokArt", "DokArtL", "DokTyp", "DokTypL", "DokNr", "DokDat", "LokURL"]);
const EXAKTE_TAGNAMEN = new Map(["Export", "Vorgang", "Dokument", ...VORGANG_FELDER, ...DIREKTE_DOKUMENT_FELDER]
  .map(name => [name.toLowerCase(), name]));

function fehler(grund) { throw new Error("brandenburg-wp8-serie-" + grund); }

// Das amtliche Format ist namespace-frei. Ein nicht leerer Default-Namensraum
// (xmlns="...") wuerde unprefixierte Autoritaetsnamen erben und wird deshalb
// als Strukturverstoss gewertet; xmlns="" bleibt namespace-frei zulaessig.
function fremderStandardNamensraum(lexem, name) {
  ATTRIBUT.lastIndex = name.length + 1;
  let attribut;
  while ((attribut = ATTRIBUT.exec(lexem)) !== null) {
    if (attribut[1] === "xmlns" && (attribut[2] ?? attribut[3]) !== "") return true;
  }
  return false;
}

// Nur das direkte <Titel>-Kind unter Export/Vorgang/Dokument ist der
// dokumentarische Titel. Titel in Fundst_2C oder unter Urheber tragen keine
// Dokumentfakten und duerfen Kommentare/Kind-Markup behalten.
function istDirekterDokumentTitel(stapel) {
  return stapel.length === 4 && stapel[0] === "Export" && stapel[1] === "Vorgang"
    && stapel[2] === "Dokument" && stapel[3] === "Titel";
}

// Die Bestands-Extraktoren arbeiten lexikalisch. Vor der Feldextraktion sichern
// wir einen vollständigen, eindeutigen Export mit exakt gebundenen Feldebenen.
function pruefeExport(xml) {
  if (typeof xml !== "string" || !xml.length || Buffer.byteLength(xml, "utf8") > MAX_XML_BYTES) fehler("xml-groesse");
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFD]/.test(xml)) fehler("xml-zeichen");
  let start = START.exec(xml)[0].length;
  if (xml.startsWith(EXPORT_DTD, start)) start += EXPORT_DTD.length;
  const stapel = [];
  let wurzel = false;
  let ende = start;
  const sauber = [];
  while (ende < xml.length) {
    const tagAnfang = xml.indexOf("<", ende);
    const inhalt = xml.slice(ende, tagAnfang === -1 ? xml.length : tagAnfang);
    const ebene = stapel.length;
    if (ebene <= 1 && inhalt.trim()) fehler("xml-struktur");
    if (tagAnfang === -1) break;
    if (xml.startsWith("<!--", tagAnfang)) {
      const kommentarEnde = xml.indexOf("--", tagAnfang + 4);
      if (kommentarEnde < 0 || !xml.startsWith("-->", kommentarEnde)) fehler("xml-kommentar");
      if (istDirekterDokumentTitel(stapel)) fehler("xml-struktur");
      sauber.push(xml.slice(start, tagAnfang));
      start = ende = kommentarEnde + 3;
      continue;
    }
    TAG.lastIndex = tagAnfang;
    const tag = TAG.exec(xml);
    if (!tag) fehler("xml-deklaration-oder-markup");
    const [lexem, schliessend, name, leer] = tag;
    if (schliessend) {
      if (leer || lexem.slice(name.length + 2, -1).trim()
          || stapel.pop() !== name) fehler("xml-struktur");
    } else {
      const eltern = stapel.at(-1);
      const imVorgang = stapel[1] === "Vorgang";
      const exakt = EXAKTE_TAGNAMEN.get(name.split(":").at(-1).toLowerCase());
      if (istDirekterDokumentTitel(stapel) || fremderStandardNamensraum(lexem, name)) fehler("xml-struktur");
      if ((!ebene && (name !== "Export" || wurzel || leer)) || (ebene === 1 && !["Vorgang", "Fundst_2C"].includes(name))
          || (exakt && exakt !== name)
          || (name === "Vorgang" && eltern !== "Export") || (name === "Dokument" && eltern !== "Vorgang")
          || (imVorgang && VORGANG_FELDER.has(name) && eltern !== "Vorgang")
          || (imVorgang && DIREKTE_DOKUMENT_FELDER.has(name) && eltern !== "Dokument") || ebene > 24)
        fehler("xml-struktur");
      if (!ebene) wurzel = true;
      if (!leer) stapel.push(name);
    }
    ende = TAG.lastIndex;
  }
  if (!wurzel || stapel.length) fehler("xml-unvollstaendig");
  sauber.push(xml.slice(start));
  return sauber.join("");
}

function einFeld(block, feld) {
  const werte = feldWerte(block, feld);
  return werte.length === 1 ? werte[0] : null;
}

// Direkte Kindbloecke mit denselben TAG-Grenzen wie pruefeExport. Auch ein
// Schliess-Tag mit Leerraum vor '>' (z. B. </Dokument >) begrenzt den Block,
// anders als die regex-basierte Bestandsfunktion.
function direkteKinder(block, name) {
  const kinder = [];
  let tiefe = 0;
  let start = -1;
  let ende = 0;
  while (ende < block.length) {
    const tagAnfang = block.indexOf("<", ende);
    if (tagAnfang === -1) break;
    TAG.lastIndex = tagAnfang;
    const tag = TAG.exec(block);
    if (!tag) fehler("xml-struktur");
    const [, schliessend, tagName, leer] = tag;
    if (schliessend) {
      tiefe -= 1;
      if (start !== -1 && tiefe === 1) {
        kinder.push(block.slice(start, TAG.lastIndex));
        start = -1;
      }
    } else {
      if (tiefe === 1 && tagName === name && start === -1) {
        if (leer) kinder.push(block.slice(tagAnfang, TAG.lastIndex));
        else start = tagAnfang;
      }
      if (!leer) tiefe += 1;
    }
    ende = TAG.lastIndex;
  }
  return kinder;
}

// Direkte Kindinhalte eines Blocks mit denselben TAG-Grenzen wie pruefeExport.
function direkteInhalte(block, name) {
  const inhalte = [];
  let tiefe = 0;
  let inhaltAb = -1;
  let ende = 0;
  while (ende < block.length) {
    const tagAnfang = block.indexOf("<", ende);
    if (tagAnfang === -1) break;
    TAG.lastIndex = tagAnfang;
    const tag = TAG.exec(block);
    if (!tag) fehler("xml-struktur");
    const [, schliessend, tagName, leer] = tag;
    if (schliessend) {
      tiefe -= 1;
      if (inhaltAb !== -1 && tiefe === 1) {
        inhalte.push(block.slice(inhaltAb, tagAnfang));
        inhaltAb = -1;
      }
    } else {
      if (tiefe === 1 && tagName === name && inhaltAb === -1) {
        if (leer) inhalte.push("");
        else inhaltAb = TAG.lastIndex;
      }
      if (!leer) tiefe += 1;
    }
    ende = TAG.lastIndex;
  }
  return inhalte;
}

function feldWerte(block, feld) {
  return direkteInhalte(block, feld)
    .map(inhalt => allFields(`<${feld}>${inhalt}</${feld}>`, feld)[0])
    .filter(Boolean);
}

// Direkte <Titel>-Kinder genau dieses <Dokument>-Blocks, mit demselben
// lexikalischen TAG-Stapel wie pruefeExport. Verschachtelte Titel (z. B. unter
// <Urheber>) und praefixierte Fremdtitel (x:Titel) sind keine Dokumenttitel;
// nicht leere Default-Namensraeume weist bereits pruefeExport ab.
function direkteTitel(block) {
  return direkteInhalte(block, "Titel");
}

// XML-Zeichenreferenzen im Direkttext genau einmal aufloesen; nach der
// Dekodierung entstehende Zeichenfolgen wie &amp; werden nicht erneut dekodiert.
const TITEL_REFERENZ = /&(?:lt|gt|quot|apos|amp|#x[0-9a-fA-F]+|#[0-9]+);/g;
const zeichenzahl = wert => Array.from(wert).length;
const gueltigesXmlZeichen = punkt => punkt === 0x9 || punkt === 0xA || punkt === 0xD
  || (punkt >= 0x20 && punkt <= 0xD7FF)
  || (punkt >= 0xE000 && punkt <= 0xFFFD)
  || (punkt >= 0x10000 && punkt <= 0x10FFFF);
function dekodiereTiteltext(text) {
  return String(text).replace(TITEL_REFERENZ, referenz => {
    if (referenz === "&lt;") return "<";
    if (referenz === "&gt;") return ">";
    if (referenz === "&quot;") return "\"";
    if (referenz === "&apos;") return "'";
    if (referenz === "&amp;") return "&";
    const zahl = /^&#(?:x([0-9a-fA-F]+)|([0-9]+));$/.exec(referenz);
    if (!zahl) return referenz;
    const punkt = parseInt(zahl[1] ?? zahl[2], zahl[1] ? 16 : 10);
    if (!gueltigesXmlZeichen(punkt)) fehler("xml-zeichen");
    return String.fromCodePoint(punkt);
  });
}

// Dokumentarischer Titel aus dem amtlichen Export, Optionalfeld. Ein mehrdeutiger
// oder überlanger Titel wird nicht gekürzt oder geraten, sondern sperrt die Serie.
function dokumentTitel(block) {
  const roh = direkteTitel(block);
  if (roh.length > 1) fehler("dokumenttitel");
  if (!roh.length) return null;
  const wert = dekodiereTiteltext(roh[0]).replace(/\s+/g, " ").trim();
  if (!wert) return null;
  if (zeichenzahl(wert) > MAX_TITEL) fehler("dokumenttitel");
  return wert;
}

function beschriftung(block, lang, kurz, tabelle) {
  const erster = tabelle.get(einFeld(block, lang));
  const zweiter = tabelle.get(einFeld(block, kurz));
  return erster && zweiter && erster !== zweiter ? null : erster || zweiter || null;
}

function wpNummer(wert) {
  const nummer = /^(?:8|08)\/0*([1-9]\d{0,7})$/.exec(wert || "");
  return nummer ? `8/${nummer[1]}` : null;
}

function pdfGebunden(url, art, nummer) {
  const adresse = typeof url === "string" ? PDF.exec(url) : null;
  if (!adresse || adresse[0] !== url || PDF_ART[adresse[1]] !== art) return false;
  if (art === "ausschussprotokoll" && !nummer) return true;
  return Boolean(nummer && /^\d{1,8}$/.test(adresse[2]) && Number(adresse[2]) === Number(nummer.slice(2)));
}

function dokumenteAusVorgang(vorgang, seit, heute) {
  // Dokumentblöcke stammen vollständig aus genau diesem Vorgang. Ein delete-
  // Stub ist keine Aussage gegen einen ebenfalls veröffentlichten Vollrecord.
  const dokumente = direkteKinder(vorgang, "Dokument");
  const funktionen = feldWerte(vorgang, "VFunktion");
  if (funktionen.length > 1 || funktionen.includes("delete")) return [];
  const vorgangsnummer = einFeld(vorgang, "VNr");
  const ids = feldWerte(vorgang, "VID");
  if (!vorgangsnummer || !VORGANGSNUMMER.test(vorgangsnummer) || ids.length > 1
      || (ids.length && ids[0] !== vorgangsnummer)) return [];
  const vorgangstyp = beschriftung(vorgang, "VTypL", "VTyp", VORGANGSTYP);
  const fakten = [];
  for (const dokument of dokumente) {
    if (einFeld(dokument, "Wp") !== "8") continue;
    const herkunft = feldWerte(dokument, "DHerk");
    if (herkunft.length > 1 || (herkunft.length && herkunft[0] !== "BRA")) continue;
    const dokumentdatum = parseGermanDate(einFeld(dokument, "DokDat"));
    if (!tagDesWerts(dokumentdatum) || dokumentdatum < seit || dokumentdatum > heute) continue;
    const dokumentart = beschriftung(dokument, "DokArtL", "DokArt", DOKUMENTART);
    if (!dokumentart) continue;
    const vorhandeneNummer = einFeld(dokument, "DokNr");
    const nummer = wpNummer(vorhandeneNummer);
    if (!nummer && dokumentart !== "ausschussprotokoll") continue;
    if (!nummer && /^\d{1,2}\//.test(vorhandeneNummer || "")) continue;
    const links = [...new Set(feldWerte(dokument, "LokURL"))];
    const pdfs = links.filter(link => PDF.test(link));
    if (pdfs.length !== 1) continue;
    const [originalUrl] = pdfs;
    const dokumentnummer = dokumentart === "ausschussprotokoll" && !pdfGebunden(originalUrl, dokumentart, nummer) ? null : nummer;
    if (!pdfGebunden(originalUrl, dokumentart, dokumentnummer)) continue;
    const behandlung = beschriftung(dokument, "DokTypL", "DokTyp", BERATUNG);
    const beratungsstand = behandlung === BERATUNGSART[dokumentart] ? behandlung : null;
    const titel = dokumentTitel(dokument);
    fakten.push({ vorgangsnummer, vorgangstyp, dokumentart, dokumentnummer, titel, dokumentdatum, originalUrl, beratungsstand });
  }
  return fakten;
}

const vergleich = (a, b) => a < b ? -1 : Number(a > b);
const fachschluessel = d => `${d.vorgangsnummer}|${d.dokumentart}|${d.dokumentart === "ausschussprotokoll" ? d.originalUrl : d.dokumentnummer}`;
const reihenfolge = (a, b) => vergleich(b.dokumentdatum, a.dokumentdatum) || vergleich(fachschluessel(a), fachschluessel(b));
const exakt = (wert, felder) => wert && typeof wert === "object" && !Array.isArray(wert)
  && Object.keys(wert).length === felder.length && felder.every(feld => Object.hasOwn(wert, feld));

function abrufzeit(abgerufenAm) {
  if (!istUtcIso(abgerufenAm)) return null;
  const heute = berlinTagKey(new Date(abgerufenAm));
  const start = new Date(`${heute}T00:00:00.000Z`);
  start.setUTCDate(start.getUTCDate() - (TAGE - 1));
  return { heute, seit: start.toISOString().slice(0, 10) };
}

function dokumentGueltig(d, seit, heute) {
  // Zeilen aus der Zeit vor der Titel-Folgemigration tragen keinen `titel`-Schluessel.
  // Ihre bestehende Hash-/Quittungsbindung bleibt gueltig; neue Zeilen tragen `titel`
  // ausdruecklich (Zeichenkette oder null).
  const mitTitel = exakt(d, DOKUMENT_FELDER);
  const ohneTitel = !mitTitel && exakt(d, LEGACY_DOKUMENT_FELDER);
  return (mitTitel || ohneTitel) && typeof d.vorgangsnummer === "string" && VORGANGSNUMMER.exec(d.vorgangsnummer)?.[0] === d.vorgangsnummer
    && (d.vorgangstyp === null || (VORGANGSTYP.get(d.vorgangstyp) === d.vorgangstyp))
    && tagDesWerts(d.dokumentdatum) && d.dokumentdatum >= seit && d.dokumentdatum <= heute
    && (d.dokumentnummer === null ? d.dokumentart === "ausschussprotokoll"
      : typeof d.dokumentnummer === "string" && NUMMER.exec(d.dokumentnummer)?.[0] === d.dokumentnummer)
    && (ohneTitel || d.titel === null || (typeof d.titel === "string" && zeichenzahl(d.titel) > 0
      && zeichenzahl(d.titel) <= MAX_TITEL && d.titel === d.titel.trim()))
    && pdfGebunden(d.originalUrl, d.dokumentart, d.dokumentnummer)
    && (d.beratungsstand === null || (typeof d.beratungsstand === "string" && d.beratungsstand === BERATUNGSART[d.dokumentart]));
}

function leseStand(row) {
  const stand = row?.raw?.[ROHFELD];
  if (!exakt(stand, EXPORT_FELDER)) return null;
  const zeit = abrufzeit(stand.abgerufenAm);
  if (!zeit || stand.version !== 1 || stand.originalUrl !== URL || stand.wahlperiode !== "8" || stand.seit !== zeit.seit
      || typeof stand.begrenzt !== "boolean" || !Array.isArray(stand.dokumente) || stand.dokumente.length > MAX_DOKUMENTE
      || (stand.begrenzt && stand.dokumente.length !== MAX_DOKUMENTE)
      || row.source_id !== SOURCE_ID || row.source_name !== SOURCE_NAME || row.source_type !== "parliament"
      || row.url !== URL || row.canonical_url !== URL || row.title !== TITEL || row.document_type !== DOKUMENTTYP
      || row.link_type !== "direct" || row.wahlperiode !== "8" || row.published_at !== null || row.summary != null
      || Date.parse(row.retrieved_at) !== Date.parse(stand.abgerufenAm)
      || row.id !== `rd-${stand.belegHash}` || row.content_hash !== stand.belegHash) return null;
  const kennungen = new Set();
  for (const [index, dokument] of stand.dokumente.entries()) {
    if (!dokumentGueltig(dokument, zeit.seit, zeit.heute)) return null;
    const schluessel = fachschluessel(dokument);
    if (kennungen.has(schluessel) || (index > 0 && reihenfolge(stand.dokumente[index - 1], dokument) >= 0)) return null;
    kennungen.add(schluessel);
  }
  const { belegHash, ...basis } = stand;
  return belegHash === hash(basis) ? stand : null;
}

function serienRohdokument({ url, xml, abgerufenAm } = {}) {
  const zeit = abrufzeit(abgerufenAm);
  if (url !== URL || !zeit) fehler("anfrage");
  const exportXml = pruefeExport(xml);
  const dokumente = new Map();
  for (const vorgang of direkteKinder(exportXml, "Vorgang")) {
    for (const dokument of dokumenteAusVorgang(vorgang, zeit.seit, zeit.heute)) {
      const schluessel = fachschluessel(dokument);
      const alterStand = dokumente.get(schluessel);
      if (!alterStand) {
        dokumente.set(schluessel, dokument);
        continue;
      }
      const { titel: altTitel, ...altBasis } = alterStand;
      const { titel: neuTitel, ...neuBasis } = dokument;
      if (!isDeepStrictEqual(altBasis, neuBasis)
          || (altTitel !== null && neuTitel !== null && altTitel !== neuTitel)) fehler("dokumentkonflikt");
      dokumente.set(schluessel, { ...alterStand, titel: neuTitel ?? altTitel ?? null });
    }
  }
  const basis = { version: 1, originalUrl: URL, wahlperiode: "8", abgerufenAm, seit: zeit.seit,
    dokumente: [...dokumente.values()].sort(reihenfolge).slice(0, MAX_DOKUMENTE), begrenzt: dokumente.size > MAX_DOKUMENTE };
  const belegHash = hash(basis);
  const row = { id: `rd-${belegHash}`, content_hash: belegHash, url, canonical_url: url, title: TITEL,
    source_id: SOURCE_ID, source_name: SOURCE_NAME, source_type: "parliament", document_type: DOKUMENTTYP,
    wahlperiode: "8", published_at: null, retrieved_at: abgerufenAm, link_type: "direct",
    raw: { [ROHFELD]: { ...basis, belegHash } } };
  if (!leseStand(row)) fehler("rohbindung");
  return row;
}

module.exports = { SOURCE_ID, SOURCE_NAME, URL, HOST, MAX_XML_BYTES, ROHFELD, DOKUMENTTYP,
  MAX_DOKUMENTE, MAX_TITEL, serienRohdokument, leseStand };
