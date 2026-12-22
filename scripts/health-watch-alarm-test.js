"use strict";

// Alarmzustellung der Health Watch: Altbestand und neue Störungen getrennt, keine Wiederholungen,
// nichts verschwiegen. Kein echtes Netz, keine Datenbank, kein Modell.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");
const M = require("../lib/helmut/betriebsmonitor");
const A = require("../lib/helmut/betriebsalarm");
const B = M.BEFUNDE;
const URL_ZIEL = "https://alarm.example.com/hook";
const env = { HELMUT_MONITORING_WEBHOOK_URL: URL_ZIEL };
const ALT = [B.casOffen, B.terminal, B.queueKritisch];

function welt({ modus = "betrieb", antwort = () => ({ ok: true, status: 200 }), umgebung = env } = {}) {
  const w = { stand: null, gesendet: [], neueFaelle: {}, abfragen: [] };
  w.lauf = async (zeit, befunde) => {
    const r = await A.verarbeite({ modus, befunde, stand: w.stand && JSON.parse(JSON.stringify(w.stand)),
      jetzt: new Date(zeit), env: umgebung, sleep: async () => {},
      zaehle: async (code, fenster) => {
        w.abfragen.push({ code, ...fenster });
        const wert = w.neueFaelle[code] ?? 0;
        if (wert instanceof Error) throw wert;
        return { anzahl: wert, gekappt: false };
      },
      bestandslesung: async () => ({ [B.terminal]: 2541, [B.casOffen]: 330 }),
      fetch: async (ziel, opts) => {
        assert.equal(ziel, URL_ZIEL);
        const res = antwort();
        if (res.ok) w.gesendet.push(JSON.parse(opts.body));
        return res;
      } });
    w.stand = r.stand;
    return r;
  };
  return w;
}

test("Altbestand löst keinen Alarm aus, steht aber täglich vollständig im Tagesstand", async () => {
  const w = welt();
  for (const zeit of ["2026-12-22T01:12:00Z", "2026-12-22T01:42:00Z", "2026-12-22T07:42:00Z"])
    assert.equal((await w.lauf(zeit, ALT)).art, null);
  assert.equal((await w.lauf("2026-12-22T08:12:00Z", ALT)).art, "tagesstand");
  for (const zeit of ["2026-12-22T08:42:00Z", "2026-12-22T20:12:00Z", "2026-12-22T23:12:00Z"])
    assert.equal((await w.lauf(zeit, ALT)).art, null);
  assert.equal((await w.lauf("2026-12-23T08:12:00Z", ALT)).art, "tagesstand");
  assert.equal(w.gesendet.length, 2);
  const [nachricht] = w.gesendet;
  assert.equal(nachricht.ok, false, "Offene Altfehler sind kein Grün");
  assert.equal(nachricht.event_type, "status");
  assert.equal(nachricht.state, "bekannte-befunde");
  assert.deepEqual(nachricht.healthBlockers, []);
  assert.deepEqual(nachricht.healthWarnings, [...ALT].sort());
  assert.match(nachricht.text, /2541 insgesamt offen/);
  assert.match(nachricht.text, /330 insgesamt offen/);
});

