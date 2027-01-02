import { profileInventoryNotice } from '../model.mjs';
export const validId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,119}$/i.test(id);
// Enger als validId: Nur Kennungen, die der Server beim Löschen nicht umschreibt.
export const mandateId = id => typeof id === 'string' && id.length <= 120 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id);
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const berlinDay = (now = new Date()) => new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
export const dateTime = value => value && Number.isFinite(new Date(value).getTime()) ? new Intl.DateTimeFormat('de-DE',{timeZone:'Europe/Berlin',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(value)) : 'Nicht bekannt';
// Wortlaut des Servers für die fehlende Mindestangabe; er wird verglichen, nie angezeigt.
export const topicGap='mind. ein Schwerpunkt oder Ausschuss';
export const plainMissing=label=>label===topicGap?'ein Thema oder ein Ausschuss':label;
const state = (key,label,tone,title,reason) => ({key,label,tone,title,reason});
export function profileFor(data, customer) {
  if (profileInventoryNotice(data.overview) || !Array.isArray(data.overview?.mandates)) return null;
  const id = customer.politicianId;
  if (!validId(id) || data.customers.filter(c=>c.politicianId===id).length!==1) return null;
  const rows=data.overview.mandates.filter(p=>p.id===id);
  return rows.length===1?rows[0]:null;
}
export function customerState(data, customer) {
  if(!Array.isArray(data.overview?.mandates)||profileInventoryNotice(data.overview))return state('unknown','Noch nicht geprüft','','Die Kundendaten konnten nicht vollständig gelesen werden.','Bitte „Stand neu laden“ wählen.');
  const profile=profileFor(data,customer);
  if (!profile) return state('setup','Angaben fehlen','warn','Zu diesem Kunden fehlen noch Angaben.','Öffnen Sie „Angaben bearbeiten“ und prüfen Sie jedes Feld.');
  const missing=profile.validierung?.fehlendePflichtfelder;
  if(profile.profileActive===false&&Array.isArray(missing)&&missing.length===1&&missing[0]===topicGap) return state('paused','Thema fehlt','','Es fehlt noch ein Thema oder ein Ausschuss.','Ohne diese Angabe starten keine Briefings.'+(isPreparedCustomer(customer)?'':' Der Kunde kann sie auch selbst in der App eintragen.'));
  if (Array.isArray(missing)&&missing.length) return state('setup','Angaben fehlen','warn','Es fehlen noch Angaben.',missing.map(plainMissing).join(', '));
  if (profile.profileActive===false) return state('paused',isPreparedCustomer(customer)?'Noch nicht gestartet':'Briefings pausiert','','Es entstehen keine neuen Briefings.','Sie entstehen erst, wenn Sie „Briefings starten“ wählen.');
  if (profile.profileActive!==true) return state('unknown','Noch nicht geprüft','','Der aktuelle Stand ist offen.','Ob Briefings laufen, konnte nicht bestätigt werden.');
  const result=data.results?.[profile.id];
  if(data.resultDay!==berlinDay(data.now)||!result) return state('unknown','Noch nicht geprüft','','Der heutige Stand ist noch offen.','Ob das heutige Briefing da ist, wurde noch nicht vollständig geprüft.');
  const b=result.positionen?.briefing,q=result.positionen?.zustellung,l=result.positionen?.lage;
  if(!b||!q||!l) return state('unknown','Noch nicht geprüft','','Die Prüfung ist noch offen.','Ein Teil der Prüfung fehlt noch.');
  if(b.ursache==='fehler') return state('problem','Briefing fehlgeschlagen','bad','Das heutige Briefing konnte nicht erstellt werden.','Beim Erstellen am Morgen gab es einen Fehler. Mehr steht unter „Briefingdetails“.');
  if(b.ursache) return state('problem',b.ursache==='fehlt'?'Briefing fehlt':'Briefing prüfen','bad',b.ursache==='fehlt'?'Das heutige Briefing fehlt.':'Das heutige Briefing ist noch nicht vollständig.',b.ursache==='fehlt'?'Für heute wurde kein Briefing gefunden. Der Grund ist noch nicht bekannt.':'Es hat noch nicht alle Prüfungen bestanden.');
  if(q.ursache||l.ursache) return state('problem','Ausgabe prüfen','warn','Die heutige Ausgabe ist noch nicht vollständig.',q.ursache?'Es fehlt die Bestätigung, dass das Briefing in der App steht.':'Die Lage ist noch nicht vollständig.');
  if([b,q,l].every(p=>p.stufe===3)) return state('current','Heute in der App','','Das heutige Briefing ist in der App.','Ob der Inhalt gut ist, prüft diese Anzeige nicht. Bitte lesen Sie es selbst.');
  return state('unknown','Noch nicht geprüft','','Die Prüfung ist noch offen.','Für heute ist noch nicht alles bestätigt.');
}
export function resultRows(result) {
  const labels={briefing:'Briefing',lage:'Lage',zustellung:'In der App bereitgestellt'};
  return Object.entries(labels).map(([key,label])=>{
    const p=result?.positionen?.[key];
    if(!p)return {label,value:'Nicht geprüft',text:'Für heute wurde noch nichts geprüft.',tone:''};
    const words={fehlt:'Fehlt',leer:'Ohne Inhalt',fehler:'Fehlgeschlagen',wiederholung:'Wiederholung',unvollstaendig:'Unvollständig','nicht-zugestellt':'Nicht bestätigt'};
    const details={fehlt:'Für heute wurde nichts gefunden.',leer:'Der gespeicherte Eintrag enthält noch keinen vollständigen Inhalt.',fehler:'Die Verarbeitung wurde mit einem Fehler beendet.',wiederholung:'Die Ausgabe wiederholt Inhalte zwischen Ansichten.',unvollstaendig:'Die vorhandenen Prüfungen sind noch nicht vollständig bestanden.','nicht-zugestellt':'Die Bestätigung aus der App fehlt.'};
    return {label,value:p.ursache?(words[p.ursache]||'Prüfen'):p.stufe===3?'Vorhanden':'Nicht geprüft',tone:p.ursache?'warn':'',text:p.hinweis==='ruhiger-tag'?'Ruhiger Tag · kein neuer Tagesanlass':details[p.ursache]||'Technisch vorhanden. Der Inhalt wurde nicht beurteilt.'};
  });
}

export const isPreparedCustomer = c => c?.role === 'abgeordneter' && c.active === false && c.status === 'eingeladen';

export function profileActivationState(detail) {
  const profile = detail?.profile;
  const validation = detail?.validierung;
  const readiness = detail?.bereitschaft;
  if (!profile || !Array.isArray(validation?.fehlendePflichtfelder)
    || !Array.isArray(validation.budgetProbleme) || typeof readiness?.zutreffend !== 'boolean') return 'unknown';
  if (!(profile.parliamentType === 'Bundestag'
    || (profile.parliamentType === 'Landtag' && ['Berlin','Brandenburg'].includes(profile.state)))) return 'unsupported';
  if (readiness.zutreffend !== (profile.parliamentType === 'Bundestag')
    || (readiness.zutreffend && typeof readiness.bereit !== 'boolean')) return 'unknown';
  if (validation.fehlendePflichtfelder.length || validation.budgetProbleme.length
    || (readiness.zutreffend && !readiness.bereit)) return 'incomplete';
  return 'ready';
}

// Zugang wird aus dem Kontostand gelesen; ein aktiver Zugang ist kein Briefingnachweis.
export function accessState(customer) {
  const c=customer||{},known=['aktiv','testphase','pausiert','eingeladen'];
  if(isPreparedCustomer(c))return {key:'prepared',label:'Noch nicht freigegeben',tone:'warn',detail:'Der Kunde kann sich noch nicht anmelden.'};
  if(c.active===false||['deaktiviert','gekuendigt'].includes(c.status))return {key:'blocked',label:'Zugang gesperrt',tone:'warn',detail:'Der Kunde kann Helmut derzeit nicht öffnen.'};
  if(c.active!==true||!known.includes(c.status))return {key:'unknown',label:'Zugang noch offen',tone:'',detail:'Der aktuelle Kontostand ist noch nicht bestätigt.'};
  if(c.status==='eingeladen')return {key:'invited',label:'Passwort offen',tone:'warn',detail:'Der Kunde hat sein Passwort noch nicht festgelegt.'};
  return {key:'active',label:'Zugang aktiv',tone:'',detail:c.lastLoginAt&&Number.isFinite(Date.parse(c.lastLoginAt))?'Zuletzt angemeldet: '+dateTime(c.lastLoginAt):'Noch keine Anmeldung bestätigt.'};
}
export const canManageAccess=c=>c?.role==='abgeordneter'&&typeof c.active==='boolean'&&['aktiv','testphase','pausiert','eingeladen'].includes(c.status);

// Antworten der Löschroute, die noch keine fertige Löschung sind. Dieselben Fälle wie privacyDeleteStatus in client.js.
export const deletionUnknown='Ob die Löschung geklappt hat, ist noch nicht bestätigt. Sie kann trotzdem gewirkt haben. Bitte setzen Sie die Löschung in einer Minute fort.';
export function deletionStatus(result) {
  const open=text=>({state:'open',text});
  switch(result?.loeschstatus) {
    case 'wartet-auf-mandatsarbeit': return open('Der Kunde ist gesperrt. Laufende Arbeit muss erst enden. Bitte setzen Sie die Löschung in einigen Minuten fort.');
    // Diese drei Antworten kommen, bevor der Server die Sperre schreibt.
    case 'quellenbesitz-unklar':
    case 'quellenherkunft-der-ablagen-offen':
    case 'geteilte-analysen-der-quellen-offen': return open('Der Kunde ist noch nicht gelöscht. Ob er schon gesperrt ist, steht nicht fest. Gemeinsam genutzte Quellen müssen erst geklärt werden. Bitte geben Sie das an die Technik.');
    case 'mandatsloeschung-nicht-freigegeben': return {state:'none',text:'Die vollständige Löschung ist hier noch nicht freigeschaltet. Dieser Versuch hat nichts gelöscht.'};
    case 'gesperrt-bitte-erneut':
    case 'mandatsdaten-verblieben':
    case 'teilweise': return open('Der Kunde ist gesperrt, aber noch nicht vollständig gelöscht. Bitte setzen Sie die Löschung in einer Minute fort.');
    case 'loeschung-unbestaetigt': return open(deletionUnknown);
    default: return open(result?.ok===false?'Die Löschung ist nicht abgeschlossen. Es können noch Daten vorhanden sein. Bitte setzen Sie sie in einer Minute fort. Bleibt es dabei, geben Sie es an die Technik.':deletionUnknown);
  }
}
