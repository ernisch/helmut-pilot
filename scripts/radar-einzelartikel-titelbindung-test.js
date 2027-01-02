"use strict";
// Geprüft wird hier die Titel- und Datumsbindung, nicht das Nutzungsrecht: Die Beispieladressen sind inzwischen gesperrt.
// Die Anzeigesperre selbst prüft quellenrechte-anzeige-test.js.
require("./fixtures/abbau-e-altbestand").imKatalog(); // Testdaten: Quellen, die Schritt E aus dem Katalog nahm.
require("./fixtures/quellenrechte-offen")();
// Nur neue Artikelanzeigefaelle, vorhandene synthetische Paketquellen und echte
// Producer-/Appreaderlogik. Keine alten Gruppen, Modelle, DB oder Quellenabrufe.
const A=require("node:assert/strict"),V=require("../lib/helmut/briefing-bereichsvertrag"),
  B=require("../lib/helmut/briefing-speicher"),D=require("../lib/helmut/tagespaket-auslieferung"),
  L=require("../lib/helmut/briefing-lauf"),P=require("../lib/helmut/publication-eligibility"),
  R=require("../lib/helmut/radarState"),S=require("../lib/helmut/storage"),AI=require("../lib/helmut/ai"),
  F=require("./fixtures/profilhash-integration");
if(process.argv.length!==2)throw Error("Unbekannte Testauswahl");
const {day,now}=F,profile={...F.profile,party:"Die Linke",faction:"Die Linke"},clone=structuredClone,vid="vg-synthetische-koalition",
  actorOld="Alte Partei stimmt in Beispielstadt ueber den Vertrag ab",
  actorNew="Die Linke stimmt ueber denselben Vertrag ab",
  url="https://example.invalid/koalition/abstimmung",at=day+"T05:00:00Z";
const docs=[{id:"rd-actor-alt",title:actorOld,summary:"Die Delegierten beraten den Vertrag zur gemeinsamen Regierungsbildung und prüfen die Vereinbarungen für den Nahverkehr.",
  url:"https://example.invalid/koalition/vorher",published_at:"2026-09-12T05:00:00Z"},
  {id:"rd-actor-neu",title:actorNew,summary:"Die Delegierten haben den Vertrag zur gemeinsamen Regierungsbildung samt den Vereinbarungen für den Nahverkehr angenommen.",
    url:"https://www.example.invalid/koalition/abstimmung",published_at:at,privateReview:"NICHT-IN-DER-ANZEIGE"}];
const item={vorgangId:vid,documentId:"rd-actor-neu",title:actorOld,sourceUrl:url,publishedAt:at,
  ursprungsBeleg:{documentId:"rd-actor-neu",url},relationTypes:["party"]};
function produce(rows=docs,i=item,dynamic=false){return V.radarAnzeige({mentions:[],environment:{party:dynamic?[]:[i]},
  dynamics:dynamic?[{...i,publishedAt:undefined,lastUpdatedAt:at}]:[]},{[vid]:rows},now,[],profile);}
const oldPolicy=process.env[P.ENV],modules=[S,AI].map(m=>[m,{...m}]),native=modules[0][1],forbidden=[];
const fail=name=>()=>{forbidden.push(name);throw Error("Verboten: "+name);};
for(const [k,v] of Object.entries(S))if(typeof v==="function"&&k!=="assertTenant")S[k]=fail("storage."+k);
for(const [k,v] of Object.entries(AI))if(typeof v==="function"&&/^(generate|request|enrich|assess)/.test(k))AI[k]=fail("ai."+k);
process.env[P.ENV]=JSON.stringify({version:1,holds:[{publicationUrl:"https://example.invalid/held",reason:"unresolved-event-relation",
  review:{id:"synthetische-artikelbindung",receiptSHA256:"a".repeat(64),koSHA256:"b".repeat(64),sourceSHA256:"c".repeat(64)}}]});
