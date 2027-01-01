"use strict";

const assert = require("assert/strict");
const { payloadFor } = require("./fixtures/ui-office-binding");
let scenario, writes, reads, unexpected, holdNext, releaseResponse, failureReason;
const runs = [];
function reset() { scenario = "valid"; writes = []; reads = []; unexpected = []; holdNext = false; releaseResponse = null; failureReason = null; }
reset();

function apiResponse(request) {
  const url = new URL(request.url), method = request.method;
  const payload = payloadFor(scenario);
  if (method === "GET") {
    reads.push(url.pathname);
    if (url.pathname === "/api/auth/session") return { authenticated: true, mode: "accounts",
      user: { id: "ui-binding-user", role: "abgeordneter", politicianId: payload.profile.id,
        name: "Synthetisches UI Profil", notificationSettings: {} }, profiles: [payload.profile] };
    if (url.pathname === "/api/app/start") return payload;
    if (url.pathname === "/api/security/csrf") return { token: "synthetic-csrf-token" };
    if (url.pathname === "/api/ops/status") return { learning: { eventCount: 0 } };
    if (url.pathname === "/api/push/public-key") return { enabled: false, publicKey: "" };
  }
  if (method === "POST" && url.pathname === "/api/communication/generate") {
    const body = JSON.parse(request.postData);
    assert.equal(body.office, true, "Büro must use the verified existing communication route mode");
    assert.equal(body.userInitiated, true, "Only an explicit create action may reach the office API");
    assert.equal(Object.entries(request.headers).find(([name]) => name.toLowerCase() === "x-csrf-token")?.[1], "synthetic-csrf-token");
    assert.ok(["Sofort reagieren", "Beobachten"].includes(body.decision.decision));
    assert.ok(body.decision.vorgang_id && body.decision.knowledge_object_id && body.decision.id);
    writes.push({ method, path: url.pathname, scenario, body, csrfVerified: true, simulated: true });
    if (failureReason) return { aiEnabled:false, degraded:true, fallbackReason:failureReason, text:"",
      sourceNote:"Untrusted provider detail must never be displayed" };
    const response = { aiEnabled: true, channel: body.channel, channelLabel: body.channel,
      bueroQuellenbindung: body.decision.bueroQuellenbindung,
      text: `Synthetischer Entwurf für ${body.decision.vorgang_id}. Nur UI-Testdaten. `.repeat(4) };
    if (holdNext) { holdNext = false; return new Promise(resolve=>{releaseResponse=()=>resolve(response);}); }
    return response;
  }
  unexpected.push({method,path:url.pathname});
  throw Error(`Unmocked request prohibited: ${method} ${url.pathname}`);
}

