// Nur fuer die ausdruecklich getrennte private Gestaltungsvorschau. Der normale
// App-Einstieg importiert diese Datei nie. Keine Netzaufrufe oder Ablage.
import { berlinDay, isPreparedCustomer, profileActivationState } from './model.mjs';
export function createPreviewApi() {
 const now=new Date().toISOString(),day=berlinDay(now);
 const pos=(stufe=3,ursache=null)=>({stufe,ursache,code:null});
 const customers=[
  {userId:'preview-nord',politicianId:'mandat-nord',name:'Beispiel Nord',email:'nord@example.invalid',role:'abgeordneter',active:true,status:'aktiv'},
  {userId:'preview-mitte',politicianId:'mandat-mitte',name:'Beispiel Mitte',email:'mitte@example.invalid',role:'abgeordneter',active:true,status:'aktiv'},
  {userId:'preview-sued',politicianId:'mandat-sued',name:'Beispiel Süd',email:'sued@example.invalid',role:'abgeordneter',active:false,status:'eingeladen'}
 ];
 const profiles=Object.fromEntries(customers.map((c,i)=>[c.politicianId,{id:c.politicianId,fullName:c.name,parliamentType:'Bundestag',state:'Berlin',party:'SPD',faction:'SPD',constituency:'Fiktiver Wahlkreis',focusTopics:['Fiktives Thema'],profileActive:i<2}]));
 const result=id=>({id,positionen:{briefing:pos(),lage:pos(),zustellung:pos()},letzterErfolg:now});
 const results={'mandat-nord':{...result('mandat-nord'),positionen:{briefing:pos(0,'fehlt'),lage:pos(),zustellung:pos(0,'fehlt')}},'mandat-mitte':{...result('mandat-mitte'),versorgung:{zustand:'offen',themen:['Fiktiver Wahlkreis','Fiktives Fachgebiet'],artikel:4}}};
 const validation=p=>{const missing=p.focusTopics?.length||p.committee||p.committees?.length||p.deputyCommittees?.length?[]:['mind. ein Schwerpunkt oder Ausschuss'];return {bereit:p.profileActive!==false&&!missing.length,fehlendePflichtfelder:missing,budgetProbleme:[]};};
 const clone=value=>structuredClone(value);
 const profileDetail=p=>({profile:clone(p),validierung:validation(p),bereitschaft:{zutreffend:p.parliamentType==='Bundestag',bereit:validation(p).fehlendePflichtfelder.length===0}});
 const previewInvite=()=>({inviteUrl:(globalThis.location.origin==='null'?'https://vorschau.invalid':globalThis.location.origin)+'/passwort-setzen?token=fiktiver-vorschaulink',purpose:'invite',mail:{sent:false}});
 let listener=()=>{},sourceState={zustand:'bereit',busy:false,offen:false},closed=false;
 const sourceHistory={processRuns:[{process:'warteschlange-crawl',startedAt:new Date(Date.now()-3600000).toISOString(),finishedAt:new Date(Date.now()-3300000).toISOString(),status:'partial'}],zeitplan:[{path:'/api/cron/crawl',schedule:'0 4 * * *'},{path:'/api/cron/crawl?arbeitsfenster=1',schedule:'0,15,30,45 3 * * *'}]};
 const sourceData={verfuegbar:true,zaehler:{abrufwege:12,herausgeber:8},statusCounts:{broken:1,degraded:0},stoerungen:{verfuegbar:true,zaehler:{unbekannt:2},stufen:{beobachten:3},handlungsbedarf:[{name:'Fiktiver Landtag, Drucksachen',klasse:'parserfehler',ursache:'parse',stufe:'akut',problemSeit:new Date(Date.now()-172800000).toISOString(),letzteLieferung:new Date(Date.now()-180000000).toISOString(),wiederholungen:5,wirkung:{art:'paket_ohne_funktionierenden_weg'}},{name:'Fiktive Zeitung',klasse:'blockiert',ursache:'http-429',stufe:'zeitnah_pruefen',problemSeit:new Date(Date.now()-86400000).toISOString(),letzteLieferung:new Date(Date.now()-90000000).toISOString(),wiederholungen:3,wirkung:{art:'einzelne_quelle_gestoert_alternativen_vorhanden'}}]},automatik:{grund:'automatik-startfehler'}};
 const emit=value=>{sourceState={...value};if(!closed)listener(clone(sourceState));};
 const sourceRun={state:()=>clone(sourceState),subscribe(fn){listener=fn;return ()=>{listener=()=>{};};},restore(){},async status(){emit(sourceState);},async start(){if(closed||sourceState.busy)return;emit({zustand:'prueft',busy:true,offen:true});await new Promise(r=>setTimeout(r,100));if(closed)return;emit({zustand:'laeuft',busy:true,offen:true});await new Promise(r=>setTimeout(r,300));if(closed)return;sourceHistory.processRuns.unshift({process:'warteschlange-crawl',startedAt:now,finishedAt:new Date().toISOString(),status:'success'});sourceData.automatik.grund='automatik-erledigt';emit({zustand:'abgeschlossen',busy:false,offen:false,verarbeitet:4,planAusstehend:0,fehlgeschlagen:0,laufId:'vorschau-lauf'});}};
 return {
  sourceRun,
  async load(){return clone({customers,overview:{mandates:Object.values(profiles).map(p=>({...p,validierung:validation(p)}))},results,resultDay:day,now,generatedAt:now,supply:{sources:sourceData,history:sourceHistory}});},
  async profile(id){return profiles[id]?profileDetail(profiles[id]):null;},
  async createCustomer({name,email,...fields}){
   if(customers.some(c=>c.email.toLowerCase()===email.toLowerCase()))throw Object.assign(new Error('Diese E-Mail-Adresse wird bereits verwendet.'),{status:409});
   const c={userId:'preview-'+customers.length,id:'preview-'+customers.length,politicianId:'mandat-'+customers.length,name,email,role:'abgeordneter',active:false,status:'eingeladen'};
   customers.push(c);profiles[c.politicianId]={...clone(fields),id:c.politicianId,fullName:name,profileActive:false};
   return {user:clone(c),...profileDetail(profiles[c.politicianId])};
  },
  async saveProfile(id,input){profiles[id]={...profiles[id],...clone(input),id,profileActive:profiles[id]?.profileActive===true};return profileDetail(profiles[id]);},
  async activateProfile(id){if(profileActivationState(profileDetail(profiles[id]))!=='ready')throw new Error('Prüfen Sie zuerst die Angaben.');profiles[id].profileActive=true;return profileDetail(profiles[id]);},
  async pauseProfile(id){profiles[id].profileActive=false;return profileDetail(profiles[id]);},
  async invite(id){const c=customers.find(c=>c.userId===id);if(!c?.active)throw new Error('Geben Sie zuerst den Zugang frei.');return {...previewInvite(),purpose:c.status==='eingeladen'?'invite':'reset'};},
  async setAccess(id,active){
   const c=customers.find(c=>c.userId===id);
   if(active&&isPreparedCustomer(c)){
    const profile=profiles[c.politicianId];
    if(!profile?.profileActive||profileActivationState(profileDetail(profile))!=='ready')throw new Error('Starten Sie zuerst die Briefings.');
   }
   c.active=active;return clone(c);
  },
  async settings(key){return key==='budget'?{kostenwahrheit:{gesamt:{kostenUsd:0.12,kostenUnbekannt:0}}}:key==='runs'?{processRuns:[{process:'Morgenbriefing',startedAt:now,status:'erfolgreich · fiktives Beispiel'}]}:{verfuegbar:true,zaehler:{abrufwege:12,herausgeber:8},statusCounts:{broken:1,degraded:0}};},
  dispose(){closed=true;listener=()=>{};}
 };
}
