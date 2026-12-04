"use strict";

// Helmut Core V3 — Radar Read-Adapter (currentRadarState). KEINE KI, KEIN Netzwerk,
// KEINE neue Engine, KEINE Kostenwerte, KEIN Client-Fallback.
// "Einmal verstehen (global) -> mehrfach lesen (pro Nutzer, 0 KI)".
//
// Radar beantwortet: "Was passiert gerade rund um mich und mein politisches Umfeld?"
// Dieser Adapter LIEST ausschliesslich bereits vorhandene V3-Daten und formt sie in
// den Radar-Lesevertrag:
//   - knowledge_objects (verstanden)         -> Titel/Kurzfassung/Struktur/Erwaehnungen
//   - decisions (mit matched_features)        -> personenscharfer Profilbezug (Umfeld)
//   - raw_documents (sourcesByVorgang)        -> echte Quelle/URL/Kategorie/Zeit
//   - profile                                 -> Name, Partei/Fraktion, Wahlkreis, Ausschuesse
//
// Grundregeln (identisch zum uebrigen V3-Fundament):
//   - Nichts erfinden. Fehlt ein Wert -> "" / null / [] (ehrlicher Leerzustand).
//   - Keine Demo-Artikel, keine erfundenen Erwaehnungen/Dynamiken/Zahlen.
//   - Keine hartkodierte Person/Partei/Wahlkreis/Ausschuss (alles aus dem Profil).
//   - Keine Handlungsempfehlung, kein Risiko/Chance-Frame (das ist Helmut, nicht Radar).
//   - Keine Kostenwerte: es werden nur die unten gemappten Felder gelesen.
//   - Sichtbare Zahlen == angezeigte Daten (die Zusammenfassung zaehlt exakt die Listen).

// koTitle/koSummary sind bewusst LOKAL nachgebildet (identisch zu briefingContract),
// um eine zirkulaere Abhaengigkeit briefingContract -> radarState -> briefingContract
// zu vermeiden. Rein deterministisch, kein KI-Call.
const sourceSafety = require("./sourceSafety");
const publikationszeit = require("./quellen-auszug").publikationszeit;
const { dateKeyInTimezone, DEFAULT_TIMEZONE } = require("./briefingLanguage");
// Sprint 5: unterscheidbarer Radar-Leerzustand (flag-gesichert, Default aus). Pur, 0 KI.
const scoring = require("./scoring");
// Zentrale Partei-/Fraktions-Normalisierung (slugParty) — DIESELBE, die das Matching zum
// Erzeugen der matched_features nutzt. Fuer den Ausschuss-Mitgliedschaftsbeleg wird bewusst
// committeeMatchKey genutzt (NICHT slugCommittee): committeeMatchKey teilt denselben
// Synonym-Katalog, ist aber kollisionssicher (siehe matching.js), waehrend slugCommittee auch
// die Aehnlichkeits-/Embedding-Pipeline speist — eine Aenderung von dessen Ergebnis wuerde
// Ranking/Score/Top-N-Cut ueberall verschieben (Lage/Helmut/Dynamiken), nicht nur den Radar-
// Ausschuss-Reiter. Der Radar MUSS trotzdem dieselbe kanonische FORM (Synonym-Aufloesung)
// wie das Matching vergleichen, sonst verwirft er einen korrekt erzeugten Treffer wieder
// (Drift) — committeeMatchKey liefert genau das, nur kollisionssicher. Kein Zyklus:
// matching.js laedt weder radarState noch briefingContract beim Require.
const { slugParty, committeeMatchKey } = require("./matching");
// Zentrale politische Ebene (Bundestag/Landtag) aus dem Profil — dieselbe Ableitung, die
// Server/Scheduler ueberall nutzen (config.parliamentTypeOf). Kein Zyklus: config.js hat
// keine eigenen require()-Aufrufe.
const { parliamentTypeOf } = require("./config");
// Kuratierte Referenzdaten (reine Daten, kein DB-Zugriff, kein Zyklus: geographies.js hat
// keine Abhaengigkeiten, entities.js laedt nur matching.js) — dieselbe Quelle wie die KO-
// Klassifikation (Sprint 2): 16 Bundeslaender (Wahlkreis-Ausschluss) + 23 kuratierte,
// level-eindeutige Bundestags-Fachausschuesse (Ausschuss-Beleg-Verschaerfung).
const { LAENDER } = require("./quellenarchitektur/seeds/geographies");
const { COMMITTEES: CURATED_BT_COMMITTEES, POLITICAL_ENTITIES } = require("./quellenarchitektur/seeds/entities");
// Kuratiertes Herausgeber-Register (Domain -> Herausgebertyp). Robust gegen den im Bestand
// NACHWEISLICH unzuverlaessigen raw_documents.source_type (dieselbe journalistische Quelle
// traegt dort je Dokument 'committee'/'media'/'party'/'bundestag'/'ministry'). Der Herausgeber-
// TYP haengt an der DOMAIN, nicht am Dokument -> einzige verlaessliche Basis fuer "amtliche Quelle".
const { DOMAIN_PUBLISHERS } = require("./quellenarchitektur/seeds/publishers");

// --- Konstanten -------------------------------------------------------------
const MENTION_CAP = 30;        // alle Erwaehnungen (Anzeige zeigt 3 + "Alle anzeigen")
const ENV_SEGMENT_CAP = 12;    // pro Umfeld-Segment
const DYNAMICS_CAP = 8;        // belegte Dynamiken (Anzeige zeigt 3 + "Alle anzeigen")
const ARTICLE_CAP = 48;        // kompakte Artikelliste (client-seitig gefiltert)
const RISING_MIN_SOURCES = 3;  // "mehr Quellen" erst ab echter Cluster-Groesse
// "Neue Dynamiken" duerfen nur WIRKLICH neue Aktivitaet zeigen: die juengste belegte
// QUELLEN-Veroeffentlichung (die ANGEZEIGTE Aktualitaet) muss innerhalb dieses Fensters
// liegen. Bewusst NICHT ko.updated_at (reine Re-Processing-Zeit) — sonst wirkt ein
// alt-datierter, neu verarbeiteter Vorgang faelschlich "frisch". Aeltere Vorgaenge
// bleiben in "Alle Artikel"/Umfeld. SaaS-konfigurierbar, keine kuenstliche Aktualitaet.
// Default 7 Tage (Produktvorgabe "maximal sieben Tage").
const DYNAMICS_FRESH_DAYS = Math.max(1, Number(process.env.RADAR_DYNAMICS_FRESH_DAYS || 7));
const SUMMARY_MAX = 220;

// Quellen-Kategorie -> menschliches Produkt-Label (KEINE technischen Enums im Frontend).
const SOURCE_CATEGORY_LABELS = {
  media: "Medien", press: "Medien", local: "Regionale Medien",
  ministry: "Ministerium", bundestag: "Bundestag", bundesrat: "Bundesrat",
  committee: "Ausschuss", party: "Partei", faction: "Fraktion",
  association: "Verband", official: "Offizielle Quelle", agency: "Behörde",
  court: "Gericht", eu: "EU", person: "Person", ngo: "Organisation"
};
const OFFICIAL_CATEGORIES = new Set(["ministry", "bundestag", "bundesrat", "committee", "party", "faction", "official", "agency", "court", "eu"]);
const MEDIA_CATEGORIES = new Set(["media", "press", "local"]);

// mentionType (Enum) -> neutrales Produkt-Label. Enums erscheinen NIE roh im Frontend.
const MENTION_TYPE_LABELS = {
  directName: "Namentlich erwähnt",
  quote: "Zitat",
  initiative: "Eigene Initiative",
  speech: "Rede",
  criticism: "Kritik",
  response: "Reaktion"
};

// Umfeld-Labels: praezise zur belegten DIMENSION (Partei/Wahlkreis/Ausschuss), aber
// bewusst NEUTRAL in der Relation — die Matching-Engine belegt, DASS der Vorgang die
// Profil-Dimension trifft, nicht die feinere Richtung ("aus" vs. "erwaehnt"). Kein
// Ueber-Claim. Pro Segment nur das eigene Dimensionslabel (kein Cross-Leak).
const RELATION_LABELS = {
  party: "Betrifft deine Partei",
  faction: "Fraktionssignal",
  constituency: "Betrifft deinen Wahlkreis",
  committee: "Betrifft deinen Ausschuss"
};
// matched_features.type (Matching-Engine) -> Radar-Umfeld-Segment.
const FEATURE_TO_SEGMENT = { partei: "party", wahlkreis: "constituency", ausschuss: "committee" };

// --- kleine, reine Helfer ---------------------------------------------------
function cleanStr(v) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim();
}

function cleanList(value) {
  return [...new Set((Array.isArray(value) ? value : []).map((v) => String(v || "").trim()).filter(Boolean))];
}

function shortText(value, maxLen = SUMMARY_MAX) {
  const s = cleanStr(value);
  if (!s) return "";
  return s.length > maxLen ? "" : s;
}

function firstSentence(text, maxLen = 180) {
  const s = cleanStr(text);
  if (!s) return "";
  const cut = s.split(/(?<=[.!?])\s/)[0] || s;
  return cut.length > maxLen ? "" : cut;
}

function slug(value) {
  return String(value == null ? "" : value).toLowerCase().replace(/[^a-z0-9äöüß]+/gi, " ").replace(/\s+/g, " ").trim();
}

// Namens-Normalisierung fuer den personenscharfen Abgleich — robust gegen Diakritika
// und tuerkisches Ä°/Ä± (identische Semantik wie lib/helmut/radar.js nameKey; bewusst
// lokal gehalten, um radar.js unveraendert zu lassen).
function nameKey(value) {
  return String(value == null ? "" : value)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ı/g, "i").replace(/İ/g, "i")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function wholeWordInText(text, term) {
  if (!text || !term) return false;
  return new RegExp(`(^| )${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`).test(text);
}

function hostFromUrl(url) {
  try { return new URL(String(url)).hostname.replace(/^www\./, ""); }
  catch { return ""; }
}

// Slug-Set einer KO-Liste (fuer die belegbare Relations-Pruefung).
function slugSet(list) {
  return new Set((Array.isArray(list) ? list : []).map(slug).filter(Boolean));
}

// P1-2 / zentrale Normalisierung: Partei/Fraktion bzw. Ausschuss VOR dem Vergleich auf die
// kanonische Form bringen, die AUCH das Matching nutzt (slugParty/committeeMatchKey — Details
// zur bewussten Trennung von slugCommittee siehe oben). Ohne das verwarf der Radar einen
// KORREKT gematchten Treffer wieder (z. B. Profil "Die Linke" vs.
// ko.parteien "Linke" -> rohes slug() ergab "die linke" != "linke"; bzw. Profil "Arbeit und
// Soziales" vs. ko.ausschuesse "Ausschuss für Arbeit und Soziales" -> "arbeit und soziales"
// != "ausschuss fuer arbeit und soziales"). Gilt fuer JEDE Partei/Fraktion/JEDEN Ausschuss
// und JEDES Profil — keine hartkodierte Partei/Ausschuss, keine Sonderregel.
function partyKeySet(list) {
  return new Set((Array.isArray(list) ? list : []).map((v) => slugParty(v)).filter(Boolean));
}
function committeeKeySet(list) {
  return new Set((Array.isArray(list) ? list : []).map((v) => committeeMatchKey(v)).filter(Boolean));
}
// Umlaut-Faltung fuer den Titel-Akteursbeleg (konsistent zu normalizeParty, das ae/oe/ue/ss
// faltet) — damit z. B. "Grüne" im Titel zum normalisierten Partei-Schluessel "gruene" passt.
function foldUmlauts(s) {
  return String(s || "").replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
}

