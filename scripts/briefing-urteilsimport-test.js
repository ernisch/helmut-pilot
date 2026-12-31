"use strict";
const A = require("node:assert/strict");
const I = require("../lib/helmut/briefing-urteilsimport");
const O = require("../lib/helmut/briefing-urteilsauftrag");
const Q = require("../lib/helmut/briefing-aussagenbindung");
const F = require("../lib/helmut/briefing-fachurteil");
const S = require("../lib/helmut/storage");
const { hash } = require("../lib/helmut/briefing-speicher");
const makeGesamt = require("./fixtures/briefing-fachurteil");
const userId = "test-kohorte-b-055", day = "2026-09-11";
const initialNow = "2026-09-11T12:00:00Z";
const clone = structuredClone;
function harness(uid = userId) {
  let clock = new Date(initialNow), reads = 0, builds = 0, writes = 0, checks = 0, inserted = 0;
  const rows = new Map(), hooks = {};
  const context = { profile: { id: uid, committees: ["Haushaltsausschuss"], profileActive: false },
    identitaet: { id: uid, name: "Fiktive Testperson" },
    mandat: { user_id: uid, aktiv: false, geloescht_at: null } };
  const kos = ["a", "b"].map(id => ({ id: "ko-" + id, vorgang_id: "vg-" + id,
    understanding_status: "complete", was_ist_passiert: "Der fiktive Ausschuss beraet einen fiktiven Entwurf." }));
  const sourcesByVorgang = Object.fromEntries(kos.map(k => [k.vorgang_id, [{ id: "rd-" + k.id,
    title: "Fiktive Ausschussberatung", summary: k.was_ist_passiert,
    url: "https://dserver.bundestag.de/dokumente/" + k.id, published_at: initialNow }]]));
  const briefing = { available: true, items: kos.map(k => ({ vorgangId: k.vorgang_id,
    title: sourcesByVorgang[k.vorgang_id][0].title })), currentHelmutState: { primaryVorgangId: "vg-a" } };
  const result = () => ({ briefing: clone(briefing), korrekturBasis: clone({ kos, sourcesByVorgang }),
    eingabe: Q.baueEingabe({ briefing, profile: context.profile, userId: uid, day, kos, sourcesByVorgang }) });
  const r = result(), urteil = { version: Q.VERSION, eingabeHash: r.eingabe.eingabeHash,
    ursprungHash: r.eingabe.eingabeHash, ausgelasseneVorgaenge: [], aussagen: r.eingabe.aussagen.map(a => ({
      pfad: a.pfad, text: a.text, sachlichGetragen: true, kontextGetragen: true, mandatsbezugGetragen: true,
      begruendung: "Fiktive Einzelpruefung fuer den technischen Vertragstest.",
      belege: [{ vorgangId: a.vorgangId, documentId: sourcesByVorgang[a.vorgangId][0].id,
        feld: "titel", text: a.text }] })) };
  urteil.gesamtpruefung = makeGesamt(r, urteil);
  const freigabe = { version: 1, userId: uid, tag: day, productionCommit: "a".repeat(40),
    urteilHash: hash(urteil), eingabeHash: r.eingabe.eingabeHash, kontextHash: hash(context),
    maxNeuanlagen: 1, modellaufrufe: 0, gueltigBis: "2026-09-11T13:00:00Z" };
  const storage = { assertTenant: S.assertTenant,
    getRenderedBriefingV3: async (id, slot, tag, opts) => {
      A.equal(id, uid); A.equal(slot, Q.SLOT); A.equal(tag, day); A.equal(opts.strict, true);
      return clone(rows.get(`bf-${id}-${slot}-${tag}`) || null);
    },
    insertBriefingFachurteil: async (entry, deps) => S.insertBriefingFachurteil(entry, { ...deps, bereit: true,
      request: async (url, opts) => {
        writes++; A(url.includes("user_id=eq." + uid)); A(url.includes("on_conflict=id"));
        A.equal(opts.method, "POST"); A.equal(opts.headers.Prefer, "resolution=ignore-duplicates,return=representation");
        await hooks.beforeRequest?.();
        if (rows.has(entry.id)) return [];
        const stored = { ...clone(entry), generated_at: entry.generated_at.replace("Z", "+00:00"),
          created_at: initialNow };
        rows.set(entry.id, stored); inserted++;
        await hooks.afterInsert?.(entry);
        return [{ ...clone(entry), generated_at: stored.generated_at, created_at: stored.created_at }];
      } }) };
  const args = { userId: uid, urteil, freigabe, storage, now: () => new Date(clock),
    leseKontext: async () => { await hooks.context?.(++reads); return clone(context); },
    build: async () => { await hooks.build?.(++builds); return result(); },
    pruefeBetrieb: async commit => { A.equal(commit, freigabe.productionCommit); await hooks.gate?.(++checks); } };
  return { args, context, kos, sourcesByVorgang, briefing, result, hooks, rows,
    counts: () => ({ writes, inserted }), setTime: t => { clock = new Date(t); },
    approve: () => { freigabe.urteilHash = hash(urteil); } };
}
let count = 0;
const test = async (name, fn) => { await fn(); console.log("PASS " + name); count++; };
(async () => {
  await test("Fiktive Vollabnahme: echte Writerfunktion, exakter Reader, genau eine Neuanlage", async () => {
    const h = harness(), r = await I.ausfuehren(h.args);
    A.equal(r.verwendbar, true); A.equal(r.gespeichert, true); A.equal(r.schreibversuche, 1);
    A.deepEqual(h.counts(), { writes: 1, inserted: 1 }); A.equal(r.funktionsnachweis500, false);
    A.equal(r.vollstaendigeFaktenpruefung, false); A.equal(r.modellaufrufe, 0);
    const before = clone([...h.rows]); const repeat = await I.ausfuehren(h.args);
    A.equal(repeat.schreibversuche, 0); A.equal(repeat.verwendbar, false); A.deepEqual([...h.rows], before);
  });
  await test("Positive Einzelstellen ersetzen weder Gesamturteil noch Rangfolge oder Vollstaendigkeit", async () => {
    for (const change of [u => { delete u.gesamtpruefung; },
      u => { delete u.gesamtpruefung.kriterien.bereichstrennung; },
      u => { u.gesamtpruefung.version = 1; },
      ...F.KRITERIEN.map(k => u => { u.gesamtpruefung.kriterien[k].bestanden = false; }),
      u => { u.gesamtpruefung.umfang.auswahl.reverse(); },
      u => { u.gesamtpruefung.umfang.hauptvorgang = "vg-b"; },
      u => { u.gesamtpruefung.quellen.pop(); },
      u => { u.gesamtpruefung.quellen[1] = u.gesamtpruefung.quellen[0]; },
      u => { u.gesamtpruefung.kriterien.rangfolge.extra = true; },
      u => { u.aussagen[0].ungepruefteFreigabe = true; },
      u => { u.aussagen[0].belege[0].fremdesFeld = true; },
      u => { u.aussagen[0].kontextGetragen = false; }]) {
      const h = harness(); change(h.args.urteil); h.approve();
      A.equal((await I.ausfuehren(h.args)).verwendbar, false); A.equal(h.counts().writes, 0);
    }
  });
  await test("Titel allein bleibt trotz wortgetreuem Zitat und positivem Gesamtformular gesperrt", async () => {
    const h = harness(); h.sourcesByVorgang["vg-a"][0].summary = null;
    const r = h.result(), u = h.args.urteil;
    u.eingabeHash = u.ursprungHash = r.eingabe.eingabeHash; u.gesamtpruefung = makeGesamt(r, u);
    h.args.freigabe.eingabeHash = u.eingabeHash; h.approve();
    A.equal(Q.pruefe(r.eingabe, u).bereit, true); A.equal(F.pruefe(r, u).bereit, false);
    A.equal((await I.ausfuehren(h.args)).schreibversuche, 0);
  });
  function mitLesebeleg() {
    const h = harness(); h.sourcesByVorgang["vg-a"][0].summary = null;
    const r = h.result(), u = h.args.urteil, q = r.eingabe.quellen.find(q => q.vorgangId === "vg-a");
    u.eingabeHash = u.ursprungHash = r.eingabe.eingabeHash;
    u.gesamtpruefung = makeGesamt(r, u);
    u.gesamtpruefung.quellen.find(s => s.vorgangId === q.vorgangId).lesebeleg = {
      version: 1, art: "redaktionelle-lesenotiz", url: q.url, gelesenAm: initialNow,
      quellenHash: hash(q), notiz: "Fiktive Lesenotiz: Ausschuss beriet einen Entwurf, kein Beschluss behauptet.",
      nachweisDateiHash: hash("Fiktiver separat gespeicherter Recherchebeleg"),
      nachweisStelle: "Fiktiver Originalabruf: Abschnitt zur Ausschussberatung",
      historischeFassungBestaetigt: false
    };
    h.args.freigabe.eingabeHash = u.eingabeHash; h.approve();
    return h;
  }
  await test("Separat datierte Lesenotiz bleibt beim echten Writer und Reader als Notiz erhalten", async () => {
    const h = mitLesebeleg(), r = await I.ausfuehren(h.args);
    A.equal(r.verwendbar, true); A.equal(r.modellaufrufe, 0);
    A.equal(h.sourcesByVorgang["vg-a"][0].summary, null);
    const stored = [...h.rows.values()][0].payload.urteil.gesamtpruefung.quellen[0].lesebeleg;
    A.equal(stored.art, "redaktionelle-lesenotiz");
    A.equal(stored.historischeFassungBestaetigt, false);
  });
  await test("Fremde, undatierte, kuenftige oder umetikettierte Lesenotiz erlaubt keinen Insert", async () => {
    for (const mutate of [b => { b.url += "-fremd"; }, b => { b.quellenHash = "b".repeat(64); },
      b => { b.gelesenAm = "2026-09-12T12:00:00Z"; },
      b => { b.gelesenAm = "gestern"; }, b => { b.gelesenAm = ""; },
      b => { b.gelesenAm = "2026-02-30"; }, b => { b.gelesenAm = "2026-02-30T12:00:00Z"; },
      b => { b.gelesenAm = "2026-09-12"; },
      b => { b.gelesenAm = "2026-09-11T22:30:00Z"; },
      b => { b.art = "originalauszug"; }, b => { b.historischeFassungBestaetigt = true; },
      b => { b.notiz = "Fiktive Ausschussberatung"; }, b => { b.notiz = ""; },
      b => { b.nachweisDateiHash = "kein Hash"; }, b => { b.nachweisStelle = ""; },
      b => { b.extra = true; }, b => { delete b.url; }]) {
      const h = mitLesebeleg(); mutate(h.args.urteil.gesamtpruefung.quellen[0].lesebeleg); h.approve();
      A.equal((await I.ausfuehren(h.args)).schreibversuche, 0); A.equal(h.counts().writes, 0);
    }
  });
  await test("Tagesgenauer Recherchebeleg und Berliner Tagesgrenze ohne erfundene Uhrzeit", async () => {
    for (const gelesenAm of [day, "2026-09-10", "2026-09-10T12:00:00Z", "2026-09-10T22:30:00Z"]) {
      const h = mitLesebeleg(); h.args.urteil.gesamtpruefung.quellen[0].lesebeleg.gelesenAm = gelesenAm; h.approve();
      A.equal((await I.ausfuehren(h.args)).verwendbar, true);
      A.equal([...h.rows.values()][0].payload.urteil.gesamtpruefung.quellen[0].lesebeleg.gelesenAm, gelesenAm);
    }
  });
  await test("Auch gebundene Lesenotizen heilen keine negativen Sach- oder Gesamturteile", async () => {
    for (const mutate of [u => { u.aussagen[0].sachlichGetragen = false; },
      u => { u.aussagen[0].kontextGetragen = false; },
      ...F.KRITERIEN.map(k => u => { u.gesamtpruefung.kriterien[k].bestanden = false; }),
      u => { u.gesamtpruefung.quellen[0].kontextGetragen = false; }]) {
      const h = mitLesebeleg(); mutate(h.args.urteil); h.approve();
      A.equal((await I.ausfuehren(h.args)).schreibversuche, 0); A.equal(h.counts().writes, 0);
    }
  });
  await test("Quellen-, Wissens-, Profil- und Identitaetsdrift verhindern den ersten Insert", async () => {
    for (const change of [h => { h.sourcesByVorgang["vg-a"][0].summary += " Nachtrag"; },
      h => { h.kos[1].was_ist_passiert += " Andere Analyse"; },
      h => { h.context.profile.committees = ["Innenausschuss"]; },
      h => { h.context.identitaet.name = "Andere Person"; },
      h => { h.context.mandat.aktiv = true; },
      h => { h.briefing.items.reverse(); }]) {
      const h = harness(); h.hooks.build = n => { if (n === 2) change(h); };
      A.equal((await I.ausfuehren(h.args)).schreibversuche, 0); A.equal(h.counts().writes, 0);
    }
  });
  await test("Freigabe, Umfang, Originalschutz, Betriebsabbruch und Berliner Tageswechsel sperren", async () => {
    for (const change of [h => { h.args.freigabe.maxNeuanlagen = 2; },
      h => { h.args.freigabe.modellaufrufe = 1; }, h => { h.args.freigabe.urteilHash = "b".repeat(64); },
      h => { h.args.freigabe.extra = true; }, h => { h.args.userId = "helmut-kleebank"; },
      h => { h.args.urteil.quellenupdate = {}; h.approve(); },
      h => { h.hooks.gate = () => { throw new Error("Andere Ausfuehrung"); }; },
      h => { h.hooks.context = n => { if (n === 4) h.setTime("2026-09-11T22:00:00Z"); }; }]) {
      const h = harness(); change(h);
      A.equal((await I.ausfuehren(h.args)).schreibversuche, 0); A.equal(h.counts().writes, 0);
    }
  });
  await test("Transportverlust nach Insert wird nur durch exaktes Lesen geklaert, nie wiederholt", async () => {
    const h = harness(); h.hooks.afterInsert = () => { throw new Error("Timeout nach Commit"); };
    const r = await I.ausfuehren(h.args); A.equal(r.verwendbar, true);
    A.equal(r.grund, "durch-ruecklesung-bestaetigt"); A.deepEqual(h.counts(), { writes: 1, inserted: 1 });
    const lost = harness(); lost.hooks.beforeRequest = () => { throw new Error("Timeout vor Quittung"); };
    const l = await I.ausfuehren(lost.args); A.equal(l.verwendbar, false); A.equal(l.zustandUnbekannt, true);
    A.deepEqual(lost.counts(), { writes: 1, inserted: 0 });
  });
  await test("Falsche Quittung, Ruecklesung und Drift nach Insert erlauben keine Folgearbeit", async () => {
    for (const change of [h => { h.context.identitaet.name = "Andere Person"; },
      h => { h.setTime("2026-09-11T22:00:00Z"); },
      (h, entry) => { h.rows.get(entry.id).payload.importbeleg.urteilHash = "b".repeat(64); },
      (_h, entry) => { entry.user_id = "fremd"; }]) {
      const h = harness(); h.hooks.afterInsert = entry => change(h, entry);
      const r = await I.ausfuehren(h.args); A.equal(r.verwendbar, false); A.equal(h.counts().writes, 1);
    }
  });
  await test("Zwei gleichzeitige Versuche haben atomar hoechstens eine Neuanlage", async () => {
    const h = harness(); let waiting = 0, release;
    const barrier = new Promise(r => { release = r; });
    h.hooks.beforeRequest = async () => { if (++waiting === 2) release(); await barrier; };
    const r = await Promise.all([I.ausfuehren(h.args), I.ausfuehren(h.args)]);
    A.equal(h.counts().inserted, 1); A.equal(r.filter(x => x.verwendbar).length, 1);
    A.equal(h.rows.size, 1);
  });
  await test("Getrennter Speicherweg verweigert allgemeines Upsert, fremde Slots und negative Payloads", async () => {
    await A.rejects(S.saveRenderedBriefingV3({ slot: Q.SLOT }), /getrennter-writer/);
    const h = harness(); await I.ausfuehren(h.args); const row = [...h.rows.values()][0];
    for (const change of [r => { r.slot = "lage"; }, r => { r.user_id = "fremd"; },
      r => { r.payload.urteil.gesamtpruefung.kriterien.rangfolge.bestanden = false; },
      r => { r.payload.ungepruefterZusatz = true; }]) {
      const wrong = clone(row); change(wrong); let requests = 0;
      await A.rejects(S.insertBriefingFachurteil(wrong, { result: h.result(), bereit: true,
        request: async () => { requests++; return []; } })); A.equal(requests, 0);
    }
  });
  await test("Gebundene Korrektur laeuft durch echten Builder, Import und anschliessenden Urteilleser", async () => {
    const h = harness();
    S.v3StoreReady = () => true;
    S.listKnowledgeObjects = async () => h.kos;
    const fixtureSources = id => {
      A(Object.hasOwn(h.sourcesByVorgang, id), "Nur vorbereitete Vorgangsquellen");
      return h.sourcesByVorgang[id];
    };
    S.getSourcesForVorgang = async id => fixtureSources(id);
    S.getPruefSourcesByVorgaenge = async rows => {
      A(Array.isArray(rows)); A.equal(new Set(rows.map(k => k.id)).size, rows.length);
      return Object.fromEntries(rows.map(k => {
        A(h.kos.some(known => known.id === k.id && known.vorgang_id === k.vorgang_id), "Exakte KO-/Vorgangsbindung");
        return [k.vorgang_id, fixtureSources(k.vorgang_id)];
      }));
    };
    require("../lib/helmut/decisions").decideForUser = (_p, kos) => kos.map(k => ({
      knowledge_object_id: k.id, vorgang_id: k.vorgang_id, score: 50,
      decision: "Beobachten", matched_features: [] }));
    const build = require("../server").__buildV3Briefing;
    h.args.build = build;
    const opts = { aussagenEingabe: true, now: new Date(initialNow) };
    const original = await build(h.context.profile, userId, opts), q = h.sourcesByVorgang["vg-a"][0];
    const korrektur = { version: 1, ursprungHash: original.eingabe.eingabeHash,
      entwuerfe: [{ vorgangId: "vg-a", begruendung: "Fiktive vollstaendige Ersetzung im Vertragstest.",
        quellenIds: [q.id], inhalt: { titel: q.title, zusammenfassung: q.summary,
          mandatsbezug: "Fiktiver Anlass fuer den Haushaltsausschuss.", handlung: "Fiktiver Vorschlag: Unterlagen pruefen.",
          kommunikation: "Fiktiver Vorschlag: Fragen intern sammeln.", ausschuesse: ["Haushaltsausschuss"], ebene: "bund" } }],
      auslassungen: [{ vorgangId: "vg-b", begruendung: "Fiktive Auslassung im technischen Vertragstest." }] };
    const result = await build(h.context.profile, userId, { ...opts, aussagenKorrektur: korrektur });
    const urteil = { version: Q.VERSION, eingabeHash: result.eingabe.eingabeHash, korrektur,
      aussagen: result.eingabe.aussagen.map(a => ({ pfad: a.pfad, text: a.text, sachlichGetragen: true,
        kontextGetragen: true, mandatsbezugGetragen: true, begruendung: "Fiktives Urteil zum technischen Integrationstest.",
        ...(a.art === "ausgabe" ? { ausgabeBeleg: result.eingabe.darstellungsHash, belege: [] }
          : { belege: [{ vorgangId: "vg-a", documentId: q.id, feld: "auszug", text: q.summary }] }) })) };
    urteil.gesamtpruefung = makeGesamt(result, urteil);
    h.args.urteil = urteil;
    Object.assign(h.args.freigabe, { urteilHash: hash(urteil), eingabeHash: urteil.eingabeHash });
    const r = await I.ausfuehren(h.args);
    A.equal(r.verwendbar, true); A.deepEqual(h.counts(), { writes: 1, inserted: 1 });
    const read = await Q.leseFuerNachlauf({ profile: h.context.profile, userId,
      storage: h.args.storage, build, now: new Date(initialNow) });
    A.deepEqual(read.lageEingabe.briefing.items.map(i => i.vorgangId), ["vg-a"]);
    A.equal(read.eingabeHash, result.eingabe.eingabeHash);
  });
  // v2: genau ein expliziter, fest gebundener Einzelauftrag. Kein weiterer
  // Auftrag, keine Environment-Umgehung, kein Nachfolger.
  function auftragsHarness() {
    const h = harness();
    h.args.freigabe = { version: 2, userId, tag: O.AUFTRAG.tag, productionCommit: "a".repeat(40),
      urteilHash: hash(h.args.urteil), eingabeHash: h.args.urteil.eingabeHash, kontextHash: hash(h.context),
      maxNeuanlagen: 1, modellaufrufe: 0, gueltigBis: `${O.AUFTRAG.tag}T13:00:00Z`,
      auftrag: { ...O.AUFTRAG } };
    h.setTime(`${O.AUFTRAG.tag}T09:00:00Z`);
    return h;
  }
  await test("v2-Auftrag ist genau eine Kennung, ein Tag und eine feste Profilbindung", async () => {
    A.equal(O.AUFTRAG.kennung, "bereichsurteil-20260927-a");
    A.equal(O.AUFTRAG.tag, "2026-09-27");
    A.equal(O.AUFTRAG.profilBindung, "0178727cc56dc0c9b8a0d17a655bfe434b0aecab80b92debed92e74175a4b869");
    A.equal(O.istAuftrag({ ...O.AUFTRAG }), true);
    for (const change of [{ kennung: "weitere" }, { tag: "2026-09-26" }, { profilBindung: "b".repeat(64) },
      { extra: true }]) A.equal(O.istAuftrag({ ...O.AUFTRAG, ...change }), false);
    A.equal(O.istAuftrag(undefined), false);
  });
  await test("v1 bleibt rein synthetisch: reale Kennung wird ohne Kohorte gesperrt", async () => {
    const h = harness("reales-bestandsprofil"), r = await I.ausfuehren(h.args);
    A.equal(r.grund, "urteilsimport-nur-synthetisch"); A.equal(r.schreibversuche, 0);
    A.equal(h.counts().writes, 0);
  });
  await test("v2-Freigabe wird vor jedem Lesezugriff an Auftrag und Tag geprueft", async () => {
    for (const mutate of [f => { f.auftrag.kennung = "weitere"; }, f => { f.auftrag.tag = "2026-09-26"; },
      f => { f.auftrag.profilBindung = "b".repeat(64); }, f => { f.auftrag.extra = true; },
      f => { delete f.auftrag; }, f => { f.tag = "2026-09-26"; }, f => { f.extra = true; }]) {
      const h = auftragsHarness(); mutate(h.args.freigabe);
      // Ein Lesezugriff wuerde den Grund veraendern; er darf hier nicht stattfinden.
      h.hooks.context = () => { throw new Error("unerlaubter-kontext-lesezugriff"); };
      const r = await I.ausfuehren(h.args);
      A.equal(r.grund, "urteilsimport-auftrag-abweichend"); A.equal(r.schreibversuche, 0);
      A.equal(h.counts().writes, 0);
    }
  });
  await test("v2 schreibt nur bei inaktivem Bestandsprofil ohne Aktivierung", async () => {
    for (const mutate of [h => { h.context.profile.profileActive = true; },
      h => { h.context.mandat.aktiv = true; }]) {
      const h = auftragsHarness(); mutate(h); h.args.freigabe.kontextHash = hash(h.context);
      const r = await I.ausfuehren(h.args);
      A.equal(r.grund, "urteilsimport-auftrag-profil-aktiv"); A.equal(r.schreibversuche, 0);
      A.equal(h.counts().writes, 0);
    }
  });
  await test("v2 bindet Writer und Reader neu an echte Profilbindung, Tag und Auftrag", async () => {
    const h = auftragsHarness(), r = await I.ausfuehren(h.args);
    A.equal(r.grund, "urteilsimport-auftrag-bindung-abweichend"); A.equal(r.schreibversuche, 0);
    A.equal(h.counts().writes, 0);
    const beleg = { version: 2, tag: O.AUFTRAG.tag, productionCommit: "a".repeat(40),
      freigabeHash: "a".repeat(64), urteilHash: hash(h.args.urteil), kontextHash: "a".repeat(64),
      auftrag: { ...O.AUFTRAG } };
    const zeile = b => ({ id: `bf-${userId}-${Q.SLOT}-${beleg.tag}`, user_id: userId, slot: Q.SLOT,
      generated_at: initialNow, payload: { urteil: h.args.urteil, importbeleg: b } });
    for (const mutate of [b => { b.auftrag.kennung = "weitere"; },
      b => { b.auftrag.tag = "2026-09-26"; }, b => { b.auftrag.profilBindung = "b".repeat(64); },
      b => { b.extra = true; }, b => { delete b.auftrag; }]) {
      const b = clone(beleg); mutate(b);
      A.throws(() => I.pruefeZeile(zeile(b), h.result(), { gelesen: true }), /urteilsimport-/);
    }
    // Kein Nachfolger fuer v2, auch bei sonst gueltiger Zeile.
    A.throws(() => I.pruefeZeile(zeile(clone(beleg)), h.result(), { gelesen: true, nachfolger: true }),
      /urteilsimport-auftrag-nachfolger-gesperrt/);
  });
  console.log(`${count}/${count} Urteilsimportgruppen bestanden`);
})().catch(e => { console.error(e); process.exitCode = 1; });
