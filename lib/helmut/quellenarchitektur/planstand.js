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
// auch die Manifestzuordnung nutzt: Kennung, Crawl-Methode und kanonische URLs.
// Eine reine Umsortierung von Query-Parametern (z. B. hl/gl/ceid/q bei Google
// News) aendert die Identitaet nicht; eine echte Ziel-/Methodenänderung schon.
function pfadFingerabdruck(weg = {}) {
  const quelle = weg?.source || weg || {};
  return hashText(JSON.stringify(kanonik({
    id: weg?.id ?? quelle.retrievalPathId ?? null,
    sourceId: quelle.id ?? null,
    crawlMethod: quelle.crawlMethod ?? null,
    type: quelle.type ?? null,
    canonicalUrl: D.kanonischeUrl(weg?.url ?? quelle.url),
    canonicalUrls: D.abrufwege(quelle).map(D.kanonischeUrl).sort()
  })));
}
function istMandatsgebunden(weg, profilIds) {
  const quelle = weg?.source || weg || {};
  if (D.istPersoenlich(quelle)) return true;
  const such = require("../oeffentliche-suchbegriffe");
  if (such.istProfilNamenssuche(quelle) || such.istProfilSachsuche(quelle)) return true;
  if (weg?.represents_type === "person" || quelle.represents_type === "person") return true;
  if ((weg?.packageKeys || []).some(k => /^profil-/i.test(String(k)))) return true;
  const kennungen = [weg?.id, weg?.legacy_source_id, quelle.id, quelle.retrievalPathId]
    .filter(v => typeof v === "string" && v);
  return profilIds.some(pid => pid && kennungen.some(k => k === pid || k.includes(pid)));
}

function erstelle({ plan, katalog, profiles } = {}) {
  if (!plan || !Array.isArray(plan.aktiv)) return null;
  const profile = Array.isArray(profiles) ? profiles : [];
  const profilIds = [...new Set(profile.map(p => p?.id).filter(id => typeof id === "string" && id))];
  const pfade = new Map((katalog?.retrievalPaths || []).map(p => [p?.id, p]));
  const wege = {};
  for (const a of plan.aktiv) {
    if (!a?.id || istMandatsgebunden(a, profilIds)) continue;
    wege[a.id] = pfadFingerabdruck(a);
  }
  // DIP laeuft als eigener API-Pfad ausserhalb von plan.aktiv, wird aber im
  // Abgleich als erwarteter globaler Pfad gefuehrt.
  const dipPfad = pfade.get("rp-dip");
  if (dipPfad && profile.some(p => p && require("../dip").mandatZulaessig(p))) {
    wege["rp-dip"] = pfadFingerabdruck({ ...dipPfad,
      source: { id: "dip", crawlMethod: "dip", url: dipPfad.url } });
  }
  return { version: VERSION, wege };
}

function gueltig(stand) {
  if (!stand || typeof stand !== "object" || Array.isArray(stand) || stand.version !== VERSION
    || Object.keys(stand).some(k => k !== "version" && k !== "wege")
    || !stand.wege || typeof stand.wege !== "object" || Array.isArray(stand.wege)) return false;
  return Object.entries(stand.wege).every(([id, v]) => typeof id === "string" && id
    && typeof v === "string" && SHA.test(v));
}

module.exports = { VERSION, hashText, pfadFingerabdruck, erstelle, gueltig };
