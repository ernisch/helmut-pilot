"use strict";

// Eine Ausgabe endete ohne Bestätigung. Der nächste reguläre Lauf liest nach und gibt den Weg selbst wieder frei.
const assert = require("node:assert/strict"), fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path");
const { spawn } = require("node:child_process"), { once } = require("node:events"), { test } = require("node:test");
const { briefingLaufGesperrt, starte } = require("./hetzner-app-direkt"), { klaere } = require("../lib/helmut/ausgabe-klaerung");
const L = require("../lib/helmut/briefing-lauf");

const FERTIG = { anfrageBestaetigt: true, ausgabeAbgeschlossen: true }, OFFEN = { anfrageBestaetigt: true, ausgabeAbgeschlossen: false };
const warte = ms => new Promise(resolve => setTimeout(resolve, ms));
function zustand(t) {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), "helmut-ausgabe-klaerung-")), offen = path.join(state, "ausgabe-offen");
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  // Ein alter Vorgang, wie ihn auch die vorige Fassung hinterlässt: ein leeres Verzeichnis.
  const altere = (minuten, name = "") => { const zeit = new Date(Date.now() - minuten * 60000); fs.utimesSync(path.join(offen, name), zeit, zeit); return zeit.getTime(); };
  return { state, offen, altere, lege: minuten => { fs.mkdirSync(offen); return altere(minuten); } };
}

test("Nächster Termin und Folgetag: nachgelesener Vorgang wird geschlossen, die neue Ausgabe läuft genau einmal", async t => {
  for (const minuten of [10, 24 * 60]) for (const stand of ["vollstaendig", "gescheitert"]) {
    const z = zustand(t), seit = z.lege(minuten); let laeufe = 0;
    const r = await briefingLaufGesperrt("lage", z.state, (art, fristMs) => { laeufe++; assert(fristMs > 0 && fristMs <= 305000); return FERTIG; },
      ms => { assert.equal(ms, seit); return stand; });
    assert.deepEqual([r, laeufe, fs.existsSync(z.offen)], [FERTIG, 1, false]);
  }
});

test("Nicht lesbarer Stand sperrt weiter und beginnt keine Ausgabe", async t => {
  for (const nachlesen of [() => null, () => { throw Error("keine Verbindung"); }]) {
    const z = zustand(t); z.lege(10);
    await assert.rejects(briefingLaufGesperrt("lage", z.state, () => assert.fail("Ausgabe begonnen"), nachlesen), /Stand nicht lesbar/);
    assert.deepEqual(fs.readdirSync(z.offen), []);
    // Ist der Stand beim folgenden Termin lesbar, geht es ohne Eingriff weiter.
    assert.equal(await briefingLaufGesperrt("morgen", z.state, () => FERTIG, () => "gescheitert"), FERTIG);
  }
});

test("Ein junger Vorgang gilt als laufend und wird nicht einmal nachgelesen", async t => {
  const z = zustand(t); z.lege(6);
  await assert.rejects(briefingLaufGesperrt("lage", z.state, () => assert.fail(), () => assert.fail("nachgelesen")), /\(läuft\)/);
});

test("Zwei Auslöser zugleich: genau einer übernimmt", async t => {
  const z = zustand(t); z.lege(10); let laeufe = 0;
  const lauf = art => briefingLaufGesperrt(art, z.state, async () => { laeufe++; await warte(30); return FERTIG; }, async () => { await warte(10); return "gescheitert"; });
  const r = await Promise.allSettled([lauf("lage"), lauf("morgen")]);
  assert.deepEqual([laeufe, r.filter(x => x.status === "fulfilled").length], [1, 1]);
  assert.match(r.find(x => x.reason).reason.message, /anderer Lauf war schneller/);
  // Der Langsame darf auch das Verzeichnis eines inzwischen neu begonnenen Laufs nicht übernehmen.
  z.lege(10);
  await assert.rejects(briefingLaufGesperrt("lage", z.state, () => assert.fail(), () => { fs.renameSync(z.offen, z.offen + "-alt"); fs.mkdirSync(z.offen); return "gescheitert"; }),
    /anderer Lauf war schneller/);
  assert.deepEqual(fs.readdirSync(z.offen), []);
});

