"use strict";

const P = require("./lage-profilbezug");
const { berlinTagKey } = require("./briefing-frische");
const { artikelUrl } = require("./lage-quellenbeleg");
const Safety = require("./sourceSafety");
const { hash } = require("./quellen-lektuerebeleg");
const VERSION = 2;
// Ohne Tagesthema bietet das Büro so viele belegte Vorgänge zur Vorbereitung an, nicht mehr.
const VORBEREITUNG_MAX = 3;
const DRINGLICH = ["Sofort reagieren", "Beobachten"];
const EIGENER_BEZUG = ["haupt", "stellvertretung", "aufgabe", "fachgebiet", "thema"];

function prioritaeten(stand, jetzt) {
  const ergebnis = new Map();
  const heute = berlinTagKey(jetzt);
  if (!stand?.primaryItem?.id || stand.primaryVorgangId !== stand.primaryItem.id || stand.errorState
    || ["empty", "error"].includes(stand.status) || !heute || berlinTagKey(stand.generatedAt) !== heute) return ergebnis;
  for (const [rang, item] of [stand.primaryItem, ...(stand.items || [])].entries()) {
    const anlass = rang === 0 ? stand.tagesAnlass : item.tagesAnlass;
    if (item.id && require("./briefing-bereichsvertrag").istTagesauftrag(anlass)
      && item.sourceIds?.includes(anlass.beleg.documentId) && artikelUrl(item.sourceUrl) === artikelUrl(anlass.beleg.url))
      ergebnis.set(item.id, { rang, anlass });
  }
  return ergebnis;
}

function vorbereitung(beleg) {
  const stufen = beleg.belegteStufen;
  if (stufen.includes("empfehlung")) return "Die Ausschussempfehlung eignet sich zum Vergleich mit dem Gesetzentwurf.";
  if (stufen.some(stufe => ["beschluss", "ablehnung", "abstimmung", "beratung"].includes(stufe)))
    return "Anhand des belegten Verfahrensschritts lassen sich Änderungen und offene Fragen prüfen.";
  if (/\b(?:ist Thema einer Kleinen Anfrage|ist Gegenstand einer Kleinen Anfrage|Kleine Anfrage wurde (?:eingereicht|gestellt))\b/iu.test(beleg.text))
    return "Die Kleine Anfrage bietet einen Anlass, die Fragen und den Antwortstand zu prüfen.";
  if (stufen.includes("antrag")) return "Anhand des Antrags lassen sich die vorgeschlagenen Änderungen prüfen.";
  return "";
}

function sachsaetze(beleg) {
  const { originalSaetze } = require("./briefing-sachbelege");
  const { docsShareEvent } = require("./vorgang-identity");
  return originalSaetze(beleg.text).filter(satz => docsShareEvent({ title: beleg.titel }, { title: satz },
    { satzDerselbenQuelle: true }).gleich);
}

function ausschuesse(item, beleg, profile) {
  const ebene = new Set([profile.parliamentType, profile.politische_ebene]
    .filter(v => typeof v === "string").map(v => v.trim().toLowerCase())
    .filter(v => ["bundestag", "landtag"].includes(v)));
  if (ebene.size !== 1 || (ebene.has("landtag") && !String(profile.state || profile.bundesland || "").trim())) return [];
  const gruppen = [profile.committees || profile.ausschuesse || profile.committee,
    profile.deputyCommittees || profile.stellvertretende_ausschuesse];
  const rollen = gruppen.flat().filter(rolle => typeof rolle === "string" && rolle.trim());
  if (!rollen.length) return [];
  const { briefingMandatsbezug } = require("./briefing-bereichsvertrag");
  const belege = sachsaetze(beleg).flatMap(satz => briefingMandatsbezug(
    { vorgang_id: item.vorgangId, was_ist_passiert: satz }, { summary: satz, title: "" }, profile)?.belege || []);
  return [...new Set(rollen.filter(rolle => belege.some(b =>
    ["haupt", "stellvertretung"].includes(b.art) && b.text.endsWith(": " + rolle))))];
}

