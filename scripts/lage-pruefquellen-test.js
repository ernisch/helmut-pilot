"use strict";
const A=require("node:assert/strict"), Q=require("../lib/helmut/lage-textqualitaet");
const docs=[{vorgang_id:"vg-a",quellenbelege:[
  {quelle_id:"q-a",titel:"Ein Vorschlag",auszug:"Der Vorschlag ist noch nicht beschlossen.",
    quelle:"Amtliche Quelle",url:"https://example.org/a",veroeffentlichtAm:"2026-09-26T01:00:00Z",
    dokumentangaben:{drucksache:"21/1234"}},
  {quelle_id:"q-fremd",titel:"Ein anderer Vorgang",auszug:"Darf den ersten Absatz nicht heilen."}]},
  {vorgang_id:"vg-b",quellenbelege:[{quelle_id:"q-b",titel:"Zweiter Sachverhalt",auszug:"Eine andere Position."}]},
  {vorgang_id:"vg-c",quellenbelege:[{quelle_id:"q-c",titel:"Nicht gewaehlt"}]}];
const paragraphs=[{text:"Eine erste Aussage",quelle_id:"q-a",vorgang_ids:["vg-a"]},
  {text:"Eine zweite Aussage",quelle_id:"q-b",vorgang_ids:["vg-b"]},
  {text:"Weitere Aussage zur ersten Quelle",quelle_id:"q-a",vorgang_ids:["vg-a"]}];
const before=structuredClone({docs,paragraphs});
const result=Q.pruefQuellen(paragraphs,docs);
A.deepEqual(result,[{...docs[0],quellenbelege:[docs[0].quellenbelege[0]]},docs[1]]);
A.deepEqual({docs,paragraphs},before);
console.log("PASS ausgewaehlte Originalbelege vollstaendig, unbeteiligte entfernt, keine Mutation");
for(const [p,v] of [
  [[{...paragraphs[0],quelle_id:"q-fehlt"}],docs],
  [[{...paragraphs[0],vorgang_ids:["vg-b"]}],docs],
  [[{...paragraphs[0],vorgang_ids:["vg-a","vg-b"]}],docs],
  [[{...paragraphs[0],quelle_id:undefined}],docs],
  [[paragraphs[0]],[...docs,structuredClone(docs[0])]],
  [[paragraphs[0]],[...docs,{vorgang_id:"vg-falsch",quellenbelege:[docs[0].quellenbelege[0]]}]],
  [null,docs],[paragraphs,null]
]) A.throws(()=>Q.pruefQuellen(p,v),/nicht-eindeutig/);
console.log("PASS fremde, fehlende und mehrdeutige Referenzen stoppen vor dem Pruefmodell");
const profile={committees:["Gesundheit"],deputyCommittees:["Finanzen"],focusTopics:["Pflege"],
  location:"Privatmarker Ort", regionalInterests:["Privatmarker Interesse"], regionalTopics:["Privatmarker Region"],
  reportingTopics:["Pflegeversicherung", "Privatmarker Fachthema", "privat@example.invalid"]};
const prompt=Q.prompt(paragraphs,docs,profile);
const fields=Object.fromEntries(prompt.split("\n").filter(x=>/^(MANDAT|QUELLEN|ABSAETZE): /.test(x))
  .map(x=>[x.slice(0,x.indexOf(":")),JSON.parse(x.slice(x.indexOf(":")+2))]));
A.deepEqual(fields.QUELLEN,result);A.deepEqual(fields.ABSAETZE,paragraphs);
A.deepEqual(fields.MANDAT,Q.externerMandatskontext(profile));
A.deepEqual(fields.MANDAT.fachaufgaben,["Pflegeversicherung"]);
A(fields.MANDAT.schwerpunkte.includes("Pflegeversicherung"));
A(!/Privatmarker|example\.invalid/.test(prompt));
A(prompt.includes("genau ein Urteil fuer jedes Paar"));A(prompt.includes(Q.ZEITREGEL));
A.deepEqual(Q.pruefQuellen([],[]),[]);
console.log("PASS gesamtes Mandat, alle Absaetze und Paar-/Zeitpruefung bleiben erhalten");

