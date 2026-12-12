"use strict";

const { berlinTagKey } = require("./briefing-frische");
const { datum: deutschesDatum, hash, htmlOhneVorbehalt } = require("./quellen-bundestag-termine");
const { lesen } = require("./quellen-bundestag-termine-pdf");

const SOURCE_ID = "bundestag-abstimmungslisten";
const HOST = "https://www.bundestag.de";
const INDEX_URL = HOST + "/parlament/plenum/abstimmung/liste";
const LISTEN_PFAD = "/ajax/filterlist/de/parlament/plenum/abstimmung/liste/462112-462112";
const LISTEN_URL = HOST + LISTEN_PFAD;
const ROHFELD = "helmutBundestagAbstimmungsstand";
const DOKUMENTTYP = "bundestag_abstimmungsstand";
const TITEL = "Namentliche Abstimmungen des Deutschen Bundestages";
const QUELLE = "Deutscher Bundestag";
const MAX_BYTES = 512 * 1024;
const MAX_HTML_BYTES = 512 * 1024;
const MAX_ORIGINALE = 6;
const MAX_ZEILEN = 60;
const SHA256 = /^[a-f0-9]{64}$/;
const UHRZEIT = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const ZAHLEN = {
  abgegeben: "Abgegebene Stimmen insgesamt",
  nichtAbgegeben: "Nicht abgegebene Stimmen",
  ja: "Ja-Stimmen",
  nein: "Nein-Stimmen",
  enthaltungen: "Enthaltungen",
  ungueltig: "Ungültige"
};

function pdfVerweis(url) {
  const adresse = typeof url === "string"
    && /^https:\/\/www\.bundestag\.de\/resource\/blob\/[1-9]\d{0,14}\/(\d{4})(\d{2})(\d{2})_([1-9]\d{0,2})\.pdf$/.exec(url);
  if (!adresse || adresse[0] !== url) return null;
  const [, jahr, monat, tag, nummer] = adresse;
  const datum = deutschesDatum(`${tag}.${monat}.${jahr}`);
  return datum ? { url, datum, abstimmungsnummer: Number(nummer) } : null;
}

function einzigeAngabe(text, muster, feld) {
  const treffer = [...text.matchAll(muster)];
  if (treffer.length !== 1) throw Error("Abstimmungsnachweis: " + feld + " fehlt oder ist mehrdeutig");
  return treffer[0].slice(1);
}

