"use strict";

const { createHash } = require("node:crypto");
const { plain } = require("./quellen-auszug");
const { tagDesWerts, istUtcIso } = require("./brandenburg-landtag-presseartikelstand");

const ROHFELD = "helmutBrandenburgVorgangsfristen";
const SOURCE_ID = "bb-landtag-ausschuesse";
const ART = "einreichung-aenderungsantraege";
const FASSUNG = "entwurf";
const ZEITZONE = "Europe/Berlin";
const URL = /^https:\/\/(?:www\.)?landtag\.brandenburg\.de\/de\/termine\/(?:[a-z\d._()-]|%2[89]){1,220}\/(\d{1,10})$/i;
const UHRZEIT = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const TOP = /^([1-9]\d?)\.\s+\p{L}/u;
const NUMMER = /^[1-9]\d?\/[1-9]\d{0,5}$/;
const HASH = /^[a-f0-9]{64}$/;
const MAX_HTML_BYTES = 256 * 1024;
const MAX_TOPS = 60;

// Nur diese verlinkte Parlamentsdokumentation bestätigt die Drucksachennummer.
// Die Bündelnummer im URL-Pfad wird nicht aus der angezeigten Nummer hergeleitet.
function amtlicheDrucksache(url, nummer) {
  if (typeof url !== "string") return false;
  const m = /^https:\/\/www\.parlamentsdokumentation\.brandenburg\.de\/starweb\/LBB\/ELVIS\/parladoku\/w([1-9]\d?)\/drs\/ab_\d{2,6}\/([1-9]\d{0,5})\.pdf$/.exec(url);
  return Boolean(m && `${m[1]}/${m[2]}` === nummer);
}

function terminkennung(url) {
  if (typeof url !== "string" || url.includes("\n") || url.includes("\r")) return null;
  const m = URL.exec(url);
  if (!m) return null;
  const pfad = decodeURIComponent(url.split("/")[5]);
  return /(?:^|_)sitzung_des_ausschusses_fuer_[a-z\d_()-]+$/i.test(pfad) ? m[1] : null;
}

function attribut(text, name) {
  const treffer = [...text.matchAll(/\s+([a-z][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+))/gi)]
    .filter(m => m[1].toLowerCase() === name);
  return treffer.length === 1 ? (treffer[0][2] ?? treffer[0][3] ?? treffer[0][4]) : null;
}

function hauptUeberschriften(seite) {
  const format = /<\/?([a-z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  const leer = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "wbr"]);
  const offen = [];
  const ueberschriften = [];
  for (const tag of seite.matchAll(format)) {
    const name = tag[1].toLowerCase();
    if (tag[0].startsWith("</")) {
      if (offen.pop() !== name) return null;
      continue;
    }
    if (!offen.length && name === "h6") {
      const abschnitt = /^<h6>([^<]*)<\/h6>/i.exec(seite.slice(tag.index));
      if (!abschnitt) return null;
      ueberschriften.push({ start: tag.index, ende: tag.index + abschnitt[0].length, titel: plain(abschnitt[1]) });
    }
    if (!leer.has(name)) offen.push(name);
  }
  return offen.length ? null : ueberschriften;
}

