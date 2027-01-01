"use strict";

// Regression fuer die Profilbindung des Lage-Crons.
// Zwei synthetische Mandate teilen sich denselben Tagesplan. Mandat B hat einen
// offenen Pflichtpfad. Die profilgebundene Lesung fuer A bleibt sauber, die
// aggregierte Lesung (ohne `profil`) uebernimmt Bs Fehlversorgung als offene
// Pflichtabdeckung. Die echte Route /api/cron/lage-briefing muss die Versorgung
// profilgebunden lesen; der globale Betriebscheck (ohne Profil) bleibt unveraendert.
// Offline, isolierte Modul-Antworten ohne Datei-Store, kein Modell, kein Netz.
const A = require("node:assert/strict");
const http = require("node:http");
const { randomUUID } = require("node:crypto");

process.env.HELMUT_SOURCE_MODE = "off";
process.env.HELMUT_STORAGE_BACKEND = "local";
process.env.HELMUT_STORE_CACHE_MS = "0";
process.env.CRON_SECRET = "lage-cron-profilbindung-secret";
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.HELMUT_AUTH_MODE;
for (const f of ["HELMUT_SCALABLE_PIPELINE", "HELMUT_NARRATIV_QUEUE", "HELMUT_LLM_FAIRNESS",
  "HELMUT_QUELLEN_ARBEITSFENSTER"]) delete process.env[f];

const storage = require("../lib/helmut/storage");
const tenantContext = require("../lib/helmut/tenant-context");
const cronFairness = require("../lib/helmut/cron-fairness");
const lage = require("../lib/helmut/lage");
const V = require("../lib/helmut/quellen-versorgungsstand");
const SP = require("../lib/helmut/scalable-pipeline");
const Fq = require("../lib/helmut/quellen-faelligkeit");
const { hash } = require("../lib/helmut/briefing-speicher");
const { betriebstag, zeiten } = require("../lib/helmut/quellen-tagesbetrieb");
const { toCrawlerSource } = require("../lib/helmut/quellenarchitektur/source-mode");
const BT = require("../lib/helmut/quellen-bundestag-termine");

