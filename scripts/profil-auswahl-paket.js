"use strict";
// Eine Datenquelle: dieselben Listen wie der bestehende Profil-Editor.
// Nur deklarierte JSON-Arrays lesen, niemals client.js ausfuehren.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
function profileChoiceModule() {
 const client = fs.readFileSync(path.join(root, 'client.js'), 'utf8');
 const names = ['profilePartyOptions', 'profileFactionOptions', 'federalStateOptions', 'committeeOptions'];
 const lists = Object.fromEntries(names.map(name => {
  const match = client.match(new RegExp('const '+name+' = (\\[[\\s\\S]*?\\]);'));
  if (!match) throw new Error('Profil-Auswahlliste fehlt: '+name);
  const values = JSON.parse(match[1]);
  if (!Array.isArray(values) || !values.length || values.some(v => typeof v !== 'string' || !v.trim())) throw new Error('Profil-Auswahlliste ungueltig: '+name);
  return [name, values];
 }));
 const districts = JSON.parse(fs.readFileSync(path.join(root, 'assets/profil-wahlkreise.json'), 'utf8')).constituencies;
 for (const level of ['Bundestag', 'Landtag']) for (const state of lists.federalStateOptions) {
  const values = districts?.[level]?.[state];
  if (!Array.isArray(values) || !values.length || values.some(v => typeof v !== 'string' || !v.trim())) throw new Error('Wahlkreisliste unvollstaendig: '+level+'/'+state);
 }
 // Bundestag: amtliche Namen, denn die Kurzliste der App kennt nicht jeden Ausschuss und „Europa“ oder
 // „Bauen und Wohnen“ sperren dort die Freigabe. Landtage: Kurzliste der App.
 const { STAENDIGE_AUSSCHUESSE } = require('../lib/helmut/quellenarchitektur/seeds/bundestag-ausschuesse');
 const { resolveBundestagsausschuss } = require('../lib/helmut/profile-readiness');
 const sorted = values => [...values].sort((a, b) => a.localeCompare(b, 'de'));
 const committees = { Bundestag: sorted(STAENDIGE_AUSSCHUESSE.map(a => a.name)), Landtag: sorted(lists.committeeOptions) };
 const aliases = Object.fromEntries(lists.committeeOptions.map(name => [name, resolveBundestagsausschuss(name)]).filter(([, r]) => r.ok).map(([name, r]) => [name, r.name]));
 return '// Generiert aus client.js, assets/profil-wahlkreise.json und der amtlichen Ausschussliste; nicht von Hand aendern.\n'
  + names.slice(0, 3).map(name => 'export const '+name+' = '+JSON.stringify(lists[name])+';\n').join('')
  + 'export const profileConstituencies = '+JSON.stringify(districts)+';\n'
  + 'export const profileCommittees = '+JSON.stringify(committees)+';\n'
  + 'export const committeeAliases = '+JSON.stringify(aliases)+';\n'
  // Gespeicherte Kurznamen bleiben stehen; derselbe Ausschuss erscheint dann nicht ein zweites Mal.
  + 'export function committeeChoices(level, current = []) {\n'
  + ' const known = level === "Bundestag" ? current.map(name => committeeAliases[name]) : [];\n'
  + ' return [...new Set([...current, ...(profileCommittees[level] || []).filter(name => !known.includes(name))])];\n}\n'
  + 'export const listConstituency = "Kein Wahlkreis (Landesliste)";\n'
  + 'export function constituencyChoices(level, state, current = "") {\n'
  + ' return [...new Set([current, ...(profileConstituencies[level]?.[state] || []), listConstituency].filter(Boolean))];\n}\n';
}
if (require.main === module) fs.writeFileSync(path.join(root, 'verwaltung/einfach/profil-auswahl.mjs'), profileChoiceModule());
module.exports = { profileChoiceModule };
