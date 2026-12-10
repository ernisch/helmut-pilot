"use strict";

const P = require("./lage-profilbezug");
const { berlinTagKey } = require("./briefing-frische");
const { artikelUrl } = require("./lage-quellenbeleg");
const Safety = require("./sourceSafety");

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

function vorbereitung(beleg, jetzt) {
  const stufen = beleg.belegteStufen;
  if (stufen.includes("tagesordnung")) return beleg.termin >= berlinTagKey(jetzt)
    ? "Die Tagesordnung bietet einen Anlass, die Beratungsunterlagen zusammenzustellen." : "";
  if (stufen.includes("empfehlung")) return "Die Ausschussempfehlung eignet sich zum Vergleich mit dem Gesetzentwurf.";
  if (stufen.some(stufe => ["beschluss", "ablehnung", "abstimmung", "beratung"].includes(stufe)))
    return "Anhand des belegten Verfahrensschritts lassen sich Änderungen und offene Fragen prüfen.";
  if (/\b(?:ist Thema einer Kleinen Anfrage|ist Gegenstand einer Kleinen Anfrage|Kleine Anfrage wurde (?:eingereicht|gestellt))\b/iu.test(beleg.text))
    return "Die Kleine Anfrage bietet einen Anlass, die Fragen und den Antwortstand zu prüfen.";
  if (stufen.includes("antrag")) return "Anhand des Antrags lassen sich die vorgeschlagenen Änderungen prüfen.";
  return "";
}

function grundlage(item, beleg, jetzt, profile, prioritaet, originalZumTagesanlass) {
  if (!item?.vorgangId || !item.knowledgeObjectId || !["Sofort reagieren", "Beobachten"].includes(item.decision)
    || !beleg) return null;
  const geeignet = b => {
    if (!b?.text || b.text.trim().length < 30) return false;
    const quelle = item.sources?.find(q => artikelUrl(q?.url) === b.url);
    if (!quelle || (quelle.linkType && quelle.linkType !== "direct")) return false;
    const link = Safety.assessLink(b.url);
    return link.https && !link.suspicious && !link.aggregator && ["hoch", "mittel"].includes(link.trust);
  };
  if (prioritaet) {
    const { anlass, rang } = prioritaet;
    const url = artikelUrl(anlass.beleg.url);
    const original = beleg.url === url ? beleg : originalZumTagesanlass?.(url);
    if (original?.url === url && geeignet(original)) return { url, text: original.text,
      grund: `${anlass.text || anlass.profilbezug.satz} ${anlass.recommendation}`, rang, gewicht: 0 };
  }

  const zweck = vorbereitung(beleg, jetzt);
  if (!zweck || !geeignet(beleg)) return null;
  // Ältere gebundene Pakete haben nur die damaligen profilgebundenen Treffer.
  // Jeder Fachbezug muss auch im ausgewählten Originalauszug vorkommen.
  const merkmale = item.matchedFeatures || [];
  const altprofil = {
    deputyCommittees: merkmale.filter(f => f.type === "ausschuss").map(f => f.value),
    focusTopics: merkmale.filter(f => f.type === "thema").map(f => f.value)
  };
  const bezug = P.bewerte({ headline: beleg.titel, was_ist_passiert: beleg.text }, profile || altprofil);
  if (!bezug.passt) return null;
  const erster = bezug.belege[0];
  const fachbezug = profile ? bezug.erklaerung.satz : `Fachbezug im Original: ${erster.wert}.`;
  return { url: beleg.url, text: beleg.text, grund: `${fachbezug} ${zweck}`, rang: null, gewicht: bezug.gewicht };
}

function ansicht(briefing, jetzt) {
  const gruppen = new Map();
  const prior = prioritaeten(briefing.currentHelmutState, jetzt);
  for (const item of briefing.items || []) {
    if (!item?.buero) continue;
    const gruppe = gruppen.get(item.vorgangId) || [];
    gruppe.push(item);
    gruppen.set(item.vorgangId, gruppe);
  }
  return [...gruppen.values()].filter(gruppe => gruppe.length === 1).map(([item]) => item)
    .filter(item => item.buero.rang === null || (prior.has(item.vorgangId)
      && artikelUrl(prior.get(item.vorgangId).anlass.beleg.url) === item.buero.url))
    .sort((a, b) => (a.buero.rang ?? Infinity) - (b.buero.rang ?? Infinity)
      || b.buero.gewicht - a.buero.gewicht || b.finalScore - a.finalScore)
    .flatMap(item => {
      const { id, vorgangId, knowledgeObjectId, title, displayTitle, decision, finalScore, buero } = item;
      const original = item.sources?.find(q => artikelUrl(q.url) === buero.url);
      if (!original) return [];
      const { url, title: originaltitel, name, sourceName, sourceNotice, linkType, publishedAt } = original;
      const quelle = { url, title: originaltitel, name, sourceName, sourceNotice, linkType, publishedAt, excerpt: buero.text };
      return [{ id, vorgangId, knowledgeObjectId, title, displayTitle, decision, finalScore,
        summary: buero.text, bueroBegruendung: buero.grund, primarySource: quelle, sources: [quelle] }];
    });
}

module.exports = { prioritaeten, grundlage, ansicht };
