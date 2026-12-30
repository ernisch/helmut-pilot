"use strict";
const assert = require("node:assert/strict");
const { lese } = require("../lib/helmut/dip-vorgangsfakten");
const { binde } = require("../lib/helmut/prosa-faktenplan");
const fixture = require("./fixtures/dip-vorgangsfakten-amtlich.json");
const p = fixture.documents.find(d => d.id === "699175");
const orig=global.fetch, key=process.env.DIP_API_KEY;
const tag="2026-09-20", positionIds=[p.id];
const basic = { id:"synthetisch",parliamentType:"Bundestag",deputyCommittees:["Haushaltsausschuss"] };
async function main() {
  assert.equal(process.env.HELMUT_LOKALER_SCHUTZ,"aktiv");
  process.env.DIP_API_KEY="offline-profil";
  global.fetch=async () => new Response(JSON.stringify(p),{headers:{"content-type":"application/json"}});
  const r = await lese({positionIds,tag,profile:basic});
  const relevant=r.fakten.filter(f=>f.formulierungen.profil);
  assert.equal(relevant.length,1);
  assert(relevant[0].formulierungen.profil.includes('unter den stellvertretenden Ausschussmitgliedschaften'));
  assert(relevant[0].formulierungen.profil.includes('"Haushaltsbegleitgesetz 2027"'));
  assert(!relevant[0].formulierungen.profil.includes("Vorsitz"));
  assert(!relevant[0].formulierungen.option);
  console.log("PASS Amtliche Ueberweisung trifft genau den hinterlegten stellvertretenden Ausschuss");
  for (const parliamentType of [undefined,"Landtag","Bundesregierung","Bundestag und Landtag"]) {
    const r=await lese({positionIds,tag,profile:{...basic,parliamentType}});
    assert(!r.fakten.some(f=>f.formulierungen.profil));
  }
  console.log("PASS Gleicher Ausschussname im Landtag oder ohne explizite Ebene erzeugt keinen Bezug");
  for (const patch of [{deputyCommittees:["Haushalt"]},{committees:["Haushaltsausschuss"]},
    {politische_ebene:"landtag"},{deputyCommittees:[]}]) {
    const r=await lese({positionIds,tag,profile:{...basic,...patch}});
    assert(!r.fakten.some(f=>f.formulierungen.profil));
  }
  console.log("PASS Themenwort, widerspruechliche Mitgliedschaft oder Ebenen werden nicht bestaetigt");
  const normal=await lese({positionIds,tag,profile:{id:"synthetisch",politische_ebene:"bundestag",ausschuesse:["Haushaltsausschuss"]}});
  assert(normal.fakten.find(f=>f.formulierungen.profil).formulierungen.profil.includes("unter den Ausschussmitgliedschaften"));
  console.log("PASS Aktuelles relationales Profilformat bleibt vom Stellvertretungsformat getrennt");
  const profile=structuredClone(basic);
  global.fetch=async () => { profile.deputyCommittees=[]; return new Response(JSON.stringify(p),{headers:{"content-type":"application/json"}}); };
  const before=await lese({positionIds,tag,profile});
  assert(before.fakten.some(f=>f.formulierungen.profil));
  assert.equal(profile.deputyCommittees.length,0);
  console.log("PASS Profilaufnahme bleibt waehrend des asynchronen Quellenabrufs konsistent");
  const f=relevant[0], args={...r,profile:basic,tag,
    feldvertrag:[{pfad:"/whyRelevant",zweck:"profil",vorgangId:f.vorgangId}]};
  const bound=binde(args);
  const plan={version:1,basisHash:bound.basisHash,felder:[{pfad:"/whyRelevant",zweck:"profil",faktId:f.id}]};
  assert.equal(bound.formuliere(plan).felder[0].text,f.formulierungen.profil);
  assert.throws(()=>binde({...args,profile:{...basic,id:"fremdes-mandat"}}),/profil-abweichend/);
  console.log("PASS Konkreter Profilbezug bindet an genau dieses Mandat, kein globaler Mandatstext");
  await assert.rejects(()=>lese({positionIds,tag,profile:{}}),/profil/);
  console.log("PASS Unbekannte Mandatsidentitaet wird abgelehnt");
  const ids=[p.id,"699347"], seen=[];
  global.fetch=async url=>{
    const id=new URL(url).pathname.split("/").pop(); seen.push(id);
    ids[1]="../../fremd"; ids.push("699366");
    return new Response(JSON.stringify(fixture.documents.find(d=>d.id===id)),{headers:{"content-type":"application/json"}});
  };
  const snapshot=await lese({positionIds:ids,tag,profile:basic});
  assert.deepEqual(seen,[p.id,"699347"]); assert.equal(snapshot.quellen.length,2);
  console.log("PASS Validierte Positionsauswahl kann waehrend des Abrufs weder ersetzt noch erweitert werden");
  const DIP = require("../lib/helmut/dip");
  const dokumente = [
    { id: "990001", titel: "Arbeit und Soziales: Bericht", datum: "2026-11-16" },
    { id: "990002", titel: "Neue Förderprogramme", datum: "2026-11-16", ressort: [{ titel: "Wirtschaft und Energie" }] },
    { id: "990003", titel: "Digitales und Staatsmodernisierung: Bericht", datum: "2026-11-16" },
    { id: "990004", titel: "Sachstand zum Naturschutz", datum: "2026-11-16" }
  ];
  const titelFehlt = { id: "990005", titel: "", datum: "2026-11-16", ressort: [{ titel: "Wirtschaft und Energie" }] };
  const normalisiert = [...dokumente, titelFehlt].map(DIP.normalizeDrucksache).filter(Boolean);
  const deputy = [" Wirtschaft und Energie ", "Digitales und Staatsmodernisierung"];
  // Eingangsrelevanz liefert auch fuer LT amtlichen Hintergrund. Sie bestaetigt
  // KEINE Mitgliedschaft in einem Bundesausschuss; die acht obigen Grenzen bleiben.
  for (const parliamentType of ["Bundestag", "Landtag"]) {
    for (const field of ["deputyCommittees", "stellvertretende_ausschuesse"]) {
      const profil = { id: "source-filter-test", parliamentType, [field]: deputy }, before = JSON.stringify(profil);
      assert.deepEqual(DIP.filterForProfile(normalisiert, profil).map(d => d.id), ["990002", "990003"]);
      assert.equal(JSON.stringify(profil), before);
    }
  }
  console.log("PASS BT/LT Stellvertretungsfelder erreichen bestaetigte Titel-/Ressorttreffer ohne Rollenaufwertung");
  for (const profil of [{}, { deputyCommittees: [] }, { stellvertretende_ausschuesse: ["Recht"] }, { deputyCommittees: ["Wi"] }])
    assert.deepEqual(DIP.filterForProfile(normalisiert, profil), []);
  assert.equal(normalisiert.length, 4, "Fehlender amtlicher Titel wird nicht durch Ressorttreffer ersetzt");
  assert.deepEqual(DIP.filterForProfile(normalisiert, { committee: "ARBEIT UND SOZIALES" }).map(d => d.id), ["990001"]);
  console.log("PASS Fehlender oder unpassender Beleg bleibt gesperrt, Hauptausschuss und Normalisierung bleiben erhalten");
  const provider = require("../lib/helmut/anbieter-steuerung");
  const originalProvider = { reserviere: provider.reserviere, melde: provider.melde, starteLeaseWache: provider.starteLeaseWache };
  let zeit = Date.parse("2026-11-17T12:00:00Z"), requests = 0;
  const env = { DIP_API_KEY: "declared-offline-source-filter", HELMUT_ANBIETER_STEUERUNG: "on", HELMUT_TERMINNACHLADUNG: "off" };
  provider.reserviere = async () => ({ erlaubt: true }); provider.melde = async () => ({});
  provider.starteLeaseWache = () => ({ signal: new AbortController().signal, verloren: () => false, beenden() {} });
  // Bezugs- und Textlisten sind kein Teil des Globalcaches und antworten hier leer.
  const leer = () => new Response(JSON.stringify({ numFound: 0, documents: [] }), { headers: { "content-type": "application/json" } });
  const response = async (url, options) => {
    if (new URL(url).pathname !== "/api/v1/drucksache") return leer();
    requests++; assert.equal(new URL(url).origin, "https://search.dip.bundestag.de");
    assert.equal(new URL(url).searchParams.has("apikey"), false);
    assert.equal(options.headers.Authorization, "ApiKey " + env.DIP_API_KEY);
    return new Response(JSON.stringify({ documents: dokumente }), { headers: { "content-type": "application/json" } });
  };
  const ohneNeuenAbruf = async url => { if (new URL(url).pathname === "/api/v1/drucksache") requests++; return leer(); };
  const lesen = (profil, request = response) => DIP.getQueueDocuments(profil, {
    deadlineMs: zeit + 30000, now: () => zeit, env, fetch: request });
  try {
    assert.deepEqual((await lesen({ committee: "Arbeit und Soziales" })).map(d => d.id), ["990001"]);
    assert.equal(requests, 1);
    for (const parliamentType of ["Bundestag", "Landtag"]) for (const field of ["deputyCommittees", "stellvertretende_ausschuesse"]) {
      const hit = await lesen({ parliamentType, [field]: deputy }, ohneNeuenAbruf);
      assert.deepEqual(hit.map(d => d.id), ["990002", "990003"]);
    }
    assert.deepEqual(await lesen({ deputyCommittees: ["Recht"] }, ohneNeuenAbruf), []);
    assert.equal(requests, 1, "Geteilter Cache behaelt auch vorher nicht ausgewaehlte Dokumente");
    // Regulärer TTL-Ablauf statt Cacheloeschung oder Invalidierung.
    zeit += 31 * 60000;
    assert.deepEqual((await lesen({ stellvertretende_ausschuesse: deputy })).map(d => d.id), ["990002", "990003"]);
    assert.equal(requests, 2);
  } finally { Object.assign(provider, originalProvider); }
  console.log("PASS Nativer API- und Globalcachepfad filtern Stellvertretungen ohne Cache-Reset oder Zusatzabruf");
  console.log("11/11 begrenzte Profil und Aufnahmegruppen bestanden; kein individueller Auftrag und keine 36er Fachabnahme.");
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{
  global.fetch=orig; if(key===undefined)delete process.env.DIP_API_KEY;else process.env.DIP_API_KEY=key;
});
