"use strict";

const A = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const V = require("../lib/helmut/quellen-versorgungsstand");
const Q = require("../lib/helmut/morgen-abdeckung");
const F = require("../lib/helmut/quellen-faelligkeit");
const { hash } = require("../lib/helmut/briefing-speicher");
const BT = require("../lib/helmut/quellen-bundestag-termine");
const { zeiten } = require("../lib/helmut/quellen-tagesbetrieb");
const env = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on" };
const now = Date.parse("2026-12-15T06:10:00Z"), schnitt = zeiten(now).redaktionsschluss;
const iso = ms => new Date(ms).toISOString();
const { toCrawlerSource } = require("../lib/helmut/quellenarchitektur/source-mode");

function welt({ land = false } = {}) {
  const profil = { id: land ? "land-mandat" : "bund-mandat", parliamentType: land ? "Landtag" : "Bundestag",
    ...(land ? { state: "Berlin", listenmandat: true } : {}) };
  const paket = land ? "berlin-basis" : "bund-basis";
  const pk = { id: `pkg-${paket}`, key: paket, status: "active" };
  const katalog = { packages: [pk], packagePaths: [], retrievalPaths: [], publishers: [] };
  const jobs = [{ jobType: "mandate_projection", idempotencyKey: `projektion|${profil.id}`,
    freshnessWindow: "2026-12-15T00Z", dueAt: iso(schnitt - 30 * 60000), tenantId: profil.id, payload: { mandatsId: profil.id } }], rows = [], belege = [], queries = [];
  const auftragsBeleg = (row, ergebnis, zeit) => {
    const basis = { version: 1, bindung: F.quellbindung({ id: row.id, tenantId: row.tenant_id,
      firstDueAt: row.first_due_at, payload: row.payload }), bestaetigtAm: iso(zeit), ergebnis };
    return { ...basis, belegHash: hash(basis) };
  };
  const pfad = (id, klassen, rolle = "official_primary", opts = {}) => {
    const entry = { id: `rp-${id}`, legacy_source_id: id, url: `https://${id}.example/feed`,
      method: "rss", publisher_id: `pub-${id}`, status: "healthy", activation_mode: "auto", ...opts,
      coverage_classes: klassen };
    katalog.retrievalPaths.push(entry);
    katalog.packagePaths.push({ retrieval_path_id: entry.id, package_id: pk.id });
    katalog.publishers.push({ id: entry.publisher_id, evidence_role: rolle });
    return entry;
  };
  function abruf(entry, { faellig = schnitt - 3600000, gelesen = faellig + 60000, status = "erledigt", ergebnis = null } = {}) {
    const quelle = entry.id === "rp-dip" ? { id: "dip", retrievalPathId: entry.id, crawlMethod: "dip", url: entry.url }
      : toCrawlerSource(entry);
    const job = { jobType: "source_fetch", idempotencyKey: `${entry.id}|${faellig}`, dueAt: iso(faellig),
      tenantId: null, priority: 40, payload: { quelle } };
    jobs.push(job);
    const row = { id: randomUUID(), idempotency_key: job.idempotencyKey, status, first_due_at: job.dueAt,
      finished_at: status === "erledigt" ? iso(gelesen + 1000) : null, tenant_id: null, payload: job.payload };
    const sha = "e".repeat(64);
    const result = ergebnis || (entry.method === "structured_download" ? { art: "terminstand", standHash: sha, belegHash: sha }
      : { art: "keine-funde", rohIds: [], analyse: [] });
    const beleg = { id: F.speicher({ storeId: "main" }).id(row.id), data: auftragsBeleg(row, result, gelesen) };
    rows.push(row); belege.push(beleg);
    return { job, row, beleg };
  }
  if (land) {
    abruf(pfad("berlin-parlament", ["landesparlament", "plenum", "ausschuesse", "drucksachen", "schriftliche_anfragen", "gesetzgebung"]));
    abruf(pfad("berlin-senat", ["landesregierung", "ministerien"]));
  } else {
    abruf(pfad("bundestag-nachrichten", ["parlament_bund"]));
    abruf(pfad("regierung", ["regierung_bund"]));
    abruf(pfad("dip", ["parlamentsdokumentation"], "official_primary", { method: "api", url: "https://search.dip.bundestag.de/api/v1" }));
    for (const q of BT.QUELLEN.filter(q => q.art !== "ausschuss")) abruf(pfad(q.id, [], "official_primary",
      { url: q.url, method: q.crawlMethod, publisher_id: "publisher-bundestag.de", status: "needs_review" }));
  }
  const presseklasse = land ? "oer_landesberichterstattung" : "leitmedien_bund";
  const presse = pfad("presse", [presseklasse], "journalistic");
  const ersatz = pfad("ersatz", [presseklasse], "journalistic");
  // Berlin-Listenmandate beziehen den Landesstand aus dem dafür zugeordneten Paket.
  if (land) {
    katalog.packages.push({ id: "pkg-regional-berlin", key: "regional-berlin", status: "active" });
    for (const p of [presse, ersatz]) katalog.packagePaths.push({ retrieval_path_id: p.id, package_id: "pkg-regional-berlin" });
  }
  const planungsrest = { lesen: async tag => ({ zustand: "fertig", auftraege: jobs.filter(j => j.dueAt.startsWith(tag)) }) };
  const deps = { planungsrest, leseQuellenkatalog: async () => katalog,
    offeneVorbedingungen: async ({ mandat, typen }) => {
      A.equal(mandat, profil.id); A.deepEqual(typen, ["mandate_projection"]);
      return { verfuegbar: true, offen: 0, fehlgeschlagen: 0 };
    }, request: async endpoint => {
      const url = new URL(endpoint, "https://local.invalid");
      const jobType = url.searchParams.get("job_type");
      const match = k => new Set(JSON.parse("[" + url.searchParams.get(k).slice(4, -1) + "]"));
      queries.push(endpoint);
      if (jobType === "eq.source_fetch") {
        A.equal(url.searchParams.get("tenant_id"), "is.null");
        return rows.filter(r => r.tenant_id === null && match("idempotency_key").has(r.idempotency_key));
      }
      if (url.pathname === "/rest/v1/helmut_store") return belege.filter(r => match("id").has(r.id));
      if (jobType === "eq.document_understanding") return [];
      A.fail("Nur erwartete lokale Lesezugriffe");
    } };
  const lese = (optionen = {}) => V.lese({ profil, mandat: profil.id, jetztMs: now, quellenBis: schnitt, env, deps, ...optionen });
  return { profil, katalog, pfad, abruf, jobs, rows, belege, lese, deps, queries, presse, ersatz };
}

