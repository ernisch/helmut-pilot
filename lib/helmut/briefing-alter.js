"use strict";

// Alter eines Vorgangs aus seinen Quellen. Dringend ist, was neu ist oder bevorsteht. Längst
// Geschehenes bleibt als Stand sichtbar, aber ohne Dringlichkeit und hinter Aktuellem.
const Dip = require("./dip-quellfelder");
const { publikationsanzeige } = require("./quellen-auszug");
const { berlinTagKey } = require("./briefing-frische");

// Eine Woche: Ein Beschluss vom Freitag ist am Montag noch aktuell, einer aus der vorigen Sitzungswoche nicht.
const ALT_NACH_TAGEN = 7;
const TAG_MS = 86400000;

const istDip = d => [d?.source_id, d?.sourceId].includes("dip");
function amtlich(d) { try { return istDip(d) ? Dip.lese(d) : null; } catch { return null; } }

// Tag des jüngsten belegten Ereignisses: Veröffentlichung oder Überweisung an einen eigenen Ausschuss.
function ereignistag(docs, profile, now) {
  const heute = berlinTagKey(now);
  return (docs || []).flatMap(d => {
    const zeit = Date.parse(publikationsanzeige(d) || "");
    let ueberwiesen = null;
    try { ueberwiesen = istDip(d) ? Dip.eigeneUeberweisung(d, profile, now)?.datum : null; } catch { /* kein belegter Tag */ }
    return [Number.isFinite(zeit) ? berlinTagKey(new Date(zeit)) : null, ueberwiesen];
  }).filter(tag => tag && tag <= heute).sort().at(-1) || null;
}

function nenntKommendenTermin(docs, now) {
  const { hatKommendenTermin } = require("./briefing-termin");
  return (docs || []).some(d => {
    const zeit = Date.parse(publikationsanzeige(d) || "");
    return hatKommendenTermin(`${d?.title || ""}. ${d?.summary || ""}`, now, Number.isFinite(zeit) ? berlinTagKey(new Date(zeit)) : null);
  });
}

function stehtBevor(ko, docs, profile, now) {
  const termin = require("./briefing-bereichsvertrag").tagesAnlass(docs, now, null, ko, profile)?.termin;
  return Boolean(termin && termin >= berlinTagKey(now)) || nenntKommendenTermin(docs, now);
}

// Ein amtlich belegter Termin hält die Karte dringend, auch wenn er weiter weg liegt als der Tagesanlass reicht.
function nenntAmtlichenTermin(docs, profile, now) {
  return Boolean(require("./briefing-amtlicher-termin").naechsterTermin(docs, profile, now));
}

// Ohne Quellendatum begrenzt die Ersterfassung das Alter nach unten.
function istAlt(ko, docs, profile, now) {
  const tag = ereignistag(docs, profile, now) || (Number.isFinite(Date.parse(ko?.created_at || "")) ? berlinTagKey(new Date(ko.created_at)) : null);
  return Boolean(tag) && Date.parse(berlinTagKey(now)) - Date.parse(tag) > ALT_NACH_TAGEN * TAG_MS;
}

/** Alte Vorgänge ohne kommenden Termin: höchstens „Beobachten“, hinter allem Aktuellen. */
function daempfe(decision, ko, docs, profile, now) {
  const D = require("./decisions"), grenze = D.BEOBACHTEN_AB;
  if (Number.isInteger(decision.redaktionellerRang) || !(decision.score > grenze)
    || !istAlt(ko, docs, profile, now) || stehtBevor(ko, docs, profile, now)
    || nenntAmtlichenTermin(docs, profile, now)) return decision;
  return { ...decision, score: grenze, decision: D.decisionFromScore(grenze), scoreVorAlter: decision.score,
    priority_type: ["action", "high"].includes(decision.priority_type) ? "watch" : decision.priority_type };
}

// Verfahrensgleichheit belegt nur die amtliche Vorgangsnummer. Ein Dokument ist überholt, wenn ein
// späteres alle seine Vorgänge fortführt. Ein Änderungs- oder Entschließungsantrag tritt daneben, nicht an dessen Stelle.
function vorgangsstand(d, profile, now) {
  const ids = (amtlich(d)?.vorgangsbezug || []).map(v => v.id);
  return ids.length ? { ids, tag: ereignistag([d], profile, now),
    begleitend: /^(?:Änderungs|Entschließungs)antrag/u.test(require("./briefing-karteninhalt").drucksachenart(d) || "") } : null;
}
const fuehrtFort = (spaet, frueh) => Boolean(spaet?.tag && frueh?.tag) && !spaet.begleitend && spaet.tag > frueh.tag && frueh.ids.every(id => spaet.ids.includes(id));

/** Dieselben Dokumente, überholte zuletzt. */
function neuesteZuerst(docs, now, profile = null) {
  const staende = docs.map(d => vorgangsstand(d, profile, now));
  const ueberholt = staende.map(s => s && staende.some(t => fuehrtFort(t, s)));
  return ueberholt.some(Boolean) ? [...docs.filter((_, i) => !ueberholt[i]), ...docs.filter((_, i) => ueberholt[i])] : docs;
}

/**
 * Kennungen der Vorgänge, deren Dokumente alle durch einen anderen, selbst gezeigten Vorgang
 * fortgeführt sind. Ein Vorgang mit eigenem kommenden Termin bleibt stehen.
 */
function ueberholte(vorgaenge, { profile, now, gezeigt }) {
  const mitStand = vorgaenge.map(v => ({ ...v, staende: (v.docs || []).map(d => vorgangsstand(d, profile, now)) })).filter(v => v.staende.some(Boolean));
  return new Set(mitStand.filter(v => v.staende.every(Boolean) && v.staende.every(s => mitStand.some(w => w !== v
    && w.staende.some(t => fuehrtFort(t, s)) && gezeigt(w))) && !stehtBevor(v.ko, v.docs, profile, now)).map(v => v.ko.vorgang_id));
}

module.exports = { ALT_NACH_TAGEN, ereignistag, istAlt, stehtBevor, daempfe, neuesteZuerst, ueberholte };
