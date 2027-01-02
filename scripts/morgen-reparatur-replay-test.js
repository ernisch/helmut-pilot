"use strict";
// Geprüft wird hier die Reparaturkette am Morgen, nicht das Nutzungsrecht: Die Beispieladressen sind inzwischen gesperrt.
// Die Anzeigesperre selbst prüft quellenrechte-anzeige-test.js.
require("./fixtures/abbau-e-altbestand").imKatalog(); // Testdaten: Quellen, die Schritt E aus dem Katalog nahm.
require("./fixtures/quellenrechte-offen")();

// Beschleunigter, kleiner Reparaturmorgen auf dem ausgecheckten Code.
// Echte Source-/Understandinghandler, Archiv-, Versorgungs-, Lage-, Paket- und
// normaler Kundenleser; bestehende Aussendoubles fuer Queue, Speicher und Modelle.
// KEIN Live-, PostgreSQL-, Mengen-, Lizenz-, Kosten- oder redaktioneller PASS.
// Nur drei ausgewaehlte Pflichtquellen / fuenf synthetische Fassungen, nicht12/52.
// Alte EU-UNKNOWN-Ausgaenge werden hier weder repariert noch wieder gestartet.
const A = require("node:assert/strict"), http = require("node:http"), https = require("node:https");
const S = require("../lib/helmut/storage"), AI = require("../lib/helmut/ai");
const P = require("../lib/helmut/scalable-pipeline"), R = require("../lib/helmut/roh-quellenstaende");
const V = require("../lib/helmut/quellen-versorgungsstand"), F = require("../lib/helmut/quellen-faelligkeit");
const L = require("../lib/helmut/lage"), B = require("../lib/helmut/briefing-speicher");
const M = require("../lib/helmut/morgenversorgung"), BL = require("../lib/helmut/briefing-lauf");
const C = require("../lib/helmut/briefingContract"), D = require("../lib/helmut/tagespaket-auslieferung");
const Q = require("../lib/helmut/quellen-automatik"), W = require("../lib/helmut/quellen-arbeitsfenster");
const BTpdf = require("../lib/helmut/quellen-bundestag-termine-pdf");
const fixture = require("./fixtures/morgen-reparatur-replay"), { profile, env, clone } = fixture;
const prod = require("./fixtures/produktionsstand-20261206");
const EchtDate = Date, savedEnv = { ...process.env }, restores = [];
let clock = Date.parse("2026-11-28T22:00:00Z"), groups = 0;
const now = () => clock;
function setze(iso) { const next = EchtDate.parse(iso); A(next >= clock); clock = next; }
function ersetze(object, name, value) { const old = object[name]; object[name] = value; restores.push(() => { object[name] = old; }); }
const verboten = () => A.fail("Kein externer Netz-/Modell-/Dateispeicherzugriff im lokalen Replay");
function pass(name) { groups++; console.log("PASS " + name); }
const tag = "2026-11-29";
const offsetZeitformat = process.argv.length === 3 && process.argv[2] === "--zeitformat=offset";
A(process.argv.length === 2 || offsetZeitformat, "Unbekannte Replayoption");

async function gate(w) {
  const oldRun = { runId: "synthetischer-unknown-28nov", process: "warteschlange-crawl", status: "running",
    startedAt: "2026-11-28T15:45:00Z", finishedAt: null };
  const oldCounters = [{ schluessel: "quellenarbeit|fenster", verbraucht: 1 },
    { schluessel: "quellenarbeit|slot|15:45", verbraucht: 1 }];
  const old = clone({ oldRun, oldCounters }); let reserved = 0;
  const deps = { leseLaeufe: async ({ process: typ }) => typ === oldRun.process ? [clone(oldRun)] : [],
    journal: { lesen: async () => null, offene: async () => ({ plaene: [], weitereVorhanden: false }) },
    request: async endpoint => {
      const u = new URL(endpoint, "https://offline.invalid"); A.equal(u.pathname, "/rest/v1/helmut_anbieter_fenster");
      return u.searchParams.get("fenster_start") === "eq.2026-11-28T00:00:00Z" ? clone(oldCounters) : [];
    } };
  const run = arbeit => W.fuehreAus({ env: { ...env, HELMUT_SOURCE_MODE: "off", HELMUT_JOB_DISPATCH_MODE: "off" },
    ganztags: true, arbeit, deps: { now, bereitschaft: async () => ({ bereit: true }),
      automatik: () => Q.pruefe({ env, now, deps }), klassen: w.deps.klassen,
      reserviere: async () => { reserved++; return { verfuegbar: true, erlaubt: true }; } } });
  A.equal((await run(verboten)).grund, "automatik-unbekannt"); A.equal(reserved, 0);
  setze(tag + "T00:00:00Z");
  let started = false;
  const result = await run(async () => { started = true; return { ok: true }; });
  A.equal(result.ok, true); A.equal(started, true); A.equal(reserved, 3);
  A.deepEqual({ oldRun, oldCounters }, old);
  pass("28Nov UNKNOWN stoppt vor Reserve; neuer UTC-Tag startet regulär ohne alte Quittung/Zähler umzuschreiben");
}

