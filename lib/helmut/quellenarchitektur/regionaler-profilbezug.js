"use strict";

const { parliamentTypeOf } = require("../config");
const { isActiveMandate } = require("../tenant-context");
const { istAusgeschlossen } = require("../profil-zulassung");
const { landesmodulByKey } = require("./seeds/landesmodule-deutschland");
const { REGION_TERMS_BY_PACKAGE } = require("./seeds/packages");
const {
  BUND_EINTEILUNG, BUND_LAENDER, BUND_WAHLKREISNAMEN,
  BERLIN_EINTEILUNG, BERLIN_DATENSATZ, BERLIN_WAHLERGEBNISSE, BERLIN_BEZIRKE, BERLIN_BVV_ORIGINALE,
  BRANDENBURG_EINTEILUNG, BRANDENBURG_WAHLERGEBNISSE, BRANDENBURG_WAHLKREISNAMEN
} = require("./seeds/regionale-originale");

function norm(wert) {
  return String(wert ?? "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe")
    .replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/\s*[–—/-]\s*/g, "-").replace(/\s+/g, " ").trim();
}

function eindeutigeBegriffe(...werte) {
  const vorher = new Map();
  for (const wert of werte.flat()) {
    if (typeof wert !== "string") continue;
    const text = wert.trim();
    if (text && !vorher.has(norm(text))) vorher.set(norm(text), text);
  }
  return [...vorher.values()];
}

function wahlamt(art, originalUrl, herausgeber, wahlperiode, zusatz = {}) {
  return { art, originalUrl, herausgeber, wahlperiode, ...zusatz };
}

function nummerUndName(input) {
  const text = input.trim().replace(/^(?:wahlkreis|wk)\s+/i, "");
  const match = /^(\d{1,4})(?:\s*[:–-]\s*(.+)|\s+([^\d].*))?$/.exec(text);
  return match ? { nummer: Number(match[1]), name: match[2] || match[3] || null } : { nummer: null, name: text };
}

function waehleNummer(wert, namen, min, max) {
  const { nummer, name } = nummerUndName(wert);
  const bekannteNummer = name && Object.keys(namen).find(key => norm(namen[key]) === norm(name));
  if (nummer == null) return { nummer: bekannteNummer ? Number(bekannteNummer) : null };
  if (nummer < min || nummer > max || (name && namen[nummer] && norm(name) !== norm(namen[nummer]))
    || (bekannteNummer && Number(bekannteNummer) !== nummer)) return { konflikt: true };
  return { nummer };
}

function bundWahlkreis(wert, land) {
  const [id, min, max] = BUND_LAENDER[land];
  const url = `${BUND_EINTEILUNG}/bund-99/land-${id}`;
  const beleg = wahlamt("wahlgebiet", `${url}.html`, "Die Bundeswahlleiterin", 21);
  if (!wert) return { originale: [beleg] };
  const { nummer, konflikt } = waehleNummer(wert, BUND_WAHLKREISNAMEN, min, max);
  if (konflikt || (nummer && (nummer < min || nummer > max))) return { konflikt: true, originale: [beleg] };
  if (!nummer) return { originale: [beleg] };
  return { nummer, name: BUND_WAHLKREISNAMEN[nummer] || null,
    originale: [wahlamt("wahlkreis", `${url}/wahlkreis-${nummer}.html`, "Die Bundeswahlleiterin", 21)] };
}

