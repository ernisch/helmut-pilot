"use strict";
// App-Start: unabhängige Datenbanklesungen warten nicht aufeinander, ohne dass eine
// Prüfung, Kontrollseite oder Fehlergrenze entfällt. Rein offline.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const S = require("../lib/helmut/storage"), T = require("../lib/helmut/parlamentsbelege-produkt");
let ok = 0;
async function test(name, fn) { await fn(); ok++; console.log("PASS " + name); }
const pause = () => new Promise(resolve => setImmediate(resolve));

const kos = n => Array.from({ length: n }, (_, i) => ({ id: `ko-${String(i).padStart(3, "0")}` }));
function datenbank({ fehlerBei = null } = {}) {
  const stand = { aktiv: 0, hoechstens: 0, seiten: [] };
  stand.request = async endpoint => {
    stand.aktiv++; stand.hoechstens = Math.max(stand.hoechstens, stand.aktiv);
    try {
      await pause(); await pause();
      const url = new URL(endpoint, "https://fixture.invalid"), offset = Number(url.searchParams.get("offset"));
      const ids = JSON.parse(`[${url.searchParams.get("knowledge_object_id").slice(4, -1)}]`);
      stand.seiten.push({ erste: ids[0], offset });
      if (ids.includes(fehlerBei)) throw Error("offline");
      return offset ? [] : ids.map(id => ({ knowledge_object_id: id, raw_document_id: "rd-" + id,
        raw_documents: { id: "rd-" + id, url: "https://other.example/" + id, canonical_url: null } }));
    } finally { stand.aktiv--; }
  };
  return stand;
}

(async () => {
  await test("Sperrprüfung liest Kennungsgruppen zu zweit, vollständig und mit Kontrollseite", async () => {
    const db = datenbank(), eingabe = kos(174);
    const out = await S.getPublicationSourceIdentities(eingabe, { request: db.request });
    assert.equal(db.hoechstens, 2, "genau zwei Lesungen gleichzeitig");
    assert.deepEqual(Object.keys(out), eingabe.map(k => k.id), "Reihenfolge der Kennungen unverändert");
    assert(eingabe.every(k => out[k.id].length === 1 && out[k.id][0].id === "rd-" + k.id));
    for (const erste of ["ko-000", "ko-050", "ko-100", "ko-150"])
      assert.deepEqual(db.seiten.filter(s => s.erste === erste).map(s => s.offset > 0), [false, true], erste + " mit leerer Kontrollseite");
    assert.equal(db.seiten.length, 8);
  });
  await test("Ein Lesefehler in irgendeiner Gruppe sperrt weiterhin das ganze Ergebnis", async () => {
    for (const fehlerBei of ["ko-000", "ko-060", "ko-173"])
      await assert.rejects(S.getPublicationSourceIdentities(kos(174), { request: datenbank({ fehlerBei }).request }), e => e.statusCode === 503);
  });
  await test("Nach einem Fehler beginnt keine weitere Gruppe", async () => {
    const db = datenbank({ fehlerBei: "ko-000" });
    await assert.rejects(S.getPublicationSourceIdentities(kos(500), { request: db.request }));
    for (let i = 0; i < 40; i++) await pause();
    assert(db.seiten.length <= 4, `nur bereits begonnene Gruppen laufen aus, gelesen: ${db.seiten.length}`);
  });

  const quelltext = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const start = quelltext.indexOf("async function latestBriefingPayload("), ende = quelltext.indexOf("\n// opts.slot", start);
  assert(start > 0 && ende > start);
  const appStart = async ({ mandat, previewMode = false, tagesansichten = false, staendeFehler = false }) => {
    const ablauf = [];
    const fn = vm.runInNewContext(quelltext.slice(start, ende) + "\nlatestBriefingPayload", {
      require: name => {
        if (name === "./lib/helmut/tagespaket-auslieferung") return { lese: async () => {
          ablauf.push("paket-beginn"); await pause(); await pause(); ablauf.push("paket-ende");
          return { briefing: { items: [] }, frischeKontext: null };
        }, aktualisiereTagesansichten: b => b };
        if (name === "./lib/helmut/parlamentsbelege-produkt") return { ...T,
          leseStaende: async () => { ablauf.push("staende"); if (staendeFehler) throw Error("offline"); return []; },
          ergaenzeAusgabe: async (b, _p, deps) => { ablauf.push("ergaenzen"); await deps.leseParlamentsStaende(); return b; } };
        if (name === "./lib/helmut/radar-veroeffentlichungen") return { lese: async () => [], ergaenze: b => b };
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
  await test("App-Start liest den amtlichen Parlamentsstand neben dem Tagespaket, genau einmal", async () => {
    const { ablauf, fehler } = await appStart({ mandat: bund });
    assert.equal(fehler, null);
    assert(ablauf.indexOf("staende") < ablauf.indexOf("paket-ende"), ablauf.join(" > "));
    assert.equal(ablauf.filter(s => s === "staende").length, 1);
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
  console.log(`${ok}/6 App-Start-Fälle bestanden; offline.`);
})().catch(error => { console.error(error); process.exit(1); });
