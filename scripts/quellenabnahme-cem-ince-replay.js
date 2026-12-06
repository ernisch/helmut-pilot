"use strict";
// Quellenabnahme Cem Ince — vollständiger isolierter Replay bis zur Kundenausgabe.
// ZWECK: reproduzierbare Abnahme je Pflichtquelle (bmas, bundesregierung, bundestag)
// über ALLE Zeitfenster mit virtueller Uhr und den echten Handlern/Pfaden.
// GRENZEN: ausschließlich Repo-Fixtures; keine Netz-, DB- oder Modellzugriffe
//   (Queue/Speicher/Modell sind vorhandene Doubles). Kein PostgreSQL-PASS.
// EHRLICHKEIT: PASS belegt nur den SOFTWARE-Weg, nie einen Produktionsnachweis.
//   bmas/bundesregierung haben KEIN reales RSS-Original -> UNKNOWN (synthetischer Inhalt).
//   bundestag nutzt das echte HIB-Original (Fixtures quelleninhalt-20261107).
// AUSFÜHREN: node scripts/lokal.js scripts/quellenabnahme-cem-ince-replay.js
// Aufruf nur über scripts/lokal.js (HELMUT_LOKALER_SCHUTZ, Netzschutz).
const A = require("node:assert/strict"), http = require("node:http"), https = require("node:https");
const S = require("../lib/helmut/storage"), P = require("../lib/helmut/scalable-pipeline");
const R = require("../lib/helmut/roh-quellenstaende"), Dd = require("../lib/helmut/dedup");
const Sched = require("../lib/helmut/scheduler"), V = require("../lib/helmut/quellen-versorgungsstand");
const QT = require("../lib/helmut/quellen-tagesbetrieb"), F = require("../lib/helmut/quellen-faelligkeit");
const U = require("../lib/helmut/understanding"), AI = require("../lib/helmut/ai");
const L = require("../lib/helmut/lage"), B = require("../lib/helmut/briefing-speicher");
const M = require("../lib/helmut/morgenversorgung"), BL = require("../lib/helmut/briefing-lauf");
const C = require("../lib/helmut/briefingContract"), D = require("../lib/helmut/tagespaket-auslieferung");
const fixture = require("./fixtures/morgen-reparatur-replay"), { welt, clone } = fixture;

const TAG = "2026-11-07";
const profil = Object.freeze({ id: "cem-ince", fullName: "Cem Ince", name: "Cem Ince", party: "Die Linke",
  faction: "Die Linke", parliamentType: "Bundestag", politicalLevel: "Bund", state: "Niedersachsen",
  constituency: "Salzgitter-Wolfenbüttel", committees: ["Arbeit und Soziales"],
  focusTopics: ["Arbeit", "Soziales", "Bürgergeld", "Mindestlohn", "Pflege", "Rente"],
  topicPriorities: { Arbeit: 5, Soziales: 5 }, profileActive: true });
const env = { ...fixture.env };
const EchtDate = Date, restores = [];
let clock = Date.parse(TAG + "T00:00:00Z");
const now = () => clock;
function ersetze(o, n, v) { const old = o[n]; o[n] = v; restores.push(() => { o[n] = old; }); }
const verboten = () => A.fail("Kein externer Netz-/Modell-/DB-Zugriff");

// ECHTE öffentliche Originale (Fixtures quelleninhalt-20261107). Kein Live-Abruf.
const hibItem = { title: "Linke fragt nach Zwangsräumungen",
  summary: 'Recht und Verbraucherschutz/KleineAnfrage Die "Wohnungslosigkeit infolge von Zwangsräumungen" macht die Fraktion Die Linke zum Thema einer Kleinen Anfrage .',
  url: "https://www.bundestag.de/presse/hib/kurzmeldungen-1231790", sourceName: "Deutscher Bundestag",
  sourceId: "bundestag", sourceType: "bundestag", linkType: "direct",
  publishedAt: "2026-11-06T15:46:00Z", retrievedAt: TAG + "T00:00:00Z" };