function berlinWahlkreis(wert) {
  const originale = [wahlamt("wahlgebiet", BERLIN_EINTEILUNG, "Landeswahlleitung Berlin", 20),
    wahlamt("offener-datensatz", BERLIN_DATENSATZ, "Amt für Statistik Berlin-Brandenburg", 20,
      { lizenz: "Creative Commons Attribution (cc-by)" })];
  if (!wert) return { originale };
  const text = norm(wert).replace(/^(?:wahlkreis|wk) /, "").replace(/^berlin[- ]/, "");
  const { nummer: code, name } = nummerUndName(text);
  for (const [index, [bezirk, anzahl]] of BERLIN_BEZIRKE.entries()) {
    const bezirkNorm = norm(bezirk);
    if (!code && text === bezirkNorm) return { bezirk, originale };
    if (code ? Math.floor(code / 100) !== index + 1 : !text.startsWith(`${bezirkNorm} `) && !text.startsWith(`${bezirkNorm}-`)) continue;
    const nr = code ? String(code % 100) : text.slice(bezirkNorm.length + 1);
    if (!/^\d{1,2}$/.test(nr)) continue;
    const nummer = Number(nr);
    const wahlkreisname = `${bezirk} ${nummer}`;
    if (nummer < 1 || nummer > anzahl || (code && name && norm(name) !== norm(wahlkreisname))) return { konflikt: true, originale };
    const kennung = String((index + 1) * 100 + nummer).padStart(4, "0");
    return { nummer, name: wahlkreisname, bezirk, kennung, originale: [...originale,
      wahlamt("wahlkreis", `${BERLIN_WAHLERGEBNISSE}/ergebnisse_wahlkreis_${kennung}.html`, "Landeswahlleitung Berlin", 20)] };
  }
  return { konflikt: code != null, originale };
}

function brandenburgWahlkreis(wert) {
  const originale = [wahlamt("wahlgebiet", BRANDENBURG_EINTEILUNG, "Landeswahlleiter Brandenburg", 8)];
  if (!wert) return { originale };
  const { nummer, konflikt } = waehleNummer(wert, BRANDENBURG_WAHLKREISNAMEN, 1, 44);
  if (konflikt) return { konflikt: true, originale };
  if (nummer) originale.push(wahlamt("wahlkreis", `${BRANDENBURG_WAHLERGEBNISSE}/ergebnisse_wahlkreis_${String(nummer).padStart(2, "0")}.html`, "Landeswahlleiter Brandenburg", 8));
  return { nummer, name: BRANDENBURG_WAHLKREISNAMEN[nummer] || null, originale };
}

function bezirksOriginale(bezirk) {
  const definition = BERLIN_BVV_ORIGINALE[bezirk];
  if (!definition) return [];
  const [katalogslug, dienstslug] = definition;
  return [{ art: "bezirksdaten", bezirk, herausgeber: `Bezirksverordnetenversammlung ${bezirk} von Berlin`,
    originalUrl: `https://www.sitzungsdienst-${dienstslug}.de/oi/oparl/1.0/system.asp`,
    datensatzUrl: `https://daten.berlin.de/datensaetze/${katalogslug}`,
    lizenz: "https://creativecommons.org/licenses/by/3.0/de/" }];
}

