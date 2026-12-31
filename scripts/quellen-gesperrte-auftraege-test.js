"use strict";

// Befund 31.12.2026: Aufträge gesperrter Quellen blieben hängen oder standen dauerhaft als Fehler offen. Der reguläre Quellenworker
// schließt sie anhand der Rechteliste. Fehler erlaubter oder unbekannter Quellen bleiben sichtbar. Ohne Netz, Modell und Production.
const A = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const D = require("../lib/helmut/dedup"), R = require("../lib/helmut/roh-quellenstaende");
const P = require("../lib/helmut/scalable-pipeline"), Queue = require("../lib/helmut/artikel-warteschlange");
const Abschluss = require("../lib/helmut/quellen-abschluss"), Rechte = require("../lib/helmut/quellenrechte");

const ENV = { HELMUT_SOURCE_MODE: "on", HELMUT_ARTIKELKONTEXT: "on", HELMUT_SUCHWEGAUSZUEGE_HOSTS: "" };
const JETZT = Date.parse("2026-12-31T13:00:00Z"), STUNDE = 3600000, TAG = 24 * STUNDE;
const iso = ms => new Date(ms).toISOString();
const GESPERRT = "nicht-mehr-relevant: quelle-gesperrt", TITEL = "titel-only: artikeltext-fehlt";
const SICHT = "zurueckgestellt: artikelkontext-offen: quellensichtbarkeit-fehlt";
const NEIN = "https://www.tagesschau.de/video/beispiel.html", NUR_TITEL = "https://www.bundesregierung.de/breg-de/beispiel";
const FREI = "https://dserver.bundestag.de/btd/21/100/2110043.pdf", UNBEKANNT = "https://www.nicht-gelistet-probe.de/artikel";

const tests = [];
const test = (name, lauf) => tests.push([name, lauf]);

