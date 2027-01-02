"use strict";
// Echte produktive Aufrufer und nativer Speichertransport, nur HTTP ersetzt.
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path"), vm=require("node:vm");
const F=require("../lib/helmut/dip-vorgangsfakten"), B=require("../lib/helmut/dip-beratungsstand");
const DIP=require("../lib/helmut/dip"), S=require("../lib/helmut/storage");
const H=require("../lib/helmut/quellen-hinweis"), D=require("../lib/helmut/dedup"), Scheduler=require("../lib/helmut/scheduler");
const fixture=require("./fixtures/dip-vorgangsfakten-amtlich.json");
const originalPosition=fixture.documents[0], id=originalPosition.vorgang_id;
const copy=v=>structuredClone(v), now=()=>Date.parse("2026-09-20T12:00:00.000Z");
// Offene Stände gelten nur 14 Tage. Die Anzeige rechnet deshalb mit dem Zeitpunkt der Fixtures.
Date.now=now;
const original={ id:"990099",titel:"Haushalt und Soziales",datum:"2026-09-08",drucksachetyp:"Gesetzentwurf",
  dokumentart:"Drucksache",wahlperiode:21,fundstelle:{ pdf_url:"https://dserver.bundestag.de/btd/21/078/2107860.pdf" },
  vorgangsbezug:[{ id,titel:originalPosition.titel,vorgangstyp:"Gesetzgebung" }] };
const root={ id,typ:"Vorgang",titel:originalPosition.titel,vorgangstyp:"Gesetzgebung",wahlperiode:21,
  beratungsstand:"Überwiesen",datum:"2026-09-08",aktualisiert:"2026-09-20T09:00:00+02:00" };
