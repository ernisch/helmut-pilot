"use strict";

// App-Lesepfad: Ein gespeichertes Paket von vor dem Anzeigetitel-Adapter wird
// EINMALIG durch die frische, rein lesende 0-KI-Ansicht ersetzt. Danach (mit
// gespeicherten displayTitle) gilt wieder unveraendert das gespeicherte Paket.
// Keine Production-Daten, kein Netz, kein Modell, keine Schreibaufrufe.
const A = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const quelle = { title: "Folgen des Urteils des Bundesarbeitsgerichts zur Beitragspflicht von Betrieben",
  url: "https://example.invalid/dokument", publishedAt: "2026-12-03T00:00:00Z" };
const storedItem = { id: "item-1", vorgangId: "vg-1", decision: "Sofort reagieren", finalScore: 74,
  title: "Die AfD-Fraktion hat im Bundestag eine Kleine Anfrage zu den Folgen eines Urteils eingebracht.",
  summary: "Die AfD-Fraktion hat im Bundestag eine Kleine Anfrage zu den Folgen eines Urteils eingebracht.",
  primarySource: quelle, sources: [quelle] };
const freshItem = { ...storedItem, displayTitle: "Folgen des Urteils des Bundesarbeitsgerichts" };
const lage = { available: true, vorgaenge: [{ vorgangId: "vg-1", displayTitle: "Lagekarte" }] };
const leer = { mentions: [], dynamics: [], articles: [], environment: { party: [], committees: [], constituency: [] } };

const gleich = (a, b, text) => A.equal(JSON.stringify(a), JSON.stringify(b), text);

function fixture({ stored, fresh = null, previewMode = false, limit = 5000 } = {}) {
  const calls = { build: 0, lage: 0, writes: 0 };
  const source = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const start = source.indexOf("async function latestBriefingPayload(");
  const end = source.indexOf("\n// opts.slot", start);
  A.ok(start > 0 && end > start, "latestBriefingPayload gefunden");
  const tagespaket = { lese: async () => ({ briefing: structuredClone(stored), frischeKontext: null }) };
  const radar = {
    lese: async () => [],
    ergaenze: (briefing) => ({ ...briefing, currentRadarState: structuredClone(leer) })
  };
  const sandbox = {
    url: new URL("https://local.invalid/api/briefing"),
    previewMode, compact: true, storageModul: {},
    v3StoreReady: () => true,
    quellenTagesbetrieb: { zeiten: () => ({ frist: limit, redaktionsschluss: 1 }) },
    withTimeout: (versprechen) => versprechen,
    prepareBriefingResponse: (wert) => wert,
    radarVeroeffentlichungen: radar,
    buildLageBriefing: async () => { calls.lage++; return structuredClone(lage); },
    buildV3Briefing: async () => {
      calls.build++;
      if (!fresh) return { available: false, reason: "keine-vorgaenge", items: [] };
      return structuredClone(fresh);
    },
    require: (name) => {
      if (name === "./lib/helmut/tagespaket-auslieferung") return tagespaket;
      if (name === "./lib/helmut/radar-veroeffentlichungen") return radar;
      if (name === "./lib/helmut/parlamentsbelege-produkt") return { ergaenzeAusgabe: async (b) => b };
      if (name === "./lib/helmut/briefing-speicher") throw new Error("kein historischer Pfad erwartet");
      if (name === "./lib/helmut/publication-eligibility") throw new Error("kein Publikationspfad erwartet");
      throw new Error("Unerwartetes Modul: " + name);
    }
  };
  const fn = vm.runInNewContext(source.slice(start, end) + "\nlatestBriefingPayload", sandbox);
  return { calls, run: () => fn({ politicianId: "synthetisch-start", profile: { id: "synthetisch-start" },
    previewMode, compact: true }) };
}

(async () => {
  let passed = 0;
  async function test(name, fn) { await fn(); passed++; console.log("PASS " + name); }

  await test("gespeicherter Stand ohne displayTitle liefert die frische 0-KI-Ansicht", async () => {
    const f = fixture({ stored: { items: [storedItem], currentHelmutState: { status: "empty" } },
      fresh: { available: true, items: [freshItem], currentHelmutState: { status: "empty",
        emptyState: { headline: "Kein neuer Tagesanlass — Stand in der Lage" } },
      lageBriefing: lage } });
    const out = await f.run();
    A.equal(f.calls.build, 1);
    A.equal(out.items[0].displayTitle, freshItem.displayTitle);
    A.equal(out.currentHelmutState.emptyState.headline, "Kein neuer Tagesanlass — Stand in der Lage");
    A.deepEqual(JSON.parse(JSON.stringify(out.aktuellerLesestand)), { gespeicherterStandVeraltet: false, reinLesend: true,
      anzeigetitelNachgezogen: true });
  });

  await test("gespeicherter Stand mit displayTitle bleibt unveraendert (kein Rebuild)", async () => {
    const stored = { items: [freshItem], currentHelmutState: { status: "empty" } };
    const f = fixture({ stored, fresh: { available: true, items: [freshItem] } });
    const out = await f.run();
    A.equal(f.calls.build, 0);
    gleich(out.items, stored.items);
    A.equal(out.aktuellerLesestand, undefined);
  });

  await test("scheitert die frische Ansicht, bleibt der gespeicherte Stand lesbar", async () => {
    const stored = { items: [storedItem], currentHelmutState: { status: "empty" } };
    const f = fixture({ stored, fresh: null });
    const out = await f.run();
    A.equal(f.calls.build, 1);
    gleich(out.items, stored.items);
    A.equal(out.aktuellerLesestand, undefined);
  });

  await test("Vorschau loest keinen Nachzug aus", async () => {
    const stored = { items: [storedItem], currentHelmutState: { status: "empty" } };
    const f = fixture({ stored, fresh: { available: true, items: [freshItem] }, previewMode: true });
    const out = await f.run();
    A.equal(f.calls.build, 0);
    gleich(out.items, stored.items);
  });

  await test("Paket ohne Karten bleibt unveraendert", async () => {
    const stored = { reason: "tagespaket-fehlt" };
    const f = fixture({ stored, fresh: { available: true, items: [freshItem] } });
    const out = await f.run();
    A.equal(f.calls.build, 0);
    A.equal(out.reason, "tagespaket-fehlt");
  });

  console.log(`${passed}/${passed} Appstand-Nachzug-Faelle erfolgreich`);
})().catch((error) => { console.error(error.stack || error); process.exitCode = 1; });
