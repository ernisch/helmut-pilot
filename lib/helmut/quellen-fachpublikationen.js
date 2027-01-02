"use strict";

const { createHash } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { plain } = require("./quellen-auszug");

const QUELLEN = [
  {
    id: "fach-rki-johm-14611", name: "Robert Koch-Institut",
    url: "https://edoc.rki.de/server/oai/request?verb=GetRecord&metadataPrefix=oai_dc&identifier=oai%3Aedoc.rki.de%3A176904%2F14172",
    original: "https://doi.org/10.25646/14611", doi: "10.25646/14611",
    lizenz: "https://creativecommons.org/licenses/by/4.0/", lizenzname: "CC BY 4.0",
    packageKeys: ["fach-gesundheit", "arbeit-und-soziales"]
  },
  {
    id: "fach-bibb-qube-21168", name: "Bundesinstitut für Berufsbildung",
    url: "https://www.bibb.de/dienst/publikationen/de/21168",
    original: "https://www.bibb.de/dienst/publikationen/de/21168", doi: "10.66390/CJXN8189",
    lizenz: "https://creativecommons.org/licenses/by-sa/4.0/", lizenzname: "CC BY-SA 4.0",
    bekanntgabe: "https://www.bibb.de/de/pressemitteilung_232153.php", bekanntAm: "2026-12-15",
    packageKeys: ["arbeit-und-soziales"]
  }
].map(quelle => Object.freeze({ ...quelle, type: "official", crawlMethod: "html",
  priority: 65, maxItems: 1, active: false, preparedOnly: true, evidenceRole: "official_primary" }));

// fach-bibb-qube-21168 steht seit Abbauplan Schritt E nicht mehr im Katalog. Der Eintrag oben bleibt nur, damit ein
// bereits gespeicherter Beitrag seine Lizenzangabe behält. Den Abruf sperrt die Rechteliste per Kennung.
const KATALOGQUELLEN = Object.freeze(QUELLEN.filter(quelle => quelle.id !== "fach-bibb-qube-21168"));

const hash = text => createHash("sha256").update(text).digest("hex");
const quelleMitId = id => QUELLEN.find(quelle => quelle.id === id);
const bereinige = wert => plain(wert).replace(/\s+/gu, " ").trim();

function gebundenerWeg(quelle) {
  const q = quelleMitId(quelle?.id);
  return q && quelle.url === q.url && quelle.crawlMethod === q.crawlMethod
    && quelle.retrievalPathId === `rp-${q.id}` ? q : null;
}

function beansprucht(wert = {}) {
  const ids = [wert.id, wert.sourceId, wert.source_id, wert.primary_source_id,
    wert.parlamentsdatenHerkunft?.sourceId, wert.raw?.parlamentsdatenHerkunft?.sourceId];
  return QUELLEN.some(quelle => ids.includes(quelle.id) || wert.url === quelle.url || wert.url === quelle.original);
}

function datierteReferenz(doc) {
  const q = quelleMitId(doc.source_id);
  return Boolean(q && !q.bekanntgabe && doc.url === q.original && doc.canonical_url === q.original
    && !doc.summary && !doc.raw && !doc.parlamentsdatenHerkunft && doc.published_at);
}

// Antwortzeit, Downloadzähler und Seitenlayout sind kein neuer Artikelstand.
const nachweisHash = (q, titel, text, datum, autoren) =>
  hash(JSON.stringify([q.id, q.original, q.doi, q.lizenz, titel, text, datum, autoren, q.bekanntgabe, q.bekanntAm]));

function mehrfach(xml, tag) {
  return [...xml.matchAll(new RegExp(`<${tag}>([^<]+)</${tag}>`, "gu"))].map(m => bereinige(m[1]));
}

