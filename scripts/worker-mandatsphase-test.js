"use strict";

// Nur neue Verkettungsgrenzen: echter Worker und vorhandener kleiner Queue-Treiber,
// virtuelle Zeit, keine DB/HTTP/Modelle und keine historischen Mengenfaelle.
const A = require("node:assert/strict"), W = require("../lib/helmut/worker-betrieb"),
  P = require("../lib/helmut/scalable-pipeline"), F = require("../lib/helmut/quellen-arbeitsfenster");
const { erzeugeSpeicherWarteschlange } = require("./fixtures/jobqueue-speicher-treiber");
const ENV = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on",
  HELMUT_SOURCE_MODE: "on", HELMUT_JOB_DISPATCH_MODE: "shadow", HELMUT_QUELLEN_FENSTER_TAG: "8",
  HELMUT_QUELLEN_SEKUNDEN_TAG: "2400", HELMUT_ORIGINALABRUFE_TAG: "16" };
function bilanz(extra = {}) {
  return { uebersprungen: false, verfuegbar: true, grund: null, reserviert: 0, erledigt: 0,
    wiederholt: 0, endgueltigFehlgeschlagen: 0, leaseVerloren: 0, nichtUebernommen: 0,
    zurueckgestellt: 0, kurzZurueckgestellt: 0, zurueckstellungNichtVerfuegbar: 0,
    stapelrestZurueckgegeben: 0, stapelrestNichtZurueckgegeben: 0, leerlaufWarten: 0,
    dauerMs: 0, verarbeitet: 0, nachTyp: {}, zurueckstellGruende: {}, ...extra };
}
function welt() {
  let zeit = Date.parse("2026-11-13T03:00:00Z");
  const w = { now: () => zeit, weiter: ms => { zeit += ms; }, quotas: [], slots: [], trace: [], writes: [] };
  w.q = erzeugeSpeicherWarteschlange({ now: w.now });
  w.klassen = { belege: async klasse => { w.slots.push(klasse); return { erlaubt: true, slot: "synthetisch-" + klasse }; },
    gebeFrei: async () => {} };
  w.deps = { now: w.now, klassen: w.klassen, claim: w.q.claim, finish: w.q.finish,
    extendLease: w.q.extendLease, zurueckstellen: w.q.zurueckstellen,
    saveRawItems: async items => { w.writes.push(structuredClone(items)); return items; },
    budget: { reserviere: async () => A.fail("Kein Modellbudget in dieser Regression") } };
  w.run = ({ ganztags = false, ...options } = {}) => F.fuehreAus({ env: ENV, ganztags, deps: { now: w.now, klassen: w.klassen,
    bereitschaft: async () => ({ bereit: true }), automatik: async () => ({ erlaubt: true }),
    reserviere: async o => { w.quotas.push(o); return { verfuegbar: true, erlaubt: true }; } },
    arbeit: ({ freigabe }) => W.durchlauf({ env: ENV, deps: w.deps, kennung: "synthetischer-lauf",
      arbeitsfenster: freigabe, grenzen: { budgetMs: 290000, parallel: 8, stapel: 200 }, ...options }) });
  return w;
}
async function stub(w, fn, options) {
  const old = P.arbeite; P.arbeite = fn;
  try { return await w.run(options); } finally { P.arbeite = old; }
}
async function enqueue(w, typ, priority, extra = {}) {
  return w.q.enqueue({ jobType: typ, priority, idempotencyKey: typ + "|" + w.q.groesse(),
    freshnessWindow: "2026-11-13T00Z", tenantId: /projection|materialization/.test(typ) ? "synthetisches-mandat" : null,
    payload: { mandatsId: "synthetisches-mandat" }, ...extra });
}
let count = 0;
async function test(name, fn) { await fn(); count++; console.log("PASS " + name); }
(async () => {
  await test("Faellige Projektion und Paket machen vor hoeher priorisierter Quellenarbeit Fortschritt", async () => {
    const w = welt(), projection = await enqueue(w, "mandate_projection", 200), paket = await enqueue(w, "briefing_materialization", 250);
    await enqueue(w, "document_understanding", 80);
    for (let i = 0; i < 5; i++) await enqueue(w, "source_fetch", 100);
    const teuer = async (a, d, c) => {
      w.trace.push(a.jobType);
      const rest = c.auftragsDeadlineMs - w.now();
      if (rest < 60000) { w.weiter(Math.max(0, rest)); return { zurueckgestellt: true, zeitbudgetErschoepft: true }; }
      w.weiter(60000); return { ok: true };
    };
    w.deps.handler = { source_fetch: teuer, document_understanding: teuer,
      mandate_projection: async a => { w.trace.push(a.jobType); w.weiter(1000); return { ok: true }; },
      briefing_materialization: async a => {
        A.equal(w.q.hole(projection.id).status, "erledigt"); w.trace.push(a.jobType); w.weiter(1000); return { ok: true };
      } };
    const r = await w.run();
    A.deepEqual(w.trace.slice(0, 2), ["mandate_projection", "briefing_materialization"]);
    A.equal(w.q.hole(paket.id).status, "erledigt"); A(w.q.zaehle(j => j.status === "wartend") > 0);
    A(w.trace.includes("source_fetch")); A.equal(r.worker, 1); A.equal(r.grenzen.stapel, 1);
    A.equal(w.slots.filter(k => k === "worker-drain").length, 1);
    A.equal(w.quotas.length, 3); A.equal(w.now() < Date.parse("2026-11-13T03:05:00Z"), true);
  });
  await test("Mandatsbudget bleibt unter45s und20Prozent und Restzeit beginnt nicht erneut", async () => {
    for (const budgetMs of [25000, 100000, 290000]) {
      const w = welt(), calls = [], plan = { synthetisch: "unveraendert" };
      const r = await stub(w, async o => {
        calls.push(o); A.equal(o.tagesplan, plan); A.equal(o.deps.klassen, w.klassen);
        A.equal(o.stapel, 1); w.weiter(o.budgetMs); return bilanz({ dauerMs: o.budgetMs });
      }, { grenzen: { budgetMs, parallel: 8, stapel: 200 }, tagesplan: plan });
      A.equal(calls.length, 3); A.equal(calls[0].budgetMs, Math.min(45000, budgetMs / 5));
      A.deepEqual(calls[0].types, ["mandate_projection", "briefing_materialization"]);
      A.deepEqual(calls[1].types, ["source_fetch"]);
      A.equal(calls[1].budgetMs, Math.min(90000, Math.floor(budgetMs / 3)));
      A.equal(calls[2].budgetMs, budgetMs - calls[0].budgetMs - calls[1].budgetMs);
      A(calls[1].budgetMs + calls[2].budgetMs >= budgetMs * 0.8);
      A.equal(calls.reduce((sum, o) => sum + o.budgetMs, 0), budgetMs);
      for (const next of calls.slice(1)) {
        A.equal(calls[0].owner, next.owner); A.equal(calls[0].deps.blobSpiegel, next.deps.blobSpiegel);
      }
      A.equal(r.bilanzen.length, 1); A.equal(r.bilanzen[0].dauerMs, budgetMs);
    }
  });
  await test("Abruf deckelt sich, damit dem Verstehen 155 s bleiben", async () => {
    // 245 s ist das typische Hetzner-Budget (270 s Queue-Deadline minus Planung und
    // 10 s Abschlussreserve). Ohne die Reserve naehme der Abruf 81 s und das
    // Verstehen-Gate (140 s) bliebe verschlossen — belegt am 03.12.2026.
    const w = welt(), calls = [];
    await stub(w, async o => { calls.push(o); w.weiter(o.budgetMs); return bilanz({ dauerMs: o.budgetMs }); },
      { grenzen: { budgetMs: 245000, parallel: 8, stapel: 200 } });
    A.equal(calls[0].budgetMs, 45000);
    A.equal(calls[1].budgetMs, 45000);
    A.equal(calls[2].budgetMs, 155000);
    // Kleine Budgets lassen kein vollstaendiges Verstehensfenster zu und behalten
    // die bisherige Aufteilung.
    const klein = welt(), k = [];
    await stub(klein, async o => { k.push(o); klein.weiter(o.budgetMs); return bilanz({ dauerMs: o.budgetMs }); },
      { grenzen: { budgetMs: 100000, parallel: 8, stapel: 200 } });
    A.equal(k[1].budgetMs, Math.min(90000, Math.floor(100000 / 3)));
  });
  await test("Unvollstaendiger Plan schraenkt Typen weiter strikt ein und kleine Budgets erhalten Quellenarbeit", async () => {
    const w = welt(), calls = [];
    await stub(w, async o => { calls.push(o); return bilanz(); }, { typen: ["source_fetch", "document_understanding"] });
    A.equal(calls.length, 2); A.deepEqual(calls[0].types, ["source_fetch"]);
    A.deepEqual(calls[1].types, ["source_fetch", "document_understanding"]);
    const klein = welt(), k = [];
    await stub(klein, async o => { k.push(o); return bilanz(); }, { grenzen: { budgetMs: 24999 } });
    A.equal(k.length, 2); A.equal(k[0].budgetMs, 8333); A.deepEqual(k[0].types, ["source_fetch"]);
    A.equal(k[1].budgetMs, 24999); A.equal(k[1].types, null); // Leere Vorphase verbraucht keine virtuelle Zeit.
    const nurPaket = welt(), p = [];
    await stub(nurPaket, async o => { p.push(o); return bilanz(); }, { typen: ["briefing_materialization"] });
    A(p.every(o => o.types.length === 1 && o.types[0] === "briefing_materialization"));
  });
  await test("Ohne echte Freigabe bleibt Claim gesperrt und nurNarrativ bekommt keine Mandatsphase", async () => {
    const old = P.arbeite, calls = []; P.arbeite = async o => { calls.push(o); return bilanz(); };
    try {
      for (const arbeitsfenster of [null, { endeMs: Date.now() + 300000 }])
        A.equal((await W.durchlauf({ env: ENV, arbeitsfenster })).grund, "arbeitsfenster-nicht-reserviert");
      A.equal(calls.length, 0);
      await W.durchlauf({ env: ENV, deps: {}, typen: ["tenant_narrative"], grenzen: { parallel: 1 } });
      A.equal(calls.length, 1); A.deepEqual(calls[0].types, ["tenant_narrative"]);
      calls.length = 0;
      await W.durchlauf({ env: { ...ENV, HELMUT_QUELLEN_ARBEITSFENSTER: "off" }, grenzen: { parallel: 1 } });
      A.equal(calls.length, 1); A.equal(calls[0].types, null);
    } finally { P.arbeite = old; }
  });
  await test("Ausgeglichener Einzeljobfehler erlaubt Quellenphase und Bilanz sowie Blobspiegel bleiben gemeinsam", async () => {
    const w = welt(); let n = 0;
    const r = await stub(w, async o => {
      o.deps.blobSpiegel.sammle([{ id: "synthetisch-" + n }]); w.weiter(1000);
      return n++ === 0 ? bilanz({ reserviert: 4, erledigt: 1, endgueltigFehlgeschlagen: 1, zurueckgestellt: 1, stapelrestZurueckgegeben: 1,
        nichtUebernommen: 0, kurzZurueckgestellt: 1, nachTyp: { mandate_projection: { erledigt: 1, fehler: 1 } },
        zurueckstellGruende: { klassengrenze: 1 } })
        : bilanz({ reserviert: 1, erledigt: 1, nachTyp: { source_fetch: { erledigt: 1, fehler: 0 } } });
    });
    A.equal(n, 3); A.equal(r.reserviert, 6); A.equal(r.erledigt, 3); A.equal(r.endgueltigFehlgeschlagen, 1);
    A.equal(r.zurueckgestellt, 1); A.equal(r.bilanzen.length, 1); A.equal(r.bilanzen[0].phasen.length, 3);
    A.equal(r.bilanzen[0].nachTyp.mandate_projection.fehler, 1);
    A.equal(r.bilanzen[0].stapelrestZurueckgegeben, 1);
    A.equal(r.bilanzen[0].zurueckstellGruende.klassengrenze, 1);
    A.equal(w.writes.length, 1); A.equal(w.writes[0].length, 3); A.equal(r.blobSpiegel.gesammelt, 3);
  });
  await test("Ungeklaerte Mandatsphase Claimfehler oder Leaseverlust starten keine Quellenphase", async () => {
    for (const extra of [{ verfuegbar: false, grund: "warteschlange-nicht-verfuegbar" }, { leaseVerloren: 1 },
      { nichtUebernommen: 1 }, { zurueckstellungNichtVerfuegbar: 1 }, { stapelrestNichtZurueckgegeben: 1 },
      { wiederholt: 1 }, { reserviert: 1 }, { erledigt: undefined }]) {
      const w = welt(); let calls = 0;
      const r = await stub(w, async () => { calls++; return bilanz(extra); });
      A.equal(calls, 1); A.equal(r.bilanzen[0].phasen.length, 1);
      A.equal(r.bilanzen[0].verfuegbar, false); A(r.bilanzen[0].grund);
      if (extra.leaseVerloren) A.equal(r.leaseVerloren, 1);
      if (extra.verfuegbar === false) A.equal(r.bilanzen[0].verfuegbar, false);
    }
    for (const fehlend of [null, undefined]) {
      const w = welt(); let calls = 0;
      const r = await stub(w, async () => { calls++; return fehlend; });
      A.equal(calls, 1); A.equal(r.bilanzen[0].verfuegbar, false);
      A.equal(r.bilanzen[0].grund, "mandatsphase-ausgang-nicht-bestaetigt");
    }
  });
  await test("Bestaetigter begrenzter Mandatsretry blockiert anschliessende Quellenarbeit nicht", async () => {
    const w = welt(), projection = await enqueue(w, "mandate_projection", 200), quelle = await enqueue(w, "source_fetch", 100);
    w.deps.handler = {
      mandate_projection: async a => { w.trace.push(a.jobType); throw Error("synthetischer Matchingfehler"); },
      source_fetch: async a => { w.trace.push(a.jobType); w.weiter(1000); return { ok: true }; }
    };
    const r = await w.run();
    A.deepEqual(w.trace, ["mandate_projection", "source_fetch"]);
    A.equal(w.q.hole(projection.id).status, "wartend"); A.equal(w.q.hole(projection.id).attempts, 1);
    A.equal(w.q.hole(quelle.id).status, "erledigt");
    A.equal(r.wiederholt, 1); A.equal(r.erledigt, 1); A.equal(r.bilanzen[0].verfuegbar, true);
    A.equal(r.bilanzen[0].phasen.length, 3);
  });
  await test("Spaeter Quellen-Claimfehler bleibt trotz vorher bestaetigter Mandatsarbeit unverfuegbar", async () => {
    const w = welt(); let n = 0;
    const r = await stub(w, async () => n++ === 0 ? bilanz({ reserviert: 1, erledigt: 1 })
      : bilanz({ verfuegbar: false, grund: "synthetischer Speicherfehler" }));
    A.equal(r.erledigt, 1); A.equal(r.bilanzen.length, 1); A.equal(r.bilanzen[0].verfuegbar, false);
    A.equal(r.bilanzen[0].grund, "synthetischer Speicherfehler");
    A.equal(r.bilanzen.some(b => b.verfuegbar !== false), false);
  });
  await test("Unterbrechung nach bestaetigter Projektion verliert deren Abschluss nicht", async () => {
    const w = welt(), job = await enqueue(w, "mandate_projection", 200); let claims = 0;
    w.deps.handler = { mandate_projection: async () => { w.weiter(1000); return { ok: true }; } };
    w.deps.claim = async o => { if (++claims === 2) throw Error("synthetische Unterbrechung"); return w.q.claim(o); };
    await A.rejects(w.run(), /synthetische Unterbrechung/);
    A.equal(w.q.hole(job.id).status, "erledigt"); A.equal(w.q.hole(job.id).attempts, 1);
    A.equal(w.q.hole(job.id).lease_owner, null); A.equal(w.writes.length, 0);
  });
  await test("Vor Redaktionsschluss folgen faellige RSS-Abrufe den amtlichen Pflichtabrufen", async () => {
    const w = welt(); w.weiter(30 * 60000);
    const aktuell = await enqueue(w, "source_fetch", 60, { tenantId: "synthetisches-mandat",
      payload: { art: "person-aktuell", quelle: { crawlMethod: "rss" } } });
    const geteilt = await enqueue(w, "source_fetch", 100, {
      payload: { art: "geteilt", quelle: { crawlMethod: "rss" } } });
    const amtlich = await enqueue(w, "source_fetch", 40);
    const spaeter = await enqueue(w, "source_fetch", 100, { dueAt: "2026-11-13T05:46:00Z",
      payload: { art: "geteilt", quelle: { crawlMethod: "rss" } } });
    w.deps.claimQuellenfaelligkeit = ({ altVorrang, ...args }) => {
      A.equal(altVorrang, false);
      return w.q.claim(args);
    };
    w.deps.handler = { source_fetch: async a => {
      w.trace.push(a.id); w.weiter(1000); return { ok: true };
    } };
    const r = await w.run({ ganztags: true });
    A.deepEqual(w.trace, [amtlich.id, aktuell.id, geteilt.id]);
    A.equal(r.bilanzen[0].phasen[1].erledigt, 3);
    A.equal(w.q.hole(spaeter.id).attempts, 0);
    A.equal(w.quotas.length, 3);
    w.weiter(Date.parse("2026-11-13T06:00:00Z") - w.now());
    const pause = await w.run({ ganztags: true });
    A.equal(pause.grund, "ausserhalb-quellenarbeitsfenster");
    A.equal(w.q.hole(spaeter.id).attempts, 0);
    A.equal(w.quotas.length, 3);
  });
  await test("Altauftraege und Archiv erhalten keinen Abruf vor Redaktionsschluss", async () => {
    for (const [art, dueAt] of [["geteilt", "2026-11-12T21:00:00Z"], ["person-archiv", "2026-11-13T00:00:00Z"]]) {
      const w = welt(); w.weiter(30 * 60000);
      const job = await enqueue(w, "source_fetch", 100, { dueAt,
        payload: { art, quelle: { crawlMethod: "rss" } } });
      w.deps.claimQuellenfaelligkeit = args => w.q.claim(args);
      w.deps.handler = { source_fetch: async a => { w.trace.push(a.id); return { ok: true }; } };
      const r = await w.run({ ganztags: true });
      A.deepEqual(w.trace, []);
      A.equal(r.zurueckgestellt, 1);
      A.equal(w.q.hole(job.id).status, "wartend");
      A.equal(w.q.hole(job.id).attempts, 0);
    }
  });
  await test("Heutiger optionaler HTML-Auftrag blockiert die folgende fällige RSS-Arbeit im Morgenanteil nicht", async () => {
    for (const rueckgabe of ["bestaetigt", "termin-unbelegt", "ausgang-offen"]) {
      const w = welt();
      w.weiter(Date.parse("2026-11-13T05:30:00Z") - w.now());
      const html = await enqueue(w, "source_fetch", 100, { dueAt: "2026-11-13T05:20:00Z",
        payload: { art: "geteilt", quelle: { id: "synthetisch-fachbericht", crawlMethod: "html" } } });
      const rss = await enqueue(w, "source_fetch", 100, { dueAt: "2026-11-13T05:30:00Z",
        payload: { art: "geteilt", quelle: { id: "synthetisch-feed", crawlMethod: "rss" } } });
      // Gleiche Prioritätsgruppe. Fälligkeit und Frist legen im nativen
      // Quellen-Claim den früher fälligen HTML-Auftrag vor den RSS-Auftrag.
      w.deps.claimQuellenfaelligkeit = args => w.q.claim(args);
      w.deps.zurueckstellen = async (args, auftrag) => {
        if (rueckgabe === "ausgang-offen") return { verfuegbar: false };
        const ergebnis = await w.q.zurueckstellen(args, auftrag);
        return rueckgabe === "termin-unbelegt" ? { ...ergebnis, neueFaelligkeit: null } : ergebnis;
      };
      w.deps.handler = { source_fetch: async job => { w.trace.push(job.id); return { ok: true }; } };
      const ausgang = await w.run({ ganztags: true });
      const offen = rueckgabe === "ausgang-offen", weiter = rueckgabe === "bestaetigt";
      const vertagter = w.q.hole(html.id);
      A.deepEqual(w.trace, weiter ? [rss.id] : [], "Nur eine bestätigte spätere Fälligkeit lässt den nächsten RSS-Claim zu");
      A.equal(vertagter.status, offen ? "laeuft" : "wartend");
      A.equal(vertagter.attempts, offen ? 1 : 0);
      A.equal(vertagter.lease_owner === null, !offen);
      A.equal(Date.parse(vertagter.due_at) > w.now(), !offen);
      A.equal(w.q.hole(rss.id).status, weiter ? "erledigt" : "wartend");
      A.equal(ausgang.bilanzen[0].verfuegbar, !offen);
    }
  });
  await test("Vor Redaktionsschluss laeuft nur eine heute belegte Pflichtanalyse", async () => {
    const w = welt();
    const alt = await enqueue(w, "document_understanding", 50, { freshnessWindow: "2026-11-12T00Z" });
    const pflicht = await enqueue(w, "document_understanding", 35);
    w.deps.handler = { document_understanding: async job => { w.trace.push(job.id); return { ok: true }; } };
    const r = await w.run({ ganztags: true, typen: ["document_understanding"] });
    A.deepEqual(w.trace, [pflicht.id]);
    A.equal(w.q.hole(pflicht.id).status, "erledigt");
    A.equal(w.q.hole(alt.id).status, "wartend");
    A.equal(w.q.hole(alt.id).attempts, 0);
    A.equal(r.bilanzen[0].zurueckstellGruende["analyse-wartet-auf-tagesbetrieb"], 1);
  });
  await test("Gebundener Morgenbericht folgt amtlicher Analyse vor dem Tagesstapel", async () => {
    const w = welt();
    const bericht = await enqueue(w, "document_understanding", 55);
    const amtlich = await enqueue(w, "document_understanding", 50);
    const tag = await enqueue(w, "document_understanding", 60);
    w.deps.handler = { document_understanding: async job => { w.trace.push(job.id); return { ok: true }; } };
    const r = await w.run({ ganztags: true, typen: ["document_understanding"] });
    A.deepEqual(w.trace, [amtlich.id, bericht.id]);
    A.equal(w.q.hole(bericht.id).status, "erledigt");
    A.equal(w.q.hole(tag.id).attempts, 0);
    A.equal(r.bilanzen[0].zurueckstellGruende["analyse-wartet-auf-tagesbetrieb"], 1);
  });
  await test("Eine wartende Plenarrede läuft nicht vor Redaktionsschluss und beendet die Pflichtanalyse nicht", async () => {
    for (const [rang, soll] of [[70, ["rede-zurück", "pflicht"]], [60, ["rede-zurück"]]]) {
      const w = welt(), rede = await enqueue(w, "document_understanding", rang);
      let pflicht = null;
      w.deps.zurueckstellen = async (args, auftrag) => {
        const r = await w.q.zurueckstellen({ ...args, delayMs: 3600000 }, auftrag);
        if (!pflicht) { w.trace.push("rede-zurück"); pflicht = await enqueue(w, "document_understanding", 35); }
        return r;
      };
      w.deps.handler = { document_understanding: async job => { A.equal(job.id, pflicht?.id); w.trace.push("pflicht"); return { ok: true }; } };
      await w.run({ ganztags: true, typen: ["document_understanding"] });
      A.deepEqual(w.trace, soll, "Rang " + rang); A.equal(w.q.hole(rede.id).attempts, 0);
    }
  });
  await test("Alter Pflichtwert trotz heutiger Wiederbeobachtung verdrängt keinen amtlichen Tagesbeleg", async () => {
    const w = welt();
    const alt = await enqueue(w, "document_understanding", 35, { freshnessWindow: "2026-11-12T00Z" });
    const amtlich = await enqueue(w, "document_understanding", 50, { freshnessWindow: "2026-11-12T00Z" });
    w.deps.claim = async args => {
      const r = await w.q.claim(args);
      return { ...r, auftraege: r.auftraege.map(row => ({ ...row, last_seen_window: "2026-11-13T00Z",
        quellen_prioritaet_tag: row.id === amtlich.id ? "2026-11-13" : null })) };
    };
    w.deps.handler = { document_understanding: async job => { w.trace.push(job.id); return { ok: true }; } };
    const r = await w.run({ ganztags: true, typen: ["document_understanding"] });
    A.deepEqual(w.trace, [amtlich.id]);
    A.equal(w.q.hole(amtlich.id).status, "erledigt");
    A.equal(w.q.hole(alt.id).attempts, 0);
    A.equal(r.bilanzen[0].zurueckstellGruende["analyse-wartet-auf-tagesbetrieb"], 1);
  });
  await test("Zurückgestellte Hintergrundanalyse beendet erlaubte Abrufe im Nachtfenster nicht", async () => {
    const w = welt();
    const analyse = await enqueue(w, "document_understanding", 80);
    const abruf = await enqueue(w, "source_fetch", 100);
    w.deps.claimQuellenfaelligkeit = async () => ({ verfuegbar: true, auftraege: [] });
    w.deps.handler = {
      document_understanding: async () => A.fail("Hintergrundanalyse im Nachtfenster"),
      source_fetch: async job => { w.trace.push(job.id); return { ok: true }; }
    };
    const r = await w.run({ ganztags: true, typen: ["source_fetch", "document_understanding"] });
    A.deepEqual(w.trace, [abruf.id]);
    A.equal(w.q.hole(abruf.id).status, "erledigt");
    A.equal(w.q.hole(analyse.id).attempts, 0);
    A.equal(r.bilanzen[0].zurueckstellGruende["analyse-wartet-auf-tagesbetrieb"], 1);
  });
  await test("Berliner Pflichtfenster behandelt Vortagsfenster nach UTC-Mitternacht weiter als heutige Pflichtarbeit", async () => {
    // 04:30 Berlin am 14.11.2026 = 03:30 UTC; der um Berliner Mitternacht
    // erzeugte Tagesplan trägt das Fensterdatum 2026-11-13.
    const w = welt(); w.weiter(Date.parse("2026-11-14T03:30:00Z") - w.now());
    const quelle = await enqueue(w, "source_fetch", 40, { freshnessWindow: "2026-11-13T16Z",
      dueAt: "2026-11-13T23:00:00Z" });
    w.deps.claimQuellenfaelligkeit = args => w.q.claim(args);
    w.deps.handler = { source_fetch: async job => { w.trace.push(job.id); return { ok: true }; } };
    const r = await w.run({ ganztags: true, typen: ["source_fetch"], tagesplan: { tag: "2026-11-13" } });
    A.deepEqual(w.trace, [quelle.id]);
    A.equal(r.erledigt, 1);
    A.equal(w.q.hole(quelle.id).status, "erledigt");
    const w2 = welt(); w2.weiter(Date.parse("2026-11-14T03:30:00Z") - w2.now());
    const alt = await enqueue(w2, "document_understanding", 50, { freshnessWindow: "2026-11-13T16Z" });
    const analyse = await enqueue(w2, "document_understanding", 50, { freshnessWindow: "2026-11-13T16Z",
      payload: { morgenplanTag: "2026-11-14" } });
    w2.deps.claimQuellenfaelligkeit = args => w2.q.claim(args);
    w2.deps.handler = { document_understanding: async job => { w2.trace.push(job.id); return { ok: true }; } };
    const r2 = await w2.run({ ganztags: true, typen: ["document_understanding"], tagesplan: { tag: "2026-11-13" } });
    A.deepEqual(w2.trace, [analyse.id]);
    A.equal(r2.erledigt, 1);
    A.equal(w2.q.hole(analyse.id).status, "erledigt");
    A.equal(w2.q.hole(alt.id).status, "wartend");
  });
  await test("Alter heute nicht beobachteter Pflichtrest beendet die Pflichtanalysephase nicht", async () => {
    const w = welt();
    w.setze && w.setze("2026-11-13T03:30:00Z");
    if (!w.setze) w.weiter(Date.parse("2026-11-13T03:30:00Z") - w.now());
    const alt = await enqueue(w, "document_understanding", 35, { freshnessWindow: "2026-11-12T00Z" });
    const morgen = await enqueue(w, "document_understanding", 40, { freshnessWindow: "2026-11-13T00Z" });
    const gesehen = [];
    w.deps.handler = { document_understanding: async a => { gesehen.push(a.id); return { ok: true }; } };
    const r = await w.run({ ganztags: true, typen: ["document_understanding"], tagesplan: { tag: "2026-11-13" } });
    A.deepEqual(gesehen, [morgen.id]);
    A.notEqual(w.q.hole(morgen.id).status, "wartend");
    A.equal(w.q.hole(alt.id).status, "wartend");
    A.equal(r.bilanzen.some(b => b.zurueckgestellt > 0), true);
  });
  await test("Worker ohne bestätigten Plan beansprucht im UTC-Überlappungsfenster keine Analysen", async () => {
    const w = welt();
    w.weiter(Date.parse("2026-12-25T23:15:00Z") - w.now());
    const job = await enqueue(w, "document_understanding", 40, { freshnessWindow: "2026-12-25T16Z" });
    const gesehen = [];
    w.deps.handler = { document_understanding: async a => { gesehen.push(a.id); return { ok: true }; } };
    const r = await w.run({ ganztags: true, typen: ["document_understanding"], tagesplan: null });
    A.deepEqual(gesehen, []);
    A.equal(w.q.hole(job.id).status, "wartend");
    A.equal(r.reserviert, 0);
  });
  await test("Produktiver Planfenster-Claim gilt nur fuer document_understanding; andere Typen nutzen den normalen Claim", async () => {
    const S = require("../lib/helmut/storage");
    const altPlan = S.jobQueueClaimPlanfenster, altClaim = S.jobQueueClaim;
    const w = welt();
    w.weiter(Date.parse("2026-11-13T03:00:00Z") - w.now());
    delete w.deps.claim;
    w.deps.claimQuellenfaelligkeit = async () => ({ verfuegbar: true, auftraege: [] });
    const doc = await enqueue(w, "document_understanding", 40, { freshnessWindow: "2026-11-13T16Z" });
    const narr = await enqueue(w, "tenant_narrative", 100, { freshnessWindow: "2026-11-14T00Z" });
    const calls = [], gesehen = [];
    S.jobQueueClaimPlanfenster = async ({ owner, limit, leaseMs, types, fensterTag, deadlineMs }) => {
      calls.push(["plan", [...types], fensterTag]);
      A.deepEqual(types, ["document_understanding"]);
      A.equal(fensterTag, "2026-11-13");
      A.equal(limit, 1);
      A(Number.isFinite(deadlineMs));
      return w.q.claim({ owner, limit, leaseMs, types });
    };
    S.jobQueueClaim = async ({ owner, limit, leaseMs, types }) => {
      calls.push(["normal", [...types]]);
      A(!types.includes("document_understanding"), "normaler Claim wird in der Pflichtphase nie fuer Verstehen genutzt");
      return w.q.claim({ owner, limit, leaseMs, types });
    };
    w.deps.handler = { document_understanding: async a => { gesehen.push(a.jobType); return { ok: true }; },
      tenant_narrative: async a => { gesehen.push(a.jobType); return { ok: true }; } };
    try {
      // typen bleibt absichtlich null (alle Typen), wie im produktiven Cronpfad.
      const r = await w.run({ ganztags: true, tagesplan: { tag: "2026-11-13" } });
      A.deepEqual(gesehen, ["document_understanding", "tenant_narrative"]);
      A.equal(w.q.hole(doc.id).status, "erledigt");
      A.equal(w.q.hole(narr.id).status, "erledigt");
      A(calls.some(c => c[0] === "plan" && c[1].length === 1 && c[1][0] === "document_understanding"));
      A(calls.some(c => c[0] === "normal" && c[1].includes("tenant_narrative")));
      A(r.bilanzen.some(b => b.erledigt >= 2));
    } finally {
      S.jobQueueClaimPlanfenster = altPlan;
      S.jobQueueClaim = altClaim;
    }
  });
  await test("Das Pflichtfenster verarbeitet nach der ersten Analyse weitere Aufträge mit vorhandenem Text", async () => {
    const w = welt();
    const jobdaten = { freshnessWindow: "2026-11-13T16Z" };
    const erster = await enqueue(w, "document_understanding", 35, jobdaten);
    const zweiter = await enqueue(w, "document_understanding", 40, jobdaten);
    w.deps.claimPlanfenster = async ({ owner, limit, leaseMs, types, deadlineMs }) => {
      if (deadlineMs - w.now() < 2000) return { verfuegbar: true, auftraege: [] };
      return w.q.claim({ owner, limit, leaseMs, types });
    };
    w.deps.handler = { document_understanding: async (job, deps, ctx) => {
      w.trace.push(job.id);
      if (job.id === erster.id) w.weiter(45000);
      else A.equal(ctx.auftragsDeadlineMs - w.now(), 105000);
      return { ok: true };
    } };
    const arbeite = P.arbeite;
    const r = await stub(w, async o => {
      if (o.types.includes("document_understanding")) return arbeite(o);
      A.equal(o.budgetMs, 45000);
      w.weiter(o.budgetMs);
      return bilanz({ dauerMs: o.budgetMs });
    }, { ganztags: true, typen: ["mandate_projection", "source_fetch", "document_understanding"], tagesplan: { tag: "2026-11-13" },
      grenzen: { budgetMs: 245000 } });
    A.deepEqual(w.trace, [erster.id, zweiter.id]);
    A.equal(r.erledigt, 2);
  });
  console.log(`${count}/${count} neue Worker-Mandatsphasen-Gruppen bestanden; keine externen Aufrufe.`);
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
