"use strict";

const { BUND_WAHLKREISNAMEN, BERLIN_BEZIRKE, BRANDENBURG_WAHLKREISNAMEN } =
  require("./quellenarchitektur/seeds/regionale-originale");

const REGIONEN = [...Object.values(BUND_WAHLKREISNAMEN), ...Object.values(BRANDENBURG_WAHLKREISNAMEN),
  "Friedrichshain", "Kreuzberg", "Zehlendorf", "Potsdam", "Havelland", "Uckermark",
  ...BERLIN_BEZIRKE.flatMap(([bezirk, anzahl]) =>
    [bezirk, ...Array.from({ length: anzahl }, (_, index) => bezirk + " " + (index + 1))])];

const THEMEN = [
  "Arbeit", "Soziales", "Arbeitsmarkt", "Mindestlohn", "Bürgergeld", "Rente", "Tarifbindung", "Sozialpolitik",
  "Pflege", "Pflegeversicherung", "Gesundheit", "Bildung", "Ausbildung", "Forschung", "Digitalisierung",
  "Digitales", "Wohnen", "Mieten", "Wohnungsbau", "Bau", "Klima", "Energie", "Umwelt",
  "Verkehr", "Finanzen", "Haushalt", "Inneres", "Recht", "Verteidigung", "Familie", "Bildung und Familie", "Kultur",
  "Wirtschaft", "Europa", "Migration", "Integration", "Landwirtschaft", "Sport", "Tourismus", "Menschenrechte",
  "Steuern", "Klimaschutz", "Verkehrswende", "Mobilität", "Kommunalhaushalt", "Bahn", "Öffentliche Verwaltung", "Beratung", "Barrierefreiheit", "Digitale Wirtschaft"
];
const LAENDER = [
  "Baden-Württemberg", "Bayern", "Berlin", "Brandenburg", "Bremen", "Hamburg", "Hessen", "Mecklenburg-Vorpommern",
  "Niedersachsen", "Nordrhein-Westfalen", "Rheinland-Pfalz", "Saarland", "Sachsen", "Sachsen-Anhalt",
  "Schleswig-Holstein", "Thüringen"
];
const MINISTERIEN = ["BMAS", "BMG", "BMF", "BMBFSFJ", "BMJ", "BMV", "BMWE", "BMUV", "BMEL", "BMI", "BMVg",
  "Bundesministerium für Arbeit und Soziales", "Bundesministerium für Gesundheit", "Bundesministerium der Finanzen"];
const PARTEIEN = { spd: "SPD", cdu: "CDU", csu: "CSU", union: "CDU/CSU", gruene: "Bündnis 90/Die Grünen",
  linke: "Die Linke", fdp: "FDP", bsw: "BSW" };
const FORMELN = ["Bundesregierung", "Bundeskabinett", "Senat von Berlin", "Senatsverwaltung", "Abgeordnetenhaus Berlin",
  "Gesetzentwurf", "Eckpunkte", "Reform", "Initiative", "Vorhaben", "Kabinett", "OR"];
const AUSSCHUSS_NAMEN = ["Hauptausschuss", "Finanzausschuss", "Umweltausschuss", "Gesundheitsausschuss", "Verkehrsausschuss", "Wirtschaftsausschuss",
  "Ausschuss für Arbeit und Soziales", "Ausschuss für Mobilität", "Ausschuss für Stadtentwicklung",
  "Haushalts- und Finanzausschuss", "Ausschuss für Infrastruktur"];