async function ausfuehren(w, type) {
  const row = await w.claim(type); A(row, "Faelliger Auftrag " + type);
  const r = await P.fuehreAuftragAus({ auftrag: row, besitzer: "replay", restzeitMs: 120000, deps: w.deps });
  A.equal(r.ausgang, "erledigt", JSON.stringify(r)); return row;
}

async function quellenUndAnalysen(w) {
  // Alte1/1Diagnosen gehoeren weiterhin zum28Nov. Kein Reset und kein Retry.
  // Ihre Schluessel sind dieselbe Fassung PLUS |eingangsfehler.
  const oldJobs = [];
  for (const doc of w.docs) {
    const job = P.einzelArtikelAuftrag({ id: doc.id, stand: R.standHash(doc), fenster: "2026-11-28T00Z",
      maxAttempts: 1, payload: { artikelFehler: "quellenstand-nicht-bestaetigt" } });
    job.idempotencyKey += "|eingangsfehler";
    await w.enqueue(job);
  }
  for (let i = 0; i < 5; i++) {
    const row = await w.claim("document_understanding");
    const r = await P.fuehreAuftragAus({ auftrag: row, besitzer: "replay", deps: w.deps });
    A.equal(r.ausgang, "endgueltig-fehlgeschlagen"); oldJobs.push(w.jobs().find(j => j.id === row.id));
  }
  A.equal(w.calls.length, 0);
  const oldHash = B.hash(oldJobs), archiveHash = B.hash([...w.archive]);
  const receiptStore = F.speicher({ request: w.request, storeId: "main", now });
  const oldSource = { id: "11111111-1111-4111-8111-111111111111", tenantId: null,
    firstDueAt: "2026-11-28T21:00:00Z", payload: { art: "geteilt", quelle: clone(w.katalogQuellen[1]) } };
  const oldReceipt = await receiptStore.sichern(oldSource, { art: "keine-funde", rohIds: [], analyse: [] }, now());
  A(F.belegGueltig(oldReceipt, oldSource));
  w.oldReceipt = clone(w.store.get(receiptStore.id(oldSource.id)));
  await gate(w);
  const planned = await P.planeArbeit({ jetztMs: now(), env, ganztags: true,
    deps: { now, listFullProfiles: async () => [clone(profile)], quellenFuerProfil: async () => clone(w.katalogQuellen),
      enqueue: w.enqueue, planungsrest: w.journal } });
  A.equal(planned.ok, true); w.plan = await w.journal.lesen(tag);
  const sourcePlan = w.plan.auftraege.filter(j => j.jobType === "source_fetch");
  A.equal(sourcePlan.length, 3, "Nur die drei ausgewaehlten Quellen, kein Gesamtplan");
  setze(tag + "T04:30:00Z");
  for (let i = 0; i < sourcePlan.length; i++) await ausfuehren(w, "source_fetch");
  const normals = w.jobs().filter(j => j.job_type === "document_understanding" && !j.payload.artikelFehler);
  A.equal(normals.length, 5); A(normals.every(j => j.status === "wartend"));
  A.equal(new Set(normals.map(j => j.idempotency_key)).size, 5);
  A.equal(w.originalReservations, 1, "Ein synthetisches Plenumoriginal");
  A.equal(B.hash(w.jobs().filter(j => j.payload.artikelFehler)), oldHash);
  const sourceRows = w.jobs().filter(j => j.job_type === "source_fetch");
  const receipts = sourceRows.map(j => w.store.get(F.speicher({ request: w.request, storeId: "main" }).id(j.id)));
  A(receipts.every(Boolean)); A.equal(receipts.flatMap(r => r.data.ergebnis.analyse || []).length, 5);
  for (const row of sourceRows) {
    const job = w.plan.auftraege.find(j => j.idempotencyKey === row.idempotency_key);
    A.deepEqual(row.payload.quelle, job.payload.quelle); A.equal(Date.parse(row.first_due_at), Date.parse(job.dueAt));
    A(F.belegGueltig(w.store.get(F.speicher({ request: w.request, storeId: "main" }).id(row.id)).data,
      P.normalisiereAuftrag(row)));
  }
  const plenum = receipts.find(r => r.data.ergebnis.art === "terminstand"); A(plenum);
  const stand = [...w.store.values()].find(r => r.data.sourceId === "bt-termine-plenum").data;
  A.equal(stand.documents.length, 1); A.equal(stand.plannedIsDecision, false);
  A.equal(stand.documents[0].meetings[0].day, "2026-12-01");
  pass("Neuer Quellenplan → drei echte Quellenhandler → fünf neue Normaljobs und belegtes synthetisches Plenum");
  w.versorgung = () => V.lese({ mandat: profile.id, jetztMs: now(), quellenBis: require("../lib/helmut/quellen-tagesbetrieb").zeiten(now()).redaktionsschluss,
    env, deps: { request: w.request, planungsrest: { lesen: async () => w.plan },
      offeneVorbedingungen: w.offeneVorbedingungen } });
  // Vor Redaktionsschluss darf auch ein fertiger Abruf keinen Morgen-PASS liefern.
  A.equal((await w.versorgung()).zustand, "unbekannt");
  for (let i = 0; i < normals.length; i++) await ausfuehren(w, "document_understanding");
  A.equal(w.calls.length, 5); A.equal(new Set(w.calls).size, 5); A.equal(w.kos.size, 5);
  A.equal(B.hash([...w.archive]), archiveHash);
  A.equal(B.hash(w.jobs().filter(j => j.payload.artikelFehler)), oldHash);
  // Ein weiterer normaler Abruf findet dieselben abgeschlossenen Keys wieder.
  const normalBefore = B.hash(w.jobs().filter(j => j.job_type === "document_understanding" && !j.payload.artikelFehler));
  const breg = sourceRows.find(j => j.payload.quelle.id === "bundesregierung");
  await P.HANDLER.source_fetch(P.normalisiereAuftrag({ ...breg, attempts: 1 }), w.deps, { auftragsDeadlineMs: now() + 120000 });
  A.equal(B.hash(w.jobs().filter(j => j.job_type === "document_understanding" && !j.payload.artikelFehler)), normalBefore);
  A.equal(w.calls.length, 5);
  A.deepEqual(w.store.get(w.oldReceipt.id), w.oldReceipt, "Alte28Nov-Quittung bleibt unveraendert");
  pass("Echte Understandinghandler speichern fünf Wissensobjekte; Altfehler/Archive bleiben unverändert, Wiederbeobachtung erzeugt keinen Modellstart");
  return receipts;
}