// Kleiner PostgREST-Nachbau. Er wertet die Filter wirklich aus, damit die Bedingung beim Schreiben geprüft wird.
function wert(row, spalte) {
  const [feld, unter] = spalte.split("->");
  const v = row[feld];
  return unter ? v?.[unter.replace(/^>/, "")] : v;
}
function passt(row, spalte, bedingung) {
  const v = wert(row, spalte);
  if (bedingung === "is.null") return v == null;
  if (bedingung.startsWith("in.(")) return bedingung.slice(4, -1).split(",").map(x => x.replace(/^"|"$/g, "")).includes(v);
  if (bedingung.startsWith("eq.")) return (v && typeof v === "object" ? JSON.stringify(v) : String(v)) === bedingung.slice(3);
  if (bedingung.startsWith("neq.")) return false;
  if (bedingung.startsWith("gte.")) return Date.parse(v) >= Date.parse(bedingung.slice(4));
  if (bedingung.startsWith("not.ilike.")) return v != null && !v.toLowerCase().startsWith(bedingung.slice(10).replace(/\*$/, "").toLowerCase());
  throw Error("unbekannter Filter " + spalte + " " + bedingung);
}
function welt() {
  const w = { jobs: [], docs: [], funde: [], patches: 0, abfragen: [], vorPatch: null };
  w.artikel = (url, { status = "wartend", fehler = SICHT, funde = [url], payload = {}, ...job } = {}) => {
    const d = D.toRawDocumentRow({ sourceId: "probe-quelle", sourceName: "Probe", url, title: "Beispiel " + w.docs.length,
      publishedAt: iso(JETZT - 2 * TAG), retrievedAt: iso(JETZT - 2 * TAG), linkType: "direct" });
    w.docs.push(d);
    w.funde.push(...funde.map((adresse, i) => ({ raw_document_id: d.id, source_id: "fund-" + i, retrieval_path_id: null,
      original_url: adresse, link_type: "direct", found_at: iso(JETZT - 2 * TAG) })));
    const auftrag = P.einzelArtikelAuftrag({ id: d.id, stand: R.standHash(d), fenster: "2026-12-29T16Z", priority: 80 });
    const row = { id: randomUUID(), job_type: "document_understanding", tenant_id: null, idempotency_key: auftrag.idempotencyKey,
      status, payload: { ...auftrag.payload, ...payload }, priority: 80, attempts: 1, max_attempts: 3, last_error: fehler,
      finished_at: status === "fehlgeschlagen" ? iso(JETZT - TAG) : null, created_at: iso(JETZT - 2 * TAG + w.jobs.length),
      updated_at: iso(JETZT - TAG), lease_owner: null, lease_expires_at: null, due_at: iso(JETZT + STUNDE),
      quellen_prioritaet_tag: "2026-12-29", freshness_window: "2026-12-29T16Z", last_seen_window: "2026-12-29T16Z", ...job };
    w.jobs.push(row);
    return { d, row, auftrag };
  };
  w.request = async (pfad, opts = {}) => {
    const u = new URL(pfad, "http://localhost"), filter = [];
    w.abfragen.push(u.pathname);
    for (const [k, v] of u.searchParams) {
      if (["select", "order", "limit", "on_conflict"].includes(k)) continue;
      if (k === "and") { // (spalte.op.wert,…)
        for (const teil of v.slice(1, -1).split(",")) { const i = teil.indexOf("."); filter.push([teil.slice(0, i), teil.slice(i + 1)]); }
      } else filter.push([k, v]);
    }
    const tabelle = u.pathname.endsWith("/helmut_jobs") ? w.jobs : u.pathname.endsWith("/raw_documents") ? w.docs
      : u.pathname.endsWith("/document_findings") ? w.funde : A.fail("unerwarteter Zugriff " + u.pathname);
    if (opts.method === "PATCH") {
      if (w.vorPatch) { const f = w.vorPatch; w.vorPatch = null; f(); }
      const treffer = tabelle.filter(r => filter.every(([k, v]) => passt(r, k, v)));
      for (const r of treffer) { Object.assign(r, JSON.parse(opts.body)); r.updated_at = iso(JETZT + ++w.patches); }
      return structuredClone(treffer);
    }
    A.equal(opts.method, undefined, "Nur Lesen und bedingtes Ändern sind erlaubt");
    return structuredClone(tabelle.filter(r => filter.every(([k, v]) => passt(r, k, v))).slice(0, Number(u.searchParams.get("limit") || 1000)));
  };
  w.io = { request: (...a) => w.request(...a), leseDokument: ({ id }) => w.docs.filter(d => d.id === id),
    leseBestand: async () => ({ ok: false, reason: "beleg-fehlt" }) };
  // Dieselbe Reihenfolge wie im Worker. Fehlt der neue Schritt, scheitern die Erwartungen am Zustand der Aufträge.
  w.lauf = async (opts = {}) => {
    const r = await Queue.schliesseOhneTextrecht?.({ env: ENV, jetztMs: JETZT, ...opts }, w.io);
    await Queue.beruhigeAltbestand({ env: ENV, jetztMs: JETZT }, w.io);
    return r;
  };
  return w;
}
const mitRecht = async (url, eintrag, lauf) => {
  const original = Rechte.recht, gesperrt = Rechte.ausdruecklichGesperrt;
  Rechte.recht = u => String(u).startsWith(url) ? eintrag : original(u);
  Rechte.ausdruecklichGesperrt = u => String(u).startsWith(url) ? eintrag.nutzung === "nein" : gesperrt(u);
  try { return await lauf(); } finally { Rechte.recht = original; Rechte.ausdruecklichGesperrt = gesperrt; }
};