test("Ein neuer Fall derselben Art fällt trotz Altbestand auf und wird nicht wiederholt", async () => {
  const w = welt();
  await w.lauf("2026-12-22T08:12:00Z", ALT);
  w.neueFaelle[B.terminal] = 3;
  assert.deepEqual((await w.lauf("2026-12-22T09:12:00Z", ALT)).neu, [B.terminal]);
  const alarm = w.gesendet.at(-1);
  assert.equal(alarm.event_type, "alarm");
  assert.equal(alarm.state, "neue-stoerung");
  assert.deepEqual(alarm.healthBlockers, [B.terminal]);
  assert.deepEqual(alarm.healthWarnings, [B.casOffen, B.queueKritisch].sort(), "Bekanntes bleibt genannt");
  assert.match(alarm.text, /auftraege-terminal-offen \(3 seit letzter Meldung, 2541 insgesamt offen\)/);

  // Weitere Fälle derselben Art am selben Tag: keine zweite Warnung, die Zählgrenze bleibt stehen.
  const grenze = w.stand.seit;
  for (const zeit of ["2026-12-22T09:42:00Z", "2026-12-22T15:12:00Z"]) assert.equal((await w.lauf(zeit, ALT)).art, null);
  assert.equal(w.stand.seit, grenze);
  assert.equal(w.gesendet.length, 2);

  // Eine andere Störung meldet sich sofort und einzeln.
  assert.deepEqual((await w.lauf("2026-12-22T16:12:00Z", [...ALT, B.laufAlt])).neu, [B.laufAlt]);
  // Zurückgehaltene Fälle gehen nicht verloren: Der nächste Tag zählt ab der letzten Zustellung.
  w.neueFaelle[B.terminal] = 0;
  await w.lauf("2026-12-22T17:12:00Z", ALT);
  w.neueFaelle[B.terminal] = 5;
  assert.deepEqual((await w.lauf("2026-12-22T23:12:00Z", ALT)).neu, [B.terminal], "neuer Berliner Tag");
  assert.equal(w.abfragen.at(-1).seitMs, Date.parse("2026-12-22T16:10:00Z"));
});

test("Eine anhaltende Störung meldet sich einmal, nach Behebung an einem späteren Tag erneut", async () => {
  const w = welt();
  assert.equal((await w.lauf("2026-12-22T10:12:00Z", [B.laufAlt])).art, "alarm");
  assert.equal((await w.lauf("2026-12-22T10:42:00Z", [B.laufAlt])).art, "tagesstand");
  assert.equal((await w.lauf("2026-12-22T11:12:00Z", [])).art, null);
  assert.equal((await w.lauf("2026-12-22T11:42:00Z", [B.laufAlt])).art, null, "Flattern am selben Tag wiederholt nichts");
  assert.equal((await w.lauf("2026-12-23T01:12:00Z", [B.laufAlt])).art, null, "durchgehend offen bleibt bekannt");
  await w.lauf("2026-12-23T01:42:00Z", []);
  assert.equal((await w.lauf("2026-12-23T02:12:00Z", [B.laufAlt])).art, "alarm");
});

test("Ohne bestätigte Zustellung bleibt die Störung neu und wird erneut versucht", async () => {
  let ok = false;
  const w = welt({ antwort: () => ({ ok, status: ok ? 200 : 503 }) });
  w.neueFaelle[B.casOffen] = 1;
  for (const zeit of ["2026-12-22T09:12:00Z", "2026-12-22T09:42:00Z"]) {
    const r = await w.lauf(zeit, ALT);
    assert.equal(r.zugestellt, false); assert.equal(r.grund, "alarm-nicht-zugestellt");
    assert.equal(w.stand.seit, null); assert.deepEqual(w.stand.gemeldet.codes, []);
  }
  ok = true;
  assert.equal((await w.lauf("2026-12-22T10:12:00Z", ALT)).zugestellt, true);
  assert.deepEqual(w.gesendet[0].healthBlockers, [B.casOffen]);

  const ohneZiel = welt({ umgebung: {} });
  assert.equal((await ohneZiel.lauf("2026-12-22T09:12:00Z", ALT)).grund, "alarmziel-nicht-eingerichtet");
  assert.equal(ohneZiel.stand.seit, null);
});