function lageSpeicher(w) {
  ersetze(S, "v3StoreReady", () => true);
  ersetze(S, "supabaseRequest", w.request);
  ersetze(S, "getStorageStatus", () => ({ backend: "supabase", storeId: "main" }));
  ersetze(S, "listKnowledgeObjects", async () => [...w.kos.values()].map(clone));
  ersetze(S, "listMatchingResults", async ({ userId }) => { A.equal(userId, profile.id); return [...w.kos.values()].map(k => ({ knowledge_object_id: k.id })); });
  ersetze(S, "getSourcesForVorgang", async vg => { const ko = [...w.kos.values()].find(k => k.vorgang_id === vg); return clone(w.sources.get(ko?.id) || []); });
  ersetze(S, "listAktuelleLageQuellen", require("./fixtures/lage-quellenmetadaten")(() => [...w.kos.values()], vg => S.getSourcesForVorgang(vg)));
  for (const name of ["getRenderedBriefingV3", "saveRenderedBriefingV3", "insertRenderedBriefingV3"])
    ersetze(S, name, w.renderStorage[name]);
  ersetze(S, "acquirePipelineLock", async () => true); ersetze(S, "releasePipelineLock", async () => {});
  ersetze(S, "canSpendLlmForTenant", async () => ({ allowed: true }));
  ersetze(S, "getLageVerarbeitungsbeleg", async (_uid, id) => clone(w.rendered.get(id) || null));
  ersetze(S, "insertLageVerarbeitungsbeleg", async row => { A(!w.rendered.has(row.id)); w.rendered.set(row.id, clone(row)); return { saved: true }; });
  ersetze(AI, "generateLageBriefing", async (input, p, opts) => {
    A.equal(p.id, profile.id); A(input.length > 0); w.lageCalls++;
    const paragraphs = input.slice(0, 2).map(v => ({ text: v.quellenbelege[0].titel,
      vorgang_ids: [v.vorgang_id], quellen_ids: [v.quellenbelege[0].quelle_id],
      belegstellen: [{ quelle_id: v.quellenbelege[0].quelle_id, text: v.quellenbelege[0].titel }] }));
    await opts.onDraft({ paragraphs }); await opts.beforeReview(); await opts.onReview({ synthetisch: true });
    return { paragraphs, qualitaet: { version: require("../lib/helmut/lage-textqualitaet").VERSION }, model: "offline-replay" };
  });
}

