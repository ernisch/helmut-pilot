"use strict";
// Spielt einen kurzen Ausfall der Datenbank an jeder Stelle eines Worker-Ticks nach: echtes PostgreSQL und PostgREST, echter Worker
// (`worker.betreibe` mit `quellenlauf`), dazwischen ein Störer am HTTP-Aufruf. Kein Netz nach außen, keine echten Daten.
// Danach folgen zwei ungestörte Termine. Ergebnis je Variante: erholt | steht (bis zum nächsten UTC-Tag) und ob ein Marker liegen bleibt.
// Aufruf (Mac): siehe scripts/kundenweg-lokal.sh, mit dieser Datei statt kundenweg-datenbank-test.js. Argumente: [Teil] [Teile] [worker|morgen|loeschung] [Teil des Namens einer Störart]
const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { starteQuellenDatenbank } = require("./quellen-pruefstand-datenbank");

// Jede Art bildet eine beobachtete oder dokumentierte Antwort nach. `vorher`: Die Anfrage erreicht die Datenbank trotzdem.
const NEUSTART = (vergangen, n) => vergangen < 2000 ? { status: 521 } : vergangen < 3000 ? { status: 503, code: "PGRST002" } : n % 3 === 0 && vergangen < 12000 ? { status: 521 } : null;
const ARTEN = {
  "Neustart wie am 02.01.": { stoere: NEUSTART },
  "521 für 5 s": { stoere: t => t < 5000 ? { status: 521 } : null },
  "521 für 60 s": { stoere: t => t < 60000 ? { status: 521 } : null },
  // Entgegen der Regel: Die Anfrage kam an, die Antwort lautet trotzdem 521.
  "ein 521, doch ausgeführt": { stoere: (t, n) => n === 0 ? { status: 521, vorher: true } : null },
  "521 doch ausgeführt, danach 3 s 521": { stoere: (t, n) => n === 0 ? { status: 521, vorher: true } : t < 3000 ? { status: 521 } : null },
  "ein 520, nicht ausgeführt": { stoere: (t, n) => n === 0 ? { status: 520 } : null },
  "ein 520, doch ausgeführt": { stoere: (t, n) => n === 0 ? { status: 520, vorher: true } : null },
  "ein Abbruch, doch ausgeführt": { stoere: (t, n) => n === 0 ? { abbruch: true, vorher: true } : null },
  // Ab hier erreicht nichts mehr die Datenbank, auch der Auslöser bekommt keine Antwort. So sieht die Ablage nach einem Absturz aus.
  "Absturz mitten im Lauf": { stoere: () => ({ abbruch: true }), absturz: true }
};
const TAG = "2027-01-05", START = Date.parse(TAG + "T12:00:05Z");

