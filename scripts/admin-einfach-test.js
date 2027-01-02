"use strict";
// Bestehende echte HTTP-Routen + eigenes wegwerfbares lokales Backend.
// Keine Productiondaten, Modellaufrufe oder Nachrichten. Immer ueber lokal.js.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const {execFileSync}=require('node:child_process');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..');
let passed=0;
async function check(name,fn){await fn();passed++;console.log('PASS '+name);}
function isolatedBackend(){
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'helmut-admin-einfach-')),clone=path.join(temp,'backend');
 execFileSync('git',['clone','--quiet','--shared','--no-hardlinks','--single-branch',root,clone],{stdio:'pipe'});
 // CI installiert Laufzeitpakete im Ausgangscheckout. Nur diese vorhandenen
 // Pakete teilen; Daten und Zugangsdaten bleiben im wegwerfbaren Klon isoliert.
 if(fs.existsSync(path.join(root,'node_modules')))fs.symlinkSync(path.join(root,'node_modules'),path.join(clone,'node_modules'),'dir');
 for(const file of ['server.js','lib/helmut/accounts.js','verwaltung/api.mjs','verwaltung/original-actions.mjs','scripts/einfache-verwaltung-paket.js','scripts/profil-auswahl-paket.js','verwaltung/original-quellenlauf.mjs'])fs.copyFileSync(path.join(root,file),path.join(clone,file));
 fs.cpSync(path.join(root,'verwaltung/einfach'),path.join(clone,'verwaltung/einfach'),{recursive:true});
 assert.equal(fs.existsSync(path.join(clone,'.helmut-data')),false);
 return {temp,clone};
}
async function run({browser=false,evidenceDir=null}={}){
 assert.ok(process.env.NODE_OPTIONS?.includes('lokaler-netzschutz'));
 assert.equal(process.env.HELMUT_STORAGE_BACKEND,'local');
 process.env.HELMUT_AUTH_MODE='accounts';process.env.HELMUT_STORE_CACHE_MS='0';process.env.HELMUT_QUELLEN_ARBEITSFENSTER='off';process.env.HELMUT_TESTLAUF_KOMMUNIKATION='gesperrt';
 const {temp,clone}=isolatedBackend();let server,browserInstance;
 const errors=[],consoleErrors=[],requests=[];
 try{
  const accounts=require(path.join(clone,'lib/helmut/accounts'));
  const storage=require(path.join(clone,'lib/helmut/storage'));
  const mailer=require(path.join(clone,'lib/helmut/invite-mail')),mailCalls=[];
  const originalSend=mailer.sendAccessMail;
  mailer.sendAccessMail=async(message,context)=>{const u=await accounts.getUserByEmailRaw(message.to);mailCalls.push({message,profile:await storage.getProfile(u.politicianId)});return originalSend(message,context);};
  const handler=require(path.join(clone,'server'));
  const admin=await accounts.createUser({name:'Fiktive Verwaltung',email:'admin@example.invalid',role:'admin',password:'Only-Synthetic-123!'});
  await accounts.createUser({name:'Fiktives Fremdkonto',email:'member@example.invalid',role:'abgeordneter',password:'Only-Synthetic-123!'});
  server=http.createServer(handler);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  async function login(email){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'Only-Synthetic-123!'})});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];}
  const cookie=await login(admin.email),memberCookie=await login('member@example.invalid');
  const authenticated=(url,options={})=>fetch(base+url,{...options,headers:{...options.headers,Cookie:cookie}});
  const {createSimpleApi}=await import(pathToFileURL(path.join(root,'verwaltung/einfach/api.mjs')));
  const {customerState,berlinDay,accessState,canManageAccess}=await import(pathToFileURL(path.join(root,'verwaltung/einfach/model.mjs')));
  const api=createSimpleApi({fetcher:authenticated,origin:base});
  await check('Alle Kandidatenassets nur fuer angemeldete Administratoren',async()=>{
   for(const asset of ['','app.mjs','api.mjs','styles.css','profil-auswahl.mjs','versorgung.mjs','logo.svg','sans.woff2','serif.woff2']){
    const route='/verwaltung/einfach/'+asset;
    assert.equal((await fetch(base+route)).status,401);
    assert.equal((await fetch(base+route,{headers:{Cookie:memberCookie}})).status,403);
    const r=await authenticated(route);assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);
    assert.doesNotMatch(r.headers.get('content-security-policy'),/unsafe-eval|unsafe-inline/);
   }
  });
  await check('Feste Assetliste ohne Quellcode-/Traversalfreigabe',async()=>{
   for(const route of ['/verwaltung/einfach/server.js','/verwaltung/einfach/%2e%2e%2fserver.js','/verwaltung/einfach/preview.mjs'])assert.equal((await authenticated(route)).status,404);
   assert.equal((await authenticated('/verwaltung/einfach/',{method:'POST'})).status,405);
   for(const [file,type] of [['logo.svg','image/svg+xml'],['sans.woff2','font/woff2'],['serif.woff2','font/woff2']])assert.equal((await authenticated('/verwaltung/einfach/'+file)).headers.get('content-type'),type);
   assert.equal((await fetch(base+'/verwaltung/original-quellenlauf.mjs')).status,401);assert.equal((await authenticated('/verwaltung/original-quellenlauf.mjs')).status,200);
  });
  await check('Tatsaechlicher Kundenbestand wird gelesen; Admin ist kein Kunde',async()=>{
   const d=await api.load();assert.equal(d.customers.length,1);assert.notEqual(d.customers[0].userId,admin.id);
   assert.equal(d.resultDay,null);assert.equal(customerState(d,d.customers[0]).key,'setup');
  });
  await check('Einfache Kundensicht blendet bekannte Testfamilien aus; Originalbestand bleibt erreichbar',async()=>{
   const cohort=await accounts.createUser({name:'Fiktive Testkohorte',email:'cohort-filter@example.invalid',role:'abgeordneter',politicianId:'test-mdb-kundenfilter',password:'Only-Synthetic-123!'});
   const all=await (await authenticated('/api/admin/customers')).json();
   const regular=await (await authenticated('/api/admin/customers?scope=regular')).json();
   assert(all.kunden.some(c=>c.userId===cohort.id));
   assert.equal(regular.customerScope,'regular');assert(!regular.kunden.some(c=>c.userId===cohort.id));
   assert.equal(regular.counts.kunden,regular.kunden.length);
   assert.equal((await fetch(base+'/api/admin/customers?scope=regular')).status,401);
   assert.equal((await fetch(base+'/api/admin/customers?scope=regular',{headers:{Cookie:memberCookie}})).status,403);
   const seen=[],scoped=createSimpleApi({fetcher:(url,options)=>{seen.push(url);return authenticated(url,options);},origin:base});
   const d=await scoped.load();assert(!d.customers.some(c=>c.userId===cohort.id));assert(seen.includes('/api/admin/customers?scope=regular'));
   // Die einfache Verwaltung fragt nur den Kern der Quellenübersicht ab, nie den vollen Umfang.
   assert(seen.includes('/api/admin/sources-status?umfang=kern'));assert(!seen.includes('/api/admin/sources-status'));
   assert.equal(d.supply.sources.umfang,'kern');assert(!('abdeckung' in d.supply.sources)&&!('faelligkeitsabgleich' in d.supply.sources));scoped.dispose();
  });
  const mandate={party:'SPD',faction:'SPD',parliamentType:'Bundestag',state:'Berlin',constituency:'Kein Wahlkreis (Landesliste)',focusTopics:['Fiktives Thema']};
  let user;
  await check('Vollständige Anlage bestätigt gesperrtes Konto und inaktives Mandat ohne Einladung',async()=>{
   await storage.saveProfile({id:'fiktiver-kunde-einfach',fullName:'Fiktiver Kunde Einfach',party:'SPD',faction:'SPD',profileActive:false});
   const result=await api.createCustomer({...mandate,name:'Fiktiver Kunde Einfach',email:'einfach@example.invalid'});user=result.user;
   assert.match(user.politicianId,/^kunde-/);assert.notEqual(user.politicianId,'fiktiver-kunde-einfach');
   assert.equal((await storage.getProfile('fiktiver-kunde-einfach')).fullName,'Fiktiver Kunde Einfach');
   const stored=await accounts.getUserByIdRaw(user.id);assert.equal(stored.name,'Fiktiver Kunde Einfach');assert.equal(stored.active,false);assert.equal(stored.status,'eingeladen');assert.equal(stored.passwordHash,null);
   assert.doesNotMatch(stored.customer.internalNote,/Ansprechpartner|Tarifwunsch/);
   assert.equal((await accounts.listPendingInvites())[user.id],undefined);
   assert.equal((await storage.getProfile(user.politicianId)).profileActive,false);
   assert.deepEqual((await storage.getProfile(user.politicianId)).focusTopics,mandate.focusTopics);
   assert.equal(mailCalls.length,0);assert.equal(result.invitation,undefined);
   await assert.rejects(api.invite(user.id),e=>e.status===409);
   await assert.rejects(api.setAccess(user.id,true),e=>e.status===409);
   assert.equal((await accounts.getUserByIdRaw(user.id)).active,false);
   assert.equal((await accounts.listPendingInvites())[user.id],undefined);
   assert.equal((await api.load()).customers.some(c=>c.userId===user.id),true);
  });
  await check('Doppelte E-Mail legt kein zweites Konto an',async()=>{
   const before=(await accounts.listUsers()).length;
   await assert.rejects(api.createCustomer({...mandate,name:'Fiktiv Duplikat',email:'einfach@example.invalid'}),e=>e.status===409);
   assert.equal((await accounts.listUsers()).length,before);
  });
  await check('Listenmandat speichert den Regionalbezug getrennt vom Wahlkreis ohne Freigabe',async()=>{
   const listInput={...mandate,name:'Synthetisches Listenmandat 063',email:'listenmandat-063@example.invalid',
    state:'Brandenburg',party:'Bündnis 90/Die Grünen',faction:'Bündnis 90/Die Grünen',
    regionNote:'Frankfurt (Oder) – Oder-Spree',focusTopics:['Klimaschutz','Umwelt','Verkehr']};
   await assert.rejects(api.createCustomer({...listInput,regionNote:'x'.repeat(121)}),e=>e.status===400);
   await assert.rejects(api.createCustomer({...listInput,constituency:listInput.regionNote}),e=>e.status===400);
   assert.equal(await accounts.getUserByEmailRaw(listInput.email),null);
   const {user:prepared}=await api.createCustomer(listInput);
   const {profile,bereitschaft}=await api.profile(prepared.politicianId);
   assert.equal(profile.constituency,'');
   const {resolveProfilePackages}=require(path.join(clone,'lib/helmut/quellenarchitektur/profile-packages'));
   const {mandateNewsSources}=require(path.join(clone,'lib/helmut/scheduler'));
   const {profileFeatures}=require(path.join(clone,'lib/helmut/matching'));
   const pakete=resolveProfilePackages(profile);
   const regional=pakete.diagnostics.regional;
   assert.equal(regional.status,'listenregion');assert.equal(regional.wahlkreis,null);
   assert.deepEqual(regional.suchbegriffe,[listInput.regionNote,'Brandenburg']);
   assert.deepEqual(pakete.required,['bund-basis']);
   assert.deepEqual(pakete.optional,['partei-gruene-bund','fach-verkehr',
    'fach-umwelt-klimaschutz-naturschutz-nukleare-sicherheit','regional-brandenburg',`profil-${profile.id}`]);
   const regionSource=mandateNewsSources(profile).find(source=>source.id===`${profile.id}-news-region`);
   assert.deepEqual(regionSource.queryTerms,['Frankfurt (Oder)','Oder-Spree',...listInput.focusTopics]);
   assert.equal(bereitschaft.bereit,true);assert.equal(profile.profileActive,false);assert.equal(prepared.active,false);
   assert.equal((await accounts.listPendingInvites())[prepared.id],undefined);
   await assert.rejects(api.createCustomer(listInput),e=>e.status===409);
   const {profile:edited}=await api.saveProfile(prepared.politicianId,{fullName:prepared.name,
    constituency:listInput.constituency,regionNote:listInput.regionNote,focusTopics:['Klimaschutz','Verkehr']});
   assert.equal(edited.constituency,'');assert.equal(edited.regionNote,listInput.regionNote);assert.equal(edited.listenmandat,true);
   assert(!profileFeatures(edited).regions.includes(listInput.constituency));
   const {profile:direct}=await api.saveProfile(prepared.politicianId,{fullName:prepared.name,constituency:listInput.regionNote});
   const directRegion=resolveProfilePackages(direct).diagnostics.regional;
   assert.equal(directRegion.status,'wahlkreis_belegt');assert.equal(directRegion.wahlkreis.nummer,63);
   assert.equal(direct.regionNote,'');assert.equal(direct.profileActive,false);
  });
  await check('Unvollstaendige Angaben erzeugen weder Konto noch Einladung',async()=>{
   const before=(await accounts.listUsers()).length,mailCount=mailCalls.length;
   await assert.rejects(api.createCustomer({name:'Fiktiv Unvollstaendig',email:'leer@example.invalid'}),e=>e.status===400);
   await assert.rejects(api.createCustomer({...mandate,name:'Fiktiv Falsch',email:'falsch@example.invalid',constituency:'Falscher Wahlkreis'}),e=>e.status===400);
   assert.equal((await accounts.listUsers()).length,before);assert.equal(mailCalls.length,mailCount);
  });
  await check('Leere oder ausgelassene Schwerpunkte erlauben die gesperrte Anlage, die Versorgung bleibt pausiert',async()=>{
   for(const [email,focusTopics] of [['ohne-themen@example.invalid',[]],['spaeter@example.invalid',undefined]]){
    const result=await api.createCustomer({...mandate,name:'Fiktiv ohne Schwerpunkte',email,focusTopics});
    assert.equal(result.user.active,false);assert.equal((await accounts.listPendingInvites())[result.user.id],undefined);assert.deepEqual((await storage.getProfile(result.user.politicianId)).focusTopics,[]);
    assert.deepEqual(result.validierung.fehlendePflichtfelder,['mind. ein Schwerpunkt oder Ausschuss']);
    const data=await api.load();assert.equal(customerState(data,data.customers.find(c=>c.userId===result.user.id)).label,'Thema fehlt');
    await assert.rejects(api.activateProfile(result.user.politicianId),e=>e.status===409);assert.equal((await storage.getProfile(result.user.politicianId)).profileActive,false);
   }
  });
  await check('Mandatsfehler behaelt gesperrtes Konto und sendet keine Einladung',async()=>{
   const mailCount=mailCalls.length;
   const broken=createSimpleApi({origin:base,fetcher:(url,options={})=>url.startsWith('/api/admin/profile/')&&options.method==='PATCH'?Promise.resolve(new Response('{}',{status:400})):authenticated(url,options)});
   await broken.load();let failure;
   await assert.rejects(broken.createCustomer({...mandate,name:'Fiktiver Abbruch',email:'abbruch@example.invalid'}),e=>{failure=e;return e.stage==='profile'&&!!e.partialAccount;});
   const c=await accounts.getUserByIdRaw(failure.partialAccount.id);assert.equal(c.active,false);
   assert.equal(await storage.getProfile(c.politicianId),null);assert.equal((await accounts.listPendingInvites())[c.id],undefined);assert.equal(mailCalls.length,mailCount);broken.dispose();
  });
  await check('Unklare Antwort einer ausdrücklich gestarteten Einladung wird nicht automatisch wiederholt',async()=>{
   let sends=0;
   const broken=createSimpleApi({origin:base,fetcher:async(url,options={})=>{const r=await authenticated(url,options);if(url.endsWith('/invite')){sends++;throw new Error('Synthetischer Antwortverlust');}return r;}});
   await api.load();
   const staged=(await api.createCustomer({...mandate,name:'Fiktiver Antwortverlust',email:'antwortverlust@example.invalid'})).user;
   await api.activateProfile(staged.politicianId);
   await api.setAccess(staged.id,true);
   await broken.load();
   await assert.rejects(broken.invite(staged.id),e=>e.outcomeUnknown);
   assert.equal(sends,1);
   assert.ok((await accounts.listPendingInvites())[staged.id]);
   assert.equal((await accounts.getUserByIdRaw(staged.id)).active,true);
   broken.dispose();
  });
  await check('Mandatsangaben werden wirklich gespeichert und bleiben zunaechst inaktiv',async()=>{
   const input={fullName:user.name,party:'SPD',faction:'SPD',parliamentType:'Bundestag',state:'Berlin',constituency:'Fiktiver Wahlkreis',focusTopics:['Fiktives Thema']};
   const saved=await api.saveProfile(user.politicianId,input);
   assert.equal(saved.profile.profileActive,false);assert.equal(saved.profile.fullName,user.name);
   assert.deepEqual((await storage.getProfile(user.politicianId)).focusTopics,input.focusTopics);
   assert.equal(customerState(await api.load(),(await api.load()).customers.find(c=>c.userId===user.id)).key,'paused');
  });
  await check('Bestehende Profilfelder bleiben beim Bearbeiten erhalten',async()=>{
   const p=await storage.getProfile(user.politicianId);await storage.saveProfile({...p,internalFutureField:'erhalten'});
   await api.saveProfile(user.politicianId,{fullName:p.fullName,party:p.party,faction:p.faction,parliamentType:p.parliamentType,state:p.state,constituency:p.constituency,focusTopics:['Fiktives Thema Zwei']});
   assert.equal((await storage.getProfile(user.politicianId)).internalFutureField,'erhalten');
  });
  await check('Aktivierung ist explizit und erzeugt noch keinen Briefing-Erfolgsnachweis',async()=>{
   const r=await api.activateProfile(user.politicianId);assert.equal(r.profile.profileActive,true);
   const d=await api.load(),c=d.customers.find(c=>c.userId===user.id);assert.equal(customerState(d,c).key,'unknown');
   assert.equal((await accounts.getUserByIdRaw(user.id)).active,false);
   assert.equal((await accounts.listPendingInvites())[user.id],undefined);
  });
  await check('Fehlender aktueller Profilnachweis verhindert Freigabe und Einladung',async()=>{
   let writes=0;
   const client=createSimpleApi({origin:base,fetcher:async(url,options={})=>{
    if(options.method==='PATCH'||url.endsWith('/invite'))writes++;
    const response=await authenticated(url,options);
    if(url.endsWith('/profile/'+user.politicianId)){
     const detail=await response.json();delete detail.bereitschaft;return Response.json(detail);
    }
    return response;
   }});
   await client.load();
   await assert.rejects(client.setAccess(user.id,true),e=>e.status===409);
   await assert.rejects(client.invite(user.id),e=>e.status===409);
   assert.equal(writes,0);assert.equal((await accounts.getUserByIdRaw(user.id)).active,false);
   client.dispose();
  });
  await check('Erst bestätigte Freigabe erlaubt bewusste Einladung ohne Profiländerung',async()=>{
   const before=await storage.getProfile(user.politicianId);
   const count=mailCalls.length;
   const released=await api.setAccess(user.id,true);
   assert.equal(released.active,true);assert.equal(released.invite,null);assert.equal(mailCalls.length,count);
   const invitation=await api.invite(user.id);
   assert.equal(invitation.purpose,'invite');assert.equal(invitation.mail.sent,false);
   assert.ok((await accounts.listPendingInvites())[user.id]);
   assert.deepEqual(await storage.getProfile(user.politicianId),before);
   assert.equal(mailCalls.length,count+1);assert.equal(mailCalls[count].message.to,user.email);
  });
  await check('Zwei getrennte Neukunden: alte Zugangslinks, Passwortwechsel und Mandatsgrenzen',async()=>{
   const other=(await api.createCustomer({
    ...mandate,name:'Fiktiver Zweitkunde',email:'zweiter@example.invalid',party:'CDU',
    faction:'CDU/CSU',state:'Bayern',constituency:'München-Nord',focusTopics:['Fiktiver Schwerpunkt Zwei']
   })).user;
   assert.notEqual(other.politicianId,user.politicianId);
   const adminCsrf=(await (await authenticated('/api/security/csrf')).json()).token;
   for(const [customer,committee] of [[user,'Gesundheit'],[other,'Verkehr']]){
    const saved=await authenticated('/api/admin/profile/'+customer.politicianId,{
     method:'PATCH',headers:{'Content-Type':'application/json','X-CSRF-Token':adminCsrf},
     body:JSON.stringify({committees:[committee]})
    });
    assert.equal(saved.status,200);
   }
   await api.activateProfile(other.politicianId);
   await api.setAccess(other.id,true);
   const getToken=async(id,purpose)=>{
    const issued=await api.invite(id);
    assert.equal(issued.purpose,purpose);assert.equal(issued.mail.sent,false);
    return new URL(issued.inviteUrl).searchParams.get('token');
   };
   const submit=(token,password)=>fetch(base+'/api/auth/set-password',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,password})
   });
   const sessionCookie=response=>response.headers.get('set-cookie').split(';')[0];
   const session=async(cookie)=>(await (await fetch(base+'/api/auth/session',{headers:{Cookie:cookie}})).json());
   const password='Fiktives-Erstpasswort-123!';
   const newPassword='Fiktives-Neues-Passwort-456!';
   const staleInvite=await getToken(other.id,'invite');
   await api.setAccess(other.id,false);
   await api.setAccess(other.id,true);
   assert.equal((await submit(staleInvite,password)).status,410);
   const enrollB=await submit(await getToken(other.id,'invite'),password);
   assert.equal(enrollB.status,200);
   const cookieB=sessionCookie(enrollB);
   const enrollA=await submit(await getToken(user.id,'invite'),password);
   assert.equal(enrollA.status,200);
   const cookieA=sessionCookie(enrollA);
   for(const [current,foreign,cookie,ownCommittee] of [[user,other,cookieA,'Gesundheit'],[other,user,cookieB,'Verkehr']]){
    const requested=await fetch(base+'/api/profile/current?politicianId='+foreign.politicianId,{headers:{Cookie:cookie}});
    assert.equal(requested.status,200);
    const profile=await requested.json();
    assert.equal(profile.id,current.politicianId);assert.deepEqual(profile.committees,[ownCommittee]);
    assert.deepEqual(profile.focusTopics,(await storage.getProfile(current.politicianId)).focusTopics);
    assert.equal((await fetch(base+'/api/admin/profile/'+foreign.politicianId,{headers:{Cookie:cookie}})).status,403);
   }
   const foreignBefore=await storage.getProfile(other.politicianId);
   const csrf=(await (await fetch(base+'/api/security/csrf',{headers:{Cookie:cookieA}})).json()).token;
   const edit=await fetch(base+'/api/profile/current?politicianId='+other.politicianId,{
    method:'PATCH',headers:{Cookie:cookieA,'Content-Type':'application/json','X-CSRF-Token':csrf},
    body:JSON.stringify({id:other.politicianId,focusTopics:['Geänderter Schwerpunkt Eins']})
   });
   assert.equal(edit.status,200);
   assert.equal((await edit.json()).id,user.politicianId);
   assert.deepEqual(await storage.getProfile(other.politicianId),foreignBefore);

   const loginWith=pass=>fetch(base+'/api/auth/login',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:user.email,password:pass})
   });
   const staleReset=await getToken(user.id,'reset');
   const {sessions,passwordTokens}=await storage.readAuthStore();
   await api.setAccess(user.id,false);
   assert.equal((await session(cookieA)).authenticated,false);
   assert.equal((await loginWith(password)).status,401);
   assert.equal((await submit(staleReset,password)).status,410);
   // Ein vor der Korrektur gesperrtes Konto kann noch alte Sitzung und Resetlink enthalten.
   await storage.mutateAuthStore(store=>{
    assert.ok(!store.sessions.some(row=>row.userId===user.id));
    assert.ok(!store.passwordTokens.some(row=>row.userId===user.id&&!row.usedAt));
    store.sessions.push(...sessions.filter(row=>row.userId===user.id));
    store.passwordTokens.push(...passwordTokens.filter(row=>row.userId===user.id&&!row.usedAt));
   });
   await api.setAccess(user.id,true);
   assert.equal((await submit(staleReset,password)).status,410);
   assert.equal((await session(cookieA)).authenticated,false);
   const freshLogin=await loginWith(password);
   assert.equal(freshLogin.status,200);
   const beforeReset=sessionCookie(freshLogin);
   const reset=await getToken(user.id,'reset');
   const originalLogin=accounts.loginUser;
   let reached,release;
   const loginReached=new Promise(resolve=>{reached=resolve;});
   const loginReleased=new Promise(resolve=>{release=resolve;});
   accounts.loginUser=async(...args)=>{reached();await loginReleased;return originalLogin(...args);};
   const oldLogin=loginWith(password);
   try{
    await Promise.race([loginReached,oldLogin.then(r=>assert.fail('Erwartete lokale Login-Pause, HTTP '+r.status))]);
    const resetResponse=await submit(reset,newPassword);
    assert.equal(resetResponse.status,200);
    assert.equal((await session(sessionCookie(resetResponse))).user.id,user.id);
   }finally{
    release();
    accounts.loginUser=originalLogin;
   }
   assert.equal((await oldLogin).status,401);
   assert.equal((await session(beforeReset)).authenticated,false);
   assert.equal((await submit(reset,newPassword)).status,410);
   assert.equal((await loginWith(newPassword)).status,200);
   assert.equal((await session(cookieB)).user.id,other.id);
  });
  const managed=await accounts.createUser({name:'Fiktive Zugangsprobe',email:'zugangsprobe@example.invalid',role:'abgeordneter',password:'Only-Synthetic-123!'});
  await storage.saveProfile({id:managed.politicianId,fullName:managed.name,party:'SPD',faction:'SPD',profileActive:false});
  await check('Zugangsanzeige trennt Einladung, Freigabe, Sperre und unbekannten Stand',async()=>{
   assert.equal(accessState({active:false,status:'eingeladen',role:'abgeordneter'}).key,'prepared');
   assert.equal(accessState({active:true,status:'eingeladen'}).key,'invited');
   assert.equal(accessState({active:true,status:'aktiv'}).key,'active');
   assert.equal(accessState({active:false,status:'aktiv'}).key,'blocked');
   assert.equal(accessState({active:true,status:'gekuendigt'}).key,'blocked');
   assert.equal(accessState({status:'aktiv'}).key,'unknown');
   assert.equal(canManageAccess({...managed,role:'admin'}),false);
  });
  await check('Sperren und Freigeben nutzt echte Kontorouten ohne Mail oder Mandatsaktivierung',async()=>{
   const profile=JSON.stringify(await storage.getProfile(managed.politicianId)),mails=mailCalls.length;
   const session=await login(managed.email);
   await api.setAccess(managed.id,false);
   assert.equal((await accounts.getUserByIdRaw(managed.id)).active,false);
   assert.equal((await (await fetch(base+'/api/auth/session',{headers:{Cookie:session}})).json()).authenticated,false);
   await api.setAccess(managed.id,true);
   const again=await login(managed.email);assert.ok(again);
   assert.equal((await accounts.getUserByIdRaw(managed.id)).active,true);
   assert.equal(JSON.stringify(await storage.getProfile(managed.politicianId)),profile);
   assert.equal(mailCalls.length,mails);
  });
  await check('Zugangsaktionen lehnen Administratoren und gekuendigte Konten ab',async()=>{
   await assert.rejects(api.setAccess(admin.id,false),e=>e.status===409);
   assert.equal((await accounts.getUserByIdRaw(admin.id)).active,true);
   await accounts.updateUser(managed.id,{status:'gekuendigt'});
   await assert.rejects(api.setAccess(managed.id,true),e=>e.status===409);
   assert.equal((await accounts.getUserByIdRaw(managed.id)).active,false);
   await accounts.updateUser(managed.id,{status:'aktiv'});
  });
  await check('Verlorener Lesebeleg nach Zugangsaenderung bleibt offen und erzeugt keinen zweiten Write',async()=>{
   let applied=false,writes=0;
   const p=createSimpleApi({origin:base,fetcher:async(url,options={})=>{
    if(url==='/api/admin/users'&&applied)return new Response('{}',{status:503});
    const result=await authenticated(url,options);
    if(url==='/api/admin/users/'+managed.id&&options.method==='PATCH'){applied=true;writes++;}
    return result;
   }});
   await p.load();await assert.rejects(p.setAccess(managed.id,false),e=>e.outcomeUnknown===true);
   assert.equal(writes,1);assert.equal((await accounts.getUserByIdRaw(managed.id)).active,false);p.dispose();
   await api.load();await api.setAccess(managed.id,true);
  });
  await check('Direkte Loeschung entfernt nur das bestaetigte Konto und dessen Kundensitzung',async()=>{
   const target=await accounts.createUser({name:'Fiktives Loeschkonto',email:'loeschen@example.invalid',role:'abgeordneter',password:'Only-Synthetic-123!',politicianId:user.politicianId});
   const targetCookie=await login(target.email);
   const profile=await storage.getProfile(user.politicianId),sentBefore=mailCalls.length;
   await api.load();
   await api.deleteCustomer(target.id);
   assert.equal(await accounts.getUserByIdRaw(target.id),null);
   assert.equal((await (await fetch(base+'/api/auth/session',{headers:{Cookie:targetCookie}})).json()).authenticated,false);
   assert.ok(await accounts.getUserByIdRaw(user.id));
   assert.deepEqual(await storage.getProfile(user.politicianId),profile);
   assert.equal(mailCalls.length,sentBefore);
   assert.ok(!(await api.load()).customers.some(c=>c.userId===target.id));
  });
  await check('Loeschung verlangt bestaetigte Ziel-ID und wiederholt keinen unklaren Auftrag',async()=>{
   let deletes=0;
   const p=createSimpleApi({origin:base,fetcher:(url,options={})=>{
    if(options.method!=='DELETE')return authenticated(url,options);
    assert.equal(url,'/api/admin/users/'+managed.id);
    assert.ok(options.headers['X-CSRF-Token']);
    deletes++;
    return new Response(JSON.stringify({ok:true,deletedUserId:user.id}),{status:200});
   }});
   try{
    await p.load();
    await assert.rejects(p.deleteCustomer(managed.id),e=>e.outcomeUnknown===true);
    assert.equal(deletes,1);
    assert.ok(await accounts.getUserByIdRaw(managed.id));
   }finally{p.dispose();}
  });
  await check('Status aus aktuellen gebundenen Antwortpositionen; Qualitaetsurteil bleibt offen',async()=>{
   const d=await api.load(),c=d.customers.find(c=>c.userId===user.id),pos={stufe:3,ursache:null};
   d.resultDay=berlinDay(d.now);d.results={[user.politicianId]:{positionen:{briefing:pos,zustellung:pos,lage:pos}}};
   assert.equal(customerState(d,c).key,'current');assert.match(customerState(d,c).reason,/lesen Sie es selbst/);
   d.resultDay='2000-01-01';assert.equal(customerState(d,c).key,'unknown');
   d.resultDay=berlinDay(d.now);d.results[user.politicianId].positionen.briefing={stufe:0,ursache:'fehlt'};assert.equal(customerState(d,c).key,'problem');
   d.customers.push({...c,userId:'zweite-zuordnung'});assert.equal(customerState(d,c).key,'setup');
  });
  await check('Eine Vorschau darf keine echten Konten anlegen',async()=>{
   let writes=0;const p=createSimpleApi({fetcher:async(url,options={})=>{
    if(options.method&&options.method!=='GET')writes++;
    return {ok:true,status:200,json:async()=>url.includes('customers')?{kunden:[],customerScope:'regular'}:url.includes('overview')?{mandates:[],system:{deploy:{environment:'preview'}}}:{verfuegbar:false}};
   }});await p.load();await assert.rejects(p.createCustomer({name:'Fiktiv',email:'f@example.invalid'}),/Vorschau/);await assert.rejects(p.sourceRun.start(),/Vorschau/);await assert.rejects(p.setAccess('synthetic-customer',false),/Vorschau/);await assert.rejects(p.deleteCustomer('synthetic-customer'),/Vorschau/);assert.equal(writes,0);p.dispose();
  });
  await check('401 entfernt statt erfolgreichem Leerbestand den gesamten Zugriff',async()=>{
   const denied=createSimpleApi({fetcher:async()=>({ok:false,status:401,json:async()=>({})})});await assert.rejects(denied.load(),e=>e.status===401);denied.dispose();
  });
  await check('Kanonische HTTPS-Zugangslinks werden angezeigt, aber niemals aufgerufen',async()=>{
   const calls=[],url='https://kanonisches-beispiel.invalid/passwort-setzen?token=synthetisch';
   const p=createSimpleApi({fetcher:async(route,options={})=>{
    calls.push(route);let value={verfuegbar:false};
    if(route.includes('customers'))value={kunden:[],customerScope:'regular'};
    else if(route.includes('overview'))value={mandates:[],system:{deploy:{environment:'local'}}};
    else if(route==='/api/admin/users')value=[{id:'synthetic-invite',role:'abgeordneter',status:'eingeladen',active:true}];
    else if(route==='/api/security/csrf')value={token:'f'.repeat(32)};
    else if(route.endsWith('/invite'))value={inviteUrl:url,mail:{sent:false}};
    return {ok:true,status:200,json:async()=>value};
   }});await p.load();assert.equal((await p.invite('synthetic-invite')).inviteUrl,url);assert.ok(calls.every(x=>x.startsWith('/api/')));p.dispose();
  });
  await check('Quellenmetadaten und UTC-Zeitplan bleiben von einem Briefingerfolg getrennt',async()=>{
   const {latestSourceRun,sourceStandstill,nextSourceCheck,sourceRunView,briefingSummary}=await import(pathToFileURL(path.join(root,'verwaltung/einfach/versorgung.mjs')));
   const history={processRuns:[{process:'warteschlange-crawl',startedAt:'2026-11-12T03:00:00Z',status:'running'}],zeitplan:[{path:'/api/cron/crawl?arbeitsfenster=1',schedule:'0,15,30,45 3 * * *'},{path:'/api/cron/crawl',schedule:'0 4 * * *'}]};
   const lauf={startedAt:'2026-11-12T03:00:00Z'},steht=(grund,zeit)=>sourceStandstill({grund},lauf,'2026-11-12T'+zeit+'Z');
   assert.equal(steht('automatik-unbekannt','04:01:00'),lauf.startedAt);assert.equal(steht('automatik-startfehler','05:00:00'),lauf.startedAt);
   assert.equal(steht('automatik-unbekannt','03:30:00'),null);assert.equal(steht('automatik-erledigt','09:00:00'),null);assert.equal(sourceStandstill({grund:'automatik-unbekannt'},null),null);
   assert.equal(latestSourceRun(history,'2026-11-12T03:02:00Z').label,'Läuft');assert.equal(latestSourceRun(history,'2026-11-12T08:00:00Z').label,'Abschluss offen');
   assert.equal(nextSourceCheck(history,'2026-11-12T03:16:00Z'),'2026-11-12T03:30:00.000Z');assert.equal(nextSourceCheck(history,'2026-11-12T05:00:00Z'),'2026-11-13T03:00:00.000Z');
   assert.equal(nextSourceCheck({zeitplan:[{path:'/api/cron/crawl',schedule:'*/15 * * * *'}]}),null);
   assert.equal(sourceRunView({zustand:'gesperrt',grund:'fensterkontingent-erschoepft'}).disabled,true);
   assert.equal(briefingSummary(await api.load()).ready,0);
  });
  await check('Fehlerliste der Quellen nennt Grund und Aufgabe und meldet ohne Befund nie Ruhe',async()=>{
   const {sourceProblems,customerGaps,gapSummary}=await import(pathToFileURL(path.join(root,'verwaltung/einfach/versorgung.mjs')));
   for(const s of [null,{},{verfuegbar:true},{verfuegbar:true,stoerungen:{verfuegbar:false,handlungsbedarf:[]}},{verfuegbar:false,stoerungen:{verfuegbar:true,handlungsbedarf:[]}}]){
    const r=sourceProblems(s);assert.equal(r.known,false);assert.equal(r.title,'Der Stand der Quellen ist nicht bestätigt.');
   }
   const stand=(handlungsbedarf,rest={})=>({verfuegbar:true,stoerungen:{verfuegbar:true,handlungsbedarf,...rest}});
   assert.equal(sourceProblems(stand([])).title,'Keine Quelle braucht Sie gerade.');
   const r=sourceProblems(stand([{name:'Beispiel A',stufe:'handeln',klasse:'leer',wirkung:{art:'keine'}},
    {name:'Beispiel B',stufe:'akut',klasse:'blockiert',ursache:'http-429',problemSeit:'2026-11-10T04:00:00Z',wiederholungen:4,wirkung:{art:'paket_ohne_funktionierenden_weg'}},
    {quelle:'x',klasse:'neu',ursache:'neu'}],{zaehler:{unbekannt:2},stufen:{beobachten:1}}));
   assert.equal(r.title,'3 Quellen brauchen Sie.');assert.deepEqual(r.items.map(i=>i.name),['Beispiel B','Beispiel A','x']);
   assert.equal(r.items[0].why,'Der Anbieter begrenzt unsere Abrufe.');assert.equal(r.items[0].repeats,4);assert.equal(r.items[0].since,'2026-11-10T04:00:00Z');
   assert.equal(r.items[2].why,'Der Grund ist noch nicht klar.');assert.equal(r.items[2].todo,'Quelle prüfen.');
   assert.equal(r.unknown,2);assert.equal(r.watch,1);assert.ok(r.items.every(i=>i.todo&&i.effect));
   const lage=(versorgung,profileActive=true)=>({customers:[{userId:'u1',name:'Erfundene Person',politicianId:'mandat-test'}],overview:{mandates:[{id:'mandat-test',profileActive}]},results:{'mandat-test':{versorgung}}});
   assert.deepEqual(customerGaps(lage({zustand:'offen',themen:['Landtag'],artikel:2})),[{id:'u1',name:'Erfundene Person',topics:['Landtag'],articles:2}]);
   assert.equal(customerGaps(lage({zustand:'unbekannt',themen:[],artikel:0})).length,1,'Unbekannt bleibt sichtbar');
   assert.deepEqual(customerGaps(lage({zustand:'kein-bekannter-rueckstand',themen:[],artikel:0})),[]);
   const g=(name,topics=[],articles=0)=>({id:name,name,topics,articles});
   assert.equal(gapSummary([]),null);
   assert.deepEqual(gapSummary([g('A',['Landtag']),g('B')]),{title:'Einem Kunden fehlt heute etwas im Briefing.',text:'A'});
   assert.deepEqual(gapSummary([g('B')]),{title:'Bei einem Kunden ist der Quellenstand noch offen.',text:'B'},'Unbekannt gilt nicht als fehlend');
   assert.deepEqual(gapSummary(['A','B','C','D','E'].map(n=>g(n,[],1))),{title:'5 Kunden fehlt heute etwas im Briefing.',text:'A, B, C und 2 weitere'});
   assert.deepEqual(customerGaps(lage(null)),[]);assert.deepEqual(customerGaps(lage({zustand:'offen',themen:['Landtag'],artikel:2},false)),[]);
  });
  await check('Abgewiesener Quellenstart raeumt die Auftragskennung auf und entzieht Schreibzugriff',async()=>{
   const saved=new Map(),events=[];
   const p=createSimpleApi({host:{crypto:require('node:crypto').webcrypto,sessionStorage:{getItem:k=>saved.get(k)||null,setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)}},fetcher:async(url,options={})=>{
    if(url==='/api/admin/quellenlauf'&&options.method==='POST')return new Response('{}',{status:401});
    let value=url.includes('customers')?{kunden:[],customerScope:'regular'}:url.includes('overview')?{mandates:[],system:{deploy:{environment:'local'}}}:url==='/api/security/csrf'?{token:'s'.repeat(32)}:{verfuegbar:false};
    return new Response(JSON.stringify(value),{status:200,headers:{'Content-Type':'application/json'}});
   }});await p.load();p.sourceRun.subscribe(s=>events.push(s));await p.sourceRun.start();assert.ok(events.some(s=>s.accessStatus===401));assert.equal(saved.has('helmut-admin-quellenauftrag-v1'),false);await assert.rejects(p.sourceRun.start());p.dispose();
  });
  // ---- Kundenpflege: vollständig löschen, pausieren, Ausschüsse, Wortlaut (02.01.2027) ----
  // Die echte Oberfläche ohne Browser: Gezeigtes HTML lesen, Klicks nur auf sichtbare, freie Knöpfe.
  async function bedienung(client,{antwort=()=>true}={}){
   const {mountAdministration}=await import(pathToFileURL(path.join(root,'verwaltung/einfach/app.mjs')));
   const handlers={},fragen=[];let html='';
   const fenster={confirm:text=>{fragen.push(text);return antwort(text);},scrollTo(){},addEventListener(){},removeEventListener(){}};
   const wurzel={dataset:{},ownerDocument:{defaultView:fenster},get innerHTML(){return html;},set innerHTML(v){html=v;},querySelector:()=>null,querySelectorAll:()=>[],
    addEventListener:(type,fn)=>{handlers[type]=fn;},removeEventListener(){},replaceChildren(){html='';}};
   const mounted=mountAdministration(wurzel,{api:client});await mounted.ready;
   const knopf=(attribut,wert)=>[...html.matchAll(/<button\b[^>]*>/g)].map(m=>m[0]).find(tag=>tag.includes(`data-${attribut}="${wert}"`));
   const klick=(attribut,wert)=>{
    const tag=knopf(attribut,wert);assert.ok(tag,`Knopf ${attribut}=${wert} fehlt`);assert.doesNotMatch(tag,/ disabled/);
    const dataset=Object.fromEntries([...tag.matchAll(/data-([a-z]+)="([^"]*)"/g)].map(m=>[m[1],m[2]]));
    return handlers.click({target:{closest:sel=>sel===`[data-${attribut}]`?{dataset}:null},preventDefault(){}});
   };
   const formular=(id,values={})=>{
    const teile={submit:{disabled:true},confirm:{value:''},count:{textContent:''},container:{innerHTML:''},ausschuesse:{innerHTML:''}};
    const form={id,values,elements:{},querySelectorAll:()=>[],reportValidity:()=>true,
     querySelector:sel=>sel.includes('submit')?teile.submit:sel==='#erase-confirm'?teile.confirm:sel.includes('pick-count')?teile.count:sel==='[data-committees]'?teile.ausschuesse:teile.container};
    const ziel=rest=>({...rest,closest:sel=>sel==='form'?form:null});
    return {teile,felder:elements=>{form.elements=elements;},eingabe:rest=>handlers.input({target:ziel(rest)}),
     bestaetigung:value=>{teile.confirm.value=value;handlers.input({target:ziel({id:'erase-confirm',name:'confirm',value})});},
     absenden:()=>handlers.submit({target:ziel({}),preventDefault(){}})};
   };
   return {html:()=>html,text:()=>html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' '),fragen,knopf,klick,formular,
    kunde:async id=>{await klick('nav','customers');await klick('customer',id);},dispose:()=>mounted.dispose()};
  }
  const merkzettel=()=>{const daten=new Map();return {daten,localStorage:{getItem:k=>daten.has(k)?daten.get(k):null,setItem:(k,v)=>daten.set(k,v),removeItem:k=>daten.delete(k)}};};
  const neuerKunde=async(name,rest={})=>(await api.createCustomer({...mandate,name,email:name.toLowerCase().replace(/[^a-z]+/g,'-')+'@example.invalid',...rest})).user;
  const istLoeschung=(url,options)=>url.startsWith('/api/privacy/delete')&&options.method==='POST';
  await api.load();
  await check('Vollständige Löschung trifft genau dieses Mandat und nur mit Administratorrecht',async()=>{
   const ziel=await neuerKunde('Fiktive Löschprobe'),nachbar=await neuerKunde('Fiktive Nachbarin');
   const profilNachbar=await storage.getProfile(nachbar.politicianId),vorher=(await accounts.listUsers()).map(u=>u.id);
   const fremdCsrf=(await (await fetch(base+'/api/security/csrf',{headers:{Cookie:memberCookie}})).json()).token;
   const fremd=await fetch(base+'/api/privacy/delete?politicianId='+ziel.politicianId,{method:'POST',headers:{Cookie:memberCookie,'Content-Type':'application/json','X-CSRF-Token':fremdCsrf},body:'{"confirm":"DELETE"}'});
   assert.ok(fremd.status>=400&&fremd.status<500);assert.ok(await storage.getProfile(ziel.politicianId));
   assert.deepEqual((await accounts.listUsers()).map(u=>u.id),vorher);
   assert.deepEqual(await api.deleteMandate(ziel.politicianId,[ziel.id]),{state:'done'});
   assert.equal(await storage.getProfile(ziel.politicianId),null);
   assert.deepEqual((await accounts.listUsers()).map(u=>u.id),vorher.filter(id=>id!==ziel.id));
   assert.deepEqual(await storage.getProfile(nachbar.politicianId),profilNachbar);
   assert.deepEqual(api.openDeletions(),[]);
  });
  await check('Löschung verlangt Name oder Kennung, sendet bei Doppelklick einmal und meldet erst nach Bestätigung Erfolg',async()=>{
   const ziel=await neuerKunde('Fiktive Doppelklickprobe');let gesendet=0,weiter;const halt=new Promise(resolve=>{weiter=resolve;});
   const client=createSimpleApi({origin:base,host:merkzettel(),fetcher:async(url,options={})=>{if(istLoeschung(url,options)){gesendet++;assert.equal(url,'/api/privacy/delete?politicianId='+ziel.politicianId);await halt;}return authenticated(url,options);}});
   const ui=await bedienung(client);await ui.kunde(ziel.id);await ui.klick('action','erase');
   assert.match(ui.text(),/Kunden vollständig löschen\?/);assert.match(ui.text(),/nicht rückgängig/);assert.match(ui.text(),/Bitte genau so schreiben\./);
   const form=ui.formular('erase-form');
   for(const falsch of ['','Fiktive','Fiktive Nachbarin',ziel.email]){form.bestaetigung(falsch);assert.equal(form.teile.submit.disabled,true);await form.absenden();}
   assert.equal(gesendet,0);
   form.bestaetigung(ziel.politicianId);assert.equal(form.teile.submit.disabled,false);
   form.bestaetigung(' Fiktive  Doppelklickprobe ');assert.equal(form.teile.submit.disabled,false);
   const erster=form.absenden();await form.absenden();
   while(!gesendet)await new Promise(resolve=>setImmediate(resolve));
   assert.match(ui.text(),/Löschung läuft/);assert.doesNotMatch(ui.text(),/wurde vollständig gelöscht/);assert.ok(await storage.getProfile(ziel.politicianId));
   weiter();await erster;
   assert.equal(gesendet,1);assert.match(ui.text(),/Fiktive Doppelklickprobe wurde vollständig gelöscht\. Der Server hat das bestätigt\./);
   assert.equal(await accounts.getUserByIdRaw(ziel.id),null);assert.equal(ui.knopf('customer',ziel.id),undefined);ui.dispose();
  });
  await check('Offene, unklare und abgelehnte Löschungen heißen nie gelöscht und bleiben fortsetzbar',async()=>{
   const {deletionStatus}=await import(pathToFileURL(path.join(root,'verwaltung/einfach/model.mjs')));
   const quelle=fs.readFileSync(path.join(root,'client.js'),'utf8').match(/function privacyDeleteStatus\(result\) \{[\s\S]*?\n\}/)[0];
   const codes=[...quelle.matchAll(/case "([^"]+)"/g)].map(m=>m[1]);assert.ok(codes.length>=8);
   const allgemein=deletionStatus({ok:false}).text;
   for(const code of codes){const r=deletionStatus({ok:false,loeschstatus:code});assert.equal(r.state,code==='mandatsloeschung-nicht-freigegeben'?'none':'open',code);assert.notEqual(r.text,allgemein,code);}
   const ziel=await neuerKunde('Fiktive Unterbrechung'),host=merkzettel();let modus,gesendet=0;
   const json=(status,body)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
   const neu=()=>createSimpleApi({origin:base,host,fetcher:async(url,options={})=>{
    if(!istLoeschung(url,options))return authenticated(url,options);gesendet++;
    if(modus==='abbruch'){await authenticated(url,options);throw new Error('Synthetischer Verbindungsabbruch');}
    return modus?modus():authenticated(url,options);
   }});
   let client=neu();await client.load();const loesche=()=>client.deleteMandate(ziel.politicianId,[ziel.id]);
   modus=()=>json(409,{error:'Dieser Versuch hat nichts gelöscht. Synthetisch.'});
   await assert.rejects(loesche(),e=>e.status===409&&/nichts gelöscht\. Synthetisch/.test(e.message));assert.deepEqual(client.openDeletions(),[]);
   modus=()=>json(200,{ok:false,loeschstatus:'mandatsloeschung-nicht-freigegeben'});
   assert.equal((await loesche()).state,'none');assert.deepEqual(client.openDeletions(),[]);
   for(const antwort of [()=>json(500,{}),()=>json(200,{}),()=>json(200,{ok:true}),()=>json(200,{ok:true,politicianId:user.politicianId}),()=>json(200,{ok:false,loeschstatus:'wartet-auf-mandatsarbeit'}),()=>json(200,{ok:false,loeschstatus:'neuer-code'})]){
    modus=antwort;assert.equal((await loesche()).state,'open');assert.deepEqual(client.openDeletions(),[ziel.politicianId]);
   }
   // Eine spätere Ablehnung hebt eine schon bestehende Sperre nicht auf.
   modus=()=>json(409,{error:'Belegt.'});await assert.rejects(loesche());assert.deepEqual(client.openDeletions(),[ziel.politicianId]);
   client.dispose();client=neu();let ui=await bedienung(client);await ui.kunde(ziel.id);
   assert.match(ui.text(),/Löschung noch nicht abgeschlossen/);assert.equal(ui.knopf('action','access-enable'),undefined);assert.equal(ui.knopf('action','activate'),undefined);
   modus='abbruch';await ui.klick('action','erase-resume');
   assert.match(ui.text(),/noch nicht bestätigt/);assert.doesNotMatch(ui.text(),/wurde vollständig gelöscht/);ui.dispose();
   // Das Konto ist serverseitig schon weg. Auch nach neuem Öffnen bleibt die offene Löschung sichtbar.
   assert.equal(await accounts.getUserByIdRaw(ziel.id),null);assert.deepEqual([...host.daten.values()],[JSON.stringify([ziel.politicianId])]);
   client=neu();ui=await bedienung(client);await ui.klick('nav','customers');
   assert.equal(ui.knopf('customer',ziel.id),undefined);assert.match(ui.text(),new RegExp('Löschung noch nicht abgeschlossen.*'+ziel.politicianId));
   modus=null;await ui.klick('action','erase-resume');
   assert.match(ui.text(),/wurde vollständig gelöscht/);assert.equal(host.daten.size,0);ui.dispose();
  });
  const offenerKunde=async(name,antwort)=>{
   const ziel=await neuerKunde(name);await api.activateProfile(ziel.politicianId);await api.setAccess(ziel.id,true);
   const ui=await bedienung(createSimpleApi({origin:base,host:merkzettel(),fetcher:(url,options={})=>istLoeschung(url,options)?antwort(ui):authenticated(url,options)}));
   await ui.kunde(ziel.id);await ui.klick('action','erase');const form=ui.formular('erase-form');form.bestaetigung(name);await form.absenden();return {ziel,ui};
  };
  await check('Ungeklärte Quellen behaupten keine Sperre; Pausieren und Sperren bleiben erreichbar',async()=>{
   const {deletionStatus}=await import(pathToFileURL(path.join(root,'verwaltung/einfach/model.mjs')));
   for(const loeschstatus of ['quellenbesitz-unklar','quellenherkunft-der-ablagen-offen','geteilte-analysen-der-quellen-offen'])
    assert.equal(deletionStatus({ok:false,loeschstatus}).text,'Der Kunde ist noch nicht gelöscht. Ob er schon gesperrt ist, steht nicht fest. Gemeinsam genutzte Quellen müssen erst geklärt werden. Bitte geben Sie das an die Technik.');
   const {ziel,ui}=await offenerKunde('Fiktive Quellenklärung',()=>Response.json({ok:false,loeschstatus:'quellenbesitz-unklar'}));
   assert.match(ui.text(),/steht nicht fest/);await ui.klick('action','pause');
   assert.equal((await storage.getProfile(ziel.politicianId)).profileActive,false);assert.match(ui.text(),/Briefings pausiert\./);assert.match(ui.text(),/Löschung noch nicht abgeschlossen/);
   await ui.klick('action','access-disable');assert.equal((await accounts.getUserByIdRaw(ziel.id)).active,false);assert.match(ui.text(),/Löschung noch nicht abgeschlossen/);ui.dispose();
  });
  await check('Nach einem Verbindungsfehler bleibt der Kunde bedienbar und der Hinweis stehen; während der Löschung fehlt „fortsetzen“',async()=>{
   let waehrend='';const {ziel,ui}=await offenerKunde('Fiktiver Funkabbruch',async ui=>{waehrend=ui.html();throw new Error('Synthetischer Verbindungsfehler');});
   assert.match(waehrend,/Löschung läuft/);assert.doesNotMatch(waehrend,/erase-resume|data-action="pause"/);
   await ui.kunde(ziel.id);assert.ok(ui.knopf('action','erase-resume'));
   await ui.klick('action','pause');assert.match(ui.fragen.at(-1),/Ein schon eingeplantes oder laufendes Briefing kann heute noch fertig werden\./);
   await ui.klick('action','access-disable');
   assert.equal((await storage.getProfile(ziel.politicianId)).profileActive,false);assert.equal((await accounts.getUserByIdRaw(ziel.id)).active,false);assert.ok(ui.knopf('action','erase-resume'));ui.dispose();
  });
  await check('Übersicht zählt offene Löschungen, auch ohne Konto',async()=>{
   const {createPreviewApi}=await import(pathToFileURL(path.join(root,'verwaltung/einfach/preview.mjs')));
   const uebersicht=async(offen,userIds)=>{const vorschau=createPreviewApi(),laden=vorschau.load;vorschau.openDeletions=()=>offen;vorschau.load=async()=>{const d=await laden();return {...d,customers:d.customers.filter(c=>userIds.includes(c.userId))};};const ui=await bedienung(vorschau),text=ui.text();ui.dispose();return text;};
   assert.match(await uebersicht([],['preview-mitte']),/Keine offenen Hinweise\./);
   const mitKonto=await uebersicht(['mandat-mitte'],['preview-mitte']);assert.match(mitKonto,/1 Kunde braucht eine Prüfung\./);assert.match(mitKonto,/Beispiel Mitte.*Löschung offen/);
   for(const ids of [['preview-mitte'],[]]){const ohne=await uebersicht(['kunde-weg'],ids);assert.match(ohne,/1 Kunde braucht eine Prüfung\./);assert.doesNotMatch(ohne,/Keine offenen Hinweise|Noch keine Kunden|Legen Sie Ihren ersten/);}
  });
  await check('Nachgetragenes Parlament behält gespeicherte Ausschüsse, ein Wechsel leert sie',async()=>{
   const ziel=await neuerKunde('Fiktive Altangabe');await storage.saveProfile({...(await storage.getProfile(ziel.politicianId)),committees:['Gesundheit'],committee:'Gesundheit'});
   const ui=await bedienung(createSimpleApi({origin:base,host:merkzettel(),fetcher:async(url,options={})=>{
    const r=await authenticated(url,options);if(!url.endsWith('/profile/'+ziel.politicianId))return r;const d=await r.json();d.profile.parliamentType='';return Response.json(d);}}));
   await ui.kunde(ziel.id);await ui.klick('action','profile');const form=ui.formular('profile-form');
   form.felder({constituency:{},parliamentType:{value:'Bundestag'},state:{value:'Berlin'}});
   for(let i=0;i<2;i++)form.eingabe({name:'parliamentType',value:'Bundestag'});
   assert.match(form.teile.ausschuesse.innerHTML,/value="Gesundheit" checked/);
   form.eingabe({name:'parliamentType',value:'Landtag'});assert.doesNotMatch(form.teile.ausschuesse.innerHTML,/ checked/);ui.dispose();
  });
  await check('Vollständige Löschung rührt Administratoren und unbekannte Mitkonten nicht an',async()=>{
   const ziel=await neuerKunde('Fiktive Schutzprobe');let gesendet=0,fremd;
   const client=createSimpleApi({origin:base,host:merkzettel(),fetcher:async(url,options={})=>{
    if(istLoeschung(url,options))gesendet++;
    const r=await authenticated(url,options);
    return url==='/api/admin/users'?Response.json([...(await r.json()),{id:'fremdes-konto',politicianId:ziel.politicianId,...fremd}]):r;
   }});await client.load();
   for(fremd of [{role:'admin'},{role:'abgeordneter'}])await assert.rejects(client.deleteMandate(ziel.politicianId,[ziel.id]),e=>e.status===409&&/nichts gelöscht/.test(e.message));
   fremd={role:'admin'};await assert.rejects(client.deleteMandate(ziel.politicianId,[ziel.id,'fremdes-konto']),e=>e.status===409);
   for(const id of ['','Kunde-Gross','a--b','../x',null])await assert.rejects(client.deleteMandate(id,[]),e=>e.status===400);
   assert.equal(gesendet,0);assert.ok(await accounts.getUserByIdRaw(ziel.id));assert.ok(await accounts.getUserByIdRaw(admin.id));client.dispose();
   let posts=0;const vorschau=createSimpleApi({host:merkzettel(),fetcher:async(url,options={})=>{if(options.method!=='GET')posts++;return Response.json(url.includes('customers')?{kunden:[],customerScope:'regular'}:url.includes('overview')?{mandates:[],system:{deploy:{environment:'preview'}}}:{verfuegbar:false});}});
   await vorschau.load();await assert.rejects(vorschau.deleteMandate('kunde-x',[]),/Vorschau/);await assert.rejects(vorschau.pauseProfile('kunde-x'),/Vorschau/);assert.equal(posts,0);vorschau.dispose();
  });
  await check('Nur Zugang löschen nennt ehrlich, was bleibt',async()=>{
   const ziel=await neuerKunde('Fiktive Zugangslöschung'),ui=await bedienung(createSimpleApi({fetcher:authenticated,origin:base,host:merkzettel()}));
   await ui.kunde(ziel.id);assert.match(ui.text(),/Nur Zugang löschen/);assert.doesNotMatch(ui.text(),/Nutzer löschen/);
   await ui.klick('action','delete-customer');
   assert.match(ui.fragen.at(-1),/laufende Briefings laufen weiter/);assert.match(ui.text(),/Zugang gelöscht\. Angaben und Briefings des Kunden sind weiter gespeichert\./);
   assert.equal(await accounts.getUserByIdRaw(ziel.id),null);assert.ok(await storage.getProfile(ziel.politicianId));ui.dispose();
  });
  await check('Briefings lassen sich pausieren und starten, der Zugang bleibt unberührt',async()=>{
   const {isActiveMandate}=require(path.join(clone,'lib/helmut/tenant-context'));
   const ziel=await neuerKunde('Fiktive Pausenprobe');await api.activateProfile(ziel.politicianId);await api.setAccess(ziel.id,true);
   const vorher=await storage.getProfile(ziel.politicianId),konto=await accounts.getUserByIdRaw(ziel.id);let schreibt=0;
   const ui=await bedienung(createSimpleApi({origin:base,host:merkzettel(),fetcher:(url,options={})=>{if(options.method==='PATCH'){schreibt++;assert.match(options.body,/^\{"profileActive":(true|false)\}$/);}return authenticated(url,options);}}));
   await ui.kunde(ziel.id);assert.match(ui.text(),/Zugang sperren Der Kunde kann sich nicht mehr anmelden\. Briefings laufen weiter\./);
   const erster=ui.klick('action','pause');await new Promise(resolve=>setImmediate(resolve));assert.match(ui.knopf('action','pause'),/ disabled/);await erster;
   assert.equal(schreibt,1);assert.match(ui.text(),/Briefings pausiert\./);
   const pausiert=await storage.getProfile(ziel.politicianId);assert.equal(isActiveMandate(pausiert),false);
   const ohneZeit=p=>{const {updatedAt,profileActive,...rest}=p;return rest;};assert.deepEqual(ohneZeit(pausiert),ohneZeit(vorher));
   assert.deepEqual(await accounts.getUserByIdRaw(ziel.id),konto);
   await ui.klick('action','activate');assert.equal(isActiveMandate(await storage.getProfile(ziel.politicianId)),true);assert.equal(schreibt,2);
   await assert.rejects(api.activateProfile(ziel.politicianId),e=>e.status===409);
   await accounts.updateUser(ziel.id,{active:false});await api.pauseProfile(ziel.politicianId);await ui.klick('action','refresh');
   assert.match(ui.text(),/Briefings starten/,'Auch bei gesperrtem Zugang bleibt der Weg zurück sichtbar');
   await assert.rejects(api.pauseProfile(ziel.politicianId),e=>e.status===409);ui.dispose();
  });
  await check('Unklare Pause bleibt offen und wird nach dem Neuladen wieder bedienbar',async()=>{
   const ziel=await neuerKunde('Fiktive Pausenstörung');await api.activateProfile(ziel.politicianId);let verloren=true;
   const ui=await bedienung(createSimpleApi({origin:base,host:merkzettel(),fetcher:async(url,options={})=>{const r=await authenticated(url,options);if(options.method==='PATCH'&&verloren)throw new Error('Synthetischer Antwortverlust');return r;}}));
   await ui.kunde(ziel.id);await ui.klick('action','pause');
   assert.doesNotMatch(ui.text(),/Briefings pausiert\. /);assert.match(ui.knopf('action','pause'),/ disabled/);
   verloren=false;await ui.klick('action','refresh');assert.equal(ui.knopf('action','pause'),undefined);assert.ok(ui.knopf('action','activate'));ui.dispose();
  });
  await check('Ausschüsse ordentlich und stellvertretend reichen ohne Thema zum Start',async()=>{
   const {profileCommittees,committeeChoices}=await import(pathToFileURL(path.join(root,'verwaltung/einfach/profil-auswahl.mjs')));
   const {resolveBundestagsausschuss}=require(path.join(root,'lib/helmut/profile-readiness'));
   assert.equal(fs.readFileSync(path.join(root,'verwaltung/einfach/profil-auswahl.mjs'),'utf8'),require('./profil-auswahl-paket').profileChoiceModule());
   assert.equal(profileCommittees.Bundestag.length,24);assert.ok(profileCommittees.Bundestag.every(name=>resolveBundestagsausschuss(name).ok));
   assert.ok(profileCommittees.Landtag.includes('Kommunales'));
   const bestand=committeeChoices('Bundestag',['Gesundheit']);assert.ok(bestand.includes('Gesundheit')&&!bestand.includes('Ausschuss für Gesundheit'));
   const ziel=await neuerKunde('Fiktive Ausschussprobe',{focusTopics:[],committees:['Verkehrsausschuss'],deputyCommittees:['Haushaltsausschuss']});
   let profil=await storage.getProfile(ziel.politicianId);assert.deepEqual(profil.committees,['Verkehrsausschuss']);assert.deepEqual(profil.deputyCommittees,['Haushaltsausschuss']);
   assert.equal((await api.activateProfile(ziel.politicianId)).profile.profileActive,true);
   const anzahl=(await accounts.listUsers()).length;
   await assert.rejects(neuerKunde('Fiktive Doppelrolle',{committees:['Sportausschuss'],deputyCommittees:['Sportausschuss']}),e=>/nur einmal/.test(e.fieldErrors.committees));
   assert.equal((await accounts.listUsers()).length,anzahl);
   const gesendet=[],ui=await bedienung(createSimpleApi({origin:base,host:merkzettel(),fetcher:(url,options={})=>{if(options.method==='PATCH')gesendet.push(JSON.parse(options.body));return authenticated(url,options);}}));
   const AlteFormData=globalThis.FormData;globalThis.FormData=class{constructor(form){return new Map(Object.entries(form.values));}};
   try{
    const werte={fullName:ziel.name,party:'SPD',faction:'SPD',parliamentType:'Bundestag',state:'Berlin',constituency:'Kein Wahlkreis (Landesliste)',regionNote:'',topics:''};
    await ui.kunde(ziel.id);await ui.klick('action','profile');
    assert.match(ui.html(),/value="Verkehrsausschuss" checked/);assert.match(ui.text(),/Ausschüsse \(Stellvertretung\) 1 ausgewählt/);
    await ui.formular('profile-form',werte).absenden();
    assert.equal(Object.hasOwn(gesendet[0],'committees'),false,'Unveränderte Ausschüsse werden nicht mitgeschickt');
    await ui.klick('action','profile');const form=ui.formular('profile-form',werte);
    for(let i=0;i<2;i++)form.eingabe({name:'committees',value:'Petitionsausschuss',checked:true});
    form.eingabe({name:'deputyCommittees',value:'Haushaltsausschuss',checked:false});assert.equal(form.teile.count.textContent,'Keine ausgewählt');
    await form.absenden();
   }finally{globalThis.FormData=AlteFormData;}
   profil=await storage.getProfile(ziel.politicianId);assert.deepEqual(profil.committees,['Verkehrsausschuss','Petitionsausschuss']);assert.equal(profil.committee,'Verkehrsausschuss');assert.deepEqual(profil.deputyCommittees,[]);assert.equal(profil.profileActive,true);ui.dispose();
  });
  await check('Beschriftungen verwenden keine Fachwörter aus dem Betrieb',async()=>{
   const ziel=await neuerKunde('Fiktive Wortprobe'),ui=await bedienung(createSimpleApi({fetcher:authenticated,origin:base,host:merkzettel()}));
   const seiten=[ui.text()];await ui.klick('nav','customers');seiten.push(ui.text());await ui.klick('action','new');seiten.push(ui.text());
   await ui.kunde(ziel.id);seiten.push(ui.text());await ui.klick('action','profile');seiten.push(ui.text());await ui.klick('nav','settings');seiten.push(ui.text());await ui.klick('setting','sources');seiten.push(ui.text());
   for(const text of seiten)assert.doesNotMatch(text.replaceAll('Fiktiv ohne Schwerpunkte','')/* erfundener Kundenname */,/Mandat ergänzen|Versorgung|Quittung|Aufnahme in Vorbereitung|Heute bereit|Schwerpunkt|Nutzer löschen/);
   assert.match(seiten[3],/Noch nicht freigegeben/);assert.match(seiten[3],/Briefings starten/);assert.match(seiten[3],/Angaben bearbeiten/);ui.dispose();
  });
  if(browser){
   const oldProfile=await storage.getProfile(user.politicianId);
   await storage.saveProfile({...oldProfile,party:'Fiktive Regionalpartei',faction:'Fiktive Fraktion',constituency:'Fiktive Region'});
   const {chromium}=require('playwright');
   browserInstance=await chromium.launch({executablePath:process.env.HELMUT_BROWSER_EXECUTABLE_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']});
   const context=await browserInstance.newContext({viewport:{width:1440,height:1100}});
   await context.addCookies([{name:'helmut_session',value:cookie.slice(cookie.indexOf('=')+1),url:base}]);
   const page=await context.newPage();
   page.on('pageerror',err=>errors.push(err.message));
   page.on('console',message=>{if(message.type()==='error'&&!message.text().includes('404 (Not Found)'))consoleErrors.push(message.text());});
   await context.route('**/*',route=>{if(new URL(route.request().url()).origin!==base)return route.abort();return route.continue();});
   page.on('request',r=>requests.push({url:new URL(r.url()).pathname,method:r.method()}));
   page.on('dialog',dialog=>dialog.accept());
   await page.goto(base+'/verwaltung/einfach/');
   await page.getByRole('heading',{name:'Auf einen Blick.'}).waitFor();
   await check('Neue Oberflaeche bootet mit drei Hauptbereichen und echten lokalen Konten',async()=>{assert.equal(await page.locator('.nav button').count(),3);assert.equal(await page.locator('main > .summary-line').count(),0);});
   if(evidenceDir)await page.screenshot({path:path.join(evidenceDir,'app-uebersicht.png'),fullPage:true});
   await page.locator('[data-nav="customers"]').click();await page.locator(`[data-customer="${user.id}"]`).click();await page.locator('[data-action="profile"]').first().click();
   await page.locator('#profile-form').waitFor();
   await check('Vorhandene freie Bezeichnungen bleiben beim Oeffnen im Dropdown erhalten',async()=>{assert.equal(await page.locator('#party').inputValue(),'Fiktive Regionalpartei');assert.equal(await page.locator('#faction').inputValue(),'Fiktive Fraktion');assert.equal(await page.locator('#constituency').inputValue(),'Fiktive Region');});
   await page.locator('[data-nav="customers"]').click();
   await page.locator('[data-action="new"]').first().click();
   await check('Ein Formular enthaelt Kontaktdaten und alle Mandatsangaben ohne Adminpasswort',async()=>{assert.equal(await page.locator('#new-customer input:not([type="checkbox"])').count(),2);assert.equal(await page.locator('#new-customer select').count(),5);assert.equal(await page.locator('#new-customer textarea').count(),1);assert.equal(await page.getByText('Ansprechpartner',{exact:true}).count(),0);});
   await page.locator('#name').fill('Fiktiver Browserkunde');await page.locator('#email').fill('browser@example.invalid');
   await page.locator('#new-customer button[type="submit"]').click();
   await check('Fehlende Mandatsangaben verhindern die Anlage im Browser',async()=>{assert.equal((await accounts.listUsers()).some(u=>u.email==='browser@example.invalid'),false);assert.equal(await page.locator('#new-customer').count(),1);});
   const catalog=JSON.parse(fs.readFileSync(path.join(root,'assets/profil-wahlkreise.json'),'utf8')).constituencies;
   await check('Partei, Fraktion und Wahlkreis sind native Dropdowns',async()=>{for(const key of ['party','faction','constituency'])assert.equal(await page.locator('#'+key).evaluate(el=>el.tagName),'SELECT');assert.equal(await page.locator('#constituency').isDisabled(),true);});
   await page.locator('#parliamentType').selectOption('Bundestag');await page.locator('#state').selectOption('Berlin');
   await page.locator('#party').selectOption('CDU');await page.locator('#faction').selectOption('CDU/CSU');
   await check('Partei und Fraktion bleiben getrennt waehlbar',async()=>{assert.equal(await page.locator('#party').inputValue(),'CDU');assert.equal(await page.locator('#faction').inputValue(),'CDU/CSU');});
   await page.locator('#constituency').selectOption(catalog.Bundestag.Berlin[0]);
   await page.locator('#parliamentType').selectOption('Landtag');
   await check('Parlamentswechsel leert alte Auswahl und nutzt die vorhandenen Landtagswahlkreise',async()=>{assert.equal(await page.locator('#constituency').inputValue(),'');const values=await page.locator('#constituency option').evaluateAll(options=>options.map(o=>o.value).filter(Boolean));assert.deepEqual(values,[...catalog.Landtag.Berlin,'Kein Wahlkreis (Landesliste)']);});
   await page.locator('#constituency').selectOption(catalog.Landtag.Berlin[0]);await page.locator('#state').selectOption('Brandenburg');
   await check('Bundeslandwechsel verlangt eine neue passende Wahlkreisauswahl',async()=>{assert.equal(await page.locator('#constituency').inputValue(),'');const values=await page.locator('#constituency option').evaluateAll(options=>options.map(o=>o.value).filter(Boolean));assert.deepEqual(values,[...catalog.Landtag.Brandenburg,'Kein Wahlkreis (Landesliste)']);});
   await page.locator('#state').selectOption('Berlin');await page.locator('#party').selectOption('SPD');await page.locator('#faction').selectOption('SPD');await page.locator('#constituency').selectOption('Kein Wahlkreis (Landesliste)');await page.locator('#topics').fill('Fiktives Thema');
   await page.getByLabel('Regionalbezug (optional)',{exact:true}).fill('Berlin-Neukölln');
   if(evidenceDir){await page.setViewportSize({width:390,height:1100});await page.locator('h1').focus();await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(evidenceDir,'app-mandat-dropdown-mobil.png'),fullPage:true});}
   await page.locator('#new-customer button[type="submit"]').click();
   await page.getByRole('heading',{name:'Fiktiver Browserkunde',exact:true}).waitFor();
   await check('Browser speichert die Landesliste mit Regionalbezug, ohne den Kunden als versorgt auszugeben',async()=>{const c=(await accounts.listUsers()).find(u=>u.email==='browser@example.invalid');const p=await storage.getProfile(c.politicianId);assert.equal(p.parliamentType,'Landtag');assert.equal(p.party,'SPD');assert.equal(p.faction,'SPD');assert.equal(p.constituency,'');assert.equal(p.listenmandat,true);assert.equal(p.regionNote,'Berlin-Neukölln');assert.equal(p.profileActive,false);assert.match(await page.locator('main').innerText(),/Noch nicht freigegeben/);});
   await check('Anlage lässt den Kundenzugang gesperrt und erzeugt keinen Zugangslink',async()=>{
    const c=await accounts.getUserByEmailRaw('browser@example.invalid');assert.equal(c.active,false);assert.equal(c.status,'eingeladen');assert.equal(c.passwordHash,null);
    assert.equal(mailCalls.filter(m=>m.message.to===c.email).length,0);
    assert.equal((await accounts.listPendingInvites())[c.id],undefined);
    assert.equal(await page.getByText('Kunde angelegt.',{exact:true}).count(),1);
    assert.equal(await page.locator('[data-action="access-enable"]').count(),0);
    assert.equal(await page.locator('[data-action="invite"]').isDisabled(),true);
    assert.equal(await page.locator('#invite-url').count(),0);
   });
   await check('Bearbeiten eines Listenprofils lässt das fachliche Wahlkreisfeld leer',async()=>{
    await page.locator('[data-action="profile"]').first().click();
    await page.locator('#profile-form').waitFor();
    assert.equal(await page.locator('#constituency').inputValue(),'Kein Wahlkreis (Landesliste)');
    assert.equal(await page.locator('#regionNote').inputValue(),'Berlin-Neukölln');
    await page.locator('#topics').fill('Fiktives Thema, Verkehr');
    await page.locator('#profile-form button[type="submit"]').click();
    await page.getByRole('heading',{name:'Fiktiver Browserkunde',exact:true}).waitFor();
    const c=await accounts.getUserByEmailRaw('browser@example.invalid');
    const profil=await storage.getProfile(c.politicianId);
    assert.equal(profil.constituency,'');assert.equal(profil.regionNote,'Berlin-Neukölln');
    assert.deepEqual(profil.focusTopics,['Fiktives Thema','Verkehr']);
   });
   async function releaseCustomer(){
    await page.locator('[data-action="activate"]').click();
    await page.locator('[data-action="pause"]').waitFor();
    assert.equal(await page.getByText('Heute in der App',{exact:true}).count(),0);
    const c=await accounts.getUserByEmailRaw(await page.locator('main .head .sub').innerText());
    assert.equal(c.active,false);
    await page.locator('[data-action="access-enable"]').click();
    await page.getByText('Zugang freigegeben.',{exact:true}).waitFor();
    assert.equal((await accounts.listPendingInvites())[c.id],undefined);
    assert.equal(await page.locator('#invite-url').count(),0);
    assert.equal(mailCalls.filter(m=>m.message.to===c.email).length,0);
   }
   await check('Bewusste Aktivierung und Zugangsfreigabe versenden keine Einladung',releaseCustomer);
   await page.locator('[data-action="invite"]').click();
   await page.locator('#invite-url').waitFor();
   await check('Erst die Einladungsaktion erstellt den richtigen Einmallink',async()=>{
    const c=await accounts.getUserByEmailRaw('browser@example.invalid');
    assert.equal(c.active,true);
    assert.equal(mailCalls.filter(m=>m.message.to===c.email).length,1);
    assert.ok(mailCalls.find(m=>m.message.to===c.email).profile.profileActive);
    assert.ok((await accounts.listPendingInvites())[c.id]);
   });
   const invitationUrl=await page.locator('#invite-url').inputValue(),invitation=new URL(invitationUrl);
   const customerContext=await browserInstance.newContext({viewport:{width:390,height:900}});
   await customerContext.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
   const customerPage=await customerContext.newPage();
   await customerPage.goto(base+invitation.pathname+invitation.search);await customerPage.locator('#formView').waitFor({state:'visible'});
   await check('Einladungslink oeffnet die bestehende Appseite mit zwei Passwortfeldern',async()=>{assert.equal(await customerPage.locator('#setForm input[type="password"]').count(),2);assert.equal(await customerPage.locator('#setForm input[type="email"]').count(),0);});
   if(evidenceDir)await customerPage.screenshot({path:path.join(evidenceDir,'app-passwort-setzen-mobil.png'),fullPage:true});
   await customerPage.locator('#pw1').fill('Only-Customer-Synthetic-123!');await customerPage.locator('#pw2').fill('Abweichendes-Testpasswort');await customerPage.locator('#setSubmit').click();
   await check('Unterschiedliche Passwoerter lassen Einmaltoken und Passwort unbenutzt',async()=>{await customerPage.getByText('Die Passwörter stimmen nicht überein.',{exact:true}).waitFor();assert.equal((await accounts.getUserByEmailRaw('browser@example.invalid')).passwordHash,null);assert.equal((await accounts.inspectPasswordToken(invitation.searchParams.get('token'))).valid,true);});
   await customerPage.locator('#pw2').fill('Only-Customer-Synthetic-123!');await customerPage.locator('#setSubmit').click();await customerPage.waitForURL(base+'/');
   await check('Passwortsetzen meldet den Kunden in seiner App mit seinem Mandat an',async()=>{
    const session=await (await customerContext.request.get(base+'/api/auth/session')).json(),c=await accounts.getUserByEmailRaw('browser@example.invalid');
    assert.equal(session.authenticated,true);assert.equal(session.user.id,c.id);assert.equal(c.status,'aktiv');assert.ok(c.passwordHash);
    const profile=await (await customerContext.request.get(base+'/api/profile/current')).json();assert.equal(profile.id,c.politicianId);
    const reused=await customerContext.request.post(base+'/api/auth/set-password',{data:{token:invitation.searchParams.get('token'),password:'Only-Customer-Synthetic-123!'}});assert.equal(reused.status(),410);
   });
   await customerContext.close();
   await page.locator('[data-action="refresh"]:visible').first().click();
   await page.getByText('Zugang aktiv',{exact:true}).waitFor();
   await page.locator('[data-action="invite"]').click();await page.locator('#invite-url').waitFor();
   await check('Nach Passwortsetzen entsteht ein Reset-Einmaltoken statt einer zweiten Einladung',async()=>{const token=new URL(await page.locator('#invite-url').inputValue()).searchParams.get('token');const state=await accounts.inspectPasswordToken(token);assert.equal(state.valid,true);assert.equal(state.purpose,'reset');assert.equal(await page.getByText('Einladung versendet.',{exact:true}).count(),0);});
   await page.locator('[data-action="hide-invite"]').click();
   await check('Kundenzugang hat einen klaren Passwortlink statt einer erneuten Einladung',async()=>{
    assert.equal(await page.locator('[data-action="invite"]').count(),1);
    assert.match(await page.locator('[data-action="invite"]').innerText(),/Passwort zurücksetzen/);
    assert.ok(await page.getByText('Zugang aktiv',{exact:true}).isVisible());
   });
   const managedBrowser=await accounts.getUserByEmailRaw('browser@example.invalid'),profileBefore=JSON.stringify(await storage.getProfile(managedBrowser.politicianId)),mailsBefore=mailCalls.length;
   await page.locator('[data-action="access-disable"]').click();
   await page.getByText('Zugang gesperrt.',{exact:true}).waitFor();
   await check('Mobile Kontosperre zeigt den bestaetigten Zustand ohne Einladung oder Profilaktion',async()=>{
    assert.equal((await accounts.getUserByIdRaw(managedBrowser.id)).active,false);
    assert.equal(await page.locator('[data-action="access-enable"]').count(),1);
    assert.equal(await page.locator('[data-action="invite"]').isDisabled(),true);
    assert.equal(mailCalls.length,mailsBefore);
   });
   await page.locator('[data-action="access-enable"]').click();await page.getByText('Zugang freigegeben.',{exact:true}).waitFor();
   await check('Erneute Freigabe bestaetigt Anmeldung und erhaelt das unveraenderte Mandat',async()=>{
    assert.equal((await accounts.getUserByIdRaw(managedBrowser.id)).active,true);
    assert.equal(JSON.stringify(await storage.getProfile(managedBrowser.politicianId)),profileBefore);
    assert.equal(mailCalls.length,mailsBefore);
   });
   for(const width of [1440,390,360,320]){
    await page.setViewportSize({width,height:900});
    await check('Kundenseite ohne horizontalen Ueberlauf bei '+width,async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true));
    if(evidenceDir&&width===390)await page.screenshot({path:path.join(evidenceDir,'app-kunde-mobil.png'),fullPage:true});
   }
   async function fillNewCustomer(name,email){
    await page.locator('[data-nav="customers"]').click();await page.locator('[data-action="new"]').first().click();
    await page.locator('#name').fill(name);await page.locator('#email').fill(email);
    await page.locator('#parliamentType').selectOption('Bundestag');await page.locator('#state').selectOption('Berlin');await page.locator('#party').selectOption('SPD');await page.locator('#faction').selectOption('SPD');await page.locator('#constituency').selectOption('Kein Wahlkreis (Landesliste)');await page.locator('#topics').fill('Fiktives Thema');
   }
   const invitePattern='**/api/admin/users/*/invite';
   await context.route(invitePattern,async route=>{const response=await route.fetch();const body=await response.json();body.mail={sent:true,synthetic:true};await route.fulfill({response,json:body});});
   await fillNewCustomer('Fiktive Versandprobe','versandprobe@example.invalid');await page.locator('#new-customer button[type="submit"]').click();
   await page.getByRole('heading',{name:'Fiktive Versandprobe',exact:true}).waitFor();
   await releaseCustomer();
   await page.locator('[data-action="invite"]').click();await page.locator('#invite-url').waitFor();
   await check('Ein synthetischer positiver Versandbeleg zeigt die abgeschickte Einladung',async()=>{
    const receipt=page.getByRole('status').filter({hasText:'Einladung versendet.'});
    assert.match(await receipt.innerText(),/An versandprobe@example.invalid/);
    assert.equal(mailCalls.filter(m=>m.message.to==='versandprobe@example.invalid').length,1);
   });
   await context.unroute(invitePattern);
   await fillNewCustomer('Fiktiv spaetere Schwerpunkte','spaetere-schwerpunkte@example.invalid');await page.locator('#topics').fill('');
   await page.setViewportSize({width:390,height:900});await page.locator('h1').focus();await page.evaluate(()=>scrollTo(0,0));
   if(evidenceDir)await page.screenshot({path:path.join(evidenceDir,'app-kunde-ohne-schwerpunkte-mobil.png'),fullPage:true});
   await page.locator('#new-customer button[type="submit"]').click();await page.getByRole('heading',{name:'Fiktiv spaetere Schwerpunkte',exact:true}).waitFor();
   const staged=await accounts.getUserByEmailRaw('spaetere-schwerpunkte@example.invalid');
   await check('Browser zeigt fehlende Schwerpunkte und sperrt die Aufnahme',async()=>{
    assert.equal(await page.locator('[data-action="activate"]').count(),0);
    assert.equal(await page.locator('[data-action="access-enable"]').count(),0);
    assert.equal(await page.locator('[data-action="invite"]').isDisabled(),true);
    assert.equal(await page.locator('#invite-url').count(),0);
    assert.equal((await accounts.listPendingInvites())[staged.id],undefined);
   });
   // Separater lokaler Vorzustand eines bereits vor der Schutzänderung freigegebenen Kontos.
   await accounts.updateUser(staged.id,{active:true});
   const legacyToken=await accounts.createPasswordToken(staged.id,'invite');
   const laterInvitation=new URL('/passwort-setzen',base);
   laterInvitation.searchParams.set('token',legacyToken.token);
   const laterContext=await browserInstance.newContext({viewport:{width:390,height:900}});
   await laterContext.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
   const laterPage=await laterContext.newPage();await laterPage.goto(base+laterInvitation.pathname+laterInvitation.search);await laterPage.locator('#formView').waitFor({state:'visible'});
   await laterPage.locator('#pw1').fill('Only-Later-Synthetic-123!');await laterPage.locator('#pw2').fill('Only-Later-Synthetic-123!');await laterPage.locator('#setSubmit').click();await laterPage.waitForURL(base+'/');
   await laterPage.locator('[data-view="settings"]:visible').first().waitFor();
   if(await laterPage.locator('[data-onboard-skip]:visible').count())await laterPage.locator('[data-onboard-skip]:visible').click();
   await laterPage.locator('[data-view="settings"]:visible').first().click();await laterPage.locator('[data-view="profile-topics"]:visible').click();await laterPage.locator('#profileForm').waitFor();
   await check('Ein bereits freigegebenes Bestandskonto kann seine noch leere Profilauswahl öffnen',async()=>{assert.equal(await laterPage.locator('[name^="topicPriority:"]').count(),0);await laterPage.getByText('Noch keine Schwerpunkte ausgewählt.',{exact:true}).waitFor();});
   await laterPage.locator('.profile-topic-picker > summary').click();await laterPage.locator('[data-profile-add-topic="Wirtschaft"]').click();
   const savedLater=laterPage.waitForResponse(r=>r.request().method()==='PATCH'&&new URL(r.url()).pathname==='/api/profile/current');
   await laterPage.locator('#profileForm [type="submit"]').click();assert.equal((await savedLater).status(),200);await laterPage.locator('#profileForm').waitFor({state:'detached'});
   await check('Kunde traegt Schwerpunkte selbst im Profil ein, Mandat und Pausierung bleiben erhalten',async()=>{const c=await accounts.getUserByEmailRaw('spaetere-schwerpunkte@example.invalid'),p=await storage.getProfile(c.politicianId);assert.deepEqual(p.focusTopics,['Wirtschaft']);assert.equal(p.party,'SPD');assert.equal(p.parliamentType,'Bundestag');assert.equal(p.profileActive,false);});
   await laterContext.close();
   assert.deepEqual(consoleErrors,[]);
   const profilePattern='**/api/admin/profile/*';
   await context.route(profilePattern,route=>route.request().method()==='PATCH'?route.fulfill({status:400,contentType:'application/json',body:'{}'}):route.fallback());
   await fillNewCustomer('Fiktiver Formularabbruch','formularabbruch@example.invalid');await page.locator('#new-customer button[type="submit"]').click();
   await page.locator('[data-action="check-created"]').waitFor();
   await check('Teilabbruch bewahrt Formulardaten, sperrt erneute Anlage und bietet bestehenden Kunden an',async()=>{assert.equal(await page.locator('#new-customer button[type="submit"]').isDisabled(),true);assert.equal(await page.locator('#name').inputValue(),'Fiktiver Formularabbruch');assert.equal(await page.locator('#party').inputValue(),'SPD');assert.equal(mailCalls.filter(m=>m.message.to==='formularabbruch@example.invalid').length,0);assert.equal((await accounts.listUsers()).filter(u=>u.email==='formularabbruch@example.invalid').length,1);});
   await context.unroute(profilePattern);await page.locator('[data-action="check-created"]').click();
   await page.getByRole('heading',{name:'Fiktiver Formularabbruch',exact:true}).waitFor();
   await check('Teilabbruch laesst sich ohne doppelte Anlage am bestehenden Kunden pruefen',async()=>{assert.equal(await page.getByRole('button',{name:'Angaben ergänzen',exact:true}).count(),1);assert.equal((await accounts.getUserByEmailRaw('formularabbruch@example.invalid')).active,false);});
   assert.ok(consoleErrors.every(message=>message.includes('400 (Bad Request)')),'Nur der bewusst erzwungene Profilfehler darf einen HTTP400-Konsolenhinweis erzeugen');consoleErrors.length=0;
   await page.locator('[data-nav="settings"]').click();await page.locator('[data-setting="budget"]').click();await page.getByRole('heading',{name:'Kosten',exact:true}).waitFor();
   await check('Kostenansicht liest die vorhandene Route',async()=>assert.ok(requests.some(r=>r.url==='/api/admin/stats/budget-today')));
   await page.getByText('Kosten heute',{exact:true}).waitFor();
   const budgetPattern='**/api/admin/stats/budget-today';
   let betriebsbuch={verfuegbar:true,abgerechnetUsd:0.790428,offenUsd:0.208,offeneBuchungen:1};
   await context.route(budgetPattern,route=>route.fulfill({json:{betriebsbuch,kostenwahrheit:{gesamt:{kostenUsd:0,kostenUnbekannt:102}}}}));
   await page.locator('[data-action="settings"]').click();await page.locator('[data-setting="budget"]').click();
   await check('Kostenansicht zeigt das Betriebsbuch vor der alten Statistik',async()=>{
    await page.getByText('0,790428 USD',{exact:true}).waitFor();
    await page.getByText('0,208000 USD reserviert',{exact:true}).waitFor();
    assert.equal(await page.getByText('102',{exact:true}).count(),0);
   });
   betriebsbuch={verfuegbar:false};
   await page.locator('[data-action="settings"]').click();await page.locator('[data-setting="budget"]').click();
   await check('Nicht bestaetigtes Betriebsbuch erscheint ohne Nullbetrag',async()=>{
    await page.getByText('Der Stand des Betriebsbuchs konnte nicht bestätigt werden.',{exact:true}).waitFor();
    assert.equal(await page.getByText('0,0000 USD',{exact:true}).count(),0);
   });
   await context.unroute(budgetPattern);
   await page.setViewportSize({width:1440,height:1000});
   await page.locator('[data-action="settings"]').click();await page.locator('[data-setting="sources"]:not([data-gaps])').click();
   await page.locator('.source-details > summary').click();
   await page.getByText('Der Quellenstand konnte noch nicht bestätigt werden.',{exact:true}).waitFor();
   await check('Fehlende Quelldaten sind ein erklaerter Zustand mit echtem Detailzugang',async()=>{assert.equal(await page.locator('a[href="/verwaltung/#/betrieb/quellen"]').count(),1);assert.equal(await page.getByText('Quellenzugänge',{exact:true}).count(),0);});
   await page.locator('[data-action="source-start"]').click();await page.getByRole('status').filter({hasText:'Die Quellenarbeit ist ausgeschaltet.'}).waitFor();
   await check('Neuer Quellenknopf erreicht die echte geschuetzte Route und erhaelt deren Sperrgrund',async()=>{assert.equal(requests.filter(r=>r.url==='/api/admin/quellenlauf'&&r.method==='POST').length,1);assert.equal(await page.getByRole('heading',{name:'Quellenlauf kann gerade nicht starten.',exact:true}).count(),1);});
   let sourcePosts=0,currentSource=null,releaseSource,loseSource=false,sourceStarted=()=>{};
   const sourcePattern='**/api/admin/quellenlauf*';
   await context.route(sourcePattern,async route=>{
    const req=route.request();
    if(req.method()==='GET'){const q=new URL(req.url()).searchParams;return route.fulfill({json:{laufId:'admin-quellen-'+q.get('tag')+'-'+q.get('auftragId'),zustand:loseSource?'abgeschlossen':'laeuft',verarbeitet:loseSource?3:null}});}
    sourcePosts++;currentSource=req.postDataJSON();
    if(loseSource)return route.fulfill({status:502,contentType:'application/json',body:'{}'});
    await new Promise(resolve=>{releaseSource=resolve;sourceStarted();});
    return route.fulfill({json:{...currentSource,laufId:'admin-quellen-'+currentSource.tag+'-'+currentSource.auftragId,zustand:'abgeschlossen',verarbeitet:3,fehlgeschlagen:0}});
   });
   await page.locator('[data-action="source-start"]').waitFor({state:'visible'});await page.waitForFunction(()=>!document.querySelector('[data-action="source-start"]').disabled);
   await page.locator('[data-action="source-start"]').click();await page.getByRole('status').filter({hasText:'Start wird geprüft'}).waitFor();
   await page.locator('[data-action="source-start"]').evaluate(el=>el.click());
   await page.locator('[data-action="source-status"]').click();await page.getByRole('status').filter({hasText:'Quellen werden verarbeitet'}).waitFor();
   await check('Ein Quellenauftrag blockiert Doppelklicks und bleibt ueber lesenden Status pruefbar',async()=>{assert.equal(sourcePosts,1);assert.equal(await page.locator('[data-action="source-start"]').isDisabled(),true);});
   releaseSource();await page.getByRole('heading',{name:'Quellenlauf abgeschlossen.',exact:true}).waitFor();await page.waitForFunction(()=>!document.querySelector('[data-action="source-start"]').disabled);
   await check('Quellenabschluss erzeugt keinen erfundenen Briefingerfolg',async()=>{const readiness=page.locator('.check').filter({hasText:'Heute in der App'});assert.match(await readiness.innerText(),/0 von/);assert.equal(sourcePosts,1);});
   for(const width of [1440,390,360,320]){await page.setViewportSize({width,height:1000});await check('Quellen und Versorgung ohne Ueberlauf bei '+width,async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true));if(evidenceDir&&width===390){await page.locator('h1').focus();await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(evidenceDir,'app-quellen-versorgung-mobil.png'),fullPage:true});}}
   const followupStarted=new Promise(resolve=>{sourceStarted=resolve;});
   await page.locator('[data-action="source-start"]').click();await followupStarted;assert.equal(sourcePosts,2);
   await context.route('**/api/admin/customers*',route=>route.fulfill({status:503,contentType:'application/json',body:'{}'}));releaseSource();
   await page.getByText('Der aktuelle Briefingstand konnte nicht geladen werden. Bitte „Stand neu laden“ wählen.',{exact:true}).waitFor();
   await check('Fehlende Folgeabfrage wird sichtbar und verhindert weitere Starts bis zur Lesekontrolle',async()=>assert.equal(await page.locator('[data-action="source-start"]').isDisabled(),true));
   await context.unroute('**/api/admin/customers*');await page.locator('[data-action="refresh"]:visible').first().click();await page.waitForFunction(()=>document.querySelector('[data-action="source-start"]')&&!document.querySelector('[data-action="source-start"]').disabled);
   const beforeLoss=sourcePosts;
   loseSource=true;await page.locator('[data-action="source-start"]').click();await page.getByRole('status').filter({hasText:'Der Abschluss ist noch offen.'}).waitFor();
   await check('Verlorene Startantwort bleibt offen und verhindert einen blinden Neustart',async()=>{assert.equal(sourcePosts,beforeLoss+1);assert.equal(await page.locator('[data-action="source-start"]').isDisabled(),true);assert.ok(await page.evaluate(()=>sessionStorage.getItem('helmut-admin-quellenauftrag-v1')));});
   await page.reload();await page.getByRole('heading',{name:'Auf einen Blick.',exact:true}).waitFor();await page.locator('[data-setting="sources"]:not([data-gaps])').click();await page.getByRole('heading',{name:'Quellenlauf abgeschlossen.',exact:true}).waitFor();
   await check('Reload liest denselben Auftrag und startet keinen zweiten Lauf',async()=>{assert.equal(sourcePosts,beforeLoss+1);assert.equal(await page.evaluate(()=>sessionStorage.getItem('helmut-admin-quellenauftrag-v1')),null);});
   await context.unroute(sourcePattern);
   assert.ok(consoleErrors.every(message=>message.includes('502 (Bad Gateway)')||message.includes('503 (Service Unavailable)')),'Nur die synthetischen HTTP502-/503-Faelle duerfen Konsolenhinweise erzeugen');consoleErrors.length=0;
   const sourceAuth=await browserInstance.newContext({viewport:{width:390,height:900}});
   await sourceAuth.addCookies([{name:'helmut_session',value:cookie.slice(cookie.indexOf('=')+1),url:base}]);
   await sourceAuth.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
   await sourceAuth.route('**/api/admin/quellenlauf*',route=>route.fulfill({status:401,contentType:'application/json',body:'{}'}));
   const sourceAuthPage=await sourceAuth.newPage();await sourceAuthPage.goto(base+'/verwaltung/einfach/');await sourceAuthPage.locator('[data-setting="sources"]:not([data-gaps])').click();await sourceAuthPage.locator('[data-action="source-start"]').click();await sourceAuthPage.getByRole('heading',{name:'Bitte melden Sie sich erneut an.',exact:true}).waitFor();
   await check('Sitzungsverlust beim Quellenstart entfernt Kundendaten und den sicher abgewiesenen Auftrag',async()=>{assert.doesNotMatch(await sourceAuthPage.locator('main').innerText(),/Fiktiver|example.invalid/);assert.equal(await sourceAuthPage.evaluate(()=>sessionStorage.getItem('helmut-admin-quellenauftrag-v1')),null);});
   await sourceAuth.close();
   assert.deepEqual(consoleErrors,[]);
   await context.route('**/api/admin/customers*',route=>route.fulfill({status:401,contentType:'application/json',body:'{"error":"Bitte erneut anmelden."}'}));
   await page.locator('[data-action="refresh"]:visible').first().click();
   await page.getByRole('heading',{name:'Bitte melden Sie sich erneut an.',exact:true}).waitFor();
   await check('Zugriffsentzug entfernt Kundendaten aus dem Browser',async()=>{assert.doesNotMatch(await page.locator('main').innerText(),/Fiktiver|browser@example/);});
   assert.deepEqual(errors,[]);assert.ok(consoleErrors.every(message=>message.includes('401 (Unauthorized)')),'Nur der bewusst erzwungene HTTP401 darf einen Konsolenhinweis erzeugen');
   if(evidenceDir)fs.writeFileSync(path.join(evidenceDir,'app-pruefung.json'),JSON.stringify({status:'PASS',observedAt:new Date().toISOString(),checks:passed,requests,pageErrors:errors,scope:'Isolierter echter lokaler HTTP-/Konten-/Profilspeicher; Ergebnisstatus zusaetzlich mit synthetischen Antwortvertraegen. Keine Production- oder Modellpruefung.'},null,2)+'\n');
  }
  api.dispose();return {passed};
 }finally{if(browserInstance)await browserInstance.close();if(server)await new Promise(resolve=>server.close(resolve));fs.rmSync(temp,{recursive:true,force:true});}
}
if(require.main===module)run().then(r=>console.log('PASS '+r.passed+' Gruppen')).catch(e=>{console.error(e);process.exitCode=1;});
module.exports={run};