function tagesordnung(html, url) {
  const id = terminkennung(url);
  if (!id || typeof html !== "string" || Buffer.byteLength(html) > MAX_HTML_BYTES) return null;
  const sichtbar = html.replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  if (/<!--|<(?:script|style|template|noscript)\b/i.test(sichtbar)) return null;
  const kopf = /<head>[\s\S]*?<\/head>/i.exec(sichtbar);
  const links = [...(kopf?.[0] || "").matchAll(/<link\b[^>]*>/gi)]
    .filter(m => /(?:^|\s)canonical(?:\s|$)/i.test(attribut(m[0], "rel") || ""));
  // Bei diesem Herausgeber ist nur die interne Canonical-Angabe noch HTTP.
  const kanonisch = links.length === 1 && attribut(links[0][0], "href");
  if (!kanonisch || terminkennung(kanonisch.replace(/^http:\/\//, "https://")) !== id) return null;
  const main = [...sichtbar.matchAll(/<\/?main\b[^>]*>/gi)];
  if (main.length !== 2 || !/^<main class="col-lg">$/i.test(main[0][0]) || !/^<\/main>$/i.test(main[1][0])) return null;
  const seite = sichtbar.slice(main[0].index + main[0][0].length, main[1].index);
  const abschnitte = hauptUeberschriften(seite);
  if (!abschnitte) return null;
  const grenzen = abschnitte.map(a => a.titel);
  if (grenzen.filter(titel => titel === "Tagesordnung").length !== 1
      || grenzen.filter(titel => titel === "Entwurf der Tagesordnung").length !== 1
      || grenzen.filter(titel => titel === "Beschreibung").length !== 1) return null;
  const start = grenzen.indexOf("Entwurf der Tagesordnung");
  if (start < 1 || grenzen[start - 1] !== "Tagesordnung" || grenzen[start + 1] !== "Beschreibung") return null;
  if (seite.slice(abschnitte[start - 1].ende, abschnitte[start].start).trim()) return null;
  return seite.slice(abschnitte[start].ende, abschnitte[start + 1].start);
}

function tagesordnungspunkte(fragment) {
  const absatz = /<p(?: class="(time-line)")?>([\s\S]*?)<\/p>/gi;
  const teile = [...fragment.matchAll(absatz)];
  if (!teile.length || teile.length > 200 || fragment.replace(absatz, "").trim()) return null;
  const tops = new Map();
  let punkt;
  for (const [, zeitblock, inhalt] of teile) {
    // Zeitblöcke sind eigene Agenda-Slots und keine Fristen. Die belegte Form erlaubt
    // ausschließlich sichtbare Absatzformatierung und ELVIS-Anker innerhalb der Agenda.
    const fremd = inhalt.replace(/<\/?(?:strong|em|b|i)>|<br\s*\/?>|<\/a>|<a(?:\s+(?:href|class|title|target|rel)="[^"<>]*")*>/gi, "");
    if (/[<>]/.test(fremd)) return null;
    if (zeitblock) {
      if (/änderungsantr/iu.test(plain(inhalt))) return null;
      continue;
    }
    const kopf = /^\s*<strong>([^<]*)<\/strong>/i.exec(inhalt);
    if (kopf) {
      const top = TOP.exec(plain(kopf[1]))?.[1];
      if (!top || tops.has(top) || tops.size === MAX_TOPS) return null;
      punkt = [];
      tops.set(top, punkt);
    }
    if (!punkt || (!kopf && TOP.test(plain(inhalt)))) return null;
    punkt.push(inhalt);
  }
  return tops.size ? tops : null;
}

function fristImPunkt(top, abschnitte, originalUrl) {
  const texte = abschnitte.map(plain);
  const rueckfragen = texte.filter(text => /änderungsantr(?:ä|a)g/iu.test(text));
  if (!rueckfragen.length) return undefined;
  if (rueckfragen.length !== 1) return null;
  const absatz = rueckfragen[0];
  const erwaehnungen = absatz.match(/änderungsantr(?:ä|a)g/giu);
  if (erwaehnungen.length !== 1) return null;
  const frist = /(?:^|[.(!?]\s*)Um Einreichung (?:etwaiger |eventueller |von )?Änderungsanträge(?:n)? wird bis zum (\d{2})\.(\d{2})\.(\d{4})(?:(?:,\s*| )(?:um )?(\d{1,2})[.:](\d{2}) Uhr)? gebeten\.(?=$|\s|\))/u.exec(absatz);
  if (!frist) return null;
  const tag = tagDesWerts(`${frist[3]}-${frist[2]}-${frist[1]}`);
  const uhrzeit = frist[4] ? `${frist[4].padStart(2, "0")}:${frist[5]}` : null;
  if (!tag || (uhrzeit !== null && !UHRZEIT.test(uhrzeit))) return null;

  const zitate = texte.flatMap(text => text.match(/(?<![\d/])\d{1,2}\/\d{1,6}(?![\d/])/g) || []);
  if (zitate.length !== 1 || !NUMMER.test(zitate[0])) return null;
  const [nummer] = zitate;
  const bezeichnung = new RegExp(`^Gesetzentwurf(?: [\\p{L}(),.\\-/ ]{1,160})? [–—-] Drucksache ${nummer}(?![\\d/])`, "u");
  const links = abschnitte.flatMap(html => html.split(/<br\s*\/?>/i)
    .filter(zeile => bezeichnung.test(plain(zeile)))
    .flatMap(zeile => [...zeile.matchAll(/<a\b[^>]*>([^<]*)<\/a>/gi)]));
  const drucksachen = links.filter(m => plain(m[1]) === nummer)
    .map(m => attribut(m[0], "href"));
  if (drucksachen.length !== 1 || !amtlicheDrucksache(drucksachen[0], nummer)) return null;

  return { nummer, top, art: ART, tag, uhrzeit, zeitzone: ZEITZONE, originalUrl,
    drucksacheUrl: drucksachen[0], fassung: FASSUNG };
}

function leseHtml(html, url) {
  const fragment = tagesordnung(html, url);
  const tops = fragment && tagesordnungspunkte(fragment);
  if (!tops) return null;
  const fristen = [];
  const nummern = new Set();
  for (const [top, abschnitte] of tops) {
    const frist = fristImPunkt(top, abschnitte, url);
    if (frist === null || (frist && nummern.has(frist.nummer))) return null;
    if (!frist) continue;
    fristen.push(frist);
    nummern.add(frist.nummer);
  }
  return fristen;
}

function vorgangsfristenAusHtml(html, { url } = {}) {
  return leseHtml(html, url) ?? [];
}

function standHash({ originalUrl, abgerufenAm, fristen }) {
  const fakten = fristen.map(({ nummer, top, art, tag, uhrzeit, zeitzone, originalUrl: url, drucksacheUrl, fassung }) =>
    [nummer, top, art, tag, uhrzeit, zeitzone, url, drucksacheUrl, fassung]);
  return createHash("sha256").update(JSON.stringify([ROHFELD, originalUrl, abgerufenAm, fakten])).digest("hex");
}

function gleicheKanonischeUrl(url, originalUrl) {
  return terminkennung(url) && url.replace("://www.", "://") === originalUrl.replace("://www.", "://");
}

function leseVorgangsfristen(doc = {}) {
  if (!doc || typeof doc !== "object") return null;
  const stand = Object.hasOwn(doc, "landes_fristen") ? doc.landes_fristen : doc.raw?.[ROHFELD];
  if (!stand || stand.version !== 1 || Object.keys(stand).length !== 5 || !istUtcIso(stand.abgerufenAm)
      || !terminkennung(stand.originalUrl) || doc.url !== stand.originalUrl
      || !gleicheKanonischeUrl(doc.canonical_url, stand.originalUrl)
      || doc.source_id !== SOURCE_ID || doc.source_type !== "parliament"
      || typeof stand.belegHash !== "string" || !HASH.test(stand.belegHash) || doc.id !== `rd-${stand.belegHash}`
      || doc.content_hash !== stand.belegHash || !Array.isArray(stand.fristen) || stand.fristen.length > MAX_TOPS) return null;
  const tops = new Set();
  const nummern = new Set();
  for (const f of stand.fristen) {
    if (!f || Object.keys(f).length !== 9 || typeof f.nummer !== "string" || !NUMMER.test(f.nummer)
        || typeof f.top !== "string" || !/^[1-9]\d?$/.test(f.top) || tops.has(f.top) || nummern.has(f.nummer)
        || f.art !== ART || !tagDesWerts(f.tag) || (f.uhrzeit !== null &&
          (typeof f.uhrzeit !== "string" || !UHRZEIT.test(f.uhrzeit)))
        || f.zeitzone !== ZEITZONE || f.originalUrl !== stand.originalUrl || f.fassung !== FASSUNG
        || !amtlicheDrucksache(f.drucksacheUrl, f.nummer)) return null;
    tops.add(f.top);
    nummern.add(f.nummer);
  }
  return stand.belegHash === standHash(stand) ? stand : null;
}

function fristRohdokument({ url, html, abgerufenAm } = {}) {
  if (!istUtcIso(abgerufenAm)) throw new Error("brandenburg-vorgangsfrist-abrufzeit-ungueltig");
  const fristen = leseHtml(html, url);
  if (fristen === null) throw new Error("brandenburg-vorgangsfrist-fassung-ungeklaert");
  const basis = { version: 1, originalUrl: url, abgerufenAm, fristen };
  const stand = { ...basis, belegHash: standHash(basis) };
  return { id: `rd-${stand.belegHash}`, content_hash: stand.belegHash, url, canonical_url: url,
    source_id: SOURCE_ID, source_name: "Landtag Brandenburg", source_type: "parliament", published_at: null,
    retrieved_at: abgerufenAm, title: "Fristen laut Tagesordnungsentwurf", raw: { [ROHFELD]: stand } };
}

module.exports = { ROHFELD, SOURCE_ID, vorgangsfristenAusHtml, fristRohdokument, leseVorgangsfristen };
