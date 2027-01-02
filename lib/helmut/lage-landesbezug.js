"use strict";

// Betrifft eine Meldung nur ein anderes Bundesland? Etwas Wichtiges zu verpassen ist schlimmer als eine belanglose Landesmeldung
// zu viel. Deshalb fällt nur weg, was nachweislich Landessache ist: Eine Landeseinrichtung handelt oder berichtet selbst, und
// Text wie Vorgang nennen nur fremde Länder. Alles andere bleibt: kein Land im Profil, unklare Ebene, Bundes- oder EU-Bezug,
// mehrere Länder im Vergleich, Forderungen und Stellungnahmen, Tarif- und Firmenmeldungen ohne handelnde Landeseinrichtung.
const M = require("./matching");
const Q = require("./quellen-auszug");
const { LAENDER } = require("./quellenarchitektur/seeds/geographies");
const { DOMAIN_PUBLISHERS } = require("./quellenarchitektur/seeds/publishers");
const { LANDESMODULE } = require("./quellenarchitektur/seeds/landesmodule-deutschland");
const { normText } = require("./quellenarchitektur/classification");

const BUNDESBEZUG = /\b(?:bund|bundes(?!land|laender)\w*|deutsch\w*|eu|europa\w*|europaeisch\w*)\b/u;
// „Länder“ in der Mehrzahl heißt Vergleich, Länderkammer oder gemeinsame Linie. Nur „beide Länder“ meint die genannten zwei.
const MEHRERE_LAENDER = /(?<!\bbeiden? )\b(?:bundes)?laender(?:n|\w*kammer|vergleich\w*)?\b|\b\w*ministerkonferenz\b/u;
// Ein Land, das fordert, ablehnt oder anstößt, entscheidet nicht selbst. Es richtet sich an den Bund oder an andere.
const STELLUNGNAHME = /\b(?:\w*forder\w*|verlang\w*|ablehn\w*|abgelehnt|lehn(?:t|en|te|ten)|kritisier\w*|zu(?:zu)?stimm\w*|appell\w*|draeng\w*|pocht|\w*initiative\w*|einzusetzen|einsetzen)\b/u;
const LANDESEINRICHTUNG = /\b(?:landtag\w*|abgeordnetenhaus\w*|buergerschaft|senats?|senatsverwaltung\w*|landesregierung\w*|landeskabinett\w*|staatskanzlei|landesminister\w*|landesamt\w*)\b/u;
// Senate eines Gerichts sind keine Landeseinrichtung: „Erster Senat“, „1. Senat“, „Senat des Oberverwaltungsgerichts“.
const GERICHTSSENAT = /(?<![\p{L}\d])(?:\d{1,2}\.|(?:Erst|Zweit|Dritt|Viert|Fünft|Sechst|Siebt|Siebent|Acht|Neunt|Zehnt|Elft|Zwölft)e[nmrs]?)\s+Senats?(?!\p{L})|(?<!\p{L})Senats?\s+des\s+(?:\p{L}+\s+)?[\p{L}-]*(?:gericht|finanzhof)\p{L}*/giu;
const AMTLICH = new Set(["statistical_office", "parliament", "government", "ministry", "authority"]);

// Umgangssprachliche Kurzform, die im Geografie-Verzeichnis fehlt.
const KURZFORM = text => normText(text).replace(/\bnrw\b/gu, "nordrhein westfalen");
// Name des Landes oder Eigenschaftswort aus dem amtlichen Namen des Landesparlaments („Hessischer Landtag“: hessisch).
// Längster Name zuerst, damit „Sachsen-Anhalt“ nicht zusätzlich als „Sachsen“ zählt. Das Brandenburger Tor steht in Berlin.
const NAMEN = LAENDER.map(l => {
  const parlament = Object.values(LANDESMODULE).find(m => m.geography_id === l.id)?.parliament_name || "";
  const eigenschaft = /^([\w\s]+?)er? landtag\b|^(\w+)e buergerschaft\b/u.exec(normText(parlament));
  const formen = [`${normText(l.name)}(?:s|er)?`, ...(eigenschaft ? [`${eigenschaft[1] || eigenschaft[2]}(?:e[nmrs]?)?`] : [])];
  return { id: l.id, name: normText(l.name), muster: new RegExp(`\\b(?:${formen.join("|")})\\b(?! tor\\b)`, "gu"),
    spitze: new RegExp(`\\bam \\w+sten (?:\\w+ ){0,3}i[nm] ${normText(l.name)}\\b`, "u") };
}).sort((a, b) => b.name.length - a.name.length);

