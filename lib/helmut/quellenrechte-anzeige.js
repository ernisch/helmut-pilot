"use strict";
// Darf ein GESPEICHERTER Inhalt noch gezeigt werden? `quellenrechte.js` regelt den Abruf, diese Datei die Anzeige.
// Reine Leseregel: Nichts wird gelöscht oder umgeschrieben. Erhält ein Herausgeber später eine Freigabe in der
// Rechteliste, erscheinen seine Inhalte ohne weitere Änderung wieder.
//
//   Beitrag `nein`  : trägt keine Anzeige, auch nicht als Quellenangabe
//   Beitrag `titel` : Überschrift, Datum und Link bleiben, sein Text nicht
//   Vorgang         : Überschrift, Zusammenfassung und Bewertung stammen aus den gelesenen Beiträgen. Welche das waren,
//                     belegt nur der Lektürebeleg. Der Vorgang erscheint, wenn alle gelesenen Beiträge frei sind.
//                     Ohne Beleg zählt jeder verknüpfte Beitrag als gelesen.
const Q = require("./quellenrechte");
const { leseQuellenLektuere } = require("./quellen-lektuerebeleg");

const FAKTENQUELLE = /^bt-termine-/;
const quelleId = doc => doc?.source_id ?? doc?.sourceId ?? null;
const adressen = doc => [...new Set([doc?.url, doc?.canonical_url, doc?.originalUrl, doc?.sourceUrl]
  .filter(u => typeof u === "string" && u))];

// Manche Lizenz gilt nur mit Vermerk am Beitrag. Den prüft nur der eigene Quellenweg dieses Anbieters.
function eigenerQuellenweg(doc, schluessel) {
  const quelle = require("./sources").v1Sources.find(q => q.id === quelleId(doc));
  return Boolean(quelle) && Q.recht(quelle.rssUrl || quelle.url).schluessel === schluessel;
}
function adressrecht(doc, url) {
  // Sitzungstermine und Tagesordnungspunkte sind Tatsachen. Die Freigabe hängt an der Terminquelle, nicht an der Adresse.
  if (FAKTENQUELLE.test(quelleId(doc) || "") && require("./quellen-bundestag-termine").faktenadresse(quelleId(doc), url)) return "frei";
  const r = Q.recht(url);
  return r.nutzung === "frei" && r.nurMitVermerk && !eigenerQuellenweg(doc, r.schluessel) ? "titel" : r.nutzung;
}
// Trägt ein Beitrag zwei Adressen, gilt die strengere. Ohne Adresse gibt es keine Rechte.
function beitragsrecht(doc) {
  const rechte = adressen(doc).map(url => adressrecht(doc, url));
  return !rechte.length || rechte.includes("nein") ? "nein" : rechte.includes("titel") ? "titel" : "frei";
}

// null = nicht belegt, sonst die Kennungen aller Beiträge, aus denen der Text des Vorgangs entstanden sein kann.
function geleseneBeitraege(ko) {
  try {
    const ids = leseQuellenLektuere(ko).map(q => q.dokumentId);
    return ids.length ? new Set(ids) : null;
  } catch { return null; }
}
// Grund, aus dem ein Vorgang nicht erscheint, sonst null. `vollstaendig`: `docs` sind alle verknüpften Beiträge.
function vorgangssperre(ko, docs = [], { vollstaendig = false } = {}) {
  const gelesen = geleseneBeitraege(ko), liste = (docs || []).filter(Boolean);
  const rechte = liste.filter(d => !gelesen || !d.id || gelesen.has(d.id)).map(beitragsrecht);
  if (rechte.includes("nein")) return "gesperrt";
  if (rechte.includes("titel")) return "titel";
  if (!vollstaendig) return null;
  const vorhanden = new Set(liste.map(d => d.id));
  return !rechte.length || (gelesen && [...gelesen].some(id => !vorhanden.has(id))) ? "herkunft-unbekannt" : null;
}