// Schreibweisen in Überschriften. Fest hinterlegt, nie aus einem Profil übernommen.
const { PRESSE_THEMEN, PRESSE_PARTEIEN, LANDESPOLITIK } = require("./gdelt-themen");
const PRESSEWOERTER = [...Object.values(PRESSE_THEMEN), ...Object.values(PRESSE_PARTEIEN), LANDESPOLITIK]
  .flatMap(liste => liste.match(/"[^"]+"|\S+/g)).map(wort => wort.replaceAll('"', ""));
const normal = value => String(value ?? "").trim().normalize("NFKC").toLocaleLowerCase("de").replace(/\s+/g, " ")
  .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");

function auswahl(liste, werte) {
  const bekannt = new Map(liste.map(wert => [normal(wert), wert]));
  return [...new Set(werte.map(wert => bekannt.get(normal(wert))).filter(Boolean))];
}

function themen(werte) { return auswahl(THEMEN, werte); }
function land(wert) { return auswahl(LAENDER, [wert])[0] || ""; }
function regionen(werte) { return auswahl(REGIONEN, werte); }
// „Salzgitter – Wolfenbüttel“ steht in keiner Überschrift, die einzelnen Orte schon. „Region“ und Himmelsrichtungen sind keine Orte.
const KEINE_ORTE = /^(?:land|stadt|region|kreis|nord|sued|ost|west|mitte|[ivx]+|\d+)$/;
function orte(namen) {
  return [...new Set(namen.flatMap(name => String(name).split(/\s+[–-]\s+|\s*[,/]\s*|\s+(?:und|\d+|[IVX]+)(?=\s|$)/))
    .map(ort => ort.trim()).filter(ort => ort.length > 2 && !KEINE_ORTE.test(normal(ort))))];
}
function personenname(wert) {
  const name = typeof wert === "string" ? wert.trim() : "";
  return name.length <= 120 && /^(?:(?:Dr|Prof)\. )*[\p{L}\p{M}][\p{L}\p{M}’'-]*(?: [\p{L}\p{M}][\p{L}\p{M}’'-]*){1,7}$/u.test(name)
    ? name : "";
}
function ministerien(werte) { return auswahl(MINISTERIEN, werte); }
function parteien(werte) {
  const { normalizeParty } = require("./matching");
  return [...new Set(werte.map(wert => PARTEIEN[normalizeParty(wert)]).filter(Boolean))];
}
function ausschuesse() {
  const bund = require("./quellenarchitektur/seeds/bundestag-ausschuesse").AUSSCHUSS_NAMEN;
  return [...bund, ...AUSSCHUSS_NAMEN, ...Object.values(require("./matching").POLICY_FIELD_LABELS), "Forschung und Technologie"];
}
function ausschuss(wert) {
  const { derivePolicyFields } = require("./matching");
  return auswahl(ausschuesse(), [wert, ...derivePolicyFields({ ausschuesse: [wert] })])[0] || "";
}

// Ausschuss eines Profils: ein amtlicher oder zugeordneter Name, mit oder ohne „Ausschuss für (die)“. Nur der ganze Name zählt,
// nie ein Teil. Freier Text, Personennamen und Anweisungen bleiben damit draußen.
const kurzname = wert => normal(wert).replace(/^ausschuss fuer (?:die )?/, "");
let ausschussnamen = null;
function istAusschussname(wert) {
  ausschussnamen ||= new Set([...ausschuesse(), ...require("./matching").AUSSCHUSS_BEZEICHNUNGEN].map(kurzname));
  return ausschussnamen.has(kurzname(wert));
}

function istMandatswert(feld, wert) {
  if (typeof wert !== "string" || !wert.trim()) return false;
  switch (feld) {
    case "ausschuss": return istAusschussname(wert);
    case "schwerpunkt": return themen([wert]).length > 0 || istAusschussname(wert);
    case "wahlkreis": return regionen([wert]).length > 0;
    case "bundesland": return Boolean(land(wert));
    case "regierungsrolle": return ["regierung", "opposition"].includes(normal(wert));
    case "partei": return normal(wert) === "fraktionslos" || parteien([wert]).length > 0;
    case "ebene": return ["bundestag", "landtag"].includes(normal(wert));
    case "funktion": return ["mdb", "mda", "mdl", "mitglied des deutschen bundestages", "mitglied des landtags",
      "mitglied des abgeordnetenhauses", "ausschussvorsitz", "berichterstattung"].includes(normal(wert));
    default: return false;
  }
}

const PERSONENKATALOG = Symbol("personenquelle-aus-katalog");

function istProfilNamenssuche(quelle = {}) {
  const id = String(quelle?.id || "");
  return id.endsWith("-news") && (quelle.type === "person" || quelle.retrievalPathId === "rp-" + id);
}

