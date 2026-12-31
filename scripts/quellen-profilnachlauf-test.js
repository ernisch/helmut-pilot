"use strict";

const A = require("node:assert/strict");
const P = require("../lib/helmut/scalable-pipeline");
const S = require("../lib/helmut/briefing-speicher");
const DB = require("../lib/helmut/storage");
const D = require("../lib/helmut/tagespaket-auslieferung");
const L = require("../lib/helmut/briefing-lauf");
const Beleg = require("../lib/helmut/briefing-ausgabebeleg");
const Automatik = require("../lib/helmut/quellen-automatik");
const Fenster = require("../lib/helmut/quellen-arbeitsfenster");
const Demand = require("../lib/helmut/source-demand");
const { erzeugeSpeicherWarteschlange } = require("./fixtures/jobqueue-speicher-treiber");

const day = "2026-12-12";
const env = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_SOURCE_MODE: "off",
  HELMUT_KLASSEN_GRENZEN: "on", HELMUT_QUELLEN_FENSTER_TAG: "8", HELMUT_QUELLEN_SEKUNDEN_TAG: "2400",
  HELMUT_ORIGINALABRUFE_TAG: "16" };
const first = { id: "fixture-profilwechsel", fullName: "Fiktives Wechselmandat", profileActive: true,
  parliamentType: "Bundestag", state: "Berlin", party: "SPD", faction: "SPD", constituency: "Nord",
  committees: ["Gesundheitsausschuss"], focusTopics: ["Pflege"] };
const second = { ...first, id: "fixture-bestand", fullName: "Fiktives Bestandsmandat", constituency: "unbekannt" };
const changed = { ...first, party: "CDU", faction: "CDU", parliamentType: "Landtag", politicalLevel: "Land",
  constituency: "Süd", committees: ["Verkehrsausschuss"] };

