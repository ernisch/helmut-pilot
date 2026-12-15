"use strict";

const assert = require("node:assert/strict");
const { keinFernzugriff, historischerPrueftransport } = require("./historischer-prueftransport");
const { pruefe, STATUS_URL } = require("./github-laufzeitpruefung");

(async () => {
  const originalFetch = globalThis.fetch;
  let fernaufrufe = 0;
  const sha = "a".repeat(40);
  const env = { HELMUT_PRODUCTION_COMMIT: sha, GITHUB_SHA: sha, HELMUT_CRON_SECRET: "fixture" };
  try {
    globalThis.fetch = async () => { fernaufrufe++; throw new Error("Fernzugriff im Test"); };
    await assert.rejects(keinFernzugriff, /historischer-nachweis-nur-offline/);
    for (const fetchFn of [undefined, globalThis.fetch]) {
      assert.equal(historischerPrueftransport(fetchFn), keinFernzugriff);
      assert.equal((await pruefe({ env, fetchFn })).grund, "historischer-nachweis-nur-offline");
    }
    let offlineAufrufe = 0;
    const testTransport = async url => {
      offlineAufrufe++;
      assert.equal(new URL(url).hostname, "historischer-nachweis.invalid");
      return { status: 404 };
    };
    assert.equal(historischerPrueftransport(testTransport), testTransport);
    assert.equal((await pruefe({ env, fetchFn: testTransport })).httpStatus, 404);
    assert.equal(new URL(STATUS_URL).hostname, "historischer-nachweis.invalid");
    assert.equal(offlineAufrufe, 1);
    assert.equal(fernaufrufe, 0);
    console.log("PASS Historische Nachweise verwenden nur eingespielte Testantworten. Fernaufrufe: 0.");
  } finally {
    globalThis.fetch = originalFetch;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
