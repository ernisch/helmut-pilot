"use strict";

// Ausschliesslich erfundene Entsprechungen der drei HIB-/zwei BReg-Faelle.
// Keine Originaltexte, Produktionskennungen, Rechte- oder Live-Erfolgsbelege.
// Der vorhandene Queue-Treiber bleibt unveraendert; sein einziger Adapter bildet
// die historischen Testkennungen auf UUIDs fuer den echten Quittungsleser ab.
const A = require("node:assert/strict");
const S = require("../../lib/helmut/storage"), P = require("../../lib/helmut/scalable-pipeline");
const D = require("../../lib/helmut/dedup"), R = require("../../lib/helmut/roh-quellenstaende");
const U = require("../../lib/helmut/understanding"), F = require("../../lib/helmut/quellen-faelligkeit");
const BT = require("../../lib/helmut/quellen-bundestag-termine");
const { erzeugeSpeicherWarteschlange } = require("./jobqueue-speicher-treiber");
const clone = value => JSON.parse(JSON.stringify(value));
const env = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_VERSTEHEN_CAS: "on",
  HELMUT_QUELLEN_FENSTER_TAG: "8", HELMUT_QUELLEN_SEKUNDEN_TAG: "2400", HELMUT_ORIGINALABRUFE_TAG: "16",
  HELMUT_MAX_LLM_CALLS_PER_DAY: "120" };
const profile = { id: "synthetisch-morgen-reparatur", fullName: "Erfundene Replay Person", party: "SPD",
  faction: "SPD", parliamentType: "Bundestag", committees: ["Arbeit und Soziales"], focusTopics: ["Arbeitsmarkt", "Pflege"] };
const plenum = BT.QUELLEN.find(q => q.id === "bt-termine-plenum");
const pdfUrl = "https://www.bundestag.de/resource/blob/473450/Tagesordnung-komplett-kommende-Woche.pdf";
const pdfText = "Tagesordnung Stand: 28. November 2026\n114. Sitzung des Deutschen Bundestages\n"
  + "am Dienstag, dem 1. Dezember 2026, 10 Uhr\nDi. I. a) Beratung zum synthetischen Testgegenstand\nDrucksache 21/999999";
const quelle = id => ({ ...clone(require("../../lib/helmut/sources").v1Sources.find(q => q.id === id)) });