async function main() {
  let time = Date.parse(day + "T08:00:00Z"), profiles = [first, second];
  const queue = erzeugeSpeicherWarteschlange({ now: () => time });
  const { auftraege } = Demand.planeMandatsarbeit({ profile: profiles, jetztMs: time, env, ganztags: true });
  const plan = { tag: day, auftraege, cursor: auftraege.length, zustand: "fertig", tagesplan: null };
  const manifestVorher = structuredClone(plan);
  for (const job of auftraege) await queue.enqueue(job);
  const { auftraege: initialJobs } = await queue.claim({ owner: "fixture-abgeschlossen" });
  A.equal(initialJobs.length, 4);
  for (const job of initialJobs) await queue.finish({ id: job.id, owner: "fixture-abgeschlossen", ok: true });
  const rows = new Map(), writes = [], checkout = id => rows.get(`bf-${id}-${S.SLOT}-${day}`);
  let casAntwortVerloren = false;
  const storage = { assertTenant: DB.assertTenant,
    listKnowledgeObjectsByIds: require("./fixtures/paket-rechtestand"), getRenderedBriefingV3: async (id, slot, tag) => structuredClone(rows.get(`bf-${id}-${slot}-${tag}`) || null),
    insertRenderedBriefingV3: async entry => {
      A(!rows.has(entry.id)); rows.set(entry.id, structuredClone(entry)); return { saved: true };
    },
    ersetzeBriefingNachProfilwechsel: (alt, entry, wechsel) => DB.ersetzeBriefingNachProfilwechsel(alt, entry, wechsel, {
      bereit: true,
      request: async (url, opts) => {
        const before = rows.get(entry.id);
        A.equal(before.slot, "mandatsbriefing");
        A.equal(opts.method, "POST");
        A.equal(url, "/rest/v1/rpc/helmut_briefing_nachfolger");
        A.deepEqual(JSON.parse(opts.body), { id: entry.id, user_id: first.id, expected_at: before.generated_at,
          expected_hash: before.payload.inhaltHash, generated_at: entry.generated_at, payload: entry.payload });
        rows.set(entry.id, structuredClone(entry)); writes.push(entry.id);
        if (casAntwortVerloren) throw Error("fixture-verlorene-antwort");
        return [{ id: entry.id, user_id: first.id }];
      }
    })
  };
  const rendere = (profil, stand) => ({ available: true,
    items: [{ vorgangId: `v-${profil.party}`, title: `Belegte Beratung ${profil.party}`,
      sources: [{ url: "https://example.invalid/dokument", publishedAt: day + "T05:30:00Z" }] }],
    currentHelmutState: { status: "fresh", versorgung: stand }, currentRadarState: {} });
  const originalZeit = new Date(Date.parse(day + "T06:10:00Z"));
  const alterPflichtstand = { version: 1, zustand: "kein-bekannter-rueckstand",
    pflichtAbrufabdeckung: { geplant: 1, bestaetigt: 1, geliefert: 1 } };
  for (const profil of profiles) {
    await S.materialisiere({ profile: profil, userId: profil.id, briefing: rendere(profil, alterPflichtstand), lageAnsicht: null,
      storage, now: originalZeit });
    const receipt = L.quittung({ tenantId: profil.id, berlinTag: day, erzeugtAm: originalZeit,
      status: L.STATUS_ERFOLG, ausgabeBeleg: Beleg.ausPaket(checkout(profil.id), 2), fensterStart: day + "T00:00:00Z" });
    const id = L.laufId(profil.id, day);
    rows.set(id, { id, user_id: profil.id, slot: L.SLOT_ERFOLG, generated_at: originalZeit.toISOString(), payload: receipt });
  }
  const baseline = structuredClone(checkout(second.id));
  const lies = profile => D.lese({ userId: profile.id, profile, storage, now: new Date(time) });
  const lesebindung = async id => checkout(id)?.payload;
  const basisQuittung = structuredClone(rows.get(L.laufId(first.id, day)));
  let responseLost = false;
  const deps = { now: () => time, planungsrest: { lesen: async () => plan,
    offene: async () => ({ plaene: [], weitereVorhanden: false }) },
    listFullProfiles: async () => profiles, leseProfilnachlaufPaket: lesebindung, enqueue: async job => {
      const eingereiht = await queue.enqueue(job);
      if (responseLost) { responseLost = false; return { verfuegbar: false }; }
      return eingereiht;
    } };
  const planen = nurProfilnachlauf => P.setzePlanungFort({ jetztMs: time, darfNeuPlanen: true, ganztags: true, env, deps,
    nurProfilnachlauf });
  let reservierungen = 0;
  const lesetest = { ...deps, journal: deps.planungsrest, leseLaeufe: async ({ process }) => process === "warteschlange-crawl"
    ? [{ process, runId: "fixture-voriger-lauf", status: "success", startedAt: originalZeit.toISOString(),
      finishedAt: originalZeit.toISOString() }] : [],
    profilnachlaufQueueRequest: async url => {
      const q = new URL(url, "https://example.invalid").searchParams;
      A(q.has("tenant_id")); A(q.has("idempotency_key"));
      return queue.alle().filter(j => q.get("idempotency_key") === "eq." + j.idempotency_key
        && q.get("tenant_id") === "eq." + j.tenant_id);
    },
    request: async url => {
      if (url.startsWith("/rest/v1/helmut_anbieter_fenster")) return [
        { schluessel: "quellenarbeit|fenster", verbraucht: 1 }, { schluessel: "quellenarbeit|slot|06:00", verbraucht: 1 } ];
      A.match(url, /^\/rest\/v1\/helmut_jobs\?/);
      if (url.includes("status=eq.fehlgeschlagen")) return [];
      return queue.nachStatus("wartend");
    } };
  const gate = arbeit => Fenster.fuehreAus({ env, ganztags: true, arbeit, deps: {
    now: deps.now, automatik: args => Automatik.pruefe({ ...args, deps: lesetest }),
    bereitschaft: async () => ({ bereit: true }),
    klassen: { belege: async () => ({ erlaubt: true, slot: "isoliert" }), gebeFrei: async () => {} },
    reserviere: async () => { reservierungen++; return { verfuegbar: true, erlaubt: true }; }
  } });
  profiles = [first, { ...second, updatedAt: new Date(time).toISOString(), contactEmail: "fixture@example.invalid" }];
  A.deepEqual((await planen()).profilnachlauf, { neu: 0, vorhanden: 0, offen: 0 });
  A.equal((await lies(second)).briefing.items[0].title, "Belegte Beratung SPD");
  A.equal((await gate(() => A.fail("ruhiger Slot ohne Änderung"))).grund, "automatik-erledigt");
  A.equal(reservierungen, 0);
  console.log("PASS Bestandsmandat und reine Metadatenänderung erzeugen keinen Auftrag");
  profiles = [changed, profiles[1]];
  A.equal((await lies(changed)).briefing.reason, "tagespaket-nicht-bestaetigt");
  responseLost = true;
  const regulaer = await gate(async ({ freigabe }) => {
    A.deepEqual(freigabe.profilnachlauf.mandate, [first.id]);
    return planen(freigabe.profilnachlauf.mandate);
  });
  A.equal(regulaer.profilnachlauf.offen, 1);
  A.equal(reservierungen, 3);
  console.log("PASS Ruhiger Cron-Vorflug öffnet nur für den geänderten Profilstand und reserviert erst nach Readback");
  const neu = await planen();
  A.deepEqual(neu.profilnachlauf, { neu: 1, vorhanden: 1, offen: 0 });
  A.deepEqual((await planen()).profilnachlauf, { neu: 0, vorhanden: 2, offen: 0 });
  A.deepEqual(plan, manifestVorher);
  const { auftraege: nachlauf } = await queue.claim({ owner: "fixture-nachlauf" });
  A.equal(nachlauf.length, 2, `Nach bestätigtem Profilwechsel fehlen im selben Tagesfenster zwei fällige Aufträge (${JSON.stringify(neu)})`);
  A.deepEqual(nachlauf.map(j => j.job_type).sort(), ["briefing_materialization", "mandate_projection"]);
  A(nachlauf.every(j => j.tenant_id === first.id));
  A(nachlauf.every(j => j.idempotency_key.includes("|profil|") && j.freshness_window === initialJobs[0].freshness_window));
  console.log("PASS Unbekannte Einreihung, Wiederholung und eingefrorenes Manifest");

  let projektionFertig = false, fachaufrufe = [], budgetaufrufe = 0;
  const [projektion, paket] = ["mandate_projection", "briefing_materialization"]
    .map(typ => nachlauf.find(j => j.job_type === typ));
  const workerDeps = { ...deps, env,
    getProfilnachlaufProfil: async id => profiles.find(p => p.id === id),
    profilnachlaufQueueRequest: async url => {
      const qp = new URL(url, "https://example.invalid").searchParams;
      A.equal(qp.get("tenant_id"), "eq." + first.id);
      A.equal(qp.get("idempotency_key"), "eq." + projektion.idempotency_key);
      return [{ ...projektion, status: projektionFertig ? "erledigt" : "laeuft" }];
    },
    request: async () => { A.fail("Nachlauf darf keine alte Abrufquote für den neuen Pflichtbedarf lesen"); },
    matching: async ({ profile }) => { A.equal(profile.party, "CDU"); fachaufrufe.push("matching"); return {}; },
    decisions: async ({ profile }) => { A.deepEqual(profile.committees, changed.committees); fachaufrufe.push("decisions"); return {}; },
    buildV3Briefing: async (profile, id, opts) => {
      A.equal(id, first.id); A.equal(profile.constituency, "Süd");
      A.equal(opts.quellenBis, Date.parse(day + "T05:45:00Z"));
      A.deepEqual(opts.versorgung, { version: 1, zustand: "unbekannt" });
      fachaufrufe.push("briefing"); return rendere(profile, opts.versorgung);
    },
    lageNarrativ: async (_, opts) => { A.equal(opts.cacheOnly, true); fachaufrufe.push("lage-cache"); return null; },
    materialisiereBriefing: opts => S.materialisiere({ ...opts, storage }),
    budget: { reserviere: async () => { budgetaufrufe++; throw Error("Modellbudget darf hier nicht geöffnet werden"); } } };
  const ausfuehren = (job, deps = workerDeps) => P.HANDLER[job.job_type](P.normalisiereAuftrag(job), deps);
  A.equal((await ausfuehren(paket)).grund, "profilnachlauf-projektion-offen");
  await A.rejects(ausfuehren(paket, { ...workerDeps, profilnachlaufQueueRequest: async () => [
    { ...projektion, tenant_id: second.id, status: "erledigt" } ] }), /profilnachlauf-projektion-abweichend/);
  A.equal((await ausfuehren(projektion, { ...workerDeps, getProfilnachlaufProfil: async () => (
    { ...changed, profileActive: false }) })).grund, "profilnachlauf-ueberholt");
  A.equal((await ausfuehren(projektion)).ok, true);
  await queue.finish({ id: projektion.id, owner: "fixture-nachlauf", ok: true });
  projektionFertig = true;
  A.deepEqual(fachaufrufe, ["matching", "decisions"]);
  casAntwortVerloren = true;
  await A.rejects(ausfuehren(paket), /fixture-verlorene-antwort/);
  A.equal((await ausfuehren(paket)).grund, "profilnachlauf-ueberholt");
  await queue.finish({ id: paket.id, owner: "fixture-nachlauf", ok: true });
  A.deepEqual(fachaufrufe, ["matching", "decisions", "briefing", "lage-cache"]);
  A.equal(budgetaufrufe, 0);
  A.equal(writes.length, 1);
  A.deepEqual((await planen()).profilnachlauf, { neu: 0, vorhanden: 0, offen: 0 });
  console.log("PASS Exakter Projektionsabschluss, Paket-CAS und Wiederaufnahme ohne erneuten Bau oder Budgetzugriff");

  const out = (await lies(changed)).briefing;
  A.deepEqual(out.items.map(i => i.title), ["Belegte Beratung CDU"]);
  A.equal(out.gespeicherterNachweis.profilHash, S.profilHash(changed));
  A.equal(out.paketStatus.vollstaendig, false);
  A.equal(out.paketStatus.quittungGebunden, false);
  const lean = { ...checkout(first.id), payload: { ...checkout(first.id).payload } };
  delete lean.payload.vorherigerStand;
  Object.defineProperty(lean, "ohneKette", { value: true });
  const app = await D.lese({ userId: first.id, profile: changed, now: new Date(time), buendelTageszeilen: true,
    storage: { ...storage, getTagespaketZeilen: async () => ({ paket: lean, erfolg: basisQuittung, fehler: null }) } });
  A.deepEqual(app.briefing.items, out.items);
  A.equal(out.currentHelmutState.versorgung.pflichtAbrufabdeckung, undefined);
  await A.rejects(S.materialisiere({ profile: changed, userId: first.id, now: new Date(time + 1000),
    briefing: rendere(changed, alterPflichtstand), lageAnsicht: null, storage }), /briefing-profilnachlauf-versorgung-unbestaetigt/);
  const nachziehen = await require("../lib/helmut/paket-nachzug").nachziehen({ ladeProfile: async () => [changed], storage,
    now: () => new Date(time), buildBriefing: async () => A.fail("Alter Pflichtstand darf neuen nicht bestätigen") });
  A.equal(nachziehen.gruende["profilbedarf-nicht-bestaetigt"], 1);
  A.equal((await lies(first)).briefing.reason, "tagespaket-nicht-bestaetigt");
  A.deepEqual(checkout(second.id), baseline);
  A.deepEqual(rows.get(L.laufId(first.id, day)), basisQuittung);
  const erhalten = structuredClone(checkout(first.id));
  checkout(first.id).payload.vorherigerStand.payload.inhaltHash = "a".repeat(64);
  A.equal((await lies(changed)).briefing.reason, "tagespaket-quittung-nicht-bestaetigt");
  rows.set(erhalten.id, erhalten);
  console.log("PASS Tatsächlicher Tagesleser liefert richtige Teilfassung und weist manipulierten Altbeleg ab");

  time = Date.parse(day + "T22:45:00Z");
  profiles = [first, { ...second, committees: ["Haushaltsausschuss"] }];
  const letzterSlot = await gate(async ({ freigabe }) => {
    A.deepEqual(freigabe.profilnachlauf.mandate, [first.id, second.id]);
    return planen(freigabe.profilnachlauf.mandate);
  });
  A.equal(letzterSlot.profilnachlauf.neu, 4);
  const altauftrag = await queue.enqueue({ jobType: "mandate_projection", tenantId: "fixture-fremd",
    freshnessWindow: "2026-12-11T00Z", idempotencyKey: "fixture-fremder-altauftrag",
    dueAt: "2026-12-11T06:00:00Z", payload: { mandatsId: "fixture-fremd" } });
  const rueckwechsel = queue.alle().filter(j => letzterSlot.profilnachlauf.auftraege.some(v => v.id === j.id));
  const { begrenzterClaim } = require("../lib/helmut/quellen-profilnachlauf");
  const claimCalls = [];
  const claimArgs = { owner: "fixture-rueckwechsel", types: ["mandate_projection", "briefing_materialization"] };
  const claim = begrenzterClaim(letzterSlot.profilnachlauf.auftraege, async ({ jobId }) => {
    claimCalls.push(jobId);
    const j = rueckwechsel.find(row => row.id === jobId);
    A(j, "Der Altauftrag ist erreichbar, darf aber nie beansprucht werden");
    return { verfuegbar: true, uebernommen: true, id: j.id, jobType: j.job_type, tenantId: j.tenant_id,
      payload: j.payload, dueAt: j.first_due_at, freshnessWindow: j.freshness_window };
  });
  for (const typ of ["mandate_projection", "mandate_projection", "briefing_materialization", "briefing_materialization"]) {
    const { auftraege: [job] } = await claim(claimArgs);
    A.equal(job.job_type, typ);
  }
  A.deepEqual(await claim(claimArgs), { verfuegbar: true, auftraege: [] });
  A(!claimCalls.includes(altauftrag.id));
  A.equal(queue.alle().find(job => job.id === altauftrag.id).attempts, 0);
  const fremdClaim = begrenzterClaim(letzterSlot.profilnachlauf.auftraege, async () => ({
    verfuegbar: true, uebernommen: true, id: altauftrag.id }));
  A.equal((await fremdClaim(claimArgs)).grund, "profilnachlauf-claimbindung-abweichend");
  console.log("PASS Reiner Nachlauf beansprucht ausschließlich bestätigte Job-IDs, auch bei fälligem Altbestand");
  A.equal(rueckwechsel.length, 4);
  A(rueckwechsel.every(j => !nachlauf.some(v => v.idempotency_key === j.idempotency_key)));
  time += 24 * 3600000;
  A.equal((await ausfuehren(rueckwechsel[0])).grund, "profilnachlauf-ueberholt");
  A.equal(writes.length, 1);
  console.log("PASS Zwei Änderungen im letzten Berliner Slot, getrennte Rückwechselschlüssel und Tagesablauf");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
