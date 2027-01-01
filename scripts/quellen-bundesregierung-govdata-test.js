"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const https = require("node:https");
const vm = require("node:vm");
const G = require("../lib/helmut/quellen-bundesregierung-govdata");
const C = require("../lib/helmut/crawler");
const D = require("../lib/helmut/dedup");
const H = require("../lib/helmut/quellen-hinweis");
const A = require("../lib/helmut/quellenarchitektur/catalog");
const { amtlicheFassungsgleichheit } = require("../lib/helmut/quellenstand-bindung");
const { amtlicheMorgenPrioritaet } = require("../lib/helmut/source-demand");
const { standHash } = require("../lib/helmut/roh-quellenstaende");

const adresse = "https://www.bundesregierung.de/breg-de/aktuelles/oeffentlicher-beschluss-2467474";
const text = "Das Presseamt hat die förmliche Einladung am Vormittag auf dem Regierungsportal veröffentlicht.";
const listenEintrag = (ziel, haupttext = text) => `<item><title>Öffentlicher Beschluss</title><link>${ziel}</link><pubDate>Fri, 18 Dec 2026 11:55:00 +0100</pubDate><text><![CDATA[${haupttext}]]></text></item>`;
const original = listenEintrag(adresse.replace("https://www.bundesregierung.de", ""));
const fremd = listenEintrag("https://example.invalid/breg-de/aktuelles/fremder-artikel-2467475");
const feed = `<?xml version="1.0" encoding="UTF-8"?><items>${original}${fremd}</items>`;
const antwort = (body, finalUrl = G.URL_XML) => async (url) => {
  assert.equal(url, G.URL_XML);
  return { body, finalUrl };
};

