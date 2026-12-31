"use strict";

// Helmut — Neue Quellenarchitektur · Globale Deduplizierung + Fundstellenmodell (Sprint 3).
//
// Reine, deterministische Logik (KEINE KI, kein Netz, kein Storage-Write). Loest zwei
// Auftrags-Kernregeln (§16/§17):
//   1. Ein Artikel, der ueber MEHRERE Suchwege (Abrufwege) gefunden wird, erzeugt nur EIN
//      Raw Document; die unterschiedlichen Suchwege bleiben als FUNDSTELLEN erhalten.
//   2. Deduplizierung nutzt mehrere Signale VOR der teuren KI: bereinigte URL, Canonical-URL,
//      Herausgeberdomain, Titelaehnlichkeit, Veroeffentlichungsdatum, Inhaltsfingerabdruck.
//
// Google News ist ein SUCHWEG, kein Herausgeber: die echte Herausgeberdomain (aus der
// aufgeloesten Original-URL) traegt die Identitaet; die Google-News-Fund-URL bleibt nur als
// Fundstelle erhalten.
//
// Additiv: dockt an die BESTEHENDE rawItem-Struktur (crawler.normalizeRawItem) an und ist
// NICHT in den Live-Crawl verdrahtet (Verhaltenswechsel = freigabepflichtig, spaeterer Schritt).

const crypto = require("crypto");
const { canonicalizeUrl, toRawDocumentRow } = require("../dedup");
const { canonicalDomain, contentFingerprint } = require("./model");

// Titel-Normalisierung (identisch zu dedup.js, dort nicht exportiert -> lokal gehalten,
// um dedup.js nicht zu veraendern).
function normalizeTitleKey(title) {
  return String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9äöüß ]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const DEFAULT_DATE_WINDOW_DAYS = 2;
const DEFAULT_TITLE_SIM_THRESHOLD = 0.72;

// --- bereinigte URL / Canonical / Domain ------------------------------------
// Beste bekannte Original-URL eines rawItems (aufgeloest > original > proxy).
function bestUrl(item = {}) {
  return item.url || item.canonical_url || item.originalUrl || item.original_url || "";
}

function cleanedUrl(item = {}) {
  return canonicalizeUrl(bestUrl(item));
}

// Echte Herausgeberdomain (NICHT news.google.com — Aggregatoren zaehlen nicht als Herausgeber).
function publisherDomain(item = {}) {
  const d = canonicalDomain(bestUrl(item));
  if (!d || /(^|\.)news\.google\.com$/.test(d) || /(^|\.)google\.com$/.test(d)) return "";
  return d;
}

// --- EXPLIZITE externe Identitaet (Roadmap-Punkt 24) ------------------------
// Amtliche Dokumente bringen eine EIGENE, stabile Kennung mit (PARDOK <DBID>, parldok
// <VNr>#<ReihNr>). Fuer sie ist die Adresse KEIN Identitaetsmerkmal: ein Plenarprotokoll-PDF
// traegt viele eigenstaendige Eintraege, und mehrere Drucksachen koennen denselben Titel haben.
// Gemessen am Berliner Gold-Bestand fuehrten die adressbasierte Regel A und die titelbasierte
// Regel B zusammen 10 eigenstaendige Dokumente auf 8 zusammen; im Folgelauf gegen den Bestand
// wurde ein eigenstaendiges Dokument sogar GAR NICHT gespeichert, sondern als Fundstelle an ein
// fremdes gehaengt.
//
// Identitaet = Herausgeber + externe Kennung + Dokumenttyp. Die kanonische Adresse bleibt reiner
// RUECKFALL fuer alles ohne eigene Kennung. Rein additiv: Items ohne externe Kennung — und das
// sind heute ALLE Quellen inkl. der aktiven Bundesquellen — laufen unveraendert ueber A/B/C.
function externalIdentity(item = {}) {
  const rss = require("../quellen-destatis-rss-stand");
  if (rss.claimed(item)) return `destatis-rss-auszug|${rss.contentHash(item)}`;
  // Geprueffter Artikelstand (eigener Namespace je Quelle: Bundestag, Berlin ODER Brandenburg): die
  // Identitaet kommt aus den validierten Stand-Metadaten, nicht aus item.id, Adresse, Titel
  // oder Fingerabdruck. Regel 0 trennt ihn dadurch in beiden Richtungen von der
  // unversionierten URL-Quelle und von jedem anderen Stand an derselben Adresse.
  const treffer = require("../artikelstand").leseStand(item);
  if (treffer) return treffer.identitaet(treffer.stand);
  const amtlich = require("../quellen-amtlich").kennung(item);
  if (amtlich) return `amtliche-meldung|${amtlich}`;
  const roh = item.raw && typeof item.raw === "object" ? item.raw : {};
  const kennung = String(item.externe_id || item.external_id || roh.externe_id || "").trim();
  if (!kennung) return null;
  const herausgeber = String(item.publisher_id || item.publisherId || item.sourceId || item.source_id || "").trim();
  const typ = String(item.document_type || item.dokumenttyp || roh.dokumenttyp || "").trim();
  return `${herausgeber}|${kennung}|${typ}`.toLowerCase();
}