for (const land of [false, true]) test(`${land ? "Landtag" : "Bundestag"}: bestätigter gleichwertiger Weg trägt bei 503, Timeout oder fehlender Quittung`, async () => {
  for (const status of ["wartend", "laeuft", "fehlgeschlagen", "erledigt"]) {
    const w = welt({ land });
    const { beleg } = w.abruf(w.presse, { status });
    beleg.data.belegHash = "defekt";
    w.abruf(w.ersatz);
    const fremd = w.pfad("nur-anderes-mandat", ["parlamentsdokumentation"]);
    const { job } = w.abruf(fremd, { status: "wartend" });
    job.tenantId = "anderes-mandat";
    A.deepEqual(await w.lese(), { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] });
    A(!w.queries.some(q => q.includes(fremd.id)));
  }
});

test("Vorabendbeleg ist nur im Morgenfenster und ohne fällige neuere Gegenprobe tragfähig", async () => {
  const w = welt();
  w.abruf(w.presse, { faellig: Date.parse("2026-12-14T20:00:00Z") });
  w.abruf(w.ersatz, { faellig: Date.parse("2026-12-14T05:10:00Z") });
  A.equal((await w.lese()).zustand, "kein-bekannter-rueckstand");
  w.abruf(w.presse, { status: "fehlgeschlagen" });
  A.deepEqual((await w.lese()).informationsluecken, ["Bundespolitische Berichterstattung (Bund Basis)"]);
});