function baueWelt() {
  const now = Date.parse("2026-12-15T06:10:00Z");
  const tag = betriebstag(now).tag;
  const schnitt = zeiten(now).redaktionsschluss;
  const env = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on",
    HELMUT_NARRATIV_QUEUE: "on" };
  const profilA = { id: "profil-a", fullName: "Synthetisches Profil A", parliamentType: "Bundestag", profileActive: true };
  const profilB = { id: "profil-b", fullName: "Synthetisches Profil B", parliamentType: "Landtag",
    state: "Berlin", listenmandat: true, profileActive: true };
  const katalog = {
    packages: [
      { id: "pkg-bund-basis", key: "bund-basis", status: "active" },
      { id: "pkg-berlin-basis", key: "berlin-basis", status: "active" },
      { id: "pkg-regional-berlin", key: "regional-berlin", status: "active" }
    ], packagePaths: [], retrievalPaths: [], publishers: []
  };
  const jobs = [], rows = [], belege = [], analysen = [], projektionen = [];
  const auftragsBeleg = (row, ergebnis, zeit) => {
    const basis = { version: 1, bindung: Fq.quellbindung({ id: row.id, tenantId: row.tenant_id,
      firstDueAt: row.first_due_at, payload: row.payload }), bestaetigtAm: new Date(zeit).toISOString(), ergebnis };
    return { ...basis, belegHash: hash(basis) };
  };
  const pfad = (paketId, id, klassen, rolle = "official_primary", opts = {}) => {
    const entry = { id: `rp-${id}`, legacy_source_id: id, url: `https://${id}.example/feed`,
      method: "rss", publisher_id: `pub-${id}`, status: "healthy", activation_mode: "auto", ...opts,
      coverage_classes: klassen };
    katalog.retrievalPaths.push(entry);
    katalog.packagePaths.push({ retrieval_path_id: entry.id, package_id: paketId });
    katalog.publishers.push({ id: entry.publisher_id, evidence_role: rolle });
    return entry;
  };
  const abruf = (entry, { status = "erledigt", ergebnis = null } = {}) => {
    const faellig = schnitt - 3600000, gelesen = faellig + 60000;
    const quelle = entry.id === "rp-dip" ? { id: "dip", retrievalPathId: entry.id, crawlMethod: "dip", url: entry.url }
      : toCrawlerSource(entry);
    const job = { jobType: "source_fetch", idempotencyKey: `${entry.id}|${faellig}`,
      freshnessWindow: `${tag}T00Z`, dueAt: new Date(faellig).toISOString(), tenantId: null, priority: 40,
      payload: { quelle } };
    jobs.push(job);
    const row = { id: randomUUID(), idempotency_key: job.idempotencyKey, status,
      first_due_at: job.dueAt, finished_at: status === "erledigt" ? new Date(gelesen + 1000).toISOString() : null,
      tenant_id: null, payload: job.payload };
    rows.push(row);
    if (status === "erledigt") {
      const result = ergebnis || (entry.method === "structured_download"
        ? { art: "terminstand", standHash: "e".repeat(64), belegHash: "e".repeat(64) }
        : { art: "keine-funde", rohIds: [], analyse: [] });
      belege.push({ id: Fq.speicher({ storeId: "main" }).id(row.id), data: auftragsBeleg(row, result, gelesen) });
    }
    return { job, row };
  };
  const projektion = profil => {
    const job = { jobType: "mandate_projection", idempotencyKey: `projektion|${profil.id}`,
      freshnessWindow: `${tag}T00Z`, dueAt: new Date(schnitt - 30 * 60000).toISOString(),
      tenantId: profil.id, payload: { mandatsId: profil.id } };
    jobs.push(job);
    projektionen.push({ idempotency_key: job.idempotencyKey, tenant_id: profil.id,
      first_due_at: job.dueAt, freshness_window: job.freshnessWindow, status: "erledigt",
      finished_at: new Date(schnitt).toISOString(), payload: job.payload });
  };
  projektion(profilA); projektion(profilB);

  // Profil A: Bundestag, alle Pflichtbereiche sauber versorgt.
  abruf(pfad("pkg-bund-basis", "bundestag-nachrichten", ["parlament_bund"]));
  // Die Mitteilungen der Bundesregierung brauchen beide Wege, den RSS-Feed und die Textdatei.
  for (const { legacy_source_id, url, parser } of require("../lib/helmut/quellenarchitektur").buildFullModel().retrievalPaths
    .filter(p => /^rp-bundesregierung(-presse-govdata-rss)?$/.test(p.id)))
    abruf(pfad("pkg-bund-basis", legacy_source_id, ["regierung_bund"], "official_primary", { url, parser }));
  abruf(pfad("pkg-bund-basis", "dip", ["parlamentsdokumentation"], "official_primary",
    { method: "api", url: "https://search.dip.bundestag.de/api/v1" }));
  for (const q of BT.QUELLEN.filter(q => q.art !== "ausschuss")) abruf(pfad("pkg-bund-basis", q.id, [],
    "official_primary", { url: q.url, method: q.crawlMethod, publisher_id: "publisher-bundestag.de",
      status: "needs_review" }));
  abruf(pfad("pkg-bund-basis", "presse-bund", ["leitmedien_bund"], "journalistic"));
  abruf(pfad("pkg-bund-basis", "ersatz-bund", ["leitmedien_bund"], "journalistic"));

  // Profil B: Landtag Brandenburg/Berlin-Basis; ein Pflichtpfad bleibt offen.
  abruf(pfad("pkg-berlin-basis", "berlin-parlament", ["landesparlament", "plenum", "plenartermine",
    "ausschuesse", "ausschusstermine", "drucksachen", "schriftliche_anfragen", "gesetzgebung"]),
    { status: "wartend" });
  abruf(pfad("pkg-berlin-basis", "berlin-senat", ["landesregierung", "ministerien"]));
  abruf(pfad("pkg-regional-berlin", "presse-land", ["oer_landesberichterstattung"], "journalistic"));
  abruf(pfad("pkg-regional-berlin", "ersatz-land", ["oer_landesberichterstattung"], "journalistic"));

  const inWerte = url => schluessel => new Set(JSON.parse("[" + url.searchParams.get(schluessel).slice(4, -1) + "]"));
  const deps = {
    planungsrest: { lesen: async tagWert => tagWert === tag ? { zustand: "fertig", auftraege: jobs } : null },
    leseQuellenkatalog: async () => katalog,
    request: async endpoint => {
      const url = new URL(endpoint, "https://local.invalid");
      const jobType = url.searchParams.get("job_type");
      const match = inWerte(url);
      if (jobType === "eq.source_fetch") {
        if (url.searchParams.has("tenant_id")) A.equal(url.searchParams.get("tenant_id"), "is.null");
        const keys = match("idempotency_key");
        return rows.filter(r => r.tenant_id === null && keys.has(r.idempotency_key));
      }
      if (jobType === "eq.mandate_projection") {
        const tenant = url.searchParams.get("tenant_id").slice(3), keys = match("idempotency_key");
        return projektionen.filter(r => r.tenant_id === tenant && keys.has(r.idempotency_key));
      }
      if (url.pathname === "/rest/v1/helmut_store") {
        const ids = match("id");
        return belege.filter(r => ids.has(r.id));
      }
      if (jobType === "eq.document_understanding") {
        const ids = match("id");
        return analysen.filter(r => ids.has(r.id));
      }
      throw Error("Unerwarteter synthetischer Lesezugriff: " + endpoint);
    }
  };
  return { now, tag, schnitt, env, profilA, profilB, deps };
}