test("Wartender Artikel eines gesperrten Herausgebers: abgeschlossen, alter Grund bleibt lesbar", async () => {
  const w = welt(), { row, d } = w.artikel(NEIN, { funde: ["https://news.google.com/rss/articles/abc", NEIN] });
  const vorher = structuredClone(d);
  const r = await w.lauf();
  A.equal(row.status, "fehlgeschlagen"); A.equal(row.last_error, GESPERRT); A.equal(row.finished_at, iso(JETZT));
  A.equal(row.payload.artikelWartebeleg.vorher, SICHT); A.equal(row.payload.artikelWartebeleg.rechte, "nein");
  A.equal(row.attempts, 1); A.deepEqual(d, vorher); A.equal(r.gesperrt, 1);
  A.equal(Abschluss.abschlussKlasse(row.last_error), "gewollt");
  const migrationen = require("node:path").join(__dirname, "../supabase/migrations"), fs = require("node:fs");
  const sql = fs.readdirSync(migrationen).filter(f => !f.startsWith("rollback_")).sort()
    .map(f => fs.readFileSync(migrationen + "/" + f, "utf8")).filter(s => /function public\.helmut_abschluss_klasse/.test(s)).at(-1);
  A.match(sql, /nicht-mehr-relevant\(:\|\$\)/, "Die Datenbank ordnet denselben Text ohne Migration als gewollt ein");
});

test("Quelle nur mit Überschrift: titel-only, auch wenn ein alter Feedtext gespeichert ist", async () => {
  const w = welt();
  const a = w.artikel(NUR_TITEL, { fehler: "zurueckgestellt: verstehen-uebersprungen: artikel-verarbeitung-offen: amtliche-direktfassung-bestand-nicht-bestaetigt" });
  const b = w.artikel(NUR_TITEL + "-2", { fehler: "zurueckgestellt: artikelkontext-offen: herausgeber-nicht-freigegeben" });
  b.d.summary = "Die parlamentarische Arbeitsgruppe veröffentlichte einen ausführlichen Bericht zur Finanzierung der beruflichen Ausbildung.";
  await w.lauf();
  for (const { row } of [a, b]) {
    A.equal(row.status, "fehlgeschlagen"); A.equal(row.last_error, TITEL); A.equal(row.payload.artikelWartebeleg.rechte, "titel");
  }
});

test("Endgültige Fehler gesperrter Herausgeber werden abgeschlossen, auch Eingangsfehler; der Fehlerzeitpunkt bleibt", async () => {
  const w = welt(), ende = iso(JETZT - TAG);
  const faelle = [w.artikel("https://www.dielinkebt.de/presse/beispiel", { status: "fehlgeschlagen", fehler: "modellantwort-verworfen [quellenbeleg-parteien]", attempts: 3 }),
    w.artikel("https://www.deutschlandfunk.de/beispiel-100.html", { status: "fehlgeschlagen", fehler: "modellantwort-verworfen [decision_level-antwortkonflikt]", attempts: 3 }),
    w.artikel("https://www.bundestag.de/presse/hib/kurzmeldungen-1", { status: "fehlgeschlagen", attempts: 1, max_attempts: 1,
      fehler: "artikel-eingangsfehler: quellenstand-nicht-bestaetigt", payload: { artikelFehler: "quellenstand-nicht-bestaetigt" } })];
  const alt = faelle.map(f => f.row.last_error);
  await w.lauf();
  faelle.forEach(({ row }, i) => {
    A.equal(row.last_error, GESPERRT); A.equal(row.payload.artikelWartebeleg.vorher, alt[i]); A.equal(row.finished_at, ende);
  });
});

test("Gegenprobe: Fehler bei erlaubter oder unbekannter Quelle bleibt offen und zählt weiter als Fehler", async () => {
  const w = welt();
  const faelle = [FREI, UNBEKANNT].map(url => w.artikel(url, { status: "fehlgeschlagen", fehler: "modellantwort-verworfen [x]", attempts: 3 }));
  const wartet = [FREI.replace("43.pdf", "38.pdf"), UNBEKANNT + "-2"].map(url => w.artikel(url));
  const vorher = structuredClone(w.jobs), r = await w.lauf();
  A.deepEqual(w.jobs, vorher); A.equal(w.patches, 0);
  A(faelle.every(({ row }) => Abschluss.abschlussKlasse(row.last_error) === "fehler"));
  A.equal(wartet.length + faelle.length, r.erlaubt + r.unklar); A.equal(r.erlaubt, 2); A.equal(r.unklar, 2);
});

