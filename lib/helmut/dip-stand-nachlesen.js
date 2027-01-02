"use strict";

// Beratungsstände aus DIP nachlesen: einmal je Vorgang für alle Mandate, am Ende des bestehenden Quellenfensters.
// Nur lesende DIP-Abrufe, kein Modell. Der Dokumentabruf hat ein eigenes Kontingent und ist vorher fertig.
//
// GRENZEN. Ein Vorgang kostet drei Abrufe (Vorgang, Positionen, Gegenprobe). 180 Abrufe am Tag sind 60 Vorgänge:
// rund 90 offene sind in zwei Tagen gelesen. Danach braucht eine Erneuerung alle drei Tage etwa 30 am Tag, der Rest
// reicht für Vorgänge auf der Tagesordnung. Die Grenze trägt 180 offene Vorgänge alle drei Tage.
// Tagesgrenze, Anspruch je Vorgang und Sperre nach einer Störung bucht die Datenbank atomar (anbieter-steuerung.js).
const B = require("./dip-beratungsstand");
const Termine = require("./dip-terminnachladung");
const { berlinTagKey } = require("./briefing-frische");

const ANBIETER = "dip-beratungsstand";
const JE_FENSTER = 6;
const ABRUFE_JE_VORGANG = 3;
const ERNEUERN_MS = 3 * 86400000;
const FENSTER_TAGE = 183; // so lange kann ein Dokument im Büro erscheinen
const LAUFZEIT_MS = 60000;
const MINDESTREST_MS = 25000;
// Nach 429, Ausfall oder fremder Antwort ruht das Nachlesen eine Stunde, für alle Worker.
const SCHUTZ = { schwelle: 1, offenMs: 3600000, erholung: 1 };
// Anfragen und Fragestunden enden ohne Abstimmung.
const OHNE_ABSTIMMUNG = /frag|aktuelle stunde/iu;
// Für das Büro beendet, im Verfahren aber noch nicht: Es folgen Bundesrat und Verkündung.
const ZWISCHENSTAND = /^(?:verabschiedet|bundesrat hat )/iu;
const beendet = stand => require("./buero-auswahl").istEnde(stand) && !ZWISCHENSTAND.test(String(stand).trim());

/** Fällige Vorgänge: Tagesordnung, dann nie gelesen, dann am längsten nicht gelesen. */
function faellige({ dokumente, zeiten, nummern, versucht, jetzt, nurFehlende = false }) {
  const heute = berlinTagKey(new Date(jetzt)), vorgaenge = new Map();
  for (const d of dokumente) for (const id of d.ids) {
    const v = vorgaenge.get(id) || { id, termin: false, datum: "" };
    vorgaenge.set(id, { id, termin: v.termin || nummern.has(d.nummer), datum: d.datum > v.datum ? d.datum : v.datum });
  }
  return [...vorgaenge.values()].flatMap(v => {
    const { gelesenAm = "", stand = null } = zeiten.get(v.id) || {};
    if (gelesenAm && beendet(stand)) return [];
    const fehlt = !gelesenAm || B.veraltet(stand, gelesenAm, jetzt);
    // Ein Versuch ohne Ergebnis wird erst nach drei Tagen wiederholt, für eine Tagesordnung täglich.
    if (fehlt && !v.termin && versucht.has(v.id)) return [];
    const faellig = fehlt || (!nurFehlende && (v.termin ? berlinTagKey(new Date(gelesenAm)) < heute : jetzt - Date.parse(gelesenAm) >= ERNEUERN_MS));
    return faellig ? [{ ...v, gelesenAm, rang: v.termin ? 0 : gelesenAm ? 2 : 1 }] : [];
  }).sort((a, b) => a.rang - b.rang || a.gelesenAm.localeCompare(b.gelesenAm) || b.datum.localeCompare(a.datum));
}

async function leseDokumente(request, jetzt) {
  const rows = await request("/rest/v1/raw_documents?" + new URLSearchParams({ source_id: "eq.dip",
    published_at: "gte." + new Date(jetzt - FENSTER_TAGE * 86400000).toISOString(), document_type: 'not.in.("Kleine Anfrage",Antwort)',
    select: "url,published_at,bezug:raw->helmutDipQuellfelder->vorgangsbezug", order: "published_at.desc", limit: "1000" }));
  if (!Array.isArray(rows)) throw Error("dip-stand-dokumente");
  return rows.map(r => ({ nummer: Termine.nummerAusUrl(r.url), datum: String(r.published_at || ""),
    ids: (Array.isArray(r.bezug) ? r.bezug : []).filter(v => /^[1-9]\d{0,11}$/.test(v?.id || "")
      && !OHNE_ABSTIMMUNG.test(v.vorgangstyp || "")).map(v => v.id) }));
}