// Vollsynthetischer Gegenfall zum Morgen27.11.: Der bestehende DIP-Eingang
// schreibt Metadatenlabels in summary; diese duerfen kein Dokumentauszug werden.
const L=require("../lib/helmut/lage-quellenbeleg"),DIP=require("../lib/helmut/dip-quellfelder");
const ai=require("../lib/helmut/ai"),C=require("../lib/helmut/lage-verarbeitungsbeleg");
const wiederaufnahme = { paragraphs: paragraphs.slice(0, 2).map(p => ({
  ...p, auswahlbegruendung: "Interne Klausur ist im Profil hinterlegt.",
  mandatsbezug: { feld: "schwerpunkt", wert: "Interne Klausur" }
})) };
A.throws(() => ai.prepareLageReviewInput(wiederaufnahme, docs, {focusTopics:["Interne Klausur", "Pflege"]}),
  error => error.grund === "ai-text-profile-reference");
console.log("PASS privater Profilwert aus gespeichertem Entwurf stoppt vor Modellreview");

const now=new Date("2026-11-27T05:45:00Z");
function dipDoc(urheber,ressort=null){
  const doc={id:"rd-"+"a".repeat(64),title:"Beratungsangebote in Gemeinden",summary:"",
    url:"https://dserver.bundestag.de/btd/21/099/2109900.pdf",source_id:"dip",
    source_name:"DIP Bundestag",published_at:"2026-11-25T00:00:00.000Z",document_type:"Kleine Anfrage"};
  doc.dip_quellfelder=DIP.neu({titel:doc.title,datum:"2026-11-25",drucksachetyp:"Kleine Anfrage",
    dokumentart:"Drucksache",urheber,ressort},{...doc,id:"990001"});
  A(doc.dip_quellfelder);
  doc.summary=[(urheber||[]).map(u=>u.titel||u.bezeichnung).join(", "),
    (ressort||[]).map(r=>r.titel).join(", ")].filter(Boolean).join(" · ");
  return doc;
}
const entry={id:"ko-metadaten",vorgang_id:"vg-metadaten"};
const eingabe=d=>L.baueEingabe([entry],{[entry.vorgang_id]:[d]},now);
for(const flag of [false,null,true]){
  const d=dipDoc([{titel:"Fraktion Beispiel",einbringer:flag,rolle:null}],
    [{titel:"Ministerium Beispiel",federfuehrend:false}]);
  const original=structuredClone(d),q=eingabe(d)[0].quellenbelege[0];
  A.equal(q.auszug,"");
  A.equal(q.dokumentangaben.urheberLautDIP[0].einbringer,flag);
  A.equal(q.dokumentangaben.ressortLautDIP[0].federfuehrend,false);
  A.equal(q.dokumentangaben.dokumenttyp,"Kleine Anfrage");
  A.deepEqual(d,original);
}
const d=dipDoc([{titel:"Fraktion Beispiel",einbringer:false,rolle:null}]);
const genuine="Die Anfrage behandelt die Finanzierung kommunaler Beratungsstellen.";
A.equal(eingabe({...d,summary:genuine})[0].quellenbelege[0].auszug,genuine);
// Andere Quellen und echte Aussagen verlieren keinen Text, auch bei gleichen Labels.
const medium={...d,source_id:"medium",dip_quellfelder:undefined};
A.equal(eingabe(medium)[0].quellenbelege[0].auszug,medium.summary);
console.log("PASS DIP-Metadaten bleiben typisiert; echte Auszuege und Fremdquellen bleiben erhalten");