function welt(now, { offsetZeitformat = false } = {}) {
  const w = { canonical: new Map(), archive: new Map(), store: new Map(), kos: new Map(), sources: new Map(),
    rendered: new Map(), calls: [], originalReservations: 0, reads: [], sourceResults: [], lageCalls: 0 };
  const q = erzeugeSpeicherWarteschlange({ now });
  const uuid = id => "00000000-0000-4000-8000-" + id.slice(4).padStart(12, "0");
  const intern = id => "job-" + String(Number(id.slice(-12))).padStart(8, "0");
  const external = row => ({ ...clone(row), id: uuid(row.id) });
  w.jobs = () => q.alle().map(external);
  w.enqueue = async job => { const r = await q.enqueue(job); return { ...r, ...(r.id ? { id: uuid(r.id) } : {}) }; };
  w.claim = async type => { const r = await q.claim({ owner: "replay", types: [type], limit: 1 }); return r.auftraege[0] && external(r.auftraege[0]); };
  w.finish = args => q.finish({ ...args, id: intern(args.id) });
  w.offeneVorbedingungen = q.offeneVorbedingungen;
  const matches = (value, filter) => !filter || (filter.startsWith("eq.") ? value === filter.slice(3)
    : filter.startsWith("in.(") && JSON.parse("[" + filter.slice(4, -1) + "]").includes(value));
  w.request = async (endpoint, options) => {
    const u = new URL(endpoint, "https://offline.invalid");
    w.reads.push({ path: u.pathname, method: options?.method || "GET" });
    // Schmaler bestehender Aussendoppel aus quellen-planungsrest-test.js;
    // der echte Manifest-/Cursorleser und die echte Planung laufen darueber.
    if (u.pathname === "/rest/v1/rpc/helmut_quellenplan_cursor_cas") {
      A.equal(options.method, "POST");
      const { p_id, p_expected, p_next_cursor } = JSON.parse(options.body), before = w.store.get(p_id);
      A(before); A.deepEqual(before.data, JSON.parse(p_expected)); A.equal(p_next_cursor, before.data.cursor + 1);
      before.data.cursor = p_next_cursor;
      before.data.zustand = p_next_cursor === before.data.auftraege.length ? "fertig" : "offen";
      return [{ id: p_id, uebernommen: true }];
    }
    if (u.pathname === "/rest/v1/retrieval_paths") {
      A.equal(options, undefined);
      const filter = u.searchParams.get("id");
      A.match(filter, /^in\.\([a-z0-9,-]+\)$/);
      const ids = filter.slice(4, -1).split(",");
      A(ids.includes(plenum.retrievalPathId));
      A(ids.every(id => BT.QUELLEN.some(q => q.retrievalPathId === id)));
      A(u.searchParams.get("select").endsWith("package_paths(package_id,source_packages(id,status))"));
      return clone(w.catalog.retrievalPaths.filter(pfad => ids.includes(pfad.id)).map(pfad => ({
        ...pfad, package_paths: w.catalog.packagePaths.filter(link => link.retrieval_path_id === pfad.id)
          .map(({ package_id }) => ({ package_id, source_packages: w.catalog.packages.find(p => p.id === package_id) }))
      })));
    }
    if (u.pathname === "/rest/v1/rpc/helmut_bt_juengste_terminstaende") {
      A.equal(options, undefined);
      A.equal(u.searchParams.get("p_store_id"), "main");
      A.equal(u.searchParams.get("p_quellen"), `{${plenum.id}}`);
      const rows = [...w.store.values()].filter(r => r.id.startsWith("main-bt-terminstand-") && r.data.sourceId === plenum.id);
      A.equal(rows.length, 1, "Ein gespeicherter synthetischer Plenarstand");
      return clone(rows.map(row => ({ ...row, source_id: plenum.id, rang: 1 })));
    }
    if (u.pathname === "/rest/v1/helmut_store") {
      if (options?.method === "POST") {
        const row = JSON.parse(options.body); A(!w.store.has(row.id), "Keinen alten Quellenbeleg ueberschreiben");
        w.store.set(row.id, clone(row)); return [clone(row)];
      }
      A.equal(options, undefined);
      return clone([...w.store.values()].filter(r => matches(r.id, u.searchParams.get("id"))));
    }
    if (u.pathname === "/rest/v1/helmut_jobs") {
      A.equal(options, undefined);
      return w.jobs().filter(j => ["id", "idempotency_key", "job_type"].every(k => matches(j[k], u.searchParams.get(k))));
    }
    A.fail("Kein allgemeiner DB-/Netzzugriff im Replay: " + u.pathname);
  };
  w.journal = require("../../lib/helmut/quellen-planungsrest").erzeugePlanungsrest({ request: w.request, storeId: "main" });
  w.native = (ids, hashes) => S.ladeRohdokumentStaende(ids, hashes, {
    ladeAktuell: async keys => keys.map(id => w.canonical.get(id)).filter(Boolean).map(clone), request: async endpoint => {
      const u = new URL(endpoint, "https://offline.invalid"), id = u.searchParams.get("id").slice(3);
      const m = /-rohstand-([a-f0-9]{64})-([a-f0-9]{64})$/.exec(id); A(m);
      const row = w.archive.get("rd-" + m[1] + ":" + m[2]);
      return row ? [{ id, data: { version: 1, quellenHash: m[2], dokument: clone(row) } }] : [];
    }
  });
  w.items = ["Arbeitsmarkt", "Pflege", "Sozialpolitik", "Ausbildung", "Tarifpolitik"].map((thema, i) => ({
    title: `Synthetischer Bericht ${i + 1} zur ${thema}`,
    summary: `Der Ausschuss fuer Arbeit und Soziales des Bundestages beraet im synthetischen Szenario einen Entwurf zur ${thema}. Eine Entscheidung steht noch aus.`,
    url: i < 3 ? `https://www.bundestag.de/presse/hib/kurzmeldungen-${999999901 + i}`
      : `https://www.bundesregierung.de/breg-de/aktuelles/synthetischer-replay-${i + 1}`,
    sourceName: i < 3 ? "Bundestag" : "Bundesregierung", sourceId: i < 3 ? "bundestag" : "bundesregierung",
    sourceType: i < 3 ? "bundestag" : "official", linkType: "direct",
    ...(i < 3 ? { retrievalPathId: "rp-bundestag" } : {}),
    // Frischer synthetischer Vorabend fuer den positiven29Nov-Technikpfad.
    // Keine Behauptung ueber das Alter der fuenf echten Produktionsoriginale.
    publishedAt: offsetZeitformat ? "2026-11-28T20:00:00+00:00" : "2026-11-28T20:00:00Z",
    retrievedAt: offsetZeitformat ? "2026-11-28T20:30:00+00:00" : "2026-11-28T20:30:00Z"
  }));
  w.docs = w.items.map(D.toRawDocumentRow);
  for (const [i, row] of w.docs.entries()) {
    // HIB: vorhandener enger Suchfundstellenleser; BReg: bereits positiv
    // promotete aktuelle Fassung plus erhaltenes aelteres Archiv.
    const canonical = i < 3 ? { ...row, summary: null, source_id: i === 2 ? "general-hib" : "process-hib-arbeit-soziales",
      source_name: "Deutscher Bundestag", title: row.title + " - Deutscher Bundestag",
      published_at: "2026-11-28T20:10:00.000Z", quellenabrufpfad: i === 2 ? "rp-general-hib" : "rp-process-hib-arbeit-soziales" } : row;
    if (i < 3) delete canonical.raw;
    w.canonical.set(row.id, clone(canonical)); w.archive.set(row.id + ":" + R.standHash(row), clone(row));
    if (i >= 3) {
      const old = { ...row, title: "Aelterer synthetischer Stand " + i, published_at: "2026-11-12T05:00:00Z" };
      w.archive.set(old.id + ":" + R.standHash(old), clone(old));
    }
  }
  w.catalog = { retrievalPaths: [{ id: plenum.retrievalPathId, legacy_source_id: plenum.id,
    publisher_id: "publisher-bundestag.de", method: plenum.crawlMethod, url: plenum.url, status: "needs_review", activation_mode: "auto" }],
    packages: [{ id: plenum.packageId, status: "active" }],
    packagePaths: [{ package_id: plenum.packageId, retrieval_path_id: plenum.retrievalPathId }] };
  w.katalogQuellen = [quelle("bundestag"), quelle("bundesregierung"), clone(plenum)];
  const base = { ...env, HELMUT_SOURCE_MODE: "off" };
  w.deps = { env: base, now, handler: P.HANDLER, enqueue: w.enqueue,
    finish: w.finish, extendLease: args => q.extendLease({ ...args, id: intern(args.id) }),
    zurueckstellen: args => q.zurueckstellen({ ...args, id: intern(args.id) }),
    klassen: { belege: async () => ({ erlaubt: true, slot: "synthetischer-replay-slot" }), gebeFrei: async () => {} },
    hardeningConfig: () => ({ enabled: false }),
    crawlAllSources: async ([source]) => {
      const items = w.items.filter(i => i.sourceId === source.id);
      const result = { ok: true, status: "ok", items: clone(items) };
      if (source.id === "bundestag") {
        // Im gesunden Replay antworten auch die weiteren Feeds erfolgreich, aber ohne Funde.
        // Die Auftragsplanung sortiert die Adressen.
        A.equal(source.crawlMethod, "rss");
        A.deepEqual(source.rssUrls, [
          "https://www.bundestag.de/static/appdata/includes/rss/aktuellethemen.rss",
          "https://www.bundestag.de/static/appdata/includes/rss/hib.rss",
          "https://www.bundestag.de/static/appdata/includes/rss/pressemitteilungen.rss",
        ]);
        result.rssBuendelBestaetigt = true;
      }
      return { rawItems: clone(items), results: [result] };
    },
    persistRohdokumente: async items => { const rows = items.map(D.toRawDocumentRow);
      return { ok: true, neuIds: [], bestaetigteIds: rows.map(r => r.id), fundstellenBestaetigt: true,
        quellenstaende: Object.fromEntries(rows.map(r => [r.id, R.standHash(r)])),
        quellenversionen: rows.map(r => ({ id: r.id, stand: R.standHash(r) })) }; },
    ladeRohdokumente: () => A.fail("Ungebundener Korpusleser"), ladeRohdokumentStaende: w.native,
    quellenbelegSpeicher: opts => F.speicher({ ...opts, request: w.request, storeId: "main" }),
    leseBundestagTermineKatalog: async () => clone(w.catalog), leseBundestagAbrufpause: async () => null,
    reserviereBundestagOriginal: async () => { w.originalReservations++; return { erlaubt: true, geprueft: true }; },
    bundestagTermineFetch: async url => ({ status: 200, finalUrl: url, bytes: Buffer.from(url.endsWith("robots.txt")
      ? "User-agent: *\nDisallow: /xml/" : url === plenum.url ? `<a href="${pdfUrl}">Tagesordnung komplett</a>` : "%PDF-synthetischer-replay") }),
    sichereBundestagTerminstand: async stand => { const row = { id: "main-bt-terminstand-" + stand.belegHash, data: clone(stand) };
      w.store.set(row.id, row); return { ok: true, standHash: stand.standHash, belegHash: stand.belegHash }; },
    verstehenKonkurrenz: () => true,
    getActiveProfile: async id => { A.equal(id, profile.id); return clone(profile); },
    matching: async ({ profile: p }) => {
      w.matches = require("../../lib/helmut/matching").matchProfileToKnowledgeObjects(p, [...w.kos.values()]);
      return { matched: w.matches.length };
    },
    decisions: async ({ profile: p }) => ({ count: require("../../lib/helmut/decisions")
      .decideForUser(p, [...w.kos.values()], { userId: p.id }).length }),
    eagerUnderstanding: async (docs, options) => {
      A.equal(docs.length, 1); A(options.deadlineMs > now());
      const doc = docs[0], index = w.docs.findIndex(d => d.id === doc.id); A(index >= 0);
      const vorgangId = "vg-replay-" + (index + 1); let state = "offen";
      // Derselbe explizite CAS-Aussendoppel wie bestehende Understandingtests;
      // kein Datenbank- oder Geldgrenzennachweis durch diese Attrappe.
      const vertrag = { reserviere: async () => { A.equal(state, "offen"); state = "reserviert"; return { erlaubt: true, fencing: 1 }; },
        modellstart: async () => { A.equal(state, "reserviert"); state = "modell"; return { erlaubt: true }; },
        schreibrecht: async () => { A.equal(state, "modell"); return { erlaubt: true }; },
        speichere: async ({ ko }) => { A.equal(state, "modell"); state = "gespeichert"; w.kos.set(ko.id, clone(ko));
          return { gespeichert: true, pruefbar: true }; },
        vormerkungLese: async () => ({ verfuegbar: true, vorhanden: false, fehlversuche: 0 }),
        vormerkungLoese: async () => {}, vormerkungErhoehe: async () => {},
        ausgangUnbekannt: async () => { state = "unbekannt"; },
        freigabe: () => A.fail("Keine allgemeine Wiederfreigabe"), freigabeOhneAufruf: () => A.fail("Kein zweiter Modellversuch") };
      const deps = { canSpend: async () => ({ allowed: true }), modelName: () => "offline-replay", logSkip: () => {},
        findVorgangCandidates: async () => [], listVorgangDocuments: async () => [], markFailed: async () => {},
        save: () => A.fail("CAS-Bypass"), saveSources: async (id, sources) => { w.sources.set(id, clone(sources)); return { saved: sources.length }; },
        requestUnderstanding: async prompt => { A.equal(state, "modell"); A(prompt.includes(doc.title)); w.calls.push(doc.id);
          return { headline: doc.title, display_title: doc.title, display_summary: doc.summary,
            was_ist_passiert: doc.summary, warum_wichtig: "Die Beratung betrifft die parlamentarische Arbeit.",
            wer_ist_betroffen: "Der synthetische Ausschuss.", handlungsempfehlung: "Die Beratung beobachten; ein Beschluss steht aus.",
            why_relevant: "Die Quelle nennt einen parlamentarischen Entwurf.", zeitdruck: "keiner", confidence_score: 80,
            parteien: [], ausschuesse: [], ministerien: [], risiken: [], chancen: [], action_items: [],
            tags: [["Arbeitsmarkt", "Pflege", "Sozialpolitik", "Ausbildung", "Tarifpolitik"][index]],
            fachthemen_belege: [{ tag: ["Arbeitsmarkt", "Pflege", "Sozialpolitik", "Ausbildung", "Tarifpolitik"][index],
              quelle_id: doc.id, feld: "auszug", passage: doc.summary }] }; } };
      const r = await U.understandOneCluster({ documents: docs }, deps, { ...options, vorgangId, vertrag });
      A.equal(r.status, "saved", JSON.stringify(r)); A.equal(state, "gespeichert");
      return { processed: 1, counts: { saved: 1 }, results: [r] };
    }
  };
  w.renderStorage = { assertTenant: S.assertTenant,
    listKnowledgeObjectsByIds: require("./paket-rechtestand"), getRenderedBriefingV3: async (id, slot, tag) => { A.equal(id, profile.id); return clone(w.rendered.get(`bf-${id}-${slot}-${tag}`) || null); },
    insertRenderedBriefingV3: async row => { A(!w.rendered.has(row.id)); w.rendered.set(row.id, clone(row)); return { saved: true }; },
    saveRenderedBriefingV3: async row => { w.rendered.set(row.id, clone(row)); return { saved: true }; },
    ergaenzeUnvollstaendigesBriefing: async (before, after) => { A.deepEqual(w.rendered.get(before.id), before);
      w.rendered.set(after.id, clone(after)); return { saved: true }; } };
  return w;
}
module.exports = { welt, env, profile, plenum, pdfText, clone };
