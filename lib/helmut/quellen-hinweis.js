"use strict";

// Zwei vorhandene, geschlossene Belegtypen im bestehenden Speicher-/DTO-Kanal.
// Keine allgemeine Lizenzfreigabe und keine Aenderung der Parlamentsregeln.
const P = require("./parlamentsdaten-herkunft");
const I = require("./quellen-irights-text-herkunft");
const R = require("./quellen-destatis-rss-stand");
const G = require("./quellen-bundesregierung-govdata");
const W = require("./quellen-wirtschaftsdienst");
const F = require("./quellen-fachpublikationen");
const B = require("./quellen-iab-forum");
const DIW = require("./quellen-diw-wochenbericht");
const V = require("./quellen-oeffentliche-auftraege");
const A = require("./quellen-amtlich");
function leseHerkunft(value) {
  if (F.beansprucht(value)) return F.belegt(value)?.nachweis || null;
  if (G.claims(value)) return G.lese(value)?.beleg || null;
  if (W.beansprucht(value)) return W.lese(value);
  if (B.beansprucht(value)) return B.lese(value);
  if (DIW.beansprucht(value)) return DIW.lese(value);
  if (V.beansprucht(value)) return V.lese(value);
  if (A.beansprucht(value)) return A.lese(value);
  if (R.claimed(value)) return R.read(value);
  return I.istIrights(value) ? I.lese(value) : P.leseParlamentsdatenHerkunft(value);
}
function istNurFeedDokument(value) {
  return F.beansprucht(value) || G.claims(value) || W.beansprucht(value) || B.beansprucht(value) || DIW.beansprucht(value) || V.beansprucht(value) || A.beansprucht(value) || R.claimed(value) || I.istIrights(value) || P.istParlamentsdatenDokument(value);
}
function quellenhinweis(value) {
  if (F.beansprucht(value)) return F.hinweis(value);
  if (G.claims(value)) return G.hinweis(value);
  if (B.beansprucht(value)) return B.hinweis(value);
  if (DIW.beansprucht(value)) return DIW.hinweis(value);
  if (V.beansprucht(value)) return V.hinweis(value);
  if (A.beansprucht(value)) return A.hinweis(value);
  if (R.claimed(value)) return R.notice(value);
  return I.istIrights(value) ? I.hinweis(value)
    : require("./dip-reden").hinweis(value) || P.parlamentsdatenQuellenhinweis(value);
}
function quellenhinweisFelder(value, displayedUrl) {
  if (F.beansprucht(value)) {
    const sourceNotice = F.hinweis(value);
    const kanonisch = sourceNotice && require("./dedup").canonicalizeUrl(sourceNotice.articleUrl);
    if (!sourceNotice || (displayedUrl && displayedUrl !== sourceNotice.articleUrl && displayedUrl !== kanonisch)) return {};
    return { sourceNotice: { ...sourceNotice, articleUrl: displayedUrl || sourceNotice.articleUrl } };
  }
  if (G.claims(value)) {
    const sourceNotice = G.hinweis(value, displayedUrl);
    return sourceNotice ? { sourceNotice } : {};
  }
  if (R.claimed(value) || B.beansprucht(value) || DIW.beansprucht(value) || V.beansprucht(value) || A.beansprucht(value)) {
    const sourceNotice = quellenhinweis(value);
    const canonical = require("./dedup").canonicalizeUrl;
    if (!sourceNotice || displayedUrl && displayedUrl !== sourceNotice.articleUrl
      && displayedUrl !== canonical(sourceNotice.articleUrl)) return {};
    return { sourceNotice: { ...sourceNotice, articleUrl: displayedUrl || sourceNotice.articleUrl } };
  }
  if (!I.istIrights(value)) {
    const staende=require("./dip-beratungsstand").anzeige(value,displayedUrl);
    const rede = require("./dip-reden").hinweis(value);
    return { ...(rede && (!displayedUrl || displayedUrl === rede.articleUrl) ? { sourceNotice: rede }
      : P.quellenhinweisFelder(value, displayedUrl)),...require("./parlamentsbelege-produkt").anzeige(value,displayedUrl),...(staende ? {
      dipBeratungsstaende:staende,dipDokumentUrl:displayedUrl||value.url||value.canonical_url } : {}) };
  }
  const sourceNotice = I.hinweis(value);
  return sourceNotice && (!displayedUrl || displayedUrl === sourceNotice.articleUrl) ? { sourceNotice } : {};
}
module.exports = { leseHerkunft, istNurFeedDokument, quellenhinweis, quellenhinweisFelder };