function regionalerProfilbezug(profil = {}) {
  const ebene = parliamentTypeOf(profil);
  const extras = profil.profil_extras || {};
  const listenmandat = [profil.listenmandat, profil.listMandate, extras.listenmandat].includes(true)
    || /\b(?:landeslistenmandat|listenmandat)\b/i.test(profil.mandatsart || extras.mandatsart || profil.herkunft?.mandatsart || "");
  const länder = eindeutigeBegriffe(profil.state, profil.bundesland).map(landesmodulByKey);
  const wahlkreise = listenmandat ? [] : eindeutigeBegriffe(profil.constituency, profil.wahlkreis);
  // Das bestehende Niedersachsen-Paket kennt wenige eindeutige Ortsangaben aus
  // älteren Bundestagsprofilen. Ohne Bundesland darf ein exakt solcher historischer
  // Ortswert die Paketbindung erhalten. Der Harz ist länderübergreifend.
  const ndsBestand = ebene === "Bundestag" && !länder.length && wahlkreise.length === 1
    && norm(wahlkreise[0]) !== "harz"
    && REGION_TERMS_BY_PACKAGE["regional-niedersachsen"].some(ort => norm(ort) === norm(wahlkreise[0]));
  const land = länder[0] || (ndsBestand ? landesmodulByKey("niedersachsen") : null);
  const regionen = eindeutigeBegriffe(profil.regionalInterests, profil.regionale_interessen,
    profil.regionNote, profil.regionHinweis, extras.regionNote, extras.regionHinweis);
  const wahlperiode = profil.wahlperiode ?? extras.wahlperiode;
  const leereBindung = { ebene, land: land?.slug || null, listenmandat, wahlkreis: null, regionen,
    originale: [], suchbegriffe: [] };
  if (!ebene) return { ...leereBindung, status: "nicht_anwendbar" };
  if (!länder.length && !wahlkreise.length && !regionen.length && !listenmandat)
    return { ...leereBindung, status: "kein_regionalbezug" };
  if (!land || länder.some(l => l?.slug !== land.slug)) return { ...leereBindung, status: "land_offen" };
  const amtlichePeriode = ebene === "Bundestag" ? 21 : land.slug === "berlin" ? 20 : land.slug === "brandenburg" ? 8 : null;
  const start = wahlkreise.length === 1 ? wahlkreise[0] : null;
  const falschePeriode = amtlichePeriode && wahlperiode != null && Number(wahlperiode) !== amtlichePeriode;
  const lookup = falschePeriode ? {} : ebene === "Bundestag" ? bundWahlkreis(start, land.slug)
    : land.slug === "berlin" ? berlinWahlkreis(start)
      : land.slug === "brandenburg" ? brandenburgWahlkreis(start) : {};
  const konflikt = wahlkreise.length > 1 || lookup.konflikt;
  const wahlkreis = lookup.nummer && !konflikt ? { nummer: lookup.nummer, name: lookup.name,
    ...(lookup.bezirk ? { bezirk: lookup.bezirk, kennung: lookup.kennung } : {}) } : null;
  const passendeRegionen = regionen.filter((wert) => {
    const genanntesLand = landesmodulByKey(wert);
    return !genanntesLand;
  });
  const ort = lookup.bezirk ? `Berlin-${lookup.bezirk}` : null;
  const bezirke = land.slug === "berlin" && !konflikt && !falschePeriode
    ? BERLIN_BEZIRKE.map(([bezirk]) => bezirk).filter(bezirk => {
      const bezirkInBerlin = norm(`Berlin-${bezirk}`);
      return lookup.bezirk === bezirk || (ebene === "Bundestag" && norm(wahlkreis?.name) === bezirkInBerlin)
        || passendeRegionen.some(wert => [norm(bezirk), bezirkInBerlin].includes(norm(wert)));
    }) : [];
  return {
    ...leereBindung,
    status: konflikt ? "wahlkreis_widerspruch" : falschePeriode ? "wahlperiode_offen"
      : listenmandat ? (passendeRegionen.length ? "listenregion" : "liste_land")
        : wahlkreis ? "wahlkreis_belegt" : "wahlkreis_offen",
    wahlkreis,
    regionen: passendeRegionen,
    originale: [...(lookup.originale || []), ...bezirke.flatMap(bezirksOriginale)],
    // Ein unbekannter Ortsname kann expliziter Suchbegriff sein, ist aber keine
    // amtliche Zuordnung. Listenmandate übernehmen niemals das Wahlkreisfeld.
    suchbegriffe: eindeutigeBegriffe(ort, wahlkreis?.name,
      (!konflikt && !falschePeriode && !listenmandat && start && nummerUndName(start).nummer == null && !ort) ? start : null,
      passendeRegionen, listenmandat ? null : profil.location, land.bundesland)
  };
}

function hatHavelMandatsbezug(profil) {
  if (!isActiveMandate(profil) || istAusgeschlossen(profil)) return false;
  const { ebene, land, status, wahlkreis, regionen } = regionalerProfilbezug(profil);
  if (ebene !== "Landtag" || land !== "brandenburg") return false;
  return (status === "wahlkreis_belegt" && [16, 17].includes(wahlkreis.nummer))
    || (status === "listenregion" && regionen.some(ort => norm(ort) === "brandenburg an der havel"));
}

module.exports = { regionalerProfilbezug, hatHavelMandatsbezug };
