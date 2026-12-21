"use strict";

// Helmut Core V3 — C6: Kanonische URL-Normalisierung + Cross-Source-Dedup.
// Deterministisch, KEINE KI. Reine, testbare Funktionen ohne Storage-/Netz-Abhaengigkeit.
//
// DSGVO by design (Datenminimierung):
//   - raw_documents ist eine PUBLIC-Registry (kein user_id, keine Nutzerdaten).
//   - toRawDocumentRow() speichert NUR nicht-personenbezogene Dedup-Metadaten +
//     oeffentliche Schlagzeile + gekuerzten Kontext (einzige Ausnahme: der ausdruecklich
//     validierte Bundestags-Leitabsatz eines Standes). Bewusst NICHT: Volltext/content,
//     excerpt, imageUrl, author-PII, kompletter Rohpayload.
//   - Es werden KEINE privaten Personenprofile aus Artikeln abgeleitet — nur die
//     Identitaet des oeffentlichen Dokuments (URL/Titel/Datum) fuer die Deduplizierung.

const crypto = require("crypto");

// Maximale Laenge des gespeicherten Kontext-Snippets (Datenminimierung: kein Volltext).
// Derselbe begrenzte Originalkontext wie beim Artikel-Einstieg. Die alte
// Anzeigegrenze240 verlor bereits einen einzigen vorhandenen255-Zeichen-Satz.
// Explizite Betreiberwerte bleiben erhalten; kein Volltext-/Rohpayloadspeicher.
const SUMMARY_MAX = Number(process.env.HELMUT_RAWDOC_SUMMARY_MAX || 1280);
// Amtliche Drucksachen tragen ihre Begruendung im Fliesstext (Antworten, Forderungen,
// Zahlen). 1.280 Zeichen schneiden genau dort ab, wo es informativ wird. Fuer DIP gilt
// deshalb eine eigene, eng begrenzte Obergrenze; alle anderen Quellen bleiben unveraendert.
const DIP_SUMMARY_MAX = (() => {
  const wert = Number(process.env.HELMUT_DIP_SUMMARY_MAX);
  return Number.isFinite(wert) && wert > 0 ? wert : 3000;
})();
// SICHERHEIT: Titel deckelt (anders als summary bisher unbegrenzter Postgres-text).
// Echte Schlagzeilen sind immer viel kuerzer; die Grenze faengt nur eine boesartige/
// kompromittierte Quelle ab, die einen ueberlangen, prompt-dominierenden "Titel" sendet
// (der Titel fliesst ungekuerzt in die Understanding-/Briefing-Prompts ein).
const TITLE_MAX = 300;

// Tracking-/Kampagnen-Parameter, die keine Dokument-Identitaet tragen.
const TRACKING_PARAMS = new Set([
  "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id",
  "fbclid", "gclid", "gclsrc", "dclid", "msclkid", "mc_cid", "mc_eid", "igshid",
  "ref", "ref_src", "cmp", "icid", "ncid", "spm", "wt_mc", "at_medium", "at_campaign",
  "gaa_at", "gaa_n", "gaa_ts", "gaa_sig", "s_cid", "vgo_ee", "_hsenc", "_hsmi"
]);