test("Gegenprobe: gemischte, fehlende oder unlesbare Fundstellen schließen nichts ab", async () => {
  const w = welt();
  w.artikel(NEIN, { funde: [NEIN, FREI] });
  w.artikel(NEIN + "?b", { funde: [NEIN, UNBEKANNT] });
  w.artikel(NEIN + "?c", { funde: [] });
  w.artikel(NEIN + "?d", { funde: [NEIN, null] });
  w.artikel(NEIN + "?e", { funde: [NEIN, "keine adresse"] });
  w.docs.splice(w.docs.indexOf(w.artikel(NEIN + "?f").d), 1);
  const vorher = structuredClone(w.jobs);
  await w.lauf(); A.deepEqual(w.jobs, vorher);
  // Unlesbare Fundstellen: gleicher Auftrag, der sonst sicher schließt.
  const z = welt(), { row } = z.artikel(NEIN), lesen = z.request;
  z.request = async (pfad, opts) => pfad.includes("document_findings") ? Promise.reject(Error("503")) : lesen(pfad, opts);
  A.equal((await z.lauf()).unklar, 1); A.equal(row.status, "wartend");
  z.request = lesen; await z.lauf(); A.equal(row.last_error, GESPERRT);
});

test("Titel und Sperre gemischt: es gilt die Überschrift, nicht die Sperre", async () => {
  const w = welt(), { row } = w.artikel(NUR_TITEL, { funde: [NUR_TITEL, NEIN] });
  await w.lauf(); A.equal(row.last_error, TITEL);
});

test("Gleichzeitige Änderung durch einen anderen Lauf gewinnt; laufende Aufträge bleiben unberührt", async () => {
  const w = welt(), { row } = w.artikel(NEIN);
  const laeuft = w.artikel(NEIN + "?laeuft", { status: "laeuft", lease_owner: "anderer-lauf", lease_expires_at: iso(JETZT + STUNDE) });
  const vorher = structuredClone(laeuft.row);
  w.vorPatch = () => Object.assign(row, { status: "laeuft", lease_owner: "anderer-lauf", lease_expires_at: iso(JETZT + STUNDE), attempts: 2 });
  const r = await w.lauf();
  A.equal(r.konflikte, 1); A.equal(r.gesperrt, 0); A.equal(row.status, "laeuft"); A.equal(row.last_error, SICHT);
  A.deepEqual(laeuft.row, vorher);
});

test("Ein zweiter Lauf ändert nichts; dokumentierter Altbestand und gesperrte Analysen bleiben wie sie sind", async () => {
  const w = welt();
  w.artikel(NEIN);
  const alt = w.artikel(NEIN + "?alt", { status: "fehlgeschlagen", fehler: "modellantwort-verworfen", finished_at: "2026-12-20T00:00:00.000Z" });
  await w.lauf();
  const nach = structuredClone(w.jobs), patches = w.patches;
  await w.lauf();
  A.deepEqual(w.jobs, nach); A.equal(w.patches, patches); A.equal(alt.row.last_error, "modellantwort-verworfen");
});

test("Je Lauf begrenzt; ein Cursor führt den nächsten Lauf weiter", async () => {
  const w = welt();
  for (let i = 0; i < 200; i++) w.artikel(FREI.replace("2110043", String(2111000 + i)));
  const r = await Queue.schliesseOhneTextrecht({ env: ENV, jetztMs: JETZT }, w.io);
  A.equal(r.geprueft, 200); A.deepEqual(r.cursor.wartend, { zeit: w.jobs[199].created_at, id: w.jobs[199].id });
  let abfrage;
  await Queue.schliesseOhneTextrecht({ env: ENV, jetztMs: JETZT, cursor: r.cursor }, { ...w.io, request: async pfad => {
    const p = new URL(pfad, "http://localhost").searchParams;
    if (p.get("status") === "eq.wartend") abfrage = p.get("or");
    return [];
  } });
  A(abfrage.includes(w.jobs[199].id));
  const zu = welt(), { row } = zu.artikel(NEIN);
  await Queue.schliesseOhneTextrecht({ env: { ...ENV, HELMUT_SOURCE_MODE: "off" }, jetztMs: JETZT }, zu.io);
  A.equal(row.status, "wartend");
});

