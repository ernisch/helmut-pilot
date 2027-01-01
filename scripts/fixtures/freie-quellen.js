"use strict";

// Erfundene Antworten der drei freien Quellen vom 01.01.2027 (DIW Wochenbericht, EU-Vertretung, Amt für Statistik Berlin-Brandenburg) im Aufbau der echten Seiten (geprüft in quellen-diw-wochenbericht-test.js und quellen-amtlich-test.js).
// Das Bundesgesetzblatt ist in Production ausgeschaltet. Ruft Helmut es trotzdem ab, fehlt hier die Antwort und der Lauf wird rot.

const P = require("./live-plan"), { HOST: EU_HOST } = require("../../lib/helmut/quellen-amtlich").EU, DIW = "https://www.diw.de", STAT = "https://www.statistik-berlin-brandenburg.de";

function meldungen(ersterTag) {
  const gestern = P.vortag(ersterTag), jahr = gestern.slice(0, 4), heft = `${jahr}_04_1`;
  return [
    { quelle: "fach-diw-wochenbericht-rss", feed: `${DIW}/de/rss_publications.xml`, pfad: `/de/diw_01.c.9000001.de/publikationen/wochenberichte/${heft}/beispiel_teilzeit_nimmt_zu.html`, basis: DIW,
      titel: "Beispiel: Teilzeit nimmt weiter zu", satz: "Die Teilzeitquote ist nach einer erfundenen Auswertung im Jahr 2026 um zwei Punkte gestiegen.", gestern },
    { quelle: "amt-eu-vertretung-rss", feed: `https://${EU_HOST}/node/2/rss_de`, pfad: `/nachrichten-und-veranstaltungen/pressemitteilungen/beispielregeln-arbeitsschutz-${gestern}_de`, basis: `https://${EU_HOST}`,
      titel: "Beispielregeln zum Arbeitsschutz vorgestellt", satz: "Die erfundene Beispielverordnung soll nach diesem Testtext Beschäftigte auf Baustellen besser schützen.", gestern },
    { quelle: "amt-statistik-bbb-presse", feed: `${STAT}/presse/`, pfad: `/presse/${jahr}/021-beispiel-beschaeftigte-region`, basis: STAT,
      titel: "Mehr Beschäftigte in Beispielbetrieben", satz: "In den erfundenen Beispielbetrieben in Berlin und Brandenburg arbeiteten nach diesem Testtext 1,3 Tausend Menschen.", gestern }
  ].map(m => Object.freeze({ ...m, url: m.basis + m.pfad }));
}

const diwSeite = m => `<!doctype html><html><head><meta property="og:url" content="${m.url}"></head><body><header><h1 class="header_text">${m.titel}</h1></header>
  <div class="info_block" id="ab_1"><div class="col"><p><p>DIW Wochenbericht 4 / ${m.gestern.slice(0, 4)}, S. 41-48</p> <p><p><a class="info_link" href="/de/x.html">Mara A. Vorlage</a>, Jan Muster-Probe</p></p> </p></div></div>
  <section class="text_block collapsible"><div class="container"><div class="col-12"><div id="abstract"><h3>Abstract</h3><p>${m.satz} Besonders stark war der Anstieg in diesem Beispiel bei kleinen Betrieben.</p></div></div></div></section>
  <section class="library_info"><p>Die Publikation ist gemäß der Creative-Commons-Lizenz CC-BY-4.0 nachnutzbar: <a class="library_info_link" href="https://creativecommons.org/licenses/by/4.0/">https://creativecommons.org/licenses/by/4.0/</a></p></section></body></html>`;
const euSeite = m => `<html><head><link rel="canonical" href="${m.url}" /></head><body><main><h1 class="ecl-page-header__title"><span>${m.titel}</span></h1>
  <article dir="ltr"><div class="ecl"><p>${m.satz}</p><p>Der zweite Absatz dieses Testtextes ist ebenfalls lang genug und bleibt erhalten.</p></div></article></main>
  <footer><a href="https://commission.europa.eu/legal-notice_de" class="ecl-link">Rechtlicher Hinweis</a></footer></body></html>`;
const statSeite = m => `<html><head><link rel="canonical" href="${m.url}"/></head><body><section class="afs-section pm-header-section"><h2>${m.titel}</h2></section>
  <section class="afs-section bg-white"><p><strong>${m.satz}</strong></p></section>
  <h3>Ähnliche Pressemitteilungen</h3><footer><p>Diese Seite steht unter einer <a href="http://creativecommons.org/licenses/by/3.0/de/">Creative Commons Namensnennung 3.0 Deutschland Lizenz</a> 2023</p></footer></body></html>`;
const diwFeed = m => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" ><channel><title>Publikationen des DIW Berlin</title><item><title>${m.titel}</title><link>${m.pfad}</link><category>DIW Wochenbericht</category>
  <description><![CDATA[Zusammenfassung: ${P.SPERRTEXT}<br />]]></description><author>Feed Autorin</author><pubDate>${P.rfc(m.gestern, "09:00")}</pubDate></item></channel></rss>`;
const statListe = m => `<html><body><h2>Presse</h2><article class="afs-item-result border-bottom"><div><span class="font-weight-600">${m.gestern.split("-").reverse().join(".")}</span>
  <span class="font-weight-light text-uppercase ps-3">Pressemitteilung</span></div><a href="${m.pfad}"><h4 class="h5">${m.titel}<span>: </span>Berlin und Brandenburg</h4></a><p class="teaser-text mb-lg-0">${P.SPERRTEXT}</p></article></body></html>`;

function antwort(url, ersterTag) {
  const html = body => ({ type: "text/html; charset=utf-8", body });
  const [diw, eu, stat] = meldungen(ersterTag), href = url.href;
  if (href === diw.feed) return { type: "application/rss+xml; charset=utf-8", body: diwFeed(diw) };
  if (href === eu.feed) return P.feed([{ url: eu.url, titel: eu.titel, zeit: P.rfc(eu.gestern, "09:00"), text: P.SPERRTEXT }]);
  if (href === stat.feed) return html(statListe(stat));
  return href === diw.url ? html(diwSeite(diw)) : href === eu.url ? html(euSeite(eu)) : href === `${stat.url}/` ? html(statSeite(stat)) : null;
}

module.exports = { meldungen, antwort };