const dgbItem = { title: "Dritte Tarifrunde im Gebäudereiniger-Handwerk endet ohne Ergebnis",
  summary: "Die dritte Tarifrunde im Gebäudereiniger-Handwerk ist ohne Ergebnis zu Ende gegangen. Die IG BAU hält das neue Arbeitgeber-Angebot für völlig inakzeptabel und zeigt sich kampfbereit. Der aktuelle Tarifvertrag läuft Ende Dezember aus, die Friedenspflicht endet am 31. Dezember.",
  url: "https://www.dgb.de/service/weiterer-service/tarifmeldungen/tarifmeldung/dritte-tarifrunde-im-gebaeudereiniger-handwerk-endet-ohne-ergebnis/", sourceName: "Deutscher Gewerkschaftsbund | DGB",
  sourceId: "dgb", sourceType: "association", linkType: "direct",
  publishedAt: "2026-11-06T09:26:29Z", retrievedAt: TAG + "T00:00:00Z" };
const HIB_IDS = new Set(["bundestag", "general-hib", "process-hib-arbeit-soziales"]);
// Für die Abnahme zaehlt der direkte amtliche hib-Feed "bundestag"; die beiden
// hib-Google-Derivate bekommen KEIN echtes Original (nur Suchtreffer, kein Feed).
const SYNTH = new Set(["bmas", "bundesregierung"]);
function hibFuer(quelle) {
  const pfad = quelle.id === "general-hib" ? "rp-general-hib"
    : quelle.id === "process-hib-arbeit-soziales" ? "rp-process-hib-arbeit-soziales" : "rp-bundestag";
  return { ...clone(hibItem), sourceId: quelle.id, retrievalPathId: pfad };
}
function synthetisch(quelle) {
  // Kein reales RSS-Original vorhanden: Inhalt bleibt bewusst deklariert
  // synthetisch (Abnahme UNKNOWN), muss aber den fachlichen Profilbezug tragen,
  // damit der reale Lage-/Paket-/Kundenpfad bis zur Ausgabe durchlaufen wird.
  const byId = {
    bmas: { title: "BMAS legt Eckpunkte zu Mindestlohn und Tarifbindung vor",
      summary: "Das Bundesministerium fuer Arbeit und Soziales hat Eckpunkte zur Staerkung der Tarifbindung und zur Anpassung des Mindestlohns vorgelegt. Beschaeftigte und Gewerkschaften fordern Nachbesserungen." },
    bundesregierung: { title: "Bundesregierung beschliesst Anpassung beim Buergergeld",
      summary: "Die Bundesregierung hat eine Anpassung beim Buergergeld beschlossen. Der Ausschuss fuer Arbeit und Soziales beriet die Vorlage; Beschaeftigte und Betroffene warten auf Klarheit." }
  };
  const inhalt = byId[quelle.id] || { title: `Replay Hinweis ${quelle.id}`, summary: `Isolierter Replayinhalt fuer ${quelle.id}.` };
  return { title: inhalt.title, summary: inhalt.summary,
    url: `https://replay.invalid/${encodeURIComponent(quelle.id)}`, sourceName: quelle.name || quelle.id,
    sourceId: quelle.id, sourceType: quelle.type || "news", linkType: "direct",
    publishedAt: "2026-11-06T20:00:00Z", retrievedAt: TAG + "T00:00:00Z" };
}
function crawlDouble(quelle) {
  if (quelle.id === "bundestag") return { ok: true, status: "ok", items: [hibFuer(quelle)], herkunft: "echt-hib" };
  if (quelle.id === "dgb") return { ok: true, status: "ok", items: [clone(dgbItem)], herkunft: "echt-dgb" };
  if (SYNTH.has(quelle.id)) return { ok: true, status: "ok", items: [synthetisch(quelle)], herkunft: "synthetisch" };
  return { ok: false, status: "error", error: "kein-lokales-original", items: [], herkunft: "unbekannt" };
}
function persistDouble(w) {
  return async items => {
    const rows = items.map(Dd.toRawDocumentRow).filter(Boolean);
    for (const row of rows) { const h = R.standHash(row); w.archive.set(row.id + ":" + h, clone(row)); w.canonical.set(row.id, clone(row)); }
    return { ok: true, neuIds: rows.map(r => r.id), bestaetigteIds: rows.map(r => r.id), vorhandene: 0,
      fundstellenBestaetigt: true, quellenstaende: Object.fromEntries(rows.map(r => [r.id, R.standHash(r)])),
      quellenversionen: rows.map(r => ({ id: r.id, stand: R.standHash(r) })) };
  };
}
// Tag als ganzes Wort aus dem echten Auszug (Fachthemenbindung).
function tagAus(summary) {
  const woerter = String(summary || "").match(/[\p{L}\p{M}]{4,64}/gu) || [];
  return woerter[0] || null;
}
function verstehensDouble(w) {
  return async (docs, options) => {
    A.equal(docs.length, 1, "Einzelartikeljob");
    const doc = docs[0], tag = tagAus(doc.summary);
    A(tag, "Auszug ohne Fachthemenwort: " + doc.id);
    w.verstehenAufrufe = (w.verstehenAufrufe || 0) + 1;
    const vorgangId = "vg-cem-" + doc.id.slice(-12);
    let state = "offen";
    const vertrag = { reserviere: async () => { A.equal(state, "offen"); state = "reserviert"; return { erlaubt: true, fencing: 1 }; },
      modellstart: async () => { A.equal(state, "reserviert"); state = "modell"; return { erlaubt: true }; },
      schreibrecht: async () => { A.equal(state, "modell"); return { erlaubt: true }; },
      speichere: async ({ ko }) => { A.equal(state, "modell"); state = "gespeichert"; w.kos.set(ko.id, clone(ko)); return { gespeichert: true, pruefbar: true }; },
      vormerkungLese: async () => ({ verfuegbar: true, vorhanden: false, fehlversuche: 0 }),
      vormerkungLoese: async () => {}, vormerkungErhoehe: async () => {},
      ausgangUnbekannt: async () => { state = "unbekannt"; },
      freigabe: () => A.fail("Keine allgemeine Wiederfreigabe"), freigabeOhneAufruf: () => A.fail("Kein zweiter Modellversuch") };
    const deps = { canSpend: async () => ({ allowed: true }), modelName: () => "offline-replay", logSkip: () => {},
      findVorgangCandidates: async () => [], listVorgangDocuments: async () => [], markFailed: async () => {},
      save: () => A.fail("CAS-Bypass"), saveSources: async (id, sources) => { w.sources.set(id, clone(sources)); return { saved: sources.length }; },
      requestUnderstanding: async prompt => { A.equal(state, "modell"); A(prompt.includes('"quelle_id"')); A(prompt.includes(doc.id));
        return { headline: doc.title, display_title: doc.title, display_summary: doc.summary, was_ist_passiert: doc.summary,
          warum_wichtig: "Der Vorgang betrifft die parlamentarische Arbeit im Ausschuss fuer Arbeit und Soziales.",
          wer_ist_betroffen: "Beschaeftigte und Betroffene im Themenfeld.", handlungsempfehlung: "Den Vorgang beobachten; eine Entscheidung steht aus.",
          why_relevant: "Die Quelle nennt einen parlamentarischen Vorgang.", zeitdruck: "keiner", confidence_score: 80,
          parteien: [], ausschuesse: [], ministerien: [], risiken: [], chancen: [], action_items: [], tags: [tag],
          fachthemen_belege: [{ tag, quelle_id: doc.id, feld: "auszug", passage: doc.summary }] }; } };
    const r = await U.understandOneCluster({ documents: docs }, deps, { ...options, vorgangId, vertrag });
    A.equal(r.status, "saved", JSON.stringify(r)); A.equal(state, "gespeichert");
    return { processed: 1, counts: { saved: 1 }, results: [r] };
  };
}

