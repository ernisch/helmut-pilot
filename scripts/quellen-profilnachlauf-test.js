"use strict";

const A = require("node:assert/strict");
const P = require("../lib/helmut/scalable-pipeline");
const S = require("../lib/helmut/briefing-speicher");
const DB = require("../lib/helmut/storage");
const D = require("../lib/helmut/tagespaket-auslieferung");
const L = require("../lib/helmut/briefing-lauf");
const Beleg = require("../lib/helmut/briefing-ausgabebeleg");
const Demand = require("../lib/helmut/source-demand");
const { erzeugeSpeicherWarteschlange } = require("./fixtures/jobqueue-speicher-treiber");

const day = "2026-12-12";
const env = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on" };
const first = { id: "fixture-profilwechsel", fullName: "Fiktives Wechselmandat", profileActive: true,
  parliamentType: "Bundestag", state: "Berlin", party: "SPD", faction: "SPD", constituency: "Nord",
  committees: ["Gesundheitsausschuss"], focusTopics: ["Pflege"] };
const second = { ...first, id: "fixture-bestand", fullName: "Fiktives Bestandsmandat" };
const changed = { ...first, party: "CDU", faction: "CDU/CSU", constituency: "Süd", committees: ["Verkehrsausschuss"] };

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
    getRenderedBriefingV3: async (id, slot, tag) => structuredClone(rows.get(`bf-${id}-${slot}-${tag}`) || null),
    insertRenderedBriefingV3: async entry => {
      A(!rows.has(entry.id)); rows.set(entry.id, structuredClone(entry)); return { saved: true };
    },
    ersetzeBriefingNachProfilwechsel: (alt, entry, wechsel) => DB.ersetzeBriefingNachProfilwechsel(alt, entry, wechsel, {
      bereit: true,
      request: async (url, opts) => {
        const n = new URL(url, "https://example.invalid").searchParams, before = rows.get(entry.id);
        A.equal(n.get("user_id"), "eq." + first.id);
        A.equal(n.get("slot"), "eq.mandatsbriefing");
        A.equal(n.get("generated_at"), "eq." + before.generated_at);
        A.equal(n.get("payload->>inhaltHash"), "eq." + before.payload.inhaltHash);
        A.equal(opts.method, "PATCH");
        const next = { ...before, ...JSON.parse(opts.body) };
        rows.set(next.id, next); writes.push(next.id);
        if (casAntwortVerloren) throw Error("fixture-verlorene-antwort");
        return [next];
      }
    })
  };
  const rendere = (profil, stand) => ({ available: true,
    items: [{ vorgangId: `v-${profil.party}`, title: `Belegte Beratung ${profil.party}`,
      sources: [{ url: "https://example.invalid/dokument", publishedAt: day + "T05:30:00Z" }] }],
    currentHelmutState: { status: "fresh", versorgung: stand }, currentRadarState: {} });
  const originalZeit = new Date(Date.parse(day + "T06:10:00Z"));
  for (const profil of profiles) {
    await S.materialisiere({ profile: profil, userId: profil.id, briefing: rendere(profil), lageAnsicht: null,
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
  const deps = { now: () => time, planungsrest: { lesen: async () => plan, offene: async () => ({ plaene: [] }) },
    listFullProfiles: async () => profiles, leseProfilnachlaufPaket: lesebindung, enqueue: async job => {
      const eingereiht = await queue.enqueue(job);
      if (responseLost) { responseLost = false; return { verfuegbar: false }; }
      return eingereiht;
    } };
  const planen = () => P.setzePlanungFort({ jetztMs: time, darfNeuPlanen: true, ganztags: true, env, deps });
  profiles = [first, { ...second, updatedAt: new Date(time).toISOString(), contactEmail: "fixture@example.invalid" }];
  A.deepEqual((await planen()).profilnachlauf, { neu: 0, vorhanden: 0, offen: 0 });
  A.equal((await lies(second)).briefing.items[0].title, "Belegte Beratung SPD");
  console.log("PASS Bestandsmandat und reine Metadatenänderung erzeugen keinen Auftrag");
  profiles = [changed, profiles[1]];
  A.equal((await lies(changed)).briefing.reason, "tagespaket-nicht-bestaetigt");
  responseLost = true;
  A.equal((await planen()).profilnachlauf.offen, 1);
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
    request: async () => { throw Error("Fixture für offene Versorgung"); },
    matching: async ({ profile }) => { A.equal(profile.party, "CDU"); fachaufrufe.push("matching"); return {}; },
    decisions: async ({ profile }) => { A.deepEqual(profile.committees, changed.committees); fachaufrufe.push("decisions"); return {}; },
    buildV3Briefing: async (profile, id, opts) => {
      A.equal(id, first.id); A.equal(profile.constituency, "Süd");
      A.equal(opts.quellenBis, Date.parse(day + "T05:45:00Z"));
      A.notEqual(opts.versorgung.zustand, "vollstaendig");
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
  A.equal((await lies(first)).briefing.reason, "tagespaket-nicht-bestaetigt");
  A.deepEqual(checkout(second.id), baseline);
  A.deepEqual(rows.get(L.laufId(first.id, day)), basisQuittung);
  const erhalten = structuredClone(checkout(first.id));
  checkout(first.id).payload.vorherigerStand.payload.inhaltHash = "a".repeat(64);
  A.equal((await lies(changed)).briefing.reason, "tagespaket-quittung-nicht-bestaetigt");
  rows.set(erhalten.id, erhalten);
  console.log("PASS Tatsächlicher Tagesleser liefert richtige Teilfassung und weist manipulierten Altbeleg ab");

  time += 15 * 60000;
  profiles = [first, second];
  A.equal((await planen()).profilnachlauf.neu, 2);
  const { auftraege: rueckwechsel } = await queue.claim({ owner: "fixture-rueckwechsel" });
  A.equal(rueckwechsel.length, 2);
  A(rueckwechsel.every(j => !nachlauf.some(v => v.idempotency_key === j.idempotency_key)));
  time += 24 * 3600000;
  A.equal((await ausfuehren(rueckwechsel[0])).grund, "profilnachlauf-ueberholt");
  A.equal(writes.length, 1);
  console.log("PASS Rückwechsel verwendet neue Schlüssel und alte Berliner Tagesaufträge laufen aus");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