function oaiZusatzErlaubt(inhalt, lizenz) {
  const block = inhalt.match(/^\s*<(provenance|rights)\s+xmlns\s*=\s*(["'])([^"'<>]+)\2(?:\s+(?:xmlns:xsi|xsi:schemaLocation)\s*=\s*(?:"[^"<>]*"|'[^'<>]*'))*\s*>([\s\S]*?)<\/\1\s*>\s*$/u);
  if (!block) return false;
  const [, typ, , namensraum, felder] = block;
  if (typ === "rights") {
    const referenz = felder.match(/^\s*<rightsReference\s+ref\s*=\s*(["'])([^"'<>]+)\1\s*\/>\s*$/u);
    return namensraum === "http://www.openarchives.org/OAI/2.0/rights/" && referenz?.[2] === lizenz;
  }
  const provenienzfelder = /<(?:\/?(?:baseURL|identifier|datestamp|metadataNamespace)\s*|originDescription(?:\s+(?:harvestDate|altered)\s*=\s*(?:"[^"<>]*"|'[^'<>]*'))*\s*|\/originDescription\s*)>/gu;
  return namensraum === "http://www.openarchives.org/OAI/2.0/provenance"
    && !felder.replace(provenienzfelder, "").replaceAll("<![CDATA[]]>", "").includes("<");
}

function rki(xml, quelle) {
  const struktur = xml.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/gu,
    abschnitt => abschnitt.startsWith("<!--") ? "" : "<![CDATA[]]>");
  if (/<!\s*(?:doctype|entity)\b/iu.test(struktur)) return null;
  const antworten = [...struktur.matchAll(/<GetRecord>([\s\S]*?)<\/GetRecord>/gu)];
  if (antworten.length !== 1) return null;
  const record = antworten[0][1];
  if ((record.match(/<\/?record(?=[\s/>])/gu) || []).length !== 2) return null;
  const datensatz = record.match(/^\s*<record>\s*<header>([\s\S]*?)<\/header>\s*<metadata>\s*<oai_dc:dc(?:\s+[^<>]*)?>([\s\S]*?)<\/oai_dc:dc>\s*<\/metadata>([\s\S]*?)<\/record>\s*$/u);
  if (!datensatz) return null;
  const [, kopf, felder, zusatz] = datensatz;
  // Rechte in about dürfen die Lizenz in metadata nur bestätigen. Unklare Zusätze sperren den Abstract.
  const about = /<about\s*>([\s\S]*?)<\/about\s*>/gu;
  if (zusatz.replace(about, "").trim()
    || [...zusatz.matchAll(about)].some(([, inhalt]) => !oaiZusatzErlaubt(inhalt, quelle.lizenz))) return null;
  // Nur direkte Felder des belegten GetRecord-Formats dürfen zur Lizenzbindung beitragen.
  const dcFeld = /<dc:([a-z]+)(?:\s+xml:lang\s*=\s*(?:"[a-zA-Z0-9-]*"|'[a-zA-Z0-9-]*'))?\s*>([^<]*)<\/dc:\1\s*>/gu;
  const dcFelder = [...felder.matchAll(dcFeld)];
  const dcWerte = name => dcFelder.filter(([, tag]) => tag === name).map(([, , inhalt]) => bereinige(inhalt));
  if (!/^(?:\s*<(identifier|datestamp|setSpec)>[^<]*<\/\1>)*\s*$/u.test(kopf)
    || felder.replace(dcFeld, "").trim()
    || !isDeepStrictEqual(mehrfach(kopf, "identifier"), ["oai:edoc.rki.de:176904/14172"])
    || !mehrfach(kopf, "setSpec").includes("col_176904_46")
    || !dcWerte("identifier").includes(quelle.original)) return null;
  const rechte = dcWerte("rights");
  const datum = dcWerte("date").filter(wert => /^20\d\d-\d\d-\d\d$/u.test(wert));
  const titel = dcWerte("title");
  const texte = dcWerte("description").filter(wert => /^Hintergrund:\s/u.test(wert));
  const autoren = dcWerte("creator");
  if (rechte.length !== 1 || rechte[0] !== quelle.lizenz || datum.length !== 1
    || titel.length !== 1 || texte.length !== 1 || !autoren.length) return null;
  return { titel: titel[0], text: texte[0], datum: datum[0], autoren };
}

function bibb(html, quelle) {
  const original = html.match(/<link rel="canonical" href="([^"]+)">/gu) || [];
  const doi = `https://doi.org/${quelle.doi}`;
  if (original.length !== 1 || original[0] !== `<link rel="canonical" href="${quelle.original}">`
    || !html.includes(`href="${doi}"`)) return null;
  const seite = html.replace(/<(script|style|template|aside|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, "");
  const rechte = [...seite.matchAll(/<dt>Lizenz<\/dt>\s*<dd>\s*<a\b[^>]*href="([^"]+)"[^>]*>\s*([^<>]+?)\s*<\/a>\s*<\/dd>/giu)];
  if (rechte.length !== 1 || rechte[0][1] !== quelle.lizenz || bereinige(rechte[0][2]) !== quelle.lizenzname
    || !/<dt>Verlag<\/dt>\s*<dd>\s*Bundesinstitut für Berufsbildung \(BIBB\)\s*<\/dd>/u.test(seite)) return null;
  const titel = seite.match(/<h1 id="pubTitle">([^<>]+)<\/h1>/u);
  const abstract = seite.match(/<h2>\s*Abstract\s*<\/h2>\s*<p>([\s\S]*?)<\/p>/u);
  const kopf = seite.slice(titel?.index, abstract?.index);
  const autoren = [...kopf.matchAll(/<a\b[^>]*href="\/dienst\/publikationen\/de\/suche\?[^"]*=_author:[0-9]+[^"]*"[^>]*>([\s\S]*?)<\/a>/giu)]
    .map(m => bereinige(m[1]));
  // Die Webseite und der DOI belegen nur das Jahr. Für die Textnutzung
  // wird die Veröffentlichung zitiert, ohne einen Veröffentlichungstag zu erfinden.
  if (!titel || !abstract || autoren.length !== 7 || autoren.some(name => !name)) return null;
  return { titel: bereinige(titel[1]), text: bereinige(abstract[1]), datum: null, autoren };
}

async function lade(url, fetchPage) {
  const antwort = await fetchPage(url, 0, {
    allowedHost: new URL(url).hostname.replace(/^www\./u, ""), maxBytes: 300000, meldeStatus: true, fachpublikation: true
  });
  if (antwort?.status !== 200 || antwort.finalUrl !== url || typeof antwort.body !== "string"
    || Buffer.byteLength(antwort.body) > 300000) throw Error("fachpublikation-original-nicht-bestaetigt");
  return antwort.body;
}

async function leseOriginal(quelle, fetchPage) {
  const q = gebundenerWeg(quelle);
  if (!q) throw Error("fachpublikation-quelle-nicht-gebunden");
  const original = await lade(q.url, fetchPage);
  const nachweis = q.bekanntgabe ? bibb(original, q) : rki(original, q);
  if (!nachweis?.text || nachweis.text.length > 5000 || !nachweis.titel || nachweis.titel.length > 300)
    throw Error("fachpublikation-rechte-oder-inhalt-nicht-bestaetigt");
  if (q.bekanntgabe) {
    const mitteilung = await lade(q.bekanntgabe, fetchPage);
    const bestaetigung = [...mitteilung.matchAll(/<p>([^<]+)<a href="([^"]+)"[^>]*>[^<]+<\/a><\/p>/gu)]
      .some(([, wortlaut, ziel]) => ziel === q.original && bereinige(wortlaut).startsWith(`Der BIBB-Report 5/2026 „${nachweis.titel}.`)
        && bereinige(wortlaut).endsWith("steht kostenlos zur Verfügung:"));
    if (!mitteilung.includes(`<link rel="canonical" href="${q.bekanntgabe}">`)
      || !mitteilung.includes('<h2 class="c-content-intro__subline">40/2026 | Bonn, 15.12.2026</h2>') || !bestaetigung)
      throw Error("fachpublikation-bekanntgabe-nicht-bestaetigt");
  }
  const { titel, text, datum, autoren } = nachweis;
  return { title: titel, content: text, url: q.original, publishedAt: datum,
    parlamentsdatenHerkunft: {
      version: 1, sourceId: q.id, scope: "licensed_abstract_excerpt", articleUrl: q.original,
      originalUrl: q.url, titelHash: hash(titel), auszugHash: hash(text),
      nachweisHash: nachweisHash(q, titel, text, datum, autoren), datum, autoren, licenseUrl: q.lizenz, doi: q.doi,
      ...(q.bekanntgabe ? { bekanntgabe: q.bekanntgabe, bekanntAm: q.bekanntAm } : {})
    } };
}

function belegt(wert = {}) {
  if (wert.parlamentsdatenHerkunft && wert.raw?.parlamentsdatenHerkunft
    && !isDeepStrictEqual(wert.parlamentsdatenHerkunft, wert.raw.parlamentsdatenHerkunft)) return null;
  const m = wert.parlamentsdatenHerkunft || wert.raw?.parlamentsdatenHerkunft;
  const q = quelleMitId(m?.sourceId);
  if (!q) return null;
  const kanonisch = require("./dedup").canonicalizeUrl(q.original);
  const text = wert.summary ?? wert.content;
  const datum = wert.published_at ?? wert.publishedAt ?? null;
  const ids = [wert.sourceId, wert.source_id, wert.primary_source_id].filter(Boolean);
  if (!ids.length || ids.some(id => id !== q.id) || ![q.original, kanonisch].includes(wert.url)
    || (wert.canonical_url && wert.canonical_url !== kanonisch) || m.articleUrl !== q.original
    || m.originalUrl !== q.url || m.doi !== q.doi || m.licenseUrl !== q.lizenz || m.version !== 1
    || m.bekanntgabe !== q.bekanntgabe || m.bekanntAm !== q.bekanntAm
    || m.scope !== "licensed_abstract_excerpt" || !Array.isArray(m.autoren) || !m.autoren.length
    || m.autoren.some(a => !a || a !== bereinige(a)) || (datum !== null && typeof datum !== "string")
    || hash(bereinige(wert.title)) !== m.titelHash
    || !text || hash(bereinige(text)) !== m.auszugHash || (datum?.slice(0, 10) ?? null) !== m.datum
    || m.nachweisHash !== nachweisHash(q, bereinige(wert.title), bereinige(text), m.datum, m.autoren)) return null;
  return { nachweis: m, text: bereinige(text) };
}

function hinweis(wert = {}) {
  const beweis = belegt(wert);
  if (!beweis) return null;
  const m = beweis.nachweis, q = quelleMitId(m.sourceId);
  return { sourceId: q.id, articleUrl: q.original, articleTitle: wert.title,
    publishedAt: m.datum, scope: m.scope, originalUrl: q.original, originalLabel: "Originalpublikation",
    licenseUrl: q.lizenz, text: `${m.autoren.join(", ")} · ${q.name} · DOI ${q.doi} · ${q.lizenzname}`,
    changes: q.bekanntgabe
      ? "Abstract als Originalbeleg, öffentlich bekannt gemacht am 15. Dezember 2026. HELMUT fasst den Inhalt redaktionell zusammen."
      : "Der Abstract dient als Originalbeleg. HELMUT fasst den Inhalt redaktionell zusammen." };
}

module.exports = { QUELLEN, KATALOGQUELLEN, beansprucht, datierteReferenz, gebundenerWeg, leseOriginal, belegt, hinweis };