async function main() {
  const welt = baueWelt();
  const echteLese = V.lese;
  const aufrufe = [];
  V.lese = async optionen => {
    aufrufe.push({ mandat: optionen.mandat, hatProfil: Boolean(optionen.profil),
      profilId: optionen.profil?.id || null, hatQuellenBis: optionen.quellenBis != null,
      quellenBis: optionen.quellenBis ?? null });
    return echteLese({ ...optionen, jetztMs: welt.now, quellenBis: welt.schnitt, env: welt.env, deps: welt.deps });
  };
  const echteLage = lage.buildLageBriefing;
  const lageAufrufe = new Map();
  lage.buildLageBriefing = async (profil, opts = {}) => {
    lageAufrufe.set(profil.id, opts.versorgung);
    return { available: true, fromCache: true, paragraphs: [{ text: "Synthetisch belegter Absatz." }],
      vorgaenge: [], versorgung: opts.versorgung, model: "attrappe" };
  };

  // Gegenprobe vor der Route: die aggregierte Lesung bleibt fuer den globalen
  // Betriebscheck absichtlich aggregiert und sieht Bs offenen Pflichtpfad.
  const aggregiertA = await echteLese({ mandat: welt.profilA.id, jetztMs: welt.now,
    quellenBis: welt.schnitt, env: welt.env, deps: welt.deps });
  A.equal(aggregiertA.zustand, "offen", "aggregierte Lesung uebernimmt den fremden offenen Pflichtpfad");
  const gebundenA = await echteLese({ mandat: welt.profilA.id, profil: welt.profilA, jetztMs: welt.now,
    quellenBis: welt.schnitt, env: welt.env, deps: welt.deps });
  A.equal(gebundenA.zustand, "kein-bekannter-rueckstand", "profilgebundene Lesung von A bleibt sauber");
  A.deepEqual(gebundenA.informationsluecken, []);
  const gebundenB = await echteLese({ mandat: welt.profilB.id, profil: welt.profilB, jetztMs: welt.now,
    quellenBis: welt.schnitt, env: welt.env, deps: welt.deps });
  A.equal(gebundenB.zustand, "offen", "B behaelt seine eigene Fehlversorgung");

  // Echte Route: die urspruenglich gespeicherten Mandatsprofile werden als aktive
  // Tenants geladen; die Route liest je Mandat die Versorgung.
  // Profilaufloesung und Cron-Telemetrie bleiben in-memory; der lokale
  // Arbeitsdatenbestand (.helmut-data) wird weder gelesen noch geschrieben.
  const originale = { getProfile: storage.getProfile, recordProcessRun: storage.recordProcessRun,
    readCronFairnessState: storage.readCronFairnessState,
    saveCronFairnessState: storage.saveCronFairnessState,
    resolveCronTenants: tenantContext.resolveCronTenants };
  let fairnessStand = cronFairness.normalizeState({});
  storage.getProfile = async id => structuredClone(
    id === welt.profilA.id ? welt.profilA : id === welt.profilB.id ? welt.profilB : null);
  storage.recordProcessRun = async () => ({ ok: true, vollstaendig: true, fehler: null });
  storage.readCronFairnessState = async () => ({
    ok: true, state: structuredClone(fairnessStand), existiert: false, version: null, rev: null });
  storage.saveCronFairnessState = async (patch, opts = {}) => {
    fairnessStand = cronFairness.mergeState(fairnessStand, patch,
      { nowMs: typeof opts.nowMs === "number" ? opts.nowMs : Date.now() });
    return { ok: true, state: structuredClone(fairnessStand), gelesen: true, versuche: 1 };
  };
  tenantContext.resolveCronTenants = async () => ({
    tenantIds: [welt.profilA.id, welt.profilB.id], reason: "ok" });
  const handler = require("../server.js");
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const antwort = await new Promise((resolve, reject) => {
    const { port } = server.address();
    const req = http.request({ host: "127.0.0.1", port, method: "GET", path: "/api/cron/lage-briefing",
      headers: { authorization: `Bearer ${process.env.CRON_SECRET}` }, timeout: 30000 }, res => {
      let body = "";
      res.on("data", chunk => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end();
  });
  server.close();
  lage.buildLageBriefing = echteLage;
  storage.getProfile = originale.getProfile;
  storage.recordProcessRun = originale.recordProcessRun;
  storage.readCronFairnessState = originale.readCronFairnessState;
  storage.saveCronFairnessState = originale.saveCronFairnessState;
  tenantContext.resolveCronTenants = originale.resolveCronTenants;

  A.equal(antwort.status, 200);
  A.equal(lageAufrufe.get(welt.profilA.id)?.zustand, "kein-bekannter-rueckstand",
    "Mandat A darf die Fehlversorgung des anderen Mandats nicht uebernehmen");
  A.equal(lageAufrufe.get(welt.profilB.id)?.zustand, "offen",
    "Mandat B behaelt seine eigene offene Versorgung");
  for (const id of [welt.profilA.id, welt.profilB.id]) {
    const call = aufrufe.find(a => a.mandat === id);
    A.ok(call, `Route liest Versorgung fuer ${id}`);
    A.equal(call.hatProfil, true, `Route uebergibt das geladene Profil fuer ${id}`);
    A.equal(call.profilId, id);
  }

  // Narrative-Handler: derselbe Tagesauftrag muss Profil und Quellschnitt binden.
  aufrufe.length = 0;
  const narrativAufrufe = [];
  const narrativDeps = id => ({
    env: welt.env, now: () => welt.now,
    getActiveProfile: async () => id === welt.profilA.id ? welt.profilA : welt.profilB,
    istDeaktiviert: () => false,
    offeneVorbedingungen: async () => ({ verfuegbar: true, offen: 0, fehlgeschlagen: 0 }),
    lageNarrativ: async (profil, opts) => {
      narrativAufrufe.push({ id: profil.id, quellenBis: opts.quellenBis ?? null,
        versorgung: opts.versorgung });
      return { available: true, fromCache: true, paragraphs: [], vorgaenge: [],
        versorgung: opts.versorgung };
    }
  });
  const auftragFuer = (profil, firstDueAt = new Date(welt.now).toISOString(),
    freshnessWindow = `${welt.tag}T00Z`) => ({
    jobType: "tenant_narrative", tenantId: profil.id, id: `job-${profil.id}`,
    freshnessWindow, firstDueAt, dueAt: new Date(welt.now).toISOString(),
    due_at: new Date(welt.now).toISOString(),
    createdAt: new Date(welt.now).toISOString(), payload: { mandatsId: profil.id, tagesbetrieb: true }
  });
  for (const profil of [welt.profilA, welt.profilB]) {
    const res = await SP.HANDLER.tenant_narrative(auftragFuer(profil), narrativDeps(profil.id));
    A.equal(res.ok, true, `Narrativ-Handler verarbeitet ${profil.id}`);
  }
  const narrativCallA = aufrufe.find(a => a.mandat === welt.profilA.id && a.hatProfil);
  A.ok(narrativCallA, "Narrative-Handler bindet das Profil an die Versorgungslesung");
  A.equal(narrativCallA.hatQuellenBis, true, "Narrative-Handler uebergibt quellenBis aus dem Tagesauftrag");
  A.equal(narrativCallA.quellenBis, welt.schnitt);
  const narrativA = narrativAufrufe.find(a => a.id === welt.profilA.id);
  const narrativB = narrativAufrufe.find(a => a.id === welt.profilB.id);
  A.equal(narrativA?.quellenBis, welt.schnitt, "Lage-Narrativ erhaelt denselben Quellschnitt");
  A.equal(narrativA?.versorgung?.zustand, "kein-bekannter-rueckstand",
    "Mandat A uebernimmt auch im Narrative-Handler nicht die Fehlversorgung von B");
  A.equal(narrativB?.versorgung?.zustand, "offen");
  // Normale Eintrittsform: der DB-Mapper liefert firstDueAt aus first_due_at;
  // ein veraendertes due_at bleibt davon getrennt.
  const dbZeile = { id: "job-normal", job_type: "tenant_narrative", tenant_id: welt.profilA.id,
    status: "wartend", priority: 240, attempts: 0, max_attempts: 5,
    freshness_window: `${welt.tag}T00Z`, first_due_at: new Date(welt.now).toISOString(),
    due_at: new Date(welt.now + 3600000).toISOString(), created_at: new Date(welt.now).toISOString(),
    payload: { mandatsId: welt.profilA.id, tagesbetrieb: true } };
  const normalisiert = SP.normalisiereAuftrag(dbZeile);
  A.equal(normalisiert.firstDueAt, dbZeile.first_due_at);
  aufrufe.length = 0;
  narrativAufrufe.length = 0;
  const normalRes = await SP.HANDLER.tenant_narrative(normalisiert, narrativDeps(welt.profilA.id));
  A.equal(normalRes.ok, true, "normale Eintrittsform des Tagesauftrags wird verarbeitet");
  const normalCall = aufrufe.find(a => a.mandat === welt.profilA.id);
  A.equal(normalCall?.hatQuellenBis, true);
  A.equal(normalCall?.quellenBis, welt.schnitt);
  // Ein roher Tagesauftrag ohne firstDueAt darf durch ein veraenderliches due_at
  // nicht als aktuell erscheinen und wird wie beim Briefing-Handler abgelehnt.
  await A.rejects(() => SP.HANDLER.tenant_narrative({
    ...auftragFuer(welt.profilA), firstDueAt: null,
    dueAt: new Date(welt.now).toISOString(), due_at: new Date(welt.now).toISOString()
  }, narrativDeps(welt.profilA.id)), /narrativ-tagesauftrag-tag/);
  const altTag = require("../lib/helmut/briefing-frische").berlinTagKey(welt.now - 86400000);
  const veraltet = await SP.HANDLER.tenant_narrative(auftragFuer(welt.profilA,
    new Date(welt.now - 86400000).toISOString(), `${altTag}T00Z`), narrativDeps(welt.profilA.id));
  A.equal(veraltet.ok, true);
  A.equal(veraltet.grund, "narrativ-tagesauftrag-veraltet");
  await A.rejects(() => SP.HANDLER.tenant_narrative(auftragFuer(welt.profilA, "ungueltig"),
    narrativDeps(welt.profilA.id)), /narrativ-tagesauftrag-tag/);
  await A.rejects(() => SP.HANDLER.tenant_narrative(auftragFuer(welt.profilA,
    new Date(welt.now).toISOString(), "2026-12-16T00Z"), narrativDeps(welt.profilA.id)),
  /narrativ-tagesauftrag-tag/);

  // Alt-/Live-Einstieg ohne nachgewiesenen Tagesbetriebsauftrag: kein Stichtag,
  // bestehende Zeitsemantik bleibt erhalten.
  aufrufe.length = 0;
  narrativAufrufe.length = 0;
  const live = await SP.HANDLER.tenant_narrative({
    ...auftragFuer(welt.profilA, new Date(welt.now - 86400000).toISOString(), `${altTag}T00Z`),
    payload: { mandatsId: welt.profilA.id }
  }, narrativDeps(welt.profilA.id));
  A.equal(live.ok, true, "Alt-/Live-Einstieg bleibt ohne Tagesbetriebsbindung lauffaehig");
  const liveCall = aufrufe.find(a => a.mandat === welt.profilA.id);
  A.ok(liveCall);
  A.equal(liveCall.hatQuellenBis, false, "Alt-/Live-Einstieg erhaelt keinen Tagesbetriebs-Stichtag");
  A.equal(narrativAufrufe.find(a => a.id === welt.profilA.id)?.quellenBis, null);

  V.lese = echteLese;
  console.log("PASS Lage-Cron und Narrative lesen Quellenversorgung profilgebunden; globaler Aggregatcheck bleibt unveraendert");
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
