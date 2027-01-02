import { escapeHtml as e, customerState, profileFor, resultRows, dateTime, berlinDay, accessState, canManageAccess, validId, isPreparedCustomer, profileActivationState } from './model.mjs';
import { briefingSummary, latestSourceRun, nextSourceCheck, sourceRunView, sourceProblems, customerGaps, gapSummary } from './versorgung.mjs';
import { profilePartyOptions, profileFactionOptions, federalStateOptions as states, constituencyChoices, listConstituency } from './profil-auswahl.mjs';
const tag=(text,tone='')=>`<span class="tag ${tone}">${e(text)}</span>`;
const button=(text,action,primary=false,disabled=false)=>`<button type="button" class="btn${primary?' primary':''}" data-action="${e(action)}"${disabled?' disabled':''}>${e(text)}</button>`;
const title=(text,sub='',action='')=>`<div class="head"><div><h1 tabindex="-1">${e(text)}</h1>${sub?`<p class="sub">${e(sub)}</p>`:''}</div>${action}</div>`;
const check=(name,detail,value,tone='')=>`<div class="check"><div><strong>${e(name)}</strong><small>${e(detail)}</small></div>${tag(value,tone)}</div>`;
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
 const emptyCustomer=()=>({name:'',email:'',party:'',faction:'',parliamentType:'',state:'',constituency:'',regionNote:'',topics:''});
 let accountDraft=emptyCustomer(),profileDraft=null,dirty=false,created=false,partialId=null,sourceState=api.sourceRun?.state()||{zustand:'bereit'},lastSourceRead='',sourceRefreshing=false,sourceReadError=false;
 const host=root.ownerDocument.defaultView;
 const customer=()=>data?.customers.find(c=>c.userId===id);
 let deleteNeedsReload=false;
 const canDeleteCustomer=c=>!preview&&data&&!data.readOnly&&!busy&&!locked&&!deleteNeedsReload&&c?.role&&c.role!=='admin'&&validId(c.userId);
 const focus=()=>root.querySelector('h1')?.focus();
 function clearPrivate(){++epoch;data=null;detail=null;invite=null;accountDraft=emptyCustomer();profileDraft=null;dirty=false;created=false;partialId=null;api.dispose();}
 function deny(status){clearPrivate();loading=false;page='access';error=status===401?'Bitte melden Sie sich erneut an.':'Die Verwaltung ist nur für Administratoren zugänglich.';render();}
 function fail(err){if([401,403].includes(err?.status)){deny(err.status);return;}error=(Object.values(err?.fieldErrors||{}).filter(Boolean).join(' ')||err?.message||'Das hat nicht geklappt. Laden Sie den Stand neu und versuchen Sie es erneut.').replace('Bitte den Kontostand neu laden, bevor du erneut speicherst.','Bitte laden Sie den Kontostand vor einer weiteren Änderung neu.').replace('Bitte prüfe die markierten Angaben.','Bitte prüfen Sie die markierten Angaben.');if(err?.outcomeUnknown||err?.partialAccount){locked=true;dirty=false;partialId=err.partialAccount?.id||null;}}
 async function reload(){const current=++epoch;loading=true;error='';render();try{const next=await api.load();if(closed||current!==epoch)return;data=next;sourceReadError=false;if(deleteNeedsReload){deleteNeedsReload=false;locked=false;}return true;}catch(err){if(current!==epoch||closed)return;fail(err);}finally{if(current===epoch&&!closed){loading=false;render();}}}
 async function go(next,customerId){if(busy||closed)return;if(dirty&&next!=='profile'&&next!=='new'&&!host.confirm('Ungespeicherte Angaben verwerfen?'))return;
  const navigation=++epoch;dirty=false;page=next;if(customerId)id=customerId;error='';feedback='';detailError='';invite=null;created=false;setting=null;settingData=null;
  if(next==='detail'||next==='profile'){detail=null;profileDraft=null;const c=customer();const stamp=navigation;render();focus();try{const p=c?.politicianId?await api.profile(c.politicianId):null;if(closed||stamp!==epoch)return;detail=p;if(next==='profile')profileDraft=profileValues(p?.profile,c);}catch(err){if(stamp!==epoch||closed)return;if([401,403].includes(err?.status)){deny(err.status);return;}detailError='Das Mandat konnte nicht geladen werden. Bitte versuchen Sie es erneut.';}render();}
  else render();focus();host.scrollTo(0,0);
 }
 function profileValues(p,c){return {fullName:p?.fullName||c?.name||'',party:p?.party||'',faction:p?.faction||'',parliamentType:p?.parliamentType||'',state:p?.state||'',constituency:p?.listenmandat===true?listConstituency:p?.constituency||'',regionNote:p?.regionNote||'',topics:(p?.focusTopics||[]).join(', ')};}
 const sourceChange=state=>{if(closed)return;if(state.accessStatus){deny(state.accessStatus);return;}sourceState=state;if(page==='overview'||(page==='settings'&&setting==='sources'))render();const marker=state.laufId+':'+state.zustand;if(data&&!busy&&!dirty&&(page==='overview'||(page==='settings'&&setting==='sources'))&&!state.busy&&['abgeschlossen','teilweise','gesperrt'].includes(state.zustand)&&lastSourceRead!==marker){lastSourceRead=marker;sourceRefreshing=true;sourceReadError=false;render();const stamp=epoch;api.load().then(next=>{if(!closed&&stamp===epoch){data=next;if(page==='overview'||(page==='settings'&&setting==='sources'))render();}}).catch(err=>{if(!closed){if([401,403].includes(err?.status))deny(err.status);else sourceReadError=true;}}).finally(()=>{sourceRefreshing=false;if(!closed&&(page==='overview'||(page==='settings'&&setting==='sources')))render();});}};
 const unsubscribeSource=api.sourceRun?.subscribe(sourceChange);
 const errorBox=()=>error?`<div class="error" role="alert"><p>${e(error)}${locked?' Prüfen Sie den Kundenbestand vor einer weiteren Änderung.':''}</p>${partialId?button('Kundenstand prüfen','check-created'):''}</div>`:'';
 function creationNotice(){return created?`<section class="panel" role="status"><h2>Kunde angelegt.</h2><p class="sub">Zugang und Versorgung sind gesperrt. Es wurde keine Einladung verschickt.</p></section>`:'';}
 function customerRow(c){const state=customerState(data,c),access=accessState(c);return `<button type="button" class="customer compact-row" data-customer="${e(c.userId)}"><span><strong>${e(c.name)}</strong><small>${e(c.email)} · ${e(access.label)}</small></span>${tag(state.label,state.tone)}${icon}</button>`;}

 function rows(){return data.customers.filter(c=>`${c.name} ${c.email}`.toLocaleLowerCase('de-DE').includes(query.toLocaleLowerCase('de-DE'))).map(customerRow).join('')||'<p class="empty">Keine Kunden gefunden.</p>';}
 function overview(){
  const needs=data.customers.filter(c=>['problem','setup','unknown'].includes(customerState(data,c).key));
  const heading=needs.length?`${needs.length} ${needs.length===1?'Kunde braucht':'Kunden brauchen'} eine Prüfung.`:data.customers.length?'Keine offenen Hinweise.':'Noch keine Kunden.';
  return `${title('Auf einen Blick.','',button('Kunde anlegen','new',true))}<section class="panel attention"><div class="section-head"><h2>${heading}</h2></div>${needs.length?`<div class="rows">${needs.slice(0,4).map(customerRow).join('')}</div>`:`<p class="sub">${data.customers.length?'Öffnen Sie einen Kunden, um Zugang und Mandat zu prüfen.':'Legen Sie Ihren ersten Kunden an.'}</p>`}<button type="button" class="link" data-action="customers">Alle Kunden ansehen →</button></section>${supplyOverview()}`;
 }

 function customers(){return `${title('Kunden.','',button('Kunde anlegen','new',true))}${feedback?`<p class="notice" role="status">${e(feedback)}</p>`:''}<label class="quiet" for="search">Kunden suchen</label><input type="search" class="search" id="search" placeholder="Name oder E-Mail" value="${e(query)}"><section class="panel"><div class="rows" id="customer-rows">${rows()}</div></section>`;}

 function detailPage(){const c=customer();if(!c)return title('Kunde nicht gefunden.','Laden Sie den Kundenbestand neu.');const s=customerState(data,c),p=profileFor(data,c),a=accessState(c),r=data.resultDay===berlinDay(data.now)?data.results[c.politicianId]:null;
  const profile=detail?.profile,missing=detail?.validierung?.fehlendePflichtfelder||[];
  const prepared=isPreparedCustomer(c);
  const canInvite=!!profile&&Array.isArray(detail?.validierung?.fehlendePflichtfelder)&&missing.every(f=>f==='mind. ein Schwerpunkt oder Ausschuss')&&['invited','active'].includes(a.key);
  let heroTitle=s.title,heroReason=s.reason,accessAction='',action=button('Mandat ergänzen','profile',true);
  if(prepared){
   heroTitle='Aufnahme in Vorbereitung.';
   accessAction='access-enable';
   const readiness=p&&profile?.id===c.politicianId&&p.profileActive===profile.profileActive?profileActivationState(detail):'unknown';
   const notices={
    unknown:'Der aktuelle Stand des Mandats ist noch offen.',
    unsupported:'Für dieses Parlament ist die Kundenaufnahme hier noch nicht verfügbar.',
    incomplete:'Prüfen Sie die Mandatsangaben und ergänzen Sie fehlende Angaben.'
   };
   heroReason=notices[readiness]||'Prüfen Sie die fachliche Quellenversorgung vor der Aktivierung.';
   if(readiness==='ready'&&profile.profileActive===false)action=button('Versorgung aktivieren','activate',true,busy||locked);
   if(readiness==='ready'&&profile.profileActive===true){
    heroReason='Die Versorgung ist aktiviert. Geben Sie den Zugang frei, bevor Sie die Einladung senden.';
    action=button('Zugang freigeben','access-enable',true,busy||locked);
   }
  }
  else if(s.key!=='setup'&&a.key==='blocked'){heroTitle='Der Zugang ist gesperrt.';heroReason=a.detail;accessAction=canManageAccess(c)?'access-enable':'';action=canManageAccess(c)?button('Zugang freigeben','access-enable',true,busy||locked):'';}
  else if(s.key!=='setup'&&a.key==='invited'){heroTitle='Passwort noch offen.';heroReason='Über den Einladungslink legt der Kunde sein Passwort selbst fest.';accessAction='invite';action=button('Einladung senden','invite',true,busy||locked||!canInvite);}
  else if(p?.profileActive===true)action=button('Briefing prüfen','supply',true);
  else if(profile&&missing.length===0&&profile.profileActive===false)action=button('Versorgung aktivieren','activate',true,busy||locked);
  const reset=invite?.purpose==='reset';
  const invitation=invite?`<div class="notice" role="status"><strong>${preview?'Vorschau: '+(reset?'Passwortlink':'Zugangslink')+' erstellt.':invite.mail?.sent?(reset?'Passwortlink versendet.':'Einladung versendet.'):'E-Mail nicht versendet.'}</strong><p>${!preview&&invite.mail?.sent?'An '+e(c.email)+'. ':''}Mit diesem Link legt der Kunde ${reset?'ein neues':'sein'} Passwort fest.</p><label class="field" for="invite-url">${reset?'Passwortlink':'Zugangslink'}<input id="invite-url" value="${e(invite.inviteUrl)}" readonly></label>${button('Link ausblenden','hide-invite')}</div>`:'';
  const deleteAction = canDeleteCustomer(c) ? `<button type="button" class="setting-row" data-action="delete-customer"><span><strong>Nutzer löschen</strong><small>Entfernt das Konto und seinen Zugang.</small></span>${icon}</button>` : '';
  return `<button type="button" class="link back" data-action="customers">← Kunden</button>${title(c.name,c.email)}${creationNotice()}${feedback?`<p class="notice" role="status">${e(feedback)}</p>`:''}${errorBox()}${detailError?`<p class="error" role="alert">${e(detailError)}</p>${button('Erneut laden','detail')}`:''}<section class="panel customer-status"><h2>${e(heroTitle)}</h2><p class="sub">${e(heroReason)}</p>${heroTitle!==s.title?`<p class="quiet">${e(s.title)}</p>`:''}<div class="actions">${action}</div></section>${invitation}<section class="panel customer-tools"><div class="section-head"><h2>Zugang</h2>${tag(a.label,a.tone)}</div><p class="quiet access-note">${e(a.detail)}</p>${accessAction==='invite'?'':`<button type="button" class="setting-row" data-action="invite"${busy||locked||!canInvite?' disabled':''}><span><strong>${c.status==='eingeladen'?'Einladung senden':'Passwort zurücksetzen'}</strong><small>${c.status==='eingeladen'?'Einladungslink per E-Mail senden':'Der Kunde legt sein neues Passwort selbst fest'}</small></span>${icon}</button>`}${canManageAccess(c)&&accessAction!=='access-enable'?`<button type="button" class="setting-row" data-action="${c.active?'access-disable':'access-enable'}"${busy||locked?' disabled':''}><span><strong>${c.active?'Zugang sperren':'Zugang freigeben'}</strong><small>${c.active?'Anmeldung und App-Zugriff sperren':'Anmeldung wieder erlauben'}</small></span>${icon}</button>`:''}<button type="button" class="setting-row" data-action="profile"><span><strong>Mandat bearbeiten</strong><small>${e([profile?.parliamentType,profile?.state].filter(Boolean).join(' · ')||'Mandatsangaben ergänzen')}${missing.includes('mind. ein Schwerpunkt oder Ausschuss')?' · Schwerpunkte können später ergänzt werden.':''}</small></span>${tag(p?.profileActive===true?'Aktiv':p?.profileActive===false?'Pausiert':'Offen')}${icon}</button>${deleteAction}<details id="supply" tabindex="-1"><summary>Briefingdetails</summary><div class="checks">${resultRows(r).map(v=>check(v.label,v.text,v.value,v.tone)).join('')}</div><p>Geprüft werden der gespeicherte Inhalt und seine Bereitstellung in der App. Das belegt weder einen tatsächlichen Aufruf noch eine zugestellte E-Mail. Die inhaltliche Beurteilung bleibt offen.</p>${r?.letzterErfolg?`<p>Letzte bestätigte Quittung: ${e(dateTime(r.letzterErfolg))}.</p>`:''}</details><details><summary>Weitere Werkzeuge</summary><a class="link" href="/verwaltung/#/profil/${e(c.politicianId||'')}">Bisherige Profilansicht öffnen →</a><br>${button('Stand neu laden','refresh')}</details></section>`;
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
 function mandateFields(d,{editing=false}={}){
  return `${choice('parliamentType','Parlament',d.parliamentType,['Bundestag','Landtag'])}${choice('state','Bundesland',d.state,states)}${choice('party','Partei',d.party,profilePartyOptions)}${choice('faction','Fraktion',d.faction,profileFactionOptions)}${choice('constituency','Wahlkreis',d.constituency,constituencyChoices(d.parliamentType,d.state,d.constituency),{disabled:!d.parliamentType||!d.state,placeholder:!d.parliamentType?'Zuerst Parlament wählen':!d.state?'Zuerst Bundesland wählen':'Bitte wählen'})}<div data-list-region>${listRegionField(d)}</div><div class="field"><label for="topics">Politische Schwerpunkte (optional)</label><small id="topics-help">Damit wählt Helmut passende Nachrichten für das Briefing des Kunden aus. Kann später im Profil ergänzt werden.</small><textarea id="topics" name="topics" aria-describedby="topics-help topics-format" maxlength="1500"${busy?' disabled':''}>${e(d.topics)}</textarea><small id="topics-format">Mehrere Schwerpunkte mit Komma trennen.${editing?' Weitere Ausschüsse bleiben im bisherigen Profil erhalten.':''}</small></div>`;
 }
 function newPage(){return `<button class="link back" type="button" data-action="customers">← Kunden</button><p class="eyebrow">Neuer Kunde</p>${title('Kunde anlegen.','Kundendaten und Mandat für die Aufnahme vorbereiten.')}<form class="panel form-panel" id="new-customer">${field('name','Name',accountDraft.name)}${field('email','E-Mail',accountDraft.email,{type:'email'})}<h2 class="form-section">Mandat</h2>${mandateFields(accountDraft)}${errorBox()}<p class="quiet">Der Zugang bleibt gesperrt. Die Einladung können Sie nach der Freigabe separat senden.</p><div class="form-foot"><button type="submit" class="btn primary"${busy||locked?' disabled':''}>${busy?'Wird angelegt …':'Kunde anlegen'}</button></div></form>`;}
 function profilePage(){const c=customer();if(!c)return title('Kunde nicht gefunden.');if(!profileDraft)return button('Zurück zum Kunden','detail')+title(detailError?'Mandat konnte nicht geladen werden.':'Mandat wird geladen.',detailError||'Einen Moment bitte.')+(detailError?button('Erneut laden','profile'): '');const d=profileDraft;
  return `<button type="button" class="link back" data-action="detail">← ${e(c.name)}</button>${title('Mandat einrichten.','Diese Angaben bestimmen, welche Inhalte zum Kunden passen.')}<form class="panel form-panel" id="profile-form">${field('fullName','Name',d.fullName)}${mandateFields(d,{editing:true})}${errorBox()}<p class="quiet">Partei, Fraktion und Zuständigkeit anhand der aktuellen Mandatsangaben prüfen. Neue Mandate bleiben nach dem Speichern zunächst pausiert.</p><div class="form-foot"><button type="submit" class="btn primary"${busy||locked?' disabled':''}>${busy?'Wird gespeichert …':'Mandat speichern'}</button></div></form>`;
 }
 function sourceFacts(){
  const supply=data.supply||{},source=supply.sources,run=latestSourceRun(supply.history,data.now),next=nextSourceCheck(supply.history,data.now),automation=source?.automatik;
  // Ein einzelner unklarer Stand ist während eines Laufs normal. Erst ohne neuen Start seit über einer Stunde steht der Abruf.
  const steht=['automatik-unbekannt','automatik-startfehler'].includes(automation?.grund)&&run&&new Date(data.now||Date.now())-Date.parse(run.startedAt)>3600000;
  const wartet=Number.isFinite(Date.parse(source?.releaseWartetSeit))?check('Neue Versionen','Eine unterbrochene Arbeit ist nicht geklärt. Bis dahin wird keine neue Version eingespielt.','Warten seit '+dateTime(source.releaseWartetSeit),'bad'):'';
  const automationLabels={'automatik-aus':'Ausgeschaltet','automatik-erster-start':'Wartet auf den ersten Lauf','automatik-restarbeit':'Weitere Quellenarbeit offen','automatik-erledigt':'Keine offenen Aufträge','automatik-wartet':'Wartet auf offene Aufträge','automatik-startfehler':'Letzten Lauf prüfen','automatik-unbekannt':'Stand noch offen'};
  return check('Letzter Quellenlauf',run?dateTime(run.finishedAt||run.startedAt):'Noch kein Lauf bestätigt.',run?.label||'Nicht bestätigt')+check('Automatik',steht?'Seit dem letzten Lauf wurden keine Quellen mehr gelesen.':'Der Start hängt von Quellenstand und Tageskontingent ab.',steht?'Steht seit '+dateTime(run.startedAt):automationLabels[automation?.grund]||'Nicht bestätigt',steht?'bad':'')+check('Nächste automatische Prüfung',next&&automation?.grund!=='automatik-aus'?'Geplanter Termin · Berliner Zeit':'Noch kein aktiver Termin bestätigt.',next&&automation?.grund!=='automatik-aus'?dateTime(next):'Nicht bestätigt')+wartet;
 }
 function problemList(){
  const p=sourceProblems(data.supply?.sources),gaps=customerGaps(data),row=item=>`<details class="problem"><summary><span><strong>${e(item.name)}</strong><small>${e(item.why)}</small></span>${tag(item.urgent?'Dringend':'Bald prüfen',item.urgent?'bad':'warn')}</summary><dl><dt>Seit</dt><dd>${item.since?e(dateTime(item.since)):'Nicht bekannt'}${item.repeats>1?` · ${item.repeats}-mal hintereinander`:''}</dd><dt>Zuletzt geliefert</dt><dd>${item.lastDelivery?e(dateTime(item.lastDelivery)):'Noch nie'}</dd><dt>Folge</dt><dd>${e(item.effect)}</dd><dt>Was tun</dt><dd>${e(item.todo)}</dd></dl></details>`;
  const more=p.items.slice(6),note=[p.watch?`${p.watch} weitere unter Beobachtung`:'',p.unknown?`${p.unknown} noch ohne Urteil, weil zu wenige Abrufe vorliegen`:''].filter(Boolean).join(' · ');
  const gapRow=g=>`<details class="problem"><summary><span><strong>${e(g.name)}</strong><small>${e([g.topics.length?`${g.topics.length} ${g.topics.length===1?'Thema':'Themen'} ohne geprüften Stand`:'',g.articles?`${g.articles} Artikel nicht ausgewertet`:''].filter(Boolean).join(' · ')||'Quellenstand noch offen')}</small></span></summary>${g.topics.length?`<ul>${g.topics.map(t=>`<li>${e(t)}</li>`).join('')}</ul>`:'<p>Es sind keine einzelnen Themen benannt.</p>'}</details>`;
  return `<section class="panel source-problems"><h2>${e(p.title)}</h2>${p.known?'':'<p class="sub">Bitte „Stand neu laden“ wählen.</p>'}${p.items.slice(0,6).map(row).join('')}${more.length?`<details class="problem-more"><summary>${more.length} weitere anzeigen</summary>${more.map(row).join('')}</details>`:''}${note?`<p class="quiet">${e(note)}</p>`:''}</section>${gaps.length?`<section class="panel source-problems customer-gaps"><h2>Das fehlt heute in den Briefings.</h2><p class="sub">Nur Sie sehen das. Kunden sehen nur den Stand.</p>${gaps.map(gapRow).join('')}</section>`:''}`;
 }
 function supplyOverview(){const run=latestSourceRun(data.supply?.history,data.now),problems=sourceProblems(data.supply?.sources),gaps=gapSummary(customerGaps(data));return `<div class="supply-overview"><button type="button" class="setting-row" data-setting="sources"><span><strong>${problems.known&&!problems.items.length?'Quellen & Versorgung':e(problems.title)}</strong><small>${run?e(run.label)+' · '+e(dateTime(run.finishedAt||run.startedAt)):'Quellenlauf starten oder den Stand prüfen'}</small></span>${icon}</button>${gaps?`<button type="button" class="setting-row" data-setting="sources" data-gaps><span><strong>${e(gaps.title)}</strong><small>${e(gaps.text)}</small></span>${icon}</button>`:''}</div>`;}

 function sourcesPage(){const s=sourceState,view=sourceRunView(s),summary=briefingSummary(data),source=data.supply?.sources,counts=source?.statusCounts,z=source?.zaehler,run=latestSourceRun(data.supply?.history,data.now);
  const numbers=[['Verarbeitet',s.verarbeitet],['Noch offen',s.planAusstehend],['Fehlgeschlagen',s.fehlgeschlagen]].filter(([,v])=>Number.isSafeInteger(v)&&v>=0);
  return `<button type="button" class="link back" data-action="settings">← Einstellungen</button>${title('Quellen & Versorgung.')}${problemList()}<section class="panel source-main"><div class="run-state" role="status" aria-live="polite"><h2>${e(view.title)}</h2><p class="sub">${e(view.text)}</p></div><div class="actions">${button('Quellenlauf jetzt starten','source-start',true,view.disabled||busy||sourceRefreshing||sourceReadError||data.readOnly)}${s.offen?button('Status prüfen','source-status',false,busy):''}</div>${sourceReadError?'<p class="error" role="alert">Der aktuelle Briefingstand konnte nicht geladen werden. Bitte „Stand neu laden“ wählen.</p>':''}${errorBox()}<p class="quiet last-run">${run?'Letzter Lauf: '+e(run.label)+' · '+e(dateTime(run.finishedAt||run.startedAt)):'Noch kein Quellenlauf bestätigt.'}</p>${preview?'<p class="quiet">Vorschau: Der Quellenlauf wird simuliert.</p>':''}${check('Heute bereit','Gespeichert und in der App verfügbar.',summary.ready+' von '+summary.total)}<button type="button" class="link" data-action="customers">Kundenbriefings prüfen →</button><details class="source-details"><summary>Details und Zeitplan</summary>${sourceFacts()}${numbers.length?`<div class="summary-line">${numbers.map(([label,v])=>`<span><strong>${v}</strong>${label}</span>`).join('')}</div>`:''}${!source||source.verfuegbar!==true?'<p class="sub">Der Quellenstand konnte noch nicht bestätigt werden.</p>':check('Quellenzugänge','Bestand aus der bestehenden Verwaltung.',Number.isFinite(z?.abrufwege)?String(z.abrufwege):'Nicht bestätigt')+check('Zugänge mit Störung','Konfigurationszustand der Abrufwege.',Number.isFinite(counts?.broken)&&Number.isFinite(counts?.degraded)?String(counts.broken+counts.degraded):'Nicht bestätigt')}${check('Braucht eine Prüfung','Fehlende oder fehlerhafte Inhalte.',String(summary.attention),summary.attention?'warn':'')}${check('Noch offen oder pausiert','Einrichtung und nicht bestätigte Nachweise.',String(summary.open+summary.paused))}<p>Nach dem Quellenlauf wird der Kundenstand neu gelesen. Briefingerstellung und inhaltliche Beurteilung bleiben eigene Schritte.</p><a class="link" href="/verwaltung/#/betrieb/quellen">Vollständigen Quellenbericht öffnen →</a><br><a class="link" href="/?admin-tools=1">Erweiterte Werkzeuge öffnen →</a></details><button type="button" class="link refresh-link" data-action="refresh">Stand neu laden</button></section>`;
 }

 function settingsPage(){if(setting==='sources')return sourcesPage();const labels={sources:'Quellen & Versorgung',budget:'Kosten',runs:'Letzte Abläufe'};
  if(setting){let body=`<button class="link back" type="button" data-action="settings">← Einstellungen</button>${title(labels[setting])}`;
   if(!settingData)body+='<p class="quiet">Stand wird geladen.</p>';
   else if(setting==='budget'){body+=kostenPanel(settingData);}
   else{const runs=settingData.processRuns||settingData.runs;body+=`<section class="panel">${Array.isArray(runs)&&runs.length?runs.slice(0,15).map(r=>check(r.process||r.type||'Verarbeitung',dateTime(r.startedAt||r.started_at),r.status||'Nicht bekannt')).join(''):'<p class="empty">Keine Laufbelege gelesen.</p>'}</section>`;}
   return body+errorBox();
  }
  return `${title('Einstellungen.')}<section class="panel">${Object.entries(labels).map(([key,label])=>`<button class="setting-row" type="button" data-setting="${key}"><span><strong>${label}</strong></span>${icon}</button>`).join('')}<details><summary>Weitere Werkzeuge</summary><a class="setting-link" href="/verwaltung/#/profile"><strong>Profilbestand</strong></a><a class="setting-link" href="/?admin-tools=1"><strong>Konten, Datenschutz und Diagnose</strong></a></details></section>`;
 }

 function render(){if(closed)return;root.dataset.preview=String(preview);root.dataset.banner=String(preview||Boolean(data?.readOnly));const navPage=['detail','profile','new'].includes(page)?'customers':page;
  root.innerHTML=`${preview?'<div class="demo">Vorschau · Fiktive Daten · Keine Änderung an echten Kunden</div>':data?.readOnly?'<div class="demo">Prüfvorschau · Änderungen an echten Kunden sind gesperrt</div>':''}<aside class="rail"><div class="rail-head"><a class="brand" href="/" aria-label="Helmut-App öffnen"><img class="brand-logo" src="./logo.svg" width="34" height="34" alt=""><div><strong>Helmut</strong><small>Verwaltung</small></div></a><button class="mobile-refresh" type="button" data-action="refresh" aria-label="Stand neu laden"${busy?' disabled':''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M20 10a8 8 0 1 0-2 8M20 4v6h-6"/></svg></button></div><nav class="nav" aria-label="Hauptnavigation">${[['overview','Übersicht'],['customers','Kunden'],['settings','Einstellungen']].map(([key,label])=>`<button type="button" data-nav="${key}"${navPage===key?' aria-current="page"':''}${busy?' disabled':''}>${label}</button>`).join('')}</nav><div class="rail-foot"><button type="button" class="link" data-action="refresh"${busy?' disabled':''}>Stand neu laden</button></div></aside><main id="content">${page==='access'?title(error,'')+'<a class="link" href="/">Zur Anmeldung →</a>':loading?title('Verwaltung wird geladen.','Konten und vorhandene Nachweise werden gelesen.'):!data?title('Der Stand konnte nicht geladen werden.')+errorBox()+button('Erneut laden','refresh'):page==='overview'?overview()+errorBox():page==='customers'?customers()+errorBox():page==='detail'?detailPage():page==='new'?newPage():page==='profile'?profilePage():settingsPage()}</main>`;
  if(data?.readOnly)root.querySelectorAll('[data-action="invite"],[data-action^="access-"],[data-action="activate"],form button[type="submit"]').forEach(b=>{b.disabled=true;});
  if(preview)root.querySelectorAll('a[href^="/"]').forEach(a=>{a.dataset.previewLink='true';});
 }
 async function work(fn,after){if(busy||locked)return;busy=true;error='';feedback='';render();try{const result=await fn();if(closed)return;dirty=false;await after(result);}catch(err){if(!closed)fail(err);}finally{busy=false;if(!closed){render();focus();}}}
 async function onClick(event){const legacy=event.target.closest('[data-preview-link]');if(legacy){event.preventDefault();error='Diese Funktion liegt in der bisherigen Verwaltung. Die private Vorschau ist nicht mit echten Kundendaten verbunden.';render();return;}
  const nav=event.target.closest('[data-nav]');if(nav){await go(nav.dataset.nav);return;}const row=event.target.closest('[data-customer]');if(row){await go('detail',row.dataset.customer);return;}const settingButton=event.target.closest('[data-setting]');if(settingButton){const stamp=++epoch;page='settings';setting=settingButton.dataset.setting;settingData=null;error='';render();if(setting==='sources'){focus();host.scrollTo(0,0);return;}try{const value=await api.settings(setting);if(closed||stamp!==epoch)return;settingData=value;}catch(err){if(closed||stamp!==epoch)return;fail(err);}render();focus();return;}
  const action=event.target.closest('[data-action]')?.dataset.action;if(!action)return;
  if(action==='refresh'){if(dirty&&!host.confirm('Ungespeicherte Angaben verwerfen und den Stand neu laden?'))return;dirty=false;invite=null;await reload();if(page==='detail'&&data)await go(customer()?'detail':'customers');}
  else if(action==='source-start'||action==='source-status'){try{if(action==='source-start')await api.sourceRun.start();else await api.sourceRun.status();}catch(err){fail(err);render();}}
  else if(action==='supply'){const el=root.querySelector('#supply');el.open=true;el.scrollIntoView();el.focus();}
  else if(action==='hide-invite'){invite=null;render();focus();}
  else if(action==='delete-customer'){
   const c=customer();
   if(page!=='detail'||!canDeleteCustomer(c)||!host.confirm(`Konto für ${c.name} (${c.email}) endgültig löschen? Der Zugang, die Sitzungen und die Zugangslinks werden entfernt.`))return;
   await work(async()=>{
    try{await api.deleteCustomer(c.userId);}
    catch(error){if(error.outcomeUnknown)deleteNeedsReload=true;throw error;}
   },()=>{
    data={...data,customers:data.customers.filter(entry=>entry.userId!==c.userId)};
    page='customers';id=null;detail=null;invite=null;created=false;query='';
    feedback='Nutzer gelöscht.';
   });
  }
  else if(action==='activate'){
   const c=customer(),prepared=isPreparedCustomer(c);
   const prompt=prepared
    ?'Sind Mandat und Quellenversorgung fachlich geprüft und die Freigaben erteilt? Aktivieren Sie die Versorgung für diesen Kunden.'
    :'Versorgung für diesen Kunden aktivieren? Das nächste Briefing entsteht im regulären Ablauf.';
   if(!host.confirm(prompt))return;
   await work(()=>api.activateProfile(c.politicianId),async()=>{created=false;await reload();detail=await api.profile(c.politicianId);});
  }
  else if(action==='invite'){const c=customer();if(!host.confirm((c.status==='eingeladen'?'Einladung an ':'Link zum Zurücksetzen des Passworts an ')+c.email+' senden?'))return;invite=null;created=false;await work(()=>api.invite(id),async value=>{invite=value;const refreshed=await api.load();data=refreshed;});}
  else if(action==='access-disable'||action==='access-enable'){const active=action==='access-enable',c=customer();if(!host.confirm(active?'Zugang für '+c.name+(isPreparedCustomer(c)?' freigeben? Die Einladung versenden Sie danach separat.':' wieder freigeben?'):'Zugang für '+c.name+' sperren? Anmeldung und App-Zugriff werden gesperrt. Die Briefingversorgung steuern Sie weiterhin über das Mandat.'))return;invite=null;created=false;await work(()=>api.setAccess(id,active),async user=>{data={...data,customers:data.customers.map(c=>c.userId===id?{...c,...user,userId:id}:c)};feedback=active?'Zugang freigegeben.':'Zugang gesperrt.';try{data=await api.load();}catch(err){if([401,403].includes(err?.status))throw err;error='Der Zugang wurde geändert. Der übrige Kundenstand konnte noch nicht geladen werden. Bitte laden Sie den Stand neu.';}});}
  else if(action==='new'){if(locked)return;accountDraft=emptyCustomer();await go('new');}
  else if(action==='check-created'){const target=partialId;if(!await reload()||page==='access'||data?.readOnly)return;if(data?.customers.some(c=>c.userId===target)){locked=false;partialId=null;await go('detail',target);}}
  else await go(action);
 }
 function onInput(event){
  if(event.target.id==='search'){query=event.target.value;root.querySelector('#customer-rows').innerHTML=rows();return;}
  const form=event.target.closest('form');if(!form)return;
  dirty=true;
  const draft=form.id==='new-customer'?accountDraft:profileDraft;
  if(!draft)return;
  const {name,value}=event.target;
  draft[name]=value;
  if(['state','parliamentType'].includes(name))syncDistrict(form,draft);
  if(['state','parliamentType','constituency'].includes(name))form.querySelector('[data-list-region]').innerHTML=listRegionField(draft);
 }
 async function onSubmit(event){const form=event.target.closest('form');if(!form)return;event.preventDefault();if(busy||locked)return;for(const input of form.querySelectorAll('input,textarea'))input.value=input.value.trim();if(!form.reportValidity())return;const values=Object.fromEntries(new FormData(form));
  const {topics,...fields}=values;fields.focusTopics=(topics||'').split(',').map(x=>x.trim()).filter(Boolean);if(fields.focusTopics.length>30||fields.focusTopics.some(t=>t.length>160)){error='Bitte höchstens 30 Schwerpunkte mit jeweils höchstens 160 Zeichen angeben.';render();return;}
  if(form.id==='new-customer'){accountDraft={...values};await work(()=>api.createCustomer(fields),async result=>{id=result.user.id;page='detail';created=true;invite=null;detail={profile:result.profile,validierung:result.validierung,bereitschaft:result.bereitschaft};accountDraft=emptyCustomer();data={...data,customers:[...data.customers,{...result.user,userId:id}]};if(Array.isArray(data.overview?.mandates))data={...data,overview:{...data.overview,mandates:[...data.overview.mandates,{...result.profile,validierung:result.validierung}]}};try{data=await api.load();}catch(err){if([401,403].includes(err?.status))throw err;error='Der Kunde wurde angelegt. Der aktuelle Kundenbestand konnte noch nicht geladen werden. Bitte den Stand neu laden.';}focus();host.scrollTo(0,0);});}
  else if(form.id==='profile-form'){await work(()=>api.saveProfile(customer().politicianId,fields),async result=>{detail=result;data=await api.load();profileDraft=null;page='detail';focus();});}
 }
 const beforeUnload=event=>{if(dirty||busy){event.preventDefault();event.returnValue='';}};
 root.addEventListener('click',onClick);root.addEventListener('input',onInput);root.addEventListener('change',onInput);root.addEventListener('submit',onSubmit);host.addEventListener('beforeunload',beforeUnload);
 render();api.sourceRun?.restore();const ready=reload();return {ready,dispose(){unsubscribeSource?.();closed=true;++epoch;clearPrivate();root.replaceChildren();root.removeEventListener('click',onClick);root.removeEventListener('input',onInput);root.removeEventListener('change',onInput);root.removeEventListener('submit',onSubmit);host.removeEventListener('beforeunload',beforeUnload);}};
}