// Vorgänge, die in den letzten drei Tagen an der Reihe waren.
async function leseVersuche(request, jetzt) {
  const rows = await request("/rest/v1/helmut_anbieter_fenster?" + new URLSearchParams({ schluessel: "like." + ANBIETER + "|*", fensterart: "eq.tag",
    fenster_start: "gte." + new Date(jetzt - ERNEUERN_MS).toISOString(), verbraucht: "gt.0", select: "schluessel", limit: "1000" }));
  if (!Array.isArray(rows)) throw Error("dip-stand-versuche");
  return new Set(rows.map(r => r.schluessel.split("|")[1]));
}

async function nachlesen({ deadlineMs, now = Date.now, env = process.env, request = require("./storage").supabaseRequest,
  fetch: netz = globalThis.fetch, speicher = null, leseTermine = null, anbieterDeps = {} } = {}) {
  const Dip = require("./dip"), A = require("./anbieter-steuerung");
  if (!Dip.isDipEnabled(env) || !A.steuerungAktiv(env)) return { uebersprungen: true, grund: "dip-nicht-aktiv" };
  const ende = Math.min(deadlineMs, now() + LAUFZEIT_MS);
  if (!(ende - now() >= MINDESTREST_MS)) return { uebersprungen: true, grund: "restzeit" };
  const wege = await request("/rest/v1/retrieval_paths?id=eq.rp-dip&select=id,url,method,parser,status,legacy_source_id,publisher_id,activation_mode");
  if (!Dip.quellenwegAktiv({ retrievalPaths: wege })) return { uebersprungen: true, grund: "dip-quelle-nicht-aktiv" };

  const jetzt = now(), store = speicher || B.standardSpeicher({ now, deadlineMs: ende });
  const dokumente = await leseDokumente(request, jetzt);
  const zeiten = await store.leseAbrufzeiten([...new Set(dokumente.flatMap(d => d.ids))]);
  const versucht = await leseVersuche(request, jetzt);
  const termine = await (leseTermine || require("./parlamentsbelege-produkt").leseStaende)({ request, now }).catch(() => []);
  // Das Tagespaket kennt nur Stände bis Redaktionsschluss. Eine Erneuerung danach nähme ihm den bekannten Stand;
  // tagsüber werden deshalb nur fehlende Stände gelesen.
  const schluss = require("./quellen-tagesbetrieb").zeiten(jetzt)?.redaktionsschluss;
  const offen = faellige({ dokumente, zeiten, nummern: Termine.kommendeNummern(termine, new Date(jetzt)), versucht, jetzt, nurFehlende: !(jetzt < schluss) });
  const bilanz = { faellig: offen.length, gelesen: 0, abgelehnt: 0 };

  const bereich = { anbieter: ANBIETER, env, deps: { ...anbieterDeps, schutz: SCHUTZ } };
  let stoerung = null, reserviert = false;
  const abruf = async (url, optionen) => {
    try {
      const antwort = await netz(url, optionen);
      // Ein einzelner unbekannter Vorgang (404) ist keine Störung.
      if (antwort.ok ? !/application\/json/i.test(antwort.headers.get("content-type") || "") : antwort.status !== 404)
        stoerung = "dip-http-" + Number(antwort.status);
      return antwort;
    } catch { stoerung = "dip-transport"; throw Error(stoerung); }
  };
  for (const { id } of offen) {
    if (bilanz.gelesen + bilanz.abgelehnt >= JE_FENSTER) break;
    if (ende - now() < MINDESTREST_MS) { bilanz.grund = "restzeit"; break; }
    if (!reserviert) {
      const platz = await A.reserviere({ ...bereich, menge: ABRUFE_JE_VORGANG });
      if (!platz.erlaubt) { bilanz.grund = platz.grund; break; }
      reserviert = true;
    }
    // Ein Versuch je Vorgang und Tag: Zwei Worker lesen nie denselben, und ein dauerhaft unlesbarer verdrängt keinen anderen.
    const anspruch = await A.reserviere({ ...bereich, modell: id, deps: { ...anbieterDeps, grenzen: { minute: 0, tag: 1 } } });
    if (!anspruch.erlaubt) {
      if (anspruch.geprueft) continue;
      bilanz.grund = anspruch.grund; break;
    }
    reserviert = false;
    let stand;
    try {
      stand = await require("./dip-vorgangsfakten").lese({ vorgangId: id, tag: new Date(now()).toISOString().slice(0, 10) },
        { env, now, deadlineMs: ende, fetch: abruf });
    } catch (fehler) {
      bilanz.abgelehnt++;
      // Auch ein Abbruch mitten in der Antwort ist eine Störung. Ein inhaltlicher Mangel betrifft nur diesen Vorgang.
      if (!stoerung && fehler?.message !== "dip-vorgangsfakten-abruf-ungueltig") continue;
      bilanz.grund = stoerung || "dip-transport";
      await A.melde({ ...bereich, ok: false, grund: bilanz.grund });
      return bilanz;
    }
    await store.speichern(stand);
    bilanz.gelesen++;
  }
  if (bilanz.gelesen) await A.melde({ ...bereich, ok: true });
  return bilanz;
}

module.exports = { nachlesen, faellige, JE_FENSTER, ABRUFE_JE_VORGANG, ERNEUERN_MS };
