"use strict";
const assert = require("node:assert/strict");
const { pruefe } = require("../lib/helmut/quellen-automatik");
const fenster = require("../lib/helmut/quellen-arbeitsfenster");
const ENV = { HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_SCALABLE_PIPELINE: "on", HELMUT_SOURCE_MODE: "off",
  HELMUT_JOB_DISPATCH_MODE: "off", HELMUT_KLASSEN_GRENZEN: "on",
  HELMUT_QUELLEN_FENSTER_TAG: "8", HELMUT_QUELLEN_SEKUNDEN_TAG: "2400", HELMUT_ORIGINALABRUFE_TAG: "16" };
let pass = 0;
async function check(name, fn) { await fn(); console.log("PASS " + name); pass++; }
// Bildet die echte PostgREST-Logik nach (`or=(…,and(…))`, `last_error.is.null`,
// `last_error.not.ilike.<muster>`). Bewusst NICHT der Klassifikator: der Test prueft
// die tatsaechlich gesendete Abfrage, nicht die Absicht des Aufrufers.
function splitte(text) {
  const teile = []; let tiefe = 0, start = 0;
  for (let i = 0; i < text.length; i++) {
    const z = text[i];
    if (z === "(") tiefe++;
    else if (z === ")") tiefe--;
    else if (z === "," && tiefe === 0) { teile.push(text.slice(start, i)); start = i + 1; }
  }
  teile.push(text.slice(start));
  return teile;
}
function filterTerm(t, job) {
  const gruppe = /^(and|or)\((.*)\)$/.exec(t);
  if (gruppe) {
    const teile = splitte(gruppe[2]);
    return gruppe[1] === "and" ? teile.every(x => filterTerm(x, job)) : teile.some(x => filterTerm(x, job));
  }
  if (t === "last_error.is.null") return job.last_error == null;
  if (t === "job_type.neq.document_understanding") return job.job_type !== "document_understanding";
  if (t === "status.eq.laeuft") return job.status === "laeuft";
  if (t.startsWith("due_at.lte.")) return Date.parse(job.due_at) <= Date.parse(t.slice("due_at.lte.".length));
  const m = /^last_error\.not\.ilike\.(.*)$/.exec(t);
  if (!m) throw Error("unbekannter Filter: " + t);
  if (job.last_error == null) return false;                 // SQL: NOT ILIKE auf NULL ist NULL
  const regex = new RegExp("^" + m[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\*/g, ".*") + "$", "i");
  return !regex.test(String(job.last_error));
}
function orFilterLiest(job, url) {
  const q = decodeURIComponent(url), start = q.indexOf("&or=");
  if (start < 0) return true;
  const auf = q.indexOf("(", start); let tiefe = 0, ende = -1;
  for (let j = auf; j < q.length; j++) {
    if (q[j] === "(") tiefe++;
    else if (q[j] === ")") { tiefe--; if (tiefe === 0) { ende = j; break; } }
  }
  if (ende < 0) throw Error("or-Filter unvollstaendig");
  return splitte(q.slice(auf + 1, ende)).some(t => filterTerm(t, job));
}
function welt() {
  let zeit = Date.parse("2026-11-11T03:00:00Z");
  const w = { laeufe: [], verbraucht: 0, plan: null, plaene: null, alt: [], offen: [], faellig: [], fehlgeschlagen: [],
    reads: [], journalTags: [], offeneTags: [], reservierungen: 0, arbeit: 0, frei: 0 };
  w.now = () => zeit; w.weiter = ms => zeit += ms;
  w.setze = wert => { zeit = typeof wert === "number" ? wert : Date.parse(wert); };
  w.run = (status, reason = null) => ({ runId: "synthetischer-lauf-" + zeit, process: "warteschlange-crawl", status, reason,
    startedAt: new Date(zeit - 10000).toISOString(), finishedAt: status === "running" ? null : new Date(zeit - 1000).toISOString() });
  w.deps = {
    leseLaeufe: async o => w.laeufe.filter(r => r.process === o.process),
    journal: { lesen: async tag => { w.journalTags.push(tag); return w.plaene ? (w.plaene.get(tag) ?? null) : w.plan; },
      offene: async ({ bisTag }) => { w.offeneTags.push(bisTag); return { plaene: w.alt, weitereVorhanden: false }; } },
    request: async (url, options) => {
      assert.equal(options, undefined, "Entscheidung darf ausschliesslich lesen"); w.reads.push(url);
      if (url.startsWith("/rest/v1/helmut_anbieter_fenster?")) return (typeof w.konten === "function" ? w.konten(url) : w.konten) || (w.verbraucht ? [
        { schluessel: "quellenarbeit|fenster", verbraucht: w.verbraucht },
        ...(url.includes("reservierte-sekunden") ? [{ schluessel: "quellenarbeit|reservierte-sekunden",
          verbraucht: w.sekunden ?? w.verbraucht * 300 }] : []),
        ...Array.from({ length: Math.max(0, w.verbraucht) }, (_, i) => ({ schluessel: `quellenarbeit|slot|${i}`, verbraucht: 1 }))] : []);
      if (url.includes("lease_owner=like.")) return w.abgebrochene;
      if (url.includes("select=id&status=eq.laeuft")) return w.laufendeJobs || [];
      assert.ok(url.startsWith("/rest/v1/helmut_jobs?"));
      // Der Server filtert bewusst geschlossene Auftraege (Relevanzfenster/Obergrenze/
      // entfallener Bedarf) aus der Fehlerlesung. Die Ersatzantwort bildet genau die
      // gesendete Abfrage nach — keine zweite Absichtspruefung.
      if (url.includes("status=eq.fehlgeschlagen")) {
        assert.match(url, /limit=20&/);
        return w.fehlgeschlagen.filter(j => orFilterLiest(j, url)).slice(0, 20);
      }
      assert.match(url, url.includes("job_type=in.") ? /limit=101/ : /limit=1/);
      const bis = /due_at\.lte\.([^),]+)/.exec(decodeURIComponent(url))?.[1];
      return url.includes("job_type=in.") ? w.faellig.filter(j => !j.due_at || Date.parse(j.due_at) <= Date.parse(bis)) : w.offen.filter(j => orFilterLiest(j, url)).slice(0, 1);
    }
  };
  w.pruefe = (env = ENV, ganztags = false, reparatur = null) => pruefe({ env, now: w.now, deps: w.deps, ganztags, reparatur });
  w.gate = (arbeit, adminAuftrag = null, ganztags = false, reparatur = null) => fenster.fuehreAus({ env: w.env || ENV, adminAuftrag, ganztags,
    arbeit: async ({ freigabe }) => { w.arbeit++; return arbeit(freigabe); },
    deps: { now: w.now, bereitschaft: async () => ({ bereit: w.bereit !== false }), automatik: () => w.pruefe(w.env, ganztags, reparatur),
      reserviere: async args => { w.reservierungen++; return w.reserviere ? w.reserviere(args) : { verfuegbar: true, erlaubt: true }; },
      klassen: { belege: async () => ({ erlaubt: true, slot: "synthetic-slot" }), gebeFrei: async () => { w.frei++; } } } });
  w.fertig = () => { w.plan = { zustand: "fertig", cursor: 1, auftraege: [{}] }; w.verbraucht = 1; w.laeufe = [w.run("success")]; };
  return w;
}
const planFertig = (extra = {}) => ({ zustand: "fertig", cursor: 1, auftraege: [{}], ...extra });
const planOffen = (extra = {}) => ({ zustand: "offen", cursor: 0, auftraege: [{}], ...extra });
const tagesLauf = (id, startedAt, status = "success", extra = {}) => ({ runId: id, process: "warteschlange-crawl",
  status, reason: null, startedAt: new Date(startedAt).toISOString(),
  finishedAt: new Date(startedAt + 60000).toISOString(), ...extra });
