"use strict";
// Trifft ein Schreibvorgang auf eine laufende Löschprüfung desselben Mandats, weist ihn der Löschschutz der Datenbank vorläufig
// mit 55P03 ab. Bleibt das Mandat bestehen, darf der Schreibvorgang nicht verloren gehen. Den echten Ablauf an PostgreSQL prüft
// `mandatsjobs-loeschvollzug-datenbank-test.js`.
// Ein örtlicher HTTP-Server antwortet wie PostgREST. Keine Datenbank, kein Netz nach außen.
const A = require("node:assert/strict"), http = require("node:http"), { once } = require("node:events");
const { bindeSupabaseTransport } = require("../lib/helmut/storage-transport"), wartung = require("../lib/helmut/release-wartung");

const KONFLIKT = { code: "55P03", details: null, hint: null, message: "mandatsloeschung-sperrkonflikt" };
let antworten, koerper;
const server = http.createServer(async (req, res) => {
  let text = ""; for await (const teil of req) text += teil;
  koerper.push(text);
  const [status, inhalt] = antworten.length > 1 ? antworten.shift() : antworten[0];
  res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(inhalt));
});
const { performSupabaseFetch } = bindeSupabaseTransport({ briefingLeseDiagnose: { beginne() {}, antwort() {}, bindeTimeout() {} } });
async function schreibe(liste, optionen = {}) {
  antworten = [...liste]; koerper = [];
  const unklar = [], vorher = wartung.wirkungUnklar;
  wartung.wirkungUnklar = grund => unklar.push(grund);
  try {
    const basis = `http://127.0.0.1:${server.address().port}`;
    const ergebnis = await performSupabaseFetch("/rest/v1/briefings", {}, { method: "POST", body: '{"id":"bf-test"}', timeoutMs: 8000, ...optionen }, basis)
      .then(wert => ({ wert }), fehler => ({ fehler: fehler.message }));
    return { ...ergebnis, unklar, anfragen: koerper.length };
  } finally { wartung.wirkungUnklar = vorher; }
}

let bestanden = 0, fehler = 0;
async function test(name, fn) {
  try { await fn(); bestanden++; console.log("PASS " + name); }
  catch (e) { fehler++; console.log(`FAIL ${name}: ${String(e.message).slice(0, 300)}`); }
}
(async () => {
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  await test("Ein kurzer Sperrkonflikt wird wiederholt, derselbe Inhalt kommt genau einmal an", async () => {
    const r = await schreibe([[500, KONFLIKT], [500, KONFLIKT], [201, [{ id: "bf-test" }]]]);
    A.deepEqual(r, { wert: [{ id: "bf-test" }], unklar: [], anfragen: 3 });
    A.deepEqual(new Set(koerper), new Set(['{"id":"bf-test"}']));
  });
  await test("Ein dauerhafter Sperrkonflikt bleibt ein benannter Fehler, seine Wirkung ist bekannt", async () => {
    const r = await schreibe([[500, KONFLIKT]]);
    A.match(r.fehler, /^Supabase storage failed \(500\): .*mandatsloeschung-sperrkonflikt/);
    A.equal(r.anfragen, 6); A.deepEqual(r.unklar, [], "Die abgewiesene Transaktion hat nichts gespeichert");
  });
  await test("Die Frist des Aufrufers gilt auch während der Wiederholung", async () => {
    const start = Date.now(), r = await schreibe([[500, KONFLIKT]], { timeoutMs: 300 });
    A.match(r.fehler, /^Supabase storage timed out after 300ms/); A(Date.now() - start < 1500); A(r.anfragen < 6);
    const anfragen = koerper.length;
    await new Promise(weiter => setTimeout(weiter, 700));
    A.equal(koerper.length, anfragen, "Nach Ablauf der Frist wird nicht weiter geschrieben");
  });
  await test("Andere Fehler werden nie wiederholt, auch nicht die gesetzte Löschsperre", async () => {
    for (const antwort of [[400, { code: "P0001", message: "mandatsloeschung-gesperrt" }], [500, { code: "55P03", message: "could not obtain lock on row" }],
      [500, { code: "XX000", message: "mandatsloeschung-sperrkonflikt" }], [503, { message: "nicht erreichbar" }], [409, { code: "23505", message: "duplicate key" }]]) {
      const r = await schreibe([antwort]);
      A.match(r.fehler, new RegExp(`^Supabase storage failed \\(${antwort[0]}\\)`)); A.equal(r.anfragen, 1, JSON.stringify(antwort));
      A.deepEqual(r.unklar, antwort[0] >= 500 ? ["datenbank-schreibantwort"] : []);
    }
  });
  await test("Folgt auf den Konflikt ein unklarer Ausgang, bleibt er unklar und wird nicht wiederholt", async () => {
    const r = await schreibe([[500, KONFLIKT], [502, { message: "Gateway" }]]);
    A.match(r.fehler, /\(502\)/); A.equal(r.anfragen, 2); A.deepEqual(r.unklar, ["datenbank-schreibantwort"]);
  });
  server.close(); server.closeAllConnections?.();
  console.log(`${bestanden}/${bestanden + fehler} Gruppen bestanden.`);
  if (fehler) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 1; server.close(); });
