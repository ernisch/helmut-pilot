"use strict";

// Zwei vorhandene, geschlossene Belegtypen im bestehenden Speicher-/DTO-Kanal.
// Keine allgemeine Lizenzfreigabe und keine Aenderung der Parlamentsregeln.
const P = require("./parlamentsdaten-herkunft");
const I = require("./quellen-irights-text-herkunft");
const R = require("./quellen-destatis-rss-stand");
const G = require("./quellen-bundesregierung-govdata");
const W = require("./quellen-wirtschaftsdienst");
function leseHerkunft(value) {
  if (G.claims(value)) return G.lese(value)?.beleg || null;
  if (W.beansprucht(value)) return W.lese(value);
  if (R.claimed(value)) return R.read(value);
  return I.istIrights(value) ? I.lese(value) : P.leseParlamentsdatenHerkunft(value);
}
function istNurFeedDokument(value) {
  return G.claims(value) || W.beansprucht(value) || R.claimed(value) || I.istIrights(value) || P.istParlamentsdatenDokument(value);
}
function quellenhinweis(value) {
  if (G.claims(value)) return G.hinweis(value);
  if (R.claimed(value)) return R.notice(value);
  return I.istIrights(value) ? I.hinweis(value) : P.parlamentsdatenQuellenhinweis(value);
}
function quellenhinweisFelder(value, displayedUrl) {
  if (G.claims(value)) {
    const sourceNotice = G.hinweis(value, displayedUrl);
    return sourceNotice ? { sourceNotice } : {};
  }
  if (R.claimed(value)) {
    const sourceNotice = R.notice(value);
    const canonical = require("./dedup").canonicalizeUrl;
    if (!sourceNotice || displayedUrl && displayedUrl !== sourceNotice.articleUrl
      && displayedUrl !== canonical(sourceNotice.articleUrl)) return {};
    return { sourceNotice: { ...sourceNotice, articleUrl: displayedUrl || sourceNotice.articleUrl } };
  }
  if (!I.istIrights(value)) {
    const staende=require("./dip-beratungsstand").anzeige(value,displayedUrl);
    return { ...P.quellenhinweisFelder(value, displayedUrl),...require("./parlamentsbelege-produkt").anzeige(value,displayedUrl),...(staende ? {
      dipBeratungsstaende:staende,dipDokumentUrl:displayedUrl||value.url||value.canonical_url } : {}) };
  }
  const sourceNotice = I.hinweis(value);
  return sourceNotice && (!displayedUrl || displayedUrl === sourceNotice.articleUrl) ? { sourceNotice } : {};
}
module.exports = { leseHerkunft, istNurFeedDokument, quellenhinweis, quellenhinweisFelder };