function genannt(text) {
  let rest = KURZFORM(text);
  const ids = new Set();
  for (const l of NAMEN) rest = rest.replace(l.muster, () => { ids.add(l.id); return " "; });
  return ids;
}
const landAus = wert => M.landKennung(typeof wert === "string"
  ? KURZFORM(wert).replace(/^(?:freistaat|bundesland|land|freie (?:und )?hansestadt) /u, "") : wert);

/** Länder des Mandats aus Land oder Wahlkreis, dazu regionale Interessen. Ist weder Land noch Wahlkreis auflösbar: leer. */
function eigeneLaender(profile = {}) {
  const wahlkreis = [profile.constituency, profile.wahlkreis].filter(w => typeof w === "string")
    .flatMap(w => w.split(/\s+[–—-]\s+/u).flatMap(teil => [teil, teil.split("-")[0]]));
  const land = [profile.state, profile.bundesland].map(landAus).filter(Boolean);
  // Der Wahlkreis zählt nur, wenn das Land fehlt: Ortsnamen können in mehreren Ländern vorkommen.
  const heimat = land.length ? land : wahlkreis.map(landAus).filter(Boolean);
  // Ein regionales Interesse ergänzt das eigene Land. Allein sagt es nicht, welche Länder fremd sind.
  return new Set(heimat.length ? [...heimat, ...[profile.regionalInterests, profile.regionale_interessen].flat().map(landAus).filter(Boolean)] : []);
}

// Landesstellen aus dem Quellenverzeichnis, die im Text mit vollem Namen stehen („Amt für Statistik Berlin-Brandenburg“).
const LANDESSTELLEN = Object.values(DOMAIN_PUBLISHERS).filter(p => AMTLICH.has(p.type) && genannt(p.name).size)
  .map(p => new RegExp(`\\b${normText(p.name).replace(/^amt\b/u, "amt(?:e?s)?")}\\b`, "u"));
// Amtliche Stelle eines Landes, erkennbar an Art und Namen des Herausgebers im Quellenverzeichnis.
function landesHerausgeber(d) {
  try {
    const p = DOMAIN_PUBLISHERS[new URL(d.canonical_url || d.url).hostname.replace(/^www\./u, "")];
    return Boolean(p && AMTLICH.has(p.type) && genannt(p.name).size);
  } catch { return false; }
}

function quelleNurFremd(d, landesebene, eigene) {
  const titel = d.title || "", text = Q.institutionellerMetatext(d.summary) ? "" : d.summary || "";
  const alles = KURZFORM(`${titel} . ${text}`), laender = genannt(alles);
  if (!laender.size || laender.size > 2 || [...laender].some(id => eigene.has(id))) return false;
  if ([BUNDESBEZUG, MEHRERE_LAENDER, STELLUNGNAHME, ...NAMEN.map(l => l.spitze)].some(muster => muster.test(alles))) return false;
  // Die gespeicherte Ebene „Land“ genügt allein nicht. Die Einrichtung muss Gegenstand sein, also in Titel oder erstem Satz stehen.
  const gegenstand = normText(`${titel} . ${Q.saetze(Q.plain(text))[0] || ""}`.replace(GERICHTSSENAT, " "));
  return landesHerausgeber(d) || (landesebene && (LANDESEINRICHTUNG.test(gegenstand) || LANDESSTELLEN.some(name => name.test(gegenstand))));
}

/** Nur für Bundestagsmandate. Fremd ist ein Vorgang erst, wenn jede seiner Quellen es für sich belegt. */
function nurAnderesLand(ko, docs, profile) {
  if (M.profileZustaendigkeit(profile).ebene !== "bund") return false;
  const eigene = eigeneLaender(profile), { ebene, laender } = M.knowledgeObjectZustaendigkeit(ko);
  if (!eigene.size || !docs?.length || ["bund", "eu", "international"].includes(ebene) || laender.some(id => eigene.has(id))) return false;
  const P = require("./lage-profilbezug");
  return docs.map(Q.geleseneQuelle).every(d => quelleNurFremd(d, ["land", "kommune"].includes(ebene), eigene)
    && !P.konkreterBezug({ headline: d.title, was_ist_passiert: d.summary }, profile));
}

module.exports = { eigeneLaender, nurAnderesLand };
