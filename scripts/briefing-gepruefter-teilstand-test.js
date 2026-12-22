"use strict";
// Neue rein lesende Teilbriefingfaelle. Vorhandene erfundene Quellen und echte
// Paket-/Quittungs-/Policy-/Textpruefung; keine Modelle, DB oder Altsuiten.
const A=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),B=require("../lib/helmut/briefing-speicher"),
  D=require("../lib/helmut/tagespaket-auslieferung"),L=require("../lib/helmut/briefing-lauf"),
  P=require("../lib/helmut/publication-eligibility"),S=require("../lib/helmut/storage"),
  AI=require("../lib/helmut/ai"),F=require("./fixtures/profilhash-integration");
if(process.argv.length!==2)throw Error("Unbekannte Testauswahl");
// Echte Kundenansicht: client.js-Renderer ohne Browser/Netz laden (Muster der bestehenden UI-Tests).
function loadTeilstandClient(jetztMs){
  // Feste Uhr im Renderer: die Kundenansicht prueft "heute" gegen den echten Kalender.
  class TestDate extends Date{constructor(...args){super(...(args.length?args:[jetztMs]));}static now(){return jetztMs;}}
  const noop=()=>{},node=()=>({classList:{toggle:noop,add:noop,remove:noop,contains:()=>false},style:{},dataset:{},
    addEventListener:noop,removeEventListener:noop,querySelector:()=>null,querySelectorAll:()=>[],appendChild:noop,
    setAttribute:noop,getAttribute:()=>null,removeAttribute:noop,focus:noop,blur:noop,click:noop,closest:()=>null,
    contains:()=>false,insertAdjacentHTML:noop,scrollIntoView:noop,getBoundingClientRect:()=>({top:0,left:0}),
    innerHTML:"",textContent:"",value:"",offsetParent:null});
  const store={getItem:()=>null,setItem:noop,removeItem:noop,clear:noop};
  const context={console,Intl,Date:TestDate,URL,URLSearchParams,setTimeout:()=>0,clearTimeout:noop,setInterval:()=>0,
    clearInterval:noop,requestAnimationFrame:()=>0,cancelAnimationFrame:noop,
    document:{querySelector:node,querySelectorAll:()=>[],getElementById:node,createElement:node,
      createDocumentFragment:node,body:node(),documentElement:node(),addEventListener:noop,removeEventListener:noop,
      cookie:"",visibilityState:"visible",hidden:false},
    navigator:{userAgent:"offline-ui",language:"de-DE",onLine:true,sendBeacon:noop},localStorage:store,sessionStorage:store,
    location:{search:"",href:"http://localhost/",pathname:"/",hash:"",origin:"http://localhost"},
    matchMedia:()=>({matches:false,addEventListener:noop,removeEventListener:noop}),
    fetch:()=>{throw Error("Kein Netz im Render-Test");},getComputedStyle:()=>({getPropertyValue:()=>""}),
    performance:{now:()=>0},addEventListener:noop,removeEventListener:noop,scrollTo:noop};
  context.window=context;context.self=context;context.globalThis=context;
  let code=fs.readFileSync(path.join(__dirname,"..","client.js"),"utf8");
  code=code.replace(/^\s*loadBriefing\(\)[\s\S]*$/m,"");
  code+=`\n;globalThis.__teilstandUi={set({briefing:b,profile:p,activePoliticianId:id}){briefing=b;profile=p;activePoliticianId=id;},
    absaetze:state=>briefingTeilstandAbsaetze(state),render:state=>renderBriefingTeilstand(state),
    renderBriefing:state=>renderHstandStateCard(state),kopf:state=>renderHstandHeader(state),kurzname:n=>uiQuellenKurzname(n)};`;
  vm.runInNewContext(code,context,{filename:"client.js"});
  return context.__teilstandUi;
}
const {profile,day,now}=F,clone=structuredClone,oldPolicy=process.env[P.ENV],oldBlock=process.env.HELMUT_SOURCE_BLOCKLIST;
const originals=[S,AI].map(m=>[m,{...m}]),forbidden=[];
const fail=name=>()=>{forbidden.push(name);throw Error("Verboten: "+name);};
for(const [key,value] of Object.entries(S))if(typeof value==="function"&&key!=="assertTenant")S[key]=fail("storage."+key);
for(const [key,value] of Object.entries(AI))if(typeof value==="function"&&/^(generate|request|enrich|assess)/.test(key))AI[key]=fail("ai."+key);
process.env[P.ENV]=JSON.stringify({version:1,holds:[{publicationUrl:"https://example.invalid/held",reason:"unresolved-event-relation",
  review:{id:"synthetischer-teilstand",receiptSHA256:"a".repeat(64),koSHA256:"b".repeat(64),sourceSHA256:"c".repeat(64)}}]});
