"use strict";

const assert = require("node:assert/strict");
const { keinFernzugriff, historischerPrueftransport } = require("./historischer-prueftransport");
const { ausfuehren } = require("./github-briefingnachweis-500");
const { PROJECT_URL } = require("./github-fachzyklus-a");
const { manifest } = require("./fixtures/nachweis-null500");

(async () => {
  const originalFetch = globalThis.fetch;
  let fernaufrufe = 0;
  const sha = "a".repeat(40);
  const env = {
    GITHUB_REPOSITORY: "ernisch/helmut-pilot", GITHUB_REF: "refs/heads/main", GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_SHA: sha, HELMUT_PRODUCTION_COMMIT: sha, HELMUT_NACHWEIS_TAG: "2026-09-09", SUPABASE_URL: PROJECT_URL,
    HELMUT_NACHWEIS_TESTFENSTER: manifest.laufId, SUPABASE_SERVICE_ROLE_KEY: "fixture", HELMUT_CRON_SECRET: "fixture"
  };
  try {
    globalThis.fetch = async () => { fernaufrufe++; throw new Error("Fernzugriff im Test"); };
    await assert.rejects(keinFernzugriff, /historischer-nachweis-nur-offline/);
    for (const fetchFn of [undefined, globalThis.fetch]) {
      assert.equal(historischerPrueftransport(fetchFn), keinFernzugriff);
      assert.equal((await ausfuehren({ env, fetchFn })).grund, "nachweis-production-nicht-bestaetigt");
    }
    let offlineAufrufe = 0;
    const testTransport = async () => { offlineAufrufe++; return { status: 404 }; };
    assert.equal(historischerPrueftransport(testTransport), testTransport);
    assert.equal((await ausfuehren({ env, fetchFn: testTransport })).grund, "nachweis-production-nicht-bestaetigt");
    assert.equal(offlineAufrufe, 1);
    assert.equal(fernaufrufe, 0);
    console.log("PASS Historische Nachweise verwenden nur eingespielte Testantworten. Fernaufrufe: 0.");
  } finally {
    globalThis.fetch = originalFetch;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