async function claimAny(w, typen) { for (const t of typen) { const r = await w.claim(t); if (r) return r; } return null; }
async function ausfuehren(w, row) {
  try { return await P.fuehreAuftragAus({ auftrag: row, besitzer: "replay", restzeitMs: 120000, deps: w.deps }); }
  catch (e) { return { ausgang: "wurf", fehler: String(e && e.message) }; }
}
async function arbeite(w, typen, bisMs, log) {
  let claims = 0, guard = 0;
  for (;;) {
    if (guard++ > 80000) { console.log("GUARD", log); break; }
    const row = await claimAny(w, typen);
    if (row) { claims++; await ausfuehren(w, row); continue; }
    const pending = w.jobs().filter(j => typen.includes(j.job_type) && j.status === "wartend");
    if (!pending.length) break;
    const next = Math.min(...pending.map(j => Date.parse(j.due_at)));
    if (!Number.isFinite(next)) break;
    if (next > bisMs) { clock = bisMs; break; }
    if (next <= clock) { console.log("STAU", log, pending.slice(0, 3).map(j => j.payload?.quelle?.id + "@" + j.due_at)); break; }
    clock = next;
  }
  console.log("arbeite", log, "claims=" + claims, "uhr=" + new Date(clock).toISOString());
  return claims;
}