// --- Titelaehnlichkeit (Token-Jaccard ueber normalisierte Titel) ------------
function titleTokens(title) {
  return new Set(normalizeTitleKey(title).split(" ").filter((w) => w.length >= 3));
}

function titleSimilarity(a, b) {
  const ta = titleTokens(a);
  const tb = titleTokens(b);
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter += 1;
  const union = ta.size + tb.size - inter;
  return union ? inter / union : 0;
}

// --- Inhaltsfingerabdruck (getrennt vom URL/Titel-basierten content_hash) ---
// Delegiert an model.contentFingerprint (Titel + Kontext, tokensortiert). Bewusst NICHT
// derselbe Wert wie dedup.contentHash (das ist ein URL/Titel-Hash, kein Inhaltsfingerabdruck).
function fingerprint(item = {}) {
  // Zwei amtliche Drucksachen koennen Titel und Urheber teilen und trotzdem
  // unterschiedliche Dokumente sein. Die API Kennung ist dann der bessere
  // Beleg als derselbe Text. Der kanonische Bestandsabgleich bleibt erhalten,
  // damit alte DIP Zeilen ohne diesen Zusatz nicht doppelt angelegt werden.
  const D = require("../dip-quellfelder"), dip = D.lese(item);
  if (dip) return sha256(`dip-drucksache:${D.kennung(dip)}`);
  return contentFingerprint({ title: item.title, summary: item.summary || item.excerpt || item.content });
}

// --- Fundstelle (eine Beobachtung derselben Story ueber einen Abrufweg) -----
function buildFinding(item = {}) {
  return {
    source_id: item.sourceId || item.source_id || null,
    retrieval_path_id: item.retrieval_path_id || item.retrievalPathId || item.raw?.retrievalPathId
      || (item.sourceId ? `rp-${item.sourceId}` : null),
    original_url: item.originalUrl || item.original_url || item.raw?.originalUrl || bestUrl(item) || null,
    link_type: item.linkType || item.link_type || null,
    found_at: item.retrievedAt || item.retrieved_at || null
  };
}

function dayOf(item = {}) {
  return String(item.publishedAt || item.published_at || "").slice(0, 10);
}

function daysBetween(d1, d2) {
  if (!d1 || !d2) return Infinity;
  const t1 = Date.parse(`${d1}T00:00:00Z`);
  const t2 = Date.parse(`${d2}T00:00:00Z`);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return Infinity;
  return Math.abs(t1 - t2) / 86400000;
}