async function run({ cdp, session:s, label, mobile, check, screenshot }) {
  const evaluate = expression => cdp.evaluate(s, expression);
  const verify = (name, value, detail) => check(label+": "+name, value, detail);
  const waitFor = async expression => {
    for (let i=0;i<150;i++) {
      if (await evaluate(expression)) return true;
      await new Promise(resolve=>setTimeout(resolve,40));
    }
    return false;
  };
  const click = async selector => {
    if (selector === "[data-briefing-office]") await evaluate("document.querySelectorAll('.ui-hero-details').forEach(d=>{d.open=true;})");
    const {x,y} = await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const b=e.getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2};})()`);
    if (mobile) {
      await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]},s);
      await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]},s);
    } else {
      await cdp.send("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",clickCount:1,x,y},s);
      await cdp.send("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",clickCount:1,x,y},s);
    }
  };
  const nav = view => `${mobile ? ".mobile-dock" : ".sidebar .nav-list"} [data-view="${view}"]`;
  const layout = async name => {
    const info = await evaluate("({width:innerWidth,doc:document.documentElement.scrollWidth,page:document.querySelector('.ui-page').scrollWidth,client:document.querySelector('.ui-page').clientWidth})");
    verify(name+" has no horizontal overflow", info.doc<=info.width && info.page<=info.client, info);
  };
  verify("normal bootstrap complete",await waitFor("!briefingRefreshing && !officeDraftsGenerating"));
  verify("real auth and app-start path simulated",reads.includes("/api/auth/session") && reads.includes("/api/app/start"));
  verify("app start makes no model requests",writes.length===0,writes);
  verify("record, KO and vorgang identities remain distinct",await evaluate("decisions[0].id==='rec-a' && decisions[0].knowledge_object_id==='ko-a' && decisions[0].knowledgeObjectId==='ko-a' && decisions[0].vorgang_id==='vorgang-a' && decisions[0].vorgangId==='vorgang-a' && decisions[0].decision==='Beobachten'"));
  verify("server primary remains first despite higher scores",await evaluate("decisions.map(d=>d.id).join(',')==='rec-a,rec-b'"));

  if (!mobile) {
    const samples = [
      {name:"legacy signal kept separate",input:{id:"rec-only",signal_id:"legacy-signal",knowledge_object_id:"ko-only",vorgang_id:"vorgang-only",decision:"Beobachten"},expected:{id:"rec-only",signalId:"legacy-signal",knowledgeObjectId:"ko-only",knowledge_object_id:"ko-only",vorgangId:"vorgang-only",vorgang_id:"vorgang-only",decision:"Beobachten"}},
      {name:"V3 signal uses explicit KO identity",input:{id:"rec-only",knowledge_object_id:"ko-only",vorgang_id:"vorgang-only",decision:"Ignorieren"},expected:{id:"rec-only",signalId:"ko-only",knowledgeObjectId:"ko-only",knowledge_object_id:"ko-only",vorgangId:"vorgang-only",vorgang_id:"vorgang-only",decision:"Ignorieren"}},
      {name:"missing identities not guessed from id or signal",input:{id:"vorgang-lookalike",signal_id:"ko-lookalike"},expected:{id:"vorgang-lookalike",signalId:"ko-lookalike"}},
      {name:"equal-looking namespace values not swapped",input:{id:"vorgang-a",knowledge_object_id:"rec-a",vorgang_id:"ko-a",decision:"Beobachten"},expected:{id:"vorgang-a",signalId:"rec-a",knowledgeObjectId:"rec-a",knowledge_object_id:"rec-a",vorgangId:"ko-a",vorgang_id:"ko-a",decision:"Beobachten"}}
    ];
    for (const sample of samples) {
      const value = await evaluate(`(()=>{const d=toDecision(recommendationToDecisionItem(${JSON.stringify(sample.input)}));return Object.fromEntries(['id','signalId','knowledgeObjectId','knowledge_object_id','vorgangId','vorgang_id','decision'].filter(k=>d[k]!==undefined).map(k=>[k,d[k]]));})()`);
      verify(sample.name,JSON.stringify(value)===JSON.stringify(sample.expected),value);
    }
    verify("camelCase item identity and decision retained",await evaluate("(()=>{const d=toDecision({id:'item-c',knowledgeObjectId:'ko-c',vorgangId:'vorgang-c',decision:'Beobachten'});return d.knowledge_object_id==='ko-c' && d.vorgang_id==='vorgang-c' && d.decision==='Beobachten';})()"));
  }

  await click(nav("office"));
  verify("one compact row per eligible occasion",await evaluate("document.querySelectorAll('[data-office-open]').length===2"));
  verify("new overview honestly counts zero drafts",await evaluate("document.querySelector('[data-office-count]').textContent==='2 Themen' && selectedOfficeDraft===null") && writes.length===0);
  await evaluate("Promise.all([ensureViewData('office'),ensureViewData('office-detail'),ensureViewData('tasks')]).then(()=>true)");
  verify("opening and reloading views creates nothing",writes.length===0);
  const previousStarts = reads.filter(path=>path==='/api/app/start').length;
  await cdp.send("Page.reload",{},s);
  let restored=false;
  for (let i=0;i<150 && !restored;i++) {
    try {
      restored=reads.filter(path=>path==='/api/app/start').length>previousStarts
        && await evaluate("typeof briefingRefreshing!=='undefined' && !briefingRefreshing && currentView==='office' && document.querySelector('[data-office-count]')?.textContent==='2 Themen'");
    } catch (_) { /* A real reload destroys the old execution context. */ }
    if (!restored) await new Promise(resolve=>setTimeout(resolve,40));
  }
  verify("real page reload restores Büro with zero generated drafts",restored && writes.length===0);
  verify("no editor, prompt or direct mail action",await evaluate("!document.querySelector('.buero-view input,.buero-view textarea,.buero-view [contenteditable=true],.buero-view a[href^=\"mailto:\"]')"));
  await layout("occasion list"); await screenshot("office-recommendations");
  const initialTheme = await evaluate("document.documentElement.dataset.theme || 'dark'");
  for (const theme of ["dark", "light"]) {
    await evaluate(`document.documentElement.dataset.theme='${theme}'`);
    await layout(theme+" compact overview"); await screenshot(theme+"-office-overview");
  }
  await evaluate(`document.documentElement.dataset.theme=${JSON.stringify(initialTheme)}`);
  const longTitle = "Synthetischer langer parlamentarischer Vorgang mit vollständigem Originaltitel und einer sehr ausführlichen Beschreibung zur Prüfung der kompakten Übersicht";
  const oldTitle = await evaluate("officeTopicPool[1].title");
  await evaluate(`officeTopicPool[1].title=${JSON.stringify(longTitle)};render()`);
  verify("long original title remains accessible and uses at most two visible lines",await evaluate(`(()=>{const e=document.querySelectorAll('.buero-card-title')[1],s=getComputedStyle(e);return e.textContent===${JSON.stringify(longTitle)} && e.getBoundingClientRect().height<=parseFloat(s.lineHeight)*2+1 && e.closest('[data-office-open]').getAttribute('aria-label').includes(e.textContent);})()`));
  await evaluate(`officeTopicPool[1].title=${JSON.stringify(oldTitle)};render()`);
  const bSelector = await evaluate("'[data-office-open=\"'+document.querySelectorAll('[data-office-open]')[1].dataset.officeOpen+'\"]'");
  await click(bSelector);
  verify("topic opens a modal format choice without spending",await evaluate("document.querySelector('[data-office-format-sheet]').matches(':modal') && selectedOfficeDraft===null") && writes.length===0);
  verify("no format is preselected or recommended by default",await evaluate("!document.querySelector('[data-office-format-sheet] [selected], [data-office-format-sheet] [aria-checked=true]') && !document.querySelector('[data-office-format-sheet]').textContent.includes('Empfohlen')"));
  await screenshot("office-format-choice");
  for (const theme of ["dark", "light"]) {
    await evaluate(`document.documentElement.dataset.theme='${theme}'`);
    verify(theme+" sheet stays inside the viewport",await evaluate("(()=>{const e=document.querySelector('[data-office-format-sheet]'),b=e.getBoundingClientRect();return b.left>=0 && b.right<=innerWidth+1 && b.top>=0 && b.bottom<=innerHeight+1 && e.scrollWidth<=e.clientWidth;})()"));
    await screenshot(theme+"-office-format-choice");
  }
  await evaluate(`document.documentElement.dataset.theme=${JSON.stringify(initialTheme)}`);
  await click("[data-office-format-close]");
  verify("cancel restores the topic focus and creates nothing",await evaluate("!document.querySelector('[data-office-format-sheet]') && document.activeElement.matches('[data-office-open]')") && writes.length===0);
  await click(bSelector);
  await cdp.send("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27},s);
  await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Escape",code:"Escape",windowsVirtualKeyCode:27},s);
  verify("Escape dismisses the sheet without spending",await waitFor("!document.querySelector('[data-office-format-sheet]')") && writes.length===0);
  await click(bSelector);
  await click('[data-office-create="presse"]');
  verify("selected draft generated only when needed",await waitFor("!officeDraftsGenerating && document.querySelector('.ui-office-detail').textContent.includes('Entwurf für vorgang-b')"));
  verify("second occasion selected with explicit KO and record",await evaluate("selectedOfficeDraft.decision.vorgangId==='vorgang-b' && selectedOfficeDraft.decision.knowledgeObjectId==='ko-b'"));
  verify("exactly the explicitly requested draft is generated",writes.length===1 && writes[0].body.decision.vorgang_id==='vorgang-b' && writes[0].body.channel==='press',writes);
  verify("CSRF verified for the on-demand request",reads.includes("/api/security/csrf") && writes.every(r=>r.csrfVerified));
  verify("sources open original article securely",await evaluate("!!document.querySelector('.ui-office-detail a[href=\"https://example.test/ui/beleg\"][target=_blank][rel=\"noopener noreferrer\"]')"));
  await layout("draft detail"); await screenshot("office-detail");

  await click(nav("helmut"));
  verify("Briefing after navigation ready",await waitFor("!!document.querySelector('[data-briefing-office]')"));
  await click("[data-briefing-office]");
  verify("Briefing handoff also requires format choice",await evaluate("document.querySelector('[data-office-format-sheet]').matches(':modal') && selectedOfficeDraft===null") && writes.length===1);
  await click('[data-office-create="presse"]');
  verify("Briefing opens its own occasion, not previous selection",await waitFor("!officeDraftsGenerating && currentView==='office-detail' && selectedOfficeDraft.decision.vorgangId==='vorgang-a' && selectedOfficeDraft.decision.knowledgeObjectId==='ko-a' && document.querySelector('.ui-office-detail').textContent.includes('Entwurf für vorgang-a')"));
  let afterOpen=writes.length;
  await click(nav("helmut")); await click("[data-briefing-office]");
  verify("valid draft cache reused without another call",await waitFor("!officeDraftsGenerating") && writes.length===afterOpen);
  await screenshot("briefing-office-bound");

  verify("alternative formats initially hidden",await evaluate("!document.querySelector('[data-office-format-sheet]')"));
  await click("[data-office-choose]");
  verify("opening alternatives alone generates nothing",writes.length===afterOpen);
  await click(".buero-more-formats > summary");
  verify("expanding more formats generates nothing",writes.length===afterOpen);
  await click('[data-office-create="linkedin"]');
  verify("explicit alternative generates exactly one new draft",await waitFor("!officeDraftsGenerating && selectedOfficeDraft.format.id==='linkedin' && !!document.querySelector('[data-office-share]')") && writes.length===afterOpen+1 && writes.at(-1).body.channel==='linkedin');
  await click("[data-office-choose]");
  verify("saved format is clearly offered to open",await evaluate("document.querySelector('[data-office-create=presse]').textContent.includes('öffnen')"));
  await click('[data-office-create="presse"]');
  verify("return to existing format reuses its cache",await waitFor("!officeDraftsGenerating && selectedOfficeDraft.format.id==='presse'") && writes.length===afterOpen+1);
  await click("[data-office-back]");
  verify("overview counts actual drafts rather than topics",await evaluate("document.querySelector('[data-office-count]').textContent==='2 Themen · 3 Entwürfe'") && writes.length===afterOpen+1);
  await click("[data-office-open]");
  verify("opening a prepared topic never creates another draft",writes.length===afterOpen+1);
  await click("[data-office-choose]");
  await click('[data-office-create="presse"]');
  afterOpen=writes.length;

  verify("same-day briefing read timestamp preserves valid cache",await evaluate("(()=>{const old=briefing.generatedAt;const d=new Date(old);d.setUTCSeconds((d.getUTCSeconds()+1)%60);briefing.generatedAt=d.toISOString();const valid=!!officeDraftEntry(selectedOfficeDraft.decision,selectedOfficeDraft.format);briefing.generatedAt=old;return valid;})()"));
  verify("profile changes invalidate a cached draft",await evaluate("(()=>{const old=profile.communicationStyle;profile.communicationStyle='Changed synthetic style';const invalid=!officeDraftEntry(selectedOfficeDraft.decision,selectedOfficeDraft.format);profile.communicationStyle=old;return invalid;})()"));
  verify("changed source facts invalidate a cached draft",await evaluate("(()=>{const d=selectedOfficeDraft.decision,old=d.sources[0].excerpt;d.sources[0].excerpt='A different synthetic source statement';const invalid=!officeDraftEntry(d,selectedOfficeDraft.format);d.sources[0].excerpt=old;return invalid;})()"));
  verify("expired cache cannot appear as a finished draft",await evaluate("(()=>{const key=officeDraftKey(selectedOfficeDraft.decision,selectedOfficeDraft.format),old=officeDrafts[key].createdAt;officeDrafts[key].createdAt=Date.now()-25*60*60*1000;const invalid=!officeDraftEntry(selectedOfficeDraft.decision,selectedOfficeDraft.format);officeDrafts[key].createdAt=old;return invalid;})()"));
  verify("cache validation causes no hidden requests",writes.length===afterOpen);
  for (const theme of ['dark','light']) {
    await evaluate(`document.documentElement.dataset.theme='${theme}'`);
    await layout(theme+" draft detail"); await screenshot(theme+"-office-detail");
  }

  // Sharing is driven through the actual visible button with a user gesture.
  await evaluate("window.__shareCalls=[];window.__copied=[];Object.defineProperty(navigator,'share',{configurable:true,value:async data=>{window.__shareCalls.push(data);}});Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>window.__copied.push(text)}})");
  await click("[data-office-share]");
  verify("native share receives selected text on explicit action",await waitFor("window.__shareCalls.length===1") && await evaluate("window.__shareCalls[0].text.includes('Entwurf für vorgang-a') && window.__shareCalls[0].text.endsWith('Mit KI erstellt (Helmut), bitte prüfen.') && document.querySelector('.buero-detail-body').dataset.kiErzeugt==='true' && window.__copied.length===0"));
  await evaluate("Object.defineProperty(navigator,'share',{configurable:true,value:async()=>{throw new DOMException('Synthetic cancellation','AbortError');}})");
  await click("[data-office-share]");
  verify("cancelled share never silently copies",await evaluate("window.__copied.length===0"));
  await evaluate("Object.defineProperty(navigator,'share',{configurable:true,value:async()=>{throw Error('Synthetic native sharing failure');}})");
  await click("[data-office-share]");
  verify("native sharing failure offers explicit clipboard action",await waitFor("!!document.querySelector('[data-office-copy-fallback]')") && await evaluate("window.__copied.length===0 && document.querySelector('[data-office-share]').textContent.includes('Teilen')"));
  await click("[data-office-copy-fallback]");
  verify("clipboard fallback requires explicit action",await waitFor("window.__copied.length===1") && await evaluate("window.__copied[0].includes('Entwurf für vorgang-a') && window.__copied[0].endsWith('Mit KI erstellt (Helmut), bitte prüfen.')"));
  await evaluate("Object.defineProperty(navigator,'share',{configurable:true,value:undefined})");
  await click("[data-office-share]");
  verify("unsupported native share has honest clipboard alternative",await waitFor("window.__copied.length===2") && await evaluate("window.__copied[1].includes('Entwurf für vorgang-a')"));
  await evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('Synthetic clipboard denial');}}});document.execCommand=()=>false");
  await click("[data-office-share]");
  verify("clipboard failure reported without false success",await waitFor("/nicht möglich|nicht geteilt|nicht kopiert|fehlgeschlagen/i.test(document.querySelector('#toast').textContent)"));

  // Refresh must not redirect a now-missing explicit Briefing target.
  await click(nav("helmut")); await click("[data-briefing-office]");
  scenario="target-gone";
  await evaluate("loadBriefing().then(()=>true)");
  verify("lost target does not silently select another occasion",await evaluate("selectedOfficeDraft===null && !!officeBriefingTarget && document.querySelector('.ui-office-detail').textContent.includes('nicht eindeutig zugeordnet')"));
  verify("missing-target hint remains visible",await evaluate("getComputedStyle(document.querySelector('.ui-office-detail')).display!=='none'"));
  verify("refresh starts no model request",writes.length===afterOpen);
  await screenshot("missing-target");

  const scenarios=mobile ? ["missing-vorgang","missing-source","thin-source"] : ["missing-vorgang","missing-knowledge","missing-record","missing-primary","missing-decision","ignored","conflicting-id","duplicate","missing-source","thin-source"];
  for (const kind of scenarios) {
    scenario=kind;
    const before=writes.length;
    await evaluate("officeDrafts={};officeDraftErrors={};localStorage.removeItem(officeDraftCacheKey());persistView('helmut');currentView='helmut';loadBriefing().then(()=>true)");
    verify(kind+" cannot cause generation",await waitFor("!officeDraftsGenerating") && writes.length===before);
    verify(kind+" offers no handoff and names the reason",await evaluate("!document.querySelector('[data-briefing-office]') && document.querySelector('#ui-office-binding-hint')?.textContent.includes('Kein eindeutig zugeordneter Büroentwurf')"));
    verify(kind+" rejects handoff without fallback",await evaluate("openOfficeForBriefing()===false && selectedOfficeDraft===null && currentView==='helmut'") && writes.length===before);
  }
  for (const kind of ["land-mandate","unknown-mandate","fachfremder-ausschuss"]) {
    scenario=kind;
    const before=writes.length;
    await evaluate("officeDrafts={};officeDraftErrors={};officeBriefingTarget=null;selectedOfficeDraft=null;persistView('helmut');currentView='helmut';loadBriefing().then(()=>true)");
    verify(kind+" refresh remains free of model calls",writes.length===before);
    verify(kind+" committee alternatives follow known mandate",await evaluate(kind==='land-mandate'
      ? "profileParliamentType()==='Landtag' && activeOfficeFormats(officeDecisions()[0]).some(f=>f.id==='anfrage')"
      : "officeDecisions().length>0 && !activeOfficeFormats(officeDecisions()[0]).some(f=>f.id==='anfrage')"));
  }
  if (!mobile) {
    scenario="valid";
    await evaluate("officeDrafts={};officeDraftErrors={};officeBriefingTarget=null;selectedOfficeDraft=null;persistView('helmut');currentView='helmut';loadBriefing().then(()=>true)");
    holdNext=true;
    await click("[data-briefing-office]");
    await click('[data-office-create="presse"]');
    for (let i=0;i<100 && !releaseResponse;i++) await new Promise(resolve=>setTimeout(resolve,20));
    verify("a pending draft response can be held",typeof releaseResponse==='function');
    scenario="ignored";
    await evaluate("loadBriefing().then(()=>true)");
    releaseResponse();
    verify("reclassified occasion rejects the pending response",await waitFor("!officeDraftsGenerating") && await evaluate("Object.keys(officeDrafts).length===0 && officeDecisions().length===0"));
    scenario="valid";
    await evaluate("officeDrafts={};officeDraftErrors={};officeBriefingTarget=null;selectedOfficeDraft=null;persistView('helmut');currentView='helmut';loadBriefing().then(()=>true)");
    const before=writes.length;
    await evaluate("previewMode=true;selectedOfficeDraft=uiOfficeSelection(officeDecisions()[0],recommendedOfficeFormat(officeDecisions()[0]).format);generateSelectedOfficeDraft({userInitiated:true}).then(()=>true)");
    verify("read-only preview never generates",writes.length===before);
    await evaluate("selectedOfficeDraft=null;currentView='office';render()");
    await click("[data-office-open]");
    verify("preview visibly disables creating drafts",await evaluate("Array.from(document.querySelectorAll('[data-office-create]')).every(button=>button.disabled) && document.querySelector('[data-office-format-sheet]').textContent.includes('Vorschau erstellt keine neuen Entwürfe')") && writes.length===before);
    await click("[data-office-format-close]");
    verify("preview label remains visible in the compact overview",await evaluate("Array.from(document.querySelectorAll('.ui-preview-label')).some(label=>label.checkVisibility())"));
    await evaluate("previewMode=false;selectedOfficeDraft=null");
  }
  if (!mobile) {
    for (const [reason,fragment] of [["quellenbasis-fehlt","zu wenig Quellentext"],["zustaendigkeit-offen","bestätigte Zuständigkeit im Parlament"],["budget-erschoepft","Kontingent für KI-Entwürfe"],["entwurf-nicht-freigegeben","nicht freigeschaltet"],["kostenpruefung-fehlgeschlagen","gerade nicht erstellt"]]) {
      failureReason=reason;
      const before=writes.length;
      await evaluate("officeDrafts={};officeDraftErrors={};localStorage.removeItem(officeDraftCacheKey());selectedOfficeDraft=uiOfficeSelection(officeDecisions()[0],recommendedOfficeFormat(officeDecisions()[0]).format);currentView='office-detail';render()");
      await click('[data-office-generate]');
      await waitFor("!officeDraftsGenerating");
      const retry=reason==="kostenpruefung-fehlgeschlagen";
      verify(reason+" shows the matching message and retry",await evaluate(`document.querySelector('.ui-office-detail').textContent.includes(${JSON.stringify(fragment)}) && !document.querySelector('[data-office-share]') && !!document.querySelector('[data-office-generate]') === ${retry} && !document.querySelector('.ui-office-detail').textContent.includes('Untrusted provider detail')`) && writes.length===before+1,{writes:writes.length-before,state:await evaluate("({errors:officeDraftErrors,body:document.querySelector('.ui-office-detail').textContent,share:!!document.querySelector('[data-office-share]'),retry:!!document.querySelector('[data-office-generate]')})")});
    }
    failureReason=null;

    // Regression: ein regulaerer Refresh waehrend laufenden Bueroauftrags A, der
    // nach Zuweisungswechsel Mandat B laedt, raeumt A und gibt Formate in B frei.
    scenario="valid";
    await evaluate("officeDrafts={};officeDraftErrors={};localStorage.removeItem(officeDraftCacheKey());officeBriefingTarget=null;officeFormatTarget=null;selectedOfficeDraft=null;persistView('office');currentView='office';loadBriefing().then(()=>true)");
    await click("[data-office-open]");
    releaseResponse=null;
    holdNext=true;
    const beforeMandateSwitch = writes.length;
    await click('[data-office-create="presse"]');
    for (let i=0;i<100 && writes.length===beforeMandateSwitch;i++) await new Promise(resolve=>setTimeout(resolve,20));
    verify("Statement request is in flight before mandate refresh",
      writes.length===beforeMandateSwitch+1 && await evaluate("officeDraftsGenerating===true && currentView==='office-detail'"));
    await evaluate(`(() => {
      window.__mandateFetch=window.fetch;
      const asJson = value => new Response(JSON.stringify(value), {status:200, headers:{"Content-Type":"application/json"}});
      window.fetch=async (url, options) => {
        const target=String(url);
        if (target.includes('/api/auth/session')) {
          const response=await window.__mandateFetch(url, options);
          const session=await response.json();
          return asJson({...session,
            user:{...session.user, politicianId:'synthetic-mandate-b'},
            profiles:[{id:'synthetic-mandate-b', name:'Synthetisches Mandat B'}],
            allowedPoliticians:['synthetic-mandate-b']});
        }
        if (target.includes('/api/app/start')) {
          const response=await window.__mandateFetch(url, options);
          const payload=await response.json();
          payload.profile={...payload.profile, id:'synthetic-mandate-b', fullName:'Synthetisches Mandat B'};
          if (payload.briefing?.currentHelmutState) payload.briefing.currentHelmutState.profileId='synthetic-mandate-b';
          return asJson(payload);
        }
        return window.__mandateFetch(url, options);
      };
      window.__mandateRefresh=loadBriefing();
      return true;
    })()`);
    verify("refresh adopts mandate B and clears running office state",
      await waitFor("profile?.id==='synthetic-mandate-b' && activePoliticianId==='synthetic-mandate-b' && !briefingRefreshing && !officeDraftsGenerating && selectedOfficeDraft===null && currentView==='office' && Object.keys(officeDrafts).length===0 && Object.keys(officeDraftErrors).length===0"));
    for (let i=0;i<100 && !releaseResponse;i++) await new Promise(resolve=>setTimeout(resolve,20));
    verify("old mandate response is held while B is active", typeof releaseResponse==="function");
    releaseResponse();
    releaseResponse=null;
    await waitFor("!officeDraftsGenerating");
    verify("old mandate A response does not publish into mandate B",
      writes.length===beforeMandateSwitch+1
      && await evaluate("profile?.id==='synthetic-mandate-b' && Object.keys(officeDrafts).length===0 && Object.keys(officeDraftErrors).length===0 && selectedOfficeDraft===null && document.querySelectorAll('[data-office-open]').length===2"));
    await click("[data-office-open]");
    await click('[data-office-create="presse"]');
    verify("mandate B allows a new paid draft after refresh",
      await waitFor("!officeDraftsGenerating && document.querySelector('.ui-office-detail')?.textContent.includes('Synthetischer Entwurf für vorgang-a')")
      && writes.length===beforeMandateSwitch+2
      && await evaluate("Object.keys(officeDrafts).length===1 && Object.keys(officeDraftErrors).length===0"));
    await evaluate("window.fetch=window.__mandateFetch; delete window.__mandateFetch; delete window.__mandateRefresh; true");
  }
  // Regression: ein Briefing-Refresh vor dem POST-Dispatch darf den laufenden
  // Auftrag weder abbrechen noch Auswahl oder Ladezustand verlieren.
  scenario="valid";
  await evaluate("previewMode=false;officeDrafts={};officeDraftErrors={};localStorage.removeItem(officeDraftCacheKey());officeBriefingTarget=null;officeFormatTarget=null;selectedOfficeDraft=null;persistView('office');currentView='office';loadBriefing().then(()=>true)");
  await click("[data-office-open]");
  releaseResponse=null;
  holdNext=true;
  const beforeDispatchRace = writes.length;
  await click('[data-office-create="presse"]');
  verify("explicit Statement request starts loading before dispatch",
    await waitFor("officeDraftsGenerating===true && currentView==='office-detail'"));
  await evaluate("loadBriefing().then(()=>true)");
  verify("refresh before dispatch keeps loading and selection",
    await waitFor("officeDraftsGenerating===true && currentView==='office-detail' && selectedOfficeDraft?.format.id==='presse' && selectedOfficeDraft?.decision?.vorgangId==='vorgang-a' && document.querySelector('.ui-office-detail')?.textContent.includes('wird vorbereitet')"));
  for (let i=0;i<100 && !releaseResponse;i++) await new Promise(resolve=>setTimeout(resolve,20));
  verify("pre-dispatch refresh still sends exactly one Statement request",
    writes.length===beforeDispatchRace+1 && typeof releaseResponse==="function");
  releaseResponse();
  releaseResponse=null;
  verify("pre-dispatch refresh publishes the draft without retry",
    await waitFor("!officeDraftsGenerating && currentView==='office-detail' && document.querySelector('.ui-office-detail')?.textContent.includes('Synthetischer Entwurf für vorgang-a')")
    && writes.length===beforeDispatchRace+1
    && await evaluate("Object.keys(officeDrafts).length===1 && Object.keys(officeDraftErrors).length===0"));

  // Regression: ein Briefing-Refresh während des laufenden POST darf den
  // ausdruecklich beauftragten Entwurf nicht verwerfen oder verdoppeln.
  await evaluate("officeDrafts={};officeDraftErrors={};localStorage.removeItem(officeDraftCacheKey());officeBriefingTarget=null;officeFormatTarget=null;selectedOfficeDraft=null;persistView('office');currentView='office';loadBriefing().then(()=>true)");
  const beforeRefreshRace = writes.length;
  await click("[data-office-open]");
  releaseResponse=null;
  holdNext=true;
  await click('[data-office-create="presse"]');
  for (let i=0;i<100 && writes.length===beforeRefreshRace;i++) await new Promise(resolve=>setTimeout(resolve,20));
  verify("explicit Statement request is in flight before refresh", writes.length===beforeRefreshRace+1 && await evaluate("officeDraftsGenerating===true && currentView==='office-detail' && selectedOfficeDraft?.format.id==='presse'"));
  await evaluate("loadBriefing().then(()=>true)");
  verify("mid-generation refresh keeps visible loading and resolved selection",
    await evaluate("officeDraftsGenerating===true && currentView==='office-detail' && selectedOfficeDraft?.format.id==='presse' && selectedOfficeDraft?.decision?.vorgangId==='vorgang-a' && document.querySelector('.ui-office-detail')?.textContent.includes('wird vorbereitet')")
    && writes.length===beforeRefreshRace+1);
  for (let i=0;i<100 && !releaseResponse;i++) await new Promise(resolve=>setTimeout(resolve,20));
  verify("held Statement response remains pending across refresh", typeof releaseResponse==="function");
  releaseResponse();
  releaseResponse=null;
  verify("refresh race publishes exactly one draft without retry",
    await waitFor("!officeDraftsGenerating && currentView==='office-detail' && document.querySelector('.ui-office-detail')?.textContent.includes('Synthetischer Entwurf für vorgang-a')")
    && writes.length===beforeRefreshRace+1
    && await evaluate("Object.keys(officeDrafts).length===1 && Object.keys(officeDraftErrors).length===0"));

  // Regression: ein waehrend des laufenden POST gestarteter Refresh mit Logout
  // im zweiten Tab darf den Entwurf nicht vor der Sitzungspruefung freigeben.
  await evaluate("officeDrafts={};officeDraftErrors={};localStorage.removeItem(officeDraftCacheKey());officeBriefingTarget=null;officeFormatTarget=null;selectedOfficeDraft=null;persistView('office');currentView='office';loadBriefing().then(()=>true)");
  await click("[data-office-open]");
  releaseResponse=null;
  holdNext=true;
  const beforeLogoutRace = writes.length;
  await click('[data-office-create="presse"]');
  for (let i=0;i<100 && writes.length===beforeLogoutRace;i++) await new Promise(resolve=>setTimeout(resolve,20));
  verify("explicit Statement request is in flight before logout refresh",
    writes.length===beforeLogoutRace+1 && await evaluate("officeDraftsGenerating===true && currentView==='office-detail'"));
  await evaluate(`(() => {
    window.__logoutFetch=window.fetch; window.__logoutSessionStarted=false;
    window.fetch=(url, options) => {
      if (String(url).includes("/api/auth/session")) {
        window.__logoutSessionStarted=true;
        return new Promise(resolve => setTimeout(() => resolve(new Response(JSON.stringify({authenticated:false}), {status:200,headers:{"Content-Type":"application/json"}})), 800));
      }
      return window.__logoutFetch(url, options);
    };
    window.__logoutRefreshDone=false;
    window.__logoutRefresh=loadBriefing().then(()=>{window.__logoutRefreshDone=true;});
    return true;
  })()`);
  verify("logout refresh has started before response release",
    await waitFor("window.__logoutSessionStarted===true"));
  for (let i=0;i<100 && !releaseResponse;i++) await new Promise(resolve=>setTimeout(resolve,20));
  verify("held Statement response available for logout race", typeof releaseResponse==="function");
  releaseResponse();
  releaseResponse=null;
  await new Promise(resolve=>setTimeout(resolve,150));
  verify("draft is not released while logout refresh is still checking",
    await evaluate("window.__logoutRefreshDone===false && officeDraftsGenerating===true && Object.keys(officeDrafts).length===0 && !document.querySelector('#loginForm') && !document.body.textContent.includes('Synthetischer Entwurf für vorgang-a') && localStorage.getItem(officeDraftCacheKey())===null")
    && writes.length===beforeLogoutRace+1);
  verify("logout refresh ends in login without draft, cache or retry",
    await waitFor("window.__logoutRefreshDone===true && !!document.querySelector('#loginForm') && !officeDraftsGenerating")
    && await evaluate("Object.keys(officeDrafts).length===0 && Object.keys(officeDraftErrors).length===0 && Object.keys(localStorage).filter(key=>key.startsWith('helmut:officeDrafts:')).length===0")
    && writes.length===beforeLogoutRace+1);
  await evaluate("window.fetch=window.__logoutFetch; delete window.__logoutFetch; delete window.__logoutSessionStarted; delete window.__logoutRefreshDone; delete window.__logoutRefresh; true");

  // Regression: ein bereits vor dem Tap gestarteter Refresh darf die inzwischen
  // geoeffnete Entwurfsansicht nicht auf die Uebersicht zuruecksetzen.
  await evaluate("officeDrafts={};officeDraftErrors={};localStorage.removeItem(officeDraftCacheKey());officeBriefingTarget=null;officeFormatTarget=null;selectedOfficeDraft=null;persistView('office');currentView='office';loadBriefing().then(()=>true)");
  await evaluate(`(() => {
    window.__raceFetch=window.fetch; window.__raceStartSettled=false; window.__raceDelayStart=true;
    window.fetch=(url, options) => {
      const target=String(url);
      if (window.__raceDelayStart && target.includes("/api/app/start")) {
        window.__raceDelayStart=false;
        return new Promise((resolve, reject) => setTimeout(() =>
          window.__raceFetch(url, options).then(value => { window.__raceStartSettled=true; resolve(value); }, reject), 250));
      }
      return window.__raceFetch(url, options);
    };
    return true;
  })()`);
  const beforePreTapRefresh = writes.length;
  await evaluate("(() => { void loadBriefing(); return true; })()");
  await click("[data-office-open]");
  releaseResponse=null;
  holdNext=true;
  await click('[data-office-create="presse"]');
  for (let i=0;i<100 && writes.length===beforePreTapRefresh;i++) await new Promise(resolve=>setTimeout(resolve,20));
  verify("delayed pre-tap refresh settles while Statement is pending",
    await waitFor("window.__raceStartSettled===true && !briefingRefreshing"));
  verify("in-flight pre-tap refresh keeps draft view, loading and selection",
    await evaluate("officeDraftsGenerating===true && currentView==='office-detail' && selectedOfficeDraft?.format.id==='presse' && selectedOfficeDraft?.decision?.vorgangId==='vorgang-a' && document.querySelector('.ui-office-detail')?.textContent.includes('wird vorbereitet')")
    && writes.length===beforePreTapRefresh+1);
  for (let i=0;i<100 && !releaseResponse;i++) await new Promise(resolve=>setTimeout(resolve,20));
  releaseResponse();
  releaseResponse=null;
  verify("pre-tap refresh still publishes exactly one draft",
    await waitFor("!officeDraftsGenerating && currentView==='office-detail' && document.querySelector('.ui-office-detail')?.textContent.includes('Synthetischer Entwurf für vorgang-a')")
    && writes.length===beforePreTapRefresh+1
    && await evaluate("Object.keys(officeDrafts).length===1 && Object.keys(officeDraftErrors).length===0"));
  await evaluate("window.fetch=window.__raceFetch; delete window.__raceFetch; delete window.__raceDelayStart; delete window.__raceStartSettled; true");

  // Regression: eine vorhandene gueltige Entwurfsansicht bleibt ueber einen
  // Briefing-Refresh erhalten und wird nicht erneut erzeugt.
  await evaluate("officeDrafts={};officeDraftErrors={};localStorage.removeItem(officeDraftCacheKey());officeBriefingTarget=null;officeFormatTarget=null;selectedOfficeDraft=null;persistView('office');currentView='office';loadBriefing().then(()=>true)");
  await click("[data-office-open]");
  await click('[data-office-create="presse"]');
  verify("valid draft is ready before refresh", await waitFor("!officeDraftsGenerating && document.querySelector('.ui-office-detail')?.textContent.includes('Synthetischer Entwurf für vorgang-a')"));
  const beforeDraftRefresh = writes.length;
  await evaluate("loadBriefing().then(()=>true)");
  verify("refresh preserves open valid draft and selection without another call",
    await waitFor("!briefingRefreshing && currentView==='office-detail' && selectedOfficeDraft?.format.id==='presse' && selectedOfficeDraft?.decision?.vorgangId==='vorgang-a' && document.querySelector('.ui-office-detail')?.textContent.includes('Synthetischer Entwurf für vorgang-a')")
    && writes.length===beforeDraftRefresh
    && await evaluate("Object.keys(officeDrafts).length===1 && Object.keys(officeDraftErrors).length===0"));

  // Regression: unzureichende Quelle beim ausdruecklichen Statement-Tap zeigt
  // eine eindeutige Meldung und startet keinen Modellaufruf.
  await evaluate("officeDrafts={};officeDraftErrors={};localStorage.removeItem(officeDraftCacheKey());officeBriefingTarget=null;officeFormatTarget=null;selectedOfficeDraft=null;persistView('office');currentView='office';loadBriefing().then(()=>true)");
  await click("[data-office-open]");
  const beforeThinTap = writes.length;
  await evaluate(`(() => {
    const d=officeTopicPool.find(entry => entry.vorgangId==='vorgang-a');
    const thin={ ...d, primarySource: { ...d.primarySource, excerpt: "" }, sources: d.sources.map(source => ({ ...source, excerpt: "" })) };
    officeTopicPool=officeTopicPool.map(entry => entry===d ? thin : entry);
    return true;
  })()`);
  await click('[data-office-create="presse"]');
  verify("insufficient source at Statement tap gives clear feedback without model call",
    await waitFor("currentView==='office-detail' && !officeDraftsGenerating && Object.keys(officeDraftErrors).length===1 && document.querySelector('.ui-office-detail')?.textContent.includes('zu wenig Quellentext') && !document.querySelector('[data-office-share]') && !document.querySelector('[data-office-generate]')")
    && writes.length===beforeThinTap);

  // Regression: nach einem voruebergehenden Fehler und anschliessendem Entfernen
  // des Anlasses durch regulaeren Briefing-Refresh bleibt nur der Hinweis auf
  // Nichtverfuegbarkeit und der Rueckweg.
  scenario="valid";
  await evaluate("officeDrafts={};officeDraftErrors={};localStorage.removeItem(officeDraftCacheKey());officeBriefingTarget=null;officeFormatTarget=null;selectedOfficeDraft=null;persistView('office');currentView='office';loadBriefing().then(()=>true)");
  const beforeRemovedAfterError = writes.length;
  failureReason="temporaer-nicht-zuordenbar";
  await click("[data-office-open]");
  await click('[data-office-create="presse"]');
  verify("temporary generation failure offers retry",
    await waitFor("currentView==='office-detail' && !officeDraftsGenerating && document.querySelector('[data-office-generate]') && document.querySelector('.ui-office-detail')?.textContent.includes('Der Entwurf konnte nicht erstellt werden')")
    && await evaluate("officeDraftErrors[officeDraftKey(selectedOfficeDraft.decision, selectedOfficeDraft.format)]==='ki-fehler'"));
  failureReason=null;
  const writesAfterError = writes.length;
  scenario="target-gone";
  await evaluate("loadBriefing().then(()=>true)");
  verify("removed occasion after error shows only availability hint and back path",
    await waitFor("currentView==='office-detail' && !briefingRefreshing && document.querySelector('.ui-office-detail')?.textContent.includes('Dieses Thema ist nicht mehr verfügbar')")
    && await evaluate("officeDraftErrors[officeDraftKey(selectedOfficeDraft.decision, selectedOfficeDraft.format)]==='anlass-nicht-verfuegbar' && !!document.querySelector('[data-office-back]') && !document.querySelector('[data-office-generate]') && !document.querySelector('[data-office-choose]') && !document.querySelector('[data-office-share]') && !document.querySelector('.buero-detail-sources') && !document.querySelector('.ui-office-detail a[href]')")
    && writes.length===writesAfterError);
  await click("[data-office-back]");
  verify("back from unavailable occasion returns to remaining topics",
    await evaluate("currentView==='office' && document.querySelectorAll('[data-office-open]').length===1"));
  scenario="valid";

  // Regression: eine serverseitige Ablehnung fuer die angezeigte Quellenfassung
  // bleibt bei unveraendertem Pool-Eintrag erhalten und verschwindet erst nach
  // bestaetigter Aktualisierung des Eintrags.
  await evaluate("officeDrafts={};officeDraftErrors={};officeDraftErrorBindings={};localStorage.removeItem(officeDraftCacheKey());officeBriefingTarget=null;officeFormatTarget=null;selectedOfficeDraft=null;persistView('office');currentView='office';loadBriefing().then(()=>true)");
  await click("[data-office-open]");
  const beforeUnavailable = writes.length;
  failureReason="anlass-nicht-verfuegbar";
  await click('[data-office-create="presse"]');
  verify("server rejection for displayed source state stays visible without retry",
    await waitFor("currentView==='office-detail' && !officeDraftsGenerating && document.querySelector('.ui-office-detail')?.textContent.includes('Dieses Thema ist nicht mehr verfügbar')")
    && await evaluate("officeDraftErrors[officeDraftKey(selectedOfficeDraft.decision, selectedOfficeDraft.format)]==='anlass-nicht-verfuegbar' && !document.querySelector('[data-office-generate]') && !document.querySelector('[data-office-share]')")
    && writes.length===beforeUnavailable+1);
  failureReason=null;
  await evaluate("loadBriefing().then(()=>true)");
  verify("unchanged pool entry keeps server rejection without another POST",
    await waitFor("!briefingRefreshing")
    && await evaluate("officeDraftErrors[officeDraftKey(selectedOfficeDraft.decision, selectedOfficeDraft.format)]==='anlass-nicht-verfuegbar' && document.querySelector('.ui-office-detail')?.textContent.includes('Dieses Thema ist nicht mehr verfügbar') && !document.querySelector('[data-office-generate]')")
    && writes.length===beforeUnavailable+1);
  await evaluate(`(() => {
    window.__realDate=Date;
    const RealDate=Date;
    const shifted=RealDate.now()+24*60*60*1000;
    class ShiftedDate extends RealDate {
      constructor(...args){ if(args.length) super(...args); else super(shifted); }
      static now(){ return shifted; }
    }
    window.__previousBerlinDay=lastRenderedBerlinDay;
    lastRenderedBerlinDay='2000-01-01';
    Date=ShiftedDate;
    updateBerlinClock();
    return true;
  })()`);
  verify("Berlin day rollover keeps server rejection without another POST",
    await evaluate("officeDraftErrors[officeDraftKey(selectedOfficeDraft.decision, selectedOfficeDraft.format)]==='anlass-nicht-verfuegbar' && document.querySelector('.ui-office-detail')?.textContent.includes('Dieses Thema ist nicht mehr verfügbar') && !document.querySelector('[data-office-generate]')")
    && writes.length===beforeUnavailable+1);
  await evaluate("Date=window.__realDate; lastRenderedBerlinDay=window.__previousBerlinDay; delete window.__realDate; delete window.__previousBerlinDay; render(); true");
  await evaluate(`(() => {
    window.__updatedFetch=window.fetch;
    window.fetch=async (url, options) => {
      if (String(url).includes('/api/app/start')) {
        const response=await window.__updatedFetch(url, options);
        const payload=await response.json();
        const topic=payload.briefing.officeTopics.find(entry => entry.vorgangId==='vorgang-a');
        if (topic) { topic.title='Synthetischer aktualisierter Vorgang A'; topic.bueroQuellenbindung='b'.repeat(64); }
        return new Response(JSON.stringify(payload), {status:200, headers:{'Content-Type':'application/json'}});
      }
      return window.__updatedFetch(url, options);
    };
    return true;
  })()`);
  await evaluate("loadBriefing().then(()=>true)");
  verify("confirmed entry update clears rejection and allows a new POST",
    await waitFor("!briefingRefreshing && !officeDraftErrors[officeDraftKey(selectedOfficeDraft.decision, selectedOfficeDraft.format)] && !!document.querySelector('[data-office-generate]')")
    && await evaluate("selectedOfficeDraft?.decision?.title==='Synthetischer aktualisierter Vorgang A' && document.querySelector('.ui-office-detail')?.textContent.includes('Synthetischer aktualisierter Vorgang A')"));
  await click('[data-office-generate]');
  verify("new POST for confirmed source state publishes draft",
    await waitFor("!officeDraftsGenerating && document.querySelector('.ui-office-detail')?.textContent.includes('Synthetischer Entwurf für vorgang-a')")
    && writes.length===beforeUnavailable+2
    && await evaluate("Object.keys(officeDrafts).length===1 && Object.keys(officeDraftErrors).length===0"));
  await evaluate("window.fetch=window.__updatedFetch; delete window.__updatedFetch; true");

  // Regression: eine zwischen Anzeige und Tap entfernte Auswahl darf nicht
  // stumm bleiben und keinen Modellaufruf starten.
  await evaluate("officeDrafts={};officeDraftErrors={};localStorage.removeItem(officeDraftCacheKey());officeBriefingTarget=null;officeFormatTarget=null;selectedOfficeDraft=null;persistView('office');currentView='office';loadBriefing().then(()=>true)");
  await click("[data-office-open]");
  const beforeRemovedTap = writes.length;
  await evaluate("officeTopicPool=officeTopicPool.filter(entry => entry.vorgangId!=='vorgang-a'); true");
  await click('[data-office-create="presse"]');
  verify("removed selection at Statement tap gives clear feedback without model call",
    await waitFor("currentView==='office-detail' && !officeDraftsGenerating && document.querySelector('.ui-office-detail')?.textContent.includes('Dieses Thema ist nicht mehr verfügbar') && !document.querySelector('[data-office-share]') && !document.querySelector('[data-office-generate]')")
    && writes.length===beforeRemovedTap
    && await evaluate("Object.keys(officeDraftErrors).length===1 && officeDraftErrors[officeDraftKey(selectedOfficeDraft.decision, selectedOfficeDraft.format)]==='anlass-nicht-verfuegbar'"));

  // Regression: ein zwischen Anzeige und Tap nicht mehr zulaessiges Format
  // zeigt eine eindeutige Meldung ohne POST.
  await evaluate("officeDrafts={};officeDraftErrors={};officeBriefingTarget=null;officeFormatTarget=null;selectedOfficeDraft=null;persistView('office');currentView='office';loadBriefing().then(()=>true)");
  await click("[data-office-open]");
  await evaluate("const more=document.querySelector('.buero-more-formats'); if(more) more.open=true; true");
  const beforeFormatGone = writes.length;
  await evaluate("profile={...profile, parliamentType:''}; true");
  await click('[data-office-create="anfrage"]');
  verify("format that lost eligibility gives clear feedback without model call",
    await waitFor("currentView==='office-detail' && !officeDraftsGenerating && document.querySelector('.ui-office-detail')?.textContent.includes('Dieses Format ist derzeit nicht verfügbar') && !document.querySelector('[data-office-share]') && !document.querySelector('[data-office-generate]')")
    && writes.length===beforeFormatGone
    && await evaluate("Object.keys(officeDraftErrors).length===1 && officeDraftErrors[officeDraftKey(selectedOfficeDraft.decision, selectedOfficeDraft.format)]==='format-unbekannt'"));

  // Regression: abgelaufene Sitzung beim Statement-Auftrag fuehrt zum Login
  // und speichert keinen Entwurf.
  await evaluate("officeDrafts={};officeDraftErrors={};localStorage.removeItem(officeDraftCacheKey());officeBriefingTarget=null;officeFormatTarget=null;selectedOfficeDraft=null;persistView('office');currentView='office';loadBriefing().then(()=>true)");
  await click("[data-office-open]");
  const beforeExpiredTap = writes.length;
  await evaluate(`(() => {
    window.__expiredFetch=window.fetch; window.__expiredPosts=0;
    window.fetch=(url, options) => {
      if (String(url).includes("/api/communication/generate")) {
        window.__expiredPosts+=1;
        return Promise.resolve(new Response(JSON.stringify({ error: "Sitzung abgelaufen" }), { status: 401, headers: { "Content-Type": "application/json" } }));
      }
      return window.__expiredFetch(url, options);
    };
    return true;
  })()`);
  await click('[data-office-create="presse"]');
  verify("expired session shows login and stores no draft",
    await waitFor("!!document.querySelector('#loginForm') && !officeDraftsGenerating")
    && await evaluate("Object.keys(officeDrafts).length===0 && Object.keys(officeDraftErrors).length===0 && window.__expiredPosts===1")
    && writes.length===beforeExpiredTap);
  await evaluate("window.fetch=window.__expiredFetch; delete window.__expiredFetch; delete window.__expiredPosts; true");

  // Complete Büro intake and progressive disclosure, through the real UI.
  const beforeMore = writes.length;
  scenario="many";
  await evaluate("previewMode=false;officeDrafts={};officeDraftErrors={};localStorage.removeItem(officeDraftCacheKey());officeBriefingTarget=null;officeFormatTarget=null;selectedOfficeDraft=null;officeTopicsExpanded=false;persistView('office');currentView='office';loadBriefing().then(()=>true)");
  verify("Büro includes all six available topics while Briefing stays at three",await evaluate("officeDecisions().length===6 && decisions.length===3 && document.querySelector('[data-office-count]').textContent==='6 Themen'"));
  verify("only two topics are initially visible",await evaluate("Array.from(document.querySelectorAll('[data-office-open]')).filter(e=>e.checkVisibility()).length===2 && !document.querySelector('[data-office-more]').open"));
  verify("overview shows a source and the selected preparation reason",await evaluate("document.querySelector('.buero-topic-evidence a').href==='https://example.test/ui/beleg' && document.querySelector('.buero-topic-evidence').textContent.includes('offene Fragen vorzubereiten') && !document.querySelector('.buero-view').textContent.includes('Synthetischer Profilbezug')"));
  await evaluate("document.querySelector('#toast').classList.remove('visible');document.getSelection()?.removeAllRanges()");
  await screenshot("office-topic-count");
  if (mobile) await click("[data-office-more] > summary");
  else {
    await evaluate("document.querySelector('[data-office-more] > summary').focus()");
    await cdp.send("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13,text:"\r"},s);
    await cdp.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13},s);
  }
  verify("additional topics expand by touch or keyboard without generation",await waitFor("document.querySelector('[data-office-more]').open && officeTopicsExpanded") && writes.length===beforeMore,await evaluate("({open:document.querySelector('[data-office-more]').open,expanded:officeTopicsExpanded,active:document.activeElement.outerHTML})"));
  verify("all six topics are now visible",await evaluate("Array.from(document.querySelectorAll('[data-office-open]')).filter(e=>e.checkVisibility()).length===6"));
  await layout("expanded topic list"); await screenshot("office-more-topics");
  await click("[data-office-more] [data-office-open]");
  verify("a third topic offers format choice without generating",await evaluate("officeFormatDecision().vorgangId==='vorgang-c' && document.querySelector('[data-office-format-sheet]').matches(':modal')") && writes.length===beforeMore);
  await click("[data-office-format-close]");
  verify("closing format choice preserves the expanded list and focus",await evaluate("document.querySelector('[data-office-more]').open && document.activeElement.dataset.officeOpen==='vorgang-c:ko-c'"));
  await screenshot("office-more-return");
  await click(nav("briefing"));
  if (mobile) await click('[data-ui-lage-select="vorgang-f"]');
  await click('[data-lage-office="vorgang-f"]');
  verify("Lage opens its exact sixth topic without spending",await evaluate("officeFormatDecision().vorgangId==='vorgang-f' && officeFormatDecision().knowledgeObjectId==='ko-f' && document.querySelector('[data-office-format-sheet]').matches(':modal')") && writes.length===beforeMore);
  await click('[data-office-create="presse"]');
  verify("only explicit creation sends one request for that topic",await waitFor("!officeDraftsGenerating && !!document.querySelector('[data-office-share]')") && writes.length===beforeMore+1 && writes.at(-1).body.decision.vorgang_id==='vorgang-f');
  await click("[data-office-back]");
  verify("total counts include drafts under additional topics",await evaluate("document.querySelector('[data-office-count]').textContent==='6 Themen · 1 Entwurf' && document.querySelector('[data-office-more]').open"));
  await screenshot("office-complete-count");
  verify("a conflicting KO beyond the initial two is rejected",await evaluate("(()=>{const d=officeTopicPool.find(d=>d.vorgangId==='vorgang-f');officeTopicPool.push({...d,id:'rec-conflict',knowledgeObjectId:'ko-conflict',knowledge_object_id:'ko-conflict'});return !officeDecisions().some(d=>d.vorgangId==='vorgang-f');})()"));

  scenario="after-thin";
  await evaluate("officeBriefingTarget=null;selectedOfficeDraft=null;officeTopicsExpanded=false;persistView('office');currentView='office';loadBriefing().then(()=>true)");
  verify("eligibility runs before the display limit and recovers topic four",await evaluate("officeDecisions().length===1 && officeDecisions()[0].vorgangId==='vorgang-d' && document.querySelector('[data-office-count]').textContent==='1 Thema'"));
  scenario="url-only";
  const beforeMissingSource=writes.length;
  await evaluate("loadBriefing().then(()=>true)");
  verify("a link without original text offers no office topic or creation",
    await evaluate("!document.querySelector('[data-office-open], [data-office-format-sheet]') && officeDecisions().length===0") && writes.length===beforeMissingSource);
  verify("a source alias with original text is sufficient even when the primary link has none",await evaluate("(()=>{const d=officeTopicPool[0];return officeCreationReady({...d,sources:[{...d.sources[0],excerpt:'Synthetischer Originaltext mit ausreichend belegtem Sachstand.'}]});})()"));
  verify("mandate reset clears the complete topic pool and expansion",await evaluate("clearPrivateMandateState();officeTopicPool.length===0 && !officeTopicsExpanded"));
  verify("only explicitly mocked APIs requested",unexpected.length===0,unexpected);
  runs.push({label,writes:JSON.parse(JSON.stringify(writes)),reads:[...reads],unexpected:[...unexpected]});
}

module.exports={reset,apiResponse,run,evidence:()=>runs,
  viewports:[["desktop",1440,900,false],["mobile",390,844,true],["mobile-360",360,780,true]]};
