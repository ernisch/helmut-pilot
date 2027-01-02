"use strict";
// Zusatzmeldungen des Radars fehlen nie still: Der App-Start meldet eine Leselücke, die App lädt
// nach, und der Radar-Abruf nutzt den schnellen gespeicherten Weg. Rein offline.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
require("./fixtures/abbau-e-altbestand").imKatalog(); // Testdaten: Quellen, die Schritt E aus dem Katalog nahm.
const R = require("../lib/helmut/radar-veroeffentlichungen");
let ok = 0;
async function test(name, fn) { await fn(); ok++; console.log("PASS " + name); }
const lies = datei => fs.readFileSync(path.join(__dirname, "..", datei), "utf8");
const teil = (quelle, von, bis) => {
  const a = quelle.indexOf(von), b = quelle.indexOf(bis, a);
  assert(a >= 0 && b > a, von); return quelle.slice(a, b);
};
const server = lies("server.js"), client = lies("client.js");
const profil = { id: "test-radar", parliamentType: "Bundestag", party: "SPD", committees: ["Arbeit und Soziales"] };
const zusatz = { id: "radar-veroeffentlichung-1", title: "Neue Meldung" };

function leseweg({ radar, paketStatus = { zustand: "bestaetigt" }, storeBereit = true, staende = async () => [] }) {
  const aufrufe = [];
  const sandbox = {
    require: name => {
      if (name === "./lib/helmut/tagespaket-auslieferung") return { lese: async () => ({ frischeKontext: null,
        briefing: { paketStatus, currentRadarState: { profileId: profil.id, articles: [] } } }) };
      if (name === "./lib/helmut/parlamentsbelege-produkt") return { brauchtStaende: () => true, leseStaende: staende, ergaenzeAusgabe: async b => b };
      if (name === "./lib/helmut/radar-veroeffentlichungen") return {
        lese: async (p, optionen) => { aufrufe.push(optionen); return radar(optionen); },
        ergaenze: (b, meldungen) => ({ ...b, currentRadarState: { ...b.currentRadarState, articles: meldungen } }) };
      if (name === "./lib/helmut/briefing-altstand-nachzug") return { nachzug: b => b };
      if (name === "./lib/helmut/originaltexte") return { ergaenze: async b => b };
      throw Error("Unerwarteter Lesepfad: " + name);
    },
    storageModul: {}, v3StoreReady: () => storeBereit, quellenTagesbetrieb: { zeiten: () => null },
    withTimeout: (p, ms) => { sandbox.grenzen.push(ms); return p; }, grenzen: [], prepareBriefingResponse: b => ({ ...b }),
    buildTagesradar: () => assert.fail("kein Neuaufbau aus dem Gesamtbestand"), paketKandidateneingang: () => assert.fail("kein Korpusleser")
  };
  const code = teil(server, "async function latestBriefingPayload(", "\n// opts.slot") + "\n"
    + teil(server, "const RADAR_NACHLADEN", "\nasync function buildV3Briefing(");
  return { ...vm.runInNewContext(code + "\n({ latestBriefingPayload, liesTagesradar })", sandbox), aufrufe, sandbox };
}

