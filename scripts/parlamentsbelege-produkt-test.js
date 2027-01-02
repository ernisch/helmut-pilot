"use strict";
// Deklarierte technische Fiktionen; echte Aufrufer/Parser, nur Speicher ersetzt.
// Keine amtlichen Neuabrufe, Rechtsfreigabe, Production- oder Modellaufrufe.
const A=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const E=require("../lib/helmut/quellen-bundestag-termine"),T=require("../lib/helmut/parlamentsbelege-produkt");
const S=require("../lib/helmut/storage"),DIP=require("../lib/helmut/dip"),D=require("../lib/helmut/dedup"),Scheduler=require("../lib/helmut/scheduler");
const H=require("../lib/helmut/quellen-hinweis"),C=require("../lib/helmut/briefingContract"),R=require("../lib/helmut/radarState"),L=require("../lib/helmut/lage");
const now=()=>Date.parse("2026-11-17T12:00:00Z"),q=E.QUELLEN[1],copy=structuredClone;
const profile={id:"synthetisches-mandat",parliamentType:"Bundestag",committees:["Ausschuss für Wirtschaft und Energie"]};
const WOCHENMELDUNG_URL = "https://www.landtag.brandenburg.de/de/meldungen/termine_des_landtages_brandenburg_in_der_zeit_vom_2._bis_9._oktober_2026/50253";
const WOCHENMELDUNG_DATEI = path.join(__dirname, "fixtures", "brandenburg-landtag-termine-50253-20261002.html");
const WOCHENMELDUNG_TITEL = "Termine des Landtages Brandenburg in der Zeit vom 2. bis 9. Oktober 2026";
const FRIST_TERMIN_URL = "https://www.landtag.brandenburg.de/de/termine/sitzung_des_ausschusses_fuer_wissenschaft_forschung_und_kultur/45272";
const FRIST_DRUCKSACHE_URL = "https://www.parlamentsdokumentation.brandenburg.de/starweb/LBB/ELVIS/parladoku/w8/drs/ab_2600/2624.pdf";
const BESCHLUSS_URL = "https://www.landtag.brandenburg.de/de/parlament/plenum_und_gesetze/beschlossene_gesetze/beschlossene_gesetze_der_8._wahlperiode/39257?skip=12";
const BESCHLUSS_ZWEITE_DRUCKSACHE_URL = "https://www.parlamentsdokumentation.brandenburg.de/starweb/LBB/ELVIS/parladoku/w8/drs/ab_2900/2983.pdf";

function beschlussFixtureHtml({ mitBeschluss = true, drucksacheUrl = FRIST_DRUCKSACHE_URL, seite = 2 } = {}) {
  const canonical = BESCHLUSS_URL.split("?")[0];
  return `<!doctype html><html lang="de"><head><link rel="canonical" href="${canonical}"></head>
    <body><main class="col-lg"><h1>Beschlossene Gesetze der 8. Wahlperiode</h1>
    <div class="table-responsive my-4"><table><thead><tr><th><abbr>lfd. Nr.</abbr></th><th>Gesetz</th></tr></thead><tbody>
      <tr><td>30</td><td><strong>Synthetisches Testgesetz</strong><br>
      <span class="icon-calendar d-block my-1">Verkündung: 22.06.2026 | Ausfertigung: 22.06.2026 | ${mitBeschluss ? "Beschluss: 17.06.2026" : ""}</span>
      <span class="icon-quiz d-block my-1">Gesetz- und Verordnungsblatt: I/2026/Nr. 19</span>
      <a class="download parldoc" href="${drucksacheUrl}">8/2624</a>
      <a class="download parldoc" href="${BESCHLUSS_ZWEITE_DRUCKSACHE_URL}">8/2983</a></td></tr>
    </tbody></table></div>
    <nav class="pagination-wrapper" aria-label="In den Ergebnissen blättern"><ul class="pagination">
    <li class="page-item active" aria-current="page"><a class="page-link" href="#">${seite}</a></li>
    </ul></nav>
    </main></body></html>`;
}

function brandenburgBeschlussAusFixture({ abgerufenAm = "2026-06-22T10:00:00.000Z",
  mitBeschluss = true, url = BESCHLUSS_URL } = {}) {
  const { beschlussRohdokument } = require("../lib/helmut/brandenburg-landtag-beschlussstand");
  const seite = Number(new URL(url).searchParams.get("skip") || 0) / 12 + 1;
  return D.toRawDocumentRow(beschlussRohdokument({
    url, html: beschlussFixtureHtml({ mitBeschluss, seite }), abgerufenAm
  }));
}

function fristFixtureHtml({ mitBitte = true, fristtag = "05.06.2026" } = {}) {
  const url = FRIST_TERMIN_URL;
  const position = mitBitte ? `<p>(Um Einreichung von Änderungsanträgen wird bis zum ${fristtag} gebeten.)</p>` : "";
  return `<!doctype html><html lang="de"><head><link rel="canonical" href="${url}"></head>
    <body><main class="col-lg"><h6>Tagesordnung</h6><h6>Entwurf der Tagesordnung</h6>
    <p><strong>3. Synthetischer Vorgang</strong><br />Gesetzentwurf – Drucksache <a href="${FRIST_DRUCKSACHE_URL}">8/2624</a></p>
    ${position}<h6>Beschreibung</h6></main></body></html>`;
}

function brandenburgVorgangsfristAusFixture({ abgerufenAm = "2026-06-02T10:00:00.000Z", ...inhalt } = {}) {
  const { fristRohdokument } = require("../lib/helmut/brandenburg-landtag-vorgangsfrist");
  return D.toRawDocumentRow(fristRohdokument({ url: FRIST_TERMIN_URL, html: fristFixtureHtml(inhalt), abgerufenAm }));
}

function brandenburgStandAusOriginal(html = fs.readFileSync(WOCHENMELDUNG_DATEI, "utf8"), zeit = "12:57:00") {
  const url = WOCHENMELDUNG_URL, title = WOCHENMELDUNG_TITEL;
  const itemLink = "https://www.landtag.brandenburg.de/sixcms/detail.php?id=brandenburg_01.c.50253.de";
  const doc = { url, canonical_url:url, title, source_id:"bb-landesparlament", source_type:"parliament",
    source_name:"Landtag Brandenburg" };
  const item = { nummer:"50253", titel:title, link:itemLink, guid:itemLink, author:"brandenburg_01.c.50253.de (50253)",
    publikationstag:"2026-10-02", pubDate:`Fri, 02 Oct 2026 ${zeit} +0200` };
  const befund = require("../lib/helmut/brandenburg-landtag-presseartikelstand")
    .standAusRssItem(doc, item, { url, finalUrl:url, http:200, html });
  A.equal(befund.ok, true, befund.reason);
  return D.toRawDocumentRow(befund.row);
}

function berlinStandAusOriginal() {
  const P = require("../lib/helmut/quellenarchitektur/pardok-parser");
  const K = require("../lib/helmut/quellenarchitektur/pardok-dokumentklassen");
  const xml = fs.readFileSync(path.join(__dirname, "fixtures", "landesmodule-20261106", "berlin-wp20.xml"), "utf8");
  const { documents } = P.parsePardokDocumentsFromString(xml, { land:"berlin" });
  return documents.map(d => D.toRawDocumentRow(K.zuRohdokument(d, { sourceId:"be-landtag-pardok-wp20",
    sourceName:"Abgeordnetenhaus Berlin" })));
}
const original={id:"99008119",titel:"Synthetischer Testgegenstand",datum:"2026-11-10",drucksachetyp:"Antrag",dokumentart:"Drucksache",wahlperiode:21,
  fundstelle:{pdf_url:"https://dserver.bundestag.de/btd/21/081/2108119.pdf"},
  vorgangsbezug:[{id:"99988119",titel:"Synthetischer Testgegenstand",vorgangstyp:"Antrag"}]};
const doc=()=>D.toRawDocumentRow(Scheduler.dipDocToRawItem(DIP.normalizeDrucksache(original)));
const text=`Mitteilung\nBerlin, den 5. November 2026\nDie Tagesordnung der 59. Sitzung des Ausschusses
Mittwoch, dem 11. November 2026, 10:30 Uhr\nTagesordnungspunkt 1\nSynthetischer Testgegenstand
BT-Drucksache 21/8119\nVoten angefordert für den: 11.11.2026`;
const pd=()=>E.tagesordnung(q,{url:"https://www.bundestag.de/resource/blob/999999/fixture.pdf",listedDay:"2026-11-06",listedMeeting:"59",revision:0,visibility:"nichtoeffentlich"},Buffer.from("%PDF-deklarierte-Fiktion"),[text]);
const stand=()=>E.baueStand(q,[pd()],new Date(now()).toISOString(),"a".repeat(64));
const katalog=(qs=[q])=>({
  retrievalPaths:qs.map(s=>({id:s.retrievalPathId,legacy_source_id:s.id,publisher_id:"publisher-bundestag.de",
    url:s.url,method:s.crawlMethod,status:"needs_review",activation_mode:"auto"})),
  packages:[...new Set(qs.map(s=>s.packageId))].map(id=>({id,status:"active"})),
  packagePaths:qs.map(s=>({package_id:s.packageId,retrieval_path_id:s.retrievalPathId}))
});
const seedPath=require.resolve("../lib/helmut/quellenarchitektur/seeds/fach-parteiquellen");
const seed=require(seedPath),savedSeed=require.cache[seedPath].exports;
const ohneFreigabe={...seed,BUNDESTAG_TERMINE_NUTZUNGSBELEGE:[]};
const approval={id:q.id,url:q.url,rightsReviewRequired:false,usagePolicy:{scope:"structured_parliamentary_facts",commercialUseApproved:true,
  fullTextAllowed:false,imagesAllowed:false,aiTrainingAllowed:false,evidenceUrls:["https://example.test/deklarierter-testbeleg"]}};