async function paket(w, versorgung, lage) {
  const kos = [...w.kos.values()], sources = Object.fromEntries(kos.map(k => [k.vorgang_id, clone(w.sources.get(k.id))]));
  const briefing = C.buildContractFromKnowledgeObjects(profile, kos, sources, { now: new Date(), versorgung });
  A(briefing.items.length > 0);
  if (versorgung.zustand === "kein-bekannter-rueckstand") {
    // Eine frische Quelle allein ist kein persoenlicher Tagesauftrag. Der
    // synthetische reine Beratungsstand darf korrekt als ruhiger Tag enden.
    A.equal(briefing.currentHelmutState.status, "empty", JSON.stringify(briefing.currentHelmutState));
    if (briefing.currentHelmutState.emptyState.kind !== "quiet") {
      const FT = require("../lib/helmut/understanding-fachthemen"), H = require("../lib/helmut/quellen-lektuerebeleg");
      for (const ko of kos) {
        const docs = sources[ko.vorgang_id], normalized = docs.map(d => ({ ...d,
          published_at: new Date(d.published_at).toISOString(), retrieved_at: new Date(d.retrieved_at).toISOString() }));
        const stored = ko.classification_confidence.helmut_fachthemen.belege[0].quellenHash;
        A.equal(H.quellenLektuereBeleg(H.quelleFuerPrompt(docs[0], 0, null, 0)).quellenHash, stored);
        A.notEqual(H.quellenLektuereBeleg(H.quelleFuerPrompt(docs[0])).quellenHash, stored);
        A.equal(FT.vollstaendigGebunden(ko, docs), false);
        A.equal(FT.vollstaendigGebunden(ko, normalized), true);
      }
      throw Error("REPRO: fünf native Fachbelege verlieren beim Rücklesen durch Z/.000Z-Zeitformatwechsel ihre Bindung; identische ISO-normalisierte Zeitinstanten bestehen");
    }
    A.equal(briefing.currentHelmutState.tagesAnlass, undefined);
  } else {
    A.equal(briefing.currentHelmutState.emptyState.kind, "gap");
  }
  const result = await M.speicherePaket({ profile, userId: profile.id, briefing, lageAnsicht: lage, storage: w.renderStorage,
    tag, now: new Date() });
  const receipt = BL.quittung({ tenantId: profile.id, berlinTag: tag, erzeugtAm: new Date(),
    status: BL.STATUS_ERFOLG, ausgabeBeleg: result.ausgabeBeleg, fensterStart: tag + "T00:00:00Z" });
  const id = BL.laufId(profile.id, tag);
  w.rendered.set(id, { id, user_id: profile.id, slot: BL.SLOT_ERFOLG, generated_at: new Date().toISOString(), payload: receipt });
  return result;
}