// Die Speicherabfrage liefert mit `mitQuellenrechten` zu jedem Vorgang seine verknüpften Adressen in derselben Antwort.
const VERKNUEPFUNG = "quellenrechte_belege";
const SELECT = `${VERKNUEPFUNG}:ko_document_links(raw_document_id,raw_documents(id,url,canonical_url,source_id))`;
// Fehlt die Verknüpfung in der Antwort, ist das ein Lesefehler und keine Freigabe.
function pruefeAntwort(rows) {
  if (!Array.isArray(rows) || rows.some(r => !Array.isArray(r?.[VERKNUEPFUNG]) || r[VERKNUEPFUNG].some(l =>
    !l?.raw_documents || Array.isArray(l.raw_documents) || l.raw_documents.id !== l.raw_document_id)))
    throw new Error("quellenrechte-verknuepfung-fehlt");
  return rows;
}
function sperre(ko) {
  const links = ko?.[VERKNUEPFUNG];
  if (Array.isArray(links)) return vorgangssperre(ko, links.map(l => l?.raw_documents), { vollstaendig: true });
  return ko?.best_source_url ? vorgangssperre({}, [{ url: ko.best_source_url }]) : null;
}
// Eingang aller Kundenansichten: nur zeigbare Vorgänge, ohne die Hilfsspalte.
function zeigbareVorgaenge(kos) {
  if (!Array.isArray(kos)) return kos;
  return kos.filter(ko => !ko || !sperre(ko)).map(ko => {
    if (!ko || !Object.hasOwn(ko, VERKNUEPFUNG)) return ko;
    const { [VERKNUEPFUNG]: links, ...ausgabe } = ko;
    // Ein ungelesener gesperrter Beitrag kann als Hauptquelle eingetragen sein. Der Verweis zeigt dann auf eine freie.
    if (ausgabe.best_source_url && beitragsrecht({ url: ausgabe.best_source_url }) !== "frei") {
      const gelesen = geleseneBeitraege(ko);
      const freie = links.map(l => l.raw_documents).filter(d => beitragsrecht(d) === "frei");
      const beleg = freie.find(d => gelesen?.has(d.id)) || freie[0];
      ausgabe.best_source_url = beleg.url || beleg.canonical_url;
    }
    return ausgabe;
  });
}
function zaehle(kos) {
  const zahl = { geprueft: 0, sichtbar: 0, gesperrt: 0, nurTitel: 0, herkunftUnbekannt: 0 };
  const feld = { gesperrt: "gesperrt", titel: "nurTitel", "herkunft-unbekannt": "herkunftUnbekannt" };
  for (const ko of kos || []) { zahl.geprueft += 1; zahl[feld[sperre(ko)] || "sichtbar"] += 1; }
  return zahl;
}

// Quellen an der Karte: gesperrte entfallen, eine Titelquelle verliert ihren gespeicherten Text.
const TEXTFELDER = ["summary", "excerpt", "auszug", "artikelkontext"];
function anzeigequelle(doc) {
  const recht = beitragsrecht(doc);
  if (recht === "nein") return null;
  if (recht === "frei" || !TEXTFELDER.some(f => doc[f])) return doc;
  const ausgabe = { ...doc };
  for (const f of TEXTFELDER) if (ausgabe[f]) ausgabe[f] = typeof ausgabe[f] === "string" ? "" : null;
  return ausgabe;
}
const anzeigequellen = docs => Array.isArray(docs) ? docs.filter(Boolean).map(anzeigequelle).filter(Boolean) : docs;
const jeVorgang = quellen => Object.fromEntries(Object.entries(quellen || {}).map(([id, docs]) => [id, anzeigequellen(docs)]));

// ── Gespeicherte Tagespakete ────────────────────────────────────────────────────────────────────────────────────
// Ein Paket von heute Morgen oder gestern enthält fertige Karten. Neue Pakete entstehen aus dem gefilterten Eingang;
// für sie genügt der Blick auf die Adressen im Paket, ohne eine Datenbankabfrage.

// Amtliche Tatsachen (Termine, DIP-Beratungsstände) haben einen eigenen, geprüften Leseweg.
const FAKTENFELDER = new Set(["parlamentsBelege", "parlamentsOriginalbelege", "parlamentsKontext", "dipBeratungsstaende",
  "terminOriginal", "amtlicheQuellenbelege", "sourceNotice", "versorgung", "vorherigerStand"]);
const objekt = v => v && typeof v === "object" && !Array.isArray(v);
const kennungen = v => [v.vorgangId, v.vorgang_id, v.id].filter(id => typeof id === "string" && id);

function hatUnfreieAdresse(wert) {
  if (Array.isArray(wert)) return wert.some(hatUnfreieAdresse);
  if (!objekt(wert)) return false;
  if (adressen(wert).length && beitragsrecht(wert) !== "frei") return true;
  return Object.entries(wert).some(([key, v]) => !FAKTENFELDER.has(key) && v && typeof v === "object" && hatUnfreieAdresse(v));
}
// Vorgänge des Pakets, die nicht erscheinen dürfen, oder null, wenn alles frei ist. Eine Abfrage für das ganze Paket,
// nie je Vorgang. Ein Lesefehler wird geworfen: Der Aufrufer zeigt dann den vorhandenen Zustand „Stand nicht bestätigt“.
async function gesperrteVorgaenge({ briefing = null, lage = null, lageAnsicht = null }, storage) {
  if (![briefing, lage, lageAnsicht].some(hatUnfreieAdresse)) return null;
  const ids = [...require("./tagespaket-auslieferung").vorgangIds({ briefing, lage, lageAnsicht })];
  // Was die Datenbank nicht ausdrücklich als zeigbar belegt, bleibt gesperrt.
  const gesperrt = new Set(ids);
  const kos = ids.length ? await storage.listKnowledgeObjectsByIds(ids.map(id => "ko-" + id), { nurQuellenrechte: true }) : [];
  for (const ko of kos) if (Array.isArray(ko?.[VERKNUEPFUNG]) && !sperre(ko)) gesperrt.delete(ko.vorgang_id);
  return gesperrt;
}