const hadPolicy=Object.hasOwn(F.briefing,"publicationEligibilityPolicy"),fixturePolicy=F.briefing.publicationEligibilityPolicy;
F.briefing.publicationEligibilityPolicy=P.publicInfo();
async function fixture(){
  const full=F.fixture(profile).text,rows=new Map([[full.id,clone(full)]]),reads=[],identityReads=[];
  const briefing=clone(F.briefing),lage=B.lageAusgabe(full.payload);
  briefing.currentHelmutState={status:"empty",qualityStatus:"empty",profileId:profile.id,tenantId:null,items:[],
    primaryItem:null,primaryVorgangId:null,emptyState:{kind:"gap"},versorgung:{version:1,zustand:"offen"}};
  briefing.items=briefing.items.map((i,n)=>({...i,sources:lage.paragraphs[n].sources}));
  const publicSources=docs.map(d=>({title:d.title,summary:d.summary,url:d.url,publishedAt:d.published_at,name:"Synthetische Quelle"}));
  briefing.items.push({vorgangId:vid,title:actorOld,sources:publicSources,primarySource:clone(publicSources[1])});
  briefing.tagespaketGrundlage=[1,2].map(i=>({id:"ko-synth-"+i,vorgang_id:"vg-synth-"+i}));
  briefing.tagespaketGrundlage.push({id:"ko-actor",vorgang_id:vid});briefing.publicationEligibilityPolicy=P.publicInfo();
  const dynamics=lage.paragraphs.map((p,n)=>({vorgangId:p.vorgangIds[0],title:"Alter aggregierter Vorgangstitel "+n,
    sourceUrl:p.sources[0].url,lastUpdatedAt:p.sources[0].publishedAt,summary:"",shortSummary:""}));
  const environment={party:[clone(item)],constituency:[],committees:[]};
  briefing.currentRadarState={profileId:profile.id,status:"fresh",dynamics:clone(dynamics),environment:clone(environment),
    anzeige:{status:"fresh",lastUpdated:at,mentions:[],articles:[],dynamics,environment,
      summary:R.buildSummary([],environment,dynamics,now,{nurAnzeige:true})}};
  const identities=briefing.items.flatMap((i,n)=>i.sources.map((q,k)=>({knowledge_object_id:n<2?"ko-synth-"+(n+1):"ko-actor",
    raw_document_id:`rd-identity-${n}-${k}`,raw_documents:{id:`rd-identity-${n}-${k}`,url:q.url,canonical_url:null}})));
  const storage={assertTenant:S.assertTenant,listKnowledgeObjectsByIds: require("./fixtures/paket-rechtestand"), getRenderedBriefingV3:async(id,slot,date)=>{
    reads.push([id,slot,date]);return clone(rows.get(`bf-${id}-${slot}-${date}`)||null);},
    insertRenderedBriefingV3:async row=>{rows.set(row.id,clone(row));return {saved:true};},
    getPublicationSourceIdentities:deps=>native.getPublicationSourceIdentities(deps,{request:async path=>{
      const q=new URL(path,"https://local.invalid");A.equal(q.pathname,"/rest/v1/helmut_ko_quellen");identityReads.push(path);
      const offset=Number(q.searchParams.get("offset")),limit=Number(q.searchParams.get("limit"));return clone(identities.slice(offset,offset+limit));}})};
  await B.materialisiere({profile,userId:profile.id,briefing,lageAnsicht:lage,storage,now});
  const row=rows.get(`bf-${profile.id}-${B.SLOT}-${day}`);
  function rebind(){row.payload.quellenStand=D.quellenStand(row.payload);row.payload.inhaltHash=B.inhaltHash(row.payload);
    const payload=L.quittung({tenantId:profile.id,berlinTag:day,erzeugtAm:now,status:L.STATUS_ERFOLG,
      fensterStart:day+"T00:00:00Z",ausgabeBeleg:require("../lib/helmut/briefing-ausgabebeleg").ausPaket(row)});
    rows.set(L.laufId(profile.id,day),{id:L.laufId(profile.id,day),user_id:profile.id,slot:L.SLOT_ERFOLG,generated_at:now.toISOString(),payload});}
  rebind();reads.length=0;storage.insertRenderedBriefingV3=fail("Paketwrite");
  return {row,rows,reads,identityReads,storage,rebind,read:args=>D.lese({profile,userId:profile.id,now,storage,...args})};
}
let count=0;function test(name,fn){return Promise.resolve().then(fn).then(()=>{count++;console.log("PASS "+name);});}
async function main(){
  await test("Producerumfeld zeigt eigene neue Artikelueberschrift statt altem Akteurtitel bei gleichem Vorgang",()=>{
    const before=JSON.stringify({docs,item}),out=produce().environment.party[0];
    A.equal(out.title,actorNew);A.equal(out.sourceUrl,url);A.equal(out.publishedAt,at);
    A.equal(out.documentId,item.documentId);A.equal(out.summary,"");A.equal(out.shortSummary,"");
    A.ok(!JSON.stringify(out).includes("NICHT-IN-DER-ANZEIGE"));A.equal(JSON.stringify({docs,item}),before);
  });
  await test("Dynamiktitel ist ebenfalls artikelgebunden und bleibt bei anderer Quellenreihenfolge identisch",()=>{
    const a=produce(docs,item,true).dynamics[0],b=produce([...docs].reverse(),item,true).dynamics[0];
    A.deepEqual(a,b);A.equal(a.title,actorNew);A.equal(a.lastUpdatedAt,at);A.equal(a.beobachtungsBeleg.art,"weitere-berichte");
    A.ok(a.evidence.includes("kein politischer Trend"));
  });
  await test("Tagesradar behaelt geprueftes Signal ausserhalb der gekuerzten Briefingquellen",()=>{
    const anzeige=produce(docs,item,true), aktuellerStand={items:[{vorgangId:vid,sources:[docs[0]]}],
      currentRadarState:{status:"fresh",profileId:profile.id,anzeige,dynamics:clone(anzeige.dynamics)}};
    const gespeicherterStand={currentHelmutState:{items:[]},gespeicherterNachweis:{inhaltHash:"historisch"}};
    const vorher=clone({aktuellerStand,gespeicherterStand});
    const aktualisiere=radarQuellen=>D.aktualisiereTagesansichten(gespeicherterStand,aktuellerStand,null,{now,profile,radarQuellen});
    const out=aktualisiere({[vid]:docs});
    A.equal(out.currentRadarState.anzeige.dynamics[0]?.title,actorNew);
    A.equal(out.currentRadarState.anzeige.dynamics[0]?.sourceUrl,url);
    A.deepEqual(out.gespeicherterNachweis,gespeicherterStand.gespeicherterNachweis);
    A.deepEqual(out.currentHelmutState,gespeicherterStand.currentHelmutState);
    for(const quellen of [undefined,{[vid]:[docs[0]]},{[vid]:[docs[0],{...docs[1],summary:docs[0].summary}]}])
      A.deepEqual(aktualisiere(quellen).currentRadarState.anzeige.dynamics,[]);
    A.ok(!JSON.stringify(out).includes("NICHT-IN-DER-ANZEIGE"));
    A.deepEqual({aktuellerStand,gespeicherterStand},vorher);
  });
  await test("Fehlende mehrdeutige fremde oder abweichend datierte Quellen erzeugen keine Artikelbehauptung",()=>{
    const changed=[[],[docs[0]],docs.map(d=>d.id==="rd-actor-neu"?{...d,published_at:null}:d),
      docs.map(d=>d.id==="rd-actor-neu"?{...d,published_at:day+"T05:00:00.001Z"}:d),
      [...docs,{...docs[1],title:"Abweichender Titel derselben Artikelversion"}],
      docs.map(d=>d.id==="rd-actor-neu"?{...d,id:"rd-fremd"}:d),
      docs.map(d=>d.id==="rd-actor-neu"?{...d,vorgangId:"vg-fremd"}:d)];
    for(const rows of changed)A.equal(produce(rows).environment.party.length,0);
  });
  await test("Fremde gespeicherte Quelle ohne belegten Vorgangskern erreicht keine Radar-Anzeige oder Zaehlung",()=>{
    const zeit=t=>new Date(now.getTime()-t).toISOString(),d=(id,titel,typ,t)=>({id,title:titel,summary:"",
      url:"https://example.invalid/rente/"+id,canonical_url:"https://example.invalid/rente/"+id,
      source_name:"Synthetische Quelle",source_type:typ,link_type:"direct",published_at:zeit(t)});
    const rows=[d("rente-1","Koalitionsstreit über die Rentenreform bekommt neue Härte","media",26*36e5),
      d("rente-2","Koalitionsstreit über Frührente: Welche Lösung ist denkbar?","bundestag",20*36e5),
      d("rente-3","Rentenreform: Rente und Koalitions-Spaltpilz","media",18*36e5),
      d("ausland","Wahl in Spanien: Verliert Premier Sánchez sein Amt? Themen, Umfragen und Koalitions-Optionen","media",2*36e5)];
    const ko={id:"ko-rente",vorgang_id:"vg-rente",status:"neu",understanding_status:"complete",
      best_source_url:"https://example.invalid/rente/ausland",best_link_type:"direct",
      display_title:"Koalitionsstreit über abschlagsfreie Frührente",
      headline:"Koalitionsstreit über abschlagsfreie Frührente eskaliert",
      was_ist_passiert:"Die Koalition streitet über die Rentenreform und die abschlagsfreie Frührente.",
      source_document_count:4};
    const policy=process.env[P.ENV];delete process.env[P.ENV];
    let state;
    try{
      state=R.buildCurrentRadarState({profile:{id:"radar-quellenkern",committees:["Arbeit und Soziales"]},now,
        decisions:[{knowledge_object_id:ko.id,score:60,decision:"Beobachten",matched_features:[]}],
        kosById:{[ko.id]:ko},sourcesByVorgang:{[ko.vorgang_id]:rows}});
    }finally{process.env[P.ENV]=policy;}
    const dyn=state.anzeige.dynamics[0];A(dyn);
    A.equal(dyn.sourceUrl,"https://example.invalid/rente/rente-3");
    A.equal(dyn.title,"Rentenreform: Rente und Koalitions-Spaltpilz");
    A.ok(!dyn.relatedSourceIds.includes("ausland"));
    A.ok(!JSON.stringify(state.anzeige).includes("Spanien"));
  });
  await test("Quellenkern nimmt nur die eindeutig groesste belegte Gruppe und laesst Grenzfaelle unveraendert",()=>{
    const zeit=t=>new Date(now.getTime()-t).toISOString(),d=(id,titel,t)=>({id,title:titel,summary:"",
      url:"https://example.invalid/rente/"+id,canonical_url:"https://example.invalid/rente/"+id,
      source_name:"Synthetische Quelle",source_type:"media",link_type:"direct",published_at:zeit(t)});
    const renteA=d("r1","Koalitionsstreit über die Rentenreform bekommt neue Härte",26*36e5);
    const renteB=d("r2","Rentenreform: Rente und Koalitions-Spaltpilz",20*36e5);
    const pflegeA=d("p1","Pflegeneuordnungsgesetz: Streit über die Reform",19*36e5);
    const pflegeB=d("p2","Was das Pflegeneuordnungsgesetz ändert",18*36e5);
    const ausland=d("a1","Wahl in Spanien: Verliert Premier Sánchez sein Amt?",2*36e5);
    const ids=rows=>rows.map(r=>r.id);
    A.deepEqual(ids(R.verbundeneQuellen([renteA,renteB,ausland])),["r1","r2"]);
    // Gleichstand zweier gleich grosser Gruppen: kein Vorrang, alles bleibt erhalten.
    A.deepEqual(ids(R.verbundeneQuellen([renteA,renteB,pflegeA,pflegeB,ausland])),["r1","r2","p1","p2","a1"]);
    A.deepEqual(ids(R.verbundeneQuellen([renteA,renteB])),["r1","r2"]);
    const viele=[...Array.from({length:60},(_,i)=>({...renteA,id:"r"+(i+3)})),ausland];
    A.equal(R.verbundeneQuellen(viele).length,61);
  });
  await test("Altbestands-Lagekarte verliert den belegten Spanien-Fremdartikel",()=>{
    const spanien={title:"Wahl in Spanien: Verliert Premier Sánchez sein Amt?",
      url:"https://www.zdfheute.de/politik/ausland/spanien-wahl-faq-100.html",publishedAt:"2026-11-29T10:05:00Z"};
    const rente={title:"Union attackiert Gesetzentwurf: Koalitionsstreit über die Rentenreform bekommt neue Härte",
      url:"https://www.n-tv.de/politik/Koalitionsstreit-ueber-die-Rentenreform-bekommt-neue-Haerte-id31589284.html",
      publishedAt:"2026-11-28T17:11:33Z"};
    const karte={id:"vg-koalitionsstreit-20261126-fa47a6",title:spanien.title,displayTitle:spanien.title,
      sources:[spanien,rente],sourceCount:2,chronologie:[{text:spanien.title},{text:rente.title}]};
    D.korrigiereAltQuellenmix({vorgaenge:[karte]});
    A.equal(karte.sources.length,1);
    A.equal(karte.sourceCount,1);
    A.equal(karte.displayTitle,rente.title);
    A.equal(karte.title,rente.title);
    A.ok(!karte.chronologie.some(e=>/Spanien/.test(e.text)));
  });
  await test("Echter gespeicherter Appreader korrigiert nur sichtbare Radartitel und behaelt beide Dynamiken Lage Marker Hash und Quittung",async()=>{
    const f=await fixture(),before=JSON.stringify([...f.rows]),out=(await f.read()).briefing,r=out.currentRadarState;
    A.equal(r.anzeige.environment.party[0].title,actorNew);A.equal(r.environment.party[0].title,actorNew);
    A.equal(r.anzeige.dynamics.length,2);A.deepEqual(r.dynamics,f.row.payload.briefing.currentRadarState.dynamics);
    A.deepEqual(out.lageBriefing.paragraphs.map(({relevanz,...p})=>p),B.lageAusgabe(f.row.payload.lage).paragraphs);
    A.deepEqual(out.lageBriefing.paragraphs.map(p=>p.relevanz.belege[0].art),["stellvertretung","thema"]);
    A.equal(out.vorlaeufigerBriefingstand.absaetze.length,2);A.equal(out.paketStatus.quittungGebunden,true);
    A.equal(out.gespeicherterNachweis.inhaltHash,f.row.payload.inhaltHash);A.equal(out.currentHelmutState.emptyState.kind,"gap");
    A.equal(f.reads.length,2);A.ok(f.identityReads.length>0);A.equal(JSON.stringify([...f.rows]),before);
    A.equal(r.anzeige.environment.party[0].documentId,"rd-actor-neu","Keine erfundene neue Dokumentkennung");
  });
  await test("Leser verbirgt unbekannte oder widerspruechliche Artikel und passt nur die sichtbare Belegbilanz an",async()=>{
    for(const change of [i=>{i.sources=[];delete i.primarySource;},i=>{i.sources.push({...i.sources[1],title:"Widersprechender Quellentitel"});},
      i=>{i.sources[1].publishedAt=null;i.primarySource.publishedAt=null;}]){
      const f=await fixture();change(f.row.payload.briefing.items[2]);f.rebind();
      const before=JSON.stringify([...f.rows]),out=(await f.read()).briefing;
      A.equal(out.currentRadarState.anzeige.environment.party.length,0);A.equal(out.currentRadarState.anzeige.dynamics.length,2);
      A.equal(out.currentRadarState.environment.party.length,0);A.equal(JSON.stringify([...f.rows]),before);
    }
  });
  await test("Unveraenderter Sachstand verschwindet aus dem gespeicherten Radar, eine echte Aktualisierung bleibt",async()=>{
    for(const legacy of [false,true]){
      const f=await fixture(),briefing=f.row.payload.briefing,radar=briefing.currentRadarState;
      const original=produce().environment.party[0];
      A.equal(original.beobachtungsBeleg.art,"weitere-berichte");
      radar.environment.party=[clone(original)];
      radar.dynamics=[{...clone(original),signalType:"rising"}];
      if(legacy)delete radar.anzeige;
      else {radar.anzeige.environment.party=[clone(original)];radar.anzeige.dynamics=clone(radar.dynamics);}
      f.rebind();
      const gueltig=(await f.read()).briefing.currentRadarState;
      A.match(gueltig.anzeige.dynamics[0].evidence,/belegt einen neuen Sachstand/);
      const i=briefing.items[2];
      i.sources[1].summary=i.sources[0].summary;
      i.primarySource.summary=i.sources[0].summary;
      f.rebind();const vorher=clone([...f.rows]),out=(await f.read()).briefing;
      A.deepEqual(out.currentRadarState.anzeige.environment.party,[]);
      A.deepEqual(out.currentRadarState.anzeige.dynamics,[]);
      A.deepEqual(out.currentRadarState.dynamics,[]);
      A.equal(out.paketStatus.quittungGebunden,true);
      A.deepEqual([...f.rows],vorher);
    }
  });
  await test("Canonical www Zeit Mandat Tag Policy und persoenliche Namensbindung werden nicht erweitert",async()=>{
    A.equal(V.radarArtikelbindung(item,[docs[1],{...docs[1],url:url}],now).title,actorNew);
    const f=await fixture();await A.rejects(f.read({userId:"fremd"}),/profil-abweichend/);
    A.equal((await f.read({profile:{...profile,focusTopics:["fremd"]}})).briefing.available,false);
    A.equal((await f.read({now:new Date(day+"T23:30:00Z")})).briefing.available,false);
    f.storage.getPublicationSourceIdentities=async()=>({"ko-actor":[{url:"https://example.invalid/held"}],"ko-synth-1":[],"ko-synth-2":[]});
    A.equal((await f.read()).briefing.reason,"tagespaket-quellenstand-nicht-bestaetigt");
    const named={...docs[1],title:"Erfundene Person spricht zum Vertrag",summary:"Erfundene Person wird in dieser Quelle namentlich genannt."};
    const personal=rows=>V.radarAnzeige({mentions:[{...item}],environment:{},dynamics:[]},{[vid]:rows},now,[],profile).mentions;
    A.equal(personal([named]).length,1);A.equal(personal(docs).length,0);
  });
  await test("Fremder Parteititel verschwindet aus neuem und gespeichertem Partei-DTO ohne Speicherpatch",async()=>{
    const foreign="Mecklenburg-Vorpommern - Parteitage: SPD und Grüne stimmen über Koalitionsvertrag ab";
    const rows=docs.map(d=>d.id===item.documentId?{...d,title:foreign}:d);
    A.equal(produce(rows).environment.party.length,0);
    for(const legacy of [false,true]){
      const f=await fixture(),radar=f.row.payload.briefing.currentRadarState;
      for(const i of f.row.payload.briefing.items)for(const q of [...(i.sources||[]),i.primarySource].filter(Boolean))
        if(require("../lib/helmut/dedup").canonicalizeUrl(q.url)===require("../lib/helmut/dedup").canonicalizeUrl(url))q.title=foreign;
      const stale={...item,relationType:"party",relationLabel:"Betrifft Ihre Partei",relevanceEvidence:"Die Linke",
        zusatzSignale:["Betrifft die Partei","Weitere Berichte"]};
      radar.environment.party=[clone(stale)];
      radar.dynamics=[{...clone(stale),signalType:"rising",evidence:"Weitere Berichte",relationTypes:["party","subject"]}];
      radar.articles=[{...clone(stale),relationTypes:["party","media"]}];
      if(legacy)delete radar.anzeige;
      else {radar.anzeige.environment.party=[clone(stale)];radar.anzeige.dynamics=clone(radar.dynamics);radar.anzeige.articles=clone(radar.articles);}
      f.rebind();const before=JSON.stringify([...f.rows]),out=(await f.read()).briefing.currentRadarState;
      A.equal(out.anzeige.environment.party.length,0);A.equal(out.environment.party.length,0);
      A.equal(out.anzeige.dynamics.length,1);A.equal(out.dynamics.length,1);
      for(const i of [out.anzeige.dynamics[0],out.dynamics[0]]){
        A.deepEqual(i.relationTypes,["subject"]);A.equal(i.relationLabel,undefined);A.equal(i.relationType,undefined);
        A.deepEqual(i.zusatzSignale,["Weitere Berichte"]);
      }
      for(const i of [out.anzeige.articles[0],out.articles[0]]){
        A.equal(i.title,foreign);A.deepEqual(i.relationTypes,["media"]);A.equal(i.relationLabel,undefined);
      }
      const extraOnly={...item,title:foreign,relationTypes:[],zusatzSignale:["Betrifft die Partei","Weitere Berichte"]};
      A.deepEqual(V.radarParteiZuordnung(extraOnly,profile).zusatzSignale,["Weitere Berichte"]);
      A.equal(JSON.stringify([...f.rows]),before);
    }
  });
  await test("App-Leser ergänzt Originalmeldungen in leeren und gefüllten Radar-Reitern",async()=>{
    const M = require("../lib/helmut/radar-veroeffentlichungen");
    const fs = require("node:fs"), vm = require("node:vm");
    const source = fs.readFileSync(require.resolve("../server"), "utf8");
    const start = source.indexOf("async function latestBriefingPayload(");
    const end = source.indexOf("// opts.slot (optional)", start);
    const zeit = new Date("2026-11-25T14:20:00Z");
    const date = class extends Date { constructor(...args) { super(...(args.length ? args : [zeit])); } };
    const original = "https://www.dielinkebt.de/presse/pressemitteilungen/detail/synthetischer-fachbericht/";
    const doc = {
      id: "rd-lokal-fraktion", source_id: "linksfraktion", title: "Synthetischer Bericht zur Beratung",
      url: original, canonical_url: original.replace("www.", ""), link_type: "direct",
      published_at: "2026-11-24T12:00:00+00:00", summary: "Darf nicht angezeigt werden",
      document_findings: [{ source_id: "linksfraktion", original_url: original, link_type: "direct" }],
      ko_document_links: []
    };
    const leer = { mentions: [], dynamics: [], articles: [], environment: { party: [], committees: [], constituency: [] } };
    const stand = { reason: "tagespaket-fehlt", paketStatus: { vollstaendig: false },
      currentRadarState: { ...leer, status: "stale", anzeige: clone(leer) } };
    const before = clone(stand);
    let reads = 0, leseFehler = false, rows = [doc], verknuepfteQuelle = doc;
    const sandbox = {
      Date: date, opts: { politicianId: profile.id, profile, compact: true },
      require: path => {
        if (path.endsWith("/tagespaket-auslieferung")) return { lese: async () => ({ briefing: stand }) };
        if (path.endsWith("/radar-veroeffentlichungen")) return M;
        if (path.endsWith("/parlamentsbelege-produkt")) return { ergaenzeAusgabe: async b => b };
        if (path.endsWith("/briefing-altstand-nachzug")) return require("../lib/helmut/briefing-altstand-nachzug");
        throw new Error("Unerwartetes Modul");
      },
      quellenTagesbetrieb: { zeiten: () => ({ frist: 0, redaktionsschluss: 0 }) },
      v3StoreReady: () => true, withTimeout: p => p, buildV3Briefing: fail("Vorgangsbau ohne Tagespaket"),
      prepareBriefingResponse: (b, {compact}) => { A.equal(compact,true); return b; },
      storageModul: { supabaseRequest: async (endpoint, options) => {
        const q = new URL(endpoint, "https://local.invalid"), params = q.searchParams;
        A.equal(q.pathname, "/rest/v1/raw_documents");
        A.equal(params.get("source_id"), "in.(linksfraktion)");
        A.equal(params.has("ko_document_links"), false);
        A.ok(params.get("select").includes("ko_document_links(knowledge_object_id,knowledge_objects("));
        A.equal(params.get("document_findings.link_type"), "eq.direct");
        A.equal(params.get("limit"), "24");
        A.equal(params.getAll("published_at").length, 2);
        A.deepEqual(options, {timeoutMs:1800}); reads++;
        if (leseFehler) throw new Error("synthetischer Leseausfall");
        return rows;
      }, getPublicationSourceIdentities: async kos => {
        A.deepEqual(kos.map(ko => ko.id), ["ko-lokal"]);
        return { "ko-lokal": [verknuepfteQuelle] };
      } }
    };
    const appRead = () => vm.runInNewContext(`${source.slice(start,end)}; latestBriefingPayload(opts)`, sandbox);
    const ausgabe = await appRead();
    const [karte] = ausgabe.currentRadarState.anzeige.environment.party;
    A.equal(karte.title, doc.title);
    A.equal(karte.sourceUrl, original);
    A.equal(karte.relationLabel, "Veröffentlichung der Fraktion");
    A.equal(karte.beobachtungsBeleg.art, "eigene-veroeffentlichung");
    A.equal(karte.vorgangId, undefined);
    A.equal(ausgabe.currentRadarState.anzeige.mentions.length, 0);
    A.equal(ausgabe.currentRadarState.anzeige.dynamics.length, 0);
    A.equal(ausgabe.currentRadarState.anzeige.status, "stale");
    A.equal(ausgabe.currentRadarState.anzeige.lastUpdated, "2026-11-24T12:00:00.000Z");
    A.equal(ausgabe.paketStatus.vollstaendig, false);
    A.ok(!JSON.stringify(ausgabe).includes(doc.summary));
    A.deepEqual(stand, before);
    A.equal(reads, 1);
    sandbox.opts.previewMode = true;
    A.equal(await appRead(), stand);
    A.equal(reads, 1);
    sandbox.opts.previewMode = false;
    leseFehler = true;
    A.equal(await appRead(), stand);
    leseFehler = false;
    for (const abweichung of [
      { source_id: "fremde-quelle" },
      { url: "https://www.spdfraktion.de/presse/synthetischer-bericht" },
      { url: "https://www.dielinkebt.de/" },
      { published_at: "2026-11-26T00:00:00Z" },
      { published_at: "2026-11-17T00:00:00Z" },
      { ko_document_links: [{ knowledge_object_id: "ko-lokal" }] },
      { document_findings: [] }
    ]) {
      rows = [{ ...doc, ...abweichung }];
      A.equal(await appRead(), stand);
    }
    rows = [doc, { ...doc, id: "rd-alias" }];
    A.equal((await appRead()).currentRadarState.anzeige.environment.party.length, 1);
    rows = [{ ...doc, ko_document_links: [{ knowledge_object_id: "ko-lokal",
      knowledge_objects: { id: "ko-lokal", vorgang_id: "vg-lokal" } }] }];
    A.equal((await appRead()).currentRadarState.anzeige.environment.party[0].id, karte.id);
    verknuepfteQuelle = { url: "https://example.invalid/held" };
    A.equal(await appRead(), stand);
    verknuepfteQuelle = doc;
    rows = [doc];
    const policy = process.env[P.ENV];
    try {
      const hold = JSON.parse(policy);
      hold.holds[0].publicationUrl = doc.canonical_url;
      process.env[P.ENV] = JSON.stringify(hold);
      A.equal(await appRead(), stand);
    } finally { process.env[P.ENV] = policy; }
    const block = process.env.HELMUT_SOURCE_BLOCKLIST;
    try {
      process.env.HELMUT_SOURCE_BLOCKLIST = "dielinkebt.de";
      A.equal(await appRead(), stand);
    } finally {
      if (block === undefined) delete process.env.HELMUT_SOURCE_BLOCKLIST;
      else process.env.HELMUT_SOURCE_BLOCKLIST = block;
    }
    A.equal((await M.lese({}, { now: zeit, storage: { supabaseRequest: fail("Quelle ohne Profilbezug") } })).length, 0);
    const vorhanden = { sourceUrl: "https://local.invalid/bestaetigt", documentId: "vorhanden",
      publishedAt: "2026-11-23T12:00:00Z" };
    stand.currentRadarState.anzeige.environment.party = [vorhanden];
    const ergaenzt = await appRead();
    A.deepEqual(ergaenzt.currentRadarState.anzeige.environment.party, [karte, vorhanden]);
    A.equal(M.ergaenze(ergaenzt, [karte], zeit), ergaenzt);
    A.deepEqual(stand.currentRadarState.anzeige.environment.party, [vorhanden]);
    stand.currentRadarState.anzeige.articles = [karte];
    A.equal(await appRead(), stand);
    stand.currentRadarState.anzeige.articles = [];
    const volleListe = Array.from({ length: 12 }, (_, index) => ({
      sourceUrl: `https://local.invalid/bestaetigt/${index}`,
      publishedAt: new Date(Date.parse(vorhanden.publishedAt) - index * 60000).toISOString()
    }));
    stand.currentRadarState.anzeige.environment.party = volleListe;
    A.deepEqual((await appRead()).currentRadarState.anzeige.environment.party, [karte, ...volleListe.slice(0, 11)]);
    const alter = { ...karte, publishedAt: "2026-11-22T12:00:00Z" };
    A.equal(M.ergaenze(stand, [alter], zeit), stand);
  });
  await test("Konkreter Wahlkreisort mit bestätigter Auflösung erreicht den Radar direkt", async () => {
    const M = require("../lib/helmut/radar-veroeffentlichungen");
    const ortProfil = { constituency: "Salzgitter-Wolfenbüttel", state: "Niedersachsen" };
    const zeit = new Date("2026-11-25T14:00:00Z");
    const original = "https://example.invalid/wolfenbuettel/kommunalrat";
    const proxy = "https://news.google.com/rss/articles/synthetischer-fund";
    const fund = { source_id: "region-wolfenbuttel-arbeit-soziales", original_url: proxy,
      retrieval_path_id: "rp-region-wolfenbuttel-arbeit-soziales", link_type: "direct" };
    const doc = { id: "rd-synthetisch-regional", title: "Wolfenbüttel berät den Haushalt",
      source_id: "andere-gespeicherte-quellenkennung", url: original, canonical_url: original,
      published_at: "2026-11-24T13:30:00Z", link_type: "direct", aufgeloester_fund: proxy,
      ko_document_links: [], document_findings: [fund] };
    const lese = (rows, p = ortProfil) => M.lese(p, { now: zeit, storage: { supabaseRequest: async path => {
      const besuche = new URL(path, "https://offline.invalid").searchParams;
      A.equal(besuche.get("document_findings.source_id"),
        "in.(region-salzgitter-arbeit-soziales,region-wolfenbuttel-arbeit-soziales)");
      A.ok(besuche.get("select").includes("aufgeloester_fund:raw->>originalUrl"));
      A.equal(besuche.has("source_id"), false);
      return rows;
    } } });
    const [karte] = await lese([doc]);
    A.equal(karte.sourceUrl, original);
    A.equal(karte.segment, "constituency");
    A.equal(karte.evidence, "Der Originaltitel nennt Wolfenbüttel.");
    const bestehend = { sourceUrl: "https://example.invalid/parteibeleg", documentId: "rd-synth-partei" };
    const wahlkreisMeldung = { sourceUrl: "https://example.invalid/wolfenbuettel/energie",
      documentId: "rd-synth-wahlkreis", publishedAt: "2026-11-23T13:30:00Z" };
    const ausgang = { currentRadarState: { status: "stale",
      environment: { party: [bestehend], constituency: [wahlkreisMeldung] } } };
    const out = M.ergaenze(ausgang, [karte], zeit);
    A.deepEqual(out.currentRadarState.anzeige.environment.party, [bestehend]);
    A.deepEqual(out.currentRadarState.anzeige.environment.constituency, [karte, wahlkreisMeldung]);
    A.deepEqual(ausgang.currentRadarState.environment.constituency, [wahlkreisMeldung]);
    for (const fehler of [
      { title: "Haushalt in Niedersachsen" }, { aufgeloester_fund: null },
      { document_findings: [{ ...fund, retrieval_path_id: "rp-fremd" }] },
      { url: proxy }, { published_at: null }
    ]) A.deepEqual(await lese([{ ...doc, ...fehler }]), []);
    A.deepEqual(await lese([doc], { constituency: "Anderer Ort" }), []);
  });
  await test("Datumsauswahl der städtischen Kalenderseite erzeugt nur eine Radarkarte", async () => {
    const M = require("../lib/helmut/radar-veroeffentlichungen");
    const zeit = new Date("2026-12-15T00:30:00Z");
    const profil = { constituency: "Salzgitter-Wolfenbüttel", state: "Niedersachsen" };
    const quelle = "region-salzgitter-arbeit-soziales";
    const kalender = "https://www.salzgitter.de/veranstaltungskalender/extern/synthetische-ausstellung";
    const titel = "Synthetische Ausstellung - Stadt Salzgitter";
    const doc = (id, tag, url) => ({ id, title: titel, url, canonical_url: url, source_id: quelle,
      published_at: `${tag}T00:00:00Z`, link_type: "direct", ko_document_links: [],
      document_findings: [{ source_id: quelle, original_url: url, link_type: "direct" }] });
    const varianten = ["2026-12-14", "2026-12-12", "2026-12-11"].map(tag =>
      doc(`rd-kalender-${tag}`, tag, `${kalender}?sp%3AstartDateKey=${tag}`));
    const andere = [doc("rd-kalender-andere", "2026-12-13", kalender.replace(/ausstellung$/, "besprechung")),
      doc("rd-kalender-auswahl", "2026-12-12", `${kalender}?sp%3AstartDateKey=2026-12-12&id=2`)];
    const lese = rows => M.lese(profil, { now: zeit, storage: { supabaseRequest: async () => rows } });
    const ausgang = { currentRadarState: { status: "empty", environment: { constituency: [] } } };
    const [neueste, ...weitere] = await lese(varianten);
    const ausgabe = meldungen => M.ergaenze(ausgang, meldungen, zeit).currentRadarState.anzeige.environment.constituency;
    A.deepEqual(ausgabe([neueste, ...weitere]), [neueste]);
    A.equal(neueste.sourceUrl, varianten[0].url);
    A.equal(neueste.terminTag, "2026-12-14");
    A.equal(neueste.publishedAt, null);
    A.equal(neueste.beobachtungsBeleg.art, "wahlkreis-termin");
    const radar = M.ergaenze(ausgang, [neueste], zeit).currentRadarState;
    A.equal(radar.status, "stale");
    A.equal(radar.lastUpdated, null);
    A.match(radar.anzeige.summary.line1, /Termin im Wahlkreis/);
    A.doesNotMatch(radar.anzeige.summary.line1, /Originalveröffentlichung/);
    const [andererPfad, andereAuswahl] = await lese(andere);
    A.deepEqual(ausgabe([neueste, ...weitere, andererPfad, andereAuswahl]), [neueste, andererPfad, andereAuswahl]);
    const mitBasislink = { currentRadarState: { environment: { constituency: [{ ...neueste, sourceUrl: kalender, terminTag: null }] } } };
    A.equal(M.ergaenze(mitBasislink, weitere, zeit), mitBasislink);
    const [ohneAuswahl] = await lese([doc("rd-kalender-basis", "2026-12-12", kalender)]);
    A.equal(ohneAuswahl.terminTag, null);
    A.equal(ohneAuswahl.publishedAt, null);
    A.equal(ohneAuswahl.sourceUrl, kalender);
    const presse = "https://www.salzgitter.de/presse/synthetische-meldung.php";
    const [mitPublikation] = await lese([doc("rd-presse", "2026-12-12", presse)]);
    A.equal(mitPublikation.publishedAt, "2026-12-12T00:00:00.000Z");

    // Der Producer kann dieselbe Quelle schon vor der lesenden Ergänzung
    // als Erwähnung ausgeben. Die Dublette darf die Datumskorrektur nicht verdecken.
    const tag = "2026-12-18";
    const jetzt = new Date(`${tag}T12:00:00Z`);
    const tagUrl = `${kalender}?sp%3AstartDateKey=${tag}`;
    const alt = { id: "radar-alt", documentId: "rd-kalender-heute", vorgangId: "test-kalender",
      title: titel, sourceUrl: tagUrl, publishedAt: "2026-12-17T23:03:21Z",
      beobachtungsBeleg: { art: "anderer-beleg", documentIds: ["rd-kalender-heute"] } };
    const gespeichertesRadar = { available: true, status: "fresh", lastUpdated: alt.publishedAt,
      mentions: [alt], articles: [alt], dynamics: [{ ...alt, lastUpdatedAt: alt.publishedAt }],
      environment: { constituency: [alt] } };
    const gespeichert = { currentRadarState: { ...gespeichertesRadar, anzeige: structuredClone(gespeichertesRadar) } };
    const vorher = structuredClone(gespeichert);
    const aktuellerFund = await M.lese(profil, { now: jetzt, storage: { supabaseRequest: async () => [
      { ...doc(alt.documentId, tag, tagUrl), published_at: alt.publishedAt }
    ] } });
    for (const meldungen of [aktuellerFund, []]) {
      const radar = M.ergaenze(gespeichert, meldungen, jetzt).currentRadarState;
      A.equal(radar.status, "stale");
      A.equal(radar.lastUpdated, null);
      for (const state of [radar, radar.anzeige]) {
        const karten = [...state.mentions, ...state.dynamics, ...state.articles, ...state.environment.constituency];
        A.equal(karten.length, 4);
        for (const karte of karten) {
          A.equal(karte.terminTag, tag);
          A.equal(karte.publishedAt, null);
          A.equal(karte.lastUpdatedAt, undefined);
          A.equal(karte.sourceUrl, tagUrl);
          A.equal(karte.vorgangId, alt.vorgangId);
          A.deepEqual(karte.beobachtungsBeleg, alt.beobachtungsBeleg);
        }
      }
    }
    A.deepEqual(gespeichert, vorher);

    const radarState = require("../lib/helmut/radarState");
    const name = "Alex Muster";
    const ko = { id: "ko-kalender", vorgang_id: alt.vorgangId, status: "neu", understanding_status: "complete",
      display_title: titel, mentioned_mps: [name], source_document_count: 1 };
    const [zugelassen] = await P.filterCandidates({
      getPublicationSourceIdentities: async () => ({ [ko.id]: [{ url: tagUrl }] })
    }, [ko]);
    const stand = radarState.buildCurrentRadarState({ profile: { ...profil, fullName: name },
      knowledgeObjects: [zugelassen], kosById: { [ko.id]: zugelassen }, now: jetzt, sourcesByVorgang: {
        [ko.vorgang_id]: [{ id: alt.documentId, url: tagUrl, title: titel, published_at: alt.publishedAt,
          summary: `${name} eröffnet die Ausstellung.`, source_type: "media" }]
      } });
    A.equal(stand.anzeige.mentions.length, 1);
    // Nachgelieferte Originale können mit älteren Zusammenfassungen und
    // Zuordnungsbelegen aus dem gespeicherten Bestand zusammentreffen.
    stand.anzeige.summary.line1 = `Eine angezeigte Quelle nennt deinen Namen. Neuester Quellenstand: ${tag}.`;
    stand.anzeige.mentions[0].evidence = `Die Quelle vom ${tag} nennt deinen Namen. Eine Bewertung des Tons oder der Resonanz liegt nicht vor.`;
    const korrigiert = M.ergaenze({ currentRadarState: stand }, aktuellerFund, jetzt).currentRadarState.anzeige;
    A.equal(korrigiert.mentions[0].sourceUrl, tagUrl);
    A.equal(korrigiert.mentions[0].terminTag, tag);
    A.doesNotMatch(korrigiert.summary.text, /2026-12-18|Neuester Quellenstand/);
    A.match(korrigiert.summary.line1, /Eine angezeigte Quelle nennt deinen Namen/);
    A.doesNotMatch(korrigiert.mentions[0].evidence, /2026-12-18|Quelle vom/);
    A.match(korrigiert.mentions[0].evidence, /nennt deinen Namen.*Eine Bewertung des Tons/);
    const altDynamik = { ...alt, signalLabel: "Belegte Aktualisierung",
      evidence: `Die Originalquelle vom ${tag} belegt einen neuen Sachstand.`,
      beobachtungsBeleg: { art: "weitere-berichte", publishedAt: alt.publishedAt, documentIds: [alt.documentId] } };
    const kalenderDynamik = M.ergaenze({ currentRadarState: { dynamics: [altDynamik] } }, [], jetzt)
      .currentRadarState.anzeige.dynamics[0];
    A.equal(kalenderDynamik.sourceUrl, tagUrl);
    A.equal(kalenderDynamik.terminTag, tag);
    A.equal(kalenderDynamik.signalLabel, "Kalenderhinweis");
    A.doesNotMatch(kalenderDynamik.evidence, /2026-12-18|neuen Sachstand/);
    A.equal(kalenderDynamik.beobachtungsBeleg.publishedAt, undefined);
  });
  A.equal(count,15);A.deepEqual(forbidden,[]);console.log(`${count}/${count} Radar-Artikelgruppen bestanden; keine Modelle oder Productionwrites.`);
}
main().catch(e=>{console.error(e.stack||e);process.exitCode=1;}).finally(()=>{
  for(const [m,old] of modules)Object.assign(m,old);if(oldPolicy===undefined)delete process.env[P.ENV];else process.env[P.ENV]=oldPolicy;
  if(hadPolicy)F.briefing.publicationEligibilityPolicy=fixturePolicy;else delete F.briefing.publicationEligibilityPolicy;
});
