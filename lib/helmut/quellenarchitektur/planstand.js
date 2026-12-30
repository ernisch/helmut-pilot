"use strict";

// Globaler, zeitgebundener Planbeleg fuer den Quellenabgleich. Er enthaelt
// ausschliesslich oeffentliche globale Wege und deren kanonische Abrufidentitaet
// (keine Mandats-IDs, keine Personen- oder Mandatssuch-Fingerabdruecke). Der
// Stand wird beim Abschluss des Tagesmanifests in `tagesplan.quellenstand`
// gebunden und ueber `manifestHash` geprueft. Personenspezifische Suchluecken
// bleiben unabhaengig vom Planstand sichtbar.
const crypto = require("node:crypto");
const D = require("../source-demand");

const VERSION = 2;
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
// Vergleicht vorhandene Wege anhand derselben kanonischen Abrufidentitaet, die
// auch die Manifestzuordnung nutzt: Kennung, Quellkennung, Methode und kanonische
// URL. Grundlage ist in Planung und Abgleich dieselbe relationale Katalogzeile,
// nicht die nur im Planer vorhandene Legacy-Quelle. Eine reine Umsortierung von
// Query-Parametern (z. B. hl/gl/ceid/q bei Google News) aendert die Identitaet
// nicht; eine echte Ziel-/Methodenänderung schon.
function pfadFingerabdruck(row = {}) {
  return hashText(JSON.stringify(kanonik({
    id: row?.id ?? null,
    legacySourceId: row?.legacy_source_id ?? null,
    method: String(row?.method || "").toLowerCase() || null,
    canonicalUrl: D.kanonischeUrl(row?.url)
  })));
}
function profilKennungen(profiles) {
  return [...new Set((Array.isArray(profiles) ? profiles : [])
    .map(p => p?.id).filter(id => typeof id === "string" && id))];
}
// Eine gemeinsame Definition fuer Erfassung (erstelle) und Abgleich: globale
// Wege werden anhand von Weg, abgeleiteter Quelle und Paketbindungen erkannt;
// personen-/mandatsbezogene Suchwege und persoenliche Pakete sind ausgeschlossen.
// So koennen bewusst ausgeschlossene Wege im Abgleich nicht als neu auftauchen.
function istGlobalerWeg(weg, profilIds = []) {
  if (!weg || typeof weg !== "object") return false;
  const such = require("../oeffentliche-suchbegriffe");
  for (const q of [weg, weg.source].filter(Boolean)) {
    if (D.istPersoenlich(q) || such.istProfilNamenssuche(q) || such.istProfilSachsuche(q)) return false;
    if (q.represents_type === "person") return false;
    if ((Array.isArray(q.packageKeys) ? q.packageKeys : [])
      .some(k => /^profil-/i.test(String(k)))) return false;
    if (typeof q.legacy_source_id === "string" && q.legacy_source_id
      && (such.istProfilNamenssuche({ id: q.legacy_source_id, retrievalPathId: weg.id || q.retrievalPathId })
        || such.istProfilSachsuche({ id: q.legacy_source_id }))) return false;
  }
  const kennungen = [weg.id, weg.legacy_source_id, weg.source?.id, weg.source?.retrievalPathId]
    .filter(v => typeof v === "string" && v);
  return !profilIds.some(pid => pid && kennungen.some(k => k === pid || k.includes(pid)));
}

function erstelle({ plan, katalog, profiles } = {}) {
  if (!plan || !Array.isArray(plan.aktiv)) return null;
  const profile = Array.isArray(profiles) ? profiles : [];
  const profilIds = profilKennungen(profile);
  const pfade = new Map((katalog?.retrievalPaths || []).map(p => [p?.id, p]));
  const wege = {};
  for (const a of plan.aktiv) {
    if (!a?.id || !istGlobalerWeg(a, profilIds)) continue;
    const row = pfade.get(a.id);
    // Ohne belegte relationale Katalogzeile bleibt die gemeinsame Herkunft
    // unklar; der Abgleich muss die Position dann als Luecke sichtbar lassen.
    wege[a.id] = row ? pfadFingerabdruck(row) : null;
  }
  // DIP laeuft als eigener API-Pfad ausserhalb von plan.aktiv, wird aber im
  // Abgleich als erwarteter globaler Pfad gefuehrt.
  const dipPfad = pfade.get("rp-dip");
  if (dipPfad && profile.some(p => p && require("../dip").mandatZulaessig(p))) {
    if (istGlobalerWeg(dipPfad, profilIds)) wege["rp-dip"] = pfadFingerabdruck(dipPfad);
  }
  return { version: VERSION, wege };
}

function gueltig(stand) {
  if (!stand || typeof stand !== "object" || Array.isArray(stand) || stand.version !== VERSION
    || Object.keys(stand).some(k => k !== "version" && k !== "wege")
    || !stand.wege || typeof stand.wege !== "object" || Array.isArray(stand.wege)) return false;
  return Object.entries(stand.wege).every(([id, v]) => typeof id === "string" && id
    && (v === null || (typeof v === "string" && SHA.test(v))));
}

module.exports = { VERSION, hashText, pfadFingerabdruck, profilKennungen, istGlobalerWeg, erstelle, gueltig };