async function main() {
  const [teil = 0, teile = 1] = process.argv.slice(2, 4).map(Number), modus = process.argv[4] || "worker", arten = Object.keys(ARTEN).filter(a => a.includes(process.argv[5] || ""));
  const db = await starteQuellenDatenbank(), basis = fs.mkdtempSync(path.join(os.tmpdir(), "helmut-aussetzer-"));
  const marker = path.join(basis, "arbeit", String(process.getuid()));
  fs.mkdirSync(marker, { recursive: true }); fs.mkdirSync(path.join(basis, "erststart-bestaetigt"));
  fs.writeFileSync(path.join(basis, "protokoll"), "1\n");
  Object.assign(process.env, { HELMUT_RELEASE_WARTUNG: basis, HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_SCALABLE_PIPELINE: "on",
    HELMUT_JOB_DISPATCH_MODE: "off", HELMUT_KLASSEN_GRENZEN: "on", HELMUT_SOURCE_MODE: "on", HELMUT_CRAWL_EXECUTOR: "hetzner",
    HELMUT_EXEC_LOCATION: "hetzner-de", HELMUT_COMMIT_SHA: "a".repeat(40), HELMUT_VERSTEHEN_CAS: "on",
    HELMUT_PROCESS_RUNS_RELATIONAL: "on",
    HELMUT_QUELLEN_FENSTER_TAG: "8", HELMUT_QUELLEN_SEKUNDEN_TAG: "2400", HELMUT_ORIGINALABRUFE_TAG: "16" });
  const Echtzeit = Date, netz = globalThis.fetch, uhr = Date.now, log = console.log, still = () => {};
  const worker = require("../worker");
  let stoerung = null, anfragen = 0, versatz = 0;
  globalThis.Date = class extends Echtzeit {
    constructor(...args) { super(...(args.length ? args : [uhr() + versatz])); }
    static now() { return uhr() + versatz; }
  };
  globalThis.fetch = async (ziel, optionen) => {
    const nr = anfragen++;
    if (!String(ziel).startsWith(process.env.SUPABASE_URL)) throw Error("kein Netz");
    if (stoerung && nr >= stoerung.ab) {
      stoerung.seit ??= performance.now();
      const f = stoerung.stoere(performance.now() - stoerung.seit, stoerung.n++);
      if (f) {
        stoerung.getroffen ||= (optionen.method || "GET") + " " + new URL(ziel).pathname.replace("/rest/v1/", "");
        if (f.vorher) await (await netz(ziel, optionen)).arrayBuffer();
        if (f.abbruch) throw new TypeError("fetch failed");
        return Response.json(f.code ? { code: f.code, message: "synthetisch" } : {}, { status: f.status });
      }
    }
    return netz(ziel, optionen);
  };
  // Die Fachhandler sind ersetzt: je Auftrag ein Schreibzugriff, gezählt wird jede Ausführung. Warteschlange und Quittung sind echt.
  const pipeline = require("../lib/helmut/scalable-pipeline"), ausgefuehrt = new Map();
  pipeline.HANDLER.document_understanding = async auftrag => {
    const schluessel = auftrag.id; ausgefuehrt.set(schluessel, (ausgefuehrt.get(schluessel) || 0) + 1);
    await db.storage.supabaseRequest("/rest/v1/helmut_store?on_conflict=id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ id: "pruefstand-" + schluessel, data: {} }) });
    return { ok: true };
  };
  // In einem Schritt ersetzt: Eine halb geschriebene Uhr beendet PostgreSQL.
  const stelleUhr = ms => { const zeit = new Date(ms).toISOString().slice(0, 19).replace("T", " "); const neu = process.env.HELMUT_TEST_UHR + ".neu"; fs.writeFileSync(neu, zeit + "\n"); fs.renameSync(neu, process.env.HELMUT_TEST_UHR); };
  const leere = () => db.psql(`truncate public.helmut_anbieter_fenster, public.process_runs, public.helmut_jobs cascade;
    delete from public.helmut_store where id like 'main-quellen%'; update public.helmut_store set data='{"users":[],"sessions":[]}' where id='main-auth';`);
  // Je Termin sind zwei Aufträge fällig.
  async function saat() {
    ausgefuehrt.clear();
    for (let t = 0; t < 4; t++) for (let j = 0; j < 2; j++) {
      const r = await db.storage.jobQueueEnqueue({ jobType: "document_understanding", idempotencyKey: `auftrag-${t}-${j}`, freshnessWindow: TAG + "T12Z",
        payload: {}, dueAt: new Date(START + t * 900000 - 60000).toISOString() });
      assert.equal(r.neu, true, JSON.stringify(r));
    }
  }
  const klassenfrei = db.psql("select string_agg(format('truncate public.%I cascade;', tablename), ' ') from pg_tables where schemaname='public' and tablename like 'helmut_klasse%'");
  // Ein Termin: betreibe läuft genau einen Tick. Zwischen den Terminen läuft die Sperre wie in Wirklichkeit ab.
  async function tick(nr) {
    versatz = START + nr * 900000 - uhr(); stelleUhr(START + nr * 900000 + 30000);
    db.psql(klassenfrei);
    const signal = new AbortController(), ereignisse = [];
    Object.assign(console, { log: still, warn: still, error: still });
    try { await worker.betreibe({ signal: signal.signal, jetzt: Date.now, pause: async () => signal.abort(), retention: still, koAbschluss: still,
      log: zeile => ereignisse.push(JSON.parse(zeile)) }); }
    finally { Object.assign(console, { log, warn: log, error: log }); }
    const r = ereignisse.find(e => "ok" in e || e.ereignis) || {};
    return { ereignisse, laeufe: Number(db.psql("select count(*) from public.process_runs where process='warteschlange-crawl'")), r };
  }
  const konten = () => JSON.parse(db.psql(`select jsonb_build_object('slots', count(*) filter (where schluessel like 'quellenarbeit|slot|%'),
    'mehrfach', count(*) filter (where schluessel like 'quellenarbeit|slot|%' and verbraucht<>1),
    'fenster', coalesce(max(verbraucht) filter (where schluessel='quellenarbeit|fenster'),0),
    'sekunden', coalesce(max(verbraucht) filter (where schluessel='quellenarbeit|reservierte-sekunden'),0)) from public.helmut_anbieter_fenster`));
  // Lage 06:45/06:55 und Briefing 07:10/07:20 Berliner Zeit, wie die Systemd-Timer: echter Auslöser mit Zustandsverzeichnis, echter Handler.
  // Ohne Modell und ohne Quellen entsteht ein ehrlicher Leerstand. Geprüft wird nur, ob Quittung, Auslöser und Marker sich erholen.
  async function pruefeMorgen() {
    const http = require("node:http"), zustand = path.join(basis, "trigger");
    process.env.CRON_SECRET = "pruefstand"; fs.mkdirSync(zustand);
    await db.seed({ profile: { id: "testmandat-aussetzer", fullName: "Erika Muster", party: "SPD", faction: "SPD", parliamentType: "Bundestag", state: "Berlin",
      focusTopics: ["Verkehr"], profileActive: true } });
    const direkt = require("./hetzner-app-direkt"), ausgabe = require("../server"), offen = path.join(zustand, "ausgabe-offen");
    let ausgaben = 0, absturz = false;
    const server = http.createServer((q, a) => { if (/-briefing/.test(q.url)) { ausgaben++; if (absturz) a.end = () => a.destroy(); } ausgabe(q, a); }).listen(0, "127.0.0.1");
    await require("node:events").once(server, "listening"); process.env.PORT = String(server.address().port);
    // Zwei Tage. Der Termin nach der Störung startet in jeder zweiten Variante doppelt.
    const TERMINE = [0, 1].flatMap(tag => [["lage", "05:45"], ["lage", "05:55"], ["morgen", "06:10"], ["morgen", "06:20"]].map(t => [...t, tag]));
    const termin = async (nr, doppelt = false) => {
      const [art, zeit, tag] = TERMINE[nr], ms = Date.parse(`${TAG}T${zeit}:05Z`) + tag * 86400000, vor = ausgaben;
      versatz = ms - uhr(); stelleUhr(ms + 30000); db.psql(klassenfrei);
      const einer = async () => {
        try { const r = await direkt.briefingLaufGesperrt(art, zustand); return r.ausgabeAbgeschlossen || r.ausgabefensterUebersprungen ? "ok" : "offen"; }
        catch (e) { return /aktiv oder sein Ausgang/.test(e.message) ? "gesperrt" : "fehler"; }
      };
      Object.assign(console, { log: still, warn: still, error: still });
      try { const r = await Promise.all(doppelt ? [einer(), einer()] : [einer()]); assert(ausgaben - vor <= 1, "Je Termin höchstens eine Ausgabe"); return r.sort().reverse().join("+"); }
      finally { Object.assign(console, { log, warn: log, error: log }); }
    };
    // Dateizeiten folgen der echten Uhr. Einträge der Sperre erhalten beim Anlegen die Zeit des Prüfstands.
    for (const name of ["mkdirSync", "openSync"]) {
      const echt = fs[name];
      fs[name] = (ziel, art, ...rest) => { const r = echt(ziel, art, ...rest);
        if (String(ziel).startsWith(offen) && (name === "mkdirSync" || art === "wx")) fs.utimesSync(ziel, Date.now() / 1000, Date.now() / 1000); return r; };
    }
    const leereMorgen = () => { leere(); db.psql("delete from public.briefings; delete from public.helmut_store where id not in ('main','main-auth')");
      fs.rmSync(offen, { recursive: true, force: true }); for (const m of fs.readdirSync(marker)) fs.unlinkSync(path.join(marker, m)); };
    leereMorgen(); const proTermin = [], ruhig = [];
    for (let i = 0; i < TERMINE.length; i++) { const vor = anfragen; ruhig.push(await termin(i)); proTermin.push(anfragen - vor); }
    log("RUHIG " + JSON.stringify({ proTermin, ruhig, marker: fs.readdirSync(marker).length }));
    const varianten = arten.flatMap(art => [0, 2].flatMap(nr => Array.from({ length: 8 }, (_, i) => ({ art, nr, ab: Math.floor(i * proTermin[nr] / 8) }))));
    for (const [i, v] of varianten.entries()) {
      if (i % teile !== teil) continue;
      leereMorgen(); const aus = [];
      for (let nr = 0; nr < TERMINE.length; nr++) {
        if (nr === v.nr) { stoerung = { ab: anfragen + v.ab, n: 0, stoere: ARTEN[v.art].stoere }; absturz = Boolean(ARTEN[v.art].absturz); }
        aus.push(await termin(nr, i % 2 === 1 && nr === v.nr + 1)); if (nr === v.nr) { v.getroffen = stoerung.getroffen || null; stoerung = null; absturz = false; }
      }
      const quittungen = JSON.parse(db.psql("select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from public.process_runs where process like 'briefing-%' group by 1) q"));
      log("MORGEN " + JSON.stringify({ ...v, aus, gesperrt: fs.existsSync(offen), marker: fs.readdirSync(marker).length, quittungen }));
    }
    server.close(); server.closeAllConnections();
  }
  // Kundenlöschung über den echten Ablageweg. Nach einer unbestätigten Antwort wiederholt ein Mensch die Löschung, wie in der Verwaltung.
  async function pruefeLoeschung() {
    process.env.HELMUT_MANDATSLOESCHUNG_V1 = "true"; stelleUhr(START); versatz = START - uhr();
    const loesche = async id => {
      Object.assign(console, { log: still, warn: still, error: still });
      try { const r = await wartungModul.arbeiten("loeschung", () => db.storage.deleteProfileData(id)); return r.ok === false ? r.loeschstatus : "gelöscht"; }
      catch (e) { return e.statusCode ? `Hinweis ${e.statusCode}` : "Fehler"; }
      finally { Object.assign(console, { log, warn: log, error: log }); }
    };
    const wartungModul = require("../lib/helmut/release-wartung");
    const lege = id => db.storage.saveProfile({ id, fullName: "Erika Muster", party: "SPD", parliamentType: "Bundestag", state: "Berlin", focusTopics: ["Verkehr"], profileActive: false });
    const rest = id => Number(db.psql(`select count(*) from public.profiles where id='${id}'`));
    await lege("testmandat-ruhig"); const vor = anfragen, ruhig = await loesche("testmandat-ruhig"), proLauf = anfragen - vor;
    log("RUHIG " + JSON.stringify({ proLauf, ruhig, rest: rest("testmandat-ruhig") }));
    const varianten = arten.flatMap(art => Array.from({ length: proLauf }, (_, ab) => ({ art, ab })));
    for (const [i, v] of varianten.entries()) {
      if (i % teile !== teil) continue;
      for (const m of fs.readdirSync(marker)) fs.unlinkSync(path.join(marker, m));
      const id = "testmandat-l" + i; await lege(id);
      stoerung = { ab: anfragen + v.ab, n: 0, stoere: ARTEN[v.art].stoere };
      const erste = await loesche(id); v.getroffen = stoerung.getroffen || null; stoerung = null;
      const nachErster = rest(id), offen = fs.readdirSync(marker).length, zweite = erste === "gelöscht" ? null : await loesche(id);
      log("LOESCHUNG " + JSON.stringify({ ...v, erste, nachErster, marker: offen, zweite, rest: rest(id) }));
    }
  }
  try {
    if (modus === "morgen") return await pruefeMorgen();
    if (modus === "loeschung") return await pruefeLoeschung();
    // Ungestört: Zahl der Anfragen eines Ticks bestimmen.
    leere(); await saat(); await tick(0); const vor = anfragen; const ruhig = await tick(1); const proTick = anfragen - vor;
    log(JSON.stringify({ proTick, laeufe: ruhig.laeufe, konten: konten(), ereignisse: ruhig.ereignisse.slice(0, 2) }).slice(0, 1500));
    assert.equal(ruhig.laeufe, 2, "Ohne Störung arbeiten beide Termine");
    const varianten = arten.flatMap(art => Array.from({ length: proTick }, (_, ab) => ({ art, ab })));
    for (const [i, v] of varianten.entries()) {
      if (i % teile !== teil) continue;
      leere(); for (const m of fs.readdirSync(marker)) fs.unlinkSync(path.join(marker, m));
      await saat(); await tick(0);
      stoerung = { ab: anfragen + v.ab, n: 0, stoere: ARTEN[v.art].stoere };
      const von = performance.now(), t1 = await tick(1), dauer = Math.round((performance.now() - von) / 1000), getroffen = stoerung.getroffen; stoerung = null;
      const offen = fs.readdirSync(marker).length, t2 = await tick(2), t3 = await tick(3), k = konten();
      assert.equal(k.mehrfach, 0); assert(k.fenster <= 96 && k.sekunden <= 28800);
      log("VARIANTE " + JSON.stringify({ art: v.art, ab: v.ab, getroffen: getroffen || null, gestoerterTickLief: t1.laeufe > 1,
        erholt: t3.laeufe - t2.laeufe === 1 && t2.laeufe - t1.laeufe === 1, steht: t3.laeufe === t1.laeufe,
        offen: Number(db.psql("select count(*) from public.helmut_jobs where status<>'erledigt'")), doppelt: [...ausgefuehrt.values()].filter(n => n > 1).length,
        gruende: [t1, t2, t3].map(t => t.r.grund || (t.r.ok ? "ok" : t.r.status || t.r.fehlerklasse || "?")), marker: offen, dauer, ...k }));
    }
  } finally { globalThis.fetch = netz; globalThis.Date = Echtzeit; await db.stoppe(); fs.rmSync(basis, { recursive: true, force: true }); }
}
main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