test("Nicht lesbare Neuzählung und Monitorausfall werden gemeldet statt als Altbestand behandelt", async () => {
  const w = welt();
  await w.lauf("2026-12-22T08:12:00Z", ALT);
  w.neueFaelle[B.casOffen] = Error("NUR-INTERN");
  assert.deepEqual((await w.lauf("2026-12-22T09:12:00Z", ALT)).neu, [B.casOffen]);
  assert.match(w.gesendet[1].text, /Anzahl neuer Fälle nicht lesbar/, "auch ein bekannter Befund");
  assert.doesNotMatch(JSON.stringify(w.gesendet), /NUR-INTERN/);
  assert.deepEqual((await w.lauf("2026-12-22T09:42:00Z", [A.NICHT_AUSWERTBAR])).neu, [A.NICHT_AUSWERTBAR]);
});

test("Morgenlauf meldet Ausfälle je Tag, stehende Lücken einmal und Technik nicht doppelt", async () => {
  const w = welt({ modus: "morgen" });
  const befunde = [B.ausgabeFehlt, B.quellenOffen, B.terminal];
  assert.deepEqual((await w.lauf("2026-12-22T06:36:00Z", befunde)).neu, [B.ausgabeFehlt, B.quellenOffen].sort());
  assert.equal((await w.lauf("2026-12-22T07:36:00Z", befunde)).art, null);
  assert.deepEqual((await w.lauf("2026-12-23T06:36:00Z", befunde)).neu, [B.ausgabeFehlt]);
  assert.deepEqual(w.gesendet[1].healthWarnings, [B.quellenOffen]);
  assert.equal(w.abfragen.length, 0);
  // Jeder Monitorbefund ist genau einem der beiden Läufe zugeordnet.
  const morgenteil = Object.values(B).filter(c => !A.TECHNISCH.has(c));
  assert.equal(A.TECHNISCH.has(undefined) || A.TAGESAUSFALL.has(undefined) || A.MIT_ALTBESTAND.has(undefined), false);
  assert([...A.TAGESAUSFALL].every(c => morgenteil.includes(c)));
  assert([...A.MIT_ALTBESTAND].every(c => A.TECHNISCH.has(c)));
});

test("Grüner Betrieb sendet genau ein Lebenszeichen je Tag", async () => {
  const w = welt();
  for (const zeit of ["2026-12-22T07:42:00Z", "2026-12-22T08:12:00Z", "2026-12-22T08:42:00Z"]) await w.lauf(zeit, []);
  assert.equal(w.gesendet.length, 1);
  assert.equal(w.gesendet[0].event_type, "heartbeat"); assert.equal(w.gesendet[0].ok, true);
});

test("Zählung nutzt die bestehenden Abschlussregeln und liest nur begrenzt", async () => {
  const pfade = [];
  const zaehle = async (code, rows) => (await A.zaehleNeue(code, { seitMs: Date.parse("2026-12-21T08:00:00Z"),
    bisMs: Date.parse("2026-12-22T08:00:00Z"), storage: { supabaseRequest: async (pfad, opts) => {
      assert.equal(opts.method, undefined); assert.match(pfad, /limit=1000/);
      pfade.push(new URL(pfad, "https://db.example.invalid")); return rows;
    } } })).anzahl;
  const job = (last_error, mehr = {}) => ({ last_error, attempts: 3, max_attempts: 3, wiedervorlagen: 0, ...mehr });
  assert.equal(await zaehle(B.terminal, [job("artikel-eingangsfehler: x"), job("artikel-abseits: x"),
    job("titel-only: x"), job("nicht-mehr-relevant: x"), job("artikel-eingangsfehler: x", { attempts: 1 }),
    job("artikel-eingangsfehler: x", { attempts: 1, wiedervorlagen: 2 })]), 2);
  const voll = Array.from({ length: 1000 }, (_, i) => job(i < 80 ? "artikel-eingangsfehler: x" : "artikel-abseits: x"));
  assert.deepEqual(await A.zaehleNeue(B.terminal, { seitMs: 0, bisMs: 1, storage: { supabaseRequest: async () => voll } }),
    { anzahl: 80, gekappt: true }, "gekappte Lesung bleibt als Mindestzahl erkennbar");
  await assert.rejects(A.zaehleNeue(B.terminal, { seitMs: 0, bisMs: 1,
    storage: { supabaseRequest: async () => voll.map(() => job("artikel-abseits: x")) } }), /gekappt/);
  assert.deepEqual(pfade[0].searchParams.getAll("finished_at"),
    ["gt.2026-12-21T08:00:00.000Z", "lte.2026-12-22T08:00:00.000Z"]);
  assert.equal(await zaehle(B.queueKritisch, [job(null), job("titel-only: x")]), 1);
  assert.equal(await zaehle(B.casOffen, [{}, {}]), 2);
  await assert.rejects(zaehle(B.casOffen, null));
});

