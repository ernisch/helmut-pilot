"use strict";

// Zeitgebundener Planungsstand fuer den Quellenabgleich. Der Stand wird beim
// Abschluss des Tagesmanifests in `tagesplan.quellenstand` gebunden (und damit
// ueber manifestHash geprueft). Nur wenn ein aktueller Bedarf dort fehlt oder
// sich die relevante Wegdefinition geaendert hat, ist ein Konfigwechsel nach
// dem Plan belegt. Ein blosses updated_at (Anzeigefeld, Betriebsmetadaten)
// begruendet keinen Uebergang.
const crypto = require("node:crypto");
const D = require("../source-demand");

const WEGFELDER = Object.freeze([
  "id", "publisher_id", "legacy_source_id", "method", "url", "query", "parser",
  "priority", "status", "activation_mode", "max_items", "represents_type", "is_critical",
  "rights_review_required"
]);
const SHA = /^[a-f0-9]{64}$/;

function hashText(value) {
  return crypto.createHash("sha256").update(String(value), "utf8").digest("hex");
}
function kanonik(value) {
  if (Array.isArray(value)) return value.map(kanonik);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(k => [k, kanonik(value[k])]));
  }
  return value;
}
function pfadFingerabdruck(row = {}) {
  return hashText(JSON.stringify(kanonik(Object.fromEntries(WEGFELDER.map(k => [k, row?.[k] ?? null])))));
}
function abrufDefinition(quelle) {
  return D.abrufwege(quelle).map(D.kanonischeUrl).sort().join("\n");
}
function mandateFuer(profile) {
  const S = require("../scheduler");
  return S.mandateNewsSources(profile).map(s => hashText(abrufDefinition(s)));
}
function personFuer(profile, katalog) {
  const S = require("../scheduler");
  return D.abrufwege(S.personNewsSourceAusKatalog(profile, katalog || {}))
    .map(url => hashText(D.kanonischeUrl(url)));
}

function erstelle({ plan, katalog, profiles } = {}) {
  if (!plan || !Array.isArray(plan.aktiv) || !Array.isArray(profiles)) return null;
  const pfade = new Map((katalog?.retrievalPaths || []).map(p => [p?.id, p]));
  const wege = {};
  for (const a of plan.aktiv) {
    if (!a?.id) continue;
    wege[a.id] = pfadFingerabdruck(pfade.get(a.id) || a);
  }
  // DIP laeuft als eigener API-Pfad ausserhalb von plan.aktiv, wird aber im
  // Abgleich als erwarteter Pfad gefuehrt. Sein Stand gehoert deshalb mit in
  // die zeitgebundene Bindung.
  const dipPfad = pfade.get("rp-dip");
  if (dipPfad && profiles.some(p => p && require("../dip").mandatZulaessig(p))) {
    wege["rp-dip"] = pfadFingerabdruck(dipPfad);
  }
  const profile = {};
  for (const p of profiles) {
    if (!p || typeof p.id !== "string" || !p.id) continue;
    profile[p.id] = { mandate: mandateFuer(p), person: personFuer(p, katalog) };
  }
  return { version: 1, wege, profile };
}

function gueltig(stand) {
  if (!stand || typeof stand !== "object" || Array.isArray(stand) || stand.version !== 1
    || !stand.wege || typeof stand.wege !== "object" || Array.isArray(stand.wege)
    || !stand.profile || typeof stand.profile !== "object" || Array.isArray(stand.profile)) return false;
  const hashes = werte => Array.isArray(werte) && werte.every(v => typeof v === "string" && SHA.test(v));
  if (!Object.values(stand.wege).every(v => typeof v === "string" && SHA.test(v))) return false;
  return Object.values(stand.profile).every(e => e && typeof e === "object"
    && hashes(e.mandate) && hashes(e.person));
}

module.exports = { WEGFELDER, hashText, pfadFingerabdruck, abrufDefinition, erstelle, gueltig };