// Ruhige Tage: amtlicher, frei nutzbarer Text mit Bezug zu eigenem Ausschuss oder Thema, unabhängig von der Dringlichkeit.
function zurVorbereitung(original, profile, heuteNeu) {
  const link = Safety.assessLink(original.url);
  if (link.category !== "offiziell" || link.trust !== "hoch" || require("./quellenrechte").recht(original.url).nutzung !== "frei"
    || original.belegteStufen.includes("tagesordnung")
    || !require("./briefing-textbeleg").istTextbelegt({ title: original.titel, summary: original.text })) return null;
  const bezug = P.bewerte({ headline: original.titel, was_ist_passiert: original.text }, profile);
  if (!bezug.belege.some(b => EIGENER_BEZUG.includes(b.art))) return null;
  return { version: VERSION, url: original.url, text: original.text, vorbereitung: true, rang: null, gewicht: bezug.gewicht,
    grund: `${bezug.erklaerung.satz} ${heuteNeu ? "Zur Vorbereitung geeignet." : "Zur Vorbereitung geeignet, kein neuer Tagesanlass."}` };
}

/** `redaktionellAusgelassen`: Eine bewusste Auslassung wird auch kein Thema zur Vorbereitung. */
function grundlage(item, beleg, profile, prioritaet, originalZumTagesanlass, redaktionellAusgelassen = false) {
  if (!item?.vorgangId || !item.knowledgeObjectId || !beleg || !profile) return null;
  const dringlich = DRINGLICH.includes(item.decision);
  const geeignet = b => {
    if (!b?.text || b.text.trim().length < 30 || b.belegteStufen.includes("tagesordnung-ungeklaert")) return false;
    const quelle = item.sources?.find(q => artikelUrl(q?.url) === b.url);
    if (!quelle || (quelle.linkType && quelle.linkType !== "direct")) return false;
    const link = Safety.assessLink(b.url);
    return link.https && !link.suspicious && !link.aggregator && ["hoch", "mittel"].includes(link.trust);
  };
  const amSachverhalt = b => {
    if (!b?.text) return b;
    const { originalSaetze, verfahren } = require("./briefing-sachbelege");
    // Der Stand einer Drucksache ist ihre Dokumentart, nicht eine Behauptung im Text.
    const istDrucksache = Boolean(require("./drucksachen-karte").drucksache(b.url));
    const gesamt = originalSaetze(b.text);
    if (gesamt.length <= 1) return b;
    const saetze = sachsaetze(b);
    if (saetze.length === gesamt.length) return b;
    return { ...b, text: saetze.join(" "), belegteStufen: istDrucksache ? b.belegteStufen : saetze.map(s => verfahren(s)?.art).filter(Boolean) };
  };
  const ganzerBeleg = beleg;
  beleg = amSachverhalt(beleg);
  const mitProfilRevision = (original, felder) => {
    const quelle = item.sources?.find(q => artikelUrl(q?.url) === original.url);
    return quelle?.documentId && Number.isFinite(Date.parse(profile.updatedAt))
      ? { ...felder, profilRevision: profile.updatedAt } : felder;
  };
  if (dringlich && prioritaet) {
    const { anlass, rang } = prioritaet;
    const url = artikelUrl(anlass.beleg.url);
    const original = beleg.url === url ? beleg : amSachverhalt(originalZumTagesanlass?.(url));
    if (original?.url === url && geeignet(original)
      && (!original.belegteStufen.includes("tagesordnung") || anlass.beleg.terminOriginal))
      return mitProfilRevision(original, { version: VERSION, url, text: original.text, ausschuesse: ausschuesse(item, original, profile),
      grund: `${anlass.text || anlass.profilbezug.satz} ${anlass.recommendation}`, rang, gewicht: 0 });
  }

  const zweck = vorbereitung(beleg);
  const bezug = dringlich && zweck && geeignet(beleg)
    ? P.bewerte({ headline: beleg.titel, was_ist_passiert: beleg.text }, profile) : null;
  if (!bezug?.passt) {
    // Eine Drucksache hat einen Gegenstand; ihr gebundener Auszug bleibt ganz. Ein Artikel kann mehrere mischen.
    const quelle = require("./drucksachen-karte").drucksache(ganzerBeleg.url) ? ganzerBeleg : beleg;
    const ruhig = !redaktionellAusgelassen && geeignet(quelle) ? zurVorbereitung(quelle, profile, Boolean(prioritaet || item.aktuellerInformationsbeleg)) : null;
    return ruhig && mitProfilRevision(quelle, { ...ruhig, ausschuesse: ausschuesse(item, quelle, profile) });
  }
  return mitProfilRevision(beleg, { version: VERSION, url: beleg.url, text: beleg.text, ausschuesse: ausschuesse(item, beleg, profile),
    grund: `${bezug.erklaerung.satz} ${zweck}`, rang: null, gewicht: bezug.gewicht });
}

