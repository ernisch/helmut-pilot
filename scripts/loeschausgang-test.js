"use strict";
// Die Verwaltung darf eine Löschung nie als gescheitert melden, wenn sie doch wirkt. Der Löschweg von storage.js und der echte
// Transport laufen gegen einen örtlichen HTTP-Server, der die Löschfunktionen der Datenbank mit Sperre und Dauer nachbildet.
// Denselben Ablauf an echter PostgreSQL prüft `kundenweg-datenbank-test.js`. Kein Netz nach außen, nur erfundene Daten.
const A = require("node:assert/strict"), fs = require("node:fs"), http = require("node:http"), path = require("node:path"), vm = require("node:vm"), { once } = require("node:events");
Object.assign(process.env, { HELMUT_STORE_CACHE_MS: "0", HELMUT_STORAGE_BACKEND: "supabase", SUPABASE_SERVICE_ROLE_KEY: "fake", HELMUT_V3_STORE: "1",
  HELMUT_PROFILE_DB_MODE: "1", HELMUT_PROFILE_DB_EXCLUSIVE: "1", HELMUT_MANDATSLOESCHUNG_V1: "true", HELMUT_SUPABASE_TIMEOUT_MS: "400" });
console.error = () => {};
const wartung = require("../lib/helmut/release-wartung");
const warte = ms => new Promise(weiter => setTimeout(weiter, ms)), ID = "erika-muster";

// Nachgebildete Datenbank: Jede Löschfunktion läuft auch dann zu Ende, wenn der Aufrufer aufgegeben hat.
let db;
const neu = (plan = {}) => { db = { sperre: false, vollzogen: false, schlange: Promise.resolve(), rufe: [], blob: new Map([["main", { profiles: {}, mandateProfiles: {}, rawItems: [] }]]), ...plan }; };
const frist = [400, { code: "P0001", details: null, hint: null, message: "mandatsloeschung-frist" }];
async function rpc(name, res) {
  const nr = db.rufe.push(name) && db.rufe.filter(r => r === name).length, d = db;
  const plan = d[name]?.[nr - 1] || {};
  if (plan.verspaetet) await warte(plan.verspaetet);
  if (plan.antwort) return plan.antwort;
  const vorher = d.schlange; let fertig; d.schlange = new Promise(r => { fertig = r; }); await vorher;
  try {
    if (plan.dauer) await warte(plan.dauer);
    if (plan.abbruch) { if (name === "sperren") d.sperre = true; else d.vollzogen = true; res.destroy(); return null; }
    if (name === "sperren") { d.sperre = true; return [200, "gesperrt"]; }
    if (name === "warteschlange") return [200, { status: d.sperre ? "bereit" : "nicht-gesperrt" }];
    if (name === "plaene") return [200, { status: "bereinigt" }];
    d.vollzogen = true; return [200, { status: "vollzogen" }];
  } finally { fertig(); }
}
const server = http.createServer(async (req, res) => {
  let text = ""; for await (const teil of req) text += teil;
  const name = /rpc\/helmut_mandatsloeschung_(\w+)/.exec(req.url)?.[1];
  let antwort;
  if (name === "gesperrte") antwort = [200, db.sperre ? JSON.parse(text).p_mandate : []];
  else if (name) antwort = await rpc(name, res);
  else if (req.url.startsWith("/rest/v1/helmut_store")) {
    if (db.speicherfehler && db.sperre) antwort = [503, { message: "nicht erreichbar" }];
    else { const r = require("./fixtures/store-rest-memory")(db.blob, "http://lokal" + req.url, { method: req.method, headers: { Prefer: req.headers.prefer || "" }, body: text || undefined }); antwort = [r.status, r.body]; }
  } else antwort = [200, db.langsam && req.url.endsWith("/rpc/belegt") ? (await warte(db.langsam), []) : []];
  if (!antwort || res.destroyed) return;
  res.writeHead(antwort[0], { "Content-Type": "application/json" }); res.end(antwort[0] === 204 || antwort[1] == null ? "" : JSON.stringify(antwort[1]));
});

