"use strict";

// Nur Originalverweise aus bereits sichtbaren Vorgängen. Die Dokumentpfade
// klassifizieren den Verweis, aber belegen weder Verfahrensstand noch Termine.
const { parliamentTypeOf } = require("./config");
const { leseStand } = require("./artikelstand");
const { isActiveMandate } = require("./tenant-context");
const { istAusgeschlossen } = require("./profil-zulassung");

const MAX_BELEGE = 5;
const liste = value => Array.isArray(value) ? value : [];
const LAND = { be: "berlin", berlin: "berlin", bb: "brandenburg", brandenburg: "brandenburg" };
const REGIERUNGSART = "landesregierung";

function profilLand(profile) {
  if (!isActiveMandate(profile) || istAusgeschlossen(profile) || parliamentTypeOf(profile) !== "Landtag") return null;
  const angaben = [profile?.state, profile?.bundesland]
    .filter(value => typeof value === "string" && value.trim())
    .map(value => LAND[value.trim().toLowerCase()]);
  const [land] = angaben;
  return land && angaben.every(value => value === land) ? land : null;
}

function originaleAdresse(value, land) {
  if (typeof value !== "string" || value.length > 700) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash) return null;
  const host = url.hostname.replace(/^www\./, "");
  const pfad = url.pathname.replace(/\/$/, "");
  let art;
  if (land === "berlin") {
    if (host === "berlin.de" && /\/pressemitteilung\.\d+\.php$/i.test(pfad)) art = REGIERUNGSART;
    if (host === "parlament-berlin.de" && /^\/Meldungen\/[a-z\d][a-z\d._~-]*$/i.test(pfad)) art = "pressemitteilung";
    if (host === "pardok.parlament-berlin.de") {
      const match = /^\/starweb\/adis\/citat\/VT\/(\d{2})\/(DruckSachen|SchrAnfr|PlenarPr|AusschussPr)\/(?:[a-z\d-]+\/)?[a-z\d_-]+\.pdf$/i.exec(pfad);
      if (match) art = { drucksachen: "drucksache", schranfr: "anfragedokument", plenarpr: "plenarprotokoll",
        ausschusspr: "ausschussprotokoll" }[match[2].toLowerCase()];
    }
  } else if (land === "brandenburg") {
    if (host === "landtag.brandenburg.de" && /^\/de\/meldungen\/[^/]+\/\d{1,10}$/i.test(pfad)) art = "pressemitteilung";
    if (host === "landtag.brandenburg.de" && /^\/de\/termine\/[^/]+\/\d{1,10}$/i.test(pfad)) art = "terminverweis";
    if (host === "parlamentsdokumentation.brandenburg.de") {
      const match = /^\/starweb\/LBB\/ELVIS\/parladoku\/w\d{1,2}\/(drs|plpr|apr)\/(?:ab_\d+\/)?[a-z\d_-]+\.pdf$/i.exec(pfad);
      if (match) art = { drs: "drucksache", plpr: "plenarprotokoll", apr: "ausschussprotokoll" }[match[1].toLowerCase()];
    }
  }
  return art ? { art, url: url.href, identitaet: host + pfad } : null;
}

function sichtbareOriginale(briefing, land) {
  const proVorgang = new Map();
  if (!land) return proVorgang;
  for (const karte of liste(briefing?.lageBriefing?.vorgaenge).slice(0, 100)) {
    const id = karte?.vorgangId || karte?.id;
    if (typeof id !== "string" || !id || proVorgang.has(id)) continue;
    const quellen = liste(karte.sources).slice(0, 40).map(quelle => ({
      id: quelle?.documentId || quelle?.quelleId || null,
      adresse: originaleAdresse(quelle?.url || quelle?.sourceUrl, land)
    })).filter(quelle => quelle.adresse);
    if (quellen.length) proVorgang.set(id, quellen);
    if (proVorgang.size >= 50) break;
  }
  return proVorgang;
}

function bestaetigteHerkunft(doc, land, adresse) {
  const id = doc.source_id;
  if (land === "berlin") {
    if (adresse.art === REGIERUNGSART) return id === "be-landesregierung" && doc.source_type === "government";
    if (doc.source_type !== "parliament") return false;
    if (adresse.art === "pressemitteilung") return id === "be-landtag-presse";
    if (adresse.art === "anfragedokument" && id === "be-landtag-anfragen") return true;
    return (id === "be-landtag-pardok-wp20" && /\/VT\/20\//i.test(adresse.url))
      || (id === "be-plenum" && /\/VT\/19\//i.test(adresse.url));
  }
  if (land !== "brandenburg" || doc.source_type !== "parliament") return false;
  if (adresse.art === "pressemitteilung") return id === "bb-landesparlament" || id === "bb-landtag-presse";
  if (adresse.art === "terminverweis") return id === "bb-landtag-plenum" || id === "bb-landtag-ausschuesse";
  return id === "bb-plenum" && /\/parladoku\/w8\//i.test(adresse.url);
}

function datumAusArtikelstand(doc, land, adresse) {
  const artikelstand = leseStand(doc);
  if (!artikelstand) return null;
  if (artikelstand.name !== land || originaleAdresse(artikelstand.stand.url, land)?.identitaet !== adresse.identitaet)
    throw new Error("landesbeleg-inkonsistent");
  return artikelstand.stand.publikationstag;
}

function quellenbeleg(doc, land, sichtbar, heute) {
  if (!doc?.id || (sichtbar.id && sichtbar.id !== doc.id)) return null;
  const adresse = originaleAdresse(doc.url || doc.canonical_url, land);
  if (!adresse || adresse.identitaet !== sichtbar.adresse.identitaet || !bestaetigteHerkunft(doc, land, adresse)) return null;
  if (doc.url && doc.canonical_url && originaleAdresse(doc.canonical_url, land)?.identitaet !== adresse.identitaet) return null;
  try {
    const publikationstag = datumAusArtikelstand(doc, land, adresse);
    return { art: adresse.art, originalUrl: adresse.url, publikationstag: publikationstag && publikationstag <= heute ? publikationstag : null };
  } catch { return null; }
}

function projektion(land, proVorgang, rohQuellen, heute) {
  const bindungen = new Map();
  for (const [vorgang, quellen] of proVorgang) {
    for (const sichtbar of quellen) {
      const key = sichtbar.adresse.identitaet;
      const treffer = liste(rohQuellen?.[vorgang]).filter(doc =>
        (!sichtbar.id || doc?.id === sichtbar.id) &&
        originaleAdresse(doc?.url || doc?.canonical_url, land)?.identitaet === key);
      if (!treffer.length) continue;
      const [doc] = treffer;
      const vorher = bindungen.get(key);
      // Verschiedene Stände derselben sichtbaren URL bleiben ohne eindeutige Bindung.
      if (treffer.length !== 1 || (vorher && vorher.id !== doc?.id) || vorher === null) {
        bindungen.set(key, null);
        continue;
      }
      const beleg = quellenbeleg(doc, land, sichtbar, heute);
      bindungen.set(key, beleg ? { id: doc.id, beleg } : null);
    }
  }
  const belege = [...bindungen.values()].filter(Boolean).slice(0, MAX_BELEGE).map(value => value.beleg);
  return belege.length ? { version: 1, ebene: "land", land, coverage: "partial", belege } : null;
}

module.exports = { profilLand, sichtbareOriginale, projektion };
