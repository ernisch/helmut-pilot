"use strict";

// Offline-Vertragstest der lokalen Testumgebung (scripts/helmut-lokal.js, scripts/lokal-umgebung/*).
// Prueft nur reine Logik und Schutzgrenzen — kein Netz, keine Datenbank, keine Werkzeugkette.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ki = require("./lokal-umgebung/ki-modi");
const st = require("./lokal-umgebung/stoerungen");
const dg = require("./lokal-umgebung/diagnose");
const { SZENARIEN, finde } = require("./lokal-umgebung/szenarien");
const { QUELLEN } = require("./lokal-umgebung/werkzeuge");
const { pruefeOsNetzsperre } = require("./lokal-umgebung/os-netzsperre");
const { pruefstandEnv } = require("./helmut-lokal");

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("PASS", name); };

t("KI-Fehlerangabe wird streng geparst", () => {
  assert.deepEqual(ki.parseFehler("timeout:2,fehlformat:1:3"), [{ art: "timeout", anzahl: 2, ab: 1 }, { art: "fehlformat", anzahl: 1, ab: 3 }]);
  assert.throws(() => ki.parseFehler("zauberei"), /unbekannt/);
  assert.throws(() => ki.parseFehler("timeout:0"), /ungueltig/);
  assert.throws(() => ki.parseFehler("timeout:99"), /ungueltig/);
  assert.deepEqual(ki.parseFehler(""), []);
});
t("Fehlerinjektion trifft genau die vorgesehenen Aufrufe", () => {
  const l = ki.parseFehler("timeout:2,fehlformat:1:5");
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(i => ki.waehleFehler(l, i)), ["timeout", "timeout", null, null, "fehlformat", null]);
});
t("Fehlerantworten sind HTTP-Antworten wie vom Dienst; timeout hat bewusst keine", () => {
  assert.equal(ki.fehlerAntwort("limit-429").status, 429);
  assert.equal(ki.fehlerAntwort("limit-429").headers["retry-after"], "1");
  assert.equal(ki.fehlerAntwort("serverfehler").status, 503);
  assert.throws(() => JSON.parse(JSON.parse(ki.fehlerAntwort("fehlformat").body).output_text));
  assert.equal(JSON.parse(ki.fehlerAntwort("leer").body).output_text, "");
  assert.equal(ki.fehlerAntwort("timeout"), null);
});
t("Tageslimit nur in (0,1] USD", () => {
  assert.equal(ki.parseTageslimit(undefined), null);
  assert.equal(ki.parseTageslimit("0.0001"), 0.0001);
  assert.throws(() => ki.parseTageslimit("5"), /\(0, 1\]/);
  assert.throws(() => ki.parseTageslimit("0"), /\(0, 1\]/);
});
t("Echte KI: ohne Bestaetigung, ohne Testzugang oder mit Production-Kennung gesperrt", () => {
  const gut = { HELMUT_LOKAL_AZURE_TEST_ENDPOINT: "https://helmut-test.openai.azure.com", HELMUT_LOKAL_AZURE_TEST_KEY: "testschluessel" };
  assert.equal(ki.pruefeAzureAktivierung(gut, { bestaetigt: true }).ok, true);
  assert.equal(ki.pruefeAzureAktivierung(gut, { bestaetigt: false }).ok, false);
  assert.equal(ki.pruefeAzureAktivierung({}, { bestaetigt: true }).ok, false);
  assert.equal(ki.pruefeAzureAktivierung({ ...gut, HELMUT_LOKAL_AZURE_TEST_ENDPOINT: "http://helmut-test.openai.azure.com" }, { bestaetigt: true }).ok, false);
  assert.equal(ki.pruefeAzureAktivierung({ ...gut, HELMUT_LOKAL_AZURE_TEST_ENDPOINT: "https://evil.example.com" }, { bestaetigt: true }).ok, false);
  assert.equal(ki.pruefeAzureAktivierung({ ...gut, HELMUT_LOKAL_AZURE_TEST_ENDPOINT: "https://u:p@helmut-test.openai.azure.com" }, { bestaetigt: true }).ok, false);
  assert.equal(ki.pruefeAzureAktivierung({ ...gut, AZURE_OPENAI_ENDPOINT: "https://helmut-test.openai.azure.com/" }, { bestaetigt: true }).ok, false, "gleicher Endpunkt wie Sitzung");
  assert.equal(ki.pruefeAzureAktivierung({ ...gut, AZURE_OPENAI_KEY: "testschluessel" }, { bestaetigt: true }).ok, false, "gleicher Schluessel wie Sitzung");
});
t("Der Lauf-Prozess erhaelt nie einen Schluessel, nur Schalter", () => {
  const env = pruefstandEnv({ port: 1 }, "/tmp/x", { modus: "azure", gateway: "http://127.0.0.1:9", fehler: "timeout:1" });
  assert.equal(env.HELMUT_LOKAL_KI_MODUS, "azure");
  for (const k of Object.keys(env)) assert(!/KEY|TOKEN|SECRET|SERVICE_ROLE|SUPABASE_URL|AZURE_OPENAI/i.test(k), "verbotene Variable " + k);
  assert.equal(env.HELMUT_LOKAL_PLATTFORM, "mac");
  assert.equal(env.HELMUT_TEST_PG_HOST, "127.0.0.1");
});
t("Stoerungsplan wird streng geparst", () => {
  assert.deepEqual(st.parse("db-ausfall@03:00+4,neustart@03:15"), [{ art: "db-ausfall", ab: "03:00", slots: 4 }, { art: "neustart", ab: "03:15", slots: 0 }]);
  assert.throws(() => st.parse("blitz@03:00"), /ungueltig/);
  assert.throws(() => st.parse("db-ausfall@3:00"), /ungueltig/);
});
t("Szenariokatalog: eindeutige Kennungen, vorhandene Tests und Belege", () => {
  assert.equal(new Set(SZENARIEN.map(s => s.id)).size, SZENARIEN.length);
  for (const s of SZENARIEN) {
    assert(["vorfall", "probe"].includes(s.ursprung), s.id);
    assert([undefined, "bestanden", "auswirkung-sichtbar"].includes(s.erwartet), s.id);
    assert([undefined, "nicht-abschliessend-ausgewertet", "suite-veraltet"].includes(s.status), s.id);
    if (s.art === "tests") for (const x of s.tests) assert(fs.existsSync(path.join(__dirname, x)), `${s.id}: ${x} fehlt`);
    else assert(["wiederanlauf", "sauberer-morgen", "zwei-tage"].includes(s.variante), s.id);
    if (s.beleg) assert(fs.existsSync(path.join(__dirname, "..", s.beleg)), `${s.id}: Beleg fehlt`);
    if (s.optionen?.kiFehler) ki.parseFehler(s.optionen.kiFehler);
    if (s.optionen?.stoerung) st.parse(s.optionen.stoerung);
    if (s.optionen?.kiTageslimit) ki.parseTageslimit(s.optionen.kiTageslimit);
  }
  assert(finde("pilot-morgen-sauber"));
  assert.equal(finde("gibt-es-nicht"), null);
});
t("Diagnose ordnet Fehler ein und nennt Simuliertes", () => {
  const ok = dg.diagnose({ bericht: { ergebnis: "bestanden", pruefungen: [{ name: "A", status: "geprueft" }, { name: "B", status: "geprueft", art: "simulation" }] }, exitCode: 0 });
  assert.equal(ok.ergebnis, "bestanden"); assert.deepEqual(ok.simuliert, ["B"]); assert.equal(ok.klasse, null);
  const mig = dg.diagnose({ bericht: { pruefungen: [{ name: "Laufzeitvertrag", status: "fehlgeschlagen", beleg: "Migration im Prüfstand fehlgeschlagen (x.sql): ERROR" }] }, exitCode: 1 });
  assert.equal(mig.klasse, "datenbank");
  assert.equal(dg.klassifiziere("connect ECONNREFUSED 127.0.0.1").art, "umgebung");
  assert.equal(dg.klassifiziere("assert.equal(1,2)").art, "produkt");
  const text = dg.alsText(mig, { variante: "x" });
  assert(/FEHLGESCHLAGEN/.test(text) && /Erstfehler/.test(text));
});
t("Werkzeugquellen sind auf feste Versionen und Pruefsummen gebunden", () => {
  assert.equal(QUELLEN.postgresql.version, "17.6");
  assert.equal(QUELLEN.postgrest.version, "12.2.3");
  for (const q of Object.values(QUELLEN)) { assert.match(q.sha256, /^[a-f0-9]{64}$/); assert(q.url.startsWith("https://")); }
});
t("OS-Netzsperrenachweis ist ein Versuch, keine Selbstauskunft", () => {
  const r = pruefeOsNetzsperre({ spawn: () => ({ stdout: "EPERM\n" }) });
  assert.equal(r.ok, process.platform === "darwin");
  assert.equal(pruefeOsNetzsperre({ spawn: () => ({ stdout: "ZEITGRENZE\n" }) }).ok, false);
  assert.equal(pruefeOsNetzsperre({ spawn: () => ({ stdout: "OFFEN\n" }) }).ok, false);
});