// --- globale Zusammenfuehrung: mehrere Suchwege -> EIN Dokument + Fundstellen -
// Signalstufen (streng -> weich):
//   A) exakt gleiche Canonical-URL   -> sicher dieselbe Story
//   B) gleicher Inhaltsfingerabdruck -> sehr wahrscheinlich dieselbe Story
//   C) gleiche Herausgeberdomain + Titelaehnlichkeit>=Schwelle + Datum im Fenster
// A/B sind global (ueber Herausgeber hinweg), C ist auf denselben Herausgeber begrenzt
// (verhindert, dass unterschiedliche Landesvorgaenge nur wegen aehnlicher Begriffe
// zusammenfallen — Auftrag §18).
function mergeIntoDocuments(items = [], opts = {}) {
  const dateWindow = Number.isFinite(opts.dateWindowDays) ? opts.dateWindowDays : DEFAULT_DATE_WINDOW_DAYS;
  const titleThreshold = Number.isFinite(opts.titleSimThreshold) ? opts.titleSimThreshold : DEFAULT_TITLE_SIM_THRESHOLD;

  const clusters = [];          // { key, canonical, fingerprint, domain, title, day, items:[] }
  const byCanonical = new Map(); // canonical -> cluster
  const byFingerprint = new Map(); // fingerprint -> cluster
  const byIdentity = new Map();  // externe Identitaet -> cluster

  // Eine amtliche Kennung an derselben kanonischen Adresse gilt auch fuer
  // ihre RSS Fundstelle. Vorab zuordnen: die Eingabereihenfolge darf nicht
  // entscheiden, ob ein schwacher Texttreffer zwei Drucksachen verschmilzt.
  // Widerspruechliche Kennungen an einer Adresse bleiben unbekannt.
  const dipByCanonical = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const dip = item && require("../dip-quellfelder").lese(item);
    const canonical = dip && cleanedUrl(item);
    if (!canonical) continue;
    const dipId = require("../dip-quellfelder").kennung(dip);
    if (!dipByCanonical.has(canonical)) dipByCanonical.set(canonical, dipId);
    else if (dipByCanonical.get(canonical) !== dipId) dipByCanonical.set(canonical, null);
  }

  for (const item of Array.isArray(items) ? items : []) {
    if (!item) continue;
    const canonical = cleanedUrl(item);
    const D = require("../dip-quellfelder"), dipId = D.kennung(D.lese(item)) || dipByCanonical.get(canonical) || null;
    const fp = dipId ? sha256(`dip-drucksache:${dipId}`) : fingerprint(item);
    const domain = publisherDomain(item);
    const day = dayOf(item);
    const identity = externalIdentity(item);

    let cluster;
    if (identity) {
      // 0) EXPLIZITE externe Kennung — schlaegt alles. Solche Dokumente werden AUSSCHLIESSLICH
      //    ueber ihre eigene Identitaet zusammengefuehrt und niemals ueber Adresse oder Titel.
      cluster = byIdentity.get(identity);
    } else {
      // A) Canonical-URL exakt
      cluster = canonical ? byCanonical.get(canonical) : null;
      if (cluster && dipId && cluster.dipId && dipId !== cluster.dipId) cluster = null;
      // B) Inhaltsfingerabdruck
      if (!cluster && fp) cluster = byFingerprint.get(fp);
      // C) Herausgeberdomain + Titelaehnlichkeit + Datumsfenster
      if (!cluster && domain) {
        for (const cand of clusters) {
          if (cand.identity) continue; // Cluster mit eigener Kennung nie ueber Titel einsammeln
          // Bekannte DIP Identitaet braucht Kennung oder gleiche Adresse;
          // ein nur aehnlicher Titel ist auch gegenueber RSS zu schwach.
          if (dipId || cand.dipId) continue;
          if (cand.domain && cand.domain === domain
            && daysBetween(cand.day, day) <= dateWindow
            && titleSimilarity(cand.title, item.title) >= titleThreshold) {
            cluster = cand; break;
          }
        }
      }
    }

    if (!cluster) {
      cluster = { canonical: canonical || "", fingerprint: fp || "", domain, title: item.title || "", day,
        identity: identity || null, dipId, items: [] };
      clusters.push(cluster);
    }
    cluster.items.push(item);
    if (dipId && !cluster.dipId) cluster.dipId = dipId;
    if (identity) {
      // Adress-/Titelindex bewusst NICHT fuellen: ein spaeteres Item mit derselben Adresse darf
      // sich diesem Dokument nicht anschliessen (genau das war die gemessene Kollision).
      if (!byIdentity.has(identity)) byIdentity.set(identity, cluster);
      if (!cluster.canonical && canonical) cluster.canonical = canonical;
      continue;
    }
    // Indizes fuellen/erweitern (ein Cluster kann mehrere Canonicals/Fingerprints sammeln)
    if (canonical && !byCanonical.has(canonical)) byCanonical.set(canonical, cluster);
    if (fp && !byFingerprint.has(fp)) byFingerprint.set(fp, cluster);
    if (!cluster.canonical && canonical) cluster.canonical = canonical;
    if (!cluster.fingerprint && fp) cluster.fingerprint = fp;
  }

  return clusters.map((cluster) => buildDocument(cluster));
}