function ansicht(briefing, jetzt) {
  const gruppen = new Map();
  const prior = prioritaeten(briefing.currentHelmutState, jetzt);
  for (const item of briefing.items || []) {
    if (!item?.vorgangId) continue;
    const gruppe = gruppen.get(item.vorgangId) || [];
    gruppe.push(item);
    gruppen.set(item.vorgangId, gruppe);
  }
  return [...gruppen.values()].filter(gruppe => gruppe.length === 1).map(([item]) => item)
    .filter(item => item.buero?.version === VERSION && Array.isArray(item.buero.ausschuesse))
    .filter(item => item.buero.rang === null || (prior.has(item.vorgangId)
      && artikelUrl(prior.get(item.vorgangId).anlass.beleg.url) === item.buero.url))
    .sort((a, b) => Number(Boolean(a.buero.vorbereitung)) - Number(Boolean(b.buero.vorbereitung))
      || (a.buero.rang ?? Infinity) - (b.buero.rang ?? Infinity)
      || b.buero.gewicht - a.buero.gewicht || b.finalScore - a.finalScore)
    .flatMap(item => {
      const { id, vorgangId, knowledgeObjectId, title, displayTitle, decision, finalScore, buero } = item;
      const original = item.sources?.find(q => artikelUrl(q.url) === buero.url);
      if (!original) return [];
      const { url, title: originaltitel, name, sourceName, sourceNotice, linkType, publishedAt } = original;
      const quelle = { url, title: originaltitel, name, sourceName, sourceNotice, linkType, publishedAt, excerpt: buero.text,
        ...(original.documentId ? { documentId: original.documentId } : {}) };
      const ausschuesse = buero.ausschuesse;
      const quellenbindung = hash({ version: VERSION, vorgangId, knowledgeObjectId, title, displayTitle, quelle, ausschuesse });
      return [{ id, vorgangId, knowledgeObjectId, title, displayTitle, decision, finalScore,
        ...(buero.vorbereitung ? { bueroVorbereitung: true } : {}), summary: buero.text, bueroBegruendung: buero.grund, bueroAusschuesse: ausschuesse,
        ...(buero.profilRevision ? { bueroProfilRevision: buero.profilRevision } : {}),
        bueroQuellenbindung: quellenbindung, primarySource: quelle, sources: [quelle] }];
    });
}

/** Themen für die App. Vorgänge zur Vorbereitung erscheinen nur, wenn es kein Tagesthema gibt, je Dokument und Titel einmal. */
function angebot(briefing, jetzt) {
  const alle = ansicht(briefing, jetzt), tagesthemen = alle.filter(t => !t.bueroVorbereitung);
  if (tagesthemen.length) return tagesthemen;
  const gleich = (a, b) => a.primarySource.url === b.primarySource.url || (a.displayTitle || a.title) === (b.displayTitle || b.title);
  return alle.filter((t, i) => alle.findIndex(a => gleich(a, t)) === i).slice(0, VORBEREITUNG_MAX);
}

/** Erlaubt die Bewertung einen Entwurf zu diesem serverseitig gebauten Thema? */
const entwurfErlaubt = thema => DRINGLICH.includes(thema?.decision) || thema?.bueroVorbereitung === true;

module.exports = { VORBEREITUNG_MAX, prioritaeten, grundlage, ansicht, angebot, entwurfErlaubt };
