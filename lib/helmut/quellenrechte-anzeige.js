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
// Eine gespeicherte Karte nennt ihre Quelle nur im geprüften Quellenhinweis.
const quelleId = doc => doc?.source_id ?? doc?.sourceId ?? doc?.sourceNotice?.sourceId ?? null;
const adressen = doc => [...new Set([doc?.url, doc?.canonical_url, doc?.originalUrl, doc?.sourceUrl]
  .filter(u => typeof u === "string" && u))];

// Manche Lizenz gilt nur mit Vermerk am Beitrag. Den prüft nur der eigene Quellenweg dieses Anbieters.
function eigenerQuellenweg(doc, schluessel) {
  const quelle = require("./sources").v1Sources.find(q => q.id === quelleId(doc));
  return Boolean(quelle) && Q.recht(quelle.rssUrl || quelle.url).schluessel === schluessel;
}
// Die Vergleichsadresse (`dedup.canonicalizeUrl`) steht ohne „www.“ und ohne Schrägstrich am Ende. Es ist dieselbe Seite.
// Die Muster der Rechteliste gelten für den Abruf und bleiben eng. Nur hier zählt jede dieser Schreibweisen.
function schreibweisen(url) {
  let ziel;
  try { ziel = new URL(url); } catch { return [url]; }
  const pfade = ziel.pathname.endsWith("/") ? [ziel.pathname] : [ziel.pathname, ziel.pathname + "/"];
  const hosts = ziel.hostname.startsWith("www.") ? [ziel.host] : [ziel.host, "www." + ziel.host];
  return [...new Set([url, ...hosts.flatMap(host => pfade.map(pfad => {
    const u = new URL(ziel.href); u.host = host; u.pathname = pfad; return u.href;
  }))])];
}
// Vier geprüfte Wege lesen freigegebene Daten, verlinken aber auf die Leseseite des Originals. Der gespeicherte Text stammt
// aus den Daten. Deren Recht gilt, aber nur am eigenen Quellenweg und nur für dessen Originaladressen.
function rechtDerDaten(doc, url) {
  const id = quelleId(doc), { BGBL } = require("./quellen-amtlich");
  const G = require("./quellen-bundesregierung-govdata"), V = require("./quellen-oeffentliche-auftraege");
  const fach = require("./quellen-fachpublikationen").QUELLEN.find(q => q.id === id);
  const daten = id === G.ID && G.originalAdresse(url) ? G.URL_XML
    : id === BGBL.ID && BGBL.artikelUrl(url) ? BGBL.URL
      : V.beansprucht({ source_id: id }) && V.artikelUrl(url) ? V.EXPORT
        : fach?.original === url ? fach.url : null;
  return daten && Q.recht(daten).nutzung;
}
// Quellen, deren eigener Weg nur freigegebene Daten liest. Ihr gespeicherter Text stammt immer aus diesen Daten, egal auf welche
// Seite und in welcher Schreibweise (DOI mit `http` oder `dx.doi.org`, Verkündungsblatt, PDF) der Eintrag verweist.
// Das entscheidet nur, was gespeichert BLEIBT. Die Anzeige prüft weiter jede Adresse. Ein Feed mit fremden Links gehört nicht dazu.
function freieDatenquelle(id) {
  if (!id) return false;
  const G = require("./quellen-bundesregierung-govdata"), V = require("./quellen-oeffentliche-auftraege"), A = require("./bundestag-abstimmungslisten");
  const daten = id === "dip" ? "https://search.dip.bundestag.de/api/v1/" : id === G.ID ? G.URL_XML : id === A.SOURCE_ID ? A.LISTEN_URL
    : V.beansprucht({ source_id: id }) ? V.EXPORT
      : [...require("./quellen-fachpublikationen").QUELLEN, ...require("./berlin-pardok-serienstand").QUELLEN].find(q => q.id === id)?.url;
  return Boolean(daten) && Q.recht(daten).nutzung === "frei";
}
function adressrecht(doc, url) {
  const formen = schreibweisen(url), id = quelleId(doc);
  // Sitzungstermine und Tagesordnungspunkte sind Tatsachen. Die Freigabe hängt an der Terminquelle, nicht an der Adresse.
  if (FAKTENQUELLE.test(id || "") && formen.some(u => require("./quellen-bundestag-termine").faktenadresse(id, u))) return "frei";
  const daten = id && formen.map(u => rechtDerDaten(doc, u)).find(Boolean);
  if (daten) return daten;
  const r = formen.map(u => Q.recht(u)).find(x => x.nutzung === "frei") || Q.recht(url);
  return r.nutzung === "frei" && r.nurMitVermerk && !eigenerQuellenweg(doc, r.schluessel) ? "titel" : r.nutzung;
}
// Trägt ein Beitrag zwei Adressen, gilt die strengere. Ohne Adresse gibt es keine Rechte.
function beitragsrecht(doc) {
  const rechte = adressen(doc).map(url => adressrecht(doc, url));
  return !rechte.length || rechte.includes("nein") ? "nein" : rechte.includes("titel") ? "titel" : "frei";
}

