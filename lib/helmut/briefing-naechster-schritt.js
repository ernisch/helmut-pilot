"use strict";

// Nächster Termin und Stimmverhalten der eigenen Fraktion, nur aus dem Text der angezeigten Quelle.
// Freie Modellfelder (Empfehlung, Chance) bleiben leer: Sie sind kein Beleg. Hier steht deshalb nie
// ein Rat. Was nicht eindeutig im Text steht, entfällt.
const Q = require("./quellen-auszug");
const { berlinTagKey } = require("./briefing-frische");

const MAX_BEGRUENDUNG = 260; // Kürzung der kompakten Ausgabe
const VORSCHAU_MS = 60 * 86400000;
const MONATE = ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];
const DATUM = /(?<!\d)(\d{1,2})\.\s*(?:(\d{1,2})\.\s*|(\p{L}+)\s+)(20\d{2})(?!\d)/gu;
const SATZENDE = /(?<=(?<!(?<!\d)\d{1,2})[.!?])\s+(?=[\p{Lu}„])/u; // nicht nach „20.“ in „20. Januar“
const TERMINARTEN = [["Anhörung", /Anhörung/u], ["Frist", /(?<!\p{L})Frist(?!\p{L})|frist(?!\p{L})/u], ["Abstimmung", /(?<!\p{L})(?:Abstimmung|abgestimmt|abstimmen)/u],
  ["Lesung", /(?<!\p{L})Lesung/u], ["Beratung", /(?<!\p{L})(?:Beratung|berät|beraten)/u], ["Sitzung", /(?:S|s)itzung(?!s)/u]];
const ABGESAGT = /(?<!\p{L})(?:abgesagt|abgesetzt|verschoben|aufgehoben|entfällt|entfallen|vertagt)(?!\p{L})/iu;
const KEIN_TERMIN = /(?<!\p{L})(?:nicht|kein\p{L}*|gilt|gelten|in Kraft|Inkrafttreten|ab dem)(?!\p{L})/iu;

function kalendertag([, tag, monat, name, jahr]) {
  const nr = monat ? Number(monat) : MONATE.indexOf(name.toLowerCase()) + 1;
  const iso = `${jahr}-${String(nr).padStart(2, "0")}-${tag.padStart(2, "0")}`;
  const zeit = Date.parse(iso + "T12:00:00Z");
  return nr > 0 && Number.isFinite(zeit) && new Date(zeit).toISOString().slice(0, 10) === iso ? iso : null;
}

/** Frühester kommender Termin, den ein Satz der Quelle mit genau einem Datum nennt, sonst null. */
function naechsterTermin(text, now) {
  const klar = Q.plain(text || "");
  if (ABGESAGT.test(klar)) return null;
  const heute = berlinTagKey(now), ende = berlinTagKey(new Date(now.getTime() + VORSCHAU_MS));
  const fund = klar.split(SATZENDE).flatMap(satz => {
    const daten = [...satz.matchAll(DATUM)], tag = daten.length === 1 ? kalendertag(daten[0]) : null;
    const arten = TERMINARTEN.filter(([, muster]) => muster.test(satz)).map(([art]) => art);
    if (!tag || tag < heute || tag > ende || !arten.length || KEIN_TERMIN.test(satz)) return [];
    return [{ tag, art: arten.length === 1 ? arten[0] : null }];
  }).sort((a, b) => a.tag.localeCompare(b.tag))[0];
  if (!fund) return null;
  const datum = fund.tag.split("-").reverse().join(".");
  return { ...fund, satz: `Nächster Termin laut Quelle: ${fund.art ? `${fund.art} am ` : ""}${datum}.` };
}

// Fraktionsnamen im Text, je Schlüssel der amtlichen Zusammensetzung.
const NAMEN = { "cdu-csu": "CDU\\s?\\/\\s?CSU", afd: "AfD", spd: "SPD", gruene: "Bündnis 90\\s?\\/\\s?Die Grünen|Grünen?", linke: "Linken?|Linksfraktion" };
const ARTIKEL = "(?:(?:die|der) )?(?:(?:Fraktion(?:en)?|Koalitionsfraktionen) )?(?:(?:die|der) )?";
const MARKE = "⟨[a-z-]+⟩";
const LISTE = `(${MARKE}(?:(?:, | und | sowie )${MARKE})*)`;
const GEGENSTAND = "((?:den|die|das|diesen|diese|dieses) [^.,;:⟨⟩]{3,80}?)";
const EINGESCHRAENKT = /(?<!\p{L})(?:mehrheitlich|teilweise|überwiegend|Teile|einzelne|einige|Abweichler\p{L}*)(?!\p{L})/iu;

function eigeneFraktion(profile) {
  if (require("./config").parliamentTypeOf(profile) !== "Bundestag") return null;
  const { slugParty } = require("./matching");
  const eigene = [profile?.faction, profile?.fraktion, profile?.party, profile?.partei].find(v => typeof v === "string" && v.trim());
  const schluessel = eigene ? slugParty(eigene) : null;
  if (!schluessel) return null;
  return require("./quellenarchitektur/seeds/parlamentszusammensetzung").BUNDESTAG_21.fraktionen
    .find(f => [f.key, ...f.key.split("-"), f.name].some(n => slugParty(n) === schluessel)) || null;
}