test("Nach einer Übernahme zählt deren eigener Beginn", async t => {
  const z = zustand(t); z.lege(24 * 60);
  await briefingLaufGesperrt("lage", z.state, () => OFFEN, () => "gescheitert");
  await assert.rejects(briefingLaufGesperrt("lage", z.state, () => assert.fail(), () => assert.fail("nachgelesen")), /\(läuft\)/);
  const seit = z.altere(10, "1");
  assert.equal(await briefingLaufGesperrt("lage", z.state, () => FERTIG, ms => { assert.equal(ms, seit); return "vollstaendig"; }), FERTIG);
  assert.equal(fs.existsSync(z.offen), false);
});

test("Ein überlebender alter Lauf schließt nur seinen eigenen Vorgang", async t => {
  // Einmal hält der alte Lauf das frisch angelegte Verzeichnis, einmal schon eine übernommene Nummer.
  for (const nummer of [0, 1]) {
    const z = zustand(t); if (nummer) z.lege(60);
    const ende = [], lauf = art => briefingLaufGesperrt(art, z.state, () => new Promise(r => ende.push(() => r(FERTIG))), () => "gescheitert");
    const alter = lauf("lage"); while (ende.length < 1) await warte(5);
    z.altere(8, nummer ? "1" : "");
    const neuer = lauf("morgen"); while (ende.length < 2) await warte(5);
    ende[0](); await alter;
    assert.equal(fs.existsSync(path.join(z.offen, String(nummer + 1))), true, "Die Sperre des neuen Laufs bleibt");
    await assert.rejects(briefingLaufGesperrt("lage", z.state, () => assert.fail("dritte Ausgabe"), () => assert.fail("nachgelesen")), /\(läuft\)/);
    ende[1](); await neuer;
    assert.equal(fs.existsSync(z.offen), false);
  }
});

// Echte Prozesse: der Auslöser wie unter systemd, davor ein nachgestellter Ausgabedienst.
async function dienst(t, antworte) {
  const ziele = [], server = http.createServer((q, a) => { ziele.push(q.url); antworte(q.url, body => { a.writeHead(200); a.end(JSON.stringify(body)); }); }).listen(0, "127.0.0.1");
  await once(server, "listening"); t.after(() => { server.close(); server.closeAllConnections(); });
  const ausloeser = (art, state) => spawn(process.execPath, [path.join(__dirname, "hetzner-app-direkt.js"), "--briefing-lauf", art],
    { env: { ...process.env, STATE_DIRECTORY: state, PORT: String(server.address().port), CRON_SECRET: "lokaler-test" }, stdio: "ignore" });
  return { ziele, ausloeser };
}
const ABGESCHLOSSEN = { ok: true, vollstaendig: true, ausgabeAbgeschlossen: true, lauftelemetrie: { gespeichert: true } };

test("Abgestürzter Auslöser: Der nächste Termin läuft ohne Eingriff", async t => {
  const z = zustand(t); let still = true;
  const d = await dienst(t, (ziel, sende) => ziel.includes("ausgabe-klaerung") ? sende({ geklaert: true, stand: "gescheitert" }) : still ? null : sende(ABGESCHLOSSEN));
  const erster = d.ausloeser("lage", z.state);
  while (!d.ziele.length) await warte(20);
  erster.kill("SIGKILL"); await once(erster, "exit"); still = false;
  const seit = z.altere(10);
  const [code] = await once(d.ausloeser("lage", z.state), "exit");
  assert.deepEqual([code, fs.existsSync(z.offen)], [0, false]);
  assert.deepEqual(d.ziele.slice(1), [`/api/cron/ausgabe-klaerung?seit=${seit}`, "/api/cron/lage-briefing?betrieb=24h"]);
});