function katalogPersonenname(profileId, katalog) {
  if (!profileId || !katalog) return "";
  const { personalPackageKeyFor } = require("./quellenarchitektur/profile-packages");
  const { GOOGLE_NEWS_PUBLISHER_ID, GDELT_PUBLISHER_ID } = require("./quellenarchitektur/model");
  const pakete = (katalog.packages || []).filter(paket => paket.key === personalPackageKeyFor(profileId) && paket.status === "active");
  const id = profileId + "-news";
  const pfade = (katalog.retrievalPaths || []).filter(pfad => pfad.id === "rp-" + id && pfad.legacy_source_id === id
    && ["healthy", "degraded", "needs_review"].includes(pfad.status) && ["always_on", "auto"].includes(pfad.activation_mode)
    && (pfad.method === "googlenews_search" && pfad.publisher_id === GOOGLE_NEWS_PUBLISHER_ID
      || pfad.method === "rss" && pfad.publisher_id === GDELT_PUBLISHER_ID));
  if (pakete.length !== 1 || pfade.length !== 1
      || !(katalog.packagePaths || []).some(link => link.package_id === pakete[0].id && link.retrieval_path_id === pfade[0].id)) return "";
  const url = googleSuchurl(pfade[0].url);
  const suche = require("./gdelt-suche").leseSuchadresse(pfade[0].url) || (url?.pathname === "/rss/search" ? url.searchParams.get("q") : "");
  const match = /^"([^"]+)"(?: when:7d)?$/.exec(suche);
  return match && personenname(match[1]) === match[1] ? match[1] : "";
}

// Nur zum LESEN: Eine alte Datenbankzeile `rp-<mandat>-news` trägt den öffentlichen Namen noch in einer Google-Adresse.
// Ohne diesen Leser fiele die erlaubte Personensuche weg. Abgerufen wird die Adresse nie (Abbauplan Schritt I).
function googleSuchurl(weg) {
  let url;
  try { url = new URL(weg); } catch { return null; }
  if (url.origin !== "https://news.google.com" || url.username || url.password || url.hash
      || !["/search", "/rss/search"].includes(url.pathname) || url.searchParams.getAll("q").length !== 1
      || [...url.searchParams].some(([name, wert]) =>
        name !== "q" && !(name === "hl" && wert === "de" || name === "gl" && wert === "DE" || name === "ceid" && wert === "DE:de"))) return null;
  return url;
}

function istProfilSachsuche(quelle = {}) {
  return /-news-(?:regierung-vorhaben|fraktion-partei|ministerien|ausschuss-themen(?:-[a-z-]+)?|themen-medien|bundespolitik|landtag|region)$/.test(quelle?.id || "");
}

// Validate the real outbound query, including old queue payloads. These names
// identify dynamic profile searches, never a publisher or parliamentary feed.
function profilSuchwegZulaessig(quelle) {
  const person = istProfilNamenssuche(quelle);
  if (!istProfilSachsuche(quelle) && !person) return true;
  if (person && !quelle[PERSONENKATALOG]) return false;
  const erlaubte = new Set([...THEMEN, ...LAENDER, ...REGIONEN, ...orte(REGIONEN), ...MINISTERIEN, ...Object.values(PARTEIEN), ...ausschuesse(), ...FORMELN, ...PRESSEWOERTER,
    ...LAENDER.flatMap(land => ["Landtag " + land, "Landesregierung " + land, "Staatskanzlei " + land])].map(normal));
  const wege = [quelle.url, quelle.rssUrl, ...(quelle.rssUrls || [])].filter(Boolean);
  return wege.length > 0 && wege.every(weg => {
    const query = require("./gdelt-suche").leseSuchadresse(weg);
    if (!query) return false;
    if (person) return query === `"${quelle[PERSONENKATALOG]}"`;
    const tokens = query.replace(/ when:2d$/, "").match(/"[^"]+"|[^"\s()]+/gu) || [];
    return tokens.length > 0 && !query.replace(/"[^"]+"|[^"\s()]+/gu, "").includes('"')
      && tokens.every(token => erlaubte.has(normal(token.replace(/^"|"$/g, ""))));
  });
}
module.exports = { themen, land, regionen, orte, personenname, ministerien, parteien, ausschuss, istMandatswert, profilSuchwegZulaessig,
  PERSONENKATALOG, katalogPersonenname, istProfilNamenssuche, istProfilSachsuche };