function markiert(text) {
  let out = Q.plain(text || "");
  for (const [key, name] of Object.entries(NAMEN)) out = out.replace(new RegExp(`(?<!\\p{L})${ARTIKEL}(?:${name})(?![\\p{L}⟩])`, "giu"), `⟨${key}⟩`);
  return out;
}

/** Stimme der eigenen Bundestagsfraktion, wenn die Quelle genau eine Abstimmung beschreibt, sonst null. */
function stimmverhalten(text, profile) {
  const fraktion = eigeneFraktion(profile);
  if (!fraktion) return null;
  const t = markiert(text), marke = `⟨${fraktion.key}⟩`;
  if (!t.includes(marke) || t.split(SATZENDE).some(s => s.includes("⟨") && EINGESCHRAENKT.test(s))) return null;
  const alle = muster => [...t.matchAll(new RegExp(muster, "gu"))];
  const ausschuss = alle(`(Annahme|Ablehnung)[^.;:⟨⟩]{0,160}? mit den Stimmen ${LISTE}(?: gegen die Stimmen ${LISTE})?(?: bei (?:Stimm)?[Ee]nthaltung ${LISTE})?`);
  const plenum = {
    dafuer: [...alle(`[Ff]ür ${GEGENSTAND} (?:stimmten?|votierten?) ${LISTE}`).map(m => [m[2], m[1]]), ...alle(`[Dd]afür (?:stimmten?|votierten?) ${LISTE}`).map(m => [m[1]]),
      ...alle(`${LISTE} (?:stimmten?|votierten?) (?:dafür|für ${GEGENSTAND}(?=[.,;]))`).map(m => [m[1], m[2]])],
    dagegen: [...alle(`[Gg]egen ${GEGENSTAND} (?:stimmten?|votierten?) ${LISTE}`).map(m => [m[2], m[1]]), ...alle(`[Dd]agegen (?:stimmten?|votierten?) ${LISTE}`).map(m => [m[1]]),
      ...alle(`${LISTE} (?:stimmten?|votierten?) (?:dagegen|gegen ${GEGENSTAND}(?=[.,;]))`).map(m => [m[1], m[2]])],
    enthalten: alle(`${LISTE} (?:enthielten|enthielt) sich`).map(m => [m[1]])
  };
  const anzahl = Object.values(plenum).flat().length;
  let rollen, gegenstand = null, empfehlung = null;
  if (ausschuss.length === 1 && !anzahl) {
    const [, votum, dafuer, dagegen, enthalten] = ausschuss[0];
    [rollen, empfehlung] = [{ dafuer, dagegen, enthalten }, votum];
  } else if (!ausschuss.length && Object.values(plenum).every(liste => liste.length <= 1)) {
    rollen = Object.fromEntries(Object.entries(plenum).map(([rolle, [fund]]) => [rolle, fund?.[0]]));
    const genannt = [...new Set(Object.values(plenum).flat().map(f => f[1]).filter(Boolean))];
    if (genannt.length !== 1) return null;
    gegenstand = genannt[0];
  } else return null;
  const eigene = Object.keys(rollen).filter(rolle => rollen[rolle]?.includes(marke));
  if (eigene.length !== 1) return null;
  const wer = `Ihre Fraktion ${fraktion.name}`, ziel = empfehlung ? "diese Empfehlung" : gegenstand;
  const satz = eigene[0] === "enthalten" ? `${wer} enthielt sich laut Quelle bei der Abstimmung über ${ziel}.`
    : `${wer} stimmte laut Quelle ${eigene[0] === "dafuer" ? "für" : "gegen"} ${ziel}.`;
  return { stimme: eigene[0], satz: empfehlung ? `Der Ausschuss empfiehlt die ${empfehlung}. ${satz}` : satz };
}

/** Ergänzung der Karte aus der Quelle, deren Text sie zeigt. */
function ergaenzung(item, docs, beleg, profile, now) {
  const quelle = beleg?.text && require("./briefing-sachbelege").sichtbareQuellen(docs).find(d => [d.url, d.canonical_url].includes(beleg.url));
  if (!quelle || quelle.publishedAtConflict) return {};
  const termin = naechsterTermin(quelle.summary, now), stimme = stimmverhalten(quelle.summary, profile);
  let whyItMatters = item.whyItMatters || "";
  const passt = satz => satz && `${whyItMatters} ${satz}`.trim().length <= MAX_BEGRUENDUNG;
  for (const satz of [stimme?.satz, termin?.satz]) if (passt(satz)) whyItMatters = `${whyItMatters} ${satz}`.trim();
  return { whyItMatters, ...(termin && whyItMatters.endsWith(termin.satz) ? { naechsterTermin: { tag: termin.tag, art: termin.art, url: beleg.url } } : {}) };
}

module.exports = { naechsterTermin, stimmverhalten, ergaenzung };
