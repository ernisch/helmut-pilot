"use strict";

// Amtlicher Volltext aus Bundestags-Drucksachen (DIP).
//
// WOZU: Der Text kommt zuerst aus der DIP-Liste /drucksache-text (dip.js). Fehlt er dort,
// holt dieses Modul das amtliche PDF (`fundstelle.pdf_url`, Host dserver.bundestag.de).
// Beide Wege ergeben denselben BEGRENZTEN Auszug.
//
// RECHT: Amtliche Werke sind nach § 5 Abs. 1 UrhG gemeinfrei; das PDF ist die
// amtliche Originalfassung. Es wird nichts umgedeutet und nichts erfunden.
//
// GRENZEN (bewusst eng):
//   * nur https://dserver.bundestag.de/btd/...pdf, https://dserver.bundestag.de/btp/...pdf
//     und https://dserver.bundestag.de/brd/...pdf (Bundesrat-Drucksachen), kein Redirect auf einen anderen Host
//   * zusaetzlich amtliche Sitzungsunterlagen unter
//     https://www.bundestag.de/resource/blob/<id>/<datei>.pdf (03.12.2026 belegt:
//     Tagesordnungen und Beschluss-/Verlaufsprotokolle ohne Artikeltext im Feed),
//     ebenfalls nur direkter HTTPS-Abruf ohne Query/Fragment
//   * max. 40 MB, max. 20 Seiten gelesen, max. 400.000 Zeichen Rohtext
//   * gespeichert wird NUR ein Auszug (<= 3.000 Zeichen, ganze Saetze) im Feld
//     `summary`; der Volltext wird NICHT dauerhaft abgelegt.
//   * Fehler sind fail-open: ohne Text bleibt das Dokument wie bisher beim Titel.
//
// SCHALTER: HELMUT_DIP_VOLLTEXT. Nicht gesetzt = an. "off"/"0"/"false" = aus.

const crypto = require("node:crypto");
const { satzpraefix } = require("./quellen-auszug");

const VERSION = 1;
const ERLAUBTER_HOST = "dserver.bundestag.de";
const URL_MUSTER = /^https:\/\/dserver\.bundestag\.de\/(?:btd\/\d{2}\/\d{3}\/[A-Za-z0-9_-]+|btp\/\d{2}\/[A-Za-z0-9_-]+|brd\/\d{4}\/[A-Za-z0-9()_-]+)\.pdf$/;
// Amtliche Sitzungsunterlagen (Tagesordnungen, Beschluss-/Verlaufsprotokolle)
// liegen als PDF unter www.bundestag.de/resource/blob/<id>/<datei>.pdf. Der
// Crawler laesst genau diesen Host-/Pfadweg mit derselben 40-MB-Ausnahme zu.
const PROTOKOLL_HOST = "bundestag.de";
const PROTOKOLL_MUSTER = /^https:\/\/www\.bundestag\.de\/resource\/blob\/\d{1,8}\/[A-Za-z0-9._()+-]+\.pdf$/;
// 40 MB statt 8 MB (01.12.2026): belegte Drucksachen-PDFs waren 11, 16,5 und
// 33,7 MB gross und enthielten Text. Der Crawler laesst genau diese Wege
// (Flag `amtsPdf`, Host dserver.bundestag.de, Pfad /btd/, /btp/ oder /brd/) bis 40 MB zu;
// alle anderen Abrufe behalten die allgemeine Grenze.
const MAX_BYTES = 40 * 1024 * 1024;
const MAX_SEITEN = 20;
const MAX_ROHTEXT = 400000;
const MAX_AUSZUG = 3000;
const MIN_TEXT = 200;
const GESAMT_MS = 20000;
const NOCH_NICHT_DA = "dip-volltext-noch-nicht-veroeffentlicht";

function aktiv(env = process.env) {
  const wert = String(env.HELMUT_DIP_VOLLTEXT ?? "").trim().toLowerCase();
  return !["off", "0", "false", "nein", "no"].includes(wert);
}

function ziel(url) {
  if (typeof url !== "string") return null;
  if (URL_MUSTER.test(url)) return { allowedHost: ERLAUBTER_HOST };
  if (PROTOKOLL_MUSTER.test(url) && !url.includes("..")) return { allowedHost: PROTOKOLL_HOST };
  return null;
}

function istErlaubt(url) {
  return ziel(url) !== null;
}