let stored,calls,passed=0,browserHtml="",landesBrowserHtml="",fraktionsBrowserHtml="";
const request=async(endpoint,opts={})=>{
  A(!opts.method||opts.method==="GET","Produktlesen bleibt GET");calls.push(endpoint);
  const u=new URL(endpoint,"https://offline.invalid");
  if (u.pathname === "/rest/v1/retrieval_paths") {
    A(u.searchParams.get("id").includes(q.retrievalPathId));
    A(u.searchParams.get("select").endsWith("package_paths(package_id,source_packages(id,status))"));
    const { retrievalPaths: [pfad], packages: [paket] } = katalog();
    return [{ ...pfad, package_paths: [{ package_id: paket.id, source_packages: paket }] }];
  }
  if (u.pathname === "/rest/v1/rpc/helmut_dip_juengste_staende") return [];
  A.equal(u.pathname,"/rest/v1/rpc/helmut_bt_juengste_terminstaende");
  A.equal(u.searchParams.get("p_store_id"), "offline");
  A.equal(u.searchParams.get("p_quellen"), `{${q.id}}`);
  return stored.map((r, i) => ({ ...copy(r), source_id: q.id, rang: i + 1 }));
};
const deps=()=>({request,katalog,storeId:"offline",now});
const row=s=>({id:`offline-bt-terminstand-${s.belegHash}`,data:s});
async function test(name,run){stored=[row(stand())];calls=[];await run();passed++;console.log("PASS "+name);}
function client(){
  const root=path.resolve(__dirname,".."),source=fs.readFileSync(path.join(__dirname,"parlamentsdaten-quellen-ui-test.js"),"utf8");
  const code=source.slice(source.indexOf("function loadClient()"),source.indexOf("\nconst api = loadClient();"))
    .replace("{ renderSourceNotice,","{ renderParlamentsKontext,renderParlamentsOriginale,renderDipBeratungsstand,renderUiBriefingHero,renderSourceNotice,");
  return vm.runInNewContext(code+"\nloadClient()",{root,fs,vm,assert:A,console,path,URL,URLSearchParams,Intl,Date});
}
async function normaleAppAusgabe(briefing, { suche = "", storage = S, zeit = now(), mandat = profile } = {}) {
  // Der wirkliche HTTP-Leseeinstieg, gespeicherter Pakettransport ersetzt.
  // Die bestehenden Paket-/Quittungspruefungen werden dadurch nicht neu abgenommen.
  const src=fs.readFileSync(path.join(__dirname,"..","server.js"),"utf8"),start=src.indexOf("async function latestBriefingPayload("),end=src.indexOf("\n// opts.slot",start);
  A(start>0&&end>start);
  const fn=vm.runInNewContext(src.slice(start,end)+"\nlatestBriefingPayload",{
    require:name=>{
      if(name==="./lib/helmut/tagespaket-auslieferung")return{...require("../lib/helmut/tagespaket-auslieferung"),lese:async()=>({briefing,frischeKontext:null})};
      if(name==="./lib/helmut/briefing-speicher") {
        const B = require("../lib/helmut/briefing-speicher");
        return { ...B, lese: args => B.lese({ ...args, storage }) };
      }
      if(name==="./lib/helmut/publication-eligibility")return require("../lib/helmut/publication-eligibility");
      if(name==="./lib/helmut/briefing-altstand-nachzug")return require("../lib/helmut/briefing-altstand-nachzug");
      if(name==="./lib/helmut/quellenrechte-anzeige")return require("../lib/helmut/quellenrechte-anzeige");
      if(name==="./lib/helmut/parlamentsbelege-produkt")return T;
      if(name==="./lib/helmut/radar-veroeffentlichungen")return require("../lib/helmut/radar-veroeffentlichungen");
      throw Error("Unerwarteter Apppfad: "+name);
    },storageModul:storage,v3StoreReady:()=>false,quellenTagesbetrieb:require("../lib/helmut/quellen-tagesbetrieb"),
    Date:class extends Date { constructor(){ super(zeit); } },prepareBriefingResponse:value=>value});
  return fn({politicianId:mandat.id,profile:mandat,url:new URL("https://offline.invalid/api/briefing"+suche)});
}
async function main(){
  await test("Plenum: belegte Einzeltagesordnung begründet Tagespriorität im persönlichen Fachgebiet", async () => {
    const plenum = E.QUELLEN.find(q => q.art === "plenum");
    const jetzt = new Date("2026-12-18T07:30:00+01:00");
    const url = "https://www.bundestag.de/resource/blob/682198/Tagesordnung-tagesaktuell-Fr-.pdf";
    const [link] = E.dokumentLinks(plenum, `<a href="${url}">Tagesordnung Freitag (119. Sitzung)</a>`);
    const text = "119. Sitzung des Deutschen Bundestages\nam Freitag, dem 18. Dezember 2026, 9 Uhr\nStand: 17. Dezember 2026\nDrucksache 21/9887";
    const tagesordnung = E.tagesordnung(plenum, link, Buffer.from(text), [text]);
    const vorlage = DIP.normalizeDrucksache({ id: "9909887", titel: "Antrag zur gesetzlichen Rentenversicherung",
      datum: "2026-12-15", dokumentart: "Drucksache", drucksachetyp: "Antrag",
      fundstelle: { pdf_url: "https://dserver.bundestag.de/btd/21/098/2109887.pdf" },
      vorgangsbezug: [{ id: "990100", titel: "Gesetzliche Rentenversicherung", vorgangstyp: "Antrag" }] });
    const item = Scheduler.dipDocToRawItem(vorlage, { primary: true });
    const d = { ...item, id: "rd-" + "a".repeat(64), published_at: item.publishedAt };
    const bund = { id: "test-bund-as", parliamentType: "Bundestag", committees: ["Arbeit und Soziales"] };
    const zusatz = async termine => (await T.mitGespeichertenStaenden([d], { now: () => +jetzt,
      leseParlamentsStaende: async () => [{ q: plenum,
        stand: E.baueStand(plenum, termine, "2026-12-18T05:10:00Z", "a".repeat(64)) }] }))[0];
    const source = await zusatz([tagesordnung]);
    const anlaesse = T.terminAnlaesse(source, bund, jetzt);
    A.equal(anlaesse.length, 1);
    A.equal(anlaesse[0].art, "bevorstehender-schritt");
    A.equal(anlaesse[0].termin, "2026-12-18");
    A.equal(anlaesse[0].beleg.terminOriginal.url, url);
    A.equal(T.terminAnlaesse(source, { ...bund, parliamentType: "Landtag", state: "Brandenburg" }, jetzt).length, 0);
    A.equal(T.terminAnlaesse(source, { ...bund, committees: ["Gesundheit"] }, jetzt).length, 0);
    A.equal(T.terminAnlaesse(source, bund, new Date("2026-12-18T09:00:00+01:00")).length, 0);
    const gestrichen = text.replace("17. Dezember", "18. Dezember").replace("Drucksache 21/9887", "Abgesetzt");
    const neu = E.tagesordnung(plenum, { ...link, url: url.replace("682198", "682199") }, Buffer.from(gestrichen), [gestrichen]);
    A.equal(T.terminAnlaesse(await zusatz([tagesordnung, neu]), bund, jetzt).length, 0);

    const ko = { id: "ko-vg-test-plenum", vorgang_id: "vg-test-plenum", headline: d.title,
      understanding_status: "complete", was_ist_passiert: d.title, decision_level: "bund", source_document_count: 1 };
    const sources = { [ko.vorgang_id]: [source] };
    const paket = C.buildCurrentHelmutState({ profile: bund, now: jetzt, kosById: { [ko.id]: ko },
      decisions: [{ knowledge_object_id: ko.id, decision: "Ignorieren", score: 0 }], sourcesByVorgang: sources,
      versorgung: { version: 1, zustand: "offen", artikelLuecken: 1 } });
    A.equal(paket.primaryItem?.id, ko.vorgang_id);
    A.equal(paket.versorgung.artikelLuecken, 1);
    A.equal(C.pruefeGespeichertenHelmutStand(paket, bund, jetzt, sources).abgewiesen, false);
  });
  A.equal(process.env.HELMUT_LOKALER_SCHUTZ,"aktiv");
  require.cache[seedPath].exports=ohneFreigabe;
  await test("Drei Pilotrollen bleiben Hauptausschuss/Stellvertretungen; kein BT-Kontext im Landtag",async()=>{
    const p={parliamentType:"Bundestag",committee:"Arbeit und Soziales",deputyCommittees:["Wirtschaft und Energie","Digitales und Staatsmodernisierung"]};
    A.equal(T.rolle(p,E.QUELLEN[0]),"Hauptausschuss");A.equal(T.rolle(p,E.QUELLEN[1]),"Stellvertretung");A.equal(T.rolle(p,E.QUELLEN[2]),"Stellvertretung");
    A.equal(T.rolle({...p,parliamentType:"Landtag"},E.QUELLEN[0]),null);
    A.equal(T.rolle({parliamentType:"Bundestag",committees:[],committee:"Arbeit und Soziales"},E.QUELLEN[0]),null);
  });
  await test("Default ohne reale Nutzungsfreigabe: null Kontext, null Speicherzugriffe",async()=>{
    const d=doc();A.equal(await T.leseKontext(profile,deps()),null);A.deepEqual(await T.mitGespeichertenStaenden([d],deps()),[d]);A.equal(calls.length,0);
  });
  await test("Amtliche DIP-Vorgangsnummern sind keine internen Tagespaket-Abhaengigkeiten",async()=>{
    const ids=require("../lib/helmut/tagespaket-auslieferung").vorgangIds({vorgangId:"interner-sichtbarer-vorgang",
      sources:[{dipBeratungsstaende:[{vorgangId:"99988119"}]}]});
    A.deepEqual([...ids],["interner-sichtbarer-vorgang"]);
  });
  await test("DIP-Datumsangabe erzeugt auch nach Postgres-Rundlauf keine Publikationsuhrzeit", async () => {
    const d = { ...doc(), published_at: "2026-11-10T00:00:00+00:00" };
    A.equal(L.mapSource(d).publishedAt, "2026-11-10");
    A.equal(L.buildChronology([d])[0].timeLabel, "");
    A.equal(C.buildSources({}, [d])[0].publishedAt, "2026-11-10");
    A.equal(require("../lib/helmut/briefing-frische").berlinZeitLabel("2026-11-10", new Date("2026-11-10T07:00:00Z")), "Heute");
    A.equal(L.mapSource({ ...d, source_id: "rss", published_at: "2026-11-10T00:00:00Z" }).publishedAt,
      "2026-11-10T00:00:00Z");
  });
  await test("Reguläre Kundenausgabe zeigt bestätigte Fraktionsurheber und DIP-Attribution für vier Mandatsfälle", async () => {
    const position = require("./fixtures/dip-vorgangsfakten-amtlich.json").documents[0];
    const verfahrensstand = { vorgangId: position.vorgang_id, titel: position.titel, stand: {
      titel: position.titel, stand: "Überwiesen", dokumentdatum: position.datum,
      aktualisiert: "2026-09-20T09:00:00+02:00", gelesenAm: new Date(Date.now() - 3600000).toISOString(),
      verkuendungen: [{ verkuendungsdatum: "2026-07-29", jahrgang: "2026", heftnummer: "228",
        originalUrl: "https://www.recht.bund.de/eli/bund/BGBl_1/2026/228" }],
      positionenVollstaendig: true, schritte: [{ id: position.id, datum: position.datum, phase: position.vorgangsposition,
        dokumentart: position.dokumentart, zuordnung: position.zuordnung, fortsetzung: false, nachtrag: false,
        originalUrl: position.fundstelle.pdf_url, dokumentnummer: position.fundstelle.dokumentnummer,
        beschluesse: [], ueberweisungen: [] }]
    } };
    const konstellationen = [
      ["CDU/CSU", ["CDU/CSU", "SPD"]], ["SPD", ["CDU/CSU", "SPD"]],
      ["BÜNDNIS 90/DIE GRÜNEN", ["BÜNDNIS 90/DIE GRÜNEN"]], ["Die Linke", ["Die Linke"]]
    ];
    for (const [party, names] of konstellationen) {
      const eingang = { ...original, urheber: names.map(name => ({ titel: `Fraktion ${name}`, einbringer: true, rolle: "U" })) };
      const d = D.toRawDocumentRow(Scheduler.dipDocToRawItem(DIP.normalizeDrucksache(eingang)));
      const source = { name: "DIP", url: d.url, documentId: d.id, dipFraktionsaktivitaet: { ungeprueft: true } };
      const { BUNDESTAG_21 } = require("../lib/helmut/quellenarchitektur/seeds/parlamentszusammensetzung");
      const dip = { id:d.id, url:d.url, canonical_url:d.canonical_url, source_id:"dip", dip_tag:eingang.datum,
        dip_hash:d.raw.helmutDipQuellfelder.hash, dip_fraktionen:BUNDESTAG_21.fraktionen
          .filter(f => names.some(name => name.toLowerCase() === f.name.toLowerCase())).map(f => f.key),
        dip_beratungsstaende: [verfahrensstand] };
      const caseId = "synthetische-dip-fraktion";
      const fremdeKarte = "synthetischer-fremdvorgang";
      const radar = vorgangId => ({ vorgangId, documentId:d.id, sourceUrl:d.url, sourceName:"DIP" });
      const paket = { lageBriefing: { vorgaenge: [{ vorgangId: caseId, sources: [source] },
        { vorgangId: fremdeKarte, sources: [{ ...source }] }] },
      currentRadarState: { anzeige: { belege: [radar(caseId), radar(fremdeKarte)] } } };
      const ausgabe = await normaleAppAusgabe(paket, { mandat: { ...profile, party }, storage: {
        ...S, getDipOriginalverweise: async (id, ids) => {
          A.equal(id, profile.id); A.deepEqual([...ids], [caseId, fremdeKarte]); return { [caseId]: [dip] };
        }, getPruefSourcesByVorgaenge: async () => A.fail("Kein Service-Fallback bei OP 03")
      } });
      const shown = ausgabe.lageBriefing.vorgaenge[0].sources[0];
      A.equal(ausgabe.lageBriefing.vorgaenge[1].sources[0].dipFraktionsaktivitaet, undefined);
      A.deepEqual(ausgabe.currentRadarState.anzeige.belege[0].dipFraktionsaktivitaet, shown.dipFraktionsaktivitaet);
      A.equal(ausgabe.currentRadarState.anzeige.belege[1].dipFraktionsaktivitaet, undefined);
      A.deepEqual(ausgabe.currentRadarState.anzeige.belege[0].dipBeratungsstaende, shown.dipBeratungsstaende);
      A.equal(ausgabe.currentRadarState.anzeige.belege[1].dipBeratungsstaende, undefined);
      A.deepEqual([...shown.dipFraktionsaktivitaet.fraktionen.map(f => f.name.toLowerCase())].sort(),
        names.map(name => name.toLowerCase()).sort());
      const html = client().renderDipBeratungsstand(shown, d.url);
      A(html.includes("BT-Drs. 21/8119") && html.includes("Originaldaten kostenlos bei DIP"));
      A(html.includes("Beratungsstand laut DIP: Überwiesen"));
      A(html.includes(position.fundstelle.pdf_url));
      A(html.includes("Verkündet am 29.07.2026") && html.includes("BGBl. I 2026 Nr. 228"));
      A(html.includes("https://www.recht.bund.de/eli/bund/BGBl_1/2026/228") && !html.includes("Inkrafttreten"));
      const falsch = structuredClone(shown);
      falsch.dipBeratungsstaende[0].verkuendungen[0].originalUrl += "?fremd";
      A(!client().renderDipBeratungsstand(falsch, d.url).includes("Verkündet am"));
      A(!client().renderDipBeratungsstand(shown, d.url.replace("8119", "8120")).includes("Verkündet am"));
      A(!html.includes("ungeprueft"));
      fraktionsBrowserHtml += html;
      const fremd = await normaleAppAusgabe(paket, { mandat: { ...profile, party }, storage: {
        ...S, getDipOriginalverweise: async () => ({})
      } });
      A.equal(fremd.lageBriefing.vorgaenge[0].sources[0].dipFraktionsaktivitaet, undefined);
    }
  });
  await test("Der bisherige Leser erhält gespeicherte Beratungsstände bei einer Lesestörung", async () => {
    const d = doc();
    const gespeicherterStand = [{ stand: "Überwiesen" }];
    const paket = { lageBriefing: { vorgaenge: [{ vorgangId: "vorheriger-vorgang", sources: [
      { name: "DIP", url: d.url, documentId: d.id, dipBeratungsstaende: gespeicherterStand, dipDokumentUrl: d.url }
    ] }] } };
    const ausgabe = await normaleAppAusgabe(paket, { storage: {
      ...S, getDipOriginalverweise: async () => null,
      getPruefSourcesByVorgaenge: async () => { throw new Error("synthetische Lesestörung"); }
    } });
    A.deepEqual(ausgabe.lageBriefing.vorgaenge[0].sources[0].dipBeratungsstaende, gespeicherterStand);
  });
  await test("Normaler gespeicherter Apppfad entfernt unbelegte Mengen auch ohne DIP und Rechteaktivierung",async()=>{
    const card={id:"synthetische-vorsorge",vorgangId:"synthetische-vorsorge",displaySummary:"Bestehende Vertraege laufen weiter.",
      whyRelevant:"Die Reform betrifft Millionen Vertraege.",summary:{warumWichtig:"Die Reform aendert neue Vorsorgeprodukte."},
      sources:[{name:"Synthetische Quelle",url:"https://example.test/vorsorge"}]};
    const paket={lageBriefing:{paragraphs:[{text:"Bestehender gepruefter Absatz"}],vorgaenge:[card]},
      gespeicherterNachweis:{inhaltHash:"deklarierter-originalhash"},paketStatus:{zustand:"partial"}};
    const before=copy(paket),old=S.getPruefSourcesByVorgaenge;let reads=0;
    S.getPruefSourcesByVorgaenge=async kos=>{reads++;A.deepEqual(kos.map(k=>k.vorgang_id),[card.id]);
      return {[card.id]:[{id:"synthetisches-dokument",url:card.sources[0].url,title:"Synthetische Vorsorge",
        summary:"Neue Vorsorgeprodukte werden vorgestellt. Bestehende Vertraege laufen weiter."}]};};
    try{
      const out=await normaleAppAusgabe(paket);
      A.equal(reads,1);A.equal(out.lageBriefing.vorgaenge[0].whyRelevant,"");
      A.equal(out.lageBriefing.vorgaenge[0].summary.warumWichtig,card.summary.warumWichtig);
      A.deepEqual(out.lageBriefing.paragraphs,paket.lageBriefing.paragraphs);
      A.deepEqual(out.gespeicherterNachweis,paket.gespeicherterNachweis);A.deepEqual(out.paketStatus,paket.paketStatus);
      A.deepEqual(paket,before);A.equal(out.lageBriefing.parlamentsKontext,undefined);A.equal(calls.length,0);
    }finally{S.getPruefSourcesByVorgaenge=old;}
  });
  const pfad = (...teile) => fs.readFileSync(path.resolve(__dirname, "..", ...teile), "utf8");
  const p = require("../lib/helmut/quellenarchitektur/pardok-parser");
  const map = require("../lib/helmut/quellenarchitektur/pardok-dokumentklassen").zuRohdokument;
  const berlin = berlinStandAusOriginal();
  const presseModul = require("../lib/helmut/brandenburg-landtag-presseartikelstand");
  const presseBasis = { url: "https://landtag.brandenburg.de/de/meldungen/offline_probe/50901",
    titel: "Deklarierte Presseprobe", publikationstag: "2026-11-06", publikationszeitpunktUtc: "2026-11-06T09:00:00.000Z",
    absatzHash: "a".repeat(64), volltextHash: "b".repeat(64) };
  const presseStand = { version: 1, herkunft: presseModul.HERKUNFT, ...presseBasis,
    standHash: presseModul.standHashFuer(presseBasis) };
  const presseBb = { id: presseModul.kennungFuerStand(presseStand), url: presseStand.url,
    source_id: "bb-landesparlament", source_type: "parliament", title: presseStand.titel,
    published_at: null, brandenburg_artikelstand: presseStand };
  const drsBb = p.parsePardokDocumentsFromString(pfad("test", "fixtures", "pardok", "brandenburg-gold.xml"),
    { land:"brandenburg" }).documents.map(d => map(d, { sourceId:"bb-plenum" }))
    .find(d => d.url.includes("/w8/drs/") && d.url.endsWith(".pdf"));
  const terminUrl = "https://www.landtag.brandenburg.de/de/termine/28._(oeffentliche)_sitzung_des_hauptausschusses/46786";
  A(pfad("scripts", "fixtures", "brandenburg-landtag-termine-50253-20261002.html").includes(terminUrl));
  const terminBb = { id:"bb-offline-termin", url:terminUrl, source_id:"bb-landtag-ausschuesse", source_type:"parliament",
    published_at:"2026-10-07T22:00:00Z", title:"Deklarierte Terminprobe" };
  const mandatsvorlage = { id:"synthetisches-landesmandat", parliamentType:"Landtag" };
  const paketMitQuellen = (docs) => ({ lageBriefing:{ vorgaenge:[
    { vorgangId:"sichtbarer-landesvorgang", sources:docs.map(doc => ({ url:doc.url, name:doc.source_name || "Amtlicher Beleg" })) }
  ] }, paketStatus:{ zustand:"partial" }, gespeicherterNachweis:{ inhaltHash:"vorhandener-paketstand" } });
  const reader = docs => async kos => {
    A.deepEqual(kos.map(ko => ko.vorgang_id), ["sichtbarer-landesvorgang"]);
    return { "sichtbarer-landesvorgang":docs };
  };
  await test("Normaler Berliner Apppfad verlinkt amtliche Drucksachen und Protokoll aus WP20-Fakten", async () => {
    const paket = paketMitQuellen(berlin), vorher = copy(paket), alt = S.getPruefSourcesByVorgaenge;
    S.getPruefSourcesByVorgaenge = reader([...berlin, drsBb]);
    try {
      const out = await normaleAppAusgabe(paket, { mandat: { ...mandatsvorlage, state:"Berlin" } });
      const kontext = out.lageBriefing.parlamentsKontext;
      A.deepEqual(kontext.belege.map(beleg => beleg.art), ["drucksache", "drucksache", "plenarprotokoll"]);
      A.deepEqual(kontext.belege.map(beleg => beleg.originalUrl), berlin.map(doc => doc.url));
      A(kontext.belege.every(beleg => beleg.publikationstag === null));
      A.deepEqual(kontext.belege.map(beleg => [beleg.vorgang?.nummer, beleg.dokumentdatum, beleg.beratungsstand]), [
        ["V-460244", "2026-10-26", undefined], ["V-460244", "2026-10-28", undefined],
        ["V-460244", "2026-10-29", "im-plenum-behandelt"]
      ]);
      A.deepEqual(out.paketStatus, paket.paketStatus);
      A.deepEqual(out.gespeicherterNachweis, paket.gespeicherterNachweis);
      A.deepEqual(paket, vorher);
      landesBrowserHtml += client().renderParlamentsKontext(kontext);
      A(landesBrowserHtml.includes("Amtliche Landesbelege · Berlin"));
      A(!landesBrowserHtml.includes(berlin[0].title));
      A(!landesBrowserHtml.includes("Deutscher Bundestag"));
    } finally { S.getPruefSourcesByVorgaenge = alt; }
  });
  await test("PARDOK-Dokumente im selben Berliner PDF bleiben getrennt", async () => {
    const docs = p.parsePardokDocumentsFromString(pfad("test", "fixtures", "pardok", "berlin-vorgang-gold.xml"),
      { land:"berlin" }).documents.filter(d => d.originaladresse?.endsWith("p19-002-wp.pdf"));
    A.equal(docs.length, 2);
    const rows = D.dedupeRawDocuments(docs.map(d => D.toRawDocumentRow(map(d, { sourceId:"be-plenum" }))));
    A.equal(rows.length, 2);
    A.equal(new Set(rows.map(row => row.id)).size, 2);
    A(rows.every(row => D.toRawDocumentRow(row).id === row.id));
  });
  await test("Berliner Kalender bindet WP20 und zugewiesenen Ausschuss an die letzte gültige Fassung", async () => {
    const K = require("../lib/helmut/berlin-sitzungskalender");
    const quellUrl = K.QUELLEN[1].url;
    const gremium = "Ausschuss für Inneres, Sicherheit und Ordnung";
    const zeile = ({ id = "7777", committee = gremium, wp = "20", zeit = "2026-11-18 10:00:00",
      aktualisiert = "2026-11-15 09:00:00", title = "Synthetische Sitzung" } = {}) => {
      const felder = { Termin_ID:id, committee_name:committee, wahlperiode:wp, date_time:zeit,
        date_time_end:"2026-11-18 13:15:00", title, updated:aktualisiert };
      return "<row>" + Object.entries(felder).map(([name,value]) => `<field name="${name}">${value}</field>`).join("")
        + '<field name="address" xsi:nil="true" /><field name="capacity" xsi:nil="true" /></row>';
    };
    const kalender = (zeilen, abgerufenAm = "2026-11-16T10:00:00.000Z", quelle = K.QUELLEN[1]) => {
      const xml = `<?xml version="1.0"?><resultset statement="CALL GetAppointmentsForNewsMLG2(${quelle.sqlId})"`
        + ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' + zeilen.join("") + "</resultset>";
      return D.toRawDocumentRow(K.kalenderRohdokument({ url:quelle.url, xml, abgerufenAm }));
    };
    const alt = kalender([zeile()]);
    const aktuell = kalender([zeile({ zeit:"2026-11-18 11:30:00", aktualisiert:"2026-11-16 10:30:00" }),
      zeile({ id:"7778", wp:"19" }), zeile({ id:"7779", committee:"Ausschuss für Sport" })], "2026-11-17T10:00:00.000Z");
    const konflikt = kalender([zeile({ zeit:"2026-11-18 12:00:00", aktualisiert:"2026-11-16 10:30:00" })], "2026-11-17T10:00:00.000Z");
    const absage = kalender([zeile({ aktualisiert:"2026-11-17 11:30:00", title:"Synthetische Sitzung abgesagt" })],
      "2026-11-17T11:00:00.000Z");
    const paket = { lageBriefing:{ vorgaenge:[] } };
    const mandat = { ...mandatsvorlage, state:"Berlin", committees:[gremium] };
    const ausgabe = async (rows, profil = mandat) => (await T.ergaenzeAusgabe(paket, profil, {
      now, storage:{ getBerlinSitzungsstaende: async id => { A.equal(id, mandat.id); return rows; } }
    })).lageBriefing.parlamentsKontext;
    const kontext = await ausgabe([alt, aktuell]);
    A.deepEqual(kontext.belege[0].termine, [{ tag:"2026-11-18", uhrzeit:"11:30", gremium, typ:"sitzungsbeginn",
      stand:"angekuendigt", originalUrl:quellUrl, fundstelleUrl:quellUrl }]);
    A(!JSON.stringify(kontext).includes("13:15") && !JSON.stringify(kontext).includes("Synthetische Sitzung"));
    landesBrowserHtml += client().renderParlamentsKontext(kontext);
    A.equal(await ausgabe([aktuell, konflikt]), undefined);
    A.equal(await ausgabe([alt, aktuell, absage]), undefined);
    A.equal(await ausgabe([alt, aktuell], { ...mandat, committees:[] }), undefined);
    const H = require("../lib/helmut/berlin-hauptausschuss-verlauf");
    const verlauf = D.toRawDocumentRow(H.verlaufRohdokument({ url: H.URL, abgerufenAm: "2026-11-17T10:00:00.000Z",
      html: `<main><h1>Liveticker Hauptausschuss</h1><h2>Liveticker zur 2. Sitzung</h2>
        <p>Montag, 16.11.2026 10:00 Uhr</p><p>Beginn der Sitzung: 10:05 Uhr</p>
        <p>Sitzung beendet (seit 12:30)</p><h3>Tagesordnung</h3></main>` }));
    let gelesen = 0;
    const haupt = { ...mandat, wahlperiode: 20, committees: [], deputyCommittees: ["Hauptausschuss"] };
    const hauptAusgabe = async (rows, profil = haupt, verlaufRows = [verlauf]) => (await T.ergaenzeAusgabe(paket, profil, {
      now, storage: { getBerlinSitzungsstaende: async () => rows, supabaseRequest: async endpoint => {
        if (!endpoint.includes(H.SOURCE_ID)) return [];
        gelesen++;
        return verlaufRows.map(({ raw, ...row }) => ({ ...row, stand: raw[H.ROHFELD] }));
      } }
    })).lageBriefing.parlamentsKontext;
    const hauptkalender = (eintraege, abgerufenAm = "2026-11-17T09:00:00.000Z") => kalender(eintraege.map(e => zeile({
      committee: "Hauptausschuss", zeit: "2026-11-16 10:00:00", ...e })), abgerufenAm);
    const hauptTermin = hauptkalender([{}]);
    const hauptkontext = await hauptAusgabe([hauptTermin]);
    A.equal(hauptkontext.belege[0].art, "sitzungsverlauf");
    const ausgabeHtml = client().renderParlamentsKontext(hauptkontext);
    A(ausgabeHtml.includes("Angesetzt 10:00 Uhr · Begonnen 10:05 Uhr · Beendet 12:30 Uhr"));
    A(ausgabeHtml.includes(H.URL) && ausgabeHtml.includes(K.QUELLEN[1].url));
    landesBrowserHtml += ausgabeHtml;
    A.equal(await hauptAusgabe([hauptkalender([{ wp: "19" }])]), undefined);
    A.equal(await hauptAusgabe([hauptkalender([{}, { id: "7780" }])]), undefined);
    A.equal(await hauptAusgabe([hauptkalender([{ zeit: "2026-11-16 09:00:00" }])]), undefined);
    A.equal(await hauptAusgabe([hauptTermin], haupt, [{ ...verlauf, raw: {} }, verlauf]), undefined);
    const vorFremd = gelesen;
    A.equal(await hauptAusgabe([hauptTermin], { ...haupt, wahlperiode: 19 }), undefined);
    A.equal(await hauptAusgabe([hauptTermin], { ...haupt, deputyCommittees: [] }), undefined);
    A.equal(gelesen, vorFremd);
    const plenum = K.QUELLEN[0];
    const cancelled = { id:"5125", committee:"Plenum", zeit:"2026-12-10 10:00:00", aktualisiert:"2026-09-24 08:32:12" };
    const plenarstand = kalender([zeile(cancelled), zeile({ ...cancelled, id:"5126", zeit:"2026-12-11 11:00:00" })],
      "2026-11-25T07:00:00.000Z", plenum);
    const am = async tag => (await T.ergaenzeAusgabe(paket, mandat, {
      now: () => Date.parse(tag + "T08:00:00Z"),
      storage:{ getBerlinSitzungsstaende: async () => [plenarstand] }
    })).lageBriefing.parlamentsKontext?.belege[0].termine.map(t => t.tag);
    A.deepEqual(await am("2026-11-25"), ["2026-12-10", "2026-12-11"]);
    A.deepEqual(await am("2026-11-26"), ["2026-12-10", "2026-12-11"]);
    A.deepEqual(await am("2026-11-27"), ["2026-12-11"]);
  });
  await test("Normaler Brandenburger Apppfad trennt Presse, Drucksache und Terminfundstelle", async () => {
    const docs = [presseBb, drsBb, terminBb], paket = paketMitQuellen(docs), alt = S.getPruefSourcesByVorgaenge;
    S.getPruefSourcesByVorgaenge = reader(docs);
    try {
      const out = await normaleAppAusgabe(paket, { mandat: { ...mandatsvorlage, state:"BB" } });
      const kontext = out.lageBriefing.parlamentsKontext;
      A.deepEqual(kontext.belege.map(beleg => [beleg.art, beleg.publikationstag]),
        [["pressemitteilung","2026-11-06"],["drucksache",null],["terminverweis",null]]);
      A.deepEqual(kontext.belege[1].vorgang, { nummer:"V-369657", typ:"Anfrage" });
      A.equal(kontext.belege[1].dokumentdatum, "2024-10-25");
      A.equal(kontext.belege[1].beratungsstand, undefined);
      const html = client().renderParlamentsKontext(kontext);
      A(html.includes("Amtlicher Terminverweis"));
      A(html.includes("Veröffentlichung 06.11.2026"));
      A(!html.includes("07.10.2026"));
      A(!html.includes(presseStand.titel));
      landesBrowserHtml += html;
    } finally { S.getPruefSourcesByVorgaenge = alt; }
  });
  await test("Amtliche Wochenmeldung bindet den Sitzungsbeginn an den richtigen Originaltermin und Stand", async () => {
    const url = WOCHENMELDUNG_URL, title = WOCHENMELDUNG_TITEL;
    const html = fs.readFileSync(WOCHENMELDUNG_DATEI, "utf8");
    const neuerStand = brandenburgStandAusOriginal;
    const alt = S.getPruefSourcesByVorgaenge;
    const original = neuerStand(html);
    const paket = paketMitQuellen([original]);
    const mandat = { ...mandatsvorlage, state:"BB" };
    const ausgabe = async (rows) => {
      S.getPruefSourcesByVorgaenge = reader(rows);
      return (await normaleAppAusgabe(paket, { mandat })).lageBriefing.parlamentsKontext;
    };
    const zeile = '<p class="time-line">11:00 Uhr</p>';
    const sitzung = 'Sitzung des Hauptausschusses<br />';
    const abweichendesHtml = html.replace(zeile + '\r\n<p class="time-line"><a href="' + terminUrl,
      '<p class="time-line">11:30 Uhr</p>\r\n<p class="time-line"><a href="' + terminUrl);
    A(abweichendesHtml !== html);
    const neuer = neuerStand(abweichendesHtml, "13:45:00");
    const abgesagt = neuerStand(html.replace(sitzung, 'Sitzung des Hauptausschusses abgesagt<br />'), "14:00:00");
    const termin = kontext => kontext?.belege.flatMap(beleg => beleg.termine || []).find(t => t.originalUrl === terminUrl);
    try {
      const kontext = await ausgabe([original]);
      A.deepEqual(termin(kontext), { typ:"sitzungsbeginn", stand:"angekuendigt", tag:"2026-10-07", uhrzeit:"11:00",
        originalUrl:terminUrl, fundstelleUrl:url.replace("www.", "") });
      const daten = kontext.belege.flatMap(b => b.termine || []);
      A(daten.some(t => t.originalUrl.endsWith("/46827") && t.tag === "2026-10-08" && t.uhrzeit === "13:00"));
      A(daten.every(t => t.typ === "sitzungsbeginn"));
      A(!JSON.stringify(kontext).includes("Livestream") && !JSON.stringify(kontext).includes(title));
      A.equal(termin(await ausgabe([neuer, original])).uhrzeit, "11:30");
      A.equal(termin(await ausgabe([neuer, original, abgesagt])), undefined);
      A.equal(termin(await ausgabe([neuerStand(abweichendesHtml), original])), undefined);

      const { id, url: originalUrl, canonical_url, source_id, source_type } = original;
      const TST = require("../lib/helmut/brandenburg-landtag-sitzungsstand");
      const rpcRow = { id, url:originalUrl, canonical_url, source_id, source_type, landes_termine:original.raw[TST.ROHFELD] };
      const mandatLesen = async (rows, aktuelleZeit = now) => (await T.ergaenzeAusgabe(paket, mandat, {
        now:aktuelleZeit, storage:{ getLandesOriginalverweise:async () => ({ "sichtbarer-landesvorgang":rows }) }
      })).lageBriefing.parlamentsKontext;
      A.equal(termin(await mandatLesen([rpcRow])).uhrzeit, "11:00");
      A.equal(termin(await mandatLesen([rpcRow], () => Date.parse("2026-10-02T10:56:59.999Z"))), undefined);
      const manipuliert = copy(rpcRow);
      manipuliert.landes_termine.termine.find(t => t.originalUrl === terminUrl).uhrzeit = "10:00";
      A.equal(termin(await mandatLesen([manipuliert])), undefined);
    } finally { S.getPruefSourcesByVorgaenge = alt; }
  });
  await test("Brandenburg 45272 bindet die Änderungsantragsbitte im Entwurf an dieselbe sichtbare Drucksache", async () => {
    const mandat = { ...mandatsvorlage, state:"BB" };
    const termin = brandenburgVorgangsfristAusFixture();
    const ruecknahme = brandenburgVorgangsfristAusFixture({ mitBitte:false, abgerufenAm:"2026-06-03T10:00:00.000Z" });
    const neuer = brandenburgVorgangsfristAusFixture({ fristtag:"04.06.2026", abgerufenAm:"2026-06-03T10:00:00.000Z" });
    const drs = { id:"bb-offline-drucksache-2624", url:FRIST_DRUCKSACHE_URL, source_id:"bb-plenum", source_type:"parliament" };
    const andereDrs = { ...drs, id:"bb-offline-drucksache-2625", url:drs.url.replace("/2624.pdf", "/2625.pdf") };
    const sichtbareQuelle = r => ({ url:r.url, documentId:r.id });
    const ausgabe = async (sichtbar, zeilen) => (await T.ergaenzeAusgabe({ lageBriefing:{ vorgaenge:sichtbar } }, mandat, {
      now, storage:{ getLandesOriginalverweise:async () => zeilen }
    })).lageBriefing.parlamentsKontext;
    const kern = { vorgangId:"sichtbarer-ausschussvorgang", sources:[termin, drs].map(sichtbareQuelle) };
    const fristen = kontext => kontext?.belege.flatMap(b => b.fristen || []) || [];
    const FRISTEN = require("../lib/helmut/brandenburg-landtag-vorgangsfrist");
    const terminRow = { ...termin, landes_fristen:termin.raw[FRISTEN.ROHFELD], raw:null };
    const erwartet = FRISTEN.leseVorgangsfristen(terminRow)?.fristen;
    A.equal(erwartet?.length, 1);
    A.deepEqual([erwartet[0].nummer, erwartet[0].top, erwartet[0].art, erwartet[0].tag, erwartet[0].uhrzeit,
      erwartet[0].fassung, erwartet[0].drucksacheUrl],
      ["8/2624", "3", "einreichung-aenderungsantraege", "2026-06-05", null, "entwurf", FRIST_DRUCKSACHE_URL]);
    const kontext = await ausgabe([kern], { [kern.vorgangId]:[terminRow, drs] });
    A.deepEqual(fristen(kontext), erwartet);
    landesBrowserHtml += client().renderParlamentsKontext(kontext);
    A.deepEqual(fristen(await ausgabe([{ ...kern, sources:[termin, andereDrs].map(sichtbareQuelle) }],
      { [kern.vorgangId]:[terminRow, drs, andereDrs] })), []);
    A.deepEqual(fristen(await ausgabe([kern], { [kern.vorgangId]:[terminRow], "anderer-vorgang":[drs] })), []);
    A.deepEqual(fristen(await ausgabe([kern], { [kern.vorgangId]:[terminRow, drs, neuer] })).map(f => f.tag), ["2026-06-04"]);
    A.deepEqual(fristen(await ausgabe([kern], { [kern.vorgangId]:[terminRow, drs, ruecknahme] })), []);
    A.deepEqual(fristen(await ausgabe([kern], { [kern.vorgangId]:[terminRow, drs, neuer, ruecknahme] })), []);
  });
  await test("Brandenburg bindet Beschlusstag und Drucksache an exakt dieselbe amtliche Verzeichniszeile", async () => {
    const mandat = { ...mandatsvorlage, state:"BB" };
    const app = brandenburgBeschlussAusFixture();
    const naechster = brandenburgBeschlussAusFixture({ mitBeschluss:false, abgerufenAm:"2026-06-23T10:00:00.000Z" });
    const quelle = require("../lib/helmut/brandenburg-landtag-beschlussstand");
    const stand = quelle.leseBeschlussstand(app);
    A.equal(D.toRawDocumentRow(app).id, app.id);
    A.deepEqual(stand.beschluesse, [{
      laufendeNummer:"30", art:"gesetz-beschlossen", tag:"2026-06-17",
      drucksachen:[{ nummer:"8/2624", url:FRIST_DRUCKSACHE_URL }, { nummer:"8/2983", url:BESCHLUSS_ZWEITE_DRUCKSACHE_URL }]
    }]);
    A.throws(() => quelle.beschlussRohdokument({ url:BESCHLUSS_URL.replace("skip=12", "skip=24"),
      html:beschlussFixtureHtml(), abgerufenAm:stand.abgerufenAm }), /verzeichnis-ungeklaert/);
    A.throws(() => quelle.beschlussRohdokument({ url:BESCHLUSS_URL, html:beschlussFixtureHtml({
      drucksacheUrl:FRIST_DRUCKSACHE_URL.replace("2624.pdf", "2625.pdf") }), abgerufenAm:stand.abgerufenAm }),
    /stand-uneindeutig/);
    A.throws(() => quelle.beschlussRohdokument({ url:BESCHLUSS_URL,
      html:beschlussFixtureHtml().replace('<div class="table-responsive my-4">', '<div hidden class="table-responsive my-4">'),
      abgerufenAm:stand.abgerufenAm }), /verzeichnis-ungeklaert/);
    A.throws(() => quelle.beschlussRohdokument({ url:BESCHLUSS_URL,
      html:beschlussFixtureHtml(), abgerufenAm:"2026-06-16T10:00:00.000Z" }), /stand-uneindeutig/);
    A.equal(quelle.beschlussVerzeichnisUrl(BESCHLUSS_URL + "&fremd=1"), null);

    const eintrag = { ...app, landes_beschluesse:stand, landes_verkuendungen:quelle.leseVerkuendungsstand(app), raw:null };
    const drs = { id:"bb-offline-drucksache-2624", url:FRIST_DRUCKSACHE_URL, source_id:"bb-plenum", source_type:"parliament" };
    const zweiterLink = { ...drs, id:"bb-offline-drucksache-2983", url:BESCHLUSS_ZWEITE_DRUCKSACHE_URL };
    const kern = { vorgangId:"sichtbarer-beschlussvorgang", sources:[eintrag, drs].map(r => ({ url:r.url, documentId:r.id })) };
    const lesen = async roh => (await T.ergaenzeAusgabe({ lageBriefing:{ vorgaenge:[kern] } }, mandat, {
      now, storage:{ getLandesOriginalverweise:async () => roh }
    })).lageBriefing.parlamentsKontext;
    const beschluesse = kontext => kontext?.belege.flatMap(b => b.beschluesse || []) || [];
    const kontext = await lesen({ [kern.vorgangId]:[eintrag, drs, zweiterLink] });
    const verkuendungsOriginal = "https://bravors.brandenburg.de/fm/76/GVBl_I_19_2026.pdf";
    A.deepEqual(beschluesse(kontext), [{
      art:"gesetz-beschlossen", tag:"2026-06-17", drucksachen:[{ nummer:"8/2624", url:FRIST_DRUCKSACHE_URL }], originalUrl:BESCHLUSS_URL,
      verkuendung:{ laufendeNummer:"30", verkuendungsdatum:"2026-06-22", gvbl:{ teil:"I", jahr:"2026", nummer:"19" },
        originalUrl:verkuendungsOriginal }
    }]);
    A(!JSON.stringify(kontext).includes("Synthetisches Testgesetz"));
    const html = client().renderParlamentsKontext(kontext);
    A(html.includes('href="' + verkuendungsOriginal + '"'));
    landesBrowserHtml += html;
    const widerspruch = structuredClone(kontext);
    beschluesse(widerspruch)[0].verkuendung.originalUrl = verkuendungsOriginal.replace("_19_", "_20_");
    A(!client().renderParlamentsKontext(widerspruch).includes("https://bravors.brandenburg.de"));
    beschluesse(widerspruch)[0].verkuendung.gvbl.nummer = "20";
    A(!client().renderParlamentsKontext(widerspruch).includes("https://bravors.brandenburg.de"));
    beschluesse(widerspruch)[0].verkuendung = { ...beschluesse(kontext)[0].verkuendung, verkuendungsdatum:"2026-06-23" };
    A(!client().renderParlamentsKontext(widerspruch).includes("https://bravors.brandenburg.de"));
    A.equal(quelle.verkuendungsOriginalUrl({ ...beschluesse(kontext)[0].verkuendung, verkuendungsdatum:"2026-06-23" }), null);
    A.deepEqual(beschluesse(await lesen({ [kern.vorgangId]:[eintrag, zweiterLink], "fremder-vorgang":[drs] })), []);
    A.deepEqual(beschluesse(await lesen({ [kern.vorgangId]:[eintrag, drs, naechster] })), []);

    const verzeichnis = brandenburgBeschlussAusFixture({ url: quelle.VERZEICHNIS_START_URL });
    const nurDrucksache = { lageBriefing:{ vorgaenge:[{ ...kern, sources:[kern.sources[1]] }] } };
    const gemeinsamerStand = async roh => (await T.ergaenzeAusgabe(nurDrucksache, mandat, {
      now, storage:{
        getLandesOriginalverweise:async () => null,
        getPruefSourcesByVorgaenge:async () => ({ [kern.vorgangId]:roh }),
        getBrandenburgBeschlussstaende:async () => [verzeichnis]
      }
    })).lageBriefing.parlamentsKontext;
    A.equal(beschluesse(await gemeinsamerStand([drs, zweiterLink]))[0]?.originalUrl, quelle.VERZEICHNIS_START_URL);
    A.deepEqual(beschluesse(await gemeinsamerStand([zweiterLink])), []);
  });
  await test("Fremde, verdeckte und mehrdeutige Originale tragen keinen Landesbeleg", async () => {
    const originalDoc = berlin[0], paket = paketMitQuellen([originalDoc]);
    const mandate = { ...mandatsvorlage, state:"Berlin" };
    const alt = S.getPruefSourcesByVorgaenge;
    S.getPruefSourcesByVorgaenge = reader([
      { ...originalDoc, source_id:"bb-plenum" }, { ...originalDoc, canonical_url:berlin[1].url }, berlin[1]
    ]);
    try {
      const run = (eingabe, mandat) => normaleAppAusgabe(eingabe, { mandat });
      A.equal((await run(paket,mandate)).lageBriefing.parlamentsKontext,undefined);
      let reads = 0;
      S.getPruefSourcesByVorgaenge = async (...args) => { reads++; return reader([originalDoc, { ...originalDoc, id:"doppelter-stand" }])(...args); };
      A.equal((await run(paket,mandate)).lageBriefing.parlamentsKontext,undefined);
      A.equal(reads,1);
      const altstand = { ...paket, lageBriefing:{ ...paket.lageBriefing,
        parlamentsKontext:{ version:1, ebene:"land", land:"berlin", coverage:"partial", belege:[{ art:"drucksache", originalUrl:originalDoc.url }] } } };
      S.getPruefSourcesByVorgaenge = async () => { throw Error("offline-leseausfall"); };
      A.equal((await run(altstand,mandate)).lageBriefing.parlamentsKontext,undefined);
      A.equal((await run(paket,{ ...mandate, bundesland:"Brandenburg" })).lageBriefing.parlamentsKontext,undefined);
      A.equal((await run(paket,{ ...mandate, profileActive:false })).lageBriefing.parlamentsKontext,undefined);
      A.equal((await run(paket,{ ...mandate, fraktion:"AfD" })).lageBriefing.parlamentsKontext,undefined);
      A.equal(client().renderParlamentsKontext({ version:1, ebene:"land",land:"berlin",coverage:"partial",
        belege:[{art:"drucksache",originalUrl:"https://landtag.brandenburg.de/fremd"}] }),"");
    } finally { S.getPruefSourcesByVorgaenge = alt; }
  });
  await test("Mandatsgebundener Landesleser erhält sichtbare Vorgänge und fällt nur bei null zurück", async () => {
    const mandat = { ...mandatsvorlage, state:"Berlin" };
    const paket = paketMitQuellen([berlin[0]]);
    paket.paketStatus.quellenStand = { abhaengigkeiten:[{ vorgang_id:"verdeckter-vorgang" }] };
    const [original, fremderBeleg] = berlin.map(({ id, url, canonical_url, source_id, source_type }) =>
      ({ id, url, canonical_url, source_id, source_type }));
    let antwort = { "sichtbarer-landesvorgang":[original, fremderBeleg] };
    let begrenzteLesezugriffe = 0, legacyLesezugriffe = 0;
    const storage = {
      async getLandesOriginalverweise(profileId, vorgaenge) {
        begrenzteLesezugriffe++;
        A.equal(profileId, mandat.id);
        A.deepEqual(vorgaenge, ["sichtbarer-landesvorgang"]);
        if (antwort instanceof Error) throw antwort;
        return antwort;
      },
      async getPruefSourcesByVorgaenge(kos, _leseStaende, optionen) {
        legacyLesezugriffe++;
        A.deepEqual(optionen, { landesdaten:true });
        return reader([berlin[0]])(kos);
      }
    };
    const lesen = async () => (await T.ergaenzeAusgabe(paket, mandat, { ...deps(), storage })).lageBriefing.parlamentsKontext;
    A.deepEqual((await lesen()).belege, [{ art:"drucksache", originalUrl:original.url, publikationstag:null }]);
    antwort = {};
    A.equal(await lesen(), undefined);
    antwort = new Error("mandatspfad-gesperrt");
    A.equal(await lesen(), undefined);
    A.equal(legacyLesezugriffe, 0);
    antwort = null;
    A.deepEqual((await lesen()).belege.map(beleg => beleg.originalUrl), [original.url]);
    A.equal(legacyLesezugriffe, 1);
    A.equal(begrenzteLesezugriffe, 4);
  });
  require.cache[seedPath].exports={...seed,BUNDESTAG_TERMINE_NUTZUNGSBELEGE:[approval]};
  const oldRequest=S.supabaseRequest,oldCatalog=S.listSourceArchitectureRows;
  S.supabaseRequest=request;S.listSourceArchitectureRows=katalog;
  try{
    await test("Metadaten lesen sichtbare Vorgangskennungen vor versteckten Altitems/Paketmetadaten",async()=>{
      let angefordert;
      const cached={items:Array.from({length:60},(_,i)=>({vorgangId:"verdeckter-altvorgang-"+i})),
        lageBriefing:{vorgaenge:[{vorgangId:"sichtbare-lage"}]},currentHelmutState:{primaryVorgangId:"sichtbares-briefing"},
        currentRadarState:{anzeige:{articles:[{vorgangId:"sichtbarer-radar"}]},articles:[{vorgangId:"verdeckter-rohradar"}]},
        paketStatus:{quellenStand:{abhaengigkeiten:[{vorgang_id:"reine-paketabhaengigkeit"}]}}};
      await T.ergaenzeAusgabe(cached,profile,{...deps(),storage:{getPruefSourcesByVorgaenge:async kos=>{angefordert=kos.map(k=>k.vorgang_id);return{};}}});
      A.deepEqual(angefordert,["sichtbare-lage","sichtbares-briefing","sichtbarer-radar"]);
    });
    await test("Neuester exakter gespeicherter Originalstand traegt GET-/Hash-/Zeitbindung",async()=>{
      A(E.freigabe(q,katalog()),"Deklarierte Zulassungsfixture muss den echten Vertrag bestehen");
      E.leseStand(stored[0].data);
      const r=await T.leseStaende(deps());A.equal(calls.length,1);
      A.equal(r[0].stand?.belegHash,stand().belegHash);
      const ctx=await T.leseKontext(profile,deps());A.equal(ctx.belege[0].rolle,"Hauptausschuss");A.equal(ctx.coverage,"partial");
      A.equal(ctx.belege[0].sitzungen[0].tops[0].fristen[0].status,"abgelaufen");
      A.equal(ctx.belege[0].sitzungen[0].tops[0].fristen[0].zeitpunkt,null);
    });
    await test("Nur die anstehende Sitzung der Stellvertretung erscheint als belegter Termin im Radar", async () => {
      const M = require("../lib/helmut/radar-veroeffentlichungen");
      const zeit = new Date("2026-11-11T08:00:00Z");
      const mandat = { ...profile, committees: [], deputyCommittees: profile.committees };
      const dokument = pd(), s = E.baueStand(q, [dokument], zeit.toISOString(), "a".repeat(64));
      stored = [row(s)];
      const kontext = await T.leseKontext(mandat, { ...deps(), now: () => +zeit });
      const bestaetigt = { sourceUrl: "https://example.invalid/bestaetigter-ausschussbezug",
        publishedAt: new Date(Date.parse(dokument.publishedDay) - 864e5).toISOString() };
      const ausgang = { currentRadarState: { status: "stale", environment: { committees: [bestaetigt] } },
        lageBriefing: { parlamentsKontext: kontext } };
      const vorher = copy(ausgang), stand = M.ergaenze(ausgang, [], zeit, mandat);
      const [karte] = stand.currentRadarState.anzeige.environment.committees;
      A.equal(karte.sourceUrl, dokument.url);
      A.equal(karte.publishedAt, dokument.publishedDay);
      A.equal(karte.relationLabel, "Stellvertretung im Ausschuss");
      A.equal(karte.beobachtungsBeleg.standHash, s.standHash);
      A.equal(karte.beobachtungsBeleg.art, "geplanter-ausschusstermin");
      A.match(karte.evidence, /10:30 Uhr als geplanten Sitzungsbeginn/);
      A.deepEqual(stand.currentRadarState.anzeige.environment.committees, [karte, bestaetigt]);
      A.equal(M.ergaenze(stand, [], zeit, mandat), stand);
      A.deepEqual(ausgang, vorher);
      A.equal(M.ergaenze(ausgang, [], zeit, { ...mandat, parliamentType: "Landtag" }), ausgang);
      const widerspruch = copy(ausgang);
      widerspruch.lageBriefing.parlamentsKontext.belege[0].originale[0].url = "https://example.invalid/fremd";
      A.equal(M.ergaenze(widerspruch, [], zeit, mandat), widerspruch);
      A.equal(M.ergaenze(ausgang, [], new Date("2026-11-11T12:00:00Z"), mandat), ausgang);
      A.equal(M.ergaenze(ausgang, [], new Date(+zeit + 25 * 3600000), mandat), ausgang);
      const ergaenzung = `21. Wahlperiode\n1. Ergänzungsmitteilung\tBerlin, den 5. November 2026\nDie Tagesordnung der 59. Sitzung des Ausschusses für Wirtschaft und Energie am
Mittwoch, dem 11. November 2026, 10:30 Uhr\nwird um folgenden Tagesordnungspunkt ergänzt\nund wie folgt geändert:\nTagesordnungspunkt 2
Unterrichtung durch die Bundesregierung\nSynthetischer Testgegenstand\nBT-Drucksache 21/8119`;
      const spaeter = E.tagesordnung(q, { url: dokument.url.replace("fixture.pdf", "ergaenzung.pdf"),
        listedDay: "2026-11-07", listedMeeting: "59", revision: 1, visibility: "nichtoeffentlich" },
      Buffer.from(ergaenzung), [ergaenzung]);
      stored = [row(E.baueStand(q, [dokument, spaeter], zeit.toISOString(), "a".repeat(64)))];
      const zweiOriginale = await T.leseKontext(mandat, { ...deps(), now: () => +zeit });
      const radar = M.ergaenze({ ...ausgang, lageBriefing: { parlamentsKontext: zweiOriginale } }, [], zeit, mandat);
      A.deepEqual(radar.currentRadarState.anzeige.environment.committees.map(item => item.sourceUrl),
        [spaeter.url, bestaetigt.sourceUrl]);
    });
    // Production 01.01.2027: Tagesordnung vom 16.12., Sitzung am 12.01. Die Karte fiel nach sieben Tagen weg, der Radar war leer.
    await test("Eine geplante Sitzung bleibt bis zu ihrem Beginn im Radar, auch wenn die Tagesordnung Wochen alt ist", async () => {
      const M = require("../lib/helmut/radar-veroeffentlichungen");
      const inhalt = text.replace("11. November", "2. Dezember").split("\nVoten angefordert")[0];
      const dokument = E.tagesordnung(q, { url: pd().url, listedDay: "2026-11-06", listedMeeting: "59", revision: 0, visibility: "oeffentlich" },
        Buffer.from(inhalt), [inhalt]);
      const karten = async (jetzt, mandat) => {
        const zeit = new Date(jetzt);
        stored = [row(E.baueStand(q, [dokument], zeit.toISOString(), "a".repeat(64)))];
        const kontext = await T.leseKontext(mandat, { ...deps(), now: () => +zeit });
        const radar = M.ergaenze({ currentRadarState: { status: "stale", lastUpdated: null }, lageBriefing: { parlamentsKontext: kontext } },
          [], zeit, mandat).currentRadarState;
        return radar.anzeige?.environment.committees || [];
      };
      const fremd = { ...profile, id: "mandat-fremd", committees: ["Gesundheit"], deputyCommittees: [] };
      const [karte, ...weitere] = await karten("2026-11-28T08:00:00Z", profile);
      A.equal(karte?.sourceUrl, dokument.url); A.equal(weitere.length, 0);
      A.match(karte.evidence, /02\.12\.26, 10:30 Uhr als geplanten Sitzungsbeginn/);
      A.deepEqual(await karten("2026-11-28T08:00:00Z", fremd), []);
      A.deepEqual(await karten("2026-12-02T12:00:00Z", profile), []);
    });
    // Eine Absage zählt nur aus der amtlichen Liste. Freier Text im Original lässt den Termin stehen.
    const sitzungsradar = async ({ zusatz = "", zeile = "", kopf = "", fuss = "", jetzt = "2026-11-10T08:00:00Z", beginn = "11. November", meldungen = [] } = {}) => {
      const M = require("../lib/helmut/radar-veroeffentlichungen"), zeit = new Date(jetzt);
      const html = `<tr><td>6. November 2026</td><td>${zeile}</td><td><a href="${pd().url}">59. Sitzung am Mittwoch, den ${beginn} 2026, 10:30 Uhr – nicht öffentlich${zusatz}</a></td></tr>`;
      const inhalt = text.replace("11. November", beginn).split("\nVoten angefordert")[0]
        .replace("\nTagesordnungspunkt 1", () => `${kopf && "\n" + kopf}\nTagesordnungspunkt 1`) + (fuss && "\n" + fuss);
      const [link] = E.dokumentLinks(q, html);
      stored = [row(E.baueStand(q, [E.tagesordnung(q, link, Buffer.from(inhalt), [inhalt])], zeit.toISOString(), "a".repeat(64)))];
      const kontext = await T.leseKontext(profile, { ...deps(), now: () => +zeit });
      const radar = M.ergaenze({ currentRadarState: { status: "stale", lastUpdated: null }, lageBriefing: { parlamentsKontext: kontext } },
        meldungen, zeit, profile).currentRadarState;
      return { sitzung: kontext.belege[0].sitzungen[0], karten: radar.anzeige?.environment.committees || [] };
    };
    await test("Eine abgesagte Sitzung erscheint nicht als Termin, wenn die amtliche Liste die Absage nennt", async () => {
      A.equal((await sitzungsradar()).karten.length, 1);
      for (const fall of [{ zusatz: " – abgesagt" }, { zusatz: " (entfällt)" }, { zusatz: " - aufgehoben PDF | 91 KB | Tagesordnung" },
        { zusatz: ", abgesagt." }, { zeile: "Entfällt" }, { zeile: "abgesagt" },
        // Früher als "bleibt geplant" erwartet. Falsch: Ein verschobener Termin trägt den alten nicht.
        { zusatz: " – verschoben auf Mittwoch, den 18. November 2026" }, { kopf: "Die Sitzung wurde auf den 11. November 2026 verschoben." }]) {
        const { sitzung, karten } = await sitzungsradar(fall);
        A.deepEqual(karten, [], JSON.stringify(fall));
        A.equal(sitzung.stand, "ungeklaert"); A.equal(sitzung.beginn, null);
      }
    });
    await test("Ein entfallender Tagesordnungspunkt oder eine andere abgesagte Sitzung entfernt den Termin nicht", async () => {
      for (const fall of [{ zusatz: " – TOP 3 entfällt" }, { zusatz: " (Tagesordnungspunkt 2 abgesetzt, entfällt)" },
        { kopf: "TOP 3 entfällt." }, { kopf: "In der Sitzung entfällt Tagesordnungspunkt 3." }, { fuss: "Tagesordnungspunkt 2\nentfällt" },
        { kopf: "Der öffentliche Teil der Sitzung entfällt." }, { zeile: "Die 58. Sitzung wurde abgesagt." }, { kopf: "Die Sitzung am 4. November 2026 entfällt." },
        { kopf: "Die Sitzung findet statt. Die Anhörung wurde abgesagt." }, { kopf: "Die Sitzung wird nicht abgesagt." }, { kopf: "Die Sitzung entfällt,\nfalls keine Vorlagen eingehen." },
        { zusatz: " (Ersatz für die entfallene 58. Sitzung)" }, { zusatz: " – nicht öffentlich, eine Anmeldung entfällt" }, { kopf: "Eine Anmeldung\nentfällt" },
        // Gegenproben der Abnahme vom 01.01.2027, im Titel eines Tagesordnungspunkts und an fester Stelle im Kopf.
        ...["Absage der Sitzung des Rates der EU und Folgen", "„Die Sitzung des Beirats wurde abgesagt“", "Die Sitzung des Beirats wurde abgesagt.", "Die Sitzung des Ausschusses für Gesundheit entfällt.",
          "Die Sitzung ist nicht öffentlich, eine Anmeldung entfällt."].flatMap(satz => [{ kopf: satz }, { fuss: satz }]),
        { fuss: "Die Sitzung entfällt." },
        // Zweite Abnahme: Teilabsagen und umbrochene Zeilen.
        { kopf: "Der öffentliche Teil der\nSitzung entfällt." }, { kopf: "Die gemeinsame\nSitzung entfällt." },
        { zusatz: " – Anhörung: entfällt" }, { zusatz: " – öffentlicher Teil: abgesagt" }, { zusatz: " – gemeinsame Sitzung entfällt" }, { zusatz: " – nicht abgesagt" },
        { zeile: "Anhörung entfällt" }
        ]) {
        const { sitzung, karten } = await sitzungsradar(fall);
        A.equal(karten.length, 1, JSON.stringify(fall));
        A.equal(sitzung.stand, "geplant");
      }
    });
    await test("Ein Satz im Kopf des Originals zur ganzen Sitzung entfernt den Termin", async () => {
      for (const fall of [{ kopf: "Die Sitzung entfällt." }, { kopf: "– ABGESAGT –" }]) {
        const { sitzung, karten } = await sitzungsradar(fall);
        A.deepEqual(karten, [], JSON.stringify(fall));
        A.equal(sitzung.beginn, null);
      }
    });
    await test("Kurz vor Beginn bleibt die Sitzung vor neueren Fachoriginalen, weit vorher steht sie dahinter", async () => {
      const meldungen = Array.from({ length: 4 }, (_, i) => ({ segment: "committees", sourceUrl: `https://example.invalid/fachoriginal-${i}`,
        publishedAt: "2026-11-10T07:00:00.000Z" }));
      const istSitzung = k => k.beobachtungsBeleg?.art === "geplanter-ausschusstermin";
      for (const jetzt of ["2026-11-10T08:00:00Z", "2026-11-25T10:00:00Z"]) {
        const beginn = jetzt < "2026-11-20" ? "11. November" : "2. Dezember";
        const { karten } = await sitzungsradar({ jetzt, beginn, meldungen });
        A.equal(karten.length, 3); A.deepEqual(karten.map(istSitzung), [true, false, false], jetzt);
      }
      const fern = { jetzt: "2026-11-20T08:00:00Z", beginn: "2. Dezember" };
      A.equal((await sitzungsradar({ ...fern, meldungen })).karten.some(istSitzung), false);
      // Auch bei drei nahen Sitzungen bleibt ein Platz für das neueste Fachoriginal. Ohne Fachoriginal erscheinen alle drei.
      const M = require("../lib/helmut/radar-veroeffentlichungen"), jetzt = new Date("2026-11-10T08:00:00Z");
      const nahe = [11, 12, 16].map(tag => ({ segment: "committees", sourceUrl: `https://www.bundestag.de/resource/blob/${tag}/to.pdf`, publishedAt: "2026-10-20",
        beobachtungsBeleg: { art: "geplanter-ausschusstermin", beginn: `2026-11-${tag}T09:30:00.000Z` } }));
      const radar = liste => M.ergaenze({ currentRadarState: { status: "stale", lastUpdated: null } }, liste, jetzt).currentRadarState.anzeige.environment.committees;
      A.deepEqual(radar([...nahe, ...meldungen]), [nahe[0], nahe[1], meldungen[0]]); A.deepEqual(radar(nahe), nahe);
      const alt = [{ ...meldungen[0], publishedAt: "2026-11-01T07:00:00.000Z" }];
      A.deepEqual((await sitzungsradar({ ...fern, meldungen: alt })).karten.map(istSitzung), [false, true]);
    });
    await test("Falscher Namespace, geaenderter Hash, Zukunft und Zeitkonflikt werden unbekannt",async()=>{
      for(const change of [r=>r.id="fremd",r=>r.data.documents[0].meetings[0].day="2026-11-12",r=>{
        const s=E.baueStand(q,[pd()],"2026-11-18T12:00:00.000Z","a".repeat(64));Object.assign(r,row(s));}]){
        stored=[row(stand())];change(stored[0]);A.equal((await T.leseStaende(deps()))[0].stand,null);
      }
      const s=stand(),d=pd();d.meetings[0].startsAt="2026-11-11T09:00:00.000Z";
      const other=E.baueStand(q,[d],s.retrievedAt,"a".repeat(64));stored=[row(s),row(other)];
      A.equal((await T.leseStaende(deps()))[0].stand,null);
    });
    await test("Technische Inaktivitaet und Lesefehler behaupten keinen Beleg",async()=>{
      A.equal((await T.leseStaende({...deps(),katalog:()=>({retrievalPaths:[]})}))[0].stand,null);
      A.equal((await T.leseStaende({...deps(),request:()=>{throw Error("Speicher nicht lesbar");}}))[0].stand,null);
    });
    await test("Lokales Backend liest den Bundeskatalog auch mit vererbter Supabase-Konfiguration nicht", async () => {
      const env = { HELMUT_STORAGE_BACKEND: "local", SUPABASE_URL: "https://offline.invalid", SUPABASE_SERVICE_ROLE_KEY: "offline" };
      const vorherigeUmgebung = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
      const vorher = S.supabaseRequest;
      let abrufe = 0;
      Object.assign(process.env, env);
      S.supabaseRequest = async () => { abrufe++; return []; };
      try {
        A((await T.leseStaende()).every(e => e.stand === null));
        A((await T.leseStaende({ request: S.supabaseRequest })).every(e => e.stand === null));
        A.equal(abrufe, 0);
      } finally {
        S.supabaseRequest = vorher;
        for (const [key, wert] of Object.entries(vorherigeUmgebung)) {
          if (wert === undefined) delete process.env[key];
          else process.env[key] = wert;
        }
      }
    });
    await test("Sitzungswochen aus der wirklichen Paket-Lage sind in der Morgenquittung gebunden", async () => {
      const kalender = E.QUELLEN[4], originalUrl = "https://www.bundestag.de/resource/blob/1103938/fixture.ics";
      const mandat = { ...profile, name: "Synthetisches Mandat", party: "Fraktionslos", focusTopics: ["Wirtschaft"] };
      const bytes = Buffer.from(["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:fixture.test",
        "DTSTAMP:20261116T080000Z", "DTSTART;VALUE=DATE:20261123", "DTEND;VALUE=DATE:20261128",
        "SUMMARY:Sitzungswoche Deutscher Bundestag", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n"));
      const kalenderstand = E.baueStand(kalender, [E.kalender(kalender, { url: originalUrl }, bytes)],
        new Date(now()).toISOString(), "b".repeat(64));
      const erlaubnis = { ...approval, id: kalender.id, url: kalender.url };
      const vorher = require.cache[seedPath].exports, flag = process.env.HELMUT_QUELLEN_ARBEITSFENSTER;
      const M = require("../lib/helmut/morgenversorgung"), B = require("../lib/helmut/briefing-speicher");
      const belege = require("../lib/helmut/briefing-ausgabebeleg");
      try {
        require.cache[seedPath].exports = { ...seed, BUNDESTAG_TERMINE_NUTZUNGSBELEGE: [erlaubnis] };
        process.env.HELMUT_QUELLEN_ARBEITSFENSTER = "on";
        const kontext = await T.leseKontext(mandat, { ...deps(), katalog: () => katalog([kalender]),
          request: async () => [{ ...row(kalenderstand), source_id: kalender.id, rang: 1 }] });
        A.equal(kontext.belege[0].belegHash, kalenderstand.belegHash);
        A.deepEqual(T.quellenAusgabebelege(kontext, { ...profile, parliamentType: "Landtag" }, now()), []);
        let paket;
        const storage = {
          assertTenant: S.assertTenant,
          listKnowledgeObjectsByIds: require("./fixtures/paket-rechtestand"), getRenderedBriefingV3: async (_id, slot) => slot === B.SLOT ? paket || null : null,
          insertRenderedBriefingV3: async zeile => { paket = structuredClone(zeile); return { saved: true }; }
        };
        const result = await M.speicherePaket({ profile: mandat, userId: mandat.id,
          briefing: { available: false, items: [], currentHelmutState: {}, currentRadarState: {} },
          lageAnsicht: { parlamentsKontext: kontext, vorgaenge: [] }, storage,
          tag: "2026-11-17", now: new Date(now()) });
        A.equal(paket.payload.briefing.amtlicheQuellenbelege[0].belegHash, kalenderstand.belegHash);
        A(belege.passt(result.ausgabeBeleg, paket));
        const vorwert = copy(paket);
        delete paket.payload.briefing.amtlicheQuellenbelege;
        paket.generated_at = paket.payload.erzeugtAm = new Date(now() + 60000).toISOString();
        paket.payload.vorherigerStand = vorwert;
        const paketLeser = require("../lib/helmut/tagespaket-auslieferung");
        paket.payload.quellenStand = paketLeser.quellenStand(paket.payload);
        paket.payload.inhaltHash = B.inhaltHash(paket.payload);
        A.equal(belege.passt(result.ausgabeBeleg, paket), false);
        const L = require("../lib/helmut/briefing-lauf");
        const tag = "2026-11-17";
        const lauf = L.quittung({ tenantId: mandat.id, berlinTag: tag, status: L.STATUS_ERFOLG,
          ausgabeBeleg: result.ausgabeBeleg, erzeugtAm: new Date(now() + 5000) });
        const zeit = now() + 120000;
        A.deepEqual(paketLeser.quittierteFassung(paket, lauf,
          { day: tag, profile: mandat, now: zeit }), vorwert);
        A.equal(paketLeser.quittierteFassung({ ...paket, payload: { ...paket.payload,
          vorherigerStand: { ...vorwert, user_id: "fremdes-mandat" } } }, lauf,
        { day: tag, profile: mandat, now: zeit }), false);
        const job = { id: "00000000-0000-4000-8000-000000000001", idempotency_key: "kalender", tenant_id: null,
          first_due_at: `${tag}T03:00:00Z`, finished_at: new Date(now()).toISOString(), priority: 40,
          status: "erledigt", payload: { art: "geteilt", quelle: kalender } };
        const Q = require("../lib/helmut/quellen-faelligkeit");
        const journal = Q.speicher({ storeId: "offline", request: async (_path, o) => [JSON.parse(o.body)] });
        const bestaetigt = await journal.sichern({ id: job.id, tenantId: null, firstDueAt: job.first_due_at, payload: job.payload },
          { art: "terminstand", belegHash: kalenderstand.belegHash, standHash: kalenderstand.standHash }, now());
        let vollLesungen = 0;
        const abgleichen = (zeile, laufquittung, mitHistorie, statuszeit = () => zeit) =>
          require("../lib/helmut/quellenarchitektur/faelligkeitsabgleich").lese({
          catalog: katalog([kalender]), profiles: [mandat], jetztMs: zeit, now: statuszeit, deadlineAt: zeit + 3000,
          env: { HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_SUPABASE_STORE_ID: "offline" },
          storage: { supabaseRequest: async (path, opts) => {
            const url = new URL(path, "https://example.invalid");
            if (url.pathname === "/rest/v1/rpc/helmut_quellenfaelligkeiten_leseseite") {
              A.deepEqual(Object.fromEntries(url.searchParams), {
                p_ab: "2026-11-10T00:00:00.000Z", order: "id.asc", limit: "500"
              });
              A.deepEqual(opts, { timeoutMs: 3000 });
              return [job];
            }
            if (path.includes("helmut_store?id=in.")) return [{ id: journal.id(job.id), data: bestaetigt }];
            A(path.includes("helmut_store?id=eq.offline-quellenplan-")); return [];
          }, listRenderedBriefingsV3ForTenants: async (ids, slots, day, opts) => {
            A.deepEqual(ids, [mandat.id]); A(slots.includes(L.SLOT_ERFOLG)); A.equal(day, tag);
            A.deepEqual(opts, { ohneKette: true, timeoutMs: 3000 });
            const kurz = copy(zeile);
            delete kurz.payload.vorherigerStand;
            if (mitHistorie) Object.defineProperty(kurz, "ohneKette", { value: true });
            return [kurz, { id: L.laufId(mandat.id, tag), user_id: mandat.id, slot: L.SLOT_ERFOLG, payload: laufquittung }];
          }, listKnowledgeObjectsByIds: require("./fixtures/paket-rechtestand"), getRenderedBriefingV3: async (id, slot, day, opts) => {
            A.equal(id, mandat.id); A.equal(slot, B.SLOT); A.equal(day, tag);
            A.deepEqual(opts, { strict: true, timeoutMs: 3000 });
            vollLesungen++;
            return copy(zeile);
          } }
        });
        const abgleich = await abgleichen(paket, lauf, true);
        A.equal(abgleich.faelligkeiten[0].produkt, "mandatspaket_belegt");
        A.equal(abgleich.faelligkeiten[0].grund, "morgenpaket_verspaetet");
        A.equal(vollLesungen, 1);
        const ohneKette = await abgleichen(vorwert, { ...lauf, ausgabeBeleg: belege.ausPaket(vorwert, 1) }, false);
        A.equal(ohneKette.faelligkeiten[0].produkt, "mandatspaket_belegt");
        const exakt = { ...lauf, erzeugtAm: new Date(zeit).toISOString(), ausgabeBeleg: belege.ausPaket(paket, 2) };
        await abgleichen(paket, exakt, true);
        A.equal(vollLesungen, 1, "Altquittung ohne Historie und exakte V2 brauchen keine Vollzeile");
        await A.rejects(() => abgleichen(paket, lauf, true, () => zeit + (vollLesungen > 1 ? 3000 : 0)),
          /faelligkeitsabgleich-zeitbudget/);
      } finally {
        require.cache[seedPath].exports = vorher;
        if (flag === undefined) delete process.env.HELMUT_QUELLEN_ARBEITSFENSTER;
        else process.env.HELMUT_QUELLEN_ARBEITSFENSTER = flag;
      }
    });
    await test("Exakte BT-Drucksache/Vorgangszuordnung statt Titel, Bundesrat oder fremder Nummer",async()=>{
      A.equal(T.drucksache(doc()),"21/8119");
      const d=doc(),a=await T.mitGespeichertenStaenden([d],deps());A.equal(a[0].parlamentsOriginalbelege[0].dokumentnummer,"21/8119");
      const alt=copy(d);delete alt.raw.helmutDipQuellfelder;A.equal(T.drucksache(alt),null);
      const foreign=doc();foreign.url=foreign.canonical_url="https://dserver.bundestag.de/brd/21/081/2108119.pdf";A.equal(T.drucksache(foreign),null);
      const wrong=copy(original);wrong.fundstelle.pdf_url="https://dserver.bundestag.de/btd/21/081/2108120.pdf";
      const w=D.toRawDocumentRow(Scheduler.dipDocToRawItem(DIP.normalizeDrucksache(wrong)));
      A.equal((await T.mitGespeichertenStaenden([w],deps()))[0].parlamentsOriginalbelege.length,0);
      A.equal(d.parlamentsOriginalbelege,undefined,"Original nicht veraendern");
    });
    await test("Aktuelle Haupt-/Stellvertretungsrolle; Profilwechsel entzieht alte Bindung",async()=>{
      const d=(await T.mitGespeichertenStaenden([doc()],deps()))[0],src={v:[d]};
      const bound=T.fuerMandat(src,profile,new Date(now())).v[0];A.equal(bound.parlamentsBelege[0].rolle,"Hauptausschuss");
      const deputy={parliamentType:"Bundestag",stellvertretende_ausschuesse:["Wirtschaft und Energie"]};
      A.equal(T.fuerMandat(src,deputy,new Date(now())).v[0].parlamentsBelege[0].rolle,"Stellvertretung");
      for(const p of [{parliamentType:"Bundestag",committees:["Gesundheit"]},{...profile,parliamentType:"Landtag"},{}])
        A.equal(T.fuerMandat({v:[bound]},p,new Date(now())).v[0].parlamentsBelege,undefined);
      A.equal(d.parlamentsBelege,undefined);
      const changed=copy(d);changed.parlamentsOriginalbelege[0].sitzungen[0].tops[0].fristen[0].tag="2026-11-17";
      A.equal(T.fuerMandat({v:[changed]},profile,new Date(now())).v[0].parlamentsBelege,undefined);
    });
    await test("Lage/Radar/Briefing erhalten begrenzte Angaben; kein neuer Tagesauftrag",async()=>{
      const d=(await T.mitGespeichertenStaenden([doc()],deps()))[0];
      const ko={id:"ko-synth",vorgang_id:"vg-synth",status:"neu",understanding_status:"complete",display_title:d.title};
      const input={profile,now:new Date(now()),decisions:[{knowledge_object_id:ko.id,score:50,decision:"Beobachten",matched_features:[]}],kosById:{[ko.id]:ko},sourcesByVorgang:{[ko.vorgang_id]:[d]}};
      const radar=R.buildCurrentRadarState(input);A(radar.articles[0].parlamentsBelege);
      const brief=C.toBriefingContractV3(input);A.equal(brief.currentHelmutState.primaryItem,null);
      const bound=T.fuerMandat(input.sourcesByVorgang,profile,input.now)[ko.vorgang_id][0];
      const source=C.buildSources(ko,[bound])[0];A(source.parlamentsBelege);A(L.mapSource(bound).parlamentsBelege);
      const ui=client(),html=ui.renderDipBeratungsstand(source,source.url);
      A(html.includes("data-parlamentsbeleg"));A(html.includes("abgelaufen"));A(html.includes("Kein persönlicher Anwesenheits- oder Handlungsauftrag"));
      A(!html.includes("00:00"));A(!html.includes("Tagespriorität"));
      A.equal(ui.renderDipBeratungsstand(source,"https://fremd.test/"),"");
      const ctx=await T.leseKontext(profile,deps()),markup=ui.renderParlamentsKontext(ctx);
      A(markup.includes("keine Zuordnung zu einer bestimmten Meldung"));A.equal((markup.match(/data-parlamentskontext/g)||[]).length,1);
    });
    await test("Belegter Ausschuss-TOP trägt Briefing und bleibt an den aktuellen Originalstand gebunden", async () => {
      const speichere = (inhalt, gelesenAm = new Date(now()).toISOString()) => {
        const pdf = E.tagesordnung(q, { url: pd().url, listedDay: "2026-11-06", listedMeeting: "59", revision: 0, visibility: "oeffentlich" },
          Buffer.from(inhalt), [inhalt]);
        return [row(E.baueStand(q, [pdf], gelesenAm, "a".repeat(64)))];
      };
      const inhalt = text.replace("11. November", "19. November").replace("11.11.2026", "18.11.2026, 11:00 Uhr");
      stored = speichere(inhalt);
      const [d] = await T.mitGespeichertenStaenden([doc()], deps());
      const ko = { id: "ko-synth", vorgang_id: "synth", status: "neu", understanding_status: "complete", display_title: d.title };
      const input = { profile, now: new Date(now()), decisions: [{ knowledge_object_id: ko.id, score: 50, decision: "Beobachten" }],
        kosById: { [ko.id]: ko }, sourcesByVorgang: { synth: [d] } };
      const briefing = C.toBriefingContractV3(input), stand = briefing.currentHelmutState;
      const anlass = stand.tagesAnlass;
      A.equal(stand.primaryItem.id, "synth");
      A.equal(anlass.art, "kommende-frist");
      A.equal(anlass.beleg.terminOriginal.dipVorgangId, original.vorgangsbezug[0].id);
      A.equal(anlass.beleg.terminOriginal.url, pd().url);
      A.equal(anlass.beleg.url, d.url);
      const html = client().renderUiBriefingHero(stand);
      A(html.includes(pd().url)); A(html.includes("Amtlicher Terminbeleg")); A(!html.includes("<blockquote>"));
      const lesen = (quellen, p = profile, zeit = input.now) => C.pruefeGespeichertenHelmutStand(stand, p, zeit, quellen);
      A.equal(lesen(input.sourcesByVorgang).abgewiesen, false);
      A.equal(lesen({}).abgewiesen, true);
      A.equal(lesen(input.sourcesByVorgang, { ...profile, committees: ["Gesundheit"] }).abgewiesen, true);
      A.equal(lesen(input.sourcesByVorgang, profile, new Date("2026-11-18T10:00:00Z")).abgewiesen, true);
      const B = require("../lib/helmut/briefing-speicher"), Paket = require("../lib/helmut/tagespaket-auslieferung");
      const rows = new Map(), storage = { assertTenant: S.assertTenant,
        listKnowledgeObjectsByIds: require("./fixtures/paket-rechtestand"), getRenderedBriefingV3: async (id, slot, day) => copy(rows.get(`bf-${id}-${slot}-${day}`) || null),
        insertRenderedBriefingV3: async r => { rows.set(r.id, copy(r)); return { saved: true }; },
        getPruefSourcesByVorgaenge: async ids => {
          A.deepEqual(ids, [{ id: ko.id, vorgang_id: ko.vorgang_id }]);
          return { synth: await T.mitGespeichertenStaenden([doc()], deps()) };
        }
      };
      A.deepEqual([...Paket.vorgangIds({ beleg: anlass.beleg })], []);
      const paketAuftrag = { profile, userId: profile.id, storage, now: input.now };
      await B.materialisiere({ ...paketAuftrag, briefing });
      const vorher = copy([...rows]);
      const live = () => Paket.lese(paketAuftrag);
      const explizit = (auswahl, zeit) => normaleAppAusgabe(null, { suche: `?${auswahl}=2026-11-17`, storage, zeit });
      const auswahl = ["gespeichert", "aktuellGespeichert"];
      A.equal((await live()).briefing.currentHelmutState.tagesAnlass.beleg.terminOriginal.url, pd().url);
      for (const modus of auswahl) {
        const out = await explizit(modus);
        A.equal(out.currentHelmutState.tagesAnlass.beleg.terminOriginal.url, pd().url);
        A.equal(out.gespeicherterNachweis.inhaltHash, vorher[0][1].payload.inhaltHash);
        const heuteOffen = await explizit(modus, Date.parse("2026-11-18T08:00:00Z"));
        A.equal(heuteOffen.currentHelmutState.tagesAnlass?.art, "heutige-frist");
        A.deepEqual(heuteOffen.currentHelmutState.tagesAnlass.beleg.terminOriginal, anlass.beleg.terminOriginal);
        const abgelaufen = await explizit(modus, Date.parse("2026-11-18T10:00:00Z"));
        A.equal(abgelaufen.currentHelmutState.primaryItem, null);
        A.equal(abgelaufen.currentHelmutState.recommendation, "");
      }
      stored = speichere(inhalt.replace("19. November", "20. November"));
      A.equal(lesen({ synth: await T.mitGespeichertenStaenden([doc()], deps()) }).abgewiesen, true);
      A.equal((await live()).briefing.currentHelmutState.primaryItem, null);
      for (const modus of auswahl) A.equal((await explizit(modus)).currentHelmutState.primaryItem, null);
      A.deepEqual([...rows], vorher);
      stored = speichere(inhalt);
      const mitFreigabe = require.cache[seedPath].exports;
      require.cache[seedPath].exports = ohneFreigabe;
      try {
        A.equal(T.terminAnlaesse(d, profile, input.now).length, 0);
        A.equal((await live()).briefing.currentHelmutState.primaryItem, null);
        for (const modus of auswahl) A.equal((await explizit(modus)).currentHelmutState.primaryItem, null);
      } finally { require.cache[seedPath].exports = mitFreigabe; }
      stored = [];
      for (const modus of auswahl) A.equal((await explizit(modus)).currentHelmutState.primaryItem, null);
      A.deepEqual([...rows], vorher);
      stored = speichere(inhalt.replace("BT-Drucksache 21/8119", "BT-Drucksache 21/8118"));
      A.equal(lesen({ synth: await T.mitGespeichertenStaenden([doc()], deps()) }).abgewiesen, true);
      stored = speichere(inhalt.replace("59. Sitzung", "58. Sitzung"));
      const [konflikt] = await T.mitGespeichertenStaenden([doc()], deps());
      A.equal(T.terminAnlaesse(konflikt, profile, input.now).length, 0);
      stored = speichere(inhalt.split("\nVoten angefordert")[0]);
      const [sitzung] = await T.mitGespeichertenStaenden([doc()], deps());
      A.equal(T.terminAnlaesse(sitzung, profile, input.now)[0].art, "bevorstehender-schritt");
      A.equal(T.terminAnlaesse(sitzung, profile, new Date(now() + 86400001)).length, 0);
      stored = speichere(inhalt.replace("BT-Drucksache 21/8119", "BT-Drucksachen 21/8119, 21/8120"));
      const [mehrfach] = await T.mitGespeichertenStaenden([doc()], deps());
      A.equal(mehrfach.parlamentsOriginalbelege[0].sitzungen[0].tops[0].fristen.length, 0);
      A.equal(T.terminAnlaesse(mehrfach, profile, input.now)[0].art, "bevorstehender-schritt");
    });
    await test("Die Rechteliste lässt Termin und Tagesordnungspunkt in Briefing, Lage und Radar stehen", async () => {
      const Rechte = require("../lib/helmut/quellenrechte-anzeige"), M = require("../lib/helmut/radar-veroeffentlichungen");
      const inhalt = text.replace("11. November", "19. November").replace("11.11.2026", "18.11.2026, 11:00 Uhr");
      const pdf = E.tagesordnung(q, { url: pd().url, listedDay: "2026-11-16", listedMeeting: "59", revision: 0, visibility: "oeffentlich" },
        Buffer.from(inhalt), [inhalt]);
      stored = [row(E.baueStand(q, [pdf], new Date(now()).toISOString(), "a".repeat(64)))];
      // Das Original dieses Wegs, abgelegt wie jeder Beitrag: Die Vergleichsadresse steht ohne „www.“.
      const abgelegt = D.toRawDocumentRow({ title: "Tagesordnung der 59. Sitzung", url: pdf.url, sourceId: q.id, sourceName: "Deutscher Bundestag",
        publishedAt: "2026-11-16", linkType: "direct" });
      A.equal(abgelegt.canonical_url, pdf.url.replace("www.", ""));
      A.equal(Rechte.beitragsrecht({ ...abgelegt, source_id: q.id }), "frei");
      A.equal(Rechte.beitragsrecht({ ...abgelegt, source_id: "bt-fach-beispiel-rss" }), "nein", "Nur der Faktenweg ist erlaubt");
      // Der Kundenweg: gespeicherter Terminstand an der Drucksache, danach die Rechteliste, danach die drei Ansichten.
      const ko = { id: "ko-synth", vorgang_id: "synth", status: "neu", understanding_status: "complete", display_title: original.titel };
      const quellen = Rechte.jeVorgang({ synth: await T.mitGespeichertenStaenden([doc()], deps()) });
      const zeit = new Date(now()), briefing = C.toBriefingContractV3({ profile, now: zeit, kosById: { [ko.id]: ko }, sourcesByVorgang: quellen,
        decisions: [{ knowledge_object_id: ko.id, score: 50, decision: "Beobachten" }] });
      const kontext = await T.leseKontext(profile, deps());
      const lage = { available: true, paragraphs: [], parlamentsKontext: kontext, vorgaenge: [{ vorgangId: "synth", displayTitle: ko.display_title,
        sources: [L.mapSource(T.fuerMandat(quellen, profile, zeit).synth[0])] }, { vorgangId: "vg-gesperrt", displayTitle: "Gesperrt", sources: [] }] };
      // Auch ein gespeichertes Paket, das beim Lesen einen anderen Vorgang verliert, behält die Termine.
      const rechtestand = { vorgaenge: new Set(["vg-gesperrt"]), frei: new Set() };
      const gelesen = { ...Rechte.bereinigeBriefing(briefing, rechtestand, zeit), lageBriefing: Rechte.bereinigeLage(lage, rechtestand) };
      const termin = gelesen.currentHelmutState.tagesAnlass.beleg.terminOriginal;
      A.equal(gelesen.currentHelmutState.primaryItem.id, "synth"); A.equal(termin.url, pdf.url);
      A.equal(gelesen.lageBriefing.vorgaenge.length, 1); A.deepEqual(gelesen.lageBriefing.parlamentsKontext, kontext);
      const [beleg] = gelesen.lageBriefing.vorgaenge[0].sources[0].parlamentsBelege;
      A.equal(beleg.sourceId, q.id); A.equal(beleg.sitzungen[0].tops.length, 1); A.equal(kontext.belege[0].sitzungen[0].beginn, beleg.sitzungen[0].beginn);
      const radar = M.ergaenze(gelesen, [], zeit, profile).currentRadarState;
      const [karte] = (radar.anzeige || radar).environment.committees.filter(k => k.beobachtungsBeleg?.art === "geplanter-ausschusstermin");
      A.equal(karte.sourceUrl, pdf.url); A.equal(karte.beobachtungsBeleg.beginn, beleg.sitzungen[0].beginn);
    });
    await test("Neue Fassung mit abweichendem oder unklarem Tag sperrt den alten Termin derselben Sitzung", async () => {
      const inhalt = text.replace("11. November", "19. November").split("\nVoten angefordert")[0];
      const link = { url: pd().url, listedDay: "2026-11-06", listedMeeting: "59", revision: 0, visibility: "oeffentlich" };
      const grundfassung = E.tagesordnung(q, link, Buffer.from(inhalt), [inhalt]);
      const anders = inhalt.replace("Mitteilung", "1. Änderungsmitteilung\nDie Tagesordnung wird wie folgt neu gefasst:")
        .replace("19. November", "20. November").replace("21/8119", "21/8118");
      const neufassung = E.tagesordnung(q, { ...link, url: link.url.replace("fixture.pdf", "neufassung.pdf"), revision: 1 },
        Buffer.from(anders), [anders]);
      const jetzt = new Date(now());
      const anlaesse = async (...originale) => {
        stored = [row(E.baueStand(q, [grundfassung, ...originale], jetzt.toISOString(), "a".repeat(64)))];
        const [d] = await T.mitGespeichertenStaenden([doc()], deps());
        return T.terminAnlaesse(d, profile, jetzt).map(a => a.termin);
      };
      A.deepEqual(await anlaesse(), ["2026-11-19"]);
      A.deepEqual(await anlaesse(neufassung), []);
      const unklar = anders.replace("Berlin, den 5.", "Berlin, den 6.").replace(", 10:30 Uhr", ", um 09:00 Uhr");
      const leseUnklar = (pdf, listedMeeting) => E.tagesordnung(q,
        { ...link, url: neufassung.url, listedMeeting, revision: 1, meetingDay: "2026-11-20" }, Buffer.from(pdf), [pdf]);
      const unklareNeufassung = leseUnklar(unklar, "59");
      A.equal(unklareNeufassung.meetings[0].day, null);
      A.deepEqual(await anlaesse(unklareNeufassung), []);
      A.deepEqual(await anlaesse(leseUnklar(unklar, null)), []);
      const andereSitzung = leseUnklar(unklar.replace("59. Sitzung", "60. Sitzung"), "60");
      A.deepEqual(await anlaesse(andereSitzung), ["2026-11-19"]);
      const gueltig = anders.replace("20. November", "19. November").replace("21/8118", "21/8119");
      const spaetereFassung = E.tagesordnung(q, { ...link, url: neufassung.url, revision: 1 }, Buffer.from(gueltig), [gueltig]);
      const frueherUnklar = inhalt.replace("Berlin, den 5.", "Berlin, den 4.").replace(", 10:30 Uhr", ", um 10:30 Uhr");
      const alteFassung = E.tagesordnung(q, { ...link, url: link.url.replace("fixture.pdf", "alte-fassung.pdf") },
        Buffer.from(frueherUnklar), [frueherUnklar]);
      A.deepEqual(await anlaesse(spaetereFassung, alteFassung), ["2026-11-19"]);

      // Die Listenfassung 2 widerspricht der im PDF ausdrücklich genannten Fassung 1.
      const widerspruch = anders.replace(", 10:30 Uhr", ", um 09:00 Uhr");
      const zweiteFassung = E.tagesordnung(q, {
        ...link, url: link.url.replace("fixture.pdf", "zweite-fassung.pdf"), revision: 2, meetingDay: "2026-11-20",
      }, Buffer.from(widerspruch), [widerspruch]);
      A.equal(zweiteFassung.publishedDay, spaetereFassung.publishedDay);
      A.equal(zweiteFassung.meetings[0].day, null);
      A(zweiteFassung.conflicts.includes("fassungsnummer-widerspruch"));
      A.deepEqual(await anlaesse(spaetereFassung, zweiteFassung), []);
      const ohnePdfNummer = widerspruch.replace("1. Änderungsmitteilung", "Änderungsmitteilung");
      const listenfassung = E.tagesordnung(q, { ...link, url: zweiteFassung.url, revision: 2 },
        Buffer.from(ohnePdfNummer), [ohnePdfNummer]);
      A(!listenfassung.conflicts.includes("fassungsnummer-widerspruch"));
    });
    await test("Native Lage liefert den getrennten Mandatskontext auch ohne belegte Tagesprioritaet",async()=>{
      const env = { HELMUT_SUPABASE_STORE_ID: "offline", HELMUT_STORAGE_BACKEND: "supabase", HELMUT_V3_STORE: "off",
        SUPABASE_URL: "https://offline.invalid", SUPABASE_SERVICE_ROLE_KEY: "offline" };
      const prior = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
      Object.assign(process.env, env);
      try{
        const result=await L.buildLageBriefing(profile,{now:new Date(now())});
        A(result.parlamentsKontext);A.equal(result.parlamentsKontext.belege[0].rolle,"Hauptausschuss");
        A.equal(result.parlamentsKontext.belege[0].belegHash,stand().belegHash);
        browserHtml=client().renderParlamentsKontext(result.parlamentsKontext);
        A(browserHtml.includes("data-parlamentskontext"));A(browserHtml.includes("abgelaufen"));
        A.equal((await L.buildLageBriefing({...profile,parliamentType:"Landtag"},{now:new Date(now())})).parlamentsKontext,undefined);
      }finally{for(const [key, value] of Object.entries(prior)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }}
    });
    await test("Alte Quellbeobachtung und Profilcache machen eine vergangene Frist nicht aktuell",async()=>{
      const s=E.baueStand(q,[pd()],"2026-11-10T12:00:00.000Z","a".repeat(64));stored=[row(s)];
      const d=(await T.mitGespeichertenStaenden([doc()],deps()))[0];
      const b=T.fuerMandat({v:[d]},profile,new Date(now())).v[0].parlamentsBelege[0];
      A.equal(b.aktuell,false);A.equal(b.sitzungen[0].tops[0].fristen[0].status,"abgelaufen");
      A(client().renderParlamentsOriginale([b]).includes("Kein aktueller Stand bestätigt"));
    });
    await test("Native Sammel- und Einzelquellen transportieren Terminbelege nur per GET",async()=>{
      const keys=["SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY","HELMUT_V3_STORE","HELMUT_SUPABASE_STORE_ID","HELMUT_STORAGE_BACKEND"];
      const previous=Object.fromEntries(keys.map(k=>[k,process.env[k]])),oldFetch=global.fetch;
      Object.assign(process.env,{SUPABASE_URL:"https://offline.invalid",SUPABASE_SERVICE_ROLE_KEY:"offline",HELMUT_V3_STORE:"1",HELMUT_SUPABASE_STORE_ID:"offline",HELMUT_STORAGE_BACKEND:"supabase"});
      const d=doc(),json=v=>new Response(JSON.stringify(v));
      global.fetch=async(url,options={})=>{A.equal(new URL(url).origin,"https://offline.invalid");A(!options.method||options.method==="GET");
        if(new URL(url).pathname==="/rest/v1/helmut_ko_quellen")return json([{raw_documents:d}]);
        if(new URL(url).pathname==="/rest/v1/knowledge_objects")return json([{id:"ko-synth",vorgang_id:"synth",ko_document_links:[{raw_document_id:d.id,raw_documents:d}]}]);
        throw Error("Unerwarteter Transport: "+new URL(url).pathname);};
      try{
        const single=await S.getSourcesForVorgang("synth",{strict:true});A(single[0].parlamentsOriginalbelege.length);
        const batch=await S.getPruefSourcesByVorgaenge([{id:"ko-synth",vorgang_id:"synth"}]);A(batch.synth[0].parlamentsOriginalbelege.length);
        const source={name:"DIP",url:d.url,title:d.title,publishedAt:d.published_at,quelleId:d.id};
        const paket={gespeicherterNachweis:{inhaltHash:"deklarierter-unveraenderter-testhash"},
          currentHelmutState:{primaryItem:null,recommendation:""},
          lageBriefing:{available:true,vorgaenge:[{vorgangId:"synth",displayTitle:"Bestehender Titel",displaySummary:"Bestehender unveraenderter Text",sources:[source]}]}};
        const vorher=JSON.stringify(paket),out=await normaleAppAusgabe(paket);
        A(out.lageBriefing.parlamentsKontext);A(out.lageBriefing.vorgaenge[0].sources[0].parlamentsBelege);
        A.equal(out.lageBriefing.vorgaenge[0].displaySummary,"Bestehender unveraenderter Text");
        A.deepEqual(out.gespeicherterNachweis,paket.gespeicherterNachweis);A.equal(JSON.stringify(paket),vorher);
        A.equal(out.currentHelmutState.primaryItem,null);A.equal(out.currentHelmutState.recommendation,"");
      }finally{global.fetch=oldFetch;for(const[k,v]of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
    });
    await test("Plenarprogramm erhaelt vier Sitzungen ohne erfundene TOP-/Tageszuordnung; Wochenende exklusiv",async()=>{
      const extra=[E.QUELLEN[3],E.QUELLEN[4]],currentSeed=require.cache[seedPath].exports;
      require.cache[seedPath].exports={...currentSeed,BUNDESTAG_TERMINE_NUTZUNGSBELEGE:[approval,...extra.map(s=>({...approval,id:s.id,url:s.url}))]};
      try{
        const page="Tagesordnung Stand: 12. November 2026\n"+[110,111,112,113].map((n,i)=>`${n}. Sitzung des Deutschen Bundestages\nam Dienstag, dem ${24+i}. November 2026, ${9+i} Uhr`).join("\n")
          +"\nTagesordnungspunkt 9\nSynthetischer Testgegenstand\nDrucksache 21/8119";
        const plenum=E.tagesordnung(extra[0],{url:"https://www.bundestag.de/resource/blob/999998/fixture.pdf",listedMeeting:null,revision:0,visibility:"oeffentlich"},Buffer.from("%PDF-Plenum-Fiktion"),[page]);
        const ics=Buffer.from("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:fixture.test\r\nDTSTAMP:20251216T100654Z\r\nDTSTART;VALUE=DATE:20261123\r\nDTEND;VALUE=DATE:20261128\r\nSUMMARY:Sitzungswoche Deutscher Bundestag\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n");
        const calendar=E.kalender(extra[1],{url:"https://www.bundestag.de/resource/blob/999997/fixture.ics"},ics);
        const stands=[stand(),E.baueStand(extra[0],[plenum],new Date(now()).toISOString(),"a".repeat(64)),E.baueStand(extra[1],[calendar],new Date(now()).toISOString(),"a".repeat(64))];
        const options={...deps(),katalog:()=>katalog([q,...extra]),
          request:async(endpoint,opts={})=>{
            A(!opts.method||opts.method==="GET");
            const ids = new URL(endpoint,"https://offline.invalid").searchParams.get("p_quellen").slice(1, -1).split(",");
            return ids.flatMap(id => stands.filter(s => s.sourceId === id)
              .map((s, i) => ({ ...row(s), source_id: id, rang: i + 1 })));
          }};
        const ctx=await T.leseKontext(profile,options),p=ctx.belege.find(b=>b.art==="plenum"),cal=ctx.belege.find(b=>b.art==="kalender");
        A.equal(p.sitzungen.length,4);A(p.sitzungen.every(m=>m.tops.length===0));A.equal(p.sitzungszuordnung,"unbekannt");
        A.equal(cal.termine[0].von,"2026-11-23");A.equal(cal.termine[0].bisExklusiv,"2026-11-28");A.equal(cal.termine[0].ganztags,true);
        const h=client().renderParlamentsKontext(ctx);A(h.includes("Sitzungswoche 23.11.2026 bis 27.11.2026; geplant."));A(!/exklusiv|\d{4}-\d\d-\d\d[T<\s]/.test(h));A(h.includes("Zuordnung dieser Drucksache zu einem einzelnen Sitzungstag oder TOP nicht bestätigt"));
        const raw=(await T.mitGespeichertenStaenden([doc()],options))[0];A(!raw.parlamentsOriginalbelege.some(b=>b.art==="kalender"));
      }finally{require.cache[seedPath].exports=currentSeed;}
    });
    await test("Komplettdatei und Einzeltag: Jede Plenarsitzung trägt ihre eigene Nummer, im Zweifel keine",async()=>{
      const pq=E.QUELLEN[3],currentSeed=require.cache[seedPath].exports,basis="https://www.bundestag.de/resource/blob/";
      require.cache[seedPath].exports={...currentSeed,BUNDESTAG_TERMINE_NUTZUNGSBELEGE:[approval,{...approval,id:pq.id,url:pq.url}]};
      try{
        const sitzung=(n,tag,uhr=9)=>`${n}. Sitzung des Deutschen Bundestages\nam Dienstag, dem ${tag}. November 2026, ${uhr} Uhr`;
        const lies=(liste)=>{
          const html=liste.map(d=>`<a href="${basis}${d.pfad}">${d.text}</a>`).join(""),links=E.dokumentLinks(pq,html);
          const docs=links.map((l,i)=>{const seite="Tagesordnung Stand: 12. November 2026\n"+liste[i].sitzungen.join("\n")+"\nDrucksache 21/8119";
            return E.tagesordnung(pq,l,Buffer.from("%PDF-"+i),[seite]);});
          return E.baueStand(pq,docs,new Date(now()).toISOString(),"a".repeat(64));
        };
        const zeige=async liste=>{
          const s=lies(liste);
          const ctx=await T.leseKontext(profile,{...deps(),katalog:()=>katalog([q,pq]),request:async(endpoint)=>
            new URL(endpoint,"https://offline.invalid").searchParams.get("p_quellen").slice(1,-1).split(",").filter(id=>id===pq.id).map(id=>({...row(s),source_id:id,rang:1}))});
          const b=ctx.belege.find(b=>b.art==="plenum");
          return {b,html:client().renderParlamentsKontext(ctx),kurz:b.sitzungen.map(m=>[m.kennung,m.stand,m.beginn])};
        };
        const komplett={pfad:"1/Tagesordnung-komplett.pdf",text:"Tagesordnung komplett (110. - 112. Sitzung)",sitzungen:[sitzung(110,24,13),sitzung(111,25),sitzung(112,26)]};
        const einzel={pfad:"2/Tagesordnung-tagesaktuell-Mi-.pdf",text:"Tagesordnung Mittwoch (110. Sitzung)",sitzungen:[sitzung(110,24,13)]};
        const soll=[["110|2026-11-24","geplant","2026-11-24T12:00:00.000Z"],["111|2026-11-25","geplant","2026-11-25T08:00:00.000Z"],["112|2026-11-26","geplant","2026-11-26T08:00:00.000Z"]];
        for(const liste of [[komplett],[komplett,einzel],[einzel,komplett]]){
          const {kurz,html}=await zeige(liste);A.deepEqual(kurz.sort(),soll,liste.length+" Dateien");
          A.equal((html.match(/Sitzung 112;/g)||[]).length,1);A.equal((html.match(/Sitzung 110;/g)||[]).length,1);
        }
        // Der Linktext nennt Sitzungen, die im Dokument nicht stehen: keine Nummer, kein Termin.
        const fremd=await zeige([{...komplett,text:"Tagesordnung komplett (114. - 116. Sitzung)"}]);
        A(fremd.kurz.every(([kennung,stand,beginn])=>!/^\d/.test(kennung)&&stand==="ungeklaert"&&beginn===null));A(!/Sitzung 11\d;/.test(fremd.html));
        // Komplettdatei und Einzeltag nennen für denselben Tag verschiedene Nummern oder Zeiten.
        const nummer=await zeige([komplett,{...einzel,text:"Tagesordnung Mittwoch (109. Sitzung)",sitzungen:[sitzung(109,24,13)]}]);
        A.deepEqual(nummer.kurz.filter(k=>k[0].endsWith("2026-11-24")),[["offen|2026-11-24","ungeklaert",null]]);
        const uhrzeit=await zeige([komplett,{...einzel,sitzungen:[sitzung(110,24,10)]}]);
        A.deepEqual(uhrzeit.kurz.filter(k=>k[0].endsWith("2026-11-24")),[["110|2026-11-24","ungeklaert",null]]);
      }finally{require.cache[seedPath].exports=currentSeed;}
    });
    await test("Nummern-/Fassungskonflikt zeigt Originalangaben, aber keine aktuelle Frist",async()=>{
      const d=pd();d.conflicts.push("sitzungsnummer-widerspruch");stored=[row(E.baueStand(q,[d],new Date(now()).toISOString(),"a".repeat(64)))];
      const b=(await T.leseKontext(profile,deps())).belege[0];A.equal(b.sitzungen[0].stand,"ungeklaert");A.equal(b.sitzungen[0].tops.length,0);
      const h=client().renderParlamentsOriginale([b]);A(h.includes("Sitzungszuordnung ungeklärt"));A(h.includes("Original nennt Sitzung 59"));A(!h.includes("TOP 1"));
    });
    await test("Widerruf der Nutzungsfreigabe entfernt auch gecachte Metadaten",async()=>{
      const d=(await T.mitGespeichertenStaenden([doc()],deps()))[0];
      const bound=T.fuerMandat({v:[d]},profile,new Date(now())).v[0];
      const context=await T.leseKontext(profile,deps());
      require.cache[seedPath].exports=ohneFreigabe;
      A.deepEqual(T.anzeige(bound,bound.url),{});A.equal(await T.leseKontext(profile,deps()),null);
      const previous={lageBriefing:{parlamentsKontext:context}};
      A.equal((await T.ergaenzeAusgabe(previous,profile,deps())).lageBriefing.parlamentsKontext,undefined);
      A(previous.lageBriefing.parlamentsKontext,"Gespeicherte Eingabe bleibt erhalten");
    });
  }finally{require.cache[seedPath].exports=savedSeed;S.supabaseRequest=oldRequest;S.listSourceArchitectureRows=oldCatalog;}
  const { havel, bundestag } = require("./fixtures/amtliche-serien");
  const havelBeleg = { art: "kommunales-amtsblatt", originalUrl: havel.url, publikationstag: havel.tag,
    ausgabenummer: "31", ausgabejahr: "2026", kommunaleBeschluesse: [{ sitzungstag: "2026-11-25", nummer: "207/2026" }] };
  const pardokBeleg = { art: "drucksache", dokumentdatum: "2026-12-09",
    originalUrl: "https://pardok.parlament-berlin.de/starweb/adis/citat/VT/20/DruckSachen/d20-111.pdf",
    pardok: { datensatzUrl: "https://pardok.parlament-berlin.de/api/v1/drucksache/D-460811",
      lizenzUrl: "https://www.govdata.de/dl-de/by-2-0" } };
  const dipDokument = "https://dserver.bundestag.de/btd/21/075/2107570.pdf";
  const abstimmungsbeleg = { dokumentUrl: dipDokument, dokumentnummer: "21/7570", buchstabe: null,
    datum: "2026-12-09", originalUrl: bundestag.url, abstimmungsnummer: 1, sitzung: 114,
    stimmen: { abgegeben: 591, nichtAbgegeben: 39, ja: 356, nein: 225, enthaltungen: 10, ungueltig: 0 } };
  const renderLand = (land, beleg) => client().renderParlamentsKontext({ version: 1, ebene: "land", land,
    coverage: "partial", belege: [beleg] });
  let serienBrowserHtml = "";
  await test("Reguläre Serienbelege zeigen Originale, kommunalen Bezug und PARDOK-Attribution", async () => {
    const havelMarkup = renderLand("brandenburg", havelBeleg);
    const pardokMarkup = renderLand("berlin", pardokBeleg);
    const bundMarkup = client().renderDipBeratungsstand({ dipAbstimmungen: [abstimmungsbeleg] }, dipDokument);
    A(havelMarkup.includes("Beschluss 207/2026") && havelMarkup.includes(havel.url));
    A.equal(renderLand("berlin", havelBeleg), "");
    A.equal(renderLand("brandenburg", { ...havelBeleg, ausgabenummer: "30" }), "");
    A(pardokMarkup.includes(pardokBeleg.pardok.datensatzUrl) && pardokMarkup.includes("dl-de/by-2-0"));
    A(!renderLand("berlin", { ...pardokBeleg, pardok: { ...pardokBeleg.pardok, datensatzUrl: "https://example.invalid/" } })
      .includes("PARDOK-Datensatz"));
    A(bundMarkup.includes("356 Ja, 225 Nein, 10 Enthaltungen") && bundMarkup.includes(bundestag.url));
    A.equal(client().renderDipBeratungsstand({ dipAbstimmungen: [abstimmungsbeleg] }, dipDokument.replace("7570", "7571")), "");
    A.equal(client().renderDipBeratungsstand({ dipAbstimmungen: [{ ...abstimmungsbeleg,
      stimmen: { ...abstimmungsbeleg.stimmen, ja: 999 } }] }, dipDokument), "");
    const WP8 = require("../lib/helmut/brandenburg-wp8-serienstand");
    const { wp8 } = require("./fixtures/amtliche-serien");
    const wp8Beleg = { art: "drucksache", originalUrl: wp8.original, dokumentnummer: "8/2701",
      dokumentdatum: "2026-12-11", titel: "Synthetischer WP8-Titel", wp8: { datensatzUrl: WP8.URL, begrenzt: true } };
    const wp8Markup = renderLand("brandenburg", wp8Beleg);
    A(wp8Markup.includes("Drucksache (PDF) · 8/2701") && wp8Markup.includes("Umfang begrenzt.")
      && wp8Markup.includes("Synthetischer WP8-Titel") && wp8Markup.includes(wp8.original) && wp8Markup.includes(WP8.URL));
    const wp8Escaped = renderLand("brandenburg", { ...wp8Beleg, titel: "<script>x</script>" });
    A(wp8Escaped.includes("&lt;script&gt;") && !wp8Escaped.includes("<script>"));
    A.equal(renderLand("brandenburg", { ...wp8Beleg, titel: { falsch: true } }), "");
    A.equal(renderLand("brandenburg", { ...wp8Beleg, titel: "x".repeat(501) }), "");
    const wp8Grenze = "a".repeat(499) + "\u{1F642}";
    A(renderLand("brandenburg", { ...wp8Beleg, titel: wp8Grenze }).includes(wp8Grenze));
    A.equal(renderLand("brandenburg", { ...wp8Beleg, titel: "a".repeat(500) + "\u{1F642}" }), "");
    A(!renderLand("brandenburg", { ...wp8Beleg, wp8: { datensatzUrl: "https://example.invalid/" } }).includes("WP8-Metadaten"));
    serienBrowserHtml = havelMarkup + pardokMarkup + bundMarkup + wp8Markup;
  });
  await test("WP8 trägt nur zur Lage bei; Radar und Briefing binden keinen WP8-Kontext", async () => {
    const WP8 = require("../lib/helmut/brandenburg-wp8-serienstand");
    const M = require("../lib/helmut/radar-veroeffentlichungen");
    const { wp8 } = require("./fixtures/amtliche-serien");
    const mandat = { id: "synthetisches-wp8-mandat", fullName: "Synthetisches WP8-Mandat",
      party: "SPD", faction: "SPD", profileActive: true, parliamentType: "Landtag",
      state: "Brandenburg", wahlperiode: 8, committees: ["Finanzen"] };
    const zeitMs = Date.parse("2026-12-12T10:00:00.000Z");
    const row = D.toRawDocumentRow(WP8.serienRohdokument({ url: WP8.URL, xml: wp8.xml("2026-12-11"),
      abgerufenAm: "2026-12-12T08:00:00.000Z" }));
    const storage = {
      supabaseRequest: async endpoint => {
        const query = new URL(endpoint, "https://offline.invalid").searchParams;
        A.equal(query.get("source_id"), "eq.bb-plenum");
        A.equal(query.get("url"), "eq." + WP8.URL);
        A.equal(query.get("limit"), "2");
        return [{ ...row, stand: row.raw[WP8.ROHFELD] }];
      }
    };
    const briefing = {
      lageBriefing: { available: true, vorgaenge: [] },
      currentHelmutState: { primaryItem: null, items: [] },
      currentRadarState: { status: "fresh", anzeige: {
        environment: { party: [], constituency: [], committees: [] }, articles: [], mentions: [], dynamics: [] } }
    };
    const ausgabe = await T.ergaenzeAusgabe(briefing, mandat, { now: () => zeitMs, storage });
    const kontext = ausgabe.lageBriefing.parlamentsKontext;
    const wp8Beleg = kontext?.belege?.find(beleg => beleg.wp8);
    A(wp8Beleg, "WP8-Beleg erscheint im Lage-Kontext");
    A.equal(wp8Beleg.titel, "Synthetischer Text");
    const lageMarkup = client().renderParlamentsKontext(kontext);
    A(lageMarkup.includes("Amtliche Landesbelege · Brandenburg"));
    A(lageMarkup.includes("data-wp8-serienbeleg"));
    A(lageMarkup.includes("Synthetischer Text"));
    // Briefing: weder der Helmutsstand noch die quellengebundene Briefing-
    // Belegliste (quellenAusgabebelege) uebernehmen WP8.
    A.deepEqual(ausgabe.currentHelmutState, briefing.currentHelmutState);
    A(!JSON.stringify(ausgabe.currentHelmutState).includes("Synthetischer Text"));
    A.deepEqual(T.quellenAusgabebelege(kontext, mandat, zeitMs), []);
    // Radar: ausschussOriginale nutzt ausschliesslich den quellengebundenen
    // Bundestags-Ausschusspfad; WP8 erzeugt keine Radar-Karte und aendert den
    // Radarstand nicht.
    const radarAusgang = { currentRadarState: briefing.currentRadarState, lageBriefing: { parlamentsKontext: kontext } };
    const radar = M.ergaenze(radarAusgang, [], new Date(zeitMs), mandat);
    A.equal(radar, radarAusgang);
    A(!JSON.stringify(radar.currentRadarState).includes("Synthetischer Text"));
    // Protokoll-PDF im gekürzten Stand: der Eintragstitel (Rede) darf nicht als
    // Titel des gesamten Plenarprotokolls erscheinen, wenn das titellose
    // Gesamtprotokoll an der 60er-Grenze fehlt. Drucksachen behalten ihren Titel.
    const plprUrl = "https://www.parlamentsdokumentation.brandenburg.de/starweb/LBB/ELVIS/parladoku/w8/plpr/1.pdf";
    const drsUrl = nr => `https://www.parlamentsdokumentation.brandenburg.de/starweb/LBB/ELVIS/parladoku/w8/drs/ab_2600/${nr}.pdf`;
    const vorgangsXml = (vnr, dokument) => `<Vorgang><VNr>V-${vnr}</VNr><VTypL>Gesetzgebung</VTypL>${dokument}</Vorgang>`;
    const dokumentXml = (art, nr, url, titel) => `<Dokument><Wp>8</Wp><DHerk>BRA</DHerk><DokArt>${art}</DokArt>`
      + `<DokNr>08/${nr}</DokNr><DokDat>11.12.2026</DokDat>`
      + `${titel == null ? "" : `<Titel>${titel}</Titel>`}<LokURL>${url}</LokURL></Dokument>`;
    const andere = Array.from({ length: 59 }, (_, i) => {
      const nr = 1000 + i;
      return vorgangsXml(101 + i, dokumentXml("Drs", nr, drsUrl(nr), `Titel ${nr}`));
    });
    const protokoll = [
      vorgangsXml(100, dokumentXml("PlPr", 1, plprUrl, "Begrüßung und Rede des Alterspräsidenten")),
      vorgangsXml(900, dokumentXml("PlPr", 1, plprUrl, null))
    ];
    const truncatedXml = `<?xml version="1.0" encoding="utf-8" ?><Export aktualisiert="2026-12-12T02:24:18">`
      + `${[...protokoll, ...andere].join("")}</Export>`;
    const truncatedRow = D.toRawDocumentRow(WP8.serienRohdokument({ url: WP8.URL, xml: truncatedXml,
      abgerufenAm: "2026-12-12T08:00:00.000Z" }));
    const truncatedStand = WP8.leseStand(truncatedRow);
    A.equal(truncatedStand.begrenzt, true);
    A.equal(truncatedStand.dokumente.length, 60);
    A(truncatedStand.dokumente.some(d => d.vorgangsnummer === "V-100"
      && d.titel === "Begrüßung und Rede des Alterspräsidenten"));
    A(!truncatedStand.dokumente.some(d => d.vorgangsnummer === "V-900"));
    const truncatedAusgabe = await T.ergaenzeAusgabe(briefing, mandat, { now: () => zeitMs, storage: {
      supabaseRequest: async endpoint => {
        const query = new URL(endpoint, "https://offline.invalid").searchParams;
        A.equal(query.get("source_id"), "eq.bb-plenum");
        A.equal(query.get("url"), "eq." + WP8.URL);
        A.equal(query.get("limit"), "2");
        return [{ ...truncatedRow, stand: truncatedRow.raw[WP8.ROHFELD] }];
      }
    } });
    const truncatedBelege = truncatedAusgabe.lageBriefing.parlamentsKontext.belege;
    const protokollBeleg = truncatedBelege.find(beleg => beleg.originalUrl === plprUrl);
    A(protokollBeleg && protokollBeleg.wp8?.begrenzt === true);
    A.equal(Object.hasOwn(protokollBeleg, "titel"), false);
    A.equal(truncatedBelege.find(beleg => beleg.originalUrl === drsUrl(1000))?.titel, "Titel 1000");
  });
  if(process.argv.includes("--browser")){
    const {spawn}=require("node:child_process"),root=path.resolve(__dirname,".."),runner=fs.readFileSync(path.join(__dirname,"ui-preview-browser-check.js"),"utf8");
    const start=runner.indexOf("class CDP {"),end=runner.indexOf("\nasync function main()",start);
    const CDP=vm.runInNewContext(runner.slice(start,end)+"\nCDP",{setTimeout,clearTimeout});
    const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"parlamentsbelege-browser-"));
    const mac=process.platform==="darwin";
    const chrome=spawn(mac ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/chromium",
      ["--headless",...(mac ? [] : ["--no-sandbox"]),"--disable-dev-shm-usage","--remote-debugging-pipe","--disable-background-networking","--disable-component-update","--disable-sync","--no-first-run","--no-proxy-server","--disable-features=Translate,MediaRouter,OptimizationHints","--user-data-dir="+dir],{env:{PATH:process.env.PATH,HOME:dir},stdio:["ignore","ignore","pipe","pipe","pipe"]});
    chrome.stderr.resume();const cdp=new CDP(chrome);
    const geschlossen = new Promise(resolve => { chrome.once("close", resolve); chrome.once("error", resolve); });
    try{
      const target=await cdp.send("Target.createTarget",{url:"about:blank"}),{sessionId}=await cdp.send("Target.attachToTarget",{targetId:target.targetId,flatten:true});
      await cdp.send("Page.enable",{},sessionId);await cdp.send("Runtime.enable",{},sessionId);await cdp.send("Network.enable",{},sessionId);
      await cdp.send("Network.setBlockedURLs",{urls:["*"]},sessionId);await cdp.send("Network.emulateNetworkConditions",{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0},sessionId);
      const {frameTree}=await cdp.send("Page.getFrameTree",{},sessionId),css=fs.readFileSync(path.join(root,"styles.css"),"utf8");
      for(const width of [390,1280]){
        await cdp.send("Emulation.setDeviceMetricsOverride",{width,height:844,deviceScaleFactor:1,mobile:width<500},sessionId);
        await cdp.send("Page.setDocumentContent",{frameId:frameTree.frame.id,html:`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>${css}</style><main style="padding:16px;max-width:800px">${browserHtml}${landesBrowserHtml}${fraktionsBrowserHtml}${serienBrowserHtml}</main>`},sessionId);
        const state=await cdp.evaluate(sessionId,`(() => {
          document.querySelectorAll("details").forEach(disclosure => disclosure.open = true);
          return {
            count:document.querySelectorAll("[data-parlamentsbeleg]").length,
            nested:document.querySelectorAll("a a").length,
            text:document.body.innerText,
            originalLinks:[...document.querySelectorAll("a[href]")].map(link => link.getAttribute("href")),
            wp8Belege:[...document.querySelectorAll("[data-wp8-serienbeleg]")]
              .map(beleg => beleg.textContent.replace(/\\s+/g, " ").trim()),
            fristzeilen:[...document.querySelectorAll("[data-parlamentsbeleg] li")]
              .map(zeile => zeile.textContent.trim()).filter(zeile => zeile.startsWith("Fristbitte ")),
            width:document.documentElement.scrollWidth,
            view:innerWidth
          };
        })()`);
        A.equal(state.count,16);A.equal(state.nested,0);A(state.text.includes("abgelaufen"));A(state.width<=state.view);
        A(state.text.includes("Amtliche Landesbelege · Berlin"));
        A(state.text.includes("Amtliche Landesbelege · Brandenburg"));
        A(state.text.includes("Im Plenum behandelt"));
        A(state.text.includes("Sitzungsbeginn · 18.11.2026, 11:30 Uhr"));
        A(state.text.includes("Angesetzt 10:00 Uhr · Begonnen 10:05 Uhr · Beendet 12:30 Uhr"));
        A(state.originalLinks.includes(require("../lib/helmut/berlin-hauptausschuss-verlauf").URL));
        A(state.originalLinks.includes(berlin[2].url));
        A(state.originalLinks.includes(require("../lib/helmut/berlin-sitzungskalender").QUELLEN[1].url));
        A(state.originalLinks.includes(FRIST_TERMIN_URL));
        A(state.originalLinks.includes(FRIST_DRUCKSACHE_URL));
        A(state.originalLinks.includes(BESCHLUSS_URL));
        A(state.text.includes("Gesetz beschlossen am 17.06.2026 · Drs. 8/2624"));
        A(state.text.includes("Verkündet am 22.06.2026 · GVBl. I/2026/Nr. 19"));
        A(state.originalLinks.includes("https://bravors.brandenburg.de/fm/76/GVBl_I_19_2026.pdf"));
        A(state.text.includes("Einbringende Fraktionen: CDU/CSU, SPD"));
        A(state.text.includes("Originaldaten kostenlos bei DIP"));
        A(state.text.includes("Beratungsstand laut DIP: Überwiesen"));
        A(state.text.includes("Verkündet am 29.07.2026") && state.text.includes("BGBl. I 2026 Nr. 228"));
        A(state.originalLinks.includes("https://www.recht.bund.de/eli/bund/BGBl_1/2026/228"));
        A(state.text.includes("Beschluss 207/2026") && state.originalLinks.includes(havel.url));
        A(state.text.includes("PARDOK-Datensatz") && state.originalLinks.includes(pardokBeleg.pardok.lizenzUrl));
        A(state.text.includes("Drucksache (PDF) · 8/2701") && state.text.includes("Umfang begrenzt.")
          && state.originalLinks.includes(require("./fixtures/amtliche-serien").wp8.original));
        A(state.text.includes("Synthetischer WP8-Titel"));
        A(state.wp8Belege.length === 1 && state.wp8Belege[0].includes("Drucksache (PDF) · 8/2701")
          && state.wp8Belege[0].includes("Synthetischer WP8-Titel"));
        A(state.text.includes("356 Ja, 225 Nein, 10 Enthaltungen") && state.originalLinks.includes(bundestag.url));
        A(state.originalLinks.includes(require("./fixtures/dip-vorgangsfakten-amtlich.json").documents[0].fundstelle.pdf_url));
        A(!state.originalLinks.includes(BESCHLUSS_ZWEITE_DRUCKSACHE_URL));
        A.deepEqual(Array.from(state.fristzeilen), ["Fristbitte für Änderungsanträge laut Entwurf zu Drs. 8/2624 · 05.06.2026"]);
      }
      console.log("PASS echter Chromium 390/1280: amtliche Originale, Beratungsstand, Sitzungsbeginn, getrennte Fristbitte und bestätigter Gesetzesbeschluss.");
    } finally {
      await cdp.send("Browser.close").catch(() => {});
      if (chrome.exitCode === null && chrome.signalCode === null) chrome.kill("SIGTERM");
      await geschlossen;
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }
  console.log(`${passed}/${passed} gezielte parlamentarische Produktgruppen bestanden; keine Production-/Quellen-/Modellaufrufe.`);
}
module.exports = { berlinStandAusOriginal, brandenburgStandAusOriginal, brandenburgVorgangsfristAusFixture,
  brandenburgBeschlussAusFixture, beschlussFixtureHtml, fristFixtureHtml, FRIST_TERMIN_URL, FRIST_DRUCKSACHE_URL, BESCHLUSS_URL };
if (require.main === module) main().catch(e=>{console.error(e);process.exitCode=1;});