// Kanonische URL: Schema/Host klein, www. weg, Fragment weg, Tracking-Parameter weg,
// verbleibende Query-Parameter deterministisch sortiert, Trailing-Slash entfernt.
// Nicht-http(s) oder ungueltig -> "".
function canonicalizeUrl(input) {
  const raw = String(input || "").trim();
  if (!/^https?:\/\//i.test(raw)) return "";
  try {
    const u = new URL(raw);
    u.hash = "";
    u.protocol = u.protocol.toLowerCase();
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
    const keep = [];
    for (const [k, v] of u.searchParams.entries()) {
      if (!TRACKING_PARAMS.has(k.toLowerCase())) keep.push([k, v]);
    }
    keep.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    u.search = "";
    keep.forEach(([k, v]) => u.searchParams.append(k, v));
    let out = u.toString();
    out = out.replace(/\/(\?|$)/, "$1"); // Trailing-Slash am Pfadende entfernen
    return out;
  } catch {
    return "";
  }
}

// Belegte WELT Artikelidentitaet fuer die lesende Briefingprojektion. Der Slug
// kann sich aendern; die 24-stellige Kennung bleibt dieselbe. Nur das beobachtete
// URL Format auf dem exakten Herausgeberhost. Keine neue URL erfinden und KEINE
// Aenderung an contentHash/raw_documents: unterschiedliche Fassungen erhalten.
function weltArticleIdentity(input) {
  try {
    const u = new URL(String(input || ""));
    if (u.protocol !== "https:" || !/^(?:www\.)?welt\.de$/.test(u.hostname)
      || u.username || u.password || u.port) return "";
    const match = u.pathname.match(/\/article([a-f\d]{24})\/[^/]+\.html$/i);
    return match ? `welt:article:${match[1].toLowerCase()}` : "";
  } catch { return ""; }
}

// Nur die lesende Projektion: FR Varianten mit belegter achtstelliger Kennung.
// Kein anbieteruebergreifender Zahlenschluessel und keine Rohdatenvereinigung.
function briefingArticleIdentity(input) {
  const welt = weltArticleIdentity(input);
  if (welt) return welt;
  const celex = require("./parlamentsdaten-herkunft").artikelKennung("eurlex-amtsblatt-l-rss", input);
  if (celex) return "eurlex:celex:" + celex.value;
  try {
    const u = new URL(String(input || ""));
    if (u.protocol !== "https:" || !/^(?:www\.)?fr\.de$/.test(u.hostname)
      || u.username || u.password || u.port) return "";
    const match = u.pathname.match(/\/[^/]+-zr-(\d{8})\.html$/);
    return match ? `fr:article:${match[1]}` : "";
  } catch { return ""; }
}

function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

function normalizeTitleKey(title) {
  return String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9äöüß ]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Dedup-Identitaet: bevorzugt die kanonische URL; sonst (viele Nicht-Direktlinks
// haben leere URL) Fallback auf normalisierten Titel + Publikationstag.
function contentHash(item = {}) {
  const rss = require("./quellen-destatis-rss-stand");
  if (rss.claimed(item)) return rss.contentHash(item);
  const legal = require("./quellen-eurlex-auszug").contentHash(item);
  if (legal) return legal; // Eigene belegte Originalfassung; alte Titelzeile bleibt erhalten.
  // Ein explizit geprueffter Artikelstand (Bundestag, Berlin ODER Brandenburg) traegt seine EIGENE,
  // unveraenderliche Kennung. Sie schlaegt die URL-Identitaet; ungueltige Stand-Metadaten
  // fallen niemals still auf die alte URL-Kennung zurueck, sondern werden abgewiesen.
  const treffer = require("./artikelstand").leseStand(item);
  if (treffer) return treffer.stand.standHash;
  const wp8 = require("./brandenburg-wp8-serienstand");
  if (Object.hasOwn(item.raw || {}, wp8.ROHFELD) || item.document_type === wp8.DOKUMENTTYP
      || (item.source_id === wp8.SOURCE_ID && item.url === wp8.URL))
    return wp8.leseStand(item)?.belegHash || null;
  const pardokSerie = require("./berlin-pardok-serienstand");
  if (Object.hasOwn(item.raw || {}, pardokSerie.ROHFELD) || item.document_type === "pardok-serienstand")
    return pardokSerie.lesePardokStand(item)?.belegHash || null;
  const verlauf = require("./berlin-hauptausschuss-verlauf");
  if ([item.source_id, item.sourceId].includes(verlauf.SOURCE_ID) || Object.hasOwn(item.raw || {}, verlauf.ROHFELD)
      || (item.document_type || item.documentType) === verlauf.DOKUMENTTYP) return verlauf.leseStand(item)?.belegHash || null;
  const abstimmungen = require("./bundestag-abstimmungslisten");
  if ([item.source_id, item.sourceId].includes(abstimmungen.SOURCE_ID))
    return abstimmungen.leseAbstimmungsstand(item)?.belegHash || null;
  const pardok = require("./landes-pardok-fakten");
  const landesbeleg = pardok.lese(item);
  if (landesbeleg) return pardok.rawHash(landesbeleg.fingerabdruck);
  const kalender = require("./berlin-sitzungskalender").berlinStand(item);
  if (kalender) return kalender.belegHash;
  const fristen = require("./brandenburg-landtag-vorgangsfrist").leseVorgangsfristen(item);
  if (fristen) return fristen.belegHash;
  const beschluss = require("./brandenburg-landtag-beschlussstand").leseBeschlussstand(item);
  if (beschluss) return beschluss.belegHash;
  const havel = require("./brandenburg-havel-amtsblatt");
  if ([item.source_id, item.sourceId].includes(havel.SOURCE_ID)) return havel.leseAmtsblattstand(item)?.belegHash || null;
  const canonical = canonicalizeUrl(item.url || item.canonical_url);
  if (canonical) return sha256(`url:${canonical}`);
  const day = String(item.publishedAt || item.published_at || "").slice(0, 10);
  const titleKey = normalizeTitleKey(item.title);
  if (!titleKey && !day) return "";
  return sha256(`t:${titleKey}|d:${day}`);
}

function sourceTitle(value, dipQuellfelder = null) {
  // Ein abgeschnittener Titel kann Bedingung oder Verneinung verlieren.
  // Der ganze Titel passt, oder er bleibt unbekannt. Keine neue Teilaussage.
  // Ausschliesslich der bereits vollstaendig validierte DIP-Beleg darf seinen
  // dort geprüften längeren Originaltitel erhalten. Allgemein gilt weiter 300.
  return typeof value === "string" && value.trim()
    && (value.length <= TITLE_MAX || dipQuellfelder?.bindung?.titel === value) ? value : null;
}

function normalisiereRohtext(value) {
  return String(value || "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ").replace(/&(?:nbsp|#160);/gi, " ")
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ").trim();
}

// RSS/HTML liefern den bereits abgerufenen Kontext als content. Davon wird
// im Bestand ein begrenzter Originalkontext gespeichert; der ausdrueckliche
// Arbeitsfensterweg erhaelt gelieferten Text bis1MiB fuer belegte Abschnitte.
// Rohpayloads und Titelwiederholungen werden weiterhin nicht als Text gespeichert.
function sourceExcerpt(item = {}) {
  const fachpublikationen = require("./quellen-fachpublikationen");
  if (fachpublikationen.beansprucht(item)) return fachpublikationen.belegt(item)?.text || null;
  const govdata = require("./quellen-bundesregierung-govdata");
  if (govdata.claims(item)) return govdata.lese(item)?.text || null;
  const rss = require("./quellen-destatis-rss-stand");
  if (rss.claimed(item)) return rss.text(item);
  const legal = require("./quellen-eurlex-auszug");
  if (legal.isLegal(item)) return legal.text(item); // Ungueltiger Beleg oeffnet keinen freien Textpfad.
  // Der neue begrenzte Queueweg bewahrt bereits gelieferten Originaltext.
  // Portionierung geschieht spaeter unter dem belegten Abschnittsvertrag.
  const vollstand = String(process.env.HELMUT_QUELLEN_ARBEITSFENSTER || "").trim().toLowerCase() === "on";
  const textGrenze = vollstand ? 1024 * 1024
    : (String(item.sourceId || item.source_id || "") === "dip" ? DIP_SUMMARY_MAX : SUMMARY_MAX);
  // Der Crawler schneidet excerpt bei 240 Zeichen ab, content enthaelt noch
  // den gelieferten Text. Vor diesem Anzeigeausschnitt ganze Saetze waehlen.
  const content = normalisiereRohtext(item.content), contentKey = normalizeTitleKey(content);
  const titelKey = normalizeTitleKey(item.title), publisherKey = normalizeTitleKey(item.publisherName || item.sourceName || item.source_name);
  const echterContent = contentKey && !(titelKey && titelKey.startsWith(contentKey))
    && contentKey !== [titelKey, publisherKey].filter(Boolean).join(" ");
  for (const [field, value] of [["summary", item.summary], ["content", item.content], ["excerpt", item.excerpt]]) {
    const plain = normalisiereRohtext(value);
    const key = normalizeTitleKey(plain);
    const title = normalizeTitleKey(item.title);
    const publisher = normalizeTitleKey(item.publisherName || item.sourceName || item.source_name);
    // Auch ein abgeschnittener Anzeigeausschnitt eines langen Titels ist kein
    // Artikeltext, selbst wenn die Ueberschrift einen Punkt enthaelt.
    if (!key || (title && title.startsWith(key)) || key === [title, publisher].filter(Boolean).join(" ")) continue;
    // Eine explizite ganze summary behaelt ihre Bedeutung/Prioritaet. Nur
    // einen erkennbaren Abbruch zugunsten vorhandenen volleren Feedtexts aufgeben.
    if (field === "summary" && echterContent) {
      const ganz = require("./quellen-auszug").satzpraefix(plain, plain.length);
      const bekannteAnzeigegrenze = typeof value === "string" && value.length === 240
        || (typeof item.excerpt === "string" && item.excerpt.length === 240 && normalisiereRohtext(item.excerpt) === plain);
      const abbruch = bekannteAnzeigegrenze || /(?:\.{3}|…)\s*$/u.test(plain)
        || (!ganz && plain.length >= 240 && new Set(key.split(" ")).size < 5);
      if (abbruch && ganz !== plain && (content.length > plain.length
        || (!ganz && require("./quellen-auszug").satzpraefix(content, content.length)))) continue;
    }
    // Laengere Kontexte nur als ganze Satzpraefixe; die groessere Speichergrenze
    // macht offene Folgesaetze nicht belegbar. Kurze RSS Kurztexte bleiben wie
    // bisher unveraendert; kleinere ausdrueckliche Betreiberlimits gelten weiter.
    const alterAnzeigeAbbruch = field !== "content" && typeof value === "string" && value.length === 240;
    const expliziterAbbruch = /(?:\.{3}|…)\s*$/u.test(plain);
    if (vollstand && Buffer.byteLength(plain, "utf8") > 1024 * 1024) throw Error("roh-originaltext-zu-gross");
    const excerpt = vollstand ? plain : plain.length >= Math.min(SUMMARY_MAX, 240) || alterAnzeigeAbbruch || expliziterAbbruch
      ? require("./quellen-auszug").satzpraefix(plain, Math.min(textGrenze, plain.length)) : plain;
    if (excerpt) return excerpt;
  }
  return null;
}

// Abbildung eines rawItem auf eine MINIMIERTE raw_documents-Zeile (DSGVO by design).
// Keine imageUrl/author oder Rohpayloads. Nur der ausdrueckliche Arbeitsfensterweg
// bewahrt den bereits gelieferten oeffentlichen Text zur spaeteren Portionierung.
function toRawDocumentRow(item = {}) {
  const treffer = require("./artikelstand").leseStand(item);
  const stand = treffer ? treffer.stand : null;
  const hash = contentHash(item);
  if (!hash) return null;
  const canonical = canonicalizeUrl(item.url || item.canonical_url);
  const dipQuellfelder = require("./dip-quellfelder").lese(item);
  const sachsenBeleg = require("./sachsen-medienservice").readSachsenMetadata(item);
  const quellenHerkunft = require("./quellen-hinweis").leseHerkunft(item);
  if (require("./quellen-hinweis").istNurFeedDokument(item) && !quellenHerkunft)
    throw new Error("parlamentsdaten-herkunft-fehlt-oder-ungueltig");
  // Nur diese zwei amtlichen PARDOK-Wege duerfen ihren bereits geprueften
  // Dokument-/Vorgangsbezug durch die sparsame Rohprojektion tragen. Der Bezug
  // ist keine Publikationszeit und bildet selbst noch keinen Vorgang.
  const sourceId = item.sourceId && item.source_id && item.sourceId !== item.source_id
    ? null : (item.sourceId || item.source_id);
  const T = require("./brandenburg-landtag-sitzungsstand");
  const sitzungen = treffer?.name === "brandenburg" && sourceId === "bb-landesparlament"
    ? T.leseSitzungsstand(item.raw?.[T.ROHFELD], { id: "rd-" + hash, url: item.url || canonical })
    : null;
  const kalender = require("./berlin-sitzungskalender");
  const kalenderstand = kalender.berlinStand(item);
  const fristen = require("./brandenburg-landtag-vorgangsfrist");
  const friststand = fristen.leseVorgangsfristen(item);
  const beschluesse = require("./brandenburg-landtag-beschlussstand");
  const beschlussstand = beschluesse.leseBeschlussstand(item);
  const verkuendungsstand = beschlussstand ? beschluesse.leseVerkuendungsstand(item) : null;
  const havel = require("./brandenburg-havel-amtsblatt");
  const amtsblattstand = havel.leseAmtsblattstand(item);
  const pardokHerkunft = sourceId === "be-plenum" ? "BLN"
    : sourceId === "bb-plenum" ? "BRA" : null;
  const pardokInput = item.raw?.helmutPardokBeleg || item.raw;
  const pardokDatum = pardokInput?.dokumentdatum;
  const pardokNummer = pardokInput?.vorgangsnummer;
  const pardokBeleg = require("./landes-pardok-fakten").lese(item) || (pardokHerkunft && pardokInput?.herkunft === pardokHerkunft
    ? {
        herkunft: pardokHerkunft,
        dokumentdatum: /^\d{4}-\d{2}-\d{2}$/.test(String(pardokDatum || "")) ? pardokDatum : null,
        vorgangsnummer: /^V-\d+$/.test(String(pardokNummer || "")) ? pardokNummer : null,
        wahlperiode: /^\d{1,2}$/.test(String(item.wahlperiode || "")) ? String(item.wahlperiode) : null
      }
    : null);
  const pardokSerie = require("./berlin-pardok-serienstand");
  const pardokSerienstand = pardokSerie.lesePardokStand(item);
  const wp8 = require("./brandenburg-wp8-serienstand");
  const wp8Stand = wp8.leseStand(item);
  const abstimmungen = require("./bundestag-abstimmungslisten");
  const abstimmungsstand = abstimmungen.leseAbstimmungsstand(item);
  const verlauf = require("./berlin-hauptausschuss-verlauf");
  const verlaufsstand = verlauf.leseStand(item);
  return {
    id: `rd-${hash}`,
    canonical_url: wp8Stand ? wp8.URL : (verlaufsstand?.originalUrl || canonical || null),
    content_hash: hash,
    cluster_id: null,                                  // Vorgangs-Clustering erst in C7
    title: sourceTitle(item.title, dipQuellfelder), // vollstaendiger, begrenzter Originaltitel
    // Gekuerzter Originalkontext, kein Volltext. Ausnahme: der ausdruecklich validierte
    // gebundene Absatz eines Standes (Bundestags-Leitabsatz bzw. Berliner erster ganzer
    // Absatz) steht unveraendert und exakt hashgebunden in der Zeile; fuer ihn gilt die
    // generische Snippet-/Praefixgrenze NICHT.
    summary: quellenHerkunft && !["licensed_rss_excerpt", "licensed_legal_excerpt", "licensed_abstract_excerpt"].includes(quellenHerkunft.scope) ? null
      : (treffer ? treffer.standModul.standZusammenfassung(item.summary, stand) : sourceExcerpt(item)),
    url: item.url || null,                             // oeffentlicher Artikellink
    source_name: item.sourceName || item.source_name || null,
    source_id: item.sourceId || item.source_id || null,
    source_type: item.sourceType || item.source_type || null,
    confidence: item.confidence || null,
    link_type: item.linkType || item.link_type || null,
    // Datumgenauigkeit: ein Stand kennt ausschliesslich den Tag. Die timestamptz-Spalte
    // bleibt deshalb leer; Mitternacht waere eine erfundene Uhrzeit.
    published_at: stand ? null : (item.publishedAt || item.published_at || null),
    retrieved_at: item.retrievedAt || item.retrieved_at
      || (treffer ? item[treffer.abgerufenFeld] : null) || null,
    document_type: item.documentType || item.document_type || null,
    wahlperiode: item.wahlperiode || null,
    // Nur Dedup-Metadaten und begrenzte oeffentliche DIP Dokumentangaben.
    // KEIN beliebiges content/excerpt/imageUrl/author oder vollstaendiger Rohpayload.
    // Nur der geschlossene Herkunftsbeleg darf validierte oeffentliche CC-Textattribution tragen.
    raw: {
      sourcePriority: item.sourcePriority || item.priority || null,
      originalUrl: item.originalUrl || item.raw?.originalUrl || null,
      ...(item.retrievalPathId || item.raw?.retrievalPathId
        ? { retrievalPathId: item.retrievalPathId || item.raw.retrievalPathId } : {}),
      ...(pardokBeleg ? { helmutPardokBeleg: pardokBeleg } : {}),
      ...(pardokSerienstand ? { [pardokSerie.ROHFELD]: pardokSerienstand } : {}),
      ...(wp8Stand ? { [wp8.ROHFELD]: wp8Stand } : {}),
      ...(abstimmungsstand ? { [abstimmungen.ROHFELD]: abstimmungsstand } : {}),
      ...(sitzungen && sitzungen.publikationszeitpunktUtc === stand?.publikationszeitpunktUtc
        ? { [T.ROHFELD]: sitzungen } : {}),
      ...(kalenderstand ? { [kalender.ROHFELD]: kalenderstand } : {}),
      ...(verlaufsstand ? { [verlauf.ROHFELD]: verlaufsstand } : {}),
      ...(friststand ? { [fristen.ROHFELD]: friststand } : {}),
      ...(beschlussstand ? { [beschluesse.ROHFELD]: beschlussstand } : {}),
      ...(verkuendungsstand ? { [beschluesse.VERKUENDUNGS_ROHFELD]: verkuendungsstand } : {}),
      ...(amtsblattstand ? { [havel.ROHFELD]: amtsblattstand } : {}),
      ...(dipQuellfelder ? { helmutDipQuellfelder: dipQuellfelder } : {}),
      // Eng geprüfter amtlicher Metadatenbeleg, keine Uhrzeit ohne Offset/Volltexte.
      ...(sachsenBeleg ? { sachsenMedienservice: sachsenBeleg } : {}),
      // Historischer JSON-Lesekanal; sourceId/scope trennen Parlamentsdaten und CC-Textbeleg.
      ...(quellenHerkunft ? { parlamentsdatenHerkunft: quellenHerkunft } : {}),
      // Geschlossene Metadaten: Version, Herkunft, URL, Titel, Publikationstag,
      // Absatz-/Volltexthash, Standhash. Kein Volltext, kein Roh-HTML, kein fremdes Raw-Feld.
      ...(treffer ? { [treffer.rohFeld]: { ...stand } } : {})
    }
  };
}

// Cross-Source-Dedup: gleiche Story aus mehreren Quellen -> eine Zeile.
// Behaelt die Zeile mit dem belastbarsten Link/Vertrauen.
function rowRank(row = {}) {
  let score = 0;
  if (row.link_type === "direct") score += 20;
  if (row.confidence === "high") score += 10;
  if (row.canonical_url) score += 5;
  return score;
}

function dedupeRawDocuments(rows = []) {
  const byHash = new Map();
  for (const row of rows) {
    if (!row || !row.content_hash) continue;
    const treffer = require("./artikelstand").leseStand(row);
    if (treffer) {
      // Kennungswahrheit: ein Stand darf nie unter fremder/alter Kennung weiterlaufen.
      if (row.content_hash !== treffer.stand.standHash
        || (row.id != null && row.id !== `rd-${treffer.stand.standHash}`)) {
        throw new Error(`${treffer.name}-artikelstand-kennung-abweichend`);
      }
    }
    const existing = byHash.get(row.content_hash);
    const gleicheQuelle = existing && ["url", "canonical_url", "title", "source_id", "source_name", "published_at"]
      .every(k => row[k] === existing[k]);
    const gelieferterText = gleicheQuelle && rowRank(row) === rowRank(existing)
      && !String(existing.summary || "").trim() && require("./quellen-auszug").hatOriginalinhalt(row);
    // Ganze bestaetigte Zeile waehlen, niemals Felder verschiedener Quellen
    // vermischen. Ein leerer erster Feedweg darf spaeteren Text nicht verdraengen.
    if (!existing || rowRank(row) > rowRank(existing) || gelieferterText) byHash.set(row.content_hash, row);
  }
  return [...byHash.values()];
}

module.exports = {
  canonicalizeUrl,
  weltArticleIdentity,
  briefingArticleIdentity,
  contentHash,
  toRawDocumentRow,
  dedupeRawDocuments,
  sourceExcerpt,
  normalisiereRohtext,
  SUMMARY_MAX
};