test("Hebt der Betreiber die Sperre auf, verarbeitet ein neuer Fund den Artikel mit genau einem weiteren Versuch", async () => {
  const w = welt();
  const { d, row, auftrag } = w.artikel(NEIN, { status: "fehlgeschlagen", fehler: "modellantwort-verworfen [x]", attempts: 3 });
  d.summary = "Die parlamentarische Arbeitsgruppe veröffentlichte einen ausführlichen Bericht zur Finanzierung der beruflichen Ausbildung.";
  // Der Schlüssel hängt am Dokumentstand mit Text.
  const neu = P.einzelArtikelAuftrag({ id: d.id, stand: R.standHash(d), fenster: "2026-12-31T10Z", priority: 60 });
  Object.assign(row, { idempotency_key: neu.idempotencyKey, payload: neu.payload });
  A(auftrag);
  await w.lauf(); A.equal(row.last_error, GESPERRT);
  const reihe = () => Queue.einreihen(neu, async () => ({ verfuegbar: true, neu: false, id: row.id }),
    { env: ENV, jetztMs: JETZT, presseHinweis: false, quelleId: "probe-quelle" }, w.io);
  await reihe(); A.equal(row.status, "fehlgeschlagen", "Solange die Sperre gilt, öffnet auch ein gespeicherter Text nichts");
  await mitRecht("https://www.tagesschau.de", { nutzung: "frei", schluessel: "tagesschau.de" }, async () => {
    A.equal((await reihe()).reaktiviert, true);
  });
  A.equal(row.status, "wartend"); A.equal(row.last_error, null); A.equal(row.attempts, 2);
  A.equal(row.payload.artikelWartebeleg.vorher, "modellantwort-verworfen [x]");
});

test("Nach der Freigabe meldet ein erneuter Eingangsfehler wieder den echten Fehler", async () => {
  const w = welt(), fehler = "artikel-eingangsfehler: quellenstand-nicht-bestaetigt";
  const { row, auftrag } = w.artikel(NEIN, { status: "fehlgeschlagen", fehler, payload: { artikelFehler: "quellenstand-nicht-bestaetigt" } });
  row.idempotency_key += "|eingangsfehler";
  await w.lauf(); A.equal(row.last_error, GESPERRT);
  const erneut = { ...auftrag, idempotencyKey: row.idempotency_key, payload: { ...auftrag.payload, artikelFehler: "quellenstand-nicht-bestaetigt" } };
  const reihe = () => Queue.einreihen(erneut, async () => ({ verfuegbar: true, neu: false, id: row.id }), { env: ENV, jetztMs: JETZT }, w.io);
  await reihe(); A.equal(row.last_error, GESPERRT);
  await mitRecht("https://www.tagesschau.de", { nutzung: "frei", schluessel: "tagesschau.de" }, reihe);
  A.equal(row.last_error, fehler); A.equal(Abschluss.abschlussKlasse(row.last_error), "fehler");
});

test("Der Abschluss behauptet keine gelesenen Artikel: In der Versorgung bleibt die Lücke", async () => {
  A.equal(Abschluss.zaehltAlsArtikelLuecke(GESPERRT), true);
  A.equal(Abschluss.zaehltAlsArtikelLuecke("nicht-mehr-relevant: artikel-warteschlange"), false);
  const w = welt(), { row } = w.artikel(NUR_TITEL);
  await w.lauf();
  A.equal(Abschluss.istRechteAbschluss(row), true);
  A.equal(Abschluss.istRechteAbschluss({ ...row, payload: {} }), false);
  A.equal(Abschluss.istRechteAbschluss({ ...row, last_error: "titel-only: anderer-grund" }), false);
});