// Produktionsquittungen des Tages (aggregiert belegt) durch die reparierte
// Automatik-Entscheidung — dieselbe virtuelle Uhr, kein Netz/DB/Modell.
async function produktionsstand(p) {
  A.equal(p.laeufe.gesamt, p.fenster.verbraucht, "Tageslaeufe und Fenster muessen uebereinstimmen");
  A.equal(p.fenster.slotmarker, p.fenster.verbraucht, "Slotmarker und Fenster muessen uebereinstimmen");
  const fueller = p.laeufe.gesamt - 1;
  const von = Date.parse(p.laeufe.ersterStart), bis = Date.parse(p.laeufe.letzterTerminalerStart);
  // Die 74 frueheren Tageslaeufe sind als Aggregat belegt (Erststart/letzter terminaler
  // Start); nur der NEUESTE Lauf — die echte Waise — geht einzeln in die Entscheidung ein.
  const laeufe = Array.from({ length: fueller }, (_, i) => {
    const start = new Date(von + Math.floor((bis - von) * i / fueller));
    return { runId: "crawl-aggregat-" + i, process: "warteschlange-crawl", status: "success", reason: null,
      startedAt: start.toISOString(), finishedAt: new Date(start.getTime() + 20000).toISOString() };
  });
  laeufe.push({ ...p.laeufe.letzter });
  const konten = [{ schluessel: "quellenarbeit|fenster", verbraucht: p.fenster.verbraucht },
    ...Array.from({ length: p.fenster.slotmarker }, (_, i) => ({ schluessel: "quellenarbeit|slot|aggregat-" + i, verbraucht: 1 }))];
  const plan = { zustand: p.plan.zustand, cursor: p.plan.cursor,
    auftraege: Array.from({ length: p.plan.auftraege }, (_, i) => ({ idempotencyKey: "p" + i })) };
  const welt = (faellig = []) => ({ laeufe, deps: {
    leseLaeufe: async ({ process: typ }) => clone(laeufe.filter(r => r.process === typ)),
    journal: { lesen: async () => clone(plan), offene: async () => ({ plaene: [], weitereVorhanden: false }) },
    request: async url => {
      if (url.startsWith("/rest/v1/helmut_anbieter_fenster?")) return clone(konten);
      if (url.includes("status=eq.fehlgeschlagen")) return [];
      if (url.includes("job_type=in.")) return clone(faellig);
      if (url.includes("status=in.(wartend,laeuft)")) return faellig.length ? [{ id: "produktions-rest" }] : [];
      return [];
    } } });
  setze(p.belegtAmUtc);
  const ruhig = welt();
  A.equal((await Q.pruefe({ env, now, deps: ruhig.deps })).grund, "automatik-erledigt");
  A.equal((await Q.pruefe({ env, now, deps: welt([{ id: "produktions-rest", attempts: 0, max_attempts: 3 }]).deps })).grund,
    "automatik-restarbeit");
  // Grenze: derselbe Lauf frisch gestartet bleibt ehrlich gesperrt.
  const frisch = clone(laeufe); frisch[frisch.length - 1].startedAt = new Date(clock - 60000).toISOString();
  const frischWelt = { laeufe: frisch, deps: { ...ruhig.deps,
    leseLaeufe: async ({ process: typ }) => clone(frisch.filter(r => r.process === typ)) } };
  A.equal((await Q.pruefe({ env, now, deps: frischWelt.deps })).grund, "automatik-unbekannt");
  pass("Produktionsstand 06.12.: Waise 20:00 ohne Ende sperrt nicht mehr; Plan 196/196 + Restarbeit entscheidet, frischer Lauf bleibt UNKNOWN");
}

