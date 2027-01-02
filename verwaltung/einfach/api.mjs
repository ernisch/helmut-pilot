import { createAdminReader } from '../api.mjs';
import { createAdminActions, AdminMutationError } from '../original-actions.mjs';
import { berlinDay, validId, canManageAccess, isPreparedCustomer, profileActivationState, topicGap, mandateId, deletionStatus, deletionUnknown } from './model.mjs';
import { profilePartyOptions, profileFactionOptions, federalStateOptions, constituencyChoices, listConstituency } from './profil-auswahl.mjs';
import { createQuellenlauf } from '../original-quellenlauf.mjs';
// Länger als die Löschfrist des Servers: Eine Löschung kann bis zu einer Minute dauern.
const DELETE_TIMEOUT_MS=90000;
// Nur Kennungen; ältere können aus dem Namen abgeleitet sein. Nach einer teilweisen Löschung fehlt der Kunde schon in der Liste; ohne diese
// Merkliste ließe sie sich nach einem Neuladen nicht fortsetzen.
const OPEN_KEY='helmut-admin-loeschung-offen-v1';
const committeeKeys=['committees','deputyCommittees'];
function committeeError(input){
 const lists=committeeKeys.map(key=>input[key]??[]);
 if(lists.some(l=>!Array.isArray(l)||l.length>30||l.some(v=>typeof v!=='string'||!v.trim()||v.length>160||/[\x00-\x1f\x7f]/.test(v))))return 'Bitte die Ausschüsse aus der Liste wählen.';
 const both=lists[0].filter(v=>lists[1].includes(v));
 return both.length?`Bitte nur einmal wählen, ordentlich oder stellvertretend: ${both.join(', ')}.`:'';
}
export function createSimpleApi({ fetcher=globalThis.fetch, timeoutMs=12000, now=()=>new Date(), origin=globalThis.location?.origin||'http://localhost', host=globalThis.window }={}) {
 const reader=createAdminReader({fetcher,timeoutMs,customerScope:'regular',sourcesUmfang:'kern'}),actions=createAdminActions({fetcher,timeoutMs});
 let disposed=false, busy=false, writesAllowed=false;
 const pending=new Set();
 let sourceController=null,sourceListener=()=>{};
 const sourceRun={
  state:()=>sourceController?.state()||{zustand:'bereit',busy:false,offen:false},
  subscribe(listener){sourceListener=listener;return ()=>{sourceListener=()=>{};};},
  restore(){if(host?.sessionStorage)controller().restore();},
  async start(){if(disposed||!writesAllowed)throw new AdminMutationError(409,false,{message:'Diese Vorschau erlaubt keinen Quellenlauf gegen echte Daten.'});if(busy)throw new AdminMutationError(409);await controller().start();},
  async status(){if(disposed)return;await controller().status();}
 };
 function controller(){
  if(!sourceController)sourceController=createQuellenlauf({host,fetcher:async(url,options)=>{
   const response=await fetcher(url,options);
   if([401,403].includes(response.status)){writesAllowed=false;sourceController.dispose();sourceListener({accessStatus:response.status});}
   return response;
  },changed:()=>{if(!disposed)sourceListener(sourceRun.state());}});
  return sourceController;
 }
 let openMemory=[];
 function openDeletions(){
  try{const stored=JSON.parse(host?.localStorage?.getItem(OPEN_KEY)||'[]');if(Array.isArray(stored))return [...new Set([...stored.filter(mandateId),...openMemory])];}catch{}
  return [...openMemory];
 }
 function markDeletion(id,open){
  const next=openDeletions().filter(v=>v!==id);if(open)next.push(id);
  openMemory=next;
  try{if(next.length)host?.localStorage?.setItem(OPEN_KEY,JSON.stringify(next));else host?.localStorage?.removeItem(OPEN_KEY);}catch{}
 }
 async function request(url,{method='GET',body,limitMs=timeoutMs,serverText=false}={}) {
  if(disposed)throw new AdminMutationError();
  const controller=new AbortController();pending.add(controller);
  const timer=setTimeout(()=>controller.abort(),limitMs);let sent=false;
  const options={credentials:'same-origin',mode:'same-origin',redirect:'error',cache:'no-store',signal:controller.signal};
  try{
   const headers={Accept:'application/json'};
   if(method!=='GET'){
    const csrf=await fetcher('/api/security/csrf',{...options,headers});
    if(!csrf.ok)throw new AdminMutationError(csrf.status);
    const token=(await csrf.json())?.token;
    if(typeof token!=='string'||token.length<20||token.length>300||/[\r\n]/.test(token))throw new AdminMutationError();
    headers['X-CSRF-Token']=token;headers['Content-Type']='application/json';
   }
   if(disposed||controller.signal.aborted)throw new AdminMutationError();
   sent=method!=='GET';
   const r=await fetcher(url,{...options,method,headers,...(body?{body:JSON.stringify(body)}:{})});
   if(!r.ok){
    const text=serverText&&r.status<500?await r.json().then(v=>v?.error,()=>null):null;
    throw new AdminMutationError(r.status,sent&&r.status>=500,typeof text==='string'&&text&&text.length<=300?{message:text}:{});
   }
   const data=await r.json();if(!data||typeof data!=='object')throw new AdminMutationError(0,sent);
   return data;
  }catch(e){throw e instanceof AdminMutationError?e:new AdminMutationError(0,sent);}
  finally{clearTimeout(timer);pending.delete(controller);}
 }
 async function mutate(work){if(busy||disposed)throw new AdminMutationError(409);if(!writesAllowed)throw new AdminMutationError(409,false,{message:'Diese Vorschau erlaubt keine Änderungen an echten Kunden.'});busy=true;try{return await work();}finally{busy=false;}}
 async function load(){
  writesAllowed=false;reader.clear();const instant=now();
  const values=await Promise.allSettled(['customers','overview','ergebnisse','sources','sourceRuns'].map(key=>reader.read(key)));
  for(const v of values)if(v.status==='rejected'&&[401,403].includes(v.reason?.status))throw v.reason;
  if(values[0].status!=='fulfilled'||!Array.isArray(values[0].value?.kunden)||values[0].value.customerScope!=='regular')throw new AdminMutationError();
  const customers=values[0].value.kunden;
  if(customers.some(c=>!validId(c?.userId))||new Set(customers.map(c=>c.userId)).size!==customers.length)throw new AdminMutationError();
  const data={customers,overview:values[1].status==='fulfilled'?values[1].value:null,results:{},resultDay:null,now:instant.toISOString(),generatedAt:values[0].value.generatedAt};
  data.supply={sources:values[3].status==='fulfilled'?values[3].value:null,history:values[4].status==='fulfilled'?values[4].value:null};
  data.readOnly=!data.overview||data.overview.system?.deploy?.environment==='preview';
  writesAllowed=!data.readOnly;
  if(values[2].status==='fulfilled'){
   const first=values[2].value,day=berlinDay(instant);
   if(first.verfuegbar===true&&first.tag===day&&Number.isInteger(first.seiten)&&first.seiten>=1){
    const pages=[first];
    for(let i=2;i<=Math.min(4,first.seiten);i++){
     try{pages.push(await reader.read('ergebnisse',i));}catch(e){if([401,403].includes(e.status))throw e;break;}
    }
    const ids=new Set();let valid=berlinDay(now())===day;
    for(const p of pages){
     if(p.verfuegbar!==true||p.tag!==day||p.aktiv!==first.aktiv||p.seiten!==first.seiten||!Array.isArray(p.profile)){valid=false;break;}
     for(const row of p.profile){if(!validId(row?.id)||ids.has(row.id)){valid=false;break;}ids.add(row.id);data.results[row.id]=row;}
    }
    if(valid)data.resultDay=day;else data.results={};
   }
  }
  return data;
 }
 function regionInput(input){
   if(!Object.hasOwn(input,'regionNote'))return {};
   if(input.constituency!==listConstituency||typeof input.regionNote!=='string'||input.regionNote.trim().length>120||/[\x00-\x1f\x7f]/.test(input.regionNote)){
    throw new AdminMutationError(400,false,{fieldErrors:{regionNote:'Bitte einen Regionalbezug für die Landesliste mit höchstens 120 Zeichen angeben.'}});
   }
   return {regionNote:input.regionNote.trim()};
 }
 async function saveProfile(id,input,{requireNew=false}={}){
   const keys=['fullName','party','faction','parliamentType','state','constituency','focusTopics','regionNote',...committeeKeys];
   if(!validId(id)||!input||Object.keys(input).some(k=>!keys.includes(k)))return Promise.reject(new AdminMutationError(400));
    const region=regionInput(input),committees=committeeError(input);
    if(committees)throw new AdminMutationError(400,false,{fieldErrors:{committees}});
    let existing;try{existing=await request(`/api/admin/profile/${encodeURIComponent(id)}`);}catch(e){if(e.status!==404)throw e;}
    if(requireNew&&existing)throw new AdminMutationError(409);
    const list=input.constituency===listConstituency;
    const switchedToDistrict=existing?.profile?.listenmandat===true&&typeof input.constituency==='string'&&input.constituency.trim()&&!list;
    const mandate=list?{listenmandat:true,constituency:'',...region}:switchedToDistrict?{listenmandat:false,regionNote:''}:{};
    const body={...input,...mandate,...(!existing?{profileActive:false}:{})};
    const saved=await request(`/api/admin/profile/${encodeURIComponent(id)}`,{method:'PATCH',body});
    if(saved.profile?.id!==id||saved.profile?.fullName!==input.fullName||(!existing&&saved.profile.profileActive!==false))throw new AdminMutationError(0,true);
    const readback=await request(`/api/admin/profile/${encodeURIComponent(id)}`);
    if(keys.some(k=>JSON.stringify(readback.profile?.[k])!==JSON.stringify(saved.profile?.[k])))throw new AdminMutationError(0,true);
    if(committeeKeys.some(k=>Object.hasOwn(input,k)&&JSON.stringify(readback.profile?.[k])!==JSON.stringify(input[k])))throw new AdminMutationError(0,true);
    if(Object.entries(mandate).some(([key,value])=>readback.profile?.[key]!==value))throw new AdminMutationError(0,true);
    return readback;
 }
 async function invite(id){if(!validId(id))throw new AdminMutationError(400);
   const users=await request('/api/admin/users');
   const targets=Array.isArray(users)?users.filter(user=>user?.id===id):[];
   const user=targets[0];
   if(targets.length!==1||!canManageAccess(user)||user.active!==true)throw new AdminMutationError(409);
   const result=await request(`/api/admin/users/${encodeURIComponent(id)}/invite`,{method:'POST',body:{}});
   let url;
   try{url=new URL(result.inviteUrl,origin);}catch{throw new AdminMutationError(0,true);}
   // Kanonische App-Adresse nur ausgeben, niemals als Fetch-Ziel verwenden.
   const sameOrigin=url.origin===origin;
   if((url.protocol!=='https:'&&!(sameOrigin&&url.protocol==='http:'))||url.username||url.password||url.pathname!=='/passwort-setzen'||!url.searchParams.get('token')||typeof result.mail?.sent!=='boolean')throw new AdminMutationError(0,true);
   return result;
 }
 function customerInput(input){
   const keys=['name','email','party','faction','parliamentType','state','constituency','focusTopics','regionNote',...committeeKeys];
   if(!input||Object.getPrototypeOf(input)!==Object.prototype||Object.keys(input).some(k=>!keys.includes(k)))throw new AdminMutationError(400);
   const fieldErrors={},text=(value,max)=>typeof value==='string'&&value.trim().length>0&&value.trim().length<=max&&!/[\x00-\x1f\x7f]/.test(value);
   if(!text(input.name,160))fieldErrors.name='Bitte einen Namen angeben.';
   if(!text(input.email,254)||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim()))fieldErrors.email='Bitte eine gültige E-Mail-Adresse angeben.';
   if(!['Bundestag','Landtag'].includes(input.parliamentType))fieldErrors.parliamentType='Bitte ein Parlament wählen.';
   if(!federalStateOptions.includes(input.state))fieldErrors.state='Bitte ein Bundesland wählen.';
   if(!profilePartyOptions.includes(input.party))fieldErrors.party='Bitte eine Partei wählen.';
   if(!profileFactionOptions.includes(input.faction))fieldErrors.faction='Bitte eine Fraktion wählen.';
   if(!input.constituency||!constituencyChoices(input.parliamentType,input.state).includes(input.constituency))fieldErrors.constituency='Bitte einen passenden Wahlkreis wählen.';
   const topics=input.focusTopics??[];
   if(!Array.isArray(topics)||topics.length>30||topics.some(t=>!text(t,160)))fieldErrors.topics='Bitte höchstens 30 Themen mit jeweils höchstens 160 Zeichen angeben.';
   const committees=committeeError(input);if(committees)fieldErrors.committees=committees;
   if(Object.keys(fieldErrors).length)throw new AdminMutationError(400,false,{fieldErrors});
   return {...input,...regionInput(input),name:input.name.trim(),email:input.email.trim().toLowerCase(),focusTopics:topics.map(t=>t.trim())};
 }
 return {
  load,sourceRun,
  async profile(id){if(!validId(id))throw new AdminMutationError(400);try{return await request(`/api/admin/profile/${encodeURIComponent(id)}`);}catch(e){if(e.status===404)return null;throw e;}},
  createCustomer(input){return mutate(async()=>{
   const dto=customerInput(input);let account=null,stage='account';
   try{
    account=(await actions.createPersonalCustomerAccount({name:dto.name,email:dto.email})).user;
    stage='profile';
    const {name,email,...fields}=dto;
    const saved=await saveProfile(account.politicianId,{fullName:name,...fields},{requireNew:true});
    const optionalMissing=dto.focusTopics.length||committeeKeys.some(key=>dto[key]?.length)?[]:[topicGap];
    const expected={...fields,constituency:fields.constituency===listConstituency?'':fields.constituency};
    if(saved.profile?.profileActive!==false||!Array.isArray(saved.validierung?.fehlendePflichtfelder)||saved.validierung.fehlendePflichtfelder.some(label=>!optionalMissing.includes(label))||Object.entries(expected).some(([key,value])=>JSON.stringify(saved.profile?.[key])!==JSON.stringify(value)))throw new AdminMutationError(0,true);
    stage='readback';
    const users=await request('/api/admin/users');
    const matches=Array.isArray(users)?users.filter(user=>user?.politicianId===account.politicianId):[];
    const prepared=matches[0];
    if(matches.length!==1||!isPreparedCustomer(prepared)||prepared.id!==account.id
      ||prepared.email!==dto.email||prepared.invite!==null)throw new AdminMutationError(0,true);
    return {user:prepared,...saved};
   }catch(error){
    const known=error instanceof AdminMutationError?error:new AdminMutationError(0,true);
    if(account){
     known.partialAccount={id:account.id,politicianId:account.politicianId,email:account.email};known.stage=stage;
     known.message=stage==='profile'
      ?'Das Konto wurde angelegt. Die Angaben zum Mandat konnten noch nicht vollständig bestätigt werden. Prüfen Sie den Kundenstand.'
      :'Die Anlage konnte noch nicht vollständig bestätigt werden. Prüfen Sie den Kundenstand vor einer weiteren Änderung.';
    }
    throw known;
   }
  });},
  saveProfile(id,input){return mutate(()=>saveProfile(id,input));},
  activateProfile(id){if(!validId(id))return Promise.reject(new AdminMutationError(400));return mutate(async()=>{
   const before=await request(`/api/admin/profile/${encodeURIComponent(id)}`);
   if(before.profile?.id!==id||before.profile.profileActive!==false||!Array.isArray(before.validierung?.fehlendePflichtfelder)||before.validierung.fehlendePflichtfelder.length||before.validierung?.budgetProbleme?.length)throw new AdminMutationError(409);
   const users=await request('/api/admin/users');
   if(!Array.isArray(users))throw new AdminMutationError();
   const matches=users.filter(user=>user?.politicianId===id);
   if(matches.some(isPreparedCustomer)&&(matches.length!==1||profileActivationState(before)!=='ready'))throw new AdminMutationError(409);
   const result=await request(`/api/admin/profile/${encodeURIComponent(id)}`,{method:'PATCH',body:{profileActive:true}});
   if(result.profile?.id!==id||result.profile.profileActive!==true)throw new AdminMutationError(0,true);
   let after;
   try{after=await request(`/api/admin/profile/${encodeURIComponent(id)}`);}catch(error){throw new AdminMutationError(error.status,true);}
   if(after.profile?.id!==id||after.profile.profileActive!==true)throw new AdminMutationError(0,true);
   return after;
  });},
  // Pausieren braucht keine vollständigen Angaben: Ein Kunde mit Lücken muss sich erst recht anhalten lassen.
  pauseProfile(id){if(!validId(id))return Promise.reject(new AdminMutationError(400));return mutate(async()=>{
   const url=`/api/admin/profile/${encodeURIComponent(id)}`,before=await request(url);
   if(before.profile?.id!==id||before.profile.profileActive!==true)throw new AdminMutationError(409);
   const result=await request(url,{method:'PATCH',body:{profileActive:false}});
   if(result.profile?.id!==id||result.profile.profileActive!==false)throw new AdminMutationError(0,true);
   let after;
   try{after=await request(url);}catch(error){throw new AdminMutationError(error.status,true);}
   if(after.profile?.id!==id||after.profile.profileActive!==false)throw new AdminMutationError(0,true);
   return after;
  });},
  openDeletions,
  // Vollständige Löschung über die Route der Datenschutzkarte. Nur { state:'done' } heißt gelöscht.
  deleteMandate(id,accountIds=[]){return mutate(async()=>{
   if(!mandateId(id)||!Array.isArray(accountIds))throw new AdminMutationError(400);
   const users=await request('/api/admin/users');
   if(!Array.isArray(users))throw new AdminMutationError();
   if(users.some(u=>u?.politicianId===id&&(u.role!=='abgeordneter'||!accountIds.includes(u.id))))
    throw new AdminMutationError(409,false,{message:'Zu diesem Kunden gehört noch ein anderes Konto. Es wurde nichts gelöscht. Bitte laden Sie den Stand neu.'});
   const wasOpen=openDeletions().includes(id);
   // Vor dem Senden merken: Auch ein geschlossenes Fenster darf keine offene Löschung verstecken.
   markDeletion(id,true);
   let result;
   try{result=await request(`/api/privacy/delete?politicianId=${encodeURIComponent(id)}`,{method:'POST',body:{confirm:'DELETE'},limitMs:Math.max(timeoutMs,DELETE_TIMEOUT_MS),serverText:true});}
   catch(error){
    if(error.outcomeUnknown)return {state:'open',text:deletionUnknown};
    markDeletion(id,wasOpen);
    if([401,403].includes(error.status))throw error;
    throw new AdminMutationError(error.status,false,{message:error.status>=400&&error.status<500?error.message:'Dieser Versuch hat nichts gelöscht. Bitte versuchen Sie es erneut.'});
   }
   const outcome=result.ok===true&&result.politicianId===id?{state:'done'}:deletionStatus(result);
   markDeletion(id,outcome.state==='open'||(outcome.state==='none'&&wasOpen));
   return outcome;
  });},
  setAccess(id,active){return mutate(async()=>{
   if(!validId(id)||typeof active!=='boolean')throw new AdminMutationError(400);
   const users=await request('/api/admin/users'),matches=Array.isArray(users)?users.filter(u=>u.id===id):[];
   const before=matches[0];
   if(matches.length!==1||!canManageAccess(before)||before.active===active)throw new AdminMutationError(409);
   if(active&&isPreparedCustomer(before)){
    if(!validId(before.politicianId)||users.filter(user=>user?.politicianId===before.politicianId).length!==1)throw new AdminMutationError(409);
    const detail=await request(`/api/admin/profile/${encodeURIComponent(before.politicianId)}`);
    if(detail.profile?.id!==before.politicianId||detail.profile.profileActive!==true||profileActivationState(detail)!=='ready')
     throw new AdminMutationError(409,false,{message:'Starten Sie zuerst die Briefings. Danach können Sie den Zugang freigeben.'});
   }
   const consistent=u=>u?.id===id&&u.role===before.role&&u.status===before.status&&u.politicianId===before.politicianId&&u.active===active;
   const result=await actions.setAccess(id,active);
   if(!consistent(result))throw new AdminMutationError(0,true);
   let current;try{current=await request('/api/admin/users');}catch(error){throw new AdminMutationError(error.status,true);}
   const confirmed=Array.isArray(current)?current.filter(u=>u.id===id):[];
   if(confirmed.length!==1||!consistent(confirmed[0]))throw new AdminMutationError(0,true);
   return confirmed[0];
  });},
  deleteCustomer(id){return mutate(async()=>{
   if(!validId(id))throw new AdminMutationError(400);
   const unconfirmed=()=>new AdminMutationError(0,true,{message:'Die Löschung konnte nicht bestätigt werden. Laden Sie den Kundenstand neu.'});
   let result;
   try{result=await request(`/api/admin/users/${encodeURIComponent(id)}`,{method:'DELETE'});}
   catch(error){if(error.outcomeUnknown||error.status===409)throw unconfirmed();throw error;}
   if(result.ok!==true||result.deletedUserId!==id)throw unconfirmed();
  });},
  invite(id){return mutate(()=>invite(id));},
  async settings(key){if(!['budget','sources','runs'].includes(key))throw new AdminMutationError(400);return reader.read(key);},
  dispose(){disposed=true;writesAllowed=false;sourceListener=()=>{};sourceController?.dispose();reader.dispose();actions.dispose();for(const c of pending)c.abort();}
 };
}
