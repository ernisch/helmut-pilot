"use strict";

const { isDeepStrictEqual } = require("node:util");
const { writeFileSync } = require("node:fs");
const tagesbetrieb = require("../../lib/helmut/quellen-tagesbetrieb");

const informationsbereiche = Object.freeze([
  "Parlamentsmeldungen (Bund Basis)",
  "Mitteilungen der Bundesregierung (Bund Basis)",
  "Bundespolitische Berichterstattung (Bund Basis)",
  "Parlamentarische Vorgänge und Drucksachen (Bund Basis)",
  "Plenartagesordnungen (Bund Basis)",
  "Sitzungskalender (Bund Basis)",
  "Zuständige Ausschüsse (Ausschuss für Wirtschaft und Energie)",
  "Fachberichterstattung (Ausschuss für Wirtschaft und Energie)",
  "Ausschusstagesordnungen (Ausschuss für Wirtschaft und Energie)",
  "Mitteilungen der zuständigen Ministerien (Arbeit und Soziales)",
  "Zuständige Ausschüsse (Arbeit und Soziales)",
  "Fachbezogene Parlamentsvorgänge (Arbeit und Soziales)",
  "Fachberichterstattung (Arbeit und Soziales)",
  "Ausschusstagesordnungen (Arbeit und Soziales)",
  "Zuständige Ausschüsse (Ausschuss für Digitales und Staatsmodernisierung)",
  "Fachberichterstattung (Ausschuss für Digitales und Staatsmodernisierung)",
  "Ausschusstagesordnungen (Ausschuss für Digitales und Staatsmodernisierung)"
]);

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

function pruefeTag(bericht, ersterTag, original, { lageTeilstand = false } = {}) {
  const alle = bericht.kundenausgaben.map(a => a.kundenstart);
  const [vormittag, nachmittag] = alle;
  const plenum = bericht.quellen.find(q => q.quelle === "bt-termine-plenum");
  const morgenluecken = ersterTag ? ["Plenartagesordnungen (Bund Basis)"] : [];
  const versorgung = (a, zustand) => a.briefing.versorgung?.version === 1 && a.briefing.versorgung.zustand === zustand;
  const vollstaendigGelesen = a => a?.gebunden && a.vollstaendig && !a.briefing.quellenluecke && a.briefing.nurStandSichtbar
    && versorgung(a, "kein-bekannter-rueckstand") && a.briefing.informationsluecken.length === 0;
  const lageTeilstandGelesen = a => a?.gebunden && a.paket === "teilweise" && !a.vollstaendig
    && isDeepStrictEqual(a.fehler, ["lage-teilstand"]) && !a.briefing.quellenluecke && a.briefing.nurStandSichtbar
    && versorgung(a, "kein-bekannter-rueckstand") && a.briefing.informationsluecken.length === 0;
  const tagesstand = lageTeilstand ? lageTeilstandGelesen : vollstaendigGelesen;
  const tagesbeginn = tagesbetrieb.betriebstag(Date.parse(`${bericht.tag}T12:00:00Z`)).startMs;
  const frist = tagesbetrieb.zeiten(tagesbeginn).frist;
  // Der gemeinsame UTC-Plan enthält Sommer- und Winteraufrufe.
  // Nur Aufrufe außerhalb des Berliner Fensters haben keine Ausgabepflicht.
  const lage = bericht.laeufe.filter(lauf => lauf.lage && lauf.grund !== "kein-berliner-ausgabefenster");
  const morgen = bericht.laeufe.filter(lauf => lauf.morgenversorgung);
  const uhrzeiten = laeufe => laeufe.map(lauf =>
    new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", timeStyle: "short" })
      .format(new Date(`${bericht.tag}T${lauf.slot}:00Z`)));
  const tagesauftrag = a => a.briefing.sichtbarerFachinhalt && a.briefing.art === "bevorstehender-schritt"
    && a.briefing.original === original && a.briefing.belegSichtbar && a.briefing.mandatsbezugSichtbar
    && a.briefing.prioritaeten >= 1 && a.briefing.prioritaeten <= 3;
  return {
    regulaereMorgenslots: isDeepStrictEqual(uhrzeiten(lage), ["06:45", "06:55"])
      && lage.every(lauf => lauf.laufquittung && lauf.lage.gespeichert === 1)
      && isDeepStrictEqual(uhrzeiten(morgen), ["07:10", "07:20"])
      && morgen.every(({ laufquittung, morgenversorgung, morgenergebnisse }) => laufquittung && morgenversorgung.ausgabeAbgeschlossen
        && morgenversorgung.quittungen === 1 && morgenversorgung.fehlgeschlagen === 0
        && morgenergebnisse.length === 1 && morgenergebnisse[0].paketBeleg?.verifiziert),
    morgenBis0730: vormittag?.gebunden && vormittag.vollstaendig === (!ersterTag && !lageTeilstand)
      && Date.parse(vormittag.gelesenAm) === frist && Date.parse(vormittag.paketErzeugtAm) <= frist
      && (ersterTag ? versorgung(vormittag, "offen") && vormittag.briefing.quellenluecke
        && vormittag.briefing.nurStandSichtbar && isDeepStrictEqual(vormittag.fehler, ["quellenversorgung-unvollstaendig"])
        : tagesstand(vormittag))
      && isDeepStrictEqual(vormittag.briefing.informationsluecken, morgenluecken),
    gleicheFaelligkeit: Boolean(plenum?.belegHash && plenum.urspruenglichFaelligAm === `${bericht.tag}T00:00:00.000Z`
      && plenum.abruf === "terminstand" && plenum.verspaetet === ersterTag
      && (ersterTag ? Date.parse(plenum.direktabrufBestaetigtAm) > frist : Date.parse(plenum.direktabrufBestaetigtAm) < frist)),
    ...(lageTeilstand ? { quittierterLageTeilstandBisTagesende: alle.slice(1).every(lageTeilstandGelesen) }
      : { erholungImKundenstart: alle.slice(1).every(vollstaendigGelesen)
        && (!ersterTag || Date.parse(nachmittag.paketErzeugtAm) > Date.parse(vormittag.paketErzeugtAm)) }),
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

module.exports = { informationsbereiche, sichereAnsichten, pruefeTag };