const env={ DIP_API_KEY:"offline-dip",HELMUT_ANBIETER_STEUERUNG:"on" };
let rows, calls, payload, list, snapshot, passed=0, loseWrite=false, browserHtml="";
const json=v=>new Response(JSON.stringify(v),{ headers:{"content-type":"application/json"} });
async function api(url,opts) {
  calls.push({url,method:opts?.method||"GET"});
  const u=new URL(url); assert.equal(u.origin,"https://search.dip.bundestag.de");
  assert.equal(opts.redirect,"error"); assert.equal(opts.headers.Authorization,"ApiKey offline-dip");
  assert(!url.includes("offline-dip"));
  if (u.pathname.endsWith("/drucksache")) return json({documents:[original],cursor:""});
  if (u.pathname.endsWith("/vorgang/"+id)) return json(payload);
  assert.equal(u.pathname,"/api/v1/vorgangsposition"); assert.equal(u.searchParams.get("f.vorgang"),id);
  return json(list);
}
async function request(endpoint,opts={}) {
  calls.push({url:endpoint,method:opts.method||"GET"});
  const u=new URL(endpoint,"http://localhost");
  if (u.pathname === "/rest/v1/rpc/helmut_dip_juengste_staende") {
    assert(!opts.method || opts.method === "GET");
    assert.equal(u.searchParams.get("p_store_id"), "offline");
    const ids = u.searchParams.get("p_vorgang_ids").slice(1, -1).split(",");
    assert(ids.every(value => /^[1-9][0-9]{0,11}$/.test(value)));
    return ids.flatMap(vorgang_id => [...rows.values()]
      .filter(r => r.id.startsWith(`offline-dipstand-${vorgang_id}-`))
      .sort((a,b) => b.data.gelesenAm.localeCompare(a.data.gelesenAm) || b.id.localeCompare(a.id))
      .slice(0, 1).map(row => ({ ...copy(row), vorgang_id })));
  }
  assert.equal(u.pathname,"/rest/v1/helmut_store");
  if (opts.method==="POST") {
    const body = JSON.parse(opts.body);
    const zeilen = Array.isArray(body) ? body : [body];
    assert.equal(opts.headers.Prefer,"resolution=ignore-duplicates,return=representation");
    for (const row of zeilen) if (!rows.has(row.id)) rows.set(row.id,row);
    if (loseWrite) throw Error("Antwort verloren");
    return zeilen;
  }
  assert(!opts.method || opts.method==="GET");
  const filter=u.searchParams.get("id");
  if (filter.startsWith("eq.")) return rows.has(filter.slice(3)) ? [copy(rows.get(filter.slice(3)))] : [];
  if (filter.startsWith("in.(")) {
    const ids = filter.slice(4, -1).split(",");
    assert(ids.length <= 12 && ids.every(id => /^offline-dip(?:stand|verkuendung)-[1-9][0-9]{0,11}-[a-f0-9]{64}$/.test(id)));
    return ids.filter(id => rows.has(id)).map(id => copy(rows.get(id)));
  }
  assert(filter.startsWith("like.")); assert.equal(u.searchParams.get("order"),"data->>gelesenAm.desc,id.desc");
  const prefix=filter.slice(5,-1);
  return [...rows.values()].filter(r=>r.id.startsWith(prefix))
    .sort((a,b)=>b.data.gelesenAm.localeCompare(a.data.gelesenAm)).slice(0,1).map(copy);
}
const store=()=>B.speicher({request,storeId:"offline"});
const read=()=>F.lese({vorgangId:id,tag:"2026-09-20"},{env,fetch:api,now,deadlineMs:now()+30000});
const doc=()=>D.toRawDocumentRow(Scheduler.dipDocToRawItem(DIP.normalizeDrucksache(original)));
async function test(name,run) {
  rows=new Map();calls=[];payload=copy(root);list={numFound:1,cursor:"",documents:[copy(originalPosition)]};loseWrite=false;
  await run();passed++;console.log("PASS "+name);
}
function client() {
  // Vorhandenen Client-Bootstrap statt eines zweiten UI-Mocks verwenden.
  const root=path.resolve(__dirname,".."), source=fs.readFileSync(path.join(__dirname,"parlamentsdaten-quellen-ui-test.js"),"utf8");
  const code=source.slice(source.indexOf("function loadClient()"),source.indexOf("\nconst api = loadClient();"))
    .replace("{ renderSourceNotice,","{ renderDipBeratungsstand, renderUiBriefingHero, renderSourceNotice,");
  return vm.runInNewContext(code+"\nloadClient()",{root,fs,vm,assert,console,path,URL,URLSearchParams,Intl,Date});
}
async function main() {
  assert.equal(process.env.HELMUT_LOKALER_SCHUTZ,"aktiv");
  await test("Vorgangsidentitaet, Stand, Dokumentdatum, Abrufzeit und Originalposition sind getrennt gebunden",async()=>{
    snapshot=await read();F.pruefeVorgangsstand(snapshot);
    assert.equal(snapshot.vorgang.id,id);assert.equal(snapshot.vorgang.beratungsstand,"Überwiesen");
    assert.equal(snapshot.vorgang.dokumentdatum,"2026-09-08");assert.equal(snapshot.gelesenAm,"2026-09-20T12:00:00.000Z");
    assert.equal(snapshot.positionen[0].beschluesse[0].beschlusstenor,"Überweisung");
    assert.equal(snapshot.positionen[0].ueberweisungen.filter(u=>u.federfuehrung).length,1);
    assert.equal(calls.length,3);assert(!JSON.stringify(snapshot).includes("aktivitaet_anzeige"));
  });
  await test("Falscher Vorgang, fremde Position und zukunftiger Stand ergeben keinen Beleg",async()=>{
    payload.id="123";await assert.rejects(read,/vorgang/);
    payload=copy(root);list.documents[0].vorgang_id="123";await assert.rejects(read,/stand-positionen/);
    list.documents=[copy(originalPosition)];payload.aktualisiert="2026-09-21T09:00:00Z";await assert.rejects(read,/stand-zeit/);
  });
  await test("Begrenzte oder unvollstaendige Positionsliste wird niemals zum vollstaendigen Verlauf",async()=>{
    list.numFound=13;const s=await read();assert.equal(s.positionenVollstaendig,false);assert.deepEqual(s.positionen,[]);
    assert.equal(s.vorgang.beratungsstand,"Überwiesen");
    list.numFound=0;await assert.rejects(read,/positionsliste/);
  });
  await test("Waehrend der Aufnahme geaenderter Vorgang erzeugt keinen gemischten Stand",async()=>{
    let roots=0;
    await assert.rejects(()=>F.lese({vorgangId:id,tag:"2026-09-20"},{env,now,deadlineMs:now()+30000,
      fetch:async(url,opts)=>{
        if(url.includes("/vorgang/") && ++roots===2) payload.beratungsstand="Abgeschlossen";
        return api(url,opts);
      }}),/vorgang-waehrend-abruf-geaendert/);
  });
  await test("Fehlender Beratungsstand bleibt unbekannt; Dokumenttitel erfindet keinen Beschluss",async()=>{
    delete payload.beratungsstand;list.documents[0].beschlussfassung=[];
    const s=await read(), d={...doc(),dipBeratungsstaende:[s]};
    assert.equal(B.anzeige(d)[0].stand,"unbekannt");assert.deepEqual(s.positionen[0].beschluesse,[]);
  });
  await test("Hashdrift, Zusatzfeld und manipulierte Federfuehrung werden verworfen",async()=>{
    const s=await read();for (const change of [x=>x.vorgang.beratungsstand="Abgeschlossen",x=>x.fremd=true,
      x=>x.positionen[0].ueberweisungen[0].federfuehrung="false"]){const b=copy(s);change(b);assert.throws(()=>F.pruefeVorgangsstand(b));}
  });
  await test("DIP-Sammelabruf wahrt pro Vorgang den neuesten gebundenen Stand und die Einzelprüfung", async () => {
    const erster = await read(), zweiteId = "987654321";
    function variante(basis, vorgangId, gelesenAm) {
      const { hash: _hash, ...body } = copy(basis);
      body.vorgang.id = vorgangId;
      body.gelesenAm = gelesenAm;
      body.positionen = [];
      body.positionenVollstaendig = false;
      return { ...body, hash: require("../lib/helmut/briefing-speicher").hash(body) };
    }
    const zweiter = variante(erster, zweiteId, erster.gelesenAm);
    await store().speichern(erster);
    await store().speichern(zweiter);
    calls = [];
    assert.deepEqual(await store().leseMehrere([id, zweiteId]), new Map([[id, erster], [zweiteId, zweiter]]));
    assert.equal(calls.length, 2);
    const extra = new URL(calls[1].url, "http://localhost").searchParams.get("id");
    assert.match(extra, /^in\.\(.+\)$/);
    assert.deepEqual(new Set(extra.slice(4, -1).split(",")), new Set([
      `offline-dipverkuendung-${id}-${erster.hash}`, `offline-dipverkuendung-${zweiteId}-${zweiter.hash}`
    ]));
    const neuer = variante(erster, id, new Date(now() + 1000).toISOString());
    await store().speichern(neuer);
    const defekt = variante(erster, id, new Date(now() + 2000).toISOString());
    rows.set(`offline-dipstand-${id}-${defekt.hash}`, {
      id: `offline-dipstand-${id}-${defekt.hash}`, data: { ...defekt, hash: "f".repeat(64) }
    });
    calls = [];
    assert.deepEqual(await store().leseMehrere([id, zweiteId]), new Map([[id, null], [zweiteId, zweiter]]));
    assert.equal(calls.length, 2, "ein aktueller Stand je Vorgang ohne Einzelabrufe");
    assert.equal(new URL(calls[1].url, "http://localhost").searchParams.get("id"),
      `in.(offline-dipverkuendung-${zweiteId}-${zweiter.hash})`);
  });
  await test("Insert-only, bestaetigter Readback und verlorene Schreibantwort erhalten vorhandene Originale",async()=>{
    const s=await read();loseWrite=true;assert.deepEqual(await store().speichern(s),s);
    const before=JSON.stringify([...rows.values()]);await store().speichern(s);assert.equal(JSON.stringify([...rows.values()]),before);
    assert(calls.every(c=>!["PATCH","DELETE"].includes(c.method)));
  });
  await test("Fehlender Ruecklesebeleg ist kein Speichererfolg",async()=>{
    const s=await read(), bad=B.speicher({storeId:"offline",request:async(url,o)=>o?.method==="POST" ? [] : []});
    await assert.rejects(()=>bad.speichern(s),/speicher/);
  });
  await test("Produktleser verwendet nur gespeicherte, exakt verknuepfte Vorgangsbelege",async()=>{
    const s=await read();await store().speichern(s);calls=[];
    const [d]=await B.mitGespeichertenStaenden([doc()],{speicher:store()});
    const view=H.quellenhinweisFelder(d,d.url).dipBeratungsstaende[0];
    assert.equal(view.vorgangId,id);assert.equal(view.folgestand,"unbekannt");assert.equal(view.gelesenAm,s.gelesenAm);
    assert(calls.every(c=>c.method==="GET" && (c.url.startsWith("/rest/v1/helmut_store")
      || c.url.startsWith("/rest/v1/rpc/helmut_dip_juengste_staende?"))));
    assert.equal(B.anzeige({...d,source_id:"fremd"}),null);assert.equal(B.anzeige(d,"https://fremd.example/"),null);
    const changed=copy(d);changed.dipBeratungsstaende[0].vorgang.id="123";
    assert.equal(B.anzeige(changed)[0].stand,"unbekannt");
  });
  await test("Fehlende Ablage und Speicherstoerung lassen den Originalinhalt sichtbar, den Folgestand unbekannt",async()=>{
    const d=doc();d.summary="Ein vorhandener amtlicher Originalauszug bleibt unverändert lesbar.";
    const [out]=await B.mitGespeichertenStaenden([d],{speicher:{lesen:async()=>{throw Error("offline");}}});
    assert.equal(out.summary,d.summary);assert.equal(B.anzeige(out)[0].stand,"unbekannt");
  });
  await test("Gemeinsame Rohbelege: mehr als zwölf Vorgänge werden in Gruppen vollständig gelesen", async () => {
    const ids = Array.from({ length: 14 }, (_, i) => String(490100 + i));
    const staende = new Map(await Promise.all(ids.map(async id => [id, await F.lese({ vorgangId: id, tag: "2026-09-20" }, {
      env, now, deadlineMs: now() + 30000, fetch: async url => new URL(url).pathname.endsWith("/vorgangsposition")
        ? json({ numFound: 1, cursor: "", documents: [{ ...originalPosition, vorgang_id: id }] })
        : json({ ...root, id })
    })])));
    const docs = Array.from({ length: 7 }, (_, i) => D.toRawDocumentRow(
      Scheduler.dipDocToRawItem(DIP.normalizeDrucksache({ ...original, id: String(990099 + i),
        fundstelle: { pdf_url: "https://dserver.bundestag.de/btd/21/078/" + (2107860 + i) + ".pdf" },
        vorgangsbezug: ids.slice(2 * i, 2 * i + 2).map(id => ({ ...original.vorgangsbezug[0], id })) }))));
    const lese = B.mitGespeichertenStaenden, abrufe = [];
    B.mitGespeichertenStaenden = (belege) => lese(belege, { speicher: {
      leseMehrere: async kennungen => {
        abrufe.push(kennungen);
        return new Map(kennungen.map(id => [id, staende.get(id)]));
      }
    } });
    try {
      const rohbelege = Object.fromEntries(docs.map((d, i) => ["vg-" + i, [d]]));
      const briefing = await S.bereitePruefquellenAuf(rohbelege, async () => []);
      assert.deepEqual(abrufe, [ids.slice(0, 12), ids.slice(12)]);
      assert.deepEqual(briefing["vg-6"][0].dipBeratungsstaende, ids.slice(12).map(id => staende.get(id)));
      abrufe.length = 0;
      const lage = await Promise.all(Object.values(rohbelege).map(belege => S.bereiteVorgangsquellenAuf(belege)));
      assert.equal(abrufe.flat().length, 14);
      assert.deepEqual(H.quellenhinweisFelder(lage[6][0], lage[6][0].url).dipBeratungsstaende.map(v => v.stand),
        ["Überwiesen", "Überwiesen"]);
      assert(docs.every(d => !d.dipBeratungsstaende), "Kein Einzelleser schreibt in die geteilten Rohbelege");
    } finally { B.mitGespeichertenStaenden = lese; }
  });
  await test("Regulaere Folgeaufnahme ueberspringt frische Belege und erreicht weitere Vorgangsidentitaeten mit demselben Deckel",async()=>{
    const ids=["490001","490002","490003","490004"], seen=[];
    const docs=ids.map(id=>DIP.normalizeDrucksache({...original,vorgangsbezug:[{...original.vorgangsbezug[0],id}]}));
    const deps={env,now,deadlineMs:now()+30000,speicher:store(),fetch:async url=>{
      const u=new URL(url), selected=u.pathname.split("/").at(-1)==="vorgangsposition"
        ? u.searchParams.get("f.vorgang") : u.pathname.split("/").at(-1);
      seen.push(selected);
      return u.pathname.endsWith("/vorgangsposition")
        ? json({numFound:1,cursor:"",documents:[{...originalPosition,vorgang_id:selected}]})
        : json({...root,id:selected});
    }};
    assert.deepEqual(await B.aktualisiere(docs,deps),ids.slice(0,2));assert.equal(rows.size,2);
    assert.deepEqual(await B.aktualisiere(docs,deps),ids.slice(2));assert.equal(rows.size,4);
    assert.equal(seen.length,12);assert(ids.every(id=>seen.filter(v=>v===id).length===3));
    seen.length=0;await B.aktualisiere(docs,{...deps,deadlineMs:now()+24999});assert.equal(seen.length,0);
  });
  await test("Alte DIP-Dokumente ohne Vorgangsreferenz bleiben sichtbar und ausdruecklich unbekannt",async()=>{
    const raw={...original};delete raw.vorgangsbezug;
    const d=D.toRawDocumentRow(Scheduler.dipDocToRawItem(DIP.normalizeDrucksache(raw)));
    const dto={...d,...H.quellenhinweisFelder(d,d.url)};
    assert(client().lageSourceRow(dto).includes("Aktueller Beratungsstand unbekannt"));
    calls=[];assert.deepEqual(await B.mitGespeichertenStaenden([d]),[d]);assert.equal(calls.length,0);
    const legacy=copy(d);delete legacy.raw.helmutDipQuellfelder;
    assert(client().lageSourceRow({...legacy,...H.quellenhinweisFelder(legacy,legacy.url)}).includes("Aktueller Beratungsstand unbekannt"));
    assert.equal(B.anzeige(legacy,"https://fremd.example/"),null);
    assert.equal(B.anzeige({...legacy,source_id:"fremd"}),null);
  });
  await test("Echter Lage-/Briefing-/Radar-Quellenrenderer zeigt Datum, Beschluss, Ueberweisung und getrennte sichere Links",async()=>{
    const s=await read(), d={...doc(),dipBeratungsstaende:[s]}, view=H.quellenhinweisFelder(d,d.url);
    const dto={...d,...view,name:"DIP",sourceName:"DIP",sourceUrl:d.url,itemUrl:d.url,href:d.url,publishedAt:d.published_at};
    const L=require("../lib/helmut/lage"), C=require("../lib/helmut/briefingContract"), R=require("../lib/helmut/radarState");
    const ko={id:"offline-ko",vorgang_id:"offline-vorgang",understanding_status:"complete",status:"neu",display_title:d.title};
    const contract=R.buildCurrentRadarState({profile:{id:"offline-mandat"},now:new Date(now()),
      decisions:[{knowledge_object_id:ko.id,score:50,decision:"Beobachten",matched_features:[]}],
      kosById:{[ko.id]:ko},sourcesByVorgang:{[ko.vorgang_id]:[d]}});
    const radar=contract.articles[0];assert(radar);
    assert.deepEqual(radar.dipBeratungsstaende,view.dipBeratungsstaende);
    assert.deepEqual(C.oeffnendeHelmutQuelle(ko,[d]).dipBeratungsstaende,view.dipBeratungsstaende);
    const ui=client();for(const [render,serverDto] of [[ui.lageSourceRow,L.mapSource(d)],
      [ui.vsheetSourceRow,C.buildSources(ko,[d])[0]],[ui.renderRadarArticleRow,radar]]){
      const html=render(serverDto);assert(html.includes("data-dip-beratungsstand"));assert(html.includes("Spätere Änderungen sind nicht bestätigt"));
      assert(html.includes("08.09.2026"));
      assert(!/\d{4}-\d{2}-\d{2}/.test(html.replace(/<[^>]+>/g," ")),"Kein Datum in Rohform im sichtbaren Text");assert(html.includes("mit Federführung"));assert(html.includes("ohne Federführung"));
      assert(html.includes("Beschluss: Überweisung"));assert(html.includes("Originalbeleg"));
      assert(html.includes("Deutscher Bundestag · Plenarprotokoll"));
      assert(html.includes("Deutscher Bundestag/Bundesrat – DIP"));assert(html.includes("Originaldaten kostenlos"));
      assert(html.includes("für diese Anzeige ausgewählt und gegliedert"));
      browserHtml+=html;
    }
    const bad=copy(dto);bad.dipBeratungsstaende[0].originalUrl="https://fremd.example/";assert.equal(ui.renderDipBeratungsstand(bad,d.url),"");
  });
  await test("Echte Bundesratsadressen gelten beim Lesen, Speichern und Anzeigen; fremde und erfundene nicht", async () => {
    const drucksache = require("./fixtures/dip-originale-20261127/292778.json").fundstelle;
    const setze = (url, art) => { const p = list.documents[0]; p.zuordnung = p.fundstelle.herausgeber = "BR";
      p.dokumentart = p.fundstelle.dokumentart = art; p.fundstelle.pdf_url = url; };
    assert.equal(drucksache.pdf_url, "https://dserver.bundestag.de/brd/2026/0684-26.pdf");
    for (const [url, art] of [[drucksache.pdf_url, "Drucksache"], ["https://dserver.bundestag.de/brp/1067.pdf", "Plenarprotokoll"]]) {
      setze(url, art);
      const s = await store().speichern(await read()), d = { ...doc(), dipBeratungsstaende: [s] };
      assert.equal(s.positionenVollstaendig, true);
      const html = client().renderDipBeratungsstand({ ...d, ...H.quellenhinweisFelder(d, d.url) }, d.url);
      assert(html.includes("Beratungsstand laut DIP: Überwiesen") && html.includes(`href="${url}"`), url);
    }
    for (const url of ["https://fremd.example/brp/1067.pdf", "https://dserver.bundestag.de/brp/26/0000-26.pdf", "https://dserver.bundestag.de/brd/26/0684.pdf"]) {
      setze(url, "Drucksache");
      const s = await read();
      assert.deepEqual([s.positionenVollstaendig, s.positionen], [false, []], url);
    }
  });
  await test("Ein Schritt ohne PDF oder aus der Europakammer nimmt dem Vorgang nicht den Stand", async () => {
    for (const aendere of [p => delete p.fundstelle.pdf_url, p => { p.zuordnung = "EK"; }]) {
      list = { numFound: 2, cursor: "", documents: [copy(originalPosition), { ...copy(originalPosition), id: "777" }] };
      aendere(list.documents[1]);
      const s = await store().speichern(await read()), d = { ...doc(), dipBeratungsstaende: [s] };
      assert.deepEqual([s.vorgang.beratungsstand, s.positionenVollstaendig, s.positionen], ["Überwiesen", false, []]);
      assert(client().renderDipBeratungsstand({ ...d, ...H.quellenhinweisFelder(d, d.url) }, d.url).includes("Verfahrensverlauf ist nicht vollständig belegt"));
    }
  });
  await test("Bundesratsbeschluss, Fortsetzung und Nachtrag verlieren ihre Institution und Einschraenkung nicht",async()=>{
    // Deklarierter synthetischer Gegenfall, kein neuer amtlicher Bundesratsbeleg.
    const p=list.documents[0];p.zuordnung="BR";p.fundstelle.herausgeber="BR";
    p.fundstelle.pdf_url="https://dserver.bundestag.de/brp/1067.pdf";
    p.fortsetzung=true;p.nachtrag=true;
    const s=await read(),d={...doc(),dipBeratungsstaende:[s]}, dto={...d,...H.quellenhinweisFelder(d,d.url)};
    const html=client().lageSourceRow(dto);
    assert(html.includes("Bundesrat · Plenarprotokoll · Fortsetzung · Nachtrag"));
    assert(!html.includes("Deutscher Bundestag · Plenarprotokoll"));
    assert(html.includes(p.fundstelle.pdf_url));assert(html.includes("Beschluss: Überweisung"));
  });
  await test("Sichtbarer Radarvertrag behaelt DIP-Stand auch nach erneuter Artikelbindung",async()=>{
    // Deklarierte synthetische Drucksache, amtliche Positionsfixture unveraendert.
    payload.datum="2026-09-19";const s=await read();
    const fresh=D.toRawDocumentRow(Scheduler.dipDocToRawItem(DIP.normalizeDrucksache({...original,
      titel:"Alex Beispiel zu Haushalt und Soziales",datum:"2026-09-19"})));
    const d={...fresh,dipBeratungsstaende:[s]}, R=require("../lib/helmut/radarState"), C=require("../lib/helmut/briefingContract");
    const ko={id:"offline-person-ko",vorgang_id:"offline-person-vorgang",understanding_status:"complete",status:"neu",
      display_title:d.title,mentioned_people:["Alex Beispiel"]};
    const args={profile:{id:"offline-mandat",fullName:"Alex Beispiel"},now:new Date(now()),
      decisions:[{knowledge_object_id:ko.id,score:50,decision:"Beobachten",matched_features:[]}],
      kosById:{[ko.id]:ko},sourcesByVorgang:{[ko.vorgang_id]:[d]}};
    const r=R.buildCurrentRadarState(args), visible=r.anzeige.mentions[0];assert(visible);
    assert.deepEqual(visible.dipBeratungsstaende,H.quellenhinweisFelder(d,d.url).dipBeratungsstaende);
    const ui=client(), html=ui.renderRadarMentionCard(visible);assert(html.includes("Beschluss: Überweisung"));
    const source=C.oeffnendeHelmutQuelle(ko,[d]);
    const sourceItem={...source,title:d.title,sourceUrl:source.url};
    assert(ui.renderHstandPrimary({primaryItem:sourceItem}).includes("Beschluss: Überweisung"));
    assert(ui.renderUiBriefingHero({primaryItem:sourceItem}).includes("Beschluss: Überweisung"));
    browserHtml+=html+ui.renderUiBriefingHero({primaryItem:sourceItem});
    // Ein Beratungsstand oder eine Nennung allein darf keine Tagesprioritaet erzeugen.
    assert.equal(C.buildCurrentHelmutState(args).primaryItem,null);
  });
  if(process.argv.includes("--browser")) {
    const {spawn}=require("node:child_process");
    const root=path.resolve(__dirname,".."), runner=fs.readFileSync(path.join(__dirname,"ui-preview-browser-check.js"),"utf8");
    const start=runner.indexOf("class CDP {"),end=runner.indexOf("\nasync function main()",start);
    assert(start>=0&&end>start);
    const CDP=vm.runInNewContext(runner.slice(start,end)+"\nCDP",{setTimeout,clearTimeout});
    const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"dip-browser-"));
    const chrome=spawn("/usr/bin/chromium",["--headless","--no-sandbox","--disable-dev-shm-usage","--remote-debugging-pipe",
      "--disable-background-networking","--disable-component-update","--disable-sync","--no-first-run","--no-proxy-server",
      "--disable-features=Translate,MediaRouter,OptimizationHints","--user-data-dir="+dir],
      {env:{PATH:process.env.PATH,HOME:dir},stdio:["ignore","ignore","pipe","pipe","pipe"]});
    chrome.stderr.resume();const cdp=new CDP(chrome);
    try {
      const target=await cdp.send("Target.createTarget",{url:"about:blank"});
      const {sessionId}=await cdp.send("Target.attachToTarget",{targetId:target.targetId,flatten:true});
      await cdp.send("Page.enable",{},sessionId);await cdp.send("Runtime.enable",{},sessionId);
      await cdp.send("Network.enable",{},sessionId);await cdp.send("Network.setBlockedURLs",{urls:["*"]},sessionId);
      await cdp.send("Network.emulateNetworkConditions",{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0},sessionId);
      const {frameTree}=await cdp.send("Page.getFrameTree",{},sessionId);
      const css=fs.readFileSync(path.join(root,"styles.css"),"utf8");
      for(const width of [390,1280]) {
        await cdp.send("Emulation.setDeviceMetricsOverride",{width,height:844,deviceScaleFactor:1,mobile:width<500},sessionId);
        await cdp.send("Page.setDocumentContent",{frameId:frameTree.frame.id,html:`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>${css}</style><main style="padding:16px;max-width:800px">${browserHtml}</main>`},sessionId);
        const state=await cdp.evaluate(sessionId,"({count:document.querySelectorAll('[data-dip-beratungsstand]').length,nested:document.querySelectorAll('a a').length,text:document.body.innerText,width:document.documentElement.scrollWidth,view:innerWidth})");
        assert.equal(state.count,6);assert.equal(state.nested,0);assert(state.text.includes("Spätere Änderungen sind nicht bestätigt"));
        assert(state.width<=state.view,JSON.stringify({width:state.width,view:state.view}));
      }
      console.log("PASS echter Chromium Desktop/Mobil: drei Quellenansichten plus sichtbarer Radar und Briefing-Haupt-/Folgeitem, Folgestandhinweis, sichere getrennte Links, kein Ueberlauf; Renderer-Netz offline.");
    } finally {await cdp.send("Browser.close").catch(()=>{});chrome.kill("SIGTERM");fs.rmSync(dir,{recursive:true,force:true});}
  }
  await test("Regulaerer DIP-Aufrufer bindet Anbieterwache, wirklichen Faktenleser, Originalablage und Produktleser",async()=>{
    const A=require("../lib/helmut/anbieter-steuerung"), old={reserviere:A.reserviere,melde:A.melde,starteLeaseWache:A.starteLeaseWache};
    const queueEnv = { ...env, HELMUT_TERMINNACHLADUNG: "off" };
    const oldRequest=S.supabaseRequest;let admits=0;const savedEnv={SUPABASE_URL:process.env.SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY:process.env.SUPABASE_SERVICE_ROLE_KEY,HELMUT_SUPABASE_STORE_ID:process.env.HELMUT_SUPABASE_STORE_ID};
    A.reserviere=async()=>{admits++;return {erlaubt:true};};A.melde=async()=>({});
    A.starteLeaseWache=()=>({signal:new AbortController().signal,verloren:()=>false,beenden(){}});
    S.supabaseRequest=request;process.env.HELMUT_SUPABASE_STORE_ID="offline";
    try {
      const docs=await DIP.getQueueDocuments({committee:"Haushalt"},{env:queueEnv,now,deadlineMs:now()+30000,fetch:api});
      // Auch die Textliste läuft über die Anbieterwache.
      assert.equal(docs.length,1);assert.equal(admits,5);assert.equal(rows.size,1);
      const native=doc();calls=[];
      const [out]=await B.mitGespeichertenStaenden([native]);assert.equal(H.quellenhinweisFelder(out,out.url).dipBeratungsstaende[0].stand,"Überwiesen");
      assert(calls.every(c=>c.method==="GET"));
      // Dokumentcache bleibt nutzbar, aber erlaubt keine unbewachten Metadatenabrufe.
      calls=[];rows.clear();admits=0;A.reserviere=async()=>{admits++;return {erlaubt:false};};
      const cached=await DIP.getQueueDocuments({committee:"Haushalt"},{env:queueEnv,now,deadlineMs:now()+30000,fetch:api});
      assert.equal(cached.length,1);assert.equal(admits,2);assert.equal(rows.size,0);
      assert(calls.every(c=>c.url.startsWith("/rest/v1/helmut_store")));
      // Auch der neue Stand darf nach verlorenem letzten Lease nicht geschrieben werden.
      calls=[];let verloren=false,http=0;A.reserviere=async()=>({erlaubt:true});
      A.starteLeaseWache=()=>({signal:new AbortController().signal,verloren:()=>verloren,beenden(){}});
      await assert.rejects(()=>DIP.getQueueDocuments({committee:"Haushalt"},{env:queueEnv,now,deadlineMs:now()+30000,
        fetch:async(url,opts)=>{const response=await api(url,opts);if(++http===3)verloren=true;return response;}}),/dip-lease-verloren/);
      assert.equal(http,3);assert.equal(rows.size,0);assert(calls.every(c=>c.method!=="POST"));
    } finally {Object.assign(A,old);S.supabaseRequest=oldRequest;for(const[k,v]of Object.entries(savedEnv)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
  });
  await test("Native Einzel- und App-Sammelleser liefern den gespeicherten Stand ohne Quellen- oder Modellabruf",async()=>{
    const s=await read();await store().speichern(s);const native=doc();
    const keys=["SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY","HELMUT_V3_STORE","HELMUT_SUPABASE_STORE_ID"];
    const oldEnv=Object.fromEntries(keys.map(k=>[k,process.env[k]])), oldFetch=global.fetch;
    process.env.SUPABASE_URL="https://offline.invalid";process.env.SUPABASE_SERVICE_ROLE_KEY="offline";
    process.env.HELMUT_V3_STORE="1";process.env.HELMUT_SUPABASE_STORE_ID="offline";
    calls=[];
    global.fetch=async(url,opts)=>{
      const u=new URL(url);assert.equal(u.origin,"https://offline.invalid");
      assert(!opts.method || opts.method==="GET");
      if(u.pathname==="/rest/v1/helmut_ko_quellen") return json([{raw_documents:native}]);
      if(u.pathname==="/rest/v1/knowledge_objects") return json([{
        id:"ko-declared-offline-vorgang",vorgang_id:"declared-offline-vorgang",
        ko_document_links:[{raw_document_id:native.id,raw_documents:native}]
      }]);
      return json(await request(u.pathname+u.search,opts));
    };
    try {
      const docs=await S.getSourcesForVorgang("declared-offline-vorgang",{strict:true});
      assert.equal(docs.length,1);assert.equal(H.quellenhinweisFelder(docs[0],docs[0].url).dipBeratungsstaende[0].vorgangId,id);
      assert.equal(H.quellenhinweisFelder(docs[0],docs[0].url).dipBeratungsstaende[0].stand,root.beratungsstand);
      const batch=await S.getPruefSourcesByVorgaenge([{id:"ko-declared-offline-vorgang",vorgang_id:"declared-offline-vorgang"}]);
      const dto=H.quellenhinweisFelder(batch["declared-offline-vorgang"][0],native.url).dipBeratungsstaende[0];
      assert.equal(dto.stand,root.beratungsstand,"Bevorzugter App-Sammelleser muss den gespeicherten DIP-Stand erreichen");
      assert.equal(dto.gelesenAm,s.gelesenAm);
      assert(calls.every(c=>c.method==="GET"));
    } finally {global.fetch=oldFetch;for(const[k,v]of Object.entries(oldEnv)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
  });
  console.log(`${passed}/${passed} gezielte DIP-Integrationsgruppen bestanden; keine Production-/Modellaufrufe.`);
}
main().catch(e=>{console.error(e);process.exitCode=1;});