test("Zwei echte Prozesse zugleich erzeugen nur eine Ausgabe", async t => {
  const z = zustand(t); z.lege(10); let offeneFragen = 0; const sammeln = [];
  const d = await dienst(t, (ziel, sende) => {
    if (!ziel.includes("ausgabe-klaerung")) return setTimeout(() => sende(ABGESCHLOSSEN), 300);
    // Beide Prozesse lesen denselben alten Vorgang nach, erst danach erhalten beide ihre Antwort.
    sammeln.push(sende); if (++offeneFragen === 2) sammeln.forEach(s => s({ geklaert: true, stand: "gescheitert" }));
  });
  const codes = await Promise.all(["lage", "morgen"].map(async art => (await once(d.ausloeser(art, z.state), "exit"))[0]));
  assert.deepEqual(codes.sort(), [0, 1]);
  assert.equal(d.ziele.filter(ziel => !ziel.includes("ausgabe-klaerung")).length, 1);
  assert.equal(fs.existsSync(z.offen), false);
});

test("Ausgabedienst liest nicht nach, solange eine Ausgabe arbeitet, auch wenn ihr Auslöser schon weg ist", async t => {
  const frei = http.createServer().listen(0, "127.0.0.1"); await once(frei, "listening"); const port = frei.address().port; frei.close();
  let beende, fragen = 0;
  const server = starte((q, a) => {
    if (q.url.includes("ausgabe-klaerung")) { fragen++; a.end("{}"); return; }
    return new Promise(resolve => { beende = resolve; });
  }, { NODE_ENV: "production", HELMUT_AUTH_MODE: "accounts", HELMUT_CRAWL_EXECUTOR: "hetzner", PORT: String(port), CRON_SECRET: "lokaler-test" }, true);
  await once(server, "listening"); t.after(() => { server.close(); server.closeAllConnections(); });
  const hole = ziel => new Promise((resolve, reject) => { const q = http.get({ host: "127.0.0.1", port, path: ziel }, a => { a.resume(); resolve(a.statusCode); }); q.on("error", reject); });
  const klaerung = "/api/cron/ausgabe-klaerung?seit=1799128800000";
  assert.equal(await hole(klaerung), 200);
  const ausloeser = http.get({ host: "127.0.0.1", port, path: "/api/cron/lage-briefing?betrieb=24h" }); ausloeser.on("error", () => {});
  while (!beende) await warte(10);
  ausloeser.destroy(); await warte(30);
  assert.deepEqual([await hole(klaerung), fragen], [409, 1]);
  beende(); await warte(10);
  assert.deepEqual([await hole(klaerung), fragen], [200, 2]);
  for (const falsch of ["/api/cron/ausgabe-klaerung", klaerung + "&mandat=x", "/api/cron/ausgabe-klaerung?seit=heute"]) assert.equal(await hole(falsch), 404);
});

