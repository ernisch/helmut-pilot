"use strict";

// Diese Prüfpfade gehören zu abgelösten Betriebsaufträgen. Ihre Fixtures
// verwenden ausdrücklich eingespeiste HTTP-Antworten.
async function keinFernzugriff() {
  throw new Error("historischer-nachweis-nur-offline");
}

function historischerPrueftransport(fetchFn) {
  return typeof fetchFn === "function" && fetchFn !== globalThis.fetch ? fetchFn : keinFernzugriff;
}

module.exports = { keinFernzugriff, historischerPrueftransport };