async function main() {
  A.equal(process.env.HELMUT_LOKALER_SCHUTZ, "aktiv", "Aufruf nur über scripts/lokal.js");
  Object.assign(process.env, env);
  globalThis.Date = new Proxy(EchtDate, { get: (target, key, receiver) => key === "now" ? now : Reflect.get(target, key, receiver),
    construct: (target, args, cls) => Reflect.construct(target, args.length ? args : [clock], cls) });
  ersetze(globalThis, "fetch", verboten); ersetze(http, "request", verboten); ersetze(https, "request", verboten);
  ersetze(S, "supabaseRequest", verboten); ersetze(AI, "requestStructuredJson", verboten);
  ersetze(BTpdf, "lesen", async bytes => { A.equal(bytes.toString(), "%PDF-synthetischer-replay"); return [fixture.pdfText]; });
  const w = fixture.welt(now, { offsetZeitformat }), receipts = await quellenUndAnalysen(w);
  setze(tag + "T05:45:00Z"); //06:45Berlin: echter Redaktionsschluss.
  await ausfuehren(w, "mandate_projection");
  const healthy = await w.versorgung(); A.equal(healthy.zustand, "kein-bekannter-rueckstand", JSON.stringify(healthy));
  A.deepEqual(healthy.pflichtAbrufabdeckung, { geplant: 3, bestaetigt: 3, geliefert: 3 });
  lageSpeicher(w);
  const lage = await L.buildLageBriefing(profile, { now: new Date(), quellenBis: clock, versorgung: healthy });
  A.equal(lage.available, true, JSON.stringify(lage)); A(lage.paragraphs.length > 0); A.equal(w.lageCalls, 1);
  A(lage.parlamentsKontext.belege.some(b => b.sourceId === "bt-termine-plenum" && b.aktuell));
  for (const path of ["/rest/v1/retrieval_paths", "/rest/v1/rpc/helmut_bt_juengste_terminstaende"])
    A.deepEqual(w.reads.filter(r => r.path === path), [{ path, method: "GET" }]);
  pass("06:45Berlin: nativer Versorgungsleser bestätigt3/3 und echte Lage liest die gespeicherten Wissens-/Plenumbelege");
  setze(tag + "T06:10:00Z"); //07:10Berlin: neue Paketfassung.
  const cachedLage = await L.buildLageBriefing(profile, { cacheOnly: true, now: new Date(), quellenBis: Date.parse(tag + "T05:45:00Z"), versorgung: healthy });
  A.equal(cachedLage.fromCache, true); A.equal(w.lageCalls, 1);
  const saved = await paket(w, healthy, cachedLage); A.equal(saved.beleg.vollstaendig, true);
  setze(tag + "T06:32:00Z"); //07:32Berlin: normale Kundenausgabe ohne Generator.
  const before = B.hash([...w.rendered]);
  const reader = await D.lese({ userId: profile.id, profile, now: new Date(), storage: w.renderStorage });
  A.equal(reader.briefing.paketStatus.vollstaendig, true, JSON.stringify(reader.briefing.paketStatus));
  A.equal(reader.briefing.paketStatus.quittungGebunden, true); A.equal(w.lageCalls, 1); A.equal(w.calls.length, 5);
  A.equal(B.hash([...w.rendered]), before);
  pass("07:10→07:32Berlin: quittiertes Morgenpaket bleibt über normalen Kundenleser vollständig lesbar ohne neue Modelle");
  // Isolierter Gegenverlauf aus demselben erreichten Stand: die Quellenzeile
  // allein ersetzt keine fehlende heutige Quittung. Der alte Beleg bleibt alt.
  const receipt = receipts.find(r => r.data.ergebnis.art === "rohfassungen");
  w.store.delete(receipt.id);
  A.deepEqual(w.store.get(w.oldReceipt.id), w.oldReceipt);
  const partial = await w.versorgung(); A.equal(partial.zustand, "offen");
  A.deepEqual(partial.pflichtAbrufabdeckung, { geplant: 3, bestaetigt: 2, geliefert: 2 });
  // Getrennte alternative Ablage; kein vollstaendiges historisches Paket wird
  // im selben Verlauf nachtraeglich verschlechtert oder seine Quittung ersetzt.
  const partialWorld = { ...w, rendered: new Map([...w.rendered].filter(([, row]) => row.slot === "lage")) };
  partialWorld.renderStorage = { ...w.renderStorage,
    listKnowledgeObjectsByIds: require("./fixtures/paket-rechtestand"), getRenderedBriefingV3: async (uid, slot, day) => clone(partialWorld.rendered.get(`bf-${uid}-${slot}-${day}`) || null),
    insertRenderedBriefingV3: async row => { A(!partialWorld.rendered.has(row.id)); partialWorld.rendered.set(row.id, clone(row)); return { saved: true }; } };
  const partialLage = { ...cachedLage, versorgung: partial };
  const partialSaved = await paket(partialWorld, partial, partialLage); A.equal(partialSaved.beleg.vollstaendig, false);
  const partialRead = await D.lese({ userId: profile.id, profile, now: new Date(), storage: partialWorld.renderStorage });
  A.equal(partialRead.briefing.paketStatus.vollstaendig, false);
  A.equal(partialRead.briefing.paketStatus.zustand, "teilweise");
  A(partialRead.briefing.paketStatus.fehler.includes("quellenversorgung-unvollstaendig"));
  A(partialRead.briefing.lageBriefing.paragraphs.length > 0); A.equal(w.calls.length, 5);
  pass("Fehlende heutige Quellenquittung →2/3→quittiertes ehrliches Teilpaket im normalen Kundenleser; alter Beleg ersetzt sie nicht");
  await produktionsstand(prod);
  console.log(JSON.stringify({ ergebnis: "bestanden", gruppen: groups, synthetischeFassungen: 5,
    ausgewaehltePflichtquellen: 3, produktionsstand: prod.tag,
    modelldoubles: { understanding: w.calls.length, lage: w.lageCalls },
    echteModellaufrufe: 0, externesNetz: 0, datenbank: "vorhandene Speicher-/Requestdoubles", fachlicheAbnahme: "offen" }));
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; }).finally(() => {
  while (restores.length) restores.pop()(); globalThis.Date = EchtDate;
  for (const key of Object.keys(process.env)) if (!Object.hasOwn(savedEnv, key)) delete process.env[key];
  Object.assign(process.env, savedEnv);
});