// Nachlesen: 05.01.2027, Lage 06:45 Uhr und Briefing 07:10 Uhr Berliner Zeit.
const LAGE = Date.parse("2027-01-05T05:45:02Z"), MORGEN = Date.parse("2027-01-05T06:10:02Z"), TAG = "2027-01-05";
function speicher({ briefing = {}, laeufe = [], lesefehler = null, schreibfehler = false, nachLesen = null } = {}) {
  const quittungen = [], gelesen = [];
  return { quittungen, gelesen,
    getRenderedBriefingV3: async (mandat, slot, tag, { strict } = {}) => {
      assert.equal(strict, true); gelesen.push(`${mandat}|${slot}|${tag}`);
      if (lesefehler === mandat) throw Error("Supabase storage failed (521)");
      const status = briefing[mandat]; if (!status) return null;
      const payload = L.quittung({ tenantId: mandat, berlinTag: tag, status, erzeugtAm: new Date(MORGEN) });
      return { id: L.laufId(mandat, tag), user_id: mandat, slot, generated_at: payload.erzeugtAm, payload };
    },
    // Wie die Ablage: gefiltert nach Beginn, neueste zuerst, geschrieben wird nur ohne vorhandenen Abschluss.
    listProcessRunsRelational: async ({ process, limit = 300, beginnAbMs = -Infinity, beginnVorMs = Infinity }) => {
      const r = structuredClone(laeufe.filter(l => l.process === process && Date.parse(l.startedAt) >= beginnAbMs && Date.parse(l.startedAt) < beginnVorMs).slice(0, limit));
      nachLesen?.(laeufe); return r;
    },
    schliesseOffenenProcessRun: async (q, { vorhanden }) => {
      if (schreibfehler) throw Error("Supabase storage failed (521)");
      const alt = laeufe.find(l => l.runId === q.runId); assert.equal(vorhanden, Boolean(alt) && !quittungen.includes(alt));
      if (alt?.finishedAt) return { geschrieben: false };
      if (alt) Object.assign(alt, q); else laeufe.unshift({ ...q });
      quittungen.push(q); return { geschrieben: true };
    } };
}
const deps = (storage, mandate = ["a", "b"], reason = "ok") => ({ storage, mandate: async () => ({ tenantIds: mandate, reason }), profil: async id => ({ id, profileActive: id !== "aus" }) });

test("Vollständig gespeichert ist nur, was für jedes aktive Mandat belegt ist", async () => {
  const E = L.STATUS_ERFOLG;
  for (const [briefing, stand, status] of [[{ a: E, b: E }, "vollstaendig", "success"], [{ a: E }, "gescheitert", "failed"],
    [{ a: E, b: L.STATUS_INCOMPLETE }, "gescheitert", "failed"], [{}, "gescheitert", "failed"]]) {
    const s = speicher({ briefing }), r = await klaere(MORGEN, deps(s, ["a", "b", "aus"]));
    assert.deepEqual([r.geklaert, r.stand, s.quittungen.length, s.quittungen[0].status, s.quittungen[0].process], [true, stand, 1, status, "briefing-morning"]);
    assert(s.gelesen.every(g => g.endsWith(TAG)));
  }
  const s = speicher(); assert.equal((await klaere(LAGE, deps(s))).stand, "gescheitert");
  assert.deepEqual([s.gelesen[0], s.quittungen[0].process, s.quittungen[0].status], [`a|lage|${TAG}`, "briefing-lage", "failed"]);
});

test("Ohne lesbaren Stand oder ohne gespeicherte Quittung ist nichts geklärt", async () => {
  const fehler = console.error; console.error = () => {};
  try {
    const faelle = [deps(speicher({ lesefehler: "b", briefing: { a: L.STATUS_ERFOLG } })), deps(speicher(), [], "mandanten-liste-nicht-ladbar"), deps(speicher({ schreibfehler: true })),
      { ...deps(speicher()), profil: async () => { throw Error("Supabase storage failed (521)"); } },
      deps({ ...speicher(), listProcessRunsRelational: async () => { throw Error("Supabase storage failed (521)"); } })];
    for (const fall of faelle) assert.deepEqual(await klaere(MORGEN, fall), { geklaert: false, stand: "nicht-lesbar" });
  } finally { console.error = fehler; }
});

const LAUF = { process: "briefing-morning", runId: "briefing-morning-alt", startedAt: new Date(MORGEN + 900).toISOString(), finishedAt: null, status: "running" };
test("Genau eine Quittung je Vorgang: fertige bleibt, offene wird abgeschlossen, Wiederholung behält die Kennung", async () => {
  const fertig = speicher({ laeufe: [{ ...LAUF, finishedAt: LAUF.startedAt, status: "failed" }] });
  assert.equal((await klaere(MORGEN, deps(fertig))).geklaert, true); assert.equal(fertig.quittungen.length, 0);
  const offen = speicher({ laeufe: [{ ...LAUF, runId: "gestern", startedAt: new Date(MORGEN - 86400000).toISOString() }, { ...LAUF }] });
  await klaere(MORGEN, deps(offen)); assert.deepEqual([offen.quittungen[0].runId, offen.quittungen[0].startedAt], [LAUF.runId, LAUF.startedAt]);
  const laeufe = [], neu = speicher({ laeufe }); await klaere(MORGEN, deps(neu)); await klaere(MORGEN, deps(neu));
  assert.deepEqual([laeufe.length, neu.quittungen.length], [1, 1]);
});

