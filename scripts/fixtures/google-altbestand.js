"use strict";

// Eingefrorener Altbestand: die Google-News-Wege, die bis 01.01.2027 im Katalog standen. In der
// Datenbank liegen sie bis Schritt H des Abbauplans als ausgeschaltete Zeilen. Tests prüfen
// damit, dass der Code mit diesen Zeilen ohne Katalogeintrag richtig umgeht. Kein Produktcode
// liest diese Datei. Ein Personenname ist neutral ersetzt.
const daten = require("./google-altbestand-20270101.json");

const klon = (wert) => JSON.parse(JSON.stringify(wert));
const altwege = klon(daten.wege);

// Quellenform, wie sie ein gespeicherter Altauftrag trägt.
function altquelle(id) {
  const w = altwege.find((x) => x.id === id);
  if (!w) throw new Error("Kein Google-Altweg: " + id);
  return { id: w.id, name: w.name, type: w.type, url: w.url, rssUrl: w.url, rssUrls: [w.url],
    crawlMethod: "rss", priority: w.priority, active: false, maxItems: w.max || 16, lastCrawledAt: null };
}

// Dieselben Wege als Datenbankzeilen. Vorgabe: ausgeschaltet wie in der Datenbank.
function altzeilen({ status = "paused", activation_mode = "manual" } = {}) {
  return {
    publishers: klon(daten.herausgeber).map((p) => ({ ...p, trust: "unbekannt", lifecycle_status: "active" })),
    retrievalPaths: altwege.map((w) => ({
      id: "rp-" + w.id, legacy_source_id: w.id, publisher_id: w.herausgeber, name: w.name,
      method: "googlenews_search", url: w.url, query: null, parser: "googlenews-batchexecute",
      priority: w.priority, status, activation_mode, is_critical: w.critical === true, max_items: w.max || 16,
      represents_type: w.vertritt || null, expected_frequency: null
    })),
    packagePaths: altwege.flatMap((w) => w.pakete.map((key) => ({ package_id: "pkg-" + key, retrieval_path_id: "rp-" + w.id })))
  };
}

// Ergänzt ein Katalogabbild um die Altzeilen, ohne vorhandene Zeilen zu ersetzen.
const mitAltbestand = (katalog, optionen) => mitAltbestandZeilen(katalog, altzeilen(optionen));
function mitAltbestandZeilen(katalog, alt) {
  const pfade = new Set(katalog.retrievalPaths.map((p) => p.id));
  const herausgeber = new Set((katalog.publishers || []).map((p) => p.id));
  return { ...katalog,
    publishers: [...(katalog.publishers || []), ...alt.publishers.filter((p) => !herausgeber.has(p.id))],
    retrievalPaths: [...katalog.retrievalPaths, ...alt.retrievalPaths.filter((p) => !pfade.has(p.id))],
    packagePaths: [...katalog.packagePaths, ...alt.packagePaths.filter((p) => !pfade.has(p.retrieval_path_id))] };
}

// Landesmodul wie in der Datenbank: heutiger Code-Stand plus die alten Landeswege im
// gemessenen Zustand vom 26.07.2026 (needs_review/manual).
function landesbestand(seed) {
  const alt = altzeilen({ status: "needs_review", activation_mode: "manual" });
  const land = (id) => /^rp-(?:be|bb)-/.test(id);
  return mitAltbestandZeilen(seed, { publishers: [], retrievalPaths: alt.retrievalPaths.filter((p) => land(p.id)),
    packagePaths: alt.packagePaths.filter((p) => land(p.retrieval_path_id)) });
}

module.exports = { altwege, altquelle, altzeilen, mitAltbestand, landesbestand };
