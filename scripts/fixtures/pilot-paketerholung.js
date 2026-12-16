"use strict";

const { isDeepStrictEqual } = require("node:util");
const { writeFileSync } = require("node:fs");

function sichereAnsichten(html, zeitMs) {
  const pfad = process.env.HELMUT_QUELLEN_PRUEFBERICHT;
  if (!pfad) return;
  const zeit = new Date(zeitMs).toISOString();
  const teile = [["Lage", html.lage], ["Radar", html.radar], ["Morgenbriefing", html.briefing], ["Büro", html.buero]];
  writeFileSync(`${pfad}.ansichten-${zeit.replaceAll(":", "-")}.html`, `<!doctype html><html lang="de"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'"><title>Synthetische Kundenansichten</title>
<main><h1>Synthetische Kundenansichten</h1><p>${new Date(zeitMs).toLocaleString("de-DE", { timeZone: "Europe/Berlin" })} Uhr Berliner Zeit</p>
${teile.map(([name, text]) => `<section><h2>${name}</h2>${text}</section>`).join("\n")}</main></html>`, { flag: "wx", mode: 0o600 });
}

function pruefeTag(bericht, ersterTag, original) {
  const alle = bericht.kundenausgaben.map(a => a.kundenstart);
  const [vormittag, nachmittag] = alle;
  const plenum = bericht.quellen.find(q => q.quelle === "bt-termine-plenum");
  const morgenluecken = ersterTag ? ["Plenartagesordnungen (Bund Basis)"] : [];
  const vollstaendigGelesen = a => a?.gebunden && a.vollstaendig && !a.briefing.sichtbareQuellenluecke
    && a.briefing.informationsluecken.length === 0;
  const frist = Date.parse(`${bericht.tag}T06:30:00Z`);
  const tagesauftrag = a => a.briefing.sichtbarerFachinhalt && a.briefing.art === "bevorstehender-schritt"
    && a.briefing.original === original && a.briefing.belegSichtbar && a.briefing.mandatsbezugSichtbar
    && a.briefing.prioritaeten >= 1 && a.briefing.prioritaeten <= 3;
  return {
    morgenBis0730: vormittag?.gebunden && vormittag.vollstaendig === !ersterTag
      && Date.parse(vormittag.gelesenAm) === frist
      && vormittag.briefing.sichtbareQuellenluecke === ersterTag
      && (!ersterTag || vormittag.briefing.lueckenSichtbar)
      && isDeepStrictEqual(vormittag.briefing.informationsluecken, morgenluecken),
    gleicheFaelligkeit: Boolean(plenum?.belegHash && plenum.urspruenglichFaelligAm === `${bericht.tag}T00:00:00.000Z`
      && plenum.abruf === "terminstand" && plenum.verspaetet === ersterTag
      && (ersterTag ? Date.parse(plenum.direktabrufBestaetigtAm) > frist : Date.parse(plenum.direktabrufBestaetigtAm) < frist)),
    erholungImKundenstart: alle.slice(1).every(vollstaendigGelesen)
      && (!ersterTag || Date.parse(nachmittag.paketErzeugtAm) > Date.parse(vormittag.paketErzeugtAm)),
    erholungVeröffentlicht: bericht.ausgaben.some(a => a.slot === "morgenlage" && Date.parse(a.generated_at) >= Date.parse(nachmittag.paketErzeugtAm)),
    fachlichBelegtePrioritaet: alle.every(tagesauftrag),
    gerenderteKundenansichten: alle.length === 4 && alle.every(a => a.lage.absaetze === 2 && a.lage.sichtbareVorgaenge
      && a.radar.sichtbaresAusschussoriginal && a.buero.quellengebunden && a.buero.sichtbareThemen === a.buero.themen
      && a.buero.sichtbarerLeerzustand === (a.buero.themen === 0)),
    identischerPaketbeleg: bericht.kundenausgaben.every(a => a.paketHash === a.kundenstart?.paketHash),
    keineNeueEingangsstörung: bericht.eingangsfehler.length === 0,
    providergrenzen: bericht.originalReservierungen <= 16 && bericht.planluecken === 0
      && bericht.httpAnfragen.modell === bericht.budgettage.find(b => b.tag === bericht.tag)?.aufrufe
  };
}

module.exports = { sichereAnsichten, pruefeTag };