const hadFixturePolicy=Object.hasOwn(F.briefing,"publicationEligibilityPolicy"),fixturePolicy=F.briefing.publicationEligibilityPolicy;
F.briefing.publicationEligibilityPolicy=P.publicInfo();
async function fixture(){
  const text=F.fixture().text,rows=new Map([[text.id,clone(text)]]),reads=[],requests=[];
  const briefing=clone(F.briefing);
  briefing.currentHelmutState={status:"empty",qualityStatus:"empty",tenantId:null,profileId:profile.id,
    primaryItem:null,primaryVorgangId:null,items:[],versorgung:{version:1,zustand:"offen"},
    emptyState:{kind:"gap",headline:"Quellenversorgung noch offen"}};
  briefing.publicationEligibilityPolicy=P.publicInfo();
  briefing.tagespaketGrundlage=[1,2].map(i=>({id:"ko-synth-"+i,vorgang_id:"vg-synth-"+i}));
  const identities=[1,2].map(i=>({knowledge_object_id:"ko-synth-"+i,raw_document_id:"rd-synth-"+i,
    raw_documents:{id:"rd-synth-"+i,url:"https://example.invalid/dokument/"+i,canonical_url:null}}));
  const storage={assertTenant:S.assertTenant,getRenderedBriefingV3:async(id,slot,date)=>{
    A.equal(id,profile.id);reads.push([slot,date]);return clone(rows.get(`bf-${id}-${slot}-${date}`)||null);},
    insertRenderedBriefingV3:async row=>{rows.set(row.id,clone(row));return {saved:true};},
    getPublicationSourceIdentities:deps=>originals[0][1].getPublicationSourceIdentities(deps,{request:async url=>{
      const q=new URL(url,"https://local.invalid");A.equal(q.pathname,"/rest/v1/helmut_ko_quellen");
      A.equal(q.searchParams.get("select"),"knowledge_object_id,raw_document_id,raw_documents(id,url,canonical_url)");
      requests.push(url);return clone(identities.slice(Number(q.searchParams.get("offset")),
        Number(q.searchParams.get("offset"))+Number(q.searchParams.get("limit"))));}})};
  await B.materialisiere({profile,userId:profile.id,now,briefing,lageAnsicht:B.lageAusgabe(text.payload),storage});
  const row=rows.get(`bf-${profile.id}-${B.SLOT}-${day}`);
  function rebind(){row.payload.quellenStand=D.quellenStand(row.payload);row.payload.inhaltHash=B.inhaltHash(row.payload);
    const payload=L.quittung({tenantId:profile.id,berlinTag:day,erzeugtAm:now,status:L.STATUS_ERFOLG,
      fensterStart:day+"T00:00:00Z",ausgabeBeleg:require("../lib/helmut/briefing-ausgabebeleg").ausPaket(row)});
    rows.set(L.laufId(profile.id,day),{id:L.laufId(profile.id,day),user_id:profile.id,slot:L.SLOT_ERFOLG,
      generated_at:now.toISOString(),payload});}
  rebind();reads.length=0;requests.length=0;storage.insertRenderedBriefingV3=fail("insert-nach-Fixture");
  return {row,rows,reads,requests,storage,rebind,read:args=>D.lese({userId:profile.id,profile,now,storage,...args})};
}
let count=0;
async function test(name,fn){await fn();count++;console.log("PASS "+name);}
function folgepaket(f,tiefe=1){
  const basis=clone(f.row);let kind=f.row,vorgaenger;
  for(let i=1;i<=tiefe;i++){
    vorgaenger=clone(basis);vorgaenger.generated_at=new Date(now.getTime()-i*120000).toISOString();
    vorgaenger.payload.erzeugtAm=vorgaenger.generated_at;
    vorgaenger.payload.briefing.currentHelmutState.emptyState.headline="Frueherer Teilstand "+i;
    vorgaenger.payload.quellenStand=D.quellenStand(vorgaenger.payload);vorgaenger.payload.inhaltHash=B.inhaltHash(vorgaenger.payload);
    kind.payload.vorherigerStand=vorgaenger;kind=vorgaenger;
  }
  const at=new Date(Date.parse(vorgaenger.generated_at)+30000).toISOString();
  f.rows.get(L.laufId(profile.id,day)).generated_at=at;
  f.rows.get(L.laufId(profile.id,day)).payload=L.quittung({tenantId:profile.id,berlinTag:day,erzeugtAm:at,
    status:L.STATUS_ERFOLG,ausgabeBeleg:require("../lib/helmut/briefing-ausgabebeleg").ausPaket(vorgaenger)});
  return vorgaenger;
}
async function main(){
  await test("Gebundener aktueller GAP erhaelt nur Referenzen auf vollstaendig gepruefte Absatzausgabe",async()=>{
    const f=await fixture(),before=JSON.stringify([...f.rows]),out=(await f.read()).briefing,m=out.vorlaeufigerBriefingstand;
    A.deepEqual(Object.keys(m).sort(),["absaetze","paketErzeugtAm","quellenversorgung","quittungGebunden","tag","tagesprioritaet","version","zustand"].sort());
    A.equal(m.quittungGebunden,true);
    A.equal(m.tag,day);A.equal(m.paketErzeugtAm,f.row.generated_at);A.equal(m.quellenversorgung,"offen");
    A.equal(m.tagesprioritaet,"offen");A.equal(m.absaetze.length,2);
    for(const [i,p] of out.lageBriefing.paragraphs.entries())A.deepEqual(m.absaetze[i],
      {index:i,vorgangIds:p.vorgangIds,quellenIds:p.sources.map(q=>q.quelleId)});
    A.equal(f.reads.length,2);A.ok(f.requests.length>0);A.equal(JSON.stringify([...f.rows]),before);
  });
  await test("Teilbriefing aendert weder Primary Handlung Frische noch offenen Fenstercheckpoint",async()=>{
    const f=await fixture(),state=clone(f.row.payload.briefing.currentHelmutState),out=(await f.read()).briefing;
    A.deepEqual(out.currentHelmutState,state);A.equal(out.currentHelmutState.primaryItem,null);
    A.equal(out.paketStatus.zustand,"teilweise");A.equal(out.paketStatus.vollstaendig,false);
    A.equal(out.paketStatus.quittungGebunden,true);A.equal(out.paketStatus.fachlicheVollabnahme,false);
    const receipt=f.rows.get(L.laufId(profile.id,day)).payload;
    A.equal(L.qualifiziereFensterCheckpoint(receipt,{id:f.row.id,user_id:profile.id,slot:B.SLOT,
      generated_at:f.row.generated_at,briefing:f.row.payload.briefing},{profile,tag:day,jetzt:now}).zustand,"offen");
    A.equal(Object.hasOwn(f.row.payload.briefing,"vorlaeufigerBriefingstand"),false);
  });
  await test("Quittierter Vorgaenger bleibt trotz neuer unquittierter Fassung die ausgelieferte Version",async()=>{
    const f=await fixture(),alt=folgepaket(f),before=clone([...f.rows]),out=await f.read(),b=out.briefing;
    A.equal(b.vorlaeufigerBriefingstand.paketErzeugtAm,alt.generated_at);
    A.equal(b.gespeicherterNachweis.erzeugtAm,alt.generated_at);
    A.equal(b.vorlaeufigerBriefingstand.absaetze.length,2);A.equal(b.paketStatus.quittungGebunden,true);
    A.equal(b.paketStatus.vollstaendig,false);A.equal(b.currentHelmutState.primaryItem,null);A.deepEqual(b.currentHelmutState.items,[]);
    A.deepEqual(b.lageBriefing.paragraphs.map(p=>p.text),alt.payload.lage.paragraphs.map(p=>p.text));
    A.equal(b.currentHelmutState.emptyState.headline,alt.payload.briefing.currentHelmutState.emptyState.headline);
    A.equal(out.frischeKontext.lauf.erzeugtAm,f.rows.get(L.laufId(profile.id,day)).payload.erzeugtAm);
    A.equal(out.frischeKontext.speicherFehler,null);
    const decorated=require("../server").__decorateBriefingFreshness(b,out.frischeKontext);
    A.equal(decorated.currentHelmutState.status,"empty");A.notEqual(decorated.currentHelmutState.staleState,true);
    A.equal(decorated.currentHelmutState.frischeVertrag.aktuell,false);
    A.equal(decorated.currentHelmutState.frischeVertrag.grund,"lauf-unvollstaendig");
    A.equal(f.reads.length,2);A.deepEqual([...f.rows],before);
  });
  await test("Mehrere Teilaktualisierungen bleiben begrenzt und verlangen jeden echten Zwischenvorwert",async()=>{
    const f=await fixture(),alt=folgepaket(f,3);A.equal((await f.read()).briefing.gespeicherterNachweis.erzeugtAm,alt.generated_at);
    for(const change of [a=>{a.payload.inhaltHash="f".repeat(64);},a=>{a.user_id="fremd";},
      a=>{a.payload.profilHash="f".repeat(64);},a=>{a.payload.tag="2026-09-12";},
      a=>{a.generated_at=now.toISOString();},a=>{a.payload.quellenStand.sicherheitsHash="f".repeat(64);},
      a=>{a.payload.vorherigerStand=a;}]){
      const n=await fixture();folgepaket(n,3);change(n.row.payload.vorherigerStand);
      A.equal((await n.read()).briefing.available,false);
    }
    const deep=await fixture();folgepaket(deep,33);A.equal((await deep.read()).briefing.available,false);
  });
  await test("Auch ein Folgepaket akzeptiert keine fehlende manipulierte fehlerhafte oder fremde Quittung",async()=>{
    const ohne=await fixture();folgepaket(ohne);ohne.rows.delete(L.laufId(profile.id,day));
    A.equal((await ohne.read()).briefing.vorlaeufigerBriefingstand.quittungGebunden,false);
    for(const change of [f=>{f.rows.get(L.laufId(profile.id,day)).payload.ausgabeBeleg.briefingHash="f".repeat(64);},
      f=>{f.rows.get(L.laufId(profile.id,day)).payload.status=L.STATUS_FEHLER;},
      f=>{f.rows.get(L.laufId(profile.id,day)).payload.tenantId="fremd";},
      f=>{f.rows.get(L.laufId(profile.id,day)).payload.vertragVersion=999;},
      f=>{f.rows.get(L.laufId(profile.id,day)).payload.erzeugtAm="2026-09-12T10:00:00Z";}]){
      const f=await fixture();folgepaket(f);change(f);A.ok(!(await f.read()).briefing.vorlaeufigerBriefingstand);
    }
  });
  await test("Fehlende manipulierte oder unlesbare Quittung erzeugt keinen gebundenen Teilbriefinghinweis",async()=>{
    // Ohne Tagesquittung bleibt nur der AUSDRUECKLICH ungebundene, gepruefte Teilstand.
    const ohne=await fixture();ohne.rows.delete(L.laufId(profile.id,day));
    const ungebunden=(await ohne.read()).briefing;
    A.equal(ungebunden.vorlaeufigerBriefingstand.quittungGebunden,false);
    A.equal(ungebunden.paketStatus.quittungGebunden,false);
    for(const change of [f=>{f.rows.get(L.laufId(profile.id,day)).payload.ausgabeBeleg.briefingHash="f".repeat(64);},
      f=>{const read=f.storage.getRenderedBriefingV3;f.storage.getRenderedBriefingV3=(id,slot,date)=>{
        if(slot===L.SLOT_ERFOLG)throw Error("Quittung unbekannt");return read(id,slot,date);};}]){
      const f=await fixture();change(f);A.ok(!(await f.read()).briefing.vorlaeufigerBriefingstand);
    }
  });
  await test("Ungebundener Teilstand zeigt nur gepruefte Absaetze und bleibt in Kundenansicht als ungebunden erkennbar",async()=>{
    const f=await fixture();
    f.rows.delete(L.laufId(profile.id,day));
    const ohneQuittung=await f.read(),b=ohneQuittung.briefing;
    A.equal(b.vorlaeufigerBriefingstand.quittungGebunden,false);
    A.equal(b.vorlaeufigerBriefingstand.absaetze.length,b.lageBriefing.paragraphs.length);
    A.equal(b.vorlaeufigerBriefingstand.absaetze.length,2);
    const decorated=require("../server").__decorateBriefingFreshness(b,ohneQuittung.frischeKontext);
    A.equal(decorated.currentHelmutState.status,"empty");
    A.notEqual(decorated.currentHelmutState.staleState,true);
    A.equal(decorated.currentHelmutState.frischeVertrag.aktuell,false);
    A.match(decorated.currentHelmutState.frischeVertrag.grundText,/keine Quittung belegt/);
    const ui=loadTeilstandClient(now.getTime());
    ui.set({briefing:decorated,profile,activePoliticianId:profile.id});
    const absaetze=ui.absaetze(decorated.currentHelmutState);
    A.equal(absaetze.length,2,"Kundenansicht muss die geprueften Absaetze zeigen");
    const html=ui.render(decorated.currentHelmutState);
    A.match(html,/Vorläufiger Briefingstand/);
    A.match(html,/keine Quittung vor/);
    A.ok(absaetze.every(p=>html.includes(p.text)));
    A.match(html,/Quellenversorgung ist noch unvollständig/);
    f.row.payload.briefing.currentHelmutState.versorgung.informationsluecken=["Parlamentsmeldungen (Bund Basis)"];
    f.rebind();
    f.rows.delete(L.laufId(profile.id,day));
    const konkret=await f.read();
    const sicht=require("../server").__decorateBriefingFreshness(konkret.briefing,konkret.frischeKontext);
    ui.set({briefing:sicht,profile,activePoliticianId:profile.id});
    const fachlicherTeilstand=ui.renderBriefing(sicht.currentHelmutState);
    A.match(fachlicherTeilstand,/Geprüfter Stand fehlt für Parlamentsmeldungen/);
    A.match(fachlicherTeilstand,/keine Quittung vor/);
    A.ok(absaetze.every(p=>fachlicherTeilstand.includes(p.text)));
    A.doesNotMatch(fachlicherTeilstand,/Quellenversorgung ist noch unvollständig/);
    // Livebefund 22.12.2026: Vorläufig UND „nicht aktuell“ zeigte den Begründungstext offen im Kopf.
    // Offen bleiben Status, Kurzhinweis und Zeit; Begründung und Quellenausfall stehen unter „Details“.
    for(const aktuell of [false,true]){
      const kopf=ui.kopf({...sicht.currentHelmutState,frischeVertrag:{aktuell,grundText:"Das heutige Briefing ist vorläufig. Geprüfte Inhalte sind verfügbar.",
        quellen:{hinweis:"Zwei Quellen waren nicht erreichbar."}}});
      const [offen,details]=kopf.split('<details class="hstand-status-details">');
      A.ok(details,"Details fehlen im Kopf");
      A.match(offen,/Vorläufiger Stand/);A.match(offen,/fehlen noch geprüfte Informationen/);A.match(offen,/Teilfassung erstellt/);
      A.doesNotMatch(offen,/Vortag|Geprüfte Inhalte sind verfügbar|nicht erreichbar/);
      A.match(details,/Zwei Quellen waren nicht erreichbar/);
      if(!aktuell) A.match(details,/kein Briefing vom Vortag/);
    }
    A.equal(ui.kurzname("Ausschuss für Arbeit und Soziales — amtlicher RSS"),"Ausschuss für Arbeit und Soziales");
    A.equal(ui.kurzname("Regionalblatt — Ausgabe Nord"),"Regionalblatt — Ausgabe Nord");
    // Fail-closed: ohne gueltige Absatz-/Quellenbindung erscheint nichts.
    for(const change of [f2=>{f2.row.payload.lage.paragraphs[0].quellen_ids=["nicht-belegt"];f2.rebind();},
      f2=>{f2.row.payload.lage.paragraphs[0].text="";f2.rebind();}]){
      const n=await fixture();n.rows.delete(L.laufId(profile.id,day));change(n);
      const nn=await n.read(),nb=nn.briefing;
      if(!nb.vorlaeufigerBriefingstand) continue;
      const nd=require("../server").__decorateBriefingFreshness(nb,nn.frischeKontext);
      ui.set({briefing:nd,profile,activePoliticianId:profile.id});
      A.equal(ui.absaetze(nd.currentHelmutState).length,0,"ungueltige Bindung darf nichts zeigen");
    }
  });
  await test("Unbelegte Primarymarkierung heilt keinen Auftrag; Ruhelage Fehler und unbekannte Versorgung bleiben gesperrt",async()=>{
    const claimed=await fixture(),state=claimed.row.payload.briefing.currentHelmutState;
    state.status="fresh";state.primaryItem={id:"vg-synth-1"};state.primaryVorgangId="vg-synth-1";claimed.rebind();
    const out=(await claimed.read()).briefing;
    A.equal(out.currentHelmutState.primaryItem,null,"Native Fachpruefung verwirft den nur behaupteten Primary");
    A.ok(out.vorlaeufigerBriefingstand,"Der wirklich gepruefte Teilstand bleibt zulaessig");
    for(const change of [s=>{s.emptyState.kind="quiet";},s=>{s.errorState=true;},s=>{s.status="error";},
      s=>{s.staleState=true;},s=>{s.versorgung.zustand="unbekannt";},s=>{s.tenantId="fremd";}]){
      const f=await fixture();change(f.row.payload.briefing.currentHelmutState);f.rebind();
      A.equal((await f.read()).briefing.vorlaeufigerBriefingstand,null);
    }
  });
  await test("Profil Tag Quellen und aktive Publikationspolicy bleiben auch fuer den Teilstand verbindlich",async()=>{
    const foreign=await fixture();A.equal((await foreign.read({profile:{...profile,focusTopics:["anderes"]}})).briefing.vorlaeufigerBriefingstand,undefined);
    await A.rejects(foreign.read({userId:"fremd"}),/profil-abweichend/);
    A.equal((await foreign.read({now:new Date(day+"T23:30:00Z")})).briefing.vorlaeufigerBriefingstand,undefined);
    for(const value of [undefined,"ungueltig","2026-09-12T12:00:00Z",day+"T13:00:00Z"]){
      const f=await fixture();f.row.generated_at=value;
      A.equal((await f.read()).briefing.vorlaeufigerBriefingstand,undefined);
    }
    for(const value of [undefined,"ungueltig"]){
      const f=await fixture();f.row.payload.erzeugtAm=value;f.rebind();
      A.equal((await f.read()).briefing.vorlaeufigerBriefingstand,undefined);
    }
    for(const change of [f=>{f.row.payload.lage.paragraphs[0].quellen_ids=["nicht-belegt"];f.rebind();},
      f=>{f.storage.getPublicationSourceIdentities=async()=>({"ko-synth-1":[{url:"https://example.invalid/held"}],"ko-synth-2":[]});}]){
      const f=await fixture();change(f);A.ok(!(await f.read()).briefing.vorlaeufigerBriefingstand);
    }
    const blocked=await fixture();process.env.HELMUT_SOURCE_BLOCKLIST="example.invalid";
    try{A.equal((await blocked.read()).briefing.vorlaeufigerBriefingstand,undefined);}
    finally{if(oldBlock===undefined)delete process.env.HELMUT_SOURCE_BLOCKLIST;else process.env.HELMUT_SOURCE_BLOCKLIST=oldBlock;}
  });
  await test("Private Originale und gespeicherte Marker werden nie als Teilbriefingfreigabe uebernommen",async()=>{
    const f=await fixture();f.row.payload.lage.ergaenzungsBeleg={privaterText:"NICHT-OEFFENTLICHER-PRUEFTEXT"};
    f.row.payload.briefing.vorlaeufigerBriefingstand={privaterText:"NICHT-OEFFENTLICHER-MARKER"};f.rebind();
    const out=(await f.read()).briefing;A.ok(out.vorlaeufigerBriefingstand);
    A.ok(!JSON.stringify(out).includes("NICHT-OEFFENTLICHER"));
    f.row.payload.briefing.currentHelmutState.emptyState.kind="quiet";f.rebind();
    A.equal((await f.read()).briefing.vorlaeufigerBriefingstand,null);
  });
  await test("Bestehender geschuetzter Cronnachweis nutzt nur ohne Tag und Modus den normalen gespeicherten Appreader",async()=>{
    // Root integriert die kleine server.js-Naht separat vor erster Ausfuehrung.
    const source=fs.readFileSync(require.resolve("../server"),"utf8"),
      start=source.indexOf('      if (!url.searchParams.has("tag") && !url.searchParams.has("modus")) {'),
      end=source.indexOf("      const nachweisUrl",start);
    A.ok(start>0&&end>start);
    const script=new vm.Script("(async()=>{"+source.slice(start,end)+"return 'explizite-auswahl';})()");
    for(const suffix of ["","&tag="+day,"&tag=","&modus=eingabe","&modus=eingabe-500"]){
      const calls=[],response={},value={gespeicherterAppstand:true};
      const result=await script.runInNewContext({URL,url:new URL("https://local.invalid/api/cron/briefing-nachweis?mandat="+profile.id+suffix),
        userId:profile.id,profile,response,
        latestBriefingPayload:async args=>{calls.push(args);A.equal(args.politicianId,profile.id);A.equal(args.profile,profile);
          A.equal(args.compact,false);A.equal(args.url.pathname,"/api/briefing/latest");A.equal(args.url.search,"");return value;},
        sendJson:(r,data)=>{A.equal(r,response);return data;},buildV3Briefing:fail("build-vom-Lesezweig")});
      A.equal(calls.length,suffix?0:1);A.equal(result,suffix?"explizite-auswahl":value);
    }
  });
  await test("Bisher bekannt zeigt nur Eintraege mit Inhalt und benennt ein Abrufdatum",async()=>{
    const ui=loadTeilstandClient(now.getTime()),quelle=(n,felder)=>({name:"Quelle "+n,url:"https://www.bundestag.de/presse/hib/kurzmeldungen-"+n,
      linkType:"direct",...felder});
    const item=(n,felder,q={publishedAt:"2026-09-11"})=>({id:"i"+n,vorgangId:"vg-"+n,title:"Meldung "+n,decision:"Beobachten",finalScore:100-n,
      summary:"",whyItMatters:"",primarySource:quelle(n,q),sources:[quelle(n,q)],...felder});
    const state={status:"empty",emptyState:{kind:"gap",headline:"Informationsluecken"},items:[]};
    const zeige=items=>{ui.set({profile,activePoliticianId:profile.id,briefing:{engine:"v3",currentHelmutState:state,items}});return ui.renderBriefing(state);};
    const html=zeige([item(1),item(2,{summary:"Belegter Originaltext."},{publishedAt:null,retrievedAt:"2026-09-12T08:00:00Z"}),
      item(3,{title:"Quellenhinweis"}),item(5,{verfahrenshinweis:"Antrag"}),item(4,{whyItMatters:"Der Vorgang gehoert zu Ihrem Schwerpunkt."})]);
    A.equal((html.match(/data-hstand-stand-item/g)||[]).length,2);
    A.match(html,/Meldung 2/);A.match(html,/Belegter Originaltext\./);A.match(html,/Meldung 4/);A.match(html,/abgerufen 12\. Sept?\.? 2026/);
    A.doesNotMatch(html,/Meldung [15]<|Quellenhinweis/);
    A.doesNotMatch(zeige([item(1)]),/data-hstand-stand-item/);
  });
  A.equal(count,12);A.deepEqual(forbidden,[]);console.log(`${count}/${count} neue Teilbriefinggruppen bestanden; keine Alttests Modelle oder DBwrites.`);
}
main().catch(e=>{console.error(e.stack||e);process.exitCode=1;}).finally(()=>{
  for(const [m,old] of originals)Object.assign(m,old);
  if(oldPolicy===undefined)delete process.env[P.ENV];else process.env[P.ENV]=oldPolicy;
  if(oldBlock===undefined)delete process.env.HELMUT_SOURCE_BLOCKLIST;else process.env.HELMUT_SOURCE_BLOCKLIST=oldBlock;
  if(hadFixturePolicy)F.briefing.publicationEligibilityPolicy=fixturePolicy;else delete F.briefing.publicationEligibilityPolicy;
});
