"use strict";

// Gezielter neuer Liefervertrag mit bestehenden synthetischen Quellen und dem
// echten HTTP-Handler. Kein Lastlauf, Browser, Modell oder Datenbankzugriff.
const A = require("node:assert/strict");
const B = require("../lib/helmut/briefing-speicher");
const D = require("../lib/helmut/tagespaket-auslieferung");
const L = require("../lib/helmut/briefing-lauf");
const P = require("../lib/helmut/publication-eligibility");
const S = require("../lib/helmut/storage");
const fixture = require("./fixtures/profilhash-integration");
const { profile, day, now } = fixture;
const clone = structuredClone;
let n = 0;
const only = process.argv.find(arg => arg.startsWith("--only="))?.slice(7);
async function test(name, fn) { if (only && !name.includes(only)) return; await fn(); n++; console.log("PASS " + name); }
async function state({ partial = false, jsonb = false } = {}) {
  const original = fixture.fixture(), rows = new Map(), reads = [];
  const text = clone(original.text); rows.set(text.id, text);
  const briefing = clone(fixture.briefing);
  briefing.items = briefing.items.map((v,i) => ({ ...v, title: "Synthetische Beratung " + i,
    sources: [{ url: "https://example.invalid/dokument/" + (i + 1), publishedAt: day + "T05:00:00Z" }] }));
  const ko = { id: "ko-synth-2", vorgang_id: "vg-synth-2", headline: "Pflegereform: Nachbesserungen angekündigt",
    was_ist_passiert: "Bei der Beratung der Pflegereform wurden Nachbesserungen angekündigt.",
    status: "neu", understanding_status: "complete", zeitdruck: "keiner" };
  const doc = { id: "rd-synth-2", title: ko.headline, url: "https://example.invalid/dokument/2",
    published_at: day + "T05:00:00Z",
    summary: "Bei der Beratung der Pflegereform wurden Schwachstellen eingeräumt und Nachbesserungen für die weitere parlamentarische Arbeit angekündigt." };
  briefing.currentHelmutState = require("../lib/helmut/briefingContract").buildCurrentHelmutState({
    profile, now, kosById: { [ko.id]: ko }, decisions: [{ knowledge_object_id: ko.id, decision: "Beobachten", score: 50 }],
    sourcesByVorgang: { [ko.vorgang_id]: [doc] }
  });
  if (partial) briefing.currentHelmutState.versorgung = { version: 1, zustand: "offen" };
  briefing.currentRadarState = { status: "fresh", articles: [{ vorgangId: "vg-synth-1", title: "Gespeicherter Radarhinweis" }] };
  if (jsonb) briefing.currentRadarState.articles[0].reportingTopic = undefined;
  briefing.tagespaketGrundlage = [1,2].map(i => ({ id: "ko-synth-" + i, vorgang_id: "vg-synth-" + i }));
  const lageAnsicht = { ...B.lageAusgabe(text.payload), vorgaenge: [1,2].map(i => ({
    vorgangId: "vg-synth-" + i, displayTitle: "Gespeicherte Lagekarte " + i,
    displaySummary: "Vollstaendige gepruefte Kartenansicht", sources: briefing.items[i - 1].sources })) };
  const storage = { assertTenant: S.assertTenant,
    listKnowledgeObjectsByIds: require("./fixtures/paket-rechtestand"), getRenderedBriefingV3: async (id, slot, tag) => {
      reads.push([id,slot,tag]); return clone(rows.get(`bf-${id}-${slot}-${tag}`) || null);
    },
    insertRenderedBriefingV3: async row => { rows.set(row.id, jsonb ? JSON.parse(JSON.stringify(row)) : clone(row)); return { saved: true }; },
    ergaenzeUnvollstaendigesBriefing: async (before, after) => {
      A.deepEqual(rows.get(before.id), before); rows.set(after.id, clone(after)); return { saved: true };
    }
  };
  await B.materialisiere({ profile, userId: profile.id, now, briefing, lageAnsicht, storage });
  const row = rows.get(`bf-${profile.id}-${B.SLOT}-${day}`);
  const receipt = L.quittung({ tenantId: profile.id, berlinTag: day, erzeugtAm: now,
    status: L.STATUS_ERFOLG, ausgabeBeleg: require("../lib/helmut/briefing-ausgabebeleg").ausPaket(row),
    fensterStart: day + "T00:00:00Z" });
  rows.set(L.laufId(profile.id,day), { id: L.laufId(profile.id,day), user_id: profile.id,
    slot: L.SLOT_ERFOLG, generated_at: now.toISOString(), payload: receipt });
  reads.length = 0;
  return { rows, reads, storage, row, briefing, lageAnsicht,
    read: args => D.lese({ userId: profile.id, profile, now, storage, ...args }) };
}
function bindeTeststand(f) {
  const row = f.rows.get(f.row.id);
  row.payload.quellenStand = D.quellenStand(row.payload);
  row.payload.inhaltHash = B.inhaltHash(row.payload);
  f.rows.get(L.laufId(profile.id, day)).payload = L.quittung({ tenantId: profile.id, berlinTag: day,
    erzeugtAm: now, status: L.STATUS_ERFOLG,
    ausgabeBeleg: require("../lib/helmut/briefing-ausgabebeleg").ausPaket(row), fensterStart: day + "T00:00:00Z" });
}
(async () => {
  await test("Radar behält einen quittierten Originalbeleg auch ohne gleichnamige Briefingkarte", async () => {
    const f = await state({ partial: true });
    const payload = f.row.payload, vorgangId = "vg-radar-eigenstaendig", dipId = "vg-radar-dip";
    const quelle = { id: "rd-" + "a".repeat(64), title: "Amtliche Beratungsunterlage",
      url: "https://www.beratung.example/test-beratung-100.html",
      canonical_url: "https://beratung.example/test-beratung-100.html",
      published_at: day + "T05:00:00Z", retrieved_at: day + "T05:30:00Z" };
    const signal = { vorgangId, documentId: quelle.id, title: quelle.title,
      sourceUrl: quelle.canonical_url, lastUpdatedAt: quelle.published_at, signalType: "officialAttention",
      beobachtungsBeleg: { art: "parlamentarischer-schritt", documentIds: [quelle.id] } };
    const dip = { ...quelle, id: "rd-" + "b".repeat(64), title: "Synthetische DIP-Drucksache",
      url: "https://dserver.bundestag.de/brd/2026/0707-26(zu).pdf",
      canonical_url: "https://dserver.bundestag.de/brd/2026/0707-26(zu).pdf" };
    const dipSignal = { vorgangId: dipId, title: dip.title, sourceUrl: dip.url,
      relatedDocumentIds: [dip.id], lastUpdatedAt: dip.published_at, signalType: "officialAttention",
      beobachtungsBeleg: { art: "officialAttention", documentIds: [] } };
    payload.briefing.redaktionsschluss = day + "T06:45:00Z";
    const erwartet = [vorgangId, dipId].map(id => ({ id: "ko-" + id, vorgang_id: id }));
    payload.briefing.tagespaketGrundlage.push(...erwartet);
    payload.briefing.currentRadarState = { anzeige: { status: "fresh", dynamics: [signal, dipSignal] } };
    bindeTeststand(f);
    let beleg = quelle, abrufe = 0;
    f.storage.getGebundeneRadarQuellen = async (auswahl) => {
      abrufe++;
      A.deepEqual(auswahl, [{ koId: "ko-" + vorgangId, dokumentId: quelle.id },
        { koId: "ko-" + dipId, dokumentId: dip.id }]);
      return { ["ko-" + vorgangId]: beleg, ["ko-" + dipId]: dip };
    };
    const vorher = clone(f.row);
    let result = await f.read();
    A.deepEqual(result.briefing.currentRadarState.anzeige.dynamics, [signal, dipSignal]);
    A.deepEqual(result.briefing.items, f.briefing.items);
    A.equal(result.briefing.paketStatus.vollstaendig, false);
    for (beleg of [{ ...quelle, id: "fremde-fassung" },
      { ...quelle, published_at: day + "T05:01:00Z" },
      { ...quelle, retrieved_at: day + "T13:00:00Z" }, null]) {
      result = await f.read();
      A.deepEqual(result.briefing.currentRadarState.anzeige.dynamics, [dipSignal]);
    }
    A.equal(abrufe, 5);
    A.deepEqual(f.row, vorher);
    const laufId = L.laufId(profile.id, day), quittung = f.rows.get(laufId);
    f.rows.delete(laufId);
    result = await f.read();
    A.deepEqual(result.briefing.currentRadarState.anzeige.dynamics, []);
    A.equal(abrufe, 5);
    f.rows.set(laufId, quittung);
    f.storage.getGebundeneRadarQuellen = async () => { throw Error("synthetische Frist"); };
    result = await f.read();
    A.equal(result.briefing.available, true);
    A.deepEqual(result.briefing.currentRadarState.anzeige.dynamics, []);
    const heldUrl = f.briefing.items[0].sources[0].url;
    const hold = JSON.stringify({ version: 1, holds: [{ publicationUrl: heldUrl,
      reason: "unresolved-event-relation", review: { id: "synthetisch", receiptSHA256: "a".repeat(64),
        koSHA256: "b".repeat(64), sourceSHA256: "c".repeat(64) } }] });
    try {
      for (const [key, wert] of [[P.ENV, hold], ["HELMUT_SOURCE_BLOCKLIST", "example.invalid"]]) {
        f.storage.getGebundeneRadarQuellen = async () => {
          process.env[key] = wert;
          throw Error("synthetischer Lesefehler");
        };
        try {
          result = await f.read();
          A.equal(result.briefing.reason, "tagespaket-quellenstand-nicht-bestaetigt");
          A.equal(result.briefing.available, false);
        } finally { delete process.env[key]; }
      }
    } finally { A.deepEqual(f.row, vorher); }
  });
  await test("Radar behält die eigene Parteimeldung ohne Briefingkarte, höchstens acht Originale und Entwicklungen zuerst", async () => {
    profile.party = "Die Linke";
    // Die Parteizuordnung hängt an der echten, inzwischen gesperrten Adresse. Geprüft werden Auswahl und Reihenfolge, nicht das Recht.
    const rechtezurueck = require("./fixtures/quellenrechte-offen")();
    try {
    const f = await state({ partial: true }), payload = f.row.payload;
    const quelle = i => ({ id: "rd-" + String(i).repeat(64), title: "Meldung " + i,
      url: "https://dielinkebt.de/presse/pressemitteilungen/detail/meldung-" + i,
      published_at: day + "T05:00:00Z", retrieved_at: day + "T05:30:00Z" });
    const punkt = (i, art) => ({ vorgangId: "vg-radar-" + i, documentId: quelle(i).id, title: quelle(i).title,
      sourceUrl: quelle(i).url, sourceName: "Die Linke im Bundestag", publishedAt: quelle(i).published_at,
      beobachtungsBeleg: { art, documentIds: [quelle(i).id], publishedAt: quelle(i).published_at } });
    const dynamics = [1,2,3,4,5,6,7].map(i => punkt(i, "parlamentarischer-schritt"));
    const party = [8,9].map(i => punkt(i, "eigene-partei"));
    payload.briefing.redaktionsschluss = day + "T06:45:00Z";
    payload.briefing.tagespaketGrundlage.push(...[...dynamics, ...party].map(p => ({ id: "ko-" + p.vorgangId, vorgang_id: p.vorgangId })));
    payload.briefing.currentRadarState = { anzeige: { status: "fresh", dynamics, environment: { party, constituency: [], committees: [] } } };
    bindeTeststand(f);
    let angefragt;
    const store = { ...f.storage, getGebundeneRadarQuellen: async auswahl => {
      angefragt = auswahl.map(a => a.koId);
      return Object.fromEntries(auswahl.map(a => [a.koId, quelle(a.koId.at(-1))]));
    } };
    const result = await f.read({ storage: store });
    A.deepEqual(angefragt, [1,2,3,4,5,6,7,8].map(i => "ko-vg-radar-" + i));
    A.equal(result.briefing.currentRadarState.anzeige.dynamics.length, 7);
    A.deepEqual(result.briefing.currentRadarState.anzeige.environment.party.map(p => p.vorgangId), ["vg-radar-8"]);
    } finally { delete profile.party; rechtezurueck(); }
  });
  await test("Radar-Originale verwenden einen begrenzten GET mit Serverfilter und abbrechbarer Frist", async () => {
    const alt = globalThis.fetch, alteEnv = { ...process.env };
    const koId = "ko-vg-test", dokumentId = "rd-" + "a".repeat(64);
    let blockiert = false, antwortetFremd = false, gelesen = 0, abgebrochen = false;
    Object.assign(process.env, { SUPABASE_URL: "https://example.invalid", SUPABASE_SERVICE_ROLE_KEY: "synthetisch", HELMUT_V3_STORE: "1" });
    globalThis.fetch = async (input, options) => {
      gelesen++;
      const u = new URL(input);
      A.equal(u.origin, "https://example.invalid");
      A.equal(u.pathname, "/rest/v1/helmut_ko_quellen");
      A.equal(options.method, "GET");
      A.equal(u.searchParams.get("or"), `(and(knowledge_object_id.eq.${koId},raw_document_id.eq.${dokumentId}))`);
      A.equal(u.searchParams.get("limit"), "2");
      A.equal(u.searchParams.get("select"), "knowledge_object_id,raw_document_id,raw_documents!inner(id,title,url,canonical_url,published_at,retrieved_at)");
      if (blockiert) return new Promise((_, reject) => {
        options.signal.addEventListener("abort", () => { abgebrochen = true; reject(Error("synthetischer Abbruch")); });
      });
      return Response.json([{ knowledge_object_id: antwortetFremd ? "ko-fremd" : koId,
        raw_document_id: dokumentId, raw_documents: { id: dokumentId } }]);
    };
    try {
      A.deepEqual({ ...await S.getGebundeneRadarQuellen([{ koId, dokumentId }]) }, { [koId]: { id: dokumentId } });
      antwortetFremd = true;
      await A.rejects(S.getGebundeneRadarQuellen([{ koId, dokumentId }]), /radarquellen-bindung/);
      blockiert = true;
      await A.rejects(S.getGebundeneRadarQuellen([{ koId, dokumentId }]));
      A.equal(abgebrochen, true);
      A.equal(gelesen, 3);
    } finally { globalThis.fetch = alt; process.env = alteEnv; }
  });
  await test("Morgenpaket bestätigt nach JSONB-Rücklesen vorhandene Inhalte mit optionalen Anzeigefeldern", async () => {
    const w = await state({ partial: true, jsonb: true });
    A.equal(w.row.payload.briefing.currentRadarState.articles[0].title, "Gespeicherter Radarhinweis");
    A.equal(Object.hasOwn(w.row.payload.briefing.currentRadarState.articles[0], "reportingTopic"), false);
    A.equal(w.row.payload.pruefung.strukturellVollstaendig, false);
    A(w.row.payload.pruefung.fehler.includes("quellenversorgung-unvollstaendig"));
  });
  await test("Normale Auslieferung liest genau Paket und gebundene Quittung, kein Korpus", async () => {
    const f = await state(), before = JSON.stringify([...f.rows]);
    const result = await f.read();
    A.deepEqual(result.briefing.items, f.briefing.items);
    A.deepEqual(result.briefing.currentRadarState, f.briefing.currentRadarState);
    A.deepEqual(result.briefing.lageBriefing.vorgaenge, f.lageAnsicht.vorgaenge);
    A.equal(result.briefing.paketStatus.vollstaendig, true);
    A.equal(result.briefing.paketStatus.quittungGebunden, true);
    A.equal(result.frischeKontext.lauf.status, "erfolg");
    A.equal(f.reads.length, 2); A.equal(JSON.stringify([...f.rows]), before);
    A.equal(result.briefing.paketStatus.fachlicheVollabnahme, false);
  });
  await test("Einzelner Paketleser bindet die Kurzzeile an Mandat und Kennung und fällt nur bei fehlender View zurück", async () => {
    const { row } = await state();
    const meta = { id: row.id, user_id: profile.id, slot: B.SLOT, generated_at: row.generated_at, created_at: row.created_at ?? row.generated_at };
    const alt = globalThis.fetch, alteEnv = { ...process.env }, anfragen = [];
    Object.assign(process.env, { SUPABASE_URL: "https://example.invalid", SUPABASE_SERVICE_ROLE_KEY: "synthetisch", HELMUT_V3_STORE: "1" });
    const view = "/rest/v1/helmut_briefing_kurzzeilen", tabelle = "/rest/v1/briefings";
    const projektion = { ...meta, inhaltHash: row.payload.inhaltHash, lage: null, profilwechsel: false };
    let antworten;
    globalThis.fetch = async (input, options) => {
      const u = new URL(input);
      A.equal(u.origin, "https://example.invalid");
      A.equal(options.method || "GET", "GET");
      A.equal(u.searchParams.get("id"), "eq." + row.id);
      A.equal(u.searchParams.get("user_id"), "eq." + profile.id);
      A.equal(u.searchParams.get("limit"), "2");
      anfragen.push([u.pathname, u.searchParams.get("select")]);
      const { status, body } = antworten.shift();
      return Response.json(body, { status });
    };
    const lies = (opts = {}) => S.getRenderedBriefingV3(profile.id, B.SLOT, day, { strict: true, ohneKette: true, ...opts });
    const kurzzeile = { ...meta, payload: { inhaltHash: row.payload.inhaltHash, profilwechsel: false, weiteresFeld: "intern" } };
    try {
      antworten = [{ status: 200, body: [kurzzeile] }];
      const kurz = await lies();
      A.deepEqual(kurz.payload, { inhaltHash: row.payload.inhaltHash, profilwechsel: false, lage: null });
      A.equal(kurz.ohneKette, true);
      A.equal(Object.keys(kurz).includes("ohneKette"), false);
      A.deepEqual(anfragen.splice(0), [[view, "id,user_id,slot,generated_at,created_at,payload"]]);
      antworten = [
        { status: 404, body: { code: "PGRST205", message: "public.helmut_briefing_kurzzeilen fehlt" } },
        { status: 200, body: [projektion] }
      ];
      A.deepEqual(await lies(), kurz);
      A.deepEqual(anfragen.splice(0).map(([relation]) => relation), [view, tabelle]);
      antworten = [{ status: 403, body: { code: "42501", message: "View verweigert" } }];
      await A.rejects(lies(), /42501/);
      A.deepEqual(anfragen.splice(0).map(([relation]) => relation), [view]);
      antworten = [{ status: 200, body: [{ ...kurzzeile, user_id: "fremdes-mandat" }] }];
      await A.rejects(lies(), { code: "CROSS_TENANT_WRITE" });
      A.deepEqual(anfragen.splice(0).map(([relation]) => relation), [view]);
      antworten = [{ status: 200, body: [{ ...kurzzeile, id: "abweichende-kennung" }] }];
      await A.rejects(lies(), /briefing-lesequittung-abweichend/);
      A.deepEqual(anfragen.splice(0).map(([relation]) => relation), [view]);
      const voll = { ...meta, payload: { ...row.payload, vorherigerStand: { id: "vorstand" } } };
      antworten = [{ status: 200, body: [voll] }];
      A.deepEqual(await lies({ ohneKette: false }), voll);
      A.deepEqual(anfragen.splice(0), [[tabelle, "*"]]);
    } finally { globalThis.fetch = alt; process.env = alteEnv; }
  });
  await test("Gebündelter Tagesleser prüft Mandat, Tag, Quittung und Quellen bei jedem Start", async () => {
    const f = await state(), zeilen = f.rows, receiptId = L.laufId(profile.id, day);
    const fehlerId = L.laufId(profile.id, day, L.SLOT_FEHLER);
    const originalReceipt = clone(zeilen.get(receiptId)), originalRow = clone(f.row);
    const alt = require("../lib/helmut/briefing-ausgabebeleg");
    originalReceipt.payload.ausgabeBeleg = alt.ausPaket(originalRow, 2);
    zeilen.set(receiptId, clone(originalReceipt));
    f.row.payload.vorherigerStand = { id: "nur-bei-versionswechsel-lesen" };
    const erwarteteIds = [f.row.id, receiptId, fehlerId];
    const oldFetch = globalThis.fetch, alteEnv = { ...process.env }, queries = [];
    Object.assign(process.env, { SUPABASE_URL: "https://example.invalid", SUPABASE_SERVICE_ROLE_KEY: "synthetisch", HELMUT_V3_STORE: "1" });
    globalThis.fetch = async (input, options) => {
      const u = new URL(input), n = u.searchParams;
      A.equal(u.origin, "https://example.invalid");
      A.equal(options.method || "GET", "GET");
      A.equal(n.get("user_id"), "eq." + profile.id);
      const ids = n.get("id").startsWith("in.(") ? n.get("id").slice(4, -1).split(",") : [n.get("id").slice(3)];
      const select = n.get("select");
      const voll = select === "*";
      A.equal(u.pathname, voll ? "/rest/v1/briefings" : "/rest/v1/helmut_briefing_kurzzeilen");
      queries.push(select);
      if (voll) A.deepEqual(ids, [f.row.id]);
      else {
        A.deepEqual(ids, erwarteteIds);
        A.equal(n.get("limit"), "4");
        A.equal(select, "id,user_id,slot,generated_at,created_at,payload");
      }
      const result = ids.filter(id => zeilen.has(id)).map(id => {
        const row = zeilen.get(id);
        if (voll) return row;
        const payload = clone(row.payload);
        if (row.slot === B.SLOT && payload && typeof payload === "object" && !Array.isArray(payload))
          delete payload.vorherigerStand;
        return { ...row, payload };
      });
      return new Response(JSON.stringify(result));
    };
    const bundle = { ...S, listKnowledgeObjectsByIds: require("./fixtures/paket-rechtestand") };
    const lies = (jetzt = now) => f.read({ storage: bundle, buendelTageszeilen: true, now: jetzt });
    try {
      const gut = await lies();
      A.equal(gut.briefing.paketStatus.vollstaendig, true);
      A.equal(gut.briefing.paketStatus.quittungGebunden, true);
      A.equal(queries.length, 1);
      zeilen.delete(receiptId);
      zeilen.set(fehlerId, { id: fehlerId, user_id: profile.id, slot: L.SLOT_FEHLER,
        generated_at: now.toISOString(), payload: "unlesbare-quittung" });
      const defekt = await lies();
      A.equal(defekt.briefing.available, false);
      A.equal(defekt.briefing.reason, "tagespaket-quittung-nicht-bestaetigt");
      A.equal(defekt.briefing.currentRadarState.quality.reason, "store-error");
      zeilen.delete(f.row.id);
      const defektOhnePaket = await lies();
      A.equal(defektOhnePaket.briefing.reason, "tagespaket-quittung-nicht-bestaetigt");
      A.equal(defektOhnePaket.briefing.currentRadarState.quality.reason, "store-error");
      zeilen.delete(fehlerId);
      zeilen.set(receiptId, clone(originalReceipt));
      A.equal((await lies()).briefing.currentRadarState.quality.reason, "store-error");
      zeilen.set(f.row.id, clone(originalRow));
      zeilen.get(receiptId).payload.berlinTag = "2026-09-12";
      A.equal((await lies()).briefing.reason, "tagespaket-quittung-nicht-bestaetigt");
      zeilen.set(receiptId, clone(originalReceipt));
      zeilen.get(f.row.id).user_id = "fremdes-mandat";
      A.equal((await lies()).briefing.reason, "tagespaket-nicht-bestaetigt");
      zeilen.set(f.row.id, clone(originalRow));
      process.env.HELMUT_SOURCE_BLOCKLIST = "example.invalid";
      A.equal((await lies()).briefing.reason, "tagespaket-quellenstand-nicht-bestaetigt");
      delete process.env.HELMUT_SOURCE_BLOCKLIST;
      // Ein neuer, noch nicht quittierter Stand darf den bisherigen nicht ersetzen.
      const neu = clone(originalRow);
      neu.generated_at = neu.payload.erzeugtAm = new Date(now.getTime() + 1000).toISOString();
      neu.payload.briefing.lastUpdated = neu.generated_at;
      neu.payload.quellenStand = D.quellenStand(neu.payload);
      neu.payload.inhaltHash = B.inhaltHash(neu.payload);
      neu.payload.vorherigerStand = originalRow;
      zeilen.set(neu.id, neu);
      const altStand = await lies(new Date(now.getTime() + 2000));
      A.ok(altStand.briefing.gespeicherterNachweis, altStand.briefing.reason);
      A.equal(altStand.briefing.gespeicherterNachweis.inhaltHash, originalRow.payload.inhaltHash);
      A.equal(queries.at(-1), "*");
      zeilen.set(receiptId, { ...clone(originalReceipt), generated_at: neu.generated_at,
        payload: { ...originalReceipt.payload, erzeugtAm: neu.generated_at, ausgabeBeleg: alt.ausPaket(neu, 2) } });
      const frisch = await lies(new Date(now.getTime() + 2000));
      A.ok(frisch.briefing.gespeicherterNachweis, frisch.briefing.reason);
      A.equal(frisch.briefing.gespeicherterNachweis.inhaltHash, neu.payload.inhaltHash);
      A.notEqual(queries.at(-1), "*");
    } finally {
      globalThis.fetch = oldFetch;
      for (const key of ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "HELMUT_V3_STORE", "HELMUT_SOURCE_BLOCKLIST"]) {
        if (alteEnv[key] === undefined) delete process.env[key]; else process.env[key] = alteEnv[key];
      }
    }
  });
  await test("Offene Einzelartikel erhalten Lage, Radar und Briefing als ehrlichen Teilstand", async () => {
    const f = await state({ partial: true }), result = await f.read();
    A.equal(result.briefing.paketStatus.zustand, "teilweise");
    A(result.briefing.paketStatus.fehler.includes("quellenversorgung-unvollstaendig"));
    A.deepEqual(result.briefing.items, f.briefing.items);
    A.deepEqual(result.briefing.lageBriefing.vorgaenge, f.lageAnsicht.vorgaenge);
    A.deepEqual(result.briefing.currentRadarState, f.briefing.currentRadarState);
  });
  await test("Lageabsatz zeigt aktuellen Mandatsbezug ohne Text-, Hash-, Quittungs- oder Speicherverlust", async () => {
    const f = await state(), before = clone([...f.rows]), out = (await f.read()).briefing;
    const paragraphs = out.lageBriefing.paragraphs;
    A.equal(paragraphs.length, 2);
    A.match(paragraphs[0].relevanz.satz, /Haushaltsausschuss/);
    A(paragraphs[0].relevanz.belege.some(beleg => beleg.art === "stellvertretung" && /Haushalt/.test(beleg.text)));
    A.match(paragraphs[1].relevanz.satz, /Pflege/);
    for (const [index, p] of paragraphs.entries()) {
      const { relevanz, ...original } = p;
      A.deepEqual(original, f.lageAnsicht.paragraphs[index]); A(relevanz.belege.length > 0);
    }
    A.equal(out.gespeicherterNachweis.inhaltHash, f.row.payload.inhaltHash);
    A.equal(out.paketStatus.quittungGebunden, true); A.equal(f.reads.length, 2);
    A.deepEqual([...f.rows], before); A(!JSON.stringify(out).includes("mandatsbegruendung"));
    A.equal((await f.read({ profile: { ...profile, committees: ["Gesundheitsausschuss"] } })).briefing.available, false);
  });
  await test("Veralteter cacheOnly-Anzeigestatus verdeckt gueltigen Lage-Volltext nicht", async () => {
    const f = await state(), row = f.rows.get(f.row.id);
    // Produktionsbefund 06.12.: die Anzeige stammt aus dem cacheOnly-Pfad
    // (leer, pending, ohne Qualitaet), der gespeicherte Lage-Text ist aber
    // bereits gueltig. Der Kundenleser muss den belegten Volltext zeigen.
    row.payload.lageAnsicht = { ...B.lageAusgabe(row.payload.lage),
      fromCache: false, pendingNarrative: true, paragraphs: [], qualitaet: null, wordCount: 0 };
    bindeTeststand(f);
    const before = clone([...f.rows]), out = (await f.read()).briefing.lageBriefing;
    A.equal(out.available, true);
    A.equal(out.fromCache, true);
    A.equal(out.pendingNarrative, false);
    A.equal(out.qualitaet.version, 2);
    A(out.wordCount > 0);
    A.equal(out.paragraphs.length, 2);
    A.deepEqual([...f.rows], before);
  });
  await test("Aktuelle belegte Karten ersetzen alte Cachegruende und ordnen Fachthema vor Stellvertretung", async () => {
    const f = await state(), row = f.rows.get(f.row.id);
    row.payload.lageAnsicht.vorgaenge = B.lageAusgabe(row.payload.lage).vorgaenge.map(k => ({ ...k,
      relevanz: { satz: "VERALTETER PERSOENLICHER GRUND", belege: [] }, whyRelevant: "VERALTETER PERSOENLICHER GRUND" }));
    bindeTeststand(f); const before = clone([...f.rows]), out = (await f.read()).briefing.lageBriefing;
    A.deepEqual(out.vorgaenge.map(k => k.vorgangId), ["vg-synth-2", "vg-synth-1"]);
    A.match(out.vorgaenge[0].relevanz.satz, /Pflege/);
    A.match(out.vorgaenge[1].relevanz.satz, /Haushaltsausschuss/);
    A(out.vorgaenge[1].relevanz.belege.some(beleg => beleg.art === "stellvertretung" && /Haushalt/.test(beleg.text)));
    A(!JSON.stringify(out).includes("VERALTETER")); A.deepEqual([...f.rows], before);
  });
  await test("Mandatsgruende bleiben am eigenen Original und am jeweiligen freigegebenen Absatz gebunden", async () => {
    const f = await state(), row = f.rows.get(f.row.id), raw = row.payload.lage;
    raw.quellen[0].quellenbelege[0].auszug += " Ein Pflegeentwurf wird beraten.";
    raw.quellenHash = require("../lib/helmut/lage-quellenbeleg").hashEingabe(raw.quellen);
    row.payload.lageAnsicht.quellenBindung.quellenHash = raw.quellenHash;
    bindeTeststand(f);
    const out = (await f.read()).briefing.lageBriefing;
    A.match(out.paragraphs[0].relevanz.satz, /Haushaltsausschuss/);
    A(!JSON.stringify(out.paragraphs[0].relevanz).includes("Pflege"));
    A.match(out.paragraphs[1].relevanz.satz, /Pflege/);
    A.deepEqual(out.paragraphs.map(p => p.text), raw.paragraphs.map(p => p.text));
  });
  await test("Fachfremde gebundene Altkarte verschwindet nur aus der Ausgabe, gueltiger Sachtext bleibt", async () => {
    const f = await state(), row = f.rows.get(f.row.id), raw = row.payload.lage;
    const q = raw.quellen[0].quellenbelege[0];
    q.titel = "Ministerium stellt eine Vorlage vor"; q.auszug = q.titel;
    raw.paragraphs[0].text = q.titel; raw.paragraphs[0].belegstellen[0].text = q.titel;
    raw.quellenHash = require("../lib/helmut/lage-quellenbeleg").hashEingabe(raw.quellen);
    row.payload.lageAnsicht = B.lageAusgabe(raw);
    row.payload.lageAnsicht.vorgaenge[0].relevanz = { satz: "Falscher alter Pflegebezug", belege: [] };
    bindeTeststand(f); const before = clone([...f.rows]), out = (await f.read()).briefing;
    A.equal(out.lageBriefing.paragraphs[0].text, q.titel);
    A.equal(out.lageBriefing.paragraphs[0].relevanz, undefined);
    A.deepEqual(out.lageBriefing.vorgaenge.map(k => k.vorgangId), ["vg-synth-2"]);
    A.deepEqual([...f.rows], before); A.equal(out.paketStatus.quittungGebunden, true);
    // Fehlende Bindung allein ist keine Negativbewertung einer Altkarte.
    row.payload.lageAnsicht.vorgaenge[0].sources = [{ url: "https://example.invalid/anderer-artikel" }];
    row.payload.lageAnsicht.vorgaenge[0].whyRelevant = "Falscher alter Pflegebezug";
    bindeTeststand(f); const legacyBefore = clone([...f.rows]);
    const legacy = (await f.read()).briefing.lageBriefing.vorgaenge.find(k => k.vorgangId === "vg-synth-1");
    A.equal(legacy.displaySummary, q.titel); A.deepEqual(legacy.sources, row.payload.lageAnsicht.vorgaenge[0].sources);
    A.equal(legacy.relevanz, undefined); A.equal(legacy.whyRelevant, undefined);
    A.deepEqual([...f.rows], legacyBefore);
  });
  await test("Unvollstaendiger Nachlauf darf bestaetigten Volltext nicht aus dem Tagespaket entfernen", async () => {
    const f = await state({ partial: true });
    const before = clone(f.row); f.rows.delete(`bf-${profile.id}-lage-${day}`);
    await A.rejects(B.materialisiere({ profile, userId: profile.id, now: new Date(now.getTime() + 1000), storage: f.storage,
      briefing: { available: false, items: [], currentHelmutState: { versorgung: { version: 1, zustand: "unbekannt" } },
        currentRadarState: {} }, lageAnsicht: null }), { code: "BRIEFING_VOLLTEXT_ERHALT" });
    const row = f.rows.get(f.row.id);
    A.deepEqual(row, before, "Der gesperrte Ersatz erhaelt das gesamte bestaetigte Paket");
    A.deepEqual(row.payload.lage, before.payload.lage);
    A.deepEqual(row.payload.lageAnsicht, before.payload.lageAnsicht);
    A.deepEqual(row.payload.briefing.items, before.payload.briefing.items);
    A.deepEqual(row.payload.briefing.currentRadarState, before.payload.briefing.currentRadarState);
    A.equal(row.payload.briefing.currentHelmutState.versorgung.zustand, "offen");
    A.equal((await f.read({ now: new Date(now.getTime() + 2000) })).briefing.paketStatus.zustand, "teilweise");
  });
  await test("Fehlendes Paket erzeugt keine Neuberechnung und keinen Briefing-Rueckfall auf gestern", async () => {
    const f = await state(); f.rows.delete(f.row.id);
    A.equal((await f.read()).briefing.currentRadarState.quality.reason, "store-error");
    f.rows.delete(L.laufId(profile.id, day));
    const lesen = f.storage.getRenderedBriefingV3;
    const fehler = await f.read({ storage: { ...f.storage, getRenderedBriefingV3: async (...args) => {
      if (args[1] === L.SLOT_ERFOLG) throw Error("synthetischer-lesefehler");
      return lesen(...args);
    } } });
    A.equal(fehler.briefing.currentRadarState.quality.reason, "store-error");
    f.reads.length = 0;
    const r = await f.read(); A.equal(r.briefing.available, false);
    A.equal(r.briefing.reason, "tagespaket-fehlt"); A.equal(r.briefing.generatedAt, null);
    A.equal(r.briefing.lageBriefing.demo, false); A.equal(r.briefing.lageBriefing.latestUpdatedAt, null);
    A.deepEqual(r.briefing.lageBriefing.vorgaenge, []); A.equal(Object.hasOwn(r.briefing.lageBriefing, "vomVortag"), false);
    A.equal(f.reads.length, 3 * 3); // Paket, Erfolgs- und Fehlerquittung für heute und höchstens zwei Vortage
  });
  await test("Tageswechsel: gepruefte Lage des Vortags bleibt gekennzeichnet sichtbar, Briefing nicht", async () => {
    const f = await state(), spaeter = new Date(now.getTime() + 26 * 3600 * 1000);
    const r = await f.read({ now: spaeter });
    A.deepEqual(r.briefing.lageBriefing.vorgaenge, f.lageAnsicht.vorgaenge);
    A.equal(r.briefing.lageBriefing.vomVortag.tag, day);
    A.equal(r.briefing.lageBriefing.vomVortag.erzeugtAm, f.row.generated_at);
    A.equal(r.briefing.available, false); A.equal(r.briefing.reason, "tagespaket-fehlt"); A.equal(r.briefing.generatedAt, null);
    A.equal(r.briefing.currentRadarState.quality.reason, "tagespaket-fehlt");
    A.equal(r.briefing.currentRadarState.quality.sourcesLoaded, false);
    A.deepEqual(r.briefing.items, []); A.equal(r.frischeKontext, null);
    // Betreiberentscheidung 24.12.2026: Das letzte Briefing bleibt lesbar, getrennt vom leeren heutigen und mit eigenem Datum.
    A.equal(Object.hasOwn(r.briefing, "vortagBriefing"), false, "Ohne geprüfte Sachbelege erscheint gestern nicht");
    f.row.payload.briefing.sachbelegVersion = 1;
    f.row.payload.briefing.items = [{ id: "vg-gestern", title: "Synthetischer Vorgang von gestern", decision: "Beobachten" }];
    bindeTeststand(f);
    const mitGestern = (await f.read({ now: spaeter })).briefing;
    A.equal(mitGestern.vortagBriefing.tag, day); A.equal(mitGestern.vortagBriefing.erzeugtAm, f.row.generated_at);
    A.deepEqual(mitGestern.vortagBriefing.items.map(i => i.id), ["vg-gestern"]);
    A.equal(mitGestern.available, false); A.deepEqual(mitGestern.items, []); A.equal(mitGestern.reason, "tagespaket-fehlt");
    const zuAlt = await f.read({ now: new Date(now.getTime() + 74 * 3600 * 1000) });
    A.equal(zuAlt.briefing.vortagBriefing ?? null, null); A.deepEqual(zuAlt.briefing.lageBriefing.vorgaenge, []); A.equal(Object.hasOwn(zuAlt.briefing.lageBriefing, "vomVortag"), false);
  });
  await test("Paketnachzug publiziert die nachgewiesene Erholung im Kundenpfad", async () => {
    const f = await state({ partial: true });
    const alt = clone(f.row);
    const zeit = new Date(now.getTime() + 60 * 60000);
    f.storage.saveRenderedBriefingV3 = async entry => { f.rows.set(entry.id, clone(entry)); return { saved: true }; };
    const neu = clone(f.briefing);
    neu.currentHelmutState.versorgung = { version: 1, zustand: "kein-bekannter-rueckstand" };
    const run = await require("../lib/helmut/paket-nachzug").nachziehen({
      jetztMs: Date.now(), now: () => zeit, storage: f.storage, ladeProfile: async () => [profile],
      deps: { isActiveMandate: () => true }, buildBriefing: async () => neu, buildLage: async () => f.lageAnsicht
    });
    const aktuell = await f.read({ now: zeit });
    A.equal(aktuell.briefing.paketStatus.vollstaendig, true, "Das Produkt darf nicht an der alten Teilquittung hängen bleiben");
    A.equal(run.aufgewertet, 1);
    A.equal(aktuell.briefing.gespeicherterNachweis.erzeugtAm, zeit.toISOString());
    A.deepEqual(f.rows.get(alt.id).payload.vorherigerStand, alt);
    A.equal(f.rows.get(L.laufId(profile.id, day)).payload.ausloeser, L.AUSLOESER_NACHLAUF);
  });
  await test("Unbestaetigte Nachzugspublikation erholt sich ohne erneuten Paketbau", async () => {
    const f = await state({ partial: true });
    const alt = clone(f.row), zeit = new Date(now.getTime() + 60000);
    const neu = clone(f.briefing);
    neu.currentHelmutState.versorgung = { version: 1, zustand: "kein-bekannter-rueckstand" };
    f.storage.saveRenderedBriefingV3 = async () => ({ saved: false, reason: "unklar" });
    const Z = require("../lib/helmut/paket-nachzug");
    const args = { jetztMs: Date.now(), now: () => zeit, storage: f.storage, ladeProfile: async () => [profile],
      deps: { isActiveMandate: () => true }, buildBriefing: async () => neu, buildLage: async () => f.lageAnsicht };
    A.equal((await Z.nachziehen(args)).aufgewertet, 0);
    A.equal((await f.read({ now: zeit })).briefing.gespeicherterNachweis.inhaltHash, alt.payload.inhaltHash);
    f.storage.saveRenderedBriefingV3 = async entry => { f.rows.set(entry.id, clone(entry)); return { saved: true }; };
    A.equal((await Z.nachziehen({ ...args, now: () => new Date(zeit.getTime() + 1000),
      buildBriefing: () => A.fail("Das vollständige Paket ist bereits gespeichert") })).aufgewertet, 1);
    A.equal((await f.read({ now: new Date(zeit.getTime() + 1000) })).briefing.paketStatus.vollstaendig, true);
  });
  await test("Radar-Nachzug veröffentlicht belegte neue Signale trotz unveränderter Teilversorgung", async () => {
    const lauf = require("../lib/helmut/paket-nachzug");
    for (const mitTagesanlass of [false, true]) {
      const f = await state({ partial: true });
      const zeit = new Date(now.getTime() + 3600000);
      const schnitt = require("../lib/helmut/quellen-tagesbetrieb").zeiten(zeit.getTime()).redaktionsschluss;
      const morgen = f.row.payload.briefing, h = morgen.currentHelmutState;
      // Produktionsbefund vom 17.12. in relativer Zeit abgebildet. Der positive
      // Originalbeleg im Folgefenster ist eine gezielte synthetische Gegenprobe.
      h.versorgung = { version: 1, zustand: "offen", artikelLuecken: 16,
        informationsluecken: ["Fachbezogene Parlamentsvorgänge"] };
      if (!mitTagesanlass) Object.assign(h, { status: "empty", emptyState: { kind: "gap" },
        primaryItem: null, primaryVorgangId: null, tagesAnlass: null, items: [] });
      morgen.redaktionsschluss = new Date(schnitt).toISOString();
      const gestern = new Date(now.getTime() - 2 * 86400000).toISOString();
      const bekannterArtikel = { vorgangId: "vg-bereits-bekannt", title: "Belegter Hintergrund",
        documentId: "rd-" + "6".repeat(64), sourceUrl: "https://dserver.bundestag.de/brd/2026/0706-26.pdf",
        publishedAt: gestern };
      morgen.currentRadarState = { profileId: profile.id, generatedAt: now.toISOString(), status: "stale",
        lastUpdated: gestern, anzeige: { status: "stale", lastUpdated: gestern,
          dynamics: [], articles: [bekannterArtikel] } };
      f.row.payload.pruefung = B.pruefeInhalt(morgen, f.row.payload.lage, f.row.payload.lageAnsicht);
      bindeTeststand(f);
      const alt = clone(f.row);
      const quelle = { id: "rd-" + "7".repeat(64), title: "Synthetische neue Beratungsunterlage",
        url: "https://dserver.bundestag.de/brd/2026/0707-26.pdf",
        canonical_url: "https://dserver.bundestag.de/brd/2026/0707-26.pdf",
        published_at: new Date(schnitt - 13 * 60000).toISOString(),
        retrieved_at: new Date(now.getTime() + 1000).toISOString() };
      const vorgangId = "vg-radar-nachholung", koId = "ko-" + vorgangId;
      const signal = { vorgangId, documentId: quelle.id, title: quelle.title,
        sourceUrl: quelle.url, lastUpdatedAt: quelle.published_at, signalType: "officialAttention",
        beobachtungsBeleg: { art: "parlamentarischer-schritt", documentIds: [quelle.id] } };
      const neu = clone(morgen);
      neu.tagespaketGrundlage.push({ id: koId, vorgang_id: vorgangId });
      neu.currentRadarState = { profileId: profile.id, generatedAt: zeit.toISOString(), status: "fresh",
        lastUpdated: quelle.published_at,
        anzeige: { status: "fresh", lastUpdated: quelle.published_at, dynamics: [signal, {
          ...bekannterArtikel, sourceUrl: bekannterArtikel.sourceUrl + "?utm_source=fixture", lastUpdatedAt: quelle.published_at
        }], mentions: [{ title: "Unbestätigte fremde Erwähnung" }] } };
      let originalBestaetigt = false, quittungBestaetigt = false;
      f.storage.getGebundeneRadarQuellen = async (auswahl) => {
        A.deepEqual(auswahl, [{ koId, dokumentId: quelle.id }]);
        if (!originalBestaetigt) throw Error("synthetische Datenbankfrist");
        return { [koId]: quelle };
      };
      f.storage.saveRenderedBriefingV3 = async entry => {
        if (!quittungBestaetigt) return { saved: false, reason: "unklar" };
        f.rows.set(entry.id, clone(entry)); return { saved: true };
      };
      const opts = { jetztMs: Date.now(), now: () => zeit, storage: f.storage, ladeProfile: async () => [profile],
        quellenBis: schnitt, deps: { isActiveMandate: () => true },
        buildBriefing: async () => neu, buildLage: async () => f.lageAnsicht };
      const ohneOriginal = await lauf.nachziehen(opts);
      A.equal(ohneOriginal.teilstandVeroeffentlicht, 0);
      A.deepEqual(f.rows.get(alt.id), alt);
      originalBestaetigt = true;
      A.equal((await lauf.nachziehen(opts)).teilstandVeroeffentlicht, 0);
      A.equal((await f.read({ now: zeit })).briefing.currentRadarState.anzeige.status, "stale");
      quittungBestaetigt = true;
      const danach = new Date(zeit.getTime() + 1000);
      const ergebnis = await lauf.nachziehen({ ...opts, now: () => danach,
        buildBriefing: () => A.fail("Die bereitliegende Fassung braucht nur noch ihre Quittung") });
      const out = (await f.read({ now: danach })).briefing;
      A.equal(ergebnis.teilstandVeroeffentlicht, 1, "Radar-Fortschritt muss auch bei offenen Pflichtquellen sichtbar werden");
      A.equal(out.paketStatus.quittungGebunden, true);
      A.equal(out.paketStatus.vollstaendig, false);
      A.deepEqual(out.currentRadarState.anzeige.dynamics, [signal]);
      A.deepEqual(out.currentRadarState.anzeige.articles, [bekannterArtikel]);
      A.deepEqual(out.currentRadarState.anzeige.mentions, []);
      A.equal(f.rows.get(L.laufId(profile.id, day)).payload.erstveroeffentlichtAm, now.toISOString());
      A.equal(out.currentRadarState.anzeige.lastUpdated, quelle.published_at);
      A.deepEqual(out.currentRadarState.verarbeitung, { version: 1, tag: day, zustand: "teilweise" });
      const { html } = require("./lib/briefing-ansichten")(out, danach.toISOString(), profile, true);
      A.doesNotMatch(html.radar, /teilweise|erforderlichen Quellen/); // Lücken stehen seit 24.12.2026 nur in der Verwaltung
      A.match(html.radar, /Synthetische neue Beratungsunterlage/);
      A.deepEqual(out.currentHelmutState.versorgung, h.versorgung);
      A.deepEqual(f.rows.get(alt.id).payload.briefing.currentHelmutState, h);
      A.deepEqual(f.rows.get(alt.id).payload.lage, alt.payload.lage);
      A.deepEqual(f.rows.get(alt.id).payload.lageAnsicht, alt.payload.lageAnsicht);
      const gespeichert = clone([...f.rows]);
      const wiederholung = await lauf.nachziehen({ ...opts, now: () => new Date(zeit.getTime() + 60000) });
      A.equal(wiederholung.teilstandVeroeffentlicht, 0);
      A.deepEqual([...f.rows], gespeichert, "identische Quellen setzen weder Paketversion noch Quittung neu");
    }
  });
  await test("Radar-Nachzug entdoppelt Verfahrensschritte und aktualisiert eine volle Anzeige", async () => {
    const f = await state({ partial: true });
    const zeit = new Date(now.getTime() + 3600000);
    const schnitt = require("../lib/helmut/quellen-tagesbetrieb").zeiten(zeit.getTime()).redaktionsschluss;
    const vorher = f.row.payload;
    const vorgangId = "vg-neue-fassung", koId = "ko-" + vorgangId;
    const alteZeit = new Date(now.getTime() - 86400000).toISOString();
    const alteKarten = Array.from({ length: 8 }, (_, i) => ({
      vorgangId: i ? "vg-alt-" + i : vorgangId,
      sourceUrl: "https://dserver.bundestag.de/brd/2026/070" + i + "-26.pdf",
      lastUpdatedAt: alteZeit,
      beobachtungsBeleg: { art: "parlamentarischer-schritt", schritt: "Bekannter Schritt" }
    }));
    vorher.briefing.currentRadarState = { profileId: profile.id, status: "stale",
      anzeige: { status: "stale", lastUpdated: alteZeit, dynamics: alteKarten } };
    const quelle = { id: "rd-" + "8".repeat(64), title: "Belegter neuer Verfahrensschritt",
      url: "https://dserver.bundestag.de/brd/2026/0710-26.pdf",
      published_at: new Date(schnitt - 1000).toISOString(), retrieved_at: zeit.toISOString() };
    f.storage.getGebundeneRadarQuellen = async () => ({ [koId]: quelle });
    const neu = clone(vorher);
    const signal = { vorgangId, documentId: quelle.id, title: quelle.title, sourceUrl: quelle.url,
      lastUpdatedAt: quelle.published_at, signalType: "officialAttention",
      beobachtungsBeleg: { art: "parlamentarischer-schritt", schritt: "Bekannter Schritt", documentIds: [quelle.id] } };
    neu.briefing.redaktionsschluss = new Date(schnitt).toISOString();
    neu.briefing.tagespaketGrundlage.push({ id: koId, vorgang_id: vorgangId });
    neu.briefing.currentRadarState = { profileId: profile.id, generatedAt: zeit.toISOString(), status: "fresh",
      anzeige: { status: "fresh", dynamics: [signal] } };
    neu.erzeugtAm = zeit.toISOString();
    neu.quellenStand = D.quellenStand(neu);
    const pruefen = () => D.radarNachlieferung(vorher, neu, { profile, now: zeit, storage: f.storage });
    A.equal(await pruefen(), null);
    signal.beobachtungsBeleg.schritt = "Neuer Schritt";
    vorher.lageAnsicht.vorgaenge[0].beschriebeneVerfahrenssignale = [vorgangId + "|Neuer Schritt"];
    A.equal(await pruefen(), null);
    delete vorher.lageAnsicht.vorgaenge[0].beschriebeneVerfahrenssignale;
    const neuerStand = await pruefen();
    A.equal(neuerStand.lastUpdated, quelle.published_at);
    A.equal(neuerStand.anzeige.dynamics.length, 8);
    A.deepEqual(neuerStand.anzeige.dynamics, [signal, ...alteKarten.slice(1)]);
  });
  await test("Radar-Prüfstand bleibt an gültigen Radar und Mandat gebunden", async () => {
    const f = await state();
    const briefing = f.row.payload.briefing;
    briefing.currentHelmutState.versorgung = { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] };
    const gueltig = { profileId: profile.id, generatedAt: now.toISOString(), status: "empty",
      quality: { sourcesLoaded: true }, emptyState: { kind: "quiet" } };
    for (const radar of [{ ...gueltig, profileId: "fremd" },
      { ...gueltig, available: false, status: "error", quality: { status: "error", reason: "store-error" } },
      { ...gueltig, quality: { sourcesLoaded: false } }]) {
      briefing.currentRadarState = radar;
      bindeTeststand(f);
      A.equal((await f.read()).briefing.currentRadarState.verarbeitung, undefined);
    }
    briefing.currentRadarState = gueltig;
    bindeTeststand(f);
    A.deepEqual((await f.read()).briefing.currentRadarState.verarbeitung, { version: 1, tag: day, zustand: "geprueft" });
    briefing.currentHelmutState.versorgung.pflichtAbrufabdeckung = { geplant: 4, bestaetigt: 3 };
    bindeTeststand(f);
    A.deepEqual((await f.read()).briefing.currentRadarState.verarbeitung, { version: 1, tag: day, zustand: "teilweise" });
  });
  await test("Ein bestätigter ruhiger Radar nennt die Quellenprüfung auch ohne Vorgänge", async () => {
    const f = await state();
    const briefing = f.row.payload.briefing;
    briefing.currentRadarState = require("../lib/helmut/radarState").buildCurrentRadarState({
      profile, now, reason: "keine-vorgaenge"
    });
    A.equal(briefing.currentRadarState.quality.sourcesLoaded, false);
    briefing.currentHelmutState.versorgung = {
      version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: []
    };
    const renderer = require("./lib/briefing-ansichten");
    const radarHtml = (ausgabe, zeit = now) => renderer(ausgabe, zeit.toISOString(), profile, true).html.radar;
    bindeTeststand(f);
    const bestaetigt = (await f.read()).briefing;
    const html = radarHtml(bestaetigt);
    // Seit 24.12.2026 derselbe Satz für jeden Leerstand: Er gilt nur für diesen Radar und verspricht keine Prüfung.
    A.match(html, /In diesem Radar gibt es keine neuen Hinweise\./); A.match(html, /data-radar-stand>Stand: heute/);
    A.doesNotMatch(html, /erforderlichen Quellen|geprüften Zeitraum|nicht belegt/);
    A.doesNotMatch(radarHtml(bestaetigt, new Date(now.getTime() + 86400000)), /Stand: heute/);

    briefing.currentHelmutState.versorgung = {
      version: 1, zustand: "offen", informationsluecken: ["Fachbezogene Parlamentsvorgänge"]
    };
    bindeTeststand(f);
    const teilweise = radarHtml((await f.read()).briefing);
    A.doesNotMatch(teilweise, /teilweise|erforderlichen Quellen/);
    A.doesNotMatch(teilweise, /Keine belegten Hinweise im geprüften Zeitraum/);
  });
  await test("Ein in der Lage erklärter Radarhinweis macht den Zeitraum nicht ruhig", async () => {
    const f = await state();
    const ausgabe = (await f.read()).briefing;
    const karte = ausgabe.lageBriefing.vorgaenge[0];
    const schritt = "Synthetischer Verfahrensschritt";
    ausgabe.currentRadarState = {
      status: "fresh", generatedAt: now.toISOString(), lastUpdated: now.toISOString(),
      quality: { sourcesLoaded: true },
      verarbeitung: { version: 1, tag: day, zustand: "geprueft" },
      dynamics: [{
        vorgangId: karte.vorgangId, title: schritt, sourceUrl: karte.sources[0].url,
        beobachtungsBeleg: { art: "parlamentarischer-schritt", schritt }
      }]
    };
    const render = require("./lib/briefing-ansichten");
    const radar = () => render(ausgabe, now.toISOString(), profile, true).html.radar;
    A.match(radar(), /Synthetischer Verfahrensschritt/);

    karte.beschriebeneVerfahrenssignale = [`${karte.vorgangId}|${schritt}`];
    const html = radar();
    A.doesNotMatch(html, /Synthetischer Verfahrensschritt/);
    A.doesNotMatch(html, /erforderlichen Quellen/);
    A.match(html, /In diesem Radar gibt es keine neuen Hinweise\./);
    A.doesNotMatch(html, /Keine belegten Hinweise im geprüften Zeitraum/);
  });
  await test("Geprüfter Lage-Cache ergänzt nur die quittierte Teilfassung", async () => {
    const f = await state({ partial: true });
    const row = f.rows.get(f.row.id);
    row.payload.lage = null;
    row.payload.lageAnsicht = { available: true, paragraphs: [], vorgaenge: [1, 2].map(n => ({
      ...f.lageAnsicht.vorgaenge[n - 1], id: "vg-rest", vorgangId: "vg-rest", anzeigeId: `vg-rest-${n}`
    })) };
    row.payload.briefing.currentHelmutState.versorgung.informationsluecken = ["Parlamentsmeldungen"];
    row.payload.pruefung = B.pruefeInhalt(row.payload.briefing, null, null);
    bindeTeststand(f);
    const alt = clone(row), zeit = new Date(now.getTime() + 3600000);
    const laufId = L.laufId(profile.id, day), alterLauf = f.rows.get(laufId);
    alterLauf.payload = L.quittung({ ...alterLauf.payload, status: L.STATUS_INCOMPLETE,
      ausgabeBeleg: alterLauf.payload.ausgabeBeleg });
    const text = f.rows.get(fixture.fixture().text.id);
    text.generated_at = text.payload.generatedAt = new Date(zeit.getTime() - 300000).toISOString();
    const cacheAnsicht = B.lageAusgabe(text.payload);
    const hinweis = { sourceType: "fachpublikation", text: "Synthetischer Quellenhinweis" };
    cacheAnsicht.paragraphs[0].sources[0].sourceNotice = hinweis;
    let ansicht = { ...cacheAnsicht, paragraphs: [] }, versuche = 0;
    f.storage.saveRenderedBriefingV3 = async entry => {
      if (++versuche === 1) throw Error("Erste Quittung nicht angekommen");
      f.rows.set(entry.id, clone(entry));
      return { saved: true };
    };
    const nachzug = require("../lib/helmut/paket-nachzug");
    const opts = { now: () => zeit, storage: f.storage, ladeProfile: async () => [profile],
      quellenBis: require("../lib/helmut/quellen-tagesbetrieb").zeiten(zeit.getTime()).redaktionsschluss,
      deps: { isActiveMandate: () => true }, buildBriefing: async () => ({ reason: "store-error" }),
      buildLage: async (_p, einstellungen) => { A.ok(einstellungen.cacheOnly || einstellungen.nurBestaetigtePhasen); return ansicht; } };
    A.equal((await nachzug.nachziehen(opts)).teilstandVeroeffentlicht, 0);
    A.deepEqual(f.rows.get(row.id), alt);
    ansicht = cacheAnsicht;
    const lesen = f.storage.getRenderedBriefingV3;
    const fremderStand = clone(alt);
    fremderStand.payload.erzeugtAm = fremderStand.generated_at = new Date(zeit.getTime() - 30000).toISOString();
    fremderStand.payload.briefing.currentRadarState.articles.push({ title: "Zwischenzeitlicher Radarstand" });
    fremderStand.payload.quellenStand = D.quellenStand(fremderStand.payload);
    fremderStand.payload.inhaltHash = B.inhaltHash(fremderStand.payload);
    f.storage.getRenderedBriefingV3 = async (...args) => {
      const ergebnis = await lesen(...args);
      if (args[1] === "lage") f.rows.set(row.id, fremderStand);
      return ergebnis;
    };
    A.equal((await nachzug.nachziehen(opts)).gruende["briefing-paket-zwischenzeitlich-geaendert"], 1);
    A.deepEqual(f.rows.get(row.id), fremderStand);
    f.storage.getRenderedBriefingV3 = lesen;
    f.rows.set(row.id, clone(alt));
    let lageLesungen = 0;
    f.storage.getRenderedBriefingV3 = async (...args) => {
      const ergebnis = await lesen(...args);
      if (args[1] === "lage" && ++lageLesungen === 2) return { ...ergebnis, payload: null };
      return ergebnis;
    };
    A.equal((await nachzug.nachziehen(opts)).gruende["briefing-lage-zwischenzeitlich-geaendert"], 1);
    A.deepEqual(f.rows.get(row.id), alt);
    f.storage.getRenderedBriefingV3 = lesen;
    A.equal((await nachzug.nachziehen(opts)).teilstandVeroeffentlicht, 0);
    A.equal((await f.read({ now: zeit })).briefing.lageBriefing?.paragraphs?.length ?? 0, 0);
    const ergebnis = await nachzug.nachziehen(opts);
    const nachher = (await f.read({ now: zeit })).briefing;
    A.equal(ergebnis.teilstandVeroeffentlicht, 1);
    A.equal(ergebnis.aufgewertet, 0);
    A.equal(nachher.paketStatus.vollstaendig, false);
    A.equal(nachher.paketStatus.quittungGebunden, true);
    A.deepEqual(nachher.lageBriefing.paragraphs.map(p => p.text), cacheAnsicht.paragraphs.map(p => p.text));
    A.ok(nachher.lageBriefing.vorgaenge.some(k => k.sources.some(q => q.sourceNotice?.text === hinweis.text)));
    A.deepEqual(nachher.lageBriefing.vorgaenge.filter(k => k.vorgangId === "vg-rest").map(k => k.anzeigeId), ["vg-rest-1", "vg-rest-2"]);
    A.deepEqual(f.rows.get(row.id).payload.briefing, alt.payload.briefing);
    A.deepEqual(f.rows.get(row.id).payload.vorherigerStand, alt);
    A.deepEqual(nachher.currentHelmutState.versorgung, alt.payload.briefing.currentHelmutState.versorgung);
    A.equal(f.rows.get(laufId).payload.status, L.STATUS_INCOMPLETE);
    A.equal((await nachzug.nachziehen(opts)).teilstandVeroeffentlicht, 0);
    A.equal(versuche, 2);
  });
  await test("Ein leerer Morgen ohne Lagetext erhält neue Meldungen und die geprüfte Lage noch am selben Tag", async () => {
    for (const [zurueckgehalten, lageZuerst] of [[false, false], [true, false], [true, true]]) {
    const f = await state({ partial: true });
    const row = f.rows.get(f.row.id), zeit = new Date(now.getTime() + 4 * 3600000);
    const schnitt = require("../lib/helmut/quellen-tagesbetrieb").zeiten(zeit.getTime()).redaktionsschluss;
    const fensterStart = require("../lib/helmut/briefing-frische").frischeFenster({ jetzt: zeit }).start;
    const offeneAnsicht = { ...f.lageAnsicht, paragraphs: [], fromCache: false, pendingNarrative: true };
    row.payload.lage = null; row.payload.lageAnsicht = offeneAnsicht;
    Object.assign(row.payload.briefing.currentHelmutState, { status: "empty", profileId: profile.id,
      tenantId: profile.id, primaryItem: null, primaryVorgangId: null, tagesAnlass: null, items: [],
      emptyState: { kind: "gap", headline: "Informationslücken" },
      versorgung: { version: 1, zustand: "offen", informationsluecken: ["Parlamentsmeldungen"] } });
    row.payload.briefing.redaktionsschluss = new Date(schnitt).toISOString();
    row.payload.pruefung = B.pruefeInhalt(row.payload.briefing, null, offeneAnsicht);
    bindeTeststand(f);
    const alt = clone(row), neu = clone(row.payload.briefing);
    const karte = { ...neu.items[0], vorgangId: "vg-neu", title: "Neue Fachmeldung", summary: "Belegter Originalsatz.",
      recommendedAction: "", recommendation: "", whyItMatters: "Der Vorgang gehört zu Ihrem Schwerpunkt.",
      aktuellerInformationsbeleg: true, primarySource: { title: "Neue Fachmeldung",
        url: "https://dserver.bundestag.de/btd/21/0123.pdf", publishedAt: new Date(schnitt - 3600000).toISOString() } };
    neu.items.push(karte);
    neu.tagespaketGrundlage.push({ id: "ko-neu", vorgang_id: "vg-neu" });
    Object.assign(neu.currentHelmutState, { generatedAt: zeit.toISOString(), informationsfensterStart: fensterStart,
      emptyState: { kind: "information", headline: "Neue Informationen" },
      versorgung: { version: 1, zustand: "offen", informationsluecken: ["Regierungsmeldungen"] } });
    A.equal(B.istInformationsbriefing(neu), true, "Voraussetzung: belegte Informationskarte");
    f.storage.saveRenderedBriefingV3 = async entry => { f.rows.set(entry.id, clone(entry)); return { saved: true }; };
    const textId = fixture.fixture().text.id, text = clone(f.rows.get(textId));
    f.rows.delete(textId);
    const anzahl = text.payload.paragraphs.length;
    if (zurueckgehalten) Object.assign(text.payload.qualitaet, { absatzZurueckgehalten: 1, absaetze: anzahl,
      paarvergleichVersion: 1, geprueftePaare: anzahl * (anzahl - 1) / 2 });
    let phasen = lageZuerst, neuauswertungen = 0, uhr = zeit;
    const nachzug = require("../lib/helmut/paket-nachzug");
    const opts = { now: () => uhr, storage: f.storage, ladeProfile: async () => [profile], quellenBis: schnitt,
      deps: { isActiveMandate: () => true }, buildBriefing: async () => neu,
      buildLage: async (_p, o) => {
        if (o.cacheOnly) return f.rows.has(textId) ? B.lageAusgabe(f.rows.get(textId).payload) : offeneAnsicht;
        A.equal(o.nurBestaetigtePhasen, true); A.equal(o.regulaererMorgenlauf, true); A.equal(o.quellenBis, schnitt);
        neuauswertungen++;
        if (!phasen) return { available: false, paragraphs: [], reason: "phasen-nicht-bestaetigt" };
        // Der Text entsteht wie im Betrieb erst nach dem Beginn dieses Nachzuglaufs.
        uhr = new Date(uhr.getTime() + 2000);
        text.generated_at = text.payload.generatedAt = new Date(uhr.getTime() - 1000).toISOString();
        f.rows.set(textId, clone(text));
        return B.lageAusgabe(text.payload);
      } };
    if (lageZuerst) {
      // Auch nach einer nachgelieferten Lage mit zurückgehaltenem Absatz kommen Meldungen an.
      A.equal((await nachzug.nachziehen(opts)).teilstandVeroeffentlicht, 1);
      const mitLage = (await f.read({ now: uhr })).briefing;
      A.equal(mitLage.lageBriefing.paragraphs.length, text.payload.paragraphs.length);
      A.equal(mitLage.items.some(i => i.vorgangId === "vg-neu"), false);
      uhr = new Date(zeit.getTime() + 900000); neu.currentHelmutState.generatedAt = uhr.toISOString();
      A.equal((await nachzug.nachziehen(opts)).teilstandVeroeffentlicht, 1);
      const beides = (await f.read({ now: uhr })).briefing;
      A.ok(beides.items.some(i => i.vorgangId === "vg-neu"));
      A.deepEqual(beides.lageBriefing.paragraphs, mitLage.lageBriefing.paragraphs);
      A.equal(beides.paketStatus.vollstaendig, false);
      continue;
    }
    // Ein zwischenzeitlich von einem anderen Lauf gespeichertes Paket wird nicht ersetzt.
    const fremd = clone(alt); fremd.payload.erzeugtAm = "2099-01-01T00:00:00.000Z";
    let gelesen = 0;
    A.equal((await nachzug.nachziehen({ ...opts, speicherePaket: () => A.fail("fremder Stand darf nicht ersetzt werden"),
      lesePaket: async () => clone(++gelesen === 1 ? alt : fremd) })).gruende["nachzug-paket-zwischenzeitlich-geaendert"], 1);
    const lauf = await nachzug.nachziehen(opts);
    A.deepEqual(lauf.gruende, { "nicht-vollstaendig": 1 });
    A.equal(lauf.teilstandVeroeffentlicht, 1);
    const mittags = (await f.read({ now: uhr })).briefing;
    A.ok(mittags.items.some(i => i.vorgangId === "vg-neu"), "Kunde sieht die neue Meldung am selben Tag");
    A.equal(mittags.currentHelmutState.emptyState.kind, "information");
    A.equal(mittags.paketStatus.vollstaendig, false, "kein falsches Grün");
    A.deepEqual(mittags.currentHelmutState.versorgung.informationsluecken, ["Regierungsmeldungen"], "aktueller Lückenstand");
    A.equal(f.rows.get(row.id).payload.lage, null, "kein erfundener Lagetext");
    A.deepEqual(f.rows.get(row.id).payload.lageAnsicht, clone(offeneAnsicht));
    A.deepEqual(f.rows.get(row.id).payload.vorherigerStand, alt);
    A.equal((await nachzug.nachziehen(opts)).teilstandVeroeffentlicht, 0, "unveränderter Inhalt wird nicht erneut veröffentlicht");
    phasen = true; uhr = new Date(zeit.getTime() + 900000);
    A.equal((await nachzug.nachziehen(opts)).teilstandVeroeffentlicht, 1);
    const danach = (await f.read({ now: uhr })).briefing;
    A.deepEqual(danach.lageBriefing.paragraphs.map(p => p.text), text.payload.paragraphs.map(p => p.text));
    A.ok(danach.items.some(i => i.vorgangId === "vg-neu"));
    A.equal(danach.paketStatus.vollstaendig, false);
    const bisher = neuauswertungen;
    await nachzug.nachziehen(opts);
    A.equal(neuauswertungen, bisher, "vorhandene Lage wird nicht erneut ausgewertet");
    }
  });
  await test("Weniger Artikellücken gelten am selben Tag als Verbesserung, mehr davon nicht", async () => {
    for (const [vorherOffen, danachOffen, veroeffentlicht] of [[4, 1, true], [1, 4, false], [2, 2, false]]) {
      const f = await state({ partial: true });
      const row = f.rows.get(f.row.id);
      const zustand = artikelLuecken => ({ version: 1, zustand: "offen", informationsluecken: [], artikelLuecken,
        abrufabdeckung: { geplant: 77, geliefert: 77, bestaetigt: 77 },
        pflichtAbrufabdeckung: { geplant: 41, geliefert: 41, bestaetigt: 41 } });
      Object.assign(row.payload.briefing.currentHelmutState, { status: "empty", profileId: profile.id,
        tenantId: profile.id, primaryItem: null, primaryVorgangId: null, tagesAnlass: null, items: [],
        emptyState: { kind: "gap", headline: "Kein belegter Tagesanlass" }, versorgung: zustand(vorherOffen) });
      row.payload.pruefung = B.pruefeInhalt(row.payload.briefing, row.payload.lage, row.payload.lageAnsicht);
      bindeTeststand(f);
      const zeit = new Date(now.getTime() + 4 * 3600000), neu = clone(row.payload.briefing);
      neu.currentHelmutState.versorgung = zustand(danachOffen);
      f.storage.saveRenderedBriefingV3 = async entry => { f.rows.set(entry.id, clone(entry)); return { saved: true }; };
      const ergebnis = await require("../lib/helmut/paket-nachzug").nachziehen({ jetztMs: Date.now(), now: () => zeit,
        storage: f.storage, ladeProfile: async () => [profile],
        quellenBis: require("../lib/helmut/quellen-tagesbetrieb").zeiten(zeit.getTime()).redaktionsschluss,
        deps: { isActiveMandate: () => true }, buildBriefing: async () => neu, buildLage: async () => f.lageAnsicht });
      const fall = `${vorherOffen} auf ${danachOffen}`;
      if (veroeffentlicht) A.equal(ergebnis.teilstandVeroeffentlicht, 1, fall);
      else A.equal(ergebnis.gruende.unveraendert, 1, fall);
      const nachher = (await f.read({ now: zeit })).briefing;
      A.equal(nachher.currentHelmutState.versorgung.artikelLuecken, veroeffentlicht ? danachOffen : vorherOffen, fall);
      A.equal(nachher.paketStatus.vollstaendig, false, "kein falsches Grün");
    }
  });
  await test("Vier nachgelieferte Abrufe aktualisieren die Teilfassung ohne erfundene Prioritaet", async () => {
    const f = await state({ partial: true });
    const row = f.rows.get(f.row.id);
    const zustand = (geliefert, bestaetigt) => ({ version: 1, zustand: "offen",
      abrufabdeckung: { geplant: 77, geliefert, bestaetigt },
      pflichtAbrufabdeckung: { geplant: 41, geliefert: 41, bestaetigt: 38 } });
    Object.assign(row.payload.briefing.currentHelmutState, { status: "empty", profileId: profile.id,
      tenantId: profile.id, primaryItem: null, primaryVorgangId: null, tagesAnlass: null, items: [],
      emptyState: { kind: "gap", headline: "Kein neuer Tagesanlass — Stand in der Lage" }, versorgung: zustand(73, 70) });
    row.payload.pruefung = B.pruefeInhalt(row.payload.briefing, row.payload.lage, row.payload.lageAnsicht);
    bindeTeststand(f);
    const alt = clone(row), zeit = new Date(now.getTime() + 4 * 3600000);
    f.storage.saveRenderedBriefingV3 = async entry => { f.rows.set(entry.id, clone(entry)); return { saved: true }; };
    const neu = clone(alt.payload.briefing);
    neu.currentHelmutState.versorgung = zustand(77, 74);
    const vorher = await f.read({ now: zeit });
    A.equal(vorher.briefing.currentHelmutState.versorgung.abrufabdeckung.geliefert, 73);
    const nachzug = require("../lib/helmut/paket-nachzug");
    const opts = { jetztMs: Date.now(), now: () => zeit, storage: f.storage, ladeProfile: async () => [profile],
      quellenBis: require("../lib/helmut/quellen-tagesbetrieb").zeiten(zeit.getTime()).redaktionsschluss,
      deps: { isActiveMandate: () => true }, buildBriefing: async () => neu, buildLage: async () => f.lageAnsicht };
    const ergebnis = await nachzug.nachziehen(opts);
    const nachher = (await f.read({ now: zeit })).briefing;
    A.equal(ergebnis.teilstandVeroeffentlicht, 1);
    A.equal(ergebnis.aufgewertet, 0);
    A.equal(nachher.currentHelmutState.versorgung.abrufabdeckung.geliefert, 77);
    A.equal(nachher.currentHelmutState.tagesAnlass, null);
    A.equal(f.rows.get(L.laufId(profile.id, day)).payload.status, L.STATUS_INCOMPLETE);
    A.equal(nachher.paketStatus.vollstaendig, false);
    A.equal(nachher.paketStatus.quittungGebunden, true);
    A.deepEqual(f.rows.get(alt.id).payload.vorherigerStand, alt);
    const { html } = require("./lib/briefing-ansichten")(nachher, zeit.toISOString(), profile, true);
    A.doesNotMatch(html.briefing, /Pflichtquellen|mit Lücken/);
    A.doesNotMatch(html.briefing, /77 von 77 fälligen Quellen/);
    A.equal((await nachzug.nachziehen(opts)).teilstandVeroeffentlicht, 0);
    A.equal(f.rows.get(alt.id).generated_at, zeit.toISOString());
  });
  await test("Ein reiner Zaehlerfortschritt erhaelt sichtbare gepruefte Karten", async () => {
    const f = await state({ partial: true });
    const row = f.rows.get(f.row.id);
    const abrufe = (geliefert, bestaetigt) => ({ version: 1, zustand: "offen",
      abrufabdeckung: { geplant: 77, geliefert, bestaetigt },
      pflichtAbrufabdeckung: { geplant: 41, geliefert: 41, bestaetigt: 38 } });
    Object.assign(row.payload.briefing.currentHelmutState, { status: "empty", profileId: profile.id,
      tenantId: profile.id, primaryItem: null, primaryVorgangId: null, tagesAnlass: null, items: [],
      emptyState: { kind: "gap", headline: "Kein neuer Tagesanlass — Stand in der Lage" }, versorgung: abrufe(73, 70) });
    row.payload.pruefung = B.pruefeInhalt(row.payload.briefing, row.payload.lage, row.payload.lageAnsicht);
    bindeTeststand(f);
    const zeit = new Date(now.getTime() + 4 * 3600000);
    const vorher = (await f.read({ now: zeit })).briefing;
    const neu = clone(row.payload.briefing);
    neu.currentHelmutState.versorgung = abrufe(77, 74);
    neu.currentRadarState.articles = [];
    const duenneLage = { ...f.lageAnsicht, vorgaenge: f.lageAnsicht.vorgaenge.slice(0, 1) };
    f.storage.saveRenderedBriefingV3 = async entry => { f.rows.set(entry.id, clone(entry)); return { saved: true }; };
    const result = await require("../lib/helmut/paket-nachzug").nachziehen({
      jetztMs: Date.now(), now: () => zeit, storage: f.storage, ladeProfile: async () => [profile],
      quellenBis: require("../lib/helmut/quellen-tagesbetrieb").zeiten(zeit.getTime()).redaktionsschluss,
      deps: { isActiveMandate: () => true }, buildBriefing: async () => neu, buildLage: async () => duenneLage
    });
    const nachher = (await f.read({ now: zeit })).briefing;
    A.equal(result.teilstandVeroeffentlicht, 1);
    A.equal(nachher.currentHelmutState.versorgung.abrufabdeckung.geliefert, 77);
    A.equal(nachher.paketStatus.vollstaendig, false);
    A.deepEqual(nachher.currentRadarState, vorher.currentRadarState);
    A.deepEqual(nachher.lageBriefing.vorgaenge, vorher.lageBriefing.vorgaenge);
    A.deepEqual(nachher.items, vorher.items);
  });
  await test("Nachzug quittiert kein Paket mit aktuell gesperrter Quelle", async () => {
    const f = await state({ partial: true });
    const heldUrl = "https://example.invalid/held";
    const zeit = new Date(now.getTime() + 60000);
    process.env[P.ENV] = JSON.stringify({ version: 1, holds: [{ publicationUrl: heldUrl,
      reason: "unresolved-event-relation", review: { id: "synthetic", receiptSHA256: "a".repeat(64),
        koSHA256: "b".repeat(64), sourceSHA256: "c".repeat(64) } }] });
    try {
      const alt = f.rows.get(f.row.id);
      alt.payload.briefing.publicationEligibilityPolicy = P.publicInfo();
      bindeTeststand(f);
      f.storage.getPublicationSourceIdentities = async deps => Object.fromEntries(deps.map(d => [d.id,
        d.id === "ko-synth-3" ? [{ url: heldUrl }] : []]));
      const neu = clone(alt.payload.briefing);
      neu.currentHelmutState.versorgung = { version: 1, zustand: "kein-bekannter-rueckstand" };
      neu.tagespaketGrundlage.push({ id: "ko-synth-3", vorgang_id: "vg-synth-3" });
      neu.currentRadarState.articles.push({ vorgangId: "vg-synth-3", title: "Neuer gesperrter Radarhinweis" });
      await B.materialisiere({ profile, userId: profile.id, now: zeit, briefing: neu,
        lageAnsicht: f.lageAnsicht, storage: f.storage });
      let quittiert = false;
      f.storage.saveRenderedBriefingV3 = async entry => {
        quittiert = true; f.rows.set(entry.id, clone(entry)); return { saved: true };
      };
      const nachzug = await require("../lib/helmut/paket-nachzug").nachziehen({
        jetztMs: Date.now(), now: () => new Date(zeit.getTime() + 2000), storage: f.storage,
        ladeProfile: async () => [profile], deps: { isActiveMandate: () => true },
        buildBriefing: () => A.fail("Das neue Paket ist bereits gespeichert")
      });
      A.equal(nachzug.aufgewertet, 0);
      A.equal(quittiert, false);
      const kunde = (await f.read({ now: new Date(zeit.getTime() + 2000) })).briefing;
      A.equal(kunde.available, true);
      A.equal(kunde.gespeicherterNachweis.inhaltHash, alt.payload.inhaltHash);
    } finally { delete process.env[P.ENV]; }
  });
  await test("Ein beständiger Paketanker bleibt sichtbar und erhält nach einer Quellenlücke erneut Erfolg", async () => {
    const f = await state();
    const ABeleg = require("../lib/helmut/briefing-ausgabebeleg");
    const id = L.laufId(profile.id, day), paket = clone(f.row);
    const ausgabeBeleg = ABeleg.ausPaket(paket, 2);
    const offen = { version: 1, zustand: "offen", informationsluecken: ["Testbereich"] };
    const gedeckt = { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] };
    let schreibt = 0;
    f.rows.delete(id);
    f.storage.saveRenderedBriefingV3 = (entry, opts) => S.saveRenderedBriefingV3(entry, {
      ...opts, bereit: true, lese: f.storage.getRenderedBriefingV3,
      request: async (url, options) => {
        const vorher = f.rows.get(id);
        const filter = new URL(url, "https://local.invalid").searchParams;
        A.equal(filter.get("generated_at"), vorher ? `eq.${vorher.generated_at}` : null);
        A.equal(options.method, vorher ? "PATCH" : "POST");
        const zeile = { ...vorher, ...JSON.parse(options.body) };
        f.rows.set(id, zeile);
        schreibt += 1;
        return [clone(zeile)];
      }
    });
    let zeit = new Date(now.getTime() + 60000);
    const quittiere = (status, versorgung) => L.schreibeQuittung(f.storage, L.quittung({
      tenantId: profile.id, berlinTag: day, status, erzeugtAm: zeit, ausgabeBeleg,
      signatur: L.inhaltsSignatur(paket.payload.briefing), fensterStart: day + "T00:00:00Z"
    }), { erwarteteMorgenquittung: L.ausZeile(f.rows.get(id), { tenantId: profile.id, tagKey: day }),
      aktuelleVersorgung: versorgung });
    const ohneQuittung = (await f.read({ now: zeit })).briefing;
    A.equal(ohneQuittung.paketStatus.vollstaendig, false);
    A.ok(ohneQuittung.lageBriefing.vorgaenge.length);
    let versorgung = offen;
    const quellenBis = require("../lib/helmut/quellen-tagesbetrieb").zeiten(zeit.getTime()).redaktionsschluss;
    const opts = { now: () => zeit, storage: f.storage, ladeProfile: async () => [profile], quellenBis,
      deps: { isActiveMandate: () => true, leseVersorgung: async optionen => {
        A.deepEqual(optionen, { mandat: profile.id, profil: profile, jetztMs: zeit.getTime(), quellenBis, nachlieferungen: true });
        return versorgung;
      } }, buildBriefing: () => A.fail("Das geprüfte Paket ist vorhanden"), buildLage: () => A.fail("Die geprüfte Lage ist vorhanden") };
    const nachzug = require("../lib/helmut/paket-nachzug");
    A.equal((await nachzug.nachziehen(opts)).teilstandVeroeffentlicht, 1);
    const vorher = (await f.read({ now: zeit })).briefing;
    A.equal(vorher.paketStatus.vollstaendig, false);
    A.ok(vorher.currentHelmutState.tagesAnlass);
    A.ok(vorher.lageBriefing.vorgaenge.length);

    zeit = new Date(now.getTime() + 120000);
    A.equal((await quittiere(L.STATUS_ERFOLG)).verifiziert, false);
    A.equal((await nachzug.nachziehen(opts)).gruende["quellenversorgung-nicht-bestaetigt"], 1);
    A.equal(schreibt, 1);

    versorgung = gedeckt;
    A.equal((await nachzug.nachziehen(opts)).aufgewertet, 1);
    const nachher = (await f.read({ now: zeit })).briefing;
    A.equal(nachher.paketStatus.vollstaendig, true);
    A.deepEqual(nachher.currentHelmutState.tagesAnlass, vorher.currentHelmutState.tagesAnlass);
    A.deepEqual(nachher.lageBriefing.vorgaenge, vorher.lageBriefing.vorgaenge);
    A.deepEqual(nachher.currentRadarState, vorher.currentRadarState);
    A.deepEqual(f.rows.get(id).payload.ausgabeBeleg, ausgabeBeleg);
    A.equal((await nachzug.nachziehen(opts)).uebersprungen, 1);
    A.equal(schreibt, 2);

    zeit = new Date(now.getTime() + 180000);
    A.equal((await quittiere(L.STATUS_INCOMPLETE, gedeckt)).verifiziert, false);
    A.equal((await quittiere(L.STATUS_INCOMPLETE, offen)).verifiziert, true);
    const erneutTeilweise = (await f.read({ now: zeit })).briefing;
    A.equal(erneutTeilweise.paketStatus.vollstaendig, false);
    A.deepEqual(erneutTeilweise.lageBriefing.vorgaenge, vorher.lageBriefing.vorgaenge);
    A.deepEqual(f.rows.get(f.row.id), paket);
  });
  await test("Quittungs-CAS schuetzt den seit der Nachzugspruefung publizierten Zwischenstand", async () => {
    const f = await state({ partial: true });
    const id = L.laufId(profile.id, day), alt = clone(f.rows.get(id));
    const ABeleg = require("../lib/helmut/briefing-ausgabebeleg");
    const naechster = async (ms, anzahl) => {
      const zeit = new Date(now.getTime() + ms);
      const briefing = clone(f.briefing);
      briefing.currentHelmutState.versorgung.abrufabdeckung = { geplant: 3, geliefert: anzahl, bestaetigt: 1 };
      await B.materialisiere({ profile, userId: profile.id, now: zeit, briefing,
        lageAnsicht: f.lageAnsicht, storage: f.storage });
      const row = f.rows.get(f.row.id);
      return L.quittung({ ...alt.payload, erzeugtAm: zeit, signatur: L.inhaltsSignatur(row.payload.briefing),
        ausgabeBeleg: ABeleg.ausPaket(row, 2) });
    };
    const zwischen = await naechster(60000, 2);
    f.rows.set(id, { ...alt, generated_at: zwischen.erzeugtAm, payload: zwischen });
    const neu = await naechster(120000, 3);
    const ergebnis = await S.saveRenderedBriefingV3({ ...alt, generated_at: neu.erzeugtAm, payload: neu }, {
      bereit: true, lese: f.storage.getRenderedBriefingV3,
      erwarteteMorgenquittung: L.ausZeile(alt, { tenantId: profile.id, tagKey: day }),
      request: () => A.fail("Ein alter Vergleich darf den aktuellen Stand nicht ersetzen")
    });
    A.equal(ergebnis.error, "morgenquittung-vorstand-geaendert");
    A.deepEqual(f.rows.get(id).payload, zwischen);
  });
  await test("Auslieferung liest die Tageszeile ohne Vorgaengerkette, wenn die Quittung exakt gebunden ist", async () => {
    const f = await state(), roh = f.storage.getRenderedBriefingV3, aufrufe = [];
    f.rows.get(f.row.id).payload.vorherigerStand = { id: "kette-nicht-noetig", payload: { riesig: "x".repeat(1000) } };
    f.rows.get(L.laufId(profile.id, day)).payload = L.quittung({ tenantId: profile.id, berlinTag: day, erzeugtAm: now,
      status: L.STATUS_ERFOLG, ausgabeBeleg: require("../lib/helmut/briefing-ausgabebeleg").ausPaket(f.rows.get(f.row.id), 2),
      fensterStart: day + "T00:00:00Z" });
    f.storage.getRenderedBriefingV3 = async (id, slot, tag, opts = {}) => {
      aufrufe.push({ slot, ohneKette: opts.ohneKette === true });
      const zeile = await roh(id, slot, tag, opts);
      if (!zeile || opts.ohneKette !== true || slot !== B.SLOT) return zeile;
      const { vorherigerStand, ...payload } = zeile.payload;
      const duenn = { ...zeile, payload }; Object.defineProperty(duenn, "ohneKette", { value: true, enumerable: false });
      return duenn;
    };
    const r = await f.read();
    A.equal(r.briefing.paketStatus.quittungGebunden, true); A.equal(r.briefing.paketStatus.vollstaendig, true);
    A.deepEqual(r.briefing.lageBriefing.vorgaenge, f.lageAnsicht.vorgaenge);
    A.deepEqual(aufrufe.filter(a => a.slot === B.SLOT), [{ slot: B.SLOT, ohneKette: true }]);
  });
  await test("Ein neuerer Gegenbeleg entzieht dem quittierten Vorgänger seine Bürogrundlage", async () => {
    const f = await state();
    const first = f.rows.get(f.row.id);
    first.payload.briefing.engine = "v3";
    first.payload.briefing.sachbelegVersion = 1;
    const item = first.payload.briefing.items[0];
    item.knowledgeObjectId = "ko-synth-1";
    item.decision = "Beobachten";
    item.buero = { version: 2, url: item.sources[0].url, text: "Der Ausschuss hat den Antrag zur Verkehrspolitik beraten.",
      grund: "Die Beratungsunterlagen geben Anlass zur Vorbereitung.", rang: null, gewicht: 75, ausschuesse: [] };
    bindeTeststand(f);
    const jetzt = new Date(now.getTime() + 2000);
    const { briefingsAusgabe } = require("../lib/helmut/briefing-sachbelege");
    const vor = await f.read({ now: jetzt });
    A.equal(briefingsAusgabe(vor.briefing, jetzt).officeTopics.length, 1);
    const next = clone(first);
    next.generated_at = new Date(now.getTime() + 1000).toISOString();
    next.payload.erzeugtAm = next.generated_at;
    next.payload.vorherigerStand = clone(first);
    next.payload.briefing.items[0].title = "Der Antrag wurde inzwischen zurückgezogen";
    next.payload.briefing.items[0].buero = null;
    next.payload.quellenStand = D.quellenStand(next.payload);
    next.payload.inhaltHash = B.inhaltHash(next.payload);
    f.rows.set(next.id, next);
    const nach = await f.read({ now: jetzt });
    A.equal(nach.briefing.paketStatus.quittungGebunden, true);
    A.equal(nach.briefing.items[0].title, item.title);
    A.deepEqual(briefingsAusgabe(nach.briefing, jetzt).officeTopics || [], []);
  });
  await test("Phasenmessung liefert nur feste Namen und Millisekunden und aendert das Ergebnis nicht", async () => {
    const f = await state(), zeiten = [];
    const mit = await f.read({ zeiten }), ohne = await f.read();
    A(zeiten.length >= 5); A(zeiten.every(z => /^p-[a-z]+;dur=\d+$/.test(z)));
    A.deepEqual(mit.briefing.lageBriefing.vorgaenge, ohne.briefing.lageBriefing.vorgaenge);
    A.equal(mit.briefing.paketStatus.quittungGebunden, ohne.briefing.paketStatus.quittungGebunden);
  });
  await test("Ohne exakte Quittung wird die Kette nachgelesen und das Ergebnis bleibt gebunden", async () => {
    const f = await state(), roh = f.storage.getRenderedBriefingV3, aufrufe = [];
    f.storage.getRenderedBriefingV3 = async (id, slot, tag, opts = {}) => {
      aufrufe.push({ slot, ohneKette: opts.ohneKette === true });
      const zeile = await roh(id, slot, tag, opts);
      if (!zeile || opts.ohneKette !== true || slot !== B.SLOT) return zeile;
      const { vorherigerStand, ...payload } = zeile.payload;
      const duenn = { ...zeile, payload }; Object.defineProperty(duenn, "ohneKette", { value: true, enumerable: false });
      return duenn;
    };
    const r = await f.read();
    A.equal(r.briefing.paketStatus.quittungGebunden, true);
    A.deepEqual(aufrufe.filter(a => a.slot === B.SLOT), [{ slot: B.SLOT, ohneKette: true }, { slot: B.SLOT, ohneKette: false }]);
  });
  await test("Nur-Anlage der Tageswarteschlange ueberschreibt auch bei parallelem Erstinsert nichts", async () => {
    const f = await state({ partial: true }), before = clone(f.row);
    const input = { profile, userId: profile.id, now: new Date(now.getTime() + 1000),
      briefing: { ...f.briefing, reason: "spaeterer Bau" }, lageAnsicht: f.lageAnsicht, storage: f.storage, nurAnlegen: true };
    let inserts = 0, get = f.storage.getRenderedBriefingV3;
    f.storage.insertRenderedBriefingV3 = async () => { inserts++; return { saved: false, reason: "existing-result" }; };
    f.storage.ergaenzeUnvollstaendigesBriefing = async () => A.fail("keine Queue-Ersetzung");
    A.equal((await B.materialisiere(input)).bereitsVorhanden, true);
    A.equal(inserts, 0);
    let erstesPaketLesen = true;
    f.storage.getRenderedBriefingV3 = (owner, slot, dayKey) => {
      if (slot === B.SLOT && erstesPaketLesen) { erstesPaketLesen = false; return null; }
      return get(owner, slot, dayKey);
    };
    A.equal((await B.materialisiere(input)).bereitsVorhanden, true);
    A.equal(inserts, 1);
    A.deepEqual(f.rows.get(before.id), before);
  });
  await test("Berliner Tag wechselt schon vor dem UTC-Tag; alte Pakete werden nicht umetikettiert", async () => {
    const f = await state();
    const r = await f.read({ now: new Date(day + "T23:30:00Z") });
    A.equal(r.briefing.paketStatus.tag, "2026-09-14"); A.equal(r.briefing.available, false);
    A(f.reads.slice(0, 3).every(r => r[2] === "2026-09-14"));
    // Das Altpaket wird nicht umetikettiert: nur die Lage, ausdruecklich als Vortagsstand mit seinem echten Tag.
    A.equal(r.briefing.lageBriefing.vomVortag.tag, day); A.equal(r.briefing.reason, "tagespaket-fehlt");
  });
  await test("Fremde Zeile, geaendertes Profil und manipulierte Quellen werden geschlossen abgewiesen", async () => {
    for (const change of [f => { f.rows.get(f.row.id).user_id = "foreign"; },
      f => { f.rows.get(f.row.id).payload.lageAnsicht.vorgaenge[0].sources[0].url = "https://example.invalid/foreign"; },
      f => { f.rows.get(f.row.id).payload.quellenStand.lageQuellenHash = "f".repeat(64); }]) {
      const f = await state(); change(f); const r = await f.read(); A.equal(r.briefing.available, false);
      A.equal(r.briefing.reason, "tagespaket-nicht-bestaetigt");
    }
    const f = await state();
    A.equal((await f.read({ profile: { ...profile, focusTopics: ["anderes Thema"] } })).briefing.available, false);
    await A.rejects(f.read({ userId: "foreign" }), /profil-abweichend/);
  });
  await test("Fremder Quittungsinhalt gibt keinen ungebundenen Ersatz frei", async () => {
    const f = await state(); f.rows.get(L.laufId(profile.id,day)).payload.ausgabeBeleg.briefingHash = "f".repeat(64);
    const r = await f.read(); A.equal(r.frischeKontext, null);
    A.equal(r.briefing.reason, "tagespaket-quittung-nicht-bestaetigt"); A.equal(r.briefing.available, false);
  });
  await test("Neue Quellensperre gilt sofort ohne Modell oder Ranglistenaufbau", async () => {
    const f = await state(); process.env.HELMUT_SOURCE_BLOCKLIST = "example.invalid";
    try { const r = await f.read(); A.equal(r.briefing.available, false);
      A.equal(r.briefing.reason, "tagespaket-quellenstand-nicht-bestaetigt"); A.equal(f.reads.length, 2);
      // Die App ersetzt ihren offenen Radar nur durch einen Stand des eigenen Mandats.
      A.equal(r.briefing.paketStatus.zurueckgezogen, true);
      A.equal(r.briefing.currentRadarState.profileId, profile.id); }
    finally { delete process.env.HELMUT_SOURCE_BLOCKLIST; }
  });
  await test("Aktive Publikationssperre prueft neue Quellenverknuepfungen der gespeicherten IDs", async () => {
    const f = await state();
    process.env[P.ENV] = JSON.stringify({ version: 1, holds: [{ publicationUrl: "https://example.invalid/held",
      reason: "unresolved-event-relation", review: { id: "synthetic", receiptSHA256: "a".repeat(64),
        koSHA256: "b".repeat(64), sourceSHA256: "c".repeat(64) } }] });
    try {
      const row = f.rows.get(f.row.id); row.payload.briefing.publicationEligibilityPolicy = P.publicInfo();
      bindeTeststand(f);
      let identityReads = 0;
      f.storage.getPublicationSourceIdentities = async deps => { identityReads++;
        A.deepEqual(deps.map(d => d.id), ["ko-synth-1","ko-synth-2"]);
        return { "ko-synth-1": [{ url: "https://example.invalid/held" }], "ko-synth-2": [] }; };
      A.equal((await f.read()).briefing.available, false); A.equal(identityReads, 1);
      A.equal(f.reads.length, 2);
    } finally { delete process.env[P.ENV]; }
  });
  await test("Quellenschutzmanifest ist selbst an den Inhaltshash gebunden",async()=>{
    const f=await state(), row=f.rows.get(f.row.id);
    row.payload.quellenStand.sicherheitsHash="f".repeat(64);
    A.equal((await f.read()).briefing.reason,"tagespaket-nicht-bestaetigt");
  });
  await test("Neuer Profil- oder Quellenkontext bekommt keinen abgewiesenen alten Lagecache", async () => {
    for (const geaendert of ["profil", "quellen"]) {
      const f = await state(); f.rows.delete(f.row.id); f.rows.delete(L.laufId(profile.id, day));
      const aktuell = geaendert === "profil" ? { ...profile, focusTopics: ["Bildung"] } : profile;
      const ansicht = { ...clone(f.lageAnsicht), fromCache: false, pendingNarrative: true,
        paragraphs: [], quellenBindung: undefined };
      await B.materialisiere({ profile: aktuell, userId: profile.id, now, briefing: f.briefing,
        lageAnsicht: ansicht, storage: f.storage });
      const row = f.rows.get(f.row.id), out = await f.read({ profile: aktuell });
      A.equal(row.payload.profilHash, B.profilHash(aktuell)); A.equal(row.payload.lage, null);
      A.deepEqual(out.briefing.lageBriefing.paragraphs, []);
      A.deepEqual(out.briefing.lageBriefing.vorgaenge, f.lageAnsicht.vorgaenge);
      A.equal(out.briefing.paketStatus.zustand, "teilweise");
      A.deepEqual(out.briefing.currentRadarState, f.briefing.currentRadarState);
    }
  });
  await test("Ausgetauschter Rohcache nach cacheOnly-Pruefung wird nicht neu gebunden", async () => {
    const f = await state(); A.ok(f.row.payload.lage, "Exakt gebundener aktueller Cache bleibt zulaessig"); f.rows.delete(f.row.id);
    f.rows.get(`bf-${profile.id}-lage-${day}`).payload.koSetHash = "e".repeat(32);
    await B.materialisiere({ profile, userId: profile.id, now, briefing: f.briefing,
      lageAnsicht: f.lageAnsicht, storage: f.storage });
    A.equal(f.rows.get(f.row.id).payload.lage, null);
    A.deepEqual((await f.read()).briefing.lageBriefing.vorgaenge, f.lageAnsicht.vorgaenge);
  });
  await test("Echter cacheOnly-Lagebauer bindet alle bereits geladenen Karten-KOs", async () => {
    const lage = require("../lib/helmut/lage"), safety = require("../lib/helmut/sourceSafety"), ai = require("../lib/helmut/ai");
    const names = ["v3StoreReady", "listKnowledgeObjects", "listMatchingResults", "listAktuelleLageQuellen",
      "getSourcesForVorgang", "getRenderedBriefingV3"], old = Object.fromEntries(names.map(k => [k, S[k]]));
    const oldSafety = safety.guardKnowledgeObject, oldAi = ai.generateLageBriefing;
    const kos = [1,2].map(i => ({ id: `ko-karten-${i}`, vorgang_id: `vg-karten-${i}`, status: "update", understanding_status: "complete",
      headline: "Rentenberatung " + i, was_ist_passiert: "Ein Vorschlag zur Rente wird beraten.", warum_wichtig: "Rentenrecht.",
      display_title: "Rentenberatung " + i, display_summary: "Ein Vorschlag zur Rente wird beraten.",
      why_relevant: "Rente im Ausschuss.", recommendation: "Beratung verfolgen.",
      best_source_url: `https://example.invalid/rente/${i}`, updated_at: new Date().toISOString() }));
    S.v3StoreReady = () => true; S.listKnowledgeObjects = async () => kos;
    S.listMatchingResults = async () => [];
    S.getSourcesForVorgang = async id => [{ id: "rd-" + id, url: `https://example.invalid/rente/${id.endsWith("1") ? 1 : 2}`,
      source_name: "Synthetische Quelle", source_type: "official", title: "Vorschlag zur Rente",
      summary: "Ein synthetischer Vorschlag zur Rente wird im zustaendigen parlamentarischen Ausschuss beraten. Die Beratung betrifft die Ausgestaltung der Rentenversicherung und die naechsten Verfahrensschritte.",
      published_at: new Date(Date.now() - 3600000).toISOString() }];
    S.listAktuelleLageQuellen = require("./fixtures/lage-quellenmetadaten")(kos, id => S.getSourcesForVorgang(id));
    S.getRenderedBriefingV3 = async () => null;
    safety.guardKnowledgeObject = () => ({ status: "ok" });
    ai.generateLageBriefing = async () => { throw Error("Kein Modell im cacheOnly-Lagebauer"); };
    try {
      const result = await lage.buildLageBriefing({ id: profile.id, committees: ["Arbeit und Soziales"], focusTopics: ["Rente"] },
        { politicianId: profile.id, cacheOnly: true });
      A.equal(result.pendingNarrative, true, JSON.stringify(result)); A.equal(result.vorgaenge.length,2);
      A.deepEqual(result.tagespaketGrundlage, kos.map(k => ({ id: k.id, vorgang_id: k.vorgang_id })));
      const read = S.getSourcesForVorgang;
      S.getSourcesForVorgang = async id => (await read(id)).map(doc => ({ ...doc, published_at: null }));
      const ohneText = await lage.buildLageBriefing({ id: profile.id, committees: ["Arbeit und Soziales"], focusTopics: ["Rente"] },
        { politicianId: profile.id, cacheOnly: true });
      A.equal(ohneText.reason,"no-current-sources"); A.equal(ohneText.vorgaenge.length,2);
      A.deepEqual(ohneText.tagespaketGrundlage, result.tagespaketGrundlage);
    } finally { Object.assign(S, old); safety.guardKnowledgeObject = oldSafety; ai.generateLageBriefing = oldAi; }
  });
  await test("Lage-only-Karten behalten ihre Quellenbindung bei unbeteiligter Publikationssperre", async () => {
    const f = await state(); f.rows.delete(f.row.id); f.rows.delete(L.laufId(profile.id, day));
    process.env[P.ENV] = JSON.stringify({ version: 1, holds: [{ publicationUrl: "https://example.invalid/unbeteiligt",
      reason: "unresolved-event-relation", review: { id: "synthetic", receiptSHA256: "a".repeat(64),
        koSHA256: "b".repeat(64), sourceSHA256: "c".repeat(64) } }] });
    try {
      f.briefing.publicationEligibilityPolicy = P.publicInfo();
      f.briefing.items = f.briefing.items.slice(0,1);
      f.briefing.tagespaketGrundlage = [{ id: "ko-synth-1", vorgang_id: "vg-synth-1" }];
      f.lageAnsicht.tagespaketGrundlage = [1,2].map(i => ({ id: `ko-synth-${i}`, vorgang_id: `vg-synth-${i}` }));
      await B.materialisiere({ profile, userId: profile.id, now, briefing: f.briefing,
        lageAnsicht: f.lageAnsicht, storage: f.storage });
      let reads = 0;
      f.storage.getPublicationSourceIdentities = async deps => {
        reads++; A.deepEqual(deps.map(d => d.id), ["ko-synth-1", "ko-synth-2"]);
        return { "ko-synth-1": [{ url: "https://example.invalid/dokument/1" }],
          "ko-synth-2": [{ url: "https://example.invalid/dokument/2" }] };
      };
      const result = await f.read(); A.equal(result.briefing.available, true); A.equal(reads,1);
      A.deepEqual(result.briefing.lageBriefing.vorgaenge, f.lageAnsicht.vorgaenge);
      f.storage.getPublicationSourceIdentities = async () => ({ "ko-synth-1": [],
        "ko-synth-2": [{ url: "https://example.invalid/unbeteiligt" }] });
      const gesperrt = await f.read();
      A.equal(gesperrt.briefing.reason, "tagespaket-quellenstand-nicht-bestaetigt");
      A.equal(gesperrt.briefing.paketStatus.zurueckgezogen, true);
      // Ein nicht lesbarer Quellenbestand ist kein Rueckzug. Echter Leser, nur der Abruf scheitert.
      f.storage.getPublicationSourceIdentities = deps => require("../lib/helmut/storage")
        .getPublicationSourceIdentities(deps, { request: async () => { throw Error("Zeitgrenze"); } });
      const unlesbar = await f.read();
      A.equal(unlesbar.briefing.reason, "tagespaket-quellenstand-nicht-bestaetigt");
      A.equal(unlesbar.briefing.paketStatus.zurueckgezogen, undefined);
    } finally { delete process.env[P.ENV]; }
  });
  await test("Echter HTTP-Einstieg liefert denselben Paketstand fuer App, Briefing und Lage", async () => {
    const f = await state(), accounts = require("../lib/helmut/accounts");
    process.env.HELMUT_AUTH_MODE = "accounts";
    accounts.resolveSession = async () => ({ user: { id: "synthetic-user", role: "abgeordneter", politicianId: profile.id } });
    accounts.recordUserActivity = async () => {};
    S.getProfile = async id => { A.equal(id, profile.id); return clone(profile); };
    S.getTasks = S.getUserNotes = async () => [];
    const restBriefingLesen = S.getRenderedBriefingV3;
    S.getRenderedBriefingV3 = f.storage.getRenderedBriefingV3;
    const rechteLesen = S.listKnowledgeObjectsByIds, rechtestand = require("./fixtures/paket-rechtestand");
    S.listKnowledgeObjectsByIds = rechtestand;
    let forbidden = 0;
    const fail = async () => { forbidden++; throw Error("Korpus/Modell/Schreibpfad im Appstart"); };
    S.listKnowledgeObjects = S.getLatestCompleteKnowledgeObjectAt = S.getSourcesForVorgang = fail;
    S.insertRenderedBriefingV3 = S.saveRenderedBriefingV3 = fail;
    let lesezeit = now;
    const original = D.lese; D.lese = args => original({ ...args, now: lesezeit });
    const handler = require("../server");
    let csrf = "";
    async function get(url, cookie = "helmut_session=synthetic") {
      return new Promise((resolve, reject) => {
        const response = { headersSent: false, setHeader() {}, writeHead(status) { this.status = status; this.headersSent = true; },
          end(body) { resolve({ status: this.status || 200, body: JSON.parse(body) }); } };
        Promise.resolve(handler({ method: "GET", url, headers: { host: "localhost", cookie, "x-csrf-token": csrf } }, response)).catch(reject);
      });
    }
    try {
      csrf = (await get("/api/security/csrf")).body.token;
      const app = await get("/api/app/start?politicianId=foreign"), brief = await get("/api/briefing/latest"), lage = await get("/api/lage/briefing");
      A.equal(app.status, 200); A.equal(app.body.profile.id, profile.id);
      A.deepEqual(app.body.briefing.lageBriefing.vorgaenge, f.lageAnsicht.vorgaenge);
      A.deepEqual(app.body.briefing.currentRadarState, f.briefing.currentRadarState);
      A.equal(app.body.briefing.gespeicherterNachweis.inhaltHash, brief.body.gespeicherterNachweis.inhaltHash);
      A.equal(lage.status, 200, JSON.stringify(lage.body));
      A.deepEqual(lage.body.vorgaenge, f.lageAnsicht.vorgaenge);

      const { payload } = f.rows.get(f.row.id);
      Object.assign(payload.lage.qualitaet, { datumZurueckgehalten: 1, absaetze: 2, paarvergleichVersion: 1, geprueftePaare: 1 });
      payload.lageAnsicht = B.lageAusgabe(payload.lage);
      payload.pruefung = B.pruefeInhalt(payload.briefing, payload.lage, payload.lageAnsicht);
      bindeTeststand(f);
      const datumsteilstand = (await get("/api/briefing/latest")).body;
      A.equal(datumsteilstand.paketStatus.quittungGebunden, true);
      A.equal(datumsteilstand.paketStatus.vollstaendig, false);
      A(datumsteilstand.paketStatus.fehler.includes("lage-teilstand"));
      const sichtbareBelege = absaetze => absaetze.map(p => ({ text: p.text, vorgangIds: p.vorgangIds,
        quellen: p.sources.map(q => [q.quelleId, q.url]) }));
      A.deepEqual(sichtbareBelege(datumsteilstand.lageBriefing.paragraphs), sichtbareBelege(f.lageAnsicht.paragraphs));
      A.equal(datumsteilstand.lageBriefing.qualitaet.datumZurueckgehalten, 1);

      payload.lage.qualitaet.datumZurueckgehalten = 2;
      bindeTeststand(f);
      const ungueltig = (await get("/api/briefing/latest")).body.lageBriefing;
      A.equal(ungueltig.pendingNarrative, true);
      A.deepEqual(ungueltig.paragraphs, []);
      A.deepEqual(ungueltig.vorgaenge, []);
      A.equal((await get("/api/app/start", "")).status, 401); A.equal(forbidden, 0);

      // Dieselbe Kundenroute mit echten Storage-Lesern. Nur PostgREST ist ersetzt.
      const probe = await state(), paket = probe.row.payload.briefing;
      paket.sachbelegVersion = 1;
      paket.items[0].title = "Belegte synthetische Beratung";
      bindeTeststand(probe);
      const vorher = clone([...probe.rows]);
      const env = { SUPABASE_URL: "https://example.invalid", SUPABASE_SERVICE_ROLE_KEY: "synthetisch", HELMUT_V3_STORE: "1" };
      const altEnv = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
      const altFetch = globalThis.fetch;
      let paketAusfall = false, ausgespielte503 = 0;
      const render = require("./lib/briefing-ansichten");
      const alsKunde = antwort => render(antwort.body, lesezeit.toISOString(), profile).html.briefing;
      try {
        Object.assign(process.env, env);
        S.getRenderedBriefingV3 = restBriefingLesen; S.listKnowledgeObjectsByIds = rechteLesen;
        globalThis.fetch = async (input, options) => {
          const u = new URL(input);
          A.equal(u.origin, env.SUPABASE_URL);
          A.equal(options.method || "GET", "GET");
          if (u.pathname === "/rest/v1/raw_documents") return Response.json([]);
          if (u.pathname === "/rest/v1/knowledge_objects")
            return Response.json(await rechtestand(u.searchParams.get("id").slice(4, -1).split(",").map(id => JSON.parse(id))));
          A.ok(["/rest/v1/briefings", "/rest/v1/helmut_briefing_kurzzeilen"].includes(u.pathname), u.pathname);
          A.equal(u.searchParams.get("user_id"), "eq." + profile.id);
          const id = u.searchParams.get("id").slice(3);
          if (paketAusfall && id === probe.row.id) {
            ausgespielte503++;
            return Response.json({ code: "PGRST002", message: "synthetisch nicht erreichbar" }, { status: 503 });
          }
          return Response.json(probe.rows.has(id) ? [probe.rows.get(id)] : []);
        };
        const leseNormal = () => get("/api/briefing/latest");
        const aktuell = await leseNormal();
        A.equal(aktuell.status, 200);
        A.equal(aktuell.body.paketStatus.quittungGebunden, true);
        A.equal(aktuell.body.gespeicherterNachweis.inhaltHash, probe.row.payload.inhaltHash);
        A.match(alsKunde(aktuell), /Stand: heute, 14:00 Uhr/);
        paketAusfall = true;
        const ausfall = await leseNormal();
        A.equal(ausgespielte503, 5, "POSTgREST-503 muss genau beim Kunden-Paketread ankommen: ein Versuch, vier begrenzte Wiederholungen");
        A.equal(ausfall.body.available, false);
        A.equal(ausfall.body.reason, "tagespaket-nicht-bestaetigt");
        A.equal(ausfall.body.generatedAt, null);
        A.equal(ausfall.body.paketStatus.vollstaendig, false);
        A.equal(ausfall.body.gespeicherterNachweis, undefined);
        A.deepEqual(ausfall.body.items, []);
        A.doesNotMatch(alsKunde(ausfall), /Stand: heute|nichts Neues|keine neuen (?:Vorgänge|Meldungen)|ruhiger Tag/i);
        paketAusfall = false;
        const erholt = await leseNormal();
        A.equal(erholt.status, 200);
        A.equal(erholt.body.paketStatus.quittungGebunden, true);
        A.deepEqual(erholt.body.gespeicherterNachweis, aktuell.body.gespeicherterNachweis);
        A.deepEqual(erholt.body.items, aktuell.body.items);
        A.equal(alsKunde(erholt), alsKunde(aktuell));

        lesezeit = new Date(now.getTime() + 26 * 3600000);
        const gestern = await leseNormal();
        A.equal(gestern.body.reason, "tagespaket-fehlt");
        A.equal(gestern.body.available, false);
        A.equal(gestern.body.generatedAt, null);
        A.equal(gestern.body.vortagBriefing.erzeugtAm, probe.row.generated_at);
        A.match(alsKunde(gestern), /Stand: gestern, 14:00 Uhr/);
        A.match(alsKunde(gestern), /Belegte synthetische Beratung/);
        A.doesNotMatch(alsKunde(gestern), /Stand: heute|nichts Neues|keine neuen (?:Vorgänge|Meldungen)/i);
        lesezeit = new Date(now.getTime() + 74 * 3600000);
        const fehlt = await leseNormal();
        A.equal(fehlt.body.reason, "tagespaket-fehlt");
        A.equal(fehlt.body.vortagBriefing ?? null, null);
        A.deepEqual(fehlt.body.items, []);
        A.doesNotMatch(alsKunde(fehlt), /Stand: heute|Stand: gestern|Belegte synthetische Beratung|nichts Neues|keine neuen (?:Vorgänge|Meldungen)/i);
        A.deepEqual([...probe.rows], vorher);
        A.equal(forbidden, 0);
      } finally {
        globalThis.fetch = altFetch;
        S.getRenderedBriefingV3 = f.storage.getRenderedBriefingV3;
        for (const [key, wert] of Object.entries(altEnv)) {
          if (wert === undefined) delete process.env[key]; else process.env[key] = wert;
        }
      }
    } finally { D.lese = original; S.listKnowledgeObjectsByIds = rechteLesen; }
  });
  await test("Gespeicherte frische Fremdoption wird ohne Lage-, Quittungs-, Hash- oder Speicherverlust zurueckgehalten", async () => {
    const f = await state({ partial: true }), row = f.rows.get(f.row.id);
    row.payload.briefing.currentHelmutState = { profileId: profile.id, status: "fresh", qualityStatus: "partial",
      versorgung: { version: 1, zustand: "offen" }, generatedAt: now.toISOString(),
      primaryVorgangId: "vg-synth-1", primaryItem: { id: "vg-synth-1", title: "Fraktionsausschluss beantragt",
        sourceUrl: "https://example.invalid/dokument/1", sourceIds: ["rd-synth-1"], sourceCount: 1 }, items: [],
      recommendation: "Die Fraktion sollte transparente Verfahrenskommunikation sicherstellen.",
      whyItMatters: "Neue Quellen im aktuellen Briefingfenster.", urgency: "hoch", riskOfNoAction: "Unbelegter persoenlicher Nachteil",
      riskSummary: "Alte Risikobehauptung", riskLevel: "high", opportunitySummary: "Alte Chance", opportunityLevel: "high",
      recommendedCommunication: { communicationLine: "Unbelegte persoenliche Linie" }, actionItems: [{ title: "Unbelegter Auftrag" }],
      tagesAnlass: { art: "neue-quelle", documentIds: ["rd-synth-1"], text: "Neue Quellen im aktuellen Briefingfenster." } };
    bindeTeststand(f); const before = clone([...f.rows]), result = (await f.read()).briefing, h = result.currentHelmutState;
    A.equal(h.status, "empty"); A.equal(h.primaryItem, null); A.equal(h.recommendation, ""); A.equal(h.whyItMatters, "");
    A.equal(h.urgency, "unknown"); A.equal(h.riskOfNoAction, ""); A.equal(h.riskSummary, ""); A.equal(h.opportunitySummary, "");
    A.deepEqual(h.actionItems, []); A.equal(h.recommendedCommunication.communicationLine, "");
    A.equal(result.paketStatus.vollstaendig, false); A(result.paketStatus.fehler.includes("briefing-handlungsbeleg-fehlt"));
    A.equal(result.paketStatus.quittungGebunden, true);
    A.deepEqual(result.items, row.payload.briefing.items); A.deepEqual([...f.rows], before);
    A.deepEqual(result.lageBriefing.paragraphs.map(p => p.text), f.lageAnsicht.paragraphs.map(p => p.text));
    A.equal(result.gespeicherterNachweis.inhaltHash, row.payload.inhaltHash); A.equal(f.reads.length, 2);
  });
  await test("Gespeicherter Originalauftrag ohne Frist bleibt fuer dasselbe Mandat sichtbar", async () => {
    const f = await state(), row = f.rows.get(f.row.id), C = require("../lib/helmut/briefingContract");
    const ko = { id: "ko-synth-2", vorgang_id: "vg-synth-2", headline: "Pflegereform: Nachbesserungen angekündigt",
      was_ist_passiert: "Bei der Beratung der Pflegereform wurden Nachbesserungen angekündigt.",
      status: "neu", understanding_status: "complete", zeitdruck: "keiner" };
    const doc = { id: "rd-synth-2", title: ko.headline, url: "https://example.invalid/dokument/2", published_at: day + "T05:00:00Z",
      summary: "Bei der Beratung der Pflegereform wurden Schwachstellen eingeräumt und Nachbesserungen für die weitere parlamentarische Arbeit angekündigt." };
    row.payload.briefing.currentHelmutState = C.buildCurrentHelmutState({ profile, now, kosById: { [ko.id]: ko },
      decisions: [{ knowledge_object_id: ko.id, decision: "Beobachten", score: 50 }], sourcesByVorgang: { [ko.vorgang_id]: [doc] } });
    A.equal(row.payload.briefing.currentHelmutState.tagesAnlass.art, "angekuendigter-schritt");
    bindeTeststand(f); const before = clone([...f.rows]), out = (await f.read()).briefing;
    A.equal(out.currentHelmutState.primaryVorgangId, ko.vorgang_id);
    A.equal(out.currentHelmutState.tagesAnlass.beleg.text, doc.summary);
    A(out.currentHelmutState.recommendation); A(out.currentHelmutState.tagesAnlass.profilbezug.belege.length);
    A.equal(out.paketStatus.quittungGebunden, true); A.deepEqual([...f.rows], before);
    const bestaetigt = clone(f.rows.get(f.row.id));
    for (const mutate of [h => h.primaryItem.sourceIds = ["fremde-quelle"],
      h => h.primaryItem.sourceUrl = "https://example.invalid/fremder-artikel",
      h => h.tagesAnlass.beleg.publishedAt = day + "T04:00:00Z"]) {
      f.rows.set(f.row.id, clone(bestaetigt)); mutate(f.rows.get(f.row.id).payload.briefing.currentHelmutState);
      bindeTeststand(f); const vorher = clone([...f.rows]), gesperrt = (await f.read()).briefing;
      A.equal(gesperrt.currentHelmutState.primaryItem, null);
      A.equal(gesperrt.currentHelmutState.recommendation, ""); A.deepEqual([...f.rows], vorher);
    }
  });
  await test("Gespeicherte Schlusszeit sperrt die Empfehlung exakt beim Ablauf", async () => {
    const f = await state(), row = f.rows.get(f.row.id), C = require("../lib/helmut/briefingContract");
    const text = `Die Einreichungsfrist für Stellungnahmen zur Pflegereform endet am ${day} um 14:30 Uhr beim Parlament.`;
    const ko = { id: "ko-synth-2", vorgang_id: "vg-synth-2", headline: "Stellungnahmen zur Pflegereform",
      was_ist_passiert: text, status: "neu", understanding_status: "complete", deadline: day };
    const doc = { id: "rd-synth-2", title: ko.headline, summary: text,
      url: "https://example.invalid/dokument/2", published_at: day + "T05:00:00Z" };
    row.payload.briefing.currentHelmutState = C.buildCurrentHelmutState({ profile, now, kosById: { [ko.id]: ko },
      decisions: [{ knowledge_object_id: ko.id, decision: "Beobachten", score: 50 }], sourcesByVorgang: { [ko.vorgang_id]: [doc] } });
    A.equal(row.payload.briefing.currentHelmutState.tagesAnlass.art, "heutige-frist");
    bindeTeststand(f); const before = clone([...f.rows]);
    const offen = (await f.read({ now: new Date(day + "T12:29:59.999Z") })).briefing;
    A.equal(offen.currentHelmutState.primaryVorgangId, ko.vorgang_id);
    const abgelaufen = (await f.read({ now: new Date(day + "T12:30:00Z") })).briefing;
    A.equal(abgelaufen.currentHelmutState.primaryItem, null);
    A.equal(abgelaufen.currentHelmutState.recommendation, "");
    A.equal(abgelaufen.paketStatus.quittungGebunden, true);
    A.deepEqual(abgelaufen.lageBriefing.paragraphs, offen.lageBriefing.paragraphs);
    A.deepEqual([...f.rows], before);
    // Altes Paket: ausgewählter Satz bestätigt nur den Tag, das weitere
    // Original desselben Vorgangs trägt die Uhrzeit.
    row.payload.briefing.currentHelmutState.tagesAnlass.beleg.text = text.replace(" um 14:30 Uhr", "");
    row.payload.briefing.items.find(i => i.vorgangId === ko.vorgang_id).sources.push({
      url: "https://example.invalid/dokument/amtliche-bekanntmachung", title: "Amtliche Fristbekanntmachung",
      summary: text, publishedAt: doc.published_at
    });
    bindeTeststand(f); const alterStand = clone([...f.rows]), spaet = (await f.read({ now: new Date(day + "T12:31:00Z") })).briefing;
    A.equal(spaet.currentHelmutState.primaryItem, null);
    A.equal(spaet.paketStatus.quittungGebunden, true);
    A.deepEqual([...f.rows], alterStand);
  });
  await test("Heutiger Beratungstermin bleibt im nativen Cache ein Verfahrensschritt und wird keine Abgabefrist", async () => {
    const f = await state(), row = f.rows.get(f.row.id), C = require("../lib/helmut/briefingContract");
    const text = `Die öffentliche Beratung zur Pflegereform findet am ${day} statt und endet nach den Stellungnahmen der Verbände.`;
    const ko = { id: "ko-synth-2", vorgang_id: "vg-synth-2", headline: "Beratung der Pflegereform",
      was_ist_passiert: text, status: "neu", understanding_status: "complete", zeitdruck: "keiner" };
    const doc = { id: "rd-synth-2", title: ko.headline, summary: text,
      url: "https://example.invalid/dokument/2", published_at: day + "T05:00:00Z" };
    const native = C.buildCurrentHelmutState({ profile, now, kosById: { [ko.id]: ko },
      decisions: [{ knowledge_object_id: ko.id, decision: "Beobachten", score: 50 }], sourcesByVorgang: { [ko.vorgang_id]: [doc] } });
    A.equal(native.tagesAnlass.art, "bevorstehender-schritt"); A.equal(native.tagesAnlass.termin, day);
    row.payload.briefing.currentHelmutState = native; bindeTeststand(f);
    const before = clone([...f.rows]), out = (await f.read()).briefing;
    A.equal(out.currentHelmutState.primaryVorgangId, ko.vorgang_id);
    A.equal(out.currentHelmutState.tagesAnlass.art, "bevorstehender-schritt");
    A.equal(out.currentHelmutState.tagesAnlass.beleg.text, text);
    A.equal(out.currentHelmutState.recommendation, native.recommendation);
    A.equal(out.paketStatus.quittungGebunden, true); A.deepEqual([...f.rows], before);
  });
  await test("Bestaetigte und offene Pflichtabrufabdeckung bleiben im leeren Zustand erhalten, fehlende bleibt aus", async () => {
    const C = require("../lib/helmut/briefingContract");
    const bestaetigt = C.buildCurrentHelmutState({ profile, now, versorgung: { version: 1,
      zustand: "kein-bekannter-rueckstand", pflichtAbrufabdeckung: { geplant: 2, bestaetigt: 2, unzulaessig: true } } });
    A.equal(bestaetigt.status, "empty");
    A.equal(bestaetigt.versorgung.version, 1);
    A.equal(bestaetigt.versorgung.zustand, "kein-bekannter-rueckstand");
    A.deepEqual(bestaetigt.versorgung.pflichtAbrufabdeckung, { geplant: 2, bestaetigt: 2 });
    A.equal(Object.keys(bestaetigt.versorgung.pflichtAbrufabdeckung).length, 2);
    const offen = C.buildCurrentHelmutState({ profile, now, versorgung: { version: 1, zustand: "offen",
      pflichtAbrufabdeckung: { geplant: 2, bestaetigt: 1 } } });
    A.equal(offen.status, "empty");
    A.equal(offen.emptyState.kind, "gap");
    A.deepEqual(offen.versorgung.pflichtAbrufabdeckung, { geplant: 2, bestaetigt: 1 });
    A.equal(Object.keys(offen.versorgung.pflichtAbrufabdeckung).length, 2);
    const ohne = C.buildCurrentHelmutState({ profile, now });
    A.equal(ohne.status, "empty");
    A.equal(ohne.versorgung, undefined);
    A.equal(C.buildCurrentHelmutState({ profile, now, versorgung: { version: 1, zustand: "offen" } })
      .versorgung?.pflichtAbrufabdeckung, undefined);
  });
  await test("Kategorien trennen Briefing, Lage und Quellen ohne eine Lücke zu verstecken", async () => {
    const k = require("../lib/helmut/tagespaket-auslieferung").paketKategorien;
    const basis = { briefingBestaetigt: true, lageBestaetigt: true, versorgung: { zustand: "offen" } };
    A.deepEqual(k({ ...basis, fehler: ["quellenversorgung-unvollstaendig"] }),
      { briefing: "vollstaendig", lage: "vollstaendig", quellen: "teilweise" });
    A.deepEqual(k({ ...basis, fehler: ["quellenversorgung-unvollstaendig", "lage-teilstand"] }),
      { briefing: "vollstaendig", lage: "teilweise", quellen: "teilweise" });
    A.equal(k({ ...basis, fehler: ["briefing-ohne-tagesanlass"] }).briefing, "teilweise");
    A.equal(k({ ...basis, fehler: [], briefingBestaetigt: false }).briefing, "teilweise");
    A.equal(k({ ...basis, fehler: [] }).quellen, "teilweise");
    A.equal(k({ ...basis, fehler: [], versorgung: { zustand: "kein-bekannter-rueckstand" } }).quellen, "vollstaendig");
  });
  await test("Briefing von gestern erreicht den Kunden mit Inhalt und eigenem Stand, nie als heutiges", async () => {
    const f = await state(), spaeter = new Date(now.getTime() + 26 * 3600 * 1000);
    f.row.payload.briefing.sachbelegVersion = 1;
    // Der ganze Weg bis zur Kundenansicht: Serverantwort, dann echter Renderer.
    f.row.payload.briefing.items = [{ id: "vg-gestern", vorgangId: "vg-gestern", title: "Synthetischer Vorgang von gestern", decision: "Beobachten",
      finalScore: 80, summary: "Belegter Sachstand.", whyItMatters: "Der Vorgang gehört zu Ihrem Schwerpunkt.",
      primarySource: { name: "Quelle", url: "https://example.invalid/dokument/1", linkType: "direct", publishedAt: day },
      sources: [{ name: "Quelle", url: "https://example.invalid/dokument/1", linkType: "direct", publishedAt: day }] }];
    bindeTeststand(f);
    const gelesen = await f.read({ now: spaeter });
    const antwort = require("../server").__prepareBriefingResponse(gelesen.briefing, { frischeKontext: gelesen.frischeKontext, compact: true });
    const kunde = require("./lib/briefing-ansichten")(antwort, spaeter.toISOString(), profile).html;
    A.match(kunde.briefing, /data-ui-stand[\s\S]*?Stand: gestern, \d{2}:\d{2} Uhr/); A.match(kunde.briefing, /Synthetischer Vorgang von gestern/);
    A.doesNotMatch(kunde.briefing, /Stand: heute|nicht verfügbar|teilweise|unvollständig/);
    A.match(kunde.briefing, /data-ui-vortag>Ihr Briefing für heute wird noch erstellt\./); A.match(kunde.briefing, /Ihre Vorgänge/);
    A.match(kunde.lage, /data-lage-stand>Stand: gestern/);
    // Messer des produktionsnahen Prüfstands: erkennt den reinen Stand und jede zurückgekehrte Lückenanzeige.
    const Q = require("./lib/quellenluecke"), kopf = { versorgung: { version: 1, zustand: "offen", informationsluecken: ["Landtag (Beispiel)"] } };
    A.equal(Q.quellenluecke(kopf), true); A.equal(Q.quellenluecke(null), false); A.equal(Q.quellenluecke(null, ["quellenversorgung-unvollstaendig"]), true);
    A.equal(Q.nurStandSichtbar(kunde.briefing, kopf), true);
    for (const zusatz of ["Landtag (Beispiel)", "<p>Teilfassung erstellt: heute</p>", "<p>1 Artikel konnte nicht ausgewertet werden.</p>"])
      A.equal(Q.nurStandSichtbar(kunde.briefing + zusatz, kopf), false, zusatz);
    A.equal(Q.nurStandSichtbar(kunde.briefing + "<p>Der Verfahrensverlauf ist nicht vollständig belegt.</p>", kopf), true, "amtlicher Hinweis zum Vorgang");
    A.equal(Q.nurStandSichtbar(kunde.briefing.replace("Stand: gestern", "gestern"), kopf), false);
    const ohne = require("./lib/briefing-ansichten")({ ...antwort, vortagBriefing: undefined }, spaeter.toISOString(), profile).html;
    A.doesNotMatch(ohne.briefing, /data-ui-stand|data-ui-vortag/); A.match(ohne.briefing, /Ihr Briefing für heute wird noch erstellt\./);
    A.match(ohne.lage, /data-lage-stand>Stand: gestern/);
  });
  console.log(`\n${n} PASS, 0 FAIL`);
})().catch(error => { console.error(error); process.exitCode = 1; });