// Kopie ohne gesperrte Vorgänge und Quellen. `undefined` heißt: Der Eintrag entfällt.
function ohneGesperrte(wert, gesperrt) {
  if (Array.isArray(wert)) return wert.map(v => ohneGesperrte(v, gesperrt)).filter(v => v !== undefined);
  if (!objekt(wert)) return wert;
  if (kennungen(wert).some(id => gesperrt.has(id))) return undefined;
  const quellen = Array.isArray(wert.sources) ? wert.sources : null;
  // Ein Lageabsatz lässt sich nicht aufteilen: Ein gesperrter Vorgang oder eine Quelle ohne Textfreigabe genügt.
  if (typeof wert.text === "string" && Array.isArray(wert.vorgangIds) && (wert.vorgangIds.some(id => gesperrt.has(id))
    || quellen?.some(q => q && beitragsrecht(q) !== "frei"))) return undefined;
  const eigenesRecht = adressen(wert).length ? beitragsrecht(wert) : "frei";
  // Eine Karte mit weiteren Quellen bekommt unten eine erlaubte Hauptquelle. Alles andere hängt an seiner Adresse.
  if (eigenesRecht === "nein" && !quellen?.some(q => q && beitragsrecht(q) !== "nein")) return undefined;
  const vorlage = eigenesRecht === "titel" && !wert.vorgangId && !wert.vorgang_id ? anzeigequelle(wert) : wert;
  const out = {};
  for (const [key, v] of Object.entries(vorlage)) {
    if (FAKTENFELDER.has(key)) out[key] = v;
    else if (["relatedVorgangIds", "vorgangIds"].includes(key) && Array.isArray(v)) out[key] = v.filter(id => !gesperrt.has(id));
    else { const neu = ohneGesperrte(v, gesperrt); out[key] = neu === undefined ? null : neu; }
  }
  if (quellen && out.sources.length !== quellen.length) {
    const erste = out.sources[0] || null;
    if (Object.hasOwn(out, "primarySource") && !out.primarySource) out.primarySource = erste;
    if (eigenesRecht === "nein") {
      for (const feld of ["url", "sourceUrl", "canonical_url", "originalUrl"]) if (out[feld]) out[feld] = erste.url || erste.sourceUrl;
      if (Object.hasOwn(out, "linkType")) out.linkType = erste.linkType || null;
    }
    for (const feld of ["sourceCount", "source_count"]) if (Object.hasOwn(out, feld)) out[feld] = out.sources.length;
    // Die Zeitleiste nennt Überschriften ohne Adresse. Die der entfallenen Quellen gehen mit.
    const weg = new Set(quellen.filter(q => q && beitragsrecht(q) === "nein").map(q => String(q.title || "")).filter(Boolean));
    if (Array.isArray(out.chronologie)) out.chronologie = out.chronologie.filter(e => !weg.has(String(e?.text || "")));
  }
  return out;
}
function bereinigeBriefing(briefing, gesperrt, now = new Date()) {
  if (!gesperrt || !briefing) return briefing;
  const out = ohneGesperrte(briefing, gesperrt), vorher = briefing.currentHelmutState;
  const kopfWeg = vorher && (gesperrt.has(vorher.primaryVorgangId) || Boolean(vorher.primaryItem && !out.currentHelmutState?.primaryItem));
  require("./briefingContract").nachBereinigung(out, briefing, { kopfWeg });
  if (objekt(out.currentRadarState)) out.currentRadarState = bereinigterRadar(out.currentRadarState, now);
  return out;
}
function bereinigterRadar(radar, now) {
  const bewerte = ansicht => ["mentions", "dynamics", "articles", "environment"].some(k => ansicht[k])
    ? require("./radarState").bewerteAnzeige({ ...ansicht, mentions: ansicht.mentions || [], dynamics: ansicht.dynamics || [],
      articles: ansicht.articles || [], environment: { party: [], constituency: [], committees: [], ...ansicht.environment } }, now)
    : ansicht;
  return { ...bewerte(radar), ...(objekt(radar.anzeige) ? { anzeige: bewerte(radar.anzeige) } : {}) };
}
function bereinigeLage(lage, gesperrt) {
  if (!gesperrt || !lage) return lage;
  const out = ohneGesperrte(lage, gesperrt);
  if (lage.available && !out.vorgaenge?.length && !out.paragraphs?.length) Object.assign(out, { available: false, reason: "no-vorgaenge" });
  if (Object.hasOwn(lage, "wordCount") && out.paragraphs?.length !== lage.paragraphs?.length)
    out.wordCount = (out.paragraphs || []).map(p => p.text || "").join(" ").split(/\s+/).filter(Boolean).length;
  return out;
}

module.exports = { SELECT, VERKNUEPFUNG, beitragsrecht, vorgangssperre, sperre, pruefeAntwort, zeigbareVorgaenge, zaehle,
  anzeigequellen, jeVorgang, gesperrteVorgaenge, bereinigeBriefing, bereinigeLage };