// Gibt es für ein gespeichertes Dokument noch einen erlaubten Weg zu seinem Text? Es zählen seine Adressen und alle Fundstellen.
//   frei      : mindestens eine Adresse mit Textfreigabe
//   unbekannt : eine Adresse fehlt oder ihr Anbieter steht nicht in der Rechteliste; daraus folgt nichts
//   titel     : höchstens Überschrift, Datum und Link
//   nein      : jeder Anbieter ist ausdrücklich gesperrt
function textweg(doc, fundstellen) {
  const eigene = adressen(doc);
  if (!eigene.length || !Array.isArray(fundstellen) || !fundstellen.length
    || fundstellen.some(f => typeof f?.original_url !== "string" || !f.original_url)) return "unbekannt";
  const rechte = [...eigene.map(url => [doc, url]), ...fundstellen.map(f => [{ source_id: f.source_id }, f.original_url])]
    .map(([quelle, url]) => {
      const recht = adressrecht(quelle, url);
      return recht === "nein" && !Q.ausdruecklichGesperrt(url) ? "unbekannt" : recht;
    });
  return ["frei", "unbekannt", "titel"].find(r => rechte.includes(r)) || "nein";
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
  // Ohne Verknüpfungen (bereits geprüfter Vorgang) ist die Quelle einer Vermerk-Adresse unbekannt. Das allein sperrt nicht.
  const url = ko?.best_source_url;
  return url && !schreibweisen(url).some(u => Q.recht(u).nurMitVermerk) ? vorgangssperre({}, [{ url }]) : null;
}
// Eingang aller Kundenansichten: nur zeigbare Vorgänge, ohne die Hilfsspalte.
function zeigbareVorgaenge(kos) {
  if (!Array.isArray(kos)) return kos;
  return kos.filter(ko => !ko || !sperre(ko)).map(ko => {
    if (!ko || !Object.hasOwn(ko, VERKNUEPFUNG)) return ko;
    const { [VERKNUEPFUNG]: links, ...ausgabe } = ko;
    // Ein ungelesener gesperrter Beitrag kann als Hauptquelle eingetragen sein. Der Verweis zeigt dann auf eine freie.
    const docs = links.map(l => l.raw_documents), haupt = ausgabe.best_source_url;
    if (haupt && beitragsrecht(docs.find(d => adressen(d).includes(haupt)) || { url: haupt }) !== "frei") {
      const gelesen = geleseneBeitraege(ko);
      const freie = docs.filter(d => beitragsrecht(d) === "frei");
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
const TEXTFELDER = ["summary", "excerpt", "auszug", "artikelkontext", "content", "shortSummary", "evidence", "displaySummary"];
function anzeigequelle(doc, recht = beitragsrecht(doc)) {
  if (recht === "nein") return null;
  if (recht === "frei" || !TEXTFELDER.some(f => doc[f])) return doc;
  const ausgabe = { ...doc };
  for (const f of TEXTFELDER) if (ausgabe[f]) ausgabe[f] = typeof ausgabe[f] === "string" ? "" : null;
  return ausgabe;
}
const anzeigequellen = docs => Array.isArray(docs) ? docs.filter(Boolean).map(d => anzeigequelle(d)).filter(Boolean) : docs;
const jeVorgang = quellen => Object.fromEntries(Object.entries(quellen || {}).map(([id, docs]) => [id, anzeigequellen(docs)]));

// ── Gespeicherte Tagespakete ────────────────────────────────────────────────────────────────────────────────────
// Ein Paket von heute Morgen oder gestern enthält fertige Karten. Eine Karte kann nur freie Quellen nennen und ihren Text
// trotzdem aus einer gesperrten haben. Deshalb zählt immer der Stand der Vorgänge: eine Abfrage je Paket, nie je Vorgang.

// Amtliche Tatsachen (Termine, DIP-Beratungsstände) haben einen eigenen, geprüften Leseweg.
const FAKTENFELDER = new Set(["parlamentsBelege", "parlamentsOriginalbelege", "parlamentsKontext", "dipBeratungsstaende",
  "terminOriginal", "naechsterTermin", "amtlicheQuellenbelege", "sourceNotice", "versorgung", "vorherigerStand"]);
const objekt = v => v && typeof v === "object" && !Array.isArray(v);
const kennungen = v => [v.vorgangId, v.vorgang_id, v.id].filter(id => typeof id === "string" && id);

// `stand`: { vorgaenge: gesperrte Kennungen, frei: Adressen, deren Beiträge die Datenbank als frei belegt }.
// Eine Karte nennt die Quellenkennung nicht immer. Bei einer Lizenz mit Vermerk entscheidet dann der verknüpfte Beitrag.
function paketrecht(wert, stand) {
  const recht = beitragsrecht(wert);
  return recht === "titel" && adressen(wert).every(u => stand.frei.has(u) || beitragsrecht({ url: u }) === "frei") ? "frei" : recht;
}
function hatUnfreieAdresse(wert, stand) {
  if (Array.isArray(wert)) return wert.some(v => hatUnfreieAdresse(v, stand));
  if (!objekt(wert)) return false;
  if (adressen(wert).length && paketrecht(wert, stand) !== "frei") return true;
  return Object.entries(wert).some(([key, v]) => !FAKTENFELDER.has(key) && v && typeof v === "object" && hatUnfreieAdresse(v, stand));
}
// Stand der Vorgänge eines Pakets, oder null, wenn nichts zu bereinigen ist. Ein Lesefehler wird geworfen: Der Aufrufer
// zeigt dann den vorhandenen Zustand „Stand nicht bestätigt“.
async function gesperrteVorgaenge({ briefing = null, lage = null, lageAnsicht = null }, storage) {
  const teile = [briefing, lage, lageAnsicht];
  const ids = [...require("./tagespaket-auslieferung").vorgangIds({ briefing, lage, lageAnsicht })];
  // Was die Datenbank nicht ausdrücklich als zeigbar belegt, bleibt gesperrt.
  const vorgaenge = new Set(ids), frei = new Set(), unfrei = new Set();
  const kos = ids.length ? await storage.listKnowledgeObjectsByIds(ids.map(id => "ko-" + id), { nurQuellenrechte: true }) : [];
  for (const ko of kos) {
    if (!Array.isArray(ko?.[VERKNUEPFUNG])) continue;
    if (!sperre(ko)) vorgaenge.delete(ko.vorgang_id);
    for (const { raw_documents: doc } of ko[VERKNUEPFUNG])
      for (const url of adressen(doc)) (beitragsrecht(doc) === "frei" ? frei : unfrei).add(url);
  }
  for (const url of unfrei) frei.delete(url);
  const stand = { vorgaenge, frei };
  return vorgaenge.size || teile.some(t => hatUnfreieAdresse(t, stand)) ? stand : null;
}

// Kopie ohne gesperrte Vorgänge und Quellen. `undefined` heißt: Der Eintrag entfällt.
function ohneGesperrte(wert, stand) {
  if (Array.isArray(wert)) return wert.map(v => ohneGesperrte(v, stand)).filter(v => v !== undefined);
  if (!objekt(wert)) return wert;
  if (kennungen(wert).some(id => stand.vorgaenge.has(id))) return undefined;
  const quellen = Array.isArray(wert.sources) ? wert.sources : null;
  // Ein Lageabsatz lässt sich nicht aufteilen: Ein gesperrter Vorgang oder eine Quelle ohne Textfreigabe genügt.
  if (typeof wert.text === "string" && Array.isArray(wert.vorgangIds) && (wert.vorgangIds.some(id => stand.vorgaenge.has(id))
    || quellen?.some(q => q && paketrecht(q, stand) !== "frei"))) return undefined;
  const eigenesRecht = adressen(wert).length ? paketrecht(wert, stand) : "frei";
  // Eine Karte mit weiteren Quellen bekommt unten eine erlaubte Hauptquelle. Alles andere hängt an seiner Adresse.
  if (eigenesRecht === "nein" && !quellen?.some(q => q && paketrecht(q, stand) !== "nein")) return undefined;
  // Eine Karte mit Quellenliste trägt den geprüften Text ihres Vorgangs. Jede andere hängt allein an ihrer Titelquelle.
  const vorlage = eigenesRecht === "titel" && !quellen ? anzeigequelle(wert, eigenesRecht) : wert;
  const out = {};
  for (const [key, v] of Object.entries(vorlage)) {
    if (FAKTENFELDER.has(key)) out[key] = v;
    else if (["relatedVorgangIds", "vorgangIds"].includes(key) && Array.isArray(v)) out[key] = v.filter(id => !stand.vorgaenge.has(id));
    else { const neu = ohneGesperrte(v, stand); out[key] = neu === undefined ? null : neu; }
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
    const weg = new Set(quellen.filter(q => q && paketrecht(q, stand) === "nein").map(q => String(q.title || "")).filter(Boolean));
    if (Array.isArray(out.chronologie)) out.chronologie = out.chronologie.filter(e => !weg.has(String(e?.text || "")));
  }
  return out;
}
function bereinigeBriefing(briefing, gesperrt, now = new Date()) {
  if (!gesperrt || !briefing) return briefing;
  const out = ohneGesperrte(briefing, gesperrt), vorher = briefing.currentHelmutState;
  const kopfWeg = vorher && (gesperrt.vorgaenge.has(vorher.primaryVorgangId) || Boolean(vorher.primaryItem && !out.currentHelmutState?.primaryItem));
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

module.exports = { SELECT, VERKNUEPFUNG, beitragsrecht, freieDatenquelle, textweg, vorgangssperre, sperre, pruefeAntwort, zeigbareVorgaenge, zaehle,
  anzeigequellen, jeVorgang, gesperrteVorgaenge, bereinigeBriefing, bereinigeLage };
