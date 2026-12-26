"use strict";

// Neue Checkpointgegenfaelle: gebundene Ausgabe statt technischer Erfolg.
// Kein alter Suitenlauf, Netz, Modell, Hauptblob oder Schreiben der Historie.
const A = require("node:assert/strict"), fs = require("node:fs"), vm = require("node:vm");
const L = require("../lib/helmut/briefing-lauf"), B = require("../lib/helmut/briefing-speicher"),
  F = require("../lib/helmut/briefing-frische"), S = require("../lib/helmut/storage"),
  V = require("../lib/helmut/briefing-bereichsvertrag"), AI = require("../lib/helmut/ai");
if (process.argv.length !== 2) throw Error("Unbekannte Testauswahl");
const profile = { id: "synthetischer-fensterkunde", committees: ["Arbeit und Soziales"] };
const day = "2026-11-14", now = new Date(day + "T09:00:00Z"), clone = structuredClone;
const originalAI = { ...AI }, originalReserve = S.reserveLlmCall, forbidden = [];
for (const key of Object.keys(AI)) if (/^(generate|request|enrich|assess|extractKnowledgeObjectTags)/.test(key)
  && typeof AI[key] === "function") AI[key] = () => { forbidden.push(key); throw Error("Modell verboten"); };
S.reserveLlmCall = () => { forbidden.push("Kostenreserve"); throw Error("Kostenreserve verboten"); };
function stand(tag, kind = "gap") {
  const at = `${tag}T${tag === "2026-11-13" ? "22:05:05.483" : "08:26:31.371"}Z`;
  const primary = { id: "vg-synthetische-vorbereitung", title: "Synthetische angekuendigte Nachbesserungen",
    sourceIds: ["rd-synthetisch"], sourceUrl: "https://example.invalid/original/nachbesserungen" };
  const state = { profileId: profile.id, tenantId: profile.id, items: [], primaryItem: null, primaryVorgangId: null,
    status: "empty", qualityStatus: "empty", errorState: null, emptyState: { kind },
    versorgung: { version: 1, zustand: kind === "quiet" ? "kein-bekannter-rueckstand" : "offen" } };
  if (kind === "inhalt") Object.assign(state, { status: "stale", qualityStatus: "stale", emptyState: null,
    primaryItem: primary, primaryVorgangId: primary.id,
    tagesAnlass: { art: "angekuendigter-schritt", documentIds: ["rd-synthetisch"],
      recommendation: "Prüfen Sie, ob die angekündigten Nachbesserungen inzwischen vorliegen.",
      beleg: { documentId: "rd-synthetisch", url: primary.sourceUrl,
        publishedAt: "2026-11-06T03:57:00Z", text: "Nachbesserungen am benannten Entwurf wurden angekuendigt." } } });
  const briefing = { available: true, items: [{ vorgangId: primary.id }], currentHelmutState: state, currentRadarState: {} };
  const basis = { id: `bf-${profile.id}-mandatsbriefing-${tag}`, user_id: profile.id,
    slot: "mandatsbriefing", generated_at: at, briefing };
  const receipt = { id: L.laufId(profile.id, tag), user_id: profile.id, slot: L.SLOT_ERFOLG, generated_at: at,
    payload: L.quittung({ tenantId: profile.id, berlinTag: tag, erzeugtAm: at, status: L.STATUS_ERFOLG,
      fensterStart: "2026-11-13T22:05:05.483Z", ausgabeBeleg: { version: 1, mandat: profile.id,
        tag, paketId: basis.id, profilHash: B.profilHash(profile), briefingHash: B.hash(briefing) } }) };
  return { basis, receipt };
}
function welt(entries = [], opts = {}) {
  const map = new Map(entries.map(e => [e.receipt.payload.berlinTag, e])), reads = [], requests = [];
  const storage = {
    getRenderedBriefingV3: async (id, slot, tag, options) => {
      A.equal(id, profile.id); A.equal(slot, L.SLOT_ERFOLG); A.equal(options.strict, true);
      reads.push(tag); return clone(map.get(tag)?.receipt || null);
    },
    getBriefingFenstergrundlage: (id, tag) => S.getBriefingFenstergrundlage(id, tag, { bereit: true,
      request: async (url, options) => {
        A.equal(options, undefined); requests.push(url);
        const row = map.get(tag)?.basis; return row ? [clone(row)] : [];
      } }),
    getBriefingFensterVorgaenger: (id, tag, tiefe, o) => S.getBriefingFensterVorgaenger(id, tag, tiefe, { ...o, bereit: true,
      request: async (url, options) => {
        A.equal(options, undefined); requests.push(url);
        const q = new URL(url, "https://local.invalid"), root = map.get(tag)?.history;
        if (!root) return [];
        const out = {};
        // Geschlossene PostgREST-JSONB-Projektion gegen die echte synthetische
        // Paketkette auswerten, niemals den gesamten Vorwert zurueckgeben.
        for (const column of q.searchParams.get("select").split(",")) {
          const [alias, raw] = column.split(":");
          if (!raw) { out[alias] = root[alias] ?? null; continue; }
          out[alias] = raw.replace(/->>/g, "->").split("->").reduce((v, k) => v?.[k], root) ?? null;
        }
        return [clone(out)];
      } })
  };
  if (opts.kette) storage.getBriefingFensterKette = (id, tag, o) => S.getBriefingFensterKette(id, tag, { ...o, bereit: true,
    request: async (url, options) => {
      A.equal(options, undefined); requests.push(url);
      const q = new URL(url, "https://local.invalid"), root = map.get(tag)?.history;
      if (!root) return [];
      const out = {};
      for (const column of q.searchParams.get("select").split(",")) {
        const [alias, raw] = column.split(":");
        if (!raw) { out[alias] = root[alias] ?? null; continue; }
        out[alias] = raw.replace(/->>/g, "->").split("->").reduce((v, k) => v?.[k], root) ?? null;
      }
      return [clone(out)];
    } });
  return { map, reads, requests, storage, run: (mehr = {}) => L.fensterFuerMorgen(storage, profile, day, { jetzt: now, ...mehr }) };
}
// Ein unbeweisbares Fenster ist UNKNOWN, sperrt aber die Tagesausgabe nicht mehr.
async function rueckfall(promise) {
  const r = await promise, standard = F.frischeFenster({ jetzt: now });
  A.equal(r.fenster.fensterUnbekannt, true); A.equal(r.fenster.quelle, "vorabend-standard");
  A.equal(r.fenster.start, standard.start); A.equal(r.heutiger.lauf, null);
  A.equal(typeof r.fenster.fensterGrund, "string"); return r;
}
function mitFolgepaketen(entry, anzahl = 1) {
  const paket = basis => ({ id: basis.id, user_id: basis.user_id, slot: basis.slot, generated_at: basis.generated_at,
    payload: { version: B.VERSION, mandat: profile.id, tag: entry.receipt.payload.berlinTag,
      profilHash: B.profilHash(profile), profilHashVersion: 2, erzeugtAm: basis.generated_at,
      briefing: clone(basis.briefing), quellenStand: { briefingHash: B.hash(basis.briefing) } } });
  let row = paket(entry.basis);
  for (let i = 1; i <= anzahl; i++) {
    const basis = { ...entry.basis, generated_at: new Date(Date.parse(entry.receipt.payload.erzeugtAm) + i * 30000).toISOString(),
      briefing: { ...clone(entry.basis.briefing), reason: "spaetere-Teilaktualisierung-" + i } };
    const next = paket(basis); next.payload.vorherigerStand = row; row = next;
  }
  entry.history = row;
  entry.basis = { id: row.id, user_id: row.user_id, slot: row.slot, generated_at: row.generated_at, briefing: row.payload.briefing };
  return entry;
}
let count = 0;
async function test(name, fn) { await fn(); count++; console.log("PASS " + name); }
async function main() {
  await test("Gebundener Gap13 und heutiger Gap14 schliessen kein Fenster vor damaligem Vorbereitungsbriefing12", async () => {
    const a = stand("2026-11-12", "inhalt"), b = stand("2026-11-13"), c = stand(day);
    const w = welt([a,b,c]), before = JSON.stringify([...w.map]), result = await w.run();
    A.equal(result.fenster.start, a.receipt.payload.erzeugtAm); A.equal(result.heutiger.lauf.status, "erfolg");
    A.equal(result.heutiger.checkpoint.zustand, "offen"); A.deepEqual(w.reads, [day,"2026-11-13","2026-11-12"]);
    const doc = { id: "rd-neuer-originalbeleg", url: "https://example.invalid/original/neuer-beleg",
      title: "Synthetischer veroeffentlichter Entwurf", summary: "Ein benannter Entwurf wurde vorgelegt.", published_at: "2026-11-13T13:54:00Z" };
    A.equal(V.tagesAnlass([doc], now, { start: c.receipt.payload.fensterStart }), null);
    A.equal(V.tagesAnlass([doc], now, result.fenster).art, "neue-quelle");
    A.equal(JSON.stringify([...w.map]), before, "Historische Erfolgspakete und Quittungen bleiben unveraendert");
  });
  await test("Heutiger echter Inhaltsabschluss und ehrliche Ruhelage behalten ihr urspruengliches Fenster idempotent", async () => {
    for (const kind of ["inhalt", "quiet"]) {
      const entry = stand(day, kind), w = welt([entry]);
      const a = await w.run(), b = await w.run();
      A.equal(a.fenster.start, entry.receipt.payload.fensterStart); A.equal(a.fenster.quelle, "lauf-quittung");
      A.deepEqual(a,b); A.deepEqual(w.reads,[day,day]);
      A.equal(a.heutiger.checkpoint.art, kind === "quiet" ? "ruhelage" : "vorbereitungsstand");
    }
  });
  await test("Gebundener stale Vorbereitungsstand ist ein damaliger Abschluss ohne neue Frische oder sieben-Tage-Umdeutung", async () => {
    const e = stand("2026-11-12", "inhalt"), before = JSON.stringify(e);
    A.equal(L.qualifiziereFensterCheckpoint(e.receipt.payload,e.basis,{profile,tag:"2026-11-12",jetzt:now}).zustand,"abschluss");
    A.equal(e.basis.briefing.currentHelmutState.status,"stale");
    A.equal(e.basis.briefing.currentHelmutState.tagesAnlass.beleg.publishedAt,"2026-11-06T03:57:00Z");
    A.equal(JSON.stringify(e),before);
    const quiet = stand(day,"quiet"); quiet.basis.briefing.currentHelmutState.versorgung.zustand="offen";
    quiet.receipt.payload.ausgabeBeleg.briefingHash=B.hash(quiet.basis.briefing);
    A.equal(L.qualifiziereFensterCheckpoint(quiet.receipt.payload,quiet.basis,{profile,tag:day,jetzt:now}).zustand,"offen");
  });
  await test("Vollstaendige Informationsausgabe ohne Arbeitsauftrag schliesst das Fenster, eine offene nicht", async () => {
    // #1803: Ohne Abschluss gaelten dieselben Meldungen am Folgetag erneut als neu.
    const information = (tag, stoere = () => {}) => {
      const e = stand(tag, "quiet"), { briefing } = e.basis, at = e.basis.generated_at;
      Object.assign(briefing.currentHelmutState, { emptyState: { kind: "information" }, generatedAt: at,
        informationsfensterStart: F.frischeFenster({ jetzt: at }).start });
      briefing.items = [{ vorgangId: "vg-synthetisch", aktuellerInformationsbeleg: true, decision: "Beobachten",
        summary: "Belegter Sachstand", whyItMatters: "Der Entwurf beruehrt Ihre Ausschussarbeit.",
        primarySource: { url: "https://example.invalid/original/information", publishedAt: tag + "T00:30:00Z" } }];
      stoere(briefing);
      e.receipt.payload.ausgabeBeleg.briefingHash = B.hash(briefing);
      return e;
    };
    const pruefe = e => L.qualifiziereFensterCheckpoint(e.receipt.payload, e.basis, { profile, tag: "2026-11-13", jetzt: now });
    const gestern = information("2026-11-13"), ergebnis = pruefe(gestern);
    A.equal(ergebnis.zustand, "abschluss"); A.equal(ergebnis.art, "informationsstand");
    const w = welt([gestern]), folgetag = await w.run();
    A.equal(folgetag.fenster.start, gestern.receipt.payload.erzeugtAm);
    for (const stoere of [
      b => { b.currentHelmutState.versorgung.zustand = "offen"; },
      b => { b.currentHelmutState.versorgung.informationsluecken = ["Offener Pflichtbereich"]; },
      b => { b.available = false; },
      b => { b.items = []; },
      b => { b.items[0].primarySource.publishedAt = "2026-11-01T06:00:00Z"; }
    ]) A.equal(pruefe(information("2026-11-13", stoere)).zustand, "offen");
    const unvollstaendig = information("2026-11-13");
    unvollstaendig.receipt.payload.status = L.STATUS_INCOMPLETE;
    A.equal(pruefe(unvollstaendig).zustand, "offen");
  });
  await test("Fehlende oder fremde Hash Profil Mandat Quellen und Speicherbindungen bleiben UNKNOWN statt einen Gap zu erraten", async () => {
    for (const change of [e=>{e.basis=null;},e=>{delete e.receipt.payload.ausgabeBeleg;},
      e=>{e.receipt.payload.ausgabeBeleg.briefingHash="f".repeat(64);},e=>{e.receipt.payload.ausgabeBeleg.profilHash="f".repeat(64);},
      e=>{e.basis.user_id="fremd";},e=>{e.receipt.payload.tenantId="fremd";},
      e=>{e.basis.briefing.currentHelmutState.profileId="fremd";e.receipt.payload.ausgabeBeleg.briefingHash=B.hash(e.basis.briefing);},
      e=>{e.basis.briefing.currentHelmutState.primaryItem.sourceUrl="https://example.invalid/";e.receipt.payload.ausgabeBeleg.briefingHash=B.hash(e.basis.briefing);},
      e=>{e.receipt.payload.fensterStart="ungueltig";},
      e=>{e.receipt.payload.fensterStart=day+"T08:40:00Z";}]) {
      const e=stand(day,"inhalt");change(e);const w=welt([e,stand("2026-11-12","inhalt")]);
      await rueckfall(w.run());A.deepEqual(w.reads,[day]);
    }
    const w=welt();w.storage.getRenderedBriefingV3=async()=>{throw Error("Transport unklar");};
    await rueckfall(w.run());
    const previousFlag=process.env.HELMUT_V3_STORE;process.env.HELMUT_V3_STORE="false";
    try {
      A.equal(S.v3StoreReady(),false);
      A.equal(await S.getRenderedBriefingV3(profile.id,L.SLOT_ERFOLG,day),null,"Nonstrict bleibt inert");
      const unavailable=welt(),attempts=[];
      unavailable.storage.getRenderedBriefingV3=(...args)=>{attempts.push(args[2]);return S.getRenderedBriefingV3(...args);};
      await rueckfall(unavailable.run());
      A.deepEqual(attempts,[day],"Unbereiter nativer Store ist UNKNOWN vor historischem Weiterlesen");
      A.equal(unavailable.requests.length,0);
    } finally {if(previousFlag===undefined)delete process.env.HELMUT_V3_STORE;else process.env.HELMUT_V3_STORE=previousFlag;}
  });
  await test("Ohne qualifizierten Abschluss bleibt der begrenzte Vorabendstandard und maximal zweitaegige Rueckblick unveraendert", async () => {
    const w=welt([stand("2026-11-11","inhalt")]);const result=await w.run();
    A.deepEqual(result.fenster,F.frischeFenster({jetzt:now}));
    A.deepEqual(w.reads,[day,"2026-11-13","2026-11-12"]);A.equal(w.requests.length,0);
  });
  await test("Folgetag erreicht nach mehreren GAP-Folgepaketen den echten davor quittierten Inhaltsabschluss", async () => {
    const a = stand("2026-11-12", "inhalt"), b = mitFolgepaketen(stand("2026-11-13"), 3);
    const w = welt([a,b]), before = JSON.stringify([...w.map]), result = await w.run();
    A.equal(result.fenster.start, a.receipt.payload.erzeugtAm);
    A.deepEqual(w.reads, [day,"2026-11-13","2026-11-12"]);
    A.equal(w.requests.length, 5, "GAP-Basis, drei einzelne Vorwerte, bisheriger Inhaltsabschluss");
    A.equal(JSON.stringify([...w.map]), before);
  });
  await test("Quittierter echter Vorfahrenabschluss behaelt sein damaliges Fenster ohne Neuqualifikation des Folgepakets", async () => {
    for (const tag of [day,"2026-11-13"]) {
      const entry = mitFolgepaketen(stand(tag,"inhalt"),2), w = welt([entry]), before = JSON.stringify(entry);
      const result = await w.run();
      A.equal(result.fenster.start, tag === day ? entry.receipt.payload.fensterStart : entry.receipt.payload.erzeugtAm);
      if (tag === day) A.equal(result.heutiger.checkpoint.art,"vorbereitungsstand");
      A.equal(w.requests.length,3); A.equal(JSON.stringify(entry),before);
    }
  });
  await test("Fremde manipulierte fehlende oder zu tiefe Vorfahren bleiben UNKNOWN und sperren die Tagesausgabe nicht", async () => {
    for (const change of [e=>{delete e.history.payload.vorherigerStand;},
      e=>{e.history.payload.vorherigerStand.user_id="fremd";},
      e=>{e.history.payload.vorherigerStand.id="fremd";},
      e=>{e.history.payload.vorherigerStand.payload.profilHash="f".repeat(64);},
      e=>{e.history.payload.vorherigerStand.payload.profilHashVersion=1;},
      e=>{e.history.payload.vorherigerStand.payload.tag="2026-11-12";},
      e=>{e.history.payload.vorherigerStand.payload.version=999;},
      e=>{e.history.payload.vorherigerStand.generated_at=e.basis.generated_at;},
      e=>{e.history.payload.vorherigerStand.payload.erzeugtAm="ungueltig";},
      e=>{e.history.payload.vorherigerStand.payload.briefing.reason="manipuliert";},
      e=>{e.receipt.payload.ausgabeBeleg.briefingHash="f".repeat(64);},
      e=>{e.history.payload.vorherigerStand.payload.vorherigerStand=e.history;}]) {
      const e=mitFolgepaketen(stand("2026-11-13"),3);change(e);const w=welt([e]);
      await rueckfall(w.run());
    }
    // Der bisherige Einzelstufenweg bleibt auf acht Stufen begrenzt (eingeschraenkter Speicher).
    const deep=welt([mitFolgepaketen(stand("2026-11-13"),9)]);
    await rueckfall(deep.run());A.equal(deep.requests.length,9);
    const broken=welt([mitFolgepaketen(stand("2026-11-13"))]);
    broken.storage.getBriefingFensterVorgaenger=async()=>{throw Error("Transport unklar");};
    await rueckfall(broken.run());
  });
  await test("Fensterkette liest die Zeile einmal begrenzt ohne Vollhistory-URL oder wiederholte Tiefennavigation", async () => {
    const e=mitFolgepaketen(stand("2026-11-13")),w=welt([e]);await w.run();
    const request=w.requests.find(r=>r.includes("select=id,user_id,slot,payload")),q=new URL(request,"https://local.invalid");
    A.equal(q.searchParams.get("id"),"eq."+e.basis.id);A.equal(q.searchParams.get("user_id"),"eq."+profile.id);
    A.equal(q.searchParams.get("slot"),"eq.mandatsbriefing");A.equal(q.searchParams.get("limit"),"2");
    A.equal(q.searchParams.get("select"),"id,user_id,slot,payload");
    A(!/briefing|lage|pruefung|\*/.test(q.searchParams.get("select")),"keine Lage, Pruefung oder Body-Projektion in der Abtastung");
    A(!/->vorherigerStand|stufe\d+ErzeugtAm/.test(request),"keine wiederholte DB-Tiefennavigation in der URL");
    A(request.length<2000,"keine riesige Tiefen-URL");
    for(const tiefe of [0,-1,33,1.5,"2",null])await A.rejects(S.getBriefingFensterVorgaenger(profile.id,day,tiefe,{bereit:true,
      request:async()=>{throw Error("darf nicht lesen");}}),/speicher-nicht-bereit/);
    for(const tiefe of [1,32])A.deepEqual(
      await S.getBriefingFensterVorgaenger(profile.id,day,tiefe,{bereit:true,request:async()=>[]}),null,
      "gebundene Tiefe bis zur Historiengrenze bleibt lesbar");
  });
  await test("Nativer Paketleser projiziert genau einmal Briefing ohne Lage Historie oder Hauptblob und bleibt mandantengefiltert", async () => {
    const e=stand(day,"inhalt"),w=welt([e]);await w.run();A.equal(w.requests.length,1);
    const q=new URL(w.requests[0],"https://local.invalid");
    A.equal(q.searchParams.get("id"),"eq."+e.basis.id);A.equal(q.searchParams.get("user_id"),"eq."+profile.id);
    A.equal(q.searchParams.get("slot"),"eq.mandatsbriefing");
    A.equal(q.searchParams.get("select"),"id,user_id,slot,generated_at,briefing:payload->briefing,inhaltHash:payload->>inhaltHash,erzeugtAm:payload->>erzeugtAm,profilHash:payload->>profilHash");
    for(const rows of [[e.basis,e.basis],[{...e.basis,user_id:"fremd"}],[{...e.basis,id:"fremd"}],{}])
      await A.rejects(S.getBriefingFenstergrundlage(profile.id,day,{bereit:true,request:async()=>rows}));
  });
  await test("Der echte Morgenpfad waehlt die neue gebundene Fenstergrundlage und endet bei UNKNOWN vor jedem Build", async () => {
    const source=fs.readFileSync(require.resolve("../server"),"utf8");
    const start=source.indexOf("        const { heutiger, fenster } = briefingFrische.vertragAktiv()");
    const end=source.indexOf("        const eingang = paketKandidateneingang(tenantId);",start);
    A(start>0&&end>start);
    const script=new vm.Script("(async()=>{"+source.slice(start,end)+"return {heutiger,fenster};})()");
    const w=welt([stand(day),stand("2026-11-13"),stand("2026-11-12","inhalt")]);
    const run=(ganztags=false)=>script.runInNewContext({briefingFrische:{...F,vertragAktiv:()=>true},briefingLauf:L,
      storageModul:w.storage,profile,berlinTag:day,t0:now.getTime(),Date,ganztags});
    A.equal((await run()).fenster.start,"2026-11-12T08:26:31.371Z");
    A.equal((await run(true)).fenster.start,"2026-11-12T05:45:00.000Z");
    w.map.get(day).receipt.payload.ausgabeBeleg.briefingHash="0".repeat(64);
    const fallback=await run();A.equal(fallback.fenster.fensterUnbekannt,true);
    A.equal(fallback.fenster.start,F.frischeFenster({jetzt:now}).start,"kein erfundenes Fenster, aber auch keine Auslieferungssperre");
  });
  await test("Tiefe Nachzugskette findet den gebundenen Stand auf Tiefe 20 mit genau einem Zeilenlesevorgang", async () => {
    const a=stand("2026-11-12","inhalt"),b=mitFolgepaketen(stand("2026-11-13"),20);
    const w=welt([a,b],{kette:true}),result=await w.run();
    A.equal(result.fenster.start,a.receipt.payload.erzeugtAm);
    const kettenLese=w.requests.filter(r=>r.includes("select=id,user_id,slot,payload"));
    // Eine Zeile, ein Transfer: die gebundene Stufe wird aus der bereits gelesenen
    // Abtastzeile bedient. Ein zweiter Volltransfer derselben Zeile entfaellt.
    A.equal(kettenLese.length,1,"genau ein Zeilenlesevorgang fuer Abtastung und gebundene Lesung");
    for(const r of kettenLese){
      const q=new URL(r,"https://local.invalid");
      A.equal(q.searchParams.get("id"),"eq."+b.basis.id);A.equal(q.searchParams.get("user_id"),"eq."+profile.id);
      A.equal(q.searchParams.get("slot"),"eq.mandatsbriefing");A.equal(q.searchParams.get("limit"),"2");
      A.equal(q.searchParams.get("select"),"id,user_id,slot,payload","eine begrenzte Zeilenprojektion, keine Tiefennavigation");
      A(!/->vorherigerStand|stufe\d+ErzeugtAm|\*/.test(r),"keine wiederholte Tiefennavigation oder Vollprojektion");
      A(r.length<2000,"begrenzte Abfrage-URL");
    }
    // Eine mitgegebene Zeile wird strikt gebunden: fremde Kennung oder fremdes Mandat
    // ist ein Fehler, keine stille Ausweichlesung.
    for(const kaputt of [{id:"bf-fremd-mandatsbriefing-2026-11-13",user_id:profile.id,slot:"mandatsbriefing"},
      {id:b.basis.id,user_id:"fremd",slot:"mandatsbriefing"},{id:b.basis.id,user_id:profile.id,slot:"lage"}])
      await A.rejects(S.getBriefingFensterVorgaenger(profile.id,"2026-11-13",1,{bereit:true,zeile:kaputt,
        request:async()=>{throw Error("darf nicht lesen");}}),/briefing-fenster-bindung/);
  });
  await test("Zu tiefe oder nicht abtastbare Kette bleibt UNKNOWN ohne die Tagesausgabe zu sperren", async () => {
    await rueckfall(welt([mitFolgepaketen(stand("2026-11-13"),33)],{kette:true}).run());
    for(const change of [e=>{e.history.payload.vorherigerStand.payload.erzeugtAm="ungueltig";},
      e=>{e.history.payload.vorherigerStand.generated_at=e.history.generated_at;}]){
      const e=mitFolgepaketen(stand("2026-11-13"),4);change(e);
      await rueckfall(welt([e],{kette:true}).run());
    }
    const ohne=welt([mitFolgepaketen(stand("2026-11-13"),3)],{kette:true});
    ohne.storage.getBriefingFensterKette=async()=>{throw Error("Transport unklar");};
    await rueckfall(ohne.run());
  });
  await test("Geworfener Mandatsfehler wird als Fehlerquittung sichtbar statt still zu fehlen", async () => {
    const source=fs.readFileSync(require.resolve("../server"),"utf8");
    const start=source.indexOf("      // Ein geworfener Fehler verlaesst den Mandatsblock vor JEDER Quittung");
    const end=source.indexOf("      const belegErgebnisse = (summary.results || [])",start);A(start>0&&end>start);
    const script=new vm.Script("(async()=>{"+source.slice(start,end)+"return summary;})()"),quittungen=[];
    const summary=await script.runInNewContext({briefingFrische:{vertragAktiv:()=>true},
      classifyPipelineError:require("../lib/helmut/redact").classifyPipelineError,
      briefingLauf:{...L,schreibeQuittung:async(storage,q)=>{quittungen.push(q);return {verifiziert:true};}},
      storageModul:{},berlinTag:day,Date,console:{error(){}},summary:{results:[
        {politicianId:"mandat-a",failed:true,error:"briefing-fenstergrundlage-unbekannt"},
        {politicianId:"mandat-b",failed:true,error:"x",frischeBeleg:{tag:day}},
        {politicianId:"mandat-c",skipped:true,reason:"laeuft-bereits"}]}});
    A.equal(quittungen.length,1,"nur der beleglose Fehlschlag erhaelt eine Fehlerquittung");
    A.equal(quittungen[0].status,"fehler");A.equal(quittungen[0].tenantId,"mandat-a");
    A.equal(quittungen[0].grund,"briefing-fenstergrundlage-unbekannt");A.equal(quittungen[0].berlinTag,day);
    A.equal(summary.results[0].frischeBeleg.status,"fehler");
    A.deepEqual(summary.results[1].frischeBeleg,{tag:day},"bestehender Beleg bleibt unangetastet");
    A.equal(summary.results[2].frischeBeleg,undefined);
  });
  await test("Ohne Abschluss der Vortage beginnt die Tagesausgabe am Redaktionsschluss des Vortags statt um 16 Uhr", async () => {
    const schnitt = F.berlinZeitpunkt("2026-11-13", 6, 45).toISOString();
    const vormittag = [{ id: "rd-vormittag", url: "https://example.invalid/original/vormittag", title: "Synthetischer Beschluss",
      summary: "Ein benannter Entwurf wurde vorgelegt.", published_at: "2026-11-13T10:30:00Z" }];
    const offen = [stand("2026-11-12"), stand("2026-11-13"), stand(day)];
    const alt = await welt(offen).run(), neu = await welt(offen).run({ redaktionsschluss: true });
    A.equal(V.tagesAnlass(vormittag, now, alt.fenster), null, "Vorabendfenster laesst den Vormittag aus");
    A.equal(neu.fenster.start, schnitt); A.equal(neu.fenster.quelle, "redaktionsschluss-vortag");
    A.equal(neu.fenster.letzterErfolgAt, null, "ein Redaktionsschluss ist kein letzter Erfolg");
    A.equal(V.tagesAnlass(vormittag, now, neu.fenster).art, "neue-quelle");
    A.equal(V.tagesAnlass([{ ...vormittag[0], published_at: "2026-11-13T05:00:00Z" }], now, neu.fenster), null, "keine Archivfreigabe");
    const unklar = stand("2026-11-13"); unklar.basis = null;
    const rueck = await welt([unklar]).run({ redaktionsschluss: true });
    A.equal(rueck.fenster.fensterUnbekannt, true); A.equal(rueck.fenster.start, schnitt);
    // Verwirft ein kürzerer Rückblick den Schnitt, behauptet die Quelle ihn auch nicht.
    const altRueckblick = process.env.HELMUT_BRIEFING_MAX_RUECKBLICK_TAGE;
    process.env.HELMUT_BRIEFING_MAX_RUECKBLICK_TAGE = "0.5";
    try {
      const kurz = await welt(offen).run({ redaktionsschluss: true });
      A.equal(kurz.fenster.start, alt.fenster.start); A.equal(kurz.fenster.quelle, "vorabend-standard");
    } finally {
      if (altRueckblick === undefined) delete process.env.HELMUT_BRIEFING_MAX_RUECKBLICK_TAGE;
      else process.env.HELMUT_BRIEFING_MAX_RUECKBLICK_TAGE = altRueckblick;
    }
    // Ein echter Abschluss behaelt Vorrang.
    const abschluss = await welt([stand("2026-11-12", "inhalt"), stand("2026-11-13")]).run({ redaktionsschluss: true });
    A.equal(abschluss.fenster.start, F.berlinZeitpunkt("2026-11-12", 6, 45).toISOString());
    A.equal(abschluss.fenster.quelle, "letzter-lauf");
  });
  A.equal(count,16);A.deepEqual(forbidden,[]);
  console.log(`${count}/${count} neue Checkpointgruppen bestanden; keine alten Tests Modelle Datenbank oder historischen Writes.`);
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1;}).finally(()=>{
  Object.assign(AI,originalAI);S.reserveLlmCall=originalReserve;
});