test("Echter Dienstprozess meldet einmal, bleibt lesend und übersteht einen beschädigten Merkstand", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "helmut-alarm-"));
  try {
    const protokoll = path.join(dir, "protokoll.jsonl"), attrappe = path.join(dir, "attrappe.js");
    fs.writeFileSync(attrappe, `globalThis.fetch = async (ziel, opts = {}) => {
      require("fs").appendFileSync(${JSON.stringify(protokoll)}, JSON.stringify({ ziel: String(ziel), method: opts.method || "GET",
        body: String(ziel).startsWith(${JSON.stringify(URL_ZIEL)}) ? JSON.parse(opts.body) : undefined }) + "\\n");
      return String(ziel).startsWith(${JSON.stringify(URL_ZIEL)}) ? new Response("ok")
        : new Response(JSON.stringify({ message: "GEHEIMER-ROHFEHLER" }), { status: 400 });
    };`);
    const starte = () => spawnSync(process.execPath, ["--require", attrappe,
      path.join(__dirname, "health-watch-check.js"), "betrieb"], { encoding: "utf8", timeout: 40000, env: {
      PATH: process.env.PATH, STATE_DIRECTORY: dir, HELMUT_STORAGE_BACKEND: "supabase",
      SUPABASE_URL: "https://db.example.invalid", SUPABASE_SERVICE_ROLE_KEY: "synthetisch", ...env } });
    const nachrichten = () => fs.readFileSync(protokoll, "utf8").trim().split("\n").map(JSON.parse).filter(e => e.body);
    const erster = starte();
    assert.equal(erster.status, 1);
    assert.match(erster.stdout, /alarm zugestellt/); assert.match(erster.stderr, /neu: /);
    assert.equal(nachrichten().length, 1);
    assert.equal(nachrichten()[0].body.event_type, "alarm");
    starte();
    assert.equal(nachrichten().filter(e => e.body.event_type === "alarm").length, 1, "zweiter Lauf wiederholt den Alarm nicht");
    fs.writeFileSync(path.join(dir, "alarm-betrieb.json"), "{kaputt");
    const dritter = starte();
    assert.match(dritter.stderr, /alarmstand-ungueltig/);
    assert.equal(nachrichten().filter(e => e.body.event_type === "alarm").length, 2, "ohne Merkstand lieber erneut als still");
    const alles = [erster, dritter].map(r => r.stdout + r.stderr).join("") + JSON.stringify(nachrichten());
    assert.doesNotMatch(alles, /GEHEIMER-ROHFEHLER|synthetisch/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("Hetzner-Dienst trägt Merkstand und ausreichende Laufzeit, ohne zusätzliche Einheit", () => {
  const dir = path.join(__dirname, "..", "infra", "hetzner");
  const dienst = fs.readFileSync(path.join(dir, "helmut-health-watch@.service"), "utf8");
  assert.match(dienst, /^StateDirectory=helmut-health-watch$/m);
  assert.match(dienst, /^StateDirectoryMode=0700$/m);
  assert.match(dienst, /^TimeoutStartSec=90$/m);
  assert.doesNotMatch(dienst.match(/^UnsetEnvironment=.*$/m)[0], /HELMUT_MONITORING_WEBHOOK_URL/);
});