function auswerten(seite, originalUrl, sha256) {
  const original = pdfVerweis(originalUrl);
  if (!original || !istHash(sha256)) throw Error("Abstimmungsnachweis: Originalbindung ungültig");
  const { datum, abstimmungsnummer } = original;
  const text = seite.normalize("NFC").replace(/[\t\u00a0\u202f ]+/gu, " ");
  const [sitzung] = einzigeAngabe(text, /^ *(\d{1,4})\. Sitzung des Deutschen Bundestages *$/gm, "Sitzung");
  const [nummer] = einzigeAngabe(text, /^ *Endgültiges Ergebnis der Namentlichen Abstimmung Nr\. ([1-9]\d{0,2}) *$/gim, "endgültige Abstimmungsnummer");
  const [tagImPdf, monatImPdf, jahrImPdf, beginn] = einzigeAngabe(text,
    /^ *Berlin, den (\d{2})\.(\d{2})\.(\d{4}) +Beginn: +([01]\d:[0-5]\d|2[0-3]:[0-5]\d) *$/gm, "Datum und Beginn");
  const [ende] = einzigeAngabe(text, /^ *Ende: +([01]\d:[0-5]\d|2[0-3]:[0-5]\d) *$/gm, "Ende");
  if (!Number(sitzung) || Number(nummer) !== abstimmungsnummer || `${jahrImPdf}-${monatImPdf}-${tagImPdf}` !== datum || ende < beginn)
    throw Error("Abstimmungsnachweis: widersprüchliche Originalangaben");

  const [zuordnung] = einzigeAngabe(text, /^ *Drucksachen? +([^\n]+)$/gm, "Drucksachen");
  const teile = zuordnung.trim().replace(/,? und /g, ", ").split(/, */u);
  const drucksachen = teile.map(teil => {
    const beleg = /^(\d{1,2}\/[1-9]\d{0,6})(?: Buchstabe ([a-z]))?$/.exec(teil);
    if (!beleg) throw Error("Abstimmungsnachweis: Drucksachenbezug ungültig");
    const [, nummer, buchstabe] = beleg;
    return buchstabe ? { nummer, buchstabe } : { nummer };
  });
  if (drucksachen.length > 12 || new Set(drucksachen.map(d => d.nummer)).size !== drucksachen.length)
    throw Error("Abstimmungsnachweis: mehrdeutiger Drucksachenbezug");
  const stimmen = Object.fromEntries(Object.entries(ZAHLEN).map(([feld, bezeichnung]) => {
    const [zahl] = einzigeAngabe(text, new RegExp(`^ *${bezeichnung}: +(\\d{1,4}) *$`, "gm"), bezeichnung);
    return [feld, Number(zahl)];
  }));
  if (stimmen.abgegeben !== stimmen.ja + stimmen.nein + stimmen.enthaltungen + stimmen.ungueltig
    || stimmen.abgegeben <= 0 || stimmen.abgegeben + stimmen.nichtAbgegeben > 1000)
    throw Error("Abstimmungsnachweis: Stimmensummen widersprechen sich");

  return { quelle: QUELLE, originalUrl, sha256, datum, sitzung: Number(sitzung),
    abstimmungsnummer, beginn, ende, zeitzone: "Europe/Berlin", drucksachen, stimmen };
}

async function ausPdf(bytes, originalUrl, sha256, { signal, pdfText } = {}) {
  const grenzen = { maxBytes: MAX_BYTES, maxPages: 1, maxText: 12000, seitenKappen: true };
  const [seite] = await (pdfText || lesen)(bytes, { signal, grenzen });
  signal?.throwIfAborted();
  return auswerten(seite, originalUrl, sha256);
}

function fehler(grund) {
  throw Error("bundestag-abstimmungslisten-" + grund);
}

function istHash(value) {
  return typeof value === "string" && value.length === 64 && SHA256.test(value);
}

function quellHtml(html) {
  if (typeof html !== "string" || !html.trim() || Buffer.byteLength(html) > MAX_HTML_BYTES)
    fehler("html-groesse");
  return htmlOhneVorbehalt(html);
}

function listenEndpunkt({ url, html }) {
  if (url !== INDEX_URL) fehler("index-adresse");
  const werte = [...quellHtml(html).replace(/&quot;/g, '"').matchAll(/"endpoint"\s*:\s*"([^"]+)"/g)]
    .map(treffer => treffer[1]).filter(wert => wert.includes("/parlament/plenum/abstimmung/liste/"));
  if (werte.length !== 1 || werte[0] !== LISTEN_PFAD) fehler("listen-endpunkt");
  return LISTEN_URL;
}

function zeitraum(abgerufenAm) {
  if (typeof abgerufenAm !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(abgerufenAm))
    return null;
  const zeit = new Date(abgerufenAm);
  if (!Number.isFinite(+zeit) || zeit.toISOString() !== abgerufenAm.replace(/(\d\d:\d\d:\d\d)Z$/, "$1.000Z"))
    return null;
  const bis = berlinTagKey(zeit);
  if (!istTag(bis)) return null;
  const von = new Date(Date.parse(bis + "T00:00:00Z") - 6 * 86400000).toISOString().slice(0, 10);
  return { von, bis };
}