// Waehlt das belastbarste Item als Dokument-Basis und sammelt alle Fundstellen.
function documentRank(item = {}) {
  let s = 0;
  if ((item.linkType || item.link_type) === "direct") s += 20;
  if (item.confidence === "high") s += 10;
  if (cleanedUrl(item)) s += 5;
  return s;
}

function buildDocument(cluster) {
  const items = cluster.items.slice().sort((a, b) => documentRank(b) - documentRank(a));
  const primary = items[0];
  const treffer = require("../artikelstand").leseStand(primary);
  const stand = treffer ? treffer.stand : null;
  const canonical = cluster.canonical || cleanedUrl(primary) || null;
  // Fundstellen deduplizieren (dieselbe source+URL nur einmal).
  const findings = [];
  const seen = new Set();
  for (const it of items) {
    const f = buildFinding(it);
    const k = `${f.source_id}|${f.original_url}`;
    if (seen.has(k)) continue;
    seen.add(k);
    findings.push(f);
  }
  // Dokumente mit eigener Kennung tragen ihre Identitaet IM BESTEHENDEN Feld content_fingerprint
  // (Praefix `ident:` — kollidiert nicht mit einem Titel-Fingerabdruck). So greift der Abgleich
  // gegen den Bestand in planDedupWrites ohne jede Migration und ohne neue Spalte.
  const identFingerprint = cluster.identity ? sha256(`ident:${cluster.identity}`) : null;
  // Derselbe minimierte Quellenkontext wie im Warteschlangenpfad. Nur die
  // gewaehlte Primaerquelle traegt ihn; kein Vermischen anderer Fundstellen.
  // Fehlende Felder bleiben ausgelassen. raw/cluster_id bleiben bewusst
  // unberuehrt; bestehende Zeilen schuetzt zusaetzlich die atomare Neuanlage.
  const minimized = toRawDocumentRow(primary) || {};
  const rssStand = require("../quellen-destatis-rss-stand").claimed(primary);
  const context = {};
  for (const field of ["summary", "url", "source_name", "source_type", "confidence",
    "link_type", "retrieved_at", "document_type", "wahlperiode"]) {
    if (minimized[field] != null && minimized[field] !== "") context[field] = minimized[field];
  }
  // Nur der geschlossene DIP Beleg der gewaehlten Primaerquelle; nie fremdes raw.
  if (minimized.raw?.helmutDipQuellfelder)
    context.raw = { helmutDipQuellfelder: minimized.raw.helmutDipQuellfelder };
  if (minimized.raw?.sachsenMedienservice)
    context.raw = { ...(context.raw || {}), sachsenMedienservice: minimized.raw.sachsenMedienservice };
  if (minimized.raw?.parlamentsdatenHerkunft)
    context.raw = { ...(context.raw || {}), parlamentsdatenHerkunft: minimized.raw.parlamentsdatenHerkunft };
  // Derselbe geschlossene Stand-Beleg der gewaehlten Primaerquelle; keine fremden Raw-Felder.
  if (treffer) context.raw = { ...(context.raw || {}), [treffer.rohFeld]: { ...stand } };
  return {
    ...context,
    id: rssStand ? minimized.id : stand ? `rd-${stand.standHash}` : (primary.id
      || (canonical ? `rd-${sha256(`url:${canonical}`)}` : `rd-${sha256(cluster.fingerprint || cluster.title)}`)),
    ...(rssStand ? { content_hash: minimized.content_hash } : stand ? { content_hash: stand.standHash } : {}),
    canonical_url: canonical,
    external_identity: cluster.identity || null,
    content_fingerprint: identFingerprint || cluster.fingerprint || fingerprint(primary) || null,
    publisher_domain: cluster.domain || publisherDomain(primary) || null,
    title: minimized.title || null,
    published_at: primary.publishedAt || primary.published_at || null,
    primary_source_id: primary.sourceId || primary.source_id || null,
    finding_count: findings.length,
    findings
  };
}

function sha256(v) {
  return crypto.createHash("sha256").update(String(v)).digest("hex");
}

