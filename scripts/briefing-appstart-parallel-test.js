"use strict";
// App-Start: Der Parlamentsstand wird neben dem Tagespaket gelesen, aber nie vor dem Radar.
// Dessen 2-s-Grenze zählt die Wartezeit auf die zwei Datenbankplätze mit. Rein offline.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const T = require("../lib/helmut/parlamentsbelege-produkt");
let ok = 0;
async function test(name, fn) { await fn(); ok++; console.log("PASS " + name); }
const pause = () => new Promise(resolve => setImmediate(resolve));

(async () => {
  const quelltext = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const start = quelltext.indexOf("async function latestBriefingPayload("), ende = quelltext.indexOf("\n// opts.slot", start);
  assert(start > 0 && ende > start);
  const appStart = async ({ mandat, previewMode = false, tagesansichten = false, staendeFehler = false, radarFehler = false }) => {
    const ablauf = [];
    const fn = vm.runInNewContext(quelltext.slice(start, ende) + "\nlatestBriefingPayload", {
      require: name => {
        if (name === "./lib/helmut/tagespaket-auslieferung") return { lese: async () => {
          ablauf.push("paket-beginn"); for (let i = 0; i < 8; i++) await pause(); ablauf.push("paket-ende");
          return { briefing: { items: [] }, frischeKontext: null };
        }, aktualisiereTagesansichten: b => b };
        if (name === "./lib/helmut/parlamentsbelege-produkt") return { ...T,
          leseStaende: async () => { ablauf.push("staende"); if (staendeFehler) throw Error("offline"); return []; },
          ergaenzeAusgabe: async (b, _p, deps) => { ablauf.push("ergaenzen"); await deps.leseParlamentsStaende(); return b; } };
        if (name === "./lib/helmut/radar-veroeffentlichungen") return { lese: async () => {
          ablauf.push("radar-beginn"); await pause(); await pause(); ablauf.push("radar-ende");
          if (radarFehler) throw Error("radar-zeitgrenze");
          return [];
        }, ergaenze: b => b };
        if (name === "./lib/helmut/briefing-altstand-nachzug") return { nachzug: b => b };
        if (name === "./lib/helmut/originaltexte") return { ergaenze: async b => b };
        throw Error("Unerwarteter Apppfad: " + name);
      },
      storageModul: {}, v3StoreReady: () => true, withTimeout: p => p, setImmediate,
      quellenTagesbetrieb: { zeiten: () => null }, prepareBriefingResponse: b => b
    });
    let fehler = null;
    try { await fn({ politicianId: mandat.id, profile: mandat, previewMode, tagesansichten }); } catch (e) { fehler = e; }
    return { ablauf, fehler };
  };
  const bund = { id: "test-bund", parliamentType: "Bundestag", committees: ["Arbeit und Soziales"] };
  await test("App-Start liest den Parlamentsstand neben dem Tagespaket, genau einmal und erst nach dem Radar", async () => {
    for (const radarFehler of [false, true]) {
      const { ablauf, fehler } = await appStart({ mandat: bund, radarFehler });
      assert.equal(fehler, null);
      assert(ablauf.indexOf("paket-beginn") < ablauf.indexOf("radar-beginn"), ablauf.join(" > "));
      assert(ablauf.indexOf("radar-ende") < ablauf.indexOf("staende"), "Radar zuerst: " + ablauf.join(" > "));
      assert(ablauf.indexOf("staende") < ablauf.indexOf("paket-ende"), "neben dem Paket: " + ablauf.join(" > "));
      assert.equal(ablauf.filter(s => s === "staende").length, 1);
    }
  });
  await test("Kein Vorablesen ohne passende Parlamentsrolle, in der Vorschau oder beim vollen Lesepfad", async () => {
    const land = { id: "test-land", parliamentType: "Landtag", state: "Brandenburg", committees: ["Gesundheit"] };
    for (const args of [{ mandat: land }, { mandat: bund, tagesansichten: true }]) {
      const { ablauf } = await appStart(args);
      assert(ablauf.indexOf("staende") > ablauf.indexOf("paket-ende"), ablauf.join(" > "));
    }
    assert.equal((await appStart({ mandat: bund, previewMode: true })).ablauf.includes("staende"), false);
  });
  await test("Ein Fehler beim Vorablesen bleibt im bisherigen Fehlerweg", async () => {
    let unbehandelt = null;
    const merke = e => { unbehandelt = e; };
    process.on("unhandledRejection", merke);
    const { fehler } = await appStart({ mandat: bund, staendeFehler: true });
    for (let i = 0; i < 5; i++) await pause();
    process.off("unhandledRejection", merke);
    assert.equal(fehler?.message, "offline"); assert.equal(unbehandelt, null);
  });
  console.log(`${ok}/3 App-Start-Fälle bestanden; offline.`);
})().catch(error => { console.error(error); process.exit(1); });
