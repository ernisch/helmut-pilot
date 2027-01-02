import { escapeHtml as e, customerState, profileFor, resultRows, dateTime, berlinDay, accessState, canManageAccess, validId, isPreparedCustomer, profileActivationState, mandateId, plainMissing, topicGap } from './model.mjs';
import { briefingSummary, latestSourceRun, sourceStandstill, nextSourceCheck, sourceRunView, sourceProblems, customerGaps, gapSummary } from './versorgung.mjs';
import { profilePartyOptions, profileFactionOptions, federalStateOptions as states, constituencyChoices, committeeChoices, listConstituency } from './profil-auswahl.mjs';
const tag=(text,tone='')=>`<span class="tag ${tone}">${e(text)}</span>`;
const button=(text,action,primary=false,disabled=false)=>`<button type="button" class="btn${primary?' primary':''}" data-action="${e(action)}"${disabled?' disabled':''}>${e(text)}</button>`;
const title=(text,sub='',action='')=>`<div class="head"><div><h1 tabindex="-1">${e(text)}</h1>${sub?`<p class="sub">${e(sub)}</p>`:''}</div>${action}</div>`;
const check=(name,detail,value,tone='')=>`<div class="check"><div><strong>${e(name)}</strong><small>${e(detail)}</small></div>${tag(value,tone)}</div>`;
const committeeLabels={committees:'Ausschüsse (ordentliches Mitglied)',deputyCommittees:'Ausschüsse (Stellvertretung)'};
const pickCount=list=>list.length?`${list.length} ausgewählt`:'Keine ausgewählt';
const icon='<span aria-hidden="true">›</span>';

function kostenPanel(data) {
 const buch = data.betriebsbuch;
 if (buch) {
  if (!buch.verfuegbar) return `<section class="panel">${check('Kosten heute','Der Stand des Betriebsbuchs konnte nicht bestätigt werden.','Nicht bestätigt')}</section>`;
  const usd = value => value.toLocaleString('de-DE', { minimumFractionDigits: 6, maximumFractionDigits: 6 }) + ' USD';
  const offen = buch.offeneBuchungen ? `${usd(buch.offenUsd)} reserviert` : 'Keine Beträge offen oder reserviert.';
  return `<section class="panel">${check('Kosten heute','Verbuchte Modellkosten laut Betriebsbuch · Tag nach UTC',usd(buch.abgerechnetUsd))}${check('Offene Buchungen',offen,String(buch.offeneBuchungen),buch.offeneBuchungen?'warn':'')}</section>`;
 }
 const sum = data.kostenwahrheit?.gesamt;
 return `<section class="panel">${check('Kosten heute',Number.isFinite(sum?.kostenUnbekannt)&&sum.kostenUnbekannt>0?'Weitere Kosten sind noch offen.':'Schätzwert in USD · UTC-Tag',Number.isFinite(sum?.kostenUsd)?sum.kostenUsd.toFixed(4)+' USD':'Nicht bestätigt')}${check('Bekannte offene Anteile','Unbekannte Beträge werden nicht als null gerechnet.',Number.isFinite(sum?.kostenUnbekannt)?String(sum.kostenUnbekannt):'Nicht bestätigt')}</section>`;
}