function lageSpeicher(w) {
  ersetze(S, "v3StoreReady", () => true);
  ersetze(S, "listSourceArchitectureRows", async () => clone(w.catalog));
  ersetze(S, "listKnowledgeObjects", async () => [...w.kos.values()].map(clone));
  ersetze(S, "listMatchingResults", async ({ userId }) => { A.equal(userId, profil.id); return [...w.kos.values()].map(k => ({ knowledge_object_id: k.id })); });
  ersetze(S, "getSourcesForVorgang", async vg => { const ko = [...w.kos.values()].find(k => k.vorgang_id === vg); return clone(w.sources.get(ko?.id) || []); });
  ersetze(S, "listAktuelleLageQuellen", require("./fixtures/lage-quellenmetadaten")(() => [...w.kos.values()], vg => S.getSourcesForVorgang(vg)));
  const rs = { assertTenant: S.assertTenant,
    getRenderedBriefingV3: async (id, slot, tag) => { A.equal(id, profil.id); return clone(w.rendered.get(`bf-${id}-${slot}-${tag}`) || null); },
    insertRenderedBriefingV3: async row => { A(!w.rendered.has(row.id)); w.rendered.set(row.id, clone(row)); return { saved: true }; },
    saveRenderedBriefingV3: async row => { w.rendered.set(row.id, clone(row)); return { saved: true }; },
    ergaenzeUnvollstaendigesBriefing: async (before, after) => { A.deepEqual(w.rendered.get(before.id), before);
      w.rendered.set(after.id, clone(after)); return { saved: true }; } };
  for (const n of ["getRenderedBriefingV3", "saveRenderedBriefingV3", "insertRenderedBriefingV3"]) ersetze(S, n, rs[n]);
  ersetze(S, "acquirePipelineLock", async () => true); ersetze(S, "releasePipelineLock", async () => {});
  ersetze(S, "canSpendLlmForTenant", async () => ({ allowed: true }));
  ersetze(S, "getLageVerarbeitungsbeleg", async (_u, id) => clone(w.rendered.get(id) || null));
  ersetze(S, "insertLageVerarbeitungsbeleg", async row => { A(!w.rendered.has(row.id)); w.rendered.set(row.id, clone(row)); return { saved: true }; });
  ersetze(AI, "generateLageBriefing", async (input, p, opts) => {
    A.equal(p.id, profil.id); A(input.length > 0); w.lageCalls++;
    const paragraphs = input.slice(0, 2).map(v => ({ text: v.quellenbelege[0].titel, vorgang_ids: [v.vorgang_id],
      quellen_ids: [v.quellenbelege[0].quelle_id], belegstellen: [{ quelle_id: v.quellenbelege[0].quelle_id, text: v.quellenbelege[0].titel }] }));
    await opts.onDraft({ paragraphs }); await opts.beforeReview(); await opts.onReview({ synthetisch: true });
    return { paragraphs, qualitaet: { version: require("../lib/helmut/lage-textqualitaet").VERSION }, model: "offline-replay" }; });
  return rs;
}
async function paket(w, versorgung, lage, tag) {
  const kos = [...w.kos.values()], sources = Object.fromEntries(kos.map(k => [k.vorgang_id, clone(w.sources.get(k.id))]));
  const briefing = C.buildContractFromKnowledgeObjects(profil, kos, sources, { now: new Date(), versorgung });
  A(briefing.items.length > 0, "Briefing ohne Items");
  const result = await M.speicherePaket({ profile: profil, userId: profil.id, briefing, lageAnsicht: lage, storage: w.renderStorage, tag, now: new Date() });
  const receipt = BL.quittung({ tenantId: profil.id, berlinTag: tag, erzeugtAm: new Date(), status: BL.STATUS_ERFOLG,
    ausgabeBeleg: result.ausgabeBeleg, fensterStart: tag + "T00:00:00Z" });
  const id = BL.laufId(profil.id, tag);
  w.rendered.set(id, { id, user_id: profil.id, slot: BL.SLOT_ERFOLG, generated_at: new Date().toISOString(), payload: receipt });
  return result;
}