// Zu ALLGEMEINE Geografien zaehlen NICHT als Wahlkreisbezug (radar.md: "kein allgemeines
// Bundesland/Staat"). Zentral aus der Geografie-Seed-Liste abgeleitet (dieselbe Quelle wie die
// KO-Klassifikation) — kein hartkodiertes Bundesland, gilt fuer JEDES Profil/JEDES Bundesland
// gleichermassen. Ohne diesen Filter wuerde ein Profil, dessen regionalInterests (zulaessig)
// auch das eigene Bundesland nennen, JEDEN Vorgang mit diesem Bundesland im Wahlkreis-Reiter
// zeigen (z. B. eine allgemeine Bundesrats-Rede zu Europa, nur weil "Niedersachsen" erwaehnt
// wird) — kein konkreter Wahlkreisbezug, sondern eine Verwechslung von Ebenen.
const TOO_GENERAL_REGION_SLUGS = new Set([
  ...LAENDER.map((l) => slug(l.name)),
  slug("Deutschland"), slug("Bundesrepublik Deutschland"), slug("Bund"),
  slug("Europa"), slug("EU"), slug("Europäische Union")
]);
function constituencyKeySet(list) {
  const set = slugSet(list);
  for (const g of TOO_GENERAL_REGION_SLUGS) set.delete(g);
  return set;
}

// --- Ausschuss-Beleg-Verschaerfung: strikte Ebenen-/Institutionsunterscheidung -------------
// Ein bloss KEY-normalisierter Treffer (committeeMatchKey) allein reicht NICHT: eine kurze,
// mehrdeutige Kurzform wie "Sozialausschuss" existiert an JEDER politischen Ebene (Bund/Land/
// Kommune) und wird technisch auf denselben kanonischen Schluessel abgebildet wie die offizielle
// Bundestags-Bezeichnung ("Ausschuss für Arbeit und Soziales"). Ohne zusaetzlichen Beleg wuerde
// der Radar dadurch Koalitionsausschuesse, kommunale Gremien und blosse Themenaehnlichkeit
// faelschlich als "eigener Ausschuss" werten. Allgemeingueltig fuer JEDEN Ausschuss/JEDE Ebene
// — keine Sonderregel fuer ein einzelnes Stichwort (z. B. nicht nur "Sozial").

// Kuratierte, level-eindeutige Bundestags-Fachausschuesse (23) als vertrauenswuerdige Referenz
// fuer den "voller amtlicher Name"-Beleg (dieselbe Quelle wie die KO-Klassifikation, Sprint 2).
const CURATED_COMMITTEE_BY_KEY = new Map(CURATED_BT_COMMITTEES.map((c) => [c.canonical_key, c]));

// Explizite Institutions-/Ebenen-Marker, die eine Bundestags-Zuordnung AUSSCHLIESSEN — auch
// wenn der Name sonst wie ein Fachausschuss aussieht (z. B. "Ausschuss des Landtags für X",
// "Koalitionsausschuss", "kommunale Sozialausschüsse"). Allgemeingueltig.
const NON_BUND_COMMITTEE_MARKERS = [
  "landtag", "abgeordnetenhaus", "kommunal", "landkreis", "kreistag",
  "gemeinderat", "stadtrat", "bezirksamt", "koalitionsausschuss"
];
const LAND_COMMITTEE_MARKERS = ["landtag", "abgeordnetenhaus"];
function textHasAny(text, markers) {
  const s = foldUmlauts(String(text || "").toLowerCase());
  return markers.some((m) => s.includes(m));
}

function committeeContentHaystack(ko) {
  return foldUmlauts(slug([ko && ko.display_title, ko && ko.headline, ko && ko.was_ist_passiert, ko && ko.warum_wichtig].filter(Boolean).join(" ")));
}

// Inhalts-Haystack EINES Dokuments (eigener Titel/-auszug). Dieselbe Normierung wie der
// KO-Haystack: der sichtbare Ursprung eines Umfeld-Segments darf nur ein Dokument sein, das
// den Bezug SELBST stuetzt — nicht ein beliebiger (ggf. neuerer) Artikel desselben Vorgangs.
function documentContentHaystack(doc) {
  return foldUmlauts(slug([doc && doc.title, doc && doc.summary].filter(Boolean).join(" ")));
}

// Ausschuss-Beleg-Regel auf einer beliebigen Inhaltsflaeche (KO-Inhalt ODER Dokument). Der VOLLE
// kuratierte Ausschussname muss woertlich stehen (Ministeriumsnennung "Bundesministerium für
// Arbeit und Soziales" matcht NICHT — es fehlt "ausschuss") UND kein widersprechender Ebenen-/
// Institutions-Marker (Landtag/kommunal/Koalitionsausschuss). source_type 'committee' zaehlt
// bewusst NICHT (im Bestand unspezifisch an NGO/Medien vergeben); decision_entities ist im Bestand
// leer (kein Backfill). Fuer Landtag-Profile (parliamentType 'Landtag') gibt es keinen kuratierten
// Land-Ausschusskatalog -> verlangt Ausschussnennung + Landtag-/Abgeordnetenhaus-Marker + Fachbezug.
// EINE Regel fuer KO und Dokument — keine Sonderregel je Quelle/Stichwort.
function committeeHaystackHasEvidence(hay, matchedSlug, terms) {
  const parliamentType = (terms && terms.parliamentType) || "";
  if (parliamentType === "Landtag") {
    if (!hay.includes("ausschuss")) return false;
    if (!textHasAny(hay, LAND_COMMITTEE_MARKERS)) return false;      // expliziter Land-Ebenen-Beleg
    if (hay.includes("kommunal")) return false;                      // kommunal != Landtag
    const tokens = String(matchedSlug || "").split("-").filter((t) => t.length >= 4).map(foldUmlauts);
    return tokens.length > 0 && tokens.every((t) => hay.includes(t)); // Fachbezug des Ausschusses
  }
  const curated = CURATED_COMMITTEE_BY_KEY.get(matchedSlug);
  if (!curated) return false;
  const needle = foldUmlauts(slug(curated.name));
  if (!needle || !hay.includes(needle)) return false;
  if (textHasAny(hay, NON_BUND_COMMITTEE_MARKERS)) return false;     // Landtag/kommunal/Koalition -> kein BT-Ausschuss des Mandats
  return true;
}

// Verbindliche Nachschaerfung (Phase A/B): ko.ausschuesse ALLEIN — auch in voller amtlicher Form —
// ist KEIN Beleg. Belastbar ist NUR der Ausschussname im strukturierten KO-Inhalt (siehe oben).
function committeeHasSufficientEvidence(ko, matchedSlug, terms) {
  return committeeHaystackHasEvidence(committeeContentHaystack(ko), matchedSlug, terms);
}

// Der sichtbare URSPRUNG eines Wahlkreis-/Ausschuss-Segments muss ein Dokument sein, das den
// Bezug SELBST belegt (eigener Titel/Auszug): den konkreten Wahlkreisort nennen bzw. den
// Ausschuss samt politischer Ebene stuetzen. Sonst koennte ein neuerer, relationsfremder
// Artikel desselben Vorgangs als scheinbarer Ursprung erscheinen. Allgemeingueltig.
// Bestätigte Ortsnamen des Wahlkreises, dessen amtlicher Name beide Orte
// verbindet. Eine allgemeine Zerlegung von Wahlkreisnamen wäre mehrdeutig.
function wahlkreisAliase(wahlkreis) {
  return slug(wahlkreis) === "salzgitter wolfenbüttel" ? ["Salzgitter", "Wolfenbüttel"] : [];
}

function docStuetztWahlkreis(doc, konkreterOrt) {
  const hay = documentContentHaystack(doc);
  return [konkreterOrt, ...wahlkreisAliase(konkreterOrt)].some(ort => {
    const token = foldUmlauts(slug(ort));
    return Boolean(token && hay) && wholeWordInText(hay, token);
  });
}
function docStuetztAusschuss(doc, matchedSlug, terms) {
  return committeeHaystackHasEvidence(documentContentHaystack(doc), matchedSlug, terms);
}

// Profil-Terme fuer die STRENGE Radar-Relations-Pruefung. WICHTIG: nur KONKRETE
// Wahlkreis-/Ortswerte des Profils zaehlen als Wahlkreisbezug — KEIN allgemeines
// Bundesland/Staat (das waere kein echter Wahlkreisbezug). Alles aus dem Profil.
function radarProfileTerms(profile = {}) {
  const haupt = committeeKeySet([profile.committee].concat(profile.committees || [], profile.ausschuesse || []));
  const stellvertretung = committeeKeySet([].concat(profile.deputyCommittees || [], profile.stellvertretende_ausschuesse || []));
  for (const key of haupt) stellvertretung.delete(key);
  const aliase = [profile.constituency, profile.wahlkreis].flatMap(wahlkreisAliase);
  return {
    parties: partyKeySet([profile.party, profile.partei, profile.faction, profile.fraktion]),
    committees: new Set([...haupt, ...stellvertretung]),
    stellvertretung,
    wahlkreisAliase: constituencyKeySet(aliase),
    // Wahlkreis/Ort: rohes slug (kein Partei-/Ausschuss-Synonym-Konzept anwendbar), aber
    // OHNE zu allgemeine Geografien (Bundesland/Bund/Europa — siehe TOO_GENERAL_REGION_SLUGS).
    constituencies: constituencyKeySet([profile.constituency, profile.wahlkreis, ...aliase]
      .concat(Array.isArray(profile.regionalInterests) ? profile.regionalInterests : [])),
    // Zentrale politische Ebene (Bundestag/Landtag/"") fuer die Ausschuss-Beleg-Verschaerfung.
    parliamentType: parliamentTypeOf(profile)
  };
}