(async () => {
  await test("Der Start meldet jede Leselücke und schweigt bei vollständiger Lesung", async () => {
    const start = async radar => leseweg({ radar }).latestBriefingPayload({ politicianId: profil.id, profile: profil, compact: true, tagesansichten: false });
    assert.equal((await start(async () => [zusatz])).radarZusatzOffen, undefined);
    assert.equal((await start(async () => { throw Error("radar-zeitgrenze"); })).radarZusatzOffen, true);
    const teilweise = await start(async o => { o.meldeLeseluecke(); return [zusatz]; });
    assert.equal(teilweise.radarZusatzOffen, true); assert.equal(teilweise.currentRadarState.articles.length, 1);
  });
  await test("Der Radar-Abruf liest den gespeicherten Weg mit längeren Fristen, der Start behält seine", async () => {
    const w = leseweg({ radar: async () => [zusatz] });
    const antwort = await w.liesTagesradar(profil);
    assert.equal(antwort.currentRadarState.articles[0].id, zusatz.id); assert.equal(antwort.radarZusatzOffen, false);
    assert(w.aufrufe[0].fristen.abrufMs > 1800 && w.aufrufe[0].fristen.fachMs < w.aufrufe[0].fristen.abrufMs);
    assert(w.sandbox.grenzen[0] > w.aufrufe[0].fristen.abrufMs && w.sandbox.grenzen[0] <= 6000, "bleibt unter der 12-s-Frist der App");
    const s = leseweg({ radar: async () => [] });
    await s.latestBriefingPayload({ politicianId: profil.id, profile: profil, compact: true, tagesansichten: false });
    assert.equal(s.aufrufe[0].fristen, undefined); assert.equal(s.sandbox.grenzen[0], 2000);
  });
  await test("Ein nicht bestätigtes Tagespaket ist kein leeres Radar, ein noch fehlendes schon", async () => {
    const mit = grund => leseweg({ radar: async () => [zusatz], paketStatus: { zustand: "fehlt", grund } }).liesTagesradar(profil);
    for (const grund of ["tagespaket-nicht-bestaetigt", "tagespaket-quellenstand-nicht-bestaetigt"])
      assert.equal((await mit(grund)).currentRadarState, null, grund);
    assert.equal((await mit("tagespaket-fehlt")).currentRadarState.articles.length, 1);
    const weg = await leseweg({ radar: async () => [], paketStatus: { zustand: "fehlt", zurueckgezogen: true,
      grund: "tagespaket-quellenstand-nicht-bestaetigt" } }).liesTagesradar(profil);
    assert.equal(weg.zurueckgezogen, true); assert.equal(weg.currentRadarState.articles.length, 0);
    assert.equal((await leseweg({ radar: async () => [], storeBereit: false }).liesTagesradar(profil)).currentRadarState, null);
  });
  await test("Ein nicht lesbarer Parlamentsstand ist eine gemeldete Lücke, ein leerer nicht", async () => {
    const P = require("../lib/helmut/parlamentsbelege-produkt");
    const mit = request => leseweg({ radar: async () => [], staende: o => P.leseStaende({ ...o, request, katalog: async () => { await request(); return []; } }) })
      .latestBriefingPayload({ politicianId: profil.id, profile: profil, compact: true, tagesansichten: false });
    assert.equal((await mit(async () => { throw Error("Zeitgrenze"); })).radarZusatzOffen, true);
    assert.equal((await mit(async () => [])).radarZusatzOffen, undefined);
  });
  await test("Die Fristen erreichen alle Listen", async () => {
    const fristen = [];
    // Zu den drei Listen kommen zwei Lesungen für die Presse-Hinweise: die geteilten Suchen und die eigene Namenssuche.
    const storage = { supabaseRequest: async (_e, o) => { fristen.push(o.timeoutMs); return []; } };
    const mandat = { ...profil, constituency: "Salzgitter – Wolfenbüttel", state: "Niedersachsen" };
    await R.lese(mandat, { now: new Date("2026-12-30T12:00:00Z"), storage });
    const start = fristen.splice(0);
    await R.lese(mandat, { now: new Date("2026-12-30T12:00:00Z"), storage, fristen: { abrufMs: 5500, fachMs: 5000 } });
    assert.equal(start.length, 5); assert(start.every(ms => ms === 1800)); assert.deepEqual(fristen, [5500, 5500, 5500, 5500, 5500]);
  });

  const app = ({ start, antwort, ansicht = "briefing" }) => {
    const kontext = { generation: 1, mandateId: profil.id };
    const s = { privateAccessContext: () => kontext, privateAccessIsCurrent: () => true, previewMode: false, radarTagesabruf: null,
      briefing: start, currentView: ansicht, apiScopeQuery: () => "politicianId=" + profil.id, abrufe: 0, neu: 0,
      radarStateHasContent: st => st?.articles?.length > 0, radarVerarbeitungHeute: () => null, isProfileEditorView: () => false,
      rerenderRadar: () => { s.neu++; }, fetchWithTimeout: async () => { s.abrufe++; return { ok: true, status: 200, json: async () => antwort }; } };
    const fn = vm.runInNewContext(teil(client, "function ladeFehlendenRadarzusatz(", "\nasync function fetchWithTimeout")
      + "\n({ ladeFehlendenRadarzusatz, ensureViewData })", s);
    return { s, ...fn, warte: async () => { for (let i = 0; i < 6; i++) await new Promise(setImmediate); } };
  };
  const stand = (...articles) => ({ profileId: profil.id, articles });
  await test("Die App lädt nur bei gemeldeter Lücke nach, auch außerhalb der Radar-Ansicht", async () => {
    for (const ansicht of ["briefing", "radar"]) {
      const a = app({ start: { currentRadarState: stand(), radarZusatzOffen: true }, ansicht,
        antwort: { currentRadarState: stand(zusatz), radarZusatzOffen: false } });
      a.ladeFehlendenRadarzusatz(); await a.warte();
      assert.equal(a.s.abrufe, 1); assert.equal(a.s.briefing.currentRadarState.articles[0].id, zusatz.id);
      assert.equal(a.s.briefing.radarZusatzOffen, undefined); assert.equal(a.s.neu, ansicht === "radar" ? 1 : 0);
    }
    const voll = app({ start: { currentRadarState: stand(zusatz) }, antwort: {} });
    voll.ladeFehlendenRadarzusatz(); await voll.warte(); assert.equal(voll.s.abrufe, 0);
  });
  await test("Ein lückenhafter Abruf verdrängt keinen vollständigen Stand", async () => {
    const antwort = { currentRadarState: stand(), radarZusatzOffen: true };
    const voll = app({ start: { currentRadarState: stand(zusatz) }, ansicht: "radar", antwort });
    await voll.ensureViewData("radar");
    assert.equal(voll.s.briefing.currentRadarState.articles.length, 1); assert.equal(voll.s.briefing.radarZusatzOffen, undefined);
    const offen = app({ start: { currentRadarState: stand(), radarZusatzOffen: true }, ansicht: "radar",
      antwort: { ...antwort, currentRadarState: stand(zusatz) } });
    await offen.ensureViewData("radar");
    assert.equal(offen.s.briefing.currentRadarState.articles.length, 1); assert.equal(offen.s.briefing.radarZusatzOffen, true, "Lücke bleibt gemeldet");
  });
  await test("Lückenhaft gegen lückenhaft: ergänzen ja, sichtbare Karten verlieren nein", async () => {
    const zweite = { id: "radar-fachoriginal-2", title: "Zweite Meldung" };
    const mitPartei = { ...stand(), environment: { party: [zusatz], constituency: [], committees: [] } };
    const lauf = async currentRadarState => {
      const a = app({ start: { currentRadarState: { anzeige: mitPartei, profileId: profil.id }, radarZusatzOffen: true }, ansicht: "radar",
        antwort: { currentRadarState, radarZusatzOffen: true } });
      await a.ensureViewData("radar"); return a.s.briefing.currentRadarState;
    };
    assert.equal((await lauf(stand(zweite))).anzeige, mitPartei, "die Parteimeldung bleibt stehen");
    assert.equal((await lauf(stand(zusatz, zweite))).articles.length, 2);
  });
  await test("Zurückgezogene Quellen verschwinden trotz Leselücke, ein Lesefehler entfernt nichts", async () => {
    const mit = async antwort => { const a = app({ start: { currentRadarState: stand(zusatz) }, ansicht: "radar", antwort });
      await a.ensureViewData("radar"); return a.s.briefing.currentRadarState.articles.length; };
    assert.equal(await mit({ currentRadarState: stand(), radarZusatzOffen: true, zurueckgezogen: true }), 0);
    assert.equal(await mit({ currentRadarState: null }), 1);
  });
  await test("Ein abgewiesener Radar-Abruf löst keinen zweiten aus", () => {
    const laden = teil(client, "async function loadBriefing(", "\nfunction applyStartPayload(");
    assert.match(laden, /if \(!readOnly\) ladeFehlendenRadarzusatz\(\);/);
    assert.match(teil(client, "async function ensureViewData(", "\nasync function fetchWithTimeout"), /status === 403\) \{\s+await loadBriefing\(\{ readOnly: true \}\)/);
  });
  await test("Alle drei Wege in einen neuen Startstand prüfen die Lücke", () => {
    assert.equal(client.split("ladeFehlendenRadarzusatz();").length - 1, 3);
  });
  console.log(`${ok}/11 Radar-Nachladefälle bestanden; offline.`);
})().catch(error => { console.error(error); process.exit(1); });
