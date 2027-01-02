import { customerState, profileFor } from './model.mjs';
export function briefingSummary(data) {
 const rows=data.customers.map(c=>({customer:c,profile:profileFor(data,c),state:customerState(data,c)}));
 return {ready:rows.filter(r=>r.state.key==='current').length,
  attention:rows.filter(r=>r.state.key==='problem').length,
  open:rows.filter(r=>['unknown','setup'].includes(r.state.key)).length,
  paused:rows.filter(r=>r.state.key==='paused').length,total:rows.length};
}
export function latestSourceRun(history,now=new Date()) {
 const rows=history?.processRuns;
 if(!Array.isArray(rows))return null;
 const row=rows.filter(r=>r?.process==='warteschlange-crawl'&&Number.isFinite(Date.parse(r.startedAt)))
  .sort((a,b)=>Date.parse(b.startedAt)-Date.parse(a.startedAt))[0];
 if(!row)return null;
 const ended=Number.isFinite(Date.parse(row.finishedAt)),elapsed=+new Date(now)-Date.parse(row.startedAt);
 const label=row.status==='running'?(elapsed>=0&&elapsed<300000?'Läuft':'Abschluss offen')
  :ended&&row.status==='success'?'Abgeschlossen':ended&&['partial','failed','timeout'].includes(row.status)?'Mit offenen Aufgaben':'Nicht bestätigt';
 return {...row,label};
}
// Ein unklarer Stand ist während eines Laufs normal. Erst ohne neuen Start seit über einer Stunde steht der Abruf.
export function sourceStandstill(automation,run,now=new Date()) {
 return run&&['automatik-unbekannt','automatik-startfehler'].includes(automation?.grund)
  &&new Date(now)-Date.parse(run.startedAt)>3600000?run.startedAt:null;
}
// Ausschließlich den vom Server gelieferten täglichen UTC-Zeitplan auswerten.
// Ein geplanter Prüftermin ist keine Zusage, dass ein Lauf zugelassen wird.
export function nextSourceCheck(history,now=new Date()) {
 if(!Array.isArray(history?.zeitplan))return null;
 const entries=history.zeitplan.filter(e=>/^\/api\/cron\/crawl(?:\?arbeitsfenster=1)?$/.test(e.path||''));
 const times=[];
 for(const entry of entries){
  const [minutes,hours,...rest]=String(entry.schedule||'').trim().split(/\s+/);
  if(rest.join(' ')!=='* * *'||!/^\d+(?:,\d+)*$/.test(minutes)||!/^\d+(?:,\d+)*$/.test(hours))return null;
  const ms=minutes.split(',').map(Number),hs=hours.split(',').map(Number);
  if(ms.some(m=>m>59)||hs.some(h=>h>23))return null;
  for(let day=0;day<2;day++)for(const hour of hs)for(const minute of ms){
   const d=new Date(now);d.setUTCDate(d.getUTCDate()+day);d.setUTCHours(hour,minute,0,0);if(d>new Date(now))times.push(d);
  }
 }
 return times.length?new Date(Math.min(...times)).toISOString():null;
}
const reasons={
 'arbeitsfenster-aus':'Die Quellenarbeit ist ausgeschaltet.',
 'arbeitsfenster-vorflug-nicht-bereit':'Die Verarbeitung ist noch nicht bereit. Bitte den Stand erneut prüfen.',
 'arbeitsfenster-belegt-oder-unbekannt':'Ein anderer Lauf ist aktiv oder sein Abschluss ist noch offen.',
 'fensterkontingent-erschoepft':'Das Tageskontingent für Quellenläufe ist ausgeschöpft.',
 'sekundenkontingent-erschoepft':'Die verfügbare Verarbeitungszeit für heute ist ausgeschöpft.',
 'arbeitslimit-tagesgrenze':'Das Tageskontingent ist ausgeschöpft oder dieser Auftrag wurde bereits verwendet.',
 'adminauftrag-bereits-verbraucht':'Dieser Auftrag wurde bereits gestartet. Bitte seinen Status prüfen.',
 'arbeitslimit-nicht-pruefbar':'Das verfügbare Kontingent konnte nicht geprüft werden.',
 'arbeitslimits-ungueltig':'Die Kontingente müssen in den bisherigen Werkzeugen geprüft werden.',
 'adminauftrag-ungueltig-oder-abgelaufen':'Der Auftrag ist abgelaufen oder konnte nicht bestätigt werden.',
 'adminauftrag-tagesende':'Für einen weiteren Lauf bleibt heute nicht mehr genug Zeit.'
};
export function sourceRunView(state={}) {
 const states={bereit:['Quellen bei Bedarf neu einlesen.','Der Lauf nutzt die vorhandenen Tageskontingente.'],
  prueft:['Start wird geprüft …','Der Quellenlauf kann bis zu fünf Minuten dauern.'],
  laeuft:['Quellen werden verarbeitet …','Sie können die Verwaltung weiter benutzen. Der Laufstatus bleibt beim Neuladen erhalten.'],
  abgeschlossen:['Quellenlauf abgeschlossen.','Der Briefingstand der Kunden wird anschließend neu geprüft.'],
  teilweise:['Quellenlauf mit offenen Aufgaben beendet.','Prüfen Sie den Kundenstand und bei Bedarf den Quellenbericht.'],
  gesperrt:['Quellenlauf kann gerade nicht starten.','Bitte den Quellenstand prüfen.'],
  unbekannt:['Der Abschluss ist noch offen.','Prüfen Sie den Status. Der Lauf wird nicht automatisch erneut gestartet.'],
  fehler:['Der Start wurde nicht bestätigt.','Bitte den Stand neu laden und erneut prüfen.']};
 const [title,text]=states[state.zustand]||states.unbekannt;
 return {title,text:reasons[state.grund]||text,disabled:Boolean(state.busy||state.offen||['fensterkontingent-erschoepft','sekundenkontingent-erschoepft'].includes(state.grund))};
}