// Zusaetzliche STRUKTURELLE Evidenz, dass die eigene Partei/Fraktion im Vorgang
// AKTEUR/Quelle/Positionierungsgeber ist — NICHT nur (moeglicherweise zu breit) in
// ko.parteien gelistet. Hintergrund: die Upstream-Extraktion kann eine bloss
// kommentierte/erwaehnte Partei faelschlich in ko.parteien schreiben; ein Medienartikel
// darf dann NICHT allein deswegen unter "Partei" erscheinen. Allgemeingueltig fuer JEDE
// Partei/Fraktion und JEDES Profil — KEINE hartkodierte Partei, KEINE Themen-/Medien-
// Sonderregel, KEINE Schwellensenkung. Ein Beleg genuegt:
//   (1) Die Artikel-Domain ist im Herausgeberregister der PASSENDEN Partei/Fraktion
//       zugeordnet. Ein Quellentyp allein oder eine fremde Partei genuegt nicht.
//   (2) Die eigene Partei/Fraktion steht als eigenes Wort im TITEL (display_title/
//       headline) -> Headline-Akteur des Vorgangs, nicht bloss why_relevant-Profilnotiz.
function radarPartyActorEvidence(ko = {}, srcOrDocs = null, partySlugs = new Set()) {
  // Den Akteursbeleg ueber alle Quellen pruefen. Der zugehoerige Artikel wird
  // in buildEnvironment bevorzugt und als Ursprung gebunden. Einzelquelle und
  // Dokumentliste bleiben unterstuetzt.
  const docs = Array.isArray(srcOrDocs) ? srcOrDocs : (srcOrDocs ? [srcOrDocs] : []);
  for (const s of docs) {
    if (radarParteiQuellenursprung(s, partySlugs)) return true;
  }
  const title = foldUmlauts(slug([ko && ko.display_title, ko && ko.headline].filter(Boolean).join(" ")));
  if (!title) return false;
  for (const p of (partySlugs instanceof Set ? partySlugs : new Set())) {
    if (p && wholeWordInText(title, foldUmlauts(p))) return true;
  }
  return false;
}

// Nur die Artikel-Domain belegt den Absender. source_type und source_name
// sind im Bestand nicht verlaesslich; eine fremde Parteiquelle ist auch dann
// kein eigener Akteursbeleg, wenn das KO die Profilpartei mit auffuehrt.
function radarParteiQuellenursprung(doc, partySlugs) {
  const url = oeffnendeArtikelUrl(doc?.url || doc?.canonical_url);
  if (!url) return null;
  let host = hostFromUrl(url);
  let publisher = null;
  while (host.includes(".")) {
    if (DOMAIN_PUBLISHERS[host]) { publisher = DOMAIN_PUBLISHERS[host]; break; }
    host = host.slice(host.indexOf(".") + 1);
  }
  if (!publisher || !["party", "parliamentary_group"].includes(publisher.type)) return null;
  const entity = POLITICAL_ENTITIES.find(e => e.id === publisher.entity_id);
  if (!entity) return null;
  const name = foldUmlauts(slug(entity.name));
  const gruppenPartei = publisher.type === "parliamentary_group"
    ? slugParty(entity.name.replace(/\s*[-–]?\s*Bundestagsfraktion$/i, "")) : null;
  const passt = [...partySlugs].some(p => p && (p === slugParty(entity.canonical_key) || p === gruppenPartei
    || (publisher.type === "parliamentary_group" && wholeWordInText(name, foldUmlauts(p)))));
  if (!passt) return null;
  const relationType = publisher.type === "party" ? "party" : "faction";
  return { relationType, publisherName: publisher.name, publisherId: publisher.entity_id };
}