async function main() {
  await check("Sieben reguläre Leerticks belegen den Quellenstatus, ein stehender Worker nicht", async () => {
    const { betreibe } = require("../worker");
    const monitor = require("../lib/helmut/betriebsmonitor");
    const commit = "a".repeat(40);
    const env = { ...ENV, HELMUT_SOURCE_MODE: "", HELMUT_CRAWL_EXECUTOR: "hetzner", HELMUT_EXEC_LOCATION: "hetzner-de",
      HELMUT_COMMIT_SHA: commit };
    const instanz = "1".repeat(12);
    const zeiten = ["21:15:07", "21:30:05", "21:45:04", "22:00:06", "22:15:06", "22:30:06", "22:45:06"];
    const alt = tagesLauf("cron-crawl-20261227210000-test", Date.parse("2026-12-27T21:00:00Z"),
      "success", { finishedAt: "2026-12-27T21:00:19Z" });
    const w = welt();
    w.env = env;
    w.plaene = new Map([["2026-12-27", planFertig()]]);
    w.laeufe = [alt];
    w.verbraucht = 1;
    let tick = 0, istwert, stand2342, schreibversuche = 0;
    const ctrl = new AbortController();
    const datum = utc => "2026-12-27T" + utc + "Z";
    let prozessStartMs = Date.parse(datum("20:55:00"));
    const request = async (pfad, opts = {}) => {
      const url = new URL(pfad, "https://fixture.invalid");
      if (url.pathname === "/rest/v1/helmut_jobs") {
        assert.equal(opts.method, "GET");
        assert.equal(url.searchParams.get("limit"), "1");
        const bis = /due_at\.lte\.([^),]+)/.exec(url.searchParams.get("or"))[1];
        return w.faellig.filter(j => !j.due_at || Date.parse(j.due_at) <= Date.parse(bis));
      }
      assert.equal(url.pathname, "/rest/v1/helmut_store");
      const methode = opts.method || "GET";
      if (methode === "GET") return istwert ? [structuredClone(istwert)] : [];
      schreibversuche++;
      const body = JSON.parse(opts.body);
      if (methode === "PATCH") {
        assert.match(url.searchParams.get("id"), /^eq\./);
        assert.equal(url.searchParams.get("data->>beobachtetAm"), "lt." + body.data.beobachtetAm);
        const ersatz = url.searchParams.get("or");
        const ruhe = ["automatik-erledigt", "automatik-wartet"], positiv = ruhe.includes(body.data.entscheidung);
        const nachNeustart = positiv ? ",data->>beobachtetAm.lt." + new Date(prozessStartMs).toISOString() : "";
        assert.equal(url.searchParams.get("select"), "id,data");
        assert.equal(ersatz, "(data->>slot.lt." + body.data.slot
          + ",and(data->>slot.eq." + body.data.slot + ",data->>entscheidung.in.(" + ruhe.join(",") + ")" + nachNeustart + ")"
          + ",data->>beobachtetAm.eq." + body.data.beobachtetAm + ")");
        if (!istwert || istwert.data.beobachtetAm >= body.data.beobachtetAm) return [];
        const gleicherSlot = istwert.data.slot === body.data.slot && ruhe.includes(istwert.data.entscheidung)
          && (!positiv || Date.parse(istwert.data.beobachtetAm) < prozessStartMs);
        if (istwert.data.slot >= body.data.slot && !gleicherSlot) return [];
        istwert = { ...istwert, data: body.data, updated_at: body.data.beobachtetAm };
        return [{ id: istwert.id }];
      }
      assert.equal(methode, "POST");
      assert.match(opts.headers.Prefer, /resolution=ignore-duplicates/);
      if (!istwert) istwert = { ...body, updated_at: body.data.beobachtetAm };
    };
    w.setze(datum(zeiten[0]));
    await betreibe({
      signal: ctrl.signal, jetzt: w.now, pause: async () => {
        if (tick === 5) stand2342 = structuredClone(istwert);
        if (++tick === 7) ctrl.abort();
        else w.setze(datum(zeiten[tick]));
      },
      lauf: () => w.gate(() => assert.fail("Keine Arbeit bei leerer Queue"), null, true),
      log: () => {}, retention: async () => assert.fail("Keine Retention"),
      speichereQuellenstatus: args => require("../lib/helmut/quellen-leerlauf").schreibe({ ...args, env, request, instanz, prozessStartMs })
    });
    assert.equal(w.arbeit, 0);
    assert.equal(w.reservierungen, 0);
    assert.equal(w.frei, 7);
    assert.equal(schreibversuche, 8, "Einfügen beim ersten Tick, danach nur ein PATCH");
    assert.equal(istwert.data.beobachtetAm, "2026-12-27T22:45:06.000Z");
    const leerlauf = require("../lib/helmut/quellen-leerlauf");
    const kritisch = ["auftraege-terminal-offen", "warteschlange-kritisch"];
    const veraltet = ["auftraege-terminal-offen", "quellenlauf-veraltet", "warteschlange-kritisch"];
    const beobachte = async ({ zeit = datum("22:42:00"), release = commit, crawl = alt,
      lese = request, pruefe = ({ now }) => { if (now) w.setze(now()); return w.pruefe(env, true); }, konfig = env,
      leseWorker = () => ({ version: 1, commit: release, instanz, gestartetMs: Date.parse(datum("20:55:00")),
        beobachtetMs: Date.parse(datum("22:40:00")) }) } = {}) => {
      w.setze(zeit);
      return (await monitor.lese({
        now: new Date(zeit),
        storage: { verstehenKennzahlen: async () => ({ verfuegbar: true, zustaende: [] }),
          readAuthStore: async () => ({ systemErrors: [] }), supabaseRequest: async () => [] },
        leseQueue: async () => ({ verfuegbar: true, motor: { aktiv: true }, zustand: "kritisch",
          kennzahlen: { abgelaufeneLeases: 0, endgueltigFehler: 100, endgueltigFehlerAktuell: 1 },
          blockiert: { anzahl: 0, aktuell: 0 } }),
        leseLauf: async () => ({ ok: true, laeufe: { "warteschlange-crawl": {
          startedAt: crawl.startedAt, createdAt: crawl.finishedAt, status: crawl.status, abschlussUnauffaellig: true },
          "warteschlange-pipeline": null } }),
        leseQuellenleerlauf: jetztMs => leerlauf.bestaetigt({ jetztMs, leseWorker, leseZeit: () => jetztMs, request: lese, env: konfig, pruefe })
      })).befunde;
    };
    istwert = undefined;
    assert.deepEqual(await beobachte(), veraltet, "0/7 Ticks: leerer Bedarf allein reicht nicht");
    istwert = stand2342;
    assert.deepEqual(await beobachte(), kritisch, "7/7 Ticks: nur die Quellenwarnung entfällt");
    assert.deepEqual(await beobachte({ release: "b".repeat(40) }), veraltet);
    assert.deepEqual(await beobachte({ lese: async () => { throw Error("synthetische Verbindung"); } }), veraltet);
    assert.deepEqual(await beobachte({ lese: async () => [istwert, istwert] }), veraltet);
    assert.deepEqual(await beobachte({ lese: async () => [{ ...istwert, data: { ...istwert.data, ort: "local" } }] }), veraltet);
    assert.deepEqual(await beobachte({ lese: async () => [{ ...istwert, updated_at: datum("22:43:00") }] }), veraltet);
    assert.deepEqual(await beobachte({ pruefe: async () => ({ grund: "automatik-unbekannt" }) }), veraltet);
    assert.deepEqual(await beobachte({ konfig: { ...env, HELMUT_CRAWL_EXECUTOR: "anderer-arbeiter" } }), veraltet);
    assert.deepEqual(await beobachte({ zeit: datum("23:00:00") }), veraltet, "Neuer Berliner Tag ohne Tick");
    assert.deepEqual(await beobachte({ crawl: { ...alt, status: "running" } }), veraltet);
    assert.deepEqual(await beobachte({ crawl: { ...alt, status: "failed" } }), veraltet);
    w.offen = w.faellig = [{ id: "synthetisch", job_type: "source_fetch", status: "wartend", attempts: 0, max_attempts: 3 }];
    assert.deepEqual(await beobachte(), veraltet, "Neu fällige Arbeit trotz Statusbeleg");
    assert.deepEqual(await beobachte({ pruefe: async () => ({ erlaubt: false, grund: "automatik-erledigt" }) }),
      veraltet, "Ein erst nach dem Bedarfsentscheid fälliger Auftrag erhält die Warnung");
    w.offen = w.faellig = [];
    assert.deepEqual(await beobachte({ zeit: datum("22:57:00") }), veraltet, "Neuer Slot ohne passenden Beleg");

    // 01.01.2027, lokaler Wochenlauf: Tagsüber warten geplante Aufträge auf ihre Uhrzeit. Das ist Ruhe, kein Stillstand.
    const erledigtBeleg = istwert, wartend = { id: "spaeter", job_type: "source_fetch", status: "wartend", attempts: 0, max_attempts: 3,
      due_at: datum("23:30:00") };
    istwert = undefined;
    w.offen = [wartend];
    w.setze(datum("22:30:06"));
    const tickSignal = new AbortController();
    await betreibe({ signal: tickSignal.signal, jetzt: w.now, pause: async () => tickSignal.abort(),
      lauf: () => w.gate(() => assert.fail("Kein Abruf vor der geplanten Zeit"), null, true),
      log: () => {}, retention: async () => assert.fail("Keine Retention"),
      speichereQuellenstatus: args => leerlauf.schreibe({ ...args, env, request, instanz, prozessStartMs }) });
    assert.equal(istwert.data.entscheidung, "automatik-wartet");
    assert.deepEqual(await beobachte(), kritisch, "Geplante Ruhe bis zum nächsten Termin ist kein veralteter Quellenlauf");
    // Gegenproben: Ein echter Stillstand meldet sich weiter.
    assert.deepEqual(await beobachte({ leseWorker: () => null }), veraltet, "Der Worker läuft nicht mehr");
    assert.deepEqual(await beobachte({ zeit: datum("22:57:00") }), veraltet, "Der Worker hat den nächsten Termin ausgelassen");
    assert.deepEqual(await beobachte({ crawl: { ...alt, status: "failed" } }), veraltet, "Der letzte Lauf ist gescheitert");
    assert.deepEqual(await beobachte({ pruefe: async () => ({ erlaubt: false, grund: "automatik-startfehler" }) }), veraltet,
      "Die Automatik hat nach einem Fehler angehalten");
    w.offen = w.faellig = [{ ...wartend, due_at: datum("22:35:00") }];
    assert.deepEqual(await beobachte(), kritisch, "Erst nach dem Slot fällig: Der nächste Slot um 22:45 holt den Auftrag");
    assert.deepEqual(await beobachte({ zeit: datum("22:57:00") }), veraltet, "Der nächste Slot hat ihn nicht geholt");
    w.offen = w.faellig = [{ ...wartend, due_at: datum("22:30:00") }];
    assert.deepEqual(await beobachte(), veraltet, "Ein beim Slot schon fälliger Auftrag bleibt liegen");
    assert.deepEqual(await beobachte({ pruefe: async () => ({ erlaubt: false, grund: "automatik-wartet" }) }), veraltet,
      "Ein erst nach dem Bedarfsentscheid fälliger Auftrag erhält die Warnung");
    w.offen = w.faellig = [];
    istwert = erledigtBeleg;

    const alterProzess = prozessStartMs;
    const neustart = Date.parse(datum("22:30:08"));
    const aktuellerWorker = () => ({ version: 1, commit, instanz, gestartetMs: neustart,
      beobachtetMs: Date.parse(datum("22:40:00")) });
    assert.deepEqual(await beobachte({ leseWorker: aktuellerWorker }), veraltet, "Alte Quittung nach Neustart");
    prozessStartMs = neustart;
    const restartSignal = new AbortController();
    await betreibe({
      signal: restartSignal.signal, jetzt: () => Date.parse(datum("22:30:09")), pause: async () => restartSignal.abort(),
      lauf: async () => ({ uebersprungen: true, verarbeitet: false, grund: "automatik-erledigt" }),
      log: () => {}, retention: async () => assert.fail("Keine Retention"),
      speichereQuellenstatus: args => leerlauf.schreibe({ ...args, env, request, instanz, prozessStartMs })
    });
    assert.deepEqual(await beobachte({ leseWorker: aktuellerWorker }), kritisch, "Neustart bestätigt nur den Quellenstatus");
    istwert = stand2342;
    prozessStartMs = alterProzess;

    assert.equal(await leerlauf.schreibe({ env, request, instanz, prozessStartMs, startMs: Date.parse(datum("22:30:07")),
      jetztMs: Date.parse(datum("22:30:08")), ergebnis: null }), true);
    assert.deepEqual(await beobachte(), veraltet, "Unbekannter erneuter Ausgang im selben Slot bleibt sichtbar");
    assert.equal(await leerlauf.schreibe({ env, request, instanz, prozessStartMs, startMs: Date.parse(datum("22:30:01")),
      jetztMs: Date.parse(datum("22:30:02")), ergebnis: {
        uebersprungen: true, verarbeitet: false, grund: "automatik-erledigt" } }), true);
    assert.deepEqual(await beobachte(), veraltet, "Ein verspäteter älterer Schreibvorgang überholt den neuen Befund nicht");
    await leerlauf.schreibe({ env, request, instanz, prozessStartMs, startMs: Date.parse(datum("22:30:09")), jetztMs: Date.parse(datum("22:30:10")),
      ergebnis: { uebersprungen: true, verarbeitet: false, grund: "automatik-erledigt" } });
    assert.deepEqual(await beobachte(), veraltet, "Neustart im selben Slot hebt eine bereits bekannte Störung nicht auf");
    const abbruch = new AbortController();
    let geschriebenNachAbbruch = false;
    await betreibe({ signal: abbruch.signal, jetzt: () => Date.parse(datum("22:30:07")),
      lauf: async () => { abbruch.abort(); return { uebersprungen: true, verarbeitet: false, grund: "automatik-erledigt" }; },
      log: () => {}, speichereQuellenstatus: async () => { geschriebenNachAbbruch = true; } });
    assert.equal(geschriebenNachAbbruch, false);
    istwert = undefined;
    const std = Date.parse("2026-10-25T00:15:07Z");
    prozessStartMs = std - 900000;
    await leerlauf.schreibe({ env, request, instanz, prozessStartMs, startMs: std, jetztMs: std,
      ergebnis: { uebersprungen: true, verarbeitet: false, grund: "automatik-erledigt" } });
    assert.equal(await leerlauf.bestaetigt({ jetztMs: Date.parse("2026-10-25T01:15:12Z"), env, request,
      leseZeit: () => Date.parse("2026-10-25T01:15:12Z"),
      leseWorker: () => ({ version: 1, commit, instanz, gestartetMs: prozessStartMs,
        beobachtetMs: Date.parse("2026-10-25T01:15:10Z") }) }),
      false, "Die zweite 02:15-Uhr-Stunde übernimmt keinen Status aus der ersten");
  });

  await check("Berliner Weihnachtsfeiertag und Wochenende trennen Leerlauf, Pflichtlücke und Ausgabestand", async () => {
    const { betreibe } = require("../worker");
    const monitor = require("../lib/helmut/betriebsmonitor");
    const leerlauf = require("../lib/helmut/quellen-leerlauf");
    const tagesbetrieb = require("../lib/helmut/quellen-tagesbetrieb");
    const versorgung = require("../lib/helmut/quellen-versorgungsstand");
    const commit = "a".repeat(40), instanz = "1".repeat(12);
    const prozessStartMs = Date.parse("2026-12-24T20:00:00+01:00");
    const env = { ...ENV, HELMUT_SOURCE_MODE: "", HELMUT_CRAWL_EXECUTOR: "hetzner", HELMUT_EXEC_LOCATION: "hetzner-de",
      HELMUT_COMMIT_SHA: commit };
    const w = welt();
    w.env = env;
    w.plaene = new Map();
    w.verbraucht = 1;
    let istwert, laeufe, abbruch, geschrieben = 0;
    const iso = ms => new Date(ms).toISOString();
    const request = async (pfad, opts = {}) => {
      const url = new URL(pfad, "https://fixture.invalid");
      if (url.pathname === "/rest/v1/helmut_jobs") {
        assert.equal(opts.method, "GET");
        assert.match(url.searchParams.get("or") || "", /status\.eq\.wartend/);
        assert.ok(url.searchParams.get("or").includes("due_at.lte." + istwert.data.beobachtetAm), "Maßgeblich ist der Zeitpunkt der Workerprüfung");
        return w.faellig;
      }
      assert.equal(url.pathname, "/rest/v1/helmut_store");
      if (opts.method === "GET") return istwert ? [istwert] : [];
      const body = JSON.parse(opts.body);
      if (opts.method === "PATCH") {
        if (!istwert) return [];
        assert.match(url.searchParams.get("or") || "", /data->>slot\.lt\./);
        assert.ok(body.data.slot > istwert.data.slot, "Jeder gespeicherte Leertick hat einen neuen UTC-Slot");
      } else {
        assert.equal(opts.method, "POST");
        assert.equal(istwert, undefined, "Nur der erste Slot braucht den Insert");
      }
      istwert = { id: body.id || istwert.id, data: body.data, updated_at: body.data.beobachtetAm };
      geschrieben++;
      return [{ id: istwert.id }];
    };
    const beobachte = async ({ beleg = true, release = commit, pruefeBedarf = () => w.pruefe(env, true) } = {}) =>
      (await monitor.lese({
        now: new Date(w.now()),
        storage: { verstehenKennzahlen: async () => ({ verfuegbar: true, zustaende: [] }),
          readAuthStore: async () => ({ systemErrors: [] }), supabaseRequest: async () => [] },
        leseQueue: async () => ({ verfuegbar: true, motor: { aktiv: true }, zustand: "gruen",
          kennzahlen: { abgelaufeneLeases: 0, endgueltigFehler: 0 }, blockiert: { anzahl: 0 } }),
        leseLauf: async () => ({ ok: true, laeufe }),
        leseQuellenleerlauf: jetztMs => leerlauf.bestaetigt({ jetztMs, leseZeit: w.now, env, request, pruefe: pruefeBedarf,
          leseWorker: () => beleg ? { version: 1, commit: release, instanz, gestartetMs: prozessStartMs,
            beobachtetMs: jetztMs - 1000 } : null })
      })).befunde;
    const alarm = ["quellenlauf-veraltet"];
    for (const [tag, wochentag] of [["2026-12-25", "Freitag"], ["2026-12-26", "Samstag"], ["2026-12-27", "Sonntag"]]) {
      const termine = ["07:30:07", "07:45:06"].map(uhr => Date.parse(tag + "T" + uhr + "+01:00"));
      const vorher = tag + "T05:30:00+01:00";
      laeufe = { "warteschlange-crawl": { startedAt: vorher, createdAt: tag + "T05:31:00+01:00",
        status: "success", abschlussUnauffaellig: true }, "warteschlange-pipeline": null };
      w.laeufe = [tagesLauf("kalender-" + tag, Date.parse(vorher))];
      w.plaene.set(tag, planFertig());
      let slot = 0;
      w.setze(termine[slot]);
      assert.equal(new Intl.DateTimeFormat("de-DE", { weekday: "long", timeZone: "Europe/Berlin" }).format(w.now()), wochentag);
      assert.equal(tagesbetrieb.betriebstag(w.now()).tag, tag);
      assert.deepEqual(await beobachte(), alarm, "Vor dem ersten neuen Tagesbeleg bleibt der Alarm");
      abbruch = new AbortController();
      await betreibe({
        signal: abbruch.signal, jetzt: w.now,
        lauf: () => w.gate(() => assert.fail("Kein Abruf bei bestätigtem Ausbleiben neuer Arbeit"), null, true),
        speichereQuellenstatus: args => leerlauf.schreibe({ ...args, env, request, instanz, prozessStartMs }),
        retention: async () => assert.fail("Keine Retention"), koAbschluss: async () => assert.fail("Kein KO-Abschluss"),
        log: () => {}, pause: async () => {
          assert.equal(istwert.data.entscheidung, "automatik-erledigt");
          assert.equal(istwert.data.beobachtetAm, iso(termine[slot]));
          w.weiter(2000);
          assert.deepEqual(await beobachte(), [], "Ein frischer Leertick entkräftet den Quellenalarm");
          assert.deepEqual(await beobachte({ beleg: false }), alarm, "Fehlende Worker-Identität hält den Alarm");
          assert.deepEqual(await beobachte({ release: "b".repeat(40) }), alarm, "Fremde Worker-Version hält den Alarm");
          if (++slot === termine.length) abbruch.abort();
          else w.setze(termine[slot]);
        }
      });
      assert.equal(slot, termine.length);
    }
    assert.equal(geschrieben, 6);
    assert.equal(w.arbeit, 0);
    assert.equal(w.reservierungen, 0);

    const tag = "2026-12-27", schnitt = tagesbetrieb.zeiten(w.now()).redaktionsschluss;
    const quelle = { id: "pflicht-kalender" }, dueAt = iso(schnitt - 15 * 60_000);
    const pflicht = { jobType: "source_fetch", priority: 35, idempotencyKey: quelle.id,
      tenantId: null, dueAt, payload: { art: "geteilt", quelle } };
    const row = { id: "00000000-0000-4000-8000-000000000075", status: "wartend", job_type: "source_fetch",
      idempotency_key: quelle.id, tenant_id: null, first_due_at: dueAt, due_at: dueAt, payload: pflicht.payload };
    w.faellig = w.offen = [row];
    assert.deepEqual(await beobachte({ pruefeBedarf: () => ({ erlaubt: false, grund: "automatik-erledigt" }) }),
      alarm, "Ein erst nach dem Automatikentscheid sichtbarer Pflichtauftrag hält den Alarm");

    const profile = { id: "kalender-isoliert", fullName: "Synthetisches Testprofil", parliamentType: "Bundestag" };
    const stand = await versorgung.lese({ mandat: profile.id, jetztMs: w.now(), quellenBis: schnitt, env, deps: {
      planungsrest: { lesen: async planTag => {
        assert.equal(planTag, tag);
        return { zustand: "fertig", auftraege: [pflicht] };
      } },
      request: async pfad => {
        assert.match(decodeURIComponent(pfad), /idempotency_key=in\.\("pflicht-kalender"\)/);
        return [row];
      }
    } });
    assert.equal(stand.zustand, "offen");
    assert.deepEqual(stand.pflichtAbrufabdeckung, { geplant: 1, bestaetigt: 0, geliefert: 0 });
    const fachstand = require("../lib/helmut/briefingContract").buildCurrentHelmutState({ profile, now: new Date(w.now()), versorgung: stand });
    assert.equal(fachstand.emptyState.kind, "gap");
    const alterStand = "2026-12-26T18:05:00+01:00";
    const source = { name: "Synthetische Quelle", url: "https://example.invalid/dokument/1", linkType: "direct", publishedAt: alterStand };
    const html = require("./lib/briefing-ansichten")({
      currentHelmutState: fachstand, reason: "tagespaket-fehlt",
      vortagBriefing: { erzeugtAm: alterStand, items: [{ id: "vg-kalender", vorgangId: "vg-kalender",
        title: "Belegter Stand vom Feiertag", decision: "Beobachten", summary: "Synthetischer Altstand.",
        primarySource: source, sources: [source] }] }
    }, iso(w.now()), profile).html.briefing;
    assert.match(html, /data-ui-stand[\s\S]*?Stand: gestern, 18:05 Uhr/);
    assert.match(html, /Belegter Stand vom Feiertag/);
    assert.doesNotMatch(html, /Stand: heute|kein neuer Tagesanlass|nichts Neues|keine neuen (?:Vorgänge|Meldungen)|ruhiger Tag|pflicht-kalender/i);
  });

  await check("Berliner Betriebstag bildet 23:15/23:30/23:45 UTC als 00:15/00:30/00:45 Berlin", async () => {
    const { betriebstag } = require("../lib/helmut/quellen-tagesbetrieb");
    for (const [utc, tag, gestern, morgen, start] of [
      ["2026-12-25T22:45:00Z", "2026-12-25", "2026-12-24", "2026-12-26", "2026-12-24T23:00:00Z"],
      ["2026-12-25T23:15:00Z", "2026-12-26", "2026-12-25", "2026-12-27", "2026-12-25T23:00:00Z"],
      ["2026-12-25T23:30:00Z", "2026-12-26", "2026-12-25", "2026-12-27", "2026-12-25T23:00:00Z"],
      ["2026-12-25T23:45:00Z", "2026-12-26", "2026-12-25", "2026-12-27", "2026-12-25T23:00:00Z"],
      ["2026-12-26T00:00:00Z", "2026-12-26", "2026-12-25", "2026-12-27", "2026-12-25T23:00:00Z"]
    ]) {
      const grenze = betriebstag(Date.parse(utc));
      assert.equal(grenze.tag, tag, utc);
      assert.equal(grenze.gestern, gestern, utc);
      assert.equal(grenze.morgen, morgen, utc);
      assert.equal(grenze.startMs, Date.parse(start), utc);
      assert.equal(grenze.endeMs, Date.parse(start) + 86400000, utc);
    }
  });
  await check("00:15/00:30/00:45 Berlin starten trotz fertigem Vortagsplan erneut statt automatik-erledigt", async () => {
    for (const utc of ["2026-12-25T23:15:00Z", "2026-12-25T23:30:00Z", "2026-12-25T23:45:00Z"]) {
      const w = welt(); w.weiter(Date.parse(utc) - w.now());
      w.verbraucht = 2;
      w.laeufe = [tagesLauf("cron-crawl-vortag-a", Date.parse("2026-12-25T10:00:00Z")),
        tagesLauf("cron-crawl-vortag-b", Date.parse("2026-12-25T22:45:00Z"))];
      w.plaene = new Map([["2026-12-25", planFertig()]]);
      const entscheidung = await w.pruefe(ENV, true);
      assert.equal(entscheidung.grund, "automatik-erster-start", utc);
      assert.equal(entscheidung.erlaubt, true);
      assert.equal(w.journalTags.at(-1), "2026-12-26", utc);
      assert.ok(!w.journalTags.includes("2026-12-25"), utc);
      // Das Tageskontingent der DB bleibt das UTC-Tagesfenster seines RPC.
      assert.match(w.reads.find(url => url.includes("helmut_anbieter_fenster")),
        /fenster_start=eq\.2026-12-25T00%3A00%3A00Z/);
      assert.equal(w.plaene.get("2026-12-25").zustand, "fertig");
      assert.equal((await w.pruefe()).grund, "automatik-erledigt");
      assert.equal(w.journalTags.at(-1), "2026-12-25", utc);
    }
  });
  await check("Vortagsfehler sperrt den neuen Berliner Tag nicht, heutiger Fehler schon", async () => {
    const w = welt(); w.weiter(Date.parse("2026-12-25T23:15:00Z") - w.now());
    w.verbraucht = 1;
    w.laeufe = [tagesLauf("cron-crawl-vortag-fehler", Date.parse("2026-12-25T22:45:00Z"), "failed")];
    w.plaene = new Map([["2026-12-25", planFertig()]]);
    assert.equal((await w.pruefe(ENV, true)).grund, "automatik-erster-start");
    // Ein Fehler im laufenden Berliner Tag bleibt dagegen eine Sperre.
    w.weiter(15 * 60000); w.verbraucht = 2;
    w.laeufe = [...w.laeufe, tagesLauf("cron-crawl-heute-fehler", Date.parse("2026-12-25T23:15:00Z"), "failed")];
    w.plaene.set("2026-12-26", planOffen());
    assert.equal((await w.pruefe(ENV, true)).grund, "automatik-startfehler");
  });
  await check("23:45 Berlin bleibt beim laufenden Berliner Tag und liefert keinen falschen Rest", async () => {
    const w = welt(); w.weiter(Date.parse("2026-12-25T22:45:00Z") - w.now());
    w.verbraucht = 1;
    w.laeufe = [tagesLauf("cron-crawl-20261225-2230", Date.parse("2026-12-25T22:30:00Z"))];
    w.plaene = new Map([["2026-12-25", planFertig()]]);
    assert.equal((await w.pruefe(ENV, true)).grund, "automatik-erledigt");
    assert.equal(w.journalTags.at(-1), "2026-12-25");
    w.plaene.set("2026-12-25", planOffen());
    assert.equal((await w.pruefe(ENV, true)).grund, "automatik-restarbeit");
    w.plaene.set("2026-12-25", planFertig());
    w.alt = [];
    assert.equal((await w.pruefe(ENV, true)).grund, "automatik-erledigt");
    assert.equal(w.offeneTags.at(-1), "2026-12-24");
  });
  await check("01:00 Berlin setzt erfolgreich ohne Doppelstart oder falsche Restarbeit fort", async () => {
    const w = welt(); w.weiter(Date.parse("2026-12-26T00:00:00Z") - w.now());
    w.verbraucht = 0;
    w.laeufe = [tagesLauf("cron-crawl-20261225-2315", Date.parse("2026-12-25T23:15:00Z"))];
    w.plaene = new Map([["2026-12-26", planFertig()]]);
    assert.equal((await w.pruefe(ENV, true)).grund, "automatik-erledigt");
    assert.equal(w.journalTags.at(-1), "2026-12-26");
    assert.equal(w.offeneTags.at(-1), "2026-12-25");
    // Vortagsreste werden am Berliner Tag gesucht und als Rest gemeldet.
    w.alt = [{ tag: "2026-12-25", zustand: "offen" }];
    assert.equal((await w.pruefe(ENV, true)).grund, "automatik-restarbeit");
    w.alt = [];
    w.plaene.set("2026-12-26", planOffen());
    assert.equal((await w.pruefe(ENV, true)).grund, "automatik-restarbeit");
    w.plaene.set("2026-12-26", planFertig());
    w.offen = w.faellig = [{ id: "rest", attempts: 0, max_attempts: 3 }];
    assert.equal((await w.pruefe(ENV, true)).grund, "automatik-restarbeit");
    w.offen = w.faellig = [];
    // Startquittung ohne Plan bleibt fail-closed (kein zweiter Start).
    w.plaene = new Map();
    assert.equal((await w.pruefe(ENV, true)).grund, "automatik-unbekannt");
  });
  await check("Frühes Planfenster am UTC-Vortag bleibt für die Fehlerprüfung aktuell", async () => {
    const w = welt(); w.weiter(Date.parse("2026-12-25T23:30:00Z") - w.now());
    w.verbraucht = 1;
    w.laeufe = [tagesLauf("cron-crawl-20261225-2315", Date.parse("2026-12-25T23:15:00Z"))];
    w.plaene = new Map([["2026-12-26", planFertig({ auftraege: [
      { idempotencyKey: "frueh", freshnessWindow: "2026-12-25T16Z" }
    ] })]]);
    w.offen = w.faellig = [];
    assert.equal((await w.pruefe(ENV, true)).grund, "automatik-erledigt");
    const query = decodeURIComponent(w.reads.find(url => url.includes("status=eq.fehlgeschlagen")));
    assert.match(query, /last_seen_window\.gte\.2026-12-26/);
    assert.match(query, /last_seen_window\.lt\.2026-12-27/);
    assert.match(query, /freshness_window\.gte\.2026-12-26/);
    assert.match(query, /freshness_window\.lt\.2026-12-27/);
    assert.match(query, /last_seen_window\.in\.\(2026-12-25T16Z\)/);
    assert.match(query, /and\(last_seen_window\.is\.null,freshness_window\.in\.\(2026-12-25T16Z\)\)/);
    assert.ok(!query.includes("2026-12-25T08Z"));
  });
  await check("Tagesplan wird am Berliner Tag gelesen und sucht Vortagsreste bis Berlin gestern", async () => {
    const P = require("../lib/helmut/scalable-pipeline");
    const env = { ...ENV, HELMUT_SCALABLE_PIPELINE: "on" };
    const tags = [], offene = [];
    const journal = {
      lesen: async tag => { tags.push(tag); return tag === "2026-12-26"
        ? { ...planFertig(), tag: "2026-12-26", auftraege: [], cursor: 0, tagesplan: null } : null; },
      offene: async ({ bisTag }) => { offene.push(bisTag); return { plaene: [], weitereVorhanden: false }; }
    };
    const jetztMs = Date.parse("2026-12-25T23:15:00Z");
    const result = await P.setzePlanungFort({ jetztMs, planungsDeadlineMs: jetztMs + 60000, darfNeuPlanen: true,
      ganztags: true, env, deps: { planungsrest: journal, now: () => jetztMs } });
    assert.equal(result.ok, true);
    assert.equal(result.neuGeplant, false);
    assert.deepEqual(tags, ["2026-12-26"]);
    assert.deepEqual(offene, ["2026-12-25"]);
  });
  await check("Erster Tagesplan speichert das Manifest unter dem Berliner Tag", async () => {
    const P = require("../lib/helmut/scalable-pipeline");
    const env = { ...ENV, HELMUT_SCALABLE_PIPELINE: "on" };
    let gespeichert = null;
    const jetztMs = Date.parse("2026-12-25T23:15:00Z");
    const journal = {
      lesen: async tag => { assert.equal(tag, "2026-12-26"); return null; },
      sichereManifest: async (tag, data) => {
        gespeichert = { tag, data };
        return { ...data, tag, cursor: 0, zustand: data.auftraege.length ? "offen" : "fertig" };
      },
      bewegeCursor: async (tag, vor, cursor) => ({ ...vor, cursor,
        zustand: cursor === vor.auftraege.length ? "fertig" : "offen" })
    };
    const sourceDemand = {
      kompiliereQuellenbedarf: async () => ({ auftraege: [{
        jobType: "source_fetch", idempotencyKey: "amtlich", tenantId: null, priority: 50, maxAttempts: 5,
        dueAt: "2026-12-25T23:00:00.000Z",
        payload: { art: "geteilt", quelle: { id: "amtlich", crawlMethod: "rss",
          url: "https://example.invalid/amtlich", rssUrl: "https://example.invalid/amtlich" } }
      }], statistik: {}, fehlerhafteProfile: [], konfig: { archivStundenFenster: 168 } }),
      planeMandatsarbeit: () => ({ auftraege: [], fenster: "2026-12-25T00Z" }),
      amtlicheMorgenPrioritaet: quelle => quelle?.id === "amtlich" ? 35 : null,
      berichtsquelleAmMorgen: () => false
    };
    const fair = {
      tagesplan: () => ({ tag: "2026-12-25", reihenfolge: [], deckel: 50,
        notwendigOffen: 0, zuteilung: {}, reichtFuerAlleNotwendigen: true }),
      tagesSchluessel: () => "2026-12-25",
      globalerTopf: () => ({})
    };
    const result = await P.planeArbeit({ jetztMs, env, ganztags: true, deps: {
      listFullProfiles: async () => [], sourceDemand, planungsrest: journal, fair,
      enqueue: async () => ({ verfuegbar: true, neu: true })
    } });
    assert.equal(result.ok, true);
    assert.equal(gespeichert.tag, "2026-12-26");
    const amtlich = gespeichert.data.auftraege.find(job => job.idempotencyKey === "amtlich|plan-2026-12-26");
    assert.equal(amtlich.dueAt, "2026-12-26T00:00:00.000Z",
      "Morgenpflicht liegt auf der UTC-Tageskennung des Berliner Datums (DB-Claim-kompatibel)");
  });
  await check("Pending-Altauftrag ohne Fenster erbt den UTC-Fenstertag des Berliner Tagesplans", async () => {
    const P = require("../lib/helmut/scalable-pipeline");
    const env = { ...ENV, HELMUT_SCALABLE_PIPELINE: "on" };
    const jetztMs = Date.parse("2026-12-25T23:15:00Z");
    let manifest = { tag: "2026-12-26", tagesplan: { tag: "2026-12-25" }, version: 1,
      auftraege: [{ jobType: "document_understanding", idempotencyKey: "pending-1",
        payload: { dokumentIds: ["rd-" + "a".repeat(64)] }, tenantId: null, maxAttempts: 3, priority: 80 }],
      cursor: 0, zustand: "offen", manifestHash: "c".repeat(64) };
    const enqueued = [];
    const journal = {
      lesen: async tag => tag === "2026-12-26" ? manifest : null,
      offene: async () => ({ plaene: [], weitereVorhanden: false }),
      bewegeCursor: async (tag, vor, cursor) => {
        manifest = { ...vor, cursor, zustand: cursor === vor.auftraege.length ? "fertig" : "offen" };
        manifest.manifestHash = "d".repeat(64);
        return manifest;
      }
    };
    const r = await P.setzePlanungFort({ jetztMs, planungsDeadlineMs: jetztMs + 60000,
      darfNeuPlanen: true, ganztags: true, env, deps: { planungsrest: journal, now: () => jetztMs,
        enqueue: async job => { enqueued.push(job); return { verfuegbar: true, neu: true,
          id: "00000000-0000-4000-8000-000000000001" }; } } });
    assert.equal(r.ok, true);
    assert.equal(enqueued.length, 1);
    assert.equal(enqueued[0].freshnessWindow, "2026-12-25T00Z");
  });
  await check("Legacy-Manifest ohne tagesplan.tag leitet um 00:15 Berlin denselben UTC-Fenstertag aus gebundenen Fenstern ab", async () => {
    const P = require("../lib/helmut/scalable-pipeline");
    const env = { ...ENV, HELMUT_SCALABLE_PIPELINE: "on" };
    const jetztMs = Date.parse("2026-12-25T23:15:00Z");
    let manifest = { tag: "2026-12-26", tagesplan: null, version: 1,
      auftraege: [{ jobType: "source_fetch", idempotencyKey: "quelle-1", tenantId: null,
        priority: 100, maxAttempts: 5, freshnessWindow: "2026-12-25T16Z",
        payload: { art: "geteilt", quelle: { id: "q" } } },
      { jobType: "document_understanding", idempotencyKey: "pending-1",
        payload: { dokumentIds: ["rd-" + "b".repeat(64)] }, tenantId: null, maxAttempts: 3, priority: 80 }],
      cursor: 0, zustand: "offen", manifestHash: "e".repeat(64) };
    const enqueued = [];
    const journal = {
      lesen: async tag => tag === "2026-12-26" ? manifest : null,
      offene: async () => ({ plaene: [], weitereVorhanden: false }),
      bewegeCursor: async (tag, vor, cursor) => {
        manifest = { ...vor, cursor, zustand: cursor === vor.auftraege.length ? "fertig" : "offen",
          manifestHash: "f".repeat(64) };
        return manifest;
      }
    };
    const r = await P.setzePlanungFort({ jetztMs, planungsDeadlineMs: jetztMs + 60000,
      darfNeuPlanen: true, ganztags: true, env, deps: { planungsrest: journal, now: () => jetztMs,
        enqueue: async job => { enqueued.push(job); return { verfuegbar: true, neu: true,
          id: "00000000-0000-4000-8000-00000000000" + (enqueued.length % 10) }; } } });
    assert.equal(r.ok, true);
    assert.equal(r.planfensterTag, "2026-12-25");
    assert.equal(enqueued[1].freshnessWindow, "2026-12-25T00Z");
    const W = require("../lib/helmut/quellen-warteschlangenlauf");
    assert.equal(W.tagesplanMitFenster({ tag: "2026-12-25" }, r).tag, "2026-12-25");
    assert.equal(require("../lib/helmut/quellen-tagesbetrieb").planfensterTag(
      { tag: "2026-12-26", tagesplan: null, auftraege: [] }, jetztMs), null,
    "mehrdeutiges Legacy-Manifest ohne Fensterinfo wird nicht geraten");
    assert.equal(require("../lib/helmut/quellen-tagesbetrieb").planfensterTag(
      { tag: "2026-12-26", tagesplan: null, auftraege: [
        { freshnessWindow: "2026-12-25T16Z" }, { freshnessWindow: "2026-12-24T16Z" }] }, jetztMs), null,
    "mehrere unterschiedliche Fenstertage werden nicht geraten");
  });
  await check("Legacy-Pending ohne tagesplan.tag und ohne Fensterinfo wird um 00:15 Berlin fail-closed", async () => {
    const P = require("../lib/helmut/scalable-pipeline");
    const env = { ...ENV, HELMUT_SCALABLE_PIPELINE: "on" };
    const jetztMs = Date.parse("2026-12-25T23:15:00Z");
    const manifest = { tag: "2026-12-26", tagesplan: null, version: 1,
      auftraege: [{ jobType: "document_understanding", idempotencyKey: "pending-only",
        payload: { dokumentIds: ["rd-" + "c".repeat(64)] }, tenantId: null, maxAttempts: 3, priority: 80 },
      { jobType: "source_fetch", idempotencyKey: "quelle-a", tenantId: null, priority: 100,
        maxAttempts: 5, freshnessWindow: "2026-12-25T16Z",
        payload: { art: "geteilt", quelle: { id: "qa" } } },
      { jobType: "source_fetch", idempotencyKey: "quelle-b", tenantId: null, priority: 100,
        maxAttempts: 5, freshnessWindow: "2026-12-24T16Z",
        payload: { art: "geteilt", quelle: { id: "qb" } } }],
      cursor: 0, zustand: "offen", manifestHash: "a".repeat(64) };
    const enqueued = [];
    const journal = {
      lesen: async tag => tag === "2026-12-26" ? manifest : null,
      offene: async () => ({ plaene: [], weitereVorhanden: false }),
      bewegeCursor: async () => assert.fail("fail-closed darf den Cursor nicht bewegen")
    };
    const r = await P.setzePlanungFort({ jetztMs, planungsDeadlineMs: jetztMs + 60000,
      darfNeuPlanen: true, ganztags: true, env, deps: { planungsrest: journal, now: () => jetztMs,
        enqueue: async job => { enqueued.push(job); return { verfuegbar: true, neu: true }; } } });
    assert.equal(r.ok, false);
    assert.equal(r.grund, "planung-fenster-tag-unbestimmt");
    assert.equal(r.planfensterTag, null);
    assert.equal(enqueued.length, 0);
  });
  await check("Nur-Titel-Nachschau ist erst ab Fälligkeit Arbeit für die Automatik", async () => {
    const w = welt(); w.fertig();
    const titel = { id: "video", job_type: "document_understanding", status: "wartend",
      due_at: new Date(w.now() + 60000).toISOString(), attempts: 0, max_attempts: 3,
      last_error: "zurueckgestellt: titel-only: inhalt-video" };
    w.offen = [titel];
    assert.equal((await w.pruefe()).grund, "automatik-erledigt");
    w.weiter(60000);
    w.faellig = [titel];
    assert.equal((await w.pruefe()).grund, "automatik-restarbeit");
    w.faellig = [];
    w.offen = [{ ...titel, due_at: new Date(w.now() + 60000).toISOString(),
      last_error: "zurueckgestellt: artikelkontext-offen: bezahlschranke" }];
    assert.equal((await w.pruefe()).grund, "automatik-wartet");
  });
  await check("Terminales Nur-Titel und die CAS-Sperre eines Artikels halten andere Quellen nicht an", async () => {
    const w = welt(); w.fertig();
    const gesperrt = "modellausgang-unbekannt: artikel bleibt durch CAS gesperrt";
    w.fehlgeschlagen = [
      { id: "video", job_type: "document_understanding", last_error: "titel-only: inhalt-video" },
      { id: "artikel", job_type: "document_understanding", last_error: gesperrt }
    ];
    assert.equal((await w.pruefe()).grund, "automatik-erledigt");
    w.fehlgeschlagen = [{ id: "anderer-typ", job_type: "source_fetch", last_error: gesperrt }];
    assert.equal((await w.pruefe()).grund, "automatik-startfehler");
  });
  await check("Verworfene Analyse bleibt sichtbar und lässt fällige unabhängige Quellen weiterlaufen", async () => {
    const w = welt(); w.fertig();
    w.fehlgeschlagen = [{ id: "ausschuss-1", job_type: "document_understanding",
      last_error: "artikel-pruefung-fehlgeschlagen: modellantwort-verworfen [quellenbeleg-ausschuesse]" }];
    w.offen = w.faellig = [{ id: "amtlicher-bericht", job_type: "source_fetch", status: "wartend",
      due_at: new Date(w.now() - 60000).toISOString(), attempts: 0, max_attempts: 3 }];
    assert.equal((await w.pruefe()).grund, "automatik-restarbeit");
    assert.equal(require("../lib/helmut/quellen-abschluss").zaehltAlsArtikelLuecke(w.fehlgeschlagen[0].last_error), true);
  });
  await check("Default aus liest nichts und schafft keine Freigabe", async () => {
    assert.equal((await pruefe({ env: {}, deps: { request: () => assert.fail("kein IO") } })).grund, "automatik-aus");
  });
  await check("erster Start ohne Tagesplan/Reservierung ist erlaubt", async () => {
    const w = welt(); assert.equal((await w.pruefe()).grund, "automatik-erster-start");
  });
  await check("ein erfolgreicher Lauf ohne Rest verbraucht bei sieben Folgeterminen kein weiteres Fenster", async () => {
    const w = welt(); w.setze("2026-11-11T03:00:00Z");
    assert.equal((await w.gate(async () => { w.fertig(); return { ok: true }; })).ok, true);
    for (let i = 0; i < 7; i++) {
      w.weiter(15 * 60000); assert.equal((await w.gate(() => assert.fail("keine leere Wiederholung"))).grund, "automatik-erledigt");
    }
    assert.equal(w.arbeit, 1); assert.equal(w.reservierungen, 3); assert.equal(w.frei, 7);
  });
  await check("Startfehler stoppt die restlichen sieben Termine vor jeder weiteren Reservierung", async () => {
    const w = welt(); w.setze("2026-11-11T03:00:00Z");
    await w.gate(async () => { w.verbraucht = 1; w.laeufe = [w.run("failed", "planung-einreihung-nicht-bestaetigt")]; return { ok: false }; });
    for (let i = 0; i < 7; i++) {
      w.weiter(15 * 60000); assert.equal((await w.gate(() => assert.fail("kein Fehler-Retry"))).grund, "automatik-startfehler");
    }
    assert.equal(w.reservierungen, 3); assert.equal(w.arbeit, 1);
  });
  await check("Quittierter vorübergehender Archiv-Leseausfall darf genau einen Folgetakt nutzen", async () => {
    const w = welt(); w.weiter(30 * 60000); w.verbraucht = 1;
    w.plan = { zustand: "offen", cursor: 0, auftraege: [{}] };
    const lauf = { ...w.run("failed", "planung-archivtransport-fortsetzbar"),
      runId: "cron-crawl-20261111031501-synth", location: "hetzner-de", fehlerklasse: "planung-fehlgeschlagen",
      zielmenge: 4, processed: 2, deferred: 2, wiederholt: 0, fehlgeschlagen: 0, leaseVerloren: 0 };
    w.laeufe = [lauf];
    const pruefen = () => pruefe({ env: ENV, now: w.now, deps: w.deps, ganztags: true });
    assert.equal((await pruefen()).grund, "automatik-restarbeit");
    for (const abweichung of [{ deferred: 1 }, { leaseVerloren: 1 }, { location: "vercel" },
      { reason: "planung-archivursprung-nicht-bestaetigt" }]) {
      w.laeufe = [{ ...lauf, ...abweichung }];
      assert.equal((await pruefen()).grund, "automatik-startfehler");
    }
    w.verbraucht = 2;
    w.laeufe = [lauf, { ...lauf, runId: "cron-crawl-20261111030001-synth",
      startedAt: "2026-11-11T03:00:01.000Z", finishedAt: "2026-11-11T03:01:00.000Z" }];
    assert.equal((await pruefen()).grund, "automatik-startfehler");
  });
  await check("Behobener Archiv-Planfehler nutzt genau den regulären Slot mit gebundener Freigabe", async () => {
    const w = welt(); w.weiter(30 * 60000); w.verbraucht = 1;
    const tag = "2026-11-11", altTag = "2026-11-10";
    const person = require("./fixtures/altes-personenarchiv")("fixture", "Mara Beispiel");
    const archive = person.rssUrls[1];
    const quelle = { ...person, rssUrl: archive, rssUrls: [archive] };
    const alt = { jobType: "source_fetch", idempotencyKey: "archiv", tenantId: "fixture", priority: 300, maxAttempts: 3,
      freshnessWindow: altTag + "T00Z", dueAt: altTag + "T03:00:00Z",
      payload: { art: "person-archiv", quelle: { ...quelle, name: "Mara Beispiel News-Suche" } } };
    const auftrag = { ...alt, dueAt: tag + "T03:15:00Z", payload: { ...alt.payload, quelle } };
    const manifestHash = "c".repeat(64), fehlerCommit = "a".repeat(40), fixCommit = "b".repeat(40);
    w.plan = { tag, manifestHash, zustand: "offen", cursor: 0, auftraege: [auftrag] };
    const ursprung = { tag: altTag, zustand: "fertig", cursor: 1, auftraege: [alt] };
    w.deps.journal.lesen = async t => t === tag ? w.plan : t === altTag ? ursprung : null;
    const fehler = { ...w.run("failed", "planung-archivursprung-abweichend"),
      runId: "cron-crawl-20261111031501-synth", location: "hetzner-de", fehlerklasse: "planung-fehlgeschlagen", commit: fehlerCommit,
      startedAt: tag + "T03:15:01Z", finishedAt: tag + "T03:19:00Z",
      planreparaturHash: require("../lib/helmut/quellen-planungsrest").archivfehlerBindung(w.plan),
      zielmenge: 4, processed: 2, deferred: 2, wiederholt: 0, fehlgeschlagen: 0, leaseVerloren: 0 };
    w.laeufe = [fehler];
    w.env = { ...ENV, HELMUT_EXEC_LOCATION: "hetzner-de", HELMUT_COMMIT_SHA: fixCommit, HELMUT_SOURCE_MODE: "on", HELMUT_VERSTEHEN_CAS: "on" };
    const reparatur = { laufId: "admin-quellen-" + tag + "-00000000-0000-4000-8000-000000000001",
      ziel: { runId: fehler.runId, fehlerCommit, fixCommit, manifestHash, cursor: 0 } };
    const pruefen = (r = reparatur, env = w.env) => w.pruefe(env, true, r);
    assert.equal((await pruefen(null)).grund, "automatik-startfehler");
    assert.equal((await pruefen()).grund, "automatik-restarbeit");
    w.laeufe = [{ ...fehler, planreparaturHash: undefined }];
    assert.equal((await pruefen()).grund, "automatik-startfehler");
    w.laeufe = [fehler];
    w.sekunden = 0;
    assert.equal((await pruefen()).erlaubt, false);
    delete w.sekunden;
    w.verbraucht = 2;
    w.laeufe = [fehler, { ...w.run("success"), runId: reparatur.laufId,
      startedAt: tag + "T03:00:01Z", finishedAt: tag + "T03:01:00Z" }];
    assert.equal((await pruefen()).erlaubt, false);
    w.verbraucht = 1;
    w.laeufe = [fehler];
    for (const ziel of [{ cursor: 1 }, { manifestHash: "e".repeat(64) }, { fixCommit: fehlerCommit },
      { fehlerCommit: "f".repeat(40) }, { runId: "cron-crawl-20261111031501-fremd" }]) {
      assert.equal((await pruefen({ ...reparatur, ziel: { ...reparatur.ziel, ...ziel } })).erlaubt, false);
    }
    assert.equal((await pruefen(reparatur, { ...w.env, HELMUT_EXEC_LOCATION: "vercel" })).erlaubt, false);
    assert.equal((await pruefen(reparatur, { ...w.env, HELMUT_SOURCE_MODE: "off" })).erlaubt, false);
    w.laufendeJobs = [{ id: "aktive-lease" }];
    assert.equal((await pruefen()).erlaubt, false);
    w.laufendeJobs = [];
    alt.payload.quelle = { ...alt.payload.quelle, url: "https://example.invalid/andere-quelle" };
    assert.equal((await pruefen()).erlaubt, false);
    alt.payload.quelle = { ...quelle, name: "Mara Beispiel News-Suche" };
    const vorher = structuredClone(w.plan);
    const verbucht = [];
    w.reserviere = ({ schluessel }) => {
      verbucht.push(schluessel);
      return { verfuegbar: true, erlaubt: true };
    };
    const repariert = await w.gate(freigabe => {
      assert.equal(freigabe.slot, "03:30");
      w.verbraucht = 2;
      w.laeufe = [fehler, { ...w.run("success"), runId: reparatur.laufId }];
      return { ok: true };
    }, null, true, reparatur);
    assert.equal(repariert.ok, true);
    assert.deepEqual(verbucht, ["quellenarbeit|slot|03:30", "quellenarbeit|fenster", "quellenarbeit|reservierte-sekunden"]);
    assert.deepEqual(w.plan, vorher);
    w.weiter(15 * 60000);
    assert.equal((await w.gate(() => assert.fail("keine Wiederholung"), null, true, reparatur)).grund, "automatik-startfehler");
    assert.equal(w.arbeit, 1);
    assert.equal(w.reservierungen, 3);
    assert.equal((await pruefen(null)).erlaubt, true);
  });
  const vorfall = () => {
    const w = welt();
    w.weiter(Date.parse("2026-12-08T01:15:00Z") - w.now());
    w.fertig(); w.env = { ...ENV, HELMUT_VERSTEHEN_CAS: "on" };
    w.laeufe = [{ runId: "cron-crawl-20261208004501-synth", process: "warteschlange-crawl", location: "hetzner-de",
      status: "failed", reason: null, fehlerklasse: "warteschlange-nicht-verfuegbar",
      startedAt: "2026-12-08T00:45:01Z", finishedAt: "2026-12-08T00:48:46Z",
      zielmenge: 17, processed: 10, deferred: 5, fehlgeschlagen: 0, wiederholt: 1, leaseVerloren: 0 }];
    w.abgebrochene = [{ id: "offene-analyse", job_type: "document_understanding", tenant_id: null,
      lease_owner: w.laeufe[0].runId + "-0-synth", lease_expires_at: "2026-12-08T00:52:58Z",
      attempts: 1, max_attempts: 3 }];
    w.faellig = Array.from({ length: 105 }, (_, i) => ({ id: "rest-" + i, attempts: 0, max_attempts: 3 })).slice(0, 101);
    w.offen = [w.faellig[0]];
    return w;
  };
  await check("08.12. 02:15 Berlin: bestaetigte Restarbeit startet im regulaeren Fenster", async () => {
    const w = vorfall();
    w.bereit = false;
    assert.equal((await w.gate(() => assert.fail("DB noch nicht bereit"), null, true)).grund,
      "arbeitsfenster-vorflug-nicht-bereit");
    assert.equal(w.reservierungen, 0);
    w.bereit = true;
    assert.equal((await w.gate(async () => ({ ok: true }), null, true)).ok, true);
    assert.equal(w.arbeit, 1);
    assert.equal(w.reservierungen, 3);
    assert.match(decodeURIComponent(w.reads.find(url => url.includes("lease_owner=like."))),
      /status=eq\.laeuft&lease_owner=like\.cron-crawl-20261208004501-synth-\*/);
  });
  await check("Wiederanlauf bleibt ohne passende abgelaufene Auftraege oder CAS gesperrt", async () => {
    for (const aendere of [
      w => { w.env.HELMUT_VERSTEHEN_CAS = "off"; },
      w => { w.abgebrochene = []; },
      w => { w.abgebrochene[0].lease_expires_at = new Date(w.now() + 1).toISOString(); },
      w => { w.abgebrochene[0].lease_owner = "fremder-lauf"; },
      w => { w.abgebrochene[0].job_type = "tenant_narrative"; },
      w => { w.laeufe[0].leaseVerloren = 1; },
      w => { w.laeufe[0].location = "fra1"; },
      w => { w.laeufe[0].wiederholt = null; },
      w => { w.laeufe[0].reason = "anderer-fehler"; }
    ]) {
      const w = vorfall(); aendere(w);
      assert.equal((await w.gate(() => assert.fail("unklarer Wiederanlauf"), null, true)).grund, "automatik-startfehler");
      assert.equal(w.reservierungen, 0);
    }
  });
  await check("Wiederanlauf bei erneuter Lesestoerung bindet kein Fenster", async () => {
    const w = vorfall(); w.abgebrochene = null;
    assert.equal((await w.gate(() => assert.fail("Warteschlange unlesbar"), null, true)).grund, "automatik-unbekannt");
    assert.equal(w.reservierungen, 0);
  });
  await check("echte Planreste und faellige Queueauftraege erlauben Fortsetzung", async () => {
    const w = welt(); w.fertig(); w.alt = [{ zustand: "offen" }];
    assert.equal((await w.pruefe()).grund, "automatik-restarbeit", "Historische Planreste werden regulär fortgesetzt");
    w.plan = { zustand: "offen", cursor: 0, auftraege: [{}] };
    assert.equal((await w.pruefe()).grund, "automatik-restarbeit"); w.plan.zustand = "fertig"; w.plan.cursor = 1;
    w.alt = []; w.offen = w.faellig = [{ id: "synthetischer-auftrag", attempts: 0, max_attempts: 3 }];
    assert.equal((await w.pruefe()).grund, "automatik-restarbeit");
    assert.match(decodeURIComponent(w.reads.find(url => url.includes("job_type=in."))), /status.eq.laeuft,lease_expires_at.lt./);
  });
  await check("noch nicht faellige und aktive geleaste Auftraege verbrauchen kein Leerfenster", async () => {
    const w = welt(); w.fertig(); w.offen = [{ id: "wartet" }];
    assert.equal((await w.gate(() => assert.fail("keine faellige Arbeit"))).grund, "automatik-wartet");
    assert.equal(w.reservierungen, 0);
  });
  await check("regulaeres Planungszeitlimit ist fortsetzbar, harter oder unbekannter Ausgang stoppt", async () => {
    for (const status of ["failed", "partial", "timeout", "running", "unknown"]) {
      const w = welt(); w.fertig(); w.alt = [{}]; w.laeufe = [w.run(status)];
      assert.equal((await w.pruefe()).erlaubt, false);
    }
    const w = welt(); w.fertig(); w.plan = { zustand: "offen", cursor: 0, auftraege: [{}] };
    w.laeufe = [{ ...w.run("partial", "planung-zeitbudget-fortsetzbar"), fehlerklasse: "planung-zeitbudget" }];
    assert.equal((await w.pruefe()).erlaubt, true);
  });
  await check("verlorene Start-/Endquittung und Teilreserve bleiben gesperrt und werden nicht erstattet", async () => {
    const w = welt(); w.verbraucht = 1;
    assert.equal((await w.pruefe()).grund, "automatik-unbekannt");
    w.laeufe = [w.run("success")]; w.laeufe[0].finishedAt = null;
    assert.equal((await w.pruefe()).grund, "automatik-unbekannt");
    assert.equal(w.verbraucht, 1); assert.equal(w.reservierungen, 0);
  });
  await check("Tagwechsel liest neu; alte Fehler sind keine dauerhafte Sperre", async () => {
    const w = welt(); w.laeufe = [w.run("failed")]; w.weiter(86400000);
    assert.equal((await w.pruefe()).grund, "automatik-erster-start");
    assert.match(decodeURIComponent(w.reads[0]), /2026-11-12T00:00:00Z/);
  });
  await check("bestaetigter manueller Erfolg nach Fehler erlaubt bei Rest wieder Automatik", async () => {
    const w = welt(); w.fertig(); const failed = w.run("failed"); w.weiter(1000);
    w.laeufe = [failed, w.run("success")]; w.verbraucht = 2; w.offen = w.faellig = [{ id: "rest", attempts: 0, max_attempts: 3 }];
    assert.equal((await w.pruefe()).grund, "automatik-restarbeit");
  });
  await check("manueller Einstieg behaelt seine eigenen Gates, ohne automatische Fehlersperre zu umgehen", async () => {
    const w = welt(); w.verbraucht = 1; w.laeufe = [w.run("failed")];
    assert.equal((await w.gate(() => ({ ok: true }), { tag: "2026-11-11", auftragId: "00000000-0000-4000-8000-000000000001" })).ok, true);
    assert.equal(w.reads.length, 0); assert.equal(w.reservierungen, 3);
  });
  await check("Leseausfall, ungueltige Antworten und Widerspruch ergeben keine Arbeit oder Entwarnung", async () => {
    for (const part of ["laeufe", "konten", "plan", "alt", "queue", "widerspruch"]) {
      const w = welt(); w.fertig();
      if (part === "laeufe") w.deps.leseLaeufe = async () => null;
      if (part === "konten") w.verbraucht = -1;
      if (part === "plan") w.plan.cursor = 0;
      if (part === "alt") w.deps.journal.offene = async () => null;
      if (part === "queue") w.offen = null;
      if (part === "widerspruch") w.faellig = [{ id: "unbelegt", attempts: 0, max_attempts: 3 }];
      assert.equal((await w.pruefe()).grund, "automatik-unbekannt", part);
    }
    const w = welt(); w.deps.request = async () => { throw Error("Leseausfall"); };
    assert.equal((await w.pruefe()).grund, "automatik-unbekannt");
  });
  await check("Slot-Teilreservierung und manuelle Slotmarker ohne Laufbeleg sind UNKNOWN", async () => {
    for (const suffix of ["03:00", "admin|2026-11-11|nonce"]) {
      const w = welt(); w.konten = [{ schluessel: "quellenarbeit|slot|" + suffix, verbraucht: 1 }];
      assert.equal((await w.pruefe()).grund, "automatik-unbekannt");
    }
  });
  // Vorfall 02.01.2027: Der Slot war gebucht, die Fensterbuchung scheiterte am Neustart der Datenbank.
  const KONTO = "quellenarbeit|", SEKUNDEN = KONTO + "reservierte-sekunden";
  const kontenAus = zaehler => url => [...zaehler].filter(([k]) => (k === SEKUNDEN) === url.includes("reservierte-sekunden"))
    .map(([schluessel, verbraucht]) => ({ schluessel, verbraucht }));
  const stoerfall = ({ slots = ["00:00", "00:15", "00:30"], fenster = 2, sekunden = 600, laeufe, jetzt = "00:45:05" } = {}) => {
    const w = welt(); w.setze(`2026-11-11T${jetzt}Z`);
    w.plaene = new Map([["2026-11-11", planOffen()]]);
    w.laeufe = laeufe || [tagesLauf("cron-crawl-a", Date.parse("2026-11-11T00:00:05Z")), tagesLauf("cron-crawl-b", Date.parse("2026-11-11T00:15:05Z"))];
    w.konten = kontenAus(new Map([...slots.map(s => [KONTO + "slot|" + s, 1]), [KONTO + "fenster", fenster],
      ...(sekunden === null ? [] : [[SEKUNDEN, sekunden]])]));
    return w;
  };
  await check("Ein Slot ohne gestartete Arbeit gilt als verloren, der nächste reguläre Slot läuft", async () => {
    for (const extra of [{}, { fenster: 3 }]) for (const ganztags of [true, false])
      assert.equal((await stoerfall(extra).pruefe(ENV, ganztags)).grund, "automatik-restarbeit", JSON.stringify(extra));
    const erster = stoerfall({ slots: ["00:00"], fenster: 0, sekunden: null, laeufe: [], jetzt: "00:15:05" }); erster.plaene = new Map();
    assert.equal((await erster.pruefe(ENV, true)).grund, "automatik-erster-start");
    const admin = stoerfall({ slots: ["admin|2026-11-11|nonce", "00:15", "00:30"] });
    admin.laeufe[0] = tagesLauf("admin-quellen-2026-11-11-nonce", Date.parse("2026-11-11T00:05:00Z"));
    assert.equal((await admin.pruefe(ENV, true)).grund, "automatik-restarbeit");
  });
  await check("Jede andere Unstimmigkeit hält weiter an", async () => {
    const lauf = (id, zeit, ...rest) => tagesLauf(id, Date.parse(`2026-11-11T${zeit}Z`), ...rest);
    const a = lauf("cron-crawl-a", "00:00:05"), b = lauf("cron-crawl-b", "00:15:05");
    for (const [name, extra] of Object.entries({
      "Fenster größer als Slots": { fenster: 4 }, "Fenster kleiner als Läufe": { fenster: 1 },
      "Absturz nach voller Buchung ohne Startquittung": { fenster: 3, sekunden: 900 },
      "Sekunden ohne Fenster": { sekunden: 900 }, "Läufe ohne Sekunden": { sekunden: 300 }, "Sekundenkonto fehlt": { sekunden: null },
      "Viertelstunde des Slots läuft noch": { jetzt: "00:44:00" }, "offener Betreiberslot": { slots: ["00:00", "00:15", "admin|2026-11-11|nonce"] },
      "Lauf ohne eigenen Slot": { laeufe: [a, lauf("cron-crawl-c", "00:45:01", "success", { finishedAt: "2026-11-11T00:45:02Z" })] },
      "zwei Läufe im selben Slot": { laeufe: [a, lauf("cron-crawl-c", "00:01:05")] }, "doppelte Kennung": { laeufe: [a, { ...b, runId: a.runId }] },
      "laufender Lauf": { laeufe: [a, { ...lauf("cron-crawl-c", "00:30:05"), startedAt: "2026-11-11T00:40:00Z", status: "running", finishedAt: null }], slots: ["00:00", "00:15", "00:30"] }
    })) assert.equal((await stoerfall(extra).pruefe(ENV, true)).grund, "automatik-unbekannt", name);
    const fehler = stoerfall({ laeufe: [a, { ...b, status: "failed", fehlerklasse: "unbekannt" }] });
    assert.equal((await fehler.pruefe(ENV, true)).grund, "automatik-startfehler", "Der letzte Lauf zählt weiter");
  });
  await check("Ausfall an jeder Buchung: kein Slot arbeitet doppelt, kein Deckel wird überschritten", async () => {
    for (let stelle = 0; stelle < 3; stelle++) for (const gebucht of [false, true]) {
      const w = welt(), zaehler = new Map(), gearbeitet = []; w.setze("2026-11-11T00:00:05Z");
      w.plaene = new Map(); w.konten = kontenAus(zaehler);
      let slot = 0, aufruf;
      w.reserviere = async ({ schluessel, menge, grenzeTag }) => {
        const gestoert = slot % 3 === 1 && aufruf++ === stelle, neu = (zaehler.get(schluessel) || 0) + menge;
        if (gestoert && !gebucht) return { verfuegbar: false, erlaubt: false };
        if (neu > grenzeTag) return { verfuegbar: true, erlaubt: false, grund: "tagesgrenze" };
        zaehler.set(schluessel, neu);
        return gestoert ? { verfuegbar: false, erlaubt: false } : { verfuegbar: true, erlaubt: true };
      };
      for (; slot < 30; slot++) for (let tick = 0; tick < 2; tick++) {
        w.setze(Date.parse("2026-11-11T00:00:05Z") + slot * 900000 + tick * 30000); aufruf = 0;
        await w.gate(async () => { gearbeitet.push(slot); w.plaene.set("2026-11-11", planOffen());
          w.laeufe.push(tagesLauf("cron-crawl-" + slot, w.now(), "success", { finishedAt: new Date(w.now()).toISOString() })); return { ok: true }; }, null, true);
      }
      const name = `Stelle ${stelle}, gebucht ${gebucht}`, erholt = !(stelle === 2 && gebucht);
      assert.equal(new Set(gearbeitet).size, gearbeitet.length, name);
      assert.ok(zaehler.get(KONTO + "fenster") <= 96 && zaehler.get(SEKUNDEN) <= 28800, name);
      assert.ok(zaehler.get(SEKUNDEN) >= gearbeitet.length * 300 && zaehler.get(KONTO + "fenster") >= gearbeitet.length, name);
      assert.ok([...zaehler].filter(([k]) => k.startsWith(KONTO + "slot|")).every(([, n]) => n === 1), name);
      // Ist die dritte Buchung ohne Antwort angekommen, fehlt jeder Beleg, dass keine Arbeit begann.
      assert.ok(erholt ? gearbeitet.length >= 15 : gearbeitet.length === 1, `${name}: ${gearbeitet}`);
    }
  });
  await check("Claimfaehigkeit: ausgeschaltete Abruftypen und erschoepfte Versuche starten keine Arbeit", async () => {
    const w = welt(); w.fertig(); w.offen = [{ id: "wartet" }];
    w.faellig = [{ id: "erschoepft", attempts: 3, max_attempts: 3 }];
    assert.equal((await w.pruefe()).grund, "automatik-wartet");
    const query = w.reads.find(q => q.includes("job_type=in."));
    assert.match(query, /job_type=in\.\(document_understanding/); assert.ok(!query.includes("source_fetch"));
    w.faellig = Array.from({ length: 101 }, (_, i) => ({ id: `x${i}`, attempts: 3, max_attempts: 3 }));
    assert.equal((await w.pruefe()).grund, "automatik-unbekannt");
  });
  await check("heutige terminale Fehler bleiben nach leerem Adminerfolg sichtbar statt falschem Erledigt", async () => {
    const w = welt(); w.fertig(); w.fehlgeschlagen = [{ id: "heutiger-fehler" }];
    assert.equal((await w.pruefe()).grund, "automatik-startfehler");
    const query = w.reads.find(r => r.includes("status=eq.fehlgeschlagen"));
    assert.match(decodeURIComponent(query), /last_seen_window.gte.2026-11-11/);
    assert.match(decodeURIComponent(query), /freshness_window.gte.2026-11-11/);
  });
  await check("bewusst geschlossene Auftraege sperren die Automatik nicht, echte Fehler schon", async () => {
    const w = welt(); w.fertig();
    w.fehlgeschlagen = [
      { id: "alt-relevanz", last_error: "nicht-mehr-relevant: altbestand-vor-tagesbetrieb-20261129" },
      { id: "alt-obergrenze", last_error: "nicht-aufgenommen: warteschlangen-obergrenze" },
      // Belegt abgeschlossen mit Qualitaetssignal (quellen-abschluss.js, Klasse `abseits`):
      // kein Betriebsfehler, darf die Automatik nicht anhalten.
      { id: "abseits", last_error: "artikel-abseits: kein-bestaetigtes-artikelziel" }
    ];
    assert.equal((await w.pruefe()).grund, "automatik-erledigt");
    const query = decodeURIComponent(w.reads.find(r => r.includes("status=eq.fehlgeschlagen")));
    assert.match(query, /last_error\.is\.null/);
    assert.match(query, /or=\(last_error\.is\.null,and\(last_error\.not\.ilike\.nicht-mehr-relevant\*,/);
    assert.match(query, /last_error\.not\.ilike\.nicht-mehr-relevant\*/);
    assert.match(query, /last_error\.not\.ilike\.nicht-aufgenommen: warteschlangen-obergrenze/);
    assert.match(query, /last_error\.not\.ilike\.artikel-abseits\*/);
    assert.match(query, /last_error\.not\.ilike\.artikel-eingangsfehler\*/);
    assert.match(query, /last_error\.not\.ilike\.quellenstand-metadatenabweichung\*/);
    assert.match(query, /last_error\.not\.ilike\.artikel-pruefung-fehlgeschlagen\*/);
    // Ein anderer `nicht-aufgenommen`-Grund ist KEIN bewusster Abschluss und blockiert.
    w.fehlgeschlagen = [{ id: "andere-ursache", last_error: "nicht-aufgenommen: andere-ursache" }];
    assert.equal((await w.pruefe()).grund, "automatik-startfehler");
  });
  await check("artikelbezogene Fehlschlaege sperren den Resttag nicht (belegt 05.12.2026)", async () => {
    // Die 17 Fehlschlaege des Laufs cron-crawl-20261205071500-x1o63: 11 Eingangsfehler,
    // 5 Metadatenabweichung, 1 skipped-failed. Keiner darf die Folgeslots anhalten.
    for (const last_error of [
      "artikel-eingangsfehler: quellenstand-nicht-bestaetigt",
      "quellenstand-metadatenabweichung",
      "artikel-pruefung-fehlgeschlagen: skipped-failed",
      "quellenkontext-hostwechsel"
    ]) {
      const w = welt(); w.fertig();
      w.fehlgeschlagen = [{ id: "artikel-fall", job_type: last_error === "quellenkontext-hostwechsel"
        ? "source_fetch" : "document_understanding", last_error }];
      assert.equal((await w.pruefe()).grund, "automatik-erledigt", last_error);
    }
  });
  await check("unbekannte und strukturelle Fehler bleiben fail-closed", async () => {
    for (const last_error of [
      "payload-ungueltig: dokumentIds",
      "quellenbedarf-entfallen",
      null
    ]) {
      const w = welt(); w.fertig();
      w.fehlgeschlagen = [{ id: "struktur-fehler", last_error }];
      assert.equal((await w.pruefe()).grund, "automatik-startfehler", String(last_error));
    }
  });
  await check("verwaiste running-Zeile ohne Abschluss sperrt den Resttag nicht (belegt 06.12.2026)", async () => {
    // Prozess-/DB-Ausfall schloss den Lauf nie. Nach der ueblichen 10-Minuten-Grenze
    // ist er kein unklarer Ausgang mehr; die Plan-/Queue-Pruefung entscheidet weiter.
    const w = welt(); w.verbraucht = 1;
    w.laeufe = [{ runId: "waise", process: "warteschlange-crawl", status: "running", reason: null,
      startedAt: new Date(w.now() - 61 * 60000).toISOString(), finishedAt: null }];
    w.plan = { zustand: "fertig", cursor: 1, auftraege: [{}] };
    w.offen = w.faellig = [{ id: "rest", attempts: 0, max_attempts: 3 }];
    assert.equal((await w.pruefe()).grund, "automatik-restarbeit");
    // Ohne offene Arbeit bleibt es ehrlich "erledigt" — keine erfundene Bestaetigung.
    w.offen = w.faellig = [];
    assert.equal((await w.pruefe()).grund, "automatik-erledigt");
    // Die verbrauchte Reservierung bleibt bestehen, sie wird nicht erstattet.
    assert.equal(w.verbraucht, 1); assert.equal(w.reservierungen, 0);
  });
  await check("frische running-Zeile und widerspruechliche Quittung bleiben UNKNOWN", async () => {
    const w = welt(); w.verbraucht = 1;
    const lauf = (extra) => ({ runId: "lauf", process: "warteschlange-crawl", status: "running", reason: null,
      startedAt: new Date(w.now() - 30000).toISOString(), finishedAt: null, ...extra });
    w.laeufe = [lauf({})];
    assert.equal((await w.pruefe()).grund, "automatik-unbekannt", "frisch laufend sperrt");
    // Ein `running` MIT Abschlusszeit ist widerspruechlich und bleibt gesperrt.
    w.laeufe = [lauf({ startedAt: new Date(w.now() - 61 * 60000).toISOString(),
      finishedAt: new Date(w.now() - 1000).toISOString() })];
    assert.equal((await w.pruefe()).grund, "automatik-unbekannt", "widerspruch sperrt");
    // Eine andere Statuszeile ohne Abschlusszeit bleibt ebenfalls gesperrt.
    w.laeufe = [lauf({ status: "success", startedAt: new Date(w.now() - 61 * 60000).toISOString() })];
    assert.equal((await w.pruefe()).grund, "automatik-unbekannt", "success ohne Abschluss sperrt");
  });
  await check("verwaiste running-Zeile ohne Tagesplan bleibt fail-closed", async () => {
    const w = welt(); w.verbraucht = 1; w.plan = null;
    w.laeufe = [{ runId: "waise", process: "warteschlange-crawl", status: "running", reason: null,
      startedAt: new Date(w.now() - 61 * 60000).toISOString(), finishedAt: null }];
    assert.equal((await w.pruefe()).grund, "automatik-unbekannt");
  });
  console.log(`PASS ${pass}/${pass} Quellenautomatik; nur lokale Ersatzantworten`);
}
main().catch(e => { console.error(e.stack); process.exitCode = 1; });
