"use strict";

// Gehört eine Meldung nur zu einem anderen Bundesland? Entschieden wird allein am Text der Quelle und an der gespeicherten
// Ebene des Vorgangs, nie an Verlag oder Sitz der Quelle. Nur ein belegter fremder Landesbezug schließt aus. Jeder
// Zweifel lässt die Meldung stehen: kein Land im Profil, Bundes- oder EU-Bezug, Ländervergleich, bloßer Ort.
const M = require("./matching");
const Q = require("./quellen-auszug");
const { LAENDER } = require("./quellenarchitektur/seeds/geographies");
const { LANDESMODULE } = require("./quellenarchitektur/seeds/landesmodule-deutschland");
const { normText, geografienAusText } = require("./quellenarchitektur/classification");

const BUNDESBEZUG = /\b(?:bund|bundes(?!land|laender)\w*|deutsch\w*|eu|europa\w*|europaeisch\w*)\b/u;
const ALLE_LAENDER = /\b(?:(?:alle[nr]?|16|sechzehn|andere[nr]?|uebrigen?|meisten) (?:bundes)?laendern?|(?:bundes)?laendervergleich\w*|\w*ministerkonferenz)\b/u;
// Amtlicher Name des Landesparlaments je Land, auch gebeugt („des Bayerischen Landtags“).
const PARLAMENTE = Object.values(LANDESMODULE).map(m => ({ id: m.geography_id, flaeche: /landtag/iu.test(m.parliament_name),
  muster: new RegExp(`\\b${normText(m.parliament_name.split(" / ")[0]).replace(/er landtag$/u, "e\\w? landtag")}(?:e?s)?\\b`, "u") }));
// Längster Name zuerst, damit „Sachsen-Anhalt“ nicht zusätzlich als „Sachsen“ zählt. Das Brandenburger Tor steht in Berlin.
const NAMEN = LAENDER.map(l => ({ id: l.id, name: normText(l.name) })).sort((a, b) => b.name.length - a.name.length)
  .map(l => ({ ...l, muster: new RegExp(`\\b${l.name}(?:s|er)?\\b(?! tor\\b)`, "gu"), spitze: new RegExp(`\\bam \\w+sten (?:\\w+ ){0,3}i[nm] ${l.name}\\b`, "u") }));
// Stadtstaaten (kein „Landtag“) sind zugleich Tagungsort und Ortsmarke. Ihr Name allein belegt deshalb keinen Landesbezug.
const FLAECHENLAENDER = new Set(PARLAMENTE.filter(p => p.flaeche).map(p => p.id));

function genannt(text) {
  let rest = normText(text);
  const ids = new Set(PARLAMENTE.filter(p => p.muster.test(rest)).map(p => p.id));
  for (const l of NAMEN) rest = rest.replace(l.muster, () => { ids.add(l.id); return " "; });
  return ids;
}

/** Länder des Mandats aus Land, Wahlkreis und regionalen Interessen. Leer heißt: nicht entscheidbar. */
function eigeneLaender(profile = {}) {
  const wahlkreis = [profile.constituency, profile.wahlkreis].filter(w => typeof w === "string")
    .flatMap(w => w.split(/\s+[–—-]\s+/u).flatMap(teil => [teil, teil.split("-")[0]]));
  const land = [profile.state, profile.bundesland].map(M.landKennung).filter(Boolean);
  // Der Wahlkreis zählt nur, wenn das Land fehlt: Ortsnamen können in mehreren Ländern vorkommen.
  return new Set([...(land.length ? land : wahlkreis.map(M.landKennung).filter(Boolean)),
    ...[profile.regionalInterests, profile.regionale_interessen].flat().map(M.landKennung).filter(Boolean)]);
}

function quelleNurFremd(titel, text, landesebene, eigene) {
  const alles = normText(`${titel} . ${text}`), laender = genannt(`${titel} . ${text}`);
  if (!laender.size || laender.size > 2 || [...laender].some(id => eigene.has(id))) return false;
  if (BUNDESBEZUG.test(alles) || ALLE_LAENDER.test(alles) || NAMEN.some(l => l.spitze.test(alles))) return false;
  if (landesebene || PARLAMENTE.some(p => p.muster.test(alles))
    || geografienAusText({ headline: titel, was_ist_passiert: text }).length) return true;
  // Ohne Landesinstitution zählt nur ein Flächenland im Titel oder im ersten Satz, also als Gegenstand der Meldung.
  return [...genannt(`${titel} . ${Q.saetze(Q.plain(text))[0] || ""}`)].some(id => FLAECHENLAENDER.has(id));
}

/** Nur für Bundestagsmandate. Fremd ist ein Vorgang erst, wenn jede seiner Quellen es für sich belegt. */
function nurAnderesLand(ko, docs, profile) {
  if (M.profileZustaendigkeit(profile).ebene !== "bund") return false;
  const eigene = eigeneLaender(profile), { ebene } = M.knowledgeObjectZustaendigkeit(ko);
  if (!eigene.size || !docs?.length || ["bund", "eu", "international"].includes(ebene)) return false;
  const P = require("./lage-profilbezug");
  return docs.map(Q.geleseneQuelle).every(d => {
    const titel = d.title || "", text = Q.institutionellerMetatext(d.summary) ? "" : d.summary || "";
    return quelleNurFremd(titel, text, ["land", "kommune"].includes(ebene), eigene)
      && !P.konkreterBezug({ headline: titel, was_ist_passiert: text }, profile);
  });
}

module.exports = { eigeneLaender, nurAnderesLand };