(async()=>{
  const sources=eingabe(d);
  sources.push({vorgang_id:"vg-bau",quellenbelege:[{quelle_id:"q-bau",
    titel:"Verband fordert Ausbau kommunaler Beratungsstellen",auszug:"",quelle:"Beispielmedium",
    url:"https://example.org/beratungsstellen",veroeffentlichtAm:"2026-11-25T10:00:00Z"}]});
  const profile={id:"synthetisch-metadaten",focusTopics:["Beratung"]};
  const paragraphs=sources.map((v,i)=>({vorgang_ids:[v.vorgang_id],quelle_id:v.quellenbelege[0].quelle_id,
    mandatsbezug:{feld:"schwerpunkt",wert:"Beratung"},auswahlbegruendung:"Beratung: kommunale Beratungsangebote.",
    text:i===0?"Die Fraktion Beispiel legte eine Anfrage zu Beratungsangeboten vor.":
      "Beispielmedium berichtet, dass ein Verband den Ausbau kommunaler Beratungsstellen fordert."}));
  const review={pruefungen:paragraphs.map((p,absatz)=>({absatz,quelle_id:p.quelle_id,belegfeld:"titel",
    vollstaendig_belegt:false,themenrein:true,profilbezug:true,textart:"konkreter_sachverhalt",
    pruefbegruendung:absatz===0?"Metadatenlabel belegt kein Vorlegen.":"Auszug fehlt.",
    mandatsbegruendung:"Beratung: Thema der kommunalen Beratungsangebote."})),
    vergleiche:[{erster_absatz:0,zweiter_absatz:1,eigenstaendige_sachverhalte:true,
      pruefbegruendung:"Anfrage und Forderung sind verschiedene Sachverhalte."}]};
  const generator=ai.buildLageBriefingPrompt(sources,profile,{briefingDatum:now.toISOString()});
  const generatedSource=JSON.parse(generator.split("\n").find(l=>l.startsWith("[vg-metadaten] ")).slice("[vg-metadaten] ".length));
  const reviewer=JSON.parse(Q.prompt(paragraphs,sources,profile).split("\n").find(l=>l.startsWith("QUELLEN: ")).slice(9));
  A.deepEqual(generatedSource.quellenbelege[0],reviewer[0].quellenbelege[0]);
  A.equal(generatedSource.quellenbelege[0].auszug,"");
  A(generator.includes(Q.QUELLENFELD_REGEL));A(Q.prompt(paragraphs,sources,profile).includes(Q.QUELLENFELD_REGEL));

  // Reale Phasenverwaltung mit rein lokalem Speicher: ein bestaetigt negatives
  // Review wird beim Folgetermin wieder geprueft, niemals neu bezahlt oder geheilt.
  const rows=new Map(),args={userId:profile.id,tag:"2026-11-27",eingabe:{quellen:L.hashEingabe(sources)},now};
  let writes=0;
  const storage={assertTenant:()=>{},getLageVerarbeitungsbeleg:async(_,id)=>structuredClone(rows.get(id)||null),
    insertLageVerarbeitungsbeleg:async row=>{writes++;if(!rows.has(row.id))rows.set(row.id,structuredClone(row));}};
  const first=await C.begin(args,storage);
  await first.onDraft({paragraphs});await first.beforeReview();await first.onReview(review);
  const originalRows=structuredClone([...rows]);
  for(let i=0;i<2;i++){
    const receipt=await C.begin(args,storage);
    await A.rejects(ai.generateLageBriefing(sources,profile,{politicianId:profile.id,
      gespeicherterEntwurf:receipt.entwurf,gespeichertePruefung:receipt.pruefung}),
      e=>e.code==="LAGE_AI_FAILURE"&&e.diagnose.fehler.includes("aussage-unbelegt")
        &&ai.lageAblehnungsphase(e)==="pruefung");
    const unbelegt={paragraphs:paragraphs.map((p,j)=>j===0
      ? {...p,text:"Heute findet die Beratung statt."}:p)};
    await A.rejects(ai.generateLageBriefing(sources,profile,{politicianId:profile.id,
      gespeicherterEntwurf:unbelegt,gespeichertePruefung:receipt.pruefung,
      beforeReview:()=>A.fail("Abgewiesener Entwurf darf keinen Reviewstart auslösen")}),
      e=>ai.lageAblehnungsphase(e)==="entwurf");
  }
  A.equal(ai.lageAblehnungsphase({code:"LAGE_AI_FAILURE",grund:"ai-text-source-support"}),undefined);
  A.equal(writes,4);A.deepEqual([...rows],originalRows);
  // Konkreter attribuierter Titel braucht weiterhin ein positives unabhaengiges
  // Review; dessen negative Antwort darf nicht automatisch umgewertet werden.
  const titleParagraph=paragraphs[1],titleSources=[sources[1]];
  const positive={pruefungen:[{...review.pruefungen[1],absatz:0,vollstaendig_belegt:true,
    pruefbegruendung:"Der konkrete Titel belegt die zugeschriebene Forderung."}],vergleiche:[]};
  A.equal(Q.pruefe([titleParagraph],titleSources,positive,profile).ok,true);
  A.equal(Q.pruefe([titleParagraph],titleSources,{...positive,
    pruefungen:[{...positive.pruefungen[0],vollstaendig_belegt:false}]},profile).ok,false);
  console.log("PASS gleiche belegte Generator-/Pruefquellen; negative Phasen bleiben unveraendert gesperrt; konkreter Titel bleibt mit positivem Review nutzbar");

  const texte = [
    "Der Verband fordert den Ausbau kommunaler Beratungsstellen.",
    "Der Ausschuss berät über die Finanzierung bestehender Angebote.",
    "Die Fachkonferenz findet am 19. Dezember 2026 statt."
  ];
  const belege = texte.map((auszug, index) => ({ vorgang_id: `vg-datum-${index}`, quellenbelege: [{
    quelle_id: `q-datum-${index}`, titel: "Kommunale Beratung", auszug,
    url: `https://example.org/beratung-${index}`, veroeffentlichtAm: "2026-12-18T10:00:00Z"
  }] }));
  const entwurf = { paragraphs: belege.map((v, index) => ({ vorgang_ids: [v.vorgang_id],
    quelle_id: v.quellenbelege[0].quelle_id, mandatsbezug: { feld: "schwerpunkt", wert: "Beratung" },
    auswahlbegruendung: "Beratung: kommunale Angebote und ihre Finanzierung.",
    text: index === 2 ? texte[index].replace("19.", "22.") : texte[index]
  })) };
  const original = structuredClone(entwurf);
  const ablehnung = e => ai.lageAblehnungsphase(e) === "entwurf";
  A.throws(() => ai.prepareLageReviewInput(entwurf, belege, profile), ablehnung);
  const vorbereitet = ai.prepareLageReviewInput(entwurf, belege, profile, { regulaererEntwurf: true });
  A.equal(vorbereitet.datumZurueckgehalten, true);
  A.deepEqual(vorbereitet.paragraphs.map(p => p.text), texte.slice(0, 2));
  A(!vorbereitet.prompt.includes("q-datum-2"));
  A.deepEqual(entwurf, original);
  A.throws(() => ai.prepareLageReviewInput({ paragraphs: entwurf.paragraphs.slice(1) }, belege, profile,
    { regulaererEntwurf: true }), ablehnung);
  const urteil = { pruefungen: vorbereitet.paragraphs.map((p, absatz) => ({ ...review.pruefungen[absatz],
    quelle_id: p.quelle_id, belegfeld: "auszug", vollstaendig_belegt: true,
    pruefbegruendung: "Die konkrete Handlung steht im Originalauszug."
  })), vergleiche: review.vergleiche };
  const nachweis = { regulaererEntwurf: true, gespeicherterEntwurf: entwurf, gespeichertePruefung: urteil };
  const freigegeben = await ai.generateLageBriefing(belege, profile, nachweis);
  A.deepEqual(freigegeben.paragraphs.map(p => p.text), texte.slice(0, 2));
  A.equal(freigegeben.qualitaet.teilstand, undefined);
  A.equal(freigegeben.qualitaet.datumZurueckgehalten, 1);
  const negativ = structuredClone(urteil);
  negativ.pruefungen[1].vollstaendig_belegt = false;
  await A.rejects(ai.generateLageBriefing(belege, profile, { ...nachweis, gespeichertePruefung: negativ }),
    error => ai.lageAblehnungsphase(error) === "pruefung");
  A.deepEqual(entwurf, original);
  // Fall vom 22.12.2026: drei datumsfreie Absätze, genau einer im Quellenabgleich unbelegt.
  const dreiBelege = structuredClone(belege), dreiEntwurf = structuredClone(entwurf);
  dreiEntwurf.paragraphs[2].text = texte[2];
  const drei = ai.prepareLageReviewInput(dreiEntwurf, dreiBelege, profile, { regulaererEntwurf: true });
  A.equal(drei.paragraphs.length, 3); A.equal(drei.datumZurueckgehalten, false); A.equal(drei.absatzZurueckgehalten, false);
  const paar = (a, b, ok = true) => ({ ...review.vergleiche[0], erster_absatz: a, zweiter_absatz: b, eigenstaendige_sachverhalte: ok });
  const dreiUrteil = { pruefungen: drei.paragraphs.map((p, absatz) => ({ ...urteil.pruefungen[0], absatz, quelle_id: p.quelle_id,
    vollstaendig_belegt: absatz !== 1 })), vergleiche: [paar(0, 1), paar(0, 2), paar(1, 2)] };
  const lauf = (gespeichertePruefung, mehr = {}) => ai.generateLageBriefing(dreiBelege, profile,
    { regulaererEntwurf: true, gespeicherterEntwurf: dreiEntwurf, gespeichertePruefung, ...mehr });
  const vorher = JSON.stringify([dreiEntwurf, dreiUrteil]);
  const teil = await lauf(dreiUrteil);
  A.deepEqual(teil.paragraphs.map(p => p.text), [texte[0], texte[2]]);
  A.equal(teil.qualitaet.absatzZurueckgehalten, 1); A(!Object.hasOwn(teil.qualitaet, "datumZurueckgehalten"));
  A.equal(teil.qualitaet.absaetze, 2); A.equal(teil.qualitaet.geprueftePaare, 1);
  A.equal(JSON.stringify([dreiEntwurf, dreiUrteil]), vorher, "Entwurf und negatives Urteil bleiben unverändert");
  const gesperrt = e => ai.lageAblehnungsphase(e) === "pruefung";
  await A.rejects(lauf(dreiUrteil, { regulaererEntwurf: false }), gesperrt);
  for (const aendere of [
    u => { u.pruefungen[0].vollstaendig_belegt = false; }, // zweiter unbelegter Absatz
    u => { u.pruefungen[1].profilbezug = false; }, // weiterer Mangel am selben Absatz
    u => { u.pruefungen[2].themenrein = false; },
    u => { u.vergleiche[1].eigenstaendige_sachverhalte = false; }, // Wiederholung unter den übrigen
    u => { u.vergleiche.pop(); }, u => { u.vergleiche[1] = paar(0, 1); }
  ]) { const u = structuredClone(dreiUrteil); aendere(u); await A.rejects(lauf(u), gesperrt); }
  // Ein erfundenes Sachdetail ohne Datum: derselbe Schutz schon vor dem bezahlten Abgleich.
  const detail = structuredClone(dreiEntwurf);
  detail.paragraphs[1].text = "Der Bundesrat hat das Gesetz zur Finanzierung bestehender Angebote beschlossen.";
  const ohneDetail = ai.prepareLageReviewInput(detail, dreiBelege, profile, { regulaererEntwurf: true });
  A.equal(ohneDetail.absatzZurueckgehalten, true); A.equal(ohneDetail.datumZurueckgehalten, false);
  A(!ohneDetail.prompt.includes("q-datum-1"));
  const { zurueckhaltung, gespeicherterTextGueltig, hashEingabe, VERSION: QV } = require("../lib/helmut/lage-quellenbeleg");
  const ablage = q => ({ paragraphs: teil.paragraphs, quellen: dreiBelege, quellenHash: hashEingabe(dreiBelege),
    quellenVersion: QV, koSetHash: "a".repeat(32), qualitaet: q, generatedAt: "2026-12-18T12:00:00Z" });
  A.deepEqual(zurueckhaltung(teil.qualitaet), ["absatzZurueckgehalten"]);
  A.equal(gespeicherterTextGueltig(ablage(teil.qualitaet), { datumsteilstand: true }), true);
  A.equal(gespeicherterTextGueltig(ablage(teil.qualitaet)), false, "Teilstand zählt nie als Volltext");
  for (const q of [{ absatzZurueckgehalten: 2 }, { datumZurueckgehalten: 1 }, { geprueftePaare: 3 }])
    A.equal(gespeicherterTextGueltig(ablage({ ...teil.qualitaet, ...q }), { datumsteilstand: true }), false);
  console.log("PASS genau ein unbelegter Absatz bleibt zurück; jeder weitere Mangel sperrt weiterhin die ganze Lage");
  console.log("PASS unbelegtes Datum bleibt im Original; zwei unveränderte Absätze brauchen ein positives gemeinsames Review");
})().catch(e=>{console.error(e);process.exitCode=1;});