test("Trifft die echte Quittung erst nach dem Lesen ein, bleibt sie stehen", async () => {
  const laeufe = [{ ...LAUF }], echt = { finishedAt: new Date(MORGEN + 200000).toISOString(), status: "partial", reason: "echte-quittung" };
  const s = speicher({ laeufe, nachLesen: l => Object.assign(l[0], echt) });
  assert.equal((await klaere(MORGEN, deps(s))).geklaert, true);
  assert.deepEqual([laeufe.length, laeufe[0].status, laeufe[0].reason, s.quittungen.length], [1, "partial", "echte-quittung", 0]);
});

test("Der alte Lauf wird auch hinter vielen neueren gefunden", async () => {
  const neuere = Array.from({ length: 20 }, (_, i) => ({ ...LAUF, runId: "neu" + i, startedAt: new Date(MORGEN + (20 - i) * 43200000).toISOString(), finishedAt: "x" }));
  const laeufe = [...neuere, { ...LAUF }], s = speicher({ laeufe }); await klaere(MORGEN, deps(s));
  assert.deepEqual([laeufe.length, s.quittungen[0].runId, laeufe.at(-1).status], [21, LAUF.runId, "failed"]);
});

test("Die Ablage schreibt den Abschluss nur, solange keiner gespeichert ist", async () => {
  const S = require("../lib/helmut/storage"), rufe = [], q = { ...LAUF, finishedAt: new Date(MORGEN + 600000).toISOString(), status: "failed", reason: "ausgabe-nachgelesen-unvollstaendig" };
  const mit = antwort => ({ bereit: true, request: async (url, o) => { rufe.push({ url, ...o }); return antwort; } });
  assert.deepEqual(await S.schliesseOffenenProcessRun(q, { vorhanden: true }, mit([{ run_id: q.runId }])), { geschrieben: true });
  assert.deepEqual(await S.schliesseOffenenProcessRun(q, { vorhanden: true }, mit([])), { geschrieben: false });
  assert.deepEqual(await S.schliesseOffenenProcessRun(q, {}, mit([])), { geschrieben: false });
  assert.deepEqual(rufe.map(r => r.method), ["PATCH", "PATCH", "POST"]);
  assert.match(rufe[0].url, /run_id=eq\.briefing-morning-alt&process=eq\.briefing-morning&finished_at=is\.null/);
  assert.deepEqual(Object.keys(JSON.parse(rufe[0].body)).sort(), ["created_at", "finished_at", "reason", "status"]);
  assert.match(rufe[2].headers.Prefer, /ignore-duplicates/);
  await assert.rejects(S.schliesseOffenenProcessRun(q, { vorhanden: true }, mit(null)), /schreibantwort/);
  await assert.rejects(S.schliesseOffenenProcessRun(q, { vorhanden: true }, { bereit: true, request: async () => { throw Error("521"); } }), /521/);
});

test("Außerhalb der Ausgabefenster hat der Handler nichts begonnen", async () => {
  const s = speicher(); assert.deepEqual(await klaere(Date.parse("2027-01-05T10:00:00Z"), deps(s)), { geklaert: true, stand: "nicht-begonnen" });
  assert.deepEqual([s.gelesen, s.quittungen], [[], []]);
  // Der Auslöser startet kurz vor seinem Handler.
  assert.equal((await klaere(Date.parse("2027-01-05T05:44:59.500Z"), deps(speicher()))).art, "lage");
});
