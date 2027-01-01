"use strict";

// Nächster Termin und Stimmverhalten der eigenen Fraktion, nur aus dem Text der angezeigten Quelle.
// Freie Modellfelder (Empfehlung, Chance) bleiben leer: Sie sind kein Beleg. Hier steht deshalb nie
// ein Rat. Was nicht eindeutig im Text steht, entfällt.
const Q = require("./quellen-auszug");
const { naechsterTermin } = require("./briefing-termin");
const { berlinTagKey } = require("./briefing-frische");

const MAX_BEGRUENDUNG = 260; // Kürzung der kompakten Ausgabe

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
  if (!t.includes(marke) || Q.saetze(Q.plain(text)).some(s => markiert(s).includes("⟨") && EINGESCHRAENKT.test(s))) return null;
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
  const zeit = Date.parse(Q.publikationsanzeige(quelle) || "");
  const termin = naechsterTermin(quelle.summary, now, Number.isFinite(zeit) ? berlinTagKey(new Date(zeit)) : null), stimme = stimmverhalten(quelle.summary, profile);
  let whyItMatters = item.whyItMatters || "";
  const passt = satz => satz && `${whyItMatters} ${satz}`.trim().length <= MAX_BEGRUENDUNG;
  for (const satz of [stimme?.satz, termin?.satz]) if (passt(satz)) whyItMatters = `${whyItMatters} ${satz}`.trim();
  return { whyItMatters, ...(termin && whyItMatters.endsWith(termin.satz) ? { naechsterTermin: { tag: termin.tag, art: termin.art, url: beleg.url } } : {}) };
}

module.exports = { stimmverhalten, ergaenzung };
