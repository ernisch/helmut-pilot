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
t("Nur simulierte KI, Offline-Suiten benötigen keine Datenbank", () => {
  const env = pruefstandEnv(null, "/tmp/x", { fehler: "timeout:1" });
  assert.equal(ki.erzeugeKi({ HELMUT_LOKAL_KI_MODUS: "azure" }).protokoll.modus, "simuliert");
  for (const k of Object.keys(env)) assert(!/KEY|TOKEN|SECRET|PASSWORD|SUPABASE_URL|TEST_PG|AZURE_OPENAI/i.test(k), "verbotene Variable " + k);
  assert.equal(env.HELMUT_LOKAL_PLATTFORM, "mac");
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
  const { virtuellerLeerlauf } = require("./lokal-umgebung/virtueller-leerlauf");
  let jetzt = 1000;
  const messung = { leerlaufAnzahl: 0, virtuellerLeerlaufMs: 0 };
  const schlafe = virtuellerLeerlauf({ now: () => jetzt, setze: zeit => { jetzt = zeit; } }, messung);
  await Promise.all([schlafe(20_000), schlafe(20_000)]);
  assert.equal(jetzt, 21_000);
  await schlafe(20_000);
  assert.equal(jetzt, 41_000);
  assert.deepEqual(messung, { leerlaufAnzahl: 3, virtuellerLeerlaufMs: 40_000 });
  console.log("PASS Virtueller Worker-Leerlauf vereinigt parallele Warteintervalle");
  console.log(`\n${n + 1} Pruefungen bestanden`);
})().catch(error => { console.error(error); process.exitCode = 1; });
