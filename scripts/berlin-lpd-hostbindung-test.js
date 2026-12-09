"use strict";

// Helmut — Regressionstest: Hostbindung des LPD-Feedabrufs (09.12.2026).
// Befund Production 09.12.: jeder Abruf scheiterte mit `quellenkontext-hostwechsel`, weil der Dispatch
// `allowedHost: "www.berlin.de"` uebergab, `fetchUrlRoh` den Host aber OHNE "www." vergleicht.
// Kein Netz, keine DB. Der Test bildet die Pruefregel von fetchUrlRoh exakt nach.

const assert = require("assert");
const crawler = require("../lib/helmut/crawler");
const { BERLIN_LPD_FEED } = require("../lib/helmut/quellenarchitektur/source-mode");

function hostErlaubt(url, allowedHost) {
  const t = new URL(url);
  return t.protocol === "https:" && !t.username && !t.password && !t.port
    && t.hostname.replace(/^www\./, "") === allowedHost;
}

(async () => {
  const aufrufe = [];
  const source = { id: "rp-be-landesregierung", type: "government", crawlMethod: BERLIN_LPD_FEED.crawlMethod,
    url: "https://www.berlin.de/presse/pressemitteilungen/index/feed?page=1" };
  await crawler.crawlSource(source, {
    fetchUrl: async (url, tiefe, deps) => { aufrufe.push({ url, deps }); throw new Error("stop-nach-erstem-abruf"); }
  }).catch(() => null);
  assert.ok(aufrufe.length >= 1, "mindestens ein Feedabruf muss versucht werden");
  for (const { url, deps } of aufrufe) {
    assert.ok(hostErlaubt(url, deps.allowedHost),
      `allowedHost ${deps.allowedHost} passt nicht zu ${url} unter der Regel von fetchUrlRoh`);
  }
  console.log(`berlin-lpd-hostbindung-test: ${aufrufe.length} Abruf(e) geprueft — OK`);
})().catch(e => { console.error(e); process.exit(1); });
