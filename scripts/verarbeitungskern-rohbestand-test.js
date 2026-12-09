"use strict";
// Echte Storagefunktion mit kleinem lokalem Transport: Fehler zwischen dem
// relationalen Artikel und seinem unveraenderlichen Archiv, keine externen Daten.
const A=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const {createRequire}=require("node:module");
const filename=require.resolve("../lib/helmut/storage"),text=fs.readFileSync(filename,"utf8"),req=createRequire(filename);
const start=text.indexOf("async function persistiereRohdokumenteWarteschlange("),end=text.indexOf("\n// `finding_count`",start);
const code=text.slice(start,end);
const items=["fehlerhaft","brauchbar"].map((name,i)=>({id:"input-"+i,title:"Synthetischer Artikel "+name,
  url:"https://example.invalid/artikel/"+name,sourceId:"quelle-test",sourceName:"Synthetik",
  publishedAt:"2026-11-13T04:00:00Z",retrievedAt:"2026-11-13T04:10:00Z",
  summary:"Ein synthetischer politischer Bericht beschreibt einen konkreten Entwurf mit geplanter Beratung im Parlament und benennt die zustaendige Institution."}));
const normalized=items.map(req("./dedup").toRawDocumentRow),badId=normalized[0].id,goodId=normalized[1].id;
function attrappe(mode){
  const rows=new Map(),archive=new Map(),calls=[],findings=[];
  const request=async(url,opts={})=>{
    calls.push([url,opts.method||"GET"]);const method=opts.method||"GET";
    if(url.startsWith("/rest/v1/raw_documents")){
      if(method==="POST"){
        const batch=JSON.parse(opts.body);
        if(["batch","findings-fk","findings-write"].includes(mode)&&batch.some(r=>r.id===badId))throw Error("eine ungueltige Zeile");
        const neu=batch.filter(row=>!rows.has(row.id));
        for(const row of neu)rows.set(row.id,row);return neu.map(r=>({id:r.id}));
      }
      if(method==="PATCH"){
        const q=new URL(url,"http://local").searchParams,id=q.get("id")?.slice(3),row=rows.get(id);
        if(!row)return [];
        for(const [k,v] of q){
          if(k==="id"||k==="select")continue;
          if(v==="is.null"){ if(row[k]!=null)return []; }
          else if(v.startsWith("eq.")){
            const expected=decodeURIComponent(v.slice(3));
            if(k==="raw"){ if(JSON.stringify(row.raw??null)!==expected)return []; }
            else if((row[k]==null?"":String(row[k]))!==expected)return [];
          }
        }
        Object.assign(row,JSON.parse(opts.body));return [{id}];
      }
      const filter=new URL(url,"http://local").searchParams.get("id");
      if(filter?.startsWith("eq.")){const row=rows.get(filter.slice(3));return row?[row]:[];}
      if(mode==="canonical-521")throw Error("Supabase storage failed (521): payload-ungueltig");
      return [...rows.values()].filter(r=>filter?.includes(r.id)&&(mode!=="missing"||r.id!==badId));
    }
    if(url.startsWith("/rest/v1/helmut_store")){
      if(method==="POST"){
        const row=JSON.parse(opts.body);
        if(mode==="archive-521"&&row.data.dokument.id===badId)throw Error("Supabase storage failed (521): gateway");
        if(mode==="archive"&&row.data.dokument.id===badId)throw Error("ein Archivfehler");
        archive.set(row.id,row);
        if(mode==="archive-lost-ack"&&row.data.dokument.id===badId)throw Error("Supabase storage failed (521): gateway");
        return [{id:row.id}];
      }
      const id=new URL(url,"http://local").searchParams.get("id").slice(3);
      if(mode==="archive-read-timeout"&&id.includes(badId.slice(3)))throw Error("Supabase storage timed out after 3000ms: /rest/v1/helmut_store");
      return archive.has(id)?[archive.get(id)]:[];
    }
    if(url.startsWith("/rest/v1/document_findings")){
      const batch=JSON.parse(opts.body);
      // Wie der echte FK: eine fehlende Rohzeile verwirft den gesamten Batch.
      if(batch.some(row=>!rows.has(row.raw_document_id)))throw Error("document_findings_raw_document_id_fkey");
      if(mode==="findings-write")throw Error("Fundstellenantwort nicht bestaetigt");
      findings.push(...batch);return [];
    }
    throw Error("unerwarteter Zugriff "+url);
  };
  const context={require:req,process:{env:{HELMUT_SCALABLE_PIPELINE:"on"}},Buffer,Map,Set,Date,console,
    v3StoreReady:()=>true,v3SkipReason:()=>"offline",supabaseStoreId:"main",supabaseRequest:request,
    RAW_DOCUMENT_BULK_CHUNK:100,RAW_DOC_ID_CHUNK:100,
    V3_RAW_DOCUMENT_COLUMNS:Object.keys(normalized[0]),pickColumns:(row,cols)=>Object.fromEntries(cols.filter(k=>Object.hasOwn(row,k)).map(k=>[k,row[k]]))};
  const persist=vm.runInNewContext(code+"\npersistiereRohdokumenteWarteschlange",context);
  return {persist,rows,archive,calls,findings,request};
}
async function scenario(mode){
  if (mode === "hib") return pruefeHibFund();
  if (mode === "hib-text") return pruefeHibText();
  if (["archive-521", "archive-read-timeout", "canonical-521"].includes(mode)) return pruefeArchivTransport(mode);
  if (mode === "archive-lost-ack") {
    const { persist, calls } = attrappe(mode);
    const result = await persist(items);
    A.equal(result.ok, true);
    A.equal(result.transportOffen, 0);
    A.equal(result.artikelFehler.length, 0);
    A.deepEqual(Array.from(result.bestaetigteIds), [badId, goodId]);
    A.equal(calls.filter(([url, method]) => url === "/rest/v1/helmut_store?select=id,data" && method === "POST").length, 2);
    return;
  }
  const {persist,rows,archive,calls,findings}=attrappe(mode);
  const result=await persist(items);
  A.equal(result.ok,false);A.deepEqual(Array.from(result.bestaetigteIds),[goodId]);
  A.equal(result.artikelFehler.length,1);A.equal(result.artikelFehler[0].id,badId);
  A.match(result.artikelFehler[0].stand,/^[a-f0-9]{64}$/);A.equal(result.artikelFehler[0].grund,"quellenstand-nicht-bestaetigt");
  A.equal(result.quellenversionen.length,1);A.equal(result.quellenversionen[0].id,goodId);
  A.ok(archive.size>0);A.ok(calls.every(([url])=>!url.includes("main-auth")));
  if(mode==="findings-fk"){
    A.equal(result.fundstellenBestaetigt,true);
    A.deepEqual(findings.map(row=>row.raw_document_id),[goodId]);
    A.equal(rows.has(badId),false);
  }
  if(mode==="findings-write"){
    A.equal(result.fundstellenBestaetigt,false);A.equal(findings.length,0);
    const P=require("../lib/helmut/scalable-pipeline"),children=[];
    await A.rejects(P.HANDLER.source_fetch({id:"synthetischer-quellenjob",freshnessWindow:"2026-11-13T00Z",payload:{quelle:{id:"quelle-test"}}},{
      env:{HELMUT_SCALABLE_PIPELINE:"on"},now:()=>Date.parse("2026-11-13T04:00:00Z"),
      klassen:{belege:async()=>({erlaubt:true,slot:"synthetisch"}),gebeFrei:async()=>{}},
      hardeningConfig:()=>({enabled:false}),crawlAllSources:async()=>({rawItems:items,results:[{ok:true}]}),
      ladeRohdokumentStaende:async(ids,staende)=>[...archive.values()].map(r=>r.data)
        .filter(r=>ids.includes(r.dokument.id)&&staende[r.dokument.id]===r.quellenHash).map(r=>r.dokument),
      persistRohdokumente:async()=>result,enqueue:async job=>{children.push(job);return {verfuegbar:true,id:"synthetisches-kind",neu:true};}
    }),/fundstellen-persistenz-nicht-bestaetigt/);
    A.equal(children.length,2);A.equal(children.filter(job=>job.payload.artikelFehler).length,1);
  }
  if(mode==="batch"){
    const write=calls.findIndex(([url,method])=>url.includes("raw_documents")&&method==="POST");
    const next=calls[write+1];A.equal(next[1],"GET");A.match(next[0],/id=eq./);
  }
}
async function pruefeArchivTransport(mode) {
  const { persist, archive, findings, calls } = attrappe(mode);
  const P = req("./scalable-pipeline"), children = [];
  await A.rejects(P.HANDLER.source_fetch({ id: "synthetischer-quellenjob", freshnessWindow: "2026-11-13T00Z",
    payload: { quelle: { id: "quelle-test" } } }, {
    env: { HELMUT_SCALABLE_PIPELINE: "on" }, now: () => Date.parse("2026-11-13T04:00:00Z"),
    klassen: { belege: async () => ({ erlaubt: true, slot: "synthetisch" }), gebeFrei: async () => {} },
    hardeningConfig: () => ({ enabled: false }), crawlAllSources: async () => ({ rawItems: items, results: [{ ok: true }] }),
    ladeRohdokumentStaende: async (ids, staende) => [...archive.values()].map(r => r.data)
      .filter(r => ids.includes(r.dokument.id) && staende[r.dokument.id] === r.quellenHash).map(r => r.dokument),
    persistRohdokumente: persist, enqueue: async job => {
      children.push(job); return { verfuegbar: true, id: "synthetisches-kind", neu: true };
    }
  }), { message: "rohbestand-transport-nicht-bestaetigt" });
  A.equal(P.istEndgueltig("rohbestand-transport-nicht-bestaetigt"), false);
  if (mode === "canonical-521") {
    A.deepEqual(children, []);
    A.deepEqual(findings, []);
    return;
  }
  A.equal(children.length, 1);
  A.deepEqual(children[0].payload.dokumentIds, [goodId]);
  A.equal(children[0].payload.artikelFehler, undefined);
  A.deepEqual(findings.map(row => row.raw_document_id), [goodId]);
  const badArchiveReads = calls.filter(([url]) => url.startsWith("/rest/v1/helmut_store?id=eq.") && url.includes(badId.slice(3)));
  A.equal(badArchiveReads.length, mode === "archive-521" ? 2 : 1);
}
async function pruefeHibFund() {
  const { persist, rows, archive, request } = attrappe("hib");
  const D = req("./dedup"), R = req("./roh-quellenstaende"), P = req("./scalable-pipeline");
  const amtlich = { ...items[1], url: "https://www.bundestag.de/presse/hib/kurzmeldungen-1234",
    sourceId: "bundestag", sourceName: "Bundestag", sourceType: "bundestag", linkType: "direct", retrievalPathId: "rp-bundestag" };
  const suche = { ...amtlich, title: amtlich.title + " - Deutscher Bundestag", summary: null,
    sourceId: "general-hib", sourceName: "Deutscher Bundestag", retrievalPathId: "rp-general-hib", publishedAt: "2026-11-13T04:04:00Z" };
  const row = D.toRawDocumentRow(amtlich), originalHash = R.standHash(row), suchHash = R.standHash(D.toRawDocumentRow(suche));
  // Fundweg ist kein Inhalt: derselbe Artikel ueber einen anderen Abrufweg oder mit
  // anderer Prioritaet bleibt DERSELBE unveraenderliche Stand. Standen diese Metadaten
  // im Hash, galt die Meldung als neue Fassung und blockierte im fail-closed Konflikt
  // (Production 02.12.2026: 171 Analysen/Tag, 74 Prozent der Mehrfachversionen).
  A.equal(R.standHash(D.toRawDocumentRow({ ...amtlich, retrievalPathId: "rp-andere-fundstelle",
    sourcePriority: 12 })), originalHash);
  // Echte Inhaltsaenderung erzeugt weiterhin einen neuen Stand.
  A.notEqual(R.standHash(D.toRawDocumentRow({ ...amtlich, title: amtlich.title + " (Nachtrag)" })), originalHash);
  // Geaenderter Anzeigename bleibt merklich: er ist Attributionsmerkmal, kein Fundweg.
  A.notEqual(R.standHash(D.toRawDocumentRow({ ...amtlich, sourceName: "Anderer Anzeigename" })), originalHash);
  const now = () => Date.parse("2026-11-13T05:00:00Z");
  const jobs = new Map(), enqueues = [];
  const enqueue = async job => {
    enqueues.push(job);
    const neu = !jobs.has(job.idempotencyKey);
    if (neu) jobs.set(job.idempotencyKey, { id: "00000000-0000-4000-8000-" + String(jobs.size + 1).padStart(12, "0"),
      status: "wartend", finished_at: null, tenant_id: job.tenantId, job_type: job.jobType,
      idempotency_key: job.idempotencyKey, payload: structuredClone(job.payload) });
    return { verfuegbar: true, neu, id: jobs.get(job.idempotencyKey).id };
  };
  let abschlussLesungen = 0;
  const leseAbschluss = async (path, options) => {
    abschlussLesungen++;
    A.equal(options, undefined);
    const url = new URL(path, "https://local.invalid"), query = url.searchParams;
    A.equal(url.pathname, "/rest/v1/helmut_jobs");
    A.equal(query.get("job_type"), "eq.document_understanding");
    A.equal(query.get("tenant_id"), "is.null");
    const status = query.get("status");
    A(["eq.erledigt", "in.(wartend,laeuft)"].includes(status));
    const job = jobs.get(query.get("idempotency_key").slice(3));
    return (status === "eq.erledigt" ? job?.status === "erledigt"
      : ["wartend", "laeuft"].includes(job?.status)) ? [job] : [];
  };
  const aktuelleZeile = () => [rows.get(row.id)];
  const run = (input, lesen = request, ladeAktuell = aktuelleZeile, jobLeser = leseAbschluss) => P.HANDLER.source_fetch({
    id: "synthetische-quelle", freshnessWindow: "2026-11-13T00Z", payload: { art: "geteilt", quelle: { id: "fixture" } } }, {
    env: { HELMUT_SCALABLE_PIPELINE: "on" }, now, hardeningConfig: () => ({ enabled: false }),
    request: jobLeser, crawlAllSources: async () => ({ rawItems: [input].flat(), results: [{ ok: true, items: [input].flat() }] }),
    persistRohdokumente: persist, ladeRohdokumentStaende: (ids, hashes) => req("./storage").ladeRohdokumentStaende(ids, hashes, {
      ladeAktuell, request: lesen
    }), enqueue, klassen: { belege: async () => ({ erlaubt: true, slot: "synthetisch" }), gebeFrei: async () => {} }
  });
  const erster = await run(amtlich), key = enqueues[0].idempotencyKey, erledigt = jobs.get(key);
  erledigt.status = "erledigt"; erledigt.finished_at = new Date(now() - 1000).toISOString();
  Object.assign(erledigt.payload, { quellenRestDokumentIds: [], quellenAbschnitte: {} });
  enqueues.length = 0;
  const wieder = await run(suche);
  A(abschlussLesungen > 0, "Die Bindung muss einen bestätigten Job nachlesen");
  A.deepEqual(enqueues, []);
  A.notEqual(originalHash, suchHash);
  A.equal(erster.abrufErgebnis.analyse.length, 1);
  A.equal(erster.abrufErgebnis.analyse[0].stand, originalHash);
  A.deepEqual(wieder.abrufErgebnis.analyse, erster.abrufErgebnis.analyse);
  A.equal(wieder.teilfehler, undefined);
  A.equal(archive.size, 2);
  A.deepEqual(rows.get(row.id), row);
  jobs.delete(key);
  for (const status of [null, "wartend"]) {
    if (status) jobs.set(key, { ...erledigt, status });
    const offen = await run(suche);
    A.equal(offen.teilfehler, undefined);
    A.equal(offen.abrufErgebnis.analyse.length, 1);
    A.equal(offen.abrufErgebnis.analyse[0].stand, originalHash);
    A(enqueues.every(j => j.payload.artikelFehler === undefined));
  }
  enqueues.length = 0;
  const jobsVorDoppelbeobachtung = jobs.size;
  A.deepEqual((await run([suche, amtlich])).abrufErgebnis.analyse, erster.abrufErgebnis.analyse);
  A.deepEqual(enqueues.map(j => j.idempotencyKey), [key]);
  A.equal(jobs.size, jobsVorDoppelbeobachtung, "Doppelte Fundstellen erzeugen keinen zweiten Job");
  for (const abweichung of [{ tenant_id: "fremd" }, { status: "laeuft" }, { id: "falsch" },
    { idempotency_key: key + "falsch" }, { finished_at: null }, { payload: { ...erledigt.payload, quellenstaende: { [row.id]: suchHash } } },
    { payload: { ...erledigt.payload, quellenRestDokumentIds: [row.id] } }]) {
    await A.rejects(run(suche, request, aktuelleZeile, () => [{ ...erledigt, ...abweichung }]), /verstehen-nicht-eingereiht/);
  }
  await A.rejects(run(suche, request, aktuelleZeile, () => [erledigt, erledigt]), /verstehen-nicht-eingereiht/);
  // Regel-A-Verfeinerung: Seit 02.12.2026 haengt die Standidentitaet nicht mehr am Abrufweg.
  // Dadurch wird der hib-Konflikt (amtlicher Feed vs. textloser Indexfund) korrekt als
  // DIESELBE Meldung erkannt und die bereits belegte Fassung analysiert — kein fremder
  // Text, keine stille Ersetzung. Ein Zeitstempel ausserhalb des hib-Fensters bleibt
  // dagegen eine echte Abweichung und ehrlich terminal unversorgt.
  const mitText = await run({ ...suche, summary: items[1].summary });
  A.equal(mitText.teilfehler, undefined);
  A.equal((mitText.abrufErgebnis?.analyse || []).length, 1);
  const titelFall = await run({ ...suche, title: "Abweichende Meldung" });
  A.equal(titelFall.teilfehler, undefined, JSON.stringify({ titelFall: titelFall.grund }));
  A.equal((titelFall.abrufErgebnis?.analyse || []).length, 1);
  // Reiner Zeitstempel-Drift bei gleichem Inhalt ist Regel A: kein terminaler Fehlschlag.
  // Vorher verhinderte die instabile Identitaet (Abrufweg im Hash) den Konfliktbeleg und
  // erzeugte hier einen falschen Fehlschlag. Ob die belegte Fassung eingereiht wird,
  // haengt vom Tagesfenster ab; ein Eingangsfehler darf es nicht mehr sein.
  for (const item of [{ ...suche, publishedAt: "2026-11-13T06:00:00Z" }]) {
    const result = await run(item);
    A.equal(result.teilfehler, undefined, JSON.stringify({ publishedAt: item.publishedAt,
      analyse: (result.abrufErgebnis?.analyse || []).length, ok: result.ok, grund: result.grund }));
  }
  await A.rejects(run(suche, url => url.includes(originalHash) ? [] : request(url)), /verstehen-nicht-eingereiht/);
  await A.rejects(run(suche, request, () => [row, { ...row, title: "Anderer Artikel" }]), /verstehen-nicht-eingereiht/);
}
// Klasse E (05.12.2026): Ein textloser HIB-Index (general-hib) und die amtliche
// Bundestag-Beobachtung sind DERSELBE Artikel, unterscheiden sich aber in der
// internen Quellenkennung. Fehlender Text wird ergaenzt; die vorhandene Herkunft
// bleibt unveraendert, jede fremde Quellen-/Namensabweichung wird nicht gefuellt.
async function pruefeHibText() {
  const D = req("./dedup"), R = req("./roh-quellenstaende");
  const base = {
    title: "HIB Meldung 9999",
    url: "https://www.bundestag.de/presse/hib/kurzmeldungen-9999",
    sourceName: "Deutscher Bundestag", sourceType: "bundestag", linkType: "direct",
    publishedAt: "2026-12-04T13:37:52Z", retrievedAt: "2026-12-04T19:30:15Z",
    summary: "Ein amtlicher HIB-Text beschreibt einen konkreten Entwurf mit geplanter Beratung im Parlament und benennt die zustaendige Institution."
  };
  // Der amtliche Feed wurde real FRUEHER abgerufen als der spaetere Indexfund;
  // genau deshalb greift die Textnachfuellung, nicht die neuere-Fassung-Regel.
  const index = { ...base, sourceId: "general-hib", summary: null,
    retrievalPathId: "rp-general-hib", retrievedAt: "2026-12-04T19:30:15Z" };
  const amtlich = { ...base, sourceId: "bundestag", retrievalPathId: "rp-bundestag",
    retrievedAt: "2026-12-04T16:30:00Z" };
  const id = D.toRawDocumentRow(index).id, leer = R.standHash(D.toRawDocumentRow(index));
  A.equal(D.toRawDocumentRow(amtlich).id, id);
  {
    const { persist, rows, archive } = attrappe("hib-text");
    await persist([index]);
    A.equal(rows.get(id).summary, null);
    const lauf = await persist([amtlich]);
    A.ok(lauf.bestaetigteIds.includes(id));
    A.equal(rows.get(id).summary, base.summary);          // Text ergaenzt
    A.equal(rows.get(id).source_id, "general-hib");        // Herkunft unveraendert
    const gefuellt = R.standHash({ ...rows.get(id) });
    A.notEqual(gefuellt, leer);
    A.equal(lauf.quellenstaende[id], gefuellt);            // Stand fortgeschrieben
    A.ok(archive.has(`main-rohstand-${id.slice(3)}-${gefuellt}`));
  }
  {
    const { persist, rows } = attrappe("hib-text");
    await persist([index]);
    await persist([{ ...amtlich, sourceName: "Anderer Anzeigename" }]);
    A.equal(rows.get(id).summary, null);
    A.equal(rows.get(id).source_id, "general-hib");
  }
  {
    // Produktiv-reale Namensdifferenz: HIB-Index "Deutscher Bundestag" gegen
    // amtliche Beobachtung "Bundestag". Der Text wird ergaenzt, die vorhandene
    // Herkunft (source_id wie source_name) bleibt unveraendert.
    const { persist, rows } = attrappe("hib-text");
    await persist([index]);
    const amtlichName = { ...amtlich, sourceName: "Bundestag" };
    A.equal(D.toRawDocumentRow(amtlichName).id, id);
    const lauf = await persist([amtlichName]);
    A.equal(rows.get(id).summary, base.summary);
    A.equal(rows.get(id).source_id, "general-hib");
    A.equal(rows.get(id).source_name, "Deutscher Bundestag");
  }
  {
    // Auch der zweite belegte HIB-Indexname ("bundestag.de") wird gefuellt.
    const { persist, rows } = attrappe("hib-text");
    await persist([{ ...index, sourceName: "bundestag.de" }]);
    await persist([{ ...amtlich, sourceName: "Bundestag" }]);
    A.equal(rows.get(id).summary, base.summary);
    A.equal(rows.get(id).source_name, "bundestag.de");
  }
  {
    const { persist, rows } = attrappe("hib-text");
    await persist([index]);
    await persist([{ ...amtlich, sourceId: "process-hib-arbeit-soziales" }]);
    A.equal(rows.get(id).summary, null);
  }
  {
    const { persist, rows } = attrappe("hib-text");
    const vorhanden = "Ein bereits belegter amtlicher Text beschreibt denselben Entwurf ausfuehrlich und bleibt bei einer spaeteren Textbeobachtung unveraendert erhalten.";
    await persist([{ ...index, summary: vorhanden }]);
    A.equal(rows.get(id).summary, vorhanden);
    await persist([{ ...amtlich, summary: base.summary }]);
    A.equal(rows.get(id).summary, vorhanden);
  }
}
(async()=>{
  const only=process.argv.find(arg=>arg.startsWith("--only="))?.slice(7);let n=0;
  for(const [mode,name] of [["archive","einzelner Archivfehler erhaelt folgenden brauchbaren Artikel"],
    ["archive-521","HTTP 521 beim Archivieren startet keinen terminalen Artikeleingangsfehler"],
    ["archive-read-timeout","Timeout beim Archivlesen startet keinen terminalen Artikeleingangsfehler"],
    ["canonical-521","Kanonischer Leseausfall bleibt ein Transportfehler ohne Providertext in der Queue"],
    ["archive-lost-ack","Verlorene Archivantwort mit bestaetigtem Stand erzeugt keinen zweiten Schreibversuch"],
    ["batch","ungueltige Batchzeile wird nach Lesebestaetigung isoliert"],
    ["missing","ein fehlender Rohdatensatz blockiert bestaetigte Nachbarn nicht"],
    ["findings-fk","abgewiesene Rohzeile verwirft Fundstellen guter Nachbarn nicht"],
    ["findings-write","echter Fundstellenfehler behaelt Kinder, beendet Quelle aber nicht erfolgreich"],
    ["hib","textloser hib-Indexfund belegt denselben amtlichen Job mit seinem eigenen Archivhash"],
    ["hib-text","textloser HIB-Index erhaelt amtlichen Text ohne Herkunftswechsel"]]){
    if(only&&only!==mode)continue;await scenario(mode);console.log("PASS "+name);n++;
  }
  console.log(`${n}/${n} gezielte Rohartikelpruefungen bestanden.`);
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