const juengerZuerst = (a, b) => b.datum.localeCompare(a.datum) || b.abstimmungsnummer - a.abstimmungsnummer;
const kennung = original => original.datum + "/" + original.abstimmungsnummer;
const listenluecke = (datum, abstimmungsnummer, grund) =>
  ({ datum, abstimmungsnummer, originalUrl: null, sha256: null, grund });

function originaleAusListe({ url, html, abgerufenAm }) {
  if (url !== LISTEN_URL) fehler("listen-adresse");
  const fenster = zeitraum(abgerufenAm);
  if (!fenster) fehler("abrufzeit");
  const templates = [...quellHtml(html).matchAll(/<template\s+data-js-document-results=(?:"table"|'table')\s*>([\s\S]*?)<\/template\s*>/gi)];
  if (templates.length !== 1) fehler("listenformat");
  const tabellenHtml = templates[0][1];
  const zeilen = [...tabellenHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)];
  if (!zeilen.length || zeilen.length > MAX_ZEILEN
    || zeilen.length !== [...tabellenHtml.matchAll(/<tr\b/gi)].length
    || zeilen.length !== [...tabellenHtml.matchAll(/<\/tr\s*>/gi)].length) fehler("listenzeilen");

  const luecken = [];
  const nachKennung = new Map();
  for (const [, zeile] of zeilen) {
    const ersteZelle = /^\s*<td\b[^>]*>([^<>]*)<\/td\s*>/i.exec(zeile);
    const datum = ersteZelle ? deutschesDatum(ersteZelle[1].replace(/&nbsp;|&#160;/g, " ")) : null;
    if (datum && datum < fenster.von) continue;
    if (!datum || datum > fenster.bis) {
      luecken.push(listenluecke(datum, null, datum ? "zukuenftiges-datum" : "listenformat"));
      continue;
    }

    const pdfLinks = [...zeile.matchAll(/<a\b[^>]*[\s]href\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)]
      .map(([, doppelt, einfach]) => doppelt ?? einfach).filter(href => /\.pdf(?:[?#]|$)/i.test(href));
    const original = pdfLinks.length === 1 ? pdfVerweis(pdfLinks[0]) : null;
    if (!original || original.datum !== datum) {
      luecken.push(listenluecke(datum, null, "pdf-verweis"));
      continue;
    }
    const key = kennung(original);
    if (nachKennung.has(key)) {
      if (nachKennung.get(key)) luecken.push(listenluecke(datum, original.abstimmungsnummer, "mehrdeutiger-pdf-verweis"));
      nachKennung.set(key, null);
    } else {
      nachKennung.set(key, original);
    }
  }
  const geordnet = [...nachKennung.values()].filter(Boolean).sort(juengerZuerst);
  return { listenHash: hash(Buffer.from(html)), originale: geordnet.slice(0, MAX_ORIGINALE), luecken,
    gekappt: geordnet.length > MAX_ORIGINALE };
}

function felder(wert, schluessel) {
  return wert !== null && typeof wert === "object" && !Array.isArray(wert)
    && Object.keys(wert).length === schluessel.length
    && schluessel.every(key => Object.hasOwn(wert, key));
}

function richtigeOriginaldaten(wert, original) {
  return original && wert.datum === original.datum && wert.abstimmungsnummer === original.abstimmungsnummer;
}

function zahl(wert, maximum, minimum = 0) {
  return Number.isInteger(wert) && wert >= minimum && wert <= maximum;
}

function gueltigeAbstimmung(wert, originale) {
  if (!felder(wert, ["quelle", "originalUrl", "sha256", "datum", "sitzung", "abstimmungsnummer", "beginn", "ende",
    "zeitzone", "drucksachen", "stimmen"]) || wert.quelle !== QUELLE || wert.zeitzone !== "Europe/Berlin"
    || !richtigeOriginaldaten(wert, originale.get(wert.originalUrl)) || !istHash(wert.sha256) || !zahl(wert.sitzung, 9999, 1)
    || typeof wert.beginn !== "string" || wert.beginn.length !== 5 || !UHRZEIT.test(wert.beginn)
    || typeof wert.ende !== "string" || wert.ende.length !== 5 || !UHRZEIT.test(wert.ende) || wert.ende < wert.beginn
    || !Array.isArray(wert.drucksachen) || !zahl(wert.drucksachen.length, 12, 1)
    || !felder(wert.stimmen, Object.keys(ZAHLEN)) || !Object.values(wert.stimmen).every(n => zahl(n, 1000))) return false;
  const { abgegeben, nichtAbgegeben, ja, nein, enthaltungen, ungueltig } = wert.stimmen;
  return abgegeben > 0 && abgegeben + nichtAbgegeben <= 1000 && abgegeben === ja + nein + enthaltungen + ungueltig
    && wert.drucksachen.every(d => (felder(d, ["nummer"]) || felder(d, ["nummer", "buchstabe"])
      && typeof d.buchstabe === "string" && d.buchstabe.length === 1 && /^[a-z]$/.test(d.buchstabe))
      && typeof d.nummer === "string" && /^\d{1,2}\/[1-9]\d{0,6}$/.exec(d.nummer)?.[0] === d.nummer)
    && new Set(wert.drucksachen.map(d => d.nummer)).size === wert.drucksachen.length;
}

function istTag(wert) {
  return typeof wert === "string" && /^\d{4}-\d\d-\d\d$/.test(wert)
    && deutschesDatum(wert.split("-").reverse().join(".")) === wert;
}

function gueltigeLuecke(wert, originale, fenster) {
  if (!felder(wert, ["datum", "abstimmungsnummer", "originalUrl", "sha256", "grund"])) return false;
  if (wert.grund === "pdf-format")
    return richtigeOriginaldaten(wert, originale.get(wert.originalUrl)) && istHash(wert.sha256);
  if (wert.originalUrl !== null || wert.sha256 !== null) return false;
  if (wert.grund === "listenformat") return wert.datum === null && wert.abstimmungsnummer === null;
  if (!istTag(wert.datum)) return false;
  if (wert.grund === "zukuenftiges-datum") return wert.datum > fenster.bis && wert.abstimmungsnummer === null;
  if (wert.datum < fenster.von || wert.datum > fenster.bis) return false;
  if (wert.grund === "pdf-verweis") return wert.abstimmungsnummer === null;
  return wert.grund === "mehrdeutiger-pdf-verweis" && zahl(wert.abstimmungsnummer, 999, 1)
    && ![...originale.values()].some(original => kennung(original) === kennung(wert));
}

function leseAbstimmungsstand(row) {
  const stand = row?.raw?.[ROHFELD];
  if (!felder(stand, ["version", "indexUrl", "listenUrl", "abgerufenAm", "listenHash", "belegHash",
    "originale", "abstimmungen", "luecken", "gekappt"]) || stand.version !== 1 || stand.indexUrl !== INDEX_URL
    || stand.listenUrl !== LISTEN_URL || !istHash(stand.listenHash) || !istHash(stand.belegHash)
    || !Array.isArray(stand.originale) || stand.originale.length > MAX_ORIGINALE
    || !Array.isArray(stand.abstimmungen) || stand.abstimmungen.length > stand.originale.length
    || !Array.isArray(stand.luecken) || stand.luecken.length > MAX_ZEILEN + MAX_ORIGINALE
    || typeof stand.gekappt !== "boolean" || stand.gekappt && stand.originale.length !== MAX_ORIGINALE
    || row.id !== "rd-" + stand.belegHash || row.content_hash !== stand.belegHash
    || row.url !== LISTEN_URL || ![LISTEN_URL, LISTEN_URL.replace("https://www.", "https://")].includes(row.canonical_url)
    || row.source_id !== SOURCE_ID
    || row.source_name !== QUELLE || row.source_type !== "parliament" || row.link_type !== "direct"
    || row.title !== TITEL || row.published_at !== null || row.summary != null || row.document_type !== DOKUMENTTYP
    || typeof row.retrieved_at !== "string" || Date.parse(row.retrieved_at) !== Date.parse(stand.abgerufenAm)) return null;

  const fenster = zeitraum(stand.abgerufenAm);
  if (!fenster || !stand.originale.every((original, i) => felder(original, ["url", "datum", "abstimmungsnummer"])
    && richtigeOriginaldaten(original, pdfVerweis(original.url)) && original.datum >= fenster.von
    && original.datum <= fenster.bis && (i === 0 || juengerZuerst(stand.originale[i - 1], original) < 0))) return null;
  const originale = new Map(stand.originale.map(original => [original.url, original]));
  if (!stand.abstimmungen.every(wert => gueltigeAbstimmung(wert, originale))
    || !stand.luecken.every(wert => gueltigeLuecke(wert, originale, fenster))) return null;
  const ergebnisse = [...stand.abstimmungen, ...stand.luecken.filter(luecke => luecke.grund === "pdf-format")];
  if (ergebnisse.length !== originale.size || new Set(ergebnisse.map(wert => wert.originalUrl)).size !== originale.size
    || !stand.abstimmungen.every((wert, i) => i === 0 || juengerZuerst(stand.abstimmungen[i - 1], wert) < 0)) return null;
  const { belegHash, ...basis } = stand;
  return hash(basis) === belegHash ? stand : null;
}

async function abstimmungsRohdokument({ url, html, abgerufenAm, originale, pdfText, signal }) {
  signal?.throwIfAborted();
  const auswahl = originaleAusListe({ url, html, abgerufenAm });
  if (!Array.isArray(originale) || originale.length !== auswahl.originale.length
    || !originale.every(wert => typeof wert?.url === "string" && Buffer.isBuffer(wert.bytes)
      && zahl(wert.bytes.length, MAX_BYTES, 1))) fehler("originale-unvollstaendig");
  const nachUrl = new Map(originale.map(wert => [wert.url, wert.bytes]));
  if (!auswahl.originale.every(original => nachUrl.has(original.url))) fehler("originale-unvollstaendig");
  const abstimmungen = [];
  for (const original of auswahl.originale) {
    signal?.throwIfAborted();
    const { url: originalUrl, datum, abstimmungsnummer } = original;
    const bytes = nachUrl.get(originalUrl);
    const sha256 = hash(bytes);
    try {
      abstimmungen.push(await ausPdf(bytes, originalUrl, sha256, { pdfText, signal }));
    } catch (error) {
      signal?.throwIfAborted();
      if (!/^(?:Abstimmungsnachweis: |bundestag-pdf-)/.test(error?.message)) throw error;
      auswahl.luecken.push({ datum, abstimmungsnummer, originalUrl, sha256, grund: "pdf-format" });
    }
  }
  const basis = { version: 1, indexUrl: INDEX_URL, listenUrl: LISTEN_URL, abgerufenAm, ...auswahl, abstimmungen };
  const belegHash = hash(basis);
  const row = { id: `rd-${belegHash}`, content_hash: belegHash, url, canonical_url: url, title: TITEL,
    source_id: SOURCE_ID, source_name: QUELLE, source_type: "parliament", document_type: DOKUMENTTYP,
    published_at: null, retrieved_at: abgerufenAm, link_type: "direct", raw: { [ROHFELD]: { ...basis, belegHash } } };
  if (!leseAbstimmungsstand(row)) fehler("rohbindung");
  return row;
}

module.exports = { SOURCE_ID, INDEX_URL, LISTEN_URL, ROHFELD, DOKUMENTTYP, MAX_BYTES, MAX_HTML_BYTES, MAX_ORIGINALE,
  listenEndpunkt, originaleAusListe, abstimmungsRohdokument, leseAbstimmungsstand, ausPdf, auswerten };