(async () => {
  const [artikel, ...weitere] = await C.crawlSource(G.QUELLE, { fetchUrl: antwort(feed) });
  assert.equal(weitere.length, 0);
  assert.equal(artikel.url, adresse);
  assert.equal(artikel.publishedAt, "2026-12-18T10:55:00.000Z");
  assert.equal(artikel.content, text);
  assert.equal(artikel.imageUrl, null);
  const roh = D.toRawDocumentRow(artikel);
  assert.equal(roh.summary, text);
  assert.equal(roh.raw.parlamentsdatenHerkunft.scope, "licensed_rss_excerpt");
  const notice = H.quellenhinweisFelder(roh, roh.canonical_url).sourceNotice;
  assert.equal(notice.originalUrl, adresse);
  assert.equal(notice.text, G.QUELLE.name);
  const client = fs.readFileSync(require.resolve("../client.js"), "utf8");
  const start = client.indexOf("function sourceNoticeHref");
  const ende = client.indexOf("function bundespulsPublicationUnknown", start);
  assert.ok(start >= 0 && ende > start);
  const { boundSourceNotice, regierungGovdataNoticeUrl } = vm.runInNewContext(`${client.slice(start, ende)}\n({ boundSourceNotice, regierungGovdataNoticeUrl });`, { URL });
  const quelleAnzeige = { sourceId: G.ID, publishedAt: roh.published_at, sourceNotice: notice };
  assert.equal(boundSourceNotice(quelleAnzeige, roh.canonical_url), notice);
  assert.equal(boundSourceNotice(quelleAnzeige, "https://example.invalid/artikel"), null);
  assert.equal(boundSourceNotice({ ...quelleAnzeige, sourceNotice: { ...notice, licenseUrl: "https://example.invalid/" } }, roh.canonical_url), null);
  assert.equal(H.quellenhinweis({ ...roh, summary: "Ein übertragener Text ohne Bindung." }), null);
  assert.equal(H.quellenhinweis({ ...roh, published_at: "2026-12-20T10:55:00.000Z" }), null);
  assert.deepEqual(H.quellenhinweisFelder(roh, "https://example.invalid/falsche-adresse"), {});
  const direkt = { ...roh, source_id: "bundesregierung", source_name: "Bundesregierung", raw: {} };
  assert.equal(amtlicheFassungsgleichheit(direkt, roh), true);
  assert.equal(amtlicheFassungsgleichheit({ ...direkt, summary: `${text} Die Meldung nennt außerdem den Ablauf.` }, roh), false);
  assert.equal(amtlicheFassungsgleichheit({ ...direkt, summary: "Eine andere amtliche Aussage." }, roh), false);
  assert.equal(amtlicheFassungsgleichheit({ ...direkt, published_at: "2026-12-20T10:55:00.000Z" }, roh), false);
  const nachsatz = "Die nächste Sitzung ist nach der öffentlichen Mitteilung für den kommenden Montag vorgesehen. ".repeat(16);
  const lang = `${text} ${nachsatz}Der Beschluss gilt ab Januar.`;
  const neu = `${text} ${nachsatz}Der Beschluss gilt erst ab März.`;
  const [alterAuszug, neuerAuszug] = await Promise.all([lang, neu].map(async (wert) => {
    const [stand] = await C.crawlSource(G.QUELLE, { fetchUrl: antwort(`<items>${listenEintrag(adresse, wert)}</items>`) });
    return D.toRawDocumentRow(stand);
  }));
  assert.equal(alterAuszug.summary, neuerAuszug.summary);
  assert.notEqual(standHash(alterAuszug), standHash(neuerAuszug));
  assert.equal(amtlicheFassungsgleichheit({ ...direkt, summary: lang }, alterAuszug), true);
  assert.equal(amtlicheFassungsgleichheit({ ...direkt, summary: lang }, neuerAuszug), false);

  // Die Länge ist begrenzt, endet an einem ganzen Satz und gibt einem langen ersten Satz trotzdem einen Text.
  assert.ok(alterAuszug.summary.length > 240 && alterAuszug.summary.length <= G.TEXT_MAX && alterAuszug.summary.endsWith("."));
  assert.equal(G.TEXT_MAX, 1200);
  const langerSatz = `${"Das Presseamt veröffentlicht die förmliche Einladung am Vormittag auf dem Regierungsportal und ".repeat(4)}nennt den Ablauf.`;
  const [langerAnfang] = await C.crawlSource(G.QUELLE, { fetchUrl: antwort(`<items>${listenEintrag(adresse, langerSatz)}</items>`) });
  assert.equal(langerAnfang.content, langerSatz);
  assert.match(notice.changes, /^Gekürzter Auszug .*Namensnennung – Version 2\.0 \(www\.govdata\.de\/dl-de\/by-2-0\)\.$/u);

  // Namen mit Sonderzeichen stehen kodiert in der Adresse. Kodierte Pfadzeichen bleiben gesperrt.
  const kodiert = adresse.replace("oeffentlicher-beschluss", "treffen-mit-p%C3%A9gard-und-naus%C4%97da");
  const [mitNamen] = await C.crawlSource(G.QUELLE, { fetchUrl: antwort(`<items>${listenEintrag(kodiert.replace("https://www.bundesregierung.de", ""))}</items>`) });
  const nameRoh = D.toRawDocumentRow(mitNamen), nameHinweis = H.quellenhinweisFelder(nameRoh, nameRoh.canonical_url).sourceNotice;
  assert.equal(nameRoh.url, kodiert); assert.equal(nameRoh.summary, text);
  assert.equal(boundSourceNotice({ sourceId: G.ID, publishedAt: nameRoh.published_at, sourceNotice: nameHinweis }, nameRoh.canonical_url), nameHinweis);
  for (const falsch of ["%2F", "%2e%2e", "%25", "%3F", "%00", "%C3", "é", "%C0%AF", "%C1%9C"]) assert.equal(G.originalAdresse(adresse.replace("beschluss", `x${falsch}y`)), false, falsch);

  // %C0 und %C1 sind nie gültiges UTF-8. Die App folgt derselben Regel wie der Server.
  for (const falsch of ["%C0%AF", "%C1%9C"]) {
    const url = adresse.replace("beschluss", `x${falsch}y`);
    assert.equal(regierungGovdataNoticeUrl(url), "", falsch);
  }
  assert.equal(regierungGovdataNoticeUrl(kodiert), kodiert);

  const [metadata] = await C.crawlSource(G.QUELLE, { fetchUrl: antwort(`<items>${listenEintrag(adresse, `Copyright vorbehalten. ${text}`)}</items>`) });
  const gesperrt = D.toRawDocumentRow(metadata);
  assert.equal(gesperrt.summary, null);
  assert.equal(H.quellenhinweis(gesperrt).scope, "title_link_metadata");
  assert.equal(H.istNurFeedDokument(gesperrt), true);
  const privat = listenEintrag(adresse, `Die Verwendung des Textes ist nur für private, nichtkommerzielle Zwecke gestattet. ${text}`);
  const mitLizenzfeld = original.replace("</item>", "<license>Nur für private und nichtkommerzielle Verwendung</license></item>");
  const mitLizenzlink = original.replace("</item>", '<license href="https://example.invalid/nutzungsbedingungen" /></item>');
  for (const eintrag of [privat, mitLizenzfeld, mitLizenzlink]) {
    const [nurTitel] = await C.crawlSource(G.QUELLE, { fetchUrl: antwort(`<items>${eintrag}</items>`) });
    const dokument = D.toRawDocumentRow(nurTitel);
    assert.equal(dokument.summary, null);
    assert.equal(H.quellenhinweis(dokument).scope, "title_link_metadata");
  }

  const originalesGet = https.get;
  const abrufe = [];
  let antwortkopf = { statusCode: 302, headers: { location: "https://example.invalid/anderes.xml" } };
  try {
    https.get = (url, _optionen, empfangen) => {
      abrufe.push(url);
      const request = new EventEmitter();
      const response = Object.assign(new EventEmitter(), antwortkopf, { destroy() {} });
      queueMicrotask(() => empfangen(response));
      return request;
    };
    await assert.rejects(C.crawlSource(G.QUELLE), /govdata-antwort-nicht-gebunden/u);
    antwortkopf = { statusCode: 200, headers: { "tdm-reservation": "1" } };
    await assert.rejects(C.crawlSource(G.QUELLE), /govdata-nutzungsvorbehalt/u);
    assert.deepEqual(abrufe, [G.URL_XML, G.URL_XML]);
  } finally { https.get = originalesGet; }

  await assert.rejects(C.crawlSource(G.QUELLE, { fetchUrl: antwort(feed, "https://example.invalid/export.xml") }), /govdata-antwort-nicht-gebunden/u);
  await assert.rejects(C.crawlSource(G.QUELLE, { fetchUrl: antwort(`<items>${original}`) }), /govdata-xml-ungueltig/u);
  // Die Datei ist ein Archiv und nie leer. Ohne Eintrag gilt der Abruf als gescheitert, sonst wäre der Pflichtbereich grün ohne Inhalt.
  for (const leer of ["<items></items>", '<?xml version="1.0" encoding="UTF-8"?>\n<items>\n</items>'])
    await assert.rejects(C.crawlSource(G.QUELLE, { fetchUrl: antwort(leer) }), /govdata-datei-leer/u);
  await assert.rejects(C.crawlSource(G.QUELLE, { fetchUrl: antwort(`<!DOCTYPE items SYSTEM "https://example.invalid/dtd">${feed}`) }), /govdata-antwort-nicht-gebunden/u);
  assert.equal(C.normalizeRawItem({ title: artikel.title, url: adresse, content: text, publishedAt: artikel.publishedAt },
    { ...G.QUELLE, rssUrl: "https://example.invalid/anderer-feed.xml" }), null);
  assert.equal(amtlicheMorgenPrioritaet(G.QUELLE), 50);
  const path = A.buildCatalog().retrievalPaths.find(item => item.id === `rp-${G.ID}`);
  assert.equal(path?.status, "paused");
  assert.equal(path?.activation_mode, "manual");
  // Die Datei trägt nur den Teil „Texte der Pressemitteilungen“. Kabinettsthemen stehen allein im RSS-Feed und bleiben
  // Überschriften. Er trägt den anderen Teil, und die Verwaltung nennt diese Grenze.
  assert.deepEqual(path?.coverage_classes, ["regierung_bund"]);
  const katalog = A.buildCatalog(), ID = `rp-${G.ID}`;
  katalog.retrievalPaths = katalog.retrievalPaths.map(p => p.id === ID ? { ...p, status: "healthy", activation_mode: "auto" }
    : p.id === "rp-bundesregierung" ? { ...p, status: "healthy" } : p);
  const profil = { id: "x", fullName: "Synthetische Person X", party: "SPD", profileActive: true, politische_ebene: "bundestag",
    parliamentType: "Bundestag", bundesland: "Berlin", state: "Berlin", focusTopics: ["Arbeit und Soziales"] };
  const bereiche = require("../lib/helmut/morgen-abdeckung").planFuerMandat(profil, katalog);
  const regierung = bereiche.filter(b => b.name.startsWith("Mitteilungen der Bundesregierung (Bund Basis): "));
  assert.deepEqual(regierung.map(b => [b.name.split(": ")[1], b.pfade.map(p => p.id), Boolean(b.nurUeberschriften)]),
    [["Texte der Pressemitteilungen", [ID], false], ["übrige Meldungen, nur Überschriften", ["rp-bundesregierung"], true]]);
  assert.match(regierung[1].hinweis, /Kabinettsthemen.*nur die Überschrift/u);
  assert.ok(bereiche.every(b => regierung.includes(b) || !b.pfade.some(p => p.id === ID)));
  const { nurTitel } = require("../lib/helmut/quellenrechte"), { toCrawlerSource } = require("../lib/helmut/quellenarchitektur/source-mode");
  const legacy = new Map(require("../lib/helmut/sources").v1Sources.map(q => [q.id, q]));
  assert.deepEqual(regierung.flatMap(b => b.pfade).map(p => [p.id, nurTitel(toCrawlerSource(p, legacy))]).sort(),
    [["rp-bundesregierung", true], [ID, false]]);
  const M = require("../lib/helmut/quellenarchitektur/source-mode"), { v1Sources } = require("../lib/helmut/sources");
  const plan = M.buildRelationalCrawlPlan({ ...katalog, legacySources: v1Sources, env: {}, profiles: [profil] });
  assert.ok(plan.aktiv.some(w => w.id === ID) && plan.aktiv.some(w => w.id === "rp-bundesregierung"));
  const eingeplant = M.planQuellenFuerProfil(plan, profil).find(q => q.id === G.ID);
  assert.ok(G.istQuelle(eingeplant));
  const vorher = M.buildRelationalCrawlPlan({ ...A.buildCatalog(), legacySources: v1Sources, env: {}, profiles: [profil] });
  assert.ok(!vorher.aktiv.some(w => w.id === ID));
  // Migration und Rückweg nennen genau die Werte des Katalogs.
  for (const name of ["", "rollback_"]) {
    const sql = fs.readFileSync(require.resolve(`../supabase/migrations/${name}20270101120000_bundesregierung_mitteilungen.sql`), "utf8");
    for (const wert of [path.id, path.publisher_id, path.legacy_source_id, path.name, path.method, path.url, path.parser]) assert.ok(sql.includes(`'${wert}'`), wert);
    assert.ok(sql.includes(`${path.priority}, 'auto', false, ${path.max_items})`) && !/update public\.|delete from public\.publishers/u.test(sql));
  }
  console.log("PASS GovData-Abruf, Originalbindung, Attribution, Textgrenze und inaktiver Katalogweg");
})().catch(error => { console.error(error); process.exitCode = 1; });