async function main() {
  A.equal(process.env.HELMUT_LOKALER_SCHUTZ, "aktiv", "Aufruf nur über scripts/lokal.js");
  Object.assign(process.env, env);
  globalThis.Date = new Proxy(EchtDate, { get: (t, k, r) => k === "now" ? now : Reflect.get(t, k, r),
    construct: (t, a, c) => Reflect.construct(t, a.length ? a : [clock], c) });
  ersetze(globalThis, "fetch", verboten);  ersetze(http, "request", verboten); ersetze(http, "get", verboten);
  ersetze(https, "request", verboten); ersetze(https, "get", verboten);
  ersetze(S, "supabaseRequest", verboten); ersetze(AI, "requestStructuredJson", verboten);

  const w = welt(now);
  const quellen = await Sched.getSourcesForProfile(profil);
  console.log("Planquellen:", quellen.length);
  const planned = await P.planeArbeit({ jetztMs: now(), env, ganztags: true,
    deps: { now, listFullProfiles: async () => [clone(profil)], quellenFuerProfil: async () => clone(quellen),
      enqueue: w.enqueue, planungsrest: w.journal } });
  A.equal(planned.ok, true, JSON.stringify(planned));
  const plan = await w.journal.lesen(TAG);
  const sourcePlan = plan.auftraege.filter(j => j.jobType === "source_fetch");
  const typen = [...new Set(plan.auftraege.map(j => j.jobType))];
  console.log("Plan:", sourcePlan.length, "source_fetch | Typen:", JSON.stringify(typen));

  const herkunft = new Map();
  for (const src of quellen) { const r = crawlDouble(src); herkunft.set(src.id, r.herkunft); }
  const pers = persistDouble(w);
  Object.assign(w.deps, {
    ...w.deps,
    getActiveProfile: async id => (id === profil.id ? clone(profil) : null),
    matching: async ({ profile: p }) => ({ matched: require("../lib/helmut/matching").matchProfileToKnowledgeObjects(p, [...w.kos.values()]).length }),
    decisions: async ({ profile: p }) => ({ count: require("../lib/helmut/decisions").decideForUser(p, [...w.kos.values()], { userId: p.id }).length }),
    crawlAllSources: async ([quelle]) => { const r = crawlDouble(quelle); return { rawItems: clone(r.items || []),
      results: [{ ok: r.ok, status: r.status, ...(r.error ? { error: r.error } : {}), items: clone(r.items || []) }] }; },
    persistRohdokumente: pers,
    eagerUnderstanding: verstehensDouble(w)
  });

  // Alle Zeitfenster des Tages bis zum Abschluss der Quellen-/Analyse-/Projektionsarbeit.
  await arbeite(w, ["source_fetch", "document_understanding", "mandate_projection"], Date.parse(TAG + "T23:59:00Z"), "tag");

  // Endzustand je Quelle.
  const byQuelle = new Map();
  for (const j of w.jobs().filter(x => x.job_type === "source_fetch")) {
    const qid = j.payload?.quelle?.id || "?";
    const beleg = w.store.get(F.speicher({ request: w.request, storeId: "main" }).id(j.id));
    const art = beleg?.data?.ergebnis?.art || null;
    const e = byQuelle.get(qid) || { id: qid, jobs: 0, erledigt: 0, fehlgeschlagen: 0, sonst: 0, arten: {}, rohIds: 0, analyse: 0, herkunft: herkunft.get(qid) || "unbekannt" };
    e.jobs++;
    if (j.status === "erledigt") e.erledigt++; else if (j.status === "fehlgeschlagen") e.fehlgeschlagen++; else e.sonst++;
    if (art) e.arten[art] = (e.arten[art] || 0) + 1;
    e.rohIds = Math.max(e.rohIds, beleg?.data?.ergebnis?.rohIds?.length || 0);
    e.analyse = Math.max(e.analyse, beleg?.data?.ergebnis?.analyse?.length || 0);
    byQuelle.set(qid, e);
  }

  // Versorgung am Redaktionsschluss (jetztMs >= schnitt; quellenBis exakt schnitt).
  const schnitt = QT.zeiten(Date.parse(TAG + "T05:45:00Z")).redaktionsschluss;
  const jetztVersorgung = Math.max(clock, schnitt + 60000);
  const vz = await V.lese({ mandat: profil.id, jetztMs: jetztVersorgung, quellenBis: schnitt, env,
    deps: { request: w.request, planungsrest: { lesen: async () => plan }, offeneVorbedingungen: w.offeneVorbedingungen } });
  console.log("V.lese:", JSON.stringify({ zustand: vz.zustand, pflicht: vz.pflichtAbrufabdeckung, abruf: vz.abrufabdeckung }));

  // Kundenausgabe am Morgen (virtuelle Uhr auf den echten Ausgabepunkt).
  clock = Date.parse(TAG + "T05:45:00Z");
  const healthy = await V.lese({ mandat: profil.id, jetztMs: clock, quellenBis: schnitt, env,
    deps: { request: w.request, planungsrest: { lesen: async () => plan }, offeneVorbedingungen: w.offeneVorbedingungen } });
  A.equal(healthy.zustand, "kein-bekannter-rueckstand", JSON.stringify(healthy));
  A.deepEqual(healthy.pflichtAbrufabdeckung, { geplant: 3, bestaetigt: 3, geliefert: 3 });
  const rs = lageSpeicher(w); w.renderStorage = rs;
  const lage = await L.buildLageBriefing(profil, { now: new Date(), quellenBis: clock, versorgung: healthy });
  A.equal(lage.available, true, JSON.stringify(lage.paketStatus || lage));
  clock = Date.parse(TAG + "T06:10:00Z");
  const cachedLage = await L.buildLageBriefing(profil, { cacheOnly: true, now: new Date(), quellenBis: schnitt, versorgung: healthy });
  A.equal(cachedLage.fromCache, true, "Lage muss aus dem Cache kommen");
  const saved = await paket(w, healthy, cachedLage, TAG);
  clock = Date.parse(TAG + "T06:32:00Z");
  const reader = await D.lese({ userId: profil.id, profile: profil, now: new Date(), storage: w.renderStorage });
  A.equal(reader.briefing.paketStatus.vollstaendig, true, JSON.stringify(reader.briefing.paketStatus));
  A.equal(reader.briefing.paketStatus.quittungGebunden, true);

  // ---------- Abnahme je Quelle, ehrlich klassifiziert ----------
  // PASS   = echtes Original + voller Softwareweg bis zur Kundenausgabe (nur Replay, kein Produktionsnachweis)
  // UNKNOWN= kein reales Original (externer Replay-Mangel) ODER Inhalt synthetisch (nur Softwareweg belegt)
  // FAIL   = Inhalt vorhanden, Softwareweg gescheitert (muss leer bleiben)
  const PFLICHT = new Set(["bmas", "bundesregierung", "bundestag"]);
  const hatInhalt = e => Object.keys(e.arten).some(a => a !== "abruf-unbestaetigt" && a !== "teilweise");
  const detail = [], softwareFail = [];
  for (const e of byQuelle.values()) {
    const mitInhalt = e.erledigt > 0 && hatInhalt(e);
    if (mitInhalt && e.herkunft.startsWith("echt")) {
      e.abnahme = "PASS"; e.grund = "echtes Original; voller Softwareweg bis Kundenausgabe (isolierter Replay)";
    } else if (mitInhalt && e.herkunft === "synthetisch") {
      e.abnahme = "UNKNOWN"; e.grund = "kein reales Original; Inhalt synthetisch, nur Softwareweg belegt";
    } else if (e.herkunft === "unbekannt") {
      e.abnahme = "UNKNOWN"; e.grund = "kein lokales Original im Replay; externe Quelle nicht bewertet";
    } else if (e.fehlgeschlagen > 0) {
      e.abnahme = "FAIL"; e.grund = "Inhalt vorhanden, Auftrag fehlgeschlagen"; softwareFail.push(e.id);
    } else {
      e.abnahme = "UNKNOWN"; e.grund = "kein eindeutiges Ergebnis";
    }
    detail.push({ id: e.id, herkunft: e.herkunft, jobs: e.jobs, erledigt: e.erledigt,
      fehlgeschlagen: e.fehlgeschlagen, arten: e.arten, abnahme: e.abnahme, grund: e.grund, pflicht: PFLICHT.has(e.id) });
  }
  const pflichtAbnahme = detail.filter(d => d.pflicht);
  const gruppen = {}; for (const d of detail) (gruppen[d.abnahme] = gruppen[d.abnahme] || []).push(d.id);
  const belegarten = {}; for (const e of byQuelle.values()) for (const [a, n] of Object.entries(e.arten)) belegarten[a] = (belegarten[a] || 0) + n;
  const sf = w.jobs().filter(j => j.job_type === "source_fetch");
  const sfStatus = {}; for (const j of sf) sfStatus[j.status] = (sfStatus[j.status] || 0) + 1;

  console.log("Pflichtquellen:", JSON.stringify(pflichtAbnahme.map(d => ({ id: d.id, abnahme: d.abnahme, herkunft: d.herkunft }))));
  console.log("Belegarten:", JSON.stringify(belegarten), "| source_fetch-Status:", JSON.stringify(sfStatus));
  console.log("Gruppen:", JSON.stringify(Object.fromEntries(Object.entries(gruppen).map(([k, v]) => [k, v.length]))),
    "| FAIL-software:", JSON.stringify(softwareFail));
  console.log("Kunde:", JSON.stringify({ vollstaendig: reader.briefing.paketStatus.vollstaendig,
    quittungGebunden: reader.briefing.paketStatus.quittungGebunden, lageParas: lage.paragraphs?.length }),
    "| KO:", w.kos.size, "| lageCalls:", w.lageCalls, "| verstehensAufrufe:", w.verstehenAufrufe || 0);

  const final = {
    ergebnis: softwareFail.length ? "FAIL" : "bestanden",
    profil: profil.id, tag: TAG,
    plan: { quellen: quellen.length, sourceFetch: sourcePlan.length },
    pflichtquellenAbnahme: pflichtAbnahme.map(d => ({ id: d.id, abnahme: d.abnahme, herkunft: d.herkunft, grund: d.grund })),
    lageAbsaetze: lage.paragraphs?.length,
    kundenausgabe: { vollstaendig: reader.briefing.paketStatus.vollstaendig, quittungGebunden: reader.briefing.paketStatus.quittungGebunden },
    versorgung: { zustand: healthy.zustand, pflichtAbrufabdeckung: healthy.pflichtAbrufabdeckung },
    gruppen: Object.fromEntries(Object.entries(gruppen).map(([k, v]) => [k, v.length])),
    belegarten, softwareFail,
    externeLuecken: detail.filter(d => d.herkunft === "unbekannt").length,
    synthetisch: detail.filter(d => d.herkunft === "synthetisch").map(d => d.id),
    echteOriginale: detail.filter(d => d.herkunft.startsWith("echt")).map(d => d.id),
    modelldoubles: { verstehen: w.verstehenAufrufe || 0, lage: w.lageCalls },
    echteModellaufrufe: 0, externesNetz: 0, datenbank: "Doubles, kein PostgreSQL-PASS",
    hinweis: "Isolierter Replay: PASS belegt nur den Softwareweg, KEIN Produktionsnachweis; bmas/bundesregierung nur UNKNOWN (kein reales Original)",
    fachlicheAbnahme: "offen"
  };
  console.log("FINAL:", JSON.stringify(final));
}
main().catch(e => { console.error(e.stack); process.exitCode = 1; }).finally(() => {
  while (restores.length) restores.pop()(); globalThis.Date = EchtDate;
});