// ── Freies Dokument über gesperrten Weg ───────────────────────────────────────
const PROFIL = { id: "mandat-probe", fullName: "Alva Beispiel", party: "SPD", faction: "SPD", profileActive: true, parliamentType: "Bundestag",
  committees: ["Ausschuss für Arbeit und Soziales"] };
const WEG = { id: "rp-bt-fach-inneres-heimat-rss", legacy_source_id: "bt-fach-inneres-heimat-rss", method: "rss", status: "paused",
  activation_mode: "manual", url: "https://www.bundestag.de/static/appdata/includes/rss/inneres.rss" };
async function sichtbar(url, { weg = {}, profil = PROFIL, wegId = WEG.id } = {}) {
  const Anschluss = require("../lib/helmut/quellen-inhaltsversorgung-anschluss");
  const d = D.toRawDocumentRow({ sourceId: WEG.legacy_source_id, sourceName: "Innenausschuss", url, title: "Drucksache 21/10043",
    retrievedAt: iso(JETZT), linkType: "direct" });
  d.summary = "Die parlamentarische Arbeitsgruppe veröffentlichte einen ausführlichen Bericht zur Finanzierung der beruflichen Ausbildung.";
  const r = await Anschluss.vorbereiteGespeicherteInhalte({ auftrag: { vorbereitet: true, hosts: [] }, dokumente: [d], profile: [profil],
    laufId: "gesperrter-weg", now: () => JETZT, deadlineMs: JETZT + 120000 }, {
    leseKatalog: async () => ({ packages: [], packagePaths: [], retrievalPaths: [{ ...WEG, ...weg }] }), quellenFuerProfil: async () => [],
    request: async () => [{ raw_document_id: d.id, source_id: d.source_id, retrieval_path_id: wegId, original_url: url, link_type: "direct" }] });
  return !r.befund.some(b => b.reason === "quellensichtbarkeit-fehlt") && r.dokumente.length === 1;
}
test("Eine freie Drucksache aus einem gesperrten Fachfeed wird wieder verarbeitet", async () => {
  A.equal(await sichtbar(FREI), true);
});
test("Gegenprobe: gesperrte Artikel, fremde, archivierte und persönliche Wege machen nichts sichtbar", async () => {
  A.equal(await sichtbar("https://www.bundestag.de/presse/hib/beispiel"), false);
  A.equal(await sichtbar(FREI, { wegId: "rp-fremd" }), false);
  A.equal(await sichtbar(FREI, { weg: { status: "archived" } }), false);
  A.equal(await sichtbar(FREI, { weg: { activation_mode: "dev_only" } }), false);
  A.equal(await sichtbar(FREI, { weg: { represents_type: "person" } }), false);
  // Ein aus anderem Grund pausierter Weg ohne Rechtesperre bleibt pausiert.
  A.equal(await sichtbar(FREI, { weg: { url: "https://www.dji.de/feed.xml", legacy_source_id: "fach-dji-rss" } }), false);
});

test("Der Worker schließt gesperrte Aufträge vor jedem Quellenfenster, vor der bestehenden Pflege", () => {
  const code = require("node:fs").readFileSync(require.resolve("../worker.js"), "utf8");
  const neu = code.indexOf(".schliesseOhneTextrecht("), alt = code.indexOf(".beruhigeAltbestand(");
  A(neu > 0 && neu < alt); A.match(code, /ereignis: "artikel-ohne-textrecht"/);
});

(async () => {
  let fehler = 0;
  for (const [name, lauf] of tests) {
    try { await lauf(); console.log("ok - " + name); } catch (error) { fehler++; console.error("NICHT OK - " + name + "\n", error); }
  }
  console.log(`${tests.length - fehler}/${tests.length} Aufträge gesperrter Quellen`);
  if (fehler) process.exitCode = 1;
})();