// Fehlerliste der Quellen: nur Befunde aus der Laufhistorie (source-failure.js), nie eigene Urteile.
// Fehlt der Befund, heisst es „nicht bestaetigt“ und nie „alles in Ordnung“.
const WARUM={
 'http-429':'Der Anbieter begrenzt unsere Abrufe.','http-4xx':'Der Anbieter weist unseren Abruf ab.','http-5xx':'Beim Anbieter gibt es einen Serverfehler.',
 timeout:'Die Quelle antwortet zu langsam.',laufzeit:'Die Quelle antwortet zu langsam.',parse:'Der Aufbau der Seite hat sich vermutlich geändert.','empty-feed':'Die Quelle antwortet, enthält aber nichts.',
 dns:'Die Adresse der Quelle ist nicht erreichbar.',connection:'Die Verbindung bricht ab.',tls:'Die sichere Verbindung klappt nicht.','response-too-large':'Die Antwort ist zu groß.',
 'circuit-open':'Helmut hat die Abrufe zum Schutz angehalten.','provider-limit':'Helmut hat die Abrufe wegen einer Obergrenze verschoben.'};
const TUN={
 blockiert:'Abrufe verringern oder den Anbieter um Zugang bitten.',langsam:'Nächsten Lauf abwarten. Bleibt es dabei, die Wartezeit prüfen.',parserfehler:'Das Auslesen dieser Seite anpassen.',
 abruffehler:'Adresse der Quelle öffnen und prüfen.',nie_erfolgreich:'Einrichtung prüfen. Diese Quelle hat noch nie geliefert.',gedrosselt:'Obergrenze für die Abrufe prüfen.',
 instabil:'Beobachten. Bei weiteren Ausfällen Ersatz suchen.',leer:'Prüfen, ob die Quelle noch gepflegt wird.',veraltet:'Prüfen, ob die Quelle umgezogen ist.'};
const FOLGE={paket_ohne_funktionierenden_weg:'Dieser Bereich hat gerade keine andere Quelle.',paket_teilweise_geschwaecht:'Es gibt keinen Ersatz für diese Quelle.',
 einzelne_quelle_gestoert_alternativen_vorhanden:'Andere Quellen decken den Bereich weiter ab.',keine:'Keine Auswirkung auf Kunden.',kein_paket:'Keine Auswirkung auf Kunden.'};
export function sourceProblems(sources) {
 const s=sources?.stoerungen;
 if(sources?.verfuegbar!==true||s?.verfuegbar!==true||!Array.isArray(s.handlungsbedarf))
  return {known:false,title:'Der Stand der Quellen ist nicht bestätigt.',items:[],unknown:0,watch:0};
 const items=s.handlungsbedarf.map(b=>({name:b.name||b.quelle||'Quelle ohne Namen',urgent:b.stufe==='akut',since:b.problemSeit||null,
  repeats:Number.isSafeInteger(b.wiederholungen)?b.wiederholungen:0,lastDelivery:b.letzteLieferung||null,
  why:WARUM[b.ursache]||(b.klasse==='leer'?'Die Quelle antwortet, liefert aber nichts Neues.':b.klasse==='veraltet'?'Seit Langem kam nichts Neues.':'Der Grund ist noch nicht klar.'),
  effect:FOLGE[b.wirkung?.art]||'Die Auswirkung ist noch nicht klar.',todo:TUN[b.klasse]||'Quelle prüfen.'}))
  .sort((a,b)=>Number(b.urgent)-Number(a.urgent));
 const count=n=>Number.isSafeInteger(n)&&n>0?n:0;
 return {known:true,items,unknown:count(s.zaehler?.unbekannt),watch:count(s.stufen?.beobachten),
  title:items.length===1?'1 Quelle braucht Sie.':items.length?`${items.length} Quellen brauchen Sie.`:'Keine Quelle braucht Sie gerade.'};
}
// Was heute in den Briefings fehlt. Der Kunde sieht davon nichts; hier steht es mit Kundennamen.
export function customerGaps(data) {
 return data.customers.flatMap(c=>{
  const profile=profileFor(data,c),v=profile&&profile.profileActive===true?data.results?.[profile.id]?.versorgung:null;
  if(!v)return [];
  const topics=Array.isArray(v.themen)?v.themen:[],articles=Number.isSafeInteger(v.artikel)&&v.artikel>0?v.artikel:0;
  const open=['offen','unbekannt'].includes(v.zustand);
  return topics.length||articles||open?[{id:c.userId,name:c.name,topics,articles}]:[];
 });
}
// Dieselben Luecken als eine Zeile fuer die Startseite. Ohne benannte Luecke heisst es „offen“, nie „fehlt“.
export function gapSummary(gaps) {
 if(!gaps.length)return null;
 const missing=gaps.filter(g=>g.topics.length||g.articles),list=missing.length?missing:gaps,n=list.length;
 const names=list.slice(0,3).map(g=>g.name).join(', ')+(n>3?` und ${n-3} weitere`:'');
 return {title:missing.length?`${n===1?'Einem Kunden':n+' Kunden'} fehlt heute etwas im Briefing.`:`Bei ${n===1?'einem Kunden':n+' Kunden'} ist der Quellenstand noch offen.`,text:names};
}