export function mountAdministration(root,{api,preview=false}={}) {
 let data=null,page='overview',id=null,loading=true,busy=false,error='',detail=null,detailError='',query='',locked=false,closed=false,epoch=0,invite=null,setting=null,settingData=null,feedback='';
 const emptyCustomer=()=>({name:'',email:'',party:'',faction:'',parliamentType:'',state:'',constituency:'',regionNote:'',topics:'',committees:[],deputyCommittees:[]});
 let accountDraft=emptyCustomer(),profileDraft=null,dirty=false,created=false,partialId=null,sourceState=api.sourceRun?.state()||{zustand:'bereit'},lastSourceRead='',sourceRefreshing=false,sourceReadError=false;
 const host=root.ownerDocument.defaultView;
 const customer=()=>data?.customers.find(c=>c.userId===id);
 let needsReload=false;
 const canDeleteCustomer=c=>!preview&&data&&!data.readOnly&&!busy&&!locked&&!needsReload&&c?.role&&c.role!=='admin'&&validId(c.userId);
 const canErase=c=>!preview&&data&&!data.readOnly&&c?.role==='abgeordneter'&&mandateId(c.politicianId);
 const openDeletions=()=>api.openDeletions?.()||[];
 let erasing=null,eraseNote=null,profileCommittees=null;
 const focus=()=>root.querySelector('h1')?.focus();
 function clearPrivate(){++epoch;data=null;detail=null;invite=null;accountDraft=emptyCustomer();profileDraft=null;dirty=false;created=false;partialId=null;api.dispose();}
 function deny(status){clearPrivate();loading=false;page='access';error=status===401?'Bitte melden Sie sich erneut an.':'Die Verwaltung ist nur für Administratoren zugänglich.';render();}
 function fail(err){if([401,403].includes(err?.status)){deny(err.status);return;}error=(Object.values(err?.fieldErrors||{}).filter(Boolean).join(' ')||err?.message||'Das hat nicht geklappt. Laden Sie den Stand neu und versuchen Sie es erneut.').replace('Bitte den Kontostand neu laden, bevor du erneut speicherst.','Bitte laden Sie den Kontostand vor einer weiteren Änderung neu.').replace('Bitte prüfe die markierten Angaben.','Bitte prüfen Sie die markierten Angaben.');if(err?.outcomeUnknown||err?.partialAccount){locked=true;dirty=false;partialId=err.partialAccount?.id||null;}}
 async function reload(){const current=++epoch;loading=true;error='';render();try{const next=await api.load();if(closed||current!==epoch)return;data=next;sourceReadError=false;if(needsReload){needsReload=false;locked=false;}return true;}catch(err){if(current!==epoch||closed)return;fail(err);}finally{if(current===epoch&&!closed){loading=false;render();}}}
 async function go(next,customerId){if(busy||closed)return;if(dirty&&next!=='profile'&&next!=='new'&&!host.confirm('Ungespeicherte Angaben verwerfen?'))return;
  const navigation=++epoch;dirty=false;page=next;if(customerId)id=customerId;error='';feedback='';detailError='';invite=null;created=false;setting=null;settingData=null;eraseNote=null;
  if(next==='detail'||next==='profile'){detail=null;profileDraft=null;const c=customer();const stamp=navigation;render();focus();try{const p=c?.politicianId?await api.profile(c.politicianId):null;if(closed||stamp!==epoch)return;detail=p;if(next==='profile'){profileDraft=profileValues(p?.profile,c);profileCommittees={committees:profileDraft.committees,deputyCommittees:profileDraft.deputyCommittees};}}catch(err){if(stamp!==epoch||closed)return;if([401,403].includes(err?.status)){deny(err.status);return;}detailError='Die Angaben konnten nicht geladen werden. Bitte versuchen Sie es erneut.';}render();}
  else render();focus();host.scrollTo(0,0);
 }
 function profileValues(p,c){return {fullName:p?.fullName||c?.name||'',party:p?.party||'',faction:p?.faction||'',parliamentType:p?.parliamentType||'',state:p?.state||'',constituency:p?.listenmandat===true?listConstituency:p?.constituency||'',regionNote:p?.regionNote||'',topics:(p?.focusTopics||[]).join(', '),committees:[...(p?.committees?.length?p.committees:p?.committee?[p.committee]:[])],deputyCommittees:[...(p?.deputyCommittees||[])]};}
 const sourceChange=state=>{if(closed)return;if(state.accessStatus){deny(state.accessStatus);return;}sourceState=state;if(page==='overview'||(page==='settings'&&setting==='sources'))render();const marker=state.laufId+':'+state.zustand;if(data&&!busy&&!dirty&&(page==='overview'||(page==='settings'&&setting==='sources'))&&!state.busy&&['abgeschlossen','teilweise','gesperrt'].includes(state.zustand)&&lastSourceRead!==marker){lastSourceRead=marker;sourceRefreshing=true;sourceReadError=false;render();const stamp=epoch;api.load().then(next=>{if(!closed&&stamp===epoch){data=next;if(page==='overview'||(page==='settings'&&setting==='sources'))render();}}).catch(err=>{if(!closed){if([401,403].includes(err?.status))deny(err.status);else sourceReadError=true;}}).finally(()=>{sourceRefreshing=false;if(!closed&&(page==='overview'||(page==='settings'&&setting==='sources')))render();});}};
 const unsubscribeSource=api.sourceRun?.subscribe(sourceChange);
 const errorBox=()=>error?`<div class="error" role="alert"><p>${e(error)}${locked?' Prüfen Sie den Kundenbestand vor einer weiteren Änderung.':''}</p>${partialId?button('Kundenstand prüfen','check-created'):''}</div>`:'';
 function creationNotice(){return created?`<section class="panel" role="status"><h2>Kunde angelegt.</h2><p class="sub">Der Zugang ist noch gesperrt, und es entstehen noch keine Briefings. Es wurde keine Einladung verschickt.</p></section>`:'';}
 function customerRow(c){const state=openDeletions().includes(c.politicianId)?{label:'Löschung offen',tone:'bad'}:customerState(data,c),access=accessState(c);return `<button type="button" class="customer compact-row" data-customer="${e(c.userId)}"><span><strong>${e(c.name)}</strong><small>${e(c.email)} · ${e(access.label)}</small></span>${tag(state.label,state.tone)}${icon}</button>`;}

 function openDeletion(mandate,name){const running=erasing===mandate;return `<section class="panel" role="status"><h2>${running?'Löschung läuft …':'Löschung noch nicht abgeschlossen.'}</h2><p class="sub">${e(running?'Das kann bis zu eine Minute dauern. Bitte lassen Sie dieses Fenster offen.':eraseNote?.mandate===mandate?eraseNote.text:'Die vollständige Löschung wurde gestartet, aber noch nicht bestätigt. Es können noch Daten vorhanden sein.')}</p>${name?'':`<p class="quiet">Kennung: ${e(mandate)}</p>`}${running?'':`<div class="actions"><button type="button" class="btn danger" data-action="erase-resume" data-mandate="${e(mandate)}"${busy||locked||data.readOnly?' disabled':''}>Löschung fortsetzen</button></div>`}</section>`;}
 // Nach einer teilweisen Löschung ist das Konto oft schon weg. Die offene Löschung bleibt hier erreichbar.
 function strayDeletions(){return openDeletions().filter(mandate=>!data.customers.some(c=>c.politicianId===mandate)).map(mandate=>openDeletion(mandate,'')).join('');}
 const toolRow=(key,label,text)=>`<button type="button" class="setting-row" data-action="${key}"${busy||locked?' disabled':''}><span><strong>${label}</strong><small>${text}</small></span>${icon}</button>`;
 const pauseRow=()=>toolRow('pause','Briefings pausieren','Es entstehen keine neuen Briefings. Der Zugang bleibt.');
 // Solange die Löschung offen ist, steht nicht fest, ob der Server schon sperrt. Anhalten muss deshalb möglich bleiben.
 function stopTools(c){
  const tools=(detail?.profile?.id===c.politicianId&&detail.profile.profileActive===true?pauseRow():'')+(canManageAccess(c)&&c.active?toolRow('access-disable','Zugang sperren','Der Kunde kann sich nicht mehr anmelden.'):'');
  return tools?`<section class="panel customer-tools"><h2>Bis dahin anhalten</h2>${tools}</section>`:'';
 }
 function erasePage(){const c=customer();if(!c)return title('Kunde nicht gefunden.','Laden Sie den Kundenbestand neu.');
  const pending=erasing===c.politicianId||openDeletions().includes(c.politicianId),back=`<button type="button" class="link back" data-action="${pending?'customers':'detail'}"${busy?' disabled':''}>← ${pending?'Kunden':e(c.name)}</button>`;
  if(pending)return `${back}${title(c.name,c.email)}${feedback?`<p class="notice" role="status">${e(feedback)}</p>`:''}${openDeletion(c.politicianId,c.name)}${errorBox()}${detailError?`<p class="error" role="alert">${e(detailError)}</p>${button('Erneut laden','detail')}`:''}${erasing?'':stopTools(c)}`;
  if(!canErase(c))return `${back}${title('Löschen ist hier nicht möglich.','Bitte geben Sie diesen Kunden an die Technik.')}`;
  const others=data.customers.filter(o=>o.politicianId===c.politicianId&&o.userId!==c.userId);
  return `${back}${title('Kunden vollständig löschen?',`${c.name} · ${c.email}`)}<form class="panel form-panel" id="erase-form" autocomplete="off"><h2>Das wird gelöscht</h2><ul class="erase-list"><li>Zugang und Anmeldung</li><li>alle Angaben zum Kunden</li><li>alle Briefings, Notizen und Entwürfe</li>${others.map(o=>`<li>auch das Konto ${e(o.name)} (${e(o.email)})</li>`).join('')}</ul><p class="error"><strong>Das lässt sich nicht rückgängig machen.</strong></p><p class="quiet">Nur eine Pause gewünscht? Dann wählen Sie beim Kunden „Briefings pausieren“.</p><label class="field" for="erase-confirm">Zur Bestätigung den Namen oder die Kennung eintippen<small>${e(c.name)} oder ${e(c.politicianId)}<br>Bitte genau so schreiben.</small><input id="erase-confirm" name="confirm" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" required></label>${errorBox()}<div class="form-foot">${button('Abbrechen','detail')}<button type="submit" class="btn danger" disabled>Endgültig löschen</button></div></form>`;}
 const plainText=value=>String(value||'').normalize('NFC').trim().replace(/\s+/g,' ');
 const eraseMatches=(c,value)=>Boolean(plainText(value))&&[plainText(c?.name),c?.politicianId].includes(plainText(value));
 async function runErase(mandate,name){
  if(busy||locked||closed||!data||data.readOnly)return;
  const accounts=data.customers.filter(c=>c.politicianId===mandate).map(c=>c.userId);
  busy=true;erasing=mandate;error='';feedback='';eraseNote=null;render();focus();
  try{
   const result=await api.deleteMandate(mandate,accounts);if(closed)return;
   if(result.state==='done'){
    data={...data,customers:data.customers.filter(c=>c.politicianId!==mandate)};page='customers';id=null;detail=null;invite=null;created=false;query='';
    feedback=`${name||'Der Kunde'} wurde vollständig gelöscht. Der Server hat das bestätigt.`;
    try{data=await api.load();}catch(err){if([401,403].includes(err?.status))throw err;error='Die Kundenliste konnte noch nicht neu geladen werden. Bitte „Stand neu laden“ wählen.';}
   }else if(result.state==='none')error=result.text;
   else eraseNote={mandate,text:result.text};
  }catch(err){if(!closed)fail(err);}
  finally{busy=false;erasing=null;if(!closed){render();focus();}}
 }

 function rows(){return data.customers.filter(c=>`${c.name} ${c.email}`.toLocaleLowerCase('de-DE').includes(query.toLocaleLowerCase('de-DE'))).map(customerRow).join('')||'<p class="empty">Keine Kunden gefunden.</p>';}
 function overview(){
  const open=openDeletions(),isOpen=c=>open.includes(c.politicianId);
  const needs=[...data.customers.filter(isOpen),...data.customers.filter(c=>!isOpen(c)&&['problem','setup','unknown'].includes(customerState(data,c).key))];
  // Auch ohne Konto bleibt eine offene Löschung ein offener Hinweis.
  const stray=open.filter(id=>!data.customers.some(c=>c.politicianId===id)).length,count=needs.length+stray;
  const heading=count?`${count} ${count===1?'Kunde braucht':'Kunden brauchen'} eine Prüfung.`:data.customers.length?'Keine offenen Hinweise.':'Noch keine Kunden.';
  return `${title('Auf einen Blick.','',button('Kunde anlegen','new',true))}${strayDeletions()}<section class="panel attention"><div class="section-head"><h2>${heading}</h2></div>${needs.length?`<div class="rows">${needs.slice(0,4).map(customerRow).join('')}</div>`:`<p class="sub">${stray?'Eine Löschung ist noch nicht abgeschlossen.':data.customers.length?'Öffnen Sie einen Kunden, um Zugang und Angaben zu prüfen.':'Legen Sie Ihren ersten Kunden an.'}</p>`}<button type="button" class="link" data-action="customers">Alle Kunden ansehen →</button></section>${supplyOverview()}`;
 }

 function customers(){return `${title('Kunden.','',button('Kunde anlegen','new',true))}${feedback?`<p class="notice" role="status">${e(feedback)}</p>`:''}${strayDeletions()}<label class="quiet" for="search">Kunden suchen</label><input type="search" class="search" id="search" placeholder="Name oder E-Mail" value="${e(query)}"><section class="panel"><div class="rows" id="customer-rows">${rows()}</div></section>`;}

 function detailPage(){const c=customer();if(!c)return title('Kunde nicht gefunden.','Laden Sie den Kundenbestand neu.');const s=customerState(data,c),p=profileFor(data,c),a=accessState(c),r=data.resultDay===berlinDay(data.now)?data.results[c.politicianId]:null;
  const profile=detail?.profile,missing=detail?.validierung?.fehlendePflichtfelder||[];
  if(openDeletions().includes(c.politicianId))return erasePage();
  const prepared=isPreparedCustomer(c);
  const canInvite=!!profile&&Array.isArray(detail?.validierung?.fehlendePflichtfelder)&&missing.every(f=>f===topicGap)&&['invited','active'].includes(a.key);
  let heroTitle=s.title,heroReason=s.reason,accessAction='',action=button('Angaben ergänzen','profile',true);
  if(prepared){
   heroTitle='Noch nicht freigegeben.';
   accessAction='access-enable';
   const readiness=p&&profile?.id===c.politicianId&&p.profileActive===profile.profileActive?profileActivationState(detail):'unknown';
   const gaps=[...missing.map(plainMissing),...(detail?.bereitschaft?.ungueltig||[]).filter(g=>g?.wert).map(g=>`„${g.wert}“ ist nicht bekannt`)];
   const notices={
    unknown:'Ob alle Angaben stimmen, ist noch nicht bestätigt.',
    unsupported:'Für dieses Parlament gibt es hier noch keine Briefings. Möglich sind der Bundestag und die Landtage Berlin und Brandenburg.',
    incomplete:gaps.length?`Bitte ergänzen oder korrigieren: ${gaps.join(', ')}.`:'Bitte prüfen Sie die Angaben zum Kunden.'
   };
   heroReason=notices[readiness]||'Die Angaben sind vollständig. Als Nächstes starten Sie die Briefings.';
   if(readiness==='ready'&&profile.profileActive===false)action=button('Briefings starten','activate',true,busy||locked);
   if(readiness==='ready'&&profile.profileActive===true){
    heroReason='Die Briefings sind gestartet. Geben Sie jetzt den Zugang frei. Danach senden Sie die Einladung.';
    action=button('Zugang freigeben','access-enable',true,busy||locked);
   }
  }
  else if(s.key!=='setup'&&a.key==='blocked'){heroTitle='Der Zugang ist gesperrt.';heroReason=a.detail;accessAction=canManageAccess(c)?'access-enable':'';action=canManageAccess(c)?button('Zugang freigeben','access-enable',true,busy||locked):'';}
  else if(s.key!=='setup'&&a.key==='invited'){heroTitle='Passwort noch offen.';heroReason='Über den Einladungslink legt der Kunde sein Passwort selbst fest.';accessAction='invite';action=button('Einladung senden','invite',true,busy||locked||!canInvite);}
  else if(p?.profileActive===true)action=button('Briefing prüfen','supply',true);
  else if(profile&&missing.length===0&&profile.profileActive===false)action=button('Briefings starten','activate',true,busy||locked);
  const reset=invite?.purpose==='reset';
  const invitation=invite?`<div class="notice" role="status"><strong>${preview?'Vorschau: '+(reset?'Passwortlink':'Zugangslink')+' erstellt.':invite.mail?.sent?(reset?'Passwortlink versendet.':'Einladung versendet.'):'E-Mail nicht versendet.'}</strong><p>${!preview&&invite.mail?.sent?'An '+e(c.email)+'. ':''}Mit diesem Link legt der Kunde ${reset?'ein neues':'sein'} Passwort fest.</p><label class="field" for="invite-url">${reset?'Passwortlink':'Zugangslink'}<input id="invite-url" value="${e(invite.inviteUrl)}" readonly></label>${button('Link ausblenden','hide-invite')}</div>`:'';
  const deleteAction = canDeleteCustomer(c) ? `<button type="button" class="setting-row" data-action="delete-customer"><span><strong>Nur Zugang löschen</strong><small>Entfernt das Konto. Angaben und Briefings bleiben gespeichert.</small></span>${icon}</button>` : '';
  const startable=!prepared&&profile?.profileActive===false&&Array.isArray(detail?.validierung?.fehlendePflichtfelder)&&!missing.length&&!action.includes('data-action="activate"');
  const supplyRow=profile?.profileActive===true?pauseRow():startable?toolRow('activate','Briefings starten','Neue Briefings entstehen wieder im täglichen Ablauf.'):'';
  const eraseAction=canErase(c)&&!busy&&!locked&&!needsReload?toolRow('erase','Kunden vollständig löschen','Entfernt Zugang, Angaben und alle Inhalte. Endgültig.'):'';
  return `<button type="button" class="link back" data-action="customers">← Kunden</button>${title(c.name,c.email)}${creationNotice()}${feedback?`<p class="notice" role="status">${e(feedback)}</p>`:''}${errorBox()}${detailError?`<p class="error" role="alert">${e(detailError)}</p>${button('Erneut laden','detail')}`:''}<section class="panel customer-status"><h2>${e(heroTitle)}</h2><p class="sub">${e(heroReason)}</p>${heroTitle!==s.title?`<p class="quiet">${e(s.title)}</p>`:''}<div class="actions">${action}</div></section>${invitation}<section class="panel customer-tools"><div class="section-head"><h2>Zugang</h2>${tag(a.label,a.tone)}</div><p class="quiet access-note">${e(a.detail)}</p>${accessAction==='invite'?'':`<button type="button" class="setting-row" data-action="invite"${busy||locked||!canInvite?' disabled':''}><span><strong>${c.status==='eingeladen'?'Einladung senden':'Passwort zurücksetzen'}</strong><small>${c.status==='eingeladen'?'Einladungslink per E-Mail senden':'Der Kunde legt sein neues Passwort selbst fest'}</small></span>${icon}</button>`}${canManageAccess(c)&&accessAction!=='access-enable'?`<button type="button" class="setting-row" data-action="${c.active?'access-disable':'access-enable'}"${busy||locked?' disabled':''}><span><strong>${c.active?'Zugang sperren':'Zugang freigeben'}</strong><small>${c.active?'Der Kunde kann sich nicht mehr anmelden. '+(profile?.profileActive===true?'Briefings laufen weiter.':''):'Anmeldung wieder erlauben'}</small></span>${icon}</button>`:''}${supplyRow}<button type="button" class="setting-row" data-action="profile"><span><strong>Angaben bearbeiten</strong><small>${e([profile?.parliamentType,profile?.state].filter(Boolean).join(' · ')||'Parlament, Partei, Ausschüsse, Themen')}${missing.includes(topicGap)?' · Thema oder Ausschuss fehlt':''}</small></span>${icon}</button>${deleteAction}${eraseAction}<details id="supply" tabindex="-1"><summary>Briefingdetails</summary><div class="checks">${resultRows(r).map(v=>check(v.label,v.text,v.value,v.tone)).join('')}</div><p>Geprüft wird, ob das Briefing gespeichert ist und in der App steht. Ob der Kunde es gelesen hat und ob der Inhalt gut ist, steht hier nicht.</p>${r?.letzterErfolg?`<p>Zuletzt vollständig bestätigt: ${e(dateTime(r.letzterErfolg))}.</p>`:''}</details><details><summary>Weitere Werkzeuge</summary><a class="link" href="/verwaltung/#/profil/${e(c.politicianId||'')}">Bisherige Profilansicht öffnen →</a><br>${button('Stand neu laden','refresh')}</details></section>`;
 }

 function field(name,label,value,{type='text',required=true,readonly=false,maxLength=type==='email'?254:160}={}){return `<label class="field" for="${name}">${label}<input id="${name}" name="${name}" type="${type}" value="${e(value)}" maxlength="${maxLength}"${required?' required':''}${readonly?' readonly':''}${busy?' disabled':''}></label>`;}
 function choiceOptions(value,options,placeholder='Bitte wählen'){return `<option value="">${e(placeholder)}</option>`+[...new Set([value,...options].filter(Boolean))].map(v=>`<option value="${e(v)}"${v===value?' selected':''}>${e(v)}</option>`).join('');}
 function choice(name,label,value,options,{disabled=false,placeholder='Bitte wählen'}={}){return `<label class="field" for="${name}">${label}<select id="${name}" name="${name}" required${busy||disabled?' disabled':''}>${choiceOptions(value,options,placeholder)}</select></label>`;}
 function syncDistrict(form,draft){
  draft.constituency='';
  draft.regionNote='';
  const select=form.elements.constituency,level=form.elements.parliamentType.value,state=form.elements.state.value;
  select.innerHTML=choiceOptions('',constituencyChoices(level,state),!level?'Zuerst Parlament wählen':!state?'Zuerst Bundesland wählen':'Bitte wählen');
  select.disabled=busy||!level||!state;
 }
 function listRegionField(d){
  return d.constituency===listConstituency?field('regionNote','Regionalbezug (optional)',d.regionNote,{required:false,maxLength:120}):'';
 }
 function committeeFields(d){
  return Object.entries(committeeLabels).map(([name,label])=>`<details class="pick"><summary><span>${label}</span><small data-pick-count="${name}">${pickCount(d[name])}</small></summary>${d.parliamentType?`<div class="pick-list">${committeeChoices(d.parliamentType,d[name]).map(v=>`<label><input type="checkbox" name="${name}" value="${e(v)}"${d[name].includes(v)?' checked':''}${busy?' disabled':''}><span>${e(v)}</span></label>`).join('')}</div>`:'<p>Zuerst Parlament wählen.</p>'}</details>`).join('');
 }
 function mandateFields(d){
  return `${choice('parliamentType','Parlament',d.parliamentType,['Bundestag','Landtag'])}${choice('state','Bundesland',d.state,states)}${choice('party','Partei',d.party,profilePartyOptions)}${choice('faction','Fraktion',d.faction,profileFactionOptions)}${choice('constituency','Wahlkreis',d.constituency,constituencyChoices(d.parliamentType,d.state,d.constituency),{disabled:!d.parliamentType||!d.state,placeholder:!d.parliamentType?'Zuerst Parlament wählen':!d.state?'Zuerst Bundesland wählen':'Bitte wählen'})}<div data-list-region>${listRegionField(d)}</div><div data-committees>${committeeFields(d)}</div><div class="field"><label for="topics">Themen des Kunden</label><small id="topics-help">Danach sucht Helmut Nachrichten aus. Ohne ein Thema oder einen Ausschuss starten keine Briefings. Sie können beides später ergänzen.</small><textarea id="topics" name="topics" aria-describedby="topics-help topics-format" maxlength="1500"${busy?' disabled':''}>${e(d.topics)}</textarea><small id="topics-format">Mehrere Themen mit Komma trennen.</small></div>`;
 }
 function newPage(){return `<button class="link back" type="button" data-action="customers">← Kunden</button><p class="eyebrow">Neuer Kunde</p>${title('Kunde anlegen.','Name, Mandat und Themen eintragen.')}<form class="panel form-panel" id="new-customer">${field('name','Name',accountDraft.name)}${field('email','E-Mail',accountDraft.email,{type:'email'})}<h2 class="form-section">Mandat</h2>${mandateFields(accountDraft)}${errorBox()}<p class="quiet">Der Zugang bleibt gesperrt. Briefings, Zugang und Einladung geben Sie danach einzeln frei.</p><div class="form-foot"><button type="submit" class="btn primary"${busy||locked?' disabled':''}>${busy?'Wird angelegt …':'Kunde anlegen'}</button></div></form>`;}
 function profilePage(){const c=customer();if(!c)return title('Kunde nicht gefunden.');if(!profileDraft)return button('Zurück zum Kunden','detail')+title(detailError?'Angaben konnten nicht geladen werden.':'Angaben werden geladen.',detailError||'Einen Moment bitte.')+(detailError?button('Erneut laden','profile'): '');const d=profileDraft;
  return `<button type="button" class="link back" data-action="detail">← ${e(c.name)}</button>${title('Angaben zum Kunden.','Diese Angaben bestimmen, welche Inhalte zum Kunden passen.')}<form class="panel form-panel" id="profile-form">${field('fullName','Name',d.fullName)}${mandateFields(d)}${errorBox()}<p class="quiet">Bitte mit einer amtlichen Quelle vergleichen. Speichern startet keine Briefings.</p><div class="form-foot"><button type="submit" class="btn primary"${busy||locked?' disabled':''}>${busy?'Wird gespeichert …':'Angaben speichern'}</button></div></form>`;
 }
 function sourceFacts(){
  const supply=data.supply||{},source=supply.sources,run=latestSourceRun(supply.history,data.now),next=nextSourceCheck(supply.history,data.now),automation=source?.automatik;
  const steht=sourceStandstill(automation,run,data.now);
  const wartet=Number.isFinite(Date.parse(source?.releaseWartetSeit))?check('Neue Versionen','Eine unterbrochene Arbeit ist nicht geklärt. Bis dahin wird keine neue Version eingespielt.','Warten seit '+dateTime(source.releaseWartetSeit),'bad'):'';
  const automationLabels={'automatik-aus':'Ausgeschaltet','automatik-erster-start':'Wartet auf den ersten Lauf','automatik-restarbeit':'Weitere Quellenarbeit offen','automatik-erledigt':'Keine offenen Aufträge','automatik-wartet':'Wartet auf offene Aufträge','automatik-startfehler':'Letzten Lauf prüfen','automatik-unbekannt':'Stand noch offen'};
  return check('Letzter Quellenlauf',run?dateTime(run.finishedAt||run.startedAt):'Noch kein Lauf bestätigt.',run?.label||'Nicht bestätigt')+check('Automatik',steht?'Seit dem letzten Lauf wurden keine Quellen mehr gelesen.':'Der Start hängt von Quellenstand und Tageskontingent ab.',steht?'Steht seit '+dateTime(steht):automationLabels[automation?.grund]||'Nicht bestätigt',steht?'bad':'')+check('Nächste automatische Prüfung',next&&automation?.grund!=='automatik-aus'?'Geplanter Termin · Berliner Zeit':'Noch kein aktiver Termin bestätigt.',next&&automation?.grund!=='automatik-aus'?dateTime(next):'Nicht bestätigt')+wartet;
 }
 function problemList(){
  const p=sourceProblems(data.supply?.sources),gaps=customerGaps(data),row=item=>`<details class="problem"><summary><span><strong>${e(item.name)}</strong><small>${e(item.why)}</small></span>${tag(item.urgent?'Dringend':'Bald prüfen',item.urgent?'bad':'warn')}</summary><dl><dt>Seit</dt><dd>${item.since?e(dateTime(item.since)):'Nicht bekannt'}${item.repeats>1?` · ${item.repeats}-mal hintereinander`:''}</dd><dt>Zuletzt geliefert</dt><dd>${item.lastDelivery?e(dateTime(item.lastDelivery)):'Noch nie'}</dd><dt>Folge</dt><dd>${e(item.effect)}</dd><dt>Was tun</dt><dd>${e(item.todo)}</dd></dl></details>`;
  const more=p.items.slice(6),note=[p.watch?`${p.watch} weitere unter Beobachtung`:'',p.unknown?`${p.unknown} noch ohne Urteil, weil zu wenige Abrufe vorliegen`:''].filter(Boolean).join(' · ');
  const gapRow=g=>`<details class="problem"><summary><span><strong>${e(g.name)}</strong><small>${e([g.topics.length?`${g.topics.length} ${g.topics.length===1?'Thema':'Themen'} ohne geprüften Stand`:'',g.articles?`${g.articles} Artikel nicht ausgewertet`:''].filter(Boolean).join(' · ')||'Quellenstand noch offen')}</small></span></summary>${g.topics.length?`<ul>${g.topics.map(t=>`<li>${e(t)}</li>`).join('')}</ul>`:'<p>Es sind keine einzelnen Themen benannt.</p>'}</details>`;
  return `<section class="panel source-problems"><h2>${e(p.title)}</h2>${p.known?'':'<p class="sub">Bitte „Stand neu laden“ wählen.</p>'}${p.items.slice(0,6).map(row).join('')}${more.length?`<details class="problem-more"><summary>${more.length} weitere anzeigen</summary>${more.map(row).join('')}</details>`:''}${note?`<p class="quiet">${e(note)}</p>`:''}</section>${gaps.length?`<section class="panel source-problems customer-gaps"><h2>Das fehlt heute in den Briefings.</h2><p class="sub">Nur Sie sehen das. Kunden sehen nur den Stand.</p>${gaps.map(gapRow).join('')}</section>`:''}`;
 }
 function supplyOverview(){const run=latestSourceRun(data.supply?.history,data.now),problems=sourceProblems(data.supply?.sources),gaps=gapSummary(customerGaps(data));return `<div class="supply-overview"><button type="button" class="setting-row" data-setting="sources"><span><strong>${problems.known&&!problems.items.length?'Quellen & Briefings':e(problems.title)}</strong><small>${run?e(run.label)+' · '+e(dateTime(run.finishedAt||run.startedAt)):'Quellenlauf starten oder den Stand prüfen'}</small></span>${icon}</button>${gaps?`<button type="button" class="setting-row" data-setting="sources" data-gaps><span><strong>${e(gaps.title)}</strong><small>${e(gaps.text)}</small></span>${icon}</button>`:''}</div>`;}

 function sourcesPage(){const s=sourceState,view=sourceRunView(s),summary=briefingSummary(data),source=data.supply?.sources,counts=source?.statusCounts,z=source?.zaehler,run=latestSourceRun(data.supply?.history,data.now);
  const numbers=[['Verarbeitet',s.verarbeitet],['Noch offen',s.planAusstehend],['Fehlgeschlagen',s.fehlgeschlagen]].filter(([,v])=>Number.isSafeInteger(v)&&v>=0);
  return `<button type="button" class="link back" data-action="settings">← Einstellungen</button>${title('Quellen & Briefings.')}${problemList()}<section class="panel source-main"><div class="run-state" role="status" aria-live="polite"><h2>${e(view.title)}</h2><p class="sub">${e(view.text)}</p></div><div class="actions">${button('Quellenlauf jetzt starten','source-start',true,view.disabled||busy||sourceRefreshing||sourceReadError||data.readOnly)}${s.offen?button('Status prüfen','source-status',false,busy):''}</div>${sourceReadError?'<p class="error" role="alert">Der aktuelle Briefingstand konnte nicht geladen werden. Bitte „Stand neu laden“ wählen.</p>':''}${errorBox()}<p class="quiet last-run">${run?'Letzter Lauf: '+e(run.label)+' · '+e(dateTime(run.finishedAt||run.startedAt)):'Noch kein Quellenlauf bestätigt.'}</p>${preview?'<p class="quiet">Vorschau: Der Quellenlauf wird simuliert.</p>':''}${check('Heute in der App','Briefing ist gespeichert und abrufbar.',summary.ready+' von '+summary.total)}<button type="button" class="link" data-action="customers">Kundenbriefings prüfen →</button><details class="source-details"><summary>Details und Zeitplan</summary>${sourceFacts()}${numbers.length?`<div class="summary-line">${numbers.map(([label,v])=>`<span><strong>${v}</strong>${label}</span>`).join('')}</div>`:''}${!source||source.verfuegbar!==true?'<p class="sub">Der Quellenstand konnte noch nicht bestätigt werden.</p>':check('Quellenzugänge','Bestand aus der bestehenden Verwaltung.',Number.isFinite(z?.abrufwege)?String(z.abrufwege):'Nicht bestätigt')+check('Zugänge mit Störung','Konfigurationszustand der Abrufwege.',Number.isFinite(counts?.broken)&&Number.isFinite(counts?.degraded)?String(counts.broken+counts.degraded):'Nicht bestätigt')}${check('Braucht eine Prüfung','Fehlende oder fehlerhafte Inhalte.',String(summary.attention),summary.attention?'warn':'')}${check('Noch offen oder pausiert','Angaben fehlen, pausiert oder noch nicht bestätigt.',String(summary.open+summary.paused))}<p>Nach dem Quellenlauf wird der Kundenstand neu gelesen. Briefingerstellung und inhaltliche Beurteilung bleiben eigene Schritte.</p><a class="link" href="/verwaltung/#/betrieb/quellen">Vollständigen Quellenbericht öffnen →</a><br><a class="link" href="/?admin-tools=1">Erweiterte Werkzeuge öffnen →</a></details><button type="button" class="link refresh-link" data-action="refresh">Stand neu laden</button></section>`;
 }

 function settingsPage(){if(setting==='sources')return sourcesPage();const labels={sources:'Quellen & Briefings',budget:'Kosten',runs:'Letzte Abläufe'};
  if(setting){let body=`<button class="link back" type="button" data-action="settings">← Einstellungen</button>${title(labels[setting])}`;
   if(!settingData)body+='<p class="quiet">Stand wird geladen.</p>';
   else if(setting==='budget'){body+=kostenPanel(settingData);}
   else{const runs=settingData.processRuns||settingData.runs;body+=`<section class="panel">${Array.isArray(runs)&&runs.length?runs.slice(0,15).map(r=>check(r.process||r.type||'Verarbeitung',dateTime(r.startedAt||r.started_at),r.status||'Nicht bekannt')).join(''):'<p class="empty">Keine Laufbelege gelesen.</p>'}</section>`;}
   return body+errorBox();
  }
  return `${title('Einstellungen.')}<section class="panel">${Object.entries(labels).map(([key,label])=>`<button class="setting-row" type="button" data-setting="${key}"><span><strong>${label}</strong></span>${icon}</button>`).join('')}<details><summary>Weitere Werkzeuge</summary><a class="setting-link" href="/verwaltung/#/profile"><strong>Profilbestand</strong></a><a class="setting-link" href="/?admin-tools=1"><strong>Konten, Datenschutz und Diagnose</strong></a></details></section>`;
 }

 function render(){if(closed)return;root.dataset.preview=String(preview);root.dataset.banner=String(preview||Boolean(data?.readOnly));const navPage=['detail','profile','new','erase'].includes(page)?'customers':page;
  root.innerHTML=`${preview?'<div class="demo">Vorschau · Fiktive Daten · Keine Änderung an echten Kunden</div>':data?.readOnly?'<div class="demo">Prüfvorschau · Änderungen an echten Kunden sind gesperrt</div>':''}<aside class="rail"><div class="rail-head"><a class="brand" href="/" aria-label="Helmut-App öffnen"><img class="brand-logo" src="./logo.svg" width="34" height="34" alt=""><div><strong>Helmut</strong><small>Verwaltung</small></div></a><button class="mobile-refresh" type="button" data-action="refresh" aria-label="Stand neu laden"${busy?' disabled':''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M20 10a8 8 0 1 0-2 8M20 4v6h-6"/></svg></button></div><nav class="nav" aria-label="Hauptnavigation">${[['overview','Übersicht'],['customers','Kunden'],['settings','Einstellungen']].map(([key,label])=>`<button type="button" data-nav="${key}"${navPage===key?' aria-current="page"':''}${busy?' disabled':''}>${label}</button>`).join('')}</nav><div class="rail-foot"><button type="button" class="link" data-action="refresh"${busy?' disabled':''}>Stand neu laden</button></div></aside><main id="content">${page==='access'?title(error,'')+'<a class="link" href="/">Zur Anmeldung →</a>':loading?title('Verwaltung wird geladen.','Konten und vorhandene Nachweise werden gelesen.'):!data?title('Der Stand konnte nicht geladen werden.')+errorBox()+button('Erneut laden','refresh'):page==='overview'?overview()+errorBox():page==='customers'?customers()+errorBox():page==='detail'?detailPage():page==='new'?newPage():page==='profile'?profilePage():page==='erase'?erasePage():settingsPage()}</main>`;
  if(data?.readOnly)root.querySelectorAll('[data-action="invite"],[data-action^="access-"],[data-action="activate"],[data-action="pause"],[data-action^="erase"],form button[type="submit"]').forEach(b=>{b.disabled=true;});
  if(preview)root.querySelectorAll('a[href^="/"]').forEach(a=>{a.dataset.previewLink='true';});
 }
 // Nach unklarem Ausgang hebt „Stand neu laden“ die Sperre wieder auf.
 async function unlockable(fn){try{return await fn();}catch(err){if(err?.outcomeUnknown)needsReload=true;throw err;}}
 async function work(fn,after){if(busy||locked)return;busy=true;error='';feedback='';render();try{const result=await fn();if(closed)return;dirty=false;await after(result);}catch(err){if(!closed)fail(err);}finally{busy=false;if(!closed){render();focus();}}}
 async function onClick(event){const legacy=event.target.closest('[data-preview-link]');if(legacy){event.preventDefault();error='Diese Funktion liegt in der bisherigen Verwaltung. Die private Vorschau ist nicht mit echten Kundendaten verbunden.';render();return;}
  const nav=event.target.closest('[data-nav]');if(nav){await go(nav.dataset.nav);return;}const row=event.target.closest('[data-customer]');if(row){await go('detail',row.dataset.customer);return;}const settingButton=event.target.closest('[data-setting]');if(settingButton){const stamp=++epoch;page='settings';setting=settingButton.dataset.setting;settingData=null;error='';render();if(setting==='sources'){focus();host.scrollTo(0,0);return;}try{const value=await api.settings(setting);if(closed||stamp!==epoch)return;settingData=value;}catch(err){if(closed||stamp!==epoch)return;fail(err);}render();focus();return;}
  const action=event.target.closest('[data-action]')?.dataset.action;if(!action)return;
  if(action==='refresh'){if(dirty&&!host.confirm('Ungespeicherte Angaben verwerfen und den Stand neu laden?'))return;dirty=false;invite=null;await reload();if(['detail','erase'].includes(page)&&data)await go(customer()?'detail':'customers');}
  else if(action==='erase'){if(page==='detail'&&canErase(customer())&&!locked)await go('erase');}
  else if(action==='erase-resume'){const mandate=event.target.closest('[data-action]').dataset.mandate,c=data?.customers.find(x=>x.politicianId===mandate);if(busy||!openDeletions().includes(mandate)||!host.confirm(`Löschung für ${c?.name||'Kennung '+mandate} fortsetzen? Alle Daten dieses Kunden werden endgültig gelöscht.`))return;await runErase(mandate,c?.name);}
  else if(action==='source-start'||action==='source-status'){try{if(action==='source-start')await api.sourceRun.start();else await api.sourceRun.status();}catch(err){fail(err);render();}}
  else if(action==='supply'){const el=root.querySelector('#supply');el.open=true;el.scrollIntoView();el.focus();}
  else if(action==='hide-invite'){invite=null;render();focus();}
  else if(action==='delete-customer'){
   const c=customer();
   if(page!=='detail'||!canDeleteCustomer(c)||!host.confirm(`Nur den Zugang von ${c.name} (${c.email}) löschen? Das lässt sich nicht rückgängig machen. Die Angaben und Briefings bleiben gespeichert, und laufende Briefings laufen weiter. Danach können Sie diesen Kunden hier nicht mehr pausieren oder vollständig löschen.`))return;
   await work(()=>unlockable(()=>api.deleteCustomer(c.userId)),()=>{
    data={...data,customers:data.customers.filter(entry=>entry.userId!==c.userId)};
    page='customers';id=null;detail=null;invite=null;created=false;query='';
    feedback='Zugang gelöscht. Angaben und Briefings des Kunden sind weiter gespeichert.';
   });
  }
  else if(action==='activate'){
   const c=customer(),prepared=isPreparedCustomer(c);
   const prompt=prepared
    ?'Haben Sie alle Angaben geprüft? Dann starten Sie jetzt die Briefings für diesen Kunden.'
    :'Briefings für diesen Kunden starten? Das nächste Briefing entsteht im täglichen Ablauf.';
   if(!host.confirm(prompt))return;
   await work(()=>unlockable(()=>api.activateProfile(c.politicianId)),async()=>{created=false;await reload();detail=await api.profile(c.politicianId);feedback='Briefings gestartet.';});
  }
  else if(action==='pause'){
   const c=customer();
   if(!host.confirm(`Briefings für ${c.name} pausieren? Es entstehen keine neuen Briefings mehr. Ein schon eingeplantes oder laufendes Briefing kann heute noch fertig werden. Der Kunde kann sich weiter anmelden.`))return;
   await work(()=>unlockable(()=>api.pauseProfile(c.politicianId)),async()=>{created=false;await reload();detail=await api.profile(c.politicianId);feedback='Briefings pausiert.';});
  }
  else if(action==='invite'){const c=customer();if(!host.confirm((c.status==='eingeladen'?'Einladung an ':'Link zum Zurücksetzen des Passworts an ')+c.email+' senden?'))return;invite=null;created=false;await work(()=>api.invite(id),async value=>{invite=value;const refreshed=await api.load();data=refreshed;});}
  else if(action==='access-disable'||action==='access-enable'){const active=action==='access-enable',c=customer();if(!host.confirm(active?'Zugang für '+c.name+(isPreparedCustomer(c)?' freigeben? Die Einladung versenden Sie danach separat.':' wieder freigeben?'):'Zugang für '+c.name+' sperren? Der Kunde kann sich dann nicht mehr anmelden. Briefings laufen weiter, bis Sie „Briefings pausieren“ wählen.'))return;invite=null;created=false;await work(()=>api.setAccess(id,active),async user=>{data={...data,customers:data.customers.map(c=>c.userId===id?{...c,...user,userId:id}:c)};feedback=active?'Zugang freigegeben.':'Zugang gesperrt.';try{data=await api.load();}catch(err){if([401,403].includes(err?.status))throw err;error='Der Zugang wurde geändert. Der übrige Kundenstand konnte noch nicht geladen werden. Bitte laden Sie den Stand neu.';}});}
  else if(action==='new'){if(locked)return;accountDraft=emptyCustomer();await go('new');}
  else if(action==='check-created'){const target=partialId;if(!await reload()||page==='access'||data?.readOnly)return;if(data?.customers.some(c=>c.userId===target)){locked=false;partialId=null;await go('detail',target);}}
  else await go(action);
 }
 function onInput(event){
  if(event.target.id==='search'){query=event.target.value;root.querySelector('#customer-rows').innerHTML=rows();return;}
  const form=event.target.closest('form');if(!form)return;
  if(form.id==='erase-form'){form.querySelector('button[type="submit"]').disabled=busy||!eraseMatches(customer(),event.target.value);return;}
  dirty=true;
  const draft=form.id==='new-customer'?accountDraft:profileDraft;
  if(!draft)return;
  const {name,value,checked}=event.target;
  if(committeeLabels[name]){
   draft[name]=checked?[...new Set([...draft[name],value])]:draft[name].filter(v=>v!==value);
   form.querySelector(`[data-pick-count="${name}"]`).textContent=pickCount(draft[name]);
   return;
  }
  const before=draft[name];draft[name]=value;
  // Nur ein Wechsel macht die Auswahl ungültig. Fehlte das Parlament bisher, bleiben gespeicherte Ausschüsse stehen.
  if(name==='parliamentType'&&before!==value){if(before){draft.committees=[];draft.deputyCommittees=[];}form.querySelector('[data-committees]').innerHTML=committeeFields(draft);}
  if(['state','parliamentType'].includes(name))syncDistrict(form,draft);
  if(['state','parliamentType','constituency'].includes(name))form.querySelector('[data-list-region]').innerHTML=listRegionField(draft);
 }
 async function onSubmit(event){const form=event.target.closest('form');if(!form)return;event.preventDefault();if(busy||locked)return;
  if(form.id==='erase-form'){const c=customer();if(page==='erase'&&canErase(c)&&eraseMatches(c,form.querySelector('#erase-confirm').value))await runErase(c.politicianId,c.name);return;}
  for(const input of form.querySelectorAll('input,textarea'))input.value=input.value.trim();if(!form.reportValidity())return;const values=Object.fromEntries(new FormData(form));
  const draft=form.id==='new-customer'?accountDraft:profileDraft,picked={committees:draft.committees,deputyCommittees:draft.deputyCommittees};
  const {topics,...fields}=values;for(const key of Object.keys(picked))delete fields[key];
  // Nur Geändertes senden: Eine leere Liste gälte beim Server als bewusste Angabe „kein Ausschuss“.
  for(const [key,list] of Object.entries(picked))if(JSON.stringify(list)!==JSON.stringify(form.id==='new-customer'?[]:profileCommittees[key]))fields[key]=list;
  fields.focusTopics=(topics||'').split(',').map(x=>x.trim()).filter(Boolean);if(fields.focusTopics.length>30||fields.focusTopics.some(t=>t.length>160)){error='Bitte höchstens 30 Themen mit jeweils höchstens 160 Zeichen angeben.';render();return;}
  if(form.id==='new-customer'){accountDraft={...values,...picked};await work(()=>api.createCustomer(fields),async result=>{id=result.user.id;page='detail';created=true;invite=null;detail={profile:result.profile,validierung:result.validierung,bereitschaft:result.bereitschaft};accountDraft=emptyCustomer();data={...data,customers:[...data.customers,{...result.user,userId:id}]};if(Array.isArray(data.overview?.mandates))data={...data,overview:{...data.overview,mandates:[...data.overview.mandates,{...result.profile,validierung:result.validierung}]}};try{data=await api.load();}catch(err){if([401,403].includes(err?.status))throw err;error='Der Kunde wurde angelegt. Der aktuelle Kundenbestand konnte noch nicht geladen werden. Bitte den Stand neu laden.';}focus();host.scrollTo(0,0);});}
  else if(form.id==='profile-form'){await work(()=>api.saveProfile(customer().politicianId,fields),async result=>{detail=result;data=await api.load();profileDraft=null;page='detail';focus();});}
 }
 const beforeUnload=event=>{if(dirty||busy){event.preventDefault();event.returnValue='';}};
 root.addEventListener('click',onClick);root.addEventListener('input',onInput);root.addEventListener('change',onInput);root.addEventListener('submit',onSubmit);host.addEventListener('beforeunload',beforeUnload);
 render();api.sourceRun?.restore();const ready=reload();return {ready,dispose(){unsubscribeSource?.();closed=true;++epoch;clearPrivate();root.replaceChildren();root.removeEventListener('click',onClick);root.removeEventListener('input',onInput);root.removeEventListener('change',onInput);root.removeEventListener('submit',onSubmit);host.removeEventListener('beforeunload',beforeUnload);}};
}
