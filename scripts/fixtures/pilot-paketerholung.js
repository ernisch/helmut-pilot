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

// Synthetische Vorlage vom September. Der Bundestag überweist sie am 10.12. an einen Ausschuss des
// Mandats, DIP nennt das ab dem 11.12. Ihr Dokumentdatum bleibt alt, an beiden Tagen steht sie in DIP.
const ueberwiesen = Object.freeze({
  titel: "Pflegende Angehörige im Arbeitsrecht besser absichern", nummer: "21/8801", dokumentId: "880100", vorgangId: "880200",
  datum: "2026-09-15", ueberwiesenAm: "2026-12-10", inDipAb: "2026-12-11", ausschuss: "Ausschuss für Arbeit und Soziales",
  url: "https://dserver.bundestag.de/btd/21/088/2108801.pdf",
  forderung: "Die Bundesregierung wird aufgefordert, pflegende Angehörige im Arbeitsrecht besser abzusichern.",
  datumSichtbar: "15.09.2026",
  satz: "Laut Bundestag wurde die Vorlage am 10.12.2026 an den Ausschuss für Arbeit und Soziales überwiesen."
});
const dipListe = documents => ({ type: "application/json", body: JSON.stringify({ numFound: documents.length, documents, cursor: "" }) });

// Die DIP-Antworten zu dieser Vorlage, sonst null.
function dipUeberweisung(url, tag) {
  const u = ueberwiesen, aktualisiert = `${u.inDipAb}T00:10:00+01:00`, pfad = url.pathname.replace("/api/v1", "");
  const fundstelle = { id: u.dokumentId, dokumentart: "Drucksache", dokumentnummer: u.nummer, herausgeber: "BT", datum: u.datum, pdf_url: u.url };
  const drucksache = { id: Number(u.dokumentId), titel: u.titel, drucksachetyp: "Antrag", dokumentart: "Drucksache", datum: u.datum,
    wahlperiode: 21, dokumentnummer: u.nummer, herausgeber: "BT", aktualisiert, urheber: [{ titel: "Fraktion Beispiel", einbringer: true }],
    ressort: [], vorgangsbezug: [{ id: u.vorgangId, titel: u.titel, vorgangstyp: "Antrag" }], fundstelle };
  if (pfad === "/vorgangsposition" && !url.searchParams.has("f.vorgang")) return dipListe(tag < u.inDipAb ? [] : [{
    id: "880300", vorgangsposition: "Überweisung", zuordnung: "BT", gang: true, datum: u.ueberwiesenAm, vorgang_id: u.vorgangId,
    titel: u.titel, aktualisiert, dokumentart: "Drucksache", fundstelle, ueberweisung: [{ ausschuss: u.ausschuss, federfuehrung: true }] }]);
  if (pfad === "/vorgangsposition" && url.searchParams.get("f.vorgang") === u.vorgangId) return dipListe([]);
  if (pfad === "/drucksache" && url.searchParams.getAll("f.dokumentnummer").includes(u.nummer)) return dipListe([drucksache]);
  if (pfad === "/drucksache-text" && url.searchParams.getAll("f.id").includes(u.dokumentId)) return dipListe([{ ...drucksache,
    text: [`Deutscher Bundestag Drucksache ${u.nummer}`, u.titel, "Antrag der Fraktion Beispiel", "Der Bundestag wolle beschließen:", u.forderung,
      "Begründung:", "Viele Beschäftigte pflegen Angehörige und reduzieren dafür ihre Arbeitszeit. Der Kündigungsschutz soll für diese Zeit gelten."].join("\n\n") }]);
  if (pfad === `/vorgang/${u.vorgangId}`) return { type: "application/json", body: JSON.stringify({ id: u.vorgangId, typ: "Vorgang",
    titel: u.titel, vorgangstyp: "Antrag", wahlperiode: 21, datum: u.ueberwiesenAm, aktualisiert }) };
  return null;
}

// Nur belegte Angaben der Vorlage, `leer` ist die leere Schemaantwort des Prüfstands.
function modellUeberweisung(quellen, leer) {
  if (quellen.length !== 1 || quellen[0].titel !== ueberwiesen.titel || quellen[0].herausgeber !== "DIP Bundestag") return null;
  return { ...leer, headline: ueberwiesen.titel, display_title: ueberwiesen.titel, confidence_score: 80, source_document_count: 1,
    status: "neu", zeitdruck: "keiner", decision_level: "bund", event_type: "antrag", was_ist_passiert: ueberwiesen.forderung,
    warum_wichtig: "Der Antrag betrifft das Arbeitsrecht.", wer_ist_betroffen: "Pflegende Angehörige im Arbeitsrecht.",
    handlungsempfehlung: "Die Beratung im Ausschuss beobachten." };
}

// Was der Kunde zur Vorlage sieht: Zeile in der Lageliste und Detailansicht, jeweils mit Grund und altem Dokumentdatum.
function sichtUeberweisung(lageHtml) {
  const zeile = (lageHtml.match(/<button class="ui-vorgang-row[\s\S]*?<\/button>/gu) || []).find(t => t.includes(ueberwiesen.titel)) || "";
  const detail = lageHtml.split('<header class="vsheet-head">').slice(1).find(t => t.slice(0, t.indexOf("</header>")).includes(ueberwiesen.titel)) || "";
  return { zeile: Boolean(zeile), detail: Boolean(detail),
    grundInZeile: zeile.includes(ueberwiesen.satz), grundImDetail: detail.includes(ueberwiesen.satz),
    dokumentdatum: zeile.includes(ueberwiesen.datumSichtbar) && detail.includes("15. September 2026") };
}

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

function pruefeTag(bericht, ersterTag, original, { lageTeilstand = false, mitUeberweisung = true } = {}) {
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
    // Fehlt die Beobachtung, ist das ein Fehlschlag und kein übersprungener Prüfpunkt.
    ...(mitUeberweisung ? {
      ueberwieseneVorlageInDerLage: alle.length > 0 && alle.every(({ lage: { ueberweisung: u } }) => Boolean(u?.zeile && u.detail && u.dokumentdatum)),
      ueberweisungssatzInDerLage: alle.length > 0 && alle.every(({ lage: { ueberweisung: u } }) => Boolean(u?.grundInZeile && u.grundImDetail))
    } : {}),
    identischerPaketbeleg: bericht.kundenausgaben.every(a => a.paketHash === a.kundenstart?.paketHash),
    keineNeueEingangsstörung: bericht.eingangsfehler.length === 0,
    providergrenzen: bericht.originalReservierungen <= 16 && bericht.planluecken === 0
      && bericht.httpAnfragen.modell === bericht.budgettage.find(b => b.tag === bericht.tag)?.aufrufe
  };
}

module.exports = { informationsbereiche, dipUeberweisung, modellUeberweisung, sichtUeberweisung, sichereAnsichten, pruefeTag };