test("Ein Ergebnis nach Schnitt wird nur beim regulären Nachzug berücksichtigt", async () => {
  const w = welt();
  w.abruf(w.presse, { gelesen: schnitt + 60_000 });
  A.equal((await w.lese()).zustand, "offen");
  A.equal((await w.lese({ nachlieferungen: true })).zustand, "kein-bekannter-rueckstand");
});

test("Pressetreffer, fremde Landesquellen und unfreigegebene Wege ersetzen keine Plenartagesordnung", async () => {
  const w = welt();
  w.abruf(w.presse);
  w.abruf(w.ersatz);
  w.rows.find(r => r.payload.quelle.id === "bt-termine-plenum").status = "fehlgeschlagen";
  w.abruf(w.pfad("fremdes-plenum", ["plenum"], "journalistic"));
  w.abruf(w.pfad("gesperrt", ["plenum"], "official_primary", { rights_review_required: true }));
  A.deepEqual((await w.lese()).informationsluecken, ["Plenartagesordnungen (Bund Basis)"]);
});

test("Katalog-, Analyse- und Projektionsstörungen ergeben kein falsches Grün", async () => {
  const w = welt({ land: true });
  const rohId = "rd-" + "a".repeat(64);
  w.abruf(w.presse, { ergebnis: { art: "rohfassungen", rohIds: [rohId], analyse: [{ rohId, jobId: randomUUID(), stand: "b".repeat(64) }] } });
  A.equal((await w.lese()).zustand, "unbekannt");
  w.deps.offeneVorbedingungen = async () => ({ verfuegbar: true, offen: 1, fehlgeschlagen: 0 });
  A((await w.lese()).informationsluecken.includes("Mandatsbezogene Auswertung"));
  w.deps.leseQuellenkatalog = async () => { throw Error("503"); };
  A.deepEqual(await w.lese(), { version: 1, zustand: "unbekannt", informationsluecken: [] });
  A.equal((await w.lese({ mandat: "anderes-mandat" })).zustand, "unbekannt");
});

test("Vorbereitete Landesmodule melden konkrete Lücken für jedes Land", () => {
  const w = welt();
  for (const land of require("../lib/helmut/quellenarchitektur/seeds/landesmodule-deutschland").LANDESMODULE) {
    const bereiche = Q.planFuerMandat({ parliamentType: "Landtag", state: land.bundesland, listenmandat: true }, w.katalog);
    A(bereiche.some(b => b.name.startsWith("Landtagsdrucksachen")), land.bundesland);
    A(bereiche.every(b => b.pfade.length === 0));
    A(!bereiche.some(b => /Bund Basis/.test(b.name)));
  }
});

test("Verifizierte produktive Sonderwege bleiben trotz Altschema korrekt eingeordnet", () => {
  const { BERLIN_LPD_FEED, BRANDENBURG_LANDTAG_PRESSE: bb } = require("../lib/helmut/quellenarchitektur/source-mode");
  const w = welt({ land: true });
  const berlin = w.pfad("be-landesregierung", [], "official_primary", {
    url: BERLIN_LPD_FEED.url, publisher_id: BERLIN_LPD_FEED.publisherId });
  A(Q.planFuerMandat(w.profil, w.katalog).find(b => b.name.startsWith("Mitteilungen der Landesregierung"))
    .pfade.includes(berlin));
  const brb = w.pfad(bb.legacySourceId, [], "official_primary", { url: bb.url, publisher_id: bb.publisherId });
  w.katalog.packages.push({ id: "pkg-brandenburg-basis", key: "brandenburg-basis", status: "active" });
  w.katalog.packagePaths.push({ package_id: "pkg-brandenburg-basis", retrieval_path_id: brb.id });
  const { job } = w.abruf(brb);
  A.equal(job.payload.quelle.retrievalPathId, undefined);
  const abdeckung = Q.planFuerMandat({ ...w.profil, state: "Brandenburg" }, w.katalog);
  const wege = Q.faelligeWege(abdeckung, w.jobs, schnitt, schnitt - 3600000);
  A.deepEqual(wege.find(b => b.name.startsWith("Landtagsmeldungen")).wege, [job.idempotencyKey]);
  A.deepEqual(wege.find(b => b.name.startsWith("Landtagsdrucksachen")).wege, []);
});
