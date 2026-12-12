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
  "Verkehr", "Finanzen", "Haushalt", "Inneres", "Recht", "Verteidigung", "Familie", "Kultur",
  "Wirtschaft", "Europa", "Migration", "Integration", "Landwirtschaft", "Sport", "Tourismus", "Menschenrechte",
  "Steuern", "Klimaschutz", "Verkehrswende", "Mobilität", "Kommunalhaushalt"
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
const AUSSCHUSS_NAMEN = ["Hauptausschuss", "Finanzausschuss", "Umweltausschuss", "Gesundheitsausschuss",
  "Ausschuss für Arbeit und Soziales", "Ausschuss für Mobilität", "Ausschuss für Stadtentwicklung",
  "Haushalts- und Finanzausschuss", "Ausschuss für Infrastruktur"];
const normal = value => String(value ?? "").trim().normalize("NFKC").toLocaleLowerCase("de")
  .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");

function auswahl(liste, werte) {
  const bekannt = new Map(liste.map(wert => [normal(wert), wert]));
  return [...new Set(werte.map(wert => bekannt.get(normal(wert))).filter(Boolean))];
}

function themen(werte) { return auswahl(THEMEN, werte); }
function land(wert) { return auswahl(LAENDER, [wert])[0] || ""; }
function regionen(werte) { return auswahl(REGIONEN, werte); }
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
function ausschuesse() { return [...AUSSCHUSS_NAMEN, ...Object.values(require("./matching").POLICY_FIELD_LABELS), "Forschung und Technologie"]; }
function ausschuss(wert) {
  const { derivePolicyFields } = require("./matching");
  return auswahl(ausschuesse(), [wert, ...derivePolicyFields({ ausschuesse: [wert] })])[0] || "";
}

// Validate the real outbound query, including old queue payloads. These names
// identify dynamic profile searches, never a publisher or parliamentary feed.
function profilSuchwegZulaessig(quelle) {
  const dynamischeThemen = /-news-(?:regierung-vorhaben|fraktion-partei|ministerien|ausschuss-themen|themen-medien|landtag|region)$/.test(quelle.id || "");
  const person = quelle.type === "person" && quelle.category === "profil"
    && /-news$/.test(quelle.id || "") && !quelle.retrievalPathId;
  if (!dynamischeThemen && !person) return true;
  const erlaubte = new Set([...THEMEN, ...LAENDER, ...REGIONEN, ...MINISTERIEN, ...Object.values(PARTEIEN), ...ausschuesse(), ...FORMELN,
    ...LAENDER.flatMap(land => ["Landtag " + land, "Landesregierung " + land, "Staatskanzlei " + land])].map(normal));
  const wege = [quelle.url, quelle.rssUrl, ...(quelle.rssUrls || [])].filter(Boolean);
  return wege.length > 0 && wege.every(weg => {
    let url;
    try { url = new URL(weg); } catch { return false; }
    if (url.origin !== "https://news.google.com" || url.username || url.password ||
        !["/search", "/rss/search"].includes(url.pathname) ||
        [...url.searchParams].some(([name, wert]) =>
          name !== "q" && !(name === "hl" && wert === "de" || name === "gl" && wert === "DE" || name === "ceid" && wert === "DE:de"))) return false;
    const queries = url.searchParams.getAll("q");
    if (queries.length !== 1) return false;
    if (person) {
      // Ältere Archivaufträge können im separaten Anzeigelink noch
      // ohne Zeitfenster vorliegen. Abrufbare RSS-Wege bleiben zeitlich begrenzt.
      const match = (url.pathname === "/search" && weg === quelle.url
        ? /^"([^"]+)"(?: when:7d)?$/ : /^"([^"]+)" when:(?:7d|3m)$/).exec(queries[0]);
      return Boolean(match && personenname(match[1]) === match[1]);
    }
    const tokens = queries[0].match(/"[^"]+"|[^"\s()]+/gu) || [];
    return tokens.length > 0 && !queries[0].replace(/"[^"]+"|[^"\s()]+/gu, "").includes('"')
      && tokens.every(token => erlaubte.has(normal(token.replace(/^"|"$/g, ""))));
  });
}
module.exports = { themen, land, regionen, personenname, ministerien, parteien, ausschuss, profilSuchwegZulaessig };