// --- Schreibplan fuer den Cutover (Quellenmodus 'on'): Batch + Bestand -> Writes ------------
// REINE Entscheidung, KEIN Storage: welcher Batch-Eintrag wird ein NEUES Dokument, welcher
// wird nur eine FUNDSTELLE eines bereits gespeicherten Dokuments (Match ueber
// content_fingerprint ODER canonical_target_url gegen den Bestand). Innerhalb des Batches
// fuehrt mergeIntoDocuments zusammen (1 Artikel ueber n Wege -> 1 Dokument + n Fundstellen).
// existingDocs: [{ id, content_fingerprint, canonical_target_url }] (Bestand, minimal).
function planDedupWrites(batchItems = [], existingDocs = [], opts = {}) {
  const byFp = new Map();
  const byCanon = new Map();
  for (const d of Array.isArray(existingDocs) ? existingDocs : []) {
    if (!d || !d.id) continue;
    if (d.content_fingerprint && !byFp.has(d.content_fingerprint)) byFp.set(d.content_fingerprint, d.id);
    // Ein expliziter Artikelstand ist NIE das kanonische URL-Ziel seiner Adresse: sonst
    // wuerde eine unversionierte Quelle im Bestandsabgleich still im Stand verschwinden.
    const stand = require("../artikelstand").leseStand(d);
    if (!stand && !require("../quellen-destatis-rss-stand").claimed(d)
      && d.canonical_target_url && !byCanon.has(d.canonical_target_url)) {
      byCanon.set(d.canonical_target_url, d.id);
    }
  }

  const merged = mergeIntoDocuments(batchItems, opts);
  const persists = [];
  const findings = [];
  const countIncrements = {}; // bestehendes Dokument -> zusaetzliche Fundstellen

  for (const doc of merged) {
    // Dokumente mit eigener Kennung werden NUR ueber ihren Identitaets-Fingerabdruck gegen den
    // Bestand abgeglichen. Der Adress-Rueckfall ist fuer sie ausgeschaltet — sonst wuerde ein
    // eigenstaendiges Dokument an ein fremdes mit derselben PDF-Adresse gehaengt und nie
    // gespeichert (gemessen: persists 0).
    const existingId = (doc.content_fingerprint && byFp.get(doc.content_fingerprint))
      || (!doc.external_identity && doc.canonical_url && byCanon.get(doc.canonical_url))
      || null;
    const targetId = existingId || doc.id;
    for (const f of doc.findings) findings.push({ ...f, raw_document_id: targetId });
    if (existingId) {
      countIncrements[existingId] = (countIncrements[existingId] || 0) + doc.findings.length;
    } else {
      persists.push(doc);
    }
  }
  return { persists, findings, countIncrements };
}

// --- Canonical-Extraktion aus HTML (rel=canonical / og:url) ------------------
// Reine Parse-Funktion. Liest die vom Ziel deklarierte Canonical-URL, damit die
// Dedup-Identitaet nicht nur die aufgeloeste, sondern die HERAUSGEBER-eigene ist.
// NICHT im Live-Fetch verdrahtet (Fetch-Verhalten unveraendert).
function extractCanonicalFromHtml(html) {
  const s = String(html || "");
  const linkCanon = /<link[^>]+rel=["']?canonical["']?[^>]*href=["']([^"']+)["']/i.exec(s)
    || /<link[^>]+href=["']([^"']+)["'][^>]*rel=["']?canonical["']?/i.exec(s);
  if (linkCanon && linkCanon[1]) return canonicalizeUrl(linkCanon[1]) || linkCanon[1];
  const og = /<meta[^>]+property=["']og:url["'][^>]*content=["']([^"']+)["']/i.exec(s)
    || /<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:url["']/i.exec(s);
  if (og && og[1]) return canonicalizeUrl(og[1]) || og[1];
  return "";
}

module.exports = {
  DEFAULT_DATE_WINDOW_DAYS, DEFAULT_TITLE_SIM_THRESHOLD,
  bestUrl, cleanedUrl, publisherDomain, externalIdentity,
  titleSimilarity, fingerprint, buildFinding,
  mergeIntoDocuments, buildDocument, planDedupWrites,
  extractCanonicalFromHtml
};