function normalisiere(text) {
  return String(text || "")
    .replace(/\u00ad/g, "")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Begrenzter Auszug aus amtlichem Text, gleich für PDF und DIP-Volltextliste.
function auszugAus(text) {
  const roh = normalisiere(text);
  if (roh.length < MIN_TEXT) return { ok: false, reason: "dip-volltext-zu-kurz" };
  const einzeilig = roh.replace(/\n+/g, " ");
  let auszug = satzpraefix(einzeilig, Math.min(MAX_AUSZUG, roh.length)) || "";
  // Tagesordnungen, Ergaenzungsmitteilungen und Ueberweisungslisten bestehen aus Listenzeilen
  // ohne ganze Saetze: der Satzpraefix bleibt unter MIN_TEXT, obwohl der Text vorhanden und
  // lesbar ist (belegt 08.12.2026: 4 Pflichtauftraege `dip-volltext-auszug-zu-kurz`). Dann gilt
  // ein woertlicher Anfang an der Wortgrenze — kein Satzende behauptet, nichts ergaenzt.
  if (auszug.length < MIN_TEXT) {
    const grenze = Math.min(MAX_AUSZUG, einzeilig.length);
    auszug = grenze >= einzeilig.length ? einzeilig : einzeilig.slice(0, grenze).replace(/\s+\S*$/u, "");
    auszug = auszug.trim();
  }
  if (auszug.length < MIN_TEXT) return { ok: false, reason: "dip-volltext-auszug-zu-kurz" };
  return { ok: true, auszug, zeichen: roh.length,
    hash: crypto.createHash("sha256").update(auszug).digest("hex").slice(0, 16) };
}

// Holt das amtliche PDF und liefert einen belegten Auszug. Kein Wurf nach aussen.
async function holeText(url, { fetchUrl, signal, deadlineMs, now = Date.now, grenzen } = {}) {
  const erlaubt = ziel(url);
  if (!erlaubt) return { ok: false, reason: "dip-volltext-url-nicht-erlaubt" };
  if (typeof fetchUrl !== "function") return { ok: false, reason: "dip-volltext-abruf-fehlt" };
  if (Number.isFinite(deadlineMs) && now() >= deadlineMs) return { ok: false, reason: "dip-volltext-zeitbudget" };
  let antwort;
  try {
    antwort = await fetchUrl(url, 0, {
      allowedHost: erlaubt.allowedHost,
      binary: true,
      // Amtliches PDF: eigene, eng begrenzte Ausnahme im Crawler (Host + Pfad /btd/, /btp/ oder /brd/).
      amtsPdf: true,
      maxBytes: grenzen?.maxBytes ?? MAX_BYTES,
      meldeStatus: true,
      deadlineMs,
      now,
      ...(signal ? { abbruchSignal: signal } : {})
    });
  } catch (error) {
    // Vor dem Abruf vertagt: Es gab keinen Versuch, der als Lücke zählen dürfte.
    if (error?.anbieterVertagung?.vorAbruf === true)
      return { ok: false, reason: "dip-volltext-vertagt", anbieterVertagung: error.anbieterVertagung };
    // Die Drucksache ist erfasst, das PDF folgt oft erst Tage später.
    return { ok: false, reason: error?.statusCode === 404 ? NOCH_NICHT_DA : "dip-volltext-abruf-fehler" };
  }
  if (!antwort || antwort.status !== 200 || antwort.finalUrl !== url) {
    return { ok: false, reason: "dip-volltext-antwort-ungueltig" };
  }
  const bytes = antwort.bytes;
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > (grenzen?.maxBytes ?? MAX_BYTES)) {
    return { ok: false, reason: "dip-volltext-antwortlimit" };
  }
  let seiten;
  try {
    seiten = await require("./quellen-bundestag-termine-pdf").lesen(bytes, {
      signal,
      grenzen: {
        maxBytes: grenzen?.maxBytes ?? MAX_BYTES,
        maxPages: grenzen?.maxPages ?? MAX_SEITEN,
        maxText: grenzen?.maxText ?? MAX_ROHTEXT,
        seitenKappen: true
      }
    });
  } catch {
    return { ok: false, reason: "dip-volltext-pdf-nicht-lesbar" };
  }
  const auszug = auszugAus(Array.isArray(seiten) ? seiten.join("\n") : "");
  if (!auszug.ok) return auszug;
  return {
    ...auszug,
    seiten: Array.isArray(seiten) ? seiten.length : 0,
    // Voller Hash der gelieferten PDF-Bytes fuer die Artikelkontext-Herkunftsbindung.
    antwortHash: crypto.createHash("sha256").update(bytes).digest("hex")
  };
}

// Reichert DIP-Rohitems mit dem belegten Auszug an. Reihenfolge bleibt erhalten,
// `summary` behaelt die amtlichen Angaben und bekommt den Text dahinter.
async function anreichern(items, opts = {}) {
  const { fetchUrl, signal, deadlineMs, now = Date.now, env, maxDokumente = 12 } = opts;
  const liste = Array.isArray(items) ? items : [];
  const ergebnis = { angereichert: 0, fehlgeschlagen: 0, uebersprungen: 0, gruende: {} };
  if (!aktiv(env) || !liste.length) {
    ergebnis.uebersprungen = liste.length;
    return ergebnis;
  }
  const ende = Number.isFinite(deadlineMs) ? Math.min(deadlineMs, now() + GESAMT_MS) : now() + GESAMT_MS;
  let geprueft = 0;
  for (const item of liste) {
    if (!item || typeof item !== "object" || item.dipVolltext) continue;
    if (geprueft >= maxDokumente) { ergebnis.uebersprungen += 1; continue; }
    if (!istErlaubt(item.url)) { ergebnis.uebersprungen += 1; continue; }
    if (now() >= ende) { ergebnis.uebersprungen += 1; continue; }
    geprueft += 1;
    const treffer = await holeText(item.url, { fetchUrl, signal, deadlineMs: ende, now });
    if (!treffer.ok) {
      ergebnis.fehlgeschlagen += 1;
      ergebnis.gruende[treffer.reason] = (ergebnis.gruende[treffer.reason] || 0) + 1;
      continue;
    }
    const kopf = String(item.summary || "").trim();
    item.summary = kopf ? `${kopf} — ${treffer.auszug}` : treffer.auszug;
    item.dipVolltext = { version: VERSION, seiten: treffer.seiten, zeichen: treffer.zeichen, hash: treffer.hash };
    ergebnis.angereichert += 1;
  }
  return ergebnis;
}

module.exports = {
  VERSION, aktiv, ziel, istErlaubt, auszugAus, holeText, anreichern,
  freigabemuster: () => [URL_MUSTER.source, PROTOKOLL_MUSTER.source],
  NOCH_NICHT_DA, MAX_BYTES, MAX_SEITEN, MAX_AUSZUG, ERLAUBTER_HOST, URL_MUSTER, PROTOKOLL_HOST, PROTOKOLL_MUSTER
};