// Beleg am verlinkten Artikel, nicht am Vorgang, Quellentyp oder Profilnamen.
// Mehrdeutige Einwortnamen sind ohne eigenen Herausgeber kein sicherer Akteur:
// "die linke Seite" und zitierte Parteinamen begruenden kein eigenes Umfeld.
function radarParteiArtikelbeleg(doc, partySlugs = new Set()) {
  if (!oeffnendeArtikelUrl(doc?.url || doc?.canonical_url) || !(partySlugs instanceof Set) || !partySlugs.size) return false;
  if (radarParteiQuellenursprung(doc, partySlugs)) return true;
  const title = require("./herausgeber").titelRumpf(doc).normalize("NFKC")
    .replace(/„[^“]*“|“[^”]*”|«[^»]*»|»[^«]*«|‚[^‘]*‘|‘[^’]*’|‹[^›]*›|›[^‹]*‹|"[^"]*"|'[^']*'/gu, " ");
  if (/[„“”«»‚‘‹›"]/u.test(title)) return false;
  const entities = POLITICAL_ENTITIES.filter(e => ["party", "parliamentary_group"].includes(e.entity_type)
    && partySlugs.has(slugParty(e.canonical_key)));
  const aliases = entities.length ? entities.flatMap(e => [e.name, ...e.aliases]) : [...partySlugs];
  aliases.push(...(title.match(/\p{Lu}[\p{L}-]*(?:fraktion|partei)\b/gu) || [])
    .filter(name => partySlugs.has(slugParty(name))));
  for (const alias of new Set(aliases)) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    const eindeutig = /\s|\//u.test(alias) || /(?:fraktion|partei)$/iu.test(alias)
      || /^[A-ZÄÖÜ][A-ZÄÖÜa-zäöü]*[A-ZÄÖÜ]$/u.test(alias);
    // Ein explizites Parteikompositum ist ebenfalls belegt, kein Richtungswort.
    const suffix = eindeutig ? "" : "(?:n)?(?=-[\\p{L}]*(?:partei|fraktion|politiker|vorsitz|sprecher|chef)[\\p{L}]*)";
    for (const match of title.matchAll(new RegExp(`(?:^|[^\\p{L}\\p{N}])(${escaped}${suffix})(?=$|[^\\p{L}\\p{N}])`, "giu"))) {
      const name = match[1].replace(/^die\s+/iu, "");
      if (/^\p{Lu}/u.test(name)) return true;
    }
  }
  return false;
}

// Partei-Umfeldbeleg: die eigene Partei ist (a) im strukturierten ko.parteien UND (b)
// am tatsaechlich verlinkbaren Artikel belegt. (a) allein genuegt NICHT (die
// Extraktion kann zu breit sein); mentioned_parties allein genuegt ebenfalls nicht.
function partyRelationBeleg(ko, matchedSlug, terms, docs) {
  if (!(terms && terms.parties && terms.parties.has(matchedSlug))) return false;
  if (!partyKeySet(ko && ko.parteien).has(matchedSlug)) return false;
  return (Array.isArray(docs) ? docs : docs ? [docs] : [])
    .some(doc => radarParteiArtikelbeleg(doc, new Set([matchedSlug])));
}

// Ausschuss-Umfeldbeleg: der eigene Ausschuss ist (a) strukturell in ko.ausschuesse (Vor-
// bedingung/Anker) UND (b) belastbar belegt (committeeHasSufficientEvidence — voller amtlicher
// Ausschussname im strukturierten Inhalt, kein Koalitionsausschuss/keine kommunale Ebene).
// (a) allein genuegt NICHT (die Understanding-Engine schreibt den Ausschuss oft nur aus dem
// Politikfeld ab); mentioned_committees genuegt ebenfalls nicht.
function committeeRelationBeleg(ko, matchedSlug, terms) {
  if (!(terms && terms.committees && terms.committees.has(matchedSlug))) return false;
  if (!committeeKeySet(ko && ko.ausschuesse).has(matchedSlug)) return false;
  return committeeHasSufficientEvidence(ko, matchedSlug, terms);
}

// STRENGE, belegbare Relations-Pruefung (KEINE neue Engine, KEIN Score, KEIN erfundener
// Inhalt): ein Radar-Bereich zeigt einen Vorgang nur, wenn der Bezug STRUKTURELL im
// Vorgang verankert UND zum Bereich passend ist — nicht nur beilaeufig gematcht.
//   party        -> eigene Partei/Fraktion ist INVOLVIERT (ko.parteien) UND belegbarer
//                   Akteur/Quelle (Partei-/Fraktionsquelle ODER Partei im Titel). Eine
//                   bloße Erwaehnung/Kommentierung (mentioned_parties oder nur ko.parteien
//                   ohne Akteursbeleg) in einem fremden Thema (z. B. Aussenpolitik) zaehlt NICHT.
//   committee    -> eigener Ausschuss gehoert zu den INVOLVIERTEN Ausschuessen (ko.ausschuesse)
//                   UND ist belastbar belegt (committeeRelationBeleg) — kein Koalitionsausschuss,
//                   keine kommunale Ebene, keine blosse Kurzform ohne Ebenen-Beleg.
//   constituency -> KONKRETER Profil-Wahlkreis/Ort ist im Vorgang verortet
//                   (mentioned_locations/regions) — KEIN allgemeines Bundesland.
function radarRelationBeleg(seg, matchedValue, ko = {}, terms = {}, docs = null) {
  if (seg === "party") {
    const v = slugParty(matchedValue);            // zentrale Partei-/Fraktions-Normalisierung
    if (!v) return false;
    return partyRelationBeleg(ko, v, terms, docs);
  }
  if (seg === "committee") {
    const v = committeeMatchKey(matchedValue);     // zentrale, kollisionssichere Ausschuss-Normalisierung
    if (!v) return false;
    return committeeRelationBeleg(ko, v, terms);
  }
  if (seg === "constituency") {
    const v = slug(matchedValue);                 // Wahlkreis/Ort: keine Partei-/Ausschuss-Normalisierung
    if (!v) return false;
    if (!(terms.constituencies && terms.constituencies.has(v))) return false; // kein Bundesland/Staat
    // radar.md §5: eine Spalte `regions` existiert NICHT (ko.regions war immer
    // undefined). Wahlkreisbeleg stützt sich korrekt auf mentioned_locations.
    const orte = slugSet(ko.mentioned_locations || []);
    return orte.has(v) || wahlkreisAliase(matchedValue).some(ort => orte.has(slug(ort)));
  }
  return false;
}

// Belegte Umfeld-/Artikel-Segmente EINES Vorgangs (eine Auswahl pro Dimension),
// gefiltert durch die strenge Beleg-Regel. Gemeinsame Quelle fuer Umfeld + Artikel.
// docs = ALLE Quellen des Vorgangs (fuer den Partei-Akteurs-/Quellenbeleg ueber alle Quellen).
function belegteSegments(d, ko, terms, docs = null) {
  const out = new Map();
  for (const f of Array.isArray(d && d.matched_features) ? d.matched_features : []) {
    const seg = FEATURE_TO_SEGMENT[f && f.type];
    if (!seg || out.has(seg)) continue;
    if (radarRelationBeleg(seg, cleanStr(f && f.value), ko, terms, docs)) out.set(seg, cleanStr(f && f.value));
  }
  // Der vorgelagerte Rankingpfad kennt diese zusätzlichen Mandatsbezüge
  // nicht immer. Die jeweiligen Originalbelege prüft die Anzeige zusätzlich.
  for (const [segment, werte] of [["committee", terms.stellvertretung], ["constituency", terms.wahlkreisAliase]]) {
    if (out.has(segment)) continue;
    for (const wert of werte || []) {
      if (radarRelationBeleg(segment, wert, ko, terms, docs)) {
        out.set(segment, wert);
        break;
      }
    }
  }
  return out;
}

// Letzter Ausweg fuer den Titel (nie leer, nie roher vorgang_id-Slug).
function humanizeVorgang(vorgangId) {
  const raw = String(vorgangId || "").replace(/^(vg|ko)[-_]/i, "").replace(/[-_]+/g, " ").trim();
  if (!raw) return "Politischer Vorgang";
  return raw.replace(/\b\w/g, (c) => c.toUpperCase());
}

// Robuster, IMMER gefuellter Titel/Kurzfassung aus V3-Feldern (identisch zu
// briefingContract.koTitle/koSummary — lokal gehalten wegen der Zirkularitaet).
function koTitle(ko = {}, primarySource = null) {
  return (
    cleanStr(ko.display_title) ||
    cleanStr(ko.headline) ||
    firstSentence(ko.display_summary, Infinity) ||
    firstSentence(ko.was_ist_passiert, Infinity) ||
    cleanStr(primarySource && primarySource.title) ||
    firstSentence(primarySource && primarySource.summary, Infinity) ||
    humanizeVorgang(ko.vorgang_id)
  );
}

function koSummary(ko = {}, primarySource = null) {
  return (
    cleanStr(ko.display_summary) ||
    firstSentence(ko.was_ist_passiert, 200) ||
    firstSentence(primarySource && primarySource.summary, 200) ||
    cleanStr(ko.why_relevant) ||
    cleanStr(ko.warum_wichtig) ||
    ""
  );
}

// SICHERHEIT: nur echte http(s)-URLs durchlassen (kein javascript:/data:).
function safeUrl(url) {
  const s = cleanStr(url);
  return /^https?:\/\//i.test(s) ? s : "";
}

// QUELLENPFLICHT (P0-Schliessungssprint 2026-08-22): Ein Radar-Inhalt erscheint nur mit
// einer echten, OEFFNENDEN Artikelquelle — https und KEINE blosse Herausgeber-Startseite
// (Domain-Root, gleiche Pfadtiefe-Heuristik wie crawler.isLikelyPublisherHomepage).
// Es wird NIE eine URL erfunden: ohne oeffnende Quelle faellt das Item weg und der
// Bereich zeigt seinen ehrlichen Leerzustand. Grenze (dokumentiert): Rubrik-/Listen-
// seiten MIT Pfad (z. B. /inland/) erkennt die Pfadtiefe-Heuristik nicht.
function oeffnendeArtikelUrl(url) {
  const s = safeUrl(url);
  if (!s || !/^https:\/\//i.test(s)) return "";
  try {
    const parsed = new URL(s);
    // Google-Proxy-Links oeffnen keinen Artikel, sondern eine Weiterleitung —
    // gleiche Ablehnung wie im Client (isGoogleArticleProxy), damit Server-Zahlen
    // (Zusammenfassung) und sichtbare Karten nie auseinanderlaufen.
    if (parsed.hostname.includes("google.")) return "";
    const path = parsed.pathname.replace(/\/+$/, "");
    const istStartseite = !path || path === "/" || path.split("/").filter(Boolean).length === 0;
    return istStartseite ? "" : s;
  } catch (_) {
    return "";
  }
}

function timestampMs(value) {
  const t = Date.parse(value || "");
  return Number.isFinite(t) ? t : 0;
}

function isToday(value, now) {
  const todayKey = dateKeyInTimezone(now, DEFAULT_TIMEZONE);
  const key = dateKeyInTimezone(value, DEFAULT_TIMEZONE);
  return Boolean(todayKey && key && key === todayKey);
}

function sourceCategoryLabel(type) {
  const key = slug(type).replace(/\s+/g, "_");
  return SOURCE_CATEGORY_LABELS[key] || "";
}
function isOfficialCategory(type) { return OFFICIAL_CATEGORIES.has(slug(type).replace(/\s+/g, "_")); }
function isMediaCategory(type) { return MEDIA_CATEGORIES.has(slug(type).replace(/\s+/g, "_")); }

// --- Herausgeber-Typ aus der Quell-DOMAIN (robuste Amtlichkeitsbestimmung) ------------------
// Genuin AMTLICHE/INSTITUTIONELLE Herausgebertypen. Parteien, Fraktionen, Gewerkschaften,
// Verbaende, Medien und Aggregatoren gehoeren NICHT dazu (Produktvorgabe: "Offizielle Quellen"
// darf keine journalistische/Verbands-/Partei-Quelle als amtlich darstellen).
const OFFICIAL_PUBLISHER_TYPES = new Set(["parliament", "government", "ministry", "authority", "statistical_office"]);
const MEDIA_PUBLISHER_TYPES = new Set(["media", "aggregator"]);

// Domain -> kuratierter Herausgebertyp (mit Subdomain-Ruecklauf: dip.bundestag.de -> bundestag.de).
function publisherTypeForUrl(url) {
  let host = hostFromUrl(url);
  if (!host) return null;
  while (host.includes(".")) {
    if (DOMAIN_PUBLISHERS[host]) return DOMAIN_PUBLISHERS[host].type;
    host = host.slice(host.indexOf(".") + 1);
  }
  return null;
}

// "Offizielle Quelle": NUR eine bekannte amtliche/institutionelle Domain. Unbekannte Domain ->
// NICHT amtlich (konservativ, damit das Label niemals in die Irre fuehrt). Der (unzuverlaessige)
// source_type wird hier bewusst NICHT als Fallback genutzt.
function isOfficialPrimarySource(src) {
  const t = publisherTypeForUrl(src && (src.url || src.canonical_url));
  return Boolean(t) && OFFICIAL_PUBLISHER_TYPES.has(t);
}
// "Medien": bekannte Medien-/Aggregator-Domain ODER unbekannte Domain (Default journalistisch).
// Bekannte Partei-/Verbands-/Amtsdomains sind KEINE Medien.
function isMediaPrimarySource(src) {
  const t = publisherTypeForUrl(src && (src.url || src.canonical_url));
  if (!t) return true;
  return MEDIA_PUBLISHER_TYPES.has(t);
}

// --- Profil-Terme (voller Name) fuer die personenscharfe Erwaehnung ----------
// SaaS-strikt: "Über dich" verlangt einen ECHTEN vollen Namen (Vor- UND Nachname).
// Ein einzelner Vor-/Nachname reicht bewusst NICHT (Namensvetter -> kein Personenbezug).
function profileTerms(profile = {}) {
  const fullNameRaw = cleanStr(profile.fullName || profile.name);
  const fullName = nameKey(fullNameRaw);
  const tokens = fullName.split(" ").filter(Boolean);
  const hasFullName = tokens.length >= 2;
  const firstName = hasFullName ? tokens[0] : "";
  const lastName = hasFullName ? tokens[tokens.length - 1] : "";
  return { fullNameRaw, fullName, tokens, hasFullName, firstName, lastName };
}

// Ist dieser Vorgang eine DIREKTE, belegte persoenliche Erwaehnung? Rueckgabe traegt
// zugleich den Nachweis (method) fuer confidence/evidence.
//
// SaaS-Vertrauensregel (Vertrauen > Fuelle): "Über dich" NUR bei belegter Nennung des
// VOLLEN Namens. KEIN einzelner Vor-/Nachname, KEIN Namensvetter, KEIN Profil-/Decision-
// Match, KEINE Themen-/Partei-/Wahlkreis-/Ausschussrelevanz. Zwei belegte Wege:
//   1. structured (hoch): ein gespeicherter mentioned_people/mentioned_mps-Eintrag traegt
//      den vollen Namen (als Wortfolge ODER Vor- UND Nachname im selben Eintrag; deckt
//      "İnal, Deniz" / "Dr. Deniz İnal, MdB" ab). Ein bloßer Teilname genuegt NICHT.
//   2. prose-fullname (mittel): der volle Name als zusammenhaengende Wortfolge in den
//      FAKTENFELDERN (display_title/headline/display_summary/was_ist_passiert). Bewusst
//      NICHT in why_relevant/warum_wichtig — das sind Profil-Relevanz-Notizen der Engine
//      (Profil-/Decision-Match), kein Beleg, dass der ARTIKEL ueber die Person berichtet.
function detectPersonMention(ko = {}, terms) {
  if (!terms || !terms.hasFullName) return null;
  const people = cleanList([].concat(ko.mentioned_people || [], ko.mentioned_mps || [])).map(nameKey);
  const entryNamesPerson = (p) =>
    wholeWordInText(p, terms.fullName) ||
    (wholeWordInText(p, terms.firstName) && wholeWordInText(p, terms.lastName));
  if (people.some(entryNamesPerson)) return { method: "structured", confidence: "high" };
  const factualText = nameKey([ko.display_title, ko.headline, ko.display_summary, ko.was_ist_passiert].filter(Boolean).join(" "));
  if (wholeWordInText(factualText, terms.fullName)) return { method: "prose-fullname", confidence: "medium" };
  return null;
}

// mentionType DETERMINISTISCH aus Strukturfeldern (kein KI-Call, kein Volltext-Raten).
// Prioritaet: Kritik (Risiko am Vorgang) > eigene Initiative > Rede > Reaktion > namentlich.
function classifyMentionType(ko = {}) {
  if (cleanList(ko.risiken).length) return "criticism";
  const struct = slug([ko.instrument || "", ko.stage || "", cleanList(ko.tags).join(" ")].join(" "));
  if (/(antrag|anfrage|initiative|gesetzentwurf|entschliess|gesetzesinitiative)/.test(struct)) return "initiative";
  if (/(rede|debatte|plenum|aussprache|bundestagsrede)/.test(struct)) return "speech";
  if (/(reaktion|antwort|stellungnahme|erwiderung|replik)/.test(struct)) return "response";
  return "directName";
}

// Primaere Quelle EINES Vorgangs aus den ECHTEN raw_documents (id/canonical/url/typ/zeit).
// canonical bevorzugt (stabile Identitaet, Dedup). Kein Doc -> best_source_url des KO.
// Audit-Folgebranch: nur Dokumente mit BRAUCHBARER http(s)-URL (safeUrl) kommen in die
// Auswahl — frueher wurde das ranghoechste Dokument auch mit unbrauchbarer URL
// zurueckgegeben und weder das naechste Dokument noch best_source_url probiert; eine
// Erwaehnung fiel dann weg, obwohl eine gueltige Zweitquelle existierte. Es wird NIE
// eine URL erfunden: ohne brauchbares Dokument UND ohne best_source_url bleibt es null.
function pickPrimarySource(ko = {}, docs = []) {
  // QUELLENPFLICHT: nur Dokumente mit OEFFNENDER Artikel-URL (https, keine
  // Herausgeber-Startseite) kommen in die Auswahl — nicht mehr jede http(s)-URL.
  const list = (Array.isArray(docs) ? docs : []).filter((d) => d && oeffnendeArtikelUrl(d.canonical_url || d.url));
  const linkRank = (d) => (String(d.link_type || d.linkType || "") === "direct" ? 2 : (d.canonical_url ? 1 : 0));
  list.sort((a, b) => (linkRank(b) - linkRank(a)) || String(publikationszeit(b) || "").localeCompare(String(publikationszeit(a) || "")));
  const d = list[0];
  if (d) {
    const url = oeffnendeArtikelUrl(d.canonical_url || d.url);
    return {
      documentId: cleanStr(d.id) || null,
      url,
      sourceName: cleanStr(d.source_name || d.sourceName) || hostFromUrl(url) || "Quelle",
      ...require("./quellen-hinweis").quellenhinweisFelder(d, url),
      sourceType: cleanStr(d.source_type || d.sourceType) || "",
      linkType: cleanStr(d.link_type || d.linkType) || null,
      publishedAt: publikationszeit(d),
      title: cleanStr(d.title),
      summary: cleanStr(d.summary)
    };
  }
  const url = oeffnendeArtikelUrl(ko.best_source_url);
  if (url) {
    return {
      documentId: null, url,
      sourceName: hostFromUrl(url) || "Quelle",
      sourceType: "",
      linkType: cleanStr(ko.best_link_type) || null,
      // EHRLICHKEIT (Quellenpflicht-Sprint): ko.updated_at/created_at sind Helmuts
      // Analyse-/Erfassungszeitpunkte, nicht die Veroeffentlichung der Quelle.
      // Ohne echtes Veroeffentlichungsdatum bleibt der Wert leer.
      publishedAt: null,
      title: cleanStr(ko.display_title) || cleanStr(ko.headline),
      summary: ""
    };
  }
  return null;
}

// Eine gespeicherte Dokumentverknuepfung ist ein Kandidat, kein Identitaetsbeweis.
// Radar zeigt und zaehlt nur Quellen, die ueber den bestehenden deterministischen
// Vorgangsvertrag mit mindestens einer weiteren Quelle desselben Vorgangs verbunden
// sind. Belegter Production-Fall 04.12.2026: ein Spanien-Wahlartikel war ueber das
// Formwort "Koalition" an einen Rentenvorgang verknuepft und wurde als neueste
// Quelle angezeigt. Die Ablage bleibt unveraendert; nur Anzeige und Zaehlung folgen
// dem belegten Quellenkern. Bei weniger als drei Quellen oder ohne jede belegte
// Kante bleibt der vorhandene Stand unveraendert (kein stilles Verwerfen von
// Altbestand ohne Pruefgrundlage).
function verbundeneQuellen(docs = []) {
  const liste = (Array.isArray(docs) ? docs : []).filter(Boolean);
  const V = require("./vorgang-identity");
  // Historische Sammelvorgänge ausserhalb der heutigen Clustergrenze bleiben
  // unangetastet: Sie sind kein aktiver Radarfall, und die paarweise Pruefung
  // waere dort unverhaeltnismaessig teuer.
  if (liste.length < 3 || liste.length > V.VORGANG_MAX_DOKUMENTE) return liste;
  const parent = liste.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[Math.max(a, b)] = Math.min(a, b); };
  for (let i = 0; i < liste.length; i += 1) {
    for (let j = i + 1; j < liste.length; j += 1) {
      // Beide Richtungen wie bei der Vorgangsbildung: eine Kante zaehlt nur,
      // wenn sie in beiden Leserichtungen belegt ist. Ein unlesbares Paar ist
      // keine Kante; die uebrigen Quellen bleiben pruefbar.
      let belegt = false;
      try {
        belegt = V.docsShareEvent(liste[i], liste[j]).gleich
          && V.docsShareEvent(liste[j], liste[i]).gleich;
      } catch (_) { belegt = false; }
      if (belegt) union(i, j);
    }
  }
  const gruppen = new Map();
  for (let i = 0; i < liste.length; i += 1) {
    const w = find(i);
    if (!gruppen.has(w)) gruppen.set(w, []);
    gruppen.get(w).push(i);
  }
  if (gruppen.size <= 1) return liste;
  const groesse = Math.max(...[...gruppen.values()].map((g) => g.length));
  // Ohne belegte Kante gibt es keinen Kern, gegen den sich etwas abgrenzen
  // liesse. Dann bleibt der gespeicherte Stand vollstaendig erhalten.
  if (groesse < 2) return liste;
  // Nur eine EINDEUTIG groesste Gruppe ist ein belegter Kern. Bei Gleichstand
  // gibt es keinen Vorrang; der gespeicherte Stand bleibt unveraendert, statt
  // zwei gleich grosse Themen willkuerlich zu vereinigen.
  const kerne = [...gruppen.values()].filter((g) => g.length === groesse);
  if (kerne.length !== 1) return liste;
  return kerne[0].slice().sort((a, b) => a - b).map((i) => liste[i]);
}

// Angezeigte Aktualitaet eines Items = BELEGTER Veroeffentlichungszeitpunkt der Quelle.
// KEIN Fallback auf ko.updated_at (Analysedatum) oder ko.created_at (Erfassung) — ohne
// echtes Veroeffentlichungsdatum bleibt der Wert leer (Quellenpflicht-Sprint 2026-08-22).
function koPublishedAt(ko, src) {
  return (src && src.publishedAt) || null;
}

// Gemeinsame, deterministische Quellen-/Anzeigefelder eines Vorgangs (kein Ratewert).
function baseItemFields(ko, src) {
  const categoryType = src ? src.sourceType : "";
  return {
    documentId: src ? src.documentId : null,
    vorgangId: ko.vorgang_id || null,
    title: koTitle(ko, src ? { title: src.title, summary: src.summary } : null),
    sourceName: (src && src.sourceName) || "Quelle",
    ...(src?.sourceNotice ? { sourceNotice: src.sourceNotice } : {}),
    ...(src?.dipBeratungsstaende ? { dipBeratungsstaende: src.dipBeratungsstaende, dipDokumentUrl: src.dipDokumentUrl } : {}),
    ...(src?.parlamentsBelege ? { parlamentsBelege:src.parlamentsBelege,parlamentsDokumentUrl:src.parlamentsDokumentUrl } : {}),
    sourceCategory: sourceCategoryLabel(categoryType),
    sourceCategoryType: categoryType || "",
    sourceUrl: (src && src.url) || "",
    linkType: (src && src.linkType) || null,
    publishedAt: koPublishedAt(ko, src),
    // Thumbnails: es existiert KEIN gespeichertes Bildfeld (image_url/og_image) in den
    // V3-Daten -> ehrlich null. Das Frontend zeigt statt eines erfundenen Bildes ein
    // neutrales Quellenzeichen (Initiale). Siehe Abschlussbericht (Fall C).
    thumbnailUrl: null
  };
}

// =============================================================================
// 1) Über dich — direkte, belegte persoenliche Erwaehnungen
// =============================================================================
function buildMentions(profile, knowledgeObjects, sourcesByVorgang, now, { artikelgebunden = false } = {}) {
  const terms = profileTerms(profile);
  if (!terms.fullName) return [];
  const seen = new Set();
  const out = [];
  for (const ko of Array.isArray(knowledgeObjects) ? knowledgeObjects : []) {
    if (!ko || !ko.vorgang_id) continue;
    if (ko.status === "pending" || require("./ko-sichtbarkeit").istAusgeschlossen(ko)
      || ko.understanding_status !== "complete") continue;
    const hit = detectPersonMention(ko, terms);
    if (!artikelgebunden && !hit) continue;
    // Source Safety Guard (regelbasiert, 0 KI): kritische, unbestaetigte Claims aus
    // schwacher/unbekannter Einzelquelle erscheinen NICHT im Radar.
    const docs = sourcesByVorgang[ko.vorgang_id]
      || (ko.best_source_url ? [{ url: ko.best_source_url, source_trust: ko.source_trust }] : []);
    if (sourceSafety.guardKnowledgeObject(ko, docs).status === "quarantine") continue;
    const quellAuswahl = artikelgebunden
      ? require("./briefing-bereichsvertrag").personenQuellen(docs, now, profile)
      : sourcesByVorgang[ko.vorgang_id] || [];
    const src = pickPrimarySource(artikelgebunden ? {} : ko, quellAuswahl);
    const url = src && src.url;
    if (!url) continue; // eine Erwaehnung ohne echte Quelle/URL zeigen wir nicht
    const key = src.documentId || url || ko.vorgang_id;
    if (seen.has(key)) continue;
    seen.add(key);
    const mentionType = classifyMentionType(ko);
    const base = baseItemFields(ko, src);
    out.push({
      id: `radar-mention-${ko.vorgang_id}`,
      ...base,
      summary: shortText(koSummary(ko, src ? { summary: src.summary } : null) || ko.was_ist_passiert, 180),
      mentionType,
      mentionLabel: MENTION_TYPE_LABELS[mentionType],
      mentionTone: mentionType === "criticism" ? "critical" : "neutral",
      evidence: firstSentence(ko.display_summary || ko.was_ist_passiert || ko.why_relevant || ko.warum_wichtig, 160),
      // In der Anzeige belegt der Originalartikel die Nennung, auch wenn die
      // vorgelagerte KO-Extraktion sie ausgelassen hat.
      confidence: artikelgebunden ? "medium" : hit.confidence
    });
  }
  out.sort((a, b) => (timestampMs(b.publishedAt) - timestampMs(a.publishedAt)) || String(a.vorgangId).localeCompare(String(b.vorgangId)));
  return out.slice(0, MENTION_CAP);
}

// =============================================================================
// 2) Dein Umfeld — Partei / Wahlkreis / Ausschuesse aus matched_features (Profilbezug)
// =============================================================================
function buildEnvironment(decisions, kosById, sourcesByVorgang, terms, now) {
  const segments = { party: [], constituency: [], committees: [] };
  const seen = { party: new Set(), constituency: new Set(), committees: new Set() };
  const getKo = (id) => (kosById instanceof Map ? kosById.get(id) : kosById[id]);

  for (const d of Array.isArray(decisions) ? decisions : []) {
    const ko = d && getKo(d.knowledge_object_id);
    if (!ko || !ko.vorgang_id) continue;
    // Ein BELEGTER Profilbezug PRO Dimension (Partei/Wahlkreis/Ausschuss). Der Bezug
    // muss strukturell im Vorgang verankert sein (ko.parteien/ausschuesse bzw. konkreter
    // Wahlkreis) — NICHT nur ein beilaeufiger Match. Partei zusaetzlich mit Akteurs-/
    // Quellenbeleg (src). 'thema' ist kein Umfeld-Segment.
    const docs = sourcesByVorgang[ko.vorgang_id] || [];
    const src = pickPrimarySource(ko, docs);
    // QUELLENPFLICHT: ohne oeffnende Artikelquelle keine Umfeld-Zeile (ehrlicher
    // Leerzustand statt Karte ohne Link) — gleiche Pflicht wie bei "Über dich".
    if (!src || !src.url) continue;
    const byType = belegteSegments(d, ko, terms, docs);
    if (!byType.size) continue;
    for (const [seg, evidenceValue] of byType.entries()) {
      // Der angezeigte Absender/Ursprung muss zum belegten politischen Ursprung passen —
      // ein neuerer Medien- oder Fremdartikel desselben KO ersetzt ihn nicht. Partei/Fraktion
      // ueber das Herausgeberregister; Wahlkreis/Ausschuss ueber ein Dokument, das den
      // konkreten Ort bzw. den korrekten Ausschuss samt Ebene SELBST belegt.
      const stuetztUrsprung = seg === "party"
        ? (doc) => radarParteiArtikelbeleg(doc, partyKeySet([evidenceValue]))
        : seg === "constituency" ? (doc) => docStuetztWahlkreis(doc, evidenceValue)
          : seg === "committee" ? (doc) => docStuetztAusschuss(doc, committeeMatchKey(evidenceValue), terms)
            : null;
      const ursprungsDocs = stuetztUrsprung ? docs.filter(stuetztUrsprung) : [];
      // Jede Dimension waehlt NUR ein Dokument, das ihren konkreten Bezug selbst stuetzt; fehlt
      // dieser passende Beleg, entfaellt das Segment IMMER fail-closed — auch bei leerer
      // Dokumentliste (kein KO-Fallback, kein relationsfremder Artikel als sichtbarer Ursprung).
      const quelle = ursprungsDocs.length ? pickPrimarySource({}, ursprungsDocs) : null;
      if (!quelle?.url) continue;
      const ursprung = seg === "party" ? radarParteiQuellenursprung(quelle, partyKeySet([evidenceValue])) : null;
      const base = baseItemFields(ko, ursprung ? { ...quelle, sourceName: ursprung.publisherName,
        sourceType: ursprung.relationType } : quelle);
      const bucket = seg === "committee" ? "committees" : seg;
      const dedupKey = base.documentId || base.sourceUrl || ko.vorgang_id;
      if (seen[bucket].has(dedupKey)) continue;   // innerhalb eines Bereichs kein Duplikat
      seen[bucket].add(dedupKey);
      const relationType = ursprung?.relationType || (seg === "committees" ? "committee" : seg);
      // sourceUrl, documentId und ursprungsBeleg haengen am SELBEN Dokument. Der Ursprungsbeleg
      // wird nur gesetzt, wenn die angezeigte Quelle ein echtes Dokument ist (kein KO-Fallback).
      const ursprungsBeleg = ursprung
        ? { ...ursprung, documentId: base.documentId, url: base.sourceUrl }
        : (base.documentId ? { relationType, documentId: base.documentId, url: base.sourceUrl } : null);
      segments[bucket].push({
        id: `radar-env-${bucket}-${ko.vorgang_id}`,
        ...base,
        summary: shortText(koSummary(ko, src ? { summary: src.summary } : null) || ko.was_ist_passiert, 160),
        relationType,
        relationLabel: ursprung ? `${relationType === "faction" ? "Fraktion" : "Partei"}: ${ursprung.publisherName}`
          : relationType === "committee" && terms.stellvertretung?.has(committeeMatchKey(evidenceValue))
            ? "Stellvertretung im Ausschuss" : RELATION_LABELS[relationType],
        ...(ursprungsBeleg ? { ursprungsBeleg } : {}),
        relevanceEvidence: evidenceValue,
        score: Number(d.score) || 0
      });
    }
  }
  for (const k of Object.keys(segments)) {
    segments[k].sort((a, b) => (timestampMs(b.publishedAt) - timestampMs(a.publishedAt)) || (b.score - a.score));
    segments[k] = segments[k].slice(0, ENV_SEGMENT_CAP).map(({ score, ...rest }) => rest);
  }
  return segments;
}

// =============================================================================
// 3) Neue Dynamiken — nur belegte Veraenderung (echte Zaehlungen, kein Trend-Rat)
// =============================================================================
function buildDynamics(decisions, kosById, sourcesByVorgang, now) {
  const getKo = (id) => (kosById instanceof Map ? kosById.get(id) : kosById[id]);
  const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
  const freshWindowMs = DYNAMICS_FRESH_DAYS * 864e5;
  const out = [];
  const seen = new Set();
  for (const d of Array.isArray(decisions) ? decisions : []) {
    const ko = d && getKo(d.knowledge_object_id);
    if (!ko || !ko.vorgang_id || seen.has(ko.vorgang_id)) continue;
    const docs = (sourcesByVorgang && sourcesByVorgang[ko.vorgang_id]) || [];
    // Frische-Gate: die JUENGSTE belegte QUELLEN-Veroeffentlichung (= die angezeigte
    // Aktualitaet) muss im Fenster liegen. NICHT ko.updated_at (Re-Processing) — sonst
    // wirkt ein alt-datierter, neu verarbeiteter Vorgang faelschlich frisch. Ohne
    // Quellendatum: ko.created_at als ehrlicher Fallback. Aeltere -> KEINE "neue" Dynamik.
    let newestSourceMs = 0;
    for (const x of docs) {
      const t = timestampMs(x && publikationszeit(x));
      if (t > newestSourceMs && t <= nowMs && oeffnendeArtikelUrl(x.canonical_url || x.url)) newestSourceMs = t;
    }
    const freshnessMs = newestSourceMs || timestampMs(ko.created_at);
    if (!freshnessMs || (nowMs - freshnessMs) > freshWindowMs) continue;
    const storedCount = Number(ko.source_document_count);
    const herkunft = require("./parlamentsdaten-herkunft");
    const sourceCount = herkunft.unabhaengigeBelegzahl(herkunft.bewertungsprojektion(ko, docs),
      Math.max(Number.isFinite(storedCount) ? storedCount : 0, docs.length));
    const categoryTypes = cleanList(docs.filter(x => !herkunft.istBundespulsBeleg(x)).map((x) => cleanStr(x.source_type || x.sourceType)));
    const hasOfficial = categoryTypes.some(isOfficialCategory);
    const hasMedia = categoryTypes.some(isMediaCategory);
    const distinctCategories = new Set(categoryTypes.map((c) => slug(c).replace(/\s+/g, "_"))).size;

    // Signal DETERMINISTISCH aus echten Belegen. Prioritaet: breiter Widerhall >
    // offizielle Aufmerksamkeit > mehr Quellen. KEIN Signal aus einem Einzeldokument.
    let signalType = null, evidence = "", signalLabel = "";
    if (hasOfficial && hasMedia && sourceCount >= 2) {
      signalType = "broadening"; signalLabel = "Breiter Widerhall";
      evidence = "Der Vorgang wird medial und von offizieller Seite aufgegriffen.";
    } else if (hasOfficial && sourceCount >= 2) {
      signalType = "officialAttention"; signalLabel = "Offiziell aufgegriffen";
      evidence = "Eine offizielle Quelle greift den Vorgang auf.";
    } else if (sourceCount >= RISING_MIN_SOURCES) {
      signalType = "rising"; signalLabel = "Mehr Quellen";
      evidence = `${sourceCount} Quellen berichten über diesen Vorgang.`;
    } else {
      continue; // keine belegbare Dynamik -> nicht anzeigen (ehrlich)
    }
    // Link und Zeit gehoeren zum selben Artikel. Die allgemeine Quellenwahl
    // bevorzugt Direktlinks nur innerhalb des passenden Publikationsstands.
    const src = pickPrimarySource(ko, docs.filter(x => timestampMs(x && publikationszeit(x)) === newestSourceMs));
    // QUELLENPFLICHT: eine Dynamik ohne oeffnende Artikelquelle wird nicht angezeigt.
    if (!src || !src.url) continue;
    seen.add(ko.vorgang_id);
    const base = baseItemFields(ko, src);
    out.push({
      id: `radar-dyn-${ko.vorgang_id}`,
      vorgangId: ko.vorgang_id,
      title: base.title,
      summary: shortText(koSummary(ko, src ? { summary: src.summary } : null) || ko.was_ist_passiert, 160),
      signalType,
      signalLabel,
      evidence,
      sourceCount,
      sourceCategories: [...new Set(categoryTypes.map(sourceCategoryLabel).filter(Boolean))],
      firstSeenAt: ko.created_at || null,
      lastUpdatedAt: base.publishedAt || null,
      sourceName: base.sourceName,
      ...(base.sourceNotice ? { sourceNotice: base.sourceNotice } : {}),
      ...(base.dipBeratungsstaende ? { dipBeratungsstaende: base.dipBeratungsstaende, dipDokumentUrl: base.dipDokumentUrl } : {}),
      ...(base.parlamentsBelege ? { parlamentsBelege:base.parlamentsBelege,parlamentsDokumentUrl:base.parlamentsDokumentUrl } : {}),
      sourceCategory: base.sourceCategory,
      sourceUrl: base.sourceUrl,
      linkType: base.linkType,
      thumbnailUrl: null,
      relatedSourceIds: cleanList(docs.map((x) => cleanStr(x.id))),
      relatedDocumentIds: base.documentId ? [base.documentId] : []
    });
  }
  const RANK = { broadening: 3, officialAttention: 2, rising: 1 };
  out.sort((a, b) => (RANK[b.signalType] - RANK[a.signalType]) || (timestampMs(b.lastUpdatedAt) - timestampMs(a.lastUpdatedAt)));
  return out.slice(0, DYNAMICS_CAP);
}

// =============================================================================
// 4) Alle relevanten Artikel — kompakte, deduplizierte Liste mit relationTypes
// =============================================================================
function buildArticles(decisions, kosById, sourcesByVorgang, mentions, terms, now) {
  const getKo = (id) => (kosById instanceof Map ? kosById.get(id) : kosById[id]);
  const mentionVorgaenge = new Set(mentions.map((m) => m.vorgangId).filter(Boolean));
  const out = [];
  const seen = new Set();
  for (const d of Array.isArray(decisions) ? decisions : []) {
    const ko = d && getKo(d.knowledge_object_id);
    if (!ko || !ko.vorgang_id) continue;
    const docs = sourcesByVorgang[ko.vorgang_id] || [];
    const src = pickPrimarySource(ko, docs);
    // QUELLENPFLICHT: ein Artikel-Eintrag ohne oeffnende Artikelquelle erscheint nicht.
    if (!src || !src.url) continue;
    const base = baseItemFields(ko, src);
    const dedupKey = base.documentId || base.sourceUrl || ko.vorgang_id;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    // relationTypes fuer die Filter: nur BELEGTE Bezuege (Partei/Wahlkreis/Ausschuss
    // strukturell verankert) — ein beilaeufiger Match fuehrt NICHT mehr zu einem falschen
    // Filter-Bin (z. B. ein Aussenpolitik-Medienartikel unter "Partei").
    // media/official: DOMAIN-basiert (Herausgeber-Register), NICHT ueber den unzuverlaessigen
    // raw_documents.source_type — sonst wird eine journalistische Quelle (FAZ/Nordkurier/…) als
    // "Offizielle Quelle" dargestellt, nur weil ihr source_type je Dokument mal 'ministry'/
    // 'bundestag' lautet. "Offizielle Quellen" = die ANGEZEIGTE primaere Quelle ist eine bekannte
    // amtliche/institutionelle Domain (Parlament/Regierung/Ministerium/Behoerde/Statistikamt).
    const relationTypes = [];
    if (mentionVorgaenge.has(ko.vorgang_id)) relationTypes.push("mention");
    for (const [seg, value] of belegteSegments(d, ko, terms, docs)) {
      if (seg === "party" && !radarParteiArtikelbeleg(src, partyKeySet([value]))) continue;
      const type = seg === "party" ? radarParteiQuellenursprung(src, partyKeySet([value]))?.relationType || seg : seg;
      if (!relationTypes.includes(type)) relationTypes.push(type);
    }
    if (isMediaPrimarySource(src)) relationTypes.push("media");
    if (isOfficialPrimarySource(src)) relationTypes.push("official");
    out.push({
      id: `radar-article-${ko.vorgang_id}`,
      ...base,
      shortSummary: shortText(koSummary(ko, src ? { summary: src.summary } : null) || ko.was_ist_passiert, 150),
      relationTypes: [...new Set(relationTypes)],
      score: Number(d.score) || 0
    });
  }
  out.sort((a, b) => (timestampMs(b.publishedAt) - timestampMs(a.publishedAt)) || (b.score - a.score));
  return out.slice(0, ARTICLE_CAP).map(({ score, ...rest }) => rest);
}

// =============================================================================
// 5) Persoenliche Zusammenfassung — deterministisch, max. 2 Saetze, Zahlen == Anzeige
// =============================================================================
function buildSummary(mentions, environment, dynamics, now, { nurAnzeige = false } = {}) {
  const mentionsToday = mentions.filter((m) => isToday(m.publishedAt, now)).length;
  const mentionsTotal = mentions.length;
  const envTotal = environment.party.length + environment.constituency.length + environment.committees.length;
  const dynTotal = dynamics.length;

  let line1 = "";
  if (nurAnzeige && mentionsTotal > 0) {
    // Ein Titel der eigenen Rede traegt ebenfalls eine Namensnennung, aber
    // weder Fremdresonanz noch einen heutigen Quellenstand.
    const last = computeLastUpdated(mentions, { party: [], constituency: [], committees: [] }, [], []);
    const tag = last ? require("./briefing-frische").berlinTagKey(new Date(last)) : null;
    line1 = (mentionsTotal === 1 ? "Eine angezeigte Quelle nennt deinen Namen."
      : `${mentionsTotal} angezeigte Quellen nennen deinen Namen.`)
      + (tag ? ` Neuester Quellenstand: ${tag}.` : " Quellenstand unbekannt.");
  } else if (mentionsToday > 0) {
    line1 = mentionsToday === 1 ? "Heute wurdest du einmal erwähnt." : `Heute wurdest du ${mentionsToday}× erwähnt.`;
  } else if (mentionsTotal > 0) {
    line1 = mentionsTotal === 1 ? "Aktuell liegt eine direkte Erwähnung über dich vor." : `Aktuell liegen ${mentionsTotal} direkte Erwähnungen über dich vor.`;
  } else {
    line1 = nurAnzeige
      ? "In dieser Radaransicht werden derzeit keine direkten Erwähnungen angezeigt."
      : "Im vorliegenden Datenbestand sind keine direkten Erwähnungen enthalten.";
  }

  let line2 = "";
  if (dynTotal > 0) {
    // Die Auswahl belegt eine beobachtete Entwicklung, keinen neuen Hinweis
    // seit dem letzten Besuch und auch keine Veroeffentlichung am heutigen Tag.
    line2 = dynTotal === 1 ? "In deinem politischen Umfeld wird eine Entwicklung beobachtet." : `In deinem politischen Umfeld werden ${dynTotal} Entwicklungen beobachtet.`;
  } else if (envTotal > 0) {
    line2 = envTotal === 1 ? "Eine Entwicklung aus deinem politischen Umfeld ist relevant." : `${envTotal} Entwicklungen aus deinem politischen Umfeld sind relevant.`;
  }

  // Beide leer -> genau EIN ehrlicher Satz (keine kuenstliche Dramatik, keine Zahl).
  if (mentionsTotal === 0 && dynTotal === 0 && envTotal === 0) {
    // Die gefilterte Anzeige erlaubt keine Aussage über den gesamten Bestand.
    const text = nurAnzeige
      ? "In dieser Radaransicht werden derzeit keine zugeordneten Signale angezeigt."
      : "Im vorliegenden Datenbestand sind keine zugeordneten Signale für dein politisches Umfeld enthalten.";
    return { line1: text, line2: "", text };
  }
  return { line1, line2, text: [line1, line2].filter(Boolean).join(" ") };
}

// --- Ehrliche Qualitaet + lastUpdated ---------------------------------------
function computeLastUpdated(mentions, environment, dynamics, articles) {
  let best = 0, iso = null;
  const consider = (t) => { const ms = timestampMs(t); if (ms > best) { best = ms; iso = t; } };
  mentions.forEach((m) => consider(m.publishedAt));
  ["party", "constituency", "committees"].forEach((k) => environment[k].forEach((e) => consider(e.publishedAt)));
  dynamics.forEach((d) => consider(d.lastUpdatedAt));
  articles.forEach((a) => consider(a.publishedAt));
  return iso;
}

// emptyState (Sprint 5, additiv/optional): unterscheidbarer Radar-Leerzustand mit
// Frische-/Qualitaetssignal (gap | stale | quiet=kein-umfeldsignal), damit ein
// Datenausfall nie mit einem wirklich ruhigen Umfeld verwechselt wird.
function emptyRadarState(meta, emptyState = null) {
  const out = {
    generatedAt: meta.generatedAt,
    lastUpdated: null,
    status: "empty",
    profileId: meta.profileId || null,
    summary: buildSummary([], { party: [], constituency: [], committees: [] }, [], new Date(meta.generatedAt)),
    mentions: [],
    environment: { party: [], constituency: [], committees: [] },
    dynamics: [],
    articles: [],
    quality: {
      status: "empty", reason: meta.reason || null, lastUpdated: null,
      mentionsFound: 0, environmentMatched: 0, dynamicsDetected: 0, articleCount: 0,
      sourcesLoaded: false, namenssucheOhneTreffer: meta.namenssucheOhneTreffer === true,
      hasThumbnails: false, thumbnailsAvailable: false
    }
  };
  if (emptyState) out.emptyState = emptyState;
  return out;
}

// --- Haupt-Adapter ----------------------------------------------------------
// Input = derselbe V3-Kontext wie toBriefingContractV3, plus optional die BREITE Menge
// verstandener KOs (knowledgeObjects) fuer die Erwaehnungssuche (Erwaehnungen duerfen
// nicht am Top-N-Relevanz-Cut verloren gehen). Output = EIN currentRadarState.
function buildCurrentRadarState({ profile = {}, decisions = [], kosById = {}, sourcesByVorgang = {}, knowledgeObjects = null, now = new Date(), reason = null } = {}) {
  sourcesByVorgang = require("./parlamentsbelege-produkt").fuerMandat(sourcesByVorgang,profile,now);
  // Die Hold-Pruefung muss die UNGEFILTERTEN Quellen sehen: Eine Sperre kann an
  // einer einzelnen verknuepften Quelle haengen, die nicht zum Anzeigekern zaehlt.
  // Sonst wuerde eine gesperrte Fremdquelle den Vorgang nicht mehr als gesperrt
  // erkennen lassen. Nur die Anzeige/Zaehlung folgt dem belegten Kern.
  const quellenFuerPruefung = sourcesByVorgang;
  sourcesByVorgang = Object.fromEntries(Object.entries(sourcesByVorgang || {})
    .map(([vorgangId, docs]) => [vorgangId, verbundeneQuellen(docs)]));
  const eligibility = require("./publication-eligibility"), publicationPolicy = eligibility.current();
  if (publicationPolicy.hash) {
    const allowed = ko => {
      if (eligibility.held(ko, quellenFuerPruefung[ko.vorgang_id] || [], publicationPolicy)) return false;
      eligibility.assertKnown(ko, publicationPolicy); return true;
    };
    kosById = Object.fromEntries(Object.entries(kosById instanceof Map ? Object.fromEntries(kosById) : kosById)
      .filter(([,ko]) => allowed(ko)));
    decisions = decisions.filter(d => kosById[d.knowledge_object_id]);
    if (Array.isArray(knowledgeObjects)) knowledgeObjects = knowledgeObjects.filter(allowed);
  }
  const nowDate = now instanceof Date ? now : new Date(now);
  const generatedAt = nowDate.toISOString();
  const profileId = cleanStr(profile && (profile.id || profile.userId || profile.politicianId)) || null;
  const meta = { generatedAt, profileId, reason };

  const koList = (Array.isArray(knowledgeObjects) && knowledgeObjects.length)
    ? knowledgeObjects
    : Object.values(kosById instanceof Map ? Object.fromEntries(kosById) : (kosById || {}));

  // Profil-Terme fuer die strenge, belegbare Relations-Pruefung (aus dem Mandantenprofil).
  const terms = radarProfileTerms(profile);
  const mentions = buildMentions(profile, koList, sourcesByVorgang, nowDate);
  const environment = buildEnvironment(decisions, kosById, sourcesByVorgang, terms, nowDate);
  const dynamics = buildDynamics(decisions, kosById, sourcesByVorgang, nowDate);
  const articles = buildArticles(decisions, kosById, sourcesByVorgang, mentions, terms, nowDate);
  // Rohzuordnungen bleiben fuer die fachliche Nachvollziehbarkeit erhalten.
  // Der Client verwendet die serverseitig berechnete eindeutige Anzeige.
  // Artikelbindung VOR Rangfolge, Deckel und Entdopplung: unbelegte
  // Rohkandidaten duerfen echte Nennungen nicht aus den Anzeigeplaetzen draengen.
  const anzeigeMentions = buildMentions(profile, koList, sourcesByVorgang, nowDate, { artikelgebunden: true });
  const bereichsvertrag = require("./briefing-bereichsvertrag");
  const namenssucheOhneTreffer = !anzeigeMentions.length && bereichsvertrag.namenssucheOhneTreffer(
    koList.filter(ko => ko?.understanding_status === "complete" && ko.status !== "pending"
      && !require("./ko-sichtbarkeit").istAusgeschlossen(ko))
      .map(ko => sourcesByVorgang[ko.vorgang_id]), nowDate, profile);
  // Fachlich belegte Entwicklungen brauchen keine zusaetzliche Namens-/Partei-
  // nennung. Dieselben Profil- UND Originalquellenbelege wie in Lage verwenden.
  // Die anschliessende Beobachtungspruefung bleibt zwingend; kein Themenfeed.
  const dynamikIds = new Set(dynamics.map(d => d.vorgangId));
  const fachVorgaenge = new Set(require("./lage-profilbezug")
    .mitQuellenbezug(koList.filter(k => dynamikIds.has(k.vorgang_id)), profile, sourcesByVorgang)
    .filter(k => k.relevanz_erklaerung?.belege?.some(b => ["haupt", "aufgabe", "thema", "stellvertretung"].includes(b.art)))
    .map(k => k.vorgang_id));
  const anzeige = bereichsvertrag.radarAnzeige(
    ordneArtikelEinmal({ mentions: anzeigeMentions, environment, dynamics, articles }, fachVorgaenge), sourcesByVorgang, nowDate, koList, profile);
  anzeige.summary = buildSummary(anzeige.mentions, anzeige.environment, anzeige.dynamics, nowDate, { nurAnzeige: true });
  anzeige.lastUpdated = computeLastUpdated(anzeige.mentions, anzeige.environment, anzeige.dynamics, anzeige.articles);
  anzeige.status = !anzeige.mentions.length && !anzeige.dynamics.length
    && !Object.values(anzeige.environment).some(a => a.length) ? "empty"
    : anzeige.lastUpdated && isToday(anzeige.lastUpdated, nowDate) ? "fresh" : "stale";
  const summary = buildSummary(mentions, environment, dynamics, nowDate);

  const envTotal = environment.party.length + environment.constituency.length + environment.committees.length;
  if (!mentions.length && !envTotal && !dynamics.length && !articles.length && anzeige.status === "empty") {
    // Unterscheidbarer Radar-Leerzustand: Frische aus der breiten KO-Menge -> gap
    // (keine Daten) / stale (alt) / quiet (frisch, aber nichts im eigenen Umfeld).
    const es = scoring.scoringActive()
      ? scoring.tabEmptyState("radar", { kos: koList, hasRankedItems: false, now: nowDate.getTime() })
      : null;
    return emptyRadarState({ ...meta, namenssucheOhneTreffer }, es);
  }

  const lastUpdated = computeLastUpdated(mentions, environment, dynamics, articles);
  // Status ehrlich: "fresh" nur, wenn der juengste angezeigte Stand von HEUTE ist
  // (Europe/Berlin). Sonst "stale" -> das Frontend zeigt "Letzter Stand" statt "Aktuell".
  const status = !lastUpdated ? "stale" : (isToday(lastUpdated, nowDate) ? "fresh" : "stale");
  const sourcesLoaded = Object.keys(sourcesByVorgang || {}).length > 0;

  return {
    generatedAt,
    lastUpdated,
    status,
    profileId,
    anzeige,
    summary,
    mentions,
    environment,
    dynamics,
    articles,
    quality: {
      // NUR echte technische Zustaende (keine Bewertung wie "Belastbar").
      status,
      reason: reason || null,
      lastUpdated,
      mentionsFound: mentions.length,
      environmentMatched: envTotal,
      dynamicsDetected: dynamics.length,
      articleCount: articles.length,
      sourcesLoaded,
      namenssucheOhneTreffer,
      // Thumbnails: kein gespeichertes Bildfeld in V3 -> keine echten Vorschaubilder.
      hasThumbnails: false,
      thumbnailsAvailable: false
    }
  };
}

// Ein Artikel hat einen sichtbaren Hauptplatz. Persoenliche Erwaehnungen haben
// Vorrang vor Umfeld, Dynamik und Restliste; weitere belegte Bezuege bleiben
// als relationTypes erhalten. Keine Zusammenfuehrung nur wegen aehnlicher Titel
// oder einer (bei Altbestand zu breiten) Vorgangskennung.
function ordneArtikelEinmal(state, fachVorgaenge = new Set()) {
  const env = state.environment || {};
  const out = { mentions: [], environment: { party: [], constituency: [], committees: [] }, dynamics: [], articles: [] };
  const owners = new Map();
  const order = new Map();
  const removed = new Set();
  const relations = new Set(["mention", "party", "faction", "constituency", "committee"]);
  const persoenlicheVorgaenge = new Set([...(state.mentions || []), ...(env.party || []),
    ...(env.constituency || []), ...(env.committees || [])].map(i => i.vorgangId).filter(Boolean));
  function keys(i) {
    const result = [];
    if (i.documentId) result.push("doc:" + i.documentId);
    try {
      const u = new URL(i.sourceUrl);
      if (u.protocol === "https:" && !u.username && !u.password) {
        u.hash = "";
        for (const k of [...u.searchParams.keys()]) if (/^utm_|^(fbclid|gclid)$/i.test(k)) u.searchParams.delete(k);
        u.searchParams.sort();
        result.push("url:" + u.href);
      }
    } catch (_) { /* keine erfundene Identitaet */ }
    return result;
  }
  const groups = [
    [state.mentions, out.mentions, "mention"], [env.party, out.environment.party, "party"],
    [env.constituency, out.environment.constituency, "constituency"],
    [env.committees, out.environment.committees, "committee"],
    [(state.dynamics || []).filter(i => persoenlicheVorgaenge.has(i.vorgangId) || fachVorgaenge.has(i.vorgangId))
      .map(i => fachVorgaenge.has(i.vorgangId) ? { ...i, relationTypes: [...(i.relationTypes || []), "subject"] } : i), out.dynamics, null],
    [(state.articles || []).filter(i => (i.relationTypes || []).some(r => relations.has(r))), out.articles, null]
  ];
  for (const [items, target, relation] of groups) for (const item of items || []) {
    if (!item) continue;
    const ks = keys(item);
    const found = [...new Set(ks.map(k => owners.get(k)).filter(Boolean))].sort((a, b) => order.get(a) - order.get(b));
    let owner = found[0];
    if (!owner) { owner = { ...item, relationTypes: [] }; order.set(owner, order.size); target.push(owner); }
    const extra = [relation === "party" && item.relationType === "faction" ? "faction" : relation,
      item.relationType, ...(item.relationTypes || []), ...found.flatMap(o => o.relationTypes || [])].filter(Boolean);
    owner.relationTypes = [...new Set([...owner.relationTypes, ...extra])];
    owner.zusatzSignale = [...new Set([...(owner.zusatzSignale || []),
      ...found.flatMap(o => o.zusatzSignale || []),
      ...(item.signalType && item.evidence ? [item.evidence] : [])])];
    for (const other of found.slice(1)) {
      removed.add(other);
      for (const [k, v] of owners) if (v === other) owners.set(k, owner);
    }
    for (const k of ks) owners.set(k, owner);
  }
  for (const [, target] of groups) {
    const kept = target.filter(i => !removed.has(i));
    target.splice(0, target.length, ...kept);
  }
  return out;
}

// Debug-Begruendung fuer die Partei-Entscheidung EINES Vorgangs (nur read-only Debug).
// Spiegelt EXAKT partyRelationBeleg — eine gemeinsame Wahrheit, kein Drift.
function radarPartyDecision(d, ko, docs, terms) {
  const feats = Array.isArray(d && d.matched_features) ? d.matched_features : [];
  const partyFeat = feats.find((f) => f && f.type === "partei");
  if (!partyFeat) return { party: false, reason: "kein matched_feature vom Typ 'partei'" };
  const raw = cleanStr(partyFeat.value);
  const v = slugParty(raw);
  if (!(terms.parties && terms.parties.has(v))) return { party: false, reason: `gematchte Partei '${raw}' ist nicht die Profil-Partei/Fraktion` };
  if (!partyKeySet(ko.parteien).has(v)) return { party: false, reason: `'${raw}' nur beilaeufig (mentioned_parties) — nicht in ko.parteien -> kein struktureller Partei-Akteur` };
  if (!partyRelationBeleg(ko, v, terms, docs)) return { party: false, reason: `'${raw}' zwar in ko.parteien, aber kein eigener Akteurs-/Quellenbeleg am Artikel` };
  return { party: true, reason: `'${raw}' in ko.parteien UND Akteurs-/Quellenbeleg (Partei-/Fraktionsquelle oder Partei im Titel)` };
}

// Read-only Radar-Relations-Diagnose (NUR bei ?debugRadarRelations=1). Zeigt fuer jeden
// Vorgang MIT Partei-Match, WARUM "Partei" gesetzt/nicht gesetzt wurde. Bewusst KEINE
// Secrets, KEINE Kosten, KEINE Admin-Daten, KEINE Rohtexte — nur ohnehin sichtbare
// Anzeigefelder (Titel/Quelle/Kategorie) + technische Belege (parteien/mentioned/features).
function buildRadarRelationsDebug({ profile = {}, decisions = [], kosById = {}, sourcesByVorgang = {}, commit = null } = {}) {
  const terms = radarProfileTerms(profile);
  const getKo = (id) => (kosById instanceof Map ? kosById.get(id) : kosById[id]);
  const items = [];
  for (const d of Array.isArray(decisions) ? decisions : []) {
    const ko = d && getKo(d.knowledge_object_id);
    if (!ko || !ko.vorgang_id) continue;
    const feats = Array.isArray(d.matched_features) ? d.matched_features : [];
    if (!feats.some((f) => f && f.type === "partei")) continue; // nur Partei-relevante Vorgaenge
    const docs = sourcesByVorgang[ko.vorgang_id] || [];
    const src = pickPrimarySource(ko, docs);
    const base = baseItemFields(ko, src);
    const dec = radarPartyDecision(d, ko, docs, terms);
    items.push({
      radarItemId: `radar-article-${ko.vorgang_id}`,
      vorgangId: ko.vorgang_id,
      title: base.title,
      sourceName: base.sourceName,
      ...(base.sourceNotice ? { sourceNotice: base.sourceNotice } : {}),
      sourceCategory: base.sourceCategory || sourceCategoryLabel(base.sourceCategoryType),
      parteien: cleanList(ko.parteien),
      mentionedParties: cleanList(ko.mentioned_parties),
      matchedFeatures: feats.map((f) => ({ type: cleanStr(f && f.type), value: cleanStr(f && f.value) })),
      partyGranted: dec.party,
      inEnvironmentParty: dec.party,
      reason: dec.reason
    });
  }
  return { commit: commit || null, count: items.length, items };
}

module.exports = {
  ordneArtikelEinmal,
  buildCurrentRadarState,
  // Fuer Tests / Wiederverwendung:
  detectPersonMention,
  classifyMentionType,
  profileTerms,
  radarProfileTerms,
  docStuetztWahlkreis,
  radarRelationBeleg,
  radarPartyActorEvidence,
  radarParteiQuellenursprung,
  radarParteiArtikelbeleg,
  belegteSegments,
  buildMentions,
  buildEnvironment,
  buildDynamics,
  buildArticles,
  RISING_MIN_SOURCES,
  buildSummary,
  buildRadarRelationsDebug,
  pickPrimarySource, verbundeneQuellen,
  oeffnendeArtikelUrl,
  timestampMs,
  ENV_SEGMENT_CAP,
  // Einzige Quelle der Erwaehnungs-Obergrenze — auch der Mention-Quellen-
  // Nachladedeckel in server.js (loadMentionSourcesInto) haengt daran.
  MENTION_CAP,
  MENTION_TYPE_LABELS,
  RELATION_LABELS,
  sourceCategoryLabel,
  isOfficialCategory,
  isMediaCategory
};
