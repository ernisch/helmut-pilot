"use strict";

// Amtlicher Volltext aus Bundestags-Drucksachen (DIP).
//
// WOZU: DIP liefert ueber die API Titel und Metadaten. Der eigentliche Text steht
// nur im amtlichen PDF (Fundstelle `fundstelle.pdf_url`, Host dserver.bundestag.de).
// Dieses Modul holt genau dieses PDF und gewinnt daraus einen BEGRENZTEN Auszug.
//
// RECHT: Amtliche Werke sind nach § 5 Abs. 1 UrhG gemeinfrei; das PDF ist die
// amtliche Originalfassung. Es wird nichts umgedeutet und nichts erfunden.
//
// GRENZEN (bewusst eng):
//   * nur https://dserver.bundestag.de/btd/...pdf, kein Redirect auf einen anderen Host
//   * max. 8 MB, max. 12 Seiten gelesen, max. 240.000 Zeichen Rohtext
//   * gespeichert wird NUR ein Auszug (<= 1.200 Zeichen, ganze Saetze) im Feld
//     `summary`; der Volltext wird NICHT dauerhaft abgelegt.
//   * Fehler sind fail-open: ohne Text bleibt das Dokument wie bisher beim Titel.
//
// SCHALTER: HELMUT_DIP_VOLLTEXT. Nicht gesetzt = an. "off"/"0"/"false" = aus.

const crypto = require("node:crypto");
const { satzpraefix } = require("./quellen-auszug");

const VERSION = 1;
const ERLAUBTER_HOST = "dserver.bundestag.de";
const URL_MUSTER = /^https:\/\/dserver\.bundestag\.de\/btd\/\d{2}\/\d{3}\/[A-Za-z0-9_-]+\.pdf$/;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_SEITEN = 12;
const MAX_ROHTEXT = 240000;
const MAX_AUSZUG = 1200;
const MIN_TEXT = 200;
const GESAMT_MS = 20000;

function aktiv(env = process.env) {
  const wert = String(env.HELMUT_DIP_VOLLTEXT ?? "").trim().toLowerCase();
  return !["off", "0", "false", "nein", "no"].includes(wert);
}

function istErlaubt(url) {
  return typeof url === "string" && URL_MUSTER.test(url);
}

function normalisiere(text) {
  return String(text || "")
    .replace(/\u00ad/g, "")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Holt das amtliche PDF und liefert einen belegten Auszug. Kein Wurf nach aussen.
async function holeText(url, { fetchUrl, signal, deadlineMs, now = Date.now, grenzen } = {}) {
  if (!istErlaubt(url)) return { ok: false, reason: "dip-volltext-url-nicht-erlaubt" };
  if (typeof fetchUrl !== "function") return { ok: false, reason: "dip-volltext-abruf-fehlt" };
  if (Number.isFinite(deadlineMs) && now() >= deadlineMs) return { ok: false, reason: "dip-volltext-zeitbudget" };
  let antwort;
  try {
    antwort = await fetchUrl(url, 0, {
      allowedHost: ERLAUBTER_HOST,
      binary: true,
      maxBytes: grenzen?.maxBytes ?? MAX_BYTES,
      meldeStatus: true,
      deadlineMs,
      now,
      ...(signal ? { abbruchSignal: signal } : {})
    });
  } catch {
    return { ok: false, reason: "dip-volltext-abruf-fehler" };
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
  const roh = normalisiere(Array.isArray(seiten) ? seiten.join("\n") : "");
  if (roh.length < MIN_TEXT) return { ok: false, reason: "dip-volltext-zu-kurz" };
  const auszug = satzpraefix(roh.replace(/\n+/g, " "), Math.min(MAX_AUSZUG, roh.length)) || "";
  if (auszug.length < MIN_TEXT) return { ok: false, reason: "dip-volltext-auszug-zu-kurz" };
  return {
    ok: true,
    auszug,
    zeichen: roh.length,
    seiten: Array.isArray(seiten) ? seiten.length : 0,
    hash: crypto.createHash("sha256").update(auszug).digest("hex").slice(0, 16)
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
    if (!item || typeof item !== "object") continue;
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
  VERSION, aktiv, istErlaubt, holeText, anreichern,
  MAX_BYTES, MAX_SEITEN, MAX_AUSZUG, ERLAUBTER_HOST, URL_MUSTER
};