let storage, bestanden = 0, fehler = 0;
async function loesche() {
  const unklar = new Map(), { wirkungUnklar, wirkungBestaetigt } = wartung;
  Object.assign(wartung, { wirkungUnklar: (g, v) => unklar.set(v, g), wirkungBestaetigt: v => unklar.delete(v) });
  try {
    const r = await storage.deleteProfileData(ID).then(w => ({ ok: w.ok, status: w.loeschstatus }), e => ({ http: e.statusCode || 500, meldung: e.publicMessage || e.message }));
    return { ...r, unklar: unklar.size };
  } finally { Object.assign(wartung, { wirkungUnklar, wirkungBestaetigt }); }
}
async function test(name, fn) {
  try { await fn(); bestanden++; console.log("PASS " + name); }
  catch (e) { fehler++; console.log(`FAIL ${name}: ${String(e.message).slice(0, 400)}`); }
}
(async () => {
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  process.env.SUPABASE_URL = `http://127.0.0.1:${server.address().port}`;
  storage = require("../lib/helmut/storage");
  const M = require("../lib/helmut/mandatsloeschung");
  if (M.KLAERUNG) Object.assign(M.KLAERUNG, { dauerMs: 2500, pauseMs: 50 });
  const fertig = { ok: true, status: "vollzogen", unklar: 0 };

  await test("Ohne Störung wird gelöscht, jede Löschfunktion läuft genau einmal", async () => {
    neu(); A.deepEqual(await loesche(), fertig);
    A.deepEqual(db.rufe, ["sperren", "warteschlange", "plaene", "vollzug"]);
  });
  await test("Kürzt die Einstellung die Frist und sperrt die Datenbank danach doch, wird die Löschung zu Ende geführt", async () => {
    neu({ sperren: [{ dauer: 900 }] }); A.deepEqual(await loesche(), fertig);
    A.equal(db.rufe.filter(r => r === "sperren").length, 1);
  });
  await test("Reißt die Verbindung nach dem Sperren ab, gilt der gespeicherte Stand", async () => {
    neu({ sperren: [{ abbruch: true }] }); A.deepEqual(await loesche(), fertig);
  });
  await test("Ist nach unklarem Ausgang noch nichts gespeichert, behauptet die Antwort weder Erfolg noch Fehlschlag", async () => {
    neu({ sperren: [{ verspaetet: 900 }] });
    const r = await loesche();
    A.deepEqual({ ok: r.ok, status: r.status }, { ok: false, status: "loeschung-unbestaetigt" }); A(r.unklar > 0, "Der offene Ausgang bleibt vermerkt");
    await warte(900); A.equal(db.sperre, true, "Die Löschung wirkt hier tatsächlich nachträglich");
    A.deepEqual(await loesche(), fertig);
  });
  await test("Kam die Anfrage nie aus der Warteschlange des Prozesses, ist belegt, dass nichts gelöscht ist", async () => {
    neu({ langsam: 900 });
    const accounts = require("../lib/helmut/accounts"), vorher = accounts.ensureMandateDeletable, echt = globalThis.fetch;
    let belegt;
    globalThis.fetch = (u, o) => echt(u, { ...o, signal: undefined }); // Ein Platz wird erst frei, wenn die Anfrage wirklich endet.
    accounts.ensureMandateDeletable = async () => { belegt = [1, 2].map(() => storage.mandatsloeschungRpc("belegt", {}, 400).catch(() => {})); };
    try {
      const r = await loesche(); await Promise.all(belegt); await warte(700);
      A.equal(r.http, 409, JSON.stringify(r)); A.match(r.meldung, /Dieser Versuch hat nichts gelöscht/);
      A(!db.rufe.includes("sperren")); A.equal(db.sperre, false);
    } finally { globalThis.fetch = echt; accounts.ensureMandateDeletable = vorher; }
  });
  await test("Nach dauerhaftem 521 entscheidet der gespeicherte Stand, ob nichts gelöscht ist", async () => {
    const abgewiesen = Array(9).fill({ antwort: [521, null] });
    neu({ sperre: true, sperren: abgewiesen }); A.deepEqual(await loesche(), fertig, "Die Sperre war doch gespeichert");
    neu({ sperren: abgewiesen });
    const r = await loesche(); A.equal(r.http, 409, JSON.stringify(r)); A.match(r.meldung, /Dieser Versuch hat nichts gelöscht/);
    A.ok(db.rufe.includes("warteschlange"), "Die Aussage stützt sich auf den gelesenen Stand");
    neu({ sperren: abgewiesen, warteschlange: Array(99).fill({ antwort: [521, null] }) });
    A.equal((await loesche()).status, "loeschung-unbestaetigt", "Nicht lesbar heißt nicht: nichts gelöscht");
  });
  await test("Gibt die Datenbank auf, sagt die Antwort nur für diesen Versuch, dass nichts gelöscht ist", async () => {
    neu({ sperren: [{ antwort: frist }] });
    const r = await loesche(); A.equal(r.http, 409); A.match(r.meldung, /Dieser Versuch hat nichts gelöscht/); A.equal(r.unklar, 0);
  });
  await test("Sperrt währenddessen ein zweiter Löschversuch, sagt die Antwort das", async () => {
    neu({ sperre: true, sperren: [{ antwort: frist }] });
    A.deepEqual(await loesche(), { ok: false, status: "gesperrt-bitte-erneut", unklar: 0 });
  });
  await test("Scheitert ein Schritt nach der Löschsperre, ist die Antwort keine Störung, sondern gesperrt", async () => {
    neu({ speicherfehler: true });
    const r = await loesche(); A.deepEqual({ ok: r.ok, status: r.status }, { ok: false, status: "gesperrt-bitte-erneut" }, JSON.stringify(r));
    neu({ sperre: true }); A.deepEqual(await loesche(), fertig, "Die Wiederholung schließt ab");
  });
  await test("Wird der Vollzug erst nach der Frist fertig oder reißt ab, bestätigt ihn der nächste Aufruf", async () => {
    for (const plan of [{ dauer: 900 }, { abbruch: true }]) { neu({ vollzug: [plan] }); A.deepEqual(await loesche(), fertig, JSON.stringify(plan)); }
  });
  await test("Bleibt der Vollzug unklar, bleibt das Mandat als gesperrt gemeldet", async () => {
    neu({ vollzug: Array(60).fill({ dauer: 600 }) });
    const r = await loesche(); A.deepEqual({ ok: r.ok, status: r.status }, { ok: false, status: "gesperrt-bitte-erneut" }, JSON.stringify(r));
  });
  await test("Andere Absagen bleiben, wie sie waren", async () => {
    neu({ sperren: [{ antwort: [404, { code: "PGRST202", message: "Could not find the function" }] }] });
    A.deepEqual(await loesche(), { ok: false, status: "mandatsloeschung-nicht-freigegeben", unklar: 0 });
    neu({ sperren: [{ antwort: [200, "quellenbesitz-unklar"] }] }); A.deepEqual(await loesche(), { ok: false, status: "quellenbesitz-unklar", unklar: 0 });
    neu({ sperren: [{ antwort: [400, { code: "P0001", message: "mandatsloeschung-kennung-ungueltig" }] }] }); A.equal((await loesche()).http, 500);
  });

  // Oberfläche: dieselbe Zusage in den Texten, mit dem echten Code aus client.js.
  const client = fs.readFileSync(path.join(__dirname, "../client.js"), "utf8");
  const teil = (von, bis) => { const a = client.indexOf(von); A(a >= 0, von); return client.slice(a, client.indexOf(bis, a)); };
  await test("Die Oberfläche nennt einen unklaren Ausgang nie Fehlschlag und wartet länger als der Server", async () => {
    const code = teil("const PRIVACY_DELETE_TIMEOUT_MS", "\nfunction lines(");
    const ruf = async antwort => {
      let ms; const c = vm.createContext({ fetchWithTimeout: async (_u, _o, t) => { ms = t; return antwort; }, apiScopeQuery: () => "" });
      vm.runInContext(code + "\n;globalThis.ergebnis = deletePrivacyData().catch(e => ({ fehler: e.meldung }))", c);
      return { r: await c.ergebnis, ms, c };
    };
    const json = (status, body) => ({ ok: status < 300, status, json: async () => body });
    let x = await ruf(json(500, { error: "Interner Serverfehler" })); A.equal(x.r.fehler, null); A(x.ms >= 60000);
    x = await ruf(json(409, { error: "Dieser Versuch hat nichts gelöscht." })); A.equal(x.r.fehler, "Dieser Versuch hat nichts gelöscht.");
    for (const s of ["gesperrt-bitte-erneut", "teilweise", "mandatsdaten-verblieben", "loeschung-unbestaetigt"]) {
      const text = vm.runInContext(`privacyDeleteStatus({ loeschstatus: ${JSON.stringify(s)} })`, x.c);
      A.match(text, /erneut löschen/, s); A.doesNotMatch(text, /fehlgeschlagen|nicht gelöscht|nichts gelöscht/i, s);
    }
    const eigen = teil('querySelectorAll("[data-privacy-delete]")', "[data-enable-push]"), verwaltung = teil('querySelectorAll("[data-privacy-delete-run]")', "[data-adm-backfill]");
    A.doesNotMatch(eigen, /konnten nicht gelöscht werden/); A.match(eigen, /error\?\.meldung \|\| PRIVACY_DELETE_UNKLAR/);
    A.match(verwaltung, /\{ confirm: "DELETE" \}, PRIVACY_DELETE_TIMEOUT_MS\)/); A.match(verwaltung, /res\.status >= 500 \? PRIVACY_DELETE_UNKLAR/); A.doesNotMatch(verwaltung, /Löschung fehlgeschlagen/);
  });
  server.close(); server.closeAllConnections?.();
  console.log(`${bestanden}/${bestanden + fehler} Gruppen bestanden.`);
  if (fehler) process.exitCode = 1;
})().catch(e => { console.log(e); process.exitCode = 1; server.close(); });