(async () => {
  // Gateway: leitet nur den einen Pfad an den einen Endpunkt weiter, haelt den Schluessel, begrenzt Aufrufe.
  const http = require("node:http");
  const { starteGateway } = require("./lokal-umgebung/ki-gateway");
  const gesehen = [];
  const oben = http.createServer((q, r) => { let b = ""; q.on("data", c => b += c); q.on("end", () => { gesehen.push({ pfad: q.url, key: q.headers["api-key"], auth: q.headers.authorization }); r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ usage: { input_tokens: 7, output_tokens: 3 } })); }); });
  await new Promise(r => oben.listen(0, "127.0.0.1", r));
  const gw = await starteGateway({ endpoint: `http://127.0.0.1:${oben.address().port}`, key: "echter-testschluessel", maxAufrufe: 2, upstream: http });
  const post = (pfad, extra = {}) => fetch(gw.url, { method: "POST", headers: { "x-helmut-fixture-ziel": "https://helmut-fixture.openai.azure.com" + pfad, "api-key": "platzhalter", ...extra }, body: "{}" });
  assert.equal((await post("/openai/v1/responses")).status, 200);
  assert.equal(gesehen[0].key, "echter-testschluessel", "Gateway setzt den Testschluessel selbst");
  assert.equal(gesehen[0].auth, undefined);
  assert.equal((await post("/openai/v1/files")).status, 404, "anderer Pfad wird nicht weitergeleitet");
  assert.equal((await post("/openai/v1/responses")).status, 200);
  assert.equal((await post("/openai/v1/responses")).status, 429, "Obergrenze der Aufrufe");
  assert.equal(gw.stand.aufrufe, 2);
  assert.deepEqual(gw.stand.tokens, { eingabe: 14, ausgabe: 6 });
  assert.equal(gesehen.length, 2);
  await gw.stoppe(); oben.close();
  n++; console.log("PASS KI-Gateway: ein Pfad, eigener Schluessel, harte Obergrenze");
  console.log(`\n${n} Pruefungen bestanden`);
})().catch(e => { console.error(e); process.exit(1); });
